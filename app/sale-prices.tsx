"use client";
// Ürünler ve stok › Satış fiyatları (#98). Satır kaynağı fiziki ürün kartıdır (`DirectPanel.products`): fiziki adet, kartın KDV
// dahil TRY satış fiyatı (`set-price`) ve Piyasa Analizi’nin bu karta yazdığı son kontrol (`market_checks`). Açılış, arama ve
// sayfa değişimi sağlayıcıya istek göndermez; yalnız satırdaki "Yenile" o ürünü sorgular. Tutarlar sunucuda hesaplanır.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CircleAlert, ExternalLink, Info, RefreshCw, Tags } from "lucide-react";
import type { DirectProduct } from "@/lib/commerce/direct-sale";
import { minor } from "@/lib/commerce/management";
import { countText, dateTime, type Product } from "@/lib/commerce/model";
import { money, parseMinor, type MarketCheck } from "@/lib/commerce/profit";
import { Pagination, SearchBox } from "./list-controls";
import type { MarketClient } from "./market-client";

export type PriceCommand = {action: "set-price"; id: string; revision: string; price: number};
/** Fiyatı kaydeder ve bu yazmanın revizyonunu döner; başka oturumda değişen kartta (409) hata atar. */
export type SavePrice = (command: PriceCommand) => Promise<string>;

