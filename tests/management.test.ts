import assert from "node:assert/strict";
import { test } from "node:test";
import { allocate, lineKey, managementDemo, ranked, reportRows, totals } from "../lib/commerce/management";
import { allShopLines, loadChannel, shopSalesLine, trendSalesLine } from "../lib/commerce/providers";

const now=Date.parse("2026-11-26T15:00:00+03:00");
const demo=managementDemo(now);
const [pkg]=demo.shipments;
const [cup,board]=pkg.lines!;
const [cupCost,,freight]=demo.entries;

test("management example reconciles and catalog prices never change order sales or profit",()=>{
  const rows=reportRows(demo.shipments,demo.products,demo.entries);
  assert.deepEqual(totals(rows),{units:3,sales:100000,cost:61000,shipping:10000,profit:29000,profitSales:100000,complete:2,missing:0,margin:29});
  assert.equal(ranked(rows,false)[0].records[0].line.id,cup.id);
  assert.deepEqual(rows.map(r=>r.profit),[18000,11000]);
  const products=[{...demo.products[0],price:349},demo.products[1]];
  const updated=reportRows(demo.shipments,products,demo.entries)[0];
  assert.equal(updated.product?.price,349);
  assert.equal(updated.line.sales!/updated.line.units!,30000);
  assert.equal(updated.profit,18000);
});

test("allocates every cent by original sale value, with quantity fallback when values are zero",()=>{
  assert.deepEqual(allocate(1,[1,1,1]),[1,0,0]);
  const shipments=[{...pkg,lines:[{...cup,shippedValue:0},{...board,shippedValue:0}]}];
  const costs=[...demo.entries.slice(0,2),{...freight,amount:301}];
  assert.deepEqual(reportRows(shipments,demo.products,costs).map(r=>r.shipping),[201,100]);
  const direct={...freight,kind:"freight-line" as const,key:lineKey(pkg.id,cup.id),amount:6500};
  assert.deepEqual(reportRows(demo.shipments,demo.products,[...demo.entries,direct]).map(r=>r.shipping),[6500,3500]);
});

test("keeps freight after returns and distinguishes price refunds from unit returns",()=>{
  const row={...pkg,lines:[{...cup,units:1,sales:30000},{...board,sales:35000}]};
  const report=reportRows([row],demo.products,demo.entries);
  assert.deepEqual(report.map(r=>[r.line.units,r.line.sales,r.cost,r.shipping,r.profit]),[[1,30000,18000,6000,6000],[1,35000,25000,4000,6000]]);
  const returned={...pkg,status:"returned" as const,lines:[{...cup,units:0,sales:0}]};
  const sum=totals(reportRows([returned],demo.products,[freight]));
  assert.equal(sum.profit,-10000);
  assert.equal(sum.margin,null);
});

test("only uses historical cost in the order currency and handles missing and confirmed zero freight",()=>{
  const recent={...cupCost,effective:now,amount:99999};
  const withoutFreight=reportRows([{...pkg,customerShipping:100}],demo.products,[cupCost,recent]);
  assert.equal(withoutFreight[0].unitCost,18000);
  assert.equal(withoutFreight[1].cost,null);
  assert.equal(withoutFreight[0].shipping,null);
  assert.equal(withoutFreight[0].profit,null);
  const batch=reportRows(demo.shipments,demo.products,[cupCost,recent,{...freight,amount:0}]);
  assert.equal(totals(batch).margin,40);
  assert.equal(totals(batch).missing,1);
  const other=reportRows([{...pkg,currency:"EUR"}],demo.products,demo.entries);
  assert.equal(other[0].cost,null);
  assert.equal(other[0].shipping,null);
  const dated={...cupCost,kind:"cost-line" as const,effective:0,key:lineKey(pkg.id,cup.id),amount:19000};
  assert.equal(reportRows(demo.shipments,demo.products,[...demo.entries,dated])[0].unitCost,19000);
});

