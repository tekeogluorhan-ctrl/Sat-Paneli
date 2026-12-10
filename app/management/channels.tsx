"use client";
// Yönetim Raporu → Kanallar (#55). Aynı ürünün mağazalardaki net adet, satış, komisyon sonrası kâr, birim net kâr, marj,
// iade oranı ve satış hızı. Veri kalıcı sipariş geçmişinin salt okunur okumasıdır (`useHistory`); yazma yoktur.
import { useState } from "react";
import { CircleAlert, Info, Network } from "lucide-react";
import { ChannelName, Select } from "../panel-ui";
import { usePanelClient } from "../panel-client";
import { useHistory } from "./history-data";
import { presetPatch, scopePeriod, singlePreset, type ReportScope, scopeCurrencies } from "./views";
import { Completeness, HowCalculated } from "./insight-ui";
import type { SalesLinesInitial } from "./sales-lines";
import type { DirectPanel } from "@/lib/commerce/direct-sale";
import { channelComparison, lineReach, periodCoverage, periodText, type ChannelStats } from "@/lib/commerce/insights";
import { countText, dateTime, day, type Connected } from "@/lib/commerce/model";
import { money, percent } from "@/lib/commerce/profit";

const presets = {"last-30": "Son 30 gün", "month-to-date": "Bu ay", "last-month": "Geçen ay"} as const;
const pageSize = 20;

