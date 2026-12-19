"use client";
/**
 * Fiziki stok maliyeti arayüzü (#112): stok ekle önizlemesi, değer mutabakatı, stok hareketleri, kronolojik düzeltme ve
 * depoya dönüş. Hesap sunucuda tekrar yapılır; burada yalnız önizleme gösterilir. Tutarlar KDV hariç TRY.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { packContentText, stockUnit, type DirectCommand, type DirectProduct } from "@/lib/commerce/direct-sale";
import { minorText } from "@/lib/commerce/inventory";
import { countText, dateTime, salesNames, type SalesChannel } from "@/lib/commerce/model";
import { applyReceipt, averageCost, moneyText, parseMoney, type Pool } from "@/lib/commerce/stock-ledger";
import type { StockMovement } from "@/lib/commerce/stock-plan";
import { stockReportEntries, type StockAllocation, type StockSummary } from "@/lib/commerce/stock-view";
import type { ReportEntry } from "@/lib/commerce/management";
import { Dialog } from "./panel-ui";
import { ledgerNotOpen, ledgerPending } from "@/lib/commerce/ledger-messages";
import { usePacks, type PackState } from "./product-packs";

/** "4.000,00", "4000,5", "4000" → kanonik kuruş metni; geçersiz veya negatifse null. BigInt ile; büyük değer güvenli. */
export function parseKurus(input: string): string | null {
  const value = input.trim();
  let whole: string, fraction = "";
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(value)) [whole, fraction = ""] = value.replace(/\./g, "").split(",");
  else if (/^\d+(?:[.,]\d{1,2})?$/.test(value)) [whole, fraction = ""] = value.split(/[.,]/);
  else return null;
  const n = BigInt(whole) * BigInt(100) + BigInt((fraction + "00").slice(0, 2));
  return n > BigInt("999999999999999999") ? null : moneyText(n);
}
export const kurusText = (value: string | null | undefined) => value === null || value === undefined ? "—" : minorText(BigInt(value));

export const costStateLabel: Record<string, string> = {
  "unknown-cost": "Maliyet bekliyor: değeri bilinmeyen stok (maliyetsiz açılış veya kaynağı belirsiz artı sayım)",
  shortage: "Maliyet bekliyor: stok açığı",
  late: "Maliyet bekliyor: geç gelen satış, kronolojik düzeltme gerekiyor",
  review: "Maliyet bekliyor: geç gelen satış etkiledi, kronolojik düzeltme gerekiyor",
  currency: "Maliyet bekliyor: sipariş TRY dışında; doğrulanmış kur yok",
  package: "Maliyet bekliyor: paket satırları stok tüketimiyle eşleşmiyor",
  "no-allocation": "Maliyet bekliyor: bu sipariş için fiziki stok tüketimi yok",
  missing: "Eksik alış maliyeti",
};

export type StockPreviewData = {revision: string; units: number; value: string | null; costState: string; average: string | null};
export class StockChangedError extends Error {
  constructor(message: string, readonly current: StockPreviewData | null) { super(message); }
}
export type StockClient = {
  save: (command: DirectCommand) => Promise<unknown>;
  movements?: (productId: string, before: number | null) => Promise<{items: StockMovement[]; next: number | null}>;
  simulate?: (productId: string, opening: string | null) => Promise<SimulationReply>;
};
export type SimulationReply = {revision: string; units: number; resolvable: boolean; pending: number;
  pool: {units: number; value: string | null; state: string}; current: {value: string | null; state: string};
  exits: {id: string; state: string; recorded: string | null; simulated: string | null; difference: string | null}[]};

/** Sipariş ↔ stok hareketi bağlantıları için panel bağlamı. */
export type StockLinks = {
  summary: StockSummary | undefined; products: DirectProduct[]; client: StockClient | null;
  openMovements: (productId: string) => void; openOrder?: (channel: string, account: string, ref: string) => void;
  /** Satın alma (#114): ürünün alış geçmişi ve stok hareketinden faturaya. */
  openPurchases?: (productId: string) => void; openInvoice?: (invoiceId: string) => void;
};
export const StockLinksContext = createContext<StockLinks | null>(null);
export const useStockLinks = () => useContext(StockLinksContext);

