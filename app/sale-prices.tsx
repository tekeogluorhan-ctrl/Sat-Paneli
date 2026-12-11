"use client";
// Ürünler ve stok › Satış fiyatları (#98, #100). Satır kaynağı fiziki ürün kartıdır (`DirectPanel.products`): fiziki adet,
// kartın KDV dahil TRY satış fiyatı (`set-price`) ve Piyasa Analizi’nin bu karta yazdığı son kontrol (`market_checks`).
// Açılış, arama, sayfa değişimi ve teklif detaylarını açmak sağlayıcıya istek göndermez; yalnız satırdaki "Yenile" o ürünü,
// "Tümünü yenile" (#100) bütün fiziki kartları sırayla sorgular. Toplu yenileme satış fiyatına yazmaz. "Piyasa fiyatına
// eşitle" (#100) kayıtlı son kontrolün doğrulanmış en düşük toplamını kullanıcı onayıyla kartın satış fiyatı yapar; sunucu
// tutarı kayıtlı kontrolle yeniden denetler. Tutarlar sunucuda hesaplanır.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronDown, CircleAlert, CircleDollarSign, ExternalLink, Info, ListChecks, RefreshCw, SlidersHorizontal, Tags, X } from "lucide-react";
import type { DirectProduct } from "@/lib/commerce/direct-sale";
import { minor } from "@/lib/commerce/management";
import { safeLink } from "@/lib/commerce/market";
import { countText, dateTime, type Product } from "@/lib/commerce/model";
import {
  defaultTolerance, maxLowerBp, maxUpperBp, money, parseMinor, parsePercentBp, percentText, priceGap, priceReview, toleranceRange, toleranceText,
  type MarketCheck, type MarketOfferLine, type PriceGap, type PriceTolerance,
} from "@/lib/commerce/profit";
import { Pagination, SearchBox } from "./list-controls";
import type { MarketClient } from "./market-client";
import { Dialog } from "./panel-ui";

export type PriceCommand = {action: "set-price"; id: string; revision: string; price: number} |
  /** #100: kayıtlı son kontrolün doğrulanmış en düşük kargo dahil toplamı (kuruş); sunucu yeniden denetler. */
  {action: "match-market"; id: string; revision: string; total: number; check: number} |
  /** #102: kartın özel tolerans aralığı (baz puan); `revision` mevcut özel ayarın revizyonu ya da null. Fiyata yazmaz. */
  {action: "set-tolerance"; id: string; revision: string | null; lowerBp: number; upperBp: number} |
  {action: "reset-tolerance"; id: string; revision: string};
/** Fiyatı kaydeder ve bu yazmanın revizyonunu döner; başka oturumda değişen kartta veya değişen teklifte (409) hata atar. */
export type SavePrice = (command: PriceCommand) => Promise<string>;

