import { type SalesChannel, type Order, type Product, type ProductCategory, day, startOfDay, storeKey } from "./model";
import { divideRound, splitAmount } from "./stock-ledger";

export type SalesLine = {
  id: string; name: string; sku: string; variant?: string; barcode?: string; currency?: string;
  category?:ProductCategory; commissionGross?:number|null; commissionAdjusted?:boolean; commissionVersion?:string;
  ordered: number; units: number | null; sales: number | null; shippedValue: number | null;
  unitCost?: number | null; stockUnits?:number|null;
};
export type EntryKind = "cost" | "cost-line" | "freight" | "freight-line" | "sales-line" | "stock" | "stock-cutover";
/** Stok tahsisi girdisinin durumu (#112, yalnız `stock` türünde; `management_entries` tablosuna yazılmaz). */
export type StockEntryMeta = {state: "final" | "pending" | "review"; reason: string | null; units: number; movement: string; productId: string};
export type ReportEntry = {
  channel: SalesChannel; account: string; currency: string; kind: EntryKind; key: string;
  effective: number; amount: number; source: string; revision: string; stock?: StockEntryMeta;
};
export type ReportInput = Omit<ReportEntry, "revision"> & {revision?: string};
export type Shipment = Order & {account:string};
export const minor = (amount: number | null) =>
  amount === null || !Number.isSafeInteger(Math.round(amount * 100)) ? null : Math.round(amount * 100);
export const istanbulDate = (time:number) => new Date(startOfDay(time)+3*3600000).toISOString().slice(0,10);
export const dateFloor = (date:string) => Date.parse(date+"T00:00:00+03:00");
export const reportKey = (order:Shipment) => JSON.stringify([order.channel,order.account,order.number,order.currency]);
export const lineKey = (pkg:string,line:string) => JSON.stringify([pkg,line]);

export function allocate(amount:number, weights:number[]) {
  const total=weights.reduce((a,b)=>a+b,0);
  if (!total) return weights.map((_,i)=>i===0?amount:0);
  const absolute=BigInt(Math.abs(amount)), sum=BigInt(total);
  const shares=weights.map((w,i)=>({i,n:Number(absolute*BigInt(w)/sum),fraction:absolute*BigInt(w)%sum}));
  let leftover=Math.abs(amount)-shares.reduce((s,p)=>s+p.n,0);
  for (const share of [...shares].sort((a,b)=>a.fraction===b.fraction?a.i-b.i:a.fraction>b.fraction?-1:1)) {
    if (!leftover) break;
    share.n++;leftover--;
  }
  return shares.map(share=>Math.sign(amount)*share.n);
}

/**
 * Satırın maliyet kaynağı (#112). stock: fiziki stoktan ayrılan kesin tutar; legacy: geçiş öncesi tarihsel/manuel maliyet;
 * pending: maliyet bekliyor (neden: unknown-cost, shortage, late, review, currency, package, no-allocation).
 */
export type CostSource = {kind:"stock"|"legacy"|"pending"|"none"; reason?:string|null; movement?:string; productId?:string};
export type ReportRow = {
  shipment:Shipment; line:SalesLine; product?:Product; productKey:string; costEntry?:ReportEntry;
  unitCost:number|null; cost:number|null; shipping:number|null; profit:number|null; costSource:CostSource;
};
const perUnitCost=(cost:number|null,units:number|null)=>cost===null||!units?null:Number(divideRound(BigInt(Math.abs(cost)),BigInt(units)))*Math.sign(cost);
const entryKey=(r:Pick<ReportEntry,"channel"|"account"|"currency"|"kind"|"key">) =>
  JSON.stringify([r.channel,r.account,r.currency,r.kind,r.key]);

