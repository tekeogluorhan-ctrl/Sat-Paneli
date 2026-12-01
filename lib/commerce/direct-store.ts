import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { channels, directProducts, directSales } from "@/db/schema";
import {
  directAccount, maxDirectStock, netDirectSale, stockSourceName,
  type DirectPanel, type DirectProductInput, type DirectSaleInput, type DirectSaleLine,
} from "./direct-sale";
import { dateFloor, istanbulDate, type Shipment } from "./management";
import { recordKey, type Product, type Snapshot } from "./model";
import { PanelError } from "./provider-http";

type Sale = typeof directSales.$inferSelect;

function toOrder(sale:Sale):Shipment {
  const source={channel:sale.sourceChannel,account:sale.sourceAccount};
  const lines=sale.lines.map(line=>{
    const gross=line.price*line.units;
    return {
      id:line.productId,variant:line.productId,name:line.name,sku:line.sku,barcode:line.barcode,
      ordered:line.units,units:line.units,shippedValue:gross,unitCost:line.unitCost,
      sales:netDirectSale(gross,line.vatBp),currency:sale.currency,
    };
  });
  return {
    id:sale.id,number:"DS-"+sale.id.replaceAll("-","").slice(0,12).toUpperCase(),channel:"manual",
    account:stockSourceName(source),stockSource:source,at:sale.at,status:"delivered",
    currency:sale.currency,amount:lines.reduce((sum,line)=>sum+line.shippedValue,0)/100,
    raw:"Elden teslim",title:lines[0].name,sku:lines[0].sku,lines,customerShipping:0,
  };
}

export async function readDirectPanel(owner:string):Promise<DirectPanel> {
  const db=getDb();
  const [products,sales]=await db.batch([
    db.select().from(directProducts).where(eq(directProducts.owner,owner)).orderBy(directProducts.name),
    db.select().from(directSales).where(eq(directSales.owner,owner)).orderBy(desc(directSales.at),desc(directSales.id)),
  ]);
  const used=new Map<string,number>();
  for(const sale of sales){
    for(const line of sale.lines){
      const key=recordKey({channel:sale.sourceChannel,account:sale.sourceAccount,id:line.productId});
      used.set(key,(used.get(key)??0)+line.units);
    }
  }
  return {
    products:products.map(product=>{
      const listing={channel:"manual" as const,account:directAccount,id:product.id};
      const key=recordKey(listing);
      const quantity=product.received-(used.get(key)??0);
      used.delete(key);
      return {...listing,name:product.name,sku:product.sku,barcode:product.barcode,
        price:product.price/100,currency:"TRY",quantity,revision:product.revision,unitCost:product.unitCost};
    }),
    orders:sales.map(toOrder),
    deductions:Object.fromEntries(used),
  };
}

export async function addDirectProduct(owner:string,input:DirectProductInput) {
  const db=getDb(),{id,sku,name,barcode,quantity,price,unitCost}=input;
  const saved=await db.insert(directProducts).values({
    id,sku,name,barcode,price,unitCost,owner,received:quantity,revision:crypto.randomUUID(),
  }).onConflictDoNothing().returning({id:directProducts.id}).get();
  if(saved)return;
  const prior=await db.select().from(directProducts).where(and(eq(directProducts.owner,owner),eq(directProducts.id,input.id))).get();
  if(prior&&prior.sku===input.sku&&prior.name===input.name&&prior.barcode===input.barcode&&
    prior.price===input.price&&prior.unitCost===input.unitCost)return;
  throw new PanelError("İşletme stoğunda bu ürün kodu zaten kullanılıyor.",409);
}

export async function addDirectStock(owner:string,id:string,revision:string,units:number) {
  const changed=await getDb().update(directProducts).set({
    received:sql`${directProducts.received}+${units}`,revision:crypto.randomUUID(),
  }).where(and(eq(directProducts.owner,owner),eq(directProducts.id,id),eq(directProducts.revision,revision),
    sql`${directProducts.received}+${units}<=${maxDirectStock}`))
    .returning({id:directProducts.id}).get();
  if(!changed)throw new PanelError("Stok değişti. Güncel adedi kontrol edip stok ekleme penceresini yeniden açın.",409);
}