const poolOfProduct = (p: DirectProduct): Pool => ({units: BigInt(p.quantity - p.shortage), value: parseMoney(p.stock?.value ?? null),
  state: p.stock?.costState ?? (p.unitCost === null ? "unknown" : "known")});
const averageText = (pool: Pool) => { const a = averageCost(pool); return a === null ? "—" : minorText(a); };

/**
 * Kart özeti: fiziki miktar, ortalama alış maliyeti, fiziki stok değeri ve maliyet durumu. #125: paketli kartta miktar satış
 * biriminde ("30 PAK"), paket içeriği ayrı ("5 ADT/PAK"); ortalama maliyet bu birim başınadır. Sınıflandırılmamış kart "Fiziki adet".
 */
export function StockFigures({product}: {product: DirectProduct}) {
  const pool = poolOfProduct(product), known = pool.state === "known";
  const unit = stockUnit(product), content = packContentText(product);
  // #127: salt okunur okumada eski kayıtları deftere aktarılmamış kartın adet ve değeri doğrulanmayı bekler (gösterilmez).
  if (product.ledger === "pending") return <dl className="stock-figures">
    <div><dt>{unit === "adet" ? "Fiziki adet" : "Fiziki miktar"}</dt><dd>Doğrulanmayı bekliyor</dd></div>
    <p className="stock-state" role="note">{ledgerPending}</p>
  </dl>;
  return <dl className="stock-figures">
    {unit === "adet" ? <div><dt>Fiziki adet</dt><dd>{countText(Number(pool.units))}</dd></div>
      : <div><dt>Fiziki miktar</dt><dd>{countText(Number(pool.units))} {unit}</dd></div>}
    {content && <div><dt>Paket içeriği</dt><dd>{content}</dd></div>}
    <div><dt>{unit === "adet" ? "Ortalama alış maliyeti" : "Ortalama alış maliyeti (TL/" + unit + ")"}</dt><dd>{known ? averageText(pool) : "—"}</dd></div>
    <div><dt>Fiziki stok değeri</dt><dd>{known && pool.value !== null ? minorText(pool.value) : "—"}</dd></div>
    {!known && <p className="stock-state" role="note">{pool.state === "review" ? costStateLabel.review
      : pool.units < BigInt(0) ? costStateLabel.shortage : costStateLabel["unknown-cost"]}</p>}
    {product.ledger === "opening" && <p className="stock-state" role="note">{ledgerNotOpen}</p>}
    {product.stock?.legacyOpening && <p className="stock-state" role="note">Eski kayıttan açılış: değer eski birim maliyetten türetildi; değer mutabakatıyla doğrulayın.</p>}
  </dl>;
}

function useSubmit(close: () => void) {
  const [error, setError] = useState(""), [saving, setSaving] = useState(false), lock = useRef(false);
  async function run(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setSaving(true); setError("");
    try { await task(); close(); }
    catch (e) { setError(e instanceof Error ? e.message : "Kaydedilemedi."); throw e; }
    finally { lock.current = false; setSaving(false); }
  }
  return {error, setError, saving, run};
}

/**
 * Stok ekle (#112): gelen toplam adet ve bu girişin toplam KDV hariç alış maliyeti. Kayıttan önce giriş birim maliyeti,
 * güncel kalan adet/değer ve işlem sonrası adet, değer ve ortalama görünür. Arada stok değiştiyse sunucu güncel önizlemeyi
 * döner; pencere yeni değerleri gösterir ve yeniden onay ister.
 */
