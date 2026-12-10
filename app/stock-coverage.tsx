"use client";
// Ürünler ve stok → Stok yeterliliği (#53). Fiziki kartların son 30 gündeki satış hızı, kaç gün yeteceği ve atıl stoka
// bağlı sermaye. Veri panelin salt okunur sipariş geçmişi okumasından gelir (`useHistory`); bileşen ağ isteği yapmaz.
import { useState, type FormEvent } from "react";
import { CircleAlert, Gauge, Info, Truck } from "lucide-react";
import { Dialog } from "./panel-ui";
import { coverageStates, reorderSafetyDays, type CoverageItem, type CoverageState, type StockCoverage } from "@/lib/commerce/insights";
import { minorText } from "@/lib/commerce/inventory";
import { countText, dateTime, day } from "@/lib/commerce/model";
import { money } from "@/lib/commerce/profit";
import { HowCalculated } from "./management/insight-ui";

export type CoverageSource = {status: "loading"} | {status: "error"; message: string} | {status: "unavailable"; message: string} |
  {status: "ready"; coverage: StockCoverage};
const tone: Record<CoverageState, "warn" | "ok" | undefined> = {out: "warn", critical: "warn", low: "warn", order: "warn", idle: undefined, ok: "ok", unknown: undefined};
// "Sipariş ver" (#71) durum değil, önerisi olan ürünlerin süzgecidir; "Sipariş zamanı" durumu (#84) bu süzgecin içindedir.
const filters = ["all", "reorder", "out", "critical", "low", "idle", "ok", "unknown"] as const;
export type CoverageFilter = (typeof filters)[number];

export default function StockCoverageSection({source, filter: initial = "all", onLead}: {
  source: CoverageSource; filter?: CoverageFilter;
  /** Tedarik süresi kaydı (#71): gün veya temizleme; verilmezse düzenleme düğmesi gösterilmez. */
  onLead?: (id: string, leadDays: number | null) => Promise<void>;
}) {
  const [filter, setFilter] = useState<CoverageFilter>(initial);
  const [editing, setEditing] = useState<CoverageItem | null>(null);
  const c = source.status === "ready" ? source.coverage : null;
  const items = c ? c.items.filter(i => filter === "all" || (filter === "reorder" ? i.reorder !== null
    : filter === "out" || filter === "critical" || filter === "low" ? i.level === filter : i.state === filter)) : [];
  const short = (t: number) => dateTime(t, {day: "numeric", month: "short"});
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
        <span><b>Atıl stok sermayesi:</b> {minorText(c.idle.amount)}{c.idle.missingCost ? " · " + countText(c.idle.missingCost) + " üründe maliyet girilmedi" : ""}</span>
        <span><b>Sipariş önerisi:</b> {countText(c.reorder.count)} ürün{c.reorder.count ? " · " + minorText(c.reorder.cost) : ""}
          {c.reorder.missingCost ? " · " + countText(c.reorder.missingCost) + " üründe maliyet yok" : ""}
          {c.reorder.missingLead ? " · " + countText(c.reorder.missingLead) + " satan üründe tedarik süresi girilmedi" : ""}
          {c.reorder.unknownRate ? " · " + countText(c.reorder.unknownRate) + " üründe net adedi belirsiz satış var, öneri hesaplanmadı" : ""}</span></p>
      {c.days < 30 && <p className="insight-hint"><Info size={13} aria-hidden="true"/> Sipariş geçmişi 30 günden kısa; hız mevcut {countText(c.days)} günden hesaplandı (en az 7 gün gerekir).</p>}
      {c.unmatched > 0 && <p className="insight-hint"><Info size={13} aria-hidden="true"/> Pencerede ürün kodu olmayan {countText(c.unmatched)} satış satırı hiçbir fiziki karta bağlanamadı ve hıza dahil edilmedi.</p>}
      {c.gaps && <p className="notice warning">Pencerede mağaza verisi yenilenmeyen günler var; satış hızı düşük görünebilir. Mağaza verilerini en az 14 günde bir yenileyin.</p>}
      {(c.limited || c.partial) && <p className="notice warning">{c.partial ? "Sipariş geçmişi 5.000 paket sınırında kesildi" : "Pencerede bazı günler yalnız kısmi mağaza aktarımıyla kapsanıyor"}; satış hızı düşük görünebilir.</p>}
      {(c.gaps || c.limited || c.partial) && <p className="notice info">Satış yokluğu doğrulanamadığı için satışsız ürünler Atıl değil “Veri yetersiz” sayılır.</p>}
      <div className="insight-filters" role="group" aria-label="Stok yeterliliği durumu">
        {filters.map(f => <button key={f} type="button" className="btn subtle insight-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
          {f === "all" ? "Tümü" : f === "reorder" ? "Sipariş ver" : coverageStates[f]} <b>{countText(f === "all" ? c.items.length : f === "reorder" ? c.reorder.count : c.counts[f])}</b></button>)}
      </div>
      {items.length ? <div className="insight-scroll"><table className="insight-table">
        <thead><tr><th scope="col">Ürün</th><th scope="col">Stok</th><th scope="col">Satış ({countText(c.days)} gün)</th><th scope="col">Hız</th>
          <th scope="col">Kaç gün yeter</th><th scope="col">Durum</th><th scope="col">Sipariş önerisi</th><th scope="col">Bağlı sermaye</th></tr></thead>
        <tbody>{items.map(i => <tr key={i.id} data-state={i.state}>
          <th scope="row">{i.name}<small className="mono">{i.sku}</small></th>
          <td data-label="Stok">{countText(i.quantity)} adet</td>
          <td data-label={"Satış (" + countText(c.days) + " gün)"}>{countText(i.units)} adet{i.unknown ? <small>{countText(i.unknown)} satırın net adedi bekleniyor</small> : null}</td>
          <td data-label="Hız">{daily(i.daily)}</td>
          <td data-label="Kaç gün yeter">{i.remaining === null ? "—" : countText(Math.floor(i.remaining)) + " gün"}</td>
          <td data-label="Durum"><span className="insight-badge" data-tone={tone[i.state]}>{coverageStates[i.state]}</span>
            {i.state === "order" && i.level !== "ok" && <span className="insight-badge" data-tone={tone[i.level]} data-level={i.level}>{coverageStates[i.level]}</span>}</td>
          <td data-label="Sipariş önerisi">{i.reorder ? <><b>{countText(i.reorder.quantity)} adet</b>
              {i.reorder.by === null ? <span className="insight-badge" data-tone="warn">Hemen</span> : <small>en geç {short(i.reorder.by)}</small>}
              <small>{i.reorder.cost === null ? "Maliyet girilmedi" : minorText(i.reorder.cost) + (i.reorder.basis === "purchase" ? " · alış maliyetiyle" : "")}</small></>
            : i.leadDays == null && i.daily ? <span className="insight-muted">Tedarik süresi girilmedi</span> : "—"}
            {onLead && <button type="button" className="text-btn coverage-lead" aria-label={i.name + " tedarik süresini " + (i.leadDays == null ? "gir" : "düzenle")}
              onClick={() => setEditing(i)}><Truck size={13} aria-hidden="true"/> {i.leadDays == null ? "Tedarik süresi gir" : "Tedarik " + countText(i.leadDays) + " gün"}</button>}</td>
          <td data-label="Bağlı sermaye">{i.state !== "idle" ? "—" : i.idleValue === null ? "Maliyet girilmedi" : minorText(i.idleValue)}
            {i.state === "idle" && i.unitCost !== null && <small>{countText(i.quantity)} × {money(i.unitCost, "TRY")}</small>}</td>
        </tr>)}</tbody></table></div> : <p className="insight-muted">{c.items.length ? "Bu durumda ürün yok." : "Fiziki envanterde ürün yok."}</p>}
      <HowCalculated><p className="insight-hint">Kritik: 7 gün veya daha az, Az: 14 gün veya daha az. Atıl: pencerede hiç satılmayan stok; bağlı sermaye adet × birim alış maliyetidir (KDV hariç).
        Sipariş önerisi = ⌈günlük satış × (tedarik süresi + {reorderSafetyDays} gün güvenlik payı)⌉ − stok; en geç sipariş günü bugün + kalan gün − tedarik süresi
        (kalan gün tedarik süresinden azsa Hemen). Tutar tedarik fiyatıyla, yoksa birim alış maliyetiyle.</p></HowCalculated>
    </>}
    {editing && onLead && <LeadDialog item={editing} onClose={() => setEditing(null)} save={async days => { await onLead(editing.id, days); setEditing(null); }}/>}
  </section>;
}

