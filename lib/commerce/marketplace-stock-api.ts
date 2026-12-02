import { z } from "zod";
import { hepsiburadaHeaders, n11Headers } from "./marketplaces";
import type { Channel, Credentials, Product } from "./model";
import { invalidReply, PanelError, providerJson } from "./provider-http";
import { shopifyGraphQL, trendHeaders } from "./providers";
import type { StockBatch } from "./stock-sync-model";

export type StockTarget = Pick<Product,"id"|"sku"|"barcode"|"price"> & {reported:number; available:number};
type StockWrite = {count:number; skipped:number; batch?:StockBatch};
type BatchState = "pending"|"done"|"failed";
const identifier=z.union([z.string().trim().min(1),z.number().int().safe().positive()]).transform(String);
const stage=z.string().transform(value=>value.trim().toUpperCase());
const trendyol="https://apigw.trendyol.com/integration/";
const n11="https://api.n11.com/ms/product/";
const hepsiburada=(c:Credentials)=>"https://listing-external.hepsiburada.com/listings/merchantid/"+encodeURIComponent(c.account);
const jsonPost=(headers:Record<string,string>,body:unknown)=>({
  method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify(body),
});

const variantStock=z.object({
  id:z.string(),sku:z.string().nullish(),
  inventoryItem:z.object({id:z.string(),tracked:z.boolean(),inventoryLevels:z.object({
    pageInfo:z.object({hasNextPage:z.boolean()}),
    nodes:z.array(z.object({location:z.object({id:z.string(),isActive:z.boolean()}),
      quantities:z.array(z.object({quantity:z.number().int()}))})),
  })}),
});
const shopifyStockNodes=`query StockTargets($ids:[ID!]!) {
  nodes(ids:$ids) { ... on ProductVariant { id sku inventoryItem { id tracked inventoryLevels(first:2) {
    pageInfo { hasNextPage } nodes { location { id isActive } quantities(names:["available"]) { quantity } }
  } } } }
}`;
const shopifySetStock=`mutation SetPanelStock($input:InventorySetQuantitiesInput!,$key:String!) {
  inventorySetQuantities(input:$input) @idempotent(key:$key) {
    inventoryAdjustmentGroup { createdAt } userErrors { code }
  }
}`;

async function writeShopify(c:Credentials, targets:StockTarget[], nonce:string):Promise<StockWrite> {
  const query=await shopifyGraphQL(c);
  const {nodes}=z.object({nodes:z.array(variantStock.nullable())}).parse(
    await query(shopifyStockNodes,{ids:targets.map(t=>t.id)}),
  );
  const variants=new Map(nodes.flatMap(item=>item?[[item.id,item] as const]:[]));
  const quantities=targets.flatMap(target=>{
    const variant=variants.get(target.id);
    const item=variant?.inventoryItem;
    const levels=item?.inventoryLevels;
    const active=levels?.nodes.filter(level=>level.location.isActive)??[];
    const current=active[0]?.quantities[0]?.quantity;
    // The storefront count must represent one verified selling location.
    if(variant?.sku?.trim()!==target.sku||!item?.tracked||levels?.pageInfo.hasNextPage||active.length!==1||current!==target.reported)return [];
    return [{inventoryItemId:item.id,locationId:active[0].location.id,quantity:target.available,changeFromQuantity:current}];
  });
  if(!quantities.length)throw new PanelError("Shopify stoğu değişti veya ürünler tek bir aktif stok konumuna bağlı değil.",409);
  const result=z.object({inventorySetQuantities:z.object({inventoryAdjustmentGroup:z.object({createdAt:z.string()}).nullish(),
    userErrors:z.array(z.object({code:z.string().nullish()}))})}).parse(await query(shopifySetStock,{
      input:{name:"available",reason:"correction",quantities},key:nonce,
    })).inventorySetQuantities;
  if(result.userErrors.some(error=>error.code==="CHANGE_FROM_QUANTITY_STALE"))
    throw new PanelError("Shopify stoğu işlem sırasında değişti. Yeni aktarımda tekrar denenecek.",409);
  if(result.userErrors.length||!result.inventoryAdjustmentGroup)throw new PanelError("Shopify stok güncellemesini reddetti. Stok yazma iznini ve konumu kontrol edin.",422);
  return {count:quantities.length,skipped:targets.length-quantities.length};
}

