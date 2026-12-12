import type { z } from "zod";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { addDirectProduct, addDirectStock, cancelDirectSale, countPhysicalStock, importStockRows, matchMarketPrice, resetPriceTolerance, setPriceTolerance, readDirectPanel, recordDirectSale, setDirectProductCost, setDirectProductPrice, setLeadTime, setReplacementCost } from "@/lib/commerce/direct-store";
import type { ImportResult } from "@/lib/commerce/stock-import";
import { directCommand } from "@/lib/commerce/panel-commands";
import { PanelError } from "@/lib/commerce/provider-http";
import { triggerStockSync } from "@/lib/commerce/stock-sync";

export const dynamic="force-dynamic";
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{
  "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
}});
const command=directCommand;

export async function GET() {
  const user=await getChatGPTUser();
  if(!user)return json({error:"Doğrudan satışları görmek için oturum açın."},401);
  try{return json({panel:await readDirectPanel(user.userId)});}
  catch{return json({error:"Doğrudan satış kayıtları yüklenemedi."},503);}
}

export async function POST(request:Request) {
  const user=await getChatGPTUser();
  if(!user)return json({error:"Doğrudan satış kaydetmek için oturum açın."},401);
  if(request.headers.get("origin")!==new URL(request.url).origin)return json({error:"İstek kaynağı doğrulanamadı."},403);
  if(!request.headers.get("content-type")?.startsWith("application/json"))return json({error:"İstek biçimi geçersiz."},415);
  if(Number(request.headers.get("content-length"))>24_000)return json({error:"Satış formu çok büyük."},413);
  let input:z.infer<typeof command>;
  try{
    const raw=await request.text();
    if(raw.length>24_000)return json({error:"Satış formu çok büyük."},413);
    input=command.parse(JSON.parse(raw));
  }catch{return json({error:"Ürün kodu, satış tutarı, tarih veya adet geçersiz."},400);}
  const owner=user.userId;
  try{
    let saleId:string|undefined,revision:string|undefined,imported:ImportResult[]|undefined,repeated:boolean|undefined;
    if(input.action==="sell")saleId=await recordDirectSale(owner,input);
    // Satışı iptal et (#106): stok eşitlemesi yalnız stoğa dönüşte tetiklenir (bakiye iptal kaydından türer; tekrar adedi
    // ikinci kez eklemez, eşitleme güncel bakiyeyi yazar). Stoğa dönüşsüz iptal mağaza stoğunu değiştirmez.
    else if(input.action==="cancel-sale"){
      repeated=(await cancelDirectSale(owner,input.id,input.reason,input.restock)).repeated;
      saleId=input.id;
      if(input.restock)triggerStockSync(owner);
      return json({panel:await readDirectPanel(owner),saleId,repeated});
    }
    else if(input.action==="add-stock")await addDirectStock(owner,input.id,input.revision,input.units);
    else if(input.action==="count-stock")await countPhysicalStock(owner,input.id,input.revision,input.balance,input.quantity);
    else if(input.action==="set-cost")await setDirectProductCost(owner,input.id,input.revision,input.unitCost);
    // Tedarik yazmaları kendi UPDATE … RETURNING revizyonunu ayrı alanda döner (#86 inceleme 7580735789); panel ayrıca okunur.
    else if(input.action==="set-replacement")revision=await setReplacementCost(owner,input.id,input.revision,input.replacementCost);
    else if(input.action==="set-lead-time")revision=await setLeadTime(owner,input.id,input.revision,input.leadDays);
    else if(input.action==="set-price")revision=await setDirectProductPrice(owner,input.id,input.revision,input.price);
    else if(input.action==="match-market")revision=await matchMarketPrice(owner,input.id,input.revision,input.total,input.check);
    else if(input.action==="import-stock")imported=await importStockRows(owner,input.rows);
    // Tolerans (#102): yalnız gözden geçirme aralığı; fiyat, stok ve senkron değişmez.
    else if(input.action==="set-tolerance")revision=await setPriceTolerance(owner,input.id,input.revision,input.lowerBp,input.upperBp);
    else if(input.action==="reset-tolerance")revision=await resetPriceTolerance(owner,input.id,input.revision);
    else await addDirectProduct(owner,input);
    // Maliyet, tedarik ve satış fiyatı güncellemesi adet ve mağaza stokunu değiştirmez; stok senkronu tetiklenmez.
    // Excel sayımı (#100) yalnız en az bir satır yazıldıysa bağlı ilanları mevcut SKU eşitleme akışına alır.
    const priceOnly=input.action==="set-cost"||input.action==="set-replacement"||input.action==="set-lead-time"||input.action==="set-price"||input.action==="match-market"||input.action==="set-tolerance"||input.action==="reset-tolerance";
    if(input.action==="import-stock"?imported!.some(r=>(r.status==="counted"||r.status==="created")&&!r.repeated):!priceOnly)triggerStockSync(owner);
    return json({panel:await readDirectPanel(owner),saleId,revision,imported});
  }catch(e){
    // İptal çakışmasında (#106) güncel iptal panelle birlikte döner.
    if(e instanceof PanelError&&input.action==="cancel-sale"&&e.status===409)
      return json({error:e.message,panel:await readDirectPanel(owner).catch(()=>undefined)},409);
    if(e instanceof PanelError)return json({error:e.message},e.status);
    return json({error:"Kayıt doğrulanamadı. Aynı formu tekrar gönderin."},503);
  }
}
