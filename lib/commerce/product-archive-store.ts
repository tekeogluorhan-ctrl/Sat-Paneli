/**
 * Fiziki kartı silme ve arşivlemenin D1 tarafı (#145). Her sorgu oturum sahibine (`owner`) sınırlıdır.
 *
 * Silme: koşullar (stok sıfır; hareket, alış, satış, ilan bağlantısı yok; beklenen kart revizyonu) hem neden göstermek için
 * okunur hem de silme ifadeleriyle aynı D1 batch'inde yeniden denetlenir. Arada stok girişi, satış veya fatura yazıldıysa batch
 * geri alınır. Mağaza ilanına ve stok bakiyesine yazılmaz, stok eşitlemesi tetiklenmez.
 */
import { sql, type SQL } from "drizzle-orm";
import { archivedCard, cardChanged, cardNotDeletable, cardUseKeys, deleteBlockers, type CardUse } from "./product-archive";
import { PanelError } from "./provider-http";
import { StockConflict } from "./stock-plan";
import { ensureBalances, guardedBatch, statement, testPause } from "./stock-store";

/** Silinemeyen kart: nedenler yanıtta ayrı döner. */
export class CardInUse extends PanelError {
  constructor(readonly blockers: string[]) { super(cardNotDeletable + " " + blockers.join(" "), 409); }
}

/** Kullanım sayıları: her biri tek değerli alt sorgu. Aynı ifadeler silme batch'inde "= 0" koşulu olur. */
function useQueries(owner: string, id: string, sku: string): Record<keyof CardUse, SQL> {
  // JSON.stringify ile yazılmış sipariş satırlarındaki SKU alanı (tırnaklı, tam değer).
  const skuField = "\"sku\":" + JSON.stringify(sku);
  return {
    units: sql`(SELECT COALESCE(SUM(units),0) FROM stock_balances WHERE owner=${owner} AND product_id=${id})`,
    // Bakiyesiz açılan karta sistemin yazdığı 0 adetlik açılış (alınan adet 0) kullanım değildir.
    movements: sql`(SELECT COUNT(*) FROM stock_movements WHERE owner=${owner} AND product_id=${id}
      AND CASE WHEN kind='opening' AND source_type='migration' AND units=0 THEN COALESCE(json_extract(note,'$.receivedUnits'),0)<>0 ELSE 1 END)`,
    directSales: sql`(SELECT COUNT(*) FROM direct_sales AS sale WHERE sale.owner=${owner} AND EXISTS (SELECT 1 FROM json_each(sale.lines) AS line
      WHERE json_extract(line.value,'$.physicalProductId')=${id} OR (sale.source_channel='manual' AND json_extract(line.value,'$.productId')=${id})))`,
    shopSales: sql`(SELECT COUNT(*) FROM shop_stock_sales WHERE owner=${owner} AND product_id=${id})`,
    purchases: sql`(SELECT COUNT(*) FROM purchase_lines AS l JOIN purchase_invoices AS i ON i.owner=l.owner AND i.id=l.invoice_id
      WHERE l.owner=${owner} AND l.product_id=${id} AND i.status='posted')`,
    drafts: sql`(SELECT COUNT(*) FROM purchase_lines AS l JOIN purchase_invoices AS i ON i.owner=l.owner AND i.id=l.invoice_id
      WHERE l.owner=${owner} AND l.product_id=${id} AND i.status<>'posted')`,
    listings: sql`(SELECT COUNT(*) FROM channels AS shop, json_each(shop.snapshot,'$.products') AS item
      WHERE shop.owner=${owner} AND json_extract(item.value,'$.sku')=${sku})`,
    listingOps: sql`(SELECT COUNT(*) FROM listing_title_ops WHERE owner=${owner} AND product_id=${id})`,
    orders: sql`(SELECT COUNT(*) FROM channels AS shop, json_each(shop.snapshot,'$.orders') AS item
      WHERE shop.owner=${owner} AND instr(item.value,${skuField})>0)
      +(SELECT COUNT(*) FROM order_history WHERE owner=${owner} AND instr(payload,${skuField})>0)`,
  };
}

