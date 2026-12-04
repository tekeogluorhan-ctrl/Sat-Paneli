"use client";
// Stok satış senaryosu (#38): ürün detayında mağaza ve doğrudan satış kartları, Fiziki envanter görünümünde mağaza
// bazlı özet. Hesap `lib/commerce/profit.ts` içindedir; bu dosya yalnızca gösterir ve geçici girişleri bellekte tutar.
// Ürün, kârlılık kaydı, mağaza fiyatı ve stok kaydedilmez.
import type { ReactNode } from "react";
import { Award, Info } from "lucide-react";
import { basisNames, type CategoryMapping, type CommissionBasis, type CommissionRule } from "@/lib/commerce/commission";
import { linkedPhysical, minorText } from "@/lib/commerce/inventory";
import { countText, recordKey, storeKey, type Product } from "@/lib/commerce/model";
import {
  money, parseMinor, scenarioBasisText, scenarioGapNames, stockScenario, storeListingsFor, storeScenarioSummaries,
  type ProfitCommissionBasis, type ProfitRecord, type ScenarioGap, type ScenarioOverride, type ScenarioProduct, type ScenarioStore, type StockScenario,
} from "@/lib/commerce/profit";
import { ChannelMark, ChannelName } from "./panel-ui";

export type ScenarioData = { records: (ProfitRecord & ProfitCommissionBasis)[]; rules: CommissionRule[]; mappings: CategoryMapping[] };
/** Senaryo verisinin durumu: hazır, yükleniyor, okunamadı veya bu oturumda yok (ör. oturum kapalı). */
export type ScenarioSource =
  | { status: "ready"; data: ScenarioData }
  | { status: "loading" }
  | { status: "error" | "unavailable"; message: string };
/** Geçici girişlerin ham metni; yalnızca tarayıcı belleğinde. */
export type ScenarioDraft = { net?: string; vat?: string; shipping?: string; extra?: string; confirm?: boolean; commissionBasis?: CommissionBasis | "" };
export type ScenarioDrafts = Record<string, ScenarioDraft>;

/** Ham giriş → senaryo girişi. Boş alan girilmemiş sayılır; geçersiz alan da kullanılmaz (invalid listesinde döner). */
export function draftOverride(draft: ScenarioDraft | undefined): { override: ScenarioOverride; invalid: string[] } {
  const invalid: string[] = [], override: ScenarioOverride = {};
  const read = (value: string | undefined, label: string, max?: number) => {
    if (value === undefined || !value.trim()) return null;
    const n = parseMinor(value);
    if (n === null || (max !== undefined && n > max)) { invalid.push(label); return null; }
    return n;
  };
  override.net = read(draft?.net, "KDV hariç birim fiyat");
  override.vatBp = read(draft?.vat, "KDV oranı", 10_000);
  override.shipping = read(draft?.shipping, "Satıcı kargosu");
  override.extra = read(draft?.extra, "Diğer gider");
  override.confirmRecordNet = draft?.confirm === true;
  override.commissionBasis = draft?.commissionBasis || null;
  return {override, invalid};
}
export const draftOverrides = (drafts: ScenarioDrafts) =>
  Object.fromEntries(Object.entries(drafts).map(([key, draft]) => [key, draftOverride(draft).override]));

const total = (minor: bigint | null, currency: string) => minor === null ? "—" : minorText(minor, currency);
const unit = (minor: number | null, currency: string) => minor === null ? "—" : money(minor, currency);
const sign = (minor: bigint | number | null) => minor === null ? "" : minor < 0 ? " loss" : minor > 0 ? " positive" : " even";
const rate = (bp: number) => "%" + (bp / 100).toLocaleString("tr-TR", {maximumFractionDigits: 2});

/**
 * Ürün detayındaki senaryo seçenekleri: bağlı fiziki kart (doğrudan satış) + her mağazada aynı SKU'lu ilan. Seçim katalog
 * sırasından bağımsızdır (`storeListingsFor`): TRY ilan öncelikli; diğer para birimindeki ilanlar ayrı kart olarak, TRY
 * maliyetiyle karıştırılmadan gösterilir. Aynı mağaza ve para birimindeki ikinci ilan hesapta belirsiz varyanttır.
 */
