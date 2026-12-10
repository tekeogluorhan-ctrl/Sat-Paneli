"use client";
// Genel bakış → Panel kurulumu (#73). Rakamların doğruluğu için gereken kullanıcı girdileri tek kartta: adım durumu ve
// ilgili yere bağlantı. Hesap `setupChecklist` (lib/commerce/insights.ts); bileşen ağ isteği yapmaz.
import { ChevronRight, CircleCheck, CircleDashed, CircleHelp, Hourglass, ListChecks } from "lucide-react";
import type { SetupChecklist, SetupStep, SetupStepId } from "@/lib/commerce/insights";
import { countText } from "@/lib/commerce/model";

const steps: Record<SetupStepId, {label: string; note: string; missing: (n: number) => string}> = {
  store: {label: "Mağaza bağlandı", note: "Kanal ayarları", missing: () => "Mağaza yok"},
  cost: {label: "Alış maliyetleri tam", note: "Satış satırları · seçili dönem", missing: n => countText(n) + " satırda eksik"},
  shipping: {label: "Kargo giderleri tam", note: "Satış satırları · seçili dönem", missing: n => countText(n) + " satırda eksik"},
  commission: {label: "Komisyonlar tam", note: "Satış satırları · seçili dönem", missing: n => countText(n) + " satırda eksik"},
  terms: {label: "Ödeme vadeleri", note: "Nakit · bağlı her mağaza", missing: n => countText(n) + " mağazada vade yok"},
  expenses: {label: "İşletme giderleri", note: "İşletme · bu ay kayıt veya planlı gider", missing: () => "Bu ay kayıt yok"},
  supply: {label: "Tedarik bilgileri", note: "Stoklu fiziki üründe tedarik fiyatı ve süresi", missing: n => countText(n) + " üründe eksik"},
};
const stateIcon = {done: CircleCheck, missing: CircleDashed, waiting: Hourglass, unknown: CircleHelp} as const;

function status(step: SetupStep) {
  if (step.state === "done") return "Tamam";
  if (step.state === "waiting") return "Mağaza bağlanınca";
  if (step.state === "unknown") return "Okunamadı";
  return steps[step.id].missing(step.count);
}

export function SetupCard({checklist, onOpen}: {checklist: SetupChecklist | null; onOpen: (id: SetupStepId) => void}) {
  if (!checklist) return <section className="panel setup" aria-label="Panel kurulumu"><p className="setup-state" role="status">Panel kurulumu okunuyor…</p></section>;
  if (checklist.complete) return <section className="panel setup setup-complete" aria-label="Panel kurulumu">
    <p className="setup-state"><CircleCheck size={17} aria-hidden="true"/>Kurulum tamam</p></section>;
  const unknown = checklist.steps.filter(s => s.state === "unknown").length;
  return <section className="panel setup" aria-labelledby="setup-title">
    <div className="cockpit-head"><span className="cockpit-icon" aria-hidden="true"><ListChecks size={18}/></span>
      <div><h2 id="setup-title">Panel kurulumu {checklist.percent === null ? "" : "%" + checklist.percent}</h2>
        <p>{countText(checklist.done)} / {countText(checklist.counted)} adım tamam{unknown ? " · " + countText(unknown) + " adım okunamadı, yüzdeye katılmadı" : ""}</p></div></div>
    {checklist.percent !== null && <progress className="setup-progress" value={checklist.done} max={checklist.counted} aria-hidden="true"/>}
    <ol className="setup-list">{checklist.steps.map(step => {
      const Icon = stateIcon[step.state];
      return <li key={step.id} data-state={step.state}>
        <button type="button" className="setup-item" disabled={step.state === "waiting"} onClick={() => onOpen(step.id)}>
          <Icon className="setup-item-icon" size={17} aria-hidden="true"/>
          <span className="setup-item-text"><b>{steps[step.id].label}</b><small>{steps[step.id].note}</small></span>
          <strong className="setup-item-status">{status(step)}</strong>
          <ChevronRight className="cockpit-chevron" size={16} aria-hidden="true"/>
        </button></li>;
    })}</ol>
  </section>;
}
