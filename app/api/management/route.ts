import { storeKey } from "@/lib/commerce/model";
import { calculateOrderCharges, calculateOrderProfits } from "@/lib/commerce/order-profit";
import { readCommissionReport } from "@/lib/commerce/commission-store";
import { storeRevisions } from "@/lib/commerce/sales-lines";
import { listChannels } from "@/lib/commerce/storage";
import { and, eq, getTableColumns } from "drizzle-orm";
import { env } from "cloudflare:workers";
import type { z } from "zod";
import { managementCommand } from "@/lib/commerce/panel-commands";
import { getDb } from "@/db";
import { channels, directProducts, managementEntries as table } from "@/db/schema";
import { readStockSummary } from "@/lib/commerce/stock-store";
import { stockReportEntries } from "@/lib/commerce/stock-view";
import { authorize, forbidden } from "@/app/access";
import { demandOrders, fullHistory } from "@/lib/commerce/access-filter";
import { needs, permits } from "@/lib/commerce/access";
import { importTrendFreight, PanelError } from "@/lib/commerce/providers";
import { unseal } from "@/lib/commerce/vault";
import { type Snapshot, startOfDay } from "@/lib/commerce/model";
import { dateFloor, lineKey, minor } from "@/lib/commerce/management";
import { historyMaxDays, readHistory } from "@/lib/commerce/history-store";
import { day } from "@/lib/commerce/model";

