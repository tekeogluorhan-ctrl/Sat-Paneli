import assert from "node:assert/strict";
import { test } from "node:test";
import { compareOffers, marketQuery, measuresOf, offerPriceText, offerTotalText, parseShipping, screenClass, serpOffers, shippingText } from "../lib/commerce/market";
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

const tkm=(position:number,source:string,price:number,title:string,delivery?:string)=>offer(position,source,price,{title,product_id:"t-"+position,delivery});

test("#23 ana cihaz aramasında uyumlu yedek cezve ayrılır; doğrulanmış en düşük toplam tam cihazdır",()=>{
  const rows=[
    tkm(1,"Trendyol",1197,"Arçelik TKM 3341 Cezve Yedek Parça","Ücretsiz kargo"),
    tkm(2,"Arçelik",2999,"Arçelik TKM 3341 Telve X Siyah Türk Kahve Makinesi","Kargo 90 TL"),
    tkm(3,"n11",1250,"Arçelik TKM 3341 Kahve Makinesi İçin Yedek Cezve","Ücretsiz kargo"),
  ];
  const result=run("Arçelik TKM 3341",rows);
  assert.deepEqual(result.offers.map(o=>[o.store,o.price,o.total,o.group,o.reason]),[
    ["Arçelik",299900,308900,"verified",null],
    ["Trendyol",119700,119700,"similar","Uyumlu yedek parça veya aksesuar"],
    ["n11",125000,125000,"similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.total,308900,"3.089,00 TL tam cihaz");
  assert.deepEqual(result.alternatives,[{query:"Arçelik TKM 3341 yedek cezve",count:2}],"parça araması seçenek olarak sunulur");
  // Cihazın kargosu bilinmiyorsa ücretsiz kargolu yedek cezve kazanamaz; en düşük toplam boş kalır.
  const unknown=run("Arçelik TKM 3341",[rows[0],tkm(2,"Arçelik",2999,"Arçelik TKM 3341 Telve X Siyah Türk Kahve Makinesi")]);
  assert.equal(unknown.winnerId,null);
  assert.deepEqual(unknown.offers.map(o=>[o.store,o.total,o.group]),[["Arçelik",null,"missing-shipping"],["Trendyol",119700,"similar"]]);
  // Parça ifadesi olmadan yalnız parça adını taşıyan kalem cihaz mı parça mı doğrulanamaz.
  const bare=run("Arçelik TKM 3341",[...rows,tkm(4,"Mağaza",1100,"Arçelik TKM 3341 Cezve","Ücretsiz kargo")]);
  assert.deepEqual(bare.offers.find(o=>o.store==="Mağaza")?.reason,"Ürün türü doğrulanamadı");
  assert.equal(bare.offers.find(o=>o.id===bare.winnerId)?.store,"Arçelik");
});

test("#23 açıkça yedek cezve arandığında aynı parçalar karşılaştırılır; tam cihaz ve belirsiz kalemler ayrılır",()=>{
  const result=run("Arçelik TKM 3341 yedek cezve",[
    tkm(1,"Trendyol",1197,"Arçelik TKM 3341 Cezve Yedek Parça","Ücretsiz kargo"),
    tkm(2,"Hepsiburada",1999,"Arçelik TKM 3341 2'li Yedek Cezve","Ücretsiz kargo"),
    tkm(3,"Arçelik",2999,"Arçelik TKM 3341 Telve X Siyah Türk Kahve Makinesi","Kargo 90 TL"),
    tkm(4,"n11",1250,"Arçelik TKM 3341 Uyumlu Cezve","Ücretsiz kargo"),
    tkm(5,"Mağaza",1100,"Arçelik TKM 3341 Cezve","Ücretsiz kargo"),
    tkm(6,"Mağaza B",400,"Arçelik TKM 3341 Uyumlu Filtre","Ücretsiz kargo"),
    tkm(7,"Mağaza C",900,"Universal Yedek Cezve","Ücretsiz kargo"),
  ]);
  assert.equal(result.reference.pack,1,"sorguda paket yoksa tek adet karşılaştırılır");
  assert.deepEqual(result.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Trendyol","exact",null],["n11","exact",null],
    ["Hepsiburada","similar","Farklı paket adedi"],["Arçelik","similar","Tam ürün; aranan yedek parça değil"],
    ["Mağaza","similar","Ürün türü doğrulanamadı"],["Mağaza B","similar","Farklı yedek parça"],
    ["Mağaza C","similar","Model eşleşmesi doğrulanamadı"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.total,119700);
});

test("#23 kutuya dahil cezve cihazı parça yapmaz; “için yedek cezve” parçadır ve iki kalem aynı gruba girmez",()=>{
  const rows=[
    tkm(1,"Hepsiburada",3100,"Arçelik TKM 3341 Cezve Dahil Türk Kahve Makinesi","Ücretsiz kargo"),
    tkm(2,"Trendyol",1197,"Arçelik TKM 3341 Kahve Makinesi İçin Yedek Cezve","Ücretsiz kargo"),
    tkm(3,"n11",3050,"Arçelik TKM 3341 Kahve Makinesi + Cezve Hediyeli","Ücretsiz kargo"),
  ];
  const device=run("Arçelik TKM 3341",rows);
  assert.deepEqual(device.offers.map(o=>[o.store,o.match,o.reason]),[
    ["n11","exact",null],["Hepsiburada","exact",null],["Trendyol","similar","Uyumlu yedek parça veya aksesuar"]]);
  const part=run("Arçelik TKM 3341 yedek cezve",rows);
  assert.deepEqual(part.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Trendyol","exact",null],["Hepsiburada","similar","Tam ürün; aranan yedek parça değil"],["n11","similar","Tam ürün; aranan yedek parça değil"]]);
});

test("#23 parça ayrımında para birimi, bilinmeyen kargo ve paket korumaları sürer; tutarlar kuruştur",()=>{
  const result=run("Arçelik TKM 3341 yedek cezve",[
    tkm(1,"Trendyol",1197,"Arçelik TKM 3341 Cezve Yedek Parça","Ücretsiz kargo"),
    offer(2,"US Store",40,{title:"Arçelik TKM 3341 Cezve Yedek Parça",price:"$40.00",delivery:"Free delivery"}),
    tkm(3,"n11",1150,"Arçelik TKM 3341 Yedek Cezve"),
    tkm(4,"Hepsiburada",1999,"Arçelik TKM 3341 2'li Yedek Cezve","Ücretsiz kargo"),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.price,o.currency,o.total,o.group]),[
    ["Trendyol",119700,"TRY",119700,"verified"],["n11",115000,"TRY",null,"missing-shipping"],
    ["US Store",4000,"USD",4000,"other-currency"],["Hepsiburada",199900,"TRY",199900,"similar"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.store,"Trendyol","kargosu bilinmeyen daha ucuz parça kazanamaz");
});

test("#23 inceleme: uzun cihaz aramasında ortak kelimeli uyumlu cezve ayrılır; tür satılan kalemden belirlenir",()=>{
  const device=tkm(2,"Arçelik",2999,"Arçelik TKM 3341 Telve X Siyah Türk Kahve Makinesi","Kargo 90 TL");
  const result=run("Arçelik TKM 3341 Kahve Makinesi",[tkm(1,"Trendyol",1197,"Arçelik TKM 3341 uyumlu kahve makinesi cezvesi","Ücretsiz kargo"),device]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.total,o.match,o.reason]),[
    ["Arçelik",308900,"exact",null],["Trendyol",119700,"similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.total,308900);
});

test("#23 inceleme: yedek cezve aramasında cezve sapı ayrılır; parça adı yoksa türler seçilene kadar kazanan yok",()=>{
  const rows=[
    tkm(1,"Trendyol",1197,"Arçelik TKM 3341 Cezve Yedek Parça","Ücretsiz kargo"),
    tkm(2,"Hepsiburada",249,"Arçelik TKM 3341 Cezve Sapı Yedek Parça","Ücretsiz kargo"),
    tkm(3,"n11",400,"Arçelik TKM 3341 Uyumlu Filtre","Ücretsiz kargo"),
    tkm(4,"Arçelik",2999,"Arçelik TKM 3341 Telve X Siyah Türk Kahve Makinesi","Kargo 90 TL"),
  ];
  const cezve=run("Arçelik TKM 3341 yedek cezve",rows);
  assert.deepEqual(cezve.offers.find(o=>o.store==="Hepsiburada")?.reason,"Farklı yedek parça");
  assert.deepEqual(cezve.offers.find(o=>o.id===cezve.winnerId)?.["store"],"Trendyol");
  const any=run("Arçelik TKM 3341 yedek parça",rows);
  assert.equal(any.winnerId,null);
  assert.deepEqual(any.offers.filter(o=>o.reason==="Parça türü seçilmedi").map(o=>o.store),["Trendyol","Hepsiburada","n11"]);
  assert.deepEqual(any.alternatives.map(a=>a.query).sort(),["Arçelik TKM 3341 yedek cezve","Arçelik TKM 3341 yedek filtre","Arçelik TKM 3341 yedek sap"]);
  // Seçilen tür yeniden arandığında yalnızca o parça karşılaştırılır.
  assert.deepEqual(run("Arçelik TKM 3341 yedek filtre",rows).offers.filter(o=>o.match==="exact").map(o=>o.store),["n11"]);
});

test("#23 inceleme: tür kararı başka tekliflere bağlı değil; eksik veya ilgisiz sonuçlar cihazı etkilemez",()=>{
  const device=tkm(1,"Arçelik",2999,"Arçelik TKM 3341 Telve X Siyah Türk Kahve Makinesi","Kargo 90 TL");
  const bare=run("Arçelik TKM 3341",[device,tkm(2,"Mağaza",1100,"Arçelik TKM 3341 Cezve","Ücretsiz kargo")]);
  assert.deepEqual(bare.offers.map(o=>[o.store,o.match,o.reason]),[["Arçelik","exact",null],["Mağaza","similar","Ürün türü doğrulanamadı"]]);
  assert.equal(bare.offers.find(o=>o.id===bare.winnerId)?.store,"Arçelik","1.100,00 TL'lik cezve kazanamaz");
  const unrelated=run("Arçelik TKM 3341",[device,tkm(2,"Trendyol",300,"DeLonghi EC685 Uyumlu Kahve Makinesi Filtresi","Ücretsiz kargo"),
    tkm(3,"n11",3050,"Arçelik TKM 3341 Filtre Kahve Makinesi Siyah","Ücretsiz kargo")]);
  assert.deepEqual(unrelated.offers.map(o=>[o.store,o.match,o.reason]),[
    ["n11","exact",null],["Arçelik","exact",null],["Trendyol","similar","Model eşleşmesi doğrulanamadı"]]);
});

test("#23 inceleme: uyumluluk özelliği tam ürünü aksesuar yapmaz; model kodundan hemen sonra gelirse parçadır",()=>{
  const mouse=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const result=run("Logitech M185",[
    mouse(1,"Trendyol",400,"Logitech M185 Windows Uyumlu Kablosuz Mouse"),
    mouse(2,"Hepsiburada",420,"Logitech M185 Kablosuz Mouse"),
    mouse(3,"n11",90,"Logitech M185 Uyumlu Mouse Pad"),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Trendyol","exact",null],["Hepsiburada","exact",null],["n11","similar","Uyumlu yedek parça veya aksesuar"]]);
});

test("#23 inceleme: tek adet teklif yoksa karşılaştırma tek bir çoklu paket grubunda kalır",()=>{
  const result=run("Arçelik TKM 3341 yedek cezve",[
    tkm(1,"Trendyol",1999,"Arçelik TKM 3341 2'li Yedek Cezve","Ücretsiz kargo"),
    tkm(2,"Hepsiburada",2050,"Arçelik TKM 3341 Yedek Cezve 2 Adet","Ücretsiz kargo"),
    tkm(3,"n11",2800,"Arçelik TKM 3341 3'lü Yedek Cezve","Ücretsiz kargo"),
  ]);
  assert.equal(result.reference.pack,2);
  assert.deepEqual(result.offers.map(o=>[o.store,o.pack,o.match,o.reason]),[
    ["Trendyol",2,"exact",null],["Hepsiburada",2,"exact",null],["n11",3,"similar","Farklı paket adedi"]]);
});

test("#23 inceleme 2: model ile uyumluluk ifadesi arasındaki ürün adı parçayı gizlemez; platform uyumu özelliktir",()=>{
  const device=tkm(1,"Arçelik",2999,"Arçelik TKM 3341 Telve X Siyah Türk Kahve Makinesi","Kargo 90 TL");
  const set=run("Arçelik TKM 3341",[device,tkm(2,"Trendyol",1197,"Arçelik TKM 3341 Kahve Makinesi İçin Cezve Seti","Ücretsiz kargo")]);
  assert.deepEqual(set.offers.map(o=>[o.store,o.total,o.match,o.reason]),[
    ["Arçelik",308900,"exact",null],["Trendyol",119700,"similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.deepEqual(set.alternatives,[{query:"Arçelik TKM 3341 yedek cezve",count:1}],"“Seti” satılan kalemin adı sayılmaz");
  const mouse=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const pad=run("Logitech M185",[
    mouse(1,"Trendyol",599,"Logitech M185 Kablosuz Mouse"),
    mouse(2,"Hepsiburada",90,"Logitech M185 Kablosuz Mouse Uyumlu Mouse Pad"),
    mouse(3,"n11",610,"Logitech M185 Windows Uyumlu Kablosuz Mouse"),
  ]);
  assert.deepEqual(pad.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Trendyol","exact",null],["n11","exact",null],["Hepsiburada","similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.equal(pad.offers.find(o=>o.id===pad.winnerId)?.store,"Trendyol");
});

test("#23 inceleme 2: çok kelimeli aksesuarda baştaki ortak sözcük türü kanıtlamaz",()=>{
  const mouse=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const result=run("Logitech M185 Kablosuz Mouse",[
    mouse(1,"Trendyol",599,"Logitech M185 Kablosuz Mouse"),
    mouse(2,"Hepsiburada",90,"Logitech M185 Uyumlu Kablosuz Mouse Pad"),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.total,o.match,o.reason]),[
    ["Trendyol",59900,"exact",null],["Hepsiburada",9000,"similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.total,59900,"90,00 TL'lik mouse pad kazanamaz");
});

test("#23 inceleme 2: modeli doğrulanan bağımsız pil ve kartuş aramaları korunur",()=>{
  const item=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const pil=run("Duracell CR2032",[item(1,"Trendyol",60,"Duracell CR2032 3V Lityum Pil"),item(2,"Hepsiburada",65,"Duracell CR2032 Lityum Pil")]);
  assert.deepEqual(pil.offers.map(o=>[o.store,o.match,o.reason]),[["Trendyol","exact",null],["Hepsiburada","exact",null]]);
  const kartus=run("HP 305",[item(1,"Trendyol",400,"HP 305 Siyah Kartuş"),item(2,"Hepsiburada",420,"HP 305 Siyah Mürekkep Kartuşu")]);
  assert.deepEqual(kartus.offers.map(o=>[o.store,o.match,o.reason]),[["Trendyol","exact",null],["Hepsiburada","exact",null]]);
  assert.equal(kartus.offers.find(o=>o.id===kartus.winnerId)?.store,"Trendyol");
});

test("#23 inceleme 3: parantez içindeki açık parça bilgisi işlenir",()=>{
  const result=run("Arçelik TKM 3341",[
    tkm(1,"Trendyol",1197,"Arçelik TKM 3341 (Yedek Cezve)","Ücretsiz kargo"),
    tkm(2,"Arçelik",2999,"Arçelik TKM 3341 Telve X Siyah Türk Kahve Makinesi","Kargo 90 TL"),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.total,o.match,o.reason]),[
    ["Arçelik",308900,"exact",null],["Trendyol",119700,"similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.total,308900);
  // Parantez içi satıcı bilgisi ürün adını değiştirmez.
  assert.equal(run("iPhone 15 128GB",[offer(1,"Trendyol",35000,{title:"Apple iPhone 15 128GB Siyah (Apple Türkiye Garantili)",delivery:"Ücretsiz kargo"})]).offers[0].match,"exact");
});

test("#23 inceleme 3: tek belirsiz cihaz parçası kazanan olmaz; tek bağımsız pil ve kartuş korunur",()=>{
  const alone=run("Arçelik TKM 3341",[tkm(1,"Trendyol",1100,"Arçelik TKM 3341 Cezve","Ücretsiz kargo")]);
  assert.deepEqual(alone.offers.map(o=>[o.store,o.match,o.reason]),[["Trendyol","similar","Ürün türü doğrulanamadı"]]);
  assert.equal(alone.winnerId,null);
  const item=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const kartus=run("HP 305",[item(1,"Trendyol",400,"HP 305 Siyah Kartuş")]);
  assert.deepEqual([kartus.offers[0].match,kartus.offers[0].reason,kartus.offers.find(o=>o.id===kartus.winnerId)?.store],["exact",null,"Trendyol"]);
  const pil=run("Duracell CR2032",[item(1,"Trendyol",60,"Duracell CR2032 3V Lityum Pil")]);
  assert.deepEqual([pil.offers[0].match,pil.offers[0].reason],["exact",null]);
});

test("#23 inceleme 3: bağlaçla yazılan platformlar özellik sayılır",()=>{
  const mouse=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const result=run("Logitech M185",[
    mouse(1,"Trendyol",599,"Logitech M185 Windows ve Mac Uyumlu Kablosuz Mouse"),
    mouse(2,"Hepsiburada",610,"Logitech M185 Windows Uyumlu Kablosuz Mouse"),
    mouse(3,"n11",90,"Logitech M185 Kablosuz Mouse Uyumlu Mouse Pad"),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Trendyol","exact",null],["Hepsiburada","exact",null],["n11","similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.total,59900);
});

test("#23 inceleme 4: cihaz bileşeni tek sonuçta da doğrulanmaz; kendi model koduyla satılan bağımsız ürün korunur",()=>{
  const item=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const filtre=item(1,"Trendyol",249,"Philips FC9332 Filtre");
  const alone=run("Philips FC9332",[filtre]);
  assert.deepEqual([alone.offers[0].match,alone.offers[0].reason,alone.winnerId],["similar","Ürün türü doğrulanamadı",null]);
  // Aynı satırın sonucu, sağlayıcının cihazı da döndürüp döndürmemesine bağlı değildir.
  const withDevice=run("Philips FC9332",[filtre,item(2,"Hepsiburada",4500,"Philips FC9332 Torbasız Elektrikli Süpürge")]);
  assert.deepEqual(withDevice.offers.map(o=>[o.store,o.match,o.reason]),[["Hepsiburada","exact",null],["Trendyol","similar","Ürün türü doğrulanamadı"]]);
  // Filtre açıkça aranırsa karşılaştırılır.
  assert.equal(run("Philips FC9332 filtre",[filtre]).offers[0].match,"exact");
  const adapter=run("Samsung EP-TA800",[item(1,"Trendyol",399,"Samsung EP-TA800 25W Şarj Adaptörü")]);
  assert.deepEqual([adapter.offers[0].match,adapter.offers[0].reason,adapter.offers.find(o=>o.id===adapter.winnerId)?.store],["exact",null,"Trendyol"]);
  // Pil ve kartuş, tek başına da cihaz teklifiyle birlikte de korunur.
  for (const [query,title] of [["HP 305","HP 305 Siyah Kartuş"],["Duracell CR2032","Duracell CR2032 3V Lityum Pil"]]) {
    assert.equal(run(query,[item(1,"Trendyol",60,title)]).offers[0].match,"exact");
    assert.equal(run(query,[item(1,"Trendyol",60,title),item(2,"n11",900,query+" Yazıcı Ünitesi")]).offers.find(o=>o.store==="Trendyol")?.match,"exact");
  }
});

test("#23 inceleme 4: çok kelimeli kutu içeriği cihazı parça yapmaz",()=>{
  const result=run("Arçelik TKM 3341",[
    tkm(1,"Arçelik",2999,"Arçelik TKM 3341 Türk Kahve Makinesi + Yedek Cezve","Kargo 90 TL"),
    tkm(2,"Hepsiburada",3050,"Arçelik TKM 3341 Türk Kahve Makinesi ve Yedek Cezve","Kargo 90 TL"),
    tkm(3,"Trendyol",1197,"Arçelik TKM 3341 Cezve Yedek Parça","Ücretsiz kargo"),
  ]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.total,o.match,o.reason]),[
    ["Arçelik",308900,"exact",null],["Hepsiburada",314000,"exact",null],["Trendyol",119700,"similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.total,308900);
  const part=run("Arçelik TKM 3341 yedek cezve",[result.offers[0],result.offers[2]].map((o,i)=>tkm(i+1,o.store,o.price!/100,o.title,i===0?"Kargo 90 TL":"Ücretsiz kargo")));
  assert.deepEqual(part.offers.map(o=>[o.store,o.match,o.reason]),[["Trendyol","exact",null],["Arçelik","similar","Tam ürün; aranan yedek parça değil"]]);
});

test("#23 inceleme 5: model adındaki bitişik “+” yedek parça bilgisini silmez; ayrı “+ Yedek Cezve” kutu içeriğidir",()=>{
  const item=(position:number,source:string,price:number,title:string,delivery="Ücretsiz kargo")=>offer(position,source,price,{title,delivery});
  const robot=run("Roborock Q7 Max+",[item(1,"Trendyol",249,"Roborock Q7 Max+ Yedek Filtre"),item(2,"Hepsiburada",15000,"Roborock Q7 Max+ Robot Süpürge")]);
  assert.deepEqual(robot.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Hepsiburada","exact",null],["Trendyol","similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.equal(robot.offers.find(o=>o.id===robot.winnerId)?.store,"Hepsiburada","249,00 TL'lik yedek filtre kazanamaz");
  const coffee=run("Arçelik TKM 3341",[
    tkm(1,"Arçelik",2999,"Arçelik TKM 3341 Türk Kahve Makinesi + Yedek Cezve","Kargo 90 TL"),
    tkm(2,"Trendyol",1197,"Arçelik TKM 3341 Cezve Yedek Parça","Ücretsiz kargo"),
  ]);
  assert.deepEqual(coffee.offers.map(o=>[o.store,o.total,o.match]),[["Arçelik",308900,"exact"],["Trendyol",119700,"similar"]]);
  assert.equal(coffee.offers.find(o=>o.id===coffee.winnerId)?.total,308900);
});

test("#23 inceleme 5: uyumlu güç kablosu cihaz aramasını kazanmaz; kendi kodlu adaptör korunur",()=>{
  const item=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const result=run("Philips FC9332",[item(1,"Trendyol",249,"Philips FC9332 Güç Kablosu"),item(2,"Hepsiburada",4500,"Philips FC9332 Torbasız Elektrikli Süpürge")]);
  assert.deepEqual(result.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Hepsiburada","exact",null],["Trendyol","similar","Ürün türü doğrulanamadı"]]);
  assert.equal(result.offers.find(o=>o.id===result.winnerId)?.total,450000);
  const adapter=run("Samsung EP-TA800",[item(1,"Trendyol",399,"Samsung EP-TA800 25W Şarj Adaptörü")]);
  assert.deepEqual([adapter.offers[0].match,adapter.offers.find(o=>o.id===adapter.winnerId)?.store],["exact","Trendyol"]);
  // Türle aramada Türkçe ek eşleşmeyi bozmaz ("filtre" ↔ "Filtresi").
  assert.equal(run("3M 60926 filtre",[item(1,"Trendyol",500,"3M 60926 Gaz Maske Filtresi")]).offers[0].match,"exact");
});

test("#23 inceleme 6: telefon aramasında model kodlu kılıf kazanmaz; kılıf açıkça aranınca karşılaştırılır",()=>{
  const item=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const rows=[item(1,"Trendyol",249,"Samsung Galaxy S24 Silikon Kılıf"),item(2,"Hepsiburada",35000,"Samsung Galaxy S24 Akıllı Telefon")];
  const phone=run("Samsung Galaxy S24",rows);
  assert.deepEqual(phone.offers.map(o=>[o.store,o.total,o.match,o.reason]),[
    ["Hepsiburada",3500000,"exact",null],["Trendyol",24900,"similar","Ürün türü doğrulanamadı"]]);
  assert.equal(phone.offers.find(o=>o.id===phone.winnerId)?.store,"Hepsiburada","249,00 TL'lik kılıf kazanamaz");
  const cover=run("Samsung Galaxy S24 kılıf",rows);
  assert.deepEqual(cover.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Trendyol","exact",null],["Hepsiburada","similar","Model eşleşmesi doğrulanamadı"]]);
  assert.equal(cover.offers.find(o=>o.id===cover.winnerId)?.total,24900);
});

test("#23 inceleme 7: telefon aramasında ekran koruyucu kazanmaz; açıkça aranınca model kodu ekran ölçüsü sayılmaz",()=>{
  const item=(position:number,source:string,price:number,title:string)=>offer(position,source,price,{title,delivery:"Ücretsiz kargo"});
  const rows=[
    item(1,"Trendyol",199,"Samsung Galaxy S24 Temperli Cam Ekran Koruyucu"),
    item(2,"Hepsiburada",35000,"Samsung Galaxy S24 Akıllı Telefon"),
    item(3,"n11",249,"Samsung Galaxy S24 Ekran Koruyucu"),
  ];
  const phone=run("Samsung Galaxy S24",rows);
  assert.deepEqual(phone.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Hepsiburada","exact",null],["Trendyol","similar","Ürün türü doğrulanamadı"],["n11","similar","Ürün türü doğrulanamadı"]]);
  assert.equal(phone.offers.find(o=>o.id===phone.winnerId)?.store,"Hepsiburada","199,00 TL'lik koruyucu kazanamaz");
  assert.deepEqual(measuresOf("Samsung Galaxy S24 ekran koruyucu"),[],"S24 içindeki 24 ekran ölçüsü değildir");
  const guard=run("Samsung Galaxy S24 ekran koruyucu",rows);
  assert.deepEqual(guard.reference.measures,[]);
  assert.deepEqual(guard.offers.map(o=>[o.store,o.match,o.reason]),[
    ["Trendyol","exact",null],["n11","exact",null],["Hepsiburada","similar","Model eşleşmesi doğrulanamadı"]]);
  assert.equal(guard.offers.find(o=>o.id===guard.winnerId)?.total,19900);
  // Ayrı yazılmış gerçek ekran ölçüsü okunmaya devam eder.
  assert.deepEqual(measuresOf("Samsung QE55Q60C 139 Ekran").map(m=>[m.dim,m.key]),[["inç","55"]]);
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