export function StockReceiptDialog({product, close, save, pack}: {product: DirectProduct; close: () => void; save: StockClient["save"];
  /** #119: kartın satış birimi ve paket içeriği (sınıflandırılmışsa); miktar bu birimde girilir. */
  pack?: {unit: string; content: number; path: string} | null}) {
  // Seçiciden gelince birim bilinir (`pack`). Kart satırından açılınca (pack verilmez) ürün yapısından okunur (#119 inceleme):
  // okunurken veya okuma başarısızken miktar alanı ve Kaydet kapalıdır (arayüzde ve gönderimde); hata yeniden denenebilir.
  // Başarılı yanıtta sınıflandırılmamış kart (of: null) adet cinsindendir.
  const packs = usePacks(pack === undefined ? [product.id] : []);
  const state: PackState = pack !== undefined ? {status: "ok", of: null} : packs.state(product.id);
  const of = state.status === "ok" ? state.of : null;
  const known = state.status === "ok";
  pack = pack !== undefined ? pack : of ? {unit: of.product.unit, content: of.product.content, path: [of.labels.main, of.labels.group, of.labels.external].join(" › ")} : null;
  const unitName = pack && pack.unit !== "ADT" ? pack.unit : null;
  const [units, setUnits] = useState("1"), [cost, setCost] = useState("");
  const [base, setBase] = useState<{revision: string; pool: Pool}>(() => ({revision: product.stock?.revision ?? "", pool: poolOfProduct(product)}));
  const [changed, setChanged] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const {error, setError, saving, run} = useSubmit(close);
  const n = Number(units), total = parseKurus(cost);
  const valid = Number.isSafeInteger(n) && n >= 1 && n <= 1_000_000_000 && total !== null;
  const after = valid ? applyReceipt(base.pool, BigInt(n), BigInt(total!)) : null;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!known) { setError("Kartın satış birimi okunamadı; miktar birimi bilinmeden stok girilmez."); return; }
    if (!valid) { setError(total === null ? "Toplam alış maliyetini 4.000,00 biçiminde girin. Ücretsiz girişte 0,00 yazın." : "Gelen toplam adedi tam sayı olarak girin."); return; }
    await run(() => save({action: "add-stock", id: product.id, revision: base.revision, requestId: requestId.current, units: n, totalCost: total!})
      .then(() => undefined)).catch(e => {
      if (e instanceof StockChangedError && e.current) {
        setBase({revision: e.current.revision, pool: {units: BigInt(e.current.units), value: parseMoney(e.current.value), state: e.current.costState as Pool["state"]}});
        setChanged(true);
      }
    });
  }
  const unit = valid && n > 0 ? minorText((BigInt(total!) * BigInt(2) + BigInt(n)) / (BigInt(2) * BigInt(n))) : "—";
  return <Dialog title="Stok ekle" onClose={close} freeze={saving}>
    <form onSubmit={submit} className="stock-receipt">
      <fieldset className="direct-fields" disabled={saving}>
        <p className="dialog-help">{product.name} · {product.sku}{pack?.path ? " · " + pack.path : ""}</p>
        {state.status === "loading" && <p className="dialog-help" role="status">Satış birimi okunuyor… Miktar birim bilinince girilir.</p>}
        {state.status === "error" && <p className="notice warning" role="alert">Kartın satış birimi okunamadı; miktar girilemez.
          <button className="text-btn" type="button" onClick={() => packs.retry(product.id)}>Tekrar dene</button></p>}
        <label className="field">{!known ? "Gelen miktar (birim bekleniyor)" : unitName ? "Gelen miktar (" + unitName + ")" : "Gelen toplam adet"}
          <input name="units" type="number" min={1} step={1} value={units} onChange={e => setUnits(e.target.value)} required disabled={!known}/></label>
        {pack && pack.content > 0 && <p className="dialog-help">Paket içeriği {pack.content} ADT (ayrı alan; miktar {pack.unit} cinsinden){valid ? " · bu giriş " + countText(n * pack.content) + " ADT" : ""}.</p>}
        <label className="field">Bu girişin toplam alış maliyeti (KDV hariç, TL)
          <input name="totalCost" inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} placeholder="4.000,00" required disabled={!known}/></label>
        <table className="stock-preview" aria-label="Stok önizlemesi"><thead><tr><th></th><th className="num">{unitName ? "Miktar (" + unitName + ")" : "Adet"}</th><th className="num">Değer</th><th className="num">Ortalama</th></tr></thead>
          <tbody>
            <tr><th scope="row">Güncel kalan</th><td className="num">{countText(Number(base.pool.units))}</td>
              <td className="num">{base.pool.state === "known" && base.pool.value !== null ? minorText(base.pool.value) : "Bekliyor"}</td><td className="num">{averageText(base.pool)}</td></tr>
            <tr><th scope="row">Bu giriş{unitName ? " (alış fiyatı TL/" + unitName + ")" : ""}</th><td className="num">{valid ? countText(n) : "—"}</td><td className="num">{valid ? minorText(BigInt(total!)) : "—"}</td><td className="num">{unit}</td></tr>
            <tr><th scope="row">İşlem sonrası</th><td className="num">{after ? countText(Number(after.units)) : "—"}</td>
              <td className="num">{after ? after.state === "known" && after.value !== null ? minorText(after.value) : "Bekliyor" : "—"}</td><td className="num">{after ? averageText(after) : "—"}</td></tr>
          </tbody></table>
        {after && after.state !== "known" && <p className="dialog-help">Kalan stokta değeri bilinmeyen birim var; yeni ortalama türetilemez. Giriş defterde saklanır; değer mutabakatıyla tamamlayın.</p>}
        {changed && <p className="notice warning" role="status">Stok bu arada değişti. Güncel kalan adet ve değerle önizlemeyi kontrol edip yeniden kaydedin.</p>}
        <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
          <button className="btn primary" type="submit" disabled={!known}>{state.status === "loading" ? "Birim okunuyor…" : saving ? "Kaydediliyor…" : changed ? "Güncel önizlemeyle kaydet" : "Kaydet"}</button></div>
      </fieldset>
      {error && <p className="inline-error" role="alert">{error}</p>}
    </form>
  </Dialog>;
}

