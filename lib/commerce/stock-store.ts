/**
 * Fiziki stok defterinin D1 yazıcısı (#112). Bütün stok yazmaları (alım, satış, sayım, Excel, iptal/dönüş, pazaryeri
 * tüketimi, değer mutabakatı) buradan geçer: bakiye, hareket defteri, satış tahsisi ve ilgili yerel satış/iptal kaydı tek
 * native D1 batch'inde (tek SQLite işlemi) sonuçlanır.
 *
 * Koşul: batch'in ilk ifadesi `stock_write_guard` koruma satırını yazar. Beklenen bütün bakiye revizyonları (ve çağıranın
 * ek koşulları, örn. mağaza aktarım revizyonu) tutmuyorsa CHECK ihlali bütün batch'i geri alır; sıfır satır güncelleyen bir
 * ifade sessizce geçmez. D1 batch'i tek işlem olduğundan koşul batch boyunca geçerlidir. Son ifade koruma satırını siler.
 */
import { sql, type SQL } from "drizzle-orm";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import { getD1 } from "@/db";
import { averageCost, parseMoney } from "./stock-ledger";
import { StockConflict, type StockBalance, type StockMovement, type StockPlan } from "./stock-plan";
import { stockSummary, type StockSummary } from "./stock-view";

const dialect = new SQLiteAsyncDialect();
export type Statement = ReturnType<ReturnType<typeof getD1>["prepare"]>;
export const statement = (query: SQL): Statement => {
  const {sql: text, params} = dialect.sqlToQuery(query);
  return getD1().prepare(text).bind(...params);
};
/** Drizzle sorgu kurucusunu (insert/update/delete) native D1 ifadesine çevirir. */
export const builderStatement = (builder: {toSQL(): {sql: string; params: unknown[]}}): Statement => {
  const {sql: text, params} = builder.toSQL();
  return getD1().prepare(text).bind(...params);
};

/** Aynı işlemin ikinci kez yazılması (op_key) — çağıran önceki sonucu döndürür. */
export class StockReplay extends Error {}

const legacyOpening = (owner: string, ids?: string[]) => sql`
  INSERT INTO stock_balances (owner,product_id,units,value_minor,cost_state,revision,seq,cutover_at,valued_since)
  WITH direct_usage AS (
    SELECT COALESCE(json_extract(line.value,'$.physicalProductId'),
      CASE WHEN sale.source_channel='manual' THEN json_extract(line.value,'$.productId') END) AS product_id,
      SUM(json_extract(line.value,'$.units')) AS units
    FROM direct_sales AS sale, json_each(sale.lines) AS line
    WHERE sale.owner=${owner} AND NOT EXISTS (SELECT 1 FROM direct_sale_cancellations AS c
      WHERE c.owner=sale.owner AND c.sale_id=sale.id AND c.restock=1)
    GROUP BY 1
  ), shop_usage AS (
    SELECT product_id, SUM(units) AS units FROM shop_stock_sales WHERE owner=${owner} GROUP BY 1
  ), legacy AS (
    SELECT p.owner, p.id, p.cost_minor, p.received_units-COALESCE(d.units,0)-COALESCE(s.units,0) AS units,
      lower(hex(randomblob(16))) AS h, ${Date.now()} AS now
    FROM direct_products AS p
    LEFT JOIN direct_usage AS d ON d.product_id=p.id
    LEFT JOIN shop_usage AS s ON s.product_id=p.id
    WHERE p.owner=${owner} ${ids ? sql`AND p.id IN (${sql.join(ids.map(id => sql`${id}`), sql`,`)})` : sql``}
      AND NOT EXISTS (SELECT 1 FROM stock_balances AS b WHERE b.owner=p.owner AND b.product_id=p.id)
  )
  SELECT owner, id, units,
    CASE WHEN units=0 THEN '0' WHEN units>0 AND cost_minor IS NOT NULL THEN CAST(units*cost_minor AS TEXT) END,
    CASE WHEN units=0 OR (units>0 AND cost_minor IS NOT NULL) THEN 'known' ELSE 'unknown' END,
    substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12),
    1, now, CASE WHEN units=0 OR (units>0 AND cost_minor IS NOT NULL) THEN now END
  FROM legacy WHERE true
  ON CONFLICT DO NOTHING`;
