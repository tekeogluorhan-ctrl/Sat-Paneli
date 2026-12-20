"use client";
// Siparişler yıl/özel aralık okuması (#140): kalıcı sipariş geçmişi (#52) salt okunur okunur; en son istek kazanır. Yanıt panelin
// elindeki mağaza aktarımlarıyla aynı değilse kullanılmaz ve mağaza listesi değişince yeniden okunur (`useHistory` ile aynı kural).
import { useEffect, useRef, useState } from "react";
import type { CoverageWindow } from "@/lib/commerce/insights";
import type { Shipment } from "@/lib/commerce/management";
import type { Connected } from "@/lib/commerce/model";
import { revisionsMatch } from "@/lib/commerce/sales-lines";
import type { PanelClient } from "./panel-client";

export type OrderHistory =
  | {status: "idle" | "loading"}
  | {status: "error"; message: string}
  | {status: "ready"; orders: Shipment[]; windows: CoverageWindow[]; partial: boolean};

export function useOrderHistory(client: PanelClient, range: {start: string; end: string} | null, connections: Connected[]): OrderHistory {
  const key = range ? range.start + "/" + range.end : "";
  const [loaded, setLoaded] = useState<{key: string; orders: Shipment[]; windows: CoverageWindow[]; partial: boolean; revisions: Record<string, string>} | null>(null);
  const [failure, setFailure] = useState<{key: string; message: string} | null>(null);
  const latest = useRef(0);
  useEffect(() => {
    if (!key) return;
    const id = ++latest.current, controller = new AbortController(), [start, end] = key.split("/");
    client.history({start, end}, controller.signal, "orders").then(({ok, body}) => {
      if (id !== latest.current) return;
      if (!ok || !Array.isArray(body.orders) || !Array.isArray(body.windows) || !body.revisions) throw new Error(body.error || "Sipariş geçmişi okunamadı.");
      setLoaded({key, orders: body.orders, windows: body.windows, partial: !!body.partial, revisions: body.revisions});
      setFailure(null);
    }).catch((e: unknown) => {
      if (id !== latest.current || controller.signal.aborted) return;
      setFailure({key, message: e instanceof Error ? e.message : "Sipariş geçmişi okunamadı."});
    });
    return () => controller.abort();
  }, [client, key, connections]);
  if (!key) return {status: "idle"};
  if (failure?.key === key) return {status: "error", message: failure.message};
  if (!loaded || loaded.key !== key || !revisionsMatch(connections, loaded.revisions)) return {status: "loading"};
  return {status: "ready", orders: loaded.orders, windows: loaded.windows, partial: loaded.partial};
}
