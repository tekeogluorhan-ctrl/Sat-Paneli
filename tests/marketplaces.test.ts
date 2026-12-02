import assert from "node:assert/strict";
import {test} from "node:test";
import {countOrders, stockGroups, type Order, type Product} from "../lib/commerce/model";
import {loadChannel, loadOrderDetail, PanelError} from "../lib/commerce/providers";
import {checkMarketplaceBatch, writeMarketplaceStock} from "../lib/commerce/marketplace-stock-api";
import {sameListing} from "../lib/commerce/profit";

const now=Date.parse("2026-11-26T15:00:00+03:00");
const at=Date.parse("2026-11-25T12:00:00+03:00");
const n11={account:"4001",key:"test-app",secret:"test-secret"};

test("n11 reads seller orders, products and prices and keeps unverified settled sales out of profit",async t=>{
  t.mock.method(globalThis,"fetch",async (url:string|URL,init:RequestInit)=>{
    const input=new URL(url);
    assert.equal(input.hostname,"api.n11.com");
    const headers=new Headers(init.headers);
    assert.equal(headers.get("appKey"),n11.key);
    assert.equal(headers.get("appSecret"),n11.secret);
    if(input.pathname==="/ms/product-query"){
      return Response.json({content:[{n11ProductId:987,sellerId:4001,stockCode:"X",title:"Kupa",
        quantity:4,salePrice:120,currencyType:"TL",categoryId:123}],totalPages:1});
    }
    assert.equal(input.pathname,"/rest/delivery/v1/shipmentPackages");
    assert.equal(input.searchParams.get("sender"),"ALL");
    const common={sellerId:4001,packageHistories:[{status:"Created",createdDate:at}],
      lines:[{orderLineId:567,productId:987,stockCode:"X",productName:"Kupa",quantity:2,sellerInvoiceAmount:240,vatRate:20}]};
    return Response.json({totalPages:1,content:[
      {...common,id:1,orderNumber:1,shipmentPackageStatus:"Picking"},
      {...common,id:2,orderNumber:2,shipmentPackageStatus:"Delivered"},
      {...common,id:3,orderNumber:2,shipmentPackageStatus:"Unpacked"},
    ]});
  });
  const result=await loadChannel("n11",n11,now);
  assert.equal(result.orders.length,2);
  assert.equal(result.orders[0].at,at);
  assert.equal(result.orders[0].lines?.[0].sales,20000);
  assert.equal(result.orders[1].lines?.[0].sales,null);
  assert.equal(result.orders[1].lines?.[0].stockUnits,2);
  assert.equal(result.orders[1].amount,240);
  assert.equal(result.reportPartial,true);
  assert.deepEqual(result.products.map(p=>[p.id,p.sku,p.currency,p.price,p.quantity,p.category?.id]),[["987","X","TRY",120,4,"123"]]);
  await assert.rejects(()=>loadChannel("n11",{...n11,account:"4002"},now),
    (e:unknown)=>e instanceof PanelError&&e.status===422);
});

