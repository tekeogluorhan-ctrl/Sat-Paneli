import { env } from "cloudflare:workers";
import { and, eq, sql } from "drizzle-orm";
import { after } from "next/server";
import { getDb } from "@/db";
import { stockSyncRuns, stockSyncStores } from "@/db/schema";
import { type Connected, storeKey } from "./model";
import { checkMarketplaceBatch, type StockTarget, writeMarketplaceStock } from "./marketplace-stock-api";
import { physicalStock } from "./physical-stock";
import { ensureBalances } from "./stock-store";
import { PanelError } from "./provider-http";
import { listChannels, stockWriteCredentials, updateChannel } from "./storage";
import type { StockBatch, StockSyncState, StockSyncStatus, StoreStockSyncStatus } from "./stock-sync-model";

const minute=60_000;
const leaseDuration=3*minute;
const checkedStatuses=new Set(["new","preparing","shipped","fulfilled","delivered","failed","pending","other"]);
const marketMessage=(error:unknown)=>error instanceof PanelError?error.message:"Mağaza yanıtı doğrulanamadı.";

async function quantities(owner:string) {
  // #112: mağazaya yazılacak adet defterden; önce eski sürüm yazımları deftere aktarılır.
  await ensureBalances(owner);
  const rows=await getDb().all<{sku:string;quantity:number;countedAt:number}>(sql`
    WITH ${physicalStock(owner)}
    SELECT sku, MAX(0,balance) AS quantity, counted_at AS countedAt
    FROM physical_stock WHERE counted_at IS NOT NULL
  `);
  return new Map(rows.map(row=>[row.sku,row]));
}

export async function readStockSync(owner:string):Promise<StockSyncStatus> {
  const db=getDb();
  const [run,stores]=await Promise.all([
    db.select().from(stockSyncRuns).where(eq(stockSyncRuns.owner,owner)).get(),
    db.all<StoreStockSyncStatus>(sql`
      SELECT s.channel, s.account, s.state, s.detail, s.updated_at AS updatedAt
      FROM stock_sync_stores AS s
      JOIN channels AS c ON c.owner=s.owner AND c.channel=s.channel AND c.label=s.account
      WHERE s.owner=${owner} ORDER BY s.channel, s.account
    `),
  ]);
  return {running:!!run&&run.leaseUntil>Date.now(),finishedAt:run?.finishedAt??null,stores};
}

function orderCoverage(shop:Connected, stock:Awaited<ReturnType<typeof quantities>>) {
  if(shop.stockOrdersPartial??shop.partial)return false;
  const earliest=Math.min(...[...stock.values()].map(row=>row.countedAt));
  const variants=new Map(shop.products.map(product=>[product.id,product.sku]));
  return shop.orders.every(order=>{
    if(order.at<earliest||!checkedStatuses.has(order.status))return true;
    if(!order.lines?.length)return false;
    return order.lines.every(line=>{
      const sku=line.sku||(line.variant?variants.get(line.variant):undefined);
      if(!sku)return false;
      const item=stock.get(sku);
      const units=line.stockUnits??line.units;
      return !item||order.at<item.countedAt||(Number.isSafeInteger(units)&&(units??-1)>=0&&
        (units===0||(order.status!=="pending"&&order.status!=="other")));
    });
  });
}

