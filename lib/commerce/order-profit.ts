import { commissionKey, type CommissionResult } from "./commission";
import { reportRows, type ReportEntry, type ReportRow, type Shipment } from "./management";
import type { Order, Product } from "./model";
import { measure } from "./profit";

export type OrderProfit = {
  amount: number | null;
  source: "net" | "rate" | "cancelled" | "returned" | "pending";
};
/** Sipariş detayındaki ticari döküm için satıcı giderleri; bilinmeyen tutar null kalır. */
export type OrderCharges = {
  sellerShipping: number | null;
  commission: number | null;
  /** Satılan malın maliyeti (#112): rapor satırlarının kesin maliyet toplamı; bir satır bekliyorsa null. */
  goodsCost?: number | null;
  /** Maliyet kaynağı (#112): stock (fiziki stok tahsisi), legacy (geçiş öncesi/manuel), pending (bekliyor; nedenleriyle). */
  costSource?: {kinds: string[]; reasons: string[]};
};
export type OrderProfitReport = {
  profits: Record<string, OrderProfit>;
  revisions: Record<string, string>;
  charges?: Record<string, OrderCharges>;
};

export const orderProfitKey = (order: Pick<Order, "channel" | "account" | "currency" | "id">) =>
  JSON.stringify([order.channel, order.account ?? "", order.currency, order.id]);

export function initialOrderProfit(order: Order): OrderProfit {
  if (order.status === "cancelled") return {amount:0, source:"cancelled"};
  if (order.status === "pending") return {amount:null, source:"pending"};

  const lines = order.lines ?? [];
  const fullyRefunded = lines.some(line => line.ordered > 0) && lines.every(line =>
    line.units === 0 && line.sales === 0 && (line.currency === undefined || line.currency === order.currency));
  return {amount:null, source:order.status === "returned" || fullyRefunded ? "returned" : "net"};
}

function accounting(shipments: Shipment[], products: Product[], entries: ReportEntry[], commissions: CommissionResult[]) {
  const reportByOrder = new Map<string, ReportRow[]>();
  const active = shipments.filter(order => order.status !== "cancelled" && order.status !== "pending");
  for (const row of reportRows(active, products, entries)) {
    const key = orderProfitKey(row.shipment);
    const rows = reportByOrder.get(key) ?? [];
    rows.push(row);
    reportByOrder.set(key, rows);
  }
  const byLine = new Map(commissions.map(commission => [commission.key, commission]));
  const packageFreight = new Map(entries
    .filter(entry => entry.kind === "freight" && entry.effective === 0)
    .map(entry => [orderProfitKey({...entry,id:entry.key}), entry.amount]));
  return {reportByOrder, byLine, packageFreight};
}

export function calculateOrderProfits(
  shipments: Shipment[],
  products: Product[],
  entries: ReportEntry[],
  commissions: CommissionResult[],
): Record<string, OrderProfit> {
  const {reportByOrder, byLine, packageFreight} = accounting(shipments, products, entries, commissions);

  return Object.fromEntries(shipments.map((order):[string,OrderProfit] => {
    const key = orderProfitKey(order);
    const initial = initialOrderProfit(order);
    const rows = reportByOrder.get(key) ?? [];

    if (initial.source === "returned") {
      // A package-level fee can still be known for an old shipment without line details.
      const hasLines = !!order.lines?.length;
      const shipping = !hasLines ? packageFreight.get(key) : rows.length === order.lines?.length
        && rows.every(row => row.shipping !== null)
        ? rows.reduce((total,row) => total + (row.shipping ?? 0),0)
        : undefined;
      return [key, shipping !== undefined && Number.isSafeInteger(shipping) && shipping >= 0
        ? {amount:shipping === 0 ? 0 : -shipping, source:"returned"}
        : initial];
    }

    if (initial.source !== "net" || !rows.length || rows.length !== order.lines?.length) return [key, initial];
    let profit = 0;
    let estimated = false;
    for (const row of rows) {
      const line = row.line;
      if (row.profit === null || line.currency && line.currency !== order.currency) return [key, initial];
      const commission = byLine.get(commissionKey(order,line));
      const cancelledLine = line.ordered === 0 && line.units === 0 && line.sales === 0 && !line.commissionAdjusted;
      const amount = order.channel==="manual" ? 0 : commission?.amount ?? (cancelledLine ? 0 : null);
      if (amount === null) return [key, initial];
      profit += row.profit - amount;
      estimated ||= commission?.source === "rule";
    }
    return [key, Number.isSafeInteger(profit) ? {amount:profit, source:estimated ? "rate" : "net"} : initial];
  }));
}

/**
 * Net kârla aynı rapor satırlarından satıcı kargo gideri ve komisyon toplamı.
 * Bir satırın tutarı veya para birimi doğrulanamıyorsa toplam null kalır; eksik tutar sıfır sayılmaz.
 */
