import assert from "node:assert/strict";
import { test } from "node:test";
import { compareOffers, marketQuery, parseShipping, serpOffers } from "../lib/commerce/market";

type Row = Record<string, unknown>;
const offer = (position:number, source:string, price:number, fields:Row={}):Row => ({
  position, title:"Apple iPhone 15 128GB Siyah", product_id:"p-"+position, source,
  product_link:"https://www.google.com.tr/shopping/product/"+position, price:"₺"+price.toLocaleString("tr-TR",{minimumFractionDigits:2}),
  extracted_price:price, ...fields,
});
const run = (query:string, rows:Row[], kind:"text"|"barcode"="text") => compareOffers(query, kind, serpOffers(rows));

test("toplamı bilinen teklifler kargo dahil sıralanır; bilinmeyen kargo sıfır sayılmaz ve kazanan seçilmez",()=>{
  const result=run("iphone 15 128gb",[
    offer(1,"Trendyol",1000,{delivery:"+₺90,00 kargo"}),
    offer(2,"Hepsiburada",1050,{delivery:"Ücretsiz kargo"}),
    offer(3,"n11.com",980),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.source,o.price,o.shipping.kind,o.total,o.group]),[
    ["hepsiburada",105000,"free",105000,"verified"],
    ["trendyol",100000,"paid",109000,"verified"],
    ["n11",98000,"unknown",null,"missing-shipping"],
  ]);
  assert.equal(result.winnerId,result.offers[0].id);
  assert.equal(result.offers[0].store,"Hepsiburada");
});

test("farklı depolama veya paket adedi kesin eşleşmede birleşmez; USD teklifi TRY ile sıralanmaz",()=>{
  const result=run("iphone 15",[
    offer(1,"Trendyol",1000,{delivery:"Ücretsiz kargo"}),
    offer(2,"Hepsiburada",1100,{delivery:"Ücretsiz kargo"}),
    offer(3,"Mağaza A",900,{title:"Apple iPhone 15 256GB Siyah",delivery:"Ücretsiz kargo"}),
    offer(4,"Mağaza B",1800,{title:"Apple iPhone 15 128GB Siyah 2'li Paket",delivery:"Ücretsiz kargo"}),
    offer(5,"US Store",29,{price:"$29.00",delivery:"Free delivery"}),
    offer(6,"Mağaza C",950,{title:"Apple iPhone 15 128GB Yenilenmiş",delivery:"Ücretsiz kargo"}),
    offer(7,"Mağaza D",800,{title:"Kılıf iPhone uyumlu",delivery:"Ücretsiz kargo"}),
  ]);
  assert.deepEqual(result.reference,{storage:"128GB",pack:1,condition:"new",productId:null});
  const by=(store:string)=>result.offers.find(o=>o.store===store)!;
  assert.deepEqual([by("Mağaza A").match,by("Mağaza A").reason],["similar","Farklı depolama kapasitesi"]);
  assert.deepEqual([by("Mağaza B").match,by("Mağaza B").reason],["similar","Farklı paket adedi"]);
  assert.deepEqual([by("Mağaza C").match,by("Mağaza C").reason],["similar","Farklı ürün durumu"]);
  assert.deepEqual([by("Mağaza D").match,by("Mağaza D").reason],["similar","Model eşleşmesi doğrulanamadı"]);
  assert.deepEqual([by("US Store").match,by("US Store").group,by("US Store").currency],["exact","other-currency","USD"]);
  // Daha ucuz ama benzer veya farklı para birimindeki teklifler kazanamaz.
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.store,"Trendyol");
  assert.deepEqual(result.offers.map(o=>o.group),["verified","verified","other-currency","similar","similar","similar","similar"]);
});

test("sepet eşiğine bağlı ücretsiz kargo, eşik karşılandığı doğrulanana kadar koşullu kalır",()=>{
  const conditional=parseShipping(["500 TL ve üzeri ücretsiz kargo"],40000,"TRY");
  assert.deepEqual(conditional,{kind:"conditional",amount:null,threshold:50000,text:"500 TL ve üzeri ücretsiz kargo"});
  assert.equal(parseShipping(["500 TL ve üzeri ücretsiz kargo"],60000,"TRY").kind,"free");
  assert.equal(parseShipping(["Free delivery on orders over $50"],60000,"TRY").kind,"conditional","farklı para birimindeki eşik doğrulanamaz");
  const result=run("iphone 15 128gb",[
    offer(1,"Trendyol",400,{delivery:"500 TL üzeri ücretsiz kargo"}),
    offer(2,"Hepsiburada",450,{delivery:"Kargo: 40 TL"}),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.shipping.kind,o.total,o.group]),[
    ["Hepsiburada","paid",49000,"verified"],["Trendyol","conditional",null,"missing-shipping"]]);
});

