import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryCsvRows, inventoryPivot, inventoryQuantity, inventoryRows, inventoryStores, inventoryTotals, liquidation, minorText, parseDiscountRate, physicalTotals, physicalUnlinked, physicalValue } from "../lib/commerce/inventory";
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

// ── Stok elden çıkarma senaryosu (#42) ──────────────────────────────────────────────────────────
import { exampleWorkspace } from "../lib/commerce/demo";
const rate = (text:string) => parseDiscountRate(text);
const sell = (total:ReturnType<typeof physicalTotals>, text:string) => {
  const {proceeds, loss, partial} = liquidation(total, parseDiscountRate(text).bp);
  return [proceeds===null?null:minorText(proceeds), loss===null?null:minorText(loss), partial];
};

test("#42 oran girişi: 0–100, en fazla iki ondalık, virgül = nokta; boş, negatif, sınır dışı, üç ondalık ve harf hesaplanmaz",()=>{
  assert.deepEqual(rate("12,50"),{bp:1250,error:null});
  assert.deepEqual(rate("12.50"),rate("12,50"));
  assert.deepEqual([rate("12,5").bp,rate("0").bp,rate("100").bp,rate("100,00").bp,rate(" 20 ").bp,rate("0,01").bp,rate("007").bp],[1250,0,10000,10000,2000,1,700]);
  assert.deepEqual(rate(""),{bp:null,error:null});
  assert.deepEqual(rate("   "),{bp:null,error:null});
  for (const bad of ["-5","100,01","101","1000","12,505","12.555","abc","12a","%20","20%","1,2,3",",5","5,","1e2"]) {
    const r = rate(bad);
    assert.equal(r.bp,null,bad);
    assert.ok(r.error,bad+" için açıklama");
  }
  assert.match(rate("-5").error!,/negatif/);
  assert.match(rate("101").error!,/100'ü aşamaz/);
  assert.match(rate("12,505").error!,/iki ondalık/);
});

test("#42 EV-405: 34 × 220,00 = 7.480,00; %20 → 5.984,00 / 1.496,00; %0 ve %100; demo ve üretim aynı hesap",()=>{
  const ws = exampleWorkspace(Date.UTC(2026,11,4));
  // Demo: örnek fiziki kartlarla aynı physicalTotals → liquidation.
  const rows = inventoryPivot(inventoryRows(inventoryStores([],[],ws.physical)),"EV-405","all").rows;
  const total = physicalTotals(rows);
  assert.equal(minorText(total.value),"₺7.480,00");
  assert.deepEqual(sell(total,"20"),["₺5.984,00","₺1.496,00",false]);
  assert.deepEqual(sell(total,"0"),["₺7.480,00","₺0,00",false]);
  assert.deepEqual(sell(total,"100"),["₺0,00","₺7.480,00",false]);
  assert.deepEqual(sell(total,""),[null,null,false],"boş giriş: —");
  assert.deepEqual(sell(total,"abc"),[null,null,false],"geçersiz giriş: —");
  // Üretim benzeri: aynı fiziki kart gerçek kayıt olarak (Trendyol + Shopify ilanlarıyla) aynı sonucu verir.
  const card = physicalItem({id:"ev",sku:"EV-405",name:"Amber kokulu mum",quantity:34,unitCost:22000});
  const live = inventoryRows(inventoryStores([connection("1001",[item("1001",{id:"t",sku:"EV-405",quantity:32,price:465})]),shopify([item("global",{id:"s",channel:"shopify",sku:"EV-405",quantity:30,price:465})])],[],[card]));
  assert.equal(live.length,1);
  assert.deepEqual(sell(physicalTotals(live),"20"),["₺5.984,00","₺1.496,00",false],"aynı fiziki kartın ilanları matrahı çoğaltmaz");
});

test("#42 kuruş yuvarlaması toplam üzerinden bir kez (yarım kuruş yukarı); büyük toplam kayıpsız",()=>{
  const one = physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({quantity:1,unitCost:101})])));
  assert.deepEqual(sell(one,"50"),["₺0,51","₺0,50",false]);
  // Satır bazında değil toplam üzerinden: 3 × 0,01 = 0,03; %50 → 0,015 → 0,02 (satır bazında 3 × 0,01 = 0,03 olurdu).
  const three = physicalTotals(inventoryRows(inventoryStores([],[],["A","B","C"].map(k=>physicalItem({id:k,sku:k,quantity:1,unitCost:1})))));
  assert.deepEqual(sell(three,"50"),["₺0,02","₺0,01",false]);
  assert.deepEqual(sell(one,"33,33"),["₺0,67","₺0,34",false],"101 × 6667 / 10000 = 67,3367 → 67");
  const big = physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({id:"a",sku:"A",quantity:999_999_999,unitCost:maxMoney})]))); // 9.999.999.980.000.000,01
  const r = liquidation(big, rate("12,34").bp);
  assert.equal(r.proceeds, (BigInt("999999998000000001")*BigInt(8766)+BigInt(5000))/BigInt(10000));
  assert.equal(r.proceeds!+r.loss!, big.value);
  assert.equal(minorText(r.proceeds!),"₺8.765.999.982.468.000,01");
});

