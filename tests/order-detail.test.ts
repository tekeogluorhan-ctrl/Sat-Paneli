import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allCursorPages, allPages, cargoCreated, channelPackageKey, chargeScope, hepsiburadaOrderDetail, n11OrderDetail, orderMoneySummary,
  safeTrackingUrl, shopifyContact, shopifyOrderDetail, summaryOrderDetail, trendyolOrderDetail,
} from "../lib/commerce/order-detail";
import type { Order } from "../lib/commerce/model";

const local = 3 * 3_600_000;
const ref = {number:"TY-100", currency:"TRY"};

function trendyolPackage(id:string, status:string, fields:Record<string,unknown>={}) {
  return {shipmentPackageId:id, orderNumber:"TY-100", currencyCode:"TRY", shipmentPackageStatus:status,
    packageGrossAmount:300, packageTotalDiscount:0, packageTotalPrice:300,
    customerFirstName:"Ayşe", customerLastName:"Yılmaz", customerEmail:"ayse@example.test",
    shipmentAddress:{firstName:"Ayşe",lastName:"Yılmaz",address1:"Örnek Sk. 1",district:"Kadıköy",city:"İstanbul",postalCode:"34710",phone:"05000000000"},
    invoiceAddress:{fullName:"Ayşe Yılmaz",fullAddress:"Örnek Sk. 1 Kadıköy İstanbul",taxOffice:"Kadıköy",taxNumber:"1234567890"},
    lines:[{lineId:id+"-1",productName:"Kupa",productColor:"Mavi",productSize:"Tek Ebat",stockCode:"KUPA-01",barcode:"868",quantity:2,lineUnitPrice:150,vatRate:20}],
    ...fields};
}

test("iki paketli Trendyol siparişinde her paketin takibi ve ürünleri kendi kartında kalır",()=>{
  const delivered=trendyolPackage("A","Delivered",{cargoProviderName:"Trendyol Express",cargoTrackingNumber:7280027504111111,
    cargoTrackingLink:"https://tracking.trendyol.com/?id=a",cargoSenderNumber:"210090111111",
    packageHistories:[{createdDate:1_800_000_000_000+local,status:"Created"},{createdDate:1_800_100_000_000+local,status:"Shipped"},
      {createdDate:1_800_200_000_000+local,status:"Delivered"}]});
  const shipped=trendyolPackage("B","Shipped",{cargoProviderName:"Aras Kargo",cargoTrackingNumber:"ARAS-2",
    cargoTrackingLink:"http://kargotakip.example.com/?code=2",packageGrossAmount:250,packageTotalPrice:250,
    lines:[{lineId:"B-1",productName:"Tabak",stockCode:"TABAK-01",quantity:1,lineUnitPrice:250,vatRate:20}]});
  const other=trendyolPackage("X","Delivered",{orderNumber:"TY-999"});
  const detail=trendyolOrderDetail([delivered,shipped,other],ref);

  assert.equal(detail.packages.length,2);
  const [a,b]=detail.packages;
  assert.deepEqual([a.id,a.state,a.carrier,a.trackingNumber,a.trackingUrl],["A","delivered","Trendyol Express","7280027504111111","https://tracking.trendyol.com/?id=a"]);
  assert.deepEqual([b.id,b.state,b.trackingNumber,b.trackingUrl],["B","shipped","ARAS-2",null]);
  assert.deepEqual(a.items,[{name:"Kupa",sku:"KUPA-01",quantity:2}]);
  assert.deepEqual(b.items,[{name:"Tabak",sku:"TABAK-01",quantity:1}]);
  assert.equal(a.shippedAt,1_800_100_000_000);
  assert.equal(a.deliveredAt,1_800_200_000_000);
  assert.equal(a.events.length,3);
  assert.deepEqual(detail.lines.map(l=>[l.sku,l.quantity,l.unitPrice,l.total,l.variant]),[
    ["KUPA-01",2,15000,30000,"Mavi · Tek Ebat"],["TABAK-01",1,25000,25000,null]]);
  assert.equal(detail.customer,"Ayşe Yılmaz");
  assert.equal(detail.delivery?.name,"Ayşe Yılmaz");
  assert.deepEqual(detail.delivery?.lines,["Örnek Sk. 1","Kadıköy / İstanbul 34710"]);
  assert.equal(detail.invoice?.taxNumber,"1234567890");
  assert.deepEqual(detail.totals,{products:55000,discount:0,tax:9167,customerShipping:null,total:55000});
});