export async function recordDirectSale(owner:string,input:DirectSaleInput):Promise<string> {
  const db=getDb(),{id,source,currency,date,lines}=input;
  const signature=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([source,currency,date,lines])));
  const requestHash=Array.from(new Uint8Array(signature),byte=>byte.toString(16).padStart(2,"0")).join("");
  const priorSale=()=>db.select({requestHash:directSales.requestHash}).from(directSales)
    .where(and(eq(directSales.owner,owner),eq(directSales.id,id))).get();
  const replay=(prior:{requestHash:string}|undefined)=>{
    if(!prior)return false;
    if(prior.requestHash!==requestHash)throw new PanelError("Bu işlem numarasıyla bir satış kaydedilmiş. Siparişler listesini kontrol edin.",409);
    return true;
  };
  if(replay(await priorSale()))return id;
  const now=Date.now(),today=istanbulDate(now),dateAt=dateFloor(date);
  if(!Number.isFinite(dateAt)||date>today||istanbulDate(dateAt)!==date)
    throw new PanelError("Bugün veya daha önceki bir satış tarihi girin.",422);
  const at=date===today?now:dateAt;
  let catalog:Pick<Product,"id"|"name"|"sku"|"barcode"|"currency">[];
  let stock;
  if(source.channel==="manual"){
    if(source.account!==directAccount||currency!=="TRY")throw new PanelError("İşletme stoğu ve para birimini kontrol edin.",422);
    const products=await db.select().from(directProducts).where(eq(directProducts.owner,owner));
    catalog=products.map(p=>({...p,currency:"TRY"}));
    stock=sql`SELECT id,received_units AS quantity FROM direct_products WHERE owner=${owner}`;
  }else{
    const connection=await db.select({snapshot:channels.snapshot,revision:channels.revision}).from(channels)
      .where(and(eq(channels.owner,owner),eq(channels.channel,source.channel),eq(channels.label,source.account))).get();
    if(!connection)throw new PanelError("Seçilen mağaza bağlantısı bulunamadı.",404);
    catalog=(JSON.parse(connection.snapshot) as Snapshot).products;
    stock=sql`
      SELECT json_extract(product.value,'$.id') AS id, json_extract(product.value,'$.quantity') AS quantity
      FROM channels AS shop, json_each(shop.snapshot,'$.products') AS product
      WHERE shop.owner=${owner} AND shop.channel=${source.channel} AND shop.label=${source.account}
        AND shop.revision=${connection.revision}
    `;
  }
  const items:DirectSaleLine[]=lines.map(line=>{
    const matches=catalog.filter(product=>product.id===line.productId);
    if(matches.length!==1||matches[0].currency!==currency)
      throw new PanelError("Ürün, mağaza veya para birimi doğrulanamadı.",422);
    const {name,sku,barcode}=matches[0];
    return {...line,name,sku,barcode};
  });
  const payload=JSON.stringify(items);
  // The stock check and receipt insertion run in one SQLite write, including concurrent sales.
  const result=await db.get<{id:string}>(sql`
    WITH stock AS (${stock}), sold AS (
      SELECT json_extract(item.value,'$.productId') AS id, SUM(json_extract(item.value,'$.units')) AS units
      FROM direct_sales AS sale, json_each(sale.lines) AS item
      WHERE sale.owner=${owner} AND sale.source_channel=${source.channel} AND sale.source_account=${source.account}
      GROUP BY json_extract(item.value,'$.productId')
    )
    INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines)
    SELECT ${owner},${id},${requestHash},${source.channel},${source.account},${currency},${at},${payload}
    WHERE NOT EXISTS (
      SELECT 1 FROM json_each(${payload}) AS item
      LEFT JOIN stock ON stock.id=json_extract(item.value,'$.productId')
      LEFT JOIN sold ON sold.id=stock.id
      WHERE stock.quantity IS NULL OR stock.quantity-COALESCE(sold.units,0)<json_extract(item.value,'$.units')
    )
    ON CONFLICT(owner,id) DO NOTHING
    RETURNING id
  `);
  if(result||replay(await priorSale()))return id;
  throw new PanelError("Stok yetersiz veya mağaza verisi yenilendi. Mevcut stoğu kontrol edin.",409);
}
