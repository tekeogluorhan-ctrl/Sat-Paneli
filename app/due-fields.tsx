"use client";
// Fatura vadesi girişi (#137): gün ve tarih birlikte; son düzenlenen alan kaynaktır. Satın alma taslağı ve işlenmiş fatura
// düzeltmesi aynı bileşeni kullanır. Hesap `editDue` (saf) ile yapılır; sunucu kayıtta `resolveDue` ile yeniden türetir.
import { dueText, editDue, maxDueDays, type DueDraft } from "@/lib/commerce/payables";

export function DueFields({invoiceDate, value, onChange, idPrefix}: {invoiceDate: string | null; value: DueDraft; onChange: (v: DueDraft) => void; idPrefix: string}) {
  const days = value.daysText.trim(), summary = !days && !value.date ? "Vade girilmedi"
    : dueText({dueDays: /^\d+$/.test(days) ? Number(days) : null, dueDate: value.date || null});
  return <>
    <label className="field" htmlFor={idPrefix + "-days"}>Vade günü
      <input id={idPrefix + "-days"} type="number" min={0} max={maxDueDays} step={1} inputMode="numeric" value={value.daysText} placeholder="Ör. 30"
        onChange={e => onChange(editDue(invoiceDate, {...value, basis: "days", daysText: e.target.value}))}/>
      <small className="field-help">{value.basis === "days" ? "Kaynak: gün sayısı · " : ""}0 gün aynı gün demektir.</small></label>
    <label className="field" htmlFor={idPrefix + "-date"}>Vade tarihi
      <input id={idPrefix + "-date"} type="date" value={value.date} min={invoiceDate ?? undefined}
        onChange={e => onChange(editDue(invoiceDate, {...value, basis: "date", date: e.target.value}))}/>
      <small className="field-help" data-due-summary>{value.basis === "date" ? "Kaynak: tarih · " : ""}{summary}{!invoiceDate && (days || value.date) ? " · fatura tarihi girilince hesaplanır" : ""}</small></label>
  </>;
}