test("#42 kapsam: tüm sayfalar, aynı fiziki kayıt bir kez; filtre değişince yeni kapsam; kısmi ve boş durumlar",()=>{
  const cards = Array.from({length:14},(_,i)=>physicalItem({id:"p"+i,sku:"S-"+String(i).padStart(2,"0"),name:"Ürün "+i,quantity:1,unitCost:1000}));
  const stores = inventoryStores([],[],cards);
  const all = inventoryPivot(inventoryRows(stores),"","all").rows;
  assert.equal(all.length,14,"12'lik sayfadan fazla");
  assert.deepEqual(sell(physicalTotals(all),"10"),["₺126,00","₺14,00",false]);
  // İkinci sayfadaki eşleşme dahil; filtre değişince oran aynı, tutar yeni kapsamla.
  const page2 = inventoryPivot(inventoryRows(stores),"S-13","all").rows;
  assert.deepEqual(sell(physicalTotals(page2),"10"),["₺9,00","₺1,00",false]);
  // Kısmi: maliyet eksik pozitif stok ve sayım bekleyen kayıt; sonuç bilinen değerlerle.
  const partial = physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({id:"a",sku:"A",quantity:2,unitCost:5000}),physicalItem({id:"b",sku:"B",quantity:3,unitCost:null}),physicalItem({id:"c",sku:"C",countedAt:null})])));
  assert.deepEqual([partial.missingSkus,partial.missingUnits,partial.uncounted],[1,3,1]);
  assert.deepEqual(sell(partial,"20"),["₺80,00","₺20,00",true]);
  // Maliyeti eksik ama 0 adet: kapsam tam.
  const zeroMissing = physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({id:"a",sku:"A",quantity:2,unitCost:5000}),physicalItem({id:"z",sku:"Z",quantity:0,unitCost:null})])));
  assert.deepEqual(sell(zeroMissing,"20"),["₺80,00","₺20,00",false]);
  // Değerlenebilen kayıt yok: iki tutar da —; yalnız sayım bekleyen veya yalnız maliyetsiz kayıt.
  assert.deepEqual(sell(physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({countedAt:null})]))),"20"),[null,null,true]);
  assert.deepEqual(sell(physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({unitCost:null})]))),"20"),[null,null,true]);
  assert.deepEqual(sell(physicalTotals([]),"20"),[null,null,false]);
  // Geçerli sıfırlar: 0 adet veya 0 maliyetli değerli kayıt → ₺0,00 tahsilat ve zarar.
  assert.deepEqual(sell(physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({quantity:0})]))),"20"),["₺0,00","₺0,00",false]);
  assert.deepEqual(sell(physicalTotals(inventoryRows(inventoryStores([],[],[physicalItem({unitCost:0})]))),"50"),["₺0,00","₺0,00",false]);
  // Hesap girdiyi değiştirmez.
  const before = JSON.stringify(cards.map(c=>({...c})));
  liquidation(physicalTotals(all),2000);
  assert.equal(JSON.stringify(cards),before);
});