/** Değer mutabakatı (#112): elde kalan adedin toplam değeri, belge/açıklamayla. Adet ve kayıtlı satışlar değişmez. */
export function RevalueDialog({product, close, save}: {product: DirectProduct; close: () => void; save: StockClient["save"]}) {
  const pool = poolOfProduct(product);
  const [value, setValue] = useState(pool.state === "known" && pool.value !== null ? (Number(pool.value) / 100).toLocaleString("tr-TR", {minimumFractionDigits: 2}) : "");
  const [note, setNote] = useState("");
  const {error, setError, saving, run} = useSubmit(close);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const total = parseKurus(value);
    if (total === null) { setError("Toplam stok değerini 6.218,18 biçiminde girin."); return; }
    if (note.trim().length < 3) { setError("Belge numarası veya açıklama yazın."); return; }
    await run(() => save({action: "revalue-stock", id: product.id, revision: product.stock?.revision ?? "", value: total, note}).then(() => undefined)).catch(() => undefined);
  }
  return <Dialog title="Değer mutabakatı" onClose={close} freeze={saving}>
    <form onSubmit={submit}><fieldset className="direct-fields" disabled={saving}>
      <p className="dialog-help">{product.name} · Elde {countText(Number(pool.units))} {stockUnit(product)}. Bu miktarın toplam KDV hariç alış değerini belgeye göre girin.
        Kayıtlı satış maliyetleri değişmez; değeri bilinmeden yapılmış eski satışlar “Maliyet bekliyor” kalır.</p>
      <label className="field">Kalan stokun toplam değeri (KDV hariç, TL)<input inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} required/></label>
      <label className="field">Belge veya açıklama<input value={note} onChange={e => setNote(e.target.value)} maxLength={300} required/></label>
      <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
        <button className="btn primary" type="submit">{saving ? "Kaydediliyor…" : "Kaydet"}</button></div>
    </fieldset>{error && <p className="inline-error" role="alert">{error}</p>}</form>
  </Dialog>;
}

const kindLabel: Record<string, string> = {opening: "Açılış", receipt: "Alım", sale: "Satış çıkışı", count: "Sayım farkı", return: "Fiziki dönüş",
  loss: "Stok kaybı", revalue: "Değer mutabakatı", "cost-fix": "Maliyet düzeltmesi"};
