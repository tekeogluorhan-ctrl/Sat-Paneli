/**
 * Stok defterinin okunan görünümü (#112): satış tahsisleri, dönüş/kayıp ve rapor girdileri. Saf; sunucu ve demo aynı kuralla
 * üretir, istemci yalnız sonucu okur. Siparişler, Yönetim Raporu ve Satış satırları aynı kesin tahsis tutarını kullanır.
 */
import type { ReportEntry } from "./management";
import { salesNames, type SalesChannel } from "./model";
import { moneyText, parseMoney, returnShare, safeNumber, simulate, splitAmount, type AllocationState, type LedgerEvent } from "./stock-ledger";
import type { MovementLine, StockMovement } from "./stock-plan";

export type StockAllocation = {
  /** JSON [kaynak, kanal, mağaza, belge, fiziki ürün]. */
  key: string;
  source: "direct" | "shop"; channel: string; account: string; ref: string; productId: string; sku: string;
  units: number; cost: string | null; state: AllocationState; reason: string | null; occurredAt: number; recordedAt: number;
  movements: string[]; lines: MovementLine[] | null;
  returnedUnits: number; returnedCost: string | null; lostUnits: number; lostCost: string | null;
};
export type StockLoss = {total: string; pending: number; count: number};
export type StockSummary = {allocations: StockAllocation[]; loss: StockLoss; cutovers: Record<string, number>};
export const emptyStockSummary: StockSummary = {allocations: [], loss: {total: "0", pending: 0, count: 0}, cutovers: {}};

export const allocationKey = (source: "direct" | "shop", channel: string, account: string, ref: string, productId: string) =>
  JSON.stringify([source, channel, account, ref, productId]);

const add = (a: bigint | null, b: bigint | null) => a === null || b === null ? null : a + b;

/** Hareketlerden tahsisler (cost-fix son belgeli tutarı uygular) ve stok kaybı toplamı. */
export function stockSummary(movements: StockMovement[], skus: Map<string, string>, cutovers: Record<string, number> = {}): StockSummary {
  const ordered = [...movements].sort((a, b) => a.recordedAt - b.recordedAt || a.seq - b.seq);
  const fixes = new Map<string, bigint>();
  for (const m of ordered) if (m.kind === "cost-fix" && m.reverses && m.cost !== null) fixes.set(m.reverses, parseMoney(m.cost)!);
  const groups = new Map<string, StockAllocation & {exact: bigint | null}>();
  const byMovement = new Map<string, string>();
  for (const m of ordered) {
    if (m.kind !== "sale") continue;
    const source = m.sourceType === "direct-sale" ? "direct" : "shop";
    const key = allocationKey(source, m.sourceChannel ?? "", m.sourceAccount ?? "", m.sourceRef ?? "", m.productId);
    const fixed = fixes.get(m.id);
    const cost = fixed ?? parseMoney(m.cost);
    const state: AllocationState = fixed !== undefined ? "final" : m.costState ?? "pending";
    const lines = m.lines && fixed !== undefined
      ? splitAmount(fixed, m.lines.map(l => BigInt(l.units))).map((c, i) => ({...m.lines![i], cost: moneyText(c)})) : m.lines;
    byMovement.set(m.id, key);
    const prior = groups.get(key);
    if (!prior) {
      groups.set(key, {key, source, channel: m.sourceChannel ?? "", account: m.sourceAccount ?? "", ref: m.sourceRef ?? "", productId: m.productId,
        sku: skus.get(m.productId) ?? "", units: -m.units, cost: null, exact: cost, state, reason: state === "final" ? null : m.reason,
        occurredAt: m.occurredAt, recordedAt: m.recordedAt, movements: [m.id], lines: lines ?? null,
        returnedUnits: 0, returnedCost: "0", lostUnits: 0, lostCost: "0"});
      continue;
    }
    prior.units += -m.units; prior.exact = add(prior.exact, cost); prior.movements.push(m.id);
    prior.occurredAt = Math.min(prior.occurredAt, m.occurredAt);
    if (state !== "final") { prior.state = prior.state === "review" || state === "review" ? "review" : "pending"; prior.reason ??= m.reason; }
  }
  let lossTotal = BigInt(0), pending = 0, count = 0;
  for (const m of ordered) {
    if (m.kind === "count" && m.units < 0) {
      count++;
      if (m.cost === null) pending++; else lossTotal += parseMoney(m.cost)!;
    }
    if (m.kind !== "return" && m.kind !== "loss") continue;
    const key = m.reverses ? byMovement.get(m.reverses) : undefined;
    const group = key ? groups.get(key) : undefined;
    if (m.kind === "loss") {
      count++;
      if (m.cost === null) pending++; else lossTotal += parseMoney(m.cost)!;
    }
    if (!group) continue;
    const units = m.kind === "return" ? m.units : Number((JSON.parse(m.note ?? "{}") as {lostUnits?: number}).lostUnits ?? 0);
    const value = parseMoney(m.cost);
    if (m.kind === "return") { group.returnedUnits += units; group.returnedCost = moneyText0(add(parseMoney(group.returnedCost), value)); }
    else { group.lostUnits += units; group.lostCost = moneyText0(add(parseMoney(group.lostCost), value)); }
  }
  const allocations = [...groups.values()].map(({exact, ...g}) => ({...g, cost: exact === null || g.state !== "final" ? null : moneyText(exact)}));
  return {allocations, loss: {total: moneyText(lossTotal), pending, count}, cutovers};
}
const moneyText0 = (v: bigint | null) => v === null ? null : moneyText(v);

