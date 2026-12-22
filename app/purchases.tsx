"use client";
/**
 * Satın alma ekranı (#114): Yeni satın alma (fatura taslağı, PDF'den otomatik doldurma, ürün arama yardımı, kontrol ve tek
 * onay), Faturalar ve Ürün bazında geçmiş. Hesap ve kurallar sunucuda tekrar uygulanır; burada yalnız önizleme gösterilir.
 * Tutarlar KDV hariç TRY. Ağ adresi bilmez; veri `PanelClient.purchases` ile gelir.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CircleAlert, CircleCheck, FileText, Info, Plus, Search, Trash2, Upload } from "lucide-react";
import { minorText } from "@/lib/commerce/inventory";
import { countText, dateTime } from "@/lib/commerce/model";
import {
  flagNames, lineTotal, omit, platformNames, purchasePlatforms, sourceNames, stockText, unitCost,
  type HeaderFlag, type HistoryRow, type LineFlag, type NewProduct, type Purchase, type PurchaseCheck, type PurchaseDraftInput,
  diffFieldNames, type PurchaseLineInput, type PurchasePlatform, type ReadDiff, type ReadLine, type PurchaseSource, type PurchaseSummary, type ReadReply, type SearchItem, type Supplier,
} from "@/lib/commerce/purchase";
import { kurusText, parseKurus, useStockLinks } from "./stock-ledger-ui";
import { dueDraftOf, dueInputOf, dueText, editDue, emptyDue, methodNames, paymentMethods, supplierDue, type DueDraft, type PaymentMethod } from "@/lib/commerce/payables";
import { DueFields } from "./due-fields";
import { usePanelClient, type PurchaseClient, type PurchaseReply, type Reply, type TermChangeView } from "./panel-client";
import { pathText, ProductPicker } from "./product-picker";
import { packInfo, usePacks, type PackInfo } from "./product-packs";

export type PurchaseTab = "yeni" | "faturalar" | "gecmis";
export type PurchaseTarget = {tab: PurchaseTab; product?: string; invoice?: string; nonce: number};

const today = () => new Intl.DateTimeFormat("sv-SE", {timeZone: "Europe/Istanbul"}).format(new Date());
const dateText = (d: string | null) => d ? d.split("-").reverse().join(".") : "—";
/** Kuruş metni → girdi metni ("1.500,00"); para simgesi ve boşluk atılır ki `parseKurus` geri okuyabilsin. */
export const textOfKurus = (v: string | null) => v === null ? "" : minorText(BigInt(v)).replace(/[₺\s\u00a0]|TL/g, "");
type LineState = PurchaseLineInput & {unitsText: string; totalText: string;
  /** `unit`/`content`/`path` (#119): seçiciden/aramadan gelen birim biliniyorsa (unit null → sınıflandırılmamış); yoksa ürün yapısından okunur. */
  product: {id: string; name: string; sku: string; barcode: string; variant: string; unit?: string | null; content?: number; path?: string} | null;
  candidates?: SearchItem[]};
const emptyLine = (): LineState => ({id: crypto.randomUUID(), docName: "", docCode: "", docUnit: "ADET", units: null, total: null, match: null, link: null,
  review: [], unitsText: "", totalText: "", product: null});
/** `payableText` ve `due` (#137): KDV dahil ödenecek toplam ve vade girişi (son düzenlenen alan kaynak). */
type Head = Omit<PurchaseDraftInput, "lines" | "revision" | "id" | "payableTotal" | "dueBasis" | "dueDays" | "dueDate" | "payment"> & {stockTotalText: string;
  /** Faturayla birlikte ödeme (#148): tutar metni, yöntem ve tarih. */
  payText: string; payMethod: PaymentMethod | ""; payOn: string;
  payableText: string; due: DueDraft;
  /** #142 inceleme: `due` satıcı varsayılanından mı geldi (true) yoksa elle mi girildi / kayıtlı mı (false). */
  dueAuto: boolean};
const emptyHead = (): Head => ({source: "offline", platform: null, supplierId: null, invoiceNo: "", invoiceDate: null, purchaseDate: today(),
  deliveredDate: today(), currency: "TRY", stockTotal: null, stockTotalText: "", waybillNo: null, waybillDate: null, review: [], payableText: "", due: emptyDue, dueAuto: false,
  payText: "", payMethod: "", payOn: ""});

type Conflict = {field: HeaderFlag | "lines"; label: string; value: string; supplierId?: string};
/** Okunan satırlar düzenlenebilir satırlara: eşleşen kartın gerçek adı, SKU'su ve varyantı; faturadaki ad ayrıca korunur. */
const lineFromRead = (l: ReadLine): LineState => ({...emptyLine(), docName: l.docName, docCode: l.docCode, docUnit: l.docUnit,
  units: l.units, total: l.total, review: l.review, match: l.match, unitsText: l.units === null ? "" : String(l.units), totalText: textOfKurus(l.total),
  candidates: l.candidates, product: l.product});
const linesFromRead = (r: ReadReply): LineState[] => r.lines.map(l => ({...emptyLine(), docName: l.docName, docCode: l.docCode, docUnit: l.docUnit,
  units: l.units, total: l.total, review: l.review, match: l.match, unitsText: l.units === null ? "" : String(l.units), totalText: textOfKurus(l.total),
  candidates: l.candidates, product: l.product}));

const paymentText = (amount: string | null, method: PaymentMethod | null, currency: string) =>
  (amount ? minorText(BigInt(amount), currency) : "Tutarsız") + " " + (method ? methodNames[method] : "yöntemsiz");

async function must(reply: Promise<Reply<PurchaseReply>>): Promise<PurchaseReply> {
  const r = await reply;
  if (!r.ok) throw Object.assign(new Error(r.body.error || "İşlem tamamlanamadı."), {status: r.status, body: r.body});
  return r.body;
}

export default function Purchases({target, canPay, onStockChanged}: {target: PurchaseTarget; canPay: boolean; onStockChanged?: () => void}) {
  const client = usePanelClient().purchases;
  const [tab, setTab] = useState<PurchaseTab>(target.tab);
  const [editing, setEditing] = useState<{id: string | null; nonce: number}>({id: target.invoice ?? null, nonce: 0});
  const [historyProduct, setHistoryProduct] = useState<string | undefined>(target.product);
  if (!client) return <section className="panel record-panel purchase-panel"><p className="empty">Satın alma bu görünümde kullanılamıyor.</p></section>;
  const open = (id: string | null) => { setEditing(e => ({id, nonce: e.nonce + 1})); setTab("yeni"); };
  return <div className="purchase-page">
    <div className="segmented purchase-tabs" role="tablist" aria-label="Satın alma görünümleri">
      {([["yeni", "Yeni satın alma"], ["faturalar", "Faturalar"], ["gecmis", "Ürün bazında geçmiş"]] as const).map(([id, label]) =>
        <button key={id} role="tab" type="button" aria-selected={tab === id} data-on={tab === id} onClick={() => { if (id === "yeni" && tab !== "yeni") open(null); else setTab(id); }}>{label}</button>)}
    </div>
    {!client.persistent && <p className="notice purchase-note" role="note"><Info size={16} aria-hidden="true"/> Örnek çalışma alanı: satın alma kayıtları ve belgeler yalnız bu sekmede tutulur, PDF okuma kapalıdır.</p>}
    {tab === "yeni" && <PurchaseEditor key={editing.nonce} client={client} canPay={canPay} id={editing.id} onPosted={() => setTab("faturalar")} onStockChanged={onStockChanged}
      onOpenHistory={pid => { setHistoryProduct(pid); setTab("gecmis"); }}/>}
    {tab === "faturalar" && <InvoiceList client={client} onOpen={id => open(id)}/>}
    {tab === "gecmis" && <HistoryView client={client} product={historyProduct} clearProduct={() => setHistoryProduct(undefined)} onOpen={id => open(id)}/>}
  </div>;
}

// ── Ürün arama yardımı ─────────────────────────────────────────────────────────────────────────────────────────
/**
 * Her satırda ürün adı, SKU veya barkodla arama. İlk açılışta liste indirilmez; yazdıkça sunucuda ilk 20 kayıt, istenirse
 * devamı. Kısa bekleme süresi ve iptal: eski sorgunun yanıtı son aramayı değiştiremez. Ok tuşları + Enter, dokunarak seçim.
 */
