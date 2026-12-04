import { z } from "zod";
import { minor, type SalesLine } from "./management";
import { since, type Credentials, type Order, type Product, type Snapshot, type Status } from "./model";
import { invalidReply, PanelError, providerJson } from "./provider-http";
import { allPages, hepsiburadaOrderDetail, hepsiburadaPackageNumbers, n11OrderDetail, type OrderDetailData } from "./order-detail";

const id = z.union([z.string().trim().min(1).max(150), z.number().int().safe().nonnegative()]).transform(String);
const text = z.string().trim().max(300).nullish();
const nonnegative = z.union([z.number(), z.string().trim().min(1)]).nullish().transform(value => {
  const number = value == null ? NaN : Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
});
const quantity = z.number().int().safe().nonnegative();
const currency = (value: string | null | undefined) => value === "TL" ? "TRY" : value && /^[A-Z]{3}$/.test(value) ? value : null;
const caseInsensitive = (value: unknown) => value && typeof value === "object" && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key.toLowerCase(), item]))
  : value;
const statuses: Readonly<Record<string,Status>> = {
  open:"new", unpacked:"new", created:"new", picking:"preparing", packaged:"preparing", invoiced:"preparing",
  shipped:"shipped", intransit:"shipped", delivered:"delivered", undelivered:"failed",
  failed:"failed", cancelled:"cancelled", canceled:"cancelled", unsupplied:"cancelled", returned:"returned",
};
const statusOf = (raw: string) => statuses[raw.trim().toLowerCase()] ?? "other";
const cancelled = (status: Status) => status === "cancelled" || status === "returned";
const issued = (status: Status) => status === "shipped" || status === "delivered" || status === "failed" || status === "other";
const sum = (values: (number|null)[]) => values.length && values.every(n => n !== null)
  ? values.reduce<number>((total,n) => total+(n??0), 0) : null;

function salesAmounts(gross: number | null, vat: number | null, ordered: number, status: Status) {
  const beforeTax = gross === null || vat === null || vat > 100 ? null : minor(gross / (1 + vat/100));
  // Shipment endpoints do not establish the complete return history, so keep settled sales unverified.
  const units = cancelled(status) ? 0 : issued(status) ? null : ordered;
  return { units, sales: units === 0 ? 0 : units === null ? null : beforeTax,
    ordered: status === "cancelled" ? 0 : ordered,stockUnits:cancelled(status)?0:ordered,
    shippedValue: status === "cancelled" ? 0 : beforeTax,
    commissionGross: units === null || units === 0 ? null : minor(gross), commissionAdjusted:status==="returned" };
}

const n11Line = z.object({
  orderLineId:id, productId:id.nullish(), productName:text, stockCode:id.nullish(), barcode:id.nullish(),
  quantity, sellerInvoiceAmount:nonnegative, vatRate:nonnegative, orderItemLineItemStatusName:text,
});
const n11Package = z.object({
  id:id.nullish(), orderNumber:id, sellerId:id, shipmentPackageStatus:z.string(),
  packageHistories:z.array(z.object({status:z.string(),createdDate:z.number().int().safe()})).nullish(),
  lines:z.array(n11Line), cargoTrackingNumber:id.nullish(), cargoSenderNumber:id.nullish(), totalAmount:nonnegative, micro:z.boolean().nullish(),
});
const n11Product = z.object({
  n11ProductId:id, sellerId:id, stockCode:id.nullish(), title:text, barcode:id.nullish(),
  salePrice:nonnegative, quantity:quantity.nullish(), categoryId:id.nullish(), currencyType:text,
});
const n11Page = <T extends z.ZodTypeAny>(item:T) => z.object({content:z.array(item),totalPages:quantity});
function verifySeller(actual: string, account: string) {
  if(actual!==account)throw new PanelError("API bilgileri girilen n11 satıcı ID’sine ait değil.",422);
}

export const n11Headers=(c:Credentials)=>({Accept:"application/json",appKey:c.key,appSecret:c.secret});
export const hepsiburadaHeaders=(c:Credentials)=>({
  Accept:"application/json",Authorization:"Basic "+btoa(c.account+":"+c.secret),"User-Agent":c.key,
});