const pageSize = 12;
const fold = (s: string) => s.toLocaleLowerCase("tr-TR").normalize("NFC").trim();
const inputText = (n: number | null) => n === null ? "" : (n / 100).toLocaleString("tr-TR", {minimumFractionDigits: 2, useGrouping: false});
const when = (t: number) => dateTime(t, {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"});

/** Arama: ürün adı, SKU veya barkod (büyük/küçük harf duyarsız). */
export function matchesSearch(card: Pick<DirectProduct, "name" | "sku" | "barcode">, q: string) {
  const term = fold(q);
  return !term || [card.name, card.sku, card.barcode ?? ""].some(v => fold(v).includes(term));
}
/** Fiziki kartı olmayan mağaza ilanları (SKU başına bir kez): kart eklenince listeye gelir. */
export function unlinkedSkus(cards: Pick<DirectProduct, "sku">[], listings: Pick<Product, "sku" | "channel">[]) {
  const own = new Set(cards.map(c => c.sku));
  return new Set(listings.filter(l => l.channel !== "manual" && l.sku && !own.has(l.sku)).map(l => l.sku)).size;
}
/** Fiyat girişi: 799,90 biçiminde, sıfırdan büyük; değişmemişse null (kaydedilecek bir şey yok). */
export function priceChange(current: number | null, text: string): {error: string} | {price: number} | null {
  const price = parseMinor(text);
  if (price === null || price <= 0) return {error: "Satış fiyatını 799,90 biçiminde girin."};
  return price === current ? null : {price};
}

type Refresh = {busy: boolean; error: string};

/** loaded: toplu okuma durumu; okuma bitmeden veya başarısızken kayıtsız kart "Henüz kontrol edilmedi" sayılmaz. */
function MarketCell({check, loaded, refresh, onRefresh, name}: {check: MarketCheck | undefined; loaded: "loading" | "ready" | "error";
  refresh: Refresh | undefined; onRefresh: () => void; name: string}) {
  return <div className="price-market">
    {!check ? loaded === "ready" ? <span className="insight-muted" data-market="unchecked">Henüz kontrol edilmedi</span>
      : <span className="insight-muted" data-market={loaded}>{loaded === "loading" ? "Kayıtlı sonuç okunuyor…" : "Kayıtlı sonuç okunamadı"}</span>
      : check.status === "found" ? <span data-market="found"><strong>{money(check.total!, "TRY")}</strong>
        <small>{check.seller ?? "Satıcı adı yok"}{check.shipping ? " · " + money(check.price!, "TRY") + " + " + money(check.shipping, "TRY") + " kargo" : " · kargo dahil"}</small>
        <small>Son kontrol {when(check.checkedAt)}</small>
        {check.link && <a href={check.link} target="_blank" rel="noopener noreferrer">Teklif<ExternalLink size={12} aria-hidden="true"/>
          <span className="sr-only"> (yeni sekmede açılır)</span></a>}</span>
      : <span data-market="none"><b>Doğrulanmış teklif yok</b><small>Son kontrol {when(check.checkedAt)}</small>
        {check.note && <small>{check.note}</small>}</span>}
    {refresh?.error && <small className="price-error" role="alert"><CircleAlert size={13} aria-hidden="true"/>Yenileme başarısız: {refresh.error}
      {check && " Önceki sonuç korunuyor."}</small>}
    <button type="button" className="btn subtle price-refresh" onClick={onRefresh} disabled={refresh?.busy} aria-label={name + " piyasa fiyatını yenile"}>
      <RefreshCw size={14} aria-hidden="true" className={refresh?.busy ? "spin" : undefined}/>{refresh?.busy ? "Kontrol ediliyor…" : "Yenile"}</button>
  </div>;
}

/**
 * saved ve problem üst bileşende satır kimliğiyle tutulur: kayıt veya 409 çakışmasından sonra panel yeniden okunup hücre
 * güncel fiyatla yeniden kurulsa da "Kaydedildi" ya da hata uyarısı görünür kalır (#98 inceleme 4873690793).
 */
function PriceCell({card, save, saved, setSaved, problem, setProblem}: {card: DirectProduct; save: SavePrice; saved: boolean;
  setSaved: (saved: boolean) => void; problem: string; setProblem: (problem: string) => void}) {
  const current = minor(card.price);
  const [text, setText] = useState(inputText(current)), [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const change = priceChange(current, text);
    if (!change) { setProblem(""); return; }
    if ("error" in change) { setProblem(change.error); return; }
    setBusy(true); setProblem(""); setSaved(false);
    try { await save({action: "set-price", id: card.id, revision: card.revision, price: change.price}); setSaved(true); }
    catch (err) { setProblem(err instanceof Error ? err.message : "Satış fiyatı kaydedilemedi."); }
    finally { setBusy(false); }
  }
  const dirty = text.trim() !== inputText(current);
  return <form className="price-edit" onSubmit={submit}>
    <label><span className="sr-only">{card.name} satış fiyatı (KDV dahil, TRY)</span>
      <input inputMode="decimal" value={text} onChange={e => { setText(e.target.value); setSaved(false); setProblem(""); }} aria-invalid={!!problem || undefined}/></label>
    <button type="submit" className="btn primary" disabled={busy || !dirty}>{busy ? "Kaydediliyor…" : "Kaydet"}</button>
    {problem ? <small className="price-error" role="alert">{problem}</small>
      : saved ? <small className="price-saved" role="status">Kaydedildi</small> : <small className="insight-muted">KDV dahil</small>}
  </form>;
}

export default function SalePrices({cards, listings, market, save}: {cards: DirectProduct[]; listings: Product[]; market: MarketClient; save: SavePrice}) {
  const [q, setQ] = useState(""), [page, setPage] = useState(1);
  const [checks, setChecks] = useState<Map<string, MarketCheck>>(new Map());
  const [load, setLoad] = useState<{status: "loading" | "ready"} | {status: "error"; message: string}>({status: "loading"});
  const [refresh, setRefresh] = useState<Record<string, Refresh>>({});
  // Son kaydedilen satır: kayıttan sonra hücre güncel fiyatla yeniden kurulsa da "Kaydedildi" görünür kalır.
  const [savedId, setSavedId] = useState<string | null>(null);
  // Satır başına kayıt hatası (ör. 409 çakışma): hücre yeniden kurulsa da uyarı kaybolmaz.
  const [problems, setProblems] = useState<Record<string, string>>({});
  // Satır başına en son yenileme isteği: geciken eski yanıt yeni sonucun üzerine yazılmaz (sunucu da aynı kuralı uygular).
  const latest = useRef(new Map<string, number>()), controllers = useRef(new Map<string, AbortController>());
  // Bu açılışta satır yenilemesinden özet almış kartlar: toplu okuma bunların üzerine yazmaz. (`checkedAt` sağlayıcının işlem
  // zamanı olabildiğinden sıralama için kullanılmaz.)
  const refreshed = useRef(new Set<string>());
  useEffect(() => {
    let live = true;
    // Toplu okuma satır bazında birleştirilir: okuma sürerken satır yenilemesi sonuç getirdiyse o korunur, yanıtta olmayan
    // kart silinmez (#98 inceleme 4873690788).
    market.checks().then(list => {
      if (!live) return;
      setChecks(m => {
        const next = new Map(m);
        for (const c of list) if (!refreshed.current.has(c.productId)) next.set(c.productId, c);
        return next;
      });
      setLoad({status: "ready"});
    },
      (e: unknown) => { if (live) setLoad({status: "error", message: e instanceof Error ? e.message : "Piyasa özetleri yüklenemedi."}); });
    const pending = controllers.current;
    return () => { live = false; for (const c of pending.values()) c.abort(); };
  }, [market]);

  async function refreshRow(card: DirectProduct) {
    const seq = (latest.current.get(card.id) ?? 0) + 1;
    latest.current.set(card.id, seq);
    controllers.current.get(card.id)?.abort();
    const controller = new AbortController();
    controllers.current.set(card.id, controller);
    setRefresh(r => ({...r, [card.id]: {busy: true, error: ""}}));
    let error = "";
    try {
      const {ok, reply} = await market.refresh(card.id, controller.signal);
      if (latest.current.get(card.id) !== seq) return;
      if (reply?.check) { refreshed.current.add(card.id); setChecks(m => new Map(m).set(card.id, reply.check!)); }
      if (!ok) error = reply?.error || "Fiyat arama servisine şu an ulaşılamıyor.";
    } catch {
      if (latest.current.get(card.id) !== seq) return;
      error = "Bağlantınızı kontrol edip yeniden deneyin.";
    }
    setRefresh(r => ({...r, [card.id]: {busy: false, error}}));
  }

  const rows = useMemo(() => cards.filter(c => matchesSearch(c, q)), [cards, q]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize)), current = Math.min(page, pages);
  const unlinked = unlinkedSkus(cards, listings);
  return <section className="panel insight-table-panel sale-prices" aria-labelledby="satis-fiyatlari-title">
    <div className="insight-head">
      <h2 id="satis-fiyatlari-title"><Tags size={19} aria-hidden="true"/> Satış fiyatları</h2>
      <p>Her fiziki ürünün adedi, kendi satış fiyatınız (KDV dahil, TRY) ve Piyasa Analizi’nin bulduğu en düşük doğrulanmış kargo dahil fiyat. Kaydettiğiniz fiyat yeni fiziki doğrudan satışta varsayılan gelir; stok, mağaza ilan fiyatları ve geçmiş satışlar değişmez.</p>
    </div>
    {load.status === "error" && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{load.message} Satırdaki Yenile ile ürün bazında kontrol edebilirsiniz.</p>}
    {unlinked > 0 && <p className="insight-hint" data-sale-prices="unlinked"><Info size={13} aria-hidden="true"/> {countText(unlinked)} SKU yalnız mağaza ilanında var; Envanter’de fiziki kartı eklenip SKU eşleşince burada görünür.</p>}
    {!cards.length ? <p className="notice info"><Info size={17} aria-hidden="true"/>Fiziki ürün kartı yok. Envanter sekmesinden fiziki ürün ekleyin.</p> : <>
      <SearchBox q={q} setQ={value => { setQ(value); setPage(1); }} placeholder="Ürün adı, SKU veya barkod ara"/>
      {rows.length ? <div className="insight-scroll"><table className="insight-table price-table">
        <thead><tr><th scope="col">Ürün / SKU</th><th scope="col">Fiziki stok</th><th scope="col">Satış fiyatım</th><th scope="col">En düşük piyasa fiyatı</th></tr></thead>
        <tbody>{rows.slice((current - 1) * pageSize, current * pageSize).map(card => <tr key={card.id} data-sku={card.sku}>
          <th scope="row">{card.name}<small className="mono">{card.sku}{card.barcode ? " · " + card.barcode : ""}</small></th>
          <td data-label="Fiziki stok">{card.countedAt === null ? <span className="insight-muted">Sayım bekliyor</span> : <>{countText(card.quantity)} adet</>}
            {card.shortage > 0 && <small className="loss">{countText(card.shortage)} adet eksik</small>}</td>
          {/* Kayıtlı fiyat değişince (kayıt veya panel yenilemesi) giriş güncel fiyatla yeniden kurulur. */}
          <td data-label="Satış fiyatım"><PriceCell key={card.price ?? "yok"} card={card} save={save} saved={savedId === card.id}
            setSaved={on => setSavedId(on ? card.id : id => id === card.id ? null : id)} problem={problems[card.id] ?? ""}
            setProblem={text => setProblems(p => ({...p, [card.id]: text}))}/></td>
          <td data-label="En düşük piyasa fiyatı"><MarketCell check={checks.get(card.id)} loaded={load.status} refresh={refresh[card.id]} onRefresh={() => void refreshRow(card)} name={card.name}/></td>
        </tr>)}</tbody>
      </table></div> : <p className="insight-muted">Aramaya uyan ürün yok.</p>}
      <Pagination page={current} setPage={setPage} total={rows.length} size={pageSize}/>
      <p className="insight-hint">Piyasa fiyatı yalnız aynı ürün ve varyantla kesin eşleşen, kargosu bilinen TRY tekliflerinden gelir; kontrol kartın barkoduyla (yoksa ürün adıyla) yapılır. Piyasa Analizi’nde Kendi ürünüm ile yapılan aynı arama da bu kayda yansır.</p>
    </>}
  </section>;
}
