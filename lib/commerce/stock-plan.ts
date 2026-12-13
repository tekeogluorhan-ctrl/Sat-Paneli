/**
 * Stok yazma planı (#112): bir işlemin bütün bakiye değişikliklerini ve değişmez hareket kayıtlarını DB'den bağımsız üretir.
 * D1 deposu (`stock-store.ts`) planı tek batch'te koşullu yazar; statik demo aynı planı belleğe uygular. Kurallar:
 * - Her hareket işlem öncesi havuzdan hesaplanır; aynı üründe sıra (`seq`) artar, bakiye revizyonu yenilenir.
 * - Çıkışın olay tarihi havuzun son maliyet hareketinden (açılış, alım, dönüş, değer mutabakatı, artı sayım) önceyse
 *   bugünkü ortalama atanmaz (`late` → inceleme).
 * - Aynı çıkış birden çok satıra bölünürse maliyet bir kez hesaplanır ve en büyük kalanla sabit sırada dağıtılır.
 */
import {
  applyExit, applyReceipt, applyRevalue, moneyText, parseMoney, splitAmount,
  type AllocationState, type CostState, type PendingReason, type Pool,
} from "./stock-ledger";

export type MovementKind = "opening" | "receipt" | "sale" | "count" | "return" | "loss" | "revalue" | "cost-fix";
export type StockSourceType = "migration" | "form" | "excel" | "direct-sale" | "shop-order" | "cancel" | "stock-return" | "reconcile" | "review" | "legacy-sync" | "purchase";
export type MovementLine = {line: string; units: number; cost: string | null};
export type StockMovement = {
  id: string; productId: string; seq: number; kind: MovementKind; occurredAt: number; recordedAt: number;
  units: number; value: string | null; cost: string | null; costState: AllocationState | null; reason: string | null;
  sourceType: StockSourceType; sourceChannel: string | null; sourceAccount: string | null; sourceRef: string | null;
  lines: MovementLine[] | null; reverses: string | null; opKey: string; requestHash: string;
  unitsAfter: number; valueAfter: string | null; stateAfter: CostState; note: string | null;
};
export type StockBalance = {
  productId: string; units: number; value: string | null; costState: CostState; revision: string; seq: number;
  cutoverAt: number; valuedSince: number | null;
  /** Havuzun son maliyet hareketinin olay zamanı (geç çıkış denetimi). */
  lastCostAt: number;
};
export type StockSource = {type: StockSourceType; channel?: string | null; account?: string | null; ref?: string | null};

export const poolOf = (b: Pick<StockBalance, "units" | "value" | "costState">): Pool =>
  ({units: BigInt(b.units), value: parseMoney(b.value), state: b.costState});
const costMoving = new Set<MovementKind>(["opening", "receipt", "return", "revalue", "cost-fix"]);

export class StockConflict extends Error {
  constructor(message = "Stok başka bir işlemde değişti. Güncel stok ve maliyeti kontrol edip yeniden onaylayın.") { super(message); }
}

type Touched = {before: StockBalance; pool: Pool; seq: number; lastCostAt: number; valuedSince: number | null; revision: string};

export class StockPlan {
  readonly movements: StockMovement[] = [];
  private readonly touched = new Map<string, Touched>();
  constructor(private readonly balances: Map<string, StockBalance>, readonly now: number, private readonly newId: () => string,
    readonly requestHash = "") {}

  private state(productId: string): Touched {
    let t = this.touched.get(productId);
    if (t) return t;
    const before = this.balances.get(productId);
    if (!before) throw new StockConflict("Fiziki ürünün stok bakiyesi bulunamadı. Paneli yenileyip tekrar deneyin.");
    t = {before, pool: poolOf(before), seq: before.seq, lastCostAt: before.lastCostAt, valuedSince: before.valuedSince, revision: before.revision};
    this.touched.set(productId, t);
    return t;
  }
  /** İşlem öncesi (veya bu plandaki son) havuz. */
  pool(productId: string): Pool { return this.state(productId).pool; }
  units(productId: string): number { return Number(this.state(productId).pool.units); }

  private push(productId: string, kind: MovementKind, next: Pool, fields: {
    units: number; value: bigint | null; cost?: bigint | null; costState?: AllocationState | null; reason?: string | null;
    source: StockSource; opKey: string; occurredAt?: number; lines?: MovementLine[] | null; reverses?: string | null; note?: string | null;
  }): StockMovement {
    const t = this.state(productId), occurredAt = fields.occurredAt ?? this.now;
    const wasKnown = t.pool.state === "known";
    t.pool = next; t.seq += 1;
    if (costMoving.has(kind) || (kind === "count" && fields.units > 0)) t.lastCostAt = Math.max(t.lastCostAt, occurredAt);
    if (next.state === "known" && (!wasKnown || next.units === BigInt(0))) t.valuedSince = this.now;
    if (next.state !== "known") t.valuedSince = null;
    const movement: StockMovement = {
      id: this.newId(), productId, seq: t.seq, kind, occurredAt, recordedAt: this.now,
      units: fields.units, value: fields.value === null ? null : moneyText(fields.value),
      cost: fields.cost === undefined || fields.cost === null ? null : moneyText(fields.cost), costState: fields.costState ?? null,
      reason: fields.reason ?? null, sourceType: fields.source.type, sourceChannel: fields.source.channel ?? null,
      sourceAccount: fields.source.account ?? null, sourceRef: fields.source.ref ?? null, lines: fields.lines ?? null,
      reverses: fields.reverses ?? null, opKey: fields.opKey, requestHash: this.requestHash,
      unitsAfter: Number(next.units), valueAfter: next.value === null ? null : moneyText(next.value), stateAfter: next.state,
      note: fields.note ?? null,
    };
    this.movements.push(movement);
    return movement;
  }

