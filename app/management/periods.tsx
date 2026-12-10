"use client";
// Yönetim Raporu → Dönemler (#52, #87: "Bu dönem / Önceki dönem", tek tamlık rozeti, 4 ölçü + maliyet dökümü). İki dönemi kalıcı sipariş geçmişinden, Satış Satırları kurallarıyla karşılaştırır.
// Açılış ve dönem değişimi yalnızca salt okunur geçmiş okuması yapar; D1'e yazılmaz, mağazaya istek gitmez.
import { useMemo, useState } from "react";
import { CalendarRange, CircleAlert, Info } from "lucide-react";
import { ChannelName, Select } from "../panel-ui";
import { usePanelClient } from "../panel-client";
import { useHistory } from "./history-data";
import { customPeriod, presetPatch, type ReportScope, scopeCurrencies } from "./views";
import { Completeness, HowCalculated } from "./insight-ui";
import type { SalesLinesInitial } from "./sales-lines";
import type { DirectPanel } from "@/lib/commerce/direct-sale";
import {
  comparePeriods, keyReach, periodCoverage, unionCompleteness, periodPresets, periodText, presetPeriods,
  type Change, type Period, type PeriodCoverage, type PeriodSummary,
} from "@/lib/commerce/insights";
import { countText, dateTime, day, type Connected } from "@/lib/commerce/model";
import { money, percent } from "@/lib/commerce/profit";

const range = (p: Period) => dateTime(p.start, {day: "numeric", month: "short", year: "numeric"}) + " – " +
  dateTime(p.end - day, {day: "numeric", month: "short", year: "numeric"});
const coverageText = (c: PeriodCoverage) => c.status === "full" ? "Tam geçmiş" : c.status === "none" ? "Geçmiş yok" :
  "Kısmi geçmiş · " + countText(c.missingDays) + " mağaza-gün eksik";

/** İki dönemin rozeti tek (#87); ulaşılabilir ve eski satırlar iki dönemden toplanır (#74 inceleme). */

