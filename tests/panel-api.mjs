import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare, Response } from "miniflare";

const root=resolve("dist/server");
const paths=(await readdir(root,{recursive:true})).filter(p=>p.endsWith(".js")&&p!=="index.js"&&!p.startsWith("."));
const panelOwnerEmail="panel-owner@example.test";
const shopFixtures=new Map([["4101",{quantity:8,orders:[]}],["4102",{quantity:7,orders:[]}]]);
const stockWrites=[], stockBatches=new Map();
// #106 inceleme: mağaza stok yazmasını reddeden geçici hata (HTTP durumu; 0 = kapalı).
let stockWriteFailure=0;
// #136: yalnız bir mağazanın stok yazmasını reddeden hata (hesap → HTTP durumu).
const stockWriteFailures=new Map();
const orderDetailRequests=[];
const marketRequests=[];
const serpApiKey="serpapi-test-key";
const ev207={code:"8690000000207",mode:"ok",holds:[],rows:[]};
// #104 inceleme: Shopify sipariş listesi (aktarımda ilk gönderiler) ve canlı sipariş detayı (bütün gönderiler).
const shopifyDetailRequests=[];
const shopMoney=amount=>({shopMoney:{amount:String(amount),currencyCode:"TRY"}});
const shopifyOrder=(id,name,fulfillments)=>({id,name,createdAt:new Date(Date.now()-3_600_000).toISOString(),processedAt:null,
  updatedAt:new Date().toISOString(),cancelledAt:null,test:false,displayFinancialStatus:"PAID",displayFulfillmentStatus:"FULFILLED",
  currentTotalPriceSet:shopMoney(100),currentShippingPriceSet:shopMoney(0),fulfillments,
  lineItems:{nodes:[{id:id+"/line",title:"Kupa",sku:"SH-1",quantity:1,currentQuantity:1,variant:null,originalTotalSet:shopMoney(100),
    priceAfterAllDiscountsBeforeTaxesSet:shopMoney(100),discountAllocations:[]}],pageInfo:{hasNextPage:false,endCursor:null}}});