test("paginates and deduplicates Shopify lines and uses net provider sales",async()=>{
  const money=(amount:number)=>({shopMoney:{amount,currencyCode:"TRY"}});
  const a={id:"a",title:"Ürün",sku:"P-1",quantity:3,currentQuantity:2,originalTotalSet:money(300),
    discountAllocations:[{allocatedAmountSet:money(30)}],priceAfterAllDiscountsBeforeTaxesSet:money(180)};
  const b={...a,id:"b"};
  const result=await allShopLines({nodes:[a],pageInfo:{hasNextPage:true,endCursor:"next"}},async cursor=>{
    assert.equal(cursor,"next");
    return {nodes:[a,b],pageInfo:{hasNextPage:false,endCursor:null}};
  });
  assert.deepEqual(result.map(l=>l.id),["a","b"]);
  const line=shopSalesLine(result[0],"TRY","fulfilled");
  assert.deepEqual([line.units,line.sales,line.shippedValue],[2,18000,27000]);
  assert.equal(shopSalesLine(result[0],"EUR","fulfilled").sales,null);
});

test("normalizes Trendyol VAT and accepted returns without removing the original allocation weight",()=>{
  const line={lineId:"a",quantity:2,lineUnitPrice:120,vatRate:20};
  const actual=trendSalesLine(line,"a","Delivered",1);
  assert.deepEqual([actual.units,actual.sales,actual.shippedValue],[1,10000,20000]);
  assert.equal(trendSalesLine(line,"a","Delivered",null).sales,null);
  assert.equal(trendSalesLine(line,"a","Cancelled",0).sales,0);
  const ambiguous=trendSalesLine({...line,discountDetails:[{lineItemPrice:120},{lineItemPrice:90}]},"a","Delivered",1);
  assert.equal(ambiguous.sales,null);
});

test("uses replacement packages, keeps distinct split packages and updates only the returned package",async t=>{
  const at=now-3600000;
  const original={orderNumber:"T-1",shipmentPackageId:"old",orderDate:at+3*3600000,lastModifiedDate:at,
    packageTotalPrice:360,currencyCode:"TRY",shipmentPackageStatus:"Delivered",
    lines:[{lineId:1,quantity:3,lineUnitPrice:120,vatRate:20}]};
  const packages=[
    original,
    {...original,shipmentPackageId:"new-1",createdBy:"split",originPackageIds:["old"],
      lastModifiedDate:at+1,lines:[{...original.lines[0],quantity:2}]},
    {...original,shipmentPackageId:"new-2",createdBy:"split",originPackageIds:["old"],
      lastModifiedDate:at+1,lines:[{...original.lines[0],quantity:1}]},
    {...original,shipmentPackageId:"new-1",lastModifiedDate:at-1},
  ];
  t.mock.method(globalThis,"fetch",async (input:URL)=>{
    if(input.pathname.endsWith("/claims"))return Response.json({totalPages:1,content:[{
      orderNumber:"T-1",orderOutboundPackageId:"new-1",items:[{claimItems:[
        {id:"refund-1",orderLineItemId:1,claimItemStatus:{name:"Accepted"}},
        {id:"refund-1",orderLineItemId:1,claimItemStatus:{name:"Accepted"}},
      ]}],
    }]});
    if(input.pathname.endsWith("/orders/stream"))return Response.json({hasMore:false,content:packages});
    assert.match(input.pathname,/products\/approved$/);
    return Response.json({totalPages:1,content:[]});
  });
  const creds={account:"1234",key:"test-key",secret:"test-secret"};
  const snapshot=await loadChannel("trendyol",creds,now);
  assert.equal(snapshot.reportPartial,false);
  assert.deepEqual(snapshot.orders.map(o=>[o.id,o.lines![0].ordered,o.lines![0].units]),[["new-1",2,1],["new-2",1,1]]);
  assert.deepEqual(await loadChannel("trendyol",creds,now),snapshot);
});
