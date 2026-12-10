"use client";
// Yönetim Raporu → İadeler (#57). Mağaza ve SKU × mağaza bazında sipariş edilen adet, tam/kısmi iade, iade oranı, iade
// edilen satış ve tam iade paketlerinin satıcı kargo zararı. Veri kalıcı sipariş geçmişinin salt okunur okumasıdır
// (`useHistory`); hesap `returnAnalysis` (lib/commerce/insights.ts). Yazma yoktur.
import { useState } from "react";
import { CircleAlert, Info, Undo2 } from "lucide-react";
import { ChannelName, Select } from "../panel-ui";
import { usePanelClient } from "../panel-client";
import { useHistory } from "./history-data";
import { presetPatch, returnKindFromHash, scopeCurrencies, scopePeriod, singlePreset, type ReportScope } from "./views";
import { HowCalculated } from "./insight-ui";
import type { DirectPanel } from "@/lib/commerce/direct-sale";
import { periodCoverage, returnAnalysis, type PartialAmount, type ReturnFigures  } from "@/lib/commerce/insights";
import { countText, dateTime, day, type Connected } from "@/lib/commerce/model";
import { money, percent } from "@/lib/commerce/profit";

const presets = {"last-30": "Son 30 gün", "month-to-date": "Bu ay", "last-month": "Geçen ay"} as const;
const scopes = {high: "Yüksek iade", returned: "İade alanlar", all: "Tüm ürünler"} as const;
type Scope = keyof typeof scopes;
const pageSize = 20;

