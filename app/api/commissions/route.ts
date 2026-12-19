import { storeRevisions } from "@/lib/commerce/sales-lines";
import { authorize, forbidden } from "@/app/access";
import { needs, permits } from "@/lib/commerce/access";
import { commissionKey, commissionSnapshot } from "@/lib/commerce/commission";
import { closeCommissionRule, commissionSettings, readCommissionReport, saveCategoryMapping,
  saveCommissionRule, saveVerifiedCommission } from "@/lib/commerce/commission-store";
import { listChannels } from "@/lib/commerce/storage";
import type { z } from "zod";
import { commissionCommand } from "@/lib/commerce/panel-commands";

export const dynamic="force-dynamic";
const respond=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const fail=(error:string,status:number)=>respond({error},status);
const inputSchema=commissionCommand;

export async function GET(){
  const auth=await authorize(needs.commissions.read);
  if(auth.kind==="anon")return fail("Komisyon kayıtları için oturum açın.",401);
  if(auth.kind==="denied")return auth.response;
  try{return respond(await commissionSettings(auth.access.owner));}
  catch{return fail("Komisyon kayıtları okunamadı.",503);}
}

export async function POST(request:Request){
  const auth=await authorize();
  if(auth.kind==="anon")return fail("Komisyon kayıtları için oturum açın.",401);
  if(auth.kind==="denied")return auth.response;
  if(request.headers.get("origin")!==new URL(request.url).origin)return fail("İstek kaynağı doğrulanamadı.",403);
  if(!request.headers.get("content-type")?.startsWith("application/json"))return fail("İstek biçimi geçersiz.",415);
  if(Number(request.headers.get("content-length"))>8192)return fail("Form çok büyük.",413);
  let input:z.infer<typeof inputSchema>;
  try{
    const body=await request.text();
    if(body.length>8192)return fail("Form çok büyük.",413);
    input=inputSchema.parse(JSON.parse(body));
  }catch{return fail("Komisyon formundaki alanları kontrol edin.",400);}

  // #127: rapor okuma; kural, kategori eşleme, kapatma ve doğrulanmış kesinti kaydı Komisyonlar yazma yetkisi ister.
  if(!permits(auth.access,input.action==="report"?needs.commissions.report:needs.commissions.save))return forbidden();
  const owner=auth.access.owner;
  try{
    if(input.action==="close"){
      const closed=await closeCommissionRule(owner,input.id,input.revision,input.until);
      return closed?respond({saved:true}):fail("Bitiş tarihini ve kaydın hâlâ güncel olduğunu kontrol edin.",409);
    }
    const connections=await listChannels(owner);
    // Yanıt hangi mağaza aktarımlarıyla hesaplandığını da bildirir (#46): panel farklı aktarımla tutar göstermez.
    // #127 inceleme 7852694611: rapor görüntülemede yazmasız hesaplanır; yeni kuralı commission_facts'e sabitleme yalnız
    // Komisyonlar yazma yetkisiyle (sahip ve yazma yetkili üyede mevcut davranış).
    if(input.action==="report")return respond({results:await readCommissionReport(owner,connections,{pin:permits(auth.access,needs.commissions.save)}),
      revisions:storeRevisions(connections)});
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
