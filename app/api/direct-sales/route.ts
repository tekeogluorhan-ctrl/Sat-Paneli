import type { z } from "zod";
import { authorize, forbidden, ledgerRead } from "@/app/access";
import { needs, permits } from "@/lib/commerce/access";
import { filterDirect } from "@/lib/commerce/access-filter";
import { addDirectProduct, addDirectStock, cancelDirectSale, countPhysicalStock, importStockRows, matchMarketPrice, resetPriceTolerance, resolveStock,
  returnStock, revalueStock, setPriceTolerance, readDirectPanel, recordDirectSale, setDirectProductPrice, setLeadTime, setReplacementCost, StockChanged,
  stockSimulation } from "@/lib/commerce/direct-store";
import { moneyText } from "@/lib/commerce/stock-ledger";
import { readProductMovements } from "@/lib/commerce/stock-store";
import { archiveProduct, CardInUse, deleteProduct } from "@/lib/commerce/product-archive-store";
import { stockMoney } from "@/lib/commerce/panel-commands";
import type { ImportResult } from "@/lib/commerce/stock-import";
import { directCommand } from "@/lib/commerce/panel-commands";
import { PanelError } from "@/lib/commerce/provider-http";
import { readStockSync, triggerStockSync } from "@/lib/commerce/stock-sync";
import { saleSyncData } from "@/lib/commerce/direct-sale";
import { listChannels } from "@/lib/commerce/storage";
import { getDb } from "@/db";
import { directSales } from "@/db/schema";
import { and, eq } from "drizzle-orm";

export const dynamic="force-dynamic";
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{
  "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
}});
const command=directCommand;

const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/**
 * GET: panel. `?movements=<kart>&before=<seq>`: kartın stok hareketleri (sayfalı, yalnız oturum sahibinin kaydı).
 * `?simulate=<kart>&opening=<kuruş>`: kronolojik düzeltme önizlemesi (yazmaz).
 */
export async function GET(request:Request) {
  const auth=await authorize();
  if(auth.kind==="anon")return json({error:"Doğrudan satışları görmek için oturum açın."},401);
  if(auth.kind==="denied")return auth.response;
  const access=auth.access,owner=access.owner;
  const url=new URL(request.url),movements=url.searchParams.get("movements"),simulate=url.searchParams.get("simulate"),saleSync=url.searchParams.get("saleSync");
  // #141 inceleme 4990985142: satış makbuzundaki mağaza teyidi; yalnız bu satışın bağlı ilanları ve onların mağaza sonucu.
  if(saleSync!==null){
    if(!permits(access,needs.direct.saleSync))return forbidden();
    if(!uuidPattern.test(saleSync))return json({error:"İstek geçersiz."},400);
    try{
      const sale=await getDb().select({lines:directSales.lines}).from(directSales).where(and(eq(directSales.owner,owner),eq(directSales.id,saleSync))).get();
      if(!sale)return json({error:"Satış bulunamadı."},404);
      const panel=await ledgerRead(access,()=>readDirectPanel(owner));
      const [stores,status]=await Promise.all([listChannels(owner),readStockSync(owner)]);
      return json({sync:saleSyncData((sale.lines as {sku:string}[]).map(l=>l.sku),stores,panel.storeStock,status)});
    }catch(e){
      if(e instanceof PanelError)return json({error:e.message},e.status);
      return json({error:"Mağaza eşitleme durumu okunamadı."},503);
    }
  }
  // #127: hareketler, düzeltme önizlemesi ve panel ayrı sekme gerekleriyle; panel yalnız açık sekmelerin alanlarıyla döner.
  if(!permits(access,movements!==null?needs.direct.movements:simulate!==null?needs.direct.simulate:needs.direct.read))return forbidden();
  try{
    if(movements!==null){
      const before=url.searchParams.get("before");
      if(!uuidPattern.test(movements)||(before!==null&&!/^[1-9]\d{0,9}$/.test(before)))return json({error:"İstek geçersiz."},400);
      return json(await readProductMovements(owner,movements,before===null?null:Number(before)));
    }
    if(simulate!==null){
      const opening=url.searchParams.get("opening");
      if(!uuidPattern.test(simulate)||(opening!==null&&!stockMoney.safeParse(opening).success))return json({error:"İstek geçersiz."},400);
      const {balance,simulation,pending}=await ledgerRead(access,()=>stockSimulation(owner,simulate,opening));
      const text=(v:bigint|null)=>v===null?null:moneyText(v);
      return json({revision:balance.revision,units:balance.units,resolvable:simulation.resolvable&&simulation.pool.units===BigInt(balance.units),
        pool:{units:Number(simulation.pool.units),value:text(simulation.pool.value),state:simulation.pool.state},current:{value:balance.value,state:balance.costState},
        exits:simulation.exits.map(x=>({id:x.id,state:x.state,recorded:text(x.recorded),simulated:text(x.simulated),difference:text(x.difference)})),
        pending:pending.length});
    }
    return json({panel:filterDirect(access,await ledgerRead(access,()=>readDirectPanel(owner)))});
  }catch(e){
    if(e instanceof PanelError)return json({error:e.message},e.status);
    return json({error:"Doğrudan satış kayıtları yüklenemedi."},503);
  }
}