export function calculateOrderCharges(
  shipments: Shipment[],
  products: Product[],
  entries: ReportEntry[],
  commissions: CommissionResult[],
): Record<string, OrderCharges> {
  const {reportByOrder, byLine, packageFreight} = accounting(shipments, products, entries, commissions);
  return Object.fromEntries(shipments.map((order):[string,OrderCharges] => {
    const key = orderProfitKey(order);
    const lines = order.lines ?? [];
    const rows = reportByOrder.get(key) ?? [];
    const sameCurrency = lines.every(line => !line.currency || line.currency === order.currency);
    const complete = lines.length > 0 && rows.length === lines.length && sameCurrency;
    const freight = packageFreight.get(key);
    // İptal edilen paket net kârda 0 sayılır; giderleri de aynı kuralla 0'dır.
    if (order.status === "cancelled") return [key, {sellerShipping: 0, commission: 0, goodsCost: 0, costSource: {kinds: ["none"], reasons: []}}];
    const goodsCost = complete && rows.every(row => row.cost !== null) ? rows.reduce((total, row) => total + (row.cost ?? 0), 0) : null;
    const costSource = {kinds: [...new Set(rows.map(row => row.costSource.kind))].sort(),
      reasons: [...new Set(rows.flatMap(row => row.costSource.reason ? [row.costSource.reason] : []))].sort()};
    const sellerShipping = !lines.length
      ? freight !== undefined && Number.isSafeInteger(freight) && freight >= 0 ? freight : null
      : complete && rows.every(row => row.shipping !== null)
        ? rows.reduce((total,row) => total + (row.shipping ?? 0),0) : null;
    let commission: number | null = order.channel === "manual" ? 0 : lines.length && sameCurrency ? 0 : null;
    if (order.channel !== "manual") for (const line of lines) {
      const result = byLine.get(commissionKey(order,line));
      const cancelledLine = line.ordered === 0 && line.units === 0 && line.sales === 0 && !line.commissionAdjusted;
      const amount = result?.amount ?? (cancelledLine ? 0 : null);
      commission = commission === null || amount === null ? null : commission + amount;
    }
    return [key, {sellerShipping, commission, goodsCost, costSource}];
  }));
}

export type OrderPart = { currency: string; profit?: OrderProfit; charges?: OrderCharges };
/**
 * Birden çok pakete bölünen siparişin satıcı giderlerini ve net kârını birleştirir. Bir paketin tutarı
 * bilinmiyorsa veya paketler farklı para birimindeyse toplam null kalır; eksik paket sıfır sayılmaz.
 */
export function combineOrderParts(parts: OrderPart[]): { profit?: OrderProfit; charges?: OrderCharges } {
  if (parts.length <= 1) return {profit: parts[0]?.profit, charges: parts[0]?.charges};
  const sameCurrency = parts.every(part => part.currency === parts[0].currency);
  const sum = (values: (number | null)[]) => sameCurrency && values.every(value => value !== null)
    ? values.reduce<number>((total, value) => total + value!, 0) : null;
  const profits = parts.map(part => part.profit);
  const sources = new Set(profits.map(profit => profit?.source));
  const profit = profits.every(Boolean) ? {
    amount: sum(profits.map(p => p!.amount)),
    source: sources.size === 1 ? profits[0]!.source : sources.has("rate") ? "rate" as const : "net" as const,
  } : undefined;
  const charges = parts.every(part => part.charges) ? {
    sellerShipping: sum(parts.map(part => part.charges!.sellerShipping)),
    commission: sum(parts.map(part => part.charges!.commission)),
    // #112: satılan malın maliyeti yalnız bütün paketlerde biliniyorsa toplanır; kaynaklar birleşir.
    ...(parts.some(part => part.charges!.goodsCost !== undefined) ? {
      goodsCost: parts.every(part => part.charges!.goodsCost !== undefined) ? sum(parts.map(part => part.charges!.goodsCost ?? null)) : null,
      costSource: {kinds: [...new Set(parts.flatMap(part => part.charges!.costSource?.kinds ?? []))].sort(),
        reasons: [...new Set(parts.flatMap(part => part.charges!.costSource?.reasons ?? []))].sort()},
    } : {}),
  } : undefined;
  return {profit, charges};
}

/** Doğrudan satışın giderleri; `entries` stok tahsisi girdileridir (#112, `stockReportEntries`). */
export function directOrderCharges(order: Order, entries: ReportEntry[] = []): OrderCharges {
  return calculateOrderCharges([{...order,account:order.account??""}],[],entries,[])[orderProfitKey(order)];
}

export function directOrderProfit(order: Order, entries: ReportEntry[] = []): OrderProfit {
  return calculateOrderProfits([{...order,account:order.account??""}],[],entries,[])[orderProfitKey(order)];
}

export function exampleOrderProfit(order: Order): OrderProfit {
  const initial = initialOrderProfit(order);
  const shipping = 5500;
  if (initial.source === "returned") return {amount:-shipping, source:"returned"};
  if (initial.source !== "net" || order.amount === null) return initial;
  const sale = Math.round(order.amount * 100 / 1.2);
  const {profit} = measure({sale, purchase:Math.round(sale * .55), shipping, extra:0, commissionBp:1200});
  return {amount:profit, source:"rate"};
}
