import assert from "node:assert/strict";
import { test } from "node:test";
import { compareOffers, marketQuery, offerPriceText, offerTotalText, parseShipping, screenClass, serpOffers, shippingText } from "../lib/commerce/market";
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
  assert.deepEqual(result.reference,{storage:"128GB",measures:[],pack:1,condition:"new",productId:null});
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
  assert.deepEqual(run("iphone 15",[]),{offers:[],winnerId:null,reference:{storage:null,measures:[],pack:1,condition:"new",productId:null},modelCheck:"verified",alternatives:[]});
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

test("aranan ekran boyutu teklifte doğrulanır; daha ucuz 65 inç, 55 inç aramasını kazanamaz",()=>{
  const tv=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const result=run("Samsung Q60C 55 inç TV",[
    tv(1,"Trendyol",30000,"Samsung Q60C 55 inç QLED TV"),
    tv(2,"Hepsiburada",28000,"Samsung Q60C 65 inç QLED TV"),
    tv(3,"n11",27000,"Samsung Q60C QLED TV"),
    tv(4,"Mağaza",30500,'Samsung QE55Q60C 55" 139 Ekran 4K Ultra HD Smart QLED TV'),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.total,o.match,o.reason]),[
    ["Trendyol",3000000,"exact",null],["Mağaza",3050000,"exact",null],
    ["Hepsiburada",2800000,"similar","Farklı ölçü"],["n11",2700000,"similar","Ölçü doğrulanamadı"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.store,"Trendyol");
  assert.deepEqual(result.reference.measures,["55 inç"]);
  // Sorguda boyut yoksa çelişen boyutlar birleşmez: en sık boyut karşılaştırılır, diğerleri seçenek olur.
  const open=run("Samsung Q60C TV",[
    tv(1,"Trendyol",30000,"Samsung Q60C 55 inç QLED TV"),
    tv(2,"Hepsiburada",28000,"Samsung Q60C 65 inç QLED TV"),
    tv(3,"n11",20000,"Samsung Q60C 43 inç QLED TV"),
    tv(4,"Mağaza",31000,'Samsung Q60C 55" QLED TV'),
    tv(5,"Mağaza B",19000,"Samsung Q60C QLED TV"),
  ]);
  assert.deepEqual(open.reference.measures,["55 inç"]);
  assert.deepEqual(open.offers.filter(o=>o.match==="exact").map(o=>o.store),["Trendyol","Mağaza"]);
  assert.deepEqual(open.offers.filter(o=>o.match==="similar").map(o=>[o.store,o.reason]),[
    ["Hepsiburada","Farklı ölçü"],["n11","Farklı ölçü"],["Mağaza B","Ölçü doğrulanamadı"]]);
  assert.equal(open.offers.find(o=>o.id===open.winnerId)?.store,"Trendyol");
  assert.deepEqual(open.alternatives,[{query:"Samsung Q60C TV 55 inç",count:2},{query:"Samsung Q60C TV 43 inç",count:1},{query:"Samsung Q60C TV 65 inç",count:1}]);
});

test("“139 Ekran” araması ekran boyutu olarak uygulanır; doğrulanamayan eşdeğerlik farklı boyutu kazandırmaz",()=>{
  // Ekran sınıfı cm aralığı: 55 inç = 139,7 cm → 137–140; iki sınıfa düşen 107 (42/43) ve 125 (49/50) dönüştürülmez.
  assert.deepEqual([139,140,163,164,108,107,125].map(screenClass),[55,55,65,65,43,null,null]);
  const tv=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const rows=[
    tv(1,"Trendyol",30000,"Samsung Q60C 55 inç QLED TV"),
    tv(2,"Hepsiburada",28000,"Samsung Q60C 65 inç QLED TV"),
    tv(3,"n11",28500,"Samsung Q60C 65 inç QLED TV"),
    tv(4,"Mağaza A",29500,"Samsung Q60C 139 Ekran QLED TV"),
    tv(5,"Mağaza B",29800,"Samsung Q60C 140 cm Ekran QLED TV"),
    tv(6,"Mağaza C",27000,"Samsung Q60C QLED TV"),
    tv(7,"Mağaza D",26000,"Samsung Q60C 125 Ekran QLED TV"),
  ];
  const result=run("Samsung Q60C 139 Ekran TV",rows);
  assert.equal(result.modelCheck,"verified","“139” model kodu sayılmaz");
  assert.deepEqual(result.reference.measures,["139 Ekran"]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Mağaza A","exact",null],["Mağaza B","exact",null],["Trendyol","exact",null],
    ["Hepsiburada","similar","Farklı ölçü"],["n11","similar","Farklı ölçü"],
    ["Mağaza C","similar","Ölçü doğrulanamadı"],["Mağaza D","similar","Ölçü doğrulanamadı"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.store,"Mağaza A","65 inç daha ucuz ve daha çok olsa da kazanamaz");
  // Sorgudaki cm iki sınıfa düşüyorsa inç teklifiyle eşdeğerlik doğrulanamaz; yalnızca aynı cm yazan teklif eşleşir.
  const ambiguous=run("Samsung Q60C 125 Ekran TV",[tv(1,"Trendyol",25000,"Samsung Q60C 50 inç QLED TV"),tv(2,"Hepsiburada",25500,"Samsung Q60C 125 Ekran QLED TV")]);
  assert.deepEqual(ambiguous.offers.map(o=>[o.store,o.match,o.reason]),[["Hepsiburada","exact",null],["Trendyol","similar","Ölçü doğrulanamadı"]]);
});

test("boyutsuz aramada varsayılan, kaynakta bulunan ve ölçüleri doğrulanmış bir teklif grubudur",()=>{
  const tv=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  // Tek bilinen boyut varken ölçüsü yazmayan daha ucuz teklif doğrulanmış gruba girmez.
  const single=run("Samsung Q60C TV",[tv(1,"Trendyol",30000,"Samsung Q60C 55 inç QLED TV"),tv(2,"Hepsiburada",27000,"Samsung Q60C QLED TV")]);
  assert.deepEqual(single.reference.measures,["55 inç"]);
  assert.deepEqual(single.offers.map(o=>[o.store,o.match,o.reason]),[["Trendyol","exact",null],["Hepsiburada","similar","Ölçü doğrulanamadı"]]);
  assert.equal(single.offers.find(o=>o.id===single.winnerId)?.store,"Trendyol");
  // Boyut ve yenileme hızı birlikte seçilir: her ölçünün çoğunluğu ayrı seçilse kaynakta olmayan 55 inç/120 Hz çıkardı.
  const combo=run("Samsung Q60C TV",[
    tv(1,"Trendyol",30000,"Samsung Q60C 55 inç 60 Hz QLED TV"),
    tv(2,"Hepsiburada",31000,'Samsung Q60C 55" 60Hz QLED TV'),
    tv(3,"n11",40000,"Samsung Q60C 65 inç 120 Hz QLED TV"),
    tv(4,"Mağaza A",20000,"Samsung Q60C 43 inç 120 Hz QLED TV"),
    tv(5,"Mağaza B",25000,"Samsung Q60C 50 inç 120 Hz QLED TV"),
    tv(6,"Mağaza C",19000,"Samsung Q60C 120 Hz QLED TV"),
  ]);
  assert.deepEqual(combo.reference.measures,["55 inç","60 Hz"]);
  assert.deepEqual(combo.offers.filter(o=>o.match==="exact").map(o=>o.store),["Trendyol","Hepsiburada"]);
  assert.deepEqual(combo.offers.filter(o=>o.match==="similar").map(o=>[o.store,o.reason]),[
    ["n11","Farklı ölçü"],["Mağaza A","Farklı ölçü"],["Mağaza B","Farklı ölçü"],["Mağaza C","Ölçü doğrulanamadı"]]);
  assert.equal(combo.offers.find(o=>o.id===combo.winnerId)?.store,"Trendyol");
  assert.deepEqual(combo.alternatives.map(a=>[a.query,a.count]),[
    ["Samsung Q60C TV 55 inç 60 Hz",2],["Samsung Q60C TV 43 inç 120 Hz",1],["Samsung Q60C TV 50 inç 120 Hz",1],["Samsung Q60C TV 65 inç 120 Hz",1]]);
  // Eşit büyüklükteki gruplarda sağlayıcı sırasındaki ilk grup seçilir.
  const tie=run("Samsung Q60C TV",[tv(1,"Trendyol",40000,"Samsung Q60C 65 inç QLED TV"),tv(2,"Hepsiburada",30000,"Samsung Q60C 55 inç QLED TV")]);
  assert.deepEqual([tie.reference.measures,tie.offers.find(o=>o.id===tie.winnerId)?.store],[["65 inç"],"Trendyol"]);
  // Sınıfı belirsiz "125 Ekran" inç sınıfına atanmaz (anahtar cm125) ama büyük ekran sayılır; ölçüsüz teklif kazanamaz.
  const raw=run("Samsung Q60C TV",[tv(1,"Trendyol",30000,"Samsung Q60C 125 Ekran QLED TV"),tv(2,"Hepsiburada",27000,"Samsung Q60C QLED TV"),
    tv(3,"n11",30500,"Samsung Q60C 125 Ekran Smart TV")]);
  assert.deepEqual(raw.reference.measures,["125 Ekran"]);
  assert.deepEqual(raw.offers.map(o=>[o.store,o.match,o.reason]),[["Trendyol","exact",null],["n11","exact",null],["Hepsiburada","similar","Ölçü doğrulanamadı"]]);
  assert.equal(raw.offers.find(o=>o.id===raw.winnerId)?.store,"Trendyol");
  // Aynı cm grubu inç teklifiyle birleşmez: 125 Ekran ile 50 inç ayrı gruplardır.
  const split=run("Samsung Q60C TV",[tv(1,"Trendyol",30000,"Samsung Q60C 125 Ekran QLED TV"),tv(2,"Hepsiburada",29000,"Samsung Q60C 50 inç QLED TV"),
    tv(3,"n11",30500,"Samsung Q60C 125 Ekran Smart TV")]);
  assert.deepEqual(split.offers.map(o=>[o.store,o.match,o.reason]),[["Trendyol","exact",null],["n11","exact",null],["Hepsiburada","similar","Farklı ölçü"]]);
  // Eşik ham cm ile hesaplanır: 25,4 cm = 10 inç (yuvarlanmış cm25 ile 9,84 olurdu); anahtar cm25 olarak korunur.
  const tablet=run("Lenovo Tab M10 Tablet",[tv(1,"Trendyol",5000,"Lenovo Tab M10 25,4 cm Ekran Tablet"),tv(2,"Hepsiburada",4500,"Lenovo Tab M10 Tablet")]);
  assert.deepEqual(tablet.reference.measures,["25,4 cm Ekran"]);
  assert.deepEqual(tablet.offers.map(o=>[o.store,o.match,o.reason]),[["Trendyol","exact",null],["Hepsiburada","similar","Ölçü doğrulanamadı"]]);
  assert.equal(tablet.offers.find(o=>o.id===tablet.winnerId)?.store,"Trendyol","ölçüsüz 4.500 TL teklif kazanamaz");
  const tabletKey=run("Lenovo Tab M10 25,4 cm Ekran Tablet",[tv(1,"Trendyol",5000,"Lenovo Tab M10 25,4 cm Ekran Tablet"),tv(2,"Hepsiburada",4800,"Lenovo Tab M10 10 inç Tablet")]);
  assert.deepEqual(tabletKey.offers.map(o=>[o.store,o.match,o.reason]),[["Trendyol","exact",null],["Hepsiburada","similar","Ölçü doğrulanamadı"]],"cm25 inç sınıfına atanmaz");
  // Telefonda 10 inçten küçük ekran tek değerle yazılıyorsa varyant sayılmaz; yazmayan teklif dışarıda kalmaz.
  const phone=run("iPhone 15 128GB",[offer(1,"Trendyol",35000,{title:"Apple iPhone 15 128GB 6,1 inç",delivery:"Ücretsiz kargo"}),
    offer(2,"Hepsiburada",34000,{title:"Apple iPhone 15 128 GB",delivery:"Ücretsiz kargo"})]);
  assert.deepEqual(phone.offers.map(o=>o.match),["exact","exact"]);
});

test("kargo tutarı kargo ifadesine bağlanır; ürün fiyatı kargo sayılmaz",()=>{
  assert.deepEqual(parseShipping(["Ürün fiyatı 1.050 TL, kargo 90 TL"],105000,"TRY"),
    {kind:"paid",amount:9000,threshold:null,currency:"TRY",text:"Ürün fiyatı 1.050 TL, kargo 90 TL"});
  // Yalnızca ürün fiyatı içeren teslimat metni, aynı ifadede iki tutar ve birbirini tutmayan ücretler bilinmiyor.
  assert.equal(parseShipping(["Teslimat dahil 1.050 TL"],105000,"TRY").kind,"unknown");
  assert.equal(parseShipping(["Teslimat · Ürün fiyatı 1.050 TL"],105000,"TRY").kind,"unknown");
  assert.equal(parseShipping(["Ürün 1.050 TL kargo 90 TL"],105000,"TRY").kind,"unknown");
  assert.equal(parseShipping(["+₺29,99 kargo","Kargo 35 TL"],105000,"TRY").kind,"unknown");
  assert.equal(parseShipping(["+₺29,99 kargo","Kargo 29,99 TL"],105000,"TRY").amount,2999);
  assert.equal(parseShipping(["Ürün fiyatı 1.050 TL, 500 TL üzeri ücretsiz kargo"],105000,"TRY").kind,"conditional","eşik belirsiz");
  const result=run("iphone 15 128gb",[
    offer(1,"Trendyol",1050,{delivery:"Ürün fiyatı 1.050 TL, kargo 90 TL"}),
    offer(2,"Hepsiburada",1000,{delivery:"Teslimat dahil 1.050 TL"}),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.shipping.kind,o.total,o.group]),[
    ["Trendyol","paid",114000,"verified"],["Hepsiburada","unknown",null,"missing-shipping"]]);
});

test("barkod doğrulanamazsa açık model başlıkları barkod doğrulanmış sayılmadan model adıyla arama olarak sunulur",()=>{
  const rows=[
    offer(1,"Trendyol",9000,{product_id:"g9",title:"Philips Espresso Kahve Makinesi EP2220/10",delivery:"Ücretsiz kargo"}),
    offer(2,"Hepsiburada",8800,{product_id:"g8",title:"Philips EP2220/10 Tam Otomatik Kahve Makinesi",delivery:"Ücretsiz kargo"}),
    offer(3,"n11",50,{product_id:"g7",title:"Oyuncak araba seti",delivery:"Ücretsiz kargo"}),
    offer(4,"Mağaza",40,{product_id:"g6",title:"Deterjan 3 kg",delivery:"Ücretsiz kargo"}),
  ];
  const result=run("8690000000013",rows,"barcode");
  assert.equal(result.modelCheck,"barcode-unverified");
  assert.equal(result.winnerId,null);
  assert.ok(result.offers.every(o=>o.match==="similar"&&o.reason==="Barkod teklifte doğrulanamadı"));
  assert.deepEqual(result.alternatives,[{query:"Philips EP2220/10",count:2}],"model kodu olmayan başlıklardan seçenek üretilmez");
  // Seçenek yeni bir model adı aramasıdır; sonuç barkod değil model eşleşmesiyle değerlendirilir.
  const chosen=run(result.alternatives[0].query,rows);
  assert.equal(chosen.modelCheck,"verified");
  assert.deepEqual(chosen.offers.filter(o=>o.match==="exact").map(o=>o.store),["Hepsiburada","Trendyol"]);
  // Barkod doğrulandıysa seçenek önerilmez.
  assert.deepEqual(run("8690000000013",[offer(1,"Trendyol",100,{title:"Philips EP2220/10 8690000000013"}),...rows],"barcode").alternatives,[]);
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
