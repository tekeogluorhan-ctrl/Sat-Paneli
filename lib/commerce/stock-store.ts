/**
 * Fiziki stok defterinin D1 yazıcısı (#112). Bütün stok yazmaları (alım, satış, sayım, Excel, iptal/dönüş, pazaryeri
 * tüketimi, değer mutabakatı) buradan geçer: bakiye, hareket defteri, satış tahsisi ve ilgili yerel satış/iptal kaydı tek
 * native D1 batch'inde (tek SQLite işlemi) sonuçlanır.
 *
 * Koşul: batch'in ilk ifadesi `stock_write_guard` koruma satırını yazar. Beklenen bütün bakiye revizyonları (ve çağıranın
 * ek koşulları, örn. mağaza aktarım revizyonu) tutmuyorsa CHECK ihlali bütün batch'i geri alır; sıfır satır güncelleyen bir
 * ifade sessizce geçmez. D1 batch'i tek işlem olduğundan koşul batch boyunca geçerlidir. Son ifade koruma satırını siler.
 */
import { ledgerMaintenanceAllowed } from "./ledger-scope";
import { env } from "cloudflare:workers";
import { sql, type SQL } from "drizzle-orm";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import { getD1 } from "@/db";
import { PanelError } from "./provider-http";
import { averageCost, parseMoney } from "./stock-ledger";
import { StockConflict, StockPlan, type StockBalance, type StockMovement } from "./stock-plan";
import { stockSummary, type StockSummary } from "./stock-view";

const dialect = new SQLiteAsyncDialect();
export type Statement = ReturnType<ReturnType<typeof getD1>["prepare"]>;
/**
 * D1 sorgu başına en çok 100 bağlı parametre kabul eder (https://developers.cloudflare.com/d1/platform/limits/). Yerel SQLite
 * bu sınırı uygulamadığından sınır burada da denetlenir: aşan sorgu yerelde de canlıdaki gibi hata verir (#112 inceleme 4899978391).
 */
export const D1_MAX_BINDS = 100;
const prepare = (text: string, params: unknown[]) => {
  if (params.length > D1_MAX_BINDS) throw new Error(`D1 bağlı parametre sınırı aşıldı: ${params.length} > ${D1_MAX_BINDS}`);
  return getD1().prepare(text).bind(...params);
};
export const statement = (query: SQL): Statement => {
  const {sql: text, params} = dialect.sqlToQuery(query);
  return prepare(text, params);
};
const bindCount = (query: SQL) => dialect.sqlToQuery(query).params.length;
/** Drizzle sorgu kurucusunu (insert/update/delete) native D1 ifadesine çevirir. */
export const builderStatement = (builder: {toSQL(): {sql: string; params: unknown[]}}): Statement => {
  const {sql: text, params} = builder.toSQL();
  return prepare(text, params);
};

/** Aynı işlemin ikinci kez yazılması (op_key) — çağıran önceki sonucu döndürür. */
export class StockReplay extends Error {}

const legacyOpening = (owner: string) => sql`
  INSERT INTO stock_balances (owner,product_id,units,value_minor,cost_state,revision,seq,cutover_at,valued_since,
    received_mark,direct_mark,cancel_mark)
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
    SELECT p.owner, p.id, p.cost_minor, p.received_units AS received, p.received_units-COALESCE(d.units,0)-COALESCE(s.units,0) AS units,
      lower(hex(randomblob(16))) AS h, ${Date.now()} AS now,
      (SELECT COALESCE(MAX(rowid),0) FROM direct_sales) AS direct_mark, (SELECT COALESCE(MAX(rowid),0) FROM direct_sale_cancellations) AS cancel_mark
    FROM direct_products AS p
    LEFT JOIN direct_usage AS d ON d.product_id=p.id
    LEFT JOIN shop_usage AS s ON s.product_id=p.id
    WHERE p.owner=${owner}
      AND NOT EXISTS (SELECT 1 FROM stock_balances AS b WHERE b.owner=p.owner AND b.product_id=p.id)
  )
  SELECT owner, id, units,
    CASE WHEN units=0 THEN '0' WHEN units>0 AND cost_minor IS NOT NULL THEN CAST(units*cost_minor AS TEXT) END,
    CASE WHEN units=0 OR (units>0 AND cost_minor IS NOT NULL) THEN 'known' ELSE 'unknown' END,
    substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12),
    1, now, CASE WHEN units=0 OR (units>0 AND cost_minor IS NOT NULL) THEN now END, received, direct_mark, cancel_mark
  FROM legacy WHERE true
  ON CONFLICT DO NOTHING`;