export default function Periods({connections, direct, now, demo, scope, onScope, onLines, lineKeys, fixableKeys}: {
  connections: Connected[]; direct: Pick<DirectPanel, "orders" | "products">; now: number; demo: boolean;
  /** Ortak dönem ve para birimi (#69). */
  scope: ReportScope; onScope: (patch: Partial<ReportScope>) => void;
  /** Veri tamlığı rozetinden Satış satırları (#74). */
  onLines?: (initial: SalesLinesInitial) => void;
  /** Satış satırları tablosundaki satır anahtarları (#74 inceleme): "Tamamla"nın ulaşabildiği satırlar. */
  lineKeys?: ReadonlySet<string>;
  /** Satış satırlarında eksik gider süzgecine giren satır anahtarları. */
  fixableKeys?: ReadonlySet<string>;
}) {
  const client = usePanelClient();
  // Bu dönem (a) ortak seçimdir (#69); özel tarihte önceki dönem (b) varsayılan olarak hemen önceki eş uzunlukta dönemdir ve burada değiştirilebilir.
  const preset = scope.preset, chosen = scope.currency;
  const setCurrency = (currency: string) => onScope({currency});
  const [customB, setCustomB] = useState<{start: string; end: string} | null>(null);
  const periods = useMemo(() => {
    if (preset !== "custom") return presetPeriods(preset, now);
    const a = customPeriod(scope.start, scope.end);
    if (!a) return null;
    const b = customB ? customPeriod(customB.start, customB.end) : {start: a.start - (a.end - a.start), end: a.start};
    return b ? {a, b} : null;
  }, [preset, scope.start, scope.end, customB, now]);
  const shownB = customB ?? (periods ? periodText(periods.b) : {start: "", end: ""});
  const span = useMemo(() => periods ? {start: Math.min(periods.a.start, periods.b.start), end: Math.max(periods.a.end, periods.b.end)} : null, [periods]);
  const tooLong = !!span && span.end - span.start > 400 * day;
  const history = useHistory(client, demo || tooLong ? null : span, connections, direct);
  const ready = history.status === "ready" ? history : null;
  const {codes, currency, empty: noCurrency} = scopeCurrencies(ready ? ready.report.rows.map(r => r.shipment.currency) : [], chosen);
  const rows = ready?.report.rows ?? null;
  // React Compiler bileşeni kendisi önbelleğe alır; elle useMemo kullanılmaz.
  const comparison = rows && periods ? comparePeriods(rows, periods.a, periods.b, currency) : null;
  const union = rows && periods ? unionCompleteness(rows, [periods.a, periods.b], currency) : null;
  const unionReach = union && lineKeys && fixableKeys ? keyReach(union.missing, lineKeys, fixableKeys) : null;
  const coverage = ready && periods ? {a: periodCoverage(periods.a, connections, ready.windows, now), b: periodCoverage(periods.b, connections, ready.windows, now)} : null;
  const first = ready && ready.windows.length ? Math.min(...ready.windows.map(w => w.from)) : null;
  const value = (n: number | null) => n === null ? "—" : (n < 0 ? "−" : "") + money(Math.abs(n), currency);
  const signedValue = (n: number | null) => n === null ? "—" : (n < 0 ? "−" : n > 0 ? "+" : "") + money(Math.abs(n), currency);
  const signedCount = (n: number | null) => n === null ? "—" : (n < 0 ? "−" : n > 0 ? "+" : "") + countText(Math.abs(n));
  const pct = (c: Change) => c.percent === null ? "—" : (c.percent > 0 ? "+" : "") + percent(c.percent);

  if (demo) return <section className="panel insight" aria-labelledby="donemler-title">
    <h2 id="donemler-title"><CalendarRange size={19} aria-hidden="true"/> Dönem karşılaştırması</h2>
    <p className="notice info"><Info size={17} aria-hidden="true"/>Dönem karşılaştırması mağaza bağlandıktan sonra kalıcı sipariş geçmişiyle çalışır.</p>
  </section>;

  type MetricRow = {label: string; a: (s: PeriodSummary) => string; change: Change; delta: string};
  // #87: varsayılan dört ölçü; sipariş ve maliyet kalemleri "Maliyet dökümü" açılırında. Hücre altı kapsam notu yok, tamlık rozette.
  const metrics: MetricRow[] = comparison ? [
    {label: "Net satış", a: s => value(s.sales.known ? s.sales.amount : null), change: comparison.changes.sales, delta: signedValue(comparison.changes.sales.delta)},
    {label: "Net kâr", a: s => value(s.profit.known ? s.profit.amount : null), change: comparison.changes.profit, delta: signedValue(comparison.changes.profit.delta)},
    {label: "Marj", a: s => percent(s.margin), change: {...comparison.changes.margin, percent: null},
      delta: comparison.changes.margin.delta === null ? "—" : (comparison.changes.margin.delta > 0 ? "+" : comparison.changes.margin.delta < 0 ? "−" : "") +
        Math.abs(comparison.changes.margin.delta).toLocaleString("tr-TR", {maximumFractionDigits: 2}) + " puan"},
    {label: "Net adet", a: s => s.units.known ? countText(s.units.amount) : "—", change: comparison.changes.units, delta: signedCount(comparison.changes.units.delta)},
  ] : [];
  const breakdown: MetricRow[] = comparison ? [
    {label: "Sipariş", a: s => countText(s.orders), change: comparison.changes.orders, delta: signedCount(comparison.changes.orders.delta)},
    {label: "Ürün maliyeti", a: s => value(s.cost.known ? s.cost.amount : null), change: comparison.changes.cost, delta: signedValue(comparison.changes.cost.delta)},
    {label: "Satıcı kargosu", a: s => value(s.shipping.known ? s.shipping.amount : null), change: comparison.changes.shipping, delta: signedValue(comparison.changes.shipping.delta)},
    {label: "Komisyon", a: s => value(s.commission.known ? s.commission.amount : null), change: comparison.changes.commission, delta: signedValue(comparison.changes.commission.delta)},
  ] : [];
  const noneA = coverage?.a.status === "none", noneB = coverage?.b.status === "none";
  const cell = (none: boolean, text: string) => none ? <span className="insight-muted">Geçmiş yok</span> : text;
  const table = (rows: MetricRow[], label?: string) => comparison && <div className="insight-scroll"><table className="insight-table" aria-label={label}>
    <thead><tr><th scope="col">Ölçü</th><th scope="col">Bu dönem</th><th scope="col">Önceki dönem</th>
      <th scope="col">Değişim</th><th scope="col">%</th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.label}><th scope="row">{r.label}</th>
      <td data-label="Bu dönem">{cell(noneA, r.a(comparison.a))}</td>
      <td data-label="Önceki dönem">{cell(noneB, r.a(comparison.b))}</td>
      <td data-label="Değişim" className={!noneA && !noneB && r.change.delta !== null && r.change.delta < 0 ? "loss" : undefined}>{noneA || noneB ? "—" : r.delta}</td>
      <td data-label="%">{noneA || noneB ? "—" : pct(r.change)}</td></tr>)}</tbody>
  </table></div>;

  return <div className="insight">
    <section className="panel insight-controls" aria-labelledby="donemler-title">
      <div className="insight-head">
        <h2 id="donemler-title"><CalendarRange size={19} aria-hidden="true"/> Dönem karşılaştırması</h2>
        <p>Bu dönem seçtiğiniz ana dönem, önceki dönem karşılaştırma dönemidir. Değişim = bu dönem − önceki dönem. Tutarlar KDV hariç, seçili para birimindedir.</p>
      </div>
      <div className="insight-filters">
        <Select value={preset} label="Dönem seçimi" onChange={v => onScope(presetPatch(v, scope, now))}>
          {Object.entries(periodPresets).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          <option value="custom">Özel tarih</option>
        </Select>
        {codes.length > 1 && <Select value={currency} label="Para birimi" onChange={setCurrency}>{codes.map(c => <option key={c}>{c}</option>)}</Select>}
        {ready && noCurrency && <p className="notice info" data-currency-empty>Seçili dönemde {currency} satırı yok; para birimleri birleştirilmez.</p>}
      </div>
      {preset === "custom" && <div className="insight-dates">
        <fieldset><legend>Bu dönem</legend>
          <label>Başlangıç<input type="date" value={scope.start} onChange={e => onScope({start: e.target.value})}/></label>
          <label>Bitiş<input type="date" value={scope.end} onChange={e => onScope({end: e.target.value})}/></label>
        </fieldset>
        <fieldset><legend>Önceki dönem</legend>
          <label>Başlangıç<input type="date" value={shownB.start} onChange={e => setCustomB({...shownB, start: e.target.value})}/></label>
          <label>Bitiş<input type="date" value={shownB.end} onChange={e => setCustomB({...shownB, end: e.target.value})}/></label>
        </fieldset>
      </div>}
      {periods && <p className="insight-periods"><b>Bu dönem:</b> {range(periods.a)} <span aria-hidden="true">·</span> <b>Önceki dönem:</b> {range(periods.b)}</p>}
      {!periods && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Geçerli başlangıç ve bitiş tarihleri girin (her dönem en çok 400 gün).</p>}
      {tooLong && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>İki dönem birlikte en çok 400 günlük aralıkta olmalı.</p>}
      <p className="insight-hint"><Info size={13} aria-hidden="true"/> Geçmiş, mağaza verileri her yenilendiğinde kaydedilir.
        {first !== null && <> Geçmiş başlangıcı: <b>{dateTime(first, {day: "numeric", month: "long", year: "numeric"})}</b>.</>} Kesintisiz geçmiş için mağaza verilerini en az 14 günde bir yenileyin.</p>
    </section>
    {history.status === "loading" && <p className="notice" role="status">Sipariş geçmişi yükleniyor…</p>}
    {history.status === "error" && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{history.message}</p>}
    {comparison && coverage && <>
      {ready?.partial && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Geçmiş okuma sınırına ulaşıldı (5.000 paket); en eski paketler hesaba girmedi. Daha kısa dönem seçin.</p>}
      {(coverage.a.limited || coverage.b.limited) && <p className="notice warning">Bu dönemlerde aktarım sınırına ulaşan yenileme var; bazı siparişler geçmişte olmayabilir.</p>}
      <section className="panel insight-table-panel" aria-labelledby="donemler-ozet">
        <h3 id="donemler-ozet">Dönem özeti · {currency}</h3>
        {/* #87: kapsam yalnız geçmiş eksikse yazılır; kâr kapsamı tabloda tek rozet (iki dönemin satırları birlikte). */}
        {(coverage.a.status !== "full" || coverage.b.status !== "full") && <p className="insight-coverage">
          {coverage.a.status !== "full" && <span><b>Bu dönem:</b> {coverageText(coverage.a)}</span>}
          {coverage.b.status !== "full" && <span><b>Önceki dönem:</b> {coverageText(coverage.b)}</span>}</p>}
        {/* Tek rozet (#87); sayı ve "Tamamla" iki dönemin birleşimindeki benzersiz satırlardan (#87 inceleme 7580736172). */}
        {periods && union && <Completeness known={union.known} total={union.total}
          onComplete={onLines && span && (!unionReach || unionReach.reachable) ? () => onLines({...periodText(span), currency, focus: "all",
            keys: unionReach?.keys ?? union.missing, keysLabel: "Seçili iki dönemin eksik gideri olan satırları"}) : undefined}
          reach={unionReach}/>}
        {table(metrics)}
        <details className="insight-breakdown"><summary>Maliyet dökümü</summary>{table(breakdown, "Maliyet dökümü")}</details>
        <HowCalculated><p className="insight-hint">Bekleyen ve iptal kalemler hariçtir. Kâr yalnız maliyeti, kargosu ve komisyonu bilinen satırlardan hesaplanır; bilinmeyen tutar sıfır sayılmaz.</p></HowCalculated>
      </section>
      {(noneA || noneB) ? <p className="notice info"><Info size={17} aria-hidden="true"/>Kanal ve ürün karşılaştırması için iki dönemde de sipariş geçmişi gerekir.</p> : <>
      <section className="panel insight-table-panel" aria-labelledby="donemler-magaza">
        <h3 id="donemler-magaza">Kanal ve mağaza</h3>
        {comparison.stores.length ? <div className="insight-scroll"><table className="insight-table">
          <thead><tr><th scope="col">Mağaza</th><th scope="col">Net satış · bu dönem</th><th scope="col">Net satış · önceki</th><th scope="col">Kâr · bu dönem</th><th scope="col">Kâr · önceki</th></tr></thead>
          <tbody>{comparison.stores.map(s => {
            return <tr key={s.key}><th scope="row"><ChannelName channel={s.channel}/><small className="store-identity">{s.account}</small></th>
              <td data-label="Net satış · bu dönem">{value(s.a.sales.known ? s.a.sales.amount : null)}</td>
              <td data-label="Net satış · önceki">{value(s.b.sales.known ? s.b.sales.amount : null)}</td>
              <td data-label="Kâr · bu dönem">{value(s.a.profit.known ? s.a.profit.amount : null)}</td><td data-label="Kâr · önceki">{value(s.b.profit.known ? s.b.profit.amount : null)}</td></tr>;
          })}</tbody></table></div> : <p className="insight-muted">Bu dönemlerde satış yok.</p>}
      </section>
      <section className="panel insight-table-panel" aria-labelledby="donemler-urun">
        <h3 id="donemler-urun">Kârı en çok değişen ürünler</h3>
        {comparison.products.length ? <div className="insight-scroll"><table className="insight-table">
          <thead><tr><th scope="col">Ürün</th><th scope="col">Kâr · bu dönem</th><th scope="col">Kâr · önceki</th><th scope="col">Değişim</th></tr></thead>
          <tbody>{comparison.products.map(p => <tr key={p.key}><th scope="row">{p.name}<small className="mono">{p.sku || "SKU yok"}</small></th>
            <td data-label="Kâr · bu dönem">{value(p.profit.a)}</td><td data-label="Kâr · önceki">{value(p.profit.b)}</td>
            <td data-label="Değişim" className={p.profit.delta! < 0 ? "loss" : "positive"}>{signedValue(p.profit.delta)}</td></tr>)}</tbody>
        </table></div> : <p className="insight-muted">Kârı iki dönemde de hesaplanabilen ve değişen ürün yok.</p>}
        <HowCalculated><p className="insight-hint">Ürün kârı, dönemdeki bütün satırlarının kârı hesaplanabiliyorsa gösterilir; satışı olmayan dönem ₺0 sayılır.</p></HowCalculated>
      </section></>}
    </>}
  </div>;
}
