import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryCsvRows, inventoryPivot, inventoryQuantity, inventoryRows, inventoryStores, inventoryTotals } from "../lib/commerce/inventory";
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

test("total stock follows filtered materials and keeps physical and reported store quantities separate",()=>{
  const first=item("1001",{quantity:2,reportedQuantity:9,physicalLinked:true});
  const other=item("1001",{id:"2",sku:"K-01",name:"Kapak",quantity:5,reportedQuantity:null});
  const empty=item("1002",{quantity:2,reportedQuantity:0,physicalLinked:true});
  const physical={...first,...directStock,name:"Fincan",reportedQuantity:undefined};
  const rows=inventoryRows(inventoryStores([
    connection("1001",[first,other]),connection("1002",[empty]),
  ],[],[physical]));

  const firstStore=storeKey("trendyol","1001"),secondStore=storeKey("trendyol","1002");
  const totals=inventoryTotals(rows,inventoryQuantity);
  assert.deepEqual(rows.map(row=>row.name),["Fincan","Kapak"]);
  assert.deepEqual(totals.get(storeKey(directStock.channel,directStock.account)),{quantity:2,known:1,unknown:0});
  assert.deepEqual(totals.get(firstStore),{quantity:9,known:1,unknown:1});
  assert.deepEqual(totals.get(secondStore),{quantity:0,known:1,unknown:0});

  const out=inventoryPivot(rows,"","out",inventoryQuantity).rows;
  assert.deepEqual(out.map(row=>row.sku),["INC-01"]);
  assert.deepEqual(inventoryTotals(out,inventoryQuantity).get(firstStore),{quantity:9,known:1,unknown:0});
  const unknown=inventoryPivot(rows,"Kapak","unknown",inventoryQuantity).rows;
  assert.deepEqual(inventoryTotals(unknown,inventoryQuantity).get(firstStore),{quantity:0,known:0,unknown:1});
  assert.equal(inventoryCsvRows(out,inventoryQuantity)[1][5],9);
});

test("#16: aynı SKU tek satırda; fiziki ve mağaza dip toplamları filtreye uyan tüm satırları kapsar",()=>{
  const store=(channel:"trendyol"|"shopify",account:string,id:string,sku:string,reported:number)=>
    item(account,{channel,id,sku,name:sku,quantity:reported,reportedQuantity:reported,physicalLinked:true});
  const physical=(sku:string,quantity:number)=>({...item("x",{id:sku,sku,name:sku,quantity}),...directStock,reportedQuantity:undefined});
  const shop=(channel:"trendyol"|"shopify",label:string,products:Product[]):Connected=>({...connection(label,products),channel});
  const stores=inventoryStores([
    shop("trendyol","T1",[store("trendyol","T1","t1","DENEME-01",5),store("trendyol","T1","t2","DENEME-02",6)]),
    shop("shopify","S1",[store("shopify","S1","s1","DENEME-01",5),store("shopify","S1","s2","DENEME-02",8)]),
  ],[],[physical("DENEME-01",5),physical("DENEME-02",7)]);
  const rows=inventoryRows(stores);
  assert.deepEqual(rows.map(row=>[row.sku,row.entries.length]),[["DENEME-01",3],["DENEME-02",3]]);

  const keys=[storeKey(directStock.channel,directStock.account),storeKey("trendyol","T1"),storeKey("shopify","S1")];
  const totals=inventoryTotals(rows,inventoryQuantity);
  assert.deepEqual(keys.map(key=>totals.get(key)?.quantity),[12,11,13]);

  const second=inventoryPivot(rows,"DENEME-02","all",inventoryQuantity).rows;
  assert.deepEqual(keys.map(key=>inventoryTotals(second,inventoryQuantity).get(key)?.quantity),[7,6,8]);

  // Ekran dip toplamı sayfalamadan önce filtrelenmiş tüm satırlardan hesaplar; ilk sayfa kesiti tüm toplamı değiştirmez.
  const many=[...rows,...Array.from({length:30},(_,i)=>({...rows[1],key:"ek-"+i}))];
  const all=inventoryTotals(many,inventoryQuantity), firstPage=inventoryTotals(many.slice(0,12),inventoryQuantity);
  assert.equal(all.get(keys[0])?.quantity,5+7*31);
  assert.notEqual(firstPage.get(keys[0])?.quantity,all.get(keys[0])?.quantity);
});