/** Açılacak kartların pazaryeri tüketimi deftere aktarılmış sayılır (açılış bu adedi içerir); bakiyeli kartın satırına dokunulmaz. */
const legacyOpeningShop = (owner: string) => sql`UPDATE shop_stock_sales SET ledger_units=units
  WHERE owner=${owner} AND ledger_units IS NULL
    AND NOT EXISTS (SELECT 1 FROM stock_balances AS b WHERE b.owner=shop_stock_sales.owner AND b.product_id=shop_stock_sales.product_id)`;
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
  // #127: salt okunur üyenin okumasında bakım yazmaz (bkz. ledger-scope).
  if (!ledgerMaintenanceAllowed()) return;
  const d1 = getD1();
  const missing = await statement(sql`SELECT 1 AS m FROM direct_products AS p WHERE p.owner=${owner}
    AND NOT EXISTS (SELECT 1 FROM stock_balances AS b WHERE b.owner=p.owner AND b.product_id=p.id) LIMIT 1`).first();
  if (missing) await d1.batch([statement(legacyOpeningShop(owner)), statement(legacyOpening(owner)), statement(legacyOpeningMovements(owner))]);
  await reconcileLegacy(owner);
}

/**
 * #127 inceleme 7860387049: salt okunur okumada stok defteri durumu (D1'e yazmaz).
 * - `opening`: bakiyesi henüz açılmamış kartların, bakım açılışıyla (`legacyOpening`) aynı formülle hesaplanan güncel adet,
 *   değer ve maliyet durumu. Okuma bunu gösterir; satın alma önizlemesi bununla hesaplanır.
 * - `pending`: bakiyesi açılmış ama eski sürüm yazımı (alım/sayım farkı, satış, iptal, pazaryeri düşümü) henüz deftere
 *   aktarılmamış kartlar (`reconcileOnce` ile aynı koşullar). Bunların defter adedi eskidir; yazmadan doğru hesaplanamaz,
 *   bu yüzden okuma "doğrulanmayı bekliyor" durumunu gösterir.
 */
export type LedgerPreview = {opening: Map<string, {units: number; value: string | null; costState: StockBalance["costState"]}>; pending: Set<string>};
const lineProduct = sql`COALESCE(json_extract(line.value,'$.physicalProductId'), CASE WHEN sale.source_channel='manual' THEN json_extract(line.value,'$.productId') END)`;
/**
 * #127 inceleme 7860849337: önizleme iki sorgu ifadesidir; okuyan taraf bunları adet/bakiye sorgularıyla aynı D1 batch'ine
 * koyar. Batch tek işlem olarak çalışır: adet ve bekleme durumu aynı veritabanı görünümünden gelir, arada tamamlanan bakım
 * "eski adet + temiz durum" birleşimi üretemez.
 */
export function ledgerPreviewStatements(owner: string): [Statement, Statement] {
  return [
    statement(sql`
      WITH direct_usage AS (
        SELECT ${lineProduct} AS product_id, SUM(json_extract(line.value,'$.units')) AS units
        FROM direct_sales AS sale, json_each(sale.lines) AS line
        WHERE sale.owner=${owner} AND NOT EXISTS (SELECT 1 FROM direct_sale_cancellations AS c
          WHERE c.owner=sale.owner AND c.sale_id=sale.id AND c.restock=1)
        GROUP BY 1
      ), shop_usage AS (SELECT product_id, SUM(units) AS units FROM shop_stock_sales WHERE owner=${owner} GROUP BY 1),
      legacy AS (
        SELECT p.id, p.cost_minor, p.received_units-COALESCE(d.units,0)-COALESCE(s.units,0) AS units
        FROM direct_products AS p LEFT JOIN direct_usage AS d ON d.product_id=p.id LEFT JOIN shop_usage AS s ON s.product_id=p.id
        WHERE p.owner=${owner} AND NOT EXISTS (SELECT 1 FROM stock_balances AS b WHERE b.owner=p.owner AND b.product_id=p.id)
      )
      SELECT id, units, CASE WHEN units=0 THEN '0' WHEN units>0 AND cost_minor IS NOT NULL THEN CAST(units*cost_minor AS TEXT) END AS value,
        CASE WHEN units=0 OR (units>0 AND cost_minor IS NOT NULL) THEN 'known' ELSE 'unknown' END AS costState FROM legacy`),
    statement(sql`
      SELECT b.product_id AS id FROM stock_balances AS b JOIN direct_products AS p ON p.owner=b.owner AND p.id=b.product_id
      WHERE b.owner=${owner} AND (p.received_units<>b.received_mark
        OR EXISTS (SELECT 1 FROM shop_stock_sales AS s WHERE s.owner=b.owner AND s.product_id=b.product_id AND s.units>COALESCE(s.ledger_units,0))
        OR EXISTS (SELECT 1 FROM direct_sales AS sale, json_each(sale.lines) AS line WHERE sale.owner=b.owner AND sale.rowid>b.direct_mark
          AND ${lineProduct}=b.product_id AND NOT EXISTS (SELECT 1 FROM stock_movements AS m WHERE m.owner=b.owner AND m.product_id=b.product_id
            AND m.kind='sale' AND m.source_type='direct-sale' AND m.source_ref=sale.id))
        OR EXISTS (SELECT 1 FROM direct_sale_cancellations AS c JOIN direct_sales AS sale ON sale.owner=c.owner AND sale.id=c.sale_id,
            json_each(sale.lines) AS line WHERE c.owner=b.owner AND c.rowid>b.cancel_mark AND ${lineProduct}=b.product_id
          AND NOT EXISTS (SELECT 1 FROM stock_movements AS m WHERE m.owner=b.owner AND m.product_id=b.product_id
            AND m.source_type='cancel' AND m.source_ref=c.sale_id)))`),
  ];
}
export function parseLedgerPreview(openRes: D1Result, pendingRes: D1Result): LedgerPreview {
  return {opening: new Map((openRes.results as {id: string; units: number; value: string | null; costState: StockBalance["costState"]}[])
    .map(r => [r.id, {units: r.units, value: r.value, costState: r.costState}])),
    pending: new Set((pendingRes.results as {id: string}[]).map(r => r.id))};
}
export async function ledgerPreview(owner: string): Promise<LedgerPreview> {
  const [openRes, pendingRes] = await getD1().batch(ledgerPreviewStatements(owner));
  return parseLedgerPreview(openRes, pendingRes);
}

