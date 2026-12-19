import { z } from "zod";
import { invalidReply, PanelError, providerJson } from "./provider-http";
import { loadHepsiburada, loadHepsiburadaOrderDetail, loadN11, loadN11OrderDetail } from "./marketplaces";
import { allCursorPages, allPages, shopifyContact, shopifyOrderDetail, trendyolOrderDetail, type OrderDetailData } from "./order-detail";
export { PanelError } from "./provider-http";
import { minor, type SalesLine } from "./management";
import { type Channel, type Credentials, type Order, type Product, type Snapshot, type Status, since } from "./model";

const limit = 400;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const id = z.union([z.string().min(1), z.number()]).transform(String);
const optNumber = z.union([z.number(), z.string().trim().min(1)]).nullish().transform(v => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
});
const currency = z.string().regex(/^[A-Z]{3}$/);
const short = (s: string | undefined | null, n = 150) => (s ?? "").slice(0,n).trim();
const schemaCreds = z.object({
  account: z.string().trim().min(1).max(255),
  key: z.string().trim().min(1).max(512),
  secret: z.string().trim().min(1).max(1024),
});
export function validateCredentials(channel: Channel, input: unknown): Credentials {
  const parsed = schemaCreds.safeParse(input);
  if (!parsed.success) throw new PanelError("Mağaza bilgilerini ve iki API alanını doldurun.");
  const data = parsed.data;
  if (channel === "trendyol") {
    if (!/^\d{1,18}$/.test(data.account) || /[^\x21-\x7E]/.test(data.key + data.secret) || data.key.includes(":")) {
      throw new PanelError("Sayısal satıcı ID’sini ve Trendyol API bilgilerini kontrol edin.");
    }
  } else if (channel === "hepsiburada") {
    if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(data.account) ||
        !/^[!-~]+$/.test(data.secret) || !/^[ -~]{1,150}$/.test(data.key)) {
      throw new PanelError("Hepsiburada satıcı ID, servis anahtarı ve entegratör adını kontrol edin.");
    }
    data.account=data.account.toLowerCase();
  } else if (channel === "n11") {
    if (!/^\d{1,18}$/.test(data.account) || !/^[!-~]+$/.test(data.key+data.secret)) {
      throw new PanelError("n11 sayısal satıcı ID, AppKey ve AppSecret bilgilerini kontrol edin.");
    }
    data.account=data.account.replace(/^0+(?=\d)/,"");
  } else {
    const host = data.account.toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "");
    const slug = host.replace(/\.myshopify\.com$/, "");
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) {
      throw new PanelError("Mağazanızın magaza.myshopify.com biçimindeki Shopify adresini girin.");
    }
    data.account = slug + ".myshopify.com";
  }
  return data;
}
const quantity = z.number().int().nonnegative();
const tyLine = z.object({
  lineId:id.optional(), productName:z.string().nullish(), stockCode:z.string().nullish(),
  barcode:id.nullish(), quantity:quantity.optional(), lineUnitPrice:optNumber, vatRate:optNumber, currencyCode:currency.optional(),
  orderLineItemStatusName:z.string().nullish(), productCategoryId:id.nullish(),
  discountDetails:z.array(z.object({lineItemPrice:optNumber})).optional(),
});
const tyClaim = z.object({
  orderNumber:id, orderOutboundPackageId:id.nullish(),
  items:z.array(z.object({claimItems:z.array(z.object({
    id, orderLineItemId:id, claimItemStatus:z.object({name:z.string()}),
  }))})),
});
export const trendHeaders=(c:Credentials)=>({Accept:"application/json",Authorization:"Basic "+btoa(c.key+":"+c.secret),"User-Agent":c.account+" - SelfIntegration"});
const trendApi="https://apigw.trendyol.com/integration/";
type AcceptedClaims=Map<string,Set<string>>;
async function trendReturns(account:string, headers:HeadersInit, start:number, end:number):Promise<{claims:AcceptedClaims;complete:boolean}> {
  const claims:AcceptedClaims=new Map();
  for(let page=0;page<6;page++){
    const url=new URL(trendApi+"order/sellers/"+account+"/claims");
    url.search=new URLSearchParams({startDate:String(start),endDate:String(end),size:"100",page:String(page),claimItemStatus:"Accepted"}).toString();
    const res=z.object({content:z.array(tyClaim),totalPages:z.number()}).parse(await providerJson(url,{headers}));
    for(const item of res.content)for(const group of item.items)for(const claim of group.claimItems){
      if(claim.claimItemStatus.name!=="Accepted")continue;
      const key=JSON.stringify([item.orderNumber,item.orderOutboundPackageId??null,claim.orderLineItemId]);
      const ids=claims.get(key)??new Set<string>();ids.add(claim.id);claims.set(key,ids);
    }
    if(page+1>=res.totalPages)return {claims,complete:true};
  }
  return {claims,complete:false};
}
export function trendSalesLine(l:z.infer<typeof tyLine>, fallback:string, raw:string, returns:number|null, expected?:string):SalesLine {
  const ordered=l.quantity??0;
  const status=l.orderLineItemStatusName||raw;
  const cancelled=["Cancelled","Canceled","UnSupplied"].includes(raw)||["Cancelled","Canceled","UnSupplied"].includes(status);
  const returned=status==="Returned"||raw==="Returned";
  const units=cancelled||returned?0:l.quantity===undefined||returns===null?null:Math.max(0,ordered-returns);
  const detail=l.discountDetails;
  const sum=detail?.length===ordered&&detail.every(d=>d.lineItemPrice!==null)
    ?detail.reduce((total,d)=>total+d.lineItemPrice!,0):l.lineUnitPrice===null?null:l.lineUnitPrice*ordered;
  const net=(gross:number|null)=>gross===null||l.vatRate===null||l.vatRate<0||expected&&l.currencyCode&&l.currencyCode!==expected?null:minor(gross/(1+l.vatRate/100));
  const varies=detail?.length===ordered&&new Set(detail.map(d=>d.lineItemPrice)).size>1;
  const category=l.productCategoryId?{id:l.productCategoryId,name:l.productCategoryId}:undefined;
  return {category,commissionAdjusted:returned||Boolean(returns),
    commissionGross:units&&units===ordered&&sum!==null&&sum>=0?minor(sum):null,id:l.lineId??fallback,sku:short(l.stockCode),name:short(l.productName),barcode:l.barcode??undefined,currency:l.currencyCode,ordered:cancelled?0:ordered,units,
    stockUnits:cancelled||returned?0:l.quantity??null,
    sales:units===0?0:units===null||sum===null||(units!==ordered&&varies)?null:net(sum*units/ordered),shippedValue:cancelled?0:net(sum)};
}
export async function importTrendFreight(credentials:Credentials,serial:string,orderNumber:string,parcel:string) {
  const c=validateCredentials("trendyol",credentials);
  const results: z.infer<typeof cargoLine>[]=[];
  for(let page=0;page<4;page++){
    const url=new URL(trendApi+"finance/che/sellers/"+c.account+"/cargo-invoice/"+encodeURIComponent(serial)+"/items");
    url.search=new URLSearchParams({page:String(page),size:"500"}).toString();
    const res=z.object({content:z.array(cargoLine),totalPages:z.number()}).parse(await providerJson(url,{headers:trendHeaders(c)}));
    results.push(...res.content.filter(row=>row.orderNumber===orderNumber&&row.parcelUniqueId===parcel&&row.shipmentPackageType==="Gönderi Kargo Bedeli"));
    if(page+1>=res.totalPages)return results;
  }
  throw new PanelError("Fatura tam okunamadı. Doğrulanmış gideri elle girin.",422);
}
const cargoLine=z.object({orderNumber:id,parcelUniqueId:id,shipmentPackageType:z.string(),amount:z.number()});
const tyOrder = z.object({
  shipmentPackageId: id.optional(), id: id.optional(), orderNumber: id, orderDate: z.number(),
  packageTotalPrice: optNumber, currencyCode: currency, shipmentPackageStatus: z.string().optional(), status: z.string().optional(),
  cargoTrackingNumber:id.nullish(), lines:z.array(tyLine).optional(), lastModifiedDate:z.number().optional(),
  createdBy:z.string().nullish(),originPackageIds:z.array(id).nullish(),
});
const tyProduct = z.object({
  title: z.string(), categoryId:id.nullish(), categoryName:z.string().nullish(), variants: z.array(z.object({
    variantId: id.optional(), barcode: id.optional(), stockCode: z.string().nullish(),
    stock: z.object({quantity:optNumber}).nullish(), price: z.object({salePrice:optNumber}).nullish(),
    archived: z.boolean().optional(),
  })),
});
const tyMap: Record<string,Status> = {
  Created:"new", Picking:"preparing", Invoiced:"preparing", Shipped:"shipped", AtCollectionPoint:"shipped",
  Delivered:"delivered", UnDelivered:"failed", Returned:"returned", Cancelled:"cancelled", UnSupplied:"cancelled",
  Awaiting:"pending", Verified:"pending",
};
async function loadTrendyol(c: Credentials, now: number): Promise<Snapshot> {
  const headers = trendHeaders(c);
  const base = trendApi;
  const start = since(now,14);
  const orders = new Map<string,Order>(), products = new Map<string,Product>();
  const packages=new Map<string,z.infer<typeof tyOrder>>();
  let partial = false, reportPartial=false;
  const refunds=await trendReturns(c.account,headers,start,now).catch(()=>({claims:new Map<string,Set<string>>(),complete:false}));
  reportPartial=!refunds.complete;
  let cursor: string | null = null;
  for (let page = 0; page < 2; page++) {
    const url = new URL(base + "order/sellers/" + c.account + "/orders/stream");
    url.searchParams.set("size","200");
    url.searchParams.set("lastModifiedStartDate",String(start));
    url.searchParams.set("lastModifiedEndDate",String(now));
    if (cursor) url.searchParams.set("nextCursor", cursor);
    const res = z.object({content:z.array(tyOrder),hasMore:z.boolean(),nextCursor:z.string().nullish()}).parse(await providerJson(url,{headers}));
    for (const row of res.content) {
      const identifier=row.shipmentPackageId??row.id;
      if(!identifier)throw invalidReply();
      const previous=packages.get(identifier);
      if(!previous||(row.lastModifiedDate??0)>=(previous.lastModifiedDate??0))packages.set(identifier,row);
    }
    if (!res.hasMore) break;
    if (page === 1) { partial = true; break; }
    if (!res.nextCursor || cursor === res.nextCursor) throw invalidReply();
    cursor = res.nextCursor;
    await pause(5000);
  }
  const replaced=new Set<string>();
  for(const row of packages.values()){
    if(!row.createdBy||!["split","cancel","transfer"].includes(row.createdBy))continue;
    for(const parent of row.originPackageIds??[]) {
      if(parent!==(row.shipmentPackageId??row.id))replaced.add(JSON.stringify([row.orderNumber,parent]));
    }
  }
  for(const [identifier,row] of packages){
    const raw=row.shipmentPackageStatus||row.status||"";
    // Trendyol returns the local order timestamp as a UTC epoch value.
    const at=row.orderDate-3*3600000;
    if(at<start||at>now||raw==="UnPacked"||replaced.has(JSON.stringify([row.orderNumber,identifier])))continue;
    const line=row.lines?.[0];
    const lineReturns=(lineId:string|undefined)=>{
      if(!refunds.complete||!lineId)return null;
      const precise=refunds.claims.get(JSON.stringify([row.orderNumber,identifier,lineId]));
      const unassigned=refunds.claims.get(JSON.stringify([row.orderNumber,null,lineId]));
      return unassigned?.size?null:precise?.size??0;
    };
    orders.set(identifier,{id:identifier,number:row.orderNumber,channel:"trendyol",at,
      amount:row.packageTotalPrice,currency:row.currencyCode,status:tyMap[raw]||"other",raw:short(raw),
      title:short(line?.productName),sku:short(line?.stockCode),parcel:row.cargoTrackingNumber??undefined,
      trackingNumber:row.cargoTrackingNumber??undefined,
      lines:row.lines?.map((l,i)=>trendSalesLine(l,"line-"+i,raw,lineReturns(l.lineId),row.currencyCode))});
  }
  const stockOrdersPartial=partial;
  for (let page = 0; page < 4; page++) {
    const url = new URL(base + "product/sellers/" + c.account + "/products/approved");
    url.searchParams.set("page",String(page)); url.searchParams.set("size","100");
    const res = z.object({ content:z.array(tyProduct),totalPages:z.number() }).parse(await providerJson(url,{headers}));
    for (const row of res.content) {
      for (const variant of row.variants) {
        if (variant.archived) continue;
        const identifier = variant.variantId || variant.barcode;
        if (!identifier) throw invalidReply();
        if (products.size === limit && !products.has(identifier)) { partial = true; continue; }
        products.set(identifier,{ id:identifier,channel:"trendyol",name:short(row.title),sku:short(variant.stockCode),
          quantity:variant.stock?.quantity ?? null,price:variant.price?.salePrice ?? null,currency:"TRY",barcode:variant.barcode,
          category:row.categoryId?{id:row.categoryId,name:short(row.categoryName)||row.categoryId}:undefined });
      }
    }
    if (page+1 >= res.totalPages) break;
    if (page === 3 || products.size === limit) { partial=true; break; }
  }
  return { orders:[...orders.values()],products:[...products.values()],partial,reportPartial,stockOrdersPartial };
}
const shopMoneyFields="{shopMoney{amount currencyCode}}";
const pageFields="pageInfo{hasNextPage endCursor}";
const shopLineFields="id title sku quantity currentQuantity variant{id} originalTotalSet"+shopMoneyFields+
  " taxLines{priceSet"+shopMoneyFields+"} discountAllocations{allocatedAmountSet"+shopMoneyFields+"} priceAfterAllDiscountsBeforeTaxesSet"+shopMoneyFields;
