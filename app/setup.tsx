"use client";
// Genel bakış → Panel kurulumu (#73, #85). Yalnız bir kez yapılan kullanıcı girdileri: mağaza, ödeme vadesi, bu ayın gideri,
// tedarik bilgisi. Eksik varken kart tek satırdır ("Kurulum %N · Sıradaki: …"); adımlar istenince açılır. Hesap
// `setupChecklist` (lib/commerce/insights.ts); bileşen ağ isteği yapmaz.
import { useState } from "react";
import { ChevronDown, ChevronRight, CircleCheck, CircleDashed, CircleHelp, Hourglass, ListChecks } from "lucide-react";
import type { SetupChecklist, SetupStep, SetupStepId } from "@/lib/commerce/insights";
import { countText } from "@/lib/commerce/model";

const steps: Record<SetupStepId, {label: string; note: string; action: string; missing: (n: number) => string}> = {
  store: {label: "Mağaza bağlandı", note: "Kanal ayarları", action: "Mağaza bağla", missing: () => "Mağaza yok"},
  terms: {label: "Ödeme vadeleri", note: "Nakit · bağlı her mağaza", action: "Ödeme vadesi gir", missing: n => countText(n) + " mağazada vade yok"},
  expenses: {label: "İşletme giderleri", note: "İşletme · bu ay kayıt veya planlı gider", action: "Bu ayın giderini gir", missing: () => "Bu ay kayıt yok"},
  supply: {label: "Tedarik bilgileri", note: "Satan stoklu üründe tedarik fiyatı ve süresi", action: "Tedarik bilgisi gir", missing: n => countText(n) + " üründe eksik"},
};
const stateIcon = {done: CircleCheck, missing: CircleDashed, waiting: Hourglass, unknown: CircleHelp} as const;

function status(step: SetupStep) {
  if (step.state === "done") return "Tamam";
  if (step.state === "waiting") return "Mağaza bağlanınca";
  if (step.state === "unknown") return "Okunamadı";
  return steps[step.id].missing(step.count);
}

export function SetupCard({checklist, onOpen}: {checklist: SetupChecklist | null; onOpen: (id: SetupStepId) => void}) {
  const [open, setOpen] = useState(false);
  if (!checklist) return <section className="panel setup" aria-label="Panel kurulumu"><p className="setup-state" role="status">Panel kurulumu okunuyor…</p></section>;
  if (checklist.complete) return <section className="panel setup setup-complete" aria-label="Panel kurulumu">
    <p className="setup-state"><CircleCheck size={17} aria-hidden="true"/>Kurulum tamam</p></section>;
  const unknown = checklist.steps.filter(s => s.state === "unknown").length;
  const next = checklist.next;
  const title = "Kurulum" + (checklist.percent === null ? "" : " %" + checklist.percent);
  return <section className="panel setup" aria-labelledby="setup-title" data-open={open || undefined}>
    <div className="setup-line">
      <span className="cockpit-icon" aria-hidden="true"><ListChecks size={18}/></span>
      <h2 id="setup-title">{title}</h2>
      {next ? <button type="button" className="setup-next" onClick={() => onOpen(next.id)}>
        <span>Sıradaki: <b>{steps[next.id].action}</b> <small>({status(next)})</small></span><ChevronRight size={16} aria-hidden="true"/></button>
        : <span className="setup-next-none">{unknown ? countText(unknown) + " adım okunamadı" : ""}</span>}
      <button type="button" className="text-btn setup-toggle" aria-expanded={open} aria-controls="setup-steps" onClick={() => setOpen(o => !o)}>
        {open ? "Adımları gizle" : "Adımları göster"}<ChevronDown size={15} aria-hidden="true"/></button>
    </div>
    {checklist.percent !== null && <progress className="setup-progress" value={checklist.done} max={checklist.counted} aria-label={countText(checklist.done) + " / " + countText(checklist.counted) + " adım tamam"}/>}
    {open && <>
      <p className="setup-summary">{countText(checklist.done)} / {countText(checklist.counted)} adım tamam{unknown ? " · " + countText(unknown) + " adım okunamadı, yüzdeye katılmadı" : ""}</p>
      <ol className="setup-list" id="setup-steps">{checklist.steps.map(step => {
        const Icon = stateIcon[step.state];
        return <li key={step.id} data-state={step.state}>
          <button type="button" className="setup-item" disabled={step.state === "waiting"} onClick={() => onOpen(step.id)}>
            <Icon className="setup-item-icon" size={17} aria-hidden="true"/>
            <span className="setup-item-text"><b>{steps[step.id].label}</b><small>{steps[step.id].note}</small></span>
            <strong className="setup-item-status">{status(step)}</strong>
            <ChevronRight className="cockpit-chevron" size={16} aria-hidden="true"/>
          </button></li>;
      })}</ol>
    </>}
  </section>;
}