export async function writeMarketplaceStock(channel:Channel,c:Credentials,targets:StockTarget[],nonce:string):Promise<StockWrite> {
  if(channel==="shopify")return writeShopify(c,targets,nonce);
  if(channel==="trendyol"){
    const items=targets.flatMap(t=>t.barcode?[{barcode:t.barcode,quantity:t.available}]:[]);
    if(!items.length)throw new PanelError("Trendyol stok yazımı için ilanın barkodu gerekli.",422);
    const {batchRequestId}=z.object({batchRequestId:identifier}).parse(await providerJson(
      trendyol+"inventory/sellers/"+c.account+"/products/price-and-inventory",
      jsonPost({...trendHeaders(c),storeFrontCode:"TR"},{items}),
    ));
    return {count:items.length,skipped:targets.length-items.length,batch:{kind:"trendyol",id:batchRequestId,count:items.length}};
  }
  if(channel==="n11"){
    const skus=targets.map(t=>({stockCode:t.sku,quantity:t.available}));
    const result=z.object({id:identifier.optional(),status:stage}).parse(await providerJson(n11+"tasks/price-stock-update",
      jsonPost(n11Headers(c),{payload:{integrator:"Ticaret Entegre Paneli",skus}})));
    if(result.status==="REJECT")throw new PanelError("n11 stok güncellemesini reddetti.",422);
    if(!result.id)throw invalidReply();
    return {count:skus.length,skipped:0,batch:{kind:"n11",id:result.id,count:skus.length}};
  }

  const stockOnly=targets.filter(t=>t.reported!==0||t.available===0);
  const restock=stockOnly.length===0;
  const items=(restock?targets:stockOnly).flatMap(t=>{
    if(restock&&(t.price===null||t.price<=0))return [];
    const item={hepsiburadaSku:t.id,merchantSku:t.sku,availableStock:t.available};
    return [restock?{...item,price:t.price}:item];
  });
  if(!items.length)throw new PanelError("Hepsiburada’da sıfır stoktan açılacak ilanın geçerli satış fiyatı gerekli.",422);
  // Hepsiburada requires the existing price when reopening a zero-stock listing.
  const route=restock?"inventory-uploads":"stock-uploads";
  const {id}=z.object({id:identifier}).parse(await providerJson(hepsiburada(c)+"/"+route,jsonPost(hepsiburadaHeaders(c),items)));
  return {count:items.length,skipped:targets.length-items.length,
    batch:{kind:restock?"hepsiburada-inventory":"hepsiburada-stock",id,count:items.length}};
}

const declined=new Set(["FAIL","FAILED","ERROR","REJECT","REJECTED"]);
const succeeded=new Set(["SUCCESS","SUCCEEDED"]);
function itemStates(items:string[], count:number):BatchState {
  if(items.some(state=>!declined.has(state)&&!succeeded.has(state)))return "pending";
  if(items.length<count)return "pending";
  return items.some(state=>declined.has(state))?"failed":"done";
}

export async function checkMarketplaceBatch(c:Credentials,batch:StockBatch):Promise<BatchState> {
  const id=encodeURIComponent(batch.id);
  if(batch.kind==="trendyol"){
    const result=z.object({status:stage.optional(),items:z.array(z.object({status:stage, failureReasons:z.array(z.unknown()).optional()})).optional()})
      .parse(await providerJson(trendyol+"product/sellers/"+c.account+"/products/batch-requests/"+id,
        {headers:{...trendHeaders(c),storeFrontCode:"TR"}}));
    if(result.status&&declined.has(result.status))return "failed";
    return itemStates((result.items??[]).map(item=>item.failureReasons?.length?"FAILED":item.status),batch.count);
  }
  if(batch.kind==="n11"){
    const result=z.object({status:stage,skus:z.object({content:z.array(z.object({status:stage}))}).nullish()}).parse(
      await providerJson(n11+"task-details/page-query",jsonPost(n11Headers(c),{
        taskId:Number(batch.id),pageable:{page:0,size:1000},
      })),
    );
    if(declined.has(result.status))return "failed";
    return result.status==="PROCESSED"?itemStates(result.skus?.content.map(item=>item.status)??[],batch.count):"pending";
  }
  const route=batch.kind==="hepsiburada-stock"?"stock-uploads":"inventory-uploads";
  const result=z.preprocess(value=>value&&typeof value==="object"
    ?Object.fromEntries(Object.entries(value).map(([key,val])=>[key.toLowerCase(),val])):value,
    z.object({status:stage,errors:z.array(z.unknown()).nullish()})).parse(await providerJson(
      hepsiburada(c)+"/"+route+"/id/"+id,{headers:hepsiburadaHeaders(c)},
    ));
  if(declined.has(result.status))return "failed";
  if(result.status!=="DONE")return "pending";
  return result.errors?.length?"failed":"done";
}
