"use client";
// Ürünler ve stok → Stok yeterliliği (#53). Fiziki kartların son 30 gündeki satış hızı, kaç gün yeteceği ve atıl stoka
// bağlı sermaye. Veri panelin salt okunur sipariş geçmişi okumasından gelir (`useHistory`); bileşen ağ isteği yapmaz.
import { useState } from "react";
import { CircleAlert, Gauge, Info } from "lucide-react";
import { coverageStates, type CoverageState, type StockCoverage } from "@/lib/commerce/insights";
import { minorText } from "@/lib/commerce/inventory";
import { countText, dateTime, day } from "@/lib/commerce/model";
import { money } from "@/lib/commerce/profit";

export type CoverageSource = {status: "loading"} | {status: "error"; message: string} | {status: "unavailable"; message: string} |
  {status: "ready"; coverage: StockCoverage};
const tone: Record<CoverageState, "warn" | "ok" | undefined> = {out: "warn", critical: "warn", low: "warn", idle: undefined, ok: "ok", unknown: undefined};
const filters = ["all", "out", "critical", "low", "idle", "ok", "unknown"] as const;

export default function StockCoverageSection({source}: {source: CoverageSource}) {
  const [filter, setFilter] = useState<(typeof filters)[number]>("all");
  const c = source.status === "ready" ? source.coverage : null;
  const items = c ? c.items.filter(i => filter === "all" || i.state === filter) : [];
  const daily = (n: number | null) => n === null ? "—" : n.toLocaleString("tr-TR", {maximumFractionDigits: 2}) + " / gün";
  return <section className="panel insight-table-panel stock-coverage" id="stok-yeterliligi" aria-labelledby="stok-yeterliligi-title">
    <div className="insight-head">
      <h2 id="stok-yeterliligi-title"><Gauge size={19} aria-hidden="true"/> Stok yeterliliği</h2>
      <p>Fiziki stokun son satış hızıyla kaç gün yeteceği ve satılmayan stoka bağlı sermaye. Satışlar bütün kanallardan, iade düşülmüş net adettir.</p>
    </div>
    {source.status === "loading" && <p className="notice" role="status">Satış geçmişi okunuyor…</p>}
    {source.status === "error" && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{source.message}</p>}
    {source.status === "unavailable" && <p className="notice info"><Info size={17} aria-hidden="true"/>{source.message}</p>}
    {c && <>
      <p className="insight-coverage"><span><b>Pencere:</b> {c.days ? countText(c.days) + " gün · " + dateTime(c.start, {day: "numeric", month: "short"}) + " – " +
        dateTime(c.end - day, {day: "numeric", month: "short", year: "numeric"}) : "Geçmiş yok"}</span>
        <span><b>Tükenmek üzere:</b> {countText(c.counts.out + c.counts.critical)}</span>
        <span><b>Atıl stok sermayesi:</b> {minorText(c.idle.amount)}{c.idle.missingCost ? " · " + countText(c.idle.missingCost) + " üründe maliyet girilmedi" : ""}</span></p>
      {c.days < 30 && <p className="insight-hint"><Info size={13} aria-hidden="true"/> Sipariş geçmişi 30 günden kısa; hız mevcut {countText(c.days)} günden hesaplandı (en az 7 gün gerekir).</p>}
      {c.unmatched > 0 && <p className="insight-hint"><Info size={13} aria-hidden="true"/> Pencerede ürün kodu olmayan {countText(c.unmatched)} satış satırı hiçbir fiziki karta bağlanamadı ve hıza dahil edilmedi.</p>}
      {c.gaps && <p className="notice warning">Pencerede mağaza verisi yenilenmeyen günler var; satış hızı düşük görünebilir. Mağaza verilerini en az 14 günde bir yenileyin.</p>}
      {(c.limited || c.partial) && <p className="notice warning">{c.partial ? "Sipariş geçmişi 5.000 paket sınırında kesildi" : "Pencerede bazı günler yalnız kısmi mağaza aktarımıyla kapsanıyor"}; satış hızı düşük görünebilir.</p>}
      {(c.gaps || c.limited || c.partial) && <p className="notice info">Satış yokluğu doğrulanamadığı için satışsız ürünler Atıl değil “Veri yetersiz” sayılır.</p>}
      <div className="insight-filters" role="group" aria-label="Stok yeterliliği durumu">
        {filters.map(f => <button key={f} type="button" className="btn subtle insight-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
          {f === "all" ? "Tümü" : coverageStates[f]} <b>{countText(f === "all" ? c.items.length : c.counts[f])}</b></button>)}
      </div>
      {items.length ? <div className="insight-scroll"><table className="insight-table">
        <thead><tr><th scope="col">Ürün</th><th scope="col">Stok</th><th scope="col">Satış ({countText(c.days)} gün)</th><th scope="col">Hız</th>
          <th scope="col">Kaç gün yeter</th><th scope="col">Durum</th><th scope="col">Bağlı sermaye</th></tr></thead>
        <tbody>{items.map(i => <tr key={i.id} data-state={i.state}>
          <th scope="row">{i.name}<small className="mono">{i.sku}</small></th>
          <td data-label="Stok">{countText(i.quantity)} adet</td>
          <td data-label={"Satış (" + countText(c.days) + " gün)"}>{countText(i.units)} adet{i.unknown ? <small>{countText(i.unknown)} satırın net adedi bekleniyor</small> : null}</td>
          <td data-label="Hız">{daily(i.daily)}</td>
          <td data-label="Kaç gün yeter">{i.remaining === null ? "—" : countText(Math.floor(i.remaining)) + " gün"}</td>
          <td data-label="Durum"><span className="insight-badge" data-tone={tone[i.state]}>{coverageStates[i.state]}</span></td>
          <td data-label="Bağlı sermaye">{i.state !== "idle" ? "—" : i.idleValue === null ? "Maliyet girilmedi" : minorText(i.idleValue)}
            {i.state === "idle" && i.unitCost !== null && <small>{countText(i.quantity)} × {money(i.unitCost, "TRY")}</small>}</td>
        </tr>)}</tbody></table></div> : <p className="insight-muted">{c.items.length ? "Bu durumda ürün yok." : "Fiziki envanterde ürün yok."}</p>}
      <p className="insight-hint">Kritik: 7 gün veya daha az, Az: 14 gün veya daha az. Atıl: pencerede hiç satılmayan stok; bağlı sermaye adet × birim alış maliyetidir (KDV hariç).</p>
    </>}
  </section>;
}