async function readUse(owner: string, id: string, sku: string): Promise<CardUse> {
  const queries = useQueries(owner, id, sku);
  const row = await statement(sql`SELECT ${sql.join(cardUseKeys.map(k => sql`${queries[k]} AS ${sql.raw(k)}`), sql`, `)}`).first<CardUse>();
  return row!;
}
const readCard = (owner: string, id: string) => statement(sql`SELECT sku, revision FROM direct_products WHERE owner=${owner} AND id=${id}`)
  .first<{sku: string; revision: string}>();

/** Hiç kullanılmamış kartı kalıcı siler. Silinemiyorsa `CardInUse` (409, nedenlerle); kart değiştiyse 409. */
export async function deleteProduct(owner: string, id: string, revision: string): Promise<void> {
  // Eski sürüm yazımları (varsa) önce deftere işlenir; koşullar güncel bakiyeyi görür.
  await ensureBalances(owner);
  const card = await readCard(owner, id);
  if (!card || card.revision !== revision) throw new PanelError(cardChanged, 409);
  const blockers = deleteBlockers(await readUse(owner, id, card.sku));
  if (blockers.length) throw new CardInUse(blockers);
  await testPause("product_delete");
  const queries = useQueries(owner, id, card.sku);
  const own = (table: string, column = "product_id") => statement(sql`DELETE FROM ${sql.raw(table)} WHERE owner=${owner} AND ${sql.raw(column)}=${id}`);
  try {
    await guardedBatch([
      sql`EXISTS (SELECT 1 FROM direct_products WHERE owner=${owner} AND id=${id} AND revision=${revision} AND sku=${card.sku})`,
      ...cardUseKeys.map(k => sql`${queries[k]}=0`),
    ], [
      // Sınıflandırması silinen kart ürün yapısı sürümünü ilerletir: açık bir yapı planı eski SKU ile yazılamaz.
      statement(sql`INSERT INTO product_structure_state (owner,revision) SELECT ${owner},${crypto.randomUUID()}
        WHERE EXISTS (SELECT 1 FROM product_skus WHERE owner=${owner} AND product_id=${id})
        ON CONFLICT (owner) DO UPDATE SET revision=excluded.revision`),
      own("product_skus"), own("price_tolerances", "physical_product_id"), own("market_checks", "physical_product_id"),
      own("supplier_product_matches"), own("stock_movements"), own("stock_balances"), own("direct_products", "id"),
    ]);
  } catch (e) {
    if (!(e instanceof StockConflict)) throw e;
    const now = await readCard(owner, id);
    const reasons = now ? deleteBlockers(await readUse(owner, id, now.sku)) : [];
    if (reasons.length) throw new CardInUse(reasons);
    throw new PanelError(cardChanged, 409);
  }
}

/** Kartı arşivler veya arşivden çıkarır. Stok, geçmiş ve mağaza ilanı değişmez. Bu yazmanın revizyonunu döner. */
export async function archiveProduct(owner: string, id: string, revision: string, archived: boolean): Promise<string> {
  const next = crypto.randomUUID();
  const changed = await statement(sql`UPDATE direct_products SET archived_at=${archived ? Date.now() : null}, revision=${next}
    WHERE owner=${owner} AND id=${id} AND revision=${revision} RETURNING revision`).first<{revision: string}>();
  if (!changed) throw new PanelError(cardChanged, 409);
  return changed.revision;
}

/** Yazma koşulu: kartların hiçbiri arşivde değil. Tek parametreyle çok kart denetler. */
export const activeCards = (owner: string, ids: string[]) => sql`NOT EXISTS (SELECT 1 FROM direct_products WHERE owner=${owner}
  AND archived_at IS NOT NULL AND id IN (SELECT value FROM json_each(${JSON.stringify(ids)})))`;
/** Arşivdeki ilk kartı bildirir (yeni alış, satış ve stok girişi reddi). */
export async function requireActive(owner: string, ids: string[]): Promise<void> {
  const row = await statement(sql`SELECT name FROM direct_products WHERE owner=${owner} AND archived_at IS NOT NULL
    AND id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) ORDER BY name LIMIT 1`).first<{name: string}>();
  if (row) throw new PanelError(archivedCard(row.name), 422);
}