test("kargosu oluşmamış paket ayrı bir durum olarak görünür ve sipariş ayrıntısı okunabilir",()=>{
  const detail=trendyolOrderDetail([trendyolPackage("C","Created")],ref);
  assert.equal(detail.packagesShared,true);
  assert.equal(detail.packages.length,1);
  assert.equal(cargoCreated(detail.packages[0]),false);
  assert.equal(detail.packages[0].state,"new");
  assert.equal(detail.lines.length,1);
  const none=trendyolOrderDetail([],ref);
  assert.equal(none.packagesShared,false);
});

test("bölünen Trendyol paketi yerine yeni paketler gösterilir ve iptal satırı not olarak kalır",()=>{
  const original=trendyolPackage("P0","Created");
  const split=trendyolPackage("P1","Picking",{createdBy:"split",originPackageIds:["P0"],
    lines:[{lineId:"1",productName:"Kupa",stockCode:"KUPA-01",quantity:1,lineUnitPrice:150,vatRate:20,
      orderLineItemStatusName:"Cancelled",cancelReason:"Stok yok"}]});
  const detail=trendyolOrderDetail([original,split],ref);
  assert.deepEqual(detail.packages.map(p=>p.id),["P1"]);
  assert.deepEqual(detail.notes,["Kupa: İptal (Stok yok)"]);
});

const usd=(amount:number,currencyCode="TRY")=>({shopMoney:{amount:String(amount),currencyCode}});
function shopifyOrder(currency:string) {
  return {id:"gid://shopify/Order/1",name:"#1001",
    subtotalPriceSet:usd(500,currency),totalDiscountsSet:usd(50,currency),totalTaxSet:usd(88.33,currency),
    totalShippingPriceSet:usd(30,currency),currentTotalPriceSet:usd(530,currency),
    lineItems:{nodes:[
      {id:"L1",title:"Kupa",variantTitle:"Mavi",sku:"KUPA-01",quantity:2,currentQuantity:2,originalUnitPriceSet:usd(150,currency),discountedTotalSet:usd(270,currency)},
      {id:"L2",title:"Tabak",variantTitle:null,sku:"TABAK-01",quantity:1,currentQuantity:1,originalUnitPriceSet:usd(250,currency),discountedTotalSet:usd(230,currency)},
    ]},
    fulfillments:[
      {id:"F1",displayStatus:"DELIVERED",deliveredAt:"2026-11-20T10:00:00Z",inTransitAt:"2026-11-19T08:00:00Z",
        trackingInfo:[{company:"UPS",number:"1Z1",url:"https://ups.example.com/track/1Z1"}],
        fulfillmentLineItems:{nodes:[{quantity:2,lineItem:{title:"Kupa",sku:"KUPA-01"}}]},
        events:{nodes:[{status:"IN_TRANSIT",happenedAt:"2026-11-19T08:00:00Z"},{status:"DELIVERED",happenedAt:"2026-11-20T10:00:00Z"}]}},
      {id:"F2",displayStatus:"IN_TRANSIT",trackingInfo:[{company:"DHL",number:"JD2",url:"javascript:alert(1)"}],
        fulfillmentLineItems:{nodes:[{quantity:1,lineItem:{title:"Tabak",sku:"TABAK-01"}}]},events:{nodes:[]}},
    ],refunds:[]};
}