const queryOrders = 'query Orders($cursor:String,$filter:String!) { orders(first:25,after:$cursor,sortKey:CREATED_AT,reverse:true,query:$filter) { nodes { id name createdAt processedAt updatedAt cancelledAt test displayFinancialStatus displayFulfillmentStatus currentTotalPriceSet { shopMoney { amount currencyCode } } currentShippingPriceSet { shopMoney { amount currencyCode } } fulfillments(first:6) { id trackingInfo(first:2) { company number } } lineItems(first:10) { nodes { '+shopLineFields+' } '+pageFields+' } } '+pageFields+' } }';
const queryLines='query OrderLines($id:ID!,$cursor:String){order(id:$id){lineItems(first:75,after:$cursor){nodes{'+shopLineFields+'} '+pageFields+'}}}';
const queryRefundAdjustments="query OrderAdjustments($id:ID!){order(id:$id){refunds{orderAdjustments(first:1){nodes{id}}}}}";
const queryProducts = 'query Products($cursor:String) { shop { currencyCode } productVariants(first:100,after:$cursor,query:"product_status:ACTIVE") { nodes { id displayName price inventoryQuantity inventoryItem { sku tracked } product { category { id name } } } pageInfo { hasNextPage endCursor } } }';
const pageInfo = z.object({hasNextPage:z.boolean(),endCursor:z.string().nullable()});
const moneyBag=z.object({shopMoney:z.object({amount:optNumber,currencyCode:currency})});
const shopLine=z.object({id:z.string(),title:z.string(),sku:z.string().nullish(),quantity,
  currentQuantity:quantity,variant:z.object({id:z.string()}).nullish(),originalTotalSet:moneyBag,
  priceAfterAllDiscountsBeforeTaxesSet:moneyBag,taxLines:z.array(z.object({priceSet:moneyBag})).optional(),discountAllocations:z.array(z.object({allocatedAmountSet:moneyBag}))});