export function reportRows(shipments:Shipment[], products:Product[], entries:ReportEntry[]):ReportRow[] {
  const inputs=new Map<string,ReportEntry[]>();
  for(const e of entries) {
    const key=entryKey(e);
    const values=inputs.get(key)??[];
    values.push(e);inputs.set(key,values);
  }
  for(const values of inputs.values())values.sort((a,b)=>b.effective-a.effective);
  const catalog=new Map<string,Product[]>(), matchesBySku=new Map<string,Map<string,number>>();
  for(const p of products){
    const shop=storeKey(p.channel,p.account);
    const items=catalog.get(shop)??[];
    items.push(p);catalog.set(shop,items);
    if(!p.sku)continue;
    const matches=matchesBySku.get(p.sku)??new Map<string,number>();
    matches.set(shop,(matches.get(shop)??0)+1);matchesBySku.set(p.sku,matches);
  }
  const ambiguousSkus=new Set([...matchesBySku].filter(([,counts])=>[...counts.values()].some(n=>n>1)).map(([sku])=>sku));
  // #112: stok tahsisleri ve fiziki SKU kesim anları. Pazaryeri tahsisi sipariş + SKU düzeyindedir; aynı siparişin bütün
  // paket satırlarına adetle (sabit sıra) bölünür. Satır adetleri tahsis adedine eşit değilse satır maliyeti bekler.
  const stockKey=(channel:string,account:string,key:string)=>JSON.stringify([channel,account,key]);
  const stock=new Map<string,ReportEntry>(), cutover=new Map<string,number>();
  for(const e of entries){
    if(e.kind==="stock")stock.set(stockKey(e.channel,e.account,e.key),e);
    else if(e.kind==="stock-cutover")cutover.set(e.key,e.effective);
  }
  // Fiziki çıkış kapsamı (#112 inceleme 4899727141): ilk düşümün adedi (`stockUnits`; iade/iptalde sıfırlanırsa sipariş adedi)
  // iade sonrası net adetten ayrıdır. Tahsis bu kapsamla paketlere bölünür; satıra net adedin orijinal payı düşer.
  const exitScope=(l:SalesLine)=>l.stockUnits!=null&&l.stockUnits>0?l.stockUnits:l.ordered;
  const shopShares=new Map<string,{entry:ReportEntry;rows:{at:string;units:number|null;net:number|null}[];costs?:Map<string,number|null>|null}>();
  if(stock.size)for(const s of shipments){
    if(s.channel==="manual"||s.status==="pending"||s.status==="cancelled")continue;
    for(const l of s.lines??[]){
      const key=s.number&&l.sku?stockKey(s.channel,s.account,JSON.stringify([s.number,l.sku])):undefined;
      const entry=key?stock.get(key):undefined;
      if(!key||!entry)continue;
      const group=shopShares.get(key)??{entry,rows:[]};
      group.rows.push({at:lineKey(s.id,l.id),units:exitScope(l),net:l.units});shopShares.set(key,group);
    }
  }
  for(const group of shopShares.values()){
    const units=group.rows.map(r=>r.units);
    const meta=group.entry.stock;
    if(!meta||meta.state!=="final"||units.some(u=>u===null)||units.reduce<number>((a,b)=>a+b!,0)!==meta.units){group.costs=null;continue;}
    group.rows.sort((a,b)=>a.at<b.at?-1:a.at>b.at?1:0);
    const parts=splitAmount(BigInt(group.entry.amount),group.rows.map(r=>BigInt(r.units!)));
    // Net adet çıkış kapsamını aşamaz; tam net adette satırın bütün payı, kısmi iadede orijinal payın net oranı (kuruşa).
    group.costs=new Map(group.rows.map((r,i)=>[r.at,r.net===null||r.net<0||r.net>r.units!?null
      :r.net===r.units?Number(parts[i]):r.net===0?0:Number(divideRound(parts[i]*BigInt(r.net),BigInt(r.units!)))]));
  }
  const rows:ReportRow[]=[];
  for(const s of shipments) {
    if (s.status==="pending") continue;
    const source=s.stockSource??s;
    const shop=storeKey(source.channel,source.account);
    // Catalog entries without account belong to legacy in-memory examples only.
    const channelProducts=(catalog.get(shop)??catalog.get(storeKey(source.channel))??[]).filter(p=>p.currency===s.currency);
    const lines=s.lines;
    if(!lines?.length)continue;
    const freight=inputs.get(entryKey({...s,kind:"freight",key:s.id}))?.[0];
    const direct=lines.map(l=>inputs.get(entryKey({...s,kind:"freight-line",key:lineKey(s.id,l.id)}))?.[0]?.amount??null);
    const shared=freight&&freight.amount>=direct.reduce<number>((n,v)=>n+(v??0),0)?freight.amount-direct.reduce<number>((n,v)=>n+(v??0),0):null;
    let common:(number|null)[]=lines.map(()=>null);
    if(shared!==null){
      const unassigned=lines.filter((_,i)=>direct[i]===null);
      if(unassigned.length){
        const useValues=unassigned.every(l=>l.shippedValue!==null)&&unassigned.some(l=>l.shippedValue!>0);
        const weights=unassigned.map(l=>useValues?l.shippedValue!:l.ordered);
        const apportioned=allocate(shared,weights);
        let i=0;
        common=lines.map((_,j)=>direct[j]===null?apportioned[i++]:null);
      }else if(shared!==0){
        direct.fill(null);
      }
    }else if(freight){ direct.fill(null); }
    for(const [i,original] of lines.entries()){
      const rowKey=lineKey(s.id,original.id);
      const manualSale=inputs.get(entryKey({...s,kind:"sales-line",key:rowKey}))?.[0];
      const l=manualSale&&original.sales===null?{...original,sales:manualSale.amount}:original;
      const exact=channelProducts.filter(p=>s.channel==="manual" ? p.id===l.variant :
        (l.variant&&p.id===l.variant)||(l.barcode&&p.barcode===l.barcode));
      const matches=exact.length?exact:channelProducts.filter(p=>l.sku&&p.sku===l.sku);
      const product=matches.length===1?matches[0]:undefined;
      const key=product?.sku||l.sku;
      const historicalCost=key&&matches.length<=1&&(!l.currency||l.currency===s.currency)
        ? inputs.get(entryKey({...s,kind:"cost",key}))?.find(e=>e.effective<=s.at):undefined;
      const costEntry=inputs.get(entryKey({...s,kind:"cost-line",key:rowKey}))?.[0] ?? historicalCost;
      let unitCost=s.channel==="manual"?l.unitCost??null:costEntry?.amount??null;
      let cost=l.units===0?0:l.units===null||unitCost===null?null:unitCost*l.units;
      let costSource:CostSource=cost===null?{kind:"pending",reason:"missing"}:{kind:l.units===0?"none":"legacy"};
      // #112: stok tahsisi varsa kesin tutar esastır; geçiş sonrası fiziki SKU'da tahsis yoksa eski/manuel maliyete düşülmez.
      const allocation=s.channel==="manual"?stock.get(stockKey("manual",s.account,JSON.stringify([s.id,l.id]))):undefined;
      const shopKey=s.channel!=="manual"&&s.number&&l.sku?stockKey(s.channel,s.account,JSON.stringify([s.number,l.sku])):undefined;
      const shopShare=shopKey?shopShares.get(shopKey):undefined;
      const stockEntry=allocation??shopShare?.entry;
      const physicalSku=l.sku||key;
      const cut=physicalSku?cutover.get(physicalSku):undefined;
      if(stockEntry?.stock){
        const meta=stockEntry.stock;
        const exact=s.currency!=="TRY"?null:allocation?(meta.state==="final"?stockEntry.amount:null):shopShare?.costs?.get(rowKey)??null;
        const reason=s.currency!=="TRY"?"currency":meta.state!=="final"?meta.reason??meta.state:allocation?null:"package";
        cost=l.units===0&&s.channel!=="manual"?0:exact;
        unitCost=perUnitCost(cost,l.units);
        costSource=cost===null?{kind:"pending",reason,movement:meta.movement,productId:meta.productId}:{kind:"stock",movement:meta.movement,productId:meta.productId};
      }else if(cut!==undefined&&s.at>=cut&&l.units!==0){
        cost=null;unitCost=null;costSource={kind:"pending",reason:"no-allocation"};
      }
      const shipping=s.channel==="manual"?0:direct[i]??common[i];
      // İptal edilen doğrudan satış (#106) rapora girmez (satır değerleri sıfır; ürün listesinde boş kayıt oluşmaz).
      if(s.status==="cancelled"&&(shipping===null||s.channel==="manual"))continue;
      const profit=l.sales===null||cost===null||shipping===null?null:l.sales-cost-shipping;
      const unambiguous=key&&matches.length<=1&&!ambiguousSkus.has(key);
      const productKey=unambiguous?"sku:"+key:JSON.stringify([shop,product?.id||l.variant||l.barcode||lineKey(s.id,l.id)]);
      rows.push({shipment:s,line:l,product,productKey,costEntry,unitCost,cost,shipping,profit,costSource});
    }
  }
  return rows;
}

