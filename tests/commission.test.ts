import assert from "node:assert/strict";
import { test } from "node:test";
import { basisNames, categoryFor, commissionAmount, commissionProduct, commissionReview, commissionTotals,
  sampleCommissionRules, selectCommissionRule, type CommissionRule } from "../lib/commerce/commission";
import { managementDemo, reportRows } from "../lib/commerce/management";
import { shopSalesLine, trendSalesLine } from "../lib/commerce/providers";

const now=Date.parse("2026-11-26T15:00:00+03:00");
const demo=managementDemo(now);
const [shipment]=demo.shipments;
const [line]=shipment.lines!;
const [rule]=sampleCommissionRules();

test("applies the complete amount at the inclusive unit-price boundary in the correct shop, currency and period",()=>{
  const scope={...shipment,categoryId:rule.categoryId,units:2,net:200000,gross:null};
  const rates:CommissionRule[]=[
    {...rule,maximum:100000,rateBp:1500},
    {...rule,id:"high",minimum:100000,rateBp:1200},
  ];
  assert.equal(selectCommissionRule(rates,scope)?.id,"high");
  assert.equal(selectCommissionRule(rates,{...scope,net:199999})?.rateBp,1500);
  assert.equal(selectCommissionRule(rates,{...scope,currency:"EUR"}),undefined);
  assert.equal(selectCommissionRule(rates,{...scope,account:"other"}),undefined);
  assert.equal(selectCommissionRule(rates.map(r=>({...r,until:scope.at})),scope),undefined);
  assert.equal(selectCommissionRule(rates.map(r=>({...r,basis:"gross"})),scope),undefined);
  assert.equal(commissionAmount(100000,1200,0),12000);
});

test("keeps confirmed zero and rounds the VAT-exclusive expense once at line level",()=>{
  assert.equal(commissionAmount(100000,0,0),0);
  assert.equal(commissionAmount(100000,1200,2000),10000);
  assert.equal(commissionAmount(5,1000,0),1);
  const estimated=commissionReview(shipment,line,{...rule,rateBp:0},line.category);
  assert.equal(estimated.amount,0);
  assert.equal(commissionReview(shipment,line,{...rule,basis:"gross"},line.category).amount,null);
  assert.equal(commissionReview(shipment,{...line,units:1},rule,line.category).amount,null);
  assert.equal(basisNames.net,"KDV hariç");
});

test("reconciles the demonstration, and leaves rows out of the post-commission margin when inputs are incomplete",()=>{
  const rows=reportRows(demo.shipments,demo.products,demo.entries);
  const review=rows.map(r=>{
    const category=r.line.category!;
    const matched=selectCommissionRule(sampleCommissionRules(),{...r.shipment,categoryId:category.id,
      units:r.line.units!,net:r.line.sales,gross:null});
    return {profit:r.profit,sales:r.line.sales,commission:commissionReview(r.shipment,r.line,matched,category)};
  });
  assert.deepEqual(commissionTotals(review),{complete:2,estimated:2,commission:12000,profit:17000,known:2,margin:17});
  assert.equal(commissionTotals([review[0],{...review[1],commission:undefined}]).margin,18);
});

test("uses unique channel product identities for category fallback",()=>{
  const product=commissionProduct(shipment,line,demo.products);
  assert.equal(product?.id,"1");
  const mapping={channel:shipment.channel,account:shipment.account,productId:"1",categoryId:"verified",categoryName:"Doğrulanmış"};
  assert.equal(categoryFor(product,shipment,[mapping])?.id,"verified");
  assert.equal(categoryFor(product,{...shipment,account:"other"},[mapping])?.id,line.category?.id);
  assert.equal(commissionProduct(shipment,{...line,variant:undefined},[demo.products[0],{...demo.products[0],id:"other"}]),undefined);
});

test("uses gross amounts only with provider evidence and flags returns for re-verification",()=>{
  const trend=trendSalesLine({lineId:"a",quantity:2,lineUnitPrice:120,vatRate:20,productCategoryId:"42"},"a","Delivered",0);
  assert.deepEqual([trend.sales,trend.commissionGross,trend.category?.id],[20000,24000,"42"]);
  const money=(amount:number)=>({shopMoney:{amount,currencyCode:"TRY"}});
  const shop={id:"a",title:"Ürün",quantity:2,currentQuantity:2,originalTotalSet:money(300),
    discountAllocations:[],priceAfterAllDiscountsBeforeTaxesSet:money(200),taxLines:[{priceSet:money(40)}]};
  assert.equal(shopSalesLine(shop,"TRY","fulfilled").commissionGross,24000);
  const returned=shopSalesLine({...shop,currentQuantity:1},"TRY","fulfilled");
  assert.equal(returned.commissionGross,null);
  assert.equal(returned.commissionAdjusted,true);
});
