import assert from "node:assert/strict";
import { test } from "node:test";
import { commissionKey, type CommissionResult } from "../lib/commerce/commission";
import { lineKey, managementDemo, reportRows, type Shipment } from "../lib/commerce/management";
import { calculateOrderProfits, directOrderProfit, initialOrderProfit, orderProfitKey } from "../lib/commerce/order-profit";
import { netDirectSale } from "../lib/commerce/direct-sale";

const demo = managementDemo(Date.parse("2026-11-26T15:00:00+03:00"));
const [order] = demo.shipments;
const [cup, board] = order.lines!;
const [cupCost, boardCost, freight] = demo.entries;
const verified = (shipment:Shipment,amount:number, source:CommissionResult["source"]="verified"):CommissionResult[] =>
  (shipment.lines ?? []).map(line => ({key:commissionKey(shipment,line), amount, source, snapshot:"sample"}));

test("reuses sales, allocated seller freight and commissions for all lines of a package",()=>{
  const commissions = verified(order, 1000, "rule");
  const result = calculateOrderProfits([order],demo.products,demo.entries,commissions);
  assert.deepEqual(result[orderProfitKey(order)],{amount:27000,source:"rate"});
  const incomplete = calculateOrderProfits([order],demo.products,demo.entries,commissions.slice(0,1));
  assert.equal(incomplete[orderProfitKey(order)].amount,null);
  const noFreight = calculateOrderProfits([order],demo.products,[cupCost,boardCost],commissions);
  assert.equal(noFreight[orderProfitKey(order)].amount,null);
});

test("keeps cancelled profit at zero and uses only verified seller freight on a full return",()=>{
  const cancelled = {...order,status:"cancelled" as const};
  const returned:Shipment = {...order,status:"returned",lines:[{...cup,ordered:2,units:0,sales:0}]};
  assert.deepEqual(initialOrderProfit(cancelled),{amount:0,source:"cancelled"});
  const profit = calculateOrderProfits([returned],demo.products,[freight],verified(returned,1500));
  assert.deepEqual(profit[orderProfitKey(returned)],{amount:-10000,source:"returned"});
  const lines = [{...cup,ordered:2,units:0,sales:0},{...board,ordered:1,units:0,sales:0}];
  const refunded:Shipment = {...order,status:"delivered",lines};
  assert.deepEqual(calculateOrderProfits([refunded],[],[freight],[])[orderProfitKey(refunded)],
    {amount:-10000,source:"returned"});
  const cancelledResult = calculateOrderProfits([cancelled],[],[freight],verified(cancelled,1400));
  assert.deepEqual(cancelledResult[orderProfitKey(cancelled)],{amount:0,source:"cancelled"});
});

test("separates zero freight, unknown freight and incomplete line-level return costs",()=>{
  const returned:Shipment = {...order,status:"returned",lines:[{...cup,units:0,sales:0},{...board,units:0,sales:0}],customerShipping:49};
  const key = orderProfitKey(returned);
  const noFreight = calculateOrderProfits([returned],[],[],[]);
  assert.deepEqual(noFreight[key],{amount:null,source:"returned"});
  const prepaid = calculateOrderProfits([returned],[],[{...freight,amount:0}],[]);
  assert.equal(prepaid[key].amount,0);
  const lineFreight = {...freight,kind:"freight-line" as const,key:lineKey(order.id,cup.id),amount:2700};
  assert.equal(calculateOrderProfits([returned],[],[lineFreight],[])[key].amount,null);
  const other = {...lineFreight,key:lineKey(order.id,board.id),amount:6500};
  assert.equal(calculateOrderProfits([returned],[],[lineFreight,other],[])[key].amount,-9200);
  const oldSnapshot = {...returned,lines:undefined};
  assert.equal(calculateOrderProfits([oldSnapshot],[],[freight],[])[key].amount,-10000);
});

test("keeps identical package IDs apart across shops and currencies",()=>{
  const other = {...order,account:"Mağaza 2"};
  const exported = {...order,currency:"EUR"};
  const result = calculateOrderProfits([order,other,exported],demo.products,demo.entries,verified(order,1000));
  assert.equal(result[orderProfitKey(order)].amount,27000);
  assert.equal(result[orderProfitKey(other)].amount,null);
  assert.equal(result[orderProfitKey(exported)].amount,null);
});

test("only fully refunded packages are treated as shipping losses",()=>{
  const partial = {...order,lines:[{...cup,units:1,sales:30000,commissionAdjusted:true},board]};
  const net = calculateOrderProfits([partial],demo.products,demo.entries,verified(partial,1000));
  assert.deepEqual(net[orderProfitKey(partial)],{amount:15000,source:"net"});

  const mixed = {...order,lines:[{...cup,ordered:0,units:0,sales:0,shippedValue:0},board]};
  const result = calculateOrderProfits([mixed],demo.products,demo.entries,verified(mixed,1000).slice(1));
  assert.deepEqual(result[orderProfitKey(mixed)],{amount:4000,source:"net"});
});

test("uses the direct sale's recorded cost, zero seller freight and zero marketplace commission",()=>{
  const directLine={...cup,units:2,sales:netDirectSale(24000,2000),unitCost:5000};
  const direct:Shipment={...order,channel:"manual",account:"İşletme stoğu",lines:[directLine],
    stockSource:{channel:"trendyol",account:order.account}};
  const [row]=reportRows([direct],demo.products,demo.entries);
  assert.equal(row.product?.id,cup.variant);
  assert.deepEqual([row.cost,row.shipping,row.profit],[10000,0,10000]);
  assert.deepEqual(directOrderProfit(direct),{amount:10000,source:"net"});
  assert.equal(directOrderProfit({...direct,lines:[{...directLine,sales:null}]}).amount,null);
});