const shopLines=z.object({nodes:z.array(shopLine),pageInfo});
const spOrder = z.object({
  id:z.string(), name:z.string(), createdAt:z.string().datetime({offset:true}), cancelledAt:z.string().nullable(),
  processedAt:z.string().datetime({offset:true}).nullish(),updatedAt:z.string().datetime({offset:true}).optional(),
  test:z.boolean(), displayFinancialStatus:z.string().nullable(), displayFulfillmentStatus:z.string(),
  currentTotalPriceSet:moneyBag,currentShippingPriceSet:moneyBag,lineItems:shopLines,
  // #104 inceleme: gönderi kimlikleri ve takip bilgisi. Sorgu 6 gönderi ister: ilk 5'i saklanır, altıncının varlığı
  // "başka gönderi var" işaretidir (`shipmentsMore`); hepsi sipariş detayında canlı okunur.
  fulfillments:z.array(z.object({id:z.string(),trackingInfo:z.array(z.object({company:z.string().nullish(),number:z.string().nullish()})).nullish()})).nullish(),
});
export const shopShipmentLimit=5;
/** Shopify gönderileri: ilk 5 gönderinin fulfillment kimliği, ilk dolu takip numarası ve firması. */
export function shopShipments(rows:z.infer<typeof spOrder>["fulfillments"]):Order["shipments"] {
  if(!rows?.length)return undefined;
  return rows.slice(0,shopShipmentLimit).map(f=>{
    const info=(f.trackingInfo??[]).find(t=>t.number?.trim());
    return {id:f.id,...(info?.number?{trackingNumber:short(info.number.trim())}:{}),...(info?.company?{carrier:short(info.company)}:{})};
  });
}
export function shopSalesLine(l:z.infer<typeof shopLine>, expected:string, status:Status):SalesLine{
  const cancelled=status==="cancelled", returned=status==="returned";
  const ordered=cancelled?0:l.quantity, units=cancelled?0:l.currentQuantity;
  const current=l.priceAfterAllDiscountsBeforeTaxesSet.shopMoney, original=l.originalTotalSet.shopMoney;
  const discounts=l.discountAllocations.map(d=>d.allocatedAmountSet.shopMoney);
  const shippedValue=original.currencyCode===expected&&original.amount!==null&&discounts.every(d=>d.currencyCode===expected&&d.amount!==null)
    ?minor(Math.max(0,original.amount-discounts.reduce((n,d)=>n+d.amount!,0))):null;
  const sales=cancelled||returned?0:current.currencyCode===expected?minor(current.amount):null;
  const taxes=l.taxLines?.map(t=>t.priceSet.shopMoney)??null;
  const commissionGross=!cancelled&&!returned&&sales!==null&&units===ordered&&taxes?.every(t=>t.currencyCode===expected&&t.amount!==null)
    ?minor(current.amount!+taxes.reduce((sum,t)=>sum+t.amount!,0)):null;
  return {id:l.id,name:short(l.title),sku:short(l.sku),variant:l.variant?.id,ordered,units,currency:current.currencyCode,
    sales,shippedValue:cancelled?0:shippedValue,commissionGross,commissionAdjusted:returned||units<ordered};
}
export async function allShopLines(initial:z.infer<typeof shopLines>, next:(cursor:string)=>Promise<z.infer<typeof shopLines>>) {
  let page=initial;
  const lines=new Map(page.nodes.map(l=>[l.id,l]));
  const seen=new Set<string>();
  while(page.pageInfo.hasNextPage){
    const cursor=page.pageInfo.endCursor;
    if(!cursor||seen.has(cursor))throw invalidReply();
    seen.add(cursor);page=await next(cursor);
    for(const line of page.nodes)lines.set(line.id,line);
  }
  return [...lines.values()];
}
const spProduct = z.object({
  id:z.string(), displayName:z.string(), price:optNumber, inventoryQuantity:optNumber,
  inventoryItem:z.object({sku:z.string().nullish(),tracked:z.boolean()}),
  product:z.object({category:z.object({id:z.string(),name:z.string()}).nullish()}).nullish(),
});
const statusShopify = (cancelled: boolean, financial: string | null, fulfillment: string): Status => {
  if (cancelled || financial === "VOIDED") return "cancelled";
  if (financial === "REFUNDED") return "returned";
  if (financial === "PENDING" || financial === "AUTHORIZED" || financial === "EXPIRED") return "pending";
  const map: Record<string,Status> = { FULFILLED:"fulfilled", PARTIALLY_FULFILLED:"preparing", IN_PROGRESS:"preparing",
    UNFULFILLED:"new", ON_HOLD:"pending", SCHEDULED:"preparing", OPEN:"new" };
  return map[fulfillment] || "other";
};
export async function shopifyGraphQL(c: Credentials) {
  const base = "https://" + c.account;
  const token = z.object({access_token:z.string().min(1)}).parse(await providerJson(base+"/admin/oauth/access_token",{
    method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({grant_type:"client_credentials",client_id:c.key,client_secret:c.secret}).toString(),
  })).access_token;
  /**
   * partial: korunan alan reddedilse de dönen izinli alanlar kullanılır (yalnızca salt okunur ayrıntı için).
   * denied: izin reddinde gösterilecek işlem özel mesaj (#120 ürün yazma izni).
   */
  return async function query(document: string, variables: Record<string,unknown>, options: {partial?: boolean; denied?: string} = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = z.object({data:z.unknown(),errors:z.array(z.object({extensions:z.object({code:z.string().optional()}).optional()})).optional()})
        .parse(await providerJson(base+"/admin/api/2026-10/graphql.json", {
          method:"POST",headers:{"Content-Type":"application/json","X-Shopify-Access-Token":token},
          body:JSON.stringify({query:document,variables}),
        }));
      if (!res.errors?.length) return res.data;
      const codes = res.errors.map(e => e.extensions?.code);
      if (codes.includes("THROTTLED") && attempt === 0) { await pause(3500); continue; }
      if (codes.includes("THROTTLED")) throw new PanelError("Shopify istek sınırına ulaşıldı. Biraz sonra tekrar deneyin.",429);
      if (options.partial) return res.data ?? null;
      if (codes.includes("ACCESS_DENIED")) throw new PanelError(options.denied ?? "Shopify API izni eksik. Uygulamanın sipariş, ürün ve stok izinlerini kontrol edin.",422);
      throw invalidReply();
    }
    throw invalidReply();
  }
}
async function loadShopify(c: Credentials, now: number): Promise<Snapshot> {
  const query=await shopifyGraphQL(c);
  const orders = new Map<string,Order>(), products = new Map<string,Product>();
  const filter = "created_at:>='" + new Date(since(now,14)).toISOString() + "'";
  let cursor: string | null = null, partial=false, reportPartial=false;
  for (let page=0; page<16; page++) {
    const { orders:connection } = z.object({ orders:z.object({ nodes:z.array(spOrder),pageInfo }) }).parse(await query(queryOrders,{cursor,filter}));
    for (const row of connection.nodes) {
      if (row.test) continue;
      const line=row.lineItems.nodes[0];
      const money=row.currentTotalPriceSet.shopMoney;
      const status=statusShopify(!!row.cancelledAt,row.displayFinancialStatus,row.displayFulfillmentStatus);
      let lines:SalesLine[];
      try{
        const all=await allShopLines(row.lineItems,async after=>z.object({order:z.object({lineItems:shopLines})})
          .parse(await query(queryLines,{id:row.id,cursor:after})).order.lineItems);
        lines=all.map(l=>shopSalesLine(l,money.currencyCode,status));
      }catch{reportPartial=true;lines=[];}
      if(lines.length&&row.displayFinancialStatus==="PARTIALLY_REFUNDED"){
        const unassigned=await query(queryRefundAdjustments,{id:row.id}).then(reply=>
          z.object({order:z.object({refunds:z.array(z.object({orderAdjustments:z.object({nodes:z.array(z.object({id:z.string()}))})}))})})
            .parse(reply).order.refunds.some(refund=>refund.orderAdjustments.nodes.length>0)).catch(()=>true);
        lines=lines.map(l=>unassigned&&l.units!==0
          ?{...l,sales:null,commissionGross:null,commissionAdjusted:true,commissionVersion:row.updatedAt}
          :l.commissionAdjusted?{...l,commissionVersion:row.updatedAt}:l);
      }
      const shipping=row.currentShippingPriceSet.shopMoney;
      orders.set(row.id,{id:row.id,number:short(row.name),channel:"shopify",at:Date.parse(row.createdAt),amount:money.amount,
        currency:money.currencyCode,status,lines,commissionAt:row.processedAt?Date.parse(row.processedAt):undefined,customerShipping:shipping.currencyCode===money.currencyCode?shipping.amount:null,
        raw:[row.displayFinancialStatus,row.displayFulfillmentStatus].filter(Boolean).join(" / "),title:short(line?.title),sku:short(line?.sku),
        shipments:shopShipments(row.fulfillments),...((row.fulfillments?.length??0)>shopShipmentLimit?{shipmentsMore:true}:{})});
    }
    if (!connection.pageInfo.hasNextPage) break;
    if (!connection.pageInfo.endCursor || cursor === connection.pageInfo.endCursor) throw invalidReply();
    cursor=connection.pageInfo.endCursor;
    if (page===15) partial=true;
  }
  const stockOrdersPartial=partial;
  cursor=null;
  for (let page=0;page<4;page++) {
    const {shop,productVariants:connection} = z.object({shop:z.object({currencyCode:currency}),productVariants:z.object({ nodes:z.array(spProduct),pageInfo })}).parse(await query(queryProducts,{cursor}));
    for (const row of connection.nodes) products.set(row.id,{id:row.id,channel:"shopify",name:short(row.displayName),sku:short(row.inventoryItem.sku),
      quantity:row.inventoryItem.tracked ? row.inventoryQuantity : null,price:row.price,currency:shop.currencyCode,category:row.product?.category??undefined});
    if (!connection.pageInfo.hasNextPage) break;
    if (!connection.pageInfo.endCursor || cursor === connection.pageInfo.endCursor) throw invalidReply();
    cursor=connection.pageInfo.endCursor;
    if (page===3) partial=true;
  }
  return {orders:[...orders.values()],products:[...products.values()],partial,reportPartial,stockOrdersPartial};
}
export async function loadChannel(channel: Channel, credentials: Credentials, now = Date.now()): Promise<Snapshot> {
  const c = validateCredentials(channel,credentials);
  try {
    switch(channel) {
      case "trendyol": return await loadTrendyol(c,now);
      case "shopify": return await loadShopify(c,now);
      case "hepsiburada": return await loadHepsiburada(c,now);
      case "n11": return await loadN11(c,now);
    }
  }
  catch (e) { if (e instanceof PanelError) throw e; throw invalidReply(); }
}