test("tutarlar: 2 × 150 ve 1 × 250 ürün, 50 indirim ve 30 müşteri kargosu toplam 530; para birimi korunur",()=>{
  const detail=shopifyOrderDetail(shopifyOrder("TRY"),{shippingAddress:{name:"Ali Veli",address1:"Cadde 2",city:"İzmir",country:"Türkiye"}},
    {number:"#1001",currency:"TRY"});
  assert.deepEqual(detail.totals,{products:55000,discount:5000,tax:8833,customerShipping:3000,total:53000});
  assert.deepEqual(detail.lines.map(l=>[l.unitPrice,l.quantity,l.total]),[[15000,2,27000],[25000,1,23000]]);
  assert.deepEqual(detail.packages.map(p=>[p.state,p.trackingNumber,p.trackingUrl]),[
    ["delivered","1Z1","https://ups.example.com/track/1Z1"],["shipped","JD2",null]]);
  assert.equal(detail.delivery?.name,"Ali Veli");

  const dollars=shopifyOrderDetail(shopifyOrder("USD"),null,{number:"#1001",currency:"USD"});
  assert.equal(dollars.currency,"USD");
  assert.deepEqual(dollars.totals,{products:55000,discount:5000,tax:8833,customerShipping:3000,total:53000});
  assert.equal(dollars.delivery,null,"izin olmadan iletişim bilgisi gösterilmez");
});

test("Shopify'da farklı para birimindeki tutar sıfır sayılmaz, boş kalır",()=>{
  const order=shopifyOrder("USD");
  order.totalShippingPriceSet=usd(30,"EUR");
  const detail=shopifyOrderDetail(order,null,{number:"#1001",currency:"USD"});
  assert.equal(detail.totals.customerShipping,null);
  const unfulfilled=shopifyOrderDetail({...shopifyOrder("TRY"),fulfillments:[]},null,{number:"#1001",currency:"TRY"});
  assert.equal(unfulfilled.packagesShared,true);
  assert.equal(unfulfilled.packages.length,0);
});

test("takip bağlantısı yalnızca doğrulanabilir https adresi olduğunda gösterilir",()=>{
  assert.equal(safeTrackingUrl("https://kargo.example.com/takip?no=1"),"https://kargo.example.com/takip?no=1");
  for(const value of ["http://kargo.example.com","javascript:alert(1)","https://user:pass@kargo.example.com","https://localhost/x","//kargo.example.com","",null,42])
    assert.equal(safeTrackingUrl(value),null,String(value));
});

const hbItem=(id:string,fields:Record<string,unknown>)=>({id,productName:"Ürün "+id,merchantSku:"SKU-"+id,sku:"HB"+id,quantity:1,
  unitPrice:{amount:150,currency:"TRY"},totalPrice:{amount:150,currency:"TRY"},vat:25,vatRate:20,status:"Delivered",packageNumber:"PK1",...fields});
const hbOrder=(items:unknown[])=>({orderNumber:"HB-1",customer:{name:"Can Ak"},
  deliveryAddress:{name:"Can Ak",address:"Sokak 3",town:"Çankaya",city:"Ankara",phoneNumber:"0500"},
  invoice:{turkishIdentityNumber:"11111111111",taxOffice:"Çankaya",taxNumber:"999",address:{name:"Can Ak",address:"Sokak 3",city:"Ankara"}},
  items,shipments:[{packageNumber:"PK1",barcode:"BC1"}]});