export default function Channels({connections, direct, now, demo, scope, onScope, onLines, lineKeys}: {
  connections: Connected[]; direct: Pick<DirectPanel, "orders" | "products">; now: number; demo: boolean;
  /** Ortak dönem ve para birimi (#69). */
  scope: ReportScope; onScope: (patch: Partial<ReportScope>) => void;
  /** Veri tamlığı rozetinden Satış satırları (#74). */
  onLines?: (initial: SalesLinesInitial) => void;
  /** Satış satırları tablosundaki satır anahtarları (#74 inceleme): "Tamamla"nın ulaşabildiği satırlar. */
  lineKeys?: ReadonlySet<string>;
}) {
  const client = usePanelClient();
  const preset = singlePreset(scope), chosen = scope.currency;
  const setCurrency = (currency: string) => onScope({currency});
  const [multi, setMulti] = useState(true);
  const [shown, setShown] = useState(pageSize);
  const period = scopePeriod(scope, now);
  const history = useHistory(client, demo ? null : period, connections, direct);

  if (demo) return <section className="panel insight" aria-labelledby="kanallar-title">
    <h2 id="kanallar-title"><Network size={19} aria-hidden="true"/> Kanal karşılaştırması</h2>
    <p className="notice info"><Info size={17} aria-hidden="true"/>Kanal karşılaştırması mağaza bağlandıktan sonra kalıcı sipariş geçmişiyle çalışır.</p>
  </section>;

  const ready = history.status === "ready" ? history : null;
  const {codes, currency, empty: noCurrency} = scopeCurrencies(ready ? ready.report.rows.map(r => r.shipment.currency) : [], chosen);
  const result = ready && period ? channelComparison(ready.report.rows, period, currency, now) : null;
  const coverage = ready && period ? periodCoverage(period, connections, ready.windows, now) : null;
  const skus = result ? result.skus.filter(s => !multi || s.stores.length > 1) : [];
  const value = (n: number | null) => n === null ? "—" : (n < 0 ? "−" : "") + money(Math.abs(Math.round(n)), currency);
  const rate = (n: number | null) => n === null ? "—" : n.toLocaleString("tr-TR", {maximumFractionDigits: 2}) + " / gün";
  // #87: hücre altı kapsam notu yok (kapsam tek rozette). Telefonda kanal kartı Net adet, Net satış, Kâr, Marj, İade; ürün
  // bazında mağaza kartı Birim net kâr ve Marj gösterir; diğer alanlar yalnız masaüstü tablosundadır (`desk-only`).
  const cells = (s: ChannelStats, sku = false) => {
    const desk = (on: boolean) => on ? "desk-only" : undefined;
    return <>
      <td data-label="Net adet" className={desk(sku)}>{s.units.known ? countText(s.units.amount) : "—"}</td>
      <td data-label="Net satış" className={desk(sku)}>{value(s.sales.known ? s.sales.amount : null)}</td>
      <td data-label="Kâr" className={[desk(sku), s.profit.known && s.profit.amount < 0 ? "loss" : ""].filter(Boolean).join(" ") || undefined}>
        {value(s.profit.known ? s.profit.amount : null)}{s.estimated > 0 && <span className="insight-badge">Tahmini</span>}</td>
      <td data-label="Birim net kâr" className={[desk(!sku), s.unitProfit !== null && s.unitProfit < 0 ? "loss" : ""].filter(Boolean).join(" ") || undefined}>{value(s.unitProfit)}</td>
      <td data-label="Marj">{percent(s.margin)}</td>
      <td data-label="İade" className={desk(sku)}>{percent(s.returns.rate)}</td>
      <td data-label="Hız" className="desk-only">{rate(s.daily)}</td>
    </>;
  };
  const head = () => <tr><th scope="col">Mağaza</th><th scope="col">Net adet</th><th scope="col">Net satış</th><th scope="col">Kâr</th>
    <th scope="col">Birim net kâr</th><th scope="col">Marj</th><th scope="col">İade</th><th scope="col">Hız</th></tr>;

  return <div className="insight">
    <section className="panel insight-controls" aria-labelledby="kanallar-title">
      <div className="insight-head">
        <h2 id="kanallar-title"><Network size={19} aria-hidden="true"/> Kanal karşılaştırması</h2>
        <p>Aynı ürünün hangi mağazada daha çok kazandırdığı. Kâr komisyon sonrasıdır; tutarlar KDV hariç, seçili para birimindedir.</p>
      </div>
      <div className="insight-filters">
        <Select value={preset} label="Dönem" onChange={v => { onScope(presetPatch(v, scope, now)); setShown(pageSize); }}>
          {Object.entries(presets).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          <option value="custom">Özel tarih</option>
        </Select>
        {codes.length > 1 && <Select value={currency} label="Para birimi" onChange={setCurrency}>{codes.map(c => <option key={c}>{c}</option>)}</Select>}
        {ready && noCurrency && <p className="notice info" data-currency-empty>Seçili dönemde {currency} satırı yok; para birimleri birleştirilmez.</p>}
      </div>
      {preset === "custom" && <div className="insight-dates"><fieldset><legend>Dönem</legend>
        <label>Başlangıç<input type="date" value={scope.start} onChange={e => onScope({start: e.target.value})}/></label>
        <label>Bitiş<input type="date" value={scope.end} onChange={e => onScope({end: e.target.value})}/></label>
      </fieldset></div>}
      {period ? <p className="insight-periods">{dateTime(period.start, {day: "numeric", month: "short", year: "numeric"})} – {dateTime(period.end - day, {day: "numeric", month: "short", year: "numeric"})}
        {coverage && coverage.status !== "full" && <> · {coverage.status === "none" ? "Geçmiş yok" : "Kısmi geçmiş · " + countText(coverage.missingDays) + " mağaza-gün eksik"}</>}</p>
        : <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Geçerli başlangıç ve bitiş tarihleri girin (en çok 400 gün).</p>}
    </section>
    {history.status === "loading" && <p className="notice" role="status">Sipariş geçmişi yükleniyor…</p>}
    {history.status === "error" && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{history.message}</p>}
    {result && <>
      {ready?.partial && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Geçmiş okuma sınırına ulaşıldı (5.000 paket); daha kısa dönem seçin.</p>}
      <section className="panel insight-table-panel" aria-labelledby="kanallar-toplam">
        <h3 id="kanallar-toplam">Kanal toplamları · {currency}</h3>
        <Completeness known={result.totals.reduce((n, s) => n + s.profit.known, 0)} total={result.totals.reduce((n, s) => n + s.lines, 0)}
          onComplete={onLines && period ? () => onLines({...periodText(period), currency, focus: "missing"}) : undefined}
          reach={ready && period && lineKeys ? lineReach(ready.report.rows, period, currency, lineKeys) : null}/>
        {result.totals.length ? <div className="insight-scroll"><table className="insight-table">
          <thead>{head()}</thead>
          <tbody>{result.totals.map(s => <tr key={s.key}><th scope="row"><ChannelName channel={s.channel}/><small className="store-identity">{s.account}</small></th>{cells(s)}</tr>)}</tbody>
        </table></div> : <p className="insight-muted">Bu dönemde satış yok.</p>}
        {/* İadeler aynı başlıkta (#68): ürün bazında tam/kısmi iade ve iade kargo zararı ayrı görünümdedir. */}
        {result.totals.some(s => s.returns.returned > 0) && <p className="insight-link"><a href="#yonetim/iadeler">İade ayrıntısı ve iade kargo zararı: İadeler görünümü <span aria-hidden="true">→</span></a></p>}
      </section>
      <section className="panel insight-table-panel" aria-labelledby="kanallar-urun">
        <h3 id="kanallar-urun">Ürün bazında mağazalar</h3>
        <div className="insight-filters" role="group" aria-label="Ürün kapsamı">
          <button type="button" className="btn subtle insight-chip" aria-pressed={multi} onClick={() => { setMulti(true); setShown(pageSize); }}>
            Birden çok mağazada satılanlar <b>{countText(result.skus.filter(s => s.stores.length > 1).length)}</b></button>
          <button type="button" className="btn subtle insight-chip" aria-pressed={!multi} onClick={() => { setMulti(false); setShown(pageSize); }}>
            Tüm ürünler <b>{countText(result.skus.length)}</b></button>
        </div>
        {skus.length ? skus.slice(0, shown).map(p => <article key={p.key} className="insight-sku" aria-label={p.name}>
          <h4>{p.name}<small className="mono">{p.sku || "SKU yok"}</small></h4>
          <div className="insight-scroll"><table className="insight-table">
            <thead>{head()}</thead>
            <tbody>{p.stores.map(s => <tr key={s.key} data-best={s.best || undefined}><th scope="row"><ChannelName channel={s.channel}/>
              <small className="store-identity">{s.account}</small>{s.best && <span className="insight-badge" data-tone="ok">En yüksek birim kâr</span>}</th>{cells(s, true)}</tr>)}</tbody>
          </table></div>
          {p.stores.length > 1 && !p.comparable && <p className="insight-muted">Birim kâr en az iki mağazada hesaplanamadığı için karşılaştırma işareti yok.</p>}
        </article>) : <p className="insight-muted">{multi ? "Bu dönemde birden çok mağazada satılan ürün yok." : "Bu dönemde satış yok."}</p>}
        {skus.length > shown && <button type="button" className="btn subtle" onClick={() => setShown(n => n + pageSize)}>Daha fazla göster ({countText(skus.length - shown)})</button>}
        <HowCalculated><p className="insight-hint">Bekleyen ve iptal kalemler hariçtir. Birim net kâr, kârı ve net adedi bilinen satırlardan hesaplanır; işaret yalnız en az iki mağazada birim kâr hesaplanabiliyorsa ve en yüksek değer tekse konur. İade oranı, sipariş edilen adetten iade veya iptalle düşen adettir. Telefonda ürün kartı birim net kâr ve marjı gösterir; diğer sütunlar geniş ekranda.</p></HowCalculated>
      </section>
    </>}
  </div>;
}
