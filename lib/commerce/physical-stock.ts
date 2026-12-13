import { sql } from "drizzle-orm";
import { type Channel, type Snapshot } from "./model";
import type { StockPlan } from "./stock-plan";

/**
 * Fiziki bakiye (#112): stok defteri bakiyesi (`stock_balances.units`). Bakiyesi henüz açılmamış kart (geçiş penceresi)
 * eski hesapla okunur: `received_units - direct_usage - shop_usage` (stoğa dönüşlü iptal tüketime girmez). Eski tüketim
 * defter bakiyesinden ikinci kez düşülmez.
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
      SELECT p.*, COALESCE(b.units,p.received_units-COALESCE(d.units,0)-COALESCE(s.units,0)) AS balance
      FROM direct_products AS p
      LEFT JOIN stock_balances AS b ON b.owner=p.owner AND b.product_id=p.id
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

export type ShopSale = {orderNumber:string; sku:string; at:number; units:number};
/** Aktarımdaki doğrulanmış fiziki tüketim: sipariş no + SKU başına (paket değişse de aynı sipariş tekrar düşmez). */
export function shopSales(snapshot: Snapshot): ShopSale[] {
  const sales = new Map<string, ShopSale>();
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
  return [...sales.values()];
}

export type PhysicalCard = {id:string; sku:string; countedAt:number|null};
export type ShopBooking = {productId:string; orderNumber:string; units:number};
/**
 * Pazaryeri tüketimini stok planına işler (#112). Mağaza bağlantısının kalıcı kimliği (kanal + mağaza) ve sipariş no +
 * fiziki ürün başına daha önce doğrulanmış adetten yalnız yeni fark çıkış olur ve ayrı tahsis alır; yeniden aktarım,
 * paket değişimi veya kısmi aktarım önceki adedi geri almaz. Sayım zamanından önceki satış tüketime girmez (eski kural).
 * Dönen kayıtlar `shop_stock_sales` için yeni (artan) adetlerdir.
 */
export function planShopSales(plan:StockPlan, channel:Channel, account:string, snapshot:Snapshot, cards:PhysicalCard[],
  booked:Map<string,number>):ShopBooking[] {
  const bySku=new Map(cards.map(card=>[card.sku,card]));
  const out:ShopBooking[]=[];
  for(const sale of shopSales(snapshot).sort((a,b)=>a.at-b.at||(a.orderNumber<b.orderNumber?-1:a.orderNumber>b.orderNumber?1:0))){
    const card=bySku.get(sale.sku);
    if(!card||card.countedAt===null||card.countedAt>sale.at)continue;
    const key=JSON.stringify([sale.orderNumber,card.id]);
    const prior=booked.get(key)??0;
    if(sale.units<=prior)continue;
    plan.exit(card.id,sale.units-prior,sale.at,{type:"shop-order",channel,account,ref:sale.orderNumber},
      "shop:"+JSON.stringify([channel,account,sale.orderNumber,card.id,sale.units]));
    booked.set(key,sale.units);
    out.push({productId:card.id,orderNumber:sale.orderNumber,units:sale.units});
  }
  return out;
}
