import { channelIds, storeKey } from "@/lib/commerce/model";
import { calculateOrderCharges, calculateOrderProfits } from "@/lib/commerce/order-profit";
import { readCommissionReport } from "@/lib/commerce/commission-store";
import { listChannels } from "@/lib/commerce/storage";
import { and, eq, getTableColumns } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { getDb } from "@/db";
import { channels, managementEntries as table } from "@/db/schema";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { importTrendFreight, PanelError } from "@/lib/commerce/providers";
import { unseal } from "@/lib/commerce/vault";
import { type Snapshot, startOfDay } from "@/lib/commerce/model";
import { lineKey, minor } from "@/lib/commerce/management";

export const dynamic="force-dynamic";
const respond=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const selector=z.object({channel:z.enum(channelIds),account:z.string().min(1).max(255),
  currency:z.string().regex(/^[A-Z]{3}$/),key:z.string().min(1).max(400)});
const command=z.discriminatedUnion("action",[
  z.object({action:z.literal("order-profits")}).strict(),
  selector.extend({action:z.literal("save"),kind:z.enum(["cost","cost-line","freight","freight-line","sales-line"]),
    effective:z.number().int().nonnegative(),amount:z.number().int().nonnegative().max(999_999_999),
    revision:z.string().uuid().optional(),invoice:z.string().regex(/^[A-Za-z0-9-]{1,50}$/).optional(),
    vat:z.number().min(0).max(100).optional()}),
  selector.extend({action:z.literal("invoice"),serial:z.string().regex(/^[A-Za-z0-9-]{1,50}$/),
    vat:z.number().min(0).max(100)}),
]);
const {owner:_,...publicColumns}=getTableColumns(table);
export async function GET(request:Request){
  const user=await getChatGPTUser();
  if(!user)return respond({error:"Rapor kayıtları için oturum açın."},401);
  try{
    const owner=user.userId;
    const entries=()=>getDb().select(publicColumns).from(table).where(eq(table.owner,owner));
    // Genel Bakış kokpiti (#46): rapor girdileri ve komisyonlar salt okunur; komisyon kuralı sabitlenmez, mağazaya istek gitmez.
    if(new URL(request.url).searchParams.get("view")==="cockpit"){
      const stores=await listChannels(owner);
      const [saved,commissions]=await Promise.all([entries(),readCommissionReport(owner,stores,{pin:false})]);
      const revisions=Object.fromEntries(stores.map(store=>[storeKey(store.channel,store.label),store.revision]));
      return respond({entries:saved,commissions,revisions});
    }
    return respond({entries:await entries()});
  }catch{return respond({error:"Rapor kayıtları yüklenemedi."},503);}
}
export async function POST(request:Request){
  const user=await getChatGPTUser();
  if(!user)return respond({error:"Rapor kayıtları için oturum açın."},401);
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
    const db=getDb(),owner=user.userId;
    if(input.action==="order-profits"){
      const stores=await listChannels(owner);
      const shipments=stores.flatMap(store=>store.orders.map(order=>({...order,account:store.label})));
      const revisions=Object.fromEntries(stores.map(store=>[storeKey(store.channel,store.label),store.revision]));
      if(!shipments.length)return respond({profits:{},revisions,charges:{}});
      const [entries,commissions]=await Promise.all([
        db.select(publicColumns).from(table).where(eq(table.owner,owner)),
        readCommissionReport(owner,stores),
      ]);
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