export function ProductSearch({client, initial, label, onPick, onNew}: {client: PurchaseClient; initial: string; label: string;
  onPick: (item: SearchItem) => void; onNew?: (text: string) => void}) {
  const [q, setQ] = useState(initial), [items, setItems] = useState<SearchItem[]>([]), [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle"), [active, setActive] = useState(-1);
  const seq = useRef(0), controller = useRef<AbortController | null>(null);
  const listId = useId();
  const run = useCallback(async (text: string, offset: number) => {
    const mine = ++seq.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    if (!text.trim()) { setItems([]); setNext(null); setState("idle"); return; }
    setState("loading");
    try {
      const reply = await must(client.search(text, offset, abort.signal));
      if (mine !== seq.current) return;
      setItems(prev => offset ? [...prev, ...(reply.items ?? [])] : reply.items ?? []);
      setNext(reply.next ?? null); setState("ready"); if (!offset) setActive(-1);
    } catch {
      if (mine === seq.current && !abort.signal.aborted) setState("error");
    }
  }, [client]);
  useEffect(() => {
    const timer = setTimeout(() => void run(q, 0), 250);
    return () => clearTimeout(timer);
  }, [q, run]);
  useEffect(() => () => controller.current?.abort(), []);
  /**
   * Sorgu değiştiği anda (#119 inceleme 7734588265) eski sonuçlar ve sayfalama kaldırılır, bekleyen istek iptal edilir ve
   * yanıtı yok sayılır: yeni sonuç gelene kadar klavye, tıklama veya dokunma ile eski bir kart seçilemez.
   */
  function change(text: string) {
    seq.current++; controller.current?.abort();
    setQ(text); setItems([]); setNext(null); setActive(-1); setState(text.trim() ? "loading" : "idle");
  }
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(items.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === "Enter" && active >= 0 && items[active]) { e.preventDefault(); onPick(items[active]); }
  }
  const shown = state !== "idle";
  return <div className="product-search">
    <label className="sr-only" htmlFor={listId + "-q"}>{label}</label>
    <div className="search-box"><Search size={16} aria-hidden="true"/>
      <input id={listId + "-q"} role="combobox" aria-expanded={shown} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? listId + "-" + active : undefined} value={q} onChange={e => change(e.target.value)} onKeyDown={key}
        placeholder="Ürün adı, SKU veya barkod yaz" autoComplete="off"/></div>
    {shown && <div className="search-results">
      {state === "loading" && !items.length && <p className="search-state" role="status">Aranıyor…</p>}
      {state === "error" && <p className="search-state inline-error" role="alert">Arama yapılamadı. <button className="text-btn" type="button" onClick={() => void run(q, 0)}>Tekrar dene</button></p>}
      {state === "ready" && !items.length && <p className="search-state" role="status">Eşleşen ürün yok.</p>}
      {!!items.length && <ul id={listId} role="listbox" aria-label="Arama sonuçları">{items.map((item, i) =>
        <li key={item.id} id={listId + "-" + i} role="option" aria-selected={i === active} data-active={i === active}
          onMouseDown={e => e.preventDefault()} onClick={() => onPick(item)}>
          <strong>{item.name}</strong>
          <span>{item.sku}{item.variant ? " · " + item.variant : ""}{item.barcode ? " · " + item.barcode : ""}</span>
          <small>{item.exact ? "Tam eşleşme · " : ""}{stockText(item, countText)}</small>
        </li>)}</ul>}
      {next !== null && <button className="text-btn" type="button" onClick={() => void run(q, next)}>Daha fazla sonuç</button>}
    </div>}
    {onNew && <button className="text-btn" type="button" onClick={() => onNew(q)}><Plus size={14} aria-hidden="true"/> Yeni ürün</button>}
  </div>;
}

function NewProductForm({initial, onSave, onCancel}: {initial: Partial<NewProduct>; onSave: (p: NewProduct) => void; onCancel: () => void}) {
  const [p, setP] = useState<NewProduct>({id: initial.id ?? crypto.randomUUID(), name: initial.name ?? "", sku: initial.sku ?? "", barcode: initial.barcode ?? "",
    variant: initial.variant ?? ""});
  const [error, setError] = useState(""), uid = useId();
  const suggest = () => setP(x => ({...x, sku: x.sku || ("U-" + x.id.slice(0, 6).toUpperCase())}));
  return <div className="new-product" role="group" aria-label="Yeni ürün">
    <label className="field">Ürün adı<input value={p.name} onChange={e => setP({...p, name: e.target.value})} maxLength={180}/></label>
    <div className="field"><label htmlFor={uid + "-sku"}>SKU</label><span className="inline-input"><input id={uid + "-sku"} value={p.sku}
      onChange={e => setP({...p, sku: e.target.value})} maxLength={150}/><button className="text-btn" type="button" onClick={suggest}>Kod öner</button></span></div>
    <label className="field">Barkod (isteğe bağlı)<input value={p.barcode} inputMode="numeric" onChange={e => setP({...p, barcode: e.target.value})} maxLength={100}/></label>
    <label className="field">Varyant (renk, boy, hacim)<input value={p.variant} onChange={e => setP({...p, variant: e.target.value})} maxLength={120}/></label>
    <p className="field-help">Kart stok onayında açılır. Satış fiyatı sonradan girilebilir.</p>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={onCancel}>Vazgeç</button>
      <button className="btn subtle" type="button" onClick={() => {
        if (!p.name.trim() || !p.sku.trim()) { setError("Ürün adı ve SKU gerekli."); return; }
        onSave({...p, name: p.name.trim(), sku: p.sku.trim(), barcode: p.barcode.trim(), variant: p.variant.trim()});
      }}>Satıra ekle</button></div>
  </div>;
}

