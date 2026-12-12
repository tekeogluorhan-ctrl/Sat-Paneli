"use client";
// Kalıcı sipariş geçmişi okuması (#52). Dönemler ve diğer karar görünümleri geçmişi bu kancayla okur: istek salt
// okunurdur (komisyon sabitlenmez, mağazaya istek gitmez). En son başlatılan istek kazanır; yanıt panelin elindeki
// mağaza aktarımlarıyla aynı değilse tutarlar gösterilmez ve mağaza listesi değişince yeniden okunur.
import { stockReportEntries } from "@/lib/commerce/stock-view";
import { useEffect, useMemo, useRef, useState } from "react";
import { commissionKey, type CommissionResult } from "@/lib/commerce/commission";
import type { DirectPanel } from "@/lib/commerce/direct-sale";
import type { CoverageWindow, Period } from "@/lib/commerce/insights";
import { dateFloor, istanbulDate, type ReportEntry, type Shipment } from "@/lib/commerce/management";
import { day, type Connected } from "@/lib/commerce/model";
import { revisionsMatch, salesLineReport, type SalesLineReport } from "@/lib/commerce/sales-lines";
import type { PanelClient } from "../panel-client";

export type HistoryState =
  | {status: "idle" | "loading"}
  | {status: "error"; message: string}
  | {status: "ready"; report: SalesLineReport; windows: CoverageWindow[]; partial: boolean};

type Loaded = {orders: Shipment[]; windows: CoverageWindow[]; partial: boolean; entries: ReportEntry[]; commissions: CommissionResult[];
  revisions: Record<string, string>; range: string};

/** Aralığın geçmişini okur ve doğrudan satışlarla birlikte Satış Satırları hesabına verir. `range` null ise okumaz. */
export function useHistory(client: PanelClient, range: Period | null, connections: Connected[], direct: Pick<DirectPanel, "orders" | "products" | "stock">): HistoryState {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<{range: string; message: string} | null>(null);
  const key = range ? istanbulDate(range.start) + "/" + istanbulDate(range.end - day) : "";
  const latest = useRef(0);
  useEffect(() => {
    if (!key) return;
    const id = ++latest.current, controller = new AbortController();
    const [start, end] = key.split("/");
    client.history({start, end}, controller.signal).then(({ok, body}) => {
      if (id !== latest.current) return;
      if (!ok || !Array.isArray(body.orders) || !Array.isArray(body.windows) || !body.revisions) throw new Error(body.error || "Sipariş geçmişi okunamadı.");
      setLoaded({orders: body.orders, windows: body.windows, partial: !!body.partial, entries: body.entries ?? [], commissions: body.commissions ?? [],
        revisions: body.revisions, range: key});
      setFailure(null);
    }).catch((e: unknown) => {
      if (id !== latest.current || controller.signal.aborted) return;
      setFailure({range: key, message: e instanceof Error ? e.message : "Sipariş geçmişi okunamadı."});
    });
    return () => controller.abort();
  }, [client, key, connections]);
  // Aralık nesnesi her çizimde yeni olabilir; hesap yalnız aralık anahtarı (gün) değişince yenilenir.
  const report = useMemo(() => {
    if (!loaded || loaded.range !== key) return null;
    const [start, end] = key.split("/").map((d, i) => dateFloor(d) + i * day);
    const byLine = new Map(loaded.commissions.map(r => [r.key, r]));
    const manual = direct.orders.filter(o => o.at >= start && o.at < end);
    return salesLineReport({shipments: [...loaded.orders, ...manual], products: [...connections.flatMap(c => c.products), ...direct.products],
      // #112: dönem raporu da fiziki stok tahsislerini kullanır (Siparişler ve Kârlılıkla aynı satır maliyeti).
      entries: direct.stock ? [...loaded.entries, ...stockReportEntries(direct.stock, new Map(direct.products.map(p => [p.id, p.sku])))] : loaded.entries,
      commission: (s, l) => byLine.get(commissionKey(s, l))});
  }, [loaded, key, connections, direct.orders, direct.products, direct.stock]);
  if (!key) return {status: "idle"};
  if (failure?.range === key) return {status: "error", message: failure.message};
  if (!loaded || !report || !revisionsMatch(connections, loaded.revisions)) return {status: "loading"};
  return {status: "ready", report, windows: loaded.windows, partial: loaded.partial};
}