test("Hepsiburada paketleri paket numarasıyla ayrılır; dizi biçimindeki paket yanıtından takip okunur; TC kimlik gösterilmez",()=>{
  const raw=hbOrder([
    hbItem("1",{quantity:2,totalPrice:{amount:300,currency:"TRY"},cargoCompany:"Yurtiçi Kargo",
      totalHBDiscount:{amount:30,currency:"TRY"},totalMerchantDiscount:{amount:20,currency:"TRY"}}),
    hbItem("2",{totalPrice:{amount:250,currency:"TRY"},status:"Open",packageNumber:undefined,
      totalHBDiscount:{amount:0,currency:"TRY"},totalMerchantDiscount:{amount:0,currency:"TRY"}}),
  ]);
  // Paket uç noktası dizi döndürür; ilk kayıt kullanılır.
  const packageReply=[{packageNumber:"PK1",status:"Delivered",cargoCompany:"Yurtiçi Kargo",trackingInfoCode:"YK-1",
    trackingInfoUrl:"https://kargotakip.example.com/YK-1",barcode:"BC1"}];
  const detail=hepsiburadaOrderDetail(raw,{PK1:packageReply},{number:"HB-1",currency:"TRY"});
  assert.deepEqual(detail.packages.map(p=>[p.id,p.state,p.carrier,p.barcode,p.trackingNumber,p.trackingUrl,p.items.length]),[
    ["PK1","delivered","Yurtiçi Kargo","BC1","YK-1","https://kargotakip.example.com/YK-1",1]]);
  // 30 TL platform + 20 TL satıcı indirimi.
  assert.deepEqual(detail.totals,{products:55000,discount:5000,tax:5000,customerShipping:null,total:50000});
  assert.equal(detail.invoice?.taxNumber,"999");
  assert.ok(!JSON.stringify(detail).includes("11111111111"));
});

test("Hepsiburada eski indirim biçimini okur; indirim alanı olmayan kalemde indirim sıfır sayılmaz",()=>{
  const legacy=hepsiburadaOrderDetail(hbOrder([hbItem("1",{hbDiscount:{totalPrice:{amount:15,currency:"TRY"}},
    merchantDiscount:{totalPrice:{amount:5,currency:"TRY"}}})]),{},{number:"HB-1",currency:"TRY"});
  assert.equal(legacy.totals.discount,2000);
  assert.equal(legacy.totals.total,13000);
  const unknown=hepsiburadaOrderDetail(hbOrder([hbItem("1",{totalHBDiscount:{amount:10,currency:"TRY"}}),hbItem("2",{})]),{},{number:"HB-1",currency:"TRY"});
  assert.equal(unknown.totals.discount,null);
  assert.equal(unknown.totals.total,null);
  assert.equal(unknown.totals.products,30000);
});

test("n11'de cargoSenderNumber takip numarası, cargoTrackingNumber barkod; paketler sipariş numarasına göre süzülür",()=>{
  const pack=(id:string,status:string,orderNumber="N-1")=>({id,orderNumber,shipmentPackageStatus:status,cargoProviderName:"MNG",
    cargoSenderNumber:"TRACK-"+id,cargoTrackingNumber:"BARCODE-"+id,cargoTrackingLink:"https://kargo.example.com/"+id,totalAmount:270,customerfullName:"Ece Su",
    shippingAddress:{fullName:"Ece Su",address:"Yol 4",district:"Nilüfer",city:"Bursa",gsm:"0500"},
    packageHistories:[{status:"Created",createdDate:1_800_000_000_000}],
    lines:[{orderLineId:id+"1",productName:"Kupa",stockCode:"KUPA-01",quantity:2,price:150,dueAmount:270,vatRate:20,
      totalSellerDiscountPrice:20,totalMallDiscountPrice:10,variantAttributes:[{name:"Renk",value:"Mavi"}]}]});
  const detail=n11OrderDetail([pack("QA","Shipped"),pack("2","Created"),pack("3","Shipped","N-9")],{number:"N-1",currency:"TRY"});
  assert.deepEqual(detail.packages.map(p=>[p.id,p.state,p.trackingNumber,p.barcode]),[
    ["QA","shipped","TRACK-QA","BARCODE-QA"],["2","new","TRACK-2","BARCODE-2"]]);
  assert.equal(detail.lines[0].variant,"Renk: Mavi");
  assert.equal(detail.lines[0].total,27000,"dueAmount korunur");
  assert.deepEqual(detail.totals,{products:60000,discount:6000,tax:9000,customerShipping:null,total:54000});
});