const detailPage=z.object({content:z.array(z.unknown()),totalPages:z.number().int().nonnegative().nullish()});
async function trendyolDetail(c:Credentials, order:Pick<Order,"number"|"currency">) {
  const page=async (n:number)=>{
    const url=new URL(trendApi+"order/sellers/"+c.account+"/v2/orders");
    url.search=new URLSearchParams({orderNumber:order.number,page:String(n),size:"50"}).toString();
    return detailPage.parse(await providerJson(url,{headers:{...trendHeaders(c),storeFrontCode:"TR"}}));
  };
  const all=await allPages(await page(0),async n=>(await page(n)).content);
  const detail=trendyolOrderDetail(all.content,order);
  if(!all.complete)detail.notes.push("Kanal yanıtındaki ilk 500 paket gösteriliyor.");
  return detail;
}
const detailLineFields="id title variantTitle sku quantity currentQuantity originalUnitPriceSet"+shopMoneyFields+" discountedTotalSet"+shopMoneyFields;
const queryOrderDetail="query OrderDetail($id:ID!){order(id:$id){id name cancelledAt cancelReason subtotalPriceSet"+shopMoneyFields+
  " totalDiscountsSet"+shopMoneyFields+" totalTaxSet"+shopMoneyFields+" totalShippingPriceSet"+shopMoneyFields+" currentTotalPriceSet"+shopMoneyFields+
  " lineItems(first:100){nodes{"+detailLineFields+"} pageInfo{hasNextPage endCursor}}"+
  " fulfillments(first:50){id name status displayStatus createdAt inTransitAt deliveredAt estimatedDeliveryAt trackingInfo(first:10){company number url}"+
  " fulfillmentLineItems(first:250){nodes{quantity lineItem{title sku}} pageInfo{hasNextPage}} events(first:50){nodes{status happenedAt}}}"+
  " refunds(first:10){createdAt totalRefundedSet"+shopMoneyFields+"}}}";