export const dynamic="force-dynamic";
const respond=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const command=managementCommand;
const {owner:_,...publicColumns}=getTableColumns(table);
export async function GET(request:Request){
  const auth=await authorize();
  if(auth.kind==="anon")return respond({error:"Rapor kayıtları için oturum açın."},401);
  if(auth.kind==="denied")return auth.response;
  try{
    const owner=auth.access.owner;
    // #127: kokpit, sipariş geçmişi ve rapor girdileri ayrı sekme gerekleriyle.
    const view=new URL(request.url).searchParams.get("view");
    if(!permits(auth.access,view==="cockpit"?needs.management.cockpit:view==="history"?needs.management.history:needs.management.read))return forbidden();
    const entries=()=>getDb().select(publicColumns).from(table).where(eq(table.owner,owner));
    // Genel Bakış kokpiti (#46): rapor girdileri ve komisyonlar salt okunur; komisyon kuralı sabitlenmez, mağazaya istek gitmez.
    if(new URL(request.url).searchParams.get("view")==="cockpit"){
      const stores=await listChannels(owner);
      const [saved,commissions]=await Promise.all([entries(),readCommissionReport(owner,stores,{pin:false})]);
      return respond({entries:saved,commissions,revisions:storeRevisions(stores)});
    }
    // Dönemler (#52): kalıcı geçmiş + son aktarım, salt okunur. Komisyon kuralı sabitlenmez, mağazaya istek gitmez.
    const params=new URL(request.url).searchParams;
    if(params.get("view")==="history"){
      const range=historyRange(params.get("start"),params.get("end"));
      if(!range)return respond({error:"Tarih aralığı geçersiz (en çok "+historyMaxDays+" gün)."},400);
      const db=getDb(),stores=await listChannels(owner);
      const history=await readHistory(db,owner,stores,range.start,range.end);
      // #144 inceleme 6428499830: Siparişler arşivi (yıl/özel aralık) son 7/14 gündeki sipariş alanlarını Siparişler görüntüleme
      // yetkisiyle alır (mağaza aktarımındaki `channelFields` kuralı). Rapor girdisi ve komisyon gövdeye girmez; stok planı
      // isteği (`scope` yok) talep girdisiyle kalır.
      if(params.get("scope")==="orders"){
        if(!permits(auth.access,needs.orders.read))return forbidden();
        return respond({orders:history.orders,windows:history.windows,partial:history.partial,entries:[],commissions:[],revisions:storeRevisions(stores)});
      }
      // #127 inceleme 7852694611: Yönetim/Genel bakış yetkisi olmayan üye (stok planı, siparişler) yalnız talep girdisini alır:
      // rapor girdileri, komisyon sonuçları ve tutarlar gövdeye girmez; komisyon hesaplanmaz.
      if(!fullHistory(auth.access))
        return respond({orders:demandOrders(history.orders),windows:history.windows,partial:history.partial,entries:[],commissions:[],revisions:storeRevisions(stores)});
      const scoped=stores.map(store=>({...store,orders:history.orders.filter(o=>o.channel===store.channel&&o.account===store.label)}));
      const [saved,commissions]=await Promise.all([entries(),readCommissionReport(owner,scoped,{pin:false})]);
      return respond({orders:history.orders,windows:history.windows,partial:history.partial,entries:saved,commissions,revisions:storeRevisions(stores)});
    }
    return respond({entries:await entries()});
  }catch{return respond({error:"Rapor kayıtları yüklenemedi."},503);}
}
/** `YYYY-MM-DD` başlangıç ve bitiş (dahil) → Türkiye saatiyle [start, end) aralığı; en çok `historyMaxDays` gün. */
function historyRange(start:string|null,end:string|null){
  const valid=(v:string|null):v is string=>!!v&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(dateFloor(v));
  if(!valid(start)||!valid(end))return null;
  const from=dateFloor(start),until=dateFloor(end)+day;
  if(until<=from||until-from>historyMaxDays*day)return null;
  return {start:from,end:until};
}
export async function POST(request:Request){
  const auth=await authorize();
  if(auth.kind==="anon")return respond({error:"Rapor kayıtları için oturum açın."},401);
  if(auth.kind==="denied")return auth.response;
  if(request.headers.get("origin")!==new URL(request.url).origin)return respond({error:"İstek kaynağı doğrulanamadı."},403);
  if(!request.headers.get("content-type")?.startsWith("application/json"))return respond({error:"İstek biçimi geçersiz."},415);
  if(Number(request.headers.get("content-length"))>8192)return respond({error:"Form çok büyük."},413);
  let input:z.infer<typeof command>;
  try{
    const raw=await request.text();
    if(raw.length>8192)return respond({error:"Form çok büyük."},413);
    input=command.parse(JSON.parse(raw));
  }catch{return respond({error:"Tutar veya rapor alanları geçersiz."},400);}
  try{
    if(!permits(auth.access,input.action==="order-profits"?needs.management.orderProfits:input.action==="invoice"?needs.management.invoice:needs.management.save))
      return forbidden();
    const db=getDb(),owner=auth.access.owner;
    if(input.action==="order-profits"){
      const stores=await listChannels(owner);
      const shipments=stores.flatMap(store=>store.orders.map(order=>({...order,account:store.label})));
      const revisions=Object.fromEntries(stores.map(store=>[storeKey(store.channel,store.label),store.revision]));
      if(!shipments.length)return respond({profits:{},revisions,charges:{}});
      const [saved,commissions,cards]=await Promise.all([
        db.select(publicColumns).from(table).where(eq(table.owner,owner)),
        // #127: komisyon kuralını sabitleme (commission_facts yazımı) Komisyonlar yazma yetkisi ister; görüntülemede yazmasız hesap.
        readCommissionReport(owner,stores,{pin:permits(auth.access,needs.commissions.save)}),
        db.select({id:directProducts.id,sku:directProducts.sku}).from(directProducts).where(eq(directProducts.owner,owner)),
      ]);
      // #112: Siparişler ve Yönetim Raporu aynı stok tahsisini kullanır (kesin satır maliyeti; eski/manuel maliyete düşülmez).
      const skus=new Map(cards.map(c=>[c.id,c.sku]));
      const entries=[...saved,...stockReportEntries(await readStockSummary(owner,skus),skus)];
      const products=stores.flatMap(store=>store.products);
      const profits=calculateOrderProfits(shipments,products,entries,commissions);
      const charges=calculateOrderCharges(shipments,products,entries,commissions);
      return respond({profits,revisions,charges});
    }
    const connection=await db.select({secret:channels.secret,snapshot:channels.snapshot}).from(channels)
      .where(and(eq(channels.owner,owner),eq(channels.channel,input.channel),eq(channels.label,input.account))).get();
    if(!connection)return respond({error:"Bağlı mağaza bulunamadı."},404);
    const {orders,products}=JSON.parse(connection.snapshot) as Snapshot;
    const order=orders.find(o=>o.id===input.key&&o.currency===input.currency);
    const invoiceAmount=async(serial:string,vat:number)=>{
      if(input.channel!=="trendyol"||input.currency!=="TRY"||!order?.parcel)
        throw new PanelError("Fatura için paketin kargo kimliği ve TRY tutarı gerekli.",422);
      const creds=await unseal(connection.secret,env.CHANNEL_VAULT_KEY,owner,input.channel);
      const rows=await importTrendFreight(creds,serial,order.number,order.parcel);
      if(!rows.length)throw new PanelError("Faturada sipariş ve kargo kimliğiyle eşleşen kayıt yok.",422);
      const amount=minor(rows.reduce((sum,row)=>sum+row.amount,0)/(1+vat/100));
      if(amount===null||amount<0)throw new PanelError("Fatura tutarı doğrulanamadı.",422);
      return amount;
    };
    if(input.action==="invoice")return respond({amount:await invoiceAmount(input.serial,input.vat)});
    const {channel,account,currency,kind,key,effective}=input;
    if(kind==="cost"){
      if(effective!==startOfDay(effective)||!products.some(p=>p.sku===key&&p.currency===currency)&&
        !orders.some(o=>o.currency===currency&&o.lines?.some(l=>l.sku===key)))
        return respond({error:"Ürün kodu, para birimi veya maliyet tarihi doğrulanamadı."},422);
    }else if(effective!==0||(kind==="freight"?!order:!orders.some(o=>o.currency===currency&&o.lines?.some(l=>lineKey(o.id,l.id)===key&&(kind!=="sales-line"||l.sales===null&&l.units!==null))))){
      return respond({error:"Gönderi veya ürün satırı bulunamadı."},422);
    }
    const amount=input.invoice&&kind==="freight"?await invoiceAmount(input.invoice,input.vat??0):input.amount;
    const source=input.invoice&&kind==="freight"?"Trendyol faturası "+input.invoice:"Elle doğrulandı";
    const fields={owner,channel,account,currency,kind,key,effective,amount,source,revision:crypto.randomUUID()};
    const identity=and(eq(table.owner,owner),eq(table.channel,channel),eq(table.account,account),eq(table.currency,currency),
      eq(table.kind,kind),eq(table.key,key),eq(table.effective,effective));
    const entry=input.revision
      ? await db.update(table).set({amount,source,revision:fields.revision}).where(and(identity,eq(table.revision,input.revision))).returning(publicColumns).get()
      : await db.insert(table).values(fields).onConflictDoNothing().returning(publicColumns).get();
    if(!entry)return respond({error:"Bu kayıt zaten mevcut veya başka oturumda değişti. Listeyi yenileyin."},409);
    return respond({entry});
  }catch(e){
    if(e instanceof PanelError)return respond({error:e.message},e.status);
    return respond({error:"Rapor işlemi tamamlanamadı."},503);
  }
}
