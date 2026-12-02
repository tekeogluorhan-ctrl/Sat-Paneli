import assert from "node:assert/strict";
import { test } from "node:test";
import { compareOffers, marketQuery, offerPriceText, offerTotalText, parseShipping, serpOffers, shippingText } from "../lib/commerce/market";
import { signInUrl, siteUrl, viewFromLocation } from "../lib/site-name";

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
  assert.deepEqual(conditional,{kind:"conditional",amount:null,threshold:50000,currency:"TRY",text:"500 TL ve üzeri ücretsiz kargo"});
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
  assert.deepEqual(parseShipping(["Ücretsiz kargo"],100000,"TRY"),{kind:"free",amount:0,threshold:null,currency:"TRY",text:"Ücretsiz kargo"});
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
  assert.deepEqual(run("iphone 15",[]),{offers:[],winnerId:null,reference:{storage:null,pack:1,condition:"new",productId:null},modelCheck:"verified",alternatives:[]});
});

test("Google Shopping bağlantısı ile doğrudan satıcı bağlantısı ayrı tutulur; yalnızca https kabul edilir",()=>{
  const [first,second]=serpOffers([
    offer(1,"Trendyol",1000,{link:"https://www.trendyol.com/apple/iphone-15-p-1"}),
    offer(2,"Hepsiburada",1000,{product_link:"http://google.com/x",link:"javascript:alert(1)"}),
  ]);
  assert.deepEqual(first.links,{google:"https://www.google.com.tr/shopping/product/1",merchant:"https://www.trendyol.com/apple/iphone-15-p-1"});
  assert.deepEqual(second.links,{google:null,merchant:null});
});