const legacyOpeningMovements = (owner: string) => sql`
  INSERT INTO stock_movements (owner,id,product_id,seq,kind,occurred_at,recorded_at,units,value_minor,cost_minor,cost_state,reason,
    source_type,source_channel,source_account,source_ref,lines,reverses,op_key,request_hash,units_after,value_after,state_after,note)
  SELECT b.owner, substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12), b.product_id, 1,
    'opening', b.cutover_at, b.cutover_at, b.units, b.value_minor, NULL, NULL,
    CASE WHEN b.cost_state='unknown' THEN CASE WHEN b.units<0 THEN 'shortage' ELSE 'unknown-cost' END END,
    'migration', NULL, NULL, NULL, NULL, NULL, 'opening:'||b.product_id, '', b.units, b.value_minor, b.cost_state,
    json_object('legacy',1,'receivedUnits',p.received_units,'unitCost',p.cost_minor)
  FROM (SELECT *, lower(hex(randomblob(16))) AS h FROM stock_balances WHERE owner=${owner} AND seq=1) AS b
  JOIN direct_products AS p ON p.owner=b.owner AND p.id=b.product_id
  WHERE NOT EXISTS (SELECT 1 FROM stock_movements AS m WHERE m.owner=b.owner AND m.product_id=b.product_id)
  ON CONFLICT DO NOTHING`;

/**
 * Bakiyesi olmayan fiziki kartlara açılış (geçişten sonra eski sürümün açtığı kart, geri dönüş sonrası kart). Eski hesapla
 * mutabık; kart başına tek bakiye ve tek açılış. Tekrar çalıştırılabilir.
 */
export async function ensureBalances(owner: string) {
  const d1 = getD1();
  const missing = await statement(sql`SELECT 1 AS m FROM direct_products AS p WHERE p.owner=${owner}
    AND NOT EXISTS (SELECT 1 FROM stock_balances AS b WHERE b.owner=p.owner AND b.product_id=p.id) LIMIT 1`).first();
  if (!missing) return;
  await d1.batch([statement(legacyOpening(owner)), statement(legacyOpeningMovements(owner))]);
}

type BalanceRow = {productId: string; units: number; value: string | null; costState: StockBalance["costState"]; revision: string;
  seq: number; cutoverAt: number; valuedSince: number | null; lastCostAt: number | null};
const balanceQuery = (owner: string, ids?: string[]) => sql`
  SELECT b.product_id AS productId, b.units, b.value_minor AS value, b.cost_state AS costState, b.revision, b.seq,
    b.cutover_at AS cutoverAt, b.valued_since AS valuedSince,
    (SELECT MAX(m.occurred_at) FROM stock_movements AS m WHERE m.owner=b.owner AND m.product_id=b.product_id
      AND (m.kind IN ('opening','receipt','return','revalue') OR (m.kind='count' AND m.units>0))) AS lastCostAt
  FROM stock_balances AS b WHERE b.owner=${owner}
  ${ids ? sql`AND b.product_id IN (${sql.join(ids.map(id => sql`${id}`), sql`,`)})` : sql``}`;

export async function readBalances(owner: string, ids?: string[]): Promise<Map<string, StockBalance>> {
  if (ids && !ids.length) return new Map();
  await ensureBalances(owner);
  const {results} = await statement(balanceQuery(owner, ids)).all<BalanceRow>();
  return new Map(results.map(r => [r.productId, {...r, lastCostAt: r.lastCostAt ?? 0}]));
}

/** Koruma ifadesi: bütün koşullar doğruysa 1 yazar, değilse CHECK ihlaliyle batch'i geri alır. */
const guard = (conditions: SQL[]) => sql`INSERT INTO stock_write_guard (ok) SELECT CASE WHEN ${conditions.length
  ? sql.join(conditions.map(c => sql`(${c})`), sql` AND `) : sql`1`} THEN 1 ELSE 0 END`;

const insertMovement = (owner: string, m: StockMovement) => sql`
  INSERT INTO stock_movements (owner,id,product_id,seq,kind,occurred_at,recorded_at,units,value_minor,cost_minor,cost_state,reason,
    source_type,source_channel,source_account,source_ref,lines,reverses,op_key,request_hash,units_after,value_after,state_after,note)
  VALUES (${owner},${m.id},${m.productId},${m.seq},${m.kind},${m.occurredAt},${m.recordedAt},${m.units},${m.value},${m.cost},
    ${m.costState},${m.reason},${m.sourceType},${m.sourceChannel},${m.sourceAccount},${m.sourceRef},
    ${m.lines ? JSON.stringify(m.lines) : null},${m.reverses},${m.opKey},${m.requestHash},${m.unitsAfter},${m.valueAfter},
    ${m.stateAfter},${m.note})`;

/** Eski sürüme geri dönüşte okunacak birim maliyet: bilinen havuzun ortalaması (yoksa NULL). */
const legacyUnitCost = (b: StockBalance) => {
  const average = averageCost({units: BigInt(b.units), value: parseMoney(b.value), state: b.costState});
  return average === null || average > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(average);
};

export type CommitOptions = {
  /** Ek koşullar (hepsi doğru olmalı), örn. mağaza aktarım revizyonu. */
  conditions?: SQL[];
  /** Bakiye/hareket yazımından önce ve sonra aynı işlemde çalışacak ifadeler (satış, iptal, mağaza aktarımı…). */
  before?: Statement[]; after?: Statement[];
  /** Yeni kartların bakiyesi (INSERT); diğerleri UPDATE edilir. */
  inserted?: Set<string>;
};

