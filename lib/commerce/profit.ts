import { amountText, names, type Channel } from "./model";

export type AnalysisChannel = Channel | "manual";
export const analysisNames: Record<AnalysisChannel,string> = { ...names, manual: "Doğrudan satış" };
export type ProfitInputs = {
  sku: string; name: string; channel: AnalysisChannel; account?:string; currency: string;
  sale: number; purchase: number; shipping: number; extra: number; commissionBp: number; units: number;
};
export type ProfitRecord = ProfitInputs & { id: string; revision: string };
export type ProfitFilter = "all" | "profit" | "loss" | "even";
export const maxMoney = 999_999_999;
export const maxUnits = 100_000;
export const sameListing = (a: Pick<ProfitInputs,"sku"|"currency"|"channel"|"account">, b:Pick<ProfitInputs,"sku"|"currency"|"channel"|"account">) =>
  a.channel===b.channel && (a.account??"")===(b.account??"") && a.currency===b.currency && a.sku===b.sku;

export function measure(p: Pick<ProfitInputs,"sale"|"purchase"|"shipping"|"extra"|"commissionBp">) {
  const commission = Math.round(p.sale * p.commissionBp / 10_000);
  const cost = p.purchase + p.shipping + p.extra + commission;
  const profit = p.sale - cost;
  return { commission, cost, profit, margin: p.sale > 0 ? 100 * profit / p.sale : null };
}
export const money = (minor: number, currency: string) => amountText(minor / 100,currency,true);
export const percent = (v: number | null) => v === null ? "—" : (v<0?"−":"")+"%"+Math.abs(v).toLocaleString("tr-TR",{minimumFractionDigits:1,maximumFractionDigits:2});
export const signClass = (v:number) => v<0 ? "loss" : v>0 ? "positive" : "even";
export const groupMargin = (g:{sales:number;profit:number}) => g.sales>0?100*g.profit/g.sales:null;

export type ProfitGroup = {
  key:string;sku:string;name:string;currency:string;entries:ProfitRecord[];
  units:number;sales:number;cost:number;profit:number;purchase:number;shipping:number;extra:number;commission:number;
};
export function groupedCosts(records: ProfitRecord[]) {
  const groups = new Map<string,ProfitGroup>();
  for (const record of records) {
    const key = JSON.stringify([record.currency,record.sku]);
    const group = groups.get(key) ?? { key,sku:record.sku,name:record.name,currency:record.currency,entries:[], units:0,
      sales:0,cost:0,profit:0,purchase:0,shipping:0,extra:0,commission:0 };
    const unit = measure(record);
    group.entries.push(record);
    group.units += record.units;
    group.sales += record.sale * record.units;
    group.cost += unit.cost * record.units;
    group.profit += unit.profit * record.units;
    group.purchase += record.purchase * record.units;
    group.shipping += record.shipping * record.units;
    group.extra += record.extra * record.units;
    group.commission += unit.commission * record.units;
    groups.set(key,group);
  }
  return [...groups.values()];
}
export function filteredGroups(records:ProfitRecord[], currency:string, channel:string, filter:ProfitFilter, query:string) {
  const entries=records.filter(r=>r.currency===currency&&(channel==="all"||r.channel===channel));
  const term=query.trim().toLocaleLowerCase("tr");
  return groupedCosts(entries).filter(g=>(filter==="all"||profitStatus(g.profit)===filter)&&
    (!term||g.entries.some(r=>(r.name+" "+r.sku).toLocaleLowerCase("tr").includes(term))));
}
export function summarize(groups: ProfitGroup[]) {
  return groups.reduce((s,g)=>({units:s.units+g.units,sales:s.sales+g.sales,cost:s.cost+g.cost,profit:s.profit+g.profit}),{units:0,sales:0,cost:0,profit:0});
}
export function profitStatus(value:number): Exclude<ProfitFilter,"all"> {
  return value>0?"profit":value<0?"loss":"even";
}
export const statusNames: Record<ProfitFilter,string> = {all:"Tüm sonuçlar",profit:"Kârlı",loss:"Zararda",even:"Başabaş"};

export function parseMinor(input: string, optional = false): number | null {
  const value=input.trim();
  if (!value) return optional ? 0 : null;
  let whole: string, fraction: string;
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(value)) {
    [whole,fraction=""] = value.replace(/\./g,"").split(",");
  } else if (/^\d+(?:[.,]\d{1,2})?$/.test(value)) {
    [whole,fraction=""] = value.split(/[.,]/);
  } else { return null; }
  const result=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  return Number.isSafeInteger(result)&&result<=maxMoney ? result : null;
}
export const inputMinor = (n:number) => (n/100).toLocaleString("tr-TR",{useGrouping:false,maximumFractionDigits:2});