test("barkod aramasında en sık ürün kaydı değil, teklifte geçen barkod doğrulanır",()=>{
  // İlgisiz ürün en sık görülen kayıt olsa da barkod hiçbir teklifte geçmiyorsa kazanan seçilmez.
  const unrelated=run("8690000000013",[
    offer(1,"Trendyol",50,{product_id:"g9",title:"Oyuncak araba seti",delivery:"Ücretsiz kargo"}),
    offer(2,"Hepsiburada",45,{product_id:"g9",title:"Oyuncak araba seti",delivery:"Ücretsiz kargo"}),
    offer(3,"n11",40,{product_id:"g8",title:"Deterjan 3 kg",delivery:"Ücretsiz kargo"}),
  ],"barcode");
  assert.equal(unrelated.modelCheck,"barcode-unverified");
  assert.equal(unrelated.winnerId,null);
  assert.equal(unrelated.reference.productId,null);
  assert.ok(unrelated.offers.every(o=>o.match==="similar"&&o.reason==="Barkod teklifte doğrulanamadı"));
  // Barkod başlıkta geçen teklif ve aynı Google ürün kaydındaki teklifler kesin; başka barkod yazan teklif ayrılır.
  const result=run("8690000000013",[
    offer(1,"Trendyol",100,{product_id:"g1",title:"Deterjan 3 kg 8690000000013",delivery:"Ücretsiz kargo"}),
    offer(2,"Hepsiburada",95,{product_id:"g1",title:"Deterjan 3kg",delivery:"Ücretsiz kargo"}),
    offer(3,"n11",30,{product_id:"g9",title:"Oyuncak araba seti",delivery:"Ücretsiz kargo"}),
    offer(4,"Mağaza A",25,{product_id:"g9",title:"Oyuncak araba seti",delivery:"Ücretsiz kargo"}),
    offer(5,"Mağaza B",80,{product_id:"g1",title:"Deterjan 3 kg 8690000000020",delivery:"Ücretsiz kargo"}),
  ],"barcode");
  assert.equal(result.modelCheck,"verified");
  assert.equal(result.reference.productId,"g1");
  assert.deepEqual(result.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Hepsiburada","exact",null],["Trendyol","exact",null],["n11","similar","Barkod teklifte doğrulanamadı"],
    ["Mağaza A","similar","Barkod teklifte doğrulanamadı"],["Mağaza B","similar","Farklı barkod"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.store,"Hepsiburada");
});

test("standart model ile Pro/Plus çakışmaz; daha ucuz farklı varyant kazanamaz",()=>{
  const result=run("iPhone 15 128GB",[
    offer(1,"Trendyol",32000,{title:"Apple iPhone 15 Pro 128 GB Siyah Titanyum",delivery:"Ücretsiz kargo"}),
    offer(2,"Hepsiburada",35000,{delivery:"Ücretsiz kargo"}),
    offer(3,"n11",33000,{title:"Apple iPhone 15 Plus 128GB Mavi",delivery:"Ücretsiz kargo"}),
    offer(4,"Mağaza",34000,{title:"Apple iPhone 15 128 GB Mavi MTP43TU/A",delivery:"Ücretsiz kargo"}),
  ]);
  const by=(store:string)=>result.offers.find(o=>o.store===store)!;
  assert.equal(result.modelCheck,"verified");
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.store,"Hepsiburada");
  assert.deepEqual([by("Trendyol").match,by("Trendyol").reason],["similar","Farklı model veya varyant"]);
  assert.deepEqual([by("n11").match,by("n11").reason],["similar","Farklı model veya varyant"]);
  assert.deepEqual([by("Mağaza").match,by("Mağaza").reason],["similar","Ek model kodu doğrulanamadı"]);
  // Ayrılan modeller kullanıcıya ayrı arama olarak sunulur.
  assert.deepEqual(result.alternatives.map(a=>a.query).sort(),["iPhone 15 128GB MTP43TU/A","iPhone 15 128GB Plus","iPhone 15 128GB Pro"]);
  // Pro aranınca standart model eşleşmez; Pro Max ayrı varyanttır.
  const pro=run("iPhone 15 Pro 128GB",[
    offer(1,"Trendyol",32000,{title:"Apple iPhone 15 Pro 128 GB Siyah Titanyum",delivery:"Ücretsiz kargo"}),
    offer(2,"Hepsiburada",30000,{delivery:"Ücretsiz kargo"}),
    offer(3,"n11",31000,{title:"Apple iPhone 15 Pro Max 128GB",delivery:"Ücretsiz kargo"}),
  ]);
  assert.deepEqual(pro.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Trendyol","exact",null],["Hepsiburada","similar","Model eşleşmesi doğrulanamadı"],["n11","similar","Farklı model veya varyant"]]);
  assert.equal(pro.offers.find(o=>o.id===pro.winnerId)?.store,"Trendyol");
  // Büyük/küçük harf ve Türkçe I farkı modeli değiştirmez.
  assert.equal(run("IPHONE 15 128GB",[offer(1,"Trendyol",35000,{delivery:"Ücretsiz kargo"})]).offers[0].match,"exact");
});

test("genel ürün adında farklı marka ve modeller aynı ürün sayılmaz; model seçilince karşılaştırılır",()=>{
  const rows=[
    offer(1,"Trendyol",9000,{title:"Philips EP2220/10 Tam Otomatik Espresso Kahve Makinesi",delivery:"Ücretsiz kargo"}),
    offer(2,"Hepsiburada",1200,{title:"Arzum Brewtime Filtre Kahve Makinesi",delivery:"Ücretsiz kargo"}),
    offer(3,"n11",8500,{title:"Philips EP2220/10 Kahve Makinesi",delivery:"Ücretsiz kargo"}),
  ];
  const generic=run("Kahve makinesi",rows);
  assert.equal(generic.modelCheck,"generic");
  assert.equal(generic.winnerId,null,"filtre ve espresso makinesi arasında en ucuz seçilmez");
  assert.ok(generic.offers.every(o=>o.match==="similar"&&o.reason==="Genel ürün adı; model doğrulanamadı"));
  assert.deepEqual(generic.alternatives,[{query:"Kahve makinesi EP2220/10",count:2}]);
  const chosen=run(generic.alternatives[0].query,rows);
  assert.equal(chosen.modelCheck,"verified");
  assert.deepEqual(chosen.offers.map(o=>[o.store,o.match]),[["n11","exact"],["Trendyol","exact"],["Hepsiburada","similar"]]);
  assert.equal(chosen.offers.find(o=>o.id===chosen.winnerId)?.store,"n11");
});

test("kargo ücreti yalnızca para birimiyle yazılmışsa sayılır; süre ve üyelik şartı tutar değildir",()=>{
  assert.deepEqual(parseShipping(["3 gün içinde teslimat"],100000,"TRY"),{kind:"unknown",amount:null,threshold:null,currency:null,text:"3 gün içinde teslimat"});
  assert.deepEqual(parseShipping(["Üyelere özel ücretsiz kargo"],100000,"TRY"),{kind:"conditional",amount:null,threshold:null,currency:null,text:"Üyelere özel ücretsiz kargo"});
  assert.equal(parseShipping(["Trendyol Plus ile ücretsiz kargo"],100000,"TRY").kind,"conditional");
  assert.equal(parseShipping(["Kargo bedeli 29,99"],100000,"TRY").kind,"unknown","para birimi yazmayan sayı ücret sayılmaz");
  assert.equal(parseShipping(["Kargo 90TL"],100000,"TRY").amount,9000);
  assert.equal(parseShipping(["Ücretsiz kargo · 3 gün içinde teslimat"],100000,"TRY").kind,"free");
  const result=run("iphone 15 128gb",[
    offer(1,"Trendyol",1000,{delivery:"3 gün içinde teslimat"}),
    offer(2,"Hepsiburada",1010,{delivery:"Üyelere özel ücretsiz kargo"}),
    offer(3,"n11",1100,{delivery:"Kargo: 40 TL"}),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.shipping.kind,o.total,o.group]),[
    ["n11","paid",114000,"verified"],["Trendyol","unknown",null,"missing-shipping"],["Hepsiburada","conditional",null,"missing-shipping"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.store,"n11");
  assert.equal(shippingText(result.offers[2].shipping),"Koşullu ücretsiz");
});

test("para birimi yazmayan fiyat ₺ sayılmaz; özgün metin belirsiz etiketiyle gösterilir",()=>{
  const result=run("iphone 15 128gb",[
    {position:1,title:"Apple iPhone 15 128GB Siyah",source:"Mağaza",price:"1.050,00",extracted_price:1050,delivery:"Ücretsiz kargo"},
    offer(2,"Hepsiburada",1100,{delivery:"Ücretsiz kargo"}),
  ]);
  const ambiguous=result.offers.find(o=>o.store==="Mağaza")!;
  assert.deepEqual([ambiguous.price,ambiguous.currency,ambiguous.priceText,ambiguous.total,ambiguous.group],[105000,null,"1.050,00",null,"unknown-currency"]);
  assert.deepEqual(offerPriceText(ambiguous),{text:"1.050,00",note:"Para birimi belirsiz"});
  assert.equal(offerTotalText(ambiguous),null);
  assert.ok(!JSON.stringify(offerPriceText(ambiguous)).includes("₺"));
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.store,"Hepsiburada","belirsiz para birimi daha ucuz görünse de kazanamaz");
  const known=result.offers.find(o=>o.store==="Hepsiburada")!;
  assert.match(offerPriceText(known)!.text,/₺/);
  assert.equal(offerPriceText({price:null,currency:null,priceText:"Fiyat için tıklayın"}),null);
});

test("Piyasa Analizi girişi /?view=piyasa adresine döner ve panel bu bölümü açar",()=>{
  const url=new URL(signInUrl("piyasa"));
  assert.equal(url.origin,new URL(siteUrl).origin);
  assert.equal(url.searchParams.get("view"),"piyasa");
  assert.equal(new URL(signInUrl("dogrudan-satis")).searchParams.get("view"),"dogrudan-satis");
  const views=["ozet","dogrudan-satis","piyasa"];
  assert.equal(viewFromLocation("",url.search,views),"piyasa");
  assert.equal(viewFromLocation("#piyasa","?view=ozet",views),"piyasa","önce # okunur");
  assert.equal(viewFromLocation("","?view=bilinmeyen",views),null);
});

test("sorgu doğrulaması: 2–120 karakter; barkod 8–14 hane",()=>{
  assert.deepEqual(marketQuery("  iPhone   15  "),{query:"iPhone 15",kind:"text"});
  assert.deepEqual(marketQuery("8690000000013"),{query:"8690000000013",kind:"barcode"});
  for(const bad of ["","a","x".repeat(121),42,null]) assert.equal(marketQuery(bad),null,String(bad));
});