export default function Returns({connections, direct, now, demo, scope, onScope}: {
  connections: Connected[]; direct: Pick<DirectPanel, "orders" | "products">; now: number; demo: boolean;
  /** Ortak dönem ve para birimi (#69). */
  scope: ReportScope; onScope: (patch: Partial<ReportScope>) => void;
}) {
  const client = usePanelClient();
  const preset = singlePreset(scope), chosen = scope.currency;
  const setCurrency = (currency: string) => onScope({currency});
  // Genel bakıştaki "Yüksek iadeli ürün" maddesi (#72) `?kapsam=yuksek` ile açar.
  const [kind, setKind] = useState<Scope>(() => (typeof window === "undefined" ? null : returnKindFromHash(window.location.hash)) ?? "returned");
  const [shown, setShown] = useState(pageSize);
  const period = scopePeriod(scope, now);
  const history = useHistory(client, demo ? null : period, connections, direct);

  if (demo) return <section className="panel insight" aria-labelledby="iadeler-title">
    <h2 id="iadeler-title"><Undo2 size={19} aria-hidden="true"/> İade analizi</h2>
    <p className="notice info"><Info size={17} aria-hidden="true"/>İade analizi mağaza bağlandıktan sonra kalıcı sipariş geçmişiyle çalışır.</p>
  </section>;

  const ready = history.status === "ready" ? history : null;
  const {codes, currency, empty: noCurrency} = scopeCurrencies(ready ? ready.report.rows.map(r => r.shipment.currency) : [], chosen);
  const result = ready && period ? returnAnalysis(ready.report.rows, period, currency) : null;
  const coverage = ready && period ? periodCoverage(period, connections, ready.windows, now) : null;
  const counts = result ? {high: result.skus.filter(s => s.high).length, returned: result.skus.filter(s => s.returned > 0).length, all: result.skus.length} : null;
  const skus = result ? result.skus.filter(s => kind === "all" || (kind === "high" ? s.high : s.returned > 0)) : [];
  const amount = (a: PartialAmount) => a.of === 0 ? "—" : <>{a.known ? money(a.amount, currency) : "—"}
    {a.known < a.of && <small>{countText(a.known)} / {countText(a.of)} satır</small>}</>;
  const cells = (f: ReturnFigures) => <>
    <td data-label="Sipariş adedi">{countText(f.ordered)}<small>{countText(f.orders)} sipariş</small></td>
    <td data-label="İade adedi">{countText(f.returned)}{f.returned > 0 && <small>{countText(f.full)} tam · {countText(f.partial)} kısmi</small>}</td>
    <td data-label="İade oranı">{percent(f.rate)}</td>
    <td data-label="İade edilen satış">{amount(f.refunded)}</td>
    <td data-label="İade kargo zararı" className={f.shipping.known && f.shipping.amount > 0 ? "loss" : undefined}>
      {f.shipping.of === 0 ? "—" : <>{f.shipping.known ? "−" + money(f.shipping.amount, currency) : "—"}
        <small>{countText(f.packages)} paket{f.shipping.known < f.shipping.of ? " · " + countText(f.shipping.of - f.shipping.known) + " satırda kargo yok" : ""}</small></>}</td>
    <td data-label="Sonuç bekliyor">{f.pending ? countText(f.pending) + " satır" : "—"}</td>
  </>;
  const head = (first: string) => <tr><th scope="col">{first}</th><th scope="col">Sipariş adedi</th><th scope="col">İade adedi</th><th scope="col">İade oranı</th>
    <th scope="col">İade edilen satış</th><th scope="col">İade kargo zararı</th><th scope="col">Sonuç bekliyor</th></tr>;

  return <div className="insight">
    <section className="panel insight-controls" aria-labelledby="iadeler-title">
      <div className="insight-head">
        <h2 id="iadeler-title"><Undo2 size={19} aria-hidden="true"/> İade analizi</h2>
        <p>Hangi ürün ve mağaza çok iade alıyor, iadenin kargo zararı ne kadar. Tutarlar KDV hariç, seçili para birimindedir.</p>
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
        {coverage && <> · {coverage.status === "full" ? "Tam geçmiş" : coverage.status === "none" ? "Geçmiş yok" : "Kısmi geçmiş · " + countText(coverage.missingDays) + " mağaza-gün eksik"}</>}</p>
        : <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Geçerli başlangıç ve bitiş tarihleri girin (en çok 400 gün).</p>}
    </section>
    {history.status === "loading" && <p className="notice" role="status">Sipariş geçmişi yükleniyor…</p>}
    {history.status === "error" && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{history.message}</p>}
    {result && counts && <>
      {ready?.partial && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Geçmiş okuma sınırına ulaşıldı (5.000 paket); daha kısa dönem seçin.</p>}
      <section className="panel insight-table-panel" aria-labelledby="iadeler-kanal">
        <h3 id="iadeler-kanal">Mağaza ortalamaları · {currency}</h3>
        <p className="insight-coverage">
          <span><b>Genel iade oranı:</b> {percent(result.total.rate)}</span>
          <span><b>İade:</b> {countText(result.total.returned)} / {countText(result.total.ordered)} adet</span>
          <span><b>İade kargo zararı:</b> {result.total.shipping.known ? "−" + money(result.total.shipping.amount, currency) : "—"}</span>
          <span><b>Yüksek iade:</b> {countText(counts.high)} ürün</span>
          {result.total.pending > 0 && <span><b>Sonuç bekliyor:</b> {countText(result.total.pending)} satır</span>}</p>
        {result.stores.length ? <div className="insight-scroll"><table className="insight-table">
          <thead>{head("Mağaza")}</thead>
          <tbody>{result.stores.map(s => <tr key={s.key}><th scope="row"><ChannelName channel={s.channel}/><small className="store-identity">{s.account}</small></th>{cells(s)}</tr>)}
            {result.stores.length > 1 && <tr className="insight-total"><th scope="row">Genel</th>{cells(result.total)}</tr>}</tbody>
        </table></div> : <p className="insight-muted">Bu dönemde satış yok.</p>}
      </section>
      <section className="panel insight-table-panel" aria-labelledby="iadeler-urun">
        <h3 id="iadeler-urun">Ürün ve mağaza bazında iadeler</h3>
        <div className="insight-filters" role="group" aria-label="İade kapsamı">
          {(Object.keys(scopes) as Scope[]).map(id => <button key={id} type="button" className="btn subtle insight-chip" aria-pressed={kind === id}
            onClick={() => { setKind(id); setShown(pageSize); }}>{scopes[id]} <b>{countText(counts[id])}</b></button>)}
        </div>
        {skus.length ? <div className="insight-scroll"><table className="insight-table">
          <thead>{head("Ürün ve mağaza")}</thead>
          <tbody>{skus.slice(0, shown).map(s => <tr key={s.key} data-high={s.high || undefined}>
            <th scope="row">{s.name}<small className="mono">{s.sku || "SKU yok"}</small>
              <small><ChannelName channel={s.channel}/> · {s.account}</small>
              {s.high && <span className="insight-badge" data-tone="warn">Yüksek iade</span>}</th>{cells(s)}</tr>)}</tbody>
        </table></div> : <p className="insight-muted">{kind === "high" ? "Bu dönemde yüksek iadeli ürün yok." : kind === "returned" ? "Bu dönemde iade yok." : "Bu dönemde satış yok."}</p>}
        {skus.length > shown && <button type="button" className="btn subtle" onClick={() => setShown(n => n + pageSize)}>Daha fazla göster ({countText(skus.length - shown)})</button>}
        <HowCalculated><p className="insight-hint">Bekleyen ve iptal edilen paketler hariçtir. İade adedi, tam iade paketinde sipariş edilen adedin tamamı, diğer
          satırlarda sipariş edilen adetten iade veya iptalle düşen adettir. Net adedi bilinmeyen satır iade sayılmaz, “Sonuç bekliyor”da kalır.
          İade edilen satış sevk değeri − net satıştır; iade kargo zararı yalnız tam iade paketlerinin doğrulanmış satıcı kargosudur.
          “Yüksek iade”: en az 2 iade, oran ≥ %10 ve aynı mağazanın ortalamasının en az 1,5 katı. İade nedeni kanallardan ortak modelde gelmez.</p></HowCalculated>
      </section>
    </>}
  </div>;
}