export function scenarioOptions(entries: Product[], catalog: Product[], physical: Product[]) {
  const own = entries.find(p => p.channel === "manual" && typeof (p as {revision?: unknown}).revision === "string");
  const card = own ?? (entries[0] ? linkedPhysical(entries[0], physical) : null);
  if (!card) return {card: null, listings: entries.filter(p => p.channel !== "manual")};
  const stores = new Map<string, Product[]>();
  for (const p of catalog) if (p.channel !== "manual") {
    const key = storeKey(p.channel, p.account);
    stores.set(key, [...(stores.get(key) ?? []), p]);
  }
  const listings: Product[] = [];
  for (const key of [...stores.keys()].sort()) {
    const {primary, others} = storeListingsFor(card, stores.get(key)!);
    if (!primary) continue;
    listings.push(primary);
    // Diğer para birimleri: her para biriminden belirlenimci bir ilan (aynı para biriminde ikincisi varyant olarak görünür).
    const seen = new Set([primary.currency]);
    for (const o of others) if (!seen.has(o.currency)) { seen.add(o.currency); listings.push(o); }
  }
  return {card, listings};
}

function ScenarioInputs({scenario, draft, setDraft}: {scenario: StockScenario; draft: ScenarioDraft; setDraft: (d: ScenarioDraft) => void}) {
  const {invalid} = draftOverride(draft);
  const variant = scenario.gaps.includes("variant");
  const ask = {
    price: scenario.needs.price && (scenario.gaps.includes("vat") || !!draft.net?.trim() || !!draft.vat?.trim()),
    shipping: scenario.needs.shipping && !variant,
    extra: scenario.needs.extra && !variant,
    confirm: scenario.recordExpenses !== null && !variant,
    basis: scenario.needs.commissionBasis,
  };
  if (!ask.price && !ask.shipping && !ask.extra && !ask.confirm && !ask.basis) return null;
  const hasNet = !!draft.net?.trim(), hasVat = !!draft.vat?.trim();
  const rec = scenario.recordExpenses;
  const id = (name: string) => "senaryo-" + name + "-" + scenario.key.replace(/[^\p{L}\p{N}]+/gu, "-");
  const set = (patch: ScenarioDraft) => setDraft({...draft, ...patch});
  return <fieldset className="scenario-inputs">
    <legend>Geçici senaryo girişi <small>kaydedilmez</small></legend>
    {ask.price && <>
      <label htmlFor={id("net")}>KDV hariç birim fiyat ({scenario.currency})
        <input id={id("net")} inputMode="decimal" value={draft.net ?? ""} placeholder="ör. 387,50" disabled={hasVat && !hasNet}
          aria-describedby={id("price-help")} onChange={e => set({net: e.target.value})}/></label>
      <label htmlFor={id("vat")}>veya ilan fiyatı KDV dahilse KDV oranı %
        <input id={id("vat")} inputMode="decimal" value={draft.vat ?? ""} placeholder="ör. 20" disabled={hasNet && !hasVat}
          aria-describedby={id("price-help")} onChange={e => set({vat: e.target.value})}/></label>
      <small id={id("price-help")} className="scenario-input-help">Yalnızca birini girin; diğer alanı açmak için bu alanı boşaltın.</small>
    </>}
    {ask.confirm && rec && <label className="scenario-check" htmlFor={id("confirm")}>
      <input id={id("confirm")} type="checkbox" checked={draft.confirm === true} onChange={e => set({confirm: e.target.checked})}/>
      <span>Kârlılık kaydındaki satıcı kargosu {money(rec.shipping, scenario.currency)} ve diğer gider {money(rec.extra, scenario.currency)} KDV hariçtir{rec.shipping === 0 || rec.extra === 0 ? "; sıfır tutarlar gerçekten sıfırdır" : ""} (yalnızca bu senaryo için)</span></label>}
    {ask.shipping && <label htmlFor={id("shipping")}>Satıcı kargosu, adet başına, KDV hariç ({scenario.currency})
      <input id={id("shipping")} inputMode="decimal" value={draft.shipping ?? ""} placeholder="Yoksa 0" onChange={e => set({shipping: e.target.value})}/></label>}
    {ask.extra && <label htmlFor={id("extra")}>Diğer gider, adet başına, KDV hariç ({scenario.currency})
      <input id={id("extra")} inputMode="decimal" value={draft.extra ?? ""} placeholder="Yoksa 0" onChange={e => set({extra: e.target.value})}/></label>}
    {ask.basis && <label htmlFor={id("basis")}>Kayıtlı komisyon oranı ({rate(scenario.recordRateBp ?? 0)}) matrahı
      <select id={id("basis")} value={draft.commissionBasis ?? ""} onChange={e => set({commissionBasis: e.target.value as CommissionBasis | ""})}>
        <option value="">Seçin</option><option value="net">KDV hariç satış fiyatı</option><option value="gross">KDV dahil satış fiyatı</option>
      </select></label>}
    {invalid.length > 0 && <p className="scenario-invalid" role="alert">Geçersiz: {invalid.join(", ")}. Tutarı 150,00, oranı 20 biçiminde yazın.</p>}
  </fieldset>;
}

