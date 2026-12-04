import type { Channel, Connected, Product, ProductCategory, StockSource } from "./model";
import type { SalesLine, Shipment } from "./management";

export type Shop = {channel:Channel; account:string};
export type CommissionBasis = "net" | "gross";
export type CommissionRule = Shop & {
  id:string; revision:string; categoryId:string; categoryName:string; currency:string;
  from:number; until:number|null;
  minimum:number; maximum:number|null; basis:CommissionBasis;
  rateBp:number; includedVatBp:number; note:string;
};
export type CategoryMapping = Shop & {productId:string; categoryId:string; categoryName:string};
export type CommissionResult = {
  key:string; amount:number|null; source:"rule"|"verified"|"missing"|"direct";
  reason?:string; rule?:CommissionRule; basisAmount?:number; verifiedNote?:string; revision?:string;
  snapshot:string;
};
export const basisNames:Record<CommissionBasis,string>={net:"KDV hariç",gross:"KDV dahil"};
export const sameShop=(a:StockSource,b:StockSource)=>a.channel===b.channel&&a.account===b.account;
export const commissionKey=(s:Shipment,l:SalesLine)=>JSON.stringify([s.channel,s.account,s.currency,s.id,l.id]);
export const commissionSnapshot=(s:Shipment,l:SalesLine)=>JSON.stringify([
  l.ordered,l.units,l.sales,l.commissionGross??null,hasRefund(s,l),l.commissionVersion??null,
]);
export function hasRefund(s:Shipment,l:SalesLine){
  return !!l.commissionAdjusted||s.status==="returned"||s.status==="failed"||
    (l.units!==null&&l.units<l.ordered);
}
export function commissionEligible(s:Shipment,l:SalesLine){
  return s.status!=="pending"&&s.status!=="cancelled"&&(l.currency===undefined||l.currency===s.currency);
}
export function categoryFor(product:Product|undefined,shop:StockSource,mappings:CategoryMapping[]):ProductCategory|undefined {
  if(!product)return;
  const mapping=mappings.find(m=>sameShop(m,shop)&&m.productId===product.id);
  return mapping?{id:mapping.categoryId,name:mapping.categoryName}:product.category;
}
export function commissionProduct(s:Shipment,l:SalesLine,products:Product[]){
  const byChannel=products.filter(p=>p.channel===s.channel);
  const exact=byChannel.filter(p=>(l.variant&&p.id===l.variant)||(l.barcode&&p.barcode===l.barcode));
  const matches=exact.length?exact:byChannel.filter(p=>l.sku&&p.sku===l.sku);
  return matches.length===1?matches[0]:undefined;
}
type Selection = StockSource & {currency:string; categoryId:string; at:number; units:number; net:number|null; gross:number|null};
export function selectCommissionRule(rules:CommissionRule[],sale:Selection){
  if(sale.units<=0)return undefined;
  return rules.find(rule=>{
    if(!sameShop(rule,sale)||rule.currency!==sale.currency||rule.categoryId!==sale.categoryId||
      sale.at<rule.from||rule.until!==null&&sale.at>=rule.until)return false;
    const amount=sale[rule.basis];
    return amount!==null&&amount>=rule.minimum*sale.units&&
      (rule.maximum===null||amount<rule.maximum*sale.units);
  });
}
export function commissionAmount(base:number,rateBp:number,includedVatBp:number){
  const divisor=BigInt(10000+includedVatBp);
  return Number((BigInt(base)*BigInt(rateBp)+divisor/BigInt(2))/divisor);
}
export function commissionReview(s:Shipment,l:SalesLine,rule:CommissionRule|undefined,category:ProductCategory|undefined):CommissionResult {
  const common={key:commissionKey(s,l),rule,snapshot:commissionSnapshot(s,l)};
  if(s.channel==="manual")return {...common,amount:0,source:"direct"};
  if(hasRefund(s,l))return {...common,amount:null,source:"missing",reason:"İade sonrası kesinti teyit bekliyor"};
  if(!category&&!rule)return {...common,amount:null,source:"missing",reason:"Kategori eksik"};
  if(!rule)return {...common,amount:null,source:"missing",reason:"Uygun oran veya matrah eksik"};
  const basisAmount=rule.basis==="net"?l.sales:l.commissionGross;
  if(!commissionEligible(s,l)||basisAmount==null||basisAmount<0||l.units===null)
    return {...common,amount:null,source:"missing",reason:"Satış matrahı eksik"};
  return {...common,amount:commissionAmount(basisAmount,rule.rateBp,rule.includedVatBp),basisAmount,source:"rule"};
}
export function sampleCommissionRules(account="Örnek mağaza"):CommissionRule[]{
  const from=0,base={channel:"trendyol" as const, account,currency:"TRY",from,until:null,
    basis:"net" as const,includedVatBp:0,revision:"sample",note:"Temsili oran"};
  return [
    {...base,id:"sample-cup",categoryId:"demo-cups",categoryName:"Kupa ve fincan",minimum:0,maximum:null,rateBp:1200},
    {...base,id:"sample-boards-1",categoryId:"demo-boards",categoryName:"Sunum ve servis",minimum:0,maximum:40000,rateBp:1500},
    {...base,id:"sample-boards-2",categoryId:"demo-boards",categoryName:"Sunum ve servis",minimum:40000,maximum:null,rateBp:1200},
  ];
}
export function commissionTotals(rows:{profit:number|null;sales:number|null;commission:CommissionResult|undefined}[]){
  let complete=0,estimated=0,commission=0,profit=0,sales=0,known=0;
  for(const row of rows){
    const amount=row.commission?.amount;
    if(amount==null)continue;
    known++;commission+=amount;
    if(row.profit===null||row.sales===null)continue;
    complete++;profit+=row.profit-amount;sales+=row.sales;
    if(row.commission?.source==="rule")estimated++;
  }
  return {complete,estimated,commission,profit,known,margin:sales>0?100*profit/sales:null};
}

