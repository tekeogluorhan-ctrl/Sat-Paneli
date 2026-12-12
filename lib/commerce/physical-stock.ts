import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { shopStockSales } from "@/db/schema";
import { type Channel, type Snapshot } from "./model";

/**
 * Fiziki bakiye: `received_units - direct_usage - shop_usage`. Doğrudan satış tüketimi satırın `physicalProductId` değeriyle
 * (eski fiziki kaynaklı kayıtlarda `productId`) bağlanır. Stoğa dönüşlü iptal edilmiş satış (#106) tüketime girmez.
 */
export function physicalStock(owner: string) {
  return sql`
    direct_usage AS (
      SELECT COALESCE(
        json_extract(line.value,'$.physicalProductId'),
        CASE WHEN sale.source_channel='manual' THEN json_extract(line.value,'$.productId') END
      ) AS product_id, SUM(json_extract(line.value,'$.units')) AS units
      FROM direct_sales AS sale, json_each(sale.lines) AS line
      WHERE sale.owner=${owner}
        -- Stoğa dönüşlü iptal (#106) satışın fiziki tüketimini geri alır; stoğa dönüşsüz iptal tüketimi korur.
        AND NOT EXISTS (SELECT 1 FROM direct_sale_cancellations AS c
          WHERE c.owner=sale.owner AND c.sale_id=sale.id AND c.restock=1)
      GROUP BY 1
    ),
    shop_usage AS (
      SELECT product_id, SUM(units) AS units
      FROM shop_stock_sales
      WHERE owner=${owner}
      GROUP BY product_id
    ),
    physical_stock AS (
      SELECT p.*, p.received_units-COALESCE(d.units,0)-COALESCE(s.units,0) AS balance
      FROM direct_products AS p
      LEFT JOIN direct_usage AS d ON d.product_id=p.id
      LEFT JOIN shop_usage AS s ON s.product_id=p.id
      WHERE p.owner=${owner}
    )`;
}

export function sharedStock(owner: string) {
  return sql`${physicalStock(owner)},
    catalog AS (
      SELECT shop.channel, shop.label AS account, shop.revision,
             json_extract(item.value,'$.id') AS id, json_extract(item.value,'$.sku') AS sku,
             json_extract(item.value,'$.quantity') AS reported
      FROM channels AS shop, json_each(shop.snapshot,'$.products') AS item
      WHERE shop.owner=${owner}
    ),
    store_stock AS (
      SELECT c.*, p.id AS physical_id, CASE WHEN c.reported IS NOT NULL
        THEN MAX(0,p.balance) END AS available
      FROM catalog AS c
      LEFT JOIN physical_stock AS p ON p.sku=c.sku AND p.counted_at IS NOT NULL
    )`;
}

const bookedStatuses = new Set(["new","preparing","shipped","fulfilled","delivered","failed"]);

function shopSales(snapshot: Snapshot) {
  const sales = new Map<string, {orderNumber:string;sku:string;at:number;units:number}>();
  const variants = new Map(snapshot.products.map(product=>[product.id,product.sku]));
  const seenPackages = new Set<string>();
  for (const order of snapshot.orders) {
    if (!order.number || !bookedStatuses.has(order.status) || seenPackages.has(order.id)) continue;
    seenPackages.add(order.id);
    for (const line of order.lines??[]) {
      const sku=line.sku || (line.variant ? variants.get(line.variant) : undefined);
      const units=line.stockUnits??line.units;
      if (!sku || units===null || !Number.isSafeInteger(units) || units<=0) continue;
      // The order number stays the same when a marketplace repackages a shipment.
      const key=JSON.stringify([order.number,sku]);
      const existing=sales.get(key);
      if (existing) {
        existing.units+=units;
        existing.at=Math.min(existing.at,order.at);
      } else {
        sales.set(key,{orderNumber:order.number,sku,at:order.at,units});
      }
    }
  }
  return JSON.stringify([...sales.values()]);
}

export function bookShopSales(
  db:ReturnType<typeof getDb>, owner:string, channel:Channel, account:string, revision:string, snapshot:Snapshot,
) {
  return db.insert(shopStockSales).select(sql`
    SELECT ${owner},${channel},${account},json_extract(sale.value,'$.orderNumber'),
           product.id,json_extract(sale.value,'$.units')
    FROM json_each(${shopSales(snapshot)}) AS sale
    JOIN direct_products AS product
      ON product.owner=${owner} AND product.sku=json_extract(sale.value,'$.sku')
    WHERE product.counted_at<=json_extract(sale.value,'$.at') AND EXISTS (
      SELECT 1 FROM channels WHERE owner=${owner} AND channel=${channel}
        AND label=${account} AND revision=${revision}
    )`).onConflictDoUpdate({
    target:[shopStockSales.owner,shopStockSales.channel,shopStockSales.account,shopStockSales.orderNumber,shopStockSales.productId],
    // Older or partial imports cannot reverse a dispatched quantity.
    set:{units:sql`MAX(${shopStockSales.units},excluded.units)`},
  });
}