function ScenarioCard({scenario, best, draft, setDraft}: {scenario: StockScenario; best: boolean; draft: ScenarioDraft; setDraft: (d: ScenarioDraft) => void}) {
  const s = scenario, c = s.currency, q = s.quantity;
  const qty = q === null ? "—" : countText(q);
  const rows: [string, ReactNode, string?][] = [
    ["Fiziki adet", q === null ? "Sayım bekliyor" : qty + " adet", "Güncel sayılmış fiziki stok; ilan adedi kullanılmaz"],
    ["Birim satış fiyatı", unit(s.unitPrice, c), scenarioBasisText(s.priceBasis)],
    ["Potansiyel satış tutarı", total(s.sales, c), s.unitPrice !== null && q !== null ? `${qty} × ${unit(s.unitPrice, c)} · ${scenarioBasisText(s.priceBasis)}` : undefined],
  ];
  if (s.netUnit !== null && s.netUnit !== s.unitPrice) rows.push(["KDV hariç satış", total(s.netSales, c), `${qty} × ${unit(s.netUnit, c)}`]);
  rows.push(
    ["Toplam alış maliyeti", total(s.purchase, "TRY"), s.unitCost !== null && q !== null ? `${qty} × ${unit(s.unitCost, "TRY")} · KDV hariç` : "Fiziki karttan"],
    ["Komisyon", s.commission ? `${rate(s.commission.rateBp)} · ${total(s.commission.total, c)}` : "—",
      s.commission ? `${unit(s.commission.unit, c)} / adet · ${s.commission.source}` : undefined],
    ["Satıcı kargosu", s.shipping ? total(s.shipping.total, c) : "—", s.shipping ? `${unit(s.shipping.unit, c)} / adet · ${s.shipping.source}` : undefined],
    ["Diğer gider", s.extra ? total(s.extra.total, c) : "—", s.extra ? `${unit(s.extra.unit, c)} / adet · ${s.extra.source}` : undefined],
  );
  const direct = s.channel === "manual";
  return <article className={"scenario-card" + (best ? " scenario-best" : "")} aria-label={(direct ? "Doğrudan satış" : s.channel + " " + (s.account ?? "")) + " senaryosu"}>
    <header className="scenario-card-head">
      {direct ? <span className="channel-name"><ChannelMark channel="manual" small/>Doğrudan satış</span> : <ChannelName channel={s.channel}/>}
      {!direct && s.account && <small className="store-identity">{s.account}</small>}
      {best && <span className="scenario-best-tag"><Award size={14} aria-hidden="true"/>En yüksek tahmini kâr</span>}
    </header>
    <dl className="scenario-values">
      {rows.map(([label, value, note]) => <div key={label}><dt>{label}</dt><dd><b>{value}</b>{note && <small>{note}</small>}</dd></div>)}
      <div className="scenario-profit-unit"><dt>Birim tahmini kâr</dt><dd><b className={sign(s.unitProfit)}>{unit(s.unitProfit, c)}</b><small>KDV hariç</small></dd></div>
      <div className="scenario-profit"><dt>Toplam tahmini kâr</dt><dd><b className={sign(s.profit)}>{total(s.profit, c)}</b>
        <small>{s.profit === null ? "Hesaplanmadı" : "KDV hariç satış − alış − komisyon − kargo − diğer gider"}</small></dd></div>
    </dl>
    {s.reasons.length > 0 && <ul className={"scenario-reasons" + (s.profit === null ? " scenario-missing" : "")}>
      {s.reasons.map(r => <li key={r}>{r}</li>)}</ul>}
    <ScenarioInputs scenario={s} draft={draft} setDraft={setDraft}/>
  </article>;
}

