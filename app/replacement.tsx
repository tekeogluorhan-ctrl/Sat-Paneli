"use client";
// Ürünler ve stok › Tedarik maliyeti → Yerine koyma maliyeti (#56, #86). Fiziki kartın güncel tedarik fiyatıyla kayıtlı alış maliyetini, stok
// değerini ve mağaza ilanlarındaki birim kârı iki esasla gösterir. Hesap `replacementProfit` (lib/commerce/profit.ts);
// bileşen yazma yapmaz, kârlılık kayıtları stok satış senaryosunun okumasından gelir.
import { useState } from "react";
import { CircleAlert, Info, Repeat } from "lucide-react";
import type { DirectProduct } from "@/lib/commerce/direct-sale";
import { minorText } from "@/lib/commerce/inventory";
import { countText, dateTime, salesNames, type Product } from "@/lib/commerce/model";
import { money, percent, replacementProfit, replacementTotals, signClass } from "@/lib/commerce/profit";
import { ChannelName } from "./panel-ui";
import type { ScenarioSource } from "./stock-scenario";

const signed = (n: bigint) => (n > BigInt(0) ? "+" : n < BigInt(0) ? "−" : "") + minorText(n < BigInt(0) ? -n : n);

export default function ReplacementSection({cards, catalog, records}: {cards: DirectProduct[]; catalog: Product[]; records: ScenarioSource}) {
  const [onlyLoss, setOnlyLoss] = useState(true);
  const entered = cards.filter(c => c.replacementCost != null);
  const recordList = records.status === "ready" ? records.data.records : [];
  const results = entered.map(card => replacementProfit({card: {...card, price: card.price}, catalog, records: recordList}));
  const totals = replacementTotals(results);
  const listings = results.flatMap(r => r.listings.map(l => ({card: r.card, listing: l})));
  const shown = onlyLoss ? totals.losses : listings;
  const value = (n: number | null, code = "TRY") => n === null ? "—" : (n < 0 ? "−" : "") + money(Math.abs(n), code);
  return <section className="panel insight-table-panel replacement" id="yerine-koyma" aria-labelledby="yerine-koyma-title">
    <div className="insight-head">
      <h2 id="yerine-koyma-title"><Repeat size={19} aria-hidden="true"/> Yerine koyma maliyeti</h2>
      <p>Ürünü bugünkü tedarik fiyatıyla yeniden alsaydınız kârınız ne olurdu? Kayıtlı alış maliyeti ve güncel tedarik fiyatı (KDV hariç, TRY) yan yana.</p>
    </div>
    {/* #86: sekmenin başında zarar eden ilan özeti; "Gör" zarar edenler listesine götürür. */}
    {records.status === "ready" && totals.losses.length > 0 && <p className="replacement-alert" data-replacement="losses">
      <CircleAlert size={17} aria-hidden="true"/><b>{countText(totals.losses.length)} ilan tedarik fiyatıyla zarar ediyor</b>
      <button type="button" className="text-btn" onClick={() => { setOnlyLoss(true); document.getElementById("yerine-koyma-ilan")?.scrollIntoView({block: "start"}); }}>Gör</button></p>}
    {!entered.length ? <p className="notice info"><Info size={17} aria-hidden="true"/>Envanter sekmesinde bir ürünün “Diğer › Tedarik bilgisi” penceresinden tedarik fiyatı girildiğinde stok değeri ve mağaza kârı iki esasla burada görünür.</p> : <>
      <p className="insight-coverage">
        <span><b>Stok değeri · kayıtlı maliyet:</b> {minorText(totals.recorded)}</span>
        <span><b>Tedarik fiyatıyla:</b> {minorText(totals.replacement)}</span>
        <span><b>Fark:</b> <span className={signClass(Number(totals.diff))}>{signed(totals.diff)}</span></span>
        <span><b>Zarar eden ilan:</b> {countText(totals.losses.length)}</span></p>
      {totals.missingCost > 0 && <p className="insight-hint"><Info size={13} aria-hidden="true"/> {countText(totals.missingCost)} üründe kayıtlı alış maliyeti girilmediği için stok değeri farkı toplama girmedi.</p>}
      <div className="insight-scroll"><table className="insight-table">
        <thead><tr><th scope="col">Ürün</th><th scope="col">Stok</th><th scope="col">Kayıtlı maliyet</th><th scope="col">Tedarik fiyatı</th><th scope="col">Fark</th>
          <th scope="col">Stok değeri (kayıtlı → tedarik)</th></tr></thead>
        <tbody>{results.map(r => <tr key={r.card.id}><th scope="row">{r.card.name}<small className="mono">{r.card.sku}</small></th>
          <td data-label="Stok">{countText(r.card.quantity)} adet</td>
          <td data-label="Kayıtlı maliyet">{r.card.unitCost === null ? "Girilmedi" : money(r.card.unitCost, "TRY")}</td>
          <td data-label="Tedarik fiyatı">{money(r.card.replacementCost!, "TRY")}
            {(r.card as DirectProduct).replacementAt ? <small>{dateTime((r.card as DirectProduct).replacementAt!, {day: "numeric", month: "short", year: "numeric"})}</small> : null}</td>
          <td data-label="Fark" className={r.diff === null ? undefined : r.diff > 0 ? "loss" : r.diff < 0 ? "positive" : undefined}>
            {r.diff === null ? "—" : (r.diff > 0 ? "+" : "") + value(r.diff)}{r.percent !== null && <small>{(r.percent > 0 ? "+" : "") + percent(r.percent)}</small>}</td>
          <td data-label="Stok değeri (kayıtlı → tedarik)">{r.value.recorded === null ? "—" : minorText(r.value.recorded)} → {minorText(r.value.replacement!)}
            {r.value.diff !== null && <small>{signed(r.value.diff)}</small>}</td></tr>)}</tbody>
      </table></div>
      <h3 id="yerine-koyma-ilan">Mağaza ilanlarında birim kâr</h3>
      {records.status === "loading" && <p className="notice" role="status">Kârlılık kayıtları okunuyor…</p>}
      {(records.status === "error" || records.status === "unavailable") && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{records.message}</p>}
      {records.status === "ready" && <>
        <div className="insight-filters" role="group" aria-label="Yerine koyma ilan kapsamı">
          <button type="button" className="btn subtle insight-chip" aria-pressed={onlyLoss} onClick={() => setOnlyLoss(true)}>Tedarik fiyatıyla zarar edenler <b>{countText(totals.losses.length)}</b></button>
          <button type="button" className="btn subtle insight-chip" aria-pressed={!onlyLoss} onClick={() => setOnlyLoss(false)}>Tüm ilanlar <b>{countText(listings.length)}</b></button>
        </div>
        {shown.length ? <div className="insight-scroll"><table className="insight-table" aria-labelledby="yerine-koyma-ilan">
          <thead><tr><th scope="col">Ürün ve mağaza</th><th scope="col">Satış fiyatı</th><th scope="col">Birim kâr · kayıtlı maliyet</th>
            <th scope="col">Birim kâr · tedarik fiyatı</th><th scope="col">Durum</th></tr></thead>
          <tbody>{shown.map(({card, listing: l}) => <tr key={card.id + l.key} data-loss={l.loss || undefined}>
            <th scope="row">{card.name}<small>{l.channel === "manual" ? "Doğrudan satış" : <><ChannelName channel={l.channel}/> · {l.account}</>}</small></th>
            <td data-label="Satış fiyatı">{value(l.price, l.currency)}</td>
            <td data-label="Birim kâr · kayıtlı maliyet" className={l.recorded === null ? undefined : signClass(l.recorded)}>{value(l.recorded, l.currency)}</td>
            <td data-label="Birim kâr · tedarik fiyatı" className={l.replacement === null ? undefined : signClass(l.replacement)}>{value(l.replacement, l.currency)}</td>
            <td data-label="Durum">{l.loss ? <span className="insight-badge" data-tone="warn">Tedarik fiyatıyla zarar</span>
              : l.replacement === null ? <span className="insight-muted">Hesaplanamadı</span> : <span className="insight-badge" data-tone="ok">Kârlı</span>}
              {l.reasons.map(reason => <small key={reason}>{reason}</small>)}</td></tr>)}</tbody>
        </table></div> : <p className="insight-muted">{onlyLoss ? "Tedarik fiyatıyla zarar eden ilan yok." : "Tedarik fiyatı girilen ürünlerin ilanı yok."}</p>}
      </>}
      <p className="insight-hint">Satış fiyatı mağazanın mevcut fiyatıdır; satıcı kargosu, diğer gider ve komisyon aynı mağaza, para birimi ve ürün kodunun Fiyat ve maliyet planı kaydından gelir. Kaydı olmayan ilanda kâr hesaplanmaz. Kur dönüşümü yapılmaz; {salesNames.manual} fiyatı fiziki kartın KDV hariç fiyatıdır.</p>
    </>}
  </section>;
}
