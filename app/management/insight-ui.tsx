"use client";
// Yönetim raporu görünümlerinin ortak parçaları (#74): katlanır hesap açıklaması ve tek tip veri tamlığı rozeti.
import type { ReactNode } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { completeness } from "@/lib/commerce/insights";
import { countText } from "@/lib/commerce/model";

/** "Nasıl hesaplanır?" düğmesinin arkasında, varsayılan kapalı açıklama (`details`/`summary`; klavyeyle açılır). */
export function HowCalculated({children}: {children: ReactNode}) {
  return <details className="insight-how"><summary>Nasıl hesaplanır?</summary><div className="insight-how-body">{children}</div></details>;
}

/**
 * Veri tamlığı rozeti: "Kâr verisi %93 tam · 3 satır eksik · Tamamla"; eksik yoksa "Kâr verisi tam". Satır yoksa gösterilmez.
 * "Tamamla" Satış satırlarını eksik gider süzgeciyle açar.
 */
export function Completeness({label = "Kâr verisi", known, total, onComplete, reach}: {
  label?: string; known: number; total: number; onComplete?: () => void;
  /** Eksik satırlardan Satış satırlarında açılabilen ve son aktarımdan eski olanlar (#74 inceleme); yoksa yalnız bağlantı. */
  reach?: {reachable: number; older: number} | null;
}) {
  const share = completeness(known, total);
  if (!share) return null;
  if (!share.missing) return <p className="completeness" data-complete=""><CircleCheck size={14} aria-hidden="true"/>{label} tam</p>;
  return <p className="completeness"><CircleAlert size={14} aria-hidden="true"/>
    <span>{label} %{share.percent} tam · {countText(share.missing)} satır eksik</span>
    {onComplete && (!reach || reach.reachable > 0) && <> · <button type="button" className="text-btn completeness-action" onClick={onComplete}>
      {reach?.older ? "Tamamla (" + countText(reach.reachable) + " satır)" : "Tamamla"}</button></>}
    {reach && reach.older > 0 && <span className="completeness-older" data-older={reach.older}>
      {countText(reach.older)} satır son mağaza aktarımından (14 gün) eski; Satış satırlarında listelenmediği için buradan tamamlanamaz.</span>}</p>;
}