/** Ürün detayındaki "Stok satış senaryosu" bölümü. */
export function StockScenarioSection({entries, catalog, physical, source, at, drafts, setDraft}: {
  entries: Product[]; catalog: Product[]; physical: Product[]; source: ScenarioSource | undefined; at: number;
  drafts: ScenarioDrafts; setDraft: (key: string, draft: ScenarioDraft) => void;
}) {
  const heading = <h3 id="scenario-title" className="scenario-title">Stok satış senaryosu</h3>;
  if (!source || source.status !== "ready") return <section className="scenario" aria-labelledby="scenario-title">{heading}
    <p className="inventory-note" role="status">{!source ? "Senaryo için kârlılık kayıtları ve komisyon kuralları gerekir." : source.status === "loading" ? "Kârlılık kayıtları ve komisyon kuralları yükleniyor…" : source.message}</p>
  </section>;
  const {card, listings} = scenarioOptions(entries, catalog, physical);
  const options = [...listings, ...(card ? [card] : [])] as ScenarioProduct[];
  const scenarios = options.map(listing => stockScenario({listing, physical, storeCatalog: catalog, ...source.data, at,
    override: draftOverride(drafts[recordKey(listing)]).override}));
  // En yüksek işareti: aynı fiziki kayıt ve adet, aynı para birimi, KDV hariç esas; tek bir en yüksek değer varsa.
  const computed = scenarios.filter(s => s.profit !== null && s.quantity !== null && s.quantity > 0);
  const same = computed.length >= 2 && computed.every(s => s.physicalId === computed[0].physicalId && s.quantity === computed[0].quantity && s.currency === computed[0].currency);
  const max = same ? computed.reduce((m, s) => s.profit! > m ? s.profit! : m, computed[0].profit!) : null;
  const bestKey = max !== null && computed.filter(s => s.profit === max).length === 1 ? computed.find(s => s.profit === max)!.key : null;
  return <section className="scenario" aria-labelledby="scenario-title">
    {heading}
    <p className="scenario-help"><Info size={15} aria-hidden="true"/>
      <span>Fiziki stokun tamamı bu mağazada satılırsa: ilan fiyatı × güncel fiziki adet. Fiziki değer (alış maliyeti) yukarıda ayrı gösterilir. Varsayım: bir adet için bir birim satıcı kargosu. Tahmindir; hiçbir kayıt değişmez.</span></p>
    {!card && <p className="inventory-note">Bu ilan doğrulanmış bir fiziki karta bağlı değil; fiziki adet ve alış maliyeti bilinmiyor.</p>}
    <div className="scenario-cards">
      {scenarios.map(s => <ScenarioCard key={s.key} scenario={s} best={s.key === bestKey}
        draft={drafts[s.key] ?? {}} setDraft={d => setDraft(s.key, d)}/>)}
    </div>
  </section>;
}

