"use client";
// Fiyat ve maliyet planı → Simülasyon (#59; hazır değişiklikler #89). Seçili SKU'nun her kanal/mağaza kaydına aynı fiyat, alış, kargo ve komisyon değişikliği
// uygulanır; yeni birim kâr, marj, başabaş fiyatı ve aynı toplam kâr için gereken adet gösterilir. Girdi kaydedilmez;
// kayıt ve mağaza fiyatı değişmez. Hesap `simulateSku` (lib/commerce/profit.ts).
import { useState } from "react";
import { CircleAlert, RotateCcw, SlidersHorizontal } from "lucide-react";
import { ChannelName, Select } from "../panel-ui";
import { HowCalculated } from "../management/insight-ui";
import { countText } from "@/lib/commerce/model";
import { money, parseSigned, percent, signClass, simulateSku, simulationSkus, type ProfitRecord, type SimulationShift } from "@/lib/commerce/profit";

type Kind = SimulationShift["kind"];
const empty = {price: "", priceKind: "percent" as Kind, purchase: "", purchaseKind: "percent" as Kind, shipping: "", commission: ""};

export function ProfitSimulation({records, currency}: {records: ProfitRecord[]; currency: string}) {
  const skus = simulationSkus(records);
  const [chosen, setChosen] = useState("");
  const [form, setForm] = useState(empty);
  const key = skus.some(s => s.key === chosen) ? chosen : (skus.find(s => s.currency === currency && s.count > 1) ?? skus.find(s => s.currency === currency) ?? skus[0])?.key ?? "";
  const sku = skus.find(s => s.key === key);
  if (!sku) return null;
  const code = sku.currency;
  const values = {price: parseSigned(form.price), purchase: parseSigned(form.purchase), shipping: parseSigned(form.shipping), commission: parseSigned(form.commission)};
  const invalid = Object.values(values).some(v => v === null);
  const result = invalid ? null : simulateSku(records, key, {price: {kind: form.priceKind, value: values.price!}, purchase: {kind: form.purchaseKind, value: values.purchase!},
    shipping: values.shipping!, commissionPoints: values.commission!});
  const set = (patch: Partial<typeof empty>) => setForm({...form, ...patch});
  // Hazır değişiklikler (#89): her düğme yalnız kendi alanını doldurur; birlikte basılınca etkiler birleşir. Kargo tutarı kaydın para birimindedir.
  const presets: [string, Partial<typeof empty>][] = [["%5 indirim", {price: "-5", priceKind: "percent"}], ["Kargo +" + money(1000, code), {shipping: "10"}], ["Komisyon +1 puan", {commission: "1"}]];
  const value = (n: number) => (n < 0 ? "−" : "") + money(Math.abs(n), code);
  const pair = (before: string, after: string | null) => <>{after ?? "—"}{after !== before && <small>önce {before}</small>}</>;
  const kind = (label: string, v: Kind, onChange: (k: Kind) => void) => <label>{label}
    <select value={v} onChange={e => onChange(e.target.value as Kind)}><option value="percent">%</option><option value="amount">{code}</option></select></label>;

  return <section className="panel insight-table-panel simulation" aria-labelledby="simulasyon-title">
    <div className="insight-head">
      <h2 id="simulasyon-title"><SlidersHorizontal size={19} aria-hidden="true"/> Simülasyon</h2>
      <p>“%5 indirim yaparsam” veya “kargo ₺10 artarsa” gibi bir değişikliğin ürünün bütün kanal kayıtlarındaki etkisi. Girdi kaydedilmez; kayıtlar ve mağaza fiyatı değişmez.</p>
    </div>
    <div className="insight-filters">
      <Select value={key} label="Simülasyon ürünü" onChange={v => setChosen(v)}>
        {skus.map(s => <option key={s.key} value={s.key}>{s.sku} · {s.name} · {s.currency} ({countText(s.count)} kayıt)</option>)}
      </Select>
    </div>
    <div className="simulation-presets" role="group" aria-label="Hazır değişiklikler">
      {presets.map(([name, patch]) => <button key={name} type="button" className="btn subtle" aria-pressed={Object.entries(patch).every(([k, v]) => form[k as keyof typeof empty] === v)}
        onClick={() => set(patch)}>{name}</button>)}
      <button type="button" className="btn subtle" onClick={() => setForm(empty)} disabled={JSON.stringify(form) === JSON.stringify(empty)}>
        <RotateCcw size={15} aria-hidden="true"/> Sıfırla</button>
    </div>
    <div className="insight-dates simulation-fields">
      <fieldset><legend>Satış fiyatı</legend>
        <label>Fiyat değişimi<input inputMode="decimal" value={form.price} onChange={e => set({price: e.target.value})}/></label>
        {kind("Fiyat değişimi türü", form.priceKind, k => set({priceKind: k}))}</fieldset>
      <fieldset><legend>Alış fiyatı</legend>
        <label>Alış değişimi<input inputMode="decimal" value={form.purchase} onChange={e => set({purchase: e.target.value})}/></label>
        {kind("Alış değişimi türü", form.purchaseKind, k => set({purchaseKind: k}))}</fieldset>
      <fieldset><legend>Gider</legend>
        <label>Kargo değişimi ({code})<input inputMode="decimal" value={form.shipping} onChange={e => set({shipping: e.target.value})}/></label>
        <label>Komisyon değişimi (puan)<input inputMode="decimal" value={form.commission} onChange={e => set({commission: e.target.value})}/></label></fieldset>
    </div>
    <p className="insight-hint">Eksi değer indirim veya azalıştır (ör. −5). Yüzde, satış ve alış fiyatına uygulanır; komisyon puanı orana eklenir (12 + 1 = %13). Tutarlar KDV hariç, kaydın para birimindedir.</p>
    {invalid ? <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Değişiklikleri sayı olarak girin (ör. −5, 2,5 veya 10).</p> : result && <>
      <p className="insight-coverage">
        <span><b>Planlanan kâr (kayıttaki adetlerle):</b> {value(result.before)} → {result.after === null ? "—" : <span className={signClass(result.after)}>{value(result.after)}</span>}</span>
        {result.after !== null && <span><b>Fark:</b> <span className={signClass(result.after - result.before)}>{(result.after > result.before ? "+" : "") + value(result.after - result.before)}</span></span>}</p>
      <div className="insight-scroll"><table className="insight-table">
        <thead><tr><th scope="col">Kanal ve mağaza</th><th scope="col">Satış fiyatı</th><th scope="col">Birim kâr</th><th scope="col">Marj</th>
          <th scope="col">Başabaş fiyatı</th><th scope="col">Toplam kâr</th><th scope="col">Aynı toplam kâr için</th></tr></thead>
        <tbody>{result.rows.map(r => <tr key={r.record.id} data-loss={r.after && r.after.profit <= 0 || undefined}>
          <th scope="row">{r.record.channel === "manual" ? "Doğrudan satış" : <ChannelName channel={r.record.channel}/>}
            {r.record.account && <small className="store-identity">{r.record.account}</small>}<small>{countText(r.record.units)} adet · komisyon {percent((r.after?.commissionBp ?? r.record.commissionBp) / 100)}</small></th>
          <td data-label="Satış fiyatı">{pair(money(r.before.sale, code), r.after && money(r.after.sale, code))}</td>
          <td data-label="Birim kâr" className={r.after ? signClass(r.after.profit) : undefined}>{pair(value(r.before.profit), r.after && value(r.after.profit))}</td>
          <td data-label="Marj">{pair(percent(r.before.margin), r.after && percent(r.after.margin))}</td>
          <td data-label="Başabaş fiyatı">{r.breakEven === null ? "—" : money(r.breakEven, code)}</td>
          <td data-label="Toplam kâr" className={r.after ? signClass(r.after.total) : undefined}>{pair(value(r.before.total), r.after && value(r.after.total))}</td>
          <td data-label="Aynı toplam kâr için">{r.units !== null ? countText(r.units) + " adet" : "—"}
            {r.note && <small>{r.note === "Kârla korunamaz" ? <span className="insight-badge" data-tone="warn">{r.note}</span> : r.note}</small>}</td></tr>)}</tbody>
      </table></div>
      <HowCalculated><p className="insight-hint">Başabaş fiyatı yeni giderlerle birim kârı sıfırlayan en düşük satış fiyatıdır. Gereken adet, kayıttaki toplam kârı yeni birim kârla korumak için yukarı yuvarlanır;
        yeni birim kâr sıfır veya altındaysa “Kârla korunamaz”. Komisyon kademeleri yeniden seçilmez.</p></HowCalculated>
    </>}
  </section>;
}