test("doğrudan satış detayı Elden teslim ve satış satırlarını kanal çağrısı yapmadan gösterir",()=>{
  const order:Order={id:"d1",number:"DS-1",channel:"manual",account:"İşletme stoğu",at:1_800_000_000_000,status:"delivered",
    amount:270,currency:"TRY",raw:"Elden teslim",title:"Kupa",sku:"KUPA-01",
    lines:[{id:"1",name:"Kupa",sku:"KUPA-01",ordered:2,units:2,sales:20000,shippedValue:24000}]};
  const detail=summaryOrderDetail(order);
  assert.equal(detail.handover,true);
  assert.deepEqual(detail.packages.map(p=>[p.status,p.state]),[["Elden teslim","delivered"]]);
  assert.deepEqual(detail.lines.map(l=>[l.name,l.quantity,l.unitPrice,l.total]),[["Kupa",2,12000,24000]]);
  assert.equal(detail.totals.total,27000);
});

test("pazar yeri özetinde kanal paylaşmadan paket veya kargo varmış gibi gösterilmez",()=>{
  const order:Order={id:"p1",number:"TY-1",channel:"trendyol",account:"4101",at:1,status:"shipped",amount:120.5,currency:"USD",
    raw:"Shipped",title:"Kupa",sku:"KUPA-01",customerShipping:null,lines:[{id:"1",name:"Kupa",sku:"KUPA-01",ordered:1,units:1,sales:10000,shippedValue:10000}]};
  const detail=summaryOrderDetail(order);
  assert.equal(detail.packagesShared,false);
  assert.deepEqual(detail.packages,[]);
  assert.equal(detail.totals.total,12050);
  assert.equal(detail.totals.customerShipping,null);
  assert.equal(detail.lines[0].unitPrice,null);
});

test("Trendyol satır toplamı adet bazlı fiyat dökümünden hesaplanır; döküm eksikse birim fiyat kullanılır",()=>{
  const line=(details:unknown[]|undefined)=>trendyolPackage("D","Delivered",{packageGrossAmount:300,packageTotalDiscount:0.01,packageTotalPrice:299.99,
    lines:[{lineId:"D-1",productName:"Kupa",stockCode:"KUPA-01",quantity:3,lineUnitPrice:100,vatRate:20,discountDetails:details}]});
  const full=trendyolOrderDetail([line([{lineItemPrice:99.99},{lineItemPrice:100},{lineItemPrice:100}])],ref);
  assert.equal(full.lines[0].total,29999);
  assert.equal(full.totals.total,29999);
  const partial=trendyolOrderDetail([line([{lineItemPrice:99.99}])],ref);
  assert.equal(partial.lines[0].total,30000);
  const none=trendyolOrderDetail([line(undefined)],ref);
  assert.equal(none.lines[0].total,30000);
});

test("satır ayrıntısı olmayan örnek ve eski kayıtta bilinen ilk ürün gösterilir; adet ve tutar doldurulmaz",()=>{
  const legacy:Order={id:"e1",number:"TY-OLD",channel:"trendyol",account:"4101",at:1,status:"delivered",amount:120,currency:"TRY",
    raw:"Delivered",title:"Kupa",sku:"KUPA-01"};
  const detail=summaryOrderDetail(legacy);
  assert.equal(detail.linesPartial,true);
  assert.deepEqual(detail.lines.map(l=>[l.name,l.sku,l.quantity,l.unitPrice,l.total]),[["Kupa","KUPA-01",null,null,null]]);
  const nothing=summaryOrderDetail({...legacy,title:"",sku:""});
  assert.deepEqual([nothing.lines.length,nothing.linesPartial],[0,false]);
  const withLines=summaryOrderDetail({...legacy,lines:[{id:"1",name:"Kupa",sku:"KUPA-01",ordered:1,units:1,sales:10000,shippedValue:10000}]});
  assert.equal(withLines.linesPartial,false);
});

test("sayfalı yanıtların bütün sayfaları okunur; sınır aşılırsa eksik olduğu bildirilir",async ()=>{
  const pages=[["a","b"],["c"],["d"]];
  const read:number[]=[];
  const all=await allPages({content:pages[0],totalPages:3},async n=>{read.push(n);return pages[n];});
  assert.deepEqual([all.content,all.complete,read],[["a","b","c","d"],true,[1,2]]);
  const capped=await allPages({content:pages[0],totalPages:3},async n=>pages[n],2);
  assert.deepEqual([capped.content,capped.complete],[["a","b","c"],false]);
  assert.deepEqual(await allPages({content:["x"],totalPages:null},async ()=>assert.fail("ikinci sayfa yok")),{content:["x"],complete:true});
});

