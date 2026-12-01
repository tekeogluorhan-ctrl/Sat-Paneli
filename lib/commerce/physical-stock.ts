import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { shopStockSales } from "@/db/schema";
import { type Channel, type Snapshot } from "./model";

export function physicalStock(owner: string) {
  return sql`
    direct_usage AS (
      SELECT COALESCE(
        json_extract(line.value,'$.physicalProductId'),
        CASE WHEN sale.source_channel='manual' THEN json_extract(line.value,'$.productId') END
      ) AS product_id, SUM(json_extract(line.value,'$.units')) AS units
      FROM direct_sales AS sale, json_each(sale.lines) AS line
      WHERE sale.owner=${owner}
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
    store_usage AS (
      SELECT sale.source_channel AS channel, sale.source_account AS account,
             json_extract(line.value,'$.productId') AS id, SUM(json_extract(line.value,'$.units')) AS units
      FROM direct_sales AS sale, json_each(sale.lines) AS line
      WHERE sale.owner=${owner} AND sale.source_channel<>'manual'
      GROUP BY 1,2,3
    ),
    catalog AS (
      SELECT shop.channel, shop.label AS account, shop.revision,
             json_extract(item.value,'$.id') AS id, json_extract(item.value,'$.sku') AS sku,
             json_extract(item.value,'$.quantity') AS reported
      FROM channels AS shop, json_each(shop.snapshot,'$.products') AS item
      WHERE shop.owner=${owner}
    ),
    store_demand AS (
      SELECT c.*, p.id AS physical_id, p.balance,
             MAX(0,CAST(COALESCE(c.reported,0) AS INTEGER)-COALESCE(s.units,0)) AS demand
      FROM catalog AS c
      LEFT JOIN physical_stock AS p ON p.sku=c.sku
      LEFT JOIN store_usage AS s ON s.channel=c.channel AND s.account=c.account AND s.id=c.id
    ),
    store_stock AS (
      SELECT *, CASE WHEN physical_id IS NULL OR reported IS NULL THEN NULL
        ELSE MIN(demand,MAX(0,balance-COALESCE(SUM(demand) OVER (
          PARTITION BY physical_id ORDER BY channel,account,id
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ),0))) END AS available
      FROM store_demand
    )`;
}

const bookedStatuses = new Set(["new","preparing","shipped","fulfilled","delivered"]);

function shopSales(snapshot: Snapshot) {
  const sales = new Map<string, {orderNumber:string;sku:string;at:number;units:number}>();
  const variants = new Map(snapshot.products.map(product=>[product.id,product.sku]));
  const seenPackages = new Set<string>();
  for (const order of snapshot.orders) {
    if (!order.number || !bookedStatuses.has(order.status) || seenPackages.has(order.id)) continue;
    seenPackages.add(order.id);
    for (const line of order.lines??[]) {
      const sku=line.sku || (line.variant ? variants.get(line.variant) : undefined);
      const units=line.units;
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
