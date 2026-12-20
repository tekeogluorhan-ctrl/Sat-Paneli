"use client";
// Kendi ürünüm için fiyat ve kâr önerisi (#21). Salt okunur: mağaza fiyatı yazılmaz, öneri kaydedilmez.
import { useState } from "react";
import { CircleAlert, ExternalLink, Info } from "lucide-react";
import { type Product, dateTime, recordKey, salesChannelIds, salesNames } from "@/lib/commerce/model";
import { listingLink, type MarketResult } from "@/lib/commerce/market";
import { linkedPhysical, physicalCurrency } from "@/lib/commerce/inventory";
import { findRecord, money, parseMinor, priceActionNames, priceAdvice, priceMinor, rebuyScenario, sharedSku, signClass,
  type MarketStats, type ProfitRecord } from "@/lib/commerce/profit";

export const listingOf = (p: Product) => ({id: recordKey(p), sku: p.sku, name: p.name, barcode: p.barcode,
  channel: p.channel, account: p.channel === "manual" ? undefined : p.account, currency: p.currency, price: priceMinor(p.price)});
/** Seçili ürünün kendi aramasının sorgusu (ürün adı, 120 karakter). */
export const productQuery = (p: Product) => p.name.trim().slice(0, 120);
const storeName = (p: Product) => salesNames[p.channel] + (p.account && p.channel !== "manual" ? " · " + p.account : "");

/** Katalogdan ürün seçimi; seçilen ürünün adı (barkodu varsa barkod düğmesiyle) aramaya taşınır. */
export function CatalogPicker({catalog, selected, onSelect, disabled, example = false}: {
  catalog: Product[]; selected: Product | null; onSelect: (p: Product | null) => void; disabled: boolean; example?: boolean;
}) {
  if (!catalog.length) return null;
  const index = selected ? catalog.findIndex(p => recordKey(p) === recordKey(selected)) : -1;
  return <div className="market-catalog">
    <label htmlFor="market-product">{example ? "Örnek ürün (isteğe bağlı)" : "Kendi ürünüm (isteğe bağlı)"}</label>
    <select id="market-product" value={index < 0 ? "" : String(index)} disabled={disabled}
      onChange={e => onSelect(e.target.value === "" ? null : catalog[Number(e.target.value)] ?? null)}>
      <option value="">Ürün seçmeden ara</option>
      {salesChannelIds.filter(c => catalog.some(p => p.channel === c)).map(c => <optgroup key={c} label={salesNames[c]}>
        {catalog.map((p, i) => p.channel === c && <option key={recordKey(p)} value={String(i)}>
          {(p.sku ? p.sku + " · " : "") + p.name + (p.account && p.channel !== "manual" ? " · " + p.account : "") + " · " + (p.price === null ? "fiyat yok" : money(priceMinor(p.price)!, p.currency))}
        </option>)}
      </optgroup>)}
    </select>
    {selected && <p className="market-hint">{storeName(selected)} · {selected.currency}{selected.barcode ? " · barkod " + selected.barcode : ""}. Ürün adı aramaya taşındı; aramak için Ara’ya basın. Öneri mağaza fiyatını değiştirmez.</p>}
  </div>;
}

/** Örnek sonuçta kartlar "Örnek" etiketi taşır (#33). */
const SampleTag = ({sample}: {sample?: boolean}) => sample ? <span className="market-sample-tag">Örnek</span> : null;

