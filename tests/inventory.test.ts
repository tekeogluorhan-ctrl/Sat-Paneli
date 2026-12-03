import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryCsvRows, inventoryPivot, inventoryQuantity, inventoryRows, inventoryStores, inventoryTotals, minorText, physicalTotals, physicalUnlinked, physicalValue } from "../lib/commerce/inventory";
import { recordKey, storeKey, type Connected, type Product } from "../lib/commerce/model";
import { applySharedStock, directAccount, directStock, type DirectProduct } from "../lib/commerce/direct-sale";
import { maxMoney } from "../lib/commerce/profit";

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

// ── #26 Fiziki envanter değeri ──

function physicalItem(fields:Partial<DirectProduct>={}):DirectProduct {
  return {id:"p-fiz-01",channel:"manual",account:directAccount,name:"Fiziki ürün",sku:"FIZ-01",barcode:"",quantity:10,price:900,
    currency:"TRY",revision:"r1",unitCost:60000,countedAt:1,shortage:0,...fields};
}
const shopify=(products:Product[]):Connected=>({channel:"shopify",label:"global",products,orders:[],partial:false,syncedAt:0,revision:"qa",error:null});

test("FIZ-01: 10 fiziki adet × 600,00 TL = 6.000,00 TL; mağaza sütunları korunur, değer çoğalmaz",()=>{
  const fiz=physicalItem();
  const trendyol=item("1001",{id:"t1",sku:"FIZ-01",quantity:7,price:950});
  const usd=item("global",{id:"s1",channel:"shopify",sku:"FIZ-01",quantity:4,price:30,currency:"USD"});
  const stores=inventoryStores([connection("1001",[trendyol]),shopify([usd])],[],[fiz]);
  const rows=inventoryRows(stores);
  assert.equal(rows.length,1);
  const totals=inventoryTotals(rows,inventoryQuantity);
  assert.deepEqual([totals.get(storeKey("trendyol","1001"))?.quantity,totals.get(storeKey("shopify","global"))?.quantity],[7,4]);
  const value=physicalValue(rows[0].entries);
  assert.equal(value.status,"valued");
  assert.equal(value.value,BigInt(600000));
  assert.equal(minorText(value.value!),"₺6.000,00");
  const total=physicalTotals(rows);
  assert.deepEqual([total.value,total.valued,total.complete,total.missingSkus],[BigInt(600000),1,true,0]);
  // Fiziki envanter görünümünde ve ürün detayında aynı değer.
  const own=inventoryRows(stores,stores.find(s=>s.channel==="manual"));
  assert.equal(physicalValue(own[0].entries).value,BigInt(600000));
  assert.equal(physicalValue([fiz]).value,BigInt(600000));
  // USD satış fiyatı fiziki maliyet sayılmaz; değer TRY.
  assert.equal(physicalValue([usd]).status,"no-physical");
});

test("mağaza görünümü detayı: fiziki stoğa bağlı ilanda \"Fiziki kayıt yok\" yazmaz, yalnızca bağsız ilanda yazar",()=>{
  const fiz=physicalItem();
  const linked=item("1001",{id:"t1",sku:"FIZ-01",quantity:7,price:950});
  const unlinked=item("1001",{id:"t2",sku:"FIZ-01",name:"Fiziki ürün (ikinci ilan)",quantity:3,price:950});
  const usd=item("global",{id:"s1",channel:"shopify",sku:"FIZ-01",quantity:4,price:30,currency:"USD"});
  const raw=[connection("1001",[linked,unlinked]),shopify([usd])];
  // Sunucunun stok eşitlemesi: aynı SKU'nun iki Trendyol ilanından biri fiziki kayda bağlı, biri bağlanamamış; Shopify bağlı.
  const stocked=applySharedStock(raw,{
    [recordKey(linked)]:{quantity:10,linked:true},
    [recordKey(unlinked)]:{quantity:null,linked:false},
    [recordKey(usd)]:{quantity:10,linked:true},
  });
  const stores=inventoryStores(stocked,[],[fiz]);
  const trendyol=inventoryRows(stores,stores.find(s=>s.key===storeKey("trendyol","1001")));
  const byId=(id:string)=>trendyol.find(row=>row.entries[0].id===id)!;
  assert.equal(trendyol.length,2);
  // Mağaza satırı yalnızca ilanı taşır; fiziki kayıt satırda yok ama bu, eşleşme yok demek değildir.
  assert.equal(physicalValue(byId("t1").entries).status,"no-physical");
  assert.equal(physicalUnlinked(byId("t1").entries),false);
  assert.equal(physicalUnlinked(byId("t2").entries),true);
  const shop=inventoryRows(stores,stores.find(s=>s.key===storeKey("shopify","global")));
  assert.equal(physicalUnlinked(shop[0].entries),false);
  // Tüm envanter: bağlı ilanlar fiziki kayıtla aynı satırda; değer bir kez, uyarı yok.
  const all=inventoryRows(stores);
  for(const row of all)assert.equal(physicalUnlinked(row.entries),false);
  assert.equal(physicalTotals(all).value,BigInt(600000));
  // Fiziki kaydı hiç olmayan SKU'nun bağsız ilanı her iki görünümde de uyarı alır.
  const orphan=item("1001",{id:"t3",sku:"YOK-01",name:"Fiziki kaydı yok"});
  const lone=inventoryStores(applySharedStock([connection("1001",[orphan])],{[recordKey(orphan)]:{quantity:null,linked:false}}),[],[fiz]);
  assert.equal(physicalUnlinked(inventoryRows(lone,lone.find(s=>s.channel==="trendyol"))[0].entries),true);
  assert.equal(physicalUnlinked(inventoryRows(lone).find(row=>row.sku==="YOK-01")!.entries),true);
  // Bağlantısı bilinmeyen ilan (demo / eşitleme yok) ve fiziki kartın kendisi uyarı almaz.
  assert.equal(physicalUnlinked([item("demo",{sku:"FIZ-01"})]),false);
  assert.equal(physicalUnlinked([fiz]),false);
});

