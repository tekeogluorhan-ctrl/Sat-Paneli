"use client";
// Üretim panelinin veri istemcisi (#48): oturuma bağlı `/api/*` uçları. Yalnızca `app/panel.tsx` içe aktarır;
// statik demo bu modülü içe aktarmaz, bu yüzden demo paketinde üretim adresi ve istek kodu bulunmaz.
import { marketClient } from "./market-client";
import { loadScenarioData } from "./scenario-client";
import type { FulfillmentReply, PanelClient, PurchaseReply, Reply } from "./panel-client";

async function call<T>(path: string, {body, signal, method}: {body?: unknown; signal?: AbortSignal; method?: "POST"} = {}): Promise<Reply<T>> {
  const post = body !== undefined || method === "POST";
  const response = await fetch(path, post
    ? {method: "POST", signal, ...(body === undefined ? {} : {headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)})}
    : {cache: "no-store", signal});
  const data = await response.json().catch(() => ({})) as T;
  return {ok: response.ok, status: response.status, body: data};
}

export const panelApi: PanelClient = {
  channels: {list: () => call("/api/channels"), act: command => call("/api/channels", {body: command})},
  members: {list: () => call("/api/members"), act: command => call("/api/members", {body: command})},
  payables: {persistent: true, read: () => call("/api/payables"),
    history: (supplierId, query, signal) => call("/api/payables?" + new URLSearchParams({...query, history: supplierId}), {signal}), save: command => call("/api/payables", {body: command})},
  direct: {read: () => call("/api/direct-sales"), save: command => call("/api/direct-sales", {body: command}),
    movements: (productId, before) => call("/api/direct-sales?" + new URLSearchParams({movements: productId, ...(before === null ? {} : {before: String(before)})})),
    simulate: (productId, opening) => call("/api/direct-sales?" + new URLSearchParams({simulate: productId, ...(opening === null ? {} : {opening})})),
    saleSync: (saleId, signal) => call("/api/direct-sales?" + new URLSearchParams({saleSync: saleId}), {signal})},
  stockSync: {read: signal => call("/api/stock-sync", {signal}), run: () => call("/api/stock-sync", {method: "POST"})},
  management: ({view, body, signal}) => call(view ? "/api/management?view=" + view : "/api/management", {body, signal}),
  history: (range, signal, scope) => call("/api/management?" + new URLSearchParams({view: "history", ...range, ...(scope ? {scope} : {})}), {signal}),
  commissions: body => call("/api/commissions", {body}),
  profits: body => call("/api/profits", {body}),
  expenses: body => call("/api/expenses", {body}),
  payoutTerms: body => call("/api/payout-terms", {body}),
  orderDetail: (order, signal) => call("/api/orders?" + new URLSearchParams({channel: order.channel, account: order.account ?? "", id: order.id}), {signal}),
  listingTitles: {live: true, read: product => call("/api/listing-titles?" + new URLSearchParams({product})),
    act: command => call("/api/listing-titles", {body: command})},
  structure: {persistent: true, read: () => call("/api/product-structure"), save: command => call("/api/product-structure", {body: command}),
    pick: (query, signal) => call("/api/product-structure?" + new URLSearchParams({pick: JSON.stringify(query)}), {signal})},
  fulfillment: {
    persistent: true,
    read: signal => call("/api/fulfillment", {signal}),
    save: command => call("/api/fulfillment", {body: command}),
    // PDF ham bayt olarak gönderilir; tür ve boyut sunucuda yeniden denetlenir.
    upload: async (target, revision, file): Promise<Reply<FulfillmentReply>> => {
      const query = new URLSearchParams({...target, revision: revision ?? "", name: file.name.slice(0, 255)});
      const response = await fetch("/api/fulfillment/file?" + query, {method: "POST", headers: {"Content-Type": "application/pdf"}, body: file});
      // Bozuk veya nesne olmayan JSON boş yanıt sayılır; başarı yalnız HTTP durumundan okunur (kayıt listeleri yoksa uygulanmaz).
      const data: unknown = await response.json().catch(() => null);
      const body: FulfillmentReply = data !== null && typeof data === "object" && !Array.isArray(data) ? data as FulfillmentReply : {};
      return {ok: response.ok, status: response.status, body};
    },
    fileUrl: target => "/api/fulfillment/file?" + new URLSearchParams(target),
  },
  purchases: {
    persistent: true,
    list: (query, signal) => call("/api/purchases?" + new URLSearchParams(query), {signal}),
    get: id => call("/api/purchases?" + new URLSearchParams({id})),
    check: id => call("/api/purchases?" + new URLSearchParams({check: id})),
    save: command => call("/api/purchases", {body: command}),
    search: (q, offset, signal) => call("/api/purchases?" + new URLSearchParams({search: q, offset: String(offset)}), {signal}),
    history: (query, signal) => call("/api/purchases?" + new URLSearchParams({history: "1", ...query}), {signal}),
    upload: async (id, kind, revision, file): Promise<Reply<PurchaseReply>> => {
      const response = await fetch("/api/purchases/file?" + new URLSearchParams({id, kind, revision, name: file.name.slice(0, 255)}),
        {method: "POST", headers: {"Content-Type": "application/pdf"}, body: file});
      const data: unknown = await response.json().catch(() => null);
      return {ok: response.ok, status: response.status, body: data !== null && typeof data === "object" && !Array.isArray(data) ? data as PurchaseReply : {}};
    },
    read: id => call("/api/purchases/read?" + new URLSearchParams({id}), {method: "POST"}),
    fileUrl: (id, kind) => "/api/purchases/file?" + new URLSearchParams({id, kind}),
  },
  market: marketClient,
  scenario: signal => loadScenarioData(signal),
};