export function PriceAdviceCard({product, catalog, records, recordsError, result, sample = false}: {
  product: Product; catalog: Product[]; records: ProfitRecord[] | null; recordsError: string; result: MarketResult; sample?: boolean;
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
      <div><h3 id="market-advice-title">Fiyat ve kâr önerisi <SampleTag sample={sample}/></h3>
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
    {m.sources.length > 0 && <details className="market-advice-sources"><summary>{sample ? <>Örnek kaynaklar · {m.count} örnek teklif</> : <>Kaynaklar · {m.count} doğrulanmış teklif · kontrol {dateTime(m.checkedAt, {day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"})}</>}</summary>
      <ul>{m.sources.map((s, i) => <li key={i}>{s.store} · {money(s.total, m.currency)} (kargo dahil){s.link && <> · <a href={s.link} target="_blank" rel="noopener noreferrer">Teklif<ExternalLink size={12} aria-hidden="true"/><span className="sr-only"> (yeni sekmede açılır)</span></a></>}</li>)}</ul>
    </details>}
    <p className="market-hint"><Info size={13} aria-hidden="true"/> Salt okunur öneri: mağaza fiyatı değiştirilmez. Piyasa toplamı müşterinin ödediği kargoyu içerir; mağaza fiyatınız müşteriye ek kargo yansıtmadığınız (kargo dahil) varsayımıyla bu toplamla karşılaştırılır. Satıcı kargo maliyeti ve diğer maliyetler Fiyat ve maliyet planındaki aynı mağaza, para birimi ve SKU kaydından gelir.</p>
  </section>;
}

const checked = (at: number) => dateTime(at, {day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"});

/** İlan fiyatı ve kargo dahil toplam için ayrı en düşük, aritmetik ortalama ve teklif sayısı; yeniden alım referansı (#27). */
export function MarketStatsPanel({stats, sample = false}: {stats: MarketStats; sample?: boolean}) {
  const c = stats.currency, r = stats.reference;
  const value = (n: number | null) => n === null ? "—" : money(n, c);
  return <section className="panel market-stats" aria-labelledby="market-stats-title">
    <h3 id="market-stats-title">Piyasa özeti <SampleTag sample={sample}/> <small>{c} · aynı model, varyant, durum ve paket adedi · aynı ilan bir kez sayılır</small></h3>
    <div className="market-table-wrap"><table className="market-table market-stats-table">
      <caption className="sr-only">İlan fiyatı ve kargo dahil toplam istatistikleri</caption>
      <thead><tr><th scope="col">Grup</th><th scope="col" className="num">En düşük</th><th scope="col" className="num">Ortalama</th><th scope="col" className="num">Teklif</th></tr></thead>
      <tbody>
        <tr><th scope="row" data-head="Grup">İlan fiyatı<small>Kargo bilgisi boş veya koşullu olabilir</small></th>
          <td data-head="En düşük" className="num">{value(stats.listing.min)}</td><td data-head="Ortalama" className="num">{value(stats.listing.average)}</td>
          <td data-head="Teklif" className="num">{stats.listing.count}</td></tr>
        <tr><th scope="row" data-head="Grup">Kargo dahil toplam<small>Yalnızca kargosu doğrulanmış teklifler</small></th>
          <td data-head="En düşük" className="num">{value(stats.delivery.min)}</td><td data-head="Ortalama" className="num">{value(stats.delivery.average)}</td>
          <td data-head="Teklif" className="num">{stats.delivery.count}</td></tr>
      </tbody>
    </table></div>
    <div className={"market-best-card" + (r ? "" : " market-none")} role="status">
      {r ? <>
        <span className="market-muted">Yeniden alım referansı · en düşük doğrulanmış toplam ({c}, kargo dahil)</span>
        <strong className="market-best-total">{money(r.total, c)}</strong>
        <span>{r.store} · ilan {money(r.price, c)} + {r.shipping ? "kargo " + money(r.shipping, c) : "ücretsiz kargo"}</span>
        <span className="market-links">{sample ? <span className="market-muted">Örnek teklif · bağlantı yok</span> : r.link ? <a href={r.link} target="_blank" rel="noopener noreferrer">Kaynak teklif<ExternalLink size={12} aria-hidden="true"/>
          <span className="sr-only"> (yeni sekmede açılır)</span></a> : <span className="market-muted">Bağlantı yok</span>}
          {!sample && <span className="market-muted">Son kontrol {checked(r.checkedAt)}</span>}</span>
        {!sample && <small className="market-muted">Bulunabilirlik ve teslimat tutarını kaynak sayfasında teyit edin.</small>}
      </> : <span>Doğrulanmış teslimat toplamı yok: aynı varyantta fiyatı ve kargosu birlikte bilinen bir {c} teklifi bulunamadı; yeniden alım toplamı boş.{stats.listing.count > 0 ? " İlan fiyatı istatistiği kargo hariçtir." : ""}</span>}
    </div>
  </section>;
}

/**
 * Yeniden alım senaryosu (#27): 1 satış birimi için geçici alış maliyetiyle mevcut satış fiyatındaki birim kâr ve başabaş.
 * Salt okunur ve geçici: girdi kaydedilmez; kayıtlı alış maliyeti, kârlılık kaydı ve mağaza fiyatı değişmez.
 */
export function RebuyCard({product, physical, catalog, records, result, stats, sample = false, saveReplacement}: {
  product: Product; physical: Product[]; catalog: Product[]; records: ProfitRecord[] | null; result: MarketResult; stats: MarketStats; sample?: boolean;
  /** #56: senaryo tutarını kesin bağlı fiziki kartın güncel tedarik fiyatı olarak kaydeder (kullanıcı onayıyla). */
  saveReplacement?: (card: {id: string; revision: string}, cost: number) => Promise<void>;
}) {
  const [costText, setCostText] = useState("");
  const [saving, setSaving] = useState<{step: "idle" | "confirm" | "busy" | "done"; message?: string}>({step: "idle"});
  const listing = listingOf(product);
  const parsed = costText.trim() ? parseMinor(costText) : null;
  const cost = costText.trim() && parsed === null ? "invalid" as const : parsed;
  const link = listingLink(listing, result);
  const own = linkedPhysical(product, physical);
  const ownCost = own && typeof own.unitCost === "number" ? own.unitCost : null;
  const s = rebuyScenario({listing, record: records ? findRecord(records, listing) : null, result, cost, link,
    shared: sharedSku(catalog.map(listingOf), listing), physicalCost: ownCost, physicalCurrency});
  const c = listing.currency, ref = link ? null : stats.reference;
  const value = (n: number | null, code = c) => n === null ? "—" : money(n, code);
  const diff = (n: number | null) => n === null ? "—" : (n > 0 ? "+" : n < 0 ? "−" : "") + money(Math.abs(n), c);
  const card = own && typeof (own as {revision?: unknown}).revision === "string" ? own as Product & {revision: string} : null;
  const canSave = !!saveReplacement && !!card && typeof cost === "number" && c === physicalCurrency;
  async function storeReplacement() {
    if (!saveReplacement || !card || typeof cost !== "number") return;
    setSaving({step: "busy"});
    try { await saveReplacement({id: card.id, revision: card.revision}, cost); setSaving({step: "done", message: money(cost, physicalCurrency) + " güncel tedarik fiyatı olarak kaydedildi."}); }
    catch (e) { setSaving({step: "idle", message: e instanceof Error ? e.message : "Tedarik fiyatı kaydedilemedi."}); }
  }
  return <section className="panel market-advice market-rebuy" aria-labelledby="market-rebuy-title">
    <div className="market-advice-head">
      <div><h3 id="market-rebuy-title">Yeniden alım senaryosu <SampleTag sample={sample}/></h3>
        <span className="market-muted">1 satış birimi · {product.name} · {storeName(product)}{product.sku ? " · " + product.sku : ""}</span></div>
    </div>
    <dl className="market-advice-grid">
      <div><dt>Mevcut satış fiyatı</dt><dd>{value(s.current)}</dd></div>
      <div><dt>Mevcut birim kâr</dt><dd className={s.currentProfit === null ? undefined : signClass(s.currentProfit)}>{value(s.currentProfit)}</dd></div>
      <div><dt>Kayıtlı fiziki alış maliyeti</dt><dd>{!own ? <span className="market-muted">Kesin bağlı fiziki kayıt yok</span>
        : ownCost === null ? <span className="market-muted">Maliyet girilmedi</span> : <>{money(ownCost, physicalCurrency)} <small>KDV hariç, {physicalCurrency}</small></>}</dd></div>
      <div><dt>Piyasa referansı (kargo dahil)</dt><dd>{ref ? <>{money(ref.total, stats.currency)} <small>{ref.store}</small></> : "—"}</dd></div>
      <div><dt><label htmlFor="market-rebuy-cost">Senaryo alış maliyeti</label></dt>
        <dd><input id="market-rebuy-cost" inputMode="decimal" value={costText} onChange={e => setCostText(e.target.value)} placeholder="ör. 750,00" aria-invalid={cost === "invalid"}
          aria-describedby="market-rebuy-basis"/>
          {cost === "invalid" && <small className="market-reason">Tutarı 750,00 biçiminde yazın.</small>}</dd></div>
      <div><dt>Senaryoda birim kâr</dt><dd className={s.profit === null ? undefined : signClass(s.profit)}>{value(s.profit)}</dd></div>
      <div><dt>Başabaş satış fiyatı</dt><dd>{value(s.breakEven)}</dd></div>
      <div><dt>Kayıtlı maliyete göre fark</dt><dd>{diff(s.physicalDiff)}</dd></div>
    </dl>
    {s.reasons.length > 0 && <ul className="market-advice-reasons">{s.reasons.map(r => <li key={r}>{r}</li>)}</ul>}
    {canSave && saving.step !== "confirm" && saving.step !== "busy" && <div className="market-rebuy-save">
      <button type="button" className="btn subtle" onClick={() => setSaving({step: "confirm"})}>Tedarik fiyatı olarak kaydet</button></div>}
    {canSave && (saving.step === "confirm" || saving.step === "busy") && <div className="market-rebuy-save" role="group" aria-label="Tedarik fiyatı onayı">
      <p>{money(cost as number, physicalCurrency)}, {card!.name} fiziki kartına güncel tedarik fiyatı (KDV hariç, {physicalCurrency}) olarak kaydedilsin mi? Kayıtlı alış maliyeti ve stok adedi değişmez.</p>
      <button type="button" className="btn primary" disabled={saving.step === "busy"} onClick={() => void storeReplacement()}>{saving.step === "busy" ? "Kaydediliyor…" : "Evet, kaydet"}</button>
      <button type="button" className="btn subtle" disabled={saving.step === "busy"} onClick={() => setSaving({step: "idle"})}>Vazgeç</button></div>}
    {saving.message && <p className={saving.step === "done" ? "notice" : "notice warning"} role={saving.step === "done" ? "status" : "alert"}>{saving.message}</p>}
    <p className="market-hint" id="market-rebuy-basis"><Info size={13} aria-hidden="true"/> Senaryo maliyetini {c} olarak, 1 satış biriminin (paketli üründe aynı paketin 1 paketi) tedarik kargosu dahil, Fiyat ve maliyet planı kaydıyla aynı vergi esasında girin. Piyasa referansı ve fiziki alış maliyeti yalnızca karşılaştırma içindir; otomatik KDV veya kur dönüşümü yapılmaz. Satıcı satış kargosu, diğer gider ve komisyon aynı mağaza, para birimi ve SKU kaydından gelir. Hesap geçicidir; kayıtlı maliyet, stok değeri ve mağaza fiyatı değişmez.</p>
  </section>;
}
