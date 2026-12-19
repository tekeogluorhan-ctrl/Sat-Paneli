"use client";
// Siparişler dönem seçimi ve kapsam uyarısı (#140). Son 7/14 gün, Yıl seç ve Özel tarih aralığı; tarihler Türkiye saatiyle,
// iki uç dahil. Kapsam: hiç arşivlenmemiş dönem, kısmen arşivlenmiş dönem, okuma sınırına ulaşmış dönem ve boş dönem ayrı yazılır.
import { useState } from "react";
import { CalendarDays, CircleAlert, Info, X } from "lucide-react";
import type { PeriodCoverage } from "@/lib/commerce/insights";
import { defaultOrderPeriod, type OrderPeriod, type ResolvedPeriod } from "@/lib/commerce/order-period";
import type { OrderHistory } from "./order-history";

export function OrderPeriodControls({value, onChange, years, today}: {value: OrderPeriod; onChange: (v: OrderPeriod) => void; years: number[]; today: string}) {
  // Özel aralık girişi yazılırken korunur; geçersiz/ters aralık uyarıyla gösterilir, liste geçerli aralıkla okunur.
  const [range, setRange] = useState(() => value.kind === "range" ? {start: value.start, end: value.end} : {start: "", end: ""});
  const kind = value.kind === "days" ? "d" + value.days : value.kind;
  const setRangeField = (field: "start" | "end", v: string) => { const next = {...range, [field]: v}; setRange(next); onChange({kind: "range", ...next}); };
  return <div className="order-period" role="group" aria-label="Sipariş dönemi">
    <div className="segmented period"><CalendarDays size={15} aria-hidden="true"/>
      {([7, 14] as const).map(n => <button key={n} type="button" data-on={kind === "d" + n} aria-pressed={kind === "d" + n} onClick={() => onChange({kind: "days", days: n})}>Son {n} gün</button>)}
      <button type="button" data-on={kind === "year"} aria-pressed={kind === "year"} onClick={() => onChange({kind: "year", year: value.kind === "year" ? value.year : years[0]})}>Yıl seç</button>
      <button type="button" data-on={kind === "range"} aria-pressed={kind === "range"} onClick={() => onChange({kind: "range", ...range})}>Özel tarih aralığı</button>
    </div>
    {value.kind === "year" && <label className="field order-period-field">Yıl<select value={value.year} onChange={e => onChange({kind: "year", year: Number(e.target.value)})}>
      {years.map(y => <option key={y} value={y}>{y}</option>)}</select></label>}
    {value.kind === "range" && <div className="order-period-range">
      <label className="field order-period-field">Başlangıç<input type="date" value={range.start} max={today} onChange={e => setRangeField("start", e.target.value)}/></label>
      <label className="field order-period-field">Bitiş<input type="date" value={range.end} max={today} onChange={e => setRangeField("end", e.target.value)}/></label>
    </div>}
    {value.kind !== "days" && <button type="button" className="text-btn order-period-clear" onClick={() => { setRange({start: "", end: ""}); onChange(defaultOrderPeriod); }}>
      <X size={14} aria-hidden="true"/> Dönemi temizle</button>}
  </div>;
}

export function OrderPeriodNotice({range, history, coverage, stores, demo}: {range: ResolvedPeriod; history: OrderHistory;
  coverage: (PeriodCoverage & {limit: boolean}) | null; stores: number; demo: boolean}) {
  if (range.error) return <p className="notice warning order-period-notice" role="alert" data-period-state="invalid"><CircleAlert size={16} aria-hidden="true"/>{range.error}</p>;
  if (!range.history || demo) return null;
  if (history.status === "loading") return <p className="notice order-period-notice" role="status" data-period-state="loading"><Info size={16} aria-hidden="true"/>{range.label} sipariş geçmişi okunuyor…</p>;
  if (history.status === "error") return <p className="notice warning order-period-notice" role="alert" data-period-state="error"><CircleAlert size={16} aria-hidden="true"/>{history.message}</p>;
  if (!coverage) return null;
  const parts: string[] = [];
  if (stores && coverage.status === "none") parts.push("Bu dönem için mağaza sipariş geçmişi hiç arşivlenmemiş; liste yalnız doğrudan satışları içerir.");
  else if (coverage.status === "partial") parts.push("Dönem kısmen arşivlenmiş: " + coverage.stores.filter(s => s.missingDays > 0).map(s => s.account + " (" + s.missingDays + " gün eksik)").join(", ") + ". Eksik günlerin siparişleri listede yok.");
  if (coverage.limited) parts.push("Bazı günlerde mağaza aktarımı sınıra ulaştı; o günlerin siparişleri eksik olabilir.");
  if (coverage.limit) parts.push("Geçmiş okuması en çok 5.000 paketle sınırlı; dönemi daraltın.");
  if (!parts.length) return <p className="order-period-ok" role="status" data-period-state="full"><Info size={14} aria-hidden="true"/>{range.label}: bütün mağazaların geçmişi dönemi kapsıyor.</p>;
  return <p className="notice warning order-period-notice" role="status" data-period-state={coverage.status === "none" ? "none" : "partial"}><CircleAlert size={16} aria-hidden="true"/>{parts.join(" ")}</p>;
}