// ── Fatura düzenleyici ─────────────────────────────────────────────────────────────────────────────────────────
function PurchaseEditor({client, canPay, id, onPosted, onOpenHistory, onStockChanged}: {client: PurchaseClient; canPay: boolean; id: string | null; onPosted: () => void;
  onOpenHistory: (product: string) => void; onStockChanged?: () => void}) {
  const [invoiceId] = useState(() => id ?? crypto.randomUUID());
  const [revision, setRevision] = useState<string | null>(null);
  const [status, setStatus] = useState<"draft" | "posted">("draft");
  const [head, setHead] = useState<Head>(emptyHead);
  const [lines, setLines] = useState<LineState[]>([]);
  const [docs, setDocs] = useState<{file: Purchase["file"]; waybill: Purchase["waybill"]}>({file: null, waybill: null});
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(!!id);
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [message, setMessage] = useState("");
  const [check, setCheck] = useState<PurchaseCheck | null>(null), [ack, setAck] = useState(false);
  const [read, setRead] = useState<ReadReply | null>(null), [readProblem, setReadProblem] = useState("");
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [terms, setTerms] = useState<TermChangeView[]>([]);
  // Güncel fatura revizyonu: yükle → oku → kaydet → kontrol zincirinde eski çizimin değeri kullanılmaz.
  const revRef = useRef<string | null>(null);
  const setRev = (r: string | null) => { revRef.current = r; setRevision(r); };
  const [newSupplier, setNewSupplier] = useState<{name: string; taxNo: string} | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const [searching, setSearchingState] = useState<string | null>(null);
  // Değiştirilmekte olan satır; ref, geciken seçim yanıtının hâlâ geçerli bir değiştirme oturumuna ait olup olmadığını
  // denetler (#119 inceleme 7736125695): Vazgeç veya satır silme oturumu kapatır, sonradan gelen seçim yok sayılır.
  const searchingRef = useRef<string | null>(null);
  const setSearching = (id: string | null) => { searchingRef.current = id; setSearchingState(id); };
  // #119: satırdaki kartların birim ve paket içeriği. Seçici/aramadan gelen birim biliniyorsa o kullanılır; kayıtlı taslaktan
  // gelen kartta ürün yapısından okunur. Okunurken veya hata varken satırın miktarı ve fatura kontrolü/onayı kapalıdır.
  const packs = usePacks(lines.flatMap(l => l.product && !(l.match && "new" in l.match) && l.product.unit === undefined ? [l.product.id] : []));
  const lineUnit = (l: LineState): {status: "loading" | "error" | "ok"; info: PackInfo | undefined; path: string} => {
    if (!l.product || (l.match && "new" in l.match)) return {status: "ok", info: null, path: ""};
    if (l.product.unit !== undefined) return {status: "ok", info: l.product.unit ? {unit: l.product.unit, content: l.product.content ?? 0} : null, path: l.product.path ?? ""};
    const st = packs.state(l.product.id);
    if (st.status !== "ok") return {status: st.status, info: undefined, path: ""};
    return {status: "ok", info: packInfo(st), path: st.of ? pathText(st.of) + " · " + st.of.labels.model : ""};
  };
  // Ürün değiştirilirken (Değiştir) veya birim bilinmezken önizleme ve onay kapalı (#119 inceleme 7734588265).
  const unitsPending = lines.some(l => lineUnit(l).status !== "ok");
  const blocked = searching !== null || unitsPending;
  const dirty = useRef(false);

  const apply = useCallback((p: Purchase) => {
    revRef.current = p.revision; setRevision(p.revision); setStatus(p.status); setDocs({file: p.file, waybill: p.waybill});
    setHead({source: p.source, platform: p.platform, supplierId: p.supplierId, invoiceNo: p.invoiceNo, invoiceDate: p.invoiceDate, purchaseDate: p.purchaseDate,
      deliveredDate: p.deliveredDate, currency: p.currency, stockTotal: p.stockTotal, stockTotalText: textOfKurus(p.stockTotal), waybillNo: p.waybillNo,
      waybillDate: p.waybillDate, review: p.review, payableText: textOfKurus(p.payableTotal ?? null), due: dueDraftOf(p), dueAuto: false,
      payText: textOfKurus(p.payment?.amount ?? null), payMethod: p.payment?.method ?? "", payOn: p.payment?.paidOn ?? ""});
    setLines(p.lines.map(l => ({...l, unitsText: l.units === null ? "" : String(l.units), totalText: textOfKurus(l.total)})));
    dirty.current = false;
  }, []);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const list = await must(client.list({status: "draft"}));
        if (live) setSuppliers(list.suppliers ?? []);
        if (id) {
          const r = await must(client.get(id));
          if (live && r.purchase) { apply(r.purchase); setTerms(r.terms ?? []); }
          // İşlenmiş fatura: stok etkisi faturanın hareketlerinden (yeniden stok girişi önizlemesi değil).
          if (live && r.purchase?.status === "posted") { const c = await must(client.check(id)); if (live) setCheck(c.check ?? null); }
        }
      } catch (e) { if (live) setError((e as Error).message); }
      finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [client, id, apply]);

  const draft = (h: Head, ls: LineState[]): PurchaseDraftInput => {
    const due = dueInputOf(h.due).input;
    return {...omit(h, "stockTotalText", "payableText", "due", "dueAuto", "payText", "payMethod", "payOn"), id: invoiceId, revision: revRef.current, stockTotal: parseKurus(h.stockTotalText),
      payment: h.payText.trim() || h.payMethod ? {amount: parseKurus(h.payText), method: h.payMethod || null, paidOn: h.payOn || null} : null,
      payableTotal: parseKurus(h.payableText), dueBasis: due.basis, dueDays: due.days, dueDate: due.date, lines: ls.map(l => ({
      // Sunucunun döndürdüğü görünüm alanları (ürün, hareket) kayıt isteğine girmez.
      ...omit(l as LineState & {movementId?: string | null}, "unitsText", "totalText", "product", "candidates", "movementId"), units: /^\d{1,10}$/.test(l.unitsText.trim()) && Number(l.unitsText) > 0 ? Number(l.unitsText) : null,
      total: parseKurus(l.totalText)}))};
  };
  /** `state`: henüz çizilmemiş güncel başlık ve satırlar (otomatik doldurma); verilmezse ekrandaki değerler. */
  async function save(quiet = false, state?: {head: Head; lines: LineState[]}): Promise<string | null> {
    const head0 = state?.head ?? head, lines0 = state?.lines ?? lines;
    setError(""); if (!quiet) setMessage("");
    const lineProblem = lines0.find(l => (l.unitsText.trim() && !/^\d{1,10}$/.test(l.unitsText.trim())) || (l.totalText.trim() && parseKurus(l.totalText) === null));
    if (lineProblem) { setError((lineProblem.docName || "Satır") + ": adedi tam sayı, tutarı 1.500,00 biçiminde girin."); return null; }
    if (head0.stockTotalText.trim() && parseKurus(head0.stockTotalText) === null) { setError("Stok matrahını 1.500,00 biçiminde girin."); return null; }
    if (head0.payableText.trim() && parseKurus(head0.payableText) === null) { setError("Ödenecek toplamı 12.000,00 biçiminde girin."); return null; }
    if (head0.payText.trim() && parseKurus(head0.payText) === null) { setError("Ödeme tutarını 3.000,00 biçiminde girin."); return null; }
    const dueError = dueInputOf(head0.due).error;
    if (dueError) { setError(dueError); return null; }
    setBusy("save");
    try {
      const r = await must(client.save({action: "save-draft", draft: draft(head0, lines0)}));
      // #142 inceleme: bu oturumda satıcı varsayılanından gelen vade kayıttan sonra da otomatik sayılır (satıcı değişince güncellenir);
      // yeniden açılan kayıtlı faturanın vadesi korunur.
      if (r.purchase) { const keep = lines0; apply(r.purchase); if (head0.dueAuto) setHead(h => ({...h, dueAuto: true})); setLines(r.purchase.lines.map((l, i) => ({...l, unitsText: l.units === null ? "" : String(l.units),
        totalText: textOfKurus(l.total), candidates: keep[i]?.candidates}))); }
      setCheck(null);
      if (!quiet) setMessage("Taslak kaydedildi. Stok değişmedi.");
      return r.purchase?.revision ?? null;
    } catch (e) { setError((e as Error).message); return null; }
    finally { setBusy(""); }
  }
  async function upload(kind: "invoice" | "waybill", file: File) {
    const rev = revRef.current === null || dirty.current ? await save(true) : revRef.current;
    if (!rev) return;
    setBusy(kind); setError(""); setMessage("");
    try {
      const r = await must(client.upload(invoiceId, kind, rev, file));
      if (r.purchase) { setRev(r.purchase.revision); setDocs({file: r.purchase.file, waybill: r.purchase.waybill}); }
      setCheck(null);
      if (kind === "invoice") { setBusy(""); await readDocument(); }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  async function readDocument() {
    setBusy("read"); setReadProblem(""); setRead(null); setConflicts([]);
    let reply: ReadReply | undefined;
    try { reply = (await must(client.read(invoiceId))).read; }
    catch (e) { setReadProblem((e as Error).message); }
    finally { setBusy(""); }
    if (reply) await autoFill(reply);
  }
  /**
   * PDF okuması taslağa: boş alanlar doldurulur; kullanıcının girdiği farklı değer korunur, alan işaretlenir ve "Okunanı kullan"
   * seçeneği sunulur. Satırlar yalnız taslakta dolu satır yoksa gelir. Ardından taslak kaydedilir ve stok önizlemesi hazırlanır;
   * stok yalnız "Onayla ve stoğa dahil et" ile değişir.
   */
  /**
   * Fatura tarihi değişince vade aynı yoldan yeniden hesaplanır (#142 inceleme 4991516986): gün kaynağında tarih, tarih
   * kaynağında gün güncellenir. Elle tarih girişi, PDF çakışmasında "Okunanı kullan", PDF farkını uygulama ve boş taslağın
   * PDF'den doldurulması bunu kullanır.
   */
  const withInvoiceDate = (h: Head, date: string | null): Head => ({...h, invoiceDate: date, due: editDue(date, h.due)});
  /** Satıcı atanınca varsayılan vade kuralı (`supplierDue`); `list`: güncel satıcı listesi (yeni eklenen satıcı dahil). */
  const withSupplier = (h: Head, id: string | null, list: Supplier[] = suppliers): Head => {
    const d = supplierDue(h.invoiceDate, {due: h.due, auto: h.dueAuto}, list.find(x => x.id === id)?.dueDays);
    return {...h, supplierId: id, due: d.due, dueAuto: d.auto};
  };
  async function autoFill(r: ReadReply) {
    setRead(r);
    const h: Head = {...head, review: [...head.review]};
    const found: Conflict[] = [];
    const flag = (f: HeaderFlag) => { if (!h.review.includes(f)) h.review.push(f); };
    const field = <K extends "invoiceNo" | "invoiceDate" | "currency" | "stockTotalText">(key: K, value: Head[K] | null, f: HeaderFlag, label: string, empty: boolean) => {
      if (value === null || value === "" || h[key] === value) return;
      if (empty) { h[key] = value as Head[K]; if (key === "stockTotalText") h.stockTotal = parseKurus(String(value)); return; }
      found.push({field: f, label, value: String(value)}); flag(f);
    };
    for (const f of r.review) flag(f);
    field("invoiceNo", r.invoiceNo || null, "invoiceNo", "Fatura no", !h.invoiceNo.trim());
    field("invoiceDate", r.invoiceDate, "invoiceDate", "Fatura tarihi", !h.invoiceDate);
    Object.assign(h, withInvoiceDate(h, h.invoiceDate));
    field("stockTotalText", r.stockTotal === null ? null : textOfKurus(r.stockTotal), "stockTotal", "Stok matrahı", !h.stockTotalText.trim());
    field("currency", r.currency, "currency", "Para birimi", h.currency === "TRY" && r.currency !== "TRY" && !h.invoiceNo.trim() && !lines.length);
    let supplierId = r.supplierId, list = suppliers;
    if (!supplierId && r.supplierName && !r.review.includes("supplier") && !h.supplierId) {
      try {
        const s = await must(client.save({action: "save-supplier", id: crypto.randomUUID(), name: r.supplierName, taxNo: r.supplierTaxNo}));
        list = s.suppliers ?? []; setSuppliers(list); supplierId = s.supplier?.id ?? null;
      } catch { supplierId = null; }
    }
    // #142 inceleme: PDF satıcıyı listeden önce tanıyabilir (sayfa yeni açıldı); varsayılan vade için güncel satıcı kartı okunur.
    if (supplierId && !list.some(x => x.id === supplierId)) {
      try { list = (await must(client.list({status: "draft"}))).suppliers ?? list; setSuppliers(list); } catch { /* vade önerisi atlanır */ }
    }
    if (supplierId) {
      if (!h.supplierId) { Object.assign(h, withSupplier(h, supplierId, list)); h.review = h.review.filter(f => f !== "supplier"); }
      else if (h.supplierId !== supplierId) { found.push({field: "supplier", label: "Satıcı", value: r.supplierName ?? "", supplierId}); flag("supplier"); }
    } else if (r.supplierName && !h.supplierId) { setNewSupplier({name: r.supplierName, taxNo: r.supplierTaxNo ?? ""}); flag("supplier"); }
    const readLines = linesFromRead(r);
    const filled = lines.some(l => l.docName.trim() || l.unitsText.trim() || l.totalText.trim() || l.match);
    if (filled && readLines.length) found.push({field: "lines", label: "Satırlar", value: readLines.length + " okunan satır"});
    const ls = filled ? lines : readLines;
    dirty.current = true; setHead(h); setLines(ls); setConflicts(found);
    setMessage(found.length ? "PDF okundu. Var olan bilgileriniz korundu; farklı okunan alanlar işaretli." : "PDF okundu ve taslak dolduruldu. İşaretli alanları kontrol edin.");
    // Doldurulan taslak kaydedilir ve stok önizlemesi hazırlanır (stok değişmez).
    await runCheck({head: h, lines: ls});
  }
  function takeConflict(c: Conflict) {
    if (!read) return;
    if (c.field === "lines") { dirty.current = true; setCheck(null); setLines(linesFromRead(read)); }
    else change(h => {
      let next = {...h, review: h.review.filter(f => f !== c.field)};
      if (c.field === "invoiceNo") next.invoiceNo = c.value;
      if (c.field === "invoiceDate") next = withInvoiceDate(next, c.value);
      if (c.field === "currency") next.currency = c.value;
      if (c.field === "stockTotal") { next.stockTotalText = c.value; next.stockTotal = parseKurus(c.value); }
      return c.field === "supplier" && c.supplierId ? withSupplier(next, c.supplierId) : next;
    });
    setConflicts(cs => cs.filter(x => x !== c));
  }
  async function addSupplier() {
    if (!newSupplier?.name.trim()) return;
    setBusy("supplier");
    try {
      const r = await must(client.save({action: "save-supplier", id: crypto.randomUUID(), name: newSupplier.name.trim(),
        taxNo: /^\d{10,11}$/.test(newSupplier.taxNo) ? newSupplier.taxNo : null}));
      setSuppliers(r.suppliers ?? []);
      if (r.supplier) { setHead(h => ({...withSupplier(h, r.supplier!.id, r.suppliers ?? []), review: h.review.filter(f => f !== "supplier")})); dirty.current = true; }
      setNewSupplier(null);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  async function runCheck(state?: {head: Head; lines: LineState[]}) {
    if (blocked) { setError(searching !== null ? "Ürün değiştiriliyor; seçimi bitirin veya vazgeçin." : "Satırlardaki kartların satış birimi henüz okunmadı veya okunamadı; birim bilinince yeniden kontrol edin."); return; }
    const rev = state || dirty.current || revRef.current === null ? await save(true, state) : revRef.current;
    if (!rev) return;
    setBusy("check"); setError("");
    try { const r = await must(client.check(invoiceId)); setCheck(r.check ?? null); setAck(false); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  async function post() {
    if (!check || !revRef.current) return;
    if (blocked) { setError("Ürün değiştiriliyor veya satış birimi bilinmiyor; önizlemeyi yenileyin."); return; }
    setBusy("post"); setError("");
    const paid = check.purchase.payment;
    try {
      // Kullanıcının gördüğü önizlemenin bakiye revizyonları: arada stok değiştiyse sunucu 409 ve güncel önizleme döner.
      const stock = Object.fromEntries(check.items.filter(i => !i.isNew && i.revision).map(i => [i.productId, i.revision!]));
      const r = await must(client.save({action: "post", id: invoiceId, revision: revRef.current, stock, acknowledge: ack}));
      setCheck(r.check ?? null); setStatus("posted");
      setMessage(r.repeated ? "Bu fatura zaten stoğa dahil edilmişti; ikinci giriş yazılmadı." : "Fatura stoğa dahil edildi." + (paid ? " " + paymentText(paid.amount, paid.method, head.currency) + " ödeme cari ekstreye işlendi." : "") + " Mağaza stokları eşitleniyor.");
      if (r.check?.purchase) apply(r.check.purchase);
      // Kart, stok ve ortalama paneldeki diğer ekranlarda güncellenir (Ürünler ve stok, Doğrudan satış).
      onStockChanged?.();
    } catch (e) {
      const body = (e as {body?: PurchaseReply}).body;
      if (body?.check) { setCheck(body.check); setAck(false); }
      setError((e as Error).message);
    } finally { setBusy(""); }
  }
  /** PDF'deki değeri taslağa uygular; taslak kaydedilir ve önizleme yenilenir. */
  async function applyDiff(d: ReadDiff) {
    const r = check?.read;
    if (!r) return;
    const h = {...head}, ls = [...lines];
    if (d.field === "lines") ls.splice(0, ls.length, ...r.lines.map(lineFromRead));
    else if (d.line !== null && ls[d.line]) {
      const read = r.lines[d.line], cur = {...ls[d.line]};
      if (d.field === "units") { cur.unitsText = d.read ?? ""; cur.review = cur.review.filter(f => f !== "units"); }
      if (d.field === "total") { cur.totalText = textOfKurus(d.read); cur.review = cur.review.filter(f => f !== "total"); }
      if (d.field === "product") { cur.match = read.match; cur.product = read.product; cur.review = cur.review.filter(f => f !== "match"); }
      ls[d.line] = cur;
    } else {
      if (d.field === "invoiceNo") h.invoiceNo = d.read ?? "";
      if (d.field === "invoiceDate") Object.assign(h, withInvoiceDate(h, d.read));
      if (d.field === "currency") h.currency = d.read ?? "TRY";
      if (d.field === "stockTotal") { h.stockTotalText = textOfKurus(d.read); h.stockTotal = d.read; }
      h.review = h.review.filter(f => f !== d.field);
    }
    dirty.current = true; setHead(h); setLines(ls);
    await runCheck({head: h, lines: ls});
  }
  /** Kullanıcı taslaktaki değerleri doğruladı: gösterilen farklar ve bu PDF sürümü için sunucuda saklanır. */
  async function acceptRead() {
    const fingerprint = check?.read?.fingerprint;
    if (!fingerprint || !revRef.current) return;
    setBusy("accept"); setError("");
    try {
      const r = await must(client.save({action: "accept-read", id: invoiceId, revision: revRef.current, fingerprint}));
      if (r.purchase) { const keep = lines; apply(r.purchase); setLines(r.purchase.lines.map((l, i) => ({...l, unitsText: l.units === null ? "" : String(l.units),
        totalText: textOfKurus(l.total), candidates: keep[i]?.candidates}))); }
      setCheck(r.check ?? null);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  async function remove() {
    if (!revRef.current) return;
    setBusy("delete");
    try { await must(client.save({action: "delete-draft", id: invoiceId, revision: revRef.current})); onPosted(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  const change = (f: (h: Head) => Head) => { dirty.current = true; setCheck(null); setHead(f); };
  const changeLine = (lineId: string, f: (l: LineState) => LineState) => { dirty.current = true; setCheck(null); setLines(ls => ls.map(l => l.id === lineId ? f(l) : l)); };
  const clearFlag = (h: HeaderFlag) => change(x => ({...x, review: x.review.filter(f => f !== h)}));
  const sum = lineTotal(lines.map(l => ({total: parseKurus(l.totalText)})));
  const docTotal = parseKurus(head.stockTotalText);
  const posted = status === "posted";
  const locked = posted || !!busy;

  if (loading) return <section className="panel record-panel purchase-panel"><p className="empty" role="status">Fatura yükleniyor…</p></section>;
  const headFlag = (f: HeaderFlag) => head.review.includes(f) ? <span className="purchase-flag"><CircleAlert size={14} aria-hidden="true"/>{flagNames[f]}
    {!posted && <button className="text-btn" type="button" onClick={() => clearFlag(f)}>Doğrula</button>}</span> : null;
  return <section className="panel record-panel purchase-panel" aria-labelledby="purchase-title">
    <div className="section-heading"><h2 id="purchase-title">{posted ? "Stoğa dahil edilen fatura" : id ? "Fatura taslağı" : "Yeni satın alma"}</h2>
      {posted ? <span className="status-tag success">İşlendi</span> : <span className="status-tag neutral">Taslak · stok değişmez</span>}</div>
    <div className="purchase-body">
      <fieldset className="purchase-head" disabled={locked}>
        <legend className="sr-only">Fatura bilgileri</legend>
        <div className="purchase-grid">
          <label className="field">Alım kaynağı<select value={head.source} onChange={e => { const v = e.target.value as PurchaseSource;
            change(h => ({...h, source: v, platform: v === "online" ? h.platform ?? "trendyol" : null})); }}>
            {(Object.keys(sourceNames) as PurchaseSource[]).map(s => <option key={s} value={s}>{sourceNames[s]}</option>)}</select></label>
          {head.source === "online" && <label className="field">Platform<select value={head.platform ?? "trendyol"} onChange={e => change(h => ({...h, platform: e.target.value as PurchasePlatform}))}>
            {purchasePlatforms.map(p => <option key={p} value={p}>{platformNames[p]}</option>)}</select></label>}
          <div className="field"><label htmlFor="purchase-supplier">Faturayı kesen satıcı</label>
            <select id="purchase-supplier" value={head.supplierId ?? ""} onChange={e => { const id = e.target.value || null; change(h => withSupplier(h, id)); }}>
              <option value="">Satıcı seçin</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}{s.taxNo ? " · " + s.taxNo : ""}</option>)}</select>
            {!newSupplier && <button className="text-btn" type="button" onClick={() => setNewSupplier({name: "", taxNo: ""})}><Plus size={14} aria-hidden="true"/> Yeni satıcı</button>}
            {headFlag("supplier")}</div>
          <label className="field">Fatura no<input value={head.invoiceNo} maxLength={60} onChange={e => change(h => ({...h, invoiceNo: e.target.value}))}/>{headFlag("invoiceNo")}</label>
          <label className="field">Fatura tarihi<input type="date" value={head.invoiceDate ?? ""} onChange={e => { const v = e.target.value || null;
            change(h => withInvoiceDate(h, v)); }}/>{headFlag("invoiceDate")}</label>
          <label className="field">Alış tarihi<input type="date" value={head.purchaseDate ?? ""} onChange={e => change(h => ({...h, purchaseDate: e.target.value || null}))}/></label>
          <label className="field">Fiilî teslim tarihi<input type="date" value={head.deliveredDate ?? ""} onChange={e => change(h => ({...h, deliveredDate: e.target.value || null}))}/></label>
          <label className="field">Para birimi<input value={head.currency} maxLength={3} onChange={e => change(h => ({...h, currency: e.target.value.toUpperCase()}))}/>{headFlag("currency")}</label>
          <label className="field">Faturadaki stok ürünleri matrahı (KDV hariç, TL)<input inputMode="decimal" placeholder="2.460,00" value={head.stockTotalText}
            onChange={e => change(h => ({...h, stockTotalText: e.target.value}))}/>{headFlag("stockTotal")}
            <small className="field-help">Kargo ve hizmet kalemleri hariç. Satır toplamı: {sum === null ? "—" : minorText(sum)}
              {sum !== null && docTotal !== null && sum !== BigInt(docTotal) && <b className="mismatch"> · uyuşmuyor</b>}</small></label>
          <label className="field">Ödenecek toplam (KDV dahil, {head.currency || "TRY"})<input inputMode="decimal" placeholder="12.000,00" value={head.payableText}
            onChange={e => change(h => ({...h, payableText: e.target.value}))}/>
            <small className="field-help">Cari borç bu tutardan izlenir; stok maliyeti KDV hariç matrahtan gelir.</small></label>
          <DueFields idPrefix="purchase-due" invoiceDate={head.invoiceDate} value={head.due} onChange={due => change(h => ({...h, due, dueAuto: false}))}/>
          <label className="field">İrsaliye no (isteğe bağlı)<input value={head.waybillNo ?? ""} maxLength={60} onChange={e => change(h => ({...h, waybillNo: e.target.value || null}))}/></label>
          <label className="field">İrsaliye tarihi<input type="date" value={head.waybillDate ?? ""} onChange={e => change(h => ({...h, waybillDate: e.target.value || null}))}/></label>
        </div>
        {!posted && (canPay ? <div className="new-supplier purchase-payment" role="group" aria-labelledby="purchase-payment-title">
          <h3 id="purchase-payment-title" className="purchase-subtitle">Faturayla birlikte ödeme (isteğe bağlı)</h3>
          <label className="field">Ödenen tutar ({head.currency || "TRY"})<input inputMode="decimal" placeholder="3.000,00" value={head.payText}
            onChange={e => { const v = e.target.value; change(h => ({...h, payText: v, payOn: h.payOn || today()})); }}/></label>
          <label className="field">Ödeme yöntemi<select value={head.payMethod} onChange={e => { const v = e.target.value as PaymentMethod | ""; change(h => ({...h, payMethod: v, payOn: h.payOn || today()})); }}>
            <option value="">Seçin</option>{paymentMethods.map(m => <option key={m} value={m}>{methodNames[m]}</option>)}</select></label>
          <label className="field">Ödeme tarihi<input type="date" max={today()} value={head.payOn} onChange={e => { const v = e.target.value; change(h => ({...h, payOn: v})); }}/></label>
          <p className="field-help">Boş bırakırsanız yalnız fatura işlenir. Ödeme, fatura stoğa dahil edilince cariye kaydedilir; taslak ödeme oluşturmaz.</p>
        </div> : (head.payText || head.payMethod) && <div className="new-supplier purchase-payment" role="group" aria-label="Faturayla birlikte ödeme">
          <p>Bu taslakta {paymentText(parseKurus(head.payText), head.payMethod || null, head.currency)} ödeme bilgisi var. Onay için Cari İşlemler düzenleme yetkisi gerekir.</p>
          <button className="btn subtle" type="button" onClick={() => change(h => ({...h, payText: "", payMethod: "", payOn: ""}))}>Ödeme bilgisini kaldır</button>
        </div>)}
        {newSupplier && <div className="new-supplier" role="group" aria-label="Yeni satıcı">
          <label className="field">Satıcı adı<input value={newSupplier.name} onChange={e => setNewSupplier({...newSupplier, name: e.target.value})} maxLength={160}/></label>
          <label className="field">Vergi no (varsa)<input value={newSupplier.taxNo} inputMode="numeric" onChange={e => setNewSupplier({...newSupplier, taxNo: e.target.value.replace(/\D/g, "")})} maxLength={11}/></label>
          <div className="dialog-actions"><button className="btn subtle" type="button" onClick={() => setNewSupplier(null)}>Vazgeç</button>
            <button className="btn subtle" type="button" onClick={() => void addSupplier()} disabled={!newSupplier.name.trim()}>Satıcıyı ekle</button></div>
        </div>}
      </fieldset>
      {posted && revision && <PostedTerms key={revision} client={client} invoiceId={invoiceId} revision={revision} invoiceDate={head.invoiceDate} currency={head.currency}
        payable={parseKurus(head.payableText)} due={head.due} terms={terms} onSaved={(p, t) => { apply(p); setTerms(t); }}/>}

      <div className="purchase-docs">
        <DocSlot label="Fatura PDF'i" doc={docs.file} url={docs.file ? client.fileUrl(invoiceId, "invoice") : null} disabled={posted || !!busy}
          busy={busy === "invoice"} onFile={f => void upload("invoice", f)}/>
        <DocSlot label="İrsaliye PDF'i (isteğe bağlı)" doc={docs.waybill} url={docs.waybill ? client.fileUrl(invoiceId, "waybill") : null} disabled={posted || !!busy}
          busy={busy === "waybill"} onFile={f => void upload("waybill", f)}/>
        {!posted && docs.file && <button className="btn subtle" type="button" disabled={!!busy} onClick={() => void readDocument()}>
          <FileText size={16} aria-hidden="true"/>{busy === "read" ? "Okunuyor…" : "Taslağı PDF'den doldur"}</button>}
      </div>
      {readProblem && <p className="notice warning" role="status"><CircleAlert size={16} aria-hidden="true"/>{readProblem}</p>}
      {read && <ReadSummary read={read} conflicts={conflicts} onUse={takeConflict}/>}

      <h3 className="purchase-subtitle">Fatura satırları</h3>
      <ul className="purchase-lines" aria-label="Fatura satırları">{lines.map((l, index) => <li key={l.id} className="purchase-line" data-flagged={l.review.length > 0}>
        <div className="line-doc">
          <label className="field">Faturadaki ürün adı<input value={l.docName} disabled={locked} maxLength={300} onChange={e => changeLine(l.id, x => ({...x, docName: e.target.value}))}/></label>
          <div className="line-doc-extra">
            <label className="field">Kod/barkod<input value={l.docCode} disabled={locked} maxLength={100} onChange={e => changeLine(l.id, x => ({...x, docCode: e.target.value}))}/></label>
            <label className="field">Birim<input value={l.docUnit} disabled={locked} maxLength={40} onChange={e => changeLine(l.id, x => ({...x, docUnit: e.target.value}))}/></label>
          </div>
        </div>
        <div className="line-product">
          <span className="field-label">Paneldeki ürün</span>
          {l.product && searching !== l.id ? <div className="picked">
            <strong>{l.product.name}</strong><span>{l.product.sku}{l.product.variant ? " · " + l.product.variant : ""}{l.match && "new" in l.match ? " · Yeni ürün, onayda açılır" : ""}</span>
            {(u => u.info && <span className="picked-path">{u.path ? u.path + " · " : ""}{u.info.unit}{u.info.content ? " · " + u.info.content + " ADT/" + u.info.unit : ""}</span>)(lineUnit(l))}
            {l.docName && l.docName !== l.product.name && <span className="picked-doc">Faturadaki ad: {l.docName}</span>}
            {!locked && <button className="text-btn" type="button" onClick={() => { setSearching(l.id); setCheck(null); setAck(false); }}>Değiştir</button>}
          </div> : creating === l.id ? <NewProductForm initial={{name: l.docName, barcode: /^\d{8,14}$/.test(l.docCode) ? l.docCode : ""}}
            onCancel={() => setCreating(null)} onSave={n => { changeLine(l.id, x => ({...x, match: {new: n}, product: {...n}, review: x.review.filter(f => f !== "match")})); setCreating(null); setSearching(null); }}/>
            : !locked && <ProductPicker purchases={client} label={"Satır " + (index + 1) + " için ürün ara"}
              onPick={item => {
                // Ürünü olan satırda seçim yalnız açık değiştirme oturumunda kabul edilir; Vazgeç/silme sonrası gelen yanıt yok sayılır.
                if (!item || (l.product && searchingRef.current !== l.id)) return;
                changeLine(l.id, x => ({...x, match: {product: item.id}, review: x.review.filter(f => f !== "match"),
                product: {id: item.id, name: item.name, sku: item.sku, barcode: item.barcode, variant: item.variant, unit: item.pack ? item.pack.unit : null,
                  content: item.pack?.content ?? 0, path: item.path}})); setSearching(null); }}
              onNew={() => setCreating(l.id)}/>}
          {!locked && searching === l.id && l.product && <p className="field-help">Ürün değiştiriliyor: seçim bitene kadar kontrol ve onay kapalı.
            <button className="text-btn" type="button" onClick={() => setSearching(null)}>Vazgeç, {l.product.sku} kalsın</button></p>}
          {!l.product && !!l.candidates?.length && searching !== l.id && <p className="field-help">Benzer ürünler: {l.candidates.map(c => c.name + " · " + c.sku + (c.variant ? " (" + c.variant + ")" : "")).join("; ")}</p>}
        </div>
        {((u, pack) => <>
          {/* #119: paketli kartta alınan miktar satış biriminde (ör. PAK); paket içeriği ayrı ve salt okunur. Birim bilinmeden miktar girilmez. */}
          <label className="field line-number">{u.status !== "ok" ? "Alınan miktar (birim bekleniyor)" : pack && pack.unit !== "ADT" ? "Alınan miktar (" + pack.unit + ")" : "Gelen adet"}
            <input inputMode="numeric" value={l.unitsText} disabled={locked || u.status !== "ok"}
            onChange={e => changeLine(l.id, x => ({...x, unitsText: e.target.value}))}/>
            {u.status === "loading" && <span className="field-help" role="status">Satış birimi okunuyor…</span>}
            {u.status === "error" && <span className="field-help inline-error" role="alert">Satış birimi okunamadı.
              <button className="text-btn" type="button" onClick={() => packs.retry(l.product!.id)}>Tekrar dene</button></span>}
            {pack && pack.content > 0 && <span className="field-help">Paket içeriği {pack.content} ADT{/^\d+$/.test(l.unitsText.trim()) ? " · toplam " + countText(Number(l.unitsText) * pack.content) + " ADT" : ""}</span>}</label>
          <label className="field line-number">Toplam matrah (KDV hariç)<input inputMode="decimal" placeholder="1.500,00" value={l.totalText} disabled={locked} onChange={e => changeLine(l.id, x => ({...x, totalText: e.target.value}))}/></label>
          <div className="line-unit"><span className="field-label">Birim alış{pack ? " (TL/" + pack.unit + ")" : ""}</span><b>{(u => u === null ? "—" : kurusText(u))(unitCost(parseKurus(l.totalText), Number(l.unitsText) || null))}</b></div>
        </>)(lineUnit(l), lineUnit(l).info ?? null)}
        {l.link && <p className="line-link">Önceki elle stok girişine bağlı: ikinci stok etkisi yok.
          {!locked && <button className="text-btn" type="button" onClick={() => changeLine(l.id, x => ({...x, link: null}))}>Bağı kaldır</button>}</p>}
        {!!l.review.length && <ul className="line-flags" aria-label="Kontrol gerekli">{l.review.map(f => <li key={f}><CircleAlert size={14} aria-hidden="true"/>{flagNames[f as LineFlag]}
          {!locked && f !== "match" && <button className="text-btn" type="button" onClick={() => changeLine(l.id, x => ({...x, review: x.review.filter(r => r !== f)}))}>Doğrula</button>}</li>)}</ul>}
        {!locked && <button className="icon-btn line-remove" type="button" aria-label={"Satırı kaldır: " + (l.docName || index + 1)}
          onClick={() => {
            // Değiştirilmekte olan satır silinirse seçim oturumu ve yeni ürün formu kapanır; kalan satırlar için kontrol yeniden açılır.
            if (searchingRef.current === l.id) setSearching(null);
            if (creating === l.id) setCreating(null);
            dirty.current = true; setCheck(null); setLines(ls => ls.filter(x => x.id !== l.id));
          }}><Trash2 size={16}/></button>}
      </li>)}</ul>
      {!lines.length && <p className="direct-help">Satır yok. PDF&apos;den doldurun veya satır ekleyin.</p>}
      {!posted && <button className="text-btn" type="button" disabled={!!busy || lines.length >= 200} onClick={() => { dirty.current = true; setLines(ls => [...ls, emptyLine()]); }}>
        <Plus size={14} aria-hidden="true"/> Satır ekle</button>}

      {check && <CheckPanel check={check} ack={ack} setAck={setAck} posted={posted} onOpenHistory={onOpenHistory} busy={!!busy}
        onApplyDiff={d => void applyDiff(d)} onAcceptRead={() => void acceptRead()}
        onLink={(lineId, movement) => { changeLine(lineId, x => ({...x, link: movement})); setMessage("Satır elle girişe bağlandı. Taslağı kaydedip yeniden kontrol edin."); }}/>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {message && <p className="notice success" role="status"><CircleCheck size={16} aria-hidden="true"/>{message}</p>}
      {!posted && check?.purchase.payment && !check.problems.length && <p className="field-help" data-payment-preview>Onaylayınca {paymentText(check.purchase.payment.amount,
        check.purchase.payment.method, head.currency)} ödeme bu faturaya bağlı olarak cariye kaydedilir.</p>}
      {!posted && <div className="purchase-actions">
        {revision && <button className="btn subtle" type="button" disabled={!!busy} onClick={() => void remove()}>Taslağı sil</button>}
        <button className="btn subtle" type="button" disabled={!!busy} onClick={() => void save()}>{busy === "save" ? "Kaydediliyor…" : "Taslağı kaydet"}</button>
        {check && !blocked && !check.problems.length && !check.duplicate
          ? <button className="btn primary" type="button" disabled={!!busy || (check.nearby.length > 0 && !ack)} onClick={() => void post()}>
            {busy === "post" ? "İşleniyor…" : "Onayla ve stoğa dahil et"}</button>
          : <button className="btn primary" type="button" disabled={!!busy || blocked} onClick={() => void runCheck()}>{busy === "check" ? "Kontrol ediliyor…" : "Kontrol et"}</button>}
      </div>}
    </div>
  </section>;
}

/**
 * İşlenmiş faturanın ödenecek toplamı ve vadesi (#137). Stok etkisi ve satırlar değişmez; düzeltme nedeniyle izlenebilir kayıt
 * yazılır (kim, ne zaman, önce/sonra). Eski fatura ödenecek toplamı olmadan işlendiyse "Fatura toplamı eksik" gösterilir.
 */
function PostedTerms({client, invoiceId, revision, invoiceDate, currency, payable, due, terms, onSaved}: {client: PurchaseClient; invoiceId: string;
  revision: string; invoiceDate: string | null; currency: string; payable: string | null; due: DueDraft; terms: TermChangeView[];
  onSaved: (p: Purchase, terms: TermChangeView[]) => void}) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [total, setTotal] = useState(textOfKurus(payable)), [draftDue, setDraftDue] = useState(due), [reason, setReason] = useState("");
  const money = (v: unknown) => typeof v === "string" ? kurusText(v) + " " + currency : "Fatura toplamı eksik";
  const termText = (t: Record<string, unknown>) => money(t.payableTotal) + " · " + dueText({dueDays: (t.dueDays as number | null) ?? null, dueDate: (t.dueDate as string | null) ?? null});
  async function submit() {
    setError("");
    const value = total.trim() ? parseKurus(total) : null;
    if (total.trim() && value === null) { setError("Ödenecek toplamı 12.000,00 biçiminde girin."); return; }
    const d = dueInputOf(draftDue);
    if (d.error) { setError(d.error); return; }
    if (reason.trim().length < 3) { setError("Düzeltme nedenini yazın."); return; }
    setBusy(true);
    try {
      const r = await must(client.save({action: "set-terms", id: invoiceId, revision, payableTotal: value, dueBasis: d.input.basis, dueDays: d.input.days,
        dueDate: d.input.date, reason: reason.trim()}));
      if (r.purchase) onSaved(r.purchase, r.terms ?? []);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="purchase-terms" aria-labelledby="purchase-terms-title">
    <h3 id="purchase-terms-title" className="purchase-subtitle">Ödeme koşulları</h3>
    <dl className="purchase-terms-now"><div><dt>Ödenecek toplam (KDV dahil)</dt><dd data-terms-payable>{payable === null
      ? <span className="status-tag warning">Fatura toplamı eksik</span> : money(payable)}</dd></div>
      <div><dt>Vade</dt><dd data-terms-due>{dueText({dueDays: due.daysText ? Number(due.daysText) : null, dueDate: due.date || null})}</dd></div></dl>
    {!open ? <button className="btn subtle" type="button" onClick={() => setOpen(true)}>Vade ve toplamı düzelt</button>
      : <fieldset className="purchase-terms-form" disabled={busy}><legend className="sr-only">Vade ve toplam düzeltmesi</legend>
        <div className="purchase-grid">
          <label className="field">Ödenecek toplam (KDV dahil, {currency})<input inputMode="decimal" value={total} placeholder="12.000,00" onChange={e => setTotal(e.target.value)}/></label>
          <DueFields idPrefix="terms-due" invoiceDate={invoiceDate} value={draftDue} onChange={setDraftDue}/>
          <label className="field">Düzeltme nedeni<input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} placeholder="Ör. Satıcıyla vade 45 güne uzatıldı"/></label>
        </div>
        <p className="field-help">Stok adedi ve maliyeti değişmez. Değişiklik kim, ne zaman ve neden bilgisiyle kaydedilir.</p>
        <div className="dialog-actions"><button className="btn subtle" type="button" onClick={() => setOpen(false)}>Vazgeç</button>
          <button className="btn primary" type="button" onClick={() => void submit()}>{busy ? "Kaydediliyor…" : "Düzeltmeyi kaydet"}</button></div>
      </fieldset>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {terms.length > 0 && <ul className="purchase-terms-log" aria-label="Vade ve toplam düzeltmeleri">{terms.map(t => <li key={t.at + t.actor}>
      <b>{dateTime(t.at, {dateStyle: "short", timeStyle: "short"})} · {t.actor}</b>
      <span>{termText(t.before)} → {termText(t.after)}</span><small>{t.reason}</small></li>)}</ul>}
  </section>;
}

function DocSlot({label, doc, url, disabled, busy, onFile}: {label: string; doc: Purchase["file"]; url: string | null; disabled: boolean; busy: boolean; onFile: (f: File) => void}) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="doc-slot">
    <span className="field-label">{label}</span>
    {doc ? <span className="doc-name">{url ? <a className="doc-link" href={url} target="_blank" rel="noopener noreferrer">{doc.name}</a> : doc.name}</span>
      : <span className="muted">Yüklenmedi</span>}
    <input ref={input} type="file" accept="application/pdf" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }}/>
    {!disabled && <button className="btn subtle" type="button" onClick={() => input.current?.click()}><Upload size={16} aria-hidden="true"/>{busy ? "Yükleniyor…" : doc ? "Değiştir" : "PDF yükle"}</button>}
  </div>;
}

function ReadSummary({read, conflicts, onUse}: {read: ReadReply; conflicts: Conflict[]; onUse: (c: Conflict) => void}) {
  const flagged = read.lines.filter(l => l.review.length).length + read.review.length;
  return <div className="read-preview" role="region" aria-label="PDF okuma sonucu">
    <p><b>PDF okundu{read.cached ? " (aynı belgenin önceki okuması)" : ""}.</b> {read.lines.length} stok satırı{read.skipped.length ? ", " + read.skipped.length + " stok dışı kalem" : ""}.
      {flagged ? " " + flagged + " alan kontrol gerekli." : " Kontrol gerektiren alan yok."}</p>
    {read.skipped.length > 0 && <p className="field-help">Stok satırı sayılmayanlar: {read.skipped.map(s => s.name + (s.netTotal ? " (" + kurusText(s.netTotal) + ")" : "")).join("; ")}</p>}
    {read.warnings.map(w => <p key={w} className="field-help"><Info size={14} aria-hidden="true"/> {w}</p>)}
    {conflicts.length > 0 && <ul className="read-conflicts" aria-label="Okunan ve girilen bilgi farklı">{conflicts.map(c => <li key={c.field}>
      <CircleAlert size={14} aria-hidden="true"/><span>{c.label}: faturadan okunan <b>{c.value}</b>; girdiğiniz bilgi korundu.</span>
      <button className="text-btn" type="button" onClick={() => onUse(c)}>Okunanı kullan</button></li>)}</ul>}
  </div>;
}

function Side({when, units, value, average}: {when: string; units: number; value: string | null; average: string | null}) {
  return <><td className="num" data-label={when + " adet"}>{countText(units)}</td><td className="num" data-label={when + " değer"}>{value === null ? "Bekliyor" : kurusText(value)}</td>
    <td className="num" data-label={when + " ortalama"}>{average === null ? "—" : kurusText(average)}</td></>;
}
/** Önce/sonra kesin çıkarılamıyorsa tahmin yerine "—" (işlenmiş fatura). */
function SideOrNone({when, side}: {when: string; side: PurchaseCheck["items"][number]["before"]}) {
  return side ? <Side when={when} {...side}/> : <><td className="num" data-label={when + " adet"}>—</td><td className="num" data-label={when + " değer"}>—</td>
    <td className="num" data-label={when + " ortalama"}>—</td></>;
}
function CheckPanel({check, ack, setAck, posted, onLink, onOpenHistory, busy, onApplyDiff, onAcceptRead}: {check: PurchaseCheck; ack: boolean; setAck: (v: boolean) => void;
  posted: boolean; onLink: (line: string, movement: string) => void; onOpenHistory: (product: string) => void; busy: boolean;
  onApplyDiff: (d: ReadDiff) => void; onAcceptRead: () => void}) {
  const lineName = (id: string) => check.purchase.lines.find(l => l.id === id)?.docName ?? "";
  const links = useStockLinks();
  return <div className="purchase-check" aria-label="Kontrol">
    <h3 className="purchase-subtitle">{posted ? "Stok etkisi (işlendi)" : "Kontrol"}</h3>
    {posted && <p className="field-help">Faturanın yazdığı stok hareketlerinden: işlem öncesi ve sonrası adet, değer ve ortalama.</p>}
    {!posted && check.read && check.read.diffs.length > 0 && <ReadDiffs read={check.read} purchase={check.purchase} busy={busy} onApply={onApplyDiff} onAccept={onAcceptRead}/>}
    {check.problems.length ? <ul className="check-problems" aria-label="Onayı engelleyen sorunlar">{check.problems.map((p, i) =>
      <li key={i}><CircleAlert size={14} aria-hidden="true"/>{p.text}</li>)}</ul>
      : !posted && <p className="notice success" role="status"><CircleCheck size={16} aria-hidden="true"/>Fatura kontrolden geçti. Onaylayınca stok tek işlemde güncellenir.</p>}
    <div className="table-wrap"><table className="stock-preview purchase-preview labelled" aria-label="Stok önizlemesi">
      <thead><tr><th>Ürün</th><th className="num">Gelen</th><th className="num">Tutar</th><th className="num">Önce adet</th><th className="num">Değer</th><th className="num">Ortalama</th>
        <th className="num">Sonra adet</th><th className="num">Değer</th><th className="num">Ortalama</th></tr></thead>
      <tbody>{check.items.map(i => <tr key={i.productId}>
        <td><strong>{i.name}</strong><small>{i.sku}{i.isNew ? " · yeni ürün" : ""}{i.lines.length > 1 ? " · " + i.lines.length + " satır" : ""}{i.linked ? " · " + countText(i.linked) + " adet önceki girişe bağlı" : ""}</small>
          {posted && !i.isNew && <button className="text-btn" type="button" onClick={() => onOpenHistory(i.productId)}>Alış geçmişi</button>}
          {posted && links && <button className="text-btn" type="button" onClick={() => links.openMovements(i.productId)}>Stok hareketleri</button>}</td>
        <td className="num" data-label="Gelen">{countText(i.units)}</td><td className="num" data-label="Tutar">{kurusText(i.total)}</td>
        {i.effect === "none" ? <td className="num" colSpan={6} data-label="Stok etkisi">Yeni stok etkisi yok: önceki elle girişe bağlı</td>
          : <><SideOrNone when="Önce" side={i.before}/><SideOrNone when="Sonra" side={i.after}/></>}</tr>)}</tbody></table></div>
    {check.items.some(i => i.after && i.after.costState !== "known") && <p className="field-help">Ortalama bekleyen kartta mevcut stokta değeri bilinmeyen birim var (maliyetsiz açılış veya belgesiz artış); defter kuralı aynen uygulanır, değer mutabakatıyla tamamlanır.</p>}
    {!posted && Object.entries(check.links).map(([lineId, cands]) => <div key={lineId} className="notice purchase-note" role="note">
      <Info size={16} aria-hidden="true"/><span>{lineName(lineId)}: aynı ürün, adet ve tutarda elle yapılmış stok girişi var ({cands.map(c => dateTime(c.at, {day: "numeric", month: "short"})).join(", ")}). Aynı malsa faturayı bu girişe bağlayın; stok ikinci kez artmaz.</span>
      <button className="text-btn" type="button" onClick={() => onLink(lineId, cands[0].id)}>Bu girişe bağla</button></div>)}
    {!posted && check.nearby.length > 0 && <label className="purchase-ack"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)}/>
      <span>Bu ürünlere son 60 günde elle stok girişi yapılmış ({check.nearby.length}). Faturanın ayrı bir alım olduğunu ve stoğu ikinci kez artıracağını onaylıyorum.</span></label>}
    {check.duplicate && <p className="notice warning" role="alert"><CircleAlert size={16} aria-hidden="true"/>Bu satıcının aynı numaralı faturası {dateTime(check.duplicate.postedAt, {day: "numeric", month: "short", year: "numeric"})} tarihinde stoğa dahil edildi.</p>}
  </div>;
}

// ── Faturalar ──────────────────────────────────────────────────────────────────────────────────────────────────
/** PDF ile taslak farkları: satır, alan, taslak ve PDF değeri; PDF değerini uygula veya taslak değerlerini doğrula. */
function ReadDiffs({read, purchase, busy, onApply, onAccept}: {read: NonNullable<PurchaseCheck["read"]>; purchase: Purchase; busy: boolean;
  onApply: (d: ReadDiff) => void; onAccept: () => void}) {
  const show = (d: ReadDiff, side: "draft" | "read") => {
    const v = side === "draft" ? d.draft : d.read;
    if (v === null) return "boş";
    if (d.field === "total" || d.field === "stockTotal") return kurusText(v);
    if (d.field === "lines") return v + " satır";
    if (d.field === "product") { const p = d.line === null ? null : side === "read" ? read.lines[d.line]?.product : purchase.lines[d.line]?.product;
      return p ? p.name + " · " + p.sku + (p.variant ? " · " + p.variant : "") : "seçilmedi"; }
    if (d.field === "invoiceDate") return dateText(v);
    return v;
  };
  return <div className="read-diffs" role="region" aria-label="PDF ile taslak farkları">
    <p className="read-diffs-title"><CircleAlert size={16} aria-hidden="true"/>{read.accepted ? "PDF ile taslak farklı; taslaktaki değerleri doğruladınız." : "PDF ile taslak farklı. Her farkta PDF değerini uygulayın veya taslaktaki değerlerinizi doğrulayın."}</p>
    <div className="table-wrap"><table className="purchase-table labelled"><thead><tr><th>Alan</th><th>Taslak</th><th>PDF</th><th></th></tr></thead>
      <tbody>{read.diffs.map((d, i) => <tr key={i} data-field={d.field}>
        <td data-label="Alan">{(d.line === null ? "" : "Satır " + (d.line + 1) + " · ") + diffFieldNames[d.field]}
          {d.line !== null && purchase.lines[d.line] && <small>{purchase.lines[d.line].docName}</small>}</td>
        <td data-label="Taslak">{show(d, "draft")}</td><td data-label="PDF">{show(d, "read")}</td>
        <td>{!read.accepted && <button className="text-btn" type="button" disabled={busy} onClick={() => onApply(d)}>PDF&apos;deki değeri uygula</button>}</td>
      </tr>)}</tbody></table></div>
    {!read.accepted && <button className="btn subtle" type="button" disabled={busy} onClick={onAccept}>Taslaktaki değerlerimi doğruladım</button>}
  </div>;
}

function InvoiceList({client, onOpen}: {client: PurchaseClient; onOpen: (id: string) => void}) {
  const [q, setQ] = useState(""), [status, setStatus] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [rows, setRows] = useState<PurchaseSummary[] | null>(null), [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const query: Record<string, string> = {};
      if (q.trim()) query.q = q.trim(); if (status) query.status = status; if (from) query.from = from; if (to) query.to = to;
      must(client.list(query, abort.signal)).then(r => { setRows(r.invoices ?? []); setError(""); }, e => { if (!abort.signal.aborted) setError((e as Error).message); });
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [client, q, status, from, to]);
  return <section className="panel record-panel purchase-panel" aria-labelledby="invoices-title">
    <div className="section-heading"><h2 id="invoices-title">Faturalar</h2></div>
    <div className="filters purchase-filters">
      <label className="search-box"><Search size={16} aria-hidden="true"/><span className="sr-only">Fatura ara</span>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Fatura no, satıcı, ürün veya SKU"/></label>
      <label className="select"><span className="sr-only">Durum</span><select value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">Tüm durumlar</option><option value="draft">Taslak</option><option value="posted">İşlendi</option></select></label>
      <label className="date-filter">Başlangıç<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label className="date-filter">Bitiş<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {rows === null ? <p className="empty" role="status">Faturalar yükleniyor…</p> : !rows.length ? <p className="empty">Fatura yok.</p> :
      <div className="table-wrap"><table className="purchase-table"><thead><tr><th>Fatura</th><th>Satıcı</th><th>Kaynak</th><th className="num">Satır</th>
        <th className="num">Stok matrahı</th><th>Durum</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}>
          <td><button className="text-btn" type="button" onClick={() => onOpen(r.id)}>{r.invoiceNo || "Numarasız taslak"}</button><small>{dateText(r.invoiceDate ?? r.purchaseDate)}</small></td>
          <td>{r.supplierName ?? "—"}</td><td>{r.platform ? platformNames[r.platform] : sourceNames[r.source]}</td>
          <td className="num">{countText(r.lines)}</td><td className="num">{r.total ? kurusText(r.total) : "—"}</td>
          <td><span className={"status-tag " + (r.status === "posted" ? "success" : "neutral")}>{r.status === "posted" ? "İşlendi" : "Taslak"}</span>{!r.hasFile && <small> PDF yok</small>}</td>
        </tr>)}</tbody></table></div>}
  </section>;
}

// ── Ürün bazında geçmiş ────────────────────────────────────────────────────────────────────────────────────────
function HistoryView({client, product, clearProduct, onOpen}: {client: PurchaseClient; product?: string; clearProduct: () => void; onOpen: (id: string) => void}) {
  const links = useStockLinks();
  const [q, setQ] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [rows, setRows] = useState<HistoryRow[] | null>(null), [next, setNext] = useState<number | null>(null), [error, setError] = useState("");
  const card = useMemo(() => product ? links?.products.find(p => p.id === product) : undefined, [links, product]);
  const query = useCallback(() => {
    const out: Record<string, string> = {};
    if (product) out.product = product; if (q.trim()) out.q = q.trim(); if (from) out.from = from; if (to) out.to = to;
    return out;
  }, [product, q, from, to]);
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => must(client.history(query(), abort.signal)).then(r => { setRows(r.rows ?? []); setNext(r.next ?? null); setError(""); },
      e => { if (!abort.signal.aborted) setError((e as Error).message); }), 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [client, query]);
  const more = async () => {
    if (next === null) return;
    try { const r = await must(client.history({...query(), offset: String(next)})); setRows(x => [...(x ?? []), ...(r.rows ?? [])]); setNext(r.next ?? null); }
    catch (e) { setError((e as Error).message); }
  };
  const last = rows?.find(r => !product || r.productId === product);
  return <section className="panel record-panel purchase-panel" aria-labelledby="history-title">
    <div className="section-heading"><h2 id="history-title">{card ? "Alış geçmişi · " + card.name : "Ürün bazında geçmiş"}</h2>
      {product && <button className="text-btn" type="button" onClick={clearProduct}>Tüm ürünler</button>}</div>
    {card && <div className="history-summary">
      <span>Son alış fiyatı <b>{last ? kurusText(unitCost(last.total, last.units)) : "—"}</b></span>
      <span>Güncel stok ortalaması <b>{card.unitCost === null ? "Bekliyor" : kurusText(String(card.unitCost))}</b></span>
      <span>Stok <b>{countText(card.quantity)} adet</b></span></div>}
    <div className="filters purchase-filters">
      <label className="search-box"><Search size={16} aria-hidden="true"/><span className="sr-only">Geçmişte ara</span>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ürün, SKU, barkod, satıcı veya fatura no"/></label>
      <label className="date-filter">Başlangıç<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label className="date-filter">Bitiş<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {rows === null ? <p className="empty" role="status">Geçmiş yükleniyor…</p> : !rows.length ? <p className="empty">Stoğa dahil edilmiş alış yok.</p> :
      <div className="table-wrap"><table className="purchase-table history-table"><thead><tr><th>Alış</th><th>Satıcı</th><th>Ürün</th>
        <th className="num">Adet</th><th className="num">Birim alış</th><th className="num">Toplam</th><th>Belge</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.lineId}>
          <td>{dateText(r.purchaseDate ?? r.invoiceDate)}<small>{r.platform ? platformNames[r.platform] : sourceNames[r.source]}</small></td>
          <td>{r.supplierName ?? "—"}<small>Fatura {r.invoiceNo} · {dateText(r.invoiceDate)}</small></td>
          <td><strong>{r.productName}</strong><small>{r.sku} · Faturada: {r.docName}</small></td>
          <td className="num">{countText(r.units)}</td><td className="num">{kurusText(unitCost(r.total, r.units))}</td><td className="num">{kurusText(r.total)}</td>
          <td className="history-links"><button className="text-btn" type="button" onClick={() => onOpen(r.invoiceId)}>Faturayı aç</button>
            {r.hasFile && <DocLink id={r.invoiceId} kind="invoice">PDF</DocLink>}
            {r.hasWaybill && <DocLink id={r.invoiceId} kind="waybill">İrsaliye</DocLink>}
            {links && <button className="text-btn" type="button" onClick={() => links.openMovements(r.productId)}>Stok hareketi</button>}</td>
        </tr>)}</tbody></table></div>}
    {next !== null && <button className="btn subtle" type="button" onClick={() => void more()}>Daha eski alışlar</button>}
  </section>;
}
function DocLink({id, kind, children}: {id: string; kind: "invoice" | "waybill"; children: ReactNode}) {
  const client = usePanelClient().purchases;
  const url = client?.fileUrl(id, kind);
  return url ? <a className="doc-link" href={url} target="_blank" rel="noopener noreferrer">{children}</a> : null;
}