test("Shopify imleç sayfaları 101 kalemi tamamlar; tekrar eden imleç eksik sonuç sayılır",async ()=>{
  const first={nodes:Array.from({length:100},(_,i)=>i),pageInfo:{hasNextPage:true,endCursor:"c1"}};
  const all=await allCursorPages(first,async cursor=>{assert.equal(cursor,"c1");return {nodes:[100],pageInfo:{hasNextPage:false,endCursor:null}};});
  assert.deepEqual([all.nodes.length,all.nodes.at(-1),all.complete],[101,100,true]);
  const loop=await allCursorPages(first,async ()=>({nodes:[100],pageInfo:{hasNextPage:true,endCursor:"c1"}}));
  assert.equal(loop.complete,false);
});

test("Shopify iletişim yanıtında reddedilen alan boş kalır, izinli adres korunur",()=>{
  const partial=shopifyContact({order:{email:"ali@example.test",phone:null,
    shippingAddress:{name:"Ali Veli",address1:"Cadde 2",city:"İzmir",country:"Türkiye",phone:null},billingAddress:null}});
  const detail=shopifyOrderDetail(shopifyOrder("TRY"),partial,{number:"#1001",currency:"TRY"});
  assert.equal(detail.delivery?.name,"Ali Veli");
  assert.equal(detail.delivery?.email,"ali@example.test");
  assert.equal(detail.delivery?.phone,null);
  assert.equal(detail.invoice,null);
  assert.equal(shopifyContact(null),null,"izin yoksa data gelmez");
  assert.equal(shopifyOrderDetail(shopifyOrder("TRY"),shopifyContact(null),{number:"#1001",currency:"TRY"}).delivery,null);
});

test("Shopify adres boş gelse de API'nin izinli döndürdüğü e-posta ve telefon gösterilir",()=>{
  const contact=shopifyContact({order:{email:"ali@example.test",phone:"+905000000000",shippingAddress:null,billingAddress:null}});
  const detail=shopifyOrderDetail(shopifyOrder("TRY"),contact,{number:"#1001",currency:"TRY"});
  assert.deepEqual(detail.delivery,{name:null,company:null,lines:[],phone:"+905000000000",email:"ali@example.test",taxNumber:null,taxOffice:null});
  assert.equal(detail.invoice,null);
  const phoneOnly=shopifyOrderDetail(shopifyOrder("TRY"),shopifyContact({order:{email:null,phone:"+905000000000",shippingAddress:null}}),
    {number:"#1001",currency:"TRY"});
  assert.equal(phoneOnly.delivery?.phone,"+905000000000");
  const nothing=shopifyOrderDetail(shopifyOrder("TRY"),shopifyContact({order:{email:null,phone:null,shippingAddress:null}}),{number:"#1001",currency:"TRY"});
  assert.equal(nothing.delivery,null);
});

const row=(id:string,fields:Partial<Order>={}):Order=>({id,number:"TY-100",channel:"trendyol",account:"4101",at:1,status:"shipped",
  amount:200,currency:"TRY",raw:"Shipped",title:"Kupa",sku:"KUPA-01",...fields});

