import type { ProfitRecord, ProfitInputs } from "./profit";
const rows: ProfitInputs[] = [
  {sku:"EV-207",name:"Taş seramik kupa · Adaçayı",channel:"trendyol",currency:"TRY",sale:36900,purchase:21000,extra:1200,shipping:5400,commissionBp:1000,units:18},
  {sku:"EV-207",name:"Taş seramik kupa · Adaçayı",channel:"shopify",currency:"TRY",sale:37900,purchase:21000,extra:1200,shipping:4500,commissionBp:300,units:12},
  {sku:"MT-132",name:"Meşe servis tahtası",channel:"trendyol",currency:"TRY",sale:69500,purchase:38000,extra:2000,shipping:6500,commissionBp:1000,units:16},
  {sku:"MT-306",name:"Kahve demleme seti",channel:"shopify",currency:"TRY",sale:154000,purchase:95000,extra:4500,shipping:8500,commissionBp:300,units:8},
  {sku:"MT-116",name:"Emaye sütlük · Fildişi",channel:"trendyol",currency:"TRY",sale:72000,purchase:54000,extra:2500,shipping:9500,commissionBp:1200,units:10},
  {sku:"EV-118",name:"Keten peçete · İkili set",channel:"manual",currency:"TRY",sale:32900,purchase:25000,extra:1900,shipping:6000,commissionBp:0,units:6},
];
export const exampleAnalyses: ProfitRecord[] = rows.map((r,i)=>({...r,id:"example-"+i,revision:"example-initial"}));
