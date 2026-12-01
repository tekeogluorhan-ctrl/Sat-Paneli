import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryCsvRows, inventoryPivot, inventoryRows, inventoryStores } from "../lib/commerce/inventory";
import { recordKey, storeKey, type Connected, type Product } from "../lib/commerce/model";
import { applySharedStock, directStock } from "../lib/commerce/direct-sale";

function item(account:string, fields:Partial<Product>={}):Product {
  return {id:"1",channel:"trendyol",account,name:"İnce fincan",sku:"INC-01",barcode:"868123",
    quantity:4,price:140,currency:"TRY",...fields};
}

function connection(label:string, products:Product[]):Connected {
  return {channel:"trendyol",label,products,orders:[],partial:false,syncedAt:0,revision:"qa",error:null};
}

test("selects one connection's inventory and compares matching SKUs across accounts without combining figures",()=>{
  const first=item("1001"), second=item("1002",{quantity:17,price:7.5,currency:"USD"});
  const stores=inventoryStores([connection("1001",[first]),connection("1002",[second]),connection("1003",[])],
    [item("sample")]);
  assert.deepEqual(stores.map(store=>store.key),["1001","1002","1003"].map(account=>storeKey("trendyol",account)));
  assert.deepEqual(inventoryRows(stores,stores[0]).map(row=>row.entries),[[first]]);
  assert.deepEqual(inventoryRows(stores,stores[1]).map(row=>row.entries),[[second]]);
  assert.deepEqual(inventoryRows(stores,stores[2]),[]);
  const combined=inventoryRows(stores);
  assert.equal(combined.length,1);
  assert.equal(combined[0].diff,true);
  assert.deepEqual(combined[0].entries,[first,second]);
  assert.deepEqual(inventoryCsvRows(combined).slice(1).map(row=>row.slice(4,8)),[
    ["1001",4,140,"TRY"],["1002",17,7.5,"USD"],
  ]);
});

test("preserves repeated or absent product codes as distinct store listings",()=>{
  const products=[item("1001"),item("1001",{id:"2",name:"İnce fincan XL",quantity:0}),item("1001",{id:"3",sku:""})];
  const second=item("1002",{id:"3",sku:""});
  const stores=inventoryStores([connection("1001",products),connection("1002",[second])],[]);
  const own=inventoryRows(stores,stores[0]);
  assert.equal(own.length,3);
  assert.equal(new Set(own.map(row=>row.key)).size,3);
  assert.equal(own.filter(row=>row.ambiguous).length,2);
  const combined=inventoryRows(stores);
  assert.equal(combined.filter(row=>!row.sku).length,2);
  assert.equal(combined.find(row=>row.sku==="INC-01")?.diff,false);
});

test("search and stock pivots distinguish zero, low and unavailable quantities",()=>{
  const low=item("1001");
  const out=item("1002",{quantity:0,price:0});
  const unknown=item("1001",{id:"2",sku:"K-01",name:"Kapak",quantity:null,barcode:"86901"});
  const stores=inventoryStores([connection("1001",[low,unknown]),connection("1002",[out])],[]);
  const combined=inventoryRows(stores);
  const bySku=inventoryPivot(combined,"inc","all");
  assert.deepEqual(bySku.counts,{all:1,low:1,out:1,diff:1,unknown:0});
  assert.deepEqual(inventoryPivot(combined,"  ince  ","out").rows[0].entries,[low,out]);
  assert.deepEqual(inventoryPivot(combined,"86901","unknown").rows[0].entries,[unknown]);
  assert.equal(inventoryPivot(inventoryRows(stores,stores[1]),"","low").rows.length,0);
  assert.deepEqual(inventoryCsvRows(inventoryPivot(combined,"","out").rows).at(-1)?.slice(5),[0,0,"TRY","Tükenen"]);
});

test("displays bounded stock alongside the provider quantity and hides demo rows",()=>{
  const first=item("1001"),second=item("1002"),local={...first,...directStock,quantity:11};
  const raw=[connection("1001",[first]),connection("1002",[second])];
  const stocked=applySharedStock(raw,{
    [recordKey(first)]:{quantity:1,linked:true},
    [recordKey(second)]:{quantity:4,linked:true},
  });
  assert.equal(stocked[0].products[0].quantity,1);
  assert.equal(stocked[1].products[0].quantity,4);
  assert.equal(first.quantity,4);
  assert.equal(stocked[0].products[0].reportedQuantity,4);
  assert.equal(applySharedStock(raw,{})[0].products[0].physicalLinked,false);
  const stores=inventoryStores(stocked,[item("demo")],[local]);
  assert.deepEqual(stores.map(store=>store.products[0].quantity),[1,4,11]);
  assert.equal(inventoryRows(stores)[0].diff,true);
  assert.equal(inventoryRows(inventoryStores(applySharedStock(raw,{
    [recordKey(first)]:{quantity:4,linked:true},
    [recordKey(second)]:{quantity:4,linked:true},
  }),[],[local]))[0].diff,false);
  assert.deepEqual(inventoryStores([], [item("demo")], [local]).flatMap(store=>store.products),[local]);
});
