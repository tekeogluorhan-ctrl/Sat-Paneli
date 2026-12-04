import { storeRevisions } from "@/lib/commerce/sales-lines";
import { channelIds } from "@/lib/commerce/model";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { commissionKey, commissionSnapshot } from "@/lib/commerce/commission";
import { closeCommissionRule, commissionSettings, readCommissionReport, saveCategoryMapping,
  saveCommissionRule, saveVerifiedCommission } from "@/lib/commerce/commission-store";
import { startOfDay } from "@/lib/commerce/model";
import { maxMoney } from "@/lib/commerce/profit";
import { listChannels } from "@/lib/commerce/storage";
import { z } from "zod";

export const dynamic="force-dynamic";
const respond=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const fail=(error:string,status:number)=>respond({error},status);
const shop=z.object({channel:z.enum(channelIds),account:z.string().min(1).max(255)});
const category=z.object({categoryId:z.string().trim().min(1).max(220),categoryName:z.string().trim().min(1).max(150)});
const amount=z.number().int().min(0).max(maxMoney);
const date=z.number().int().min(0).max(Date.UTC(9999,11,31)).refine(n=>n===startOfDay(n));
const bp=z.number().int().min(0).max(10000);
const inputSchema=z.discriminatedUnion("action",[
  shop.merge(category).extend({action:z.literal("save"),currency:z.string().regex(/^[A-Z]{3}$/),
    from:date,until:date.nullable(),minimum:amount,maximum:amount.nullable(),basis:z.enum(["net","gross"]),
    rateBp:bp,includedVatBp:bp,note:z.string().trim().max(240)}).strict(),
  z.object({action:z.literal("close"),id:z.string().uuid(),revision:z.string().uuid(),until:date}).strict(),
  shop.merge(category).extend({action:z.literal("map"),productId:z.string().min(1).max(255)}).strict(),
  z.object({action:z.literal("report")}).strict(),
  z.object({action:z.literal("verify"),key:z.string().min(1).max(1350),amount,
    snapshot:z.string().min(1).max(420),reference:z.string().trim().min(1).max(180),revision:z.string().uuid().nullable()}).strict(),
]);

export async function GET(){
  const user=await getChatGPTUser();
  if(!user)return fail("Komisyon kayıtları için oturum açın.",401);
  try{return respond(await commissionSettings(user.userId));}
  catch{return fail("Komisyon kayıtları okunamadı.",503);}
}

export async function POST(request:Request){
  const user=await getChatGPTUser();
  if(!user)return fail("Komisyon kayıtları için oturum açın.",401);
  if(request.headers.get("origin")!==new URL(request.url).origin)return fail("İstek kaynağı doğrulanamadı.",403);
  if(!request.headers.get("content-type")?.startsWith("application/json"))return fail("İstek biçimi geçersiz.",415);
  if(Number(request.headers.get("content-length"))>8192)return fail("Form çok büyük.",413);
  let input:z.infer<typeof inputSchema>;
  try{
    const body=await request.text();
    if(body.length>8192)return fail("Form çok büyük.",413);
    input=inputSchema.parse(JSON.parse(body));
  }catch{return fail("Komisyon formundaki alanları kontrol edin.",400);}

  const owner=user.userId;
  try{
    if(input.action==="close"){
      const closed=await closeCommissionRule(owner,input.id,input.revision,input.until);
      return closed?respond({saved:true}):fail("Bitiş tarihini ve kaydın hâlâ güncel olduğunu kontrol edin.",409);
    }
    const connections=await listChannels(owner);
    // Yanıt hangi mağaza aktarımlarıyla hesaplandığını da bildirir (#46): panel farklı aktarımla tutar göstermez.
    if(input.action==="report")return respond({results:await readCommissionReport(owner,connections),revisions:storeRevisions(connections)});
    if(input.action==="verify"){
      for(const c of connections)for(const o of c.orders){
        const shipment={...o,account:c.label};
        const line=o.lines?.find(l=>commissionKey(shipment,l)===input.key);
        if(!line)continue;
        if(o.status==="pending"||line.currency&&line.currency!==o.currency)return fail("Sipariş satırı doğrulanamadı.",422);
        if(commissionSnapshot(shipment,line)!==input.snapshot)return fail("Sipariş satırı değişti. Raporu yenileyin.",409);
        return await saveVerifiedCommission(owner,shipment,line,input.amount,input.reference,input.revision)
          ?respond({saved:true}):fail("Kesinti kaydı başka bir oturumda değişti. Raporu yenileyin.",409);
      }
      return fail("Sipariş satırı bulunamadı.",404);
    }
    const connection=connections.find(c=>c.channel===input.channel&&c.label===input.account);
    if(!connection)return fail("Bağlı mağaza bulunamadı.",404);
    if(input.action==="map"){
      if(!connection.products.some(p=>p.id===input.productId))return fail("Ürün mağaza kataloğunda bulunamadı.",404);
      const {action,...mapping}=input;
      await saveCategoryMapping(owner,mapping);
      return respond({saved:true});
    }
    if(input.until!==null&&input.until<=input.from||input.maximum!==null&&input.maximum<=input.minimum){
      return fail("Bitiş, başlangıçtan ve üst fiyat, alt fiyattan büyük olmalı.",422);
    }
    const {action,...rule}=input;
    return await saveCommissionRule(owner,rule)?respond({saved:true},201):
      fail("Aynı mağaza, kategori ve para biriminde çakışan bir dönem veya fiyat aralığı var.",409);
  }catch{return fail("Komisyon işlemi tamamlanamadı. Biraz sonra tekrar deneyin.",503);}
}