test("FIZ-02: maliyeti eksik ürün kısmi değer ve eksik SKU/adet; dip toplam tüm filtrelenmiş sayfaları kapsar",()=>{
  const fiz=physicalItem(), missing=physicalItem({id:"p-fiz-02",sku:"FIZ-02",name:"Maliyetsiz ürün",quantity:4,unitCost:null});
  const extra=Array.from({length:20},(_,i)=>physicalItem({id:"p-x"+i,sku:"FIZ-X"+String(i).padStart(2,"0"),name:"Fiziki ürün ek "+i,quantity:1,unitCost:100}));
  const stores=inventoryStores([],[],[fiz,missing]);
  const both=inventoryPivot(inventoryRows(stores),"fiz","all").rows;
  const total=physicalTotals(both);
  assert.deepEqual([total.value,total.complete,total.missingSkus,total.missingUnits],[BigInt(600000),false,1,4]);
  assert.equal(physicalValue(both.find(r=>r.sku==="FIZ-02")!.entries).status,"missing-cost");
  const only=physicalTotals(inventoryPivot(inventoryRows(stores),"FIZ-01","all").rows);
  assert.deepEqual([only.value,only.complete],[BigInt(600000),true]);
  // 22 ürün (12'lik sayfalarla iki sayfa): toplam bütün filtrelenmiş kayıtları içerir.
  const many=inventoryPivot(inventoryRows(inventoryStores([],[],[fiz,missing,...extra])),"","all").rows;
  assert.equal(many.length,22);
  assert.equal(physicalTotals(many).value,BigInt(600000+20*100));
});

test("satış ve maliyet güncellemesi: 9 adet 5.400,00 TL, 625,25 TL ile 5.627,25 TL",()=>{
  assert.equal(minorText(physicalValue([physicalItem({quantity:9})]).value!),"₺5.400,00");
  assert.equal(minorText(physicalValue([physicalItem({quantity:9,unitCost:62525})]).value!),"₺5.627,25");
});

test("geçerli sıfırlar ve hesaplanamayan durumlar ayrı gösterilir",()=>{
  assert.deepEqual([physicalValue([physicalItem({quantity:0})]).status,physicalValue([physicalItem({quantity:0})]).value],["valued",BigInt(0)]);
  assert.deepEqual([physicalValue([physicalItem({unitCost:0})]).status,physicalValue([physicalItem({unitCost:0})]).value],["valued",BigInt(0)]);
  const uncounted=physicalValue([physicalItem({countedAt:null})]);
  assert.deepEqual([uncounted.status,uncounted.value],["uncounted",null]);
  const missing=physicalValue([physicalItem({unitCost:null})]);
  assert.deepEqual([missing.status,missing.value],["missing-cost",null]);
  const listing=physicalValue([item("1001")]);
  assert.deepEqual([listing.status,listing.value],["no-physical",null]);
  // Demo/örnek "manual" kaydı fiziki kayıt değildir; satış fiyatı maliyet olarak kullanılmaz.
  assert.equal(physicalValue([item("örnek",{channel:"manual",price:600})]).status,"no-physical");
  // Sayılmış 0 adet ve maliyeti eksik ürün eksik adet sayısına girmez; sayım bekleyen ayrıca sayılır.
  const total=physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({id:"a",sku:"A",quantity:0,unitCost:null}),physicalItem({id:"b",sku:"B",countedAt:null})])));
  assert.deepEqual([total.missingSkus,total.uncounted,total.complete,total.valued],[0,1,false,0]);
});

test("desteklenen en yüksek adet × maliyet kuruş kaybetmez",()=>{
  const big=physicalValue([physicalItem({quantity:1_000_000_000,unitCost:maxMoney})]);
  assert.equal(big.value,BigInt("999999999000000000"));
  // Güvenli tam sayı sınırının üstünde, float'ta yuvarlanacak tek basamaklı sonuç: son kuruş korunur.
  const odd=physicalValue([physicalItem({quantity:999_999_999,unitCost:maxMoney})]);
  assert.ok(odd.value!>BigInt(Number.MAX_SAFE_INTEGER));
  assert.equal(odd.value,BigInt("999999998000000001"));
  assert.equal(minorText(odd.value!),"₺9.999.999.980.000.000,01");
  assert.equal(minorText(big.value!),"₺9.999.999.990.000.000,00");
  const sum=physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({id:"a",sku:"A",quantity:1_000_000_000,unitCost:maxMoney}),physicalItem({id:"b",sku:"B",quantity:1_000_000_000,unitCost:maxMoney})])));
  assert.equal(sum.value,BigInt("1999999998000000000"));
  assert.equal(minorText(physicalTotals([]).value),"₺0,00");
});