test("kanal toplamları panelde bulunmayan bir paketi kapsıyorsa giderler yalnız seçilen paket için kalır",()=>{
  const a=row("A");
  const twoPackages=trendyolOrderDetail([trendyolPackage("A","Delivered"),trendyolPackage("B","Shipped")],ref);
  assert.deepEqual(twoPackages.scopeIds,["A","B"]);
  // A son aktarımda, B yalnızca kanal ayrıntısında.
  assert.deepEqual(chargeScope(a,[a],twoPackages),{kind:"package",parts:[a]});
  // A ve B panelde: sipariş toplamı ile giderler aynı paketleri kapsar.
  const b=row("B");
  assert.deepEqual(chargeScope(a,[a,b],twoPackages),{kind:"order",parts:[a,b]});
  // Kanal yalnız A'yı döndürürken panelde B de varsa kapsam eşleşmez.
  assert.equal(chargeScope(a,[a,b],trendyolOrderDetail([trendyolPackage("A","Delivered")],ref)).kind,"package");
  // Paketlerden biri farklı para birimindeyse toplanmaz.
  assert.equal(chargeScope(a,[a,row("B",{currency:"USD"})],twoPackages).kind,"package");
  // Başka mağazadaki aynı numara kapsamı etkilemez.
  assert.equal(chargeScope(a,[a,row("B",{account:"4102"})],twoPackages).kind,"package");
});

test("kanal isteği başarısızsa veya bekleniyorsa tutarlar yalnız seçilen paketi kapsar",()=>{
  const a=row("A"), b=row("B");
  assert.deepEqual(chargeScope(a,[a,b],null),{kind:"package",parts:[a]});
  // Liste özetinde kanal paket kümesi yoktur.
  assert.deepEqual(chargeScope(a,[a,b],summaryOrderDetail(a)),{kind:"package",parts:[a]});
});

test("Shopify ve doğrudan satış sipariş düzeyindedir; Hepsiburada paket anahtarı panel kimliğinden okunur",()=>{
  const shop=row("gid://shopify/Order/1",{channel:"shopify",account:"test.myshopify.com"});
  assert.deepEqual(chargeScope(shop,[shop],null),{kind:"order",parts:[shop]});
  const direct=row("d1",{channel:"manual",account:"İşletme stoğu"});
  assert.deepEqual(chargeScope(direct,[direct],null),{kind:"order",parts:[direct]});

  const packed=row(JSON.stringify(["HB-1","PK1","TRY"]),{channel:"hepsiburada",account:"m",number:"HB-1"});
  const loose=row(JSON.stringify(["HB-1","","TRY"]),{channel:"hepsiburada",account:"m",number:"HB-1"});
  assert.equal(channelPackageKey(packed),"PK1");
  assert.equal(channelPackageKey(loose),"");
  const detail=hepsiburadaOrderDetail(hbOrder([hbItem("1",{}),hbItem("2",{packageNumber:undefined})]),{},{number:"HB-1",currency:"TRY"});
  assert.deepEqual(detail.scopeIds,["PK1",""]);
  assert.deepEqual(chargeScope(packed,[packed,loose],detail),{kind:"order",parts:[packed,loose]});
  assert.equal(chargeScope(packed,[packed],detail).kind,"package");
});