export async function loadN11(c: Credentials, now:number):Promise<Snapshot> {
  const headers=n11Headers(c);
  const start=since(now,14), localOffset=3*3600000;
  const orders=new Map<string,Order>(), products=new Map<string,Product>();
  let partial=false, reportPartial=false, missingOrderDates=false;
  for(let page=0;page<4;page++){
    const url=new URL("https://api.n11.com/rest/delivery/v1/shipmentPackages");
    url.search=new URLSearchParams({page:String(page),size:"100",startDate:String(start+localOffset),
      endDate:String(now+localOffset),orderByDirection:"DESC",sender:"ALL"}).toString();
    const result=n11Page(n11Package).parse(await providerJson(url,{headers}));
    for(const row of result.content) {
      verifySeller(row.sellerId,c.account);
      if(row.shipmentPackageStatus.trim()==="Unpacked")continue;
      const created=row.packageHistories?.filter(h=>h.status.trim()==="Created").map(h=>h.createdDate);
      const at=created?.length?Math.min(...created):null;
      // A modification date cannot represent the order date, particularly for split packages.
      if(at===null){reportPartial=true;missingOrderDates=true;continue;}
      if(row.micro)reportPartial=true;
      if(at<start||at>now)continue;
      const raw=row.shipmentPackageStatus.trim(),status=statusOf(raw);
      const lines=row.lines.map((l):SalesLine=>{
        const itemStatus=statusOf(l.orderItemLineItemStatusName??raw);
        const effective=cancelled(status)||issued(status)?status:itemStatus==="other"?status:itemStatus;
        return {id:l.orderLineId,name:l.productName??"",sku:l.stockCode??"",variant:l.productId??undefined,
          barcode:l.barcode??undefined,currency:"TRY",...salesAmounts(l.sellerInvoiceAmount,l.vatRate,l.quantity,
            cancelled(itemStatus)?itemStatus:effective)};
      });
      if(!lines.length||lines.some(l=>l.sales===null))reportPartial=true;
      const identifier=row.id??"direct:"+row.orderNumber;
      const first=lines[0];
      const gross=sum(row.lines.map(l=>cancelled(statusOf(l.orderItemLineItemStatusName??""))?0:l.sellerInvoiceAmount));
      orders.set(identifier,{id:identifier,number:row.orderNumber,channel:"n11",at,status,raw,currency:"TRY",
        amount:gross??row.totalAmount,title:first?.name??"",sku:first?.sku??"",lines,parcel:row.cargoTrackingNumber??undefined,
        // n11: cargoTrackingNumber barkod/kampanya kodu, cargoSenderNumber kargo takip numarasıdır (order-detail.ts ile aynı ayrım).
        trackingNumber:row.cargoSenderNumber??undefined});
    }
    if(!result.content.length||page+1>=result.totalPages)break;
    if(page===3)partial=true;
  }
  const stockOrdersPartial=partial||missingOrderDates;
  for(let page=0;page<4;page++){
    const url=new URL("https://api.n11.com/ms/product-query");
    url.search=new URLSearchParams({page:String(page),size:"100",productStatus:"Active"}).toString();
    const result=n11Page(n11Product).parse(await providerJson(url,{headers}));
    for(const row of result.content) {
      verifySeller(row.sellerId,c.account);
      const code=currency(row.currencyType);
      products.set(row.n11ProductId,{id:row.n11ProductId,channel:"n11",sku:row.stockCode??"",
        name:row.title||row.stockCode||row.n11ProductId,barcode:row.barcode??undefined,currency:code??"TRY",
        price:code===null?null:row.salePrice,quantity:row.quantity??null,
        category:row.categoryId?{id:row.categoryId,name:row.categoryId}:undefined});
    }
    if(!result.content.length||page+1>=result.totalPages)break;
    if(page===3)partial=true;
  }
  return {orders:[...orders.values()],products:[...products.values()],partial,reportPartial,stockOrdersPartial};
}

const hbMoney=z.preprocess(caseInsensitive,z.object({amount:nonnegative,currency:text})).nullish();
const hbLine=z.preprocess(caseInsensitive,z.object({
  id, ordernumber:id.optional(), orderdate:text, packagenumber:id.nullish(), barcode:id.nullish(),
  name:text, sku:id.nullish(), merchantsku:id.nullish(), productbarcode:id.nullish(),
  quantity, totalprice:hbMoney, vatrate:nonnegative, status:text,
}));
const hbDetail=z.preprocess(caseInsensitive,z.object({ordernumber:id.optional(),orderdate:text,items:z.array(hbLine)}));
const hbPackage=z.preprocess(caseInsensitive,z.object({
  packagenumber:id.nullish(), ordernumber:id.nullish(), ordernumbers:z.array(id).nullish(),
}));
const hbListing=z.preprocess(caseInsensitive,z.object({
  hepsiburadasku:id, merchantsku:id.nullish(), productname:text, price:nonnegative, availablestock:nonnegative,
}));
const hbPage = <T extends z.ZodTypeAny>(item:T) => z.preprocess(caseInsensitive,z.object({
  items:z.array(item).nullable(), totalcount:quantity.optional(),
}));
const hbListingPage=z.preprocess(caseInsensitive,z.object({listings:z.array(hbListing).nullable(),totalcount:quantity.optional()}));
function hbDate(value:string|null|undefined) {
  if(!value)return NaN;
  const local=value.replace(" ","T");
  return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(local)?local:local+"+03:00");
}

