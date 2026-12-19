import { env } from "cloudflare:workers";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { channels, directProducts, shopStockSales } from "@/db/schema";
import { type Channel, type Connected, type Snapshot } from "./model";
import { loadChannel, PanelError, validateCredentials } from "./providers";
import { planShopSales } from "./physical-stock";
import { StockConflict, StockPlan } from "./stock-plan";
import { builderStatement, commitStock, readBalances, statement, StockReplay, type Statement } from "./stock-store";
import { seal, unseal } from "./vault";
import { archiveOrders, forgetOrders } from "./history-store";

const owned = (owner: string, channel: Channel, label?: string) =>
  and(eq(channels.owner,owner),eq(channels.channel,channel),label===undefined?undefined:eq(channels.label,label));
const changed = () => new PanelError("Bu bağlantı başka bir işlemde değişti. Paneli yenileyip tekrar deneyin.",409);

async function channelCredentials(owner:string, channel:Channel, shop:{secret:string;label:string}) {
  const credentials=await unseal(shop.secret,env.CHANNEL_VAULT_KEY,owner,channel);
  if(credentials.account!==shop.label)throw new PanelError("Mağaza kimliği doğrulanamadı.",422);
  return validateCredentials(channel,credentials);
}

export async function stockWriteCredentials(owner:string, channel:Channel, account:string, revision:string) {
  const row=await getDb().select({secret:channels.secret,label:channels.label}).from(channels)
    .where(and(owned(owner,channel,account),eq(channels.revision,revision))).get();
  if(!row)throw changed();
  return channelCredentials(owner,channel,row);
}
/** Shopify ilan başlığı (#120): yalnız oturum sahibinin bu Shopify mağazası; yoksa null (başka hesabın mağazası görünmez). */
export async function listingCredentials(owner:string, account:string) {
  const row=await getDb().select({secret:channels.secret,label:channels.label}).from(channels).where(owned(owner,"shopify",account)).get();
  return row?channelCredentials(owner,"shopify",row):null;
}
/** Oturum sahibinin bağlı Shopify mağazaları (yalnız mağaza adresi). */
export async function listingStores(owner:string) {
  return (await getDb().select({account:channels.label}).from(channels).where(owned(owner,"shopify")).orderBy(channels.label).all()).map(r=>({account:r.account}));
}
/** Siparişi yalnızca oturumdaki kullanıcının bu kanal ve mağazasına ait son aktarımda arar. */
export async function readStoreOrder(owner:string, channel:Channel, account:string, id:string) {
  const row=await getDb().select({secret:channels.secret,label:channels.label,snapshot:channels.snapshot}).from(channels)
    .where(owned(owner,channel,account)).get();
  const order=row?(JSON.parse(row.snapshot) as Snapshot).orders.find(o=>o.id===id):undefined;
  if(!row||!order)throw new PanelError("Sipariş bu mağazada bulunamadı.",404);
  return {order:{...order,account:row.label},credentials:await channelCredentials(owner,channel,row)};
}
/**
 * Mağaza aktarımının yerel yazımı (#112): kanal kaydı, sipariş arşivi, pazaryeri fiziki tüketimi (yeni adet farkına stok
 * çıkışı ve tahsis) ve `shop_stock_sales` tek koşullu batch'tedir. Eşzamanlı stok yazması bakiye revizyonunu değiştirirse
 * plan güncel bakiyeyle yeniden kurulur (en çok üç deneme); kanal koşulu tutmazsa 409.
 */
