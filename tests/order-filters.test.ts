import assert from "node:assert/strict";
import { test } from "node:test";
import type { Order } from "../lib/commerce/model";
import { orderPivot } from "../lib/commerce/order-filters";

const base={at:0,amount:90,currency:"TRY",raw:"",title:"İnce Fincan",sku:"SKU-F"};
const orders:Order[]=[
  {...base,channel:"trendyol",status:"new",id:"package-a",number:"A"},
  {...base,channel:"trendyol",status:"preparing",id:"package-b",number:"B"},
  {...base,channel:"shopify",status:"shipped",id:"order-c",number:"C"},
  {...base,channel:"shopify",status:"cancelled",id:"order-d",number:"D",title:"Kupa"},
];

test("counts channel and status choices within the other selection",()=>{
  const { rows,channels,statuses }=orderPivot(orders,"","trendyol","open");
  assert.deepEqual(rows.map(row=>row.id),["package-a","package-b"]);
  assert.deepEqual(channels.map(({value,count})=>[value,count]),[["all",2],["trendyol",2],["shopify",0]]);
  assert.deepEqual(statuses.map(({value,count})=>[value,count]),[["all",2],["active",2],["open",2],["new",1],["preparing",1]]);
});

test("uses Turkish search for both counts and rows without changing input order",()=>{
  const { rows,channels,statuses }=orderPivot(orders,"  ince  ","all","active");
  assert.deepEqual(rows.map(row=>row.id),["package-a","package-b","order-c"]);
  assert.equal(channels[0].count,3);
  assert.equal(statuses.some(option=>option.value==="cancelled"),false);
  assert.equal(orderPivot(orders,"PACKAGE-A","all","all").rows[0]?.id,"package-a");
});

test("keeps the selected and reset choices available in an empty intersection",()=>{
  const { rows,channels,statuses }=orderPivot(orders,"","shopify","open");
  assert.deepEqual(rows,[]);
  assert.equal(channels.find(option=>option.value==="trendyol")?.count,2);
  assert.equal(statuses.find(option=>option.value==="open")?.count,0);
  assert.equal(statuses.find(option=>option.value==="all")?.count,2);
});