export async function loadHepsiburada(c:Credentials, now:number):Promise<Snapshot> {
  const headers=hepsiburadaHeaders(c);
  const account=encodeURIComponent(c.account), sinceAt=since(now,14);
  const oms="https://oms-external.hepsiburada.com";
  const ordersPath=oms+"/orders/merchantid/"+account;
  const packagesPath=oms+"/packages/merchantid/"+account;
  const listingPath="https://listing-external.hepsiburada.com/listings/merchantid/"+account;
  const listings=new Map<string,Product>();
  const orders=new Map<string,Order>();
  const packStates=new Map<string, Status>();
  const numbers=new Set<string>();
  let catalogPartial=false, stockOrdersPartial=false, reportPartial=false;
  const getPage=(path:string,size:number,page:number)=>{
    const url=new URL(path);
    url.search=new URLSearchParams({limit:String(size),offset:String(page*size)}).toString();
    return providerJson(url,{headers});
  };

  for(let page=0;page<4;page++){
    const listing=hbListingPage.parse(await getPage(listingPath,100,page));
    const rows=listing.listings??[];
    for(const row of rows)listings.set(row.hepsiburadasku,{id:row.hepsiburadasku,channel:"hepsiburada",sku:row.merchantsku??"",
      name:row.productname||row.merchantsku||row.hepsiburadasku,currency:"TRY",price:row.price,
      quantity:row.availablestock===null?null:Math.floor(row.availablestock)});
    if(rows.length<100||listing.totalcount!==undefined&&(page+1)*100>=listing.totalcount)break;
    if(page===3)catalogPartial=true;
  }

  function add(number:string, source: z.infer<typeof hbLine>[], date?:string|null) {
    const groups=new Map<string,z.infer<typeof hbLine>[]>();
    for(const row of source) {
      const at=hbDate(row.orderdate??date);
      if(!Number.isFinite(at)){reportPartial=true;stockOrdersPartial=true;continue;}
      if(at<sinceAt||at>now)continue;
      const pkg=row.packagenumber??"";
      const key=JSON.stringify([number,pkg,currency(row.totalprice?.currency)??"TRY"]);
      const group=groups.get(key)??[];
      if(!group.some(l=>l.id===row.id))group.push(row);
      groups.set(key,group);
    }
    for(const [key, group] of groups){
      const first=group[0],code=currency(first.totalprice?.currency)??"TRY";
      const raw=first.status??(first.packagenumber?"Packaged":"Open");
      const fromLine=statusOf(raw);
      const status=(first.packagenumber&&packStates.get(first.packagenumber))||
        (first.packagenumber&&fromLine==="new"?"preparing":fromLine);
      const lines=group.map((l):SalesLine=>{
        const listed=l.sku?listings.get(l.sku):undefined;
        const lineStatus=statusOf(l.status??raw);
        const effective=cancelled(lineStatus)?lineStatus:status;
        const gross=currency(l.totalprice?.currency)===code?l.totalprice?.amount??null:null;
        if(listed&&l.name&&listed.name===(listed.sku||listed.id))listed.name=l.name;
        return {id:l.id,name:l.name||listed?.name||l.sku||"",sku:l.merchantsku||listed?.sku||"",
          variant:l.sku??undefined,barcode:l.productbarcode??undefined,currency:code,...salesAmounts(gross,l.vatrate,l.quantity,effective)};
      });
      if(lines.some(l=>l.sales===null))reportPartial=true;
      orders.set(key,{id:key,number,channel:"hepsiburada",at:hbDate(first.orderdate??date),status,raw,
        currency:code,amount:sum(group.map(l=>cancelled(statusOf(l.status??raw))?0:l.totalprice?.amount??null)),
        title:lines[0].name,sku:lines[0].sku,parcel:first.barcode??undefined,lines});
    }
  }

  const open=new Map<string,z.infer<typeof hbLine>[]>();
  for(let page=0;page<4;page++){
    const response=hbPage(hbLine).parse(await getPage(ordersPath,100,page));
    const rows=response.items??[];
    for(const row of rows){
      if(!row.ordernumber)throw invalidReply();
      const group=open.get(row.ordernumber)??[];
      group.push(row);open.set(row.ordernumber,group);
    }
    if(rows.length<100||response.totalcount!==undefined&&(page+1)*100>=response.totalcount)break;
    if(page===3)stockOrdersPartial=true;
  }
  const feeds=[["/delivered","delivered",50],["/shipped","shipped",50],
    ["/undelivered","failed",50],["","preparing",10]] as const;
  const results=await Promise.all(feeds.map(async ([suffix,status,size])=>{
    const data=await getPage(packagesPath+suffix,size,0);
    const page=Array.isArray(data)?{items:z.array(hbPackage).parse(data),totalcount:undefined}:hbPage(hbPackage).parse(data);
    return {rows:page.items??[],status,capped:page.totalcount===undefined?page.items?.length===size:page.totalcount>size};
  }));
  // Cap order detail fan-out to stay within the Worker request budget.
  for(const result of results){
    stockOrdersPartial ||= result.capped;
    for(const packageInfo of result.rows){
      if(packageInfo.packagenumber&&!packStates.has(packageInfo.packagenumber))packStates.set(packageInfo.packagenumber,result.status);
    }
  }
  for(const result of [...results].reverse()){
    for(const packageInfo of result.rows){
      for(const n of [packageInfo.ordernumber,...packageInfo.ordernumbers??[]])if(n)numbers.add(n);
    }
  }
  const detailLimit=28;
  if(numbers.size>detailLimit)stockOrdersPartial=true;
  const candidates=[...numbers].slice(0,detailLimit), detailed=new Set<string>();
  for(let start=0;start<candidates.length;start+=6){
    await Promise.all(candidates.slice(start,start+6).map(async number=>{
      const url=ordersPath+"/ordernumber/"+encodeURIComponent(number);
      const result=hbDetail.parse(await providerJson(url,{headers}));
      if(result.ordernumber!==undefined&&result.ordernumber!==number)throw invalidReply();
      add(number,result.items,result.orderdate);
      detailed.add(number);
    }));
  }
  for(const [number,rows] of open)if(!detailed.has(number))add(number,rows);
  const recent=[...orders.values()].sort((a,b)=>b.at-a.at);
  stockOrdersPartial ||= recent.length>400;
  return {orders:recent.slice(0,400),products:[...listings.values()].slice(0,400),
    partial:catalogPartial||stockOrdersPartial||listings.size>400,reportPartial,stockOrdersPartial};
}