/** Fiziki envanter görünümündeki mağaza bazlı özet: filtreye uyan bütün fiziki kartlar (tüm sayfalar). */
export function StockScenarioSummary({cards, stores, catalog, physical, source, at, drafts, filtered}: {
  cards: Product[]; stores: ScenarioStore[]; catalog: Product[]; physical: Product[]; source: ScenarioSource | undefined; at: number;
  drafts: ScenarioDrafts; filtered: boolean;
}) {
  const heading = <h3 id="scenario-summary-title" className="scenario-title">Stok satış senaryosu · mağaza özeti</h3>;
  if (!source || source.status !== "ready") return <section className="scenario scenario-summary" aria-labelledby="scenario-summary-title">{heading}
    <p className="inventory-note" role="status">{!source ? "Senaryo için kârlılık kayıtları ve komisyon kuralları gerekir." : source.status === "loading" ? "Kârlılık kayıtları ve komisyon kuralları yükleniyor…" : source.message}</p>
  </section>;
  const summaries = storeScenarioSummaries({cards, stores, catalog, physical, ...source.data, at, overrides: draftOverrides(drafts)});
  const unique = new Set(cards.filter(c => c.channel === "manual").map(recordKey)).size;
  return <section className="scenario scenario-summary" aria-labelledby="scenario-summary-title">
    {heading}
    <p className="scenario-help"><Info size={15} aria-hidden="true"/>
      <span>{filtered ? "Filtreye uyan" : "Bütün"} {countText(unique)} fiziki ürünün (tüm sayfalar) her mağazada ayrı ayrı satılması varsayımı. Her fiziki kayıt bir mağaza senaryosunda bir kez sayılır; mağaza toplamları birbirine eklenmez. Bilinen satış, fiziki adedi ve ilan fiyatı bilinen ürünleri kendi para birimi ve KDV esasıyla toplar; kâr kapsamı yalnızca kârı hesaplanan ürünleri içerir (KDV hariç, TRY). Bir adet için bir birim satıcı kargosu varsayılır.</span></p>
    <div className="scenario-cards">
      {summaries.map(s => <article key={s.key} className={"scenario-card" + (s.best ? " scenario-best" : "")} aria-label={s.label + " özeti"}>
        <header className="scenario-card-head">
          {s.channel === "manual" ? <span className="channel-name"><ChannelMark channel="manual" small/>Doğrudan satış</span> : <ChannelName channel={s.channel}/>}
          {s.channel !== "manual" && s.account && <small className="store-identity">{s.account}</small>}
          {s.best && <span className="scenario-best-tag"><Award size={14} aria-hidden="true"/>En yüksek tahmini kâr</span>}
        </header>
        <dl className="scenario-values">
          {s.sales.length ? s.sales.map(t => <div key={t.currency + String(t.basis)} className="scenario-sales"><dt>Bilinen satış · {t.currency}</dt>
            <dd><b>{minorText(t.amount, t.currency)}</b><small>{t.basis === null ? "KDV esası belirsiz" : basisNames[t.basis]} · {countText(t.skus)} SKU · {countText(t.units)} adet</small></dd></div>)
            : <div className="scenario-sales"><dt>Bilinen satış</dt><dd><b>—</b><small>Fiziki adedi ve ilan fiyatı bilinen ürün yok</small></dd></div>}
          <div><dt>Kâr kapsamı</dt><dd><b>{countText(s.skus)} SKU · {countText(s.units)} adet</b><small>{s.complete ? "Kapsam tam" : "Kısmi kapsam"}</small></dd></div>
          <div><dt>Kâr kapsamında satış</dt><dd><b>{s.skus ? minorText(s.netSales, s.currency) : "—"}</b><small>KDV hariç · {s.currency}</small></dd></div>
          <div><dt>Alış maliyeti</dt><dd><b>{s.skus ? minorText(s.purchase, s.currency) : "—"}</b><small>Kâr kapsamı · KDV hariç</small></dd></div>
          <div><dt>Komisyon</dt><dd><b>{s.skus ? minorText(s.commission, s.currency) : "—"}</b><small>Kâr kapsamı</small></dd></div>
          <div><dt>Satıcı kargosu</dt><dd><b>{s.skus ? minorText(s.shipping, s.currency) : "—"}</b><small>Kâr kapsamı</small></dd></div>
          <div><dt>Diğer gider</dt><dd><b>{s.skus ? minorText(s.extra, s.currency) : "—"}</b><small>Kâr kapsamı</small></dd></div>
          <div className="scenario-profit"><dt>Tahmini kâr</dt><dd><b className={sign(s.skus ? s.profit : null)}>{s.skus ? minorText(s.profit, s.currency) : "—"}</b>
            <small>{s.complete ? "Kâr kapsamı tam · KDV hariç" : "Yalnızca kâr kapsamındaki ürünler · KDV hariç"}</small></dd></div>
        </dl>
        {Object.keys(s.gaps).length > 0 && <ul className="scenario-reasons scenario-missing" aria-label="Hesaplanamayan kapsam">
          {(Object.entries(s.gaps) as [ScenarioGap, {skus: number; units: number}][]).map(([g, v]) =>
            <li key={g}><b>{scenarioGapNames[g]}</b>: {countText(v.skus)} SKU · {countText(v.units)} adet</li>)}
        </ul>}
      </article>)}
    </div>
    {!summaries.some(s => s.best) && summaries.length > 1 && <p className="inventory-note">“En yüksek tahmini kâr” işareti yalnızca kapsamı tam, aynı stok kümesi ve para birimindeki mağazalar arasında verilir.</p>}
  </section>;
}
