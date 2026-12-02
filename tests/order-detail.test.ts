import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cargoCreated, hepsiburadaOrderDetail, n11OrderDetail, safeTrackingUrl, shopifyOrderDetail, summaryOrderDetail, trendyolOrderDetail,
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

test("Hepsiburada paketleri paket numarasıyla ayrılır, TC kimlik numarası gösterilmez",()=>{
  const raw={orderNumber:"HB-1",customer:{name:"Can Ak"},
    deliveryAddress:{name:"Can Ak",address:"Sokak 3",town:"Çankaya",city:"Ankara",phoneNumber:"0500"},
    invoice:{turkishIdentityNumber:"11111111111",taxOffice:"Çankaya",taxNumber:"999",address:{name:"Can Ak",address:"Sokak 3",city:"Ankara"}},
    items:[
      {id:"i1",productName:"Kupa",merchantSku:"KUPA-01",sku:"HBV1",quantity:2,unitPrice:{amount:150,currency:"TRY"},totalPrice:{amount:300,currency:"TRY"},
        hbDiscount:{totalPrice:{amount:50,currency:"TRY"}},vat:41.67,vatRate:20,status:"Delivered",packageNumber:"PK1",cargoCompany:"Yurtiçi Kargo"},
      {id:"i2",productName:"Tabak",merchantSku:"TABAK-01",sku:"HBV2",quantity:1,unitPrice:{amount:250,currency:"TRY"},totalPrice:{amount:250,currency:"TRY"},
        vat:41.67,vatRate:20,status:"Open"},
    ],shipments:[{packageNumber:"PK1",barcode:"BC1"}]};
  const detail=hepsiburadaOrderDetail(raw,{PK1:{status:"Delivered",trackingInfoCode:"YK-1",trackingInfoUrl:"https://kargo.example.com/YK-1"}},{number:"HB-1",currency:"TRY"});
  assert.deepEqual(detail.packages.map(p=>[p.id,p.state,p.carrier,p.barcode,p.trackingNumber,p.trackingUrl,p.items.length]),[
    ["PK1","delivered","Yurtiçi Kargo","BC1","YK-1","https://kargo.example.com/YK-1",1]]);
  assert.deepEqual(detail.totals,{products:55000,discount:5000,tax:8334,customerShipping:null,total:50000});
  assert.equal(detail.invoice?.taxNumber,"999");
  assert.ok(!JSON.stringify(detail).includes("11111111111"));
});

test("n11 paketleri sipariş numarasına göre süzülür ve kargo bilgileri pakette kalır",()=>{
  const pack=(id:string,status:string,orderNumber="N-1")=>({id,orderNumber,shipmentPackageStatus:status,cargoProviderName:"MNG",
    cargoTrackingNumber:"MNG-"+id,cargoTrackingLink:"https://kargo.example.com/"+id,totalAmount:300,customerfullName:"Ece Su",
    shippingAddress:{fullName:"Ece Su",address:"Yol 4",district:"Nilüfer",city:"Bursa",gsm:"0500"},
    packageHistories:[{status:"Created",createdDate:1_800_000_000_000}],
    lines:[{orderLineId:id+"1",productName:"Kupa",stockCode:"KUPA-01",quantity:2,price:150,dueAmount:300,vatRate:20,
      totalSellerDiscountPrice:0,totalMallDiscountPrice:0,variantAttributes:[{name:"Renk",value:"Mavi"}]}]});
  const detail=n11OrderDetail([pack("1","Shipped"),pack("2","Created"),pack("3","Shipped","N-9")],{number:"N-1",currency:"TRY"});
  assert.deepEqual(detail.packages.map(p=>[p.id,p.state,p.trackingNumber]),[["1","shipped","MNG-1"],["2","new","MNG-2"]]);
  assert.equal(detail.lines[0].variant,"Renk: Mavi");
  assert.deepEqual(detail.totals,{products:60000,discount:0,tax:10000,customerShipping:null,total:60000});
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