test("Hepsiburada joins listings and order details without merging different packages",async t=>{
  const credentials={account:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",key:"test-connector",secret:"test-service-key"};
  t.mock.method(globalThis,"fetch",async (url:string|URL,init:RequestInit)=>{
    const input=new URL(url);
    const headers=new Headers(init.headers);
    assert.equal(headers.get("User-Agent"),credentials.key);
    assert.equal(headers.get("Authorization"),"Basic "+btoa(credentials.account+":"+credentials.secret));
    const path=input.pathname;
    const line={Id:"item-X",orderNumber:901,orderDate:"2026-11-25T12:00:00",sku:"HB-1",name:"Kupa",
      quantity:2,totalPrice:{amount:240,currency:"TRY"},vatRate:20,status:"Open"};
    if(path.startsWith("/listings/")){
      assert.equal(input.hostname,"listing-external.hepsiburada.com");
      return Response.json({Listings:[{HepsiburadaSku:"HB-1",MerchantSku:"X",AvailableStock:4,Price:120}],TotalCount:1});
    }
    assert.equal(input.hostname,"oms-external.hepsiburada.com");
    if(path.endsWith("/shipped"))return Response.json({items:[{OrderNumbers:[901],PackageNumber:"B"}],totalCount:1});
    if(path.endsWith("/delivered"))return Response.json({items:[{OrderNumber:901,PackageNumber:"A"}],totalCount:1});
    if(path.endsWith("/ordernumber/901"))return Response.json({orderNumber:901,items:[
      {...line,packageNumber:"A"},{...line,Id:"item-Y",packageNumber:"B"}]});
    if(path.startsWith("/orders/"))return Response.json({items:[line],totalCount:1});
    return Response.json({items:null,totalCount:0});
  });
  const result=await loadChannel("hepsiburada",credentials,now);
  assert.equal(countOrders(result.orders),1);
  assert.deepEqual(result.orders.map(o=>[o.status,o.at,o.amount,o.lines?.[0].sku]),[
    ["delivered",at,240,"X"],["shipped",at,240,"X"],
  ]);
  assert.equal(result.products[0].name,"Kupa");
  assert.equal(result.products[0].quantity,4);
  assert.equal(result.products[0].price,120);
});

const stockTarget={id:"HB-1",sku:"X",barcode:"X-BC",reported:3,available:0,price:120};

test("n11 sends a stock-only request and checks the per-SKU result", async t=>{
  t.mock.method(globalThis,"fetch",async (url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    if(url.endsWith("tasks/price-stock-update")){
      assert.deepEqual(body.payload.skus,[{stockCode:"X",quantity:0}]);
      return Response.json({id:362,status:"IN_QUEUE"});
    }
    assert.match(url,/task-details\/page-query$/);
    assert.equal(body.taskId,362);
    return Response.json({status:"PROCESSED",skus:{content:[{itemCode:"X",status:"SUCCESS"}]}});
  });
  const {batch}=await writeMarketplaceStock("n11",n11,[stockTarget],"nonce");
  assert(batch);
  assert.equal(await checkMarketplaceBatch(n11,batch),"done");
});

test("Hepsiburada writes zero and reopens stock with the reported price", async t=>{
  const credentials={account:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",key:"test-connector",secret:"test-service-key"};
  t.mock.method(globalThis,"fetch",async (url:string,init:RequestInit)=>{
    if(url.endsWith("/id/batch-1"))return Response.json({Status:"Done",Errors:[]});
    const body=JSON.parse(String(init.body));
    if(url.endsWith("/stock-uploads"))
      assert.deepEqual(body,[{hepsiburadaSku:"HB-1",merchantSku:"X",availableStock:0}]);
    else {
      assert.match(url,/inventory-uploads$/);
      assert.deepEqual(body,[{hepsiburadaSku:"HB-1",merchantSku:"X",availableStock:3,price:120}]);
    }
    return Response.json({id:"batch-1"});
  });
  for(const target of [stockTarget,{...stockTarget,reported:0,available:3}]){
    const {batch}=await writeMarketplaceStock("hepsiburada",credentials,[target],"nonce");
    assert(batch);
    assert.equal(await checkMarketplaceBatch(credentials,batch),"done");
  }
});

test("Shopify writes the verified location with an idempotency key and compare-and-set", async t=>{
  const credentials={account:"test-shop.myshopify.com",key:"test-client",secret:"test-secret"};
  const id="gid://shopify/ProductVariant/1",locationId="gid://shopify/Location/1",inventoryItemId="gid://shopify/InventoryItem/1";
  let locations=1,mutations=0;
  t.mock.method(globalThis,"fetch",async (url:string,init:RequestInit)=>{
    if(url.endsWith("/access_token"))return Response.json({access_token:"fake-token"});
    const {query,variables}=JSON.parse(String(init.body));
    if(query.includes("query StockTargets")){
      assert.deepEqual(variables.ids,[id]);
      return Response.json({data:{nodes:[{id,sku:"X",inventoryItem:{id:inventoryItemId,tracked:true,inventoryLevels:{
        pageInfo:{hasNextPage:false},nodes:Array.from({length:locations},()=>({location:{id:locationId,isActive:true},quantities:[{quantity:3}]})),
      }}}]}});
    }
    mutations++;
    assert.match(query,/@idempotent\(key:\$key\)/);
    assert.equal(variables.key,"nonce");
    assert.deepEqual(variables.input,{name:"available",reason:"correction",quantities:[{inventoryItemId,locationId,quantity:0,changeFromQuantity:3}]});
    return Response.json({data:{inventorySetQuantities:{inventoryAdjustmentGroup:{createdAt:"2026-12-01T10:00:00Z"},userErrors:[]}}});
  });
  assert.equal((await writeMarketplaceStock("shopify",credentials,[{...stockTarget,id}],"nonce")).count,1);
  locations=2;
  await assert.rejects(()=>writeMarketplaceStock("shopify",credentials,[{...stockTarget,id}],"nonce"),PanelError);
  assert.equal(mutations,1);
});

test("identical orders and SKUs in two stores keep separate identities",()=>{
  const order:Order={id:"1",number:"1",channel:"n11",account:"4001",at,status:"new",amount:100,currency:"TRY",sku:"X",title:"Ürün",raw:""};
  const item:Product={id:"X",channel:"n11",account:"4001",sku:"X",name:"Ürün",quantity:8,price:100,currency:"TRY"};
  assert.equal(countOrders([order,{...order,id:"2"},{...order,account:"4002"}]),2);
  const next={...item,account:"4002",quantity:3};
  const [group]=stockGroups([item,next]);
  assert.equal(group.diff,true);
  assert.equal(group.ambiguous,false);
  assert.equal(sameListing(item,next),false);
});

const shopMoney=(amount:number)=>({shopMoney:{amount:String(amount),currencyCode:"TRY"}});
const shopLine=(i:number)=>({id:"gid://shopify/LineItem/"+i,title:"Ürün "+i,variantTitle:null,sku:"SKU-"+i,quantity:1,currentQuantity:1,
  originalUnitPriceSet:shopMoney(10),discountedTotalSet:shopMoney(10)});
function shopifyDetailFetch(contact:(body:{query:string})=>unknown) {
  const queries:string[]=[];
  const fetch=async (url:string|URL,init:RequestInit)=>{
    const input=new URL(url);
    assert.equal(input.hostname,"test-shop.myshopify.com");
    if(input.pathname==="/admin/oauth/access_token")return Response.json({access_token:"token"});
    const body=JSON.parse(String(init.body)) as {query:string;variables:{id:string;cursor?:string}};
    assert.equal(body.variables.id,"gid://shopify/Order/9");
    const name=/query (\w+)/.exec(body.query)![1];
    queries.push(name);
    if(name==="OrderDetail")return Response.json({data:{order:{id:"gid://shopify/Order/9",name:"#1009",
      subtotalPriceSet:shopMoney(1010),totalDiscountsSet:shopMoney(0),totalTaxSet:shopMoney(0),totalShippingPriceSet:shopMoney(0),currentTotalPriceSet:shopMoney(1010),
      lineItems:{nodes:Array.from({length:100},(_,i)=>shopLine(i+1)),pageInfo:{hasNextPage:true,endCursor:"c100"}},
      fulfillments:[{id:"gid://shopify/Fulfillment/1",displayStatus:"IN_TRANSIT",trackingInfo:[{company:"UPS",number:"1Z",url:"https://ups.example.com/1Z"}],
        fulfillmentLineItems:{nodes:[{quantity:1,lineItem:{title:"Ürün 1",sku:"SKU-1"}}],pageInfo:{hasNextPage:false}},events:{nodes:[]}}],refunds:[]}}});
    if(name==="OrderDetailLines"){
      assert.equal(body.variables.cursor,"c100");
      return Response.json({data:{order:{lineItems:{nodes:[shopLine(101)],pageInfo:{hasNextPage:false,endCursor:null}}}}});
    }
    assert.equal(name,"OrderContact");
    return Response.json(contact(body));
  };
  return {fetch,queries};
}
const shopifyCredentials={account:"test-shop.myshopify.com",key:"test-client",secret:"test-secret"};
const shopifyOrder={id:"gid://shopify/Order/9",number:"#1009",currency:"TRY"};

test("#18: Shopify ayrıntısı 101 kalemin tamamını okur ve reddedilen iletişim alanında izinli adresi korur",async t=>{
  const mock=shopifyDetailFetch(()=>({data:{order:{email:"ali@example.test",phone:null,billingAddress:null,
    shippingAddress:{name:"Ali Veli",company:null,address1:"Cadde 2",address2:null,city:"İzmir",province:null,zip:"35000",country:"Türkiye",phone:null}}},
    errors:[{message:"Access denied for phone field.",path:["order","phone"],extensions:{code:"ACCESS_DENIED"}}]}));
  t.mock.method(globalThis,"fetch",mock.fetch);
  const detail=await loadOrderDetail("shopify",shopifyCredentials,shopifyOrder);
  assert.deepEqual(mock.queries,["OrderDetail","OrderDetailLines","OrderContact"]);
  assert.equal(detail.lines.length,101);
  assert.equal(detail.lines.at(-1)?.sku,"SKU-101");
  assert.equal(detail.linesPartial,false);
  assert.equal(detail.delivery?.name,"Ali Veli");
  assert.equal(detail.delivery?.email,"ali@example.test");
  assert.equal(detail.delivery?.phone,null);
  assert.deepEqual(detail.packages.map(p=>[p.state,p.trackingNumber,p.trackingUrl]),[["shipped","1Z","https://ups.example.com/1Z"]]);
});

test("#18: Shopify korunan müşteri verisi izni yoksa ayrıntı iletişim bilgisi olmadan açılır",async t=>{
  const mock=shopifyDetailFetch(()=>({data:null,errors:[{message:"This app is not approved to access the Order object.",extensions:{code:"ACCESS_DENIED"}}]}));
  t.mock.method(globalThis,"fetch",mock.fetch);
  const detail=await loadOrderDetail("shopify",shopifyCredentials,shopifyOrder);
  assert.equal(detail.lines.length,101);
  assert.equal(detail.delivery,null);
  assert.equal(detail.invoice,null);
});

test("#18: Trendyol ayrıntısı bütün sayfaları okur ve sipariş numarasıyla sorgular",async t=>{
  const pages:string[]=[];
  const pack=(id:string)=>({shipmentPackageId:id,orderNumber:"TY-7",currencyCode:"TRY",shipmentPackageStatus:"Shipped",
    cargoTrackingNumber:"T-"+id,packageGrossAmount:10,packageTotalDiscount:0,packageTotalPrice:10,
    lines:[{lineId:id+"1",productName:"Kupa",stockCode:"KUPA",quantity:1,lineUnitPrice:10,vatRate:20}]});
  t.mock.method(globalThis,"fetch",async (url:string|URL,init:RequestInit)=>{
    const input=new URL(url);
    assert.equal(input.pathname,"/integration/order/sellers/4101/v2/orders");
    assert.equal(input.searchParams.get("orderNumber"),"TY-7");
    assert.equal(new Headers(init.headers).get("storeFrontCode"),"TR");
    const page=input.searchParams.get("page")!;
    pages.push(page);
    return Response.json({totalPages:2,content:page==="0"?[pack("a")]:[pack("b")]});
  });
  const detail=await loadOrderDetail("trendyol",{account:"4101",key:"k",secret:"s"},{id:"a",number:"TY-7",currency:"TRY"});
  assert.deepEqual(pages,["0","1"]);
  assert.deepEqual(detail.packages.map(p=>p.trackingNumber),["T-a","T-b"]);
  assert.deepEqual(detail.notes,[]);
});

test("#18: n11 ayrıntısında takip numarası ve barkod belgedeki alanlardan okunur",async t=>{
  t.mock.method(globalThis,"fetch",async (url:string|URL)=>{
    const input=new URL(url);
    assert.equal(input.pathname,"/rest/delivery/v1/shipmentPackages");
    assert.equal(input.searchParams.get("orderNumber"),"N-QA");
    return Response.json({totalPages:1,content:[{id:11,sellerId:4001,orderNumber:"N-QA",shipmentPackageStatus:"Shipped",
      cargoProviderName:"Aras",cargoSenderNumber:"TRACK-QA",cargoTrackingNumber:"BARCODE-QA",totalAmount:240,
      lines:[{orderLineId:1,productName:"Kupa",stockCode:"X",quantity:2,price:120,dueAmount:240,vatRate:20,
        totalSellerDiscountPrice:0,totalMallDiscountPrice:0}]}]});
  });
  const detail=await loadOrderDetail("n11",n11,{id:"11",number:"N-QA",currency:"TRY"});
  assert.deepEqual(detail.packages.map(p=>[p.trackingNumber,p.barcode]),[["TRACK-QA","BARCODE-QA"]]);
  assert.equal(detail.totals.total,24000);
});

test("#18: Hepsiburada paket yanıtı dizi olarak geldiğinde takip bilgisi okunur",async t=>{
  const paths:string[]=[];
  t.mock.method(globalThis,"fetch",async (url:string|URL)=>{
    const input=new URL(url);
    paths.push(input.pathname);
    if(input.pathname==="/orders/merchantid/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/ordernumber/HB-9")return Response.json({orderNumber:"HB-9",
      items:[{id:"i1",productName:"Kupa",merchantSku:"KUPA",quantity:1,totalPrice:{amount:100,currency:"TRY"},
        totalHBDiscount:{amount:5,currency:"TRY"},totalMerchantDiscount:{amount:0,currency:"TRY"},status:"Shipped",packageNumber:"PK9"}]});
    assert.equal(input.pathname,"/packages/merchantid/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/packagenumber/PK9");
    return Response.json([{packageNumber:"PK9",status:"Shipped",cargoCompany:"HepsiJet",trackingInfoCode:"HJ-9",trackingInfoUrl:"https://hepsijet.example.com/HJ-9"}]);
  });
  const detail=await loadOrderDetail("hepsiburada",{account:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",key:"test-connector",secret:"test-service-key"},{id:"PK9",number:"HB-9",currency:"TRY"});
  assert.deepEqual(detail.packages.map(p=>[p.carrier,p.trackingNumber,p.trackingUrl]),[["HepsiJet","HJ-9","https://hepsijet.example.com/HJ-9"]]);
  assert.equal(detail.totals.discount,500);
  assert.equal(paths.length,2);
});

test("#18: Shopify adres izni yokken izinli e-posta ve telefonu gösterir",async t=>{
  const mock=shopifyDetailFetch(()=>({data:{order:{email:"ali@example.test",phone:"+905000000000",shippingAddress:null,billingAddress:null}},
    errors:[{message:"Access denied for shippingAddress field.",path:["order","shippingAddress"],extensions:{code:"ACCESS_DENIED"}}]}));
  t.mock.method(globalThis,"fetch",mock.fetch);
  const detail=await loadOrderDetail("shopify",shopifyCredentials,shopifyOrder);
  assert.equal(detail.delivery?.email,"ali@example.test");
  assert.equal(detail.delivery?.phone,"+905000000000");
  assert.deepEqual(detail.delivery?.lines,[]);
  assert.equal(detail.invoice,null);
});