const pageSize = 12;
const fold = (s: string) => s.toLocaleLowerCase("tr-TR").normalize("NFC").trim();
const inputText = (n: number | null) => n === null ? "" : (n / 100).toLocaleString("tr-TR", {minimumFractionDigits: 2, useGrouping: false});
const when = (t: number) => dateTime(t, {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"});
/** Toplu yenilemeyi durduran sağlayıcı ve oturum hataları: kalan satırlar sorgulanmaz. */
const stopCodes = new Set(["quota", "not_configured", "provider_auth", "unauthorized"]);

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
/**
 * Piyasa fiyatına eşitleme hedefi (#100): yalnız `found` kontrolün en düşük doğrulanmış toplamı. Teklif yoksa, tutar
 * mevcut fiyata eşitse veya kontrol ya da kayıt sürüyorsa eylem yoktur (null, gerekçesiyle).
 */
export function matchTarget(card: Pick<DirectProduct, "price">, check: MarketCheck | undefined, busy: boolean): {total: number; check: number} | {reason: string} {
  if (busy) return {reason: "Kontrol veya kayıt sürüyor."};
  if (check?.status !== "found" || check.total === null || check.checkRevision === undefined) return {reason: "Doğrulanmış teklif yok."};
  if (minor(card.price) === check.total) return {reason: "Satış fiyatı piyasa fiyatına eşit."};
  return {total: check.total, check: check.checkRevision};
}

/**
 * Ekrandaki piyasa özetleri. Sıra önce sunucudaki kaydın kimliğiyle (`checkRevision`, yazıldıkça artan `started_at`) belirlenir
 * (#100 inceleme 4886739197): daha yeni kayıt, onu getiren istek ne zaman başlamış olursa olsun uygulanır; daha eski kayıt
 * hiçbir zaman yeni kaydın yerine geçmez. Böylece açılışta geciken GET yeni satır sonucunu ezmez (#98 inceleme 4873690788),
 * çakışmadan sonra başlatılan GET daha önce yenilenmiş kartın güncel özetini getirir (#100 inceleme 4886598620) ve bu GET'ten
 * önce başlamış ama daha yeni kaydı yazan POST'un sonucu da ekrana yansır. Kimliği olmayan özette istek başlangıç damgası
 * (`from`) kullanılır. Yanıtta olmayan kartın özeti silinmez.
 */
export type CheckBook = {checks: Map<string, MarketCheck>; from: Map<string, number>};
export const emptyBook = (): CheckBook => ({checks: new Map(), from: new Map()});
function accepts(book: CheckBook, c: MarketCheck, stamp: number, sameStamp: boolean) {
  const prior = book.checks.get(c.productId), from = book.from.get(c.productId) ?? -Infinity;
  if (prior?.checkRevision !== undefined && c.checkRevision !== undefined && prior.checkRevision !== c.checkRevision)
    return c.checkRevision > prior.checkRevision;
  return sameStamp ? stamp >= from : stamp > from;
}
export function mergeRead(book: CheckBook, list: MarketCheck[], stamp: number): CheckBook {
  const checks = new Map(book.checks), from = new Map(book.from);
  for (const c of list) if (accepts({checks, from}, c, stamp, false)) { checks.set(c.productId, c); from.set(c.productId, Math.max(stamp, from.get(c.productId) ?? -Infinity)); }
  return {checks, from};
}
export function mergeRow(book: CheckBook, check: MarketCheck, stamp: number): CheckBook {
  if (!accepts(book, check, stamp, true)) return book;
  return {checks: new Map(book.checks).set(check.productId, check), from: new Map(book.from).set(check.productId, Math.max(stamp, book.from.get(check.productId) ?? -Infinity))};
}

/**
 * Eşitleme penceresinin durumu (#100 inceleme 4886739201). none: doğrulanmış teklif yok; checking: kartın piyasa sorgusu
 * (tekli veya toplu yenileme) sürüyor, onay ve kayıt kapalı; changed: açıldığından beri teklif, kontrol kimliği veya kart
 * revizyonu değişti, yeni teklif görülüp yeniden onaylanmalı; ready: gösterilen teklif onaylanabilir.
 */
export function matchGate({approved, total, check, revision, checking}: {approved: {total: number | null; check: number | null; revision: string};
  total: number | null; check: number | null; revision: string; checking: boolean}): "none" | "checking" | "changed" | "ready" {
  if (total === null || check === null) return "none";
  if (checking) return "checking";
  return approved.total !== total || approved.check !== check || approved.revision !== revision ? "changed" : "ready";
}
/** Teklif detayı bağlantısı: yalnız güvenli https bağlantısı gösterilir. */
export const offerHref = (link: string | null) => link ? safeLink(link) : null;

/** Kartın etkin toleransı (#102): özel ayar yoksa −%5 / +%5. */
export const cardTolerance = (card: Pick<DirectProduct, "tolerance">): PriceTolerance =>
  card.tolerance ? {lowerBp: card.tolerance.lowerBp, upperBp: card.tolerance.upperBp} : defaultTolerance;
/** Kayıtlı satış fiyatı (geçici giriş değil) ile piyasa özeti farkı ve gözden geçirme durumu (#102). */
export function cardReview(card: Pick<DirectProduct, "price" | "tolerance">, check: MarketCheck | undefined) {
  const gap = priceGap(minor(card.price), check), tolerance = cardTolerance(card);
  return {gap, tolerance, review: priceReview(gap, tolerance)};
}
/** Fark metni: "₺24,32 · %5,52 üstünde". */
export function gapText(gap: PriceGap): string {
  if (gap.status === "no-price") return "Satış fiyatı girilmemiş; fark hesaplanmadı";
  if (gap.status === "no-offer") return "Karşılaştırılabilir teklif yok; fark hesaplanmadı";
  if (gap.status === "equal") return "Piyasa fiyatıyla eşit";
  return money(gap.diff, "TRY") + " · " + percentText(gap.pctBp) + (gap.status === "above" ? " üstünde" : " altında");
}

/** Fark, etkin aralık ve gözden geçirme uyarısı (#102): piyasa toplamının hemen altında, detay açmadan görünür. */
function PriceGapLine({card, check, onEdit}: {card: DirectProduct; check: MarketCheck | undefined; onEdit: () => void}) {
  const {gap, tolerance, review} = cardReview(card, check);
  const range = gap.status === "above" || gap.status === "below" || gap.status === "equal" ? toleranceRange(gap.market, tolerance) : null;
  return <div className="price-gap" data-gap={gap.status} data-review={review}>
    <span className="price-gap-value">
      {gap.status === "above" ? <ArrowUpRight size={14} aria-hidden="true"/> : gap.status === "below" ? <ArrowDownRight size={14} aria-hidden="true"/> : null}
      <span><span className="sr-only">Satış fiyatım piyasa fiyatına göre: </span>{gapText(gap)}</span>
    </span>
    <small className="price-range">Aralık {toleranceText(tolerance)} {card.tolerance ? "(özel)" : "(varsayılan)"}
      {range && <> · {money(range.min, "TRY")}–{money(range.max, "TRY")}</>}</small>
    {(review === "above" || review === "below") && <p className="price-review" role="note">
      <AlertTriangle size={14} aria-hidden="true"/><span><b>Fiyatı gözden geçir:</b> {review === "above"
        ? "satış fiyatı piyasa fiyatının üst sınırının (+" + percentText(tolerance.upperBp) + ") üstünde"
        : "satış fiyatı piyasa fiyatının alt sınırının (−" + percentText(tolerance.lowerBp) + ") altında"}</span></p>}
    <button type="button" className="text-btn price-tolerance-edit" onClick={onEdit} aria-label={card.name + " için toleransı düzenle"}>
      <SlidersHorizontal size={13} aria-hidden="true"/>Toleransı düzenle</button>
  </div>;
}

/** Kartın özel tolerans kaydı (null: özel ayar yok); taslağın dayandığı ayar ve revizyonu. Kart revizyonundan ayrıdır. */
export type ToleranceBase = DirectProduct["tolerance"] | null;
/**
 * Tolerans penceresinin eylemi (#102 inceleme 4887172241). Komut, pencerenin açıldığı (veya kullanıcının güncel ayarı açıkça
 * yüklediği) andaki tolerans revizyonunu kullanır; kartın o anki revizyonuna kendiliğinden geçmez. Ayar o zamandan beri
 * başka bir işlemde değiştiyse (oluşturuldu, güncellendi veya silindi) eylem engellenir ve güncel ayar gösterilmelidir.
 */
export function toleranceAction(base: ToleranceBase, current: ToleranceBase, id: string, action: {kind: "save"; lowerBp: number; upperBp: number} | {kind: "reset"}):
  PriceCommand | {blocked: string} {
  if ((base?.revision ?? null) !== (current?.revision ?? null))
    return {blocked: "Bu ürünün toleransı pencere açıldıktan sonra başka bir işlemde değişti. Güncel ayarı yükleyip gözden geçirin."};
  if (action.kind === "reset") return base ? {action: "reset-tolerance", id, revision: base.revision} : {blocked: "Bu üründe özel tolerans yok."};
  return {action: "set-tolerance", id, revision: base?.revision ?? null, lowerBp: action.lowerBp, upperBp: action.upperBp};
}

/**
 * Tolerans penceresi (#102): alt ve üst yüzde ayrı; tam sınırlar dahil. Varsayılana dön yalnız bu kartı etkiler. Taslak,
 * açılış anındaki ayara ve revizyona bağlıdır; arka plan okuması başka oturumun ayarını getirirse fark gösterilir, Kaydet
 * ve Varsayılana dön kapanır, kullanıcı "Güncel ayarı yükle" ile taslağı güncel ayara açıkça taşır.
 */
function ToleranceDialog({card, check, save, close}: {card: DirectProduct; check: MarketCheck | undefined; save: SavePrice; close: () => void}) {
  const text = (bp: number) => (bp / 100).toLocaleString("tr-TR", {maximumFractionDigits: 2, useGrouping: false});
  const [base, setBase] = useState<ToleranceBase>(card.tolerance ?? null);
  const start = base ? {lowerBp: base.lowerBp, upperBp: base.upperBp} : defaultTolerance;
  const [lower, setLower] = useState(text(start.lowerBp)), [upper, setUpper] = useState(text(start.upperBp));
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const current: ToleranceBase = card.tolerance ?? null;
  const stale = (base?.revision ?? null) !== (current?.revision ?? null);
  const lowerBp = parsePercentBp(lower, maxLowerBp), upperBp = parsePercentBp(upper, maxUpperBp);
  const market = check?.status === "found" && check.total !== null && check.total > 0 ? check.total : null;
  const preview = market !== null && lowerBp !== null && upperBp !== null ? toleranceRange(market, {lowerBp, upperBp}) : null;
  async function run(command: PriceCommand | {blocked: string}) {
    if ("blocked" in command) { setProblem(command.blocked); return; }
    setBusy(true); setProblem("");
    try { await save(command); close(); }
    catch (e) { setProblem(e instanceof Error ? e.message : "Tolerans kaydedilemedi."); }
    finally { setBusy(false); }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (lowerBp === null || upperBp === null) { setProblem("Alt tolerans 0–100, üst tolerans 0–1000 arasında, en çok iki ondalıklı yüzde olmalı (ör. 3 veya 7,5)."); return; }
    void run(toleranceAction(base, current, card.id, {kind: "save", lowerBp, upperBp}));
  }
  /** Güncel ayarı taslağa açıkça yükler; taslak bundan sonra bu revizyona dayanır. */
  function loadCurrent() {
    const t = current ? {lowerBp: current.lowerBp, upperBp: current.upperBp} : defaultTolerance;
    setBase(current); setLower(text(t.lowerBp)); setUpper(text(t.upperBp)); setProblem("");
  }
  const currentText = (current ? toleranceText(current) + " (özel)" : toleranceText(defaultTolerance) + " (varsayılan)");
  return <Dialog title="Toleransı düzenle" onClose={close} freeze={busy} className="tolerance-dialog">
    <p className="dialog-help">{card.name} <span className="mono">· {card.sku}</span></p>
    <form onSubmit={submit}>
      <fieldset className="direct-fields" disabled={busy}>
        <div className="tolerance-fields">
          <label className="field">Alt tolerans (%)<input inputMode="decimal" value={lower} onChange={e => { setLower(e.target.value); setProblem(""); }}
            aria-invalid={lowerBp === null || undefined} aria-describedby="tolerance-help"/></label>
          <label className="field">Üst tolerans (%)<input inputMode="decimal" value={upper} onChange={e => { setUpper(e.target.value); setProblem(""); }}
            aria-invalid={upperBp === null || undefined} aria-describedby="tolerance-help"/></label>
        </div>
        <p id="tolerance-help" className="direct-help">Piyasa fiyatının altında ve üstünde kabul edilen oran; tam sınırlar dahil. Virgül ve nokta eşdeğer, en çok iki ondalık. Özel ayar yoksa −%5 / +%5 geçerlidir. Satış fiyatı değişmez.</p>
        <p className="tolerance-current" role="status">Düzenlenen aralık: {toleranceText(start)} {base ? "(özel)" : "(varsayılan)"}
          {preview && <> · Yeni aralık {money(preview.min, "TRY")}–{money(preview.max, "TRY")} (piyasa {money(market!, "TRY")})</>}</p>
        {stale && <div className="notice warning tolerance-stale" role="alert"><CircleAlert size={16} aria-hidden="true"/>
          <span>Bu ürünün toleransı pencere açıldıktan sonra başka bir işlemde değişti. Güncel ayar: <b>{currentText}</b>. Taslağınız kaydedilmedi; güncel ayarı yükleyip gözden geçirin.</span>
          <button type="button" className="btn subtle" onClick={loadCurrent}>Güncel ayarı yükle</button></div>}
        {problem && <p className="inline-error" role="alert">{problem}</p>}
        <div className="dialog-actions">
          {base && <button type="button" className="btn subtle tolerance-reset" disabled={stale}
            onClick={() => void run(toleranceAction(base, current, card.id, {kind: "reset"}))}>Varsayılana dön</button>}
          <button type="button" className="btn subtle" onClick={close}>Vazgeç</button>
          <button type="submit" className="btn primary" disabled={stale}>{busy ? "Kaydediliyor…" : "Kaydet"}</button>
        </div>
      </fieldset>
    </form>
  </Dialog>;
}

type Refresh = {busy: boolean; error: string};
export type RefreshOutcome = {kind: "found" | "none" | "failed"; error?: string} | {kind: "stop"; error: string};

/** Teklif detayları (#100): kapalıyken içerik (ve bağlantılar) çizilmez; açmak sağlayıcı sorgusu başlatmaz. */
function OfferDetails({check, name}: {check: MarketCheck; name: string}) {
  const [open, setOpen] = useState(false);
  const lines: MarketOfferLine[] | null = check.offers;
  return <details className="offer-details" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary aria-label={name + " teklif detayları"}>Teklif detayları{lines ? " (" + countText(lines.length) + ")" : ""}<ChevronDown size={13} aria-hidden="true"/></summary>
    {open && (lines === null
      ? <p className="insight-muted" data-offers="legacy">Bu kontrol teklif ayrıntıları saklanmadan önce kaydedildi. Ayrıntılar bir sonraki Yenile ile gelir.</p>
      : !lines.length ? <p className="insight-muted" data-offers="empty">Bu kontrolde aynı ürün ve varyant için kargosu bilinen TRY teklifi yok.</p>
        : <ol className="offer-list" aria-label={name + " doğrulanmış teklifler, kargo dahil toplama göre"}>
          {lines.map((o, i) => {
            const href = offerHref(o.link);
            return <li key={i} data-total={o.total}>
              <span className="offer-seller">{o.seller ?? "Satıcı adı yok"}</span>
              <dl>
                <div><dt>Ürün bedeli</dt><dd>{money(o.price, "TRY")}</dd></div>
                <div><dt>Kargo</dt><dd>{o.shipping ? money(o.shipping, "TRY") : "Ücretsiz"}</dd></div>
                <div><dt>Toplam</dt><dd><b>{money(o.total, "TRY")}</b></dd></div>
              </dl>
              {href && <a href={href} target="_blank" rel="noopener noreferrer">İlan<ExternalLink size={12} aria-hidden="true"/>
                <span className="sr-only"> ({o.seller ?? "satıcı"}, yeni sekmede açılır)</span></a>}
            </li>;
          })}
        </ol>)}
  </details>;
}

/** loaded: toplu okuma durumu; okuma bitmeden veya başarısızken kayıtsız kart "Henüz kontrol edilmedi" sayılmaz. */
function MarketCell({card, check, loaded, refresh, onRefresh, onMatch, onTolerance, saving}: {card: DirectProduct; check: MarketCheck | undefined;
  loaded: "loading" | "ready" | "error"; refresh: Refresh | undefined; onRefresh: () => void; onMatch: (total: number) => void; onTolerance: () => void; saving: boolean}) {
  const target = matchTarget(card, check, !!refresh?.busy || saving);
  return <div className="price-market">
    {!check ? loaded === "ready" ? <span className="insight-muted" data-market="unchecked">Henüz kontrol edilmedi</span>
      : <span className="insight-muted" data-market={loaded}>{loaded === "loading" ? "Kayıtlı sonuç okunuyor…" : "Kayıtlı sonuç okunamadı"}</span>
      : check.status === "found" ? <span data-market="found"><strong>{money(check.total!, "TRY")}</strong>
        <small>{check.seller ?? "Satıcı adı yok"}{check.shipping ? " · " + money(check.price!, "TRY") + " + " + money(check.shipping, "TRY") + " kargo" : " · kargo dahil"}</small>
        <small>Son kontrol {when(check.checkedAt)}</small></span>
      : <span data-market="none"><b>Doğrulanmış teklif yok</b><small>Son kontrol {when(check.checkedAt)}</small>
        {check.note && <small>{check.note}</small>}</span>}
    {loaded !== "loading" && <PriceGapLine card={card} check={check} onEdit={onTolerance}/>}
    {refresh?.error && <small className="price-error" role="alert"><CircleAlert size={13} aria-hidden="true"/>Yenileme başarısız: {refresh.error}
      {check && " Önceki sonuç korunuyor."}</small>}
    <div className="price-market-actions">
      <button type="button" className="btn subtle price-refresh" onClick={onRefresh} disabled={refresh?.busy} aria-label={card.name + " piyasa fiyatını yenile"}>
        <RefreshCw size={14} aria-hidden="true" className={refresh?.busy ? "spin" : undefined}/>{refresh?.busy ? "Kontrol ediliyor…" : "Yenile"}</button>
      {check?.status === "found" && <button type="button" className="btn subtle price-match" disabled={"reason" in target}
        title={"reason" in target ? target.reason : undefined} aria-label={card.name + " satış fiyatını piyasa fiyatına eşitle"}
        onClick={() => { if ("total" in target) onMatch(target.total); }}><CircleDollarSign size={14} aria-hidden="true"/>Piyasa fiyatına eşitle</button>}
    </div>
    {check && <OfferDetails check={check} name={card.name}/>}
  </div>;
}

/**
 * saved ve problem üst bileşende satır kimliğiyle tutulur: kayıt veya 409 çakışmasından sonra panel yeniden okunup hücre
 * güncel fiyatla yeniden kurulsa da "Kaydedildi" ya da hata uyarısı görünür kalır (#98 inceleme 4873690793).
 */
function PriceCell({card, save, saved, setSaved, problem, setProblem}: {card: DirectProduct; save: SavePrice; saved: string;
  setSaved: (saved: string) => void; problem: string; setProblem: (problem: string) => void}) {
  const current = minor(card.price);
  const [text, setText] = useState(inputText(current)), [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const change = priceChange(current, text);
    if (!change) { setProblem(""); return; }
    if ("error" in change) { setProblem(change.error); return; }
    setBusy(true); setProblem(""); setSaved("");
    try { await save({action: "set-price", id: card.id, revision: card.revision, price: change.price}); setSaved("Kaydedildi"); }
    catch (err) { setProblem(err instanceof Error ? err.message : "Satış fiyatı kaydedilemedi."); }
    finally { setBusy(false); }
  }
  const dirty = text.trim() !== inputText(current);
  return <form className="price-edit" onSubmit={submit}>
    <label><span className="sr-only">{card.name} satış fiyatı (KDV dahil, TRY)</span>
      <input inputMode="decimal" value={text} onChange={e => { setText(e.target.value); setSaved(""); setProblem(""); }} aria-invalid={!!problem || undefined}/></label>
    <button type="submit" className="btn primary" disabled={busy || !dirty}>{busy ? "Kaydediliyor…" : "Kaydet"}</button>
    {problem ? <small className="price-error" role="alert">{problem}</small>
      : saved ? <small className="price-saved" role="status">{saved}</small> : <small className="insight-muted">KDV dahil</small>}
  </form>;
}

/**
 * Piyasa fiyatına eşitleme onayı (#100). Açıldığı andaki tutar ve kart revizyonu onaylanan değerdir; pencere açıkken teklif,
 * kart revizyonu veya fiyat değişirse yeni tutar gösterilir ve yeniden onay istenir. Sunucu da tutarı kayıtlı kontrolle denetler.
 */
function MatchDialog({card, check, checking, close, confirm}: {card: DirectProduct; check: MarketCheck | undefined; checking: boolean; close: () => void;
  confirm: (approved: {total: number; revision: string; check: number}) => Promise<void>}) {
  const found = check?.status === "found" && check.total !== null && check.checkRevision !== undefined;
  const live = found ? check!.total! : null, liveCheck = found ? check!.checkRevision! : null;
  const [approved, setApproved] = useState({total: live, check: liveCheck, revision: card.revision});
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const gate = matchGate({approved, total: live, check: liveCheck, revision: card.revision, checking});
  const changed = gate === "changed";
  const current = minor(card.price);
  async function submit() {
    // Kartın piyasa sorgusu sürerken kayıt gönderilmez; sonuç gelince yeni teklif yeniden onaylanır.
    if (busy || gate === "none" || gate === "checking" || live === null || liveCheck === null) return;
    // Değişiklikten sonraki ilk tıklama yalnız yeni teklifin görüldüğünü onaylar; kayıt ikinci onayla yapılır.
    if (changed) { setApproved({total: live, check: liveCheck, revision: card.revision}); setProblem(""); return; }
    setBusy(true); setProblem("");
    try { await confirm({total: live, revision: card.revision, check: liveCheck}); close(); }
    catch (e) { setProblem(e instanceof Error ? e.message : "Satış fiyatı güncellenemedi."); }
    finally { setBusy(false); }
  }
  return <Dialog title="Piyasa fiyatına eşitle" onClose={close} freeze={busy} className="match-dialog">
    <p className="dialog-help">{card.name} <span className="mono">· {card.sku}</span></p>
    {live === null ? <p className="inline-error" role="alert">Bu ürün için artık doğrulanmış piyasa teklifi yok. Yenile ile yeniden kontrol edin.</p> : <>
      <dl className="match-values">
        <div><dt>Mevcut satış fiyatı</dt><dd>{current === null ? "Girilmedi" : money(current, "TRY")}</dd></div>
        <div><dt>Yeni satış fiyatı</dt><dd><b>{money(live, "TRY")}</b>
          <small>{check!.seller ?? "Satıcı adı yok"} · {check!.shipping ? money(check!.price!, "TRY") + " + " + money(check!.shipping, "TRY") + " kargo" : "kargo dahil"} · Son kontrol {when(check!.checkedAt)}</small></dd></div>
      </dl>
      {gate === "checking" && <p className="notice warning" role="status"><RefreshCw size={16} aria-hidden="true" className="spin"/>
        Bu ürünün piyasa kontrolü sürüyor. Sonuç gelince güncel teklif gösterilir ve yeniden onay istenir.</p>}
      {changed && <p className="notice warning" role="alert"><CircleAlert size={16} aria-hidden="true"/>
        {approved.total !== live ? `Teklif değişti: yeni tutar ${money(live, "TRY")}.` : approved.check !== liveCheck
          ? "Piyasa kontrolü yenilendi; tutar aynı olsa da teklif değişmiş olabilir." : "Ürün kaydı başka bir işlemde değişti."} Yeni teklifi onaylayın.</p>}
      <p className="direct-help">Onaylarsanız fiziki kartın KDV dahil satış fiyatı bu tutar olur ve yeni fiziki doğrudan satışta varsayılan gelir. Mağaza ilan fiyatları, stok ve geçmiş satışlar değişmez.</p>
    </>}
    {problem && <p className="inline-error" role="alert">{problem}</p>}
    <div className="dialog-actions">
      <button type="button" className="btn subtle" onClick={close} disabled={busy}>Vazgeç</button>
      {live !== null && <button type="button" className="btn primary" onClick={() => void submit()} disabled={busy || gate === "checking" || current === live}>
        {busy ? "Kaydediliyor…" : gate === "checking" ? "Kontrol sürüyor…" : changed ? "Yeni teklifi gördüm" : "Onayla: " + money(live, "TRY")}</button>}
    </div>
  </Dialog>;
}

/** Toplu yenileme (#100) durumu. Sayılar bu çalıştırmanın satırlarıdır; `failed` satırları önceki sonucunu korur. */
type BulkState = {status: "running" | "done" | "stopped"; total: number; checked: number; found: number; none: number;
  failed: {id: string; name: string; error: string}[]; skipped: number; message: string};
type Bulk = {status: "confirm"; total: number} | BulkState;

/**
 * Toplu yenileme döngüsü (#100): kartlar sırayla, birer birer; satış fiyatına yazmaz. Kota, yapılandırma veya oturum
 * hatasında (`stop`) ya da kullanıcı durdurunca kalan kartlar "sorgulanmadı" sayılır. Başarısız satır önceki sonucunu korur.
 */
export async function bulkRefresh<C extends Pick<DirectProduct, "id" | "name">>(cards: C[], refresh: (card: C) => Promise<RefreshOutcome>,
  stopped: () => boolean, progress: (state: BulkState) => void): Promise<BulkState> {
  let state: BulkState = {status: "running", total: cards.length, checked: 0, found: 0, none: 0, failed: [], skipped: 0, message: ""};
  for (let i = 0; i < cards.length; i++) {
    const rest = cards.length - i;
    if (stopped()) { state = {...state, skipped: rest, message: "Durduruldu; kalan " + countText(rest) + " ürün sorgulanmadı."}; break; }
    const card = cards[i], outcome = await refresh(card);
    if (outcome.kind === "stop") {
      state = {...state, checked: state.checked + 1, failed: [...state.failed, {id: card.id, name: card.name, error: outcome.error}],
        skipped: rest - 1, message: outcome.error + " Kalan " + countText(rest - 1) + " ürün sorgulanmadı."};
      break;
    }
    state = {...state, checked: state.checked + 1, found: state.found + (outcome.kind === "found" ? 1 : 0), none: state.none + (outcome.kind === "none" ? 1 : 0),
      failed: outcome.kind === "failed" ? [...state.failed, {id: card.id, name: card.name, error: outcome.error ?? ""}] : state.failed};
    progress(state);
  }
  return {...state, status: state.message ? "stopped" : "done"};
}

function BulkPanel({bulk, start, cancel, stop}: {bulk: Bulk; start: () => void; cancel: () => void; stop: () => void}) {
  if (bulk.status === "confirm") return <div className="bulk-refresh" role="group" aria-label="Tümünü yenile onayı">
    <p><b>{countText(bulk.total)} fiziki ürünün tamamı</b> arama ve sayfadan bağımsız olarak sırayla kontrol edilir. Her ürün bir piyasa sorgusu kullanır; satış fiyatları değişmez.</p>
    <div className="dialog-actions"><button type="button" className="btn subtle" onClick={cancel}>Vazgeç</button>
      <button type="button" className="btn primary" onClick={start}><ListChecks size={15} aria-hidden="true"/> Başlat</button></div>
  </div>;
  const processed = bulk.checked + bulk.skipped;
  return <div className="bulk-refresh" data-bulk={bulk.status}>
    <p role="status" className="bulk-progress"><progress max={bulk.total} value={processed}/>
      <span>{bulk.status === "running" ? "Kontrol ediliyor" : bulk.status === "done" ? "Toplu kontrol tamamlandı" : "Toplu kontrol durdu"}: {countText(bulk.checked)} / {countText(bulk.total)} ürün</span></p>
    <ul className="bulk-counts" role="list">
      <li data-kind="found"><b>{countText(bulk.found)}</b> teklif bulundu</li>
      <li data-kind="none"><b>{countText(bulk.none)}</b> uygun teklif yok</li>
      <li data-kind="failed"><b>{countText(bulk.failed.length)}</b> başarısız</li>
      {bulk.skipped > 0 && <li data-kind="skipped"><b>{countText(bulk.skipped)}</b> sorgulanmadı</li>}
    </ul>
    {bulk.message && <p className="price-error" role="alert"><CircleAlert size={14} aria-hidden="true"/>{bulk.message}</p>}
    {bulk.failed.length > 0 && <ul className="bulk-failed">{bulk.failed.map(f => <li key={f.id}><b>{f.name}</b>: {f.error} Önceki sonuç korunuyor; satırdaki Yenile ile yeniden deneyin.</li>)}</ul>}
    {bulk.status === "running" && <button type="button" className="btn subtle" onClick={stop}><X size={13} aria-hidden="true"/> Durdur</button>}
  </div>;
}

export default function SalePrices({cards, listings, market, save}: {cards: DirectProduct[]; listings: Product[]; market: MarketClient; save: SavePrice}) {
  const [q, setQ] = useState(""), [page, setPage] = useState(1);
  const [book, setBook] = useState<CheckBook>(emptyBook);
  const checks = book.checks;
  const [load, setLoad] = useState<{status: "loading" | "ready"} | {status: "error"; message: string}>({status: "loading"});
  const [refresh, setRefresh] = useState<Record<string, Refresh>>({});
  // Son kaydedilen satır ve iletisi: kayıttan sonra hücre güncel fiyatla yeniden kurulsa da görünür kalır.
  const [saved, setSavedRow] = useState<{id: string; text: string} | null>(null);
  // Satır başına kayıt hatası (ör. 409 çakışma): hücre yeniden kurulsa da uyarı kaybolmaz.
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [matching, setMatching] = useState<string | null>(null), [matchBusy, setMatchBusy] = useState<string | null>(null);
  // #102: tolerans penceresinin kartı ve "Sadece tolerans dışındakiler" filtresi (sağlayıcı sorgusu veya fiyat yazımı yok).
  const [tolerating, setTolerating] = useState<string | null>(null), [outsideOnly, setOutsideOnly] = useState(false);
  const [bulk, setBulk] = useState<Bulk | null>(null);
  // Satır başına en son yenileme isteği: geciken eski yanıt yeni sonucun üzerine yazılmaz (sunucu da aynı kuralı uygular).
  const latest = useRef(new Map<string, number>()), controllers = useRef(new Map<string, AbortController>());
  // Kart başına süren yenileme: aynı kart toplu ve satır yenilemesinde eşzamanlı sorgulanmaz, aynı istek paylaşılır.
  const inflight = useRef(new Map<string, Promise<RefreshOutcome>>());
  const bulkRun = useRef<{stop: boolean} | null>(null), live = useRef(true);
  // İstek damgası (`CheckBook`): toplu okuma ve satır yenilemesi başlarken artar. (`checkedAt` sağlayıcının işlem zamanı
  // olabildiğinden sıralama için kullanılmaz.)
  const clock = useRef(0);
  const readChecks = useMemo(() => async () => {
    const stamp = ++clock.current;
    const list = await market.checks();
    if (!live.current) return;
    setBook(b => mergeRead(b, list, stamp));
  }, [market]);
  useEffect(() => {
    live.current = true;
    readChecks().then(() => { if (live.current) setLoad({status: "ready"}); },
      (e: unknown) => { if (live.current) setLoad({status: "error", message: e instanceof Error ? e.message : "Piyasa özetleri yüklenemedi."}); });
    const pending = controllers.current;
    return () => { live.current = false; if (bulkRun.current) bulkRun.current.stop = true; for (const c of pending.values()) c.abort(); };
  }, [readChecks]);

  function refreshRow(card: DirectProduct): Promise<RefreshOutcome> {
    const running = inflight.current.get(card.id);
    if (running) return running;
    const work = (async (): Promise<RefreshOutcome> => {
      const seq = (latest.current.get(card.id) ?? 0) + 1, stamp = ++clock.current;
      latest.current.set(card.id, seq);
      const controller = new AbortController();
      controllers.current.set(card.id, controller);
      setRefresh(r => ({...r, [card.id]: {busy: true, error: ""}}));
      let outcome: RefreshOutcome;
      try {
        const {ok, reply} = await market.refresh(card.id, controller.signal);
        if (reply?.check && live.current) setBook(b => mergeRow(b, reply.check!, stamp));
        const error = reply?.error || "Fiyat arama servisine şu an ulaşılamıyor.";
        outcome = ok ? {kind: reply?.check?.status === "found" ? "found" : "none"}
          : reply?.code && stopCodes.has(reply.code) ? {kind: "stop", error} : {kind: "failed", error};
      } catch {
        outcome = {kind: "failed", error: "Bağlantınızı kontrol edip yeniden deneyin."};
      }
      if (live.current && latest.current.get(card.id) === seq)
        setRefresh(r => ({...r, [card.id]: {busy: false, error: outcome.kind === "failed" || outcome.kind === "stop" ? outcome.error ?? "" : ""}}));
      return outcome;
    })();
    inflight.current.set(card.id, work);
    void work.finally(() => { if (inflight.current.get(card.id) === work) inflight.current.delete(card.id); });
    return work;
  }

  /** Tümünü yenile: başlangıçtaki bütün fiziki kartlar sırayla; aynı toplu işlem ikinci kez başlamaz. Fiyata yazmaz. */
  async function runBulk() {
    if (bulkRun.current) return;
    const run = {stop: false};
    bulkRun.current = run;
    setBulk({status: "running", total: cards.length, checked: 0, found: 0, none: 0, failed: [], skipped: 0, message: ""});
    const result = await bulkRefresh([...cards], refreshRow, () => run.stop, state => { if (live.current) setBulk(state); });
    bulkRun.current = null;
    if (live.current) setBulk(result);
  }

  async function confirmMatch(card: DirectProduct, approved: {total: number; revision: string; check: number}) {
    if (inflight.current.has(card.id)) throw new Error("Bu ürünün piyasa kontrolü sürüyor. Sonuç gelince güncel teklifi yeniden onaylayın.");
    setMatchBusy(card.id); setProblems(p => ({...p, [card.id]: ""}));
    try {
      await save({action: "match-market", id: card.id, revision: approved.revision, total: approved.total, check: approved.check});
      setSavedRow({id: card.id, text: "Piyasa fiyatına eşitlendi"});
    } catch (e) {
      // Teklif değiştiyse güncel kontrol okunur (bu okuma çakışmadan sonra başladığı için kartın önceki satır yenilemesini de
      // geçer); pencere yeni teklifi gösterip yeniden onay ister ya da doğrulanmış teklif kalmadıysa eşitlemeyi kapatır.
      await readChecks().catch(() => undefined);
      throw e;
    } finally { if (live.current) setMatchBusy(null); }
  }

  // Aramaya uyan bütün kartlar (tüm sayfalar); tolerans dışı sayısı ve filtre kayıtlı fiyat, güncel özet ve aralıkla hesaplanır.
  const searched = useMemo(() => cards.filter(c => matchesSearch(c, q)), [cards, q]);
  const outside = useMemo(() => new Set(searched.filter(c => { const r = cardReview(c, checks.get(c.id)).review; return r === "above" || r === "below"; }).map(c => c.id)),
    [searched, checks]);
  const rows = useMemo(() => outsideOnly ? searched.filter(c => outside.has(c.id)) : searched, [searched, outside, outsideOnly]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize)), current = Math.min(page, pages);
  const unlinked = unlinkedSkus(cards, listings);
  const matchCard = matching ? cards.find(c => c.id === matching) : undefined;
  const bulkRunning = bulk?.status === "running";
  return <section className="panel insight-table-panel sale-prices" aria-labelledby="satis-fiyatlari-title">
    <div className="insight-head">
      <h2 id="satis-fiyatlari-title"><Tags size={19} aria-hidden="true"/> Satış fiyatları</h2>
      <p>Her fiziki ürünün adedi, kendi satış fiyatınız (KDV dahil, TRY) ve Piyasa Analizi’nin bulduğu en düşük doğrulanmış kargo dahil fiyat. Kaydettiğiniz fiyat yeni fiziki doğrudan satışta varsayılan gelir; stok, mağaza ilan fiyatları ve geçmiş satışlar değişmez.</p>
    </div>
    {load.status === "error" && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{load.message} Satırdaki Yenile ile ürün bazında kontrol edebilirsiniz.</p>}
    {unlinked > 0 && <p className="insight-hint" data-sale-prices="unlinked"><Info size={13} aria-hidden="true"/> {countText(unlinked)} SKU yalnız mağaza ilanında var; Envanter’de fiziki kartı eklenip SKU eşleşince burada görünür.</p>}
    {!cards.length ? <p className="notice info"><Info size={17} aria-hidden="true"/>Fiziki ürün kartı yok. Envanter sekmesinden fiziki ürün ekleyin.</p> : <>
      <div className="price-toolbar">
        <SearchBox q={q} setQ={value => { setQ(value); setPage(1); }} placeholder="Ürün adı, SKU veya barkod ara"/>
        <button type="button" className="btn subtle price-outside" aria-pressed={outsideOnly} onClick={() => { setOutsideOnly(v => !v); setPage(1); }}>
          <AlertTriangle size={15} aria-hidden="true"/>Sadece tolerans dışındakiler ({countText(outside.size)})</button>
        <button type="button" className="btn subtle price-bulk" disabled={bulkRunning || bulk?.status === "confirm"}
          onClick={() => setBulk({status: "confirm", total: cards.length})}>
          <RefreshCw size={15} aria-hidden="true" className={bulkRunning ? "spin" : undefined}/>{bulkRunning ? "Yenileniyor…" : "Tümünü yenile"}</button>
      </div>
      {bulk && <BulkPanel bulk={bulk} start={() => void runBulk()} cancel={() => setBulk(null)} stop={() => { if (bulkRun.current) bulkRun.current.stop = true; }}/>}
      {rows.length ? <div className="insight-scroll"><table className="insight-table price-table">
        <thead><tr><th scope="col">Ürün / SKU</th><th scope="col">Fiziki stok</th><th scope="col">Satış fiyatım</th><th scope="col">En düşük piyasa fiyatı</th></tr></thead>
        <tbody>{rows.slice((current - 1) * pageSize, current * pageSize).map(card => <tr key={card.id} data-sku={card.sku}>
          <th scope="row">{card.name}<small className="mono">{card.sku}{card.barcode ? " · " + card.barcode : ""}</small></th>
          <td data-label="Fiziki stok">{card.countedAt === null ? <span className="insight-muted">Sayım bekliyor</span> : <>{countText(card.quantity)} adet</>}
            {card.shortage > 0 && <small className="loss">{countText(card.shortage)} adet eksik</small>}</td>
          {/* Kayıtlı fiyat değişince (kayıt veya panel yenilemesi) giriş güncel fiyatla yeniden kurulur. */}
          <td data-label="Satış fiyatım"><PriceCell key={card.price ?? "yok"} card={card} save={save} saved={saved?.id === card.id ? saved.text : ""}
            setSaved={text => setSavedRow(s => text ? {id: card.id, text} : s?.id === card.id ? null : s)} problem={problems[card.id] ?? ""}
            setProblem={text => setProblems(p => ({...p, [card.id]: text}))}/></td>
          <td data-label="En düşük piyasa fiyatı"><MarketCell card={card} check={checks.get(card.id)} loaded={load.status} refresh={refresh[card.id]}
            onRefresh={() => void refreshRow(card)} onMatch={() => setMatching(card.id)}
            onTolerance={() => setTolerating(card.id)} saving={matchBusy === card.id}/></td>
        </tr>)}</tbody>
      </table></div> : <p className="insight-muted">{outsideOnly ? "Aramaya uyan tolerans dışı ürün yok." : "Aramaya uyan ürün yok."}</p>}
      <Pagination page={current} setPage={setPage} total={rows.length} size={pageSize}/>
      <p className="insight-hint">Piyasa fiyatı yalnız aynı ürün ve varyantla kesin eşleşen, kargosu bilinen TRY tekliflerinden gelir; kontrol kartın barkoduyla (yoksa ürün adıyla) yapılır. Piyasa Analizi’nde Kendi ürünüm ile yapılan aynı arama da bu kayda yansır. Teklif detaylarını açmak yeni sorgu başlatmaz.</p>
    </>}
    {tolerating && cards.some(c => c.id === tolerating) && <ToleranceDialog key={tolerating} card={cards.find(c => c.id === tolerating)!}
      check={checks.get(tolerating)} save={save} close={() => setTolerating(null)}/>}
    {matchCard && <MatchDialog key={matchCard.id} card={matchCard} check={checks.get(matchCard.id)} checking={!!refresh[matchCard.id]?.busy} close={() => setMatching(null)}
      confirm={approved => confirmMatch(matchCard, approved)}/>}
  </section>;
}