/**
 * Planı tek batch'te yazar. Bakiye revizyonu tutmazsa `StockConflict`; aynı işlem anahtarı daha önce yazılmışsa `StockReplay`.
 * Dönen değer `before`/`after` ifadelerinin sonuçlarıdır (çağıran RETURNING okuyabilir).
 */
export async function commitStock(owner: string, plan: StockPlan, options: CommitOptions = {}) {
  const writes = plan.writes(() => crypto.randomUUID());
  const conditions = [...(options.conditions ?? []), ...writes.filter(w => !options.inserted?.has(w.next.productId)).map(w =>
    sql`EXISTS (SELECT 1 FROM stock_balances WHERE owner=${owner} AND product_id=${w.next.productId} AND revision=${w.expected})`)];
  const balances = writes.flatMap(w => {
    const b = w.next;
    const write = options.inserted?.has(b.productId)
      ? sql`INSERT INTO stock_balances (owner,product_id,units,value_minor,cost_state,revision,seq,cutover_at,valued_since)
          VALUES (${owner},${b.productId},${b.units},${b.value},${b.costState},${b.revision},${b.seq},${b.cutoverAt},${b.valuedSince})`
      : sql`UPDATE stock_balances SET units=${b.units},value_minor=${b.value},cost_state=${b.costState},revision=${b.revision},
          seq=${b.seq},valued_since=${b.valuedSince} WHERE owner=${owner} AND product_id=${b.productId} AND revision=${w.expected}`;
    return [statement(write),
      statement(sql`UPDATE direct_products SET cost_minor=${legacyUnitCost(b)} WHERE owner=${owner} AND id=${b.productId}`)];
  });
  const before = options.before ?? [], after = options.after ?? [];
  const batch = [statement(guard(conditions)), ...before, ...balances,
    ...plan.movements.map(m => statement(insertMovement(owner, m))), ...after, statement(sql`DELETE FROM stock_write_guard`)];
  try {
    const results = await getD1().batch(batch);
    return {before: results.slice(1, 1 + before.length), after: results.slice(batch.length - 1 - after.length, batch.length - 1), writes};
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    if (/stock_write_guard_ok|CHECK constraint/i.test(message)) throw new StockConflict();
    if (/UNIQUE constraint failed: stock_movements\.owner, stock_movements\.op_key/i.test(message)) throw new StockReplay(message);
    throw e;
  }
}

export type MovementRow = Omit<StockMovement, "lines"> & {lines: string | null};
const movementColumns = sql`id, product_id AS productId, seq, kind, occurred_at AS occurredAt, recorded_at AS recordedAt, units,
  value_minor AS value, cost_minor AS cost, cost_state AS costState, reason, source_type AS sourceType, source_channel AS sourceChannel,
  source_account AS sourceAccount, source_ref AS sourceRef, lines, reverses, op_key AS opKey, request_hash AS requestHash,
  units_after AS unitsAfter, value_after AS valueAfter, state_after AS stateAfter, note`;
export const parseMovement = (r: MovementRow): StockMovement => ({...r, lines: r.lines ? JSON.parse(r.lines) : null});

/** Satış tahsisi, dönüş, kayıp ve düzeltme hareketleri (rapor ve sipariş görünümü için). */
export const allocationMovementsQuery = (owner: string) => sql`SELECT ${movementColumns} FROM stock_movements
  WHERE owner=${owner} AND (kind IN ('sale','return','loss','cost-fix') OR (kind='count' AND units<0))`;

export async function readMovementsBy(owner: string, where: SQL): Promise<StockMovement[]> {
  const {results} = await statement(sql`SELECT ${movementColumns} FROM stock_movements WHERE owner=${owner} AND ${where}`).all<MovementRow>();
  return results.map(parseMovement);
}

/** Kartın hareketleri, yeniden eskiye sayfalı (`before`: önceki sayfanın son `seq` değeri). */
export async function readProductMovements(owner: string, productId: string, before: number | null, limit = 25) {
  const {results} = await statement(sql`SELECT ${movementColumns} FROM stock_movements WHERE owner=${owner} AND product_id=${productId}
    ${before === null ? sql`` : sql`AND seq<${before}`} ORDER BY seq DESC LIMIT ${limit + 1}`).all<MovementRow>();
  const items = results.slice(0, limit).map(parseMovement);
  return {items, next: results.length > limit ? items.at(-1)!.seq : null};
}

export async function readStockSummary(owner: string, skus: Map<string, string>): Promise<StockSummary> {
  const [rows, cutovers] = await getD1().batch([statement(allocationMovementsQuery(owner)),
    statement(sql`SELECT product_id AS productId, cutover_at AS cutoverAt FROM stock_balances WHERE owner=${owner}`)]);
  return stockSummary((rows.results as MovementRow[]).map(parseMovement), skus,
    Object.fromEntries((cutovers.results as {productId: string; cutoverAt: number}[]).map(r => [r.productId, r.cutoverAt])));
}