/** Tedarik süresi penceresi (#71): 1–180 gün; kayıtlı süre kaldırılabilir. */
function LeadDialog({item, onClose, save}: {item: CoverageItem; onClose: () => void; save: (days: number | null) => Promise<void>}) {
  const [days, setDays] = useState(item.leadDays == null ? "" : String(item.leadDays));
  const [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  async function run(value: number | null) {
    setBusy(true); setProblem("");
    try { await save(value); } catch (e) { setProblem(e instanceof Error ? e.message : "Tedarik süresi kaydedilemedi."); } finally { setBusy(false); }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    const value = Number(days.trim());
    if (!/^\d{1,3}$/.test(days.trim()) || value < 1 || value > 180) { setProblem("Tedarik süresini 1 ile 180 gün arasında tam sayı olarak girin."); return; }
    void run(value);
  }
  return <Dialog title="Tedarik süresi" onClose={onClose} freeze={busy}><form onSubmit={submit}>
    <p className="dialog-help">{item.name} · <span className="mono">{item.sku}</span></p>
    <label className="field">Tedarik süresi (gün)<input inputMode="numeric" required value={days} onChange={e => { setDays(e.target.value); setProblem(""); }}/></label>
    <p className="dialog-help">Siparişi verdiğiniz günden ürünün depoya girdiği güne kadar geçen süre. Sipariş önerisi bu süre ve {reorderSafetyDays} günlük güvenlik payıyla hesaplanır.</p>
    {problem && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{problem}</p>}
    <div className="dialog-actions">
      {item.leadDays != null && <button className="btn subtle" type="button" disabled={busy} onClick={() => void run(null)}>Süreyi kaldır</button>}
      <button className="btn subtle" type="button" disabled={busy} onClick={onClose}>Vazgeç</button>
      <button className="btn primary" type="submit" disabled={busy}>{busy ? "Kaydediliyor…" : "Kaydet"}</button></div>
  </form></Dialog>;
}