test("#125: paketli fiziki kart satış biriminde (30 PAK), paket içeriği ayrı; birimler toplanmaz; sınıflandırılmamış kart adet",async()=>{
  const {entryUnit,inventoryUnitTotals,unitTotalText}=await import("../lib/commerce/inventory");
  const {packContentText,stockUnit}=await import("../lib/commerce/direct-sale");
  const card=(id:string,sku:string,quantity:number,pack:DirectProduct["pack"]):Product=>({...item(directAccount,{id,sku,quantity}),channel:"manual",revision:"r-"+id,pack} as Product);
  const pak=card("p1","0105-0001-18-PAK5",30,{unit:"PAK",content:5}), adt=card("p2","EV-405",12,null), old=card("p3","ESKI",3,undefined);
  const adtUnit=card("p4","KESI-ADT",2,{unit:"ADT",content:0});
  assert.equal(stockUnit(pak),"PAK"); assert.equal(packContentText(pak),"5 ADT/PAK");
  assert.equal(stockUnit(adt),"adet"); assert.equal(packContentText(adt),null);
  assert.equal(stockUnit(old),"adet"); assert.equal(stockUnit(adtUnit),"adet"); assert.equal(packContentText(adtUnit),null);
  // İnceleme 7745266691: fiziki karta gerçekten bağlı ilan (1001) kartın biriminde; aynı SKU metnini taşıyan ama eşleşmemiş
  // ilanın (1002) ham bildirimi 150 → birim SKU'dan türetilmez ("adet"), PAK'a yazılmaz.
  const linked=item("1001",{id:"l1",sku:"0105-0001-18-PAK5",quantity:30,reportedQuantity:30,physicalLinked:true});
  const unlinked=item("1002",{id:"l2",sku:"0105-0001-18-PAK5",quantity:null,reportedQuantity:150,physicalLinked:false});
  const unknown=item("1003",{id:"l3",sku:"0105-0001-18-PAK5",quantity:7});
  const stores=inventoryStores([connection("1001",[linked]),connection("1002",[unlinked]),connection("1003",[unknown])],[],[pak,adt]);
  const physical=stores.filter(x=>x.channel==="manual").flatMap(x=>x.products);
  const unitOf=(p:Product)=>entryUnit(p,physical);
  assert.deepEqual([pak,adt,linked,unlinked,unknown].map(unitOf),["PAK","adet","PAK","adet","adet"]);
  // Tüm envanter: hücre/detay birimleri ve dip toplam aynı kural.
  const rows=inventoryRows(stores);
  const row=rows.find(r=>r.sku==="0105-0001-18-PAK5")!;
  assert.deepEqual(row.entries.map(p=>[p.account,unitOf(p)]),[["1001","PAK"],["1002","adet"],["1003","adet"],[directAccount,"PAK"]]);
  const all=inventoryUnitTotals(rows,physical,inventoryQuantity);
  // 30 PAK'ın 150 ADT içeriği miktara yazılmaz; PAK ve adet ayrı toplanır.
  assert.equal(unitTotalText(all.get(storeKey(directStock.channel,directStock.account))),"12 adet · 30 PAK");
  assert.equal(unitTotalText(all.get(storeKey("trendyol","1001"))),"30 PAK");
  assert.equal(unitTotalText(all.get(storeKey("trendyol","1002"))),"150 adet");
  // Tüm envanter → tek mağaza: fiziki kart satırdan çıkar ama bağlı ilan yine PAK; eşleşmemiş ilan yine adet.
  for (const [account,expected,total] of [["1001","PAK","30 PAK"],["1002","adet","0 adet"]] as const) {
    const store=stores.find(x=>x.account===account)!;
    const one=inventoryRows(stores,store);
    assert.equal(one[0].entries.some(p=>p.channel==="manual"),false);
    assert.equal(unitOf(one[0].entries[0]),expected);
    assert.equal(unitTotalText(inventoryUnitTotals(one,physical).get(store.key)),total);
  }
  assert.equal(unitTotalText(undefined),"0 adet");
});

test("#127 7860681269: pending physical card and its linked listing carry no physical quantity; store's own quantity stays separate",()=>{
  const first=item("1001",{quantity:9}),second=item("1002",{quantity:3});
  const card={...first,...directStock,id:"kart",quantity:0,ledger:"pending"} as Product;
  const stocked=applySharedStock([connection("1001",[first]),connection("1002",[second])],{
    [recordKey(first)]:{quantity:null,linked:true,pending:true},
    [recordKey(second)]:{quantity:null,linked:true,pending:true},
  });
  const listing=stocked[0].products[0];
  assert.deepEqual([listing.quantity,listing.reportedQuantity,listing.physicalLinked,listing.physicalPending],[null,9,true,true]);
  assert.equal(stocked[1].products[0].reportedQuantity,3,"aynı SKU'nun farklı mağaza adedi ayrı korunur");
  const rows=inventoryRows(inventoryStores(stocked,[],[card]));
  assert.equal(rows[0].diff,false,"doğrulanmamış adetle stok farkı üretilmez");
  assert.equal(inventoryPivot(rows,"","diff").counts.diff,0);
  const totals=inventoryTotals(rows);
  assert.deepEqual(totals.get(storeKey("manual",directAccount)),{quantity:0,known:0,unknown:1},"bekleyen kart toplamda bilinmiyor");
  assert.deepEqual(totals.get(storeKey("trendyol","1001")),{quantity:0,known:0,unknown:1});
  // Mağaza görünümü mağazanın kendi bildirdiği adedi gösterir.
  assert.deepEqual(inventoryTotals(rows,inventoryQuantity).get(storeKey("trendyol","1001")),{quantity:9,known:1,unknown:0});
});