type BalanceRow = {productId: string; units: number; value: string | null; costState: StockBalance["costState"]; revision: string;
  seq: number; cutoverAt: number; valuedSince: number | null; lastCostAt: number | null};
const balanceQuery = (owner: string) => sql`
  SELECT b.product_id AS productId, b.units, b.value_minor AS value, b.cost_state AS costState, b.revision, b.seq,
    b.cutover_at AS cutoverAt, b.valued_since AS valuedSince,
    (SELECT MAX(m.occurred_at) FROM stock_movements AS m WHERE m.owner=b.owner AND m.product_id=b.product_id
      AND (m.kind IN ('opening','receipt','return','revalue') OR (m.kind='count' AND m.units>0))) AS lastCostAt
  FROM stock_balances AS b WHERE b.owner=${owner}`;

export async function readBalances(owner: string, ids?: string[]): Promise<Map<string, StockBalance>> {
  if (ids && !ids.length) return new Map();
  await ensureBalances(owner);
  // Kimlik listesi sorguya bağlanmaz (100 parametre sınırı); sahibin bakiyeleri okunur ve süzülür.
  const all = await readBalancesRaw(owner);
  return ids ? new Map(ids.filter(id => all.has(id)).map(id => [id, all.get(id)!])) : all;
}

/** Koruma ifadesi: bütün koşullar doğruysa 1 yazar, değilse CHECK ihlaliyle batch'i geri alır. */
const guard = (conditions: SQL[]) => sql`INSERT INTO stock_write_guard (ok) SELECT CASE WHEN ${conditions.length
  ? sql.join(conditions.map(c => sql`(${c})`), sql` AND `) : sql`1`} THEN 1 ELSE 0 END`;
/**
 * Koşulları sorgu başına parametre sınırına göre birden çok koruma ifadesine böler (inceleme 4899978391). Hepsi aynı batch'te
 * (aynı işlemde) çalışır; biri tutmazsa bütün batch geri alınır. Sıra ve anlam tek ifadeyle aynıdır.
 */
const guards = (conditions: SQL[]): Statement[] => {
  const chunks: SQL[][] = [[]];
  let binds = 0;
  for (const c of conditions) {
    const n = bindCount(c);
    if (n > D1_MAX_BINDS) throw new Error(`Tek stok koşulu parametre sınırını aşıyor: ${n}`);
    if (binds + n > D1_MAX_BINDS && chunks.at(-1)!.length) { chunks.push([]); binds = 0; }
    chunks.at(-1)!.push(c);
    binds += n;
  }
  return chunks.map(c => statement(guard(c)));
};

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

/**
 * Stok dışı koşullu yazma (#114, satın alma taslağı): koşullar tutmazsa bütün batch geri alınır (`StockConflict`).
 * Koşullar parametre sınırına göre bölünür; dönen değer yazma ifadelerinin sonuçlarıdır.
 */
export async function guardedBatch(conditions: SQL[], statements: Statement[]) {
  const pre = guards(conditions);
  try {
    const results = await getD1().batch([...pre, ...statements, statement(sql`DELETE FROM stock_write_guard`)]);
    return results.slice(pre.length, pre.length + statements.length);
  } catch (e) {
    if (/stock_write_guard_ok|CHECK constraint/i.test(String((e as Error)?.message ?? e))) throw new StockConflict();
    throw e;
  }
}