const safeNote = (note: string): {invoiceNo?: string} => { try { const v = JSON.parse(note); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
const sourceLabel = (m: StockMovement) => {
  if (m.sourceType === "direct-sale" || m.sourceType === "cancel") return "Doğrudan satış " + (m.sourceRef ? "DS-" + m.sourceRef.replaceAll("-", "").slice(0, 12).toUpperCase() : "");
  if (m.sourceType === "shop-order" || m.sourceType === "stock-return")
    return (salesNames[m.sourceChannel as SalesChannel] ?? m.sourceChannel) + " · " + (m.sourceAccount ?? "") + " · " + (m.sourceRef ?? "");
  return ({migration: "Eski kayıttan açılış", form: "Panel", excel: "Excel", reconcile: "Mutabakat", review: "Kronolojik düzeltme",
    "legacy-sync": "Eski sürüm yazımı (deftere aktarıldı)", purchase: "Satın alma faturası" + (m.note ? (n => n.invoiceNo ? " " + n.invoiceNo : "")(safeNote(m.note)) : "")} as Record<string, string>)[m.sourceType] ?? m.sourceType;
};

/** Kartın stok hareketleri (yeniden eskiye, sayfalı); satış satırından siparişe gidilir. */
export function MovementsDialog({product, close}: {product: DirectProduct; close: () => void}) {
  const links = useStockLinks();
  const [items, setItems] = useState<StockMovement[]>([]), [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const client = links?.client?.movements;
  async function fetchPage(before: number | null) {
    if (!client) throw new Error("Hareketler okunamıyor.");
    return client(product.id, before);
  }
  function apply(before: number | null, page: {items: StockMovement[]; next: number | null}) {
    setItems(prev => before === null ? page.items : [...prev, ...page.items]); setNext(page.next); setState("ready");
  }
  async function load(before: number | null) {
    setState("loading");
    try { apply(before, await fetchPage(before)); } catch { setState("error"); }
  }
  // İlk sayfa: kart kimliği değişince baştan yüklenir; kapanan pencereye geç yanıt yazılmaz.
  useEffect(() => {
    let live = true;
    if (!client) { queueMicrotask(() => { if (live) setState("error"); }); return () => { live = false; }; }
    client(product.id, null).then(page => { if (live) { setItems(page.items); setNext(page.next); setState("ready"); } },
      () => { if (live) setState("error"); });
    return () => { live = false; };
  }, [client, product.id]);
  return <Dialog title={"Stok hareketleri · " + product.name} onClose={close} className="stock-movements-dialog">
    <p className="dialog-help">{product.sku} · Tutarlar KDV hariç TRY. Hareketler değişmez; düzeltmeler ayrı hareket olarak görünür.</p>
    <ol className="stock-movements" aria-label="Stok hareketleri">{items.map(m => <li key={m.id} data-kind={m.kind}>
      <div><strong>{kindLabel[m.kind] ?? m.kind}</strong> <small>{dateTime(m.occurredAt, {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"})}
        {m.recordedAt !== m.occurredAt && " · kayıt " + dateTime(m.recordedAt, {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"})}</small>
        <small>{sourceLabel(m)}</small>
        {m.reason && <small className="stock-state">{costStateLabel[m.reason] ?? m.reason}</small>}</div>
      <div className="num">
        {m.units !== 0 && <b>{(m.units > 0 ? "+" : "−") + countText(Math.abs(m.units))} {stockUnit(product)}</b>}
        {m.kind === "sale" && <small>Maliyet {m.costState === "final" ? kurusText(m.cost) : "bekliyor"}</small>}
        {(m.kind === "receipt" || m.kind === "opening" || m.kind === "return") && <small>Tutar {m.value === null ? "bilinmiyor" : kurusText(m.value)}</small>}
        {(m.kind === "loss" || m.kind === "cost-fix" || m.kind === "revalue" || (m.kind === "count" && m.units < 0)) && <small>{m.kind === "revalue" ? "Yeni değer" : "Tutar"} {kurusText(m.cost)}</small>}
        <small>Sonra {countText(m.unitsAfter)} {stockUnit(product)} · {m.stateAfter === "known" ? kurusText(m.valueAfter) : "değer bekliyor"}</small>
        {(m.sourceType === "shop-order" || m.sourceType === "direct-sale") && links?.openOrder && m.sourceRef &&
          <button className="text-btn" type="button" onClick={() => links.openOrder!(m.sourceType === "direct-sale" ? "manual" : m.sourceChannel ?? "", m.sourceAccount ?? "", m.sourceRef!)}>Siparişi aç</button>}
        {m.sourceType === "purchase" && m.sourceRef && links?.openInvoice &&
          <button className="text-btn" type="button" onClick={() => links.openInvoice!(m.sourceRef!)}>Faturayı aç</button>}
      </div></li>)}</ol>
    {state === "loading" && <p className="dialog-help" role="status">Hareketler yükleniyor…</p>}
    {state === "error" && <p className="inline-error" role="alert">Hareketler yüklenemedi. <button className="text-btn" type="button" onClick={() => void load(null)}>Tekrar dene</button></p>}
    {state === "ready" && !items.length && <p className="dialog-help">Bu kartta henüz stok hareketi yok.</p>}
    <div className="dialog-actions">{next !== null && state === "ready" && <button className="btn subtle" type="button" onClick={() => void load(next)}>Daha eski hareketler</button>}
      <button className="btn primary" type="button" onClick={close}>Kapat</button></div>
  </Dialog>;
}

/**
 * Kronolojik düzeltme (#112): geç gelen satış veya maliyetsiz açılış nedeniyle bekleyen tahsislerin önizlemesi. Kesinleşmiş
 * tahsisler değişmez; fark yalnız gösterilir ve belgeye yazılır. Onayla bekleyenler belgeli düzeltme hareketi alır.
 */
export function ResolveDialog({product, close, save}: {product: DirectProduct; close: () => void; save: StockClient["save"]}) {
  const links = useStockLinks();
  const [opening, setOpening] = useState(""), [note, setNote] = useState("");
  const [preview, setPreview] = useState<SimulationReply | null>(null), [loading, setLoading] = useState(false);
  const {error, setError, saving, run} = useSubmit(close);
  async function simulate() {
    const value = opening.trim() ? parseKurus(opening) : null;
    if (opening.trim() && value === null) { setError("Açılış değerini 6.000,00 biçiminde girin."); return; }
    if (!links?.client?.simulate) { setError("Önizleme alınamadı."); return; }
    setLoading(true); setError("");
    try { setPreview(await links.client.simulate(product.id, value)); }
    catch (e) { setError(e instanceof Error ? e.message : "Önizleme alınamadı."); }
    finally { setLoading(false); }
  }
  // Açılışta bir kez (açılış değeri girilmeden) önizlenir; kapanan pencereye geç yanıt yazılmaz.
  const simulateClient = links?.client?.simulate;
  useEffect(() => {
    let live = true;
    simulateClient?.(product.id, null).then(r => { if (live) setPreview(r); }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : "Önizleme alınamadı."); });
    return () => { live = false; };
  }, [simulateClient, product.id, setError]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!preview?.resolvable) { setError("Önce çözülebilir bir önizleme alın."); return; }
    if (note.trim().length < 3) { setError("Belge numarası veya açıklama yazın."); return; }
    await run(() => save({action: "resolve-stock", id: product.id, revision: preview.revision, openingValue: opening.trim() ? parseKurus(opening) : null, note})
      .then(() => undefined)).catch(() => void simulate());
  }
  const pendingExits = preview?.exits.filter(x => x.state !== "final") ?? [];
  const differences = preview?.exits.filter(x => x.difference !== null && x.difference !== "0") ?? [];
  return <Dialog title="Kronolojik maliyet düzeltmesi" onClose={close} freeze={saving}>
    <form onSubmit={submit}><fieldset className="direct-fields" disabled={saving}>
      <p className="dialog-help">{product.name} · Hareketler olay tarihine göre yeniden hesaplanır. Kesinleşmiş satış maliyetleri değişmez; farkları belgeye yazılır.</p>
      <label className="field">Maliyetsiz açılışın değeri (isteğe bağlı, KDV hariç TL)<input inputMode="decimal" value={opening} onChange={e => setOpening(e.target.value)}/></label>
      <button className="btn subtle" type="button" onClick={() => void simulate()} disabled={loading}>{loading ? "Hesaplanıyor…" : "Önizlemeyi yenile"}</button>
      {preview && <div className="stock-simulation" role="status">
        <p>{preview.resolvable ? "Bekleyen " + countText(pendingExits.length) + " tahsis çözülebilir." : "Hareketler bilinen tutarla yeniden hesaplanamıyor (maliyetsiz açılış, açık veya kaynağı belirsiz artı sayım)."}</p>
        <ul>{pendingExits.map(x => <li key={x.id}>Bekleyen çıkış → {kurusText(x.simulated)}</li>)}
          {differences.map(x => <li key={x.id}>Kesinleşmiş çıkış farkı (değişmez): {kurusText(x.difference)}</li>)}</ul>
        <p>Düzeltme sonrası stok değeri: {preview.pool.value === null ? "bekliyor" : kurusText(preview.pool.value)} · şu an {preview.current.value === null ? "bekliyor" : kurusText(preview.current.value)}</p>
      </div>}
      <label className="field">Belge veya açıklama<input value={note} onChange={e => setNote(e.target.value)} maxLength={300} required/></label>
      <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
        <button className="btn primary" type="submit" disabled={!preview?.resolvable}>{saving ? "Kaydediliyor…" : "Düzeltmeyi kaydet"}</button></div>
    </fieldset>{error && <p className="inline-error" role="alert">{error}</p>}</form>
  </Dialog>;
}

/** Depoya dönüş (#112): satılabilir ürün orijinal tahsis payıyla stoğa döner; dönmeyen ürün stok kaybına yazılır. */
export function ReturnStockDialog({allocation, close, save}: {allocation: StockAllocation; close: () => void; save: StockClient["save"]}) {
  const open = allocation.units - allocation.returnedUnits - allocation.lostUnits;
  const [units, setUnits] = useState(String(open)), [sellable, setSellable] = useState<boolean | null>(null), [note, setNote] = useState("");
  const requestId = useRef(crypto.randomUUID());
  const {error, setError, saving, run} = useSubmit(close);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const n = Number(units);
    if (!Number.isSafeInteger(n) || n < 1 || n > open) { setError("1 ile " + open + " arasında adet girin."); return; }
    if (sellable === null) { setError("Ürünün satılabilir stoğa dönüp dönmediğini seçin."); return; }
    if (note.trim().length < 3) { setError("İade/teslim alma belgesi veya açıklama yazın."); return; }
    await run(() => save({action: "return-stock", allocation: allocation.key, requestId: requestId.current, units: n, sellable, note}).then(() => undefined)).catch(() => undefined);
  }
  return <Dialog title="Depoya dönüşü kaydet" onClose={close} freeze={saving}>
    <form onSubmit={submit}><fieldset className="direct-fields" disabled={saving}>
      <p className="dialog-help">{allocation.sku} · Stoktan çıkan {countText(allocation.units)} adet, açık {countText(open)} adet. Para iadesi ayrı bir olaydır; burada depoya kabulü kaydedersiniz.</p>
      <label className="field">Teslim alınan adet<input type="number" min={1} max={open} step={1} value={units} onChange={e => setUnits(e.target.value)} required/></label>
      <fieldset className="radio-row"><legend>Ürün durumu</legend>
        <label><input type="radio" name="sellable" checked={sellable === true} onChange={() => setSellable(true)}/> Satılabilir stoğa döndü (orijinal maliyetle)</label>
        <label><input type="radio" name="sellable" checked={sellable === false} onChange={() => setSellable(false)}/> Satılabilir değil (stok kaybı)</label></fieldset>
      <label className="field">Belge veya açıklama<input value={note} onChange={e => setNote(e.target.value)} maxLength={300} required/></label>
      <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
        <button className="btn primary" type="submit">{saving ? "Kaydediliyor…" : "Kaydet"}</button></div>
    </fieldset>{error && <p className="inline-error" role="alert">{error}</p>}</form>
  </Dialog>;
}

/** Sipariş detayındaki stok bölümü: satılan malın maliyeti, kaynağı, hareket bağlantısı ve depoya dönüş. */
export function OrderStock({channel, account, number, saleId, onLeave}: {channel: string; account: string; number: string; saleId?: string;
  /** Stok hareketlerine geçmeden önce sipariş penceresini kapatır (pencereler üst üste açılmaz). */
  onLeave?: () => void}): ReactNode {
  const links = useStockLinks();
  const [returning, setReturning] = useState<StockAllocation | null>(null);
  if (!links?.summary) return null;
  const items = links.summary.allocations.filter(a => saleId ? a.source === "direct" && a.ref === saleId
    : a.source === "shop" && a.channel === channel && a.account === account && a.ref === number);
  if (!items.length) return null;
  const name = (id: string) => links.products.find(p => p.id === id)?.name ?? "";
  return <section className="order-detail-section" aria-labelledby="order-detail-stock"><h3 id="order-detail-stock">Fiziki stok</h3>
    <ul className="order-stock">{items.map(a => <li key={a.key}>
      <div><strong>{name(a.productId) || a.sku}</strong><small>{a.sku} · {countText(a.units)} adet stoktan çıktı</small>
        <small>Satılan malın maliyeti {a.state === "final" ? kurusText(a.cost) : "bekliyor"} · Kaynak: {a.state === "final" ? "Fiziki stok ortalaması" : costStateLabel[a.reason ?? ""] ?? "Maliyet bekliyor"}</small>
        {(a.returnedUnits > 0 || a.lostUnits > 0) && <small>{a.returnedUnits ? countText(a.returnedUnits) + " adet depoya döndü (" + kurusText(a.returnedCost) + ")" : ""}
          {a.lostUnits ? (a.returnedUnits ? " · " : "") + countText(a.lostUnits) + " adet stok kaybı (" + kurusText(a.lostCost) + ")" : ""}</small>}</div>
      <div className="order-stock-actions">
        <button className="text-btn" type="button" onClick={() => { onLeave?.(); links.openMovements(a.productId); }}>Stok hareketleri</button>
        {a.source === "shop" && links.client && a.units - a.returnedUnits - a.lostUnits > 0 &&
          <button className="text-btn" type="button" onClick={() => setReturning(a)}>Depoya dönüş</button>}
      </div></li>)}</ul>
    {returning && links.client && <ReturnStockDialog allocation={returning} close={() => setReturning(null)} save={links.client.save}/>}
  </section>;
}

/** Panelin stok tahsisi rapor girdileri (#112): doğrudan satış kârı ve giderleri aynı kesin tutarla hesaplanır. */
export function useStockEntries(): ReportEntry[] {
  const links = useStockLinks();
  const summary = links?.summary, products = links?.products;
  return useMemo(() => summary && products ? stockReportEntries(summary, new Map(products.map(p => [p.id, p.sku]))) : [], [summary, products]);
}
/** Satır maliyet kaynağı metni. */
export function costSourceText(source: {kinds: string[]; reasons: string[]} | undefined): string {
  if (!source || !source.kinds.length) return "—";
  if (source.kinds.includes("pending")) return source.reasons.map(r => costStateLabel[r] ?? r).join(" · ") || "Maliyet bekliyor";
  const names: Record<string, string> = {stock: "Fiziki stok ortalaması (tahsis)", legacy: "Geçiş öncesi kayıt (dönemsel/siparişe özel maliyet)", none: "Gönderilen adet yok"};
  return source.kinds.map(k => names[k] ?? k).join(" + ");
}