export async function POST(request:Request) {
  const auth=await authorize();
  if(auth.kind==="anon")return json({error:"Doğrudan satış kaydetmek için oturum açın."},401);
  if(auth.kind==="denied")return auth.response;
  const access=auth.access;
  if(request.headers.get("origin")!==new URL(request.url).origin)return json({error:"İstek kaynağı doğrulanamadı."},403);
  if(!request.headers.get("content-type")?.startsWith("application/json"))return json({error:"İstek biçimi geçersiz."},415);
  if(Number(request.headers.get("content-length"))>24_000)return json({error:"Satış formu çok büyük."},413);
  let input:z.infer<typeof command>;
  try{
    const raw=await request.text();
    if(raw.length>24_000)return json({error:"Satış formu çok büyük."},413);
    input=command.parse(JSON.parse(raw));
  }catch{return json({error:"Ürün kodu, satış tutarı, tarih veya adet geçersiz."},400);}
  // #127: her komut kendi sekmesinin yazma yetkisini ister (satış, iptal/dönüş, stok ve fiyat işlemleri).
  if(!permits(access,needs.directActions[input.action]??"owner"))return forbidden();
  const owner=access.owner;
  const panelOf=async()=>filterDirect(access,await readDirectPanel(owner));
  try{
    let saleId:string|undefined,revision:string|undefined,imported:ImportResult[]|undefined,repeated:boolean|undefined;
    // #136: satış fiziki envanterden düşer; ardından bağlı ilanlar mevcut SKU eşitlemesine alınır. `syncFrom` bu isteğin sunucu
    // zamanıdır: istemci yalnız bu andan sonra yazılmış mağaza sonuçlarını bu satışın eşitlemesi sayar.
    const syncFrom=input.action==="sell"?Date.now():undefined;
    if(input.action==="sell")saleId=await recordDirectSale(owner,input);
    // Satışı iptal et (#106): stok eşitlemesi yalnız stoğa dönüşte tetiklenir (bakiye iptal kaydından türer; tekrar adedi
    // ikinci kez eklemez, eşitleme güncel bakiyeyi yazar). Stoğa dönüşsüz iptal mağaza stoğunu değiştirmez.
    else if(input.action==="cancel-sale"){
      repeated=(await cancelDirectSale(owner,input.id,input.reason,input.restock)).repeated;
      saleId=input.id;
      if(input.restock)triggerStockSync(owner);
      return json({panel:await panelOf(),saleId,repeated});
    }
    else if(input.action==="add-stock")await addDirectStock(owner,input.id,input.revision,input.requestId,input.units,input.totalCost);
    else if(input.action==="count-stock")await countPhysicalStock(owner,input.id,input.revision,input.balance,input.quantity);
    // #112: değer mutabakatı ve kronolojik düzeltme adet değiştirmez; depoya satılabilir dönüş adedi artırır.
    else if(input.action==="revalue-stock")await revalueStock(owner,input.id,input.revision,input.value,input.note);
    else if(input.action==="resolve-stock")await resolveStock(owner,input.id,input.revision,input.openingValue,input.note);
    else if(input.action==="return-stock")await returnStock(owner,input.allocation,input.requestId,input.units,input.sellable,input.note);
    // Tedarik yazmaları kendi UPDATE … RETURNING revizyonunu ayrı alanda döner (#86 inceleme 7580735789); panel ayrıca okunur.
    else if(input.action==="set-replacement")revision=await setReplacementCost(owner,input.id,input.revision,input.replacementCost);
    else if(input.action==="set-lead-time")revision=await setLeadTime(owner,input.id,input.revision,input.leadDays);
    else if(input.action==="set-price")revision=await setDirectProductPrice(owner,input.id,input.revision,input.price);
    else if(input.action==="match-market")revision=await matchMarketPrice(owner,input.id,input.revision,input.total,input.check);
    else if(input.action==="import-stock")imported=await importStockRows(owner,input.rows);
    // Tolerans (#102): yalnız gözden geçirme aralığı; fiyat, stok ve senkron değişmez.
    else if(input.action==="set-tolerance")revision=await setPriceTolerance(owner,input.id,input.revision,input.lowerBp,input.upperBp);
    else if(input.action==="reset-tolerance")revision=await resetPriceTolerance(owner,input.id,input.revision);
    // Kart silme ve arşivleme (#145): stok ve mağaza ilanı değişmez, eşitleme tetiklenmez.
    else if(input.action==="delete-product"){await deleteProduct(owner,input.id,input.revision);return json({panel:await panelOf()});}
    else if(input.action==="archive-product"){
      revision=await archiveProduct(owner,input.id,input.revision,input.archived);
      return json({panel:await panelOf(),revision});
    }
    else await addDirectProduct(owner,input);
    // Maliyet, tedarik ve satış fiyatı güncellemesi adet ve mağaza stokunu değiştirmez; stok senkronu tetiklenmez.
    // Excel sayımı (#100) yalnız en az bir satır yazıldıysa bağlı ilanları mevcut SKU eşitleme akışına alır.
    const priceOnly=input.action==="revalue-stock"||input.action==="resolve-stock"||(input.action==="return-stock"&&!input.sellable)||input.action==="set-replacement"||input.action==="set-lead-time"||input.action==="set-price"||input.action==="match-market"||input.action==="set-tolerance"||input.action==="reset-tolerance";
    if(input.action==="import-stock"?imported!.some(r=>(r.status==="counted"||r.status==="created")&&!r.repeated):!priceOnly)triggerStockSync(owner);
    return json({panel:await panelOf(),saleId,revision,imported,syncFrom});
  }catch(e){
    // İptal çakışmasında (#106) güncel iptal panelle birlikte döner.
    // Stok önizlemesi değiştiyse (#112) güncel bakiye ve panel döner; istemci yeniden onay ister.
    if(e instanceof CardInUse)return json({error:e.message,blockers:e.blockers,panel:await panelOf().catch(()=>undefined)},409);
    if(e instanceof StockChanged)return json({error:e.message,current:e.current,panel:await panelOf().catch(()=>undefined)},409);
    if(e instanceof PanelError&&input.action==="cancel-sale"&&e.status===409)
      return json({error:e.message,panel:await panelOf().catch(()=>undefined)},409);
    if(e instanceof PanelError)return json({error:e.message},e.status);
    return json({error:"Kayıt doğrulanamadı. Aynı formu tekrar gönderin."},503);
  }
}