test("iki paketli siparişte kanal toplamı bilinmiyorsa Eksik veri; tutar, kapsam etiketi ve giderler aynı kapsamı anlatır",()=>{
  // Kanal A ve B paketlerini gönderiyor; B'de indirim alanı yok, bu yüzden sipariş toplamı hesaplanamıyor.
  const raw={...hbOrder([
    hbItem("1",{packageNumber:"PK-A",totalPrice:{amount:200,currency:"TRY"},totalHBDiscount:{amount:10,currency:"TRY"},totalMerchantDiscount:{amount:0,currency:"TRY"}}),
    hbItem("2",{packageNumber:"PK-B",totalPrice:{amount:300,currency:"TRY"}}),
  ]),shipments:[]};
  const detail=hepsiburadaOrderDetail(raw,{},{number:"HB-1",currency:"TRY"});
  assert.equal(detail.totals.total,null);
  assert.deepEqual(detail.scopeIds,["PK-A","PK-B"]);

  const hb=(pkg:string,amount:number)=>row(JSON.stringify(["HB-1",pkg,"TRY"]),{channel:"hepsiburada",account:"m",number:"HB-1",amount});
  const a=hb("PK-A",200), b=hb("PK-B",300);
  const partA={order:a,profit:{amount:10000,source:"net" as const},charges:{sellerShipping:2500,commission:1500}};
  const partB={order:b,profit:{amount:5000,source:"net" as const},charges:{sellerShipping:4000,commission:900}};

  // İki paket de panelde: toplam eksik, giderler sipariş geneli için toplanır; seçili paketin 200 TL'si sipariş toplamı olarak gösterilmez.
  const both=orderMoneySummary(a,[partA,partB],detail);
  assert.deepEqual([both.totalLabel,both.total,both.totalPackages],["Sipariş toplamı",null,2]);
  assert.deepEqual([both.scope,both.scopeLabel],["order","Sipariş geneli · 2 paket"]);
  assert.deepEqual(both.charges,{sellerShipping:6500,commission:2400});
  assert.deepEqual(both.profit,{amount:15000,source:"net"});
  assert.equal(both.note,null);

  // Panelde yalnız A var: toplam yine eksik; giderler yalnız A için ve paket etiketiyle.
  const onlyA=orderMoneySummary(a,[partA],detail);
  assert.deepEqual([onlyA.totalLabel,onlyA.total,onlyA.totalPackages],["Sipariş toplamı",null,2]);
  assert.deepEqual([onlyA.scope,onlyA.scopeLabel],["package","Yalnızca bu paket · PK-A"]);
  assert.deepEqual(onlyA.charges,{sellerShipping:2500,commission:1500});
  assert.match(onlyA.note??"",/kanaldaki 2 paketi kapsıyor/);

  // Kanal isteği başarısız: liste tutarı yalnızca "Bu paketin tutarı" olarak, aynı paketin giderleriyle.
  const failed=orderMoneySummary(a,[partA,partB],null);
  assert.deepEqual([failed.totalLabel,failed.total,failed.totalPackages],["Bu paketin tutarı",20000,0]);
  assert.deepEqual([failed.scope,failed.scopeLabel],["package","Yalnızca bu paket · PK-A"]);
  assert.deepEqual(failed.charges,{sellerShipping:2500,commission:1500});
  assert.deepEqual(failed.profit,{amount:10000,source:"net"});
  assert.match(failed.note??"",/Kanal ayrıntısı alınamadığı/);

  // Toplam biliniyorsa kanaldan gelir ve sipariş geneli giderlerle aynı kapsamdadır.
  const known=hepsiburadaOrderDetail({...hbOrder([
    hbItem("1",{packageNumber:"PK-A",totalPrice:{amount:200,currency:"TRY"},totalHBDiscount:{amount:10,currency:"TRY"},totalMerchantDiscount:{amount:0,currency:"TRY"}}),
    hbItem("2",{packageNumber:"PK-B",totalPrice:{amount:300,currency:"TRY"},totalHBDiscount:{amount:0,currency:"TRY"},totalMerchantDiscount:{amount:0,currency:"TRY"}}),
  ]),shipments:[]},{},{number:"HB-1",currency:"TRY"});
  const full=orderMoneySummary(b,[partA,partB],known);
  assert.deepEqual([full.totalLabel,full.total,full.scope,full.charges?.sellerShipping],["Sipariş toplamı",49000,"order",6500]);
});

test("sipariş düzeyindeki kanallarda liste tutarı sipariş toplamıdır; tutar bilinmiyorsa Eksik veri",()=>{
  const shop=row("gid://shopify/Order/1",{channel:"shopify",account:"test.myshopify.com",amount:530});
  const charges={sellerShipping:3000,commission:500};
  const summary=orderMoneySummary(shop,[{order:shop,charges}],null);
  assert.deepEqual([summary.totalLabel,summary.total,summary.scope,summary.scopeLabel,summary.charges],["Sipariş toplamı",53000,"order","Sipariş geneli",charges]);
  assert.equal(orderMoneySummary({...shop,amount:null},[],null).total,null);
  // Kanal ayrıntısı geldi ama toplamı yoksa liste tutarına düşülmez.
  const loaded=shopifyOrderDetail({...shopifyOrder("TRY"),currentTotalPriceSet:null,subtotalPriceSet:null},null,{number:"#1001",currency:"TRY"});
  assert.equal(orderMoneySummary(shop,[{order:shop,charges}],loaded).total,null);
});