/**
 * Tahsisin henüz dönmemiş/kaybedilmemiş kısmından `units` adedinin orijinal maliyet payı (birikimli; toplam tahsisi aşmaz).
 * Tahsis kesin değilse null.
 */
export function allocationShare(a: Pick<StockAllocation, "units" | "cost" | "returnedUnits" | "lostUnits">, units: number): bigint | null {
  const cost = parseMoney(a.cost);
  if (cost === null) return null;
  const done = BigInt(a.returnedUnits + a.lostUnits);
  return returnShare(cost, BigInt(a.units), done, done + BigInt(units));
}

/** Doğrudan satışın sipariş görünümündeki mağaza adı (`stockSourceName` ile aynı). */
const directAccountName = (channel: string, account: string) =>
  channel === "manual" ? "Fiziki envanter" : salesNames[channel as SalesChannel] + " · " + account;

/**
 * Rapor girdileri: tahsisler `stock` türünde (tutar kesinse `amount`, bekliyorsa `stock.state`), her fiziki SKU'nun kesim anı
 * `stock-cutover`. Bu girdiler yalnız okunur; `management_entries` tablosuna yazılmaz.
 */
export function stockReportEntries(summary: StockSummary, skus: Map<string, string>): ReportEntry[] {
  const entries: ReportEntry[] = [];
  for (const a of summary.allocations) {
    const meta = {state: a.state, reason: a.reason, units: a.units, movement: a.movements[0], productId: a.productId};
    if (a.source === "direct") {
      for (const line of a.lines ?? [{line: a.ref, units: a.units, cost: a.cost}]) {
        const cost = a.state === "final" ? safeNumber(parseMoney(line.cost)) : null;
        entries.push({channel: "manual", account: directAccountName(a.channel, a.account), currency: "TRY", kind: "stock",
          key: JSON.stringify([a.ref, line.line]), effective: a.occurredAt, amount: cost ?? 0, source: "stock", revision: a.movements[0],
          stock: {...meta, units: line.units, state: cost === null ? (a.state === "final" ? "pending" : a.state) : a.state}});
      }
      continue;
    }
    const cost = a.state === "final" ? safeNumber(parseMoney(a.cost)) : null;
    entries.push({channel: a.channel as SalesChannel, account: a.account, currency: "TRY", kind: "stock",
      key: JSON.stringify([a.ref, a.sku]), effective: a.occurredAt, amount: cost ?? 0, source: "stock", revision: a.movements[0],
      stock: {...meta, state: cost === null ? (a.state === "final" ? "pending" : a.state) : a.state}});
  }
  for (const [productId, at] of Object.entries(summary.cutovers)) {
    const sku = skus.get(productId);
    if (sku) entries.push({channel: "manual", account: "", currency: "TRY", kind: "stock-cutover", key: sku, effective: at, amount: 0,
      source: "stock", revision: productId});
  }
  return entries;
}

/**
 * Kartın hareketlerini kronolojik simülasyon olaylarına çevirir (#112). Kayıp ve düzeltme hareketleri havuzu etkilemez;
 * değer mutabakatı hedef değeri belirler. `openingValue`: maliyetsiz açılışın belgeli değeri (yalnız bilinmeyen açılışa).
 */
export function simulateMovements(movements: StockMovement[], openingValue: bigint | null) {
  const fixes = new Map<string, bigint>();
  for (const m of movements) if (m.kind === "cost-fix" && m.reverses && m.cost !== null) fixes.set(m.reverses, parseMoney(m.cost)!);
  const events: LedgerEvent[] = [];
  for (const m of movements) {
    const base = {id: m.id, seq: m.seq, occurredAt: m.occurredAt, units: BigInt(Math.abs(m.units))};
    if (m.kind === "opening" || m.kind === "receipt" || m.kind === "return") {
      if (m.units <= 0) continue;
      const value = m.kind === "opening" && m.value === null && openingValue !== null ? openingValue : parseMoney(m.value);
      events.push({...base, kind: "in", value});
    } else if (m.kind === "count") {
      if (m.units > 0) events.push({...base, kind: "in", value: null});
      else events.push({...base, kind: "out", value: null, recorded: {cost: parseMoney(m.cost), state: m.costState ?? "pending"}});
    } else if (m.kind === "sale") {
      const fixed = fixes.get(m.id);
      events.push({...base, kind: "out", value: null,
        recorded: fixed !== undefined ? {cost: fixed, state: "final"} : {cost: parseMoney(m.cost), state: m.costState ?? "pending"}});
    } else if (m.kind === "revalue") {
      events.push({...base, kind: "revalue", value: parseMoney(m.cost)});
    }
  }
  const simulation = simulate(events);
  return {simulation, pending: simulation.exits.filter(x => x.state !== "final")};
}
