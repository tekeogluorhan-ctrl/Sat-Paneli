"use client";
// Kendi ürünüm için fiyat ve kâr önerisi (#21). Salt okunur: mağaza fiyatı yazılmaz, öneri kaydedilmez.
import { useState } from "react";
import { CircleAlert, ExternalLink, Info } from "lucide-react";
import { type Product, dateTime, recordKey, salesChannelIds, salesNames } from "@/lib/commerce/model";
import { listingLink, type MarketResult } from "@/lib/commerce/market";
import { findRecord, money, parseMinor, priceActionNames, priceAdvice, priceMinor, sharedSku, signClass, type ProfitRecord } from "@/lib/commerce/profit";

export const listingOf = (p: Product) => ({id: recordKey(p), sku: p.sku, name: p.name, barcode: p.barcode,
  channel: p.channel, account: p.channel === "manual" ? undefined : p.account, currency: p.currency, price: priceMinor(p.price)});
/** Seçili ürünün kendi aramasının sorgusu (ürün adı, 120 karakter). */
export const productQuery = (p: Product) => p.name.trim().slice(0, 120);
const storeName = (p: Product) => salesNames[p.channel] + (p.account && p.channel !== "manual" ? " · " + p.account : "");

/** Katalogdan ürün seçimi; seçilen ürünün adı (barkodu varsa barkod düğmesiyle) aramaya taşınır. */
export function CatalogPicker({catalog, selected, onSelect, disabled}: {
  catalog: Product[]; selected: Product | null; onSelect: (p: Product | null) => void; disabled: boolean;
}) {
  if (!catalog.length) return null;
  const index = selected ? catalog.findIndex(p => recordKey(p) === recordKey(selected)) : -1;
  return <div className="market-catalog">
    <label htmlFor="market-product">Kendi ürünüm (isteğe bağlı)</label>
    <select id="market-product" value={index < 0 ? "" : String(index)} disabled={disabled}
      onChange={e => onSelect(e.target.value === "" ? null : catalog[Number(e.target.value)] ?? null)}>
      <option value="">Ürün seçmeden ara</option>
      {salesChannelIds.filter(c => catalog.some(p => p.channel === c)).map(c => <optgroup key={c} label={salesNames[c]}>
        {catalog.map((p, i) => p.channel === c && <option key={recordKey(p)} value={String(i)}>
          {(p.sku ? p.sku + " · " : "") + p.name + (p.account && p.channel !== "manual" ? " · " + p.account : "") + " · " + (p.price === null ? "fiyat yok" : money(priceMinor(p.price)!, p.currency))}
        </option>)}
      </optgroup>)}
    </select>
    {selected && <p className="market-hint">{storeName(selected)} · {selected.currency}{selected.barcode ? " · barkod " + selected.barcode : ""}. Ürün adı aramaya taşındı; öneri mağaza fiyatını değiştirmez.</p>}
  </div>;
}

export function PriceAdviceCard({product, catalog, records, recordsError, result}: {
  product: Product; catalog: Product[]; records: ProfitRecord[] | null; recordsError: string; result: MarketResult;
}) {
  const [targetText, setTargetText] = useState("");
  const listing = listingOf(product);
  // Boş alan: hedef yok (başabaş). Dolu ama geçersiz alan: hedef düzeltilene kadar sayısal öneri yok.
  const parsed = targetText.trim() ? parseMinor(targetText) : null;
  const target = targetText.trim() && parsed === null ? "invalid" as const : parsed;
  const record = records ? findRecord(records, listing) : null;
  const advice = priceAdvice({listing, record, result, target, link: listingLink(listing, result), shared: sharedSku(catalog.map(listingOf), listing)});
  const c = listing.currency, m = advice.market;
  const value = (n: number | null, code = c) => n === null ? "—" : money(n, code);
  const diff = (n: number | null) => n === null ? "—" : (n > 0 ? "+" : n < 0 ? "−" : "") + money(Math.abs(n), c);
  return <section className={"panel market-advice a-" + advice.action} aria-labelledby="market-advice-title">
    <div className="market-advice-head">
      <div><h3 id="market-advice-title">Fiyat ve kâr önerisi</h3>
        <span className="market-muted">{product.name} · {storeName(product)}{product.sku ? " · " + product.sku : ""}</span></div>
      <strong className={"market-action a-" + advice.action}>{priceActionNames[advice.action]}</strong>
    </div>
    {records === null && !recordsError && <p className="market-muted" role="status">Kârlılık kayıtları yükleniyor…</p>}
    {recordsError && <p className="notice warning"><CircleAlert size={16} aria-hidden="true"/>{recordsError}</p>}
    <dl className="market-advice-grid">
      <div><dt>Mevcut fiyat</dt><dd>{value(advice.current)}</dd></div>
      <div><dt>Piyasa en düşük</dt><dd>{value(m.min, m.currency)}</dd></div>
      <div><dt>Piyasa ortanca</dt><dd>{value(m.median, m.currency)}</dd></div>
      <div><dt>Fark (en düşük / ortanca)</dt><dd>{diff(advice.diffMin)} / {diff(advice.diffMedian)}</dd></div>
      <div><dt>Mevcut birim kâr</dt><dd className={advice.currentProfit === null ? undefined : signClass(advice.currentProfit)}>{value(advice.currentProfit)}</dd></div>
      <div><dt>Önerilen fiyat</dt><dd>{advice.action === "review" ? "—" : value(advice.suggested)}</dd></div>
      <div><dt>Önerilen fiyatta birim kâr</dt><dd className={advice.suggestedProfit === null ? undefined : signClass(advice.suggestedProfit)}>{advice.action === "review" ? "—" : value(advice.suggestedProfit)}</dd></div>
      <div><dt><label htmlFor="market-target">Hedef birim kâr (isteğe bağlı)</label></dt>
        <dd><input id="market-target" inputMode="decimal" value={targetText} onChange={e => setTargetText(e.target.value)} placeholder="ör. 150,00" aria-invalid={target === "invalid"}/>
          {target === "invalid" && <small className="market-reason">Tutarı 150,00 biçiminde yazın.</small>}</dd></div>
    </dl>
    <ul className="market-advice-reasons">{advice.reasons.map(r => <li key={r}>{r}</li>)}</ul>
    {m.sources.length > 0 && <details className="market-advice-sources"><summary>Kaynaklar · {m.count} doğrulanmış teklif · kontrol {dateTime(m.checkedAt, {day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"})}</summary>
      <ul>{m.sources.map((s, i) => <li key={i}>{s.store} · {money(s.total, m.currency)} (kargo dahil){s.link && <> · <a href={s.link} target="_blank" rel="noopener noreferrer">Teklif<ExternalLink size={12} aria-hidden="true"/><span className="sr-only"> (yeni sekmede açılır)</span></a></>}</li>)}</ul>
    </details>}
    <p className="market-hint"><Info size={13} aria-hidden="true"/> Salt okunur öneri: mağaza fiyatı değiştirilmez. Piyasa toplamı müşterinin ödediği kargoyu içerir; mağaza fiyatınız müşteriye ek kargo yansıtmadığınız (kargo dahil) varsayımıyla bu toplamla karşılaştırılır. Satıcı kargo maliyeti ve diğer maliyetler Ürün kârlılığındaki aynı mağaza, para birimi ve SKU kaydından gelir.</p>
  </section>;
}