export type CommitOptions = {
  /** Ek koşullar (hepsi doğru olmalı), örn. mağaza aktarım revizyonu. */
  conditions?: SQL[];
  /** Bakiye/hareket yazımından önce ve sonra aynı işlemde çalışacak ifadeler (satış, iptal, mağaza aktarımı…). */
  before?: Statement[]; after?: Statement[];
  /** Yeni kartların bakiyesi (INSERT); diğerleri UPDATE edilir. */
  inserted?: Set<string>;
  /** Bu yazmanın `direct_products.received_units` değişimi (ürün → fark): kesim işareti aynı işlemde ilerler. */
  receivedDelta?: Map<string, number>;
  /** Hareketler yazıldıktan sonra doğrulanan değişmezler (örn. dönüş + kayıp tahsis adedini aşmaz); bozulursa batch geri alınır. */
  postConditions?: SQL[];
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
    const received = options.receivedDelta?.get(b.productId) ?? 0;
    const write = options.inserted?.has(b.productId)
      ? sql`INSERT INTO stock_balances (owner,product_id,units,value_minor,cost_state,revision,seq,cutover_at,valued_since,received_mark,direct_mark,cancel_mark)
          VALUES (${owner},${b.productId},${b.units},${b.value},${b.costState},${b.revision},${b.seq},${b.cutoverAt},${b.valuedSince},${received},
            (SELECT COALESCE(MAX(rowid),0) FROM direct_sales),(SELECT COALESCE(MAX(rowid),0) FROM direct_sale_cancellations))`
      : sql`UPDATE stock_balances SET units=${b.units},value_minor=${b.value},cost_state=${b.costState},revision=${b.revision},
          seq=${b.seq},valued_since=${b.valuedSince},received_mark=received_mark+${received}
          WHERE owner=${owner} AND product_id=${b.productId} AND revision=${w.expected}`;
    return [statement(write),
      statement(sql`UPDATE direct_products SET cost_minor=${legacyUnitCost(b)} WHERE owner=${owner} AND id=${b.productId}`)];
  });
  const before = options.before ?? [], after = options.after ?? [];
  const post = options.postConditions?.length ? guards(options.postConditions) : [];
  const pre = guards(conditions);
  const batch = [...pre, ...before, ...balances,
    ...plan.movements.map(m => statement(insertMovement(owner, m))), ...post, ...after, statement(sql`DELETE FROM stock_write_guard`)];
  try {
    const results = await getD1().batch(batch);
    return {before: results.slice(pre.length, pre.length + before.length), after: results.slice(batch.length - 1 - after.length, batch.length - 1), writes};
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

/**
 * Yalnız yerel test ortamı (`PANEL_TEST_HOOKS`): istek, okumadan sonra ve yazmadan önce bekletilir. Üretimde bağlama yoktur;
 * fonksiyon hemen döner. Testte `qa_pause` tablosundaki `armed` kaydını ilk alan istek `released` olana kadar bekler.
 */
export async function testPause(point: string) {
  if (!(env as unknown as {PANEL_TEST_HOOKS?: string}).PANEL_TEST_HOOKS) return;
  const d1 = getD1();
  try {
    const held = await d1.prepare("UPDATE qa_pause SET state='held' WHERE point=? AND state='armed' RETURNING point").bind(point).first();
    if (!held) return;
    for (let i = 0; i < 500; i++) {
      const row = await d1.prepare("SELECT state FROM qa_pause WHERE point=?").bind(point).first<{state: string}>();
      if (row?.state !== "held") return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  } catch { /* test tablosu yoksa beklenmez */ }
}

type LegacySale = {rid: number; id: string; sourceChannel: string; sourceAccount: string; at: number; lines: string};
type LegacyCancel = {rid: number; saleId: string; restock: number};
type MarkRow = {productId: string; directMark: number; cancelMark: number};
type SaleLine = {productId: string; physicalProductId?: string; units: number; unitCost?: number | null};
const saleProduct = (sale: {sourceChannel: string}, line: SaleLine) => line.physicalProductId ?? (sale.sourceChannel === "manual" ? line.productId : undefined);

/** Bir aktarım geçişinde işlenen en çok kayıt (tür başına). Sorgu ve batch boyutu sınırlı kalır; kalan kayıtlar sonraki geçişte. */
export const LEGACY_PASS = 25;
const LEGACY_MAX_PASSES = 400;

/**
 * Eski sürüm yazımlarının deftere aktarımı (#112 inceleme 4899727151). Migration ile yeni kod yayını arasında veya geri
 * dönüşten sonra eski sürümün yaptığı yazmalar bakiyeyi değiştirmez; kesim işaretleri bu yazmaları bulur ve tek yazıcıyla
 * deftere aktarır. Sonuçta eski hesap (alınan − satış − pazaryeri tüketimi) ile defter adedi mutabıktır.
 * - Satış: bakiyenin `direct_mark`ından sonra yazılmış, çıkış hareketi olmayan doğrudan satış → tahsisli çıkış (aynı op_key).
 * - İptal: `cancel_mark`tan sonra yazılmış, iptal hareketi olmayan iptal → stoğa dönüşte orijinal maliyetle dönüş, değilse kayıp.
 * - Pazaryeri: `units` > `ledger_units` → yalnız fark çıkış (aynı op_key biçimi), sonra `ledger_units` = `units`.
 * - Alım/sayım: `received_units` ≠ `received_mark` → artış değeri bilinmeyen giriş (havuz mutabakat bekler), azalış sayım farkı.
 *
 * Eşzamanlılık (inceleme 4899978386): kaynak kayıtlar, işaretler ve beklenen bakiye revizyonları tek batch'te (aynı veritabanı
 * görünümünde) okunur. Yazma batch'i bakiye revizyonlarını, `received_mark`/`received_units` çiftini, pazaryeri `ledger_units`
 * tabanını ve satış/iptal işaretlerinin parmak izini doğrular; başka bir istek aynı farkı işlediyse batch geri alınır ve
 * güncel görünümle yeniden denenir (ikinci giriş, ara 20 veya yapay sayım farkı oluşmaz).
 *
 * Sınır (inceleme 4899978391): her geçiş tür başına en çok `LEGACY_PASS` kaydı rowid/kimlik sırasıyla işler; okuma sorguları
 * kimlik listesi bağlamaz (alt sorgu), koruma koşulları parametre sınırına göre bölünür. İşaretler yalnız işlenen kayıtlara kadar
 * ve bakiye/hareketlerle aynı batch'te ilerler. Geçişler kayıt kalmayana kadar sürer.
 */
export async function reconcileLegacy(owner: string) {
  for (let pass = 0, conflicts = 0; pass < LEGACY_MAX_PASSES; pass++) {
    try {
      if (!await reconcileOnce(owner)) return;
      conflicts = 0;
    } catch (e) {
      if (!(e instanceof StockConflict || e instanceof StockReplay)) throw e;
      if (++conflicts >= 3) break;
    }
  }
  // İnceleme 4899834667: aktarım tamamlanamadıysa eski defter güncel kabul edilmez. Panel okuması ve mağaza stok eşitlemesi
  // (quantities → ensureBalances) hata alır; mağazaya adet yazılmaz, panel eski bakiyeyi göstermez.
  throw new PanelError("Fiziki stok defteri eski sürüm kayıtlarıyla eşitlenemedi. Biraz sonra yeniden deneyin.", 503);
}

type MarkFingerprint = {n: number; direct: number; cancel: number};
const markFingerprint = (owner: string) => sql`SELECT COUNT(*) AS n, COALESCE(SUM(direct_mark),0) AS direct,
  COALESCE(SUM(cancel_mark),0) AS cancel FROM stock_balances WHERE owner=${owner}`;

async function reconcileOnce(owner: string): Promise<boolean> {
  const d1 = getD1();
  // Bu geçişin dilimleri: kimlik listesi bağlanmaz, aynı alt sorgular hem kayıtları hem ilgili hareketleri seçer.
  const saleChunk = sql`SELECT rowid FROM direct_sales WHERE owner=${owner}
    AND rowid>(SELECT COALESCE(MIN(direct_mark),0) FROM stock_balances WHERE owner=${owner}) ORDER BY rowid LIMIT ${LEGACY_PASS}`;
  const cancelChunk = sql`SELECT rowid FROM direct_sale_cancellations WHERE owner=${owner}
    AND rowid>(SELECT COALESCE(MIN(cancel_mark),0) FROM stock_balances WHERE owner=${owner}) ORDER BY rowid LIMIT ${LEGACY_PASS}`;
  const refIds = sql`SELECT id FROM direct_sales WHERE owner=${owner} AND rowid IN (${saleChunk})
    UNION SELECT sale_id FROM direct_sale_cancellations WHERE owner=${owner} AND rowid IN (${cancelChunk})`;
  const [receivedRes, shopRes, salesRes, cancelsRes, marksRes, fingerprintRes, balanceRes, moveRes, cancelSalesRes, fixRes] = await d1.batch([
    statement(sql`SELECT p.id, p.received_units AS received, b.received_mark AS mark FROM direct_products AS p
      JOIN stock_balances AS b ON b.owner=p.owner AND b.product_id=p.id WHERE p.owner=${owner} AND p.received_units<>b.received_mark
      ORDER BY p.id LIMIT ${LEGACY_PASS}`),
    statement(sql`SELECT s.channel, s.account, s.order_number AS orderNumber, s.product_id AS productId, s.units, COALESCE(s.ledger_units,0) AS ledger
      FROM shop_stock_sales AS s WHERE s.owner=${owner} AND s.units>COALESCE(s.ledger_units,0)
        AND EXISTS (SELECT 1 FROM stock_balances AS b WHERE b.owner=s.owner AND b.product_id=s.product_id)
      ORDER BY s.rowid LIMIT ${LEGACY_PASS}`),
    statement(sql`SELECT s.rowid AS rid, s.id, s.source_channel AS sourceChannel, s.source_account AS sourceAccount, s.sold_at AS at, s.lines
      FROM direct_sales AS s WHERE s.owner=${owner} AND s.rowid IN (${saleChunk}) ORDER BY s.rowid`),
    statement(sql`SELECT c.rowid AS rid, c.sale_id AS saleId, c.restock FROM direct_sale_cancellations AS c
      WHERE c.owner=${owner} AND c.rowid IN (${cancelChunk}) ORDER BY c.rowid`),
    statement(sql`SELECT product_id AS productId, direct_mark AS directMark, cancel_mark AS cancelMark FROM stock_balances WHERE owner=${owner}`),
    statement(markFingerprint(owner)),
    statement(balanceQuery(owner)),
    statement(sql`SELECT id, product_id AS productId, kind, source_type AS sourceType, source_ref AS sourceRef, units, cost_minor AS cost,
      cost_state AS costState FROM stock_movements WHERE owner=${owner} AND source_ref IN (${refIds})
      AND (kind='sale' OR source_type='cancel')`),
    statement(sql`SELECT rowid AS rid, id, source_channel AS sourceChannel, source_account AS sourceAccount, sold_at AS at, lines
      FROM direct_sales WHERE owner=${owner} AND id IN (SELECT sale_id FROM direct_sale_cancellations WHERE owner=${owner} AND rowid IN (${cancelChunk}))`),
    statement(sql`SELECT reverses, cost_minor AS cost FROM stock_movements WHERE owner=${owner} AND kind='cost-fix'
      AND reverses IN (SELECT id FROM stock_movements WHERE owner=${owner} AND kind='sale' AND source_ref IN (${refIds})) ORDER BY seq`),
  ]);
  const received = receivedRes.results as {id: string; received: number; mark: number}[];
  const shop = shopRes.results as {channel: string; account: string; orderNumber: string; productId: string; units: number; ledger: number}[];
  // İnceleme 4900313010: eski adet farkları çıkışlardan önce aktarılır. Farkların hepsi bu geçişe sığmadıysa eski çıkışlar
  // (satış, iptal, pazaryeri) sonraki geçişe kalır; belgesiz artışı henüz defterde olmayan kartta satış kesin maliyet almaz.
  const exitsReady = received.length < LEGACY_PASS;
  const sales = exitsReady ? salesRes.results as LegacySale[] : [];
  // İptaller, satış dilimi bitince işlenir: iptal edilen eski satışın çıkışı önce deftere girer (sıra korunur).
  const cancels = exitsReady && sales.length < LEGACY_PASS ? cancelsRes.results as LegacyCancel[] : [];
  const shopRows = exitsReady ? shop : [];
  if (!received.length && !shop.length && !salesRes.results.length && !cancelsRes.results.length) return false;
  await testPause("legacy_reconcile");
  const marks = new Map((marksRes.results as MarkRow[]).map(m => [m.productId, m]));
  const fingerprint = fingerprintRes.results[0] as MarkFingerprint;
  const balances = new Map((balanceRes.results as BalanceRow[]).map(r => [r.productId, {...r, lastCostAt: r.lastCostAt ?? 0}]));
  const moves = moveRes.results as {id: string; productId: string; kind: string; sourceType: string; sourceRef: string; units: number; cost: string | null; costState: string | null}[];
  const fixes = new Map<string, string>();
  for (const f of fixRes.results as {reverses: string; cost: string}[]) fixes.set(f.reverses, f.cost);
  const allSales = new Map([...sales, ...(cancelSalesRes.results as LegacySale[])].map(x => [x.id, x]));
  const plan = new StockPlan(balances, Date.now(), () => crypto.randomUUID(), "legacy-sync");
  // Okunan görünüm yazmaya kadar geçerli olmalı: işaret parmak izi (satış/iptal işaretleri, kart sayısı) değişmemiş.
  const conditions: SQL[] = [sql`EXISTS (SELECT 1 FROM (${markFingerprint(owner)}) WHERE n=${fingerprint.n} AND direct=${fingerprint.direct}
    AND cancel=${fingerprint.cancel})`];
  const after: Statement[] = [], receivedDelta = new Map<string, number>();
  const exitFor = new Map<string, {id: string; cost: bigint | null; units: number}>();
  for (const m of moves) if (m.kind === "sale" && m.sourceType === "direct-sale")
    exitFor.set(m.sourceRef + "|" + m.productId, {id: m.id, units: -m.units, cost: parseMoney(fixes.get(m.id) ?? (m.costState === "final" ? m.cost : null))});
  const cancelled = new Set(moves.filter(m => m.sourceType === "cancel").map(m => m.sourceRef + "|" + m.productId));
  // 0/4) Eski sürümün alım/sayım farkı: artış çıkışlardan önce, azalış sonra.
  const legacyReceived = (r: {id: string; received: number; mark: number}) => {
    if (!balances.has(r.id)) return;
    // İnceleme 4899834667: işlem kimliği miktar çiftinden değil, kartın kalıcı defter sırasından türer. Her commit sırayı artırdığından
    // 10 → 15 → 10 → 15 gibi tekrarlanan değişimlerin her biri ayrı hareket alır; aynı durumun yeniden denenmesi aynı anahtarı üretir.
    const delta = r.received - r.mark, key = "legacy-received:" + r.id + ":" + balances.get(r.id)!.seq;
    const note = JSON.stringify({legacyWrite: "received", from: r.mark, to: r.received});
    // İnceleme 4899834672: eski sürümün artışı alış tutarı taşımaz; adet aktarılır, değer bilinmez ve havuz belgeli değer
    // mutabakatına kadar maliyet bekler (karttaki önceki birim maliyetle kesin değer yazılmaz).
    // İnceleme 4900313010: artışın gerçek tarihi bilinmez. Hareket, kartın son maliyet hareketinin tarihiyle yazılır; böylece aynı
    // aralıktaki eski satış "geç satış" sayılmaz, havuz değeri bilinmediği için "Maliyet bekliyor" olur. Daha önce kesinleşmiş
    // tahsislere dokunulmaz.
    if (delta > 0) plan.receipt(r.id, delta, null, {type: "legacy-sync"}, key, {note, occurredAt: balances.get(r.id)!.lastCostAt || undefined});
    else plan.count(r.id, plan.units(r.id) + delta, {type: "legacy-sync"}, key);
    receivedDelta.set(r.id, delta);
    // İnceleme 4899978386: kaynak değer ve kaynak işareti okunduğu gibi olmalı (başka istek aynı farkı işlediyse geri alınır).
    conditions.push(sql`EXISTS (SELECT 1 FROM direct_products AS p JOIN stock_balances AS b ON b.owner=p.owner AND b.product_id=p.id
      WHERE p.owner=${owner} AND p.id=${r.id} AND p.received_units=${r.received} AND b.received_mark=${r.mark})`);
  };
  for (const r of received) if (r.received > r.mark) legacyReceived(r);
  // 1) Eski sürümün doğrudan satışları (olay tarihi sırasıyla).
  for (const sale of [...sales].sort((a, b) => a.at - b.at || a.rid - b.rid)) {
    const lines = JSON.parse(sale.lines) as SaleLine[];
    const byProduct = new Map<string, SaleLine[]>();
    for (const line of lines) { const p = saleProduct(sale, line); if (p) byProduct.set(p, [...byProduct.get(p) ?? [], line]); }
    for (const [productId, group] of byProduct) {
      const mark = marks.get(productId);
      if (!mark || !balances.has(productId) || sale.rid <= mark.directMark || exitFor.has(sale.id + "|" + productId)) continue;
      const units = group.reduce((n, l) => n + l.units, 0);
      const result = plan.exit(productId, units, sale.at, {type: "direct-sale", channel: sale.sourceChannel, account: sale.sourceAccount, ref: sale.id},
        "sale:" + sale.id + ":" + productId, group.map(l => ({line: l.productId, units: l.units})));
      exitFor.set(sale.id + "|" + productId, {id: result.movement.id, units, cost: result.state === "final" ? result.cost : null});
    }
  }
  // 2) Eski sürümün iptalleri.
  for (const c of cancels) {
    const sale = allSales.get(c.saleId);
    if (!sale) continue;
    const lines = JSON.parse(sale.lines) as SaleLine[];
    const src = {type: "cancel" as const, channel: sale.sourceChannel, account: sale.sourceAccount, ref: sale.id};
    const products = new Set(lines.map(l => saleProduct(sale, l)).filter((p): p is string => !!p));
    for (const productId of products) {
      const mark = marks.get(productId);
      if (!mark || !balances.has(productId) || c.rid <= mark.cancelMark || cancelled.has(sale.id + "|" + productId)) continue;
      const exit = exitFor.get(sale.id + "|" + productId);
      if (exit) {
        if (c.restock) plan.restore(productId, exit.units, exit.cost, src, "cancel:" + sale.id + ":" + productId, exit.id, "Eski sürüm iptali");
        else plan.loss(productId, exit.units, exit.cost, src, "cancel:" + sale.id + ":" + productId, exit.id, JSON.stringify({lostUnits: exit.units, legacyWrite: true}));
      } else lines.forEach((l, i) => {
        if (saleProduct(sale, l) !== productId) return;
        const cost = l.unitCost == null ? null : BigInt(l.unitCost) * BigInt(l.units);
        if (c.restock) plan.restore(productId, l.units, cost, src, "cancel:" + sale.id + ":" + i, null, "Eski sürüm iptali (geçiş öncesi satış)");
        else plan.loss(productId, l.units, cost, src, "cancel:" + sale.id + ":" + i, null, JSON.stringify({lostUnits: l.units, legacy: true}));
      });
      cancelled.add(sale.id + "|" + productId);
    }
  }
  // 3) Eski sürümün pazaryeri tüketimi (yalnız fark; sipariş tarihi aktarımdan, yoksa kayıt anı).
  const snapshots = new Map<string, Map<string, number>>();
  for (const row of shopRows) {
    const storeKey = row.channel + "|" + row.account;
    if (!snapshots.has(storeKey)) {
      const ch = await statement(sql`SELECT snapshot FROM channels WHERE owner=${owner} AND channel=${row.channel} AND label=${row.account}`).first<{snapshot: string}>();
      const times = new Map<string, number>();
      for (const o of ch ? (JSON.parse(ch.snapshot) as {orders: {number: string; at: number}[]}).orders : [])
        if (o.number) times.set(o.number, Math.min(times.get(o.number) ?? Infinity, o.at));
      snapshots.set(storeKey, times);
    }
    const at = snapshots.get(storeKey)!.get(row.orderNumber) ?? Date.now();
    plan.exit(row.productId, row.units - row.ledger, at, {type: "shop-order", channel: row.channel, account: row.account, ref: row.orderNumber},
      "shop:" + JSON.stringify([row.channel, row.account, row.orderNumber, row.productId, row.units]));
    // Okunan taban (deftere aktarılmış adet) ve eski adet yazmaya kadar aynı olmalı.
    conditions.push(sql`EXISTS (SELECT 1 FROM shop_stock_sales WHERE owner=${owner} AND channel=${row.channel} AND account=${row.account}
      AND order_number=${row.orderNumber} AND product_id=${row.productId} AND units=${row.units} AND COALESCE(ledger_units,0)=${row.ledger})`);
    after.push(statement(sql`UPDATE shop_stock_sales SET ledger_units=${row.units} WHERE owner=${owner} AND channel=${row.channel}
      AND account=${row.account} AND order_number=${row.orderNumber} AND product_id=${row.productId}`));
  }
  for (const r of received) if (r.received < r.mark) legacyReceived(r);
  // Satış/iptal işaretleri: yalnız bu geçişte işlenen en büyük rowid'e kadar (aynı batch'te).
  const maxSale = Math.max(0, ...sales.map(x => x.rid)), maxCancel = Math.max(0, ...cancels.map(c => c.rid));
  if (maxSale || maxCancel)
    after.push(statement(sql`UPDATE stock_balances SET direct_mark=MAX(direct_mark,${maxSale}),cancel_mark=MAX(cancel_mark,${maxCancel}) WHERE owner=${owner}`));
  await commitStock(owner, plan, {conditions, after, receivedDelta});
  return true;
}

async function readBalancesRaw(owner: string): Promise<Map<string, StockBalance>> {
  const {results} = await statement(balanceQuery(owner)).all<BalanceRow>();
  return new Map(results.map(r => [r.productId, {...r, lastCostAt: r.lastCostAt ?? 0}]));
}

/**
 * Bakiyeler ve (salt okunur okumada) defter önizlemesi aynı D1 batch'inden (#127 inceleme 7860849337). Bakım izinliyse önce
 * bakım çalışır ve önizleme yoktur.
 */
export async function readBalancesPreview(owner: string): Promise<{balances: Map<string, StockBalance>; preview: LedgerPreview | null}> {
  if (ledgerMaintenanceAllowed()) return {balances: await readBalances(owner), preview: null};
  const [rows, openRes, pendingRes] = await getD1().batch([statement(balanceQuery(owner)), ...ledgerPreviewStatements(owner)]);
  await testPause("ledger_read");
  return {balances: new Map((rows.results as BalanceRow[]).map(r => [r.productId, {...r, lastCostAt: r.lastCostAt ?? 0}])),
    preview: parseLedgerPreview(openRes, pendingRes)};
}

/** Tek kartın bakiyesi, hareketleri ve (salt okunur okumada) defter önizlemesi aynı D1 batch'inden (#127 inceleme 7860849337). */
export async function readProductLedger(owner: string, id: string): Promise<{balance: StockBalance | undefined; movements: StockMovement[]; preview: LedgerPreview | null}> {
  const readOnly = !ledgerMaintenanceAllowed();
  if (!readOnly) await ensureBalances(owner);
  const [rows, moves, ...previewRes] = await getD1().batch([statement(sql`${balanceQuery(owner)} AND b.product_id=${id}`),
    statement(sql`SELECT ${movementColumns} FROM stock_movements WHERE owner=${owner} AND product_id=${id}`),
    ...(readOnly ? ledgerPreviewStatements(owner) : [])]);
  const row = (rows.results as BalanceRow[])[0];
  return {balance: row ? {...row, lastCostAt: row.lastCostAt ?? 0} : undefined, movements: (moves.results as MovementRow[]).map(parseMovement),
    preview: readOnly ? parseLedgerPreview(previewRes[0], previewRes[1]) : null};
}

/** Tahsis özeti ve bütün bakiyeler aynı D1 batch'inden (tek görünüm); açık adet ile beklenen revizyon birbirine bağlıdır. */
export async function readStockView(owner: string) {
  await ensureBalances(owner);
  const [rows, cutovers, balanceRows, cards] = await getD1().batch([statement(allocationMovementsQuery(owner)),
    statement(sql`SELECT product_id AS productId, cutover_at AS cutoverAt FROM stock_balances WHERE owner=${owner}`),
    statement(balanceQuery(owner)),
    statement(sql`SELECT id, sku FROM direct_products WHERE owner=${owner}`)]);
  const summary = stockSummary((rows.results as MovementRow[]).map(parseMovement), new Map((cards.results as {id: string; sku: string}[]).map(c => [c.id, c.sku])),
    Object.fromEntries((cutovers.results as {productId: string; cutoverAt: number}[]).map(r => [r.productId, r.cutoverAt])));
  const balances = new Map((balanceRows.results as BalanceRow[]).map(r => [r.productId, {...r, lastCostAt: r.lastCostAt ?? 0}]));
  return {summary, balances};
}

/** Yazma sonrası değişmez: tahsisin dönen + kaybedilen adedi çıkış adedini aşmaz (kayıp adedi hareket notunda). */
export const allocationOpenCondition = (owner: string, a: {channel: string; account: string; ref: string; productId: string}) => sql`
  (SELECT COALESCE(SUM(CASE WHEN m.kind='return' THEN m.units ELSE json_extract(m.note,'$.lostUnits') END),0)
     FROM stock_movements AS m WHERE m.owner=${owner} AND m.kind IN ('return','loss') AND m.reverses IN (
       SELECT id FROM stock_movements WHERE owner=${owner} AND kind='sale' AND source_type='shop-order' AND source_channel=${a.channel}
         AND source_account=${a.account} AND source_ref=${a.ref} AND product_id=${a.productId}))
  <= (SELECT COALESCE(SUM(-units),0) FROM stock_movements WHERE owner=${owner} AND kind='sale' AND source_type='shop-order'
       AND source_channel=${a.channel} AND source_account=${a.account} AND source_ref=${a.ref} AND product_id=${a.productId})`;