export function totals(rows:ReportRow[]) {
  const sum={units:0,sales:0,cost:0,shipping:0,profit:0,profitSales:0,complete:0,missing:0};
  for(const r of rows) {
    sum.units+=r.line.units??0;sum.sales+=r.line.sales??0;sum.cost+=r.cost??0;sum.shipping+=r.shipping??0;
    if(r.profit===null){sum.missing++;continue;}
    sum.profit+=r.profit;sum.profitSales+=r.line.sales??0;sum.complete++;
  }
  return {...sum,margin:sum.profitSales>0?100*sum.profit/sum.profitSales:null};
}
export function ranked(rows:ReportRow[], byProfit:boolean){
  const groups=new Map<string,ReportRow[]>();
  for(const row of rows){const group=groups.get(row.productKey)??[];group.push(row);groups.set(row.productKey,group);}
  return [...groups].map(([key,records])=>({key,records,total:totals(records)})).sort((a,b)=>
    (byProfit? ((b.total.complete?b.total.profit:-Infinity)-(a.total.complete?a.total.profit:-Infinity)):0)
    ||b.total.units-a.total.units||a.key.localeCompare(b.key,"tr"));
}

export function managementDemo(now:number){
  const at=startOfDay(now)-day+12*3600000, account="Örnek mağaza";
  const lines:SalesLine[]=[
    {id:"1",sku:"EV-207",name:"Seramik kupa",variant:"1",ordered:2,units:2,sales:60000,shippedValue:60000,category:{id:"demo-cups",name:"Kupa ve fincan"}},
    {id:"2",sku:"MT-132",name:"Servis tahtası",variant:"2",ordered:1,units:1,sales:40000,shippedValue:40000,category:{id:"demo-boards",name:"Sunum ve servis"}},
  ];
  const shipments:Shipment[]=[{id:"pkg-1042",number:"A-1042",channel:"trendyol",account,at,status:"delivered",
    currency:"TRY", amount:1000,raw:"",title:lines[0].name,sku:lines[0].sku,lines}];
  const products:Product[]=lines.map((l,i)=>({id:l.variant!,sku:l.sku,name:l.name,channel:"trendyol",
    currency:"TRY",category:l.category,quantity:i===0?18:7,price:i===0?329:449}));
  const base={account,channel:"trendyol" as const,currency:"TRY",source:"Örnek kayıt",revision:"example"};
  const entries:ReportEntry[]=[
    {...base,kind:"cost",key:lines[0].sku,effective:at-day,amount:18000},
    {...base,kind:"cost",key:lines[1].sku,effective:at-day,amount:25000},
    {...base,kind:"freight",key:shipments[0].id,effective:0,amount:10000},
  ];
  return {shipments,products,entries};
}