async function reconcileStore(
  owner:string, shop:Connected, allowIncreases:boolean, fresh:boolean, renew:()=>Promise<void>,
) {
  const db=getDb();
  const condition=and(eq(stockSyncStores.owner,owner),eq(stockSyncStores.channel,shop.channel),eq(stockSyncStores.account,shop.label));
  const previous=await db.select().from(stockSyncStores).where(condition).get();
  async function save(state:StockSyncState,detail:string,retryAt=0,batch:StockBatch|null=null) {
    const set={state,detail,updatedAt:Date.now(),retryAt,batch};
    await db.insert(stockSyncStores).values({owner,channel:shop.channel,account:shop.label,...set})
      .onConflictDoUpdate({target:[stockSyncStores.owner,stockSyncStores.channel,stockSyncStores.account],set});
  }
  if(previous&&previous.retryAt>Date.now())return;
  if(!fresh){
    await save("error",shop.error??"Güncel mağaza verisi alınamadı. Tekrar denenecek.",0,previous?.batch);
    return;
  }
  const stock=await quantities(owner);
  const skuCounts=new Map<string,number>();
  const barcodeCounts=new Map<string,number>();
  for(const product of shop.products){
    skuCounts.set(product.sku,(skuCounts.get(product.sku)??0)+1);
    if(product.barcode)barcodeCounts.set(product.barcode,(barcodeCounts.get(product.barcode)??0)+1);
  }
  const targets:StockTarget[]=[];
  let linked=0, ambiguous=0, deferred=0;
  for(const product of shop.products){
    const item=stock.get(product.sku);
    if(!item)continue;
    linked++;
    if(!Number.isSafeInteger(product.quantity)||skuCounts.get(product.sku)!==1||
      (shop.channel==="trendyol"&&(!product.barcode||barcodeCounts.get(product.barcode)!==1))){
      ambiguous++;
      continue;
    }
    const reported=product.quantity!;
    if(reported===item.quantity)continue;
    if(!allowIncreases&&reported<item.quantity){deferred++;continue;}
    targets.push({id:product.id,sku:product.sku,barcode:product.barcode,price:product.price,reported,available:item.quantity});
  }
  const remaining=targets.length+deferred+ambiguous;
  let submitted=false;
  try{
    if(previous?.batch){
      await renew();
      const credentials=await stockWriteCredentials(owner,shop.channel,shop.label,shop.revision);
      const result=await checkMarketplaceBatch(credentials,previous.batch);
      if(result==="pending"){
        await save("pending","Mağaza stok güncellemesini işliyor.",0,previous.batch);
        return;
      }
      if(result==="failed"){
        await save("error","Mağaza bazı stok güncellemelerini reddetti. Güncel farklar yeniden denenecek.",Date.now()+minute);
        return;
      }
      if(remaining){
        await save("waiting","Mağaza işlemi tamamladı. Bildirilen adetler tekrar okunacak.");
        return;
      }
    }
    if(!targets.length){
      if(deferred)await save("waiting",deferred+" ilanda stok artışı için güncel siparişler bekleniyor.");
      else if(ambiguous)await save("error",ambiguous+" ilanın SKU, barkod veya takip edilen stok bilgisi doğrulanamadı.");
      else if(!linked)await save("waiting","Fiziki sayımı girilmiş eşleşen SKU bekleniyor.");
      else await save("matched",linked+" ilanın stoğu fiziki adetle eşleşiyor.");
      return;
    }
    await renew();
    const credentials=await stockWriteCredentials(owner,shop.channel,shop.label,shop.revision);
    targets.sort((a,b)=>Number(b.reported>b.available)-Number(a.reported>a.available));
    await save("sending","Fiziki adetler mağazaya gönderiliyor.",Date.now()+15*minute);
    submitted=true;
    const result=await writeMarketplaceStock(shop.channel,credentials,targets.slice(0,100),crypto.randomUUID());
    const detail=result.count+" ilan gönderildi"+(result.skipped?". Bazı ilanlar sonraki kontrolde incelenecek.":".");
    await save(result.batch?"pending":"waiting",detail,0,result.batch);
  }catch(error){
    // A failed response can arrive after a marketplace accepted the update.
    const uncertain=submitted&&(!(error instanceof PanelError)||error.status>=500);
    const detail=error instanceof PanelError&&error.status===422
      ?marketMessage(error)+" Stok yazma yetkisini kontrol edin.":marketMessage(error);
    await save("error",detail,Date.now()+(uncertain?15:1)*minute,previous?.batch);
  }
}

export async function runStockSync(owner:string):Promise<StockSyncStatus> {
  const db=getDb(), startedAt=Date.now(), lease=crypto.randomUUID();
  const held=await db.insert(stockSyncRuns).values({owner,lease,leaseUntil:startedAt+leaseDuration,startedAt})
    .onConflictDoUpdate({target:stockSyncRuns.owner,set:{lease,leaseUntil:startedAt+leaseDuration,startedAt},
      setWhere:sql`${stockSyncRuns.leaseUntil}<=${startedAt}`})
    .returning({lease:stockSyncRuns.lease}).get();
  if(!held)return readStockSync(owner);
  const lock=and(eq(stockSyncRuns.owner,owner),eq(stockSyncRuns.lease,lease));
  async function renew(){
    const renewed=await db.update(stockSyncRuns).set({leaseUntil:Date.now()+leaseDuration})
      .where(lock).returning({lease:stockSyncRuns.lease}).get();
    if(!renewed)throw new Error("Stock sync lease lost");
  }
  try{
    const stock=await quantities(owner);
    const shops=await listChannels(owner);
    if(stock.size&&shops.length){
      const refreshed=new Map<string,string>();
      await Promise.all(shops.map(async shop=>{
        try{
          const revision=await updateChannel(owner,shop.channel,shop.revision,false,shop.label);
          if(revision)refreshed.set(storeKey(shop.channel,shop.label),revision);
        }catch{/* The failed storefront keeps its last successful snapshot. */}
      }));
      await renew();
      const current=await listChannels(owner);
      const fresh=(shop:Connected)=>refreshed.get(storeKey(shop.channel,shop.label))===shop.revision;
      const allowIncreases=current.every(shop=>fresh(shop)&&orderCoverage(shop,stock));
      for(const shop of current)await reconcileStore(owner,shop,allowIncreases,fresh(shop),renew);
    }
  }finally{
    await db.update(stockSyncRuns).set({lease:null,leaseUntil:0,finishedAt:Date.now()}).where(lock);
  }
  return readStockSync(owner);
}

export function triggerStockSync(owner:string) {
  if(owner===env.PANEL_OWNER_ACCOUNT_ID?.trim())after(()=>runStockSync(owner).then(()=>undefined));
}