const detailContent=z.object({content:z.array(z.unknown()),totalPages:z.number().int().nonnegative().nullish()});
/** Salt okunur: siparişin tüm n11 paketlerini sipariş numarasıyla okur. */
export async function loadN11OrderDetail(c:Credentials, order:Pick<Order,"number"|"currency">):Promise<OrderDetailData> {
  const page=async (n:number)=>{
    const url=new URL("https://api.n11.com/rest/delivery/v1/shipmentPackages");
    url.search=new URLSearchParams({orderNumber:order.number,page:String(n),size:"50"}).toString();
    return detailContent.parse(await providerJson(url,{headers:n11Headers(c)}));
  };
  const all=await allPages(await page(0),async n=>(await page(n)).content);
  for(const row of all.content){
    const seller=z.object({sellerId:id}).safeParse(row);
    if(seller.success)verifySeller(seller.data.sellerId,c.account);
  }
  const detail=n11OrderDetail(all.content,order);
  if(!all.complete)detail.notes.push("Kanal yanıtındaki ilk 500 paket gösteriliyor.");
  return detail;
}

const hepsiburadaPackageLimit=20;
/** Salt okunur: Hepsiburada sipariş detayını ve paketlerin kargo bilgisini okur (en fazla 20 paket). */
export async function loadHepsiburadaOrderDetail(c:Credentials, order:Pick<Order,"number"|"currency">):Promise<OrderDetailData> {
  const headers=hepsiburadaHeaders(c);
  const account=encodeURIComponent(c.account), oms="https://oms-external.hepsiburada.com";
  const raw=await providerJson(oms+"/orders/merchantid/"+account+"/ordernumber/"+encodeURIComponent(order.number),{headers});
  const echoed=z.preprocess(caseInsensitive,z.object({ordernumber:id.optional()})).safeParse(raw);
  if(!echoed.success||echoed.data.ordernumber!==undefined&&echoed.data.ordernumber!==order.number)throw invalidReply();
  const packages:Record<string,unknown>={};
  const numbers=hepsiburadaPackageNumbers(raw);
  await Promise.all(numbers.slice(0,hepsiburadaPackageLimit).map(async number=>{
    try{packages[number]=await providerJson(oms+"/packages/merchantid/"+account+"/packagenumber/"+encodeURIComponent(number),{headers});}
    catch{/* Paket bilgisi okunamazsa sipariş satırındaki kargo bilgisi gösterilir. */}
  }));
  const detail=hepsiburadaOrderDetail(raw,packages,order);
  const missing=numbers.filter(number=>!(number in packages)).length;
  if(numbers.length>hepsiburadaPackageLimit)detail.notes.push("Takip bilgisi ilk "+hepsiburadaPackageLimit+" paket için okundu.");
  else if(missing)detail.notes.push(missing+" paketin takip bilgisi şu an okunamadı.");
  return detail;
}