async function saveShopImport(owner:string, channel:Channel, account:string, snapshot:Snapshot,
  channelCondition:ReturnType<typeof sql>, channelWrite:(db:ReturnType<typeof getDb>)=>Statement[]) {
  const db=getDb();
  for(let attempt=0;;attempt++){
    // Önce eski sürüm yazımları deftere aktarılır (readBalances → ensureBalances); tüketim farkı deftere aktarılmış adetten hesaplanır.
    const balances=await readBalances(owner);
    const [cards,booked]=await Promise.all([
      db.select({id:directProducts.id,sku:directProducts.sku,countedAt:directProducts.countedAt}).from(directProducts).where(eq(directProducts.owner,owner)),
      db.select({orderNumber:shopStockSales.orderNumber,productId:shopStockSales.productId,units:sql<number>`COALESCE(${shopStockSales.ledgerUnits},0)`}).from(shopStockSales)
        .where(and(eq(shopStockSales.owner,owner),eq(shopStockSales.channel,channel),eq(shopStockSales.account,account))),
    ]);
    const plan=new StockPlan(balances,Date.now(),()=>crypto.randomUUID());
    const bookings=planShopSales(plan,channel,account,snapshot,cards,new Map(booked.map(b=>[JSON.stringify([b.orderNumber,b.productId]),b.units])));
    const after=bookings.map(b=>statement(sql`INSERT INTO shop_stock_sales (owner,channel,account,order_number,product_id,units,ledger_units)
      VALUES (${owner},${channel},${account},${b.orderNumber},${b.productId},${b.units},${b.units})
      ON CONFLICT DO UPDATE SET units=MAX(shop_stock_sales.units,excluded.units),
        ledger_units=MAX(COALESCE(shop_stock_sales.ledger_units,0),excluded.ledger_units)`));
    // Planlanan farkın tabanı (deftere aktarılmış adet) yazmaya kadar değişmemiş olmalı.
    const unchanged=bookings.map(b=>sql`COALESCE((SELECT ledger_units FROM shop_stock_sales WHERE owner=${owner} AND channel=${channel}
      AND account=${account} AND order_number=${b.orderNumber} AND product_id=${b.productId}),0)=${booked.find(x=>x.orderNumber===b.orderNumber&&x.productId===b.productId)?.units??0}`);
    try{
      await commitStock(owner,plan,{conditions:[channelCondition,...unchanged],before:channelWrite(db),after});
      return;
    }catch(e){
      if(e instanceof StockConflict&&attempt<2){
        // Kanal koşulu mu, bakiye mi? Kanal değiştiyse yeniden denemenin anlamı yok.
        const ok=await statement(sql`SELECT ${channelCondition} AS ok`).first<{ok:number}>();
        if(ok?.ok)continue;
      }
      if(e instanceof StockConflict||e instanceof StockReplay)throw changed();
      throw e;
    }
  }
}
export async function listChannels(owner: string): Promise<Connected[]> {
  const rows = await getDb().select({
    channel:channels.channel,label:channels.label,syncedAt:channels.syncedAt,revision:channels.revision,error:channels.error,snapshot:channels.snapshot,
  }).from(channels).where(eq(channels.owner, owner)).orderBy(channels.channel,channels.label);
  return rows.map(({snapshot,channel,...rest}) => {
    const data=JSON.parse(snapshot) as Snapshot;
    return {...data,...rest,channel:channel as Channel,
      orders:data.orders.map(o=>({...o,account:rest.label})),
      products:data.products.map(p=>({...p,account:rest.label}))};
  });
}
export async function connect(owner: string, channel: Channel, values: unknown) {
  const db=getDb();
  const c = validateCredentials(channel, values);
  const exists = await db.select({revision:channels.revision}).from(channels).where(owned(owner,channel,c.account)).get();
  if (exists) throw new PanelError("Bu mağaza zaten bağlı. Güncel kayıtları almak için verileri yenileyin.",409);
  const secret = await seal(c,env.CHANNEL_VAULT_KEY,owner,channel);
  const snapshot = await loadChannel(channel,c);
  const revision = crypto.randomUUID(), syncedAt = Date.now();
  await saveShopImport(owner,channel,c.account,snapshot,
    sql`NOT EXISTS (SELECT 1 FROM channels WHERE owner=${owner} AND channel=${channel} AND label=${c.account})`,
    db=>[builderStatement(db.insert(channels).values({owner,channel,label:c.account,secret,snapshot:JSON.stringify(snapshot),revision,syncedAt})),
      ...archiveOrders(db,owner,channel,c.account,revision,snapshot,syncedAt).map(builderStatement)]);
}
export async function updateChannel(owner: string, channel: Channel, revision: string, remove: boolean, account?: string) {
  const db=getDb(), condition=and(owned(owner,channel,account),eq(channels.revision,revision));
  if (remove) {
    const [result] = await db.batch([
      db.delete(channels).where(condition).returning({id:channels.revision}),
      ...forgetOrders(db,owner,channel),
    ]);
    if (!result.length) throw changed();
    return;
  }
  const row = await db.select({secret:channels.secret,label:channels.label}).from(channels).where(condition).get();
  if (!row) throw changed();
  let snapshot: Snapshot;
  try {
    const credentials=await channelCredentials(owner,channel,row);
    snapshot=await loadChannel(channel,credentials);
  }
  catch (err) {
    const message = err instanceof PanelError ? err.message : "Aktarım tamamlanamadı.";
    await db.update(channels).set({error:message}).where(condition);
    throw err;
  }
  const nextRevision=crypto.randomUUID(), syncedAt=Date.now();
  await saveShopImport(owner,channel,row.label,snapshot,
    sql`EXISTS (SELECT 1 FROM channels WHERE owner=${owner} AND channel=${channel} AND label=${row.label} AND revision=${revision})`,
    db=>[builderStatement(db.update(channels).set({snapshot:JSON.stringify(snapshot),revision:nextRevision,error:null,syncedAt}).where(condition)),
      ...archiveOrders(db,owner,channel,row.label,nextRevision,snapshot,syncedAt).map(builderStatement)]);
  return nextRevision;
}