test("kargo metni yorumu: ücretsiz, ücretli, belirsiz",()=>{
  assert.deepEqual(parseShipping(["Ücretsiz kargo"],100000,"TRY"),{kind:"free",amount:0,threshold:null,text:"Ücretsiz kargo"});
  assert.equal(parseShipping(["Teslimat 3 gün, kargo 90 TL"],100000,"TRY").amount,9000);
  assert.equal(parseShipping(["+₺29,99 kargo"],100000,"TRY").amount,2999);
  // Kargo kelimesi olmayan tutar veya farklı para birimindeki kargo kabul edilmez.
  assert.equal(parseShipping(["Bugün gelsin (₺17)"],100000,"TRY").kind,"unknown");
  assert.equal(parseShipping(["+$5 shipping"],100000,"TRY").kind,"unknown");
  assert.equal(parseShipping([null],100000,"TRY").kind,"unknown");
});

test("sağlayıcı fiyat vermediyse fiyat üretilmez ve teklif sıralamaya girmez",()=>{
  const result=run("iphone 15 128gb",[{position:1,title:"Apple iPhone 15 128GB",source:"Trendyol",price:"Fiyat için tıklayın",delivery:"Ücretsiz kargo"},
    offer(2,"Hepsiburada",1050,{delivery:"Ücretsiz kargo"})]);
  const missing=result.offers.find(o=>o.store==="Trendyol")!;
  assert.deepEqual([missing.price,missing.total,missing.currency,missing.group],[null,null,null,"no-price"]);
  assert.equal(result.offers.at(-1)?.store,"Trendyol");
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.store,"Hepsiburada");
  assert.deepEqual(run("iphone",[]),{offers:[],winnerId:null,reference:{storage:null,pack:1,condition:"new",productId:null}});
});

test("Google Shopping bağlantısı ile doğrudan satıcı bağlantısı ayrı tutulur; yalnızca https kabul edilir",()=>{
  const [first,second]=serpOffers([
    offer(1,"Trendyol",1000,{link:"https://www.trendyol.com/apple/iphone-15-p-1"}),
    offer(2,"Hepsiburada",1000,{product_link:"http://google.com/x",link:"javascript:alert(1)"}),
  ]);
  assert.deepEqual(first.links,{google:"https://www.google.com.tr/shopping/product/1",merchant:"https://www.trendyol.com/apple/iphone-15-p-1"});
  assert.deepEqual(second.links,{google:null,merchant:null});
});

test("barkod aramasında kesin eşleşme Google ürün kimliğiyle doğrulanır",()=>{
  const result=run("8690000000013",[
    offer(1,"Trendyol",100,{product_id:"g1",title:"Deterjan 3 kg",delivery:"Ücretsiz kargo"}),
    offer(2,"Hepsiburada",95,{product_id:"g1",title:"Deterjan 3kg",delivery:"Ücretsiz kargo"}),
    offer(3,"n11",90,{product_id:"g2",title:"Deterjan 3 kg",delivery:"Ücretsiz kargo"}),
    offer(4,"Mağaza",80,{product_id:undefined,title:"Deterjan",delivery:"Ücretsiz kargo"}),
  ],"barcode");
  assert.equal(result.reference.productId,"g1");
  assert.deepEqual(result.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Hepsiburada","exact",null],["Trendyol","exact",null],["n11","similar","Farklı ürün kaydı"],["Mağaza","similar","Ürün kimliği doğrulanamadı"]]);
});

test("sorgu doğrulaması: 2–120 karakter; barkod 8–14 hane",()=>{
  assert.deepEqual(marketQuery("  iPhone   15  "),{query:"iPhone 15",kind:"text"});
  assert.deepEqual(marketQuery("8690000000013"),{query:"8690000000013",kind:"barcode"});
  for(const bad of ["","a","x".repeat(121),42,null]) assert.equal(marketQuery(bad),null,String(bad));
});