  /** Giriş: alım (toplam adet + toplam KDV hariç tutar) veya açılış. `value` null: girişin maliyeti bilinmiyor. */
  receipt(productId: string, units: number, value: bigint | null, source: StockSource, opKey: string,
    options: {kind?: "receipt" | "opening"; note?: string | null; occurredAt?: number} = {}) {
    const next = applyReceipt(this.pool(productId), BigInt(units), value);
    return this.push(productId, options.kind ?? "receipt", next, {units, value, source, opKey, note: options.note, occurredAt: options.occurredAt,
      reason: next.state === "known" ? null : next.state === "review" ? "review" : "unknown-cost"});
  }

  /**
   * Satış çıkışı. `lines`: aynı fiziki ürüne bağlı satırlar (sabit sıra); toplam maliyet bir kez hesaplanır ve satırlara
   * bölünür. Dönen `cost` null ise tahsis bekler (`reason`).
   */
  exit(productId: string, units: number, occurredAt: number, source: StockSource, opKey: string, lines?: {line: string; units: number}[]) {
    const t = this.state(productId);
    const late = occurredAt < t.lastCostAt;
    const result = applyExit(t.pool, BigInt(units), late);
    const split = lines?.length
      ? (result.cost === null ? lines.map(l => ({...l, cost: null})) : splitAmount(result.cost, lines.map(l => BigInt(l.units)))
        .map((cost, i) => ({...lines[i], cost: moneyText(cost)})))
      : null;
    const valueDelta = result.cost === null ? null : -result.cost;
    const movement = this.push(productId, "sale", result.pool, {units: -units, value: valueDelta, cost: result.cost,
      costState: result.state, reason: result.reason, source, opKey, occurredAt, lines: split});
    return {movement, cost: result.cost, state: result.state, reason: result.reason as PendingReason | null};
  }

  /** Sayım: hedef fiziki adede getirir. Azalış işlem anı ortalamasıyla stok farkına çıkar; artış değeri bilinmeden girer. */
  count(productId: string, target: number, source: StockSource, opKey: string) {
    const t = this.state(productId), diff = target - Number(t.pool.units);
    if (diff === 0) return null;
    if (diff > 0) {
      const next = applyReceipt(t.pool, BigInt(diff), null);
      return this.push(productId, "count", next, {units: diff, value: null, source, opKey,
        reason: next.state === "known" ? null : next.state === "review" ? "review" : "unknown-cost"});
    }
    const result = applyExit(t.pool, BigInt(-diff));
    return this.push(productId, "count", result.pool, {units: diff, value: result.cost === null ? null : -result.cost,
      cost: result.cost, costState: result.state, reason: result.reason, source, opKey});
  }

  /** Satılabilir fiziki dönüş: orijinal çıkış maliyetinin payıyla (bilinmiyorsa değer bilinmez) stoğa girer. */
  restore(productId: string, units: number, value: bigint | null, source: StockSource, opKey: string, reverses: string | null, note?: string | null) {
    const next = applyReceipt(this.pool(productId), BigInt(units), value);
    return this.push(productId, "return", next, {units, value, cost: value, source, opKey, reverses, note,
      reason: next.state === "known" ? null : next.state === "review" ? "review" : "unknown-cost"});
  }

  /** Stok kaybı: satılabilir stoğa dönmeyen ürünün orijinal maliyeti (havuza etkisi yok). */
  loss(productId: string, units: number, cost: bigint | null, source: StockSource, opKey: string, reverses: string | null, note?: string | null) {
    const pool = this.pool(productId);
    return this.push(productId, "loss", pool, {units: 0, value: BigInt(0), cost, costState: cost === null ? "pending" : "final",
      reason: cost === null ? "unknown-cost" : null, source, opKey, reverses, note: note ?? JSON.stringify({lostUnits: units})});
  }

  /** Değer mutabakatı: elde kalan adedin toplam değeri belgeyle belirlenir. */
  revalue(productId: string, value: bigint, source: StockSource, opKey: string, note: string, occurredAt?: number) {
    const before = this.pool(productId), next = applyRevalue(before, value);
    return this.push(productId, "revalue", next, {units: 0, value: before.value === null ? null : value - before.value,
      source, opKey, note, occurredAt, cost: value});
  }

  /** Bekleyen/inceleme tahsisinin belgeli kesinleştirilmesi (havuza etkisi yok; havuz ayrıca mutabakatla belirlenir). */
  costFix(productId: string, exit: string, cost: bigint, source: StockSource, opKey: string, note: string) {
    return this.push(productId, "cost-fix", this.pool(productId), {units: 0, value: BigInt(0), cost, costState: "final", source, opKey,
      reverses: exit, note});
  }

  /** Planın bakiye yazmaları: beklenen (eski) revizyon ve yeni durum. */
  writes(newRevision: () => string) {
    return [...this.touched.values()].filter(t => t.seq !== t.before.seq).map(t => ({
      expected: t.before.revision,
      next: {productId: t.before.productId, units: Number(t.pool.units), value: t.pool.value === null ? null : moneyText(t.pool.value),
        costState: t.pool.state, revision: newRevision(), seq: t.seq, cutoverAt: t.before.cutoverAt, valuedSince: t.valuedSince,
        lastCostAt: t.lastCostAt} satisfies StockBalance,
    }));
  }
}

/** Yeni fiziki kart için boş bakiye (açılış hareketi plan içinde yazılır). */
export const newBalance = (productId: string, now: number, revision: string): StockBalance =>
  ({productId, units: 0, value: "0", costState: "known", revision, seq: 0, cutoverAt: now, valuedSince: now, lastCostAt: 0});
