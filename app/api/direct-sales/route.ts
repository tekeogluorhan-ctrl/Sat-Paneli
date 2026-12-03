import { z } from "zod";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { addDirectProduct, addDirectStock, countPhysicalStock, readDirectPanel, recordDirectSale, setDirectProductCost } from "@/lib/commerce/direct-store";
import { maxDirectLines, maxDirectStock } from "@/lib/commerce/direct-sale";
import { salesChannelIds } from "@/lib/commerce/model";
import { maxMoney, maxUnits } from "@/lib/commerce/profit";
import { PanelError } from "@/lib/commerce/provider-http";
import { triggerStockSync } from "@/lib/commerce/stock-sync";

export const dynamic="force-dynamic";
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{
  "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
}});
const uuid=z.string().uuid();
const amount=z.number().int().nonnegative().max(maxMoney);
const units=z.number().int().min(1).max(maxUnits);
const command=z.discriminatedUnion("action",[
  z.object({action:z.literal("add-product"),id:uuid,sku:z.string().trim().min(1).max(150),
    name:z.string().trim().min(1).max(180),barcode:z.string().trim().max(100),
    quantity:z.number().int().nonnegative().max(maxDirectStock),price:amount,unitCost:amount.nullable()}).strict(),
  z.object({action:z.literal("add-stock"),id:uuid,revision:uuid,units}).strict(),
  z.object({action:z.literal("set-cost"),id:uuid,revision:uuid,unitCost:amount.nullable()}).strict(),
  z.object({action:z.literal("count-stock"),id:uuid,revision:uuid,balance:z.number().int().safe(),
    quantity:z.number().int().nonnegative().max(maxDirectStock)}).strict(),
  z.object({action:z.literal("sell"),id:uuid,
    source:z.object({channel:z.enum(salesChannelIds),account:z.string().min(1).max(255)}).strict(),
    currency:z.string().regex(/^[A-Z]{3}$/),date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    lines:z.array(z.object({productId:z.string().min(1).max(400),units,price:amount,
      vatBp:z.number().int().min(0).max(10_000).nullable(),unitCost:amount.nullable()}).strict())
      .min(1).max(maxDirectLines).refine(lines=>new Set(lines.map(line=>line.productId)).size===lines.length),
  }).strict(),
]);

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
    let saleId:string|undefined;
    if(input.action==="sell")saleId=await recordDirectSale(owner,input);
    else if(input.action==="add-stock")await addDirectStock(owner,input.id,input.revision,input.units);
    else if(input.action==="count-stock")await countPhysicalStock(owner,input.id,input.revision,input.balance,input.quantity);
    else if(input.action==="set-cost")await setDirectProductCost(owner,input.id,input.revision,input.unitCost);
    else await addDirectProduct(owner,input);
    // Maliyet güncellemesi adet ve mağaza stokunu değiştirmez; stok senkronu tetiklenmez.
    if(input.action!=="set-cost")triggerStockSync(owner);
    return json({panel:await readDirectPanel(owner),saleId});
  }catch(e){
    if(e instanceof PanelError)return json({error:e.message},e.status);
    return json({error:"Kayıt doğrulanamadı. Aynı formu tekrar gönderin."},503);
  }
}
