"use client";
// Yönetim Raporu ve Genel Bakış kokpiti (#46) için ortak rapor verisi. Panel (dashboard) bu durumu bir kez tutar;
// kokpit ve Satış Satırları aynı kayıtları gösterir. Kaydetme başarılı olunca ikisi birlikte güncellenir.
// - "read": kokpit açılışı. `GET /api/management?view=cockpit` salt okunurdur; komisyon kuralı sabitlenmez.
// - "pin": Yönetim Raporu açılışı ve komisyon doğrulaması sonrası; mevcut rapor akışı (kural sabitleme dahil).
// En son başlatılan istek kazanır. İstekler panel istemcisiyle yapılır (#48): üretimde `/api/*`, statik demoda bellek.
import { useCallback, useRef, useState } from "react";
import type { CommissionResult } from "@/lib/commerce/commission";
import type { ReportEntry } from "@/lib/commerce/management";
import { commissionRequest, type ManagementReply, type PanelClient } from "../panel-client";

export type ReportMode = "read" | "pin";
export type ReportData = {
  entries: ReportEntry[]; commissions: CommissionResult[];
  /** Yanıtın hesaplandığı mağaza aktarımları (mağaza anahtarı → revizyon); panel kendi aktarımıyla karşılaştırır. */
  revisions: Record<string, string> | null;
  status: "idle" | "loading" | "ready" | "error"; problem: string;
};
export type ReportStore = ReportData & {
  load: (mode: ReportMode) => void;
  /** Başarılı kayıt yanıtını yerel kayıtlara işler (aynı anahtar ve tarih yerine geçer). */
  saved: (entry: ReportEntry) => void;
};
/** Yönetim Raporu görünümleri. Rapor verisini (kural sabitleme dahil) yalnız Kârlılık ve Satış satırları yükler. */
export type ManagementView = "karlilik" | "satirlar" | "hakedis" | "donemler" | "kanallar" | "iadeler" | "isletme" | "nakit";
/** Yönetim Raporu'nun son başlattığı yüklemenin girdileri. */
export type ReportLoadKey = {attempt: number; connections: unknown; mode: ReportMode};
/**
 * Yönetim Raporu yüklemesi şimdi başlatılmalı mı? Hakediş ve Dönemler (#52) rapor verisi kullanmaz ve açıkken yükleme (özellikle
 * komisyon sabitleyen "pin" yolu) başlatmaz; bu sırada mağaza aktarımı veya deneme değişirse yükleme, Kârlılık ya da
 * Satış satırlarına dönülünce bir kez yapılır (PR #51 4808122929). Aynı girdilerle görünüm değişimi yeniden yüklemez.
 */
export function reportLoadDue(view: ManagementView, last: ReportLoadKey | null, next: ReportLoadKey): boolean {
  if (view !== "karlilik" && view !== "satirlar") return false;
  return !last || last.attempt !== next.attempt || last.connections !== next.connections || last.mode !== next.mode;
}
async function read(client: PanelClient, view?: "cockpit"): Promise<ManagementReply> {
  const response = await client.management({view});
  if (!response.ok) throw new Error(response.body.error || "Rapor kayıtları yüklenemedi.");
  return response.body;
}
const message = (reason: unknown) => reason instanceof Error ? reason.message : "Rapor açılamadı.";

export function useReportData(client: PanelClient): ReportStore {
  const [data, setData] = useState<ReportData>({entries: [], commissions: [], revisions: null, status: "idle", problem: ""});
  const latest = useRef(0);
  const load = useCallback((mode: ReportMode) => {
    const id = ++latest.current;
    setData(d => ({...d, revisions: null, status: "loading", problem: ""}));
    if (mode === "read") {
      read(client, "cockpit").then(reply => {
        if (id !== latest.current) return;
        if (!Array.isArray(reply.entries) || !Array.isArray(reply.commissions) || !reply.revisions) throw new Error("Rapor yanıtı doğrulanamadı.");
        setData({entries: reply.entries, commissions: reply.commissions, revisions: reply.revisions, status: "ready", problem: ""});
      }).catch(reason => { if (id === latest.current) setData(d => ({...d, status: "error", problem: message(reason)})); });
      return;
    }
    // Mevcut Yönetim Raporu davranışı: kayıtlar okunamazsa eski kayıtlar kalır, komisyonlar okunamazsa boşalır.
    void Promise.allSettled([read(client), commissionRequest(client, {action: "report"})]).then(([report, commissions]) => {
      if (id !== latest.current) return;
      const failed = report.status === "rejected" ? report.reason : commissions.status === "rejected" ? commissions.reason : null;
      setData(d => ({
        entries: report.status === "fulfilled" ? report.value.entries ?? [] : d.entries,
        commissions: commissions.status === "fulfilled" ? commissions.value.results ?? [] : [],
        revisions: commissions.status === "fulfilled" ? commissions.value.revisions ?? null : null,
        status: failed === null ? "ready" : "error", problem: failed === null ? "" : message(failed),
      }));
    });
  }, [client]);
  const saved = useCallback((entry: ReportEntry) => setData(d => ({...d, entries: [...d.entries.filter(e =>
    e.channel !== entry.channel || e.account !== entry.account || e.currency !== entry.currency || e.kind !== entry.kind ||
    e.key !== entry.key || e.effective !== entry.effective), entry]})), []);
  return {...data, load, saved};
}