const shopifyFixture={
  orders:[shopifyOrder("gid://shopify/Order/501","#501",[{id:"gid://shopify/Fulfillment/5011",trackingInfo:[{company:"UPS",number:"1Z5011"}]},
    {id:"gid://shopify/Fulfillment/5012",trackingInfo:[]}]),
    shopifyOrder("gid://shopify/Order/502","#502",[{id:"gid://shopify/Fulfillment/5021",trackingInfo:[]}]),
    // Altı gönderi: aktarım ilk beşini saklar ve fazlasını işaretler.
    shopifyOrder("gid://shopify/Order/503","#503",Array.from({length:6},(_,i)=>({id:"gid://shopify/Fulfillment/503"+i,
      trackingInfo:i<5?[{company:"UPS",number:"1Z503"+i}]:[]})))],
  // Canlı ayrıntı 501 için üçüncü bir gönderi de bilir (aktarım sonrası oluşmuş).
  detail:{"gid://shopify/Order/501":["gid://shopify/Fulfillment/5011","gid://shopify/Fulfillment/5012","gid://shopify/Fulfillment/5013"],
    "gid://shopify/Order/502":["gid://shopify/Fulfillment/5021"]},
};
async function shopifyMock(request){
  const url=new URL(request.url);
  if(url.pathname==="/admin/oauth/access_token")return Response.json({access_token:"shopify-test-token"});
  const {query,variables}=await request.json();
  if(query.startsWith("query Orders"))return Response.json({data:{orders:{nodes:shopifyFixture.orders,pageInfo:{hasNextPage:false,endCursor:null}}}});
  if(query.startsWith("query Products"))return Response.json({data:{shop:{currencyCode:"TRY"},productVariants:{nodes:[],pageInfo:{hasNextPage:false,endCursor:null}}}});
  if(query.startsWith("query OrderDetail(")){
    shopifyDetailRequests.push(variables.id);
    const ids=shopifyFixture.detail[variables.id];
    if(!ids)return Response.json({data:{order:null}});
    return Response.json({data:{order:{id:variables.id,name:"#x",cancelledAt:null,lineItems:{nodes:[],pageInfo:{hasNextPage:false,endCursor:null}},
      fulfillments:ids.map(id=>({id,status:"SUCCESS",displayStatus:"FULFILLED",trackingInfo:[],fulfillmentLineItems:{nodes:[],pageInfo:{hasNextPage:false}},events:{nodes:[]}})),
      refunds:[]}}});
  }
  if(query.startsWith("query OrderContact"))return Response.json({data:{order:null}});
  return new Response("unexpected shopify query",{status:502});
}
const mf = new Miniflare({
  modules:["index.js",...paths].map(file=>({type:"ESModule",path:resolve(root,file)})),
  modulesRoot:root,
  compatibilityDate: "2026-05-15",
  compatibilityFlags: ["nodejs_compat"],
  bindings: {PANEL_OWNER_EMAIL:panelOwnerEmail,PANEL_OWNER_ACCOUNT_ID:"qa-panel-owner",PANEL_STOCK_JOB_TOKEN:"test-stock-job",CHANNEL_VAULT_KEY:Buffer.alloc(32,7).toString("base64"),SERPAPI_API_KEY:serpApiKey,
    // #112 inceleme: yalnız testte; isteği okumadan sonra bekleterek eşzamanlı sıralamayı zorlar (üretimde bağlama yok).
    PANEL_TEST_HOOKS:"1"},
  outboundService: async request=>{
    if(new URL(request.url).hostname==="serpapi.com"){
      const url=new URL(request.url), q=url.searchParams.get("q");
      marketRequests.push(Object.fromEntries(url.searchParams));
      if(q==="kota")return Response.json({error:"Your account has run out of searches."},{status:429});
      if(q==="kesinti")return new Response("Internal Server Error",{status:500});
      if(q==="bos sonuc")return Response.json({search_metadata:{status:"Success"},error:"Google hasn't returned any results for this query."});
      // #98 Satış fiyatları: kartın barkoduyla ürün yenilemesi; mod ve bekletme testten değiştirilir.
      if(q===ev207.code){
        if(ev207.mode==="quota")return Response.json({error:"Your account has run out of searches."},{status:429});
        // Satırlar istek geldiği anda alınır; bekletilen yanıt sonradan değişen satırları görmez.
        const rows=ev207.rows.map((r,i)=>({position:i+1,title:"Taş seramik kupa EV-207",product_id:"k"+i,extensions:["Barkod "+ev207.code],
          link:"https://magaza"+(i+1)+".example/ev-207",...r}));
        const hold=ev207.holds.shift();
        if(hold)await hold;
        return Response.json({search_metadata:{status:"Success"},shopping_results:rows});
      }
      if(q?.startsWith("Arçelik TKM 3341")){
        const row=(position,source,price,shown,title,delivery)=>({position,title,product_id:"t"+position,source,price:shown,extracted_price:price,delivery});
        return Response.json({search_metadata:{status:"Success",processed_at:"2026-12-02 04:30:00 UTC"},shopping_results:[
          row(1,"Trendyol",1197,"₺1.197,00","Arçelik TKM 3341 Cezve Yedek Parça","Ücretsiz kargo"),
          row(2,"Arçelik",2999,"₺2.999,00","Arçelik TKM 3341 Telve X Siyah Türk Kahve Makinesi","Kargo 90 TL"),
          row(3,"Hepsiburada",1999,"₺1.999,00","Arçelik TKM 3341 2'li Yedek Cezve","Ücretsiz kargo"),
          row(4,"n11.com",3100,"₺3.100,00","Arçelik TKM 3341 Cezve Dahil Türk Kahve Makinesi",undefined)]});
      }
      const item=(position,source,price,delivery)=>({position,title:"Apple iPhone 15 128GB Siyah",product_id:"p"+position,source,
        price:"₺"+price,extracted_price:price,delivery,product_link:"https://www.google.com.tr/shopping/product/p"+position});
      return Response.json({search_metadata:{status:"Success",processed_at:"2026-12-02 04:30:00 UTC"},shopping_results:[
        item(1,"Trendyol",1000,"+₺90,00 kargo"),item(2,"Hepsiburada",1050,"Ücretsiz kargo"),item(3,"n11.com",980,undefined)]});
    }
    const url=new URL(request.url);
    if(url.hostname==="ff-shop.myshopify.com")return shopifyMock(request);
    const account=url.pathname.match(/\/sellers\/(\d+)\//)?.[1];
    const shop=shopFixtures.get(account);
    if(url.hostname!=="apigw.trendyol.com"||!shop)return new Response("unexpected test request",{status:502});
    if(url.pathname.endsWith("/orders/stream"))return Response.json({content:shop.orders,hasMore:false});
    if(url.pathname.endsWith("/products/approved"))return Response.json({totalPages:1,content:[{
      title:"Ortak ürün",variants:[{variantId:"shared-listing",barcode:"qa-barcode",stockCode:"SHARED-QA",stock:{quantity:shop.quantity},price:{salePrice:100}},
        // #136: fiziki kartı olmayan SKU (bağsız ilan); eşitleme ona yazmaz.
        ...(shop.unlinked===undefined?[]:[{variantId:"unlinked-listing",barcode:"qa-unlinked",stockCode:"UNLINKED-QA",stock:{quantity:shop.unlinked},price:{salePrice:100}}])],
    }]});
    if(url.pathname.endsWith("/products/price-and-inventory")&&request.method==="POST"){
      if(stockWriteFailure||stockWriteFailures.get(account))return new Response("stock write refused",{status:stockWriteFailure||stockWriteFailures.get(account)});
      assert.equal(request.headers.get("storeFrontCode"),"TR");
      const {items}=await request.json();
      assert.deepEqual(items,[{barcode:"qa-barcode",quantity:items[0].quantity}]);
      const id="batch-"+stockWrites.length;
      stockWrites.push({account,quantity:items[0].quantity});
      stockBatches.set(id,{account,quantity:items[0].quantity,checks:0});
      return Response.json({batchRequestId:id});
    }
    const batch=stockBatches.get(url.pathname.split("/").at(-1));
    if(url.pathname.includes("/products/batch-requests/")&&batch?.account===account){
      if(++batch.checks===1)return Response.json({status:"IN_PROGRESS",items:[{status:"WAITING"}]});
      shop.quantity=batch.quantity;
      return Response.json({status:"COMPLETED",items:[{status:"SUCCESS",failureReasons:[]}]});
    }
    if(url.pathname.endsWith("/claims"))return Response.json({content:[],totalPages:1});
    if(url.pathname.endsWith("/v2/orders")){
      const number=url.searchParams.get("orderNumber");
      orderDetailRequests.push({account,number});
      return Response.json({content:[...shop.orders,...(shop.detailOnly??[])].filter(row=>row.orderNumber===number)});
    }
    return new Response("unexpected test path",{status:502});
  },
  d1Databases: ["DB"],
  // #104: fatura PDF'leri için özel R2 bağlantısı (yerel, bellek içi).
  r2Buckets: ["BUCKET"],
  cf: false,
});
try {
  const db = await mf.getD1Database("DB");
  const legacyStoreRevision=crypto.randomUUID(),legacyAnalysisId=crypto.randomUUID();
  for (const name of (await readdir("drizzle")).filter(name => name.endsWith(".sql")).sort()) {
    if(name.startsWith("0004_")){
      await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)")
        .bind("legacy","shopify","example.myshopify.com","opaque-fixture",JSON.stringify({orders:[],products:[],partial:false}),1,legacyStoreRevision).run();
      await db.prepare("INSERT INTO product_analyses (owner,id,revision,sku,name,channel,currency,sale_minor,purchase_minor,shipping_minor,extra_minor,commission_bp,units) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind("legacy",legacyAnalysisId,crypto.randomUUID(),"X","Ürün","shopify","TRY",1000,100,0,0,0,2).run();
    }
    const commands = (await readFile("drizzle/" + name,"utf8")).split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean);
    await db.batch(commands.map(sql=>db.prepare(sql)));
  }
  const origin="http://localhost:43899";
  const api=async (user, payload, requestOrigin=origin, route="profits") => {
    const headers = typeof user==="string"
      ? {"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"}
      : {...user};
    if (payload) Object.assign(headers, {Origin:requestOrigin,"Content-Type":"application/json"});
    const res = await mf.dispatchFetch(origin+"/api/"+route,{method:payload?"POST":"GET",headers,body:payload&&JSON.stringify(payload)});
    const result = await res.json();
    return {status:res.status,result};
  };
  assert.equal((await api(null)).status,401);
  assert.deepEqual((await api("alpha")).result,{records:[]});
  const id=crypto.randomUUID();
  const entry={sku:"QA",name:"QA",channel:"manual",currency:"TRY",sale:100000,purchase:60000,shipping:6000,extra:4000,commissionBp:1000,units:10};
  const create={action:"save",id,revision:null,entry};
  assert.equal((await api("alpha",create,"http://wrong.example")).status,403);
  assert.equal((await api("alpha",{...create,entry:{...entry,units:-1}})).status,400);
  const saved=await api("alpha",create);
  assert.equal(saved.status,200,JSON.stringify(saved.result));
  const first=saved.result.record;
  assert.equal(first.id,id);
  assert.equal(first.owner,undefined);
  assert.equal((await api("alpha",create)).result.record.revision,first.revision);
  assert.equal((await api("alpha",{...create,id:crypto.randomUUID()})).status,409);
  const update={...create,revision:first.revision,entry:{...entry,units:12}};
  const changed=await api("alpha",update);
  assert.equal(changed.result.record.units,12);
  assert.equal((await api("alpha",{...update,entry:{...entry,units:99}})).status,409);
  assert.equal((await api("beta",update)).status,409);
  assert.deepEqual((await api("beta")).result,{records:[]});
  assert.equal((await api("alpha")).result.records[0].units,12);
  const removed=await api("alpha",{action:"remove",id,revision:changed.result.record.revision});
  assert.equal(removed.result.removed,id);
  assert.deepEqual((await api("alpha")).result,{records:[]});
  const catalog={...entry,channel:"trendyol",currency:"EUR",sku:"CAT-1",sale:34900};
  const catalogReply=await api("alpha",{...create,id:crypto.randomUUID(),entry:catalog});
  assert.equal(catalogReply.status,200);
  assert.equal((await api("alpha")).result.records[0].sale,34900);

  const report=(user,payload,requestOrigin)=>api(user,payload,requestOrigin,"management");
  const at=Date.parse("2026-11-25T11:00:00+03:00");
  const snapshot={partial:false,products:[{sku:"EV-207",currency:"TRY"}],orders:[{id:"pkg-1042",currency:"TRY",lines:[{id:"line-1"}]}]};
  await db.prepare("INSERT INTO channels (owner, channel, label, secret, snapshot, synced_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind("alpha","trendyol","1234","unused-in-this-test",JSON.stringify(snapshot),at,crypto.randomUUID()).run();
  const cost={action:"save",kind:"cost",account:"1234",channel:"trendyol",currency:"TRY",key:"EV-207",effective:Date.parse("2026-11-24T00:00:00+03:00"),amount:18000};
  assert.equal((await report(null)).status,401);
  assert.deepEqual((await report("alpha")).result,{entries:[]});
  assert.equal((await report("beta",cost)).status,404);
  assert.equal((await report("alpha",cost,"http://wrong.example")).status,403);
  assert.equal((await report("alpha",{...cost,effective:at})).status,422);
  const dated=await report("alpha",cost);
  assert.equal(dated.status,200,JSON.stringify(dated.result));
  assert.equal(dated.result.entry.owner,undefined);
  assert.equal((await report("alpha",cost)).status,409);
  const updatedCost={...cost,revision:dated.result.entry.revision,amount:19000};
  assert.equal((await report("alpha",updatedCost)).status,200);
  assert.equal((await report("alpha",updatedCost)).status,409);
  const lineFreight={...cost,kind:"freight-line",key:JSON.stringify(["pkg-1042","line-1"]),effective:0,amount:0};
  const oldLineFreight=(await report("alpha",lineFreight)).result.entry;
  assert.equal(oldLineFreight.amount,0);
  assert.equal((await report("alpha",{...lineFreight,key:"nonexistent"})).status,422);
  assert.deepEqual((await report("beta")).result,{entries:[]});
  assert.equal((await report("alpha")).result.entries.length,2);
  const commissions=(user,payload,requestOrigin)=>api(user,payload,requestOrigin,"commissions");
  const baseRule={action:"save",channel:"trendyol",account:"1234",categoryId:"cat",categoryName:"Mutfak",currency:"TRY",
    from:Date.parse("2026-11-20T00:00:00+03:00"),until:null,minimum:100000,maximum:null,basis:"net",rateBp:1200,includedVatBp:0,note:""};
  assert.equal((await commissions(null)).status,401);
  assert.equal((await commissions("alpha",baseRule,"http://wrong.example")).status,403);
  assert.equal((await commissions("beta",baseRule)).status,404);
  const concurrent=await Promise.all([commissions("alpha",baseRule),commissions("alpha",baseRule)]);
  assert.deepEqual(concurrent.map(c=>c.status).sort(),[201,409],JSON.stringify(concurrent));
  assert.equal((await commissions("alpha",{...baseRule,minimum:0,maximum:100000,rateBp:1500})).status,201);
  assert.equal((await commissions("alpha",{...baseRule,minimum:0,maximum:50000,basis:"gross"})).status,409);
  assert.equal((await commissions("alpha",{...baseRule,currency:"EUR",rateBp:0})).status,201);
  const settings=(await commissions("alpha")).result;
  assert.equal(settings.rules.length,3);
  assert.equal(settings.rules[0].owner,undefined);
  assert.deepEqual((await commissions("beta")).result,{rules:[],mappings:[]});
  const commissionProduct={id:"p-1",sku:"EV-207",name:"QA kupa",currency:"TRY",channel:"trendyol",price:1000,quantity:1};
  const commissionLine={id:"line-1",sku:"EV-207",name:"QA kupa",variant:"p-1",ordered:1,units:1,sales:100000,shippedValue:100000};
  const commissionOrder={id:"pkg-1042",number:"QA",at,currency:"TRY",channel:"trendyol",status:"delivered",lines:[commissionLine]};
  const setOrder=order=>db.prepare("UPDATE channels SET snapshot=? WHERE owner=?")
    .bind(JSON.stringify({orders:[order],products:[commissionProduct],partial:false}),"alpha").run();
  await setOrder(commissionOrder);
  const runReport=async()=>{
    const reply=await commissions("alpha",{action:"report"});
    assert.equal(reply.status,200,JSON.stringify(reply.result));
    assert.equal(reply.result.results.length,1);
    return reply.result.results[0];
  };
  assert.equal((await runReport()).amount,null);
  assert.equal((await commissions("alpha",{action:"map",channel:"trendyol",account:"1234",productId:"p-1",categoryId:"cat",categoryName:"Mutfak"})).status,200);
  // Genel Bakış kokpiti (#46): salt okunur GET; kural seçilir ama commission_facts'e yazılmaz, oturum sahibine sınırlı.
  const facts=async owner=>(await db.prepare("SELECT count(*) AS count FROM commission_facts WHERE owner=?").bind(owner).first()).count;
  const cockpit=user=>api(user,undefined,origin,"management?view=cockpit");
  assert.equal((await cockpit(null)).status,401);
  assert.equal(await facts("alpha"),0);
  const readOnly=await cockpit("alpha");
  assert.equal(readOnly.status,200,JSON.stringify(readOnly.result));
  assert.equal(readOnly.result.entries.length,2);
  assert.equal(readOnly.result.entries[0].owner,undefined);
  assert.deepEqual(readOnly.result.commissions.map(c=>[c.source,c.amount]),[["rule",12000]]);
  assert.equal(typeof readOnly.result.revisions[JSON.stringify(["trendyol","1234"])],"string");
  assert.equal(await facts("alpha"),0,"kokpit okuması komisyon kuralını sabitlemez");
  assert.deepEqual((await cockpit("beta")).result,{entries:[],commissions:[],revisions:{}});
  const match=await runReport();
  assert.equal(await facts("alpha"),1,"Yönetim Raporu komisyon raporu kuralı sabitlemeye devam eder");
  // PR #47 4800304381: komisyon raporu ve kokpit, hesapladıkları mağaza aktarımını aynı revizyonla bildirir; yalnız sahibin mağazaları.
  const reportRevisions=(await commissions("alpha",{action:"report"})).result.revisions;
  const storeRevision=(await db.prepare("SELECT revision FROM channels WHERE owner=? AND label=?").bind("alpha","1234").first()).revision;
  assert.deepEqual(reportRevisions,{[JSON.stringify(["trendyol","1234"])]:storeRevision});
  assert.deepEqual((await cockpit("alpha")).result.revisions,reportRevisions);
  assert.deepEqual((await commissions("beta",{action:"report"})).result,{results:[],revisions:{}});
  const pinnedCockpit=(await cockpit("alpha")).result.commissions[0];
  assert.deepEqual([pinnedCockpit.source,pinnedCockpit.amount,pinnedCockpit.rule.id],["rule",12000,match.rule.id]);
  assert.equal(match.source,"rule");
  assert.equal(match.amount,12000);
  assert.equal((await runReport()).rule.id,match.rule.id);
  const cutoff=Date.parse("2026-11-25T00:00:00+03:00");
  const close={action:"close",id:match.rule.id,revision:match.rule.revision,until:cutoff};
  assert.equal((await commissions("beta",close)).status,409);
  assert.equal((await commissions("alpha",close)).status,200);
  assert.equal((await commissions("alpha",close)).status,409);
  assert.equal((await commissions("alpha",{...baseRule,from:cutoff,rateBp:800})).status,201);
  assert.equal((await runReport()).amount,12000);
  const verify={action:"verify",key:match.key,snapshot:match.snapshot,revision:null,amount:10000,reference:"QA-01"};
  assert.equal((await commissions("beta",verify)).status,404);
  assert.equal((await commissions("alpha",verify)).status,200);
  assert.equal((await commissions("alpha",verify)).status,409);
  const verified=await runReport();
  assert.equal(verified.amount,10000);
  assert.equal(verified.source,"verified");
  const netRequest={action:"order-profits"};
  const netKey=JSON.stringify(["trendyol","1234","TRY","pkg-1042"]);
  assert.equal((await report(null,netRequest)).status,401);
  assert.equal((await report("alpha",netRequest,"http://wrong.example")).status,403);
  assert.deepEqual((await report("beta",netRequest)).result.profits,{});
  const net=(await report("alpha",netRequest)).result;
  assert.deepEqual(net.profits[netKey],{amount:71000,source:"net"});
  assert.equal(typeof net.revisions[JSON.stringify(["trendyol","1234"])],"string");
  const chargedFreight=await report("alpha",{...lineFreight,revision:oldLineFreight.revision,amount:5500});
  assert.equal(chargedFreight.status,200);
  await setOrder({...commissionOrder,status:"cancelled"});
  assert.deepEqual((await report("alpha",netRequest)).result.profits[netKey],{amount:0,source:"cancelled"});
  await setOrder({...commissionOrder,status:"returned",lines:[{...commissionLine,units:0,sales:0}]});
  const returned=await runReport();
  assert.equal(returned.amount,null);
  assert.deepEqual((await report("alpha",netRequest)).result.profits[netKey],{amount:-5500,source:"returned"});
  assert.equal(returned.rule.id,match.rule.id);
  assert.equal((await commissions("alpha",{...verify,revision:verified.revision})).status,409);
  assert.equal((await commissions("alpha",{...verify,revision:verified.revision,snapshot:returned.snapshot,amount:0})).status,200);
  assert.equal((await runReport()).amount,0);
  assert.equal((await db.prepare("SELECT count(*) AS count FROM commission_facts WHERE owner=?").bind("alpha").first()).count,1);
  const links=(user,payload)=>api(user,payload,origin,"channels");
  const previous=(await links("legacy")).result.channels[0];
  assert.equal(previous.revision,legacyStoreRevision);
  assert.equal(previous.label,"example.myshopify.com");
  assert.equal(previous.secret,undefined);
  const legacyAnalysis=(await api("legacy")).result.records[0];
  assert.equal(legacyAnalysis.id,legacyAnalysisId);
  assert.equal(legacyAnalysis.account,undefined);
  assert.equal(legacyAnalysis.purchase,100);

  const otherRevision=crypto.randomUUID();
  await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)")
    .bind("alpha","trendyol","5678","opaque-fixture",JSON.stringify({orders:[commissionOrder],products:[commissionProduct],partial:false}),at,otherRevision).run();
  const stores=(await links("alpha")).result.channels;
  assert.deepEqual(stores.map(c=>[c.label,c.orders[0].account,c.products[0].account]),[["1234","1234","1234"],["5678","5678","5678"]]);
  assert.deepEqual((await links("beta")).result.channels,[]);
  const otherCost={...cost,account:"5678",amount:22000};
  assert.equal((await report("alpha",otherCost)).status,200);
  assert.equal((await commissions("alpha",{...baseRule,account:"5678"})).status,201);

  for(const account of ["1234","5678"]){
    const reply=await api("alpha",{...create,id:crypto.randomUUID(),entry:{...catalog,sku:"EV-207",account,currency:"TRY"}});
    assert.equal(reply.status,200,JSON.stringify(reply.result));
    assert.equal(reply.result.record.account,account);
  }
  const unauthorized=await api("beta",{...create,id:crypto.randomUUID(),entry:{...catalog,account:"5678"}});
  assert.equal(unauthorized.status,422);
  const unlink={action:"disconnect",channel:"trendyol",account:"5678",revision:otherRevision};
  assert.equal((await links("beta",unlink)).status,409);
  assert.equal((await links("alpha",{...unlink,account:"1234"})).status,409);
  const disconnected=await links("alpha",unlink);
  assert.equal(disconnected.status,200);
  assert.deepEqual(disconnected.result.channels.map(c=>c.label),["1234"]);
  const direct=(user,payload,requestOrigin)=>api(user,payload,requestOrigin,"direct-sales");
  const date=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
  const physical={channel:"manual",account:"İşletme stoğu"};
  const add={action:"add-product",id:crypto.randomUUID(),sku:"EL-1",name:"Elden satış ürünü",barcode:"123456",quantity:7,price:12000,totalCost:"35000"};
  const ownerEmailOnly={"oai-authenticated-user-email":panelOwnerEmail.toUpperCase()};
  const ownerWithSiteId={...ownerEmailOnly,"oai-authenticated-user-id":"qa-site-subject"};
  assert.equal((await direct({"oai-authenticated-user-email":"other@example.test"},add)).status,401);
  assert.equal((await direct(ownerEmailOnly,add)).status,200);
  assert.equal((await direct(ownerWithSiteId)).result.panel.products[0].id,add.id);
  assert.deepEqual((await direct("beta")).result.panel.products,[]);

  const addSecond={...add,id:crypto.randomUUID(),sku:"EL-2",name:"İkinci ürün",quantity:1};
  const line={productId:add.id,units:2,price:12000,vatBp:2000,unitCost:5000};
  const sale={action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date,lines:[line]};
  assert.equal((await direct(null,sale)).status,401);
  assert.equal((await direct("alpha",sale,"http://wrong.example")).status,403);
  assert.equal((await direct("alpha",add)).status,200);
  assert.equal((await direct("alpha",addSecond)).status,200);
  assert.equal((await direct("alpha",{...add,id:crypto.randomUUID()})).status,409);
  assert.equal((await direct("beta",sale)).status,422);
  assert.equal((await direct("alpha",{...sale,lines:[line,line]})).status,400);
  assert.equal((await direct("alpha",{...sale,lines:[line,{...line,productId:addSecond.id}]})).status,409);
  assert.equal((await direct("alpha")).result.panel.products.find(p=>p.id===add.id).quantity,7);
  assert.equal((await direct("alpha")).result.panel.orders.length,0);
  const firstSale=await direct("alpha",sale);
  assert.equal(firstSale.status,200,JSON.stringify(firstSale.result));
  assert.equal(firstSale.result.saleId,sale.id);
  const directOrder=firstSale.result.panel.orders[0];
  assert.equal(directOrder.channel,"manual");
  assert.deepEqual(directOrder.stockSource,physical);
  assert.equal(directOrder.amount,240);
  assert.equal(directOrder.lines[0].sales,20000);
  // #112: satış maliyeti sunucuda stoktan ayrılır; formdaki birim maliyet yok sayılır (2 × 50,00 = 100,00 TL tahsis).
  assert.equal(directOrder.lines[0].unitCost,null);
  assert.equal(firstSale.result.panel.stock.allocations.find(a=>a.ref===sale.id).cost,"10000");
  assert.equal((await direct("alpha",sale)).result.panel.orders.length,1);
  assert.equal((await direct("alpha",{...sale,lines:[{...line,units:3}]})).status,409);
  const sales=await Promise.all(Array.from({length:2},()=>direct("alpha",{...sale,id:crypto.randomUUID(),lines:[{...line,units:3}]})));
  assert.deepEqual(sales.map(result=>result.status).sort(),[200,409],JSON.stringify(sales));
  assert.equal((await direct("alpha",{...sale,id:crypto.randomUUID(),lines:[{...line,units:3}]})).status,409);
  const local=(await direct("alpha")).result.panel.products.find(p=>p.id===add.id);
  assert.equal(local.quantity,2);
  const replenish={action:"add-stock",id:add.id,revision:local.stock.revision,requestId:crypto.randomUUID(),units:2,totalCost:"10000"};
  assert.equal((await direct("alpha",replenish)).status,200);
  assert.equal((await direct("alpha",replenish)).status,200,"aynı istek kimliği tek giriş yazar");
  const staleReceipt=await direct("alpha",{...replenish,requestId:crypto.randomUUID()});
  assert.equal(staleReceipt.status,409,"eski önizleme");
  assert.deepEqual([staleReceipt.result.current.units,staleReceipt.result.current.value],[4,"20000"],"409 güncel önizlemeyi döner");
  assert.equal((await direct("alpha")).result.panel.products.find(p=>p.id===add.id).quantity,4);
  const multi={...sale,id:crypto.randomUUID(),lines:[line,{...line,productId:addSecond.id,units:1,price:3000,vatBp:null}]};
  assert.equal((await direct("alpha",multi)).result.panel.orders.find(o=>o.id===multi.id).amount,270);
  // #136: yeni satışın stok kaynağı yalnız fiziki envanterdir; mağaza ilanı kaynaklı yeni satış kaydedilmez ve stok düşmez.
  const fromStore={...sale,id:crypto.randomUUID(),source:{channel:"trendyol",account:"1234"},
    lines:[{...line,productId:commissionProduct.id,units:1}]};
  const countForShop={...add,id:crypto.randomUUID(),sku:commissionProduct.sku,quantity:6};
  assert.equal((await direct("alpha",countForShop)).status,200);
  const storeRefused=await direct("alpha",fromStore);
  assert.equal(storeRefused.status,422,JSON.stringify(storeRefused.result));
  assert.match(storeRefused.result.error,/fiziki envanter/);
  assert.equal((await direct("beta",fromStore)).status,422);
  const refusedPanel=(await direct("alpha")).result.panel;
  assert.equal(refusedPanel.products.find(p=>p.id===countForShop.id).quantity,6,"reddedilen satış stok düşmez");
  assert.equal(refusedPanel.orders.some(o=>o.id===fromStore.id),false,"satış kaydı yok");
  // Ürün fiziki katalogdan (kart kimliği) seçilir; mağaza ilanı kimliği fiziki kaynakta geçersizdir.
  assert.equal((await direct("alpha",{...fromStore,source:physical})).status,422);
  assert.deepEqual((await direct("beta")).result.panel,{products:[],orders:[],deductions:{},storeStock:{},
    stock:{allocations:[],loss:{total:"0",pending:0,count:0},cutovers:{}}});

  // #112 (eski #26 yerine): ortalama alış maliyeti stok defterinden türer; değer mutabakatı belgeyle, oturum sahibinin kaydında
  // ve aynı stok revizyonunda yazılır. Adet, sayım zamanı ve kayıtlı satış tahsisleri değişmez.
  const costUser="cost-qa";
  const fiz={action:"add-product",id:crypto.randomUUID(),sku:"FIZ-01",name:"Fiziki ürün",barcode:"",quantity:10,price:90000,totalCost:"600000"};
  assert.equal((await direct(costUser,{...fiz,id:crypto.randomUUID(),sku:"FIZ-00",totalCost:null})).status,422,"stoklu kartta boş toplam maliyet");
  assert.equal((await direct(costUser,{...fiz,totalCost:"-1"})).status,400);
  assert.equal((await direct(costUser,{...fiz,quantity:2.5})).status,400,"kesirli adet");
  assert.equal((await direct(costUser,fiz)).status,200);
  const fizProduct=()=>direct(costUser).then(r=>r.result.panel.products.find(p=>p.id===fiz.id));
  const before=await fizProduct();
  assert.deepEqual([before.quantity,before.unitCost,before.stock.value,before.countedAt!==null],[10,60000,"600000",true]);
  const fizSale={action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date,
    lines:[{productId:fiz.id,units:1,price:90000,vatBp:2000,unitCost:1}]};
  assert.equal((await direct(costUser,fizSale)).status,200);
  const sold=await fizProduct();
  assert.equal(sold.quantity,9);
  const revalue={action:"revalue-stock",id:fiz.id,revision:sold.stock.revision,value:"562725",note:"Fatura 2026/45"};
  assert.equal((await direct(null,revalue)).status,401);
  assert.equal((await direct(costUser,revalue,"http://wrong.example")).status,403);
  assert.equal((await direct("beta",revalue)).status,404,"başka kullanıcının kaydı");
  assert.equal((await direct(costUser,{...revalue,value:"-1"})).status,400);
  assert.equal((await direct(costUser,{...revalue,value:"625.25"})).status,400,"kuruş metni");
  assert.equal((await direct(costUser,{...revalue,note:""})).status,400,"belge zorunlu");
  assert.equal((await fizProduct()).stock.value,"540000","reddedilen istekler değer yazmaz");
  const costed=await direct(costUser,revalue);
  assert.equal(costed.status,200,JSON.stringify(costed.result));
  const after=await fizProduct();
  assert.deepEqual([after.unitCost,after.stock.value,after.quantity,after.countedAt,after.revision],[62525,"562725",9,sold.countedAt,sold.revision],"adet, sayım ve kart revizyonu değişmez");
  assert.equal((await direct(costUser,revalue)).status,409,"eski stok revizyonu");
  const fizPanel=(await direct(costUser)).result.panel;
  assert.equal(fizPanel.orders.find(o=>o.id===fizSale.id).lines[0].unitCost,null);
  assert.equal(fizPanel.stock.allocations.find(a=>a.ref===fizSale.id).cost,"60000","kayıtlı satış maliyeti değişmez");
  assert.equal((await direct(costUser,{...revalue,revision:after.stock.revision,value:"0"})).status,200);
  assert.equal((await fizProduct()).unitCost,0,"açıkça kaydedilen 0,00 TL");
  // #56: güncel tedarik fiyatı (yerine koyma maliyeti) revizyonlu; kayıtlı maliyet, adet ve satışlar değişmez.
  const plain=await fizProduct();
  assert.deepEqual([plain.replacementCost,plain.replacementAt],[null,null]);
  const setReplacement={action:"set-replacement",id:fiz.id,revision:plain.revision,replacementCost:70000};
  assert.equal((await direct(null,setReplacement)).status,401);
  assert.equal((await direct(costUser,setReplacement,"http://wrong.example")).status,403);
  assert.equal((await direct("beta",setReplacement)).status,409,"başka kullanıcının kaydı");
  assert.equal((await direct(costUser,{...setReplacement,replacementCost:700.5})).status,400);
  assert.equal((await fizProduct()).replacementCost,null,"reddedilen istekler değer yazmaz");
  const replaced=await direct(costUser,setReplacement);
  assert.equal(replaced.status,200,JSON.stringify(replaced.result));
  const withReplacement=await fizProduct();
  assert.deepEqual([withReplacement.replacementCost,withReplacement.unitCost,withReplacement.quantity],[70000,0,9]);
  // #86 inceleme 7580735789: yanıt, bu yazmanın UPDATE … RETURNING revizyonunu ayrı alanda taşır.
  assert.ok(typeof replaced.result.revision==="string"&&replaced.result.revision!==plain.revision,"yeni revizyon döner");
  assert.equal(replaced.result.revision,withReplacement.revision,"dönen revizyon kaydın revizyonu");
  assert.ok(Math.abs(withReplacement.replacementAt-Date.now())<60_000,"giriş zamanı kaydedilir");
  assert.equal((await direct(costUser,setReplacement)).status,409,"eski revizyon");
  assert.equal((await direct(costUser,{...setReplacement,revision:withReplacement.revision,replacementCost:null})).status,200);
  assert.deepEqual([(await fizProduct()).replacementCost,(await fizProduct()).replacementAt],[null,null],"temizleme");
  // #71: tedarik süresi revizyonlu (1–180 gün); adet, maliyet ve tedarik fiyatı değişmez; başka kullanıcı yazamaz.
  const beforeLead=await fizProduct();
  assert.equal(beforeLead.leadDays,null);
  const setLead={action:"set-lead-time",id:fiz.id,revision:beforeLead.revision,leadDays:10};
  assert.equal((await direct(null,setLead)).status,401);
  assert.equal((await direct(costUser,setLead,"http://wrong.example")).status,403);
  assert.equal((await direct("beta",setLead)).status,409,"başka kullanıcının kaydı");
  for(const leadDays of [0,181,2.5])assert.equal((await direct(costUser,{...setLead,leadDays})).status,400,"tedarik süresi "+leadDays);
  assert.equal((await fizProduct()).leadDays,null,"reddedilen istekler değer yazmaz");
  const leadSaved=await direct(costUser,setLead);
  assert.equal(leadSaved.status,200);
  const withLead=await fizProduct();
  assert.deepEqual([withLead.leadDays,withLead.unitCost,withLead.quantity,withLead.replacementCost],[10,0,9,null]);
  assert.equal(leadSaved.result.revision,withLead.revision,"tedarik süresi yazmasının revizyonu döner");
  assert.equal((await direct(costUser,setLead)).status,409,"eski revizyon");
  assert.equal((await direct(costUser,{...setLead,revision:withLead.revision,leadDays:null})).status,200);
  assert.equal((await fizProduct()).leadDays,null,"temizleme");

  const stockUser="inventory-qa";
  async function connectShop(account){
    const response=await links(stockUser,{action:"connect",channel:"trendyol",values:{account,key:"fixture-key",secret:"fixture-secret"}});
    assert.equal(response.status,200,JSON.stringify(response.result));
    return response.result;
  }
  async function refreshShop(account){
    const store=(await links(stockUser)).result.channels.find(shop=>shop.label===account);
    const response=await links(stockUser,{action:"sync",channel:"trendyol",account,revision:store.revision});
    assert.equal(response.status,200,JSON.stringify(response.result));
    return response.result.panel;
  }
  function orderPackage(id,number,created){
    return {shipmentPackageId:id,orderNumber:number,orderDate:created+3*3600000,currencyCode:"TRY",
      shipmentPackageStatus:"Created",lines:[{lineId:"1",stockCode:"SHARED-QA",quantity:1,lineUnitPrice:100,vatRate:20}]};
  }
  const oldOrder=orderPackage("old","old-sale",Date.now()-86_400_000);
  shopFixtures.get("4102").orders=[oldOrder];
  await connectShop("4101");
  await connectShop("4102");
  const shared={...add,id:crypto.randomUUID(),sku:"SHARED-QA",quantity:10};
  const counted=await direct(stockUser,shared);
  assert.equal(counted.status,200,JSON.stringify(counted.result));
  const shopQuantity=(panel,account)=>panel.storeStock[JSON.stringify(["trendyol",account,"shared-listing"])].quantity;
  assert.deepEqual(["4101","4102"].map(account=>shopQuantity(counted.result.panel,account)),[10,10]);
  assert.equal((await refreshShop("4102")).products[0].quantity,10);

  const currentOrder=orderPackage("current","current-sale",Date.now());
  shopFixtures.set("4102",{quantity:6,orders:[oldOrder,currentOrder]});
  const imported=await refreshShop("4102");
  assert.equal(imported.products[0].quantity,9);
  assert.equal(shopQuantity(imported,"4102"),9);
  assert.equal((await refreshShop("4102")).products[0].quantity,9);
  shopFixtures.get("4102").orders=[{...currentOrder,shipmentPackageId:"replacement",originPackageIds:["current"]}];
  assert.equal((await refreshShop("4102")).products[0].quantity,9);

  const shopSale={...sale,id:crypto.randomUUID(),lines:[{...line,productId:shared.id,units:2}]};
  const afterShopSale=await direct(stockUser,shopSale);
  assert.equal(afterShopSale.status,200,JSON.stringify(afterShopSale.result));
  assert.equal(afterShopSale.result.panel.products[0].quantity,7);
  assert.deepEqual(["4101","4102"].map(account=>shopQuantity(afterShopSale.result.panel,account)),[7,7]);
  const physicalSale={...sale,id:crypto.randomUUID(),lines:[{...line,productId:shared.id,units:1}]};
  const afterPhysicalSale=(await direct(stockUser,physicalSale)).result.panel;
  assert.equal(afterPhysicalSale.products[0].quantity,6);
  assert.deepEqual(["4101","4102"].map(account=>shopQuantity(afterPhysicalSale,account)),[6,6]);
  const recount={action:"count-stock",id:shared.id,revision:afterPhysicalSale.products[0].stock.revision,balance:6,quantity:12};
  assert.equal((await direct(stockUser,{...recount,balance:7})).status,409);
  assert.equal((await direct(stockUser,recount)).result.panel.products[0].quantity,12);
  assert.equal((await refreshShop("4102")).products[0].quantity,12);
  const simultaneous=await Promise.all([
    direct(stockUser,{...physicalSale,id:crypto.randomUUID(),lines:[{...physicalSale.lines[0],units:10}]}),
    direct(stockUser,{...shopSale,id:crypto.randomUUID(),lines:[{...shopSale.lines[0],units:3}]}),
  ]);
  assert.deepEqual(simultaneous.map(result=>result.status).sort(),[200,409]);
  const remaining=(await direct(stockUser)).result.panel;
  assert(remaining.products[0].quantity>=0);
  assert(Object.values(remaining.storeStock).every(row=>row.quantity===remaining.products[0].quantity));
  assert.equal((await direct("beta")).result.panel.products.length,0);

  const stockJob=(owner,payload,requestOrigin)=>api(owner,payload,requestOrigin,"stock-sync");
  assert.equal((await stockJob(null)).status,401);
  assert.equal((await stockJob(stockUser,{},"http://wrong.example")).status,403);
  assert.deepEqual((await stockJob("beta")).result,{running:false,finishedAt:null,stores:[]});
  const latestOrder=orderPackage("job-order","job-sale",Date.now());
  shopFixtures.get("4102").orders.push(latestOrder);
  shopFixtures.get("4101").quantity=11;
  shopFixtures.get("4102").quantity--;
  const expected=remaining.products[0].quantity-1;
  const started=await stockJob(stockUser,{});
  assert.equal(started.status,200,JSON.stringify(started.result));
  assert.equal((await direct(stockUser)).result.panel.products[0].quantity,expected);
  assert.deepEqual(started.result.stores.map(shop=>shop.state),["pending","pending"]);
  assert.deepEqual(stockWrites,[{account:"4101",quantity:expected},{account:"4102",quantity:expected}]);
  assert.deepEqual((await stockJob(stockUser,{})).result.stores.map(shop=>shop.state),["pending","pending"]);
  assert.deepEqual((await stockJob(stockUser,{})).result.stores.map(shop=>shop.state),["waiting","waiting"]);
  assert.deepEqual((await stockJob(stockUser,{})).result.stores.map(shop=>shop.state),["matched","matched"]);
  assert.equal(stockWrites.length,2);
  assert.equal((await direct(stockUser)).result.panel.products[0].quantity,expected);
  assert.deepEqual([...shopFixtures.values()].map(shop=>shop.quantity),[expected,expected]);
  // #98: satış fiyatı düzenlemesi stok senkronu tetiklemez; adet, mağaza stoğu ve senkron durumu aynı kalır.
  const pricedShared=(await direct(stockUser)).result.panel.products[0];
  assert.equal((await direct(stockUser,{action:"set-price",id:pricedShared.id,revision:pricedShared.revision,price:15000})).status,200);
  const afterPrice=(await direct(stockUser)).result.panel;
  assert.deepEqual([afterPrice.products[0].price,afterPrice.products[0].quantity],[150,expected]);
  assert.deepEqual((await stockJob(stockUser)).result.stores.map(shop=>shop.state),["matched","matched"],"fiyat kaydı senkron başlatmaz");
  assert.equal(stockWrites.length,2,"fiyat kaydı mağazaya stok yazmaz");

  const zeroSale={...physicalSale,id:crypto.randomUUID(),lines:[{...physicalSale.lines[0],units:expected}]};
  assert.equal((await direct(stockUser,zeroSale)).status,200);
  await Promise.all([stockJob(stockUser,{}),stockJob(stockUser,{})]);
  assert.deepEqual(stockWrites.slice(2),[{account:"4101",quantity:0},{account:"4102",quantity:0}]);
  for(let attempt=0;attempt<3;attempt++)await stockJob(stockUser,{});
  assert.deepEqual([...shopFixtures.values()].map(shop=>shop.quantity),[0,0]);

  // #106 inceleme 4898082476: stoğa dönüşlü iptal sonrası mağaza eşitlemesi başarısız olsa da yerel iptal kalıcıdır;
  // yeniden deneme güncel bakiyeyi yazar, adedi ikinci kez eklemez.
  const cancelAt=Date.now();
  const restocked=await direct(stockUser,{action:"cancel-sale",id:zeroSale.id,reason:"Müşteri iade etti",restock:true});
  assert.equal(restocked.status,200,JSON.stringify(restocked.result));
  assert.equal(restocked.result.panel.products[0].quantity,expected);
  stockWriteFailure=400;
  const failedSync=await stockJob(stockUser,{});
  assert.deepEqual(failedSync.result.stores.map(shop=>[shop.state,shop.updatedAt>=cancelAt]),[["error",true],["error",true]],JSON.stringify(failedSync.result));
  const afterFailure=(await direct(stockUser)).result.panel;
  assert.deepEqual([afterFailure.orders.find(o=>o.id===zeroSale.id).status,afterFailure.products[0].quantity],["cancelled",expected],
    "eşitleme hatası yerel iptali geri almaz");
  assert.equal((await direct(stockUser,{action:"cancel-sale",id:zeroSale.id,reason:"Müşteri iade etti",restock:true})).result.repeated,true);
  stockWriteFailure=0;
  // Mağaza hatasından sonraki bekleme süresi dolmuş gibi: mevcut yeniden deneme yolu.
  await db.prepare("UPDATE stock_sync_stores SET retry_at=0 WHERE owner=?").bind(stockUser).run();
  // İnceleme 4898178001: yeniden deneme güncellemeyi bir kez gönderir; mağaza işlemi pending iken durum kontrolü (aynı uç)
  // kayıtlı batch'i sorgular ve aynı güncellemeyi ikinci kez göndermez.
  const writesBeforeRetry=stockWrites.length;
  const retried=await stockJob(stockUser,{});
  assert.deepEqual(retried.result.stores.map(shop=>shop.state),["pending","pending"],JSON.stringify(retried.result));
  assert.equal(stockWrites.length,writesBeforeRetry+2);
  const pendingCheck=await stockJob(stockUser,{});
  assert.deepEqual(pendingCheck.result.stores.map(shop=>shop.state),["pending","pending"]);
  assert.equal(stockWrites.length,writesBeforeRetry+2,"pending batch kontrolü yeniden göndermez");
  for(let attempt=0;attempt<2;attempt++)await stockJob(stockUser,{});
  assert.equal(stockWrites.length,writesBeforeRetry+2,"tamamlanan batch sonrası da tek gönderim");
  assert.deepEqual([shopFixtures.get("4101").quantity,shopFixtures.get("4102").quantity],[expected,expected],"mağazalar güncel bakiyeye eşitlendi");
  assert.equal((await direct(stockUser)).result.panel.products[0].quantity,expected,"yeniden deneme adedi ikinci kez eklemez");
  assert.deepEqual((await stockJob(stockUser)).result.stores.map(shop=>shop.state),["matched","matched"]);

  // #136: doğrudan satış fiziki envanterden bir kez düşer; doğrulanmış fiziki bağı olan her ilanın hedefi kalan fiziki adettir.
  // Bağsız ilana yazım yok; bir mağazanın hatası diğerinin teyidini değiştirmez; tekrar ve yetersiz stok ikinci düşüm/yazım üretmez.
  {
    const user="direct-136-qa";
    shopFixtures.set("4301",{quantity:10,unlinked:5,orders:[]});
    shopFixtures.set("4302",{quantity:10,orders:[]});
    for(const account of ["4301","4302"]){
      const connected=await links(user,{action:"connect",channel:"trendyol",values:{account,key:"fixture-key",secret:"fixture-secret"}});
      assert.equal(connected.status,200,JSON.stringify(connected.result));
    }
    const card={...add,id:crypto.randomUUID(),sku:"SHARED-QA",quantity:10,totalCost:"50000"};
    assert.equal((await direct(user,card)).status,200);
    const listing=(panel,account,id="shared-listing")=>panel.storeStock[JSON.stringify(["trendyol",account,id])];
    const physicalOf=panel=>panel.products.find(p=>p.id===card.id).quantity;
    const job=()=>api(user,{},origin,"stock-sync");
    const settle=async ()=>{let r;for(let i=0;i<6;i++){r=await job();if(r.result.stores.every(x=>x.state==="matched"||x.state==="error"))break;}return r.result;};
    const opened=(await direct(user)).result.panel;
    assert.deepEqual(["4301","4302"].map(a=>listing(opened,a)),[{quantity:10,linked:true},{quantity:10,linked:true}]);
    assert.deepEqual(listing(opened,"4301","unlinked-listing"),{quantity:null,linked:false},"bağsız ilan fiziki adet taşımaz");
    const writesBefore=stockWrites.length;
    // #141 inceleme 4990985142: satışı yalnız Doğrudan satış Yaz yetkili üye yapar; makbuz teyidi `?saleSync=` ile, genel uçlar kapalı kalır.
    const seller="satisci-136";
    await db.prepare(`INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at)
      VALUES (?,?,?,?,'active',?,?,?,?,?,?,?)`).bind(user,crypto.randomUUID(),seller+"@example.test",seller,JSON.stringify({"dogrudan-satis":"write"}),crypto.randomUUID(),
      Date.now(),user,Date.now(),user,Date.now()).run();
    const saleSync=(who,id)=>api(who,undefined,origin,"direct-sales?saleSync="+id);
    const sale136={action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date,lines:[{productId:card.id,units:2,price:12000,vatBp:2000}]};
    const sold=await direct(seller,sale136);
    assert.equal(sold.status,200,JSON.stringify(sold.result));
    assert.equal(physicalOf(sold.result.panel),8,"fiziki 10 − 2");
    assert.deepEqual(["4301","4302"].map(a=>listing(sold.result.panel,a).quantity),[8,8],"iki ilan hedefi 8");
    assert.ok(Number.isFinite(sold.result.syncFrom)&&Math.abs(sold.result.syncFrom-Date.now())<60_000,"eşitleme başlangıç zamanı");
    assert.deepEqual(sold.result.panel.orders.find(o=>o.id===sale136.id).stockSource,physical);
    const pending=await saleSync(seller,sale136.id);
    assert.equal(pending.status,200,JSON.stringify(pending.result));
    assert.deepEqual(pending.result.sync.connections.map(c=>[c.label,c.products.map(p=>[p.id,p.quantity])]),[["4301",[["shared-listing",10]]],["4302",[["shared-listing",10]]]],
      "yalnız bu satışın bağlı ilanları (bağsız ilan yok); mağazanın bildirdiği adet 10");
    assert.deepEqual(Object.values(pending.result.sync.storeStock).map(x=>x.quantity),[8,8],"fiziki hedef 8");
    assert.equal(JSON.stringify(pending.result).includes("unlinked-listing"),false);
    assert.equal(pending.result.sync.connections.some(c=>"orders" in c),false,"mağaza siparişleri taşınmaz");
    for(const [route,payload] of [["channels",undefined],["stock-sync",undefined],["stock-sync",{}]])
      assert.equal((await api(seller,payload,origin,route)).status,403,"genel uç yetkisi genişlemez: "+route+(payload?" POST":""));
    assert.equal((await saleSync("baska-136",sale136.id)).status,404,"başka çalışma alanı");
    assert.equal((await saleSync(seller,crypto.randomUUID())).status,404);
    const first=await settle();
    const confirmed=(await saleSync(seller,sale136.id)).result.sync;
    assert.deepEqual([confirmed.status.stores.map(x=>[x.account,x.state,x.updatedAt>=sold.result.syncFrom]),confirmed.connections.map(c=>c.products[0].quantity)],
      [[["4301","matched",true],["4302","matched",true]],[8,8]],"üye makbuzunda iki mağaza teyidi: mağaza 8 = fiziki 8");
    assert.deepEqual(first.stores.map(x=>[x.account,x.state,x.updatedAt>=sold.result.syncFrom]),[["4301","matched",true],["4302","matched",true]],JSON.stringify(first));
    assert.deepEqual(stockWrites.slice(writesBefore),[{account:"4301",quantity:8},{account:"4302",quantity:8}],"yalnız bağlı ilanlara, birer kez");
    assert.deepEqual([shopFixtures.get("4301").quantity,shopFixtures.get("4302").quantity,shopFixtures.get("4301").unlinked],[8,8,5],"bağsız ilan 5 kalır");
    // Tekrar: ikinci düşüm ve ikinci mağaza yazımı yok.
    const writesAfterSale=stockWrites.length;
    const again=await direct(seller,sale136);
    assert.equal(again.status,200);
    assert.equal(physicalOf(again.result.panel),8);
    assert.equal(again.result.panel.orders.filter(o=>o.id===sale136.id).length,1);
    assert.equal(again.result.panel.stock,undefined,"üyeye stok defteri özeti gitmez (mevcut yetki)");
    assert.equal((await direct(user)).result.panel.stock.allocations.filter(a=>a.ref===sale136.id).length,1,"tek maliyet tahsisi");
    await settle();
    assert.equal(stockWrites.length,writesAfterSale,"tekrar mağazaya yazmaz");
    assert.equal((await direct(user,{...sale136,lines:[{...sale136.lines[0],units:3}]})).status,409,"aynı kimlikle farklı içerik");
    // Yetersiz stok: satış kaydı ve mağaza yazımı yok.
    const short=await direct(user,{...sale136,id:crypto.randomUUID(),lines:[{...sale136.lines[0],units:9}]});
    assert.equal(short.status,409);
    const afterShort=(await direct(user)).result.panel;
    assert.equal(physicalOf(afterShort),8);
    assert.equal(afterShort.orders.length,1);
    await settle();
    assert.equal(stockWrites.length,writesAfterSale,"yetersiz stokta mağaza yazımı yok");
    // Bir mağaza hata verir: diğerinin teyidi bağımsız; yerel satış kalıcı.
    stockWriteFailures.set("4302",400);
    const one=await direct(user,{...sale136,id:crypto.randomUUID(),lines:[{...sale136.lines[0],units:1}]});
    assert.equal(physicalOf(one.result.panel),7);
    const mixed=await settle();
    assert.deepEqual(mixed.stores.map(x=>[x.account,x.state,x.updatedAt>=one.result.syncFrom]),[["4301","matched",true],["4302","error",true]],JSON.stringify(mixed));
    assert.deepEqual([shopFixtures.get("4301").quantity,shopFixtures.get("4302").quantity],[7,8]);
    assert.equal(physicalOf((await direct(user)).result.panel),7,"mağaza hatası satışı geri almaz");
    stockWriteFailures.delete("4302");
    await db.prepare("UPDATE stock_sync_stores SET retry_at=0 WHERE owner=?").bind(user).run();
    const healed=await settle();
    assert.deepEqual(healed.stores.map(x=>x.state),["matched","matched"]);
    assert.deepEqual([shopFixtures.get("4301").quantity,shopFixtures.get("4302").quantity,shopFixtures.get("4301").unlinked],[7,7,5]);
    // Önceden kaydedilmiş mağaza kaynaklı satış (eski sürüm): kendi kimliğiyle okunur, aynı istek tekrarı ikinci düşüm yapmaz, iptal edilir.
    const legacyLine={productId:"shared-listing",units:1,price:12000,vatBp:2000,unitCost:null};
    const legacy={action:"sell",id:crypto.randomUUID(),source:{channel:"trendyol",account:"4301"},currency:"TRY",date,lines:[legacyLine]};
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([legacy.source,legacy.currency,legacy.date,legacy.lines])));
    const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
    await db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
      .bind(user,legacy.id,hash,"trendyol","4301","TRY",Date.now()-60_000,JSON.stringify([{...legacyLine,name:"Ortak ürün",sku:"SHARED-QA",barcode:"qa-barcode",physicalProductId:card.id}])).run();
    const withLegacy=(await direct(user)).result.panel;
    const legacyOrder=withLegacy.orders.find(o=>o.id===legacy.id);
    assert.deepEqual([legacyOrder.stockSource,legacyOrder.status,legacyOrder.lines[0].sku],[{channel:"trendyol",account:"4301"},"delivered","SHARED-QA"]);
    const beforeReplay=physicalOf(withLegacy);
    const replayed=await direct(user,legacy);
    assert.equal(replayed.status,200,JSON.stringify(replayed.result));
    assert.equal(replayed.result.saleId,legacy.id);
    assert.equal(physicalOf(replayed.result.panel),beforeReplay,"eski kaydın tekrarı ikinci düşüm yapmaz");
    assert.equal((await direct(user,{...legacy,lines:[{...legacyLine,units:2}]})).status,409);
    const cancelled=await direct(user,{action:"cancel-sale",id:legacy.id,reason:"Eski kayıt iptali",restock:false});
    assert.equal(cancelled.status,200,JSON.stringify(cancelled.result));
    assert.equal(cancelled.result.panel.orders.find(o=>o.id===legacy.id).status,"cancelled");
    assert.equal(physicalOf(cancelled.result.panel),beforeReplay,"stoğa dönüşsüz iptal adedi değiştirmez");
    assert.deepEqual((await direct("beta")).result.panel.orders,[],"başka kullanıcı göremez");
  }

  // #18: salt okunur sipariş detayı, mağaza sınırı ve iki paket.
  const detailUser="order-detail-qa";
  const tracked=(account,id,status,extra={})=>({...orderPackage(id,"SAME-1",Date.now()-3_600_000),shipmentPackageStatus:status,
    cargoProviderName:"Kargo "+account,cargoTrackingNumber:"TRK-"+id,cargoTrackingLink:"https://kargo.example.com/"+id,...extra});
  shopFixtures.set("4201",{quantity:1,orders:[tracked("4201","pkg-a","Delivered"),tracked("4201","pkg-b","Shipped",{cargoTrackingLink:"http://kargo.example.com/pkg-b"})]});
  shopFixtures.set("4202",{quantity:1,orders:[tracked("4202","pkg-c","Created",{cargoProviderName:null,cargoTrackingNumber:null,cargoTrackingLink:null})]});
  for(const account of ["4201","4202"]){
    const connected=await links(detailUser,{action:"connect",channel:"trendyol",values:{account,key:"fixture-key",secret:"fixture-secret"}});
    assert.equal(connected.status,200,JSON.stringify(connected.result));
  }
  const detailFetch=(user,params)=>mf.dispatchFetch(origin+"/api/orders?"+new URLSearchParams(params),{
    headers:user?{"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"}:{},
  });
  const orderDetail=async (user,params)=>{
    const response=await detailFetch(user,params);
    return {status:response.status,cache:response.headers.get("cache-control"),body:await response.json()};
  };
  assert.equal((await orderDetail(null,{channel:"trendyol",account:"4201",id:"pkg-a"})).status,401);
  assert.equal((await orderDetail(detailUser,{channel:"amazon",account:"4201",id:"pkg-a"})).status,400);
  const twoPackages=await orderDetail(detailUser,{channel:"trendyol",account:"4201",id:"pkg-a"});
  assert.equal(twoPackages.status,200,JSON.stringify(twoPackages.body));
  assert.equal(twoPackages.cache,"private, no-store");
  assert.deepEqual(twoPackages.body.detail.packages.map(p=>[p.id,p.state,p.trackingNumber,p.trackingUrl]),[
    ["pkg-a","delivered","TRK-pkg-a","https://kargo.example.com/pkg-a"],["pkg-b","shipped","TRK-pkg-b",null]]);
  const otherStore=await orderDetail(detailUser,{channel:"trendyol",account:"4202",id:"pkg-c"});
  assert.equal(otherStore.status,200,JSON.stringify(otherStore.body));
  assert.deepEqual(otherStore.body.detail.packages.map(p=>[p.id,p.carrier,p.trackingNumber]),[["pkg-c",null,null]]);
  assert.deepEqual(orderDetailRequests.slice(-2),[{account:"4201",number:"SAME-1"},{account:"4202",number:"SAME-1"}]);
  const requests=orderDetailRequests.length;
  assert.equal((await orderDetail(detailUser,{channel:"trendyol",account:"4202",id:"pkg-a"})).status,404);
  assert.equal((await orderDetail("beta",{channel:"trendyol",account:"4201",id:"pkg-a"})).status,404);
  assert.equal((await orderDetail(stockUser,{channel:"trendyol",account:"4201",id:"pkg-a"})).status,404);
  assert.equal(orderDetailRequests.length,requests,"yetkisiz istek kanala gitmez");

  // #52: kalıcı sipariş geçmişi. Bağlantı ve yenileme aynı batch'te arşivler, yeniden yenileme çoğaltmaz, aktarımdan düşen
  // paket son bilinen hâliyle kalır, kaldırma geçmişi siler; okuma salt okunur ve oturum sahibine sınırlıdır.
  const historyRows=async (owner,account)=>(await db.prepare("SELECT order_id,status,payload FROM order_history WHERE owner=? AND account=? ORDER BY order_id")
    .bind(owner,account).all()).results;
  const historyWindows=async owner=>(await db.prepare("SELECT count(*) AS count FROM order_history_windows WHERE owner=?").bind(owner).first()).count;
  assert.deepEqual((await historyRows(detailUser,"4201")).map(r=>[r.order_id,r.status]),[["pkg-a","delivered"],["pkg-b","shipped"]]);
  assert.deepEqual((await historyRows(detailUser,"4202")).map(r=>r.order_id),["pkg-c"]);
  assert.equal(JSON.parse((await historyRows(detailUser,"4201"))[0].payload).account,undefined,"geçmiş kaydı hesap alanını taşımaz");
  assert.equal(await historyWindows(detailUser),2);
  const today=new Date(Date.now()+3*3600000).toISOString().slice(0,10);
  const history=(user,start=today,end=today)=>api(user,undefined,origin,"management?"+new URLSearchParams({view:"history",start,end}));
  assert.equal((await history(null)).status,401);
  assert.equal((await history(detailUser,"2025-01-01",today)).status,400,"400 günden uzun aralık");
  assert.equal((await history(detailUser,today,"2026-01-01")).status,400,"bitiş başlangıçtan önce");
  assert.equal((await history(detailUser,"2026-13-01",today)).status,400);
  const factsBefore=await facts(detailUser);
  const read=await history(detailUser);
  assert.equal(read.status,200,JSON.stringify(read.result));
  assert.deepEqual(read.result.orders.map(o=>[o.account,o.id]).sort(),[["4201","pkg-a"],["4201","pkg-b"],["4202","pkg-c"]]);
  // #52 inceleme 7579040753: iki kayıtlı aktarım penceresi + her bağlı mağazanın son aktarımı (migration sonrası ilk yenilemeden önce de kapsam).
  assert.equal(read.result.windows.length,4);
  assert.deepEqual([...new Set(read.result.windows.map(w=>w.account))].sort(),["4201","4202"]);
  assert.equal(read.result.partial,false);
  assert.equal(Object.keys(read.result.revisions).length,2);
  assert.equal(await facts(detailUser),factsBefore,"geçmiş okuması komisyon kuralını sabitlemez");
  assert.deepEqual((await history("beta")).result.orders,[],"başka kullanıcının geçmişi okunamaz");
  const storeOf=async account=>(await links(detailUser)).result.channels.find(c=>c.label===account);
  shopFixtures.get("4201").orders=[tracked("4201","pkg-a","Delivered"),tracked("4201","pkg-b","Delivered")];
  assert.equal((await links(detailUser,{action:"sync",channel:"trendyol",account:"4201",revision:(await storeOf("4201")).revision})).status,200);
  assert.deepEqual((await historyRows(detailUser,"4201")).map(r=>[r.order_id,r.status]),[["pkg-a","delivered"],["pkg-b","delivered"]],"yenileme çoğaltmaz, durumu günceller");
  shopFixtures.get("4201").orders=[tracked("4201","pkg-a","Delivered")];
  assert.equal((await links(detailUser,{action:"sync",channel:"trendyol",account:"4201",revision:(await storeOf("4201")).revision})).status,200);
  assert.deepEqual((await historyRows(detailUser,"4201")).map(r=>r.order_id),["pkg-a","pkg-b"],"aktarımdan düşen paket geçmişte kalır");
  assert.equal(await historyWindows(detailUser),4);
  assert.ok((await history(detailUser)).result.orders.some(o=>o.id==="pkg-b"&&o.status==="delivered"));
  // Eşzamanlı değişiklik: eski revizyonla yenileme 409, geçmiş yazılmaz.
  const staleSync=await links(detailUser,{action:"sync",channel:"trendyol",account:"4201",revision:crypto.randomUUID()});
  assert.equal(staleSync.status,409);
  assert.equal(await historyWindows(detailUser),4);
  assert.equal((await links(detailUser,{action:"disconnect",channel:"trendyol",account:"4202",revision:(await storeOf("4202")).revision})).status,200);
  assert.deepEqual(await historyRows(detailUser,"4202"),[],"bağlantı kaldırılınca geçmiş silinir");
  assert.equal((await historyRows(detailUser,"4201")).length,2,"diğer mağazanın geçmişi kalır");
  assert.equal(await historyWindows(detailUser),3);

  // #54: işletme giderleri. Revizyonlu ekleme/düzenleme/silme; başka kullanıcının kaydı görünmez ve değiştirilemez;
  // reklam yalnız bağlı mağazaya bağlanır; köken, biçim ve doğrulama denetimi.
  const expenses=(user,payload,requestOrigin=origin)=>api(user,payload,requestOrigin,"expenses");
  const rentId=crypto.randomUUID(), adId=crypto.randomUUID();
  const rent={month:"2026-11",category:"rent",channel:null,account:null,sku:null,currency:"TRY",amount:400000,note:"Depo"};
  assert.equal((await expenses(null)).status,401);
  assert.deepEqual((await expenses(detailUser)).result,{expenses:[]});
  assert.equal((await expenses(detailUser,{action:"save",id:rentId,revision:null,entry:rent},"https://evil.example")).status,403);
  assert.equal((await expenses(detailUser,{action:"save",id:rentId,revision:null,entry:{...rent,month:"2026-13"}})).status,400);
  assert.equal((await expenses(detailUser,{action:"save",id:rentId,revision:null,entry:{...rent,channel:"trendyol",account:"4201"}})).status,400,"kira mağazaya bağlanmaz");
  const createdRent=await expenses(detailUser,{action:"save",id:rentId,revision:null,entry:rent});
  assert.equal(createdRent.status,200,JSON.stringify(createdRent.result));
  const savedRent=createdRent.result.expenses.find(e=>e.id===rentId);
  assert.deepEqual({...savedRent,revision:undefined,id:undefined},{...rent,recurring:false,revision:undefined,id:undefined},"alan gönderilmeyince recurring false (#70)");
  assert.equal(savedRent.owner,undefined,"yanıt sahip alanını taşımaz");
  assert.equal((await expenses(detailUser,{action:"save",id:rentId,revision:null,entry:rent})).status,200,"aynı formun yeniden gönderimi");
  assert.equal((await expenses(detailUser,{action:"save",id:rentId,revision:null,entry:{...rent,amount:1}})).status,409,"aynı kimlikle farklı yeni kayıt");
  const adEntry={month:"2026-11",category:"ads",channel:"trendyol",account:"4201",sku:"EV-207",currency:"TRY",amount:150000,note:""};
  assert.equal((await expenses(detailUser,{action:"save",id:adId,revision:null,entry:{...adEntry,account:"4202"}})).status,422,"bağlantısı kaldırılan mağaza");
  assert.equal((await expenses(detailUser,{action:"save",id:adId,revision:null,entry:adEntry})).status,200);
  // Başka kullanıcı: liste boş, düzenleme ve silme 404, sahibin kaydı değişmez.
  assert.deepEqual((await expenses("beta")).result,{expenses:[]});
  assert.equal((await expenses("beta",{action:"save",id:rentId,revision:savedRent.revision,entry:{...rent,amount:1}})).status,404);
  assert.equal((await expenses("beta",{action:"remove",id:rentId,revision:savedRent.revision})).status,404);
  assert.equal((await expenses("beta",{action:"save",id:rentId,revision:null,entry:rent})).status,200,"aynı kimlik başka kullanıcıda ayrı kayıttır");
  assert.equal((await expenses(detailUser)).result.expenses.find(e=>e.id===rentId).amount,400000);
  const editedRent=await expenses(detailUser,{action:"save",id:rentId,revision:savedRent.revision,entry:{...rent,amount:450000}});
  assert.equal(editedRent.status,200);
  assert.equal(editedRent.result.expenses.find(e=>e.id===rentId).amount,450000);
  assert.equal((await expenses(detailUser,{action:"save",id:rentId,revision:savedRent.revision,entry:{...rent,amount:1}})).status,409,"eski revizyonla düzenleme");
  assert.equal((await expenses(detailUser,{action:"remove",id:rentId,revision:savedRent.revision})).status,409,"eski revizyonla silme");
  const freshRent=editedRent.result.expenses.find(e=>e.id===rentId).revision;
  const removedRent=await expenses(detailUser,{action:"remove",id:rentId,revision:freshRent});
  assert.equal(removedRent.status,200);
  assert.deepEqual(removedRent.result.expenses.map(e=>e.id),[adId]);
  assert.equal((await expenses(detailUser,{action:"remove",id:rentId,revision:freshRent})).status,404);
  assert.equal((await expenses("beta")).result.expenses.length,1,"sahibin silmesi başka kullanıcının kaydına dokunmaz");

  // #70: tekrar eden gider. Alan kaydedilir ve okunur; gönderilmeyince false; yalnız boolean; yeniden gönderim ve durdurma; kullanıcıya sınırlı.
  const repeatId=crypto.randomUUID();
  assert.equal((await expenses(detailUser,{action:"save",id:repeatId,revision:null,entry:{...rent,recurring:"evet"}})).status,400,"recurring yalnız boolean");
  const repeated=await expenses(detailUser,{action:"save",id:repeatId,revision:null,entry:{...rent,recurring:true}});
  assert.equal(repeated.status,200);
  const savedRepeat=repeated.result.expenses.find(e=>e.id===repeatId);
  assert.equal(savedRepeat.recurring,true);
  assert.equal(repeated.result.expenses.find(e=>e.id===adId).recurring,false,"alan gönderilmeyen kayıt false");
  assert.equal((await expenses(detailUser,{action:"save",id:repeatId,revision:null,entry:{...rent,recurring:true}})).status,200,"aynı formun yeniden gönderimi");
  assert.equal((await expenses(detailUser,{action:"save",id:repeatId,revision:null,entry:{...rent,recurring:false}})).status,409,"tekrar işareti farklı yeni kayıt");
  assert.equal((await expenses("beta")).result.expenses.some(e=>e.id===repeatId),false,"başka kullanıcı göremez");
  assert.equal((await expenses("beta",{action:"save",id:repeatId,revision:savedRepeat.revision,entry:{...rent,recurring:false}})).status,404,"başka kullanıcı durduramaz");
  const stopped=await expenses(detailUser,{action:"save",id:repeatId,revision:savedRepeat.revision,entry:{...rent,recurring:false}});
  const stoppedRepeat=stopped.result.expenses.find(e=>e.id===repeatId);
  assert.equal(stoppedRepeat.recurring,false,"tekrar durdurulur");
  assert.equal((await expenses(detailUser,{action:"remove",id:repeatId,revision:stoppedRepeat.revision})).status,200);

  // #70 inceleme 7579083574: planlı giderin gerçekleşmesi iki sekmeden aynı anda gönderilir; kaynak+ay kimliği tek gerçek gider bırakır.
  const realizedId="5a0c1f6e-3b2d-5c4e-8a9b-0d1e2f3a4b5c", realizedEntry={...rent,month:"2026-08",recurring:true};
  const both=await Promise.all([1,2].map(()=>expenses(detailUser,{action:"save",id:realizedId,revision:null,entry:realizedEntry})));
  assert.deepEqual(both.map(r=>r.status),[200,200],"eşzamanlı aynı gerçekleşme iki istekte de başarılı");
  assert.equal((await expenses(detailUser,{action:"save",id:realizedId,revision:null,entry:realizedEntry})).status,200,"yeniden gönderim");
  const afterRealize=(await expenses(detailUser)).result.expenses.filter(e=>e.month==="2026-08");
  assert.deepEqual(afterRealize.map(e=>e.id),[realizedId],"tek gerçek gider");
  assert.equal((await expenses("beta")).result.expenses.some(e=>e.id===realizedId),false,"başka kullanıcıya yazılmaz");
  assert.equal((await expenses(detailUser,{action:"remove",id:realizedId,revision:afterRealize[0].revision})).status,200);

  // #58: mağaza ödeme vadesi. Revizyonlu kaydet/kaldır; yeni vade yalnız bağlı mağazaya; başka kullanıcı göremez ve değiştiremez.
  const terms=(user,payload,requestOrigin=origin)=>api(user,payload,requestOrigin,"payout-terms");
  const tyTerm={action:"save",channel:"trendyol",account:"4201",revision:null,days:28};
  assert.equal((await terms(null)).status,401);
  assert.deepEqual((await terms(detailUser)).result,{terms:[]});
  assert.equal((await terms(detailUser,tyTerm,"https://evil.example")).status,403);
  assert.equal((await terms(detailUser,{...tyTerm,days:121})).status,400);
  assert.equal((await terms(detailUser,{...tyTerm,days:2.5})).status,400);
  assert.equal((await terms(detailUser,{...tyTerm,channel:"manual"})).status,400,"doğrudan satışa vade girilmez");
  assert.equal((await terms(detailUser,{...tyTerm,account:"4202"})).status,422,"bağlantısı kaldırılan mağaza");
  const createdTerm=await terms(detailUser,tyTerm);
  assert.equal(createdTerm.status,200,JSON.stringify(createdTerm.result));
  const savedTerm=createdTerm.result.terms[0];
  assert.deepEqual([createdTerm.result.terms.length,savedTerm.channel,savedTerm.account,savedTerm.days,savedTerm.owner],[1,"trendyol","4201",28,undefined]);
  assert.ok(Number.isFinite(savedTerm.updatedAt));
  assert.equal((await terms(detailUser,tyTerm)).status,200,"aynı formun yeniden gönderimi");
  assert.equal((await terms(detailUser,{...tyTerm,days:14})).status,409,"revizyonsuz farklı vade");
  // Başka kullanıcı: liste boş; aynı mağazaya vade giremez (bağlı değil); sahibin kaydını düzenleyemez ve silemez.
  assert.deepEqual((await terms("beta")).result,{terms:[]});
  assert.equal((await terms("beta",tyTerm)).status,422);
  assert.equal((await terms("beta",{...tyTerm,revision:savedTerm.revision,days:1})).status,404);
  assert.equal((await terms("beta",{action:"remove",channel:"trendyol",account:"4201",revision:savedTerm.revision})).status,404);
  assert.equal((await terms(detailUser)).result.terms[0].days,28);
  const editedTerm=await terms(detailUser,{...tyTerm,revision:savedTerm.revision,days:21});
  assert.equal(editedTerm.status,200);
  assert.equal(editedTerm.result.terms[0].days,21);
  assert.equal((await terms(detailUser,{...tyTerm,revision:savedTerm.revision,days:7})).status,409,"eski revizyonla düzenleme");
  assert.equal((await terms(detailUser,{action:"remove",channel:"trendyol",account:"4201",revision:savedTerm.revision})).status,409,"eski revizyonla kaldırma");
  const freshTerm=editedTerm.result.terms[0].revision;
  const removedTerm=await terms(detailUser,{action:"remove",channel:"trendyol",account:"4201",revision:freshTerm});
  assert.deepEqual([removedTerm.status,removedTerm.result.terms],[200,[]]);
  assert.equal((await terms(detailUser,{action:"remove",channel:"trendyol",account:"4201",revision:freshTerm})).status,404);
  assert.equal((await terms(detailUser,{...tyTerm,revision:freshTerm})).status,404,"kaldırılmış vadeyi düzenleme");

  const mcp=async (method,params,headers={})=>{
    const res=await mf.dispatchFetch(origin+"/mcp",{method:"POST",headers:{"Content-Type":"application/json",...headers},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
    assert.equal(res.status,200);
    return (await res.json()).result;
  };
  const syncCall={name:"sync_marketplace_stock",arguments:{}};
  assert.equal((await mcp("server/discover")).supportedVersions[0],"2026-07-28");
  assert.equal((await mcp("tools/list")).tools.length,2);
  assert.equal((await mcp("tools/call",syncCall)).isError,true);
  assert.equal((await mcp("tools/call",syncCall,{"oai-authenticated-user-id":"qa-panel-owner","oai-authenticated-user-email":"another@example.test"})).isError,true);
  const ownerHeaders={"oai-authenticated-user-email":panelOwnerEmail};
  assert.equal((await mcp("tools/call",syncCall,ownerHeaders)).isError,false);
  const mcpStatus=await mcp("tools/call",{name:"marketplace_stock_status"},ownerHeaders);
  assert.equal(mcpStatus.isError,false);
  assert(Number.isFinite(JSON.parse(mcpStatus.content[0].text).finishedAt));
  const jobFetch=(method,token)=>mf.dispatchFetch(origin+"/api/stock-sync",{
    method,headers:{"X-Panel-Stock-Job-Token":token},
  });
  assert.equal((await jobFetch("POST","invalid-cred")).status,401);
  assert.equal((await jobFetch("POST","test-stock-job")).status,200);
  const checked=await jobFetch("GET","test-stock-job");
  assert.equal(checked.status,200);
  assert(Number.isFinite((await checked.json()).finishedAt));
  // #20: Piyasa Analizi — mağaza bağlantısı gerektirmeyen salt okunur arama.
  const market=(user,payload,requestOrigin=origin)=>api(user,payload,requestOrigin,"market");
  const marketUser="market-qa-no-store";
  assert.equal((await market(null,{query:"iphone 15"})).status,401);
  assert.equal((await market(marketUser,{query:"iphone 15"},"https://evil.example")).status,403);
  assert.equal((await market(marketUser,{query:"x"})).status,400);
  assert.equal(marketRequests.length,0,"yetkisiz veya geçersiz istek sağlayıcıya gitmez");
  const found=await market(marketUser,{query:"iphone 15 128gb"});
  assert.equal(found.status,200,JSON.stringify(found.result));
  assert.deepEqual(found.result.result.offers.map(o=>[o.store,o.total,o.group]),[
    ["Hepsiburada",105000,"verified"],["Trendyol",109000,"verified"],["n11.com",null,"missing-shipping"]]);
  assert.equal(found.result.result.winnerId,found.result.result.offers[0].id);
  assert.deepEqual([found.result.result.modelCheck,found.result.result.alternatives],["verified",[]]);
  assert.ok(!JSON.stringify(found.result).includes(serpApiKey),"anahtar yanıta girmez");
  assert.deepEqual([marketRequests[0].engine,marketRequests[0].gl,marketRequests[0].hl,marketRequests[0].google_domain,marketRequests[0].api_key],
    ["google_shopping","tr","tr","google.com.tr",serpApiKey]);
  assert.deepEqual((await links(marketUser)).result.channels,[],"arama için mağaza bağlantısı gerekmez");
  const quota=await market(marketUser,{query:"kota"});
  assert.deepEqual([quota.status,quota.result.code],[429,"quota"]);
  const outage=await market(marketUser,{query:"kesinti"});
  assert.deepEqual([outage.status,outage.result.code],[503,"unavailable"]);
  const empty=await market(marketUser,{query:"bos sonuc"});
  assert.deepEqual([empty.status,empty.result.result.offers,empty.result.result.winnerId],[200,[],null]);
  // #23: ana cihaz aramasında uyumlu yedek cezve ayrılır; parça aramasında tam cihaz ayrılır.
  const device=(await market(marketUser,{query:"Arçelik TKM 3341"})).result.result;
  assert.deepEqual(device.offers.map(o=>[o.store,o.total,o.group,o.reason]),[
    ["Arçelik",308900,"verified",null],["n11.com",null,"missing-shipping",null],
    ["Trendyol",119700,"similar","Uyumlu yedek parça veya aksesuar"],["Hepsiburada",199900,"similar","Uyumlu yedek parça veya aksesuar"]]);
  assert.equal(device.offers.find(o=>o.id===device.winnerId)?.store,"Arçelik");
  const part=(await market(marketUser,{query:"Arçelik TKM 3341 yedek cezve"})).result.result;
  assert.deepEqual(part.offers.map(o=>[o.store,o.total,o.group,o.reason]),[
    ["Trendyol",119700,"verified",null],["Arçelik",308900,"similar","Tam ürün; aranan yedek parça değil"],
    ["Hepsiburada",199900,"similar","Farklı paket adedi"],["n11.com",null,"similar","Tam ürün; aranan yedek parça değil"]]);
  assert.equal(part.offers.find(o=>o.id===part.winnerId)?.store,"Trendyol");

  // #98 Satış fiyatları: satış fiyatı komutu, piyasa özeti, ürün yenilemesi, kullanıcı ayrımı ve geciken yanıtlar.
  {
    const seller="price-qa-seller", rival="price-qa-rival";
    const card={action:"add-product",id:crypto.randomUUID(),sku:"EV-207",name:"Taş seramik kupa EV-207",barcode:ev207.code,quantity:24,price:79990,totalCost:"504000"};
    assert.equal((await direct(seller,card)).status,200);
    const read=async user=>(await direct(user)).result.panel.products.find(p=>p.id===card.id);
    const first=await read(seller);
    assert.deepEqual([first.price,first.quantity],[799.9,24]);
    // Fiyat düzenleme: yeni revizyon yanıtta; stok değişmez; eski revizyon 409; başka kullanıcı yazamaz.
    const priced=await direct(seller,{action:"set-price",id:card.id,revision:first.revision,price:77990});
    assert.equal(priced.status,200,JSON.stringify(priced.result));
    const second=await read(seller);
    assert.deepEqual([second.price,second.quantity,priced.result.revision],[779.9,24,second.revision]);
    assert.equal((await direct(seller,{action:"set-price",id:card.id,revision:first.revision,price:70000})).status,409);
    assert.equal((await direct(rival,{action:"set-price",id:card.id,revision:second.revision,price:1})).status,409);
    assert.equal((await read(seller)).price,779.9);
    // Fiziki doğrudan satış 1 adet düşer; satır fiyatı satışta kalır, kart fiyatı değişmez.
    const sale={action:"sell",id:crypto.randomUUID(),source:{channel:"manual",account:"İşletme stoğu"},currency:"TRY",date:new Date().toISOString().slice(0,10),
      lines:[{productId:card.id,units:1,price:77990,vatBp:2000,unitCost:null}]};
    const sold=await direct(seller,sale);
    assert.equal(sold.status,200,JSON.stringify(sold.result));
    assert.deepEqual([(await read(seller)).quantity,(await read(seller)).price],[23,779.9]);
    const third=await read(seller);
    await direct(seller,{action:"set-price",id:card.id,revision:third.revision,price:76990});
    const order=(await direct(seller)).result.panel.orders.find(o=>o.id===sale.id);
    assert.equal(order.lines[0].shippedValue,77990,"geçmiş satış yeniden fiyatlanmaz");

    // Liste okuması sağlayıcıya gitmez; ilk kontrolden önce özet yok.
    const calls=marketRequests.length;
    assert.deepEqual((await market(seller)).result,{checks:[]});
    assert.equal((await market(null)).status,401);
    assert.equal(marketRequests.length,calls,"liste açılışı canlı arama yapmaz");
    // Senaryo 3: 719 + 30 = 749, 760 + 0, kargosu bilinmeyen 690, farklı varyant 599, USD → ₺749.
    ev207.rows=[{source:"Mağaza A",price:"₺719,00",extracted_price:719,delivery:"+₺30,00 kargo"},{source:"Mağaza B",price:"₺760,00",extracted_price:760,delivery:"Ücretsiz kargo"},
      {source:"Mağaza C",price:"₺690,00",extracted_price:690},{source:"Mağaza D",price:"₺599,00",extracted_price:599,delivery:"Ücretsiz kargo",title:"Taş seramik kupa EV-207 6'lı set"},
      {source:"Shop E",price:"$20.00",extracted_price:20,delivery:"Free shipping"}];
    const refreshed=await market(seller,{productId:card.id});
    assert.equal(refreshed.status,200,JSON.stringify(refreshed.result));
    assert.equal(marketRequests.at(-1).q,ev207.code,"yenileme kartın barkoduyla");
    const c1=refreshed.result.check;
    assert.deepEqual([c1.status,c1.total,c1.price,c1.shipping,c1.seller,c1.link],["found",74900,71900,3000,"Mağaza A","https://magaza1.example/ev-207"]);
    assert.deepEqual((await market(seller)).result.checks,[c1],"yenilemeden sonra da aynı değer");
    assert.ok(!JSON.stringify((await market(seller)).result).includes(serpApiKey));
    // Başka kullanıcı kartı yenileyemez ve özeti okuyamaz.
    const before=marketRequests.length;
    assert.equal((await market(rival,{productId:card.id})).status,404);
    assert.deepEqual((await market(rival)).result,{checks:[]});
    assert.equal(marketRequests.length,before,"başka kullanıcının kartı sağlayıcıya gitmez");
    // Kota: önceki sonuç korunur ve yanıtta döner.
    ev207.mode="quota";
    const quota=await market(seller,{productId:card.id});
    assert.deepEqual([quota.status,quota.result.code,quota.result.check],[429,"quota",c1]);
    assert.deepEqual((await market(seller)).result.checks,[c1]);
    ev207.mode="ok";
    // Bağımsız sorgu kartın özetine yazılmaz; Kendi ürünüm (kartın barkodu) yazılır.
    ev207.rows=[{source:"Mağaza B",price:"₺760,00",extracted_price:760,delivery:"Ücretsiz kargo"}];
    const free=await market(seller,{query:"iphone 15 128gb",productId:card.id});
    assert.equal(free.status,200); assert.equal(free.result.check,undefined);
    assert.deepEqual((await market(seller)).result.checks,[c1]);
    const own=await market(seller,{query:ev207.code,productId:card.id});
    assert.deepEqual([own.result.check.total,own.result.check.seller],[76000,"Mağaza B"]);
    // Kendi ürünüm ad araması doğrulanmış bağ kurmazsa (model kodu olmayan genel ad) kayıtlı sonucu silmez.
    const plain={action:"add-product",id:crypto.randomUUID(),sku:"EV-208",name:"Hasır sepet",barcode:ev207.code,quantity:3,price:30000,totalCost:"0"};
    assert.equal((await direct(seller,plain)).status,200);
    ev207.rows=[{source:"Mağaza A",price:"₺719,00",extracted_price:719,delivery:"+₺30,00 kargo",title:"Hasır sepet"}];
    const plainFound=(await market(seller,{productId:plain.id})).result.check;
    assert.deepEqual([plainFound.status,plainFound.total],["found",74900],JSON.stringify(plainFound));
    const vague=await market(seller,{query:"Hasır sepet",productId:plain.id});
    assert.equal(vague.status,200);
    assert.deepEqual(vague.result.check,plainFound,"genel ad araması (doğrulanmamış bağ) kayda yazılmaz");
    // Doğrulanmış teklif kalmadı → "none" ve kontrol zamanı.
    ev207.rows=[{source:"Mağaza C",price:"₺690,00",extracted_price:690}];
    const none=(await market(seller,{productId:card.id})).result.check;
    assert.deepEqual([none.status,none.total,none.seller],["none",null,null]);
    assert.ok(none.checkedAt>=c1.checkedAt);
    // Geciken iki yanıt: önce başlayan A bekletilir, sonra başlayan B önce biter; A geç gelince B'nin üzerine yazmaz.
    let release;
    ev207.holds.push(new Promise(r=>{release=r;}));
    ev207.rows=[{source:"Eski Mağaza",price:"₺700,00",extracted_price:700,delivery:"Ücretsiz kargo"}];
    const slow=market(seller,{productId:card.id});
    while(!marketRequests.length||marketRequests.at(-1).q!==ev207.code||ev207.holds.length)await new Promise(r=>setTimeout(r,10));
    await new Promise(r=>setTimeout(r,20));
    const rowsForB=[{source:"Yeni Mağaza",price:"₺720,00",extracted_price:720,delivery:"Ücretsiz kargo"}];
    ev207.rows=rowsForB;
    const fast=await market(seller,{productId:card.id});
    assert.equal(fast.result.check.seller,"Yeni Mağaza");
    release();
    const late=await slow;
    assert.equal(late.status,200);
    assert.equal(late.result.check.seller,"Yeni Mağaza","geç gelen eski yanıt yeni kontrolü ezmez");
    assert.equal((await market(seller)).result.checks.find(c=>c.productId===card.id).seller,"Yeni Mağaza");
    assert.equal((await market(seller)).result.checks.find(c=>c.productId===plain.id).total,74900,"diğer kart değişmez");

    // İnceleme 4873690762: tekli kartta yalnız aynı barkodlu altılı set → doğrulanmış teklif yok; daha ucuz set + tekli → tekli.
    const six={source:"Setçi",price:"₺599,00",extracted_price:599,delivery:"Ücretsiz kargo",title:"Taş seramik kupa EV-207 6'lı set"};
    ev207.rows=[six];
    const onlySix=(await market(seller,{productId:card.id})).result.check;
    assert.deepEqual([onlySix.status,onlySix.total,onlySix.price,onlySix.seller,onlySix.link],["none",null,null,null,null],JSON.stringify(onlySix));
    ev207.rows=[six,{source:"Mağaza A",price:"₺719,00",extracted_price:719,delivery:"+₺30,00 kargo"}];
    const single=(await market(seller,{productId:card.id})).result.check;
    assert.deepEqual([single.status,single.total,single.price,single.shipping,single.seller,single.link],
      ["found",74900,71900,3000,"Mağaza A","https://magaza2.example/ev-207"],JSON.stringify(single));

    // İnceleme 4873690780: sentetik kişisel veri ve kimlik bilgisi D1 kaydına ve toplu okuma yanıtına geçmez; ham sorgu saklanmaz.
    ev207.rows=[{source:"Ayşe Yılmaz ayse.yilmaz@example.test 0532 123 45 67",price:"₺719,00",extracted_price:719,delivery:"+₺30,00 kargo",
      link:"https://magaza.example/urun/ev-207-p-123?email=ayse.yilmaz%40example.test&token=gizli-oturum#tel=05321234567"}];
    const clean=(await market(seller,{productId:card.id})).result.check;
    assert.deepEqual([clean.status,clean.total,clean.seller,clean.link],["found",74900,"Ayşe Yılmaz","https://magaza.example/urun/ev-207-p-123"]);
    const stored=await db.prepare("SELECT * FROM market_checks WHERE owner=? AND physical_product_id=?").bind(seller,card.id).first();
    assert.equal("query" in stored,false,"ham sorgu sütunu yok");
    const listed=(await market(seller)).result;
    assert.equal(Object.hasOwn(listed.checks[0],"query"),false);
    const dirty=["@","example.test","0532","123 45 67","token","gizli","tel=",serpApiKey];
    for(const [where,text] of [["D1",JSON.stringify(stored)],["GET /api/market",JSON.stringify(listed)]])
      for(const bad of dirty)assert.equal(text.includes(bad),false,`${where} içinde ${bad}`);
    // Barkodsuz kartın adı (kişisel veri içerebilir) özet kaydına yazılmaz.
    const named={action:"add-product",id:crypto.randomUUID(),sku:"EV-209",name:"Ayşe Hanım için hediye kupa",barcode:"",quantity:1,price:10000,totalCost:"0"};
    assert.equal((await direct(seller,named)).status,200,"barkodsuz kart");
    const namedCheck=await market(seller,{productId:named.id});
    assert.equal(namedCheck.status,200,JSON.stringify(namedCheck.result));
    const namedRow=await db.prepare("SELECT * FROM market_checks WHERE owner=? AND physical_product_id=?").bind(seller,named.id).first();
    assert.ok(namedRow,"barkodsuz kartın özeti yazıldı");
    assert.equal(JSON.stringify(namedRow).includes("Ayşe"),false,"kart adı özette yok");

    // İnceleme 4874391211: kartta yazan ölçü (500 ml) teklifte eşdeğer değerle doğrulanmalı; ölçüsüz teklif sayılmaz.
    const termos={action:"add-product",id:crypto.randomUUID(),sku:"TR-123",name:"Termos X123 500 ml",barcode:ev207.code,quantity:5,price:90000,totalCost:"0"};
    assert.equal((await direct(seller,termos)).status,200);
    const bare={source:"Ucuz Mağaza",price:"₺599,00",extracted_price:599,delivery:"Ücretsiz kargo",title:"Termos X123"};
    ev207.rows=[bare];
    const bareOnly=(await market(seller,{productId:termos.id})).result.check;
    assert.deepEqual([bareOnly.status,bareOnly.total,bareOnly.seller],["none",null,null],JSON.stringify(bareOnly));
    ev207.rows=[bare,{source:"Doğru Mağaza",price:"₺720,00",extracted_price:720,delivery:"+₺29,00 kargo",title:"Termos X123 0,5 L"}];
    const litre=(await market(seller,{productId:termos.id})).result.check;
    assert.deepEqual([litre.status,litre.total,litre.seller,litre.link],["found",74900,"Doğru Mağaza","https://magaza2.example/ev-207"],JSON.stringify(litre));
    // Kendi ürünüm araması (kartın barkodu) aynı kuralla yazar.
    ev207.rows=[bare];
    const ownBare=await market(seller,{query:ev207.code,productId:termos.id});
    assert.equal(ownBare.result.check.status,"none","Kendi ürünüm de ölçüsüz teklifi saymaz");

    // İnceleme 4874391227: varyant referansı karttan; çoğunluk 55 inç olsa da 43 inç kartın özeti 43 inç tekliften.
    const tv={action:"add-product",id:crypto.randomUUID(),sku:"TV-43",name:"Televizyon T5 43 inç",barcode:ev207.code,quantity:2,price:1500000,totalCost:"0"};
    assert.equal((await direct(seller,tv)).status,200);
    ev207.rows=[{source:"Mağaza 55a",price:"₺599,00",extracted_price:599,delivery:"Ücretsiz kargo",title:"Televizyon T5 55 inç"},
      {source:"Mağaza 55b",price:"₺630,00",extracted_price:630,delivery:"Ücretsiz kargo",title:"Televizyon T5 55 inç"},
      {source:"Mağaza 43",price:"₺749,00",extracted_price:749,delivery:"Ücretsiz kargo",title:"Televizyon T5 43 inç"}];
    const tvRow=await market(seller,{productId:tv.id});
    assert.deepEqual(tvRow.result.result.reference.measures,["55 inç"],"genel sonuç çoğunluk ölçüsünü korur");
    const tvCheck=tvRow.result.check;
    assert.deepEqual([tvCheck.status,tvCheck.total,tvCheck.seller,tvCheck.link],["found",74900,"Mağaza 43","https://magaza3.example/ev-207"],JSON.stringify(tvCheck));
    const tvOwn=await market(seller,{query:ev207.code,productId:tv.id});
    assert.deepEqual([tvOwn.result.check.total,tvOwn.result.check.seller],[74900,"Mağaza 43"],"Kendi ürünüm aynı özet kuralı");

    // İnceleme 4874391234: satıcı alanındaki fiziki adres ve bağlantı yolundaki iletişim bilgisi D1'e ve toplu okumaya geçmez.
    ev207.rows=[{source:"Örnek Mağaza · Atatürk Mahallesi, İsmet İnönü Caddesi No: 12 Daire: 4",price:"₺720,00",extracted_price:720,
      delivery:"+₺29,00 kargo",title:"Termos X123 500 ml",link:"https://magaza.example/urun/termos-x123/iletisim/05321234567"}];
    const addressed=(await market(seller,{productId:termos.id})).result.check;
    assert.deepEqual([addressed.status,addressed.total,addressed.seller,addressed.link],["found",74900,"Örnek Mağaza",null],JSON.stringify(addressed));
    const addressRow=await db.prepare("SELECT * FROM market_checks WHERE owner=? AND physical_product_id=?").bind(seller,termos.id).first();
    const addressList=(await market(seller)).result;
    assert.equal(addressRow.seller,"Örnek Mağaza"); assert.equal(addressRow.link,null);
    for(const [where,text] of [["D1",JSON.stringify(addressRow)],["GET /api/market",JSON.stringify(addressList)]])
      for(const bad of ["Atatürk","İnönü","Mahallesi","Daire","No: 12","iletisim","0532"])assert.equal(text.includes(bad),false,`${where} içinde ${bad}`);

    // İnceleme 4874559289: ölçüsüz kartta çelişen 55/43 inç tekliflerden fiyat seçilmez; 43 inç kart ₺599 teklifi bulur.
    const t500={action:"add-product",id:crypto.randomUUID(),sku:"TV-500",name:"Televizyon T500",barcode:ev207.code,quantity:1,price:1200000,totalCost:"0"};
    const t500s={action:"add-product",id:crypto.randomUUID(),sku:"TV-500-43",name:"Televizyon T500 43 inç",barcode:ev207.code,quantity:1,price:1100000,totalCost:"0"};
    assert.equal((await direct(seller,t500)).status,200); assert.equal((await direct(seller,t500s)).status,200);
    ev207.rows=[{source:"Mağaza 55a",price:"₺800,00",extracted_price:800,delivery:"Ücretsiz kargo",title:"Televizyon T500 55 inç"},
      {source:"Mağaza 55b",price:"₺830,00",extracted_price:830,delivery:"Ücretsiz kargo",title:"Televizyon T500 55 inç"},
      {source:"Mağaza 43",price:"₺599,00",extracted_price:599,delivery:"Ücretsiz kargo",title:"Televizyon T500 43 inç"}];
    const t500Row=await market(seller,{productId:t500.id});
    assert.deepEqual(t500Row.result.result.reference.measures,["55 inç"],"genel sonuç değişmez");
    assert.deepEqual([t500Row.result.check.status,t500Row.result.check.total],["none",null],JSON.stringify(t500Row.result.check));
    const t500Own=await market(seller,{query:ev207.code,productId:t500.id});
    assert.equal(t500Own.result.check.total,null,"Kendi ürünüm de çelişen ölçüden fiyat seçmez");
    const t500sCheck=(await market(seller,{productId:t500s.id})).result.check;
    assert.deepEqual([t500sCheck.status,t500sCheck.total,t500sCheck.seller,t500sCheck.link],["found",59900,"Mağaza 43","https://magaza3.example/ev-207"],JSON.stringify(t500sCheck));

    // İnceleme 4874559305: Türkçe büyük harfli adres ve URL kodlu /İLETİŞİM yolu D1'e ve toplu okumaya geçmez; ad korunur.
    ev207.rows=[{source:"Örnek Mağaza · ATATÜRK MAHALLESİ, İSMET İNÖNÜ CADDESİ, DAİRE 4",price:"₺720,00",extracted_price:720,
      delivery:"+₺29,00 kargo",title:"Termos X123 500 ml",link:"https://magaza.example/urun/termos-x123/%C4%B0LET%C4%B0%C5%9E%C4%B0M"}];
    const upper=(await market(seller,{productId:termos.id})).result.check;
    assert.deepEqual([upper.status,upper.total,upper.seller,upper.link],["found",74900,"Örnek Mağaza",null],JSON.stringify(upper));
    const upperRow=await db.prepare("SELECT * FROM market_checks WHERE owner=? AND physical_product_id=?").bind(seller,termos.id).first();
    const upperList=(await market(seller)).result;
    assert.deepEqual([upperRow.seller,upperRow.link],["Örnek Mağaza",null]);
    assert.deepEqual(upperList.checks.filter(c=>c.productId===termos.id).map(c=>[c.seller,c.link]),[["Örnek Mağaza",null]]);
    for(const [where,text] of [["D1",JSON.stringify(upperRow)],["GET /api/market",JSON.stringify(upperList)]])
      for(const bad of ["ATATÜRK","MAHALLES","İNÖNÜ","CADDES","DAİRE","%C4%B0LET","İLETİŞİM","iletisim"])assert.equal(text.includes(bad),false,`${where} içinde ${bad}`);

    // #100 Teklif detayları ve Piyasa fiyatına eşitle: ₺700 + ₺30 ve ₺750 + ₺0 → ₺730, ₺750; kargosuz ve farklı varyant girmez.
    ev207.mode="ok";
    const atPrice=await read(seller);
    assert.equal((await direct(seller,{action:"set-price",id:card.id,revision:atPrice.revision,price:78000})).status,200);
    ev207.rows=[{source:"Mağaza B",price:"₺750,00",extracted_price:750,delivery:"Ücretsiz kargo"},{source:"Mağaza A",price:"₺700,00",extracted_price:700,delivery:"+₺30,00 kargo"},
      {source:"Kargosuz",price:"₺650,00",extracted_price:650},{source:"Set",price:"₺599,00",extracted_price:599,delivery:"Ücretsiz kargo",title:"Taş seramik kupa EV-207 6'lı set"}];
    const detailed=(await market(seller,{productId:card.id})).result.check;
    assert.equal(detailed.total,73000);
    assert.deepEqual(detailed.offers,[{seller:"Mağaza A",price:70000,shipping:3000,total:73000,link:"https://magaza2.example/ev-207"},
      {seller:"Mağaza B",price:75000,shipping:0,total:75000,link:"https://magaza1.example/ev-207"}]);
    const detailCalls=marketRequests.length;
    assert.deepEqual((await market(seller)).result.checks.find(c=>c.productId===card.id).offers,detailed.offers,"detay sayfa yenilemesinde okunur");
    assert.equal(marketRequests.length,detailCalls,"detay okuması sağlayıcıya gitmez");
    const offerRow=await db.prepare("SELECT offers FROM market_checks WHERE owner=? AND physical_product_id=?").bind(seller,card.id).first();
    assert.ok(!offerRow.offers.includes(serpApiKey)&&!offerRow.offers.includes("Kargosuz")&&!offerRow.offers.includes("Set"));
    assert.deepEqual((await market(rival)).result,{checks:[]},"başka kullanıcının teklifleri görünmez");
    // Eşitleme: yanlış tutar ve başka kullanıcı yazamaz; onaylanan tutar kartın fiyatı olur; geçmiş satış değişmez.
    const beforeMatch=await read(seller), shown=detailed.checkRevision;
    assert.ok(Number.isSafeInteger(shown),"özet kontrol kimliğini taşır");
    assert.equal((await direct(seller,{action:"match-market",id:card.id,revision:beforeMatch.revision,total:73000})).status,400,"kontrol kimliği zorunlu");
    assert.equal((await direct(seller,{action:"match-market",id:card.id,revision:beforeMatch.revision,total:72900,check:shown})).status,409);
    assert.equal((await direct(seller,{action:"match-market",id:card.id,revision:beforeMatch.revision,total:73000,check:shown-1})).status,409,"başka kontrol");
    assert.equal((await direct(rival,{action:"match-market",id:card.id,revision:beforeMatch.revision,total:73000,check:shown})).status,404);
    const matchedReply=await direct(seller,{action:"match-market",id:card.id,revision:beforeMatch.revision,total:73000,check:shown});
    assert.equal(matchedReply.status,200,JSON.stringify(matchedReply.result));
    const afterMatch=await read(seller);
    assert.deepEqual([afterMatch.price,afterMatch.quantity,matchedReply.result.revision],[730,beforeMatch.quantity,afterMatch.revision]);
    assert.equal((await direct(seller)).result.panel.orders.find(o=>o.id===sale.id).lines[0].shippedValue,77990,"geçmiş satış değişmez");
    assert.equal((await direct(seller,{action:"match-market",id:card.id,revision:afterMatch.revision,total:73000,check:shown})).status,409,"zaten eşit");
    // Teklif değişirse eski tutarla onay reddedilir; eski revizyonla da yazılmaz. Satır yenilemesi fiyatı değiştirmez.
    ev207.rows=[{source:"Mağaza A",price:"₺690,00",extracted_price:690,delivery:"+₺30,00 kargo"}];
    await new Promise(r=>setTimeout(r,5)); // started_at milisaniyesi her yazmada artmalı
    const lower=(await market(seller,{productId:card.id})).result.check;
    assert.equal(lower.total,72000);
    assert.equal((await read(seller)).price,730,"yenileme satış fiyatına yazmaz");
    assert.equal((await direct(seller,{action:"match-market",id:card.id,revision:afterMatch.revision,total:73000,check:shown})).status,409);
    assert.equal((await direct(seller,{action:"match-market",id:card.id,revision:beforeMatch.revision,total:72000,check:lower.checkRevision})).status,409);
    assert.equal((await direct(seller,{action:"match-market",id:card.id,revision:afterMatch.revision,total:72000,check:lower.checkRevision})).status,200);
    // İnceleme 4886598605: Mağaza A ₺735 ücretsiz kargo → ikinci oturumda Mağaza B ₺715 + ₺20; toplam aynı, eski onay 409.
    ev207.rows=[{source:"Mağaza A",price:"₺735,00",extracted_price:735,delivery:"Ücretsiz kargo"}];
    await new Promise(r=>setTimeout(r,5)); // started_at milisaniyesi her yazmada artmalı
    const sameA=(await market(seller,{productId:card.id})).result.check;
    ev207.rows=[{source:"Mağaza B",price:"₺715,00",extracted_price:715,delivery:"+₺20,00 kargo"}];
    await new Promise(r=>setTimeout(r,5)); // started_at milisaniyesi her yazmada artmalı
    const sameB=(await market(seller,{productId:card.id})).result.check;
    assert.deepEqual([sameA.total,sameB.total,sameB.seller],[73500,73500,"Mağaza B"]);
    assert.ok(sameB.checkRevision>sameA.checkRevision);
    const beforeSame=await read(seller);
    const staleSame=await direct(seller,{action:"match-market",id:card.id,revision:beforeSame.revision,total:73500,check:sameA.checkRevision});
    assert.equal(staleSame.status,409,JSON.stringify(staleSame.result));
    assert.equal((await read(seller)).price,720,"eski onay fiyatı yazmaz");
    assert.equal((await market(seller)).result.checks.find(c=>c.productId===card.id).checkRevision,sameB.checkRevision,"409 sonrası okuma yeni kontrolü verir");
    assert.equal((await direct(seller,{action:"match-market",id:card.id,revision:beforeSame.revision,total:73500,check:sameB.checkRevision})).status,200);
    assert.equal((await read(seller)).price,735);
    // Sütundan önce yazılmış kayıt: özet görünür, detay null.
    await db.prepare("UPDATE market_checks SET offers=NULL WHERE owner=? AND physical_product_id=?").bind(seller,card.id).run();
    const legacy=(await market(seller)).result.checks.find(c=>c.productId===card.id);
    assert.deepEqual([legacy.total,legacy.offers],[73500,null]);

    // #100 Excel'den stok yükleme: mutlak sayım, revizyon, yeniden denemede tekrar yok, yeni kart tek, başka kullanıcı yok.
    const counted=await read(seller), next=crypto.randomUUID(), newId=crypto.randomUUID();
    const plan=[{row:2,kind:"count",id:card.id,sku:"EV-207",revision:counted.stock.revision,balance:counted.quantity,quantity:30,next},
      {row:3,kind:"create",id:newId,sku:"YN-100",name:"Yeni bardak",barcode:"0012345678905",quantity:0}];
    const imported=await direct(seller,{action:"import-stock",rows:plan});
    assert.equal(imported.status,200,JSON.stringify(imported.result));
    assert.deepEqual(imported.result.imported.map(r=>[r.row,r.status,!!r.repeated]),[[2,"counted",false],[3,"created",false]]);
    const afterImport=await read(seller);
    // #112: Excel satırı hedef adettir; artı sayım farkının kaynağı ve değeri bilinmediğinden ortalama maliyet bekler.
    assert.deepEqual([afterImport.quantity,afterImport.price,afterImport.unitCost,afterImport.stock.costState,afterImport.revision],[30,735,null,"unknown",next]);
    const fresh=(await direct(seller)).result.panel.products.find(p=>p.sku==="YN-100");
    assert.deepEqual([fresh.id,fresh.barcode,fresh.quantity,fresh.price,fresh.unitCost],[newId,"0012345678905",0,0,null]);
    const again=await direct(seller,{action:"import-stock",rows:plan});
    assert.deepEqual(again.result.imported.map(r=>[r.status,r.repeated]),[["counted",true],["created",true]]);
    assert.equal((await read(seller)).quantity,30,"yeniden deneme sayımı tekrarlamaz");
    assert.equal((await direct(seller)).result.panel.products.filter(p=>p.sku==="YN-100").length,1);
    const stale=await direct(seller,{action:"import-stock",rows:[{row:2,kind:"count",id:card.id,sku:"EV-207",revision:counted.revision,balance:23,quantity:5,next:crypto.randomUUID()}]});
    assert.deepEqual(stale.result.imported.map(r=>r.status),["conflict"]);
    const foreign=await direct(rival,{action:"import-stock",rows:[{row:2,kind:"count",id:card.id,sku:"EV-207",revision:next,balance:30,quantity:1,next:crypto.randomUUID()}]});
    assert.deepEqual(foreign.result.imported.map(r=>r.status),["error"]);
    const taken=await direct(seller,{action:"import-stock",rows:[{row:4,kind:"create",id:crypto.randomUUID(),sku:"YN-100",name:"Başka",barcode:"",quantity:1}]});
    assert.deepEqual(taken.result.imported.map(r=>r.status),["conflict"]);
    assert.equal((await read(seller)).quantity,30);
    assert.equal((await direct(seller,{action:"import-stock",rows:[...plan,{...plan[0],row:9}]})).status,400,"aynı parçada tekrar eden SKU");
    // İnceleme 4886598593: önizlemeden sonra barkod aynı kullanıcının başka SKU'suna bağlandıysa yeni kart açılmaz; satır
    // sonucu çakışmadır. Aynı planın tekrarı önceki başarılı satırı yinelemez. Başka kullanıcının barkodu engel değildir.
    const lateRows=[{row:5,kind:"create",id:crypto.randomUUID(),sku:"YN-500",name:"Geç kart",barcode:"0012345678936",quantity:2},
      {row:6,kind:"create",id:crypto.randomUUID(),sku:"YN-501",name:"Diğer",barcode:"0012345678943",quantity:1}];
    assert.equal((await direct(seller,{action:"add-product",id:crypto.randomUUID(),sku:"BASKA-500",name:"Başka oturum",barcode:"0012345678936",quantity:1,price:100,totalCost:"100"})).status,200);
    assert.equal((await direct(rival,{action:"add-product",id:crypto.randomUUID(),sku:"RAKIP-501",name:"Rakip",barcode:"0012345678943",quantity:1,price:100,totalCost:"100"})).status,200);
    const lateReply=await direct(seller,{action:"import-stock",rows:lateRows});
    assert.equal(lateReply.status,200,JSON.stringify(lateReply.result));
    assert.deepEqual(lateReply.result.imported.map(r=>[r.row,r.status]),[[5,"conflict"],[6,"created"]]);
    assert.match(lateReply.result.imported[0].message,/SKU BASKA-500/);
    const lateAgain=await direct(seller,{action:"import-stock",rows:lateRows});
    assert.deepEqual(lateAgain.result.imported.map(r=>[r.status,!!r.repeated]),[["conflict",false],["created",true]]);
    const sellerCards=(await direct(seller)).result.panel.products;
    assert.equal(sellerCards.filter(p=>p.barcode==="0012345678936").length,1,"aynı barkoda ikinci kart yok");
    assert.deepEqual([sellerCards.some(p=>p.sku==="YN-500"),sellerCards.filter(p=>p.sku==="YN-501").length],[false,1]);

    // #102 Tolerans aralığı: kullanıcı + fiziki kart bazında kalıcı; başka kart ve kullanıcı etkilenmez; eşzamanlı kayıt 409.
    const tolCard=await read(seller);
    assert.equal(tolCard.tolerance,null,"eski kart varsayılanla okunur");
    const tolSaved=await direct(seller,{action:"set-tolerance",id:card.id,revision:null,lowerBp:300,upperBp:800});
    assert.equal(tolSaved.status,200,JSON.stringify(tolSaved.result));
    const tolRead=await read(seller);
    assert.deepEqual([tolRead.tolerance,tolRead.price,tolRead.revision],[{lowerBp:300,upperBp:800,revision:tolSaved.result.revision},tolCard.price,tolCard.revision],
      "yeniden okumada korunur; fiyat ve kart revizyonu değişmez");
    assert.ok((await direct(seller)).result.panel.products.filter(p=>p.id!==card.id).every(p=>p.tolerance===null),"diğer kartlar varsayılan");
    assert.equal((await direct(seller,{action:"set-tolerance",id:card.id,revision:null,lowerBp:100,upperBp:100})).status,409,"ikinci oturum eski durumla");
    assert.equal((await direct(rival,{action:"set-tolerance",id:card.id,revision:null,lowerBp:100,upperBp:100})).status,404,"başka kullanıcının kartı");
    assert.equal((await direct(rival,{action:"reset-tolerance",id:card.id,revision:tolSaved.result.revision})).status,404);
    assert.equal((await direct(seller,{action:"set-tolerance",id:card.id,revision:tolSaved.result.revision,lowerBp:10001,upperBp:1})).status,400);
    const tolUpdated=await direct(seller,{action:"set-tolerance",id:card.id,revision:tolSaved.result.revision,lowerBp:250,upperBp:1250});
    assert.equal(tolUpdated.status,200);
    assert.equal((await direct(seller,{action:"reset-tolerance",id:card.id,revision:tolSaved.result.revision})).status,409,"eski revizyonla silinmez");
    assert.equal((await direct(seller,{action:"reset-tolerance",id:card.id,revision:tolUpdated.result.revision})).status,200);
    assert.equal((await read(seller)).tolerance,null,"varsayılana döndü");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM price_tolerances WHERE owner=?").bind(seller).first()).n,0);
  }

  // #104 Sipariş faturası, paket kargosu ve ortak gönderim kuyruğu: D1 kaydı, özel R2 PDF, sahiplik, revizyon ve tekil iş.
  {
    const ffUser="fulfillment-qa", ffRival="fulfillment-rival";
    const ff=(user,payload,requestOrigin)=>api(user,payload,requestOrigin,"fulfillment");
    const headersFor=user=>user?{"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"}:{};
    // Gerçek, açılabilir PDF (nesne konumları ve startxref hesaplanır). İçerik akışı ASCII işaret taşır (PDF dizesi Latin-1
    // dışı karakteri doğrudan taşımaz); doğrulama geri okunan baytların yüklenenle aynı olmasıdır.
    const pdfBytes=text=>{
      assert.match(text,/^[\x20-\x7e]*$/,"PDF işareti ASCII olmalı");
      const stream="BT /F1 18 Tf 72 770 Td ("+text+") Tj ET";
      const objs=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        "<< /Length "+Buffer.byteLength(stream,"latin1")+" >>\nstream\n"+stream+"\nendstream","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
      let out="%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";const offsets=[];
      objs.forEach((o,i)=>{offsets.push(Buffer.byteLength(out,"latin1"));out+=(i+1)+" 0 obj\n"+o+"\nendobj\n";});
      const xref=Buffer.byteLength(out,"latin1");
      out+="xref\n0 "+(objs.length+1)+"\n0000000000 65535 f \n"+offsets.map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("");
      out+="trailer\n<< /Size "+(objs.length+1)+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
      return Buffer.from(out,"latin1");
    };
    const upload=async (user,target,revision,bytes,{type="application/pdf",requestOrigin=origin,name="Fatura.pdf"}={})=>{
      const res=await mf.dispatchFetch(origin+"/api/fulfillment/file?"+new URLSearchParams({...target,revision:revision??"",name}),{method:"POST",
        headers:{...headersFor(user),Origin:requestOrigin,"Content-Type":type},body:bytes});
      return {status:res.status,result:await res.json()};
    };
    const openPdf=async (user,target)=>{
      const res=await mf.dispatchFetch(origin+"/api/fulfillment/file?"+new URLSearchParams(target),{headers:headersFor(user)});
      const bytes=Buffer.from(await res.arrayBuffer());
      return {status:res.status,type:res.headers.get("content-type"),cache:res.headers.get("cache-control"),bytes,text:bytes.toString("latin1")};
    };
    const r2Keys=async ()=>(await (await mf.getR2Bucket("BUCKET")).list()).objects.map(o=>o.key).sort();
    // İki mağaza, aynı sipariş numarası; 4301'de iki paket.
    shopFixtures.set("4301",{quantity:1,orders:[tracked("4301","ff-a","Shipped",{orderNumber:"DUP-1"}),tracked("4301","ff-b","Created",{orderNumber:"DUP-1",cargoTrackingNumber:null})]});
    shopFixtures.set("4302",{quantity:1,orders:[tracked("4302","ff-c","Created",{orderNumber:"DUP-1",cargoTrackingNumber:null})]});
    for(const account of ["4301","4302"])
      assert.equal((await links(ffUser,{action:"connect",channel:"trendyol",values:{account,key:"fixture-key",secret:"fixture-secret"}})).status,200);
    const A={channel:"trendyol",account:"4301",order:"DUP-1"}, B={channel:"trendyol",account:"4302",order:"DUP-1"};
    assert.equal((await ff(null)).status,401);
    assert.deepEqual((await ff(ffUser)).result,{invoices:[],packages:[],jobs:[]});
    assert.equal((await ff(ffUser,{action:"set-invoice-number",...A,revision:null,number:"F-1"},"https://evil.example")).status,403);
    assert.equal((await ff(ffUser,{action:"set-invoice-number",...A,revision:null,number:"-bozuk"})).status,400);
    assert.equal((await ff(ffRival,{action:"set-invoice-number",...A,revision:null,number:"F-1"})).status,404,"başka kullanıcının mağazası");
    // Numara ve PDF ayrı kaydedilir.
    const numbered=await ff(ffUser,{action:"set-invoice-number",...A,revision:null,number:"F-2026-1"});
    assert.equal(numbered.status,200,JSON.stringify(numbered.result));
    const inv1=numbered.result.invoices[0];
    assert.deepEqual([inv1.account,inv1.order,inv1.number,inv1.file],["4301","DUP-1","F-2026-1",null]);
    assert.equal((await ff(ffUser,{action:"set-invoice-number",...A,revision:null,number:"F-X"})).status,409,"ikinci oturum eski durumla");
    assert.equal((await upload(ffUser,A,inv1.revision,Buffer.from("<html>"))).status,400,"PDF imzası yok");
    assert.equal((await upload(ffUser,A,inv1.revision,pdfBytes("x"),{type:"text/html"})).status,415);
    assert.equal((await upload(ffUser,A,inv1.revision,Buffer.alloc(5*1024*1024+10,0x25))).status,413);
    assert.equal((await upload(ffUser,A,inv1.revision,pdfBytes("x"),{requestOrigin:"https://evil.example"})).status,403);
    assert.equal((await upload(ffRival,A,null,pdfBytes("x"))).status,404,"başka kullanıcı yükleyemez");
    const uploaded=await upload(ffUser,A,inv1.revision,pdfBytes("ilk belge"));
    assert.equal(uploaded.status,200,JSON.stringify(uploaded.result));
    const inv2=uploaded.result.invoices[0];
    assert.deepEqual([inv2.number,inv2.file.name,inv2.file.size],["F-2026-1","Fatura.pdf",pdfBytes("ilk belge").length]);
    assert.equal(JSON.stringify(uploaded.result).includes("invoices/"),false,"depo anahtarı yanıtta yok");
    const opened=await openPdf(ffUser,A);
    assert.deepEqual([opened.status,opened.type,opened.cache],[200,"application/pdf","private, no-store"]);
    assert.ok(opened.bytes.equals(pdfBytes("ilk belge")),"geri okunan baytlar yüklenenle aynı");
    assert.match(opened.text,/ilk belge/);
    // Yetkisiz erişim: başka kullanıcı, aynı numaralı başka mağaza, oturumsuz.
    assert.equal((await openPdf(ffRival,A)).status,404);
    assert.equal((await openPdf(ffUser,B)).status,404,"aynı numaralı başka mağaza siparişi belgeyi açmaz");
    assert.equal((await openPdf(null,A)).status,401);
    // Başarısız değiştirme (eski revizyon, geçersiz dosya): önceki belge açılır, yarım nesne kalmaz.
    const keysBefore=await r2Keys();
    assert.equal((await upload(ffUser,A,inv1.revision,pdfBytes("eski revizyon"))).status,409);
    assert.equal((await upload(ffUser,A,inv2.revision,Buffer.from("bozuk"))).status,400);
    assert.match((await openPdf(ffUser,A)).text,/ilk belge/);
    assert.deepEqual(await r2Keys(),keysBefore,"reddedilen yükleme depoda nesne bırakmaz");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM invoice_file_cleanup WHERE owner=?").bind(ffUser).first()).n,0);
    // Başarılı değiştirme: yeni belge açılır, eski nesne silinir.
    const replaced=await upload(ffUser,A,inv2.revision,pdfBytes("ikinci belge"),{name:"Ekim faturası.pdf"});
    assert.equal(replaced.status,200);
    assert.match((await openPdf(ffUser,A)).text,/ikinci belge/);
    assert.equal((await r2Keys()).length,keysBefore.length,"eski nesne silindi");
    // İnceleme 4897655024: geçerli PDF'den sonra kesik PDF (yalnız başlık, yarım dosya, %%EOF'suz) 4xx; revizyon ve belge değişmez.
    const good=pdfBytes("ikinci belge"), current=replaced.result.invoices[0], keysNow=await r2Keys();
    for(const cut of [Buffer.from("%PDF-"),good.subarray(0,Math.floor(good.length/2)),good.subarray(0,good.length-8)]){
      const attempt=await upload(ffUser,A,current.revision,cut);
      assert.ok(attempt.status>=400&&attempt.status<500,"kesik PDF reddedilir: "+cut.length+" bayt → "+attempt.status);
    }
    const afterCut=(await ff(ffUser)).result.invoices.find(r=>r.account==="4301");
    assert.deepEqual([afterCut.revision,afterCut.file.size],[current.revision,good.length],"kayıt revizyonu ve dosya korunur");
    assert.ok((await openPdf(ffUser,A)).bytes.equals(good),"önceki belge bayt bayt aynı açılır");
    assert.deepEqual(await r2Keys(),keysNow,"kesik dosya depoya yazılmaz");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM invoice_file_cleanup").first()).n,0);
    // Paketler: iki kanal paketi ayrı takip; başka mağazanın paketi bağlanmaz; kanal paketi varken panel paketi yok.
    const pkg=(target,id,revision,delivery,carrier,tracking)=>ff(ffUser,{action:"save-package",...target,id,revision,delivery,carrier,tracking});
    const pa=await pkg(A,"ch:ff-a",null,"cargo","Aras Kargo","PANEL0001");
    const pb=await pkg(A,"ch:ff-b",null,"cargo","MNG Kargo","PANEL0002");
    assert.equal(pb.status,200,JSON.stringify(pb.result));
    assert.deepEqual(pb.result.packages.map(p=>[p.id,p.tracking]).sort(),[["ch:ff-a","PANEL0001"],["ch:ff-b","PANEL0002"]]);
    assert.equal((await pkg(A,"ch:ff-c",null,"cargo",null,"PANEL0003")).status,404);
    assert.equal((await pkg(A,null,null,"cargo",null,null)).status,409);
    assert.equal((await pkg(B,"ch:ff-c",null,"handover",null,null)).status,200,"elden teslim; takip aranmaz");
    // Kanal aktarımı elle girilen bilgiyi ezmez; başka oturumun güncel kaydının üzerine yazılmaz.
    const storeRev=async account=>(await links(ffUser)).result.channels.find(c=>c.label===account).revision;
    shopFixtures.get("4301").orders=[tracked("4301","ff-a","Delivered",{orderNumber:"DUP-1",cargoTrackingNumber:"KANAL-9"}),tracked("4301","ff-b","Shipped",{orderNumber:"DUP-1"})];
    assert.equal((await links(ffUser,{action:"sync",channel:"trendyol",account:"4301",revision:await storeRev("4301")})).status,200);
    const afterSync=(await ff(ffUser)).result;
    assert.deepEqual(afterSync.packages.filter(p=>p.account==="4301").map(p=>[p.id,p.tracking]).sort(),[["ch:ff-a","PANEL0001"],["ch:ff-b","PANEL0002"]]);
    assert.equal(afterSync.invoices.find(r=>r.account==="4301").number,"F-2026-1");
    const aRev=pa.result.packages.find(p=>p.id==="ch:ff-a").revision;
    const newer=await pkg(A,"ch:ff-a",aRev,"cargo","Aras Kargo","PANEL1111");
    assert.equal(newer.status,200);
    assert.equal((await pkg(A,"ch:ff-a",aRev,"cargo","Aras Kargo","PANEL2222")).status,409);
    assert.equal((await ff(ffUser)).result.packages.find(p=>p.id==="ch:ff-a").tracking,"PANEL1111");
    // Ortak gönderim kuyruğu: aynı hedef ve revizyon tek iş; doğru mağaza/sipariş/paket; yeni revizyon eskisini geçersiz kılar.
    const invRev=replaced.result.invoices.find(r=>r.account==="4301").revision;
    const writesBefore=stockWrites.length;
    const ask=(target,kind,pkgId,revision,user=ffUser)=>ff(user,{action:"request-dispatch",...target,kind,package:pkgId,revision});
    const [j1,j2]=await Promise.all([ask(A,"invoice",null,invRev),ask(A,"invoice",null,invRev)]);
    assert.deepEqual([j1.status,j2.status],[200,200],JSON.stringify([j1.result,j2.result]));
    assert.equal(j1.result.job.id,j2.result.job.id);
    assert.deepEqual([j1.result.repeated,j2.result.repeated].sort(),[false,true]);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM dispatch_jobs WHERE owner=? AND kind='invoice'").bind(ffUser).first()).n,1);
    assert.deepEqual([j1.result.job.account,j1.result.job.order,j1.result.job.package,j1.result.job.status],["4301","DUP-1",null,"queued"]);
    const bRev=(await ff(ffUser)).result.packages.find(p=>p.id==="ch:ff-b").revision;
    const tj=await ask(A,"tracking","ch:ff-b",bRev);
    assert.deepEqual([tj.status,tj.result.job.package,tj.result.job.kind],[200,"ch:ff-b","tracking"]);
    assert.equal((await ask(B,"invoice",null,invRev)).status,409,"başka mağazanın siparişinde kayıt yok");
    assert.equal((await ask(B,"tracking","ch:ff-c",(await ff(ffUser)).result.packages.find(p=>p.id==="ch:ff-c").revision)).status,422,"elden teslimde gönderilecek takip yok");
    assert.equal((await ask(A,"invoice",null,invRev,ffRival)).status,404);
    const renumbered=await ff(ffUser,{action:"set-invoice-number",...A,revision:invRev,number:"F-2026-2"});
    assert.equal(renumbered.result.jobs.find(j=>j.id===j1.result.job.id).status,"superseded");
    assert.equal(renumbered.result.jobs.find(j=>j.id===tj.result.job.id).status,"queued");
    assert.equal((await ask(A,"invoice",null,invRev)).status,409,"eski revizyon için iş açılmaz");
    assert.deepEqual((await ff(ffRival)).result,{invoices:[],packages:[],jobs:[]},"kuyruk ve kayıtlar yetkili kullanıcıya sınırlı");
    assert.equal(stockWrites.length,writesBefore,"gönderim talebi mağazaya yazmaz");
    // İnceleme 4897655026: Shopify gönderileri gerçek fulfillment kimlikleriyle ayrı düzenlenir. Kimlik siparişin aktarımındaki
    // veya canlı kanal ayrıntısındaki gönderi olmalı; başka siparişin veya bilinmeyen gönderi 404.
    const shopConnect=await links(ffUser,{action:"connect",channel:"shopify",values:{account:"ff-shop.myshopify.com",key:"fixture-key",secret:"fixture-secret"}});
    assert.equal(shopConnect.status,200,JSON.stringify(shopConnect.result));
    const shopStore=(await links(ffUser)).result.channels.find(c=>c.channel==="shopify");
    assert.deepEqual(shopStore.orders.find(o=>o.number==="#501").shipments,
      [{id:"gid://shopify/Fulfillment/5011",trackingNumber:"1Z5011",carrier:"UPS"},{id:"gid://shopify/Fulfillment/5012"}],"aktarım gönderileri taşır");
    const six=shopStore.orders.find(o=>o.number==="#503");
    assert.deepEqual([six.shipments.length,six.shipmentsMore,shopStore.orders.find(o=>o.number==="#501").shipmentsMore],[5,true,undefined],
      "altıncı gönderi aktarımda işaretlenir");
    const S={channel:"shopify",account:"ff-shop.myshopify.com",order:"gid://shopify/Order/501"};
    const detailsBefore=shopifyDetailRequests.length;
    const s1=await pkg(S,"ch:gid://shopify/Fulfillment/5011",null,"cargo","UPS","1Z5011B");
    const s2=await pkg(S,"ch:gid://shopify/Fulfillment/5012",null,"cargo","Aras Kargo","ARAS5012");
    assert.deepEqual([s1.status,s2.status],[200,200],JSON.stringify(s2.result));
    assert.equal(shopifyDetailRequests.length,detailsBefore,"aktarımda bulunan gönderi için kanal çağrısı yok");
    assert.deepEqual(s2.result.packages.filter(p=>p.channel==="shopify").map(p=>[p.id,p.tracking]),
      [["ch:gid://shopify/Fulfillment/5011","1Z5011B"],["ch:gid://shopify/Fulfillment/5012","ARAS5012"]]);
    const s3=await pkg(S,"ch:gid://shopify/Fulfillment/5013",null,"cargo",null,"PTT5013");
    assert.equal(s3.status,200,"canlı ayrıntıdaki yeni gönderi doğrulanır");
    assert.deepEqual(shopifyDetailRequests.slice(detailsBefore),["gid://shopify/Order/501"]);
    assert.equal((await pkg(S,"ch:gid://shopify/Fulfillment/5021",null,"cargo",null,"X12345")).status,404,"başka siparişin gönderisi");
    assert.equal((await pkg(S,"ch:gid://shopify/Fulfillment/9999",null,"cargo",null,"X12345")).status,404,"siparişe ait olmayan kimlik");
    assert.equal((await pkg(S,null,null,"cargo",null,"X12345")).status,409,"gönderisi olan Shopify siparişine panel paketi açılmaz");
    assert.equal((await ff(ffRival,{action:"save-package",...S,id:"ch:gid://shopify/Fulfillment/5011",revision:null,delivery:"cargo",carrier:null,tracking:null})).status,404);
    const shopRec=s3.result.packages.find(p=>p.id==="ch:gid://shopify/Fulfillment/5013");
    assert.equal((await ask(S,"tracking",shopRec.id,shopRec.revision)).result.job.package,"ch:gid://shopify/Fulfillment/5013");
    // İnceleme 4897655030: paketsiz n11 siparişi → panel takibi → aktarımda kanal paketi gelir: panel kaydı okunur, düzenlenir, kaldırılır;
    // hiçbir kanal paketine kendiliğinden bağlanmaz. Aktarım, mağaza satırının anlık görüntüsü değiştirilerek taklit edilir.
    const n11Order=id=>({id,number:"N-55",channel:"n11",at:Date.now()-3_600_000,status:"shipped",amount:100,currency:"TRY",raw:"",title:"Kupa",sku:"N-1"});
    const n11Snapshot=id=>JSON.stringify({orders:[n11Order(id)],products:[],partial:false});
    await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)")
      .bind(ffUser,"n11","5501","opaque-fixture",n11Snapshot("direct:N-55"),Date.now(),crypto.randomUUID()).run();
    const N={channel:"n11",account:"5501",order:"N-55"};
    const manual55=await pkg(N,null,null,"cargo","Yurtiçi Kargo","YK550001");
    assert.equal(manual55.status,200,JSON.stringify(manual55.result));
    const p55=manual55.result.packages.find(p=>p.channel==="n11");
    await db.prepare("UPDATE channels SET snapshot=? WHERE owner=? AND channel='n11' AND label='5501'").bind(n11Snapshot("778"),ffUser).run();
    const kept55=(await ff(ffUser)).result.packages.filter(p=>p.channel==="n11");
    assert.deepEqual(kept55.map(p=>[p.id,p.source,p.tracking]),[[p55.id,"panel","YK550001"]],"panel kaydı okunur; kanal paketine bağlanmaz");
    assert.equal((await pkg(N,null,null,"cargo",null,"YK550002")).status,409,"yeni panel paketi açılmaz");
    const edited55=await pkg(N,p55.id,p55.revision,"cargo","Yurtiçi Kargo","YK550003");
    assert.equal(edited55.status,200,"mevcut panel kaydı düzenlenir");
    assert.equal((await pkg(N,"ch:778",null,"cargo","n11 Kargo","N11778")).status,200,"doğru kanal paketine ayrıca girilir");
    assert.equal((await pkg(N,"ch:779",null,"cargo",null,"N11779")).status,404);
    const e55=edited55.result.packages.find(p=>p.id===p55.id);
    assert.equal((await ff(ffUser,{action:"remove-package",...N,id:p55.id,revision:e55.revision})).status,200,"panel kaydı kaldırılır");
    // Doğrudan satış: mağaza yok; panel paketi elle eklenir, kuyruğa iş açılmaz.
    const ffProduct={action:"add-product",id:crypto.randomUUID(),sku:"FF-1",name:"Fatura ürünü",barcode:"",quantity:3,price:10000,totalCost:"12000"};
    assert.equal((await direct(ffUser,ffProduct)).status,200);
    const ffSale={action:"sell",id:crypto.randomUUID(),source:{channel:"manual",account:"İşletme stoğu"},currency:"TRY",
      date:new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date()),lines:[{productId:ffProduct.id,units:1,price:10000,vatBp:2000,unitCost:4000}]};
    assert.equal((await direct(ffUser,ffSale)).status,200);
    const M={channel:"manual",account:"",order:ffSale.id};
    assert.equal((await ff(ffRival,{action:"save-package",...M,id:null,revision:null,delivery:"cargo",carrier:null,tracking:null})).status,404);
    const manualPkg=await ff(ffUser,{action:"save-package",...M,id:null,revision:null,delivery:"cargo",carrier:"PTT Kargo",tracking:"PTT123456"});
    assert.equal(manualPkg.status,200,JSON.stringify(manualPkg.result));
    const mp=manualPkg.result.packages.find(p=>p.channel==="manual");
    assert.match(mp.id,/^pn:/);
    assert.equal((await ask(M,"tracking",mp.id,mp.revision)).status,422);
    const manualBytes=pdfBytes("elden satis DS-1");
    const manualPdf=await upload(ffUser,M,null,manualBytes);
    assert.equal(manualPdf.status,200,JSON.stringify(manualPdf.result));
    const manualOpened=await openPdf(ffUser,M);
    assert.equal(manualOpened.status,200);
    assert.ok(manualOpened.bytes.equals(manualBytes),"doğrudan satış PDF'i bayt bayt aynı açılır");
    assert.match(manualOpened.text,/elden satis DS-1/);
    assert.equal((await openPdf(ffRival,M)).status,404);
    assert.equal((await ff(ffUser,{action:"remove-package",...M,id:mp.id,revision:mp.revision})).status,200);
  }

  // #106 Doğrudan satış iptali: tek atomik iptal kaydı, stoğa dönüş (10 → 8 → 10 / 8), tekrar ve eşzamanlı istek, başka hesap,
  // bağı çözülemeyen eski kayıt, rapor görünümü, fatura/kargo kilidi ve R2 yükleme/iptal yarışı.
  {
    const cUser="cancel-qa", cRival="cancel-rival";
    const realPdf=text=>{
      const stream="BT /F1 18 Tf 72 770 Td ("+text+") Tj ET";
      const objs=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        "<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
      let out="%PDF-1.4\n";const offsets=[];
      objs.forEach((o,i)=>{offsets.push(out.length);out+=(i+1)+" 0 obj\n"+o+"\nendobj\n";});
      const xref=out.length;
      out+="xref\n0 "+(objs.length+1)+"\n0000000000 65535 f \n"+offsets.map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("");
      return Buffer.from(out+"trailer\n<< /Size "+(objs.length+1)+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n","latin1");
    };
    const product={action:"add-product",id:crypto.randomUUID(),sku:"IPT-106",name:"İptal kupası",barcode:"",quantity:10,price:22950,totalCost:"100000"};
    assert.equal((await direct(cUser,product)).status,200);
    const qty=r=>r.result.panel.products.find(p=>p.id===product.id).quantity;
    const sell=async ()=>{
      const sale={action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date,
        lines:[{productId:product.id,units:2,price:22950,vatBp:2000,unitCost:10000}]};
      const r=await direct(cUser,sale);
      assert.equal(r.status,200,JSON.stringify(r.result));
      return {sale,reply:r};
    };
    const cancel=(user,id,restock,reason="Müşteri teslim almadı")=>direct(user,{action:"cancel-sale",id,reason,restock});
    const first=await sell();
    assert.equal(qty(first.reply),8);
    // Geçersiz komut, başka hesap, olmayan satış.
    assert.equal((await direct(cUser,{action:"cancel-sale",id:first.sale.id,reason:"Neden"})).status,400,"stok kararı zorunlu");
    assert.equal((await cancel(cUser,first.sale.id,true,"  ")).status,400,"neden zorunlu");
    assert.equal((await cancel(cRival,first.sale.id,true)).status,404);
    assert.equal((await cancel(cUser,crypto.randomUUID(),true)).status,404);
    // Eşzamanlı iki oturum, aynı içerik: tek iptal, stok bir kez artar.
    const [a,b]=await Promise.all([cancel(cUser,first.sale.id,true),cancel(cUser,first.sale.id,true)]);
    assert.deepEqual([a.status,b.status],[200,200],JSON.stringify([a.result,b.result]));
    assert.deepEqual([a.result.repeated,b.result.repeated].sort(),[false,true]);
    const after=await direct(cUser);
    assert.equal(qty(after),10,"10 → 8 → 10");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM direct_sale_cancellations WHERE owner=?").bind(cUser).first()).n,1);
    const order=after.result.panel.orders.find(o=>o.id===first.sale.id);
    assert.deepEqual([order.status,order.amount,order.at<=Date.now(),order.cancellation.restock,order.cancellation.gross],["cancelled",459,true,true,45900]);
    assert.deepEqual(order.lines.map(l=>[l.units,l.sales,l.ordered]),[[0,0,0]],"aktif adet ve satış sıfır");
    // Farklı stok kararı veya neden: 409, ilk kayıt değişmez, güncel panel döner.
    const differ=await cancel(cUser,first.sale.id,false);
    assert.equal(differ.status,409);
    assert.equal(differ.result.panel.orders.find(o=>o.id===first.sale.id).cancellation.restock,true);
    assert.equal((await cancel(cUser,first.sale.id,true,"Başka neden")).status,409);
    assert.equal(qty(await direct(cUser)),10);
    // Özgün satış isteğinin tekrarı iptali geri almaz.
    const replay=await direct(cUser,first.sale);
    assert.equal(replay.status,200);
    assert.deepEqual([qty(replay),replay.result.panel.orders.find(o=>o.id===first.sale.id).status],[10,"cancelled"]);
    // İnceleme 4898082474: panel okuması stok ve iptali tek veritabanı görünümünden döner. Eşzamanlı iptal sırasında her
    // yanıt yalnız (aktif, 8) veya (iptal, 10) olabilir.
    for(let round=0;round<4;round++){
      const pending=await sell();
      const replies=await Promise.all([direct(cUser),cancel(cUser,pending.sale.id,true),direct(cUser),direct(cUser),direct(cUser)]);
      for(const r of replies.filter((_,i)=>i!==1)){
        const o=r.result.panel.orders.find(x=>x.id===pending.sale.id);
        const pair=[o.status,qty(r)];
        assert.ok(JSON.stringify(pair)===JSON.stringify(["delivered",8])||JSON.stringify(pair)===JSON.stringify(["cancelled",10]),
          "karışık panel görünümü: "+JSON.stringify(pair));
      }
    }
        // İnceleme 4898177993: toplam geçmişi 2 MB'ı aşan kullanıcıda panel okunur (satışlar tek metin alanına toplanmaz) ve
    // eşzamanlı iptal yine tek görünüm verir.
    {
      const bulkUser="cancel-bulk-qa";
      const bulkProduct={...product,id:crypto.randomUUID(),quantity:5000};
      assert.equal((await direct(bulkUser,bulkProduct)).status,200);
      const filler="K".repeat(1800), at0=Date.now()-86_400_000;
      const rows=Array.from({length:1200},(_,i)=>db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
        .bind(bulkUser,crypto.randomUUID(),"bulk","manual","İşletme stoğu","TRY",at0+i,JSON.stringify([{productId:bulkProduct.id,physicalProductId:bulkProduct.id,
          units:1,price:100,vatBp:2000,unitCost:null,name:filler,sku:"IPT-106",barcode:""}])));
      for(let i=0;i<rows.length;i+=100)await db.batch(rows.slice(i,i+100));
      // #112: bu satırlar eski sürümün (defter öncesi) yazdığı satışları temsil eder. Kartın defteri silinir; ilk okumada açılış
      // eski hesapla (alınan − satışlar) yeniden kurulur (geçişten sonra açılmamış kart yolu, ensureBalances).
      await db.batch([db.prepare("DELETE FROM stock_movements WHERE owner=?").bind(bulkUser),db.prepare("DELETE FROM stock_balances WHERE owner=?").bind(bulkUser)]);
      const total=(await db.prepare("SELECT SUM(LENGTH(lines)) AS n FROM direct_sales WHERE owner=?").bind(bulkUser).first()).n;
      assert.ok(total>2_000_000,"geçmiş 2 MB'ı aşıyor: "+total);
      const big=await direct(bulkUser);
      assert.equal(big.status,200,JSON.stringify(big.result).slice(0,200));
      assert.deepEqual([big.result.panel.orders.length,big.result.panel.products[0].quantity],[1200,5000-1200]);
      const live={action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date,lines:[{productId:bulkProduct.id,units:2,price:22950,vatBp:2000,unitCost:10000}]};
      assert.equal((await direct(bulkUser,live)).status,200);
      const replies=await Promise.all([direct(bulkUser),direct(bulkUser,{action:"cancel-sale",id:live.id,reason:"Toplu test",restock:true}),direct(bulkUser)]);
      for(const r of [replies[0],replies[2]]){
        assert.equal(r.status,200);
        const o=r.result.panel.orders.find(x=>x.id===live.id), q=r.result.panel.products[0].quantity;
        assert.ok((o.status==="delivered"&&q===5000-1202)||(o.status==="cancelled"&&q===5000-1200),"karışık görünüm: "+o.status+" "+q);
      }
      assert.equal(replies[1].status,200);
    }
    // Eşzamanlı farklı kararlar: yalnız biri yazılır.
    const second=await sell();
    assert.equal(qty(second.reply),8);
    const race=await Promise.all([cancel(cUser,second.sale.id,true),cancel(cUser,second.sale.id,false)]);
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
    const winner=race.find(r=>r.status===200);
    assert.equal(qty(await direct(cUser)),winner.result.panel.orders.find(o=>o.id===second.sale.id).cancellation.restock?10:8);
    // Stoğa dönüşsüz iptal: 10 → 8 → 8. Eski sayım formu (bakiye 8) iptal sonrası da geçerli; dönüşlü iptal sonrası 409.
    const base=qty(await direct(cUser));
    const third=await sell();
    assert.equal(qty(third.reply),base-2);
    const card=third.reply.result.panel.products.find(p=>p.id===product.id);
    assert.equal((await cancel(cUser,third.sale.id,false)).status,200);
    assert.equal(qty(await direct(cUser)),base-2,"stoğa dönüşsüz iptalde stok değişmez");
    const fourth=await sell();
    const staleCard=fourth.reply.result.panel.products.find(p=>p.id===product.id);
    assert.equal((await cancel(cUser,fourth.sale.id,true)).status,200);
    assert.equal((await direct(cUser,{action:"count-stock",id:product.id,revision:staleCard.stock.revision,balance:staleCard.quantity,quantity:0})).status,409,
      "iptalden önce açılmış sayım formu güncel bakiyeyi ezmez");
    assert.ok(card.revision);
    // Bağı çözülemeyen eski mağaza kaynaklı satış: stoğa dönüşlü iptal hiçbir kalemi yazmadan 422; dönüşsüz iptal kullanılabilir.
    const legacy=crypto.randomUUID();
    await db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
      .bind(cUser,legacy,"legacy","trendyol","4101","TRY",Date.now()-86_400_000,JSON.stringify([
        {productId:"old-listing",units:1,price:10000,vatBp:2000,unitCost:null,name:"Eski",sku:"IPT-106",barcode:""}])).run();
    const before=qty(await direct(cUser));
    const legacyRestock=await cancel(cUser,legacy,true);
    assert.equal(legacyRestock.status,422,JSON.stringify(legacyRestock.result));
    assert.equal(qty(await direct(cUser)),before,"SKU üzerinden tahminle stok eklenmez");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM direct_sale_cancellations WHERE owner=? AND sale_id=?").bind(cUser,legacy).first()).n,0);
    assert.equal((await cancel(cUser,legacy,false)).status,200);
    // Fatura ve kargo: PDF yüklü, paketli satış iptal edilir; kayıtlar ve PDF baytları korunur, yeni yazmalar 409.
    const sold=await sell();
    const T={channel:"manual",account:"",order:sold.sale.id};
    const ff=payload=>api(cUser,payload,origin,"fulfillment");
    const hdr=u=>({"oai-authenticated-user-id":u,"oai-authenticated-user-email":u+"@example.test"});
    const upload=async (target,revision,bytes)=>{
      const res=await mf.dispatchFetch(origin+"/api/fulfillment/file?"+new URLSearchParams({...target,revision:revision??"",name:"Fatura.pdf"}),
        {method:"POST",headers:{...hdr(cUser),Origin:origin,"Content-Type":"application/pdf"},body:bytes});
      return {status:res.status,result:await res.json()};
    };
    const openPdf=async (user,target)=>{
      const res=await mf.dispatchFetch(origin+"/api/fulfillment/file?"+new URLSearchParams(target),{headers:hdr(user)});
      return {status:res.status,bytes:Buffer.from(await res.arrayBuffer())};
    };
    const numbered=await ff({action:"set-invoice-number",...T,revision:null,number:"F-106"});
    assert.equal(numbered.status,200,JSON.stringify(numbered.result));
    const pdf=realPdf("Iptal edilen satis");
    const up=await upload(T,numbered.result.invoices.find(r=>r.order===T.order).revision,pdf);
    assert.equal(up.status,200,JSON.stringify(up.result));
    const pk=await ff({action:"save-package",...T,id:null,revision:null,delivery:"cargo",carrier:"PTT Kargo",tracking:"PTT106106"});
    assert.equal(pk.status,200);
    const inv=pk.result.invoices.find(r=>r.order===T.order), pp=pk.result.packages.find(r=>r.order===T.order);
    assert.equal((await cancel(cUser,sold.sale.id,true)).status,200);
    const keysBefore=(await (await mf.getR2Bucket("BUCKET")).list()).objects.map(o=>o.key).sort();
    const late=[
      await ff({action:"set-invoice-number",...T,revision:inv.revision,number:"F-107"}),
      await ff({action:"save-package",...T,id:pp.id,revision:pp.revision,delivery:"handover",carrier:null,tracking:null}),
      await ff({action:"remove-package",...T,id:pp.id,revision:pp.revision}),
      await ff({action:"save-package",...T,id:null,revision:null,delivery:"cargo",carrier:null,tracking:null}),
      await upload(T,inv.revision,realPdf("Yeni belge")),
    ];
    assert.deepEqual(late.map(r=>r.status),[409,409,409,409,409],JSON.stringify(late.map(r=>r.result)));
    assert.match(late[0].result.error,/Satış iptal edildi/);
    assert.deepEqual((await (await mf.getR2Bucket("BUCKET")).list()).objects.map(o=>o.key).sort(),keysBefore,"iptal sonrası yükleme depoya nesne bırakmaz");
    const read=(await ff()).result;
    const kept=read.invoices.find(r=>r.order===T.order);
    assert.deepEqual([kept.number,kept.revision,kept.file.size,read.packages.find(r=>r.order===T.order).tracking],["F-106",inv.revision,pdf.length,"PTT106106"]);
    const opened=await openPdf(cUser,T);
    assert.equal(opened.status,200);
    assert.ok(opened.bytes.equals(pdf),"PDF baytları korunur ve sahibine açılır");
    assert.equal((await openPdf(cRival,T)).status,404);
    // R2 yükleme / iptal yarışı: hangisi önce yazılırsa yazılsın, kayda bağlı olmayan nesne veya bekleyen temizlik kalmaz.
    const raced=await sell();
    const R={channel:"manual",account:"",order:raced.sale.id};
    const [racedUpload,racedCancel]=await Promise.all([upload(R,null,realPdf("Yaris")),cancel(cUser,raced.sale.id,false)]);
    assert.equal(racedCancel.status,200);
    assert.ok([200,409].includes(racedUpload.status),JSON.stringify(racedUpload.result));
    const referenced=(await db.prepare("SELECT file_key FROM order_invoices WHERE file_key IS NOT NULL").all()).results.map(r=>r.file_key).sort();
    assert.deepEqual((await (await mf.getR2Bucket("BUCKET")).list()).objects.map(o=>o.key).sort(),referenced,"R2'de yalnız kayda bağlı nesneler");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM invoice_file_cleanup").first()).n,0);
    assert.equal((await upload(R,null,realPdf("Sonra"))).status,409,"iptal sonrası yükleme reddedilir");
  }

  // ── #112 Fiziki stokta hareketli ağırlıklı ortalama: D1 defteri, tek yazıcı, açılış ve rapor ─────────────────────────────
  {
    const legacyUnits=async owner=>Object.fromEntries((await db.prepare(`
      WITH du AS (SELECT COALESCE(json_extract(l.value,'$.physicalProductId'),CASE WHEN s.source_channel='manual' THEN json_extract(l.value,'$.productId') END) AS pid,
        SUM(json_extract(l.value,'$.units')) AS n FROM direct_sales s, json_each(s.lines) l WHERE s.owner=?1
        AND NOT EXISTS (SELECT 1 FROM direct_sale_cancellations c WHERE c.owner=s.owner AND c.sale_id=s.id AND c.restock=1) GROUP BY 1),
      su AS (SELECT product_id AS pid, SUM(units) AS n FROM shop_stock_sales WHERE owner=?1 GROUP BY 1)
      SELECT p.id, p.received_units-COALESCE(du.n,0)-COALESCE(su.n,0) AS legacy, b.units AS ledger FROM direct_products p
      LEFT JOIN du ON du.pid=p.id LEFT JOIN su ON su.pid=p.id LEFT JOIN stock_balances b ON b.owner=p.owner AND b.product_id=p.id WHERE p.owner=?1`)
      .bind(owner).all()).results.map(r=>[r.id,[r.legacy,r.ledger]]));
    const parity=async owner=>{for(const [id,[legacy,ledger]] of Object.entries(await legacyUnits(owner)))assert.equal(ledger,legacy,"eski hesap ↔ defter "+owner+" "+id);};
    const wUser="wac-qa", rival="wac-rival";
    const product={action:"add-product",id:crypto.randomUUID(),sku:"WAC-1",name:"Ağırlıklı ürün",barcode:"",quantity:10,price:100000,totalCost:"600000"};
    assert.equal((await direct(wUser,product)).status,200);
    const card=async()=>(await direct(wUser)).result.panel.products.find(p=>p.id===product.id);
    const sellW=(id,units,date0=date)=>direct(wUser,{action:"sell",id,source:physical,currency:"TRY",date:date0,lines:[{productId:product.id,units,price:100000,vatBp:0,unitCost:1}]});
    const s1=crypto.randomUUID(),s2=crypto.randomUUID();
    assert.equal((await sellW(s1,4)).status,200);
    let c=await card();
    assert.equal((await direct(wUser,{action:"add-stock",id:product.id,revision:c.stock.revision,requestId:crypto.randomUUID(),units:5,totalCost:"400000"})).status,200);
    c=await card();
    assert.deepEqual([c.quantity,c.stock.value,c.unitCost],[11,"760000",69091]);
    const sold=await sellW(s2,2);
    assert.equal(sold.status,200,JSON.stringify(sold.result));
    const wPanel=sold.result.panel;
    c=wPanel.products.find(p=>p.id===product.id);
    assert.deepEqual([c.quantity,c.stock.value,c.unitCost],[9,"621818",69091],"kalan 9 adet 6.218,18 TL");
    const alloc=id=>wPanel.stock.allocations.find(a=>a.ref===id);
    assert.deepEqual([alloc(s1).cost,alloc(s2).cost],["240000","138182"],"ilk satış 2.400 TL sabit; ikinci 1.381,82 TL");
    // D1: bakiye, hareket ve satış aynı işlemde; hareketler değişmez ve sıralı.
    const rows=(await db.prepare("SELECT kind,units,value_minor,cost_minor,cost_state,source_ref,units_after,value_after FROM stock_movements WHERE owner=? AND product_id=? ORDER BY seq")
      .bind(wUser,product.id).all()).results;
    assert.deepEqual(rows.map(r=>[r.kind,r.units,r.cost_minor,r.units_after,r.value_after]),
      [["opening",10,null,10,"600000"],["sale",-4,"240000",6,"360000"],["receipt",5,null,11,"760000"],["sale",-2,"138182",9,"621818"]]);
    const balanceRow=await db.prepare("SELECT units,value_minor,cost_state,seq FROM stock_balances WHERE owner=? AND product_id=?").bind(wUser,product.id).first();
    assert.deepEqual([balanceRow.units,balanceRow.value_minor,balanceRow.cost_state,balanceRow.seq],[9,"621818","known",4]);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM stock_write_guard").first()).n,0,"koruma satırı kalmaz");
    await parity(wUser);
    // Hareketler sayfalı ve yalnız sahibine; düzeltme önizlemesi yazmaz.
    const moves=await api(wUser,null,origin,"direct-sales?movements="+product.id);
    assert.deepEqual([moves.status,moves.result.items.map(m=>m.kind),moves.result.next],[200,["sale","receipt","sale","opening"],null]);
    assert.deepEqual((await api(rival,null,origin,"direct-sales?movements="+product.id)).result.items,[],"başka kullanıcı hareket okuyamaz");
    assert.equal((await api(wUser,null,origin,"direct-sales?movements=not-a-uuid")).status,400);
    assert.equal((await api(rival,null,origin,"direct-sales?simulate="+product.id)).status,404);
    assert.equal((await direct(rival,{action:"revalue-stock",id:product.id,revision:c.stock.revision,value:"1",note:"Başka hesap"})).status,404,"başka kullanıcı yazamaz");
    assert.equal((await direct(rival,{action:"return-stock",allocation:alloc(s2).key,requestId:crypto.randomUUID(),units:1,sellable:true,note:"Başka hesap"})).status,404);
    assert.equal((await card()).stock.value,"621818");
    // Yarıda kesilen işlem: hareket yazımı başarısız olursa satış, bakiye ve tahsis yazılmaz (tek D1 batch'i geri alınır).
    const failing=crypto.randomUUID();
    await db.prepare(`CREATE TRIGGER qa_fail_112 BEFORE INSERT ON stock_movements WHEN NEW.source_ref='${failing}' BEGIN SELECT RAISE(ABORT,'qa failure'); END`).run();
    const broken=await sellW(failing,1);
    assert.equal(broken.status,503,JSON.stringify(broken.result));
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM direct_sales WHERE owner=? AND id=?").bind(wUser,failing).first()).n,0);
    assert.deepEqual([(await card()).quantity,(await card()).stock.value],[9,"621818"],"stok ve maliyet önceki durumda");
    await db.prepare("DROP TRIGGER qa_fail_112").run();
    assert.equal((await sellW(failing,1)).status,200,"aynı istek yeniden denenince yazılır");
    assert.equal((await sellW(failing,1)).status,200,"tekrar tek düşüm");
    assert.equal((await card()).quantity,8);
    // Paralel satış ve alım: aynı son adedi iki satış tüketemez; çakışan alım güncel önizleme ister.
    c=await card();
    const race=await Promise.all([sellW(crypto.randomUUID(),8),sellW(crypto.randomUUID(),8),
      direct(wUser,{action:"add-stock",id:product.id,revision:c.stock.revision,requestId:crypto.randomUUID(),units:1,totalCost:"100"})]);
    const sellOk=race.slice(0,2).filter(r=>r.status===200).length;
    assert.ok(sellOk<=1&&(await card()).quantity>=0,"son adet iki kez tüketilmez: "+JSON.stringify(race.map(r=>r.status)));
    if(race[2].status===409)assert.ok(race[2].result.current,"çakışan alım güncel önizlemeyle döner");
    await parity(wUser);
    // Geçmiş tarihli elden satış: olay tarihinden sonra alım varsa bugünkü ortalama atanmaz (inceleme); düzeltme önizlenir.
    const lateUser="wac-late",late={...product,id:crypto.randomUUID(),sku:"WAC-LATE"};
    assert.equal((await direct(lateUser,late)).status,200);
    const lateCard=async()=>(await direct(lateUser)).result.panel.products.find(p=>p.id===late.id);
    const yesterday=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date(Date.now()-86_400_000));
    // Kartın açılışı bugün; dünkü satış açılıştan önce olduğundan yalnız bekler (çözüm açılış değerinin mutabakatını ister).
    const lateSale=await direct(lateUser,{action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date:yesterday,lines:[{productId:late.id,units:2,price:100000,vatBp:0}]});
    assert.equal(lateSale.status,200);
    const lateAlloc=lateSale.result.panel.stock.allocations[0];
    assert.deepEqual([lateAlloc.state,lateAlloc.cost,(await lateCard()).stock.costState,(await lateCard()).quantity],["review",null,"review",8]);
    const preview=await api(lateUser,null,origin,"direct-sales?simulate="+late.id);
    assert.equal(preview.status,200);
    assert.equal(preview.result.pending,1);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=?").bind(lateUser).first()).n,2,"önizleme yazmaz");

    // Pazaryeri: aynı fiziki havuz; yalnız yeni doğrulanmış adet farkı çıkış ve ayrı tahsis alır; paket değişimi tekrar düşmez.
    const shopUser="wac-shop";
    const shopCard={...product,id:crypto.randomUUID(),sku:"WAC-SHOP"};
    assert.equal((await direct(shopUser,shopCard)).status,200);
    let sc=(await direct(shopUser)).result.panel.products[0];
    assert.equal((await direct(shopUser,{action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date,lines:[{productId:shopCard.id,units:4,price:100000,vatBp:0}]})).status,200);
    sc=(await direct(shopUser)).result.panel.products[0];
    assert.equal((await direct(shopUser,{action:"add-stock",id:shopCard.id,revision:sc.stock.revision,requestId:crypto.randomUUID(),units:5,totalCost:"400000"})).status,200);
    const shopOrder=(id,extra={})=>({shipmentPackageId:id,orderNumber:"TY-112",orderDate:Date.now()+3*3600000,currencyCode:"TRY",
      shipmentPackageStatus:"Created",lines:[{lineId:"1",stockCode:"WAC-SHOP",quantity:2,lineUnitPrice:1200,vatRate:20}],...extra});
    shopFixtures.set("4401",{quantity:11,orders:[shopOrder("pkg-112")]});
    shopFixtures.set("4402",{quantity:11,orders:[shopOrder("pkg-212")]});
    const shopLinks=(payload)=>api(shopUser,payload,origin,"channels");
    assert.equal((await shopLinks({action:"connect",channel:"trendyol",values:{account:"4401",key:"k",secret:"s"}})).status,200);
    let shopPanel=(await direct(shopUser)).result.panel;
    const shopAlloc=shopPanel.stock.allocations.find(a=>a.source==="shop");
    assert.deepEqual([shopAlloc.channel,shopAlloc.account,shopAlloc.ref,shopAlloc.units,shopAlloc.cost],["trendyol","4401","TY-112",2,"138182"]);
    assert.deepEqual([shopPanel.products[0].quantity,shopPanel.products[0].stock.value],[9,"621818"]);
    // Yeniden aktarım ve paket değişimi: aynı sipariş tekrar düşmez.
    shopFixtures.set("4401",{quantity:9,orders:[shopOrder("pkg-112-b",{originPackageIds:["pkg-112"]})]});
    const store=(await shopLinks()).result.channels.find(x=>x.label==="4401");
    assert.equal((await shopLinks({action:"sync",channel:"trendyol",account:"4401",revision:store.revision})).status,200);
    shopPanel=(await direct(shopUser)).result.panel;
    assert.deepEqual([shopPanel.products[0].quantity,shopPanel.stock.allocations.filter(a=>a.source==="shop").length],[9,1]);
    // Aynı görünen sipariş numarası başka mağazada ayrıdır.
    assert.equal((await shopLinks({action:"connect",channel:"trendyol",values:{account:"4402",key:"k",secret:"s"}})).status,200);
    shopPanel=(await direct(shopUser)).result.panel;
    assert.deepEqual([shopPanel.products[0].quantity,shopPanel.stock.allocations.filter(a=>a.source==="shop").map(a=>a.account).sort()],[7,["4401","4402"]]);
    // Siparişler (sunucu sipariş kârı) aynı tahsisi kullanır; satıcı kargosu kaydı aynı satırlardan.
    const freight=await api(shopUser,{action:"save",channel:"trendyol",account:"4401",currency:"TRY",kind:"freight",key:"pkg-112-b",effective:0,amount:10000},origin,"management");
    assert.equal(freight.status,200,JSON.stringify(freight.result));
    const profits=await api(shopUser,{action:"order-profits"},origin,"management");
    const chargeOf=Object.entries(profits.result.charges).find(([k])=>k.includes("pkg-112-b"))[1];
    assert.deepEqual([chargeOf.goodsCost,chargeOf.sellerShipping,chargeOf.costSource.kinds],[138182,10000,["stock"]]);
    // Depoya dönüş: satılabilir 1 adet orijinal maliyet payıyla; satılamayan 1 adet stok kaybı; açık adedi aşamaz.
    const retKey=shopPanel.stock.allocations.find(a=>a.account==="4401").key;
    const ret=await direct(shopUser,{action:"return-stock",allocation:retKey,requestId:crypto.randomUUID(),units:1,sellable:true,note:"İade teslim alındı"});
    assert.equal(ret.status,200,JSON.stringify(ret.result));
    const afterReturn=ret.result.panel;
    assert.deepEqual([afterReturn.products[0].quantity,afterReturn.stock.allocations.find(a=>a.key===retKey).returnedCost],[8,"69091"]);
    assert.equal((await direct(shopUser,{action:"return-stock",allocation:retKey,requestId:crypto.randomUUID(),units:2,sellable:false,note:"Fazla adet"})).status,422);
    const lost=await direct(shopUser,{action:"return-stock",allocation:retKey,requestId:crypto.randomUUID(),units:1,sellable:false,note:"Hasarlı"});
    assert.deepEqual([lost.status,lost.result.panel.products[0].quantity,lost.result.panel.stock.loss.total],[200,8,"69091"]);
    await parity(shopUser);

    // Açılış geçişi: eski sürümün yazdığı kayıtlar (bakiye yok) migration ile eski hesapla mutabık açılır; tekrar çalıştırılabilir.
    const legacyUser="wac-legacy",lp=crypto.randomUUID(),lq=crypto.randomUUID(),lr=crypto.randomUUID();
    await db.batch([
      db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(legacyUser,lp,crypto.randomUUID(),"LEG-1","Eski maliyetli","",12,Date.now()-86_400_000,1000,60000),
      db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(legacyUser,lq,crypto.randomUUID(),"LEG-2","Eski maliyetsiz","",5,Date.now()-86_400_000,1000,null),
      db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(legacyUser,lr,crypto.randomUUID(),"LEG-3","Açık","",1,Date.now()-86_400_000,1000,100),
      db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
        .bind(legacyUser,crypto.randomUUID(),"h","manual","İşletme stoğu","TRY",Date.now()-3600000,JSON.stringify([{productId:lp,physicalProductId:lp,units:3,price:1000,vatBp:0,unitCost:60000,name:"x",sku:"LEG-1",barcode:""}])),
      db.prepare("INSERT INTO shop_stock_sales (owner,channel,account,order_number,product_id,units) VALUES (?,?,?,?,?,?)").bind(legacyUser,"trendyol","9","O-1",lp,2),
      db.prepare("INSERT INTO shop_stock_sales (owner,channel,account,order_number,product_id,units) VALUES (?,?,?,?,?,?)").bind(legacyUser,"trendyol","9","O-2",lr,3),
    ]);
    // 0019'un yeniden çalıştırılabilir açılış kısmı (şema ifadeleri hariç: pazaryeri işareti, bakiye ve açılış hareketi).
    const migration=(await readFile("drizzle/0019_stock_ledger.sql","utf8")).split("--> statement-breakpoint").map(x=>x.trim())
      .filter(x=>x&&!/^(CREATE|ALTER)\b/.test(x));
    for(let run=0;run<2;run++)for(const statement of migration)await db.prepare(statement).run();
    const opened=(await db.prepare("SELECT b.product_id AS id,b.units,b.value_minor AS v,b.cost_state AS st,(SELECT COUNT(*) FROM stock_movements m WHERE m.owner=b.owner AND m.product_id=b.product_id) AS n FROM stock_balances b WHERE owner=? ORDER BY 1")
      .bind(legacyUser).all()).results;
    const byId=Object.fromEntries(opened.map(r=>[r.id,[r.units,r.v,r.st,r.n]]));
    assert.deepEqual([byId[lp],byId[lq],byId[lr]],[[7,"420000","known",1],[5,null,"unknown",1],[-2,null,"unknown",1]],"açılış eski hesapla mutabık; tek açılış");
    await parity(legacyUser);
    const legacyPanel=(await direct(legacyUser)).result.panel;
    const lpCard=legacyPanel.products.find(x=>x.id===lp);
    assert.deepEqual([lpCard.quantity,lpCard.unitCost,lpCard.stock.legacyOpening],[7,60000,true],"Eski kayıttan açılış doğrulama bekler");
    assert.deepEqual([legacyPanel.products.find(x=>x.id===lr).shortage,legacyPanel.products.find(x=>x.id===lr).stock.costState],[2,"unknown"]);

    // ── İnceleme 4899727145: depoya dönüşte son 1 açık adedin eşzamanlı kabulü (farklı istek kimlikleri). A okur ve bekletilir,
    // B aynı adedi kabul edip yazar, A eski özetle devam eder: yalnız tek dönüş/kayıp hareketi oluşmalı.
    {
      const pauseUser="wac-pause",pc={...product,id:crypto.randomUUID(),sku:"WAC-P"};
      assert.equal((await direct(pauseUser,pc)).status,200);
      shopFixtures.set("4501",{quantity:10,orders:[{...shopOrder("pkg-p"),orderNumber:"TY-P",lines:[{lineId:"1",stockCode:"WAC-P",quantity:1,lineUnitPrice:1200,vatRate:20}]}]});
      assert.equal((await api(pauseUser,{action:"connect",channel:"trendyol",values:{account:"4501",key:"k",secret:"s"}},origin,"channels")).status,200);
      const key=(await direct(pauseUser)).result.panel.stock.allocations.find(a=>a.source==="shop").key;
      await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
      await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES ('return_stock','armed')").run();
      const a=direct(pauseUser,{action:"return-stock",allocation:key,requestId:crypto.randomUUID(),units:1,sellable:true,note:"İade A"});
      for(let i=0;i<500&&(await db.prepare("SELECT state FROM qa_pause WHERE point='return_stock'").first()).state!=="held";i++)await new Promise(r=>setTimeout(r,10));
      assert.equal((await db.prepare("SELECT state FROM qa_pause WHERE point='return_stock'").first()).state,"held","A okudu ve bekliyor");
      const b=await direct(pauseUser,{action:"return-stock",allocation:key,requestId:crypto.randomUUID(),units:1,sellable:false,note:"İade B"});
      assert.equal(b.status,200,JSON.stringify(b.result));
      await db.prepare("UPDATE qa_pause SET state='released' WHERE point='return_stock'").run();
      const aDone=await a;
      assert.ok([409,422].includes(aDone.status),"A eski özetle yazamaz: "+aDone.status+" "+JSON.stringify(aDone.result));
      const returns=(await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=? AND kind IN ('return','loss')").bind(pauseUser).first()).n;
      assert.equal(returns,1,"son 1 adet için tek dönüş/kayıp hareketi");
      const pPanel=(await direct(pauseUser)).result.panel;
      assert.deepEqual([pPanel.stock.allocations[0].returnedUnits,pPanel.stock.allocations[0].lostUnits,pPanel.products[0].quantity],[0,1,9]);
      await db.prepare("DROP TABLE qa_pause").run();
      await parity(pauseUser);
    }

    // ── İnceleme 4899727151: migration ile yayın arasında eski sürüm yazımları. 10 adet → migration → eski sürüm +5 →
    // açılış ifadeleri yeniden → yeni kod: eski hesap ve defter 15'te mutabık. Ardından geri dönüş: yeni kod yazdıktan sonra
    // eski sürüm satış/iptal/sayım/pazaryeri tüketimi yazar; yeniden yayında hepsi deftere bir kez aktarılır.
    {
      const gap="wac-gap",g=crypto.randomUUID(),g2=crypto.randomUUID(),now=Date.now();
      const oldInsertProduct=(id,sku,received,cost)=>db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(gap,id,crypto.randomUUID(),sku,sku,"",received,now-86_400_000,1000,cost);
      const oldAddStock=(id,units)=>db.prepare("UPDATE direct_products SET received_units=received_units+?,revision=? WHERE owner=? AND id=?").bind(units,crypto.randomUUID(),gap,id);
      const oldSale=(saleId,id,units,cost,at=now)=>db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
        .bind(gap,saleId,"old","manual","İşletme stoğu","TRY",at,JSON.stringify([{productId:id,physicalProductId:id,units,price:1000,vatBp:0,unitCost:cost,name:"x",sku:"GAP",barcode:""}]));
      const oldCancel=(saleId,restock)=>db.prepare("INSERT INTO direct_sale_cancellations (owner,sale_id,reason,restock,cancelled_at) VALUES (?,?,?,?,?)").bind(gap,saleId,"Eski iptal",restock?1:0,Date.now());
      const oldShop=(order,id,units)=>db.prepare("INSERT INTO shop_stock_sales (owner,channel,account,order_number,product_id,units) VALUES (?,?,?,?,?,?) ON CONFLICT(owner,channel,account,order_number,product_id) DO UPDATE SET units=MAX(units,excluded.units)")
        .bind(gap,"trendyol","9",order,id,units);
      const ledger=async id=>(await db.prepare("SELECT units,value_minor AS v FROM stock_balances WHERE owner=? AND product_id=?").bind(gap,id).first());
      await db.batch([oldInsertProduct(g,"GAP",10,60000),oldInsertProduct(g2,"GAP-2",4,null)]);
      for(const statement of migration)await db.prepare(statement).run();
      assert.deepEqual(await ledger(g),{units:10,v:"600000"},"migration açılışı 10");
      await oldAddStock(g,5).run();
      for(const statement of migration)await db.prepare(statement).run();
      assert.deepEqual([(await legacyUnits(gap))[g][0],(await ledger(g)).units],[15,10],"inceleme bulgusu: yeniden çalıştırma tek başına defteri ilerletmez");
      // Yeni kod ilk okumada (ve her yazmadan önce) eski sürüm farkını deftere aktarır.
      let gp=(await direct(gap)).result.panel;
      // İnceleme 4899834672: alış tutarı bilinmeyen eski +5 adet olarak aktarılır; değer bilinmez, havuz mutabakat bekler.
      assert.deepEqual([gp.products.find(x=>x.id===g).quantity,(await ledger(g)).units,(await ledger(g)).v,gp.products.find(x=>x.id===g).stock.costState],
        [15,15,null,"unknown"],"eski +5 adet aktarılır, değer bekler");
      await parity(gap);
      const moves1=(await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=?").bind(gap).first()).n;
      await direct(gap);
      assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=?").bind(gap).first()).n,moves1,"aktarım tekrar etmez");
      // Yeni kod yazar (satış), sonra geri dönüş: eski sürüm satış, iptal (yeni ve eski satış), sayım ve pazaryeri tüketimi yazar.
      const newSale=crypto.randomUUID();
      assert.equal((await direct(gap,{action:"sell",id:newSale,source:physical,currency:"TRY",date,lines:[{productId:g,units:3,price:1000,vatBp:0}]})).status,200);
      const oldS=crypto.randomUUID();
      await db.batch([oldSale(oldS,g,2,1,Date.now()),oldCancel(newSale,true),oldShop("O-9",g,4),oldShop("O-9",g2,1),oldAddStock(g2,-1)]);
      assert.notDeepEqual((await legacyUnits(gap))[g][0],(await ledger(g)).units,"geri dönüşte defter geride");
      gp=(await direct(gap)).result.panel;
      await parity(gap);
      const gs=gp.stock.allocations;
      const oldAlloc=gs.find(x=>x.ref===oldS);
      assert.deepEqual([oldAlloc?.units,oldAlloc?.state,oldAlloc?.reason],[2,"pending","unknown-cost"],"eski sürüm satışı çıkış aldı; havuz mutabakat beklediğinden maliyet bekler (form maliyeti 0,01 kullanılmaz)");
      assert.equal(gs.find(x=>x.ref===newSale).returnedUnits,3,"eski sürümün iptali orijinal maliyetle döndü");
      assert.equal(gs.find(x=>x.source==="shop"&&x.productId===g).units,4,"eski sürümün pazaryeri tüketimi tahsis aldı");
      assert.deepEqual([gp.products.find(x=>x.id===g).quantity,gp.products.find(x=>x.id===g2).quantity],[15-3+3-2-4,4-1-1]);
      const moves2=(await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=?").bind(gap).first()).n;
      await direct(gap);await direct(gap);
      assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=?").bind(gap).first()).n,moves2,"yeniden yayında tek aktarım");
      // Yeni pazaryeri aktarımı eski sürümün kaydettiği adedi ikinci kez düşmez.
      assert.equal((await db.prepare("SELECT ledger_units AS l FROM shop_stock_sales WHERE owner=? AND order_number='O-9' AND product_id=?").bind(gap,g).first()).l,4);
    }

    // ── İnceleme 6314526203 ─────────────────────────────────────────────────────────────────────────────────────────────
    {
      const rep="wac-repeat",x=crypto.randomUUID(),now=Date.now();
      const units=async()=>{const l=(await legacyUnits(rep))[x];return {legacy:l[0],ledger:l[1]};};
      const oldAdd=n=>db.prepare("UPDATE direct_products SET received_units=received_units+?,revision=? WHERE owner=? AND id=?").bind(n,crypto.randomUUID(),rep,x).run();
      await db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(rep,x,crypto.randomUUID(),"REP","REP","",10,now-86_400_000,1000,60000).run();
      for(const statement of migration)await db.prepare(statement).run();
      // 1) 4899834667: 10 → 15 → 10 → 15; her değişimden sonra aktarım; her değişim ayrı hareket, tekrarlar ek hareket yok.
      const steps=[];
      for(const n of [5,-5,5]){
        await oldAdd(n);
        assert.equal((await direct(rep)).status,200);
        const count=(await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=? AND source_type='legacy-sync'").bind(rep).first()).n;
        await direct(rep);await direct(rep);
        assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=? AND source_type='legacy-sync'").bind(rep).first()).n,count,"art arda aktarım ek hareket yok");
        steps.push({...(await units()),moves:count});
      }
      assert.deepEqual(steps,[{legacy:15,ledger:15,moves:1},{legacy:10,ledger:10,moves:2},{legacy:15,ledger:15,moves:3}],"her değişim ayrı işlenir: "+JSON.stringify(steps));
      const repMark=(await db.prepare("SELECT received_mark AS m FROM stock_balances WHERE owner=? AND product_id=?").bind(rep,x).first()).m;
      assert.equal(repMark,15);
      // Kalıcı çakışma: aktarım tamamlanamazsa panel ve mağaza stok eşitlemesi eski defteri güncel kabul etmez.
      await oldAdd(3);
      const nextSeq=(await db.prepare("SELECT seq FROM stock_balances WHERE owner=? AND product_id=?").bind(rep,x).first()).seq;
      await db.prepare("INSERT INTO stock_movements (owner,id,product_id,seq,kind,occurred_at,recorded_at,units,source_type,op_key,request_hash,units_after,state_after) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(rep,crypto.randomUUID(),"qa-blocker",1,"opening",now,now,0,"migration","legacy-received:"+x+":"+nextSeq,"",0,"known").run();
      const blocked=await direct(rep);
      assert.equal(blocked.status,503,"aktarım tamamlanamayınca panel eski bakiyeyi göstermez: "+JSON.stringify(blocked.result).slice(0,120));
      const writesBefore=stockWrites.length;
      const sync=await stockJob(rep,{});
      assert.equal(sync.status,503,"mağaza stok eşitlemesi eski defterle çalışmaz: "+JSON.stringify(sync.result));
      assert.equal(stockWrites.length,writesBefore,"mağazaya adet yazılmadı");
      assert.equal((await direct(rep,{action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date,lines:[{productId:x,units:1,price:1000,vatBp:0}]})).status,503,
        "aktarım tamamlanmadan stok yazılmaz");
      assert.deepEqual(await units(),{legacy:18,ledger:15});
      await db.prepare("DELETE FROM stock_movements WHERE owner=? AND product_id='qa-blocker'").bind(rep).run();
      assert.equal((await direct(rep)).status,200);
      assert.deepEqual(await units(),{legacy:18,ledger:18},"engel kalkınca aktarım tamamlanır");
      await parity(rep);

      // 2) 4899834672: 10 adet / 6.000 TL açılış + belgesiz eski +5 → 15 adet, maliyet bekler; belgeli mutabakattan sonra yeni satış
      //    doğrulanan stok değerinden hesaplanır.
      const val="wac-value",y=crypto.randomUUID();
      await db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(val,y,crypto.randomUUID(),"VAL","VAL","",10,now-86_400_000,1000,60000).run();
      for(const statement of migration)await db.prepare(statement).run();
      assert.deepEqual(await db.prepare("SELECT units,value_minor AS v,cost_state AS st FROM stock_balances WHERE owner=? AND product_id=?").bind(val,y).first(),{units:10,v:"600000",st:"known"});
      await db.prepare("UPDATE direct_products SET received_units=received_units+5,revision=? WHERE owner=? AND id=?").bind(crypto.randomUUID(),val,y).run();
      let vc=(await direct(val)).result.panel.products.find(p=>p.id===y);
      assert.deepEqual([vc.quantity,vc.stock.value,vc.stock.costState,vc.unitCost],[15,null,"unknown",null],"15 adet görünür; maliyet mutabakat bekler");
      const pendingSale=crypto.randomUUID();
      const sold1=await direct(val,{action:"sell",id:pendingSale,source:physical,currency:"TRY",date,lines:[{productId:y,units:1,price:100000,vatBp:0}]});
      assert.equal(sold1.status,200);
      const pa=sold1.result.panel.stock.allocations.find(a=>a.ref===pendingSale);
      assert.deepEqual([pa.state,pa.cost,pa.reason],["pending",null,"unknown-cost"],"mutabakata kadar yeni siparişin maliyeti bekler");
      vc=sold1.result.panel.products.find(p=>p.id===y);
      // Belgeli mutabakat: kalan 14 adet, eski 10 × 600 + yeni 5 × 800 faturası → 4.000 + 6.000... örnek: 14 adet = 9.800,00 TL.
      const reval=await direct(val,{action:"revalue-stock",id:y,revision:vc.stock.revision,value:"980000",note:"Alış faturası A-55 ile mutabakat"});
      assert.equal(reval.status,200,JSON.stringify(reval.result));
      const verifiedSale=crypto.randomUUID();
      const sold2=await direct(val,{action:"sell",id:verifiedSale,source:physical,currency:"TRY",date,lines:[{productId:y,units:2,price:100000,vatBp:0}]});
      const va=sold2.result.panel.stock.allocations.find(a=>a.ref===verifiedSale);
      assert.deepEqual([va.state,va.cost],["final","140000"],"mutabakat sonrası maliyet doğrulanan değerden: 2 × 9.800/14 = 1.400 TL");
      assert.equal(sold2.result.panel.stock.allocations.find(a=>a.ref===pendingSale).state,"pending","mutabakattan önceki satış açık kalır");
      assert.deepEqual([sold2.result.panel.products.find(p=>p.id===y).quantity,sold2.result.panel.products.find(p=>p.id===y).stock.value],[12,"840000"]);
      await parity(val);
    }

    // ── İnceleme 6314682779 ─────────────────────────────────────────────────────────────────────────────────────────────
    {
      const now=Date.now();
      const oldProduct=(owner,id,sku,received)=>db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(owner,id,crypto.randomUUID(),sku,sku,"",received,now-86_400_000,1000,60000);
      const oldAdd=(owner,id,n)=>db.prepare("UPDATE direct_products SET received_units=received_units+?,revision=? WHERE owner=? AND id=?").bind(n,crypto.randomUUID(),owner,id);
      const oldSale=(owner,saleId,id,units,at=now)=>db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
        .bind(owner,saleId,"old","manual","İşletme stoğu","TRY",at,JSON.stringify([{productId:id,physicalProductId:id,units,price:1000,vatBp:0,unitCost:60000,name:"x",sku:"x",barcode:""}]));
      const oldCancel=(owner,saleId,restock)=>db.prepare("INSERT INTO direct_sale_cancellations (owner,sale_id,reason,restock,cancelled_at) VALUES (?,?,?,?,?)").bind(owner,saleId,"Eski iptal",restock?1:0,now);
      const oldShop=(owner,order,id,units)=>db.prepare("INSERT INTO shop_stock_sales (owner,channel,account,order_number,product_id,units) VALUES (?,?,?,?,?,?)").bind(owner,"trendyol","9",order,id,units);
      const count=async(owner,where)=>(await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=? AND "+where).bind(owner).first()).n;

      // 1) 4899978386: A eski farkı okur ve bekletilir → B aynı +5'i (ve eski satış, iptal, pazaryeri tüketimini) işleyip tamamlar →
      //    A devam eder. Defterde tek +5; ara bakiye 20'ye çıkmaz, yapay sayım farkı yok; satış/iptal/pazaryeri birer kez.
      const raceRun=async(owner,writes)=>{
        await db.batch(writes);
        await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
        await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES ('legacy_reconcile','armed')").run();
        const a=direct(owner);
        for(let i=0;i<500&&(await db.prepare("SELECT state FROM qa_pause WHERE point='legacy_reconcile'").first()).state!=="held";i++)await new Promise(r=>setTimeout(r,10));
        assert.equal((await db.prepare("SELECT state FROM qa_pause WHERE point='legacy_reconcile'").first()).state,"held","A eski farkı okudu ve bekliyor");
        const b=await direct(owner);
        assert.equal(b.status,200,"B aktarımı tamamlar");
        await db.prepare("UPDATE qa_pause SET state='released' WHERE point='legacy_reconcile'").run();
        const aDone=await a;
        await db.prepare("DROP TABLE qa_pause").run();
        assert.equal(aDone.status,200,"A güncel görünümle devam eder: "+JSON.stringify(aDone.result).slice(0,160));
      };
      // a) Yalnız eski +5 (incelemedeki sıra).
      const race="wac-race",x=crypto.randomUUID();
      await oldProduct(race,x,"RACE",10).run();
      for(const statement of migration)await db.prepare(statement).run();
      await raceRun(race,[oldAdd(race,x,5)]);
      const raceMoves=(await db.prepare("SELECT kind,units,units_after AS after FROM stock_movements WHERE owner=? ORDER BY seq").bind(race).all()).results;
      assert.deepEqual(raceMoves,[{kind:"opening",units:10,after:10},{kind:"receipt",units:5,after:15}],
        "defterde tek +5; ara 20 ve yapay sayım farkı yok: "+JSON.stringify(raceMoves));
      await parity(race);
      // b) Eski satış, iptal ve pazaryeri tüketimi aynı yarışta: her biri birer kez, pazaryeri işareti tek kez ilerler.
      const race2="wac-race-2",z=crypto.randomUUID(),raceSale=crypto.randomUUID(),cancelSale=crypto.randomUUID();
      await oldProduct(race2,z,"RACE-2",10).run();
      for(const statement of migration)await db.prepare(statement).run();
      await raceRun(race2,[oldSale(race2,raceSale,z,2),oldSale(race2,cancelSale,z,1),oldCancel(race2,cancelSale,true),oldShop(race2,"R-1",z,1)]);
      assert.deepEqual([await count(race2,`kind='sale' AND source_ref='${raceSale}'`),await count(race2,`kind='sale' AND source_ref='${cancelSale}'`),
        await count(race2,`source_type='cancel'`),await count(race2,"kind='sale' AND source_type='shop-order'"),await count(race2,"kind='count'")],[1,1,1,1,0],
        "satış, iptal ve pazaryeri birer kez");
      assert.equal((await db.prepare("SELECT ledger_units AS l FROM shop_stock_sales WHERE owner=?").bind(race2).first()).l,1);
      assert.deepEqual(await legacyUnits(race2),{[z]:[10-2-1,7]});
      await parity(race2);

      // 2) 4899978391: 105 eski satış, 30 eski iptal, 30 pazaryeri satırı ve 17 kartta adet farkı (100 parametre sınırı).
      const bulk="wac-bulk",cards=Array.from({length:17},()=>crypto.randomUUID()),sales=Array.from({length:105},()=>crypto.randomUUID());
      await db.batch(cards.map((id,i)=>oldProduct(bulk,id,"BULK-"+i,300)));
      for(const statement of migration)await db.prepare(statement).run();
      await db.batch([...cards.map(id=>oldAdd(bulk,id,2)),...sales.map((id,i)=>oldSale(bulk,id,cards[0],1,now+i)),
        ...sales.slice(0,30).map((id,i)=>oldCancel(bulk,id,i%2===0)),...Array.from({length:30},(_,i)=>oldShop(bulk,"B-"+i,cards[1],1))]);
      // İlerleme yalnız işlenen kayıtlar için: 30. satışın işlemi engellenir; ilk dilim (25 satış) aynı işlemde işaretiyle yazılır.
      const rid=async saleId=>(await db.prepare("SELECT rowid AS r FROM direct_sales WHERE owner=? AND id=?").bind(bulk,saleId).first()).r;
      await db.prepare("INSERT INTO stock_movements (owner,id,product_id,seq,kind,occurred_at,recorded_at,units,source_type,op_key,request_hash,units_after,state_after) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(bulk,crypto.randomUUID(),"qa-blocker",1,"opening",now,now,0,"migration","sale:"+sales[29]+":"+cards[0],"",0,"known").run();
      assert.equal((await direct(bulk)).status,503,"engellenen dilim tamamlanamaz");
      const marks=await db.prepare("SELECT MIN(direct_mark) AS d, MIN(cancel_mark) AS c FROM stock_balances WHERE owner=?").bind(bulk).first();
      assert.equal(marks.d,await rid(sales[24]),"satış işareti yalnız işlenen ilk 25 satışa kadar ilerledi");
      assert.equal(await count(bulk,"kind='sale' AND source_type='direct-sale'"),25,"işaretle aynı işlemde 25 satış hareketi");
      assert.equal(await count(bulk,"source_type='cancel'"),0,"iptaller satış dilimi bitmeden işlenmez");
      await db.prepare("DELETE FROM stock_movements WHERE owner=? AND product_id='qa-blocker'").bind(bulk).run();
      assert.equal((await direct(bulk)).status,200,"engel kalkınca aktarım kayıpsız tamamlanır");
      assert.deepEqual([await count(bulk,"kind='sale' AND source_type='direct-sale'"),await count(bulk,"source_type='cancel'"),
        await count(bulk,"kind='sale' AND source_type='shop-order'"),await count(bulk,"source_type='legacy-sync'"),await count(bulk,"kind='count'")],
        [105,30,30,17,0],"105 satış, 30 iptal, 30 pazaryeri satırı ve 17 kart farkı birer kez");
      const done=await db.prepare("SELECT MIN(direct_mark) AS d, MIN(cancel_mark) AS c FROM stock_balances WHERE owner=?").bind(bulk).first();
      assert.equal(done.d,await rid(sales[104]));
      await parity(bulk);
      const total=await count(bulk,"1");
      await direct(bulk);await direct(bulk);
      assert.equal(await count(bulk,"1"),total,"tekrar aktarım ek hareket yazmaz");
      // Ortak yazma yolu: 17 kartlı tek satış (17 bakiye koşulu, 17 hareket) tek batch'te yazılır.
      const wide=await direct(bulk,{action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date,lines:cards.map(id=>({productId:id,units:1,price:1000,vatBp:0}))});
      assert.equal(wide.status,200,JSON.stringify(wide.result).slice(0,200));
      await parity(bulk);

      // ── İnceleme 6315048280 (4900313010): belgesiz eski artış ve eski satış aynı aralıkta, ilk yeni okumadan önce birlikte yazılır.
      //    Satış belgelenmiş stoktan önce gerçekleştiği doğrulanamadığından maliyeti bekler; önceden kesinleşmiş tahsis değişmez.
      const alloc=(panel,pred)=>{const a=panel.stock.allocations.find(pred);return a&&[a.units,a.state,a.reason,a.cost];};
      // a) Elden satış: 10 adet / 6.000 TL → eski +5 (tutar yok) → eski 2 adet satış → ilk okuma: 13 adet, satış maliyeti bekler.
      const mix="wac-mix",m=crypto.randomUUID(),mixSale=crypto.randomUUID();
      await oldProduct(mix,m,"MIX",10).run();
      for(const statement of migration)await db.prepare(statement).run();
      await db.batch([oldAdd(mix,m,5),oldSale(mix,mixSale,m,2,Date.now())]);
      const mixPanel=(await direct(mix)).result.panel;
      assert.equal(mixPanel.products.find(p=>p.id===m).quantity,13,"kalan 13 adet");
      assert.deepEqual(alloc(mixPanel,a=>a.ref===mixSale),[2,"pending","unknown-cost",null],"eski satış maliyeti bekler (1.200 TL kesinleşmez)");
      assert.equal(await count(mix,"cost_state='final'"),0,"hiçbir eski çıkış kesinleşmedi");
      await parity(mix);
      // b) Önceden kesinleşmiş yeni sürüm tahsisi + pazaryeri: yeni satış 1 (600 TL, kesin) → eski +5 ve eski pazaryeri 2 adet →
      //    ilk okuma: 12 adet; pazaryeri tahsisi bekler, yeni satış 600 TL kesin kalır.
      const mixShop="wac-mix-shop",n=crypto.randomUUID(),earlier=crypto.randomUUID();
      await oldProduct(mixShop,n,"MIX-S",10).run();
      for(const statement of migration)await db.prepare(statement).run();
      const first=await direct(mixShop,{action:"sell",id:earlier,source:physical,currency:"TRY",date,lines:[{productId:n,units:1,price:1000,vatBp:0}]});
      assert.deepEqual(alloc(first.result.panel,a=>a.ref===earlier),[1,"final",null,"60000"]);
      await db.batch([oldAdd(mixShop,n,5),oldShop(mixShop,"MS-1",n,2)]);
      const msPanel=(await direct(mixShop)).result.panel;
      assert.equal(msPanel.products.find(p=>p.id===n).quantity,12);
      assert.deepEqual(alloc(msPanel,a=>a.source==="shop"&&a.productId===n),[2,"pending","unknown-cost",null],"pazaryeri satışı maliyeti bekler");
      assert.deepEqual(alloc(msPanel,a=>a.ref===earlier),[1,"final",null,"60000"],"önceden kesinleşmiş tahsis korunur");
      await parity(mixShop);
      // c) Birden çok 25'lik dilim: 30 kartta eski +5 (alım farkları iki geçiş sürer) ve 60 eski satış (üç satış dilimi).
      const slices="wac-mix-slices",sc=Array.from({length:30},()=>crypto.randomUUID()),ss=sc.flatMap(id=>[[crypto.randomUUID(),id],[crypto.randomUUID(),id]]);
      await db.batch(sc.map((id,i)=>oldProduct(slices,id,"SL-"+i,10)));
      for(const statement of migration)await db.prepare(statement).run();
      await db.batch([...sc.map(id=>oldAdd(slices,id,5)),...ss.map(([sale,id],i)=>oldSale(slices,sale,id,1,Date.now()+i))]);
      const slPanel=(await direct(slices)).result.panel;
      assert.ok(sc.every(id=>slPanel.products.find(p=>p.id===id).quantity===13),"her kart 13 adet");
      const slAllocs=ss.map(([sale])=>alloc(slPanel,a=>a.ref===sale));
      assert.ok(slAllocs.every(a=>JSON.stringify(a)===JSON.stringify([1,"pending","unknown-cost",null])),"60 eski satışın hepsi maliyet bekler: "+JSON.stringify(slAllocs.find(a=>a?.[1]!=="pending")));
      assert.deepEqual([await count(slices,"kind='sale'"),await count(slices,"source_type='legacy-sync'"),await count(slices,"cost_state IN ('final','review')")],[60,30,0]);
      await parity(slices);
      const slTotal=await count(slices,"1");
      await direct(slices);
      assert.equal(await count(slices,"1"),slTotal,"tekrar aktarım ek hareket yazmaz");
    }
  }

  console.log("PASS Worker and D1 checks for lead time, order history, business expenses (recurring), payout terms, shared stock, order deduplication, marketplace batch readback, authorized job access, store-scoped order details, market search and sale prices (#98), offer details, market price match and Excel stock import (#100), price tolerance (#102), order invoices, package tracking and dispatch queue (#104), direct sale cancellation (#106), weighted average stock cost ledger (#112)");
} finally {
  await mf.dispose();
}