const queryDetailLines="query OrderDetailLines($id:ID!,$cursor:String!){order(id:$id){lineItems(first:250,after:$cursor){nodes{"+detailLineFields+"} pageInfo{hasNextPage endCursor}}}}";
const detailLines=z.object({nodes:z.array(z.unknown()),pageInfo:z.object({hasNextPage:z.boolean(),endCursor:z.string().nullish()})});
const addressFields="{name company address1 address2 city province zip country phone}";
// Adres ve iletişim alanları Shopify'da ayrıca korunan müşteri verisi izni ister; izin yoksa sipariş detayı yine açılır.
const queryOrderContact="query OrderContact($id:ID!){order(id:$id){email phone shippingAddress"+addressFields+" billingAddress"+addressFields+"}}";
async function shopifyDetail(c:Credentials, order:Pick<Order,"id"|"number"|"currency">) {
  const query=await shopifyGraphQL(c);
  const found=z.object({order:z.object({lineItems:detailLines,fulfillments:z.array(z.object({
    fulfillmentLineItems:z.object({pageInfo:z.object({hasNextPage:z.boolean()})}).passthrough()}).passthrough())}).passthrough().nullable()})
    .parse(await query(queryOrderDetail,{id:order.id})).order;
  if(!found)throw new PanelError("Sipariş kanalda bulunamadı.",404);
  // Siparişin bütün kalemleri: ilk sayfadan sonra imleçle devam edilir.
  const lines=await allCursorPages(found.lineItems,async cursor=>z.object({order:z.object({lineItems:detailLines})})
    .parse(await query(queryDetailLines,{id:order.id,cursor})).order.lineItems);
  // İletişim alanları korunan müşteri verisidir: reddedilen alan boş kalır, izinli alanlar korunur.
  const contact=await query(queryOrderContact,{id:order.id},{partial:true}).then(shopifyContact).catch(()=>null);
  const detail=shopifyOrderDetail({...found,lineItems:{nodes:lines.nodes}},contact,order);
  if(!lines.complete)detail.linesPartial=true;
  if(found.fulfillments.length>=50)detail.notes.push("Kanal yanıtındaki ilk 50 gönderi gösteriliyor.");
  if(found.fulfillments.some(f=>f.fulfillmentLineItems.pageInfo.hasNextPage))detail.notes.push("Bazı gönderilerin ürün listesi kısaltıldı.");
  return detail;
}
/** Salt okunur sipariş detayı. Sipariş, sunucudaki mağaza aktarımından doğrulanmış kayıt olmalıdır. */
export async function loadOrderDetail(channel:Channel, credentials:Credentials, order:Pick<Order,"id"|"number"|"currency">):Promise<OrderDetailData> {
  const c=validateCredentials(channel,credentials);
  try {
    switch(channel) {
      case "trendyol": return await trendyolDetail(c,order);
      case "shopify": return await shopifyDetail(c,order);
      case "hepsiburada": return await loadHepsiburadaOrderDetail(c,order);
      case "n11": return await loadN11OrderDetail(c,order);
    }
  }
  catch (e) { if (e instanceof PanelError) throw e; throw invalidReply(); }
}