// ── Komisyon raporu değerlendirmesi (#48'de commission-store.ts'ten ayrıldı) ─────────────────────────────────────
// Üretim (D1 kayıtlarıyla) ve statik demo (bellekteki kayıtlarla) aynı adımları kullanır. Öncelik: geçerli doğrulanmış
// kesinti → sabitlenmiş kural → seçilen kural (tahmini).
/** Satır kaydı: sabitlenmiş kural ve/veya doğrulanmış kesinti. */
export type CommissionFact={key:string;ruleId?:string|null;amount?:number|null;reference?:string|null;snapshot?:string|null;revision?:string|null};
export type CommissionCandidate={key:string;shipment:Shipment;line:SalesLine;category:ProductCategory|undefined;rule:CommissionRule|undefined};
/** Komisyonu değerlendirilecek paketler (onay bekleyenler hariç), mağaza kataloğuyla. */
export const commissionShipments=(connections:Connected[])=>connections.flatMap(c=>c.orders.filter(o=>o.status!=="pending").map(o=>({
  shipment:{...o,account:c.label} as Shipment,products:c.products,
})));
/** Her satır için kategori ve (sabitlenmemişse) seçilen kural. */
export function commissionCandidates(shipments:{shipment:Shipment;products:Product[]}[],available:CommissionRule[],mappings:CategoryMapping[],
  pinned:Map<string,CommissionFact>):CommissionCandidate[]{
  return shipments.flatMap(({shipment,products})=>(shipment.lines??[]).map(line=>{
    const key=commissionKey(shipment,line);
    const category=line.category??categoryFor(commissionProduct(shipment,line,products),shipment,mappings);
    let rule:CommissionRule|undefined;
    if(category&&commissionEligible(shipment,line)&&!hasRefund(shipment,line)&&line.units!==null&&!pinned.get(key)?.ruleId){
      rule=selectCommissionRule(available,{...shipment,categoryId:category.id, at:shipment.commissionAt??shipment.at,
        units:line.units,net:line.sales,gross:line.commissionGross??null});
    }
    return {key,shipment,line,category,rule};
  }));
}
/** Satır sonuçları: `pin` ise yalnızca sabitlenmiş kural, değilse seçilen kural (salt okunur, tahmini) uygulanır. */
export function commissionOutcomes(candidates:CommissionCandidate[],pinned:Map<string,CommissionFact>,available:CommissionRule[],pin:boolean):CommissionResult[]{
  const byId=new Map(available.map(rule=>[rule.id,rule]));
  return candidates.map(({key,shipment,line,category,rule:selected})=>{
    const fact=pinned.get(key),rule=fact?.ruleId?byId.get(fact.ruleId):pin?undefined:selected;
    const result=commissionReview(shipment,line,rule,category);
    if(fact?.amount!=null&&fact.snapshot===result.snapshot){
      return {...result,amount:fact.amount,source:"verified",reason:undefined,verifiedNote:fact.reference??undefined,
        revision:fact.revision??undefined};
    }
    if(fact?.revision)return {...result,amount:null,source:"missing",reason:"Satış değişti, kesinti yeniden teyit edilmeli",revision:fact.revision};
    return result;
  });
}
