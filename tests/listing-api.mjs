// #120 Shopify ilan başlığı: Worker + yerel D1 + sahte Shopify Admin API. Doğru mağaza/ürün, başka hesap, çok varyant, izin
// eksikliği, eski önizleme, sağlayıcı hatası, belirsiz yanıt sonrası tekrar, eşzamanlı onay ve salt okunur üye. Önce `npm run build`.
// Gerçek anahtar veya kişisel veri yok; Shopify'a gerçek istek gitmez (outboundService).
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

const example="Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)";
/** Sahte Shopify mağazası: ürünler, mutasyon kayıtları ve hata modları. */
function fakeShop(products){
  // hidden: ürün geçici olarak hiçbir okumada görünmez (belirsiz yanıt sonrası gecikmeli görünürlük); pageSize: SKU arama sayfası.
  return {products:new Map(products.map(p=>[p.id,p])),mutations:[],mode:{},seq:100,searchLag:new Set(),hidden:new Set(),pageSize:50,reads:0};
}
const shops={"test-shop.myshopify.com":fakeShop([
  {id:"gid://shopify/Product/1",title:"Maket bıçağı 18mm 5 li",status:"ACTIVE",handle:"maket-18",variants:[{id:"gid://shopify/ProductVariant/11",sku:"0105-0001-18-PAK5"}]},
  // Gevşek SKU araması bunu da döndürür; yalnız birebir eşleşme kullanılmalı.
  {id:"gid://shopify/Product/2",title:"Maket bıçağı 50'li koli",status:"ACTIVE",handle:"maket-50",variants:[{id:"gid://shopify/ProductVariant/21",sku:"0105-0001-18-PAK50"}]},
  {id:"gid://shopify/Product/3",title:"Cıvata M10",status:"ACTIVE",handle:"civata-m10",variants:[{id:"gid://shopify/ProductVariant/31",sku:"0401-0001-M10X30-PAK10"},
    {id:"gid://shopify/ProductVariant/32",sku:"0401-0001-M10X40-PAK10"}]},
]),"other-shop.myshopify.com":fakeShop([])};
const node=p=>({id:p.id,title:p.title,status:p.status,variantsCount:{count:p.variants.length},variants:{nodes:p.variants.slice(0,3)}});
async function shopify(request){
  const url=new URL(request.url), shop=shops[url.hostname];
  if(!shop)return new Response("unexpected test request",{status:502});
  if(url.pathname==="/admin/oauth/access_token")return Response.json({access_token:"fixture-token"});
  const {query,variables}=await request.json();
  const denied=()=>Response.json({errors:[{message:"Access denied",extensions:{code:"ACCESS_DENIED"}}]});
  if(query.startsWith("query Orders"))return Response.json({data:{orders:{nodes:[],pageInfo:{hasNextPage:false,endCursor:null}}}});
  if(query.startsWith("query Products"))return Response.json({data:{shop:{currencyCode:"TRY"},productVariants:{nodes:[],pageInfo:{hasNextPage:false,endCursor:null}}}});
  const visible=p=>p&&!shop.hidden.has(p.id)?p:null;
  if(query.startsWith("query PanelListingBySku")){
    shop.reads++;
    // scanGate: sıradaki SKU taraması bekletilir (son tarama sürerken panel kartı değiştirilir).
    if(shop.scanGate){const gate=shop.scanGate;shop.scanGate=null;shop.scanHeld=true;await gate;shop.scanHeld=false;}
    const sku=JSON.parse(variables.q.slice(4)), start=variables.cursor?Number(variables.cursor):0;
    if(shop.mode.searchFail&&start>0)return new Response("search failed",{status:500});
    if(shop.mode.searchDown)return new Response("search down",{status:500});
    const all=[...shop.products.values()].filter(p=>!shop.searchLag.has(p.id)&&visible(p)).flatMap(p=>p.variants.filter(v=>v.sku.startsWith(sku)).map(v=>({...v,product:node(p)})));
    const nodes=all.slice(start,start+shop.pageSize), more=start+shop.pageSize<all.length;
    return Response.json({data:{productVariants:{nodes,pageInfo:{hasNextPage:more,endCursor:more?String(start+shop.pageSize):null}}}});
  }
  // readDown: ürün/adres okuması geçici olarak 502 (kapatma sırasında sağlayıcı hatası).
  if(shop.mode.readDown&&(query.startsWith("query PanelListingProduct")||query.startsWith("query PanelListingHandle")))return new Response("bad gateway",{status:502});
  if(query.startsWith("query PanelListingProduct")){const p=visible(shop.products.get(variables.id));return Response.json({data:{product:p?node(p):null}});}
  if(query.startsWith("query PanelListingHandle")){const p=visible([...shop.products.values()].find(x=>x.handle===variables.handle));return Response.json({data:{productByIdentifier:p?node(p):null}});}
  if(query.startsWith("mutation PanelListingTitle")){
    shop.mutations.push({op:"title",variables});
    if(shop.mode.deny)return denied();
    if(shop.mode.updateStatus)return new Response("upstream",{status:shop.mode.updateStatus});
    const p=shop.products.get(variables.product.id);
    p.title=variables.product.title;
    return Response.json({data:{productUpdate:{product:node(p),userErrors:[]}}});
  }
  if(query.startsWith("mutation PanelListingDraft")){
    shop.mutations.push({op:"create",variables});
    // gate: Shopify ürünü oluşturmadan önce bekletilir (gönderimi süren işlem).
    // Yalnız ilk create bekletilir; o sırada gelen ikinci create beklemeden işlenir (ikinci ürün açıldıysa sayılır).
    if(shop.gate&&!shop.inflight){shop.inflight=true;await shop.gate;shop.inflight=false;}
    if(shop.mode.deny)return denied();
    if(shop.mode.create==="reject")return Response.json({data:{productCreate:{product:null,userErrors:[{field:["title"],message:"Title is invalid"}]}}});
    const n=++shop.seq, p={id:"gid://shopify/Product/"+n,title:variables.product.title,status:variables.product.status,handle:variables.product.handle,
      variants:[{id:"gid://shopify/ProductVariant/"+n,sku:""}]};
    shop.products.set(p.id,p);
    // "lost": Shopify ürünü oluşturdu ama yanıt panele ulaşmadı (belirsiz yanıt).
    if(shop.mode.create==="lost")return new Response("gateway timeout",{status:504});
    return Response.json({data:{productCreate:{product:node(p),userErrors:[]}}});
  }
  if(query.startsWith("mutation PanelListingSku")){
    shop.mutations.push({op:"sku",variables});
    const p=shop.products.get(variables.productId), v=p.variants.find(x=>x.id===variables.variants[0].id);
    v.sku=variables.variants[0].inventoryItem.sku;
    return Response.json({data:{productVariantsBulkUpdate:{productVariants:[v],userErrors:[]}}});
  }
  return new Response("unexpected shopify query",{status:502});
}

const root=resolve("dist/server");
const paths=(await readdir(root,{recursive:true})).filter(p=>p.endsWith(".js")&&p!=="index.js"&&!p.startsWith("."));
const mf=new Miniflare({
  modules:["index.js",...paths].map(file=>({type:"ESModule",path:resolve(root,file)})),
  modulesRoot:root, compatibilityDate:"2026-05-15", compatibilityFlags:["nodejs_compat"],
  bindings:{PANEL_OWNER_EMAIL:"panel-owner@example.test",PANEL_OWNER_ACCOUNT_ID:"qa-panel-owner",PANEL_STOCK_JOB_TOKEN:"test-stock-job",
    CHANNEL_VAULT_KEY:Buffer.alloc(32,7).toString("base64"),PANEL_TEST_HOOKS:"1"},
  outboundService:shopify, d1Databases:["DB"], r2Buckets:["BUCKET"], cf:false,
});
try{
  const db=await mf.getD1Database("DB");
  for(const name of (await readdir("drizzle")).filter(n=>n.endsWith(".sql")).sort()){
    const commands=(await readFile("drizzle/"+name,"utf8")).split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean);
    await db.batch(commands.map(s=>db.prepare(s)));
  }
  const origin="http://localhost:43899";
  const headersFor=user=>({"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"});
  const call=async (user,route,payload)=>{
    const headers={...headersFor(user),...(payload?{Origin:origin,"Content-Type":"application/json"}:{})};
    const res=await mf.dispatchFetch(origin+"/api/"+route,{method:payload?"POST":"GET",headers,body:payload&&JSON.stringify(payload)});
    return {status:res.status,result:await res.json().catch(()=>({}))};
  };
  const uuid=()=>crypto.randomUUID();
  const owner="nalbur-shopify", other="baska-hesap";
  const test=shops["test-shop.myshopify.com"];
  const count=async (table,user)=>(await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner=?`).bind(user).first()).n;
  const sendCount=op=>test.mutations.filter(m=>m.op===op).length;

  // ── Kurulum: iki hesap kendi Shopify mağazasını bağlar; sahip ürün yapısını ve SKU'ları açar ─────────────────────
  for(const [user,account] of [[owner,"test-shop.myshopify.com"],[other,"other-shop.myshopify.com"]]){
    const r=await call(user,"channels",{action:"connect",channel:"shopify",values:{account,key:"fixture-key",secret:"fixture-secret"}});
    assert.equal(r.status,200,JSON.stringify(r.result));
  }
  const raw=(user,command,preview,token)=>call(user,"product-structure",{...command,preview,...(token?{token}:{})});
  let s;
  const ok=async command=>{const seen=await raw(owner,command,true);assert.equal(seen.status,200,JSON.stringify(seen.result));
    const r=await raw(owner,command,false,seen.result.effects.token);assert.equal(r.status,200,JSON.stringify(r.result));s=r.result.structure;return r;};
  await ok({action:"load-template"});
  const ext=code=>s.nodes.find(n=>n.level==="external"&&n.code===code), field=(scope,label)=>s.fields.find(f=>f.scopeId===scope&&f.label===label);
  const maket=ext("010501"), civata=ext("040101");
  const width=field(maket.id,"Bıçak genişliği / Boy"), thread=field(civata.id,"Diş ölçüsü"), length=field(civata.id,"Boy");
  await ok({action:"save-field",id:width.id,revision:width.revision,scopeId:maket.id,label:width.label,kind:"number",unit:"mm",required:true,showWhen:null});
  await ok({action:"save-field",id:thread.id,revision:thread.revision,scopeId:civata.id,label:thread.label,kind:"option",unit:"",required:true,showWhen:null});
  await ok({action:"save-field",id:length.id,revision:length.revision,scopeId:civata.id,label:length.label,kind:"number",unit:"mm",required:true,showWhen:null});
  await ok({action:"save-option",id:uuid(),revision:null,fieldId:thread.id,label:"M10"});
  const m10=s.options.find(o=>o.fieldId===thread.id&&o.label==="M10").id;
  const maketModel=uuid(), civataModel=uuid();
  await ok({action:"save-model",id:maketModel,revision:null,nodeId:maket.id,code:"0105-0001",name:"Metal Gövdeli Maket Bıçağı",attrs:{}});
  await ok({action:"save-model",id:civataModel,revision:null,nodeId:civata.id,code:"0401-0001",name:"Altıbaşlı Cıvata DIN 933 8.8 Galvaniz",attrs:{}});
  const five=uuid(), single25=uuid(), single18=uuid(), bolt=uuid(), loose=uuid();
  await ok({action:"add-sku",productId:five,combo:{modelId:maketModel,values:{[width.id]:"18"},unit:"PAK",content:5},sku:null,barcode:""});
  await ok({action:"add-sku",productId:single25,combo:{modelId:maketModel,values:{[width.id]:"25"},unit:"ADT",content:null},sku:null,barcode:""});
  await ok({action:"add-sku",productId:single18,combo:{modelId:maketModel,values:{[width.id]:"18"},unit:"ADT",content:null},sku:null,barcode:""});
  await ok({action:"add-sku",productId:bolt,combo:{modelId:civataModel,values:{[thread.id]:m10,[length.id]:"30"},unit:"PAK",content:10},sku:null,barcode:""});
  // İnceleme 7864670778 regresyonları için ayrı kartlar (30/35/40/45 mm, ADT).
  const k30=uuid(), k35=uuid(), k40=uuid(), k45=uuid(), k50=uuid(), k55=uuid(), k60=uuid(), k65=uuid(), k70=uuid(),
    k75=uuid(), k80=uuid(), k85=uuid(), k90=uuid(), k95=uuid(), k100=uuid();
  for(const [id,w] of [[k30,"30"],[k35,"35"],[k40,"40"],[k45,"45"],[k50,"50"],[k55,"55"],[k60,"60"],[k65,"65"],[k70,"70"],
    [k75,"75"],[k80,"80"],[k85,"85"],[k90,"90"],[k95,"95"],[k100,"100"]])
    await ok({action:"add-sku",productId:id,combo:{modelId:maketModel,values:{[width.id]:w},unit:"ADT",content:null},sku:null,barcode:""});
  assert.equal((await call(owner,"direct-sales",{action:"add-product",id:loose,sku:"ELLE-1",name:"Sınıflandırılmamış",barcode:"",quantity:0,price:0,totalCost:null})).status,200);
  const stockBefore={moves:await count("stock_movements",owner),balances:JSON.stringify((await db.prepare("SELECT product_id,units,value_minor,revision FROM stock_balances WHERE owner=? ORDER BY product_id").bind(owner).all()).results),
    cards:JSON.stringify((await db.prepare("SELECT id,sku,name,sale_minor,cost_minor FROM direct_products WHERE owner=? ORDER BY id").bind(owner).all()).results)};

  // ── Okuma: kart, standart ad, sahibin mağazaları; başka hesap ve sınıflandırılmamış kart ────────────────────────
  let r=await call(owner,"listing-titles?"+new URLSearchParams({product:five}));
  assert.equal(r.status,200,JSON.stringify(r.result));
  assert.deepEqual([r.result.card.sku,r.result.card.standardName,r.result.card.problem,r.result.stores],["0105-0001-18-PAK5",example,null,[{account:"test-shop.myshopify.com"}]],
    "kart, örnek standart ad ve yalnız sahibin mağazası");
  assert.equal((await call(other,"listing-titles?"+new URLSearchParams({product:five}))).status,404,"başka hesabın kartı görünmez");
  r=await call(owner,"listing-titles?"+new URLSearchParams({product:loose}));
  assert.match(r.result.card.problem,/sınıflandırılmamış/,"sınıflandırılmamış kartta standart ad yok");
  assert.equal((await call(owner,"listing-titles",{action:"preview",product:loose,account:"test-shop.myshopify.com"})).status,422);
  assert.equal((await call(owner,"listing-titles",{action:"preview",product:five,account:"other-shop.myshopify.com"})).status,404,"başka hesabın mağazası hedef olamaz");
  assert.equal((await call(other,"listing-titles",{action:"preview",product:five,account:"other-shop.myshopify.com"})).status,404,"başka hesap sahibin kartını hedefleyemez");

  // ── Doğru mağaza ve ürün: önizleme yazmaz; açık onayla yalnız başlık; aynı istek tekrar gönderilmez ──────────────
  r=await call(owner,"listing-titles",{action:"preview",product:five,account:"test-shop.myshopify.com"});
  assert.equal(r.status,200,JSON.stringify(r.result));
  const p1=r.result.preview;
  assert.deepEqual([p1.kind,p1.account,p1.productId,p1.variantId,p1.sku,p1.variantSku,p1.oldTitle,p1.newTitle,p1.unchanged],
    ["update","test-shop.myshopify.com","gid://shopify/Product/1","gid://shopify/ProductVariant/11","0105-0001-18-PAK5","0105-0001-18-PAK5","Maket bıçağı 18mm 5 li",example,false],
    "önizleme: mağaza, Shopify ürün kimliği, birebir SKU eşleşmesi (PAK50 değil), eski/yeni başlık");
  assert.deepEqual([test.mutations.length,test.products.get("gid://shopify/Product/1").title],[0,"Maket bıçağı 18mm 5 li"],"önizleme Shopify'a yazmaz");
  const reader=["okur-uye","okur-uye@example.test"];
  assert.equal((await call(owner,"members",{action:"invite",email:reader[1],permissions:{urunler:"view"}})).status,200);
  const readerCall=(route,payload)=>mf.dispatchFetch(origin+"/api/"+route,{method:"POST",headers:{"oai-authenticated-user-id":reader[0],"oai-authenticated-user-email":reader[1],
    Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(payload)}).then(x=>x.status);
  assert.equal(await readerCall("listing-titles",{action:"preview",product:five,account:"test-shop.myshopify.com"}),403,"Ürünler görüntüleme yetkili üye önizleyemez");
  assert.equal(await readerCall("listing-titles",{action:"apply",product:five,account:"test-shop.myshopify.com",token:p1.token,requestId:uuid()}),403,"ve uygulayamaz");
  const req1=uuid();
  r=await call(owner,"listing-titles",{action:"apply",product:five,account:"test-shop.myshopify.com",token:p1.token,requestId:req1});
  assert.equal(r.status,200,JSON.stringify(r.result));
  assert.deepEqual([r.result.result.kind,r.result.result.productId,r.result.result.title],["update","gid://shopify/Product/1",example]);
  assert.equal(test.products.get("gid://shopify/Product/1").title,example,"Shopify başlığı standart ad");
  assert.deepEqual(test.mutations.map(m=>[m.op,Object.keys(m.variables.product).sort()]),[["title",["id","title"]]],"yalnız id ve başlık gönderildi (stok, fiyat, durum yok)");
  r=await call(owner,"listing-titles",{action:"apply",product:five,account:"test-shop.myshopify.com",token:p1.token,requestId:req1});
  assert.deepEqual([r.status,r.result.repeated,r.result.result.title,sendCount("title")],[200,true,example,1],"aynı istek kimliği önceki sonucu döner, tekrar yazmaz");
  r=await call(owner,"listing-titles",{action:"preview",product:five,account:"test-shop.myshopify.com"});
  assert.deepEqual([r.result.preview.unchanged,r.result.preview.oldTitle],[true,example]);
  assert.equal((await call(owner,"listing-titles",{action:"apply",product:five,account:"test-shop.myshopify.com",token:r.result.preview.token,requestId:uuid()})).status,409,"aynı başlık tekrar yazılmaz");
  assert.equal(sendCount("title"),1);

  // ── Eski önizleme: onaydan önce Shopify'da başlık değişti → yazmaz, güncel önizleme döner ─────────────────────────
  test.products.get("gid://shopify/Product/1").title="Elle değişti";
  r=await call(owner,"listing-titles",{action:"preview",product:five,account:"test-shop.myshopify.com"});
  const p2=r.result.preview;
  test.products.get("gid://shopify/Product/1").title="Başka oturumda yine değişti";
  r=await call(owner,"listing-titles",{action:"apply",product:five,account:"test-shop.myshopify.com",token:p2.token,requestId:uuid()});
  assert.deepEqual([r.status,r.result.stale,r.result.preview?.oldTitle,sendCount("title")],[409,true,"Başka oturumda yine değişti",1],"eski önizleme yazmaz; yeni önizleme gelir");
  // Eşleşme değişti: SKU başka varyanta taşındı → yine yazmaz.
  const p3=r.result.preview;
  test.products.get("gid://shopify/Product/1").variants[0].sku="0105-0001-18-PAK5-ESKI";
  r=await call(owner,"listing-titles",{action:"apply",product:five,account:"test-shop.myshopify.com",token:p3.token,requestId:uuid()});
  assert.deepEqual([r.status,r.result.stale,r.result.preview?.kind,sendCount("title")],[409,true,"create",1],"SKU eşleşmesi değişince yanlış ürüne yazılmaz");
  test.products.get("gid://shopify/Product/1").variants[0].sku="0105-0001-18-PAK5";

  // ── Çok varyantlı ürün: tek SKU başlığı uygulanmaz ───────────────────────────────────────────────────────────
  r=await call(owner,"listing-titles",{action:"preview",product:bolt,account:"test-shop.myshopify.com"});
  assert.deepEqual([r.status,/2 varyant/.test(r.result.error)],[422,true],"çok varyant engeli: "+r.result.error);

  // ── İzin eksikliği ve sağlayıcı hatası: başarı gösterilmez, başlık değişmez ───────────────────────────────────
  r=await call(owner,"listing-titles",{action:"preview",product:five,account:"test-shop.myshopify.com"});
  const p4=r.result.preview;
  test.mode.deny=true;
  r=await call(owner,"listing-titles",{action:"apply",product:five,account:"test-shop.myshopify.com",token:p4.token,requestId:uuid()});
  assert.deepEqual([r.status,/yazma izni/.test(r.result.error),"result" in r.result],[422,true,false],"izin eksikliği anlaşılır: "+r.result.error);
  test.mode.deny=false; test.mode.updateStatus=500;
  r=await call(owner,"listing-titles",{action:"apply",product:five,account:"test-shop.myshopify.com",token:p4.token,requestId:uuid()});
  assert.deepEqual([r.status,"result" in r.result,/doğrulanamadı/.test(r.result.error)],[502,false,true],"sağlayıcı hatası başarı göstermez: "+r.result.error);
  test.mode.updateStatus=undefined;
  assert.equal(test.products.get("gid://shopify/Product/1").title,"Başka oturumda yine değişti","hatalı denemeler başlığı değiştirmedi");

  // ── Yeni tek SKU'lu ürün: taslak + standart ad; belirsiz yanıt sonrası tekrar ikinci ürün açmaz ─────────────────
  r=await call(owner,"listing-titles",{action:"preview",product:single25,account:"test-shop.myshopify.com"});
  const c1=r.result.preview;
  assert.deepEqual([c1.kind,c1.status,c1.sku,c1.newTitle],["create","DRAFT","0105-0001-25","Metal Gövdeli Maket Bıçağı 25 mm"]);
  test.mode.create="lost";
  const reqC=uuid();
  r=await call(owner,"listing-titles",{action:"apply",product:single25,account:"test-shop.myshopify.com",token:c1.token,requestId:reqC});
  assert.deepEqual([r.status,r.result.pending,"result" in r.result,sendCount("create")],[409,true,false,1],"belirsiz yanıt: başarı yok, doğrulanıyor");
  test.mode.create=undefined;
  // Başka bir istek kimliğiyle yeni onay da gönderim yapmaz; önce bekleyen işlem doğrulanır.
  r=await call(owner,"listing-titles",{action:"apply",product:single25,account:"test-shop.myshopify.com",token:c1.token,requestId:uuid()});
  assert.equal(sendCount("create"),1,"çözülmemiş oluşturma varken ikinci gönderim yok");
  r=await call(owner,"listing-titles",{action:"apply",product:single25,account:"test-shop.myshopify.com",token:c1.token,requestId:reqC});
  assert.equal(r.status,200,JSON.stringify(r.result));
  const created=[...test.products.values()].filter(p=>p.variants.some(v=>v.sku==="0105-0001-25"));
  assert.deepEqual([created.length,created[0]?.title,created[0]?.status,sendCount("create")],[1,"Metal Gövdeli Maket Bıçağı 25 mm","DRAFT",1],"tek taslak, standart ad, SKU yazıldı");
  assert.deepEqual(test.mutations.filter(m=>m.op==="create").map(m=>Object.keys(m.variables.product).sort()),[["handle","status","title"]],"taslak: başlık, adres, DRAFT (fiyat/stok/yayın yok)");
  // Shopify arama dizini gecikse de (yeni ürün SKU aramasında yok) önizleme mevcut taslağı bulur; ikinci taslak önerilmez.
  test.searchLag.add(created[0].id);
  r=await call(owner,"listing-titles",{action:"preview",product:single25,account:"test-shop.myshopify.com"});
  assert.deepEqual([r.result.preview?.kind,r.result.preview?.productId],["update",created[0].id],"yerel kayıt dizin gecikmesini kapatır");
  test.searchLag.clear();

  // ── Kesin ret: başarı yok, ürün açılmadı; yeni önizleme açılabilir ───────────────────────────────────────────
  r=await call(owner,"listing-titles",{action:"preview",product:single18,account:"test-shop.myshopify.com"});
  const c2=r.result.preview;
  test.mode.create="reject";
  r=await call(owner,"listing-titles",{action:"apply",product:single18,account:"test-shop.myshopify.com",token:c2.token,requestId:uuid()});
  assert.deepEqual([r.status,/reddetti/.test(r.result.error),"result" in r.result],[422,true,false],"sağlayıcı reddi: "+r.result.error);
  test.mode.create=undefined;

  // ── Eşzamanlı onay: biri önizlemeden sonra beklerken diğeri taslağı açar → ikinci ürün yok ─────────────────────
  await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
  await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES ('listing_apply','armed')").run();
  const first=call(owner,"listing-titles",{action:"apply",product:single18,account:"test-shop.myshopify.com",token:c2.token,requestId:uuid()});
  let held=false;
  for(let i=0;i<500&&!held;i++){held=(await db.prepare("SELECT state FROM qa_pause WHERE point='listing_apply'").first()).state==="held";if(!held)await new Promise(res=>setTimeout(res,10));}
  assert.ok(held,"ilk onay kancada bekledi");
  const second=await call(owner,"listing-titles",{action:"apply",product:single18,account:"test-shop.myshopify.com",token:c2.token,requestId:uuid()});
  assert.equal(second.status,200,JSON.stringify(second.result));
  await db.prepare("UPDATE qa_pause SET state='released' WHERE point='listing_apply'").run();
  const late=await first;
  assert.deepEqual([late.status,late.result.stale,late.result.preview?.kind],[409,true,"update"],"bekleyen onay ikinci taslak açmaz: "+JSON.stringify(late.result));
  assert.equal([...test.products.values()].filter(p=>p.variants.some(v=>v.sku==="0105-0001-18")).length,1,"aynı SKU'da tek taslak");

  // ══ İnceleme 7864670778 regresyonları (dört bulgu ayrı) ═══════════════════════════════════════════════════════
  const opRow=async requestId=>JSON.stringify(await db.prepare("SELECT * FROM listing_title_ops WHERE owner=? AND request_id=?").bind(owner,requestId).first());
  const paused=async (point,request,during)=>{
    await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES (?,'armed')").bind(point).run();
    const pending=request();
    let held=false;
    for(let i=0;i<500&&!held;i++){held=(await db.prepare("SELECT state FROM qa_pause WHERE point=?").bind(point).first()).state==="held";if(!held)await new Promise(res=>setTimeout(res,10));}
    assert.ok(held,point+": istek kancada bekledi");
    try{await during();}finally{await db.prepare("UPDATE qa_pause SET state='released' WHERE point=?").bind(point).run();}
    return pending;
  };
  // LISTING_ONLY=B1..B4: yalnız o bulgunun regresyonu (eski kod deneyi için); boşsa hepsi.
  const want=name=>!process.env.LISTING_ONLY||process.env.LISTING_ONLY===name;
  const pv=async product=>(await call(owner,"listing-titles",{action:"preview",product,account:"test-shop.myshopify.com"}));
  const apply=(product,token,requestId=uuid())=>call(owner,"listing-titles",{action:"apply",product,account:"test-shop.myshopify.com",token,requestId});
  const withSku=sku=>[...test.products.values()].filter(p=>p.variants.some(v=>v.sku===sku));

  if(want("B1")){
  // B1) Önizleme yalnız okur: bekleyen taslak varken önizleme SKU yazmaz, D1 işlem satırını değiştirmez. SKU yalnız açık devamda.
  r=await pv(k30);
  test.mode.create="lost";
  const reqB1=uuid(), createsB1=sendCount("create");
  r=await apply(k30,r.result.preview.token,reqB1);
  test.mode.create=undefined;
  assert.deepEqual([r.status,r.result.pending],[409,true],"B1: belirsiz yanıt bekleyen işlem");
  const b1Row=await opRow(reqB1), b1Mutations=test.mutations.length, b1Replies=[];
  for(let i=0;i<2;i++)b1Replies.push((await pv(k30)).result);
  // Önce yazma denetimi (bulgunun kendisi), sonra yanıt biçimi.
  assert.deepEqual([await opRow(reqB1),test.mutations.length,withSku("0105-0001-30").length],[b1Row,b1Mutations,0],"B1: önizleme Shopify'a ve D1 işlem satırına yazmadı");
  for(const x of b1Replies)assert.deepEqual([x.pending,x.pendingCreate?.requestId,x.pendingCreate?.found,"preview" in x],[true,reqB1,true,false],"B1: önizleme bekleyen taslağı bildirir "+JSON.stringify(x));
  const skuB1=sendCount("sku");
  r=await call(owner,"listing-titles",{action:"resume",product:k30,account:"test-shop.myshopify.com",requestId:reqB1});
  assert.deepEqual([r.status,r.result.result?.kind,sendCount("sku")-skuB1,withSku("0105-0001-30").length,sendCount("create")-createsB1],
    [200,"create",1,1,1],"B1: açık devam SKU'yu yazar, yeni ürün açmaz");
  assert.equal(JSON.parse(await opRow(reqB1)).state,"done");
  }

  if(want("B2")){
  // B2) Mevcut ilan: son kontrol ve sıralama. Önizleme doğrulandıktan sonra SKU veya başlık değişirse, kilit alındıktan sonra
  // değişirse ve eşzamanlı onayda yazım sıralanır; değişen hedefe yazılmaz.
  const P1=test.products.get("gid://shopify/Product/1");
  const titles=()=>sendCount("title");
  for(const [point,change,what] of [
    ["listing_apply",()=>{P1.variants[0].sku="0105-0001-18-PAK5-YENI";},"önizleme sonrası SKU değişti"],
    ["listing_apply",()=>{P1.title="Shopify yöneticisinde değişti";},"önizleme sonrası başlık değişti"],
    ["listing_locked",()=>{P1.variants[0].sku="0105-0001-18-PAK5-YENI";},"kilitten sonra SKU değişti"],
    ["listing_locked",()=>{P1.title="Kilitten sonra değişti";},"kilitten sonra başlık değişti"],
    ["listing_locked",()=>{P1.variants.push({id:"gid://shopify/ProductVariant/12",sku:"0105-0001-18-PAK5-B"});},"kilitten sonra ikinci varyant eklendi"],
  ]){
    P1.variants=[{id:"gid://shopify/ProductVariant/11",sku:"0105-0001-18-PAK5"}]; P1.title="Eski başlık B2";
    const t=(await pv(five)).result.preview.token, before=titles();
    const res=await paused(point,()=>apply(five,t),async()=>change());
    assert.ok(res.status===409||res.status===422,"B2: "+what+" → yazılmadı "+res.status+" "+JSON.stringify(res.result).slice(0,200));
    assert.deepEqual([titles(),P1.title===example],[before,false],"B2: "+what+" → başlık mutasyonu yok");
  }
  P1.variants=[{id:"gid://shopify/ProductVariant/11",sku:"0105-0001-18-PAK5"}]; P1.title="Eski başlık B2";
  const t2=(await pv(five)).result.preview.token, before2=titles();
  const firstWrite=await paused("listing_locked",()=>apply(five,t2),async()=>{
    const other=await apply(five,t2);
    assert.deepEqual([other.status,/başka bir başlık güncellemesi/.test(other.result.error??"")],[409,true],"B2: yazım sürerken aynı hedefe ikinci onay sıralanır "+JSON.stringify(other.result));
  });
  assert.deepEqual([firstWrite.status,titles()-before2,P1.title],[200,1,example],"B2: eşzamanlı onaylarda tek başlık mutasyonu");
  r=await apply(five,t2);
  assert.deepEqual([r.status,titles()-before2],[409,1],"B2: kilit bırakıldıktan sonra eski önizleme yine yazmaz");
  }

  if(want("B3")){
  // B3) Belirsiz oluşturma: taslak Shopify'da geçici görünmez, süre dolmuş olsa da ikinci taslak açılmaz; yeni işlem numarası aşamaz.
  r=await pv(k35);
  const c35=r.result.preview.token;
  test.mode.create="lost";
  const reqB3=uuid(), createsB3=sendCount("create");
  r=await apply(k35,c35,reqB3);
  test.mode.create=undefined;
  const lost=withSku("").find(p=>p.title==="Metal Gövdeli Maket Bıçağı 35 mm");
  test.hidden.add(lost.id);
  await db.prepare("UPDATE listing_title_ops SET created_at=created_at-600000, updated_at=updated_at-600000 WHERE owner=? AND request_id=?").bind(owner,reqB3).run();
  for(const attempt of [()=>apply(k35,c35),()=>apply(k35,c35,reqB3),()=>pv(k35)]){
    r=await attempt();
    assert.deepEqual([r.result.pending,r.result.pendingCreate?.found,sendCount("create")-createsB3],[true,false,1],"B3: süre ve boş okuma ikinci taslağa izin vermez "+JSON.stringify(r.result));
  }
  assert.equal(JSON.parse(await opRow(reqB3)).state,"uncertain","B3: süre dolunca başarısız sayılmadı");
  test.hidden.delete(lost.id);
  r=await call(owner,"listing-titles",{action:"release",product:k35,account:"test-shop.myshopify.com",requestId:reqB3});
  assert.deepEqual([r.status,r.result.pendingCreate?.found,"released" in r.result],[409,true,false],"B3: taslak yeniden görünürken kapatılamaz");
  r=await call(owner,"listing-titles",{action:"resume",product:k35,account:"test-shop.myshopify.com",requestId:reqB3});
  assert.deepEqual([r.status,r.result.result?.productId,withSku("0105-0001-35").length,sendCount("create")-createsB3],[200,lost.id,1,1],"B3: ilk taslak bulundu ve tamamlandı; tek ürün");
  // Gerçekten oluşmamış istek: yalnız açık "oluşmadı" onayıyla kapanır, sonra yeni önizleme açılabilir.
  r=await pv(k40);
  const reqB3b=uuid();
  test.mode.create="lost"; const before40=test.products.size;
  r=await apply(k40,r.result.preview.token,reqB3b);
  test.mode.create=undefined;
  const ghost=[...test.products.values()].slice(before40)[0];
  test.products.delete(ghost.id);
  r=await pv(k40);
  assert.deepEqual([r.result.pending,r.result.pendingCreate?.found],[true,false],"B3: oluşmamış taslak da kendiliğinden kapanmaz");
  r=await call(owner,"listing-titles",{action:"release",product:k40,account:"test-shop.myshopify.com",requestId:reqB3b});
  assert.deepEqual([r.status,r.result.released],[200,true],"B3: açık onayla kapatıldı");
  assert.equal((await pv(k40)).result.preview?.kind,"create","B3: kapatma sonrası yeni önizleme");
  }

  if(want("B4")){
  // B4) SKU araması sayfalı: tam eşleşme sonraki sayfada; ikinci tam eşleşme sonraki sayfada belirsizlik; tarama tamamlanamazsa taslak önerilmez.
  test.pageSize=5;
  for(let i=0;i<5;i++)test.products.set("gid://shopify/Product/45"+i,{id:"gid://shopify/Product/45"+i,title:"Benzer "+i,status:"ACTIVE",handle:"b45-"+i,
    variants:[{id:"gid://shopify/ProductVariant/45"+i,sku:"0105-0001-45"+i}]});
  test.products.set("gid://shopify/Product/4599",{id:"gid://shopify/Product/4599",title:"Maket 45",status:"ACTIVE",handle:"m45",variants:[{id:"gid://shopify/ProductVariant/4599",sku:"0105-0001-45"}]});
  const readsB4=test.reads;
  r=await pv(k45);
  assert.deepEqual([r.status,r.result.preview?.kind,r.result.preview?.productId,test.reads-readsB4],[200,"update","gid://shopify/Product/4599",2],"B4: ikinci sayfadaki tam eşleşme bulundu");
  test.products.set("gid://shopify/Product/4598",{id:"gid://shopify/Product/4598",title:"Kopya 45",status:"ACTIVE",handle:"k45",variants:[{id:"gid://shopify/ProductVariant/4598",sku:"0105-0001-45"}]});
  for(let i=5;i<10;i++)test.products.set("gid://shopify/Product/45"+i,{id:"gid://shopify/Product/45"+i,title:"Benzer "+i,status:"ACTIVE",handle:"b45-"+i,
    variants:[{id:"gid://shopify/ProductVariant/45"+i,sku:"0105-0001-45"+i}]});
  r=await pv(k45);
  assert.deepEqual([r.status,/2 varyantta/.test(r.result.error??"")],[409,true],"B4: sonraki sayfadaki ikinci tam eşleşme belirsizlik "+r.result.error);
  test.products.delete("gid://shopify/Product/4598"); test.products.delete("gid://shopify/Product/4599");
  test.mode.searchFail=true;
  r=await pv(k45);
  assert.deepEqual([r.status>=500,"preview" in r.result],[true,false],"B4: sonraki sayfa okunamazsa taslak önerilmez "+JSON.stringify(r.result));
  test.mode.searchFail=false; test.pageSize=1;
  // 12 benzer sonuç, 1'lik sayfa: 10 sayfalık tarama sınırı aşılır.
  for(const i of [10,11])test.products.set("gid://shopify/Product/45"+i,{id:"gid://shopify/Product/45"+i,title:"Benzer "+i,status:"ACTIVE",handle:"b45-"+i,
    variants:[{id:"gid://shopify/ProductVariant/45"+i,sku:"0105-0001-45"+i}]});
  r=await pv(k45);
  assert.deepEqual([r.status,/tamamlanamadı/.test(r.result.error??""),"preview" in r.result],[503,true,false],"B4: tarama sınırda kesilirse taslak önerilmez");
  test.pageSize=50;
  }

  // ══ İnceleme 7864932475 regresyonları (üç bulgu ayrı) ═══════════════════════════════════════════════════════
  if(want("C1")){
  // C1) Gönderimi süren taslak: Shopify ürünü henüz oluşturmadan beklerken kapatma, aynı numarayla devam ve yeni onay ikinci
  // create göndermez; ilk gönderim bitince tek ürün.
  const t50=(await pv(k50)).result.preview.token, req50=uuid(), creates50=sendCount("create");
  let open; test.gate=new Promise(res=>{open=res;});
  const first50=apply(k50,t50,req50);
  first50.catch(()=>{}); // Denetim düşerse bekleyen istek süreci düşürmesin.
  for(let i=0;i<500&&!test.inflight;i++)await new Promise(res=>setTimeout(res,10));
  assert.ok(test.inflight,"C1: ilk create Shopify'da bekliyor");
  r=await call(owner,"listing-titles",{action:"release",product:k50,account:"test-shop.myshopify.com",requestId:req50});
  assert.deepEqual([r.status,"released" in r.result,JSON.parse(await opRow(req50)).state],[409,false,"sending"],"C1: gönderimi süren işlem kapatılamaz "+JSON.stringify(r.result));
  r=await call(owner,"listing-titles",{action:"resume",product:k50,account:"test-shop.myshopify.com",requestId:req50});
  assert.deepEqual([r.status,r.result.pending],[409,true],"C1: süren işleme devam ikinci istek açmaz");
  r=await apply(k50,t50);
  assert.deepEqual([r.status,r.result.pending,sendCount("create")-creates50],[409,true,1],"C1: yeni onay ikinci create göndermez");
  r=await apply(k50,t50,req50);
  assert.deepEqual([r.status,sendCount("create")-creates50],[409,1],"C1: aynı numarayla tekrar da göndermez");
  test.gate=null; open();
  r=await first50;
  assert.deepEqual([r.status,withSku("0105-0001-50").length,sendCount("create")-creates50],[200,1,1],"C1: ilk gönderim bitti; tek ürün "+JSON.stringify(r.result));
  r=await call(owner,"listing-titles",{action:"release",product:k50,account:"test-shop.myshopify.com",requestId:req50});
  assert.equal(r.status,200,"C1: tamamlanmış işlem kapatılmaz, önceki sonuç döner");
  assert.deepEqual([r.result.repeated,JSON.parse(await opRow(req50)).state],[true,"done"]);
  }

  if(want("C2")){
  // C2) Taslak tamamlanırken yeniden doğrulama: ürün artık DRAFT değil, varyanta başka SKU atanmış, varyant değişmiş veya
  // panel kartının SKU'su değişmişse SKU yazılmaz, işlem açık kalır ve yeni taslak açılmaz.
  const t55=(await pv(k55)).result.preview.token, req55=uuid(), creates55=sendCount("create");
  test.mode.create="lost"; const before55=test.products.size;
  r=await apply(k55,t55,req55);
  test.mode.create=undefined;
  const draft55=[...test.products.values()].slice(before55)[0];
  const resume55=()=>call(owner,"listing-titles",{action:"resume",product:k55,account:"test-shop.myshopify.com",requestId:req55});
  const skus=()=>sendCount("sku");
  let skus55=skus();
  draft55.status="ACTIVE";
  r=await resume55();
  assert.deepEqual([r.status,/artık taslak değil/.test(r.result.error??""),skus()-skus55,draft55.variants[0].sku],[409,true,0,""],"C2: ACTIVE ürüne SKU yazılmaz "+r.result.error);
  assert.deepEqual([JSON.parse(await opRow(req55)).state,(await apply(k55,t55)).result.pending,sendCount("create")-creates55],["partial",true,1],"C2: engellenen işlem açık; yeni taslak yok");
  draft55.status="DRAFT"; draft55.variants[0].sku="ELLE-ATANDI";
  r=await resume55();
  assert.deepEqual([r.status,/başka bir SKU/.test(r.result.error??""),skus()-skus55,draft55.variants[0].sku],[409,true,0,"ELLE-ATANDI"],"C2: Shopify'da atanmış farklı SKU ezilmez "+r.result.error);
  draft55.variants[0].sku="";
  const variant55=draft55.variants[0].id;
  draft55.variants=[{id:"gid://shopify/ProductVariant/degisti",sku:""}];
  r=await resume55();
  assert.deepEqual([r.status,/varyantı kayıtlı taslakla aynı değil/.test(r.result.error??""),skus()-skus55],[409,true,0],"C2: değişen varyanta yazılmaz "+r.result.error);
  draft55.variants=[{id:variant55,sku:""}];
  await db.prepare("UPDATE direct_products SET sku='0105-0001-55-YENI' WHERE owner=? AND id=?").bind(owner,k55).run();
  r=await resume55();
  assert.deepEqual([r.status,/kartının SKU'su değişti/.test(r.result.error??""),skus()-skus55,draft55.variants[0].sku],[409,true,0,""],"C2: panel kartının SKU'su değişince yazılmaz "+r.result.error);
  await db.prepare("UPDATE direct_products SET sku='0105-0001-55' WHERE owner=? AND id=?").bind(owner,k55).run();
  r=await resume55();
  assert.deepEqual([r.status,draft55.variants[0].sku,skus()-skus55,sendCount("create")-creates55],[200,"0105-0001-55",1,1],"C2: koşullar düzelince tek SKU yazımı, tek ürün");
  }

  if(want("C3")){
  // C3) Taslak gönderiminden hemen önce tam SKU araması: yerel sıra alındıktan sonra eşleşme oluştuysa 409 + güncel önizleme;
  // arama tamamlanamadıysa hata; ikisinde de create yok.
  for(const point of ["listing_apply","listing_locked"]){
    const k=point==="listing_apply"?k60:k70, sku=point==="listing_apply"?"0105-0001-60":"0105-0001-70";
    const t=(await pv(k)).result.preview.token, creates=sendCount("create");
    const res=await paused(point,()=>apply(k,t),async()=>{
      test.products.set("gid://shopify/Product/c3-"+point,{id:"gid://shopify/Product/c3-"+point,title:"Elle açılan "+sku,status:"ACTIVE",handle:"c3-"+point,
        variants:[{id:"gid://shopify/ProductVariant/c3-"+point,sku}]});
    });
    assert.deepEqual([res.status,res.result.stale,res.result.preview?.kind,res.result.preview?.productId,sendCount("create")-creates],
      [409,true,"update","gid://shopify/Product/c3-"+point,0],"C3: "+point+" sırasında eşleşme oluştu → create yok "+JSON.stringify(res.result).slice(0,160));
  }
  const t65=(await pv(k65)).result.preview.token, creates65=sendCount("create");
  const res65=await paused("listing_locked",()=>apply(k65,t65),async()=>{test.mode.searchDown=true;});
  test.mode.searchDown=false;
  assert.deepEqual([res65.status>=500,"result" in res65.result,sendCount("create")-creates65],[true,false,0],"C3: son tarama tamamlanamadı → create yok "+JSON.stringify(res65.result));
  assert.equal((await pv(k65)).result.preview?.kind,"create","C3: kayıt kapandı; yeni önizleme açılabilir");
  }

  // ══ İnceleme 7865312292 regresyonları (üç bulgu ayrı) ═══════════════════════════════════════════════════════
  if(want("D1")){
  const P1=test.products.get("gid://shopify/Product/1");
  // D1) Sahipliği devredilen eski istek Shopify'a yazamaz. Taslak: eski istek `listing_send`te beklerken kayıt devir eşiğinin
  // gerisine alınır, başka istek kapatır ve yeni onayla taslak açar; eski istek serbest kalınca create göndermez.
  const t75=(await pv(k75)).result.preview.token, req75=uuid(), creates75=sendCount("create");
  const old75=await paused("listing_send",()=>apply(k75,t75,req75),async()=>{
    await db.prepare("UPDATE listing_title_ops SET updated_at=updated_at-600000 WHERE owner=? AND request_id=?").bind(owner,req75).run();
    r=await call(owner,"listing-titles",{action:"release",product:k75,account:"test-shop.myshopify.com",requestId:req75});
    assert.deepEqual([r.status,r.result.released],[200,true],"D1: devir eşiğini geçmiş kayıt başka istekte kapatıldı");
    r=await apply(k75,(await pv(k75)).result.preview.token);
    assert.equal(r.status,200,"D1: yeni onay taslağı açtı "+JSON.stringify(r.result));
  });
  assert.deepEqual([old75.status,sendCount("create")-creates75,withSku("0105-0001-75").length],[409,1,1],"D1: eski istek Shopify'a create göndermedi "+JSON.stringify(old75.result));
  // Başlık: eski istek son kontrolden sonra beklerken kilidi zaman aşımıyla başka isteğe geçer; eski istek başlık yazmaz.
  P1.variants=[{id:"gid://shopify/ProductVariant/11",sku:"0105-0001-18-PAK5"}]; P1.title="Eski başlık D1";
  const tD1=(await pv(five)).result.preview.token, reqOld=uuid(), titlesD1=sendCount("title");
  const oldTitle=await paused("listing_title_send",()=>apply(five,tD1,reqOld),async()=>{
    await db.prepare("UPDATE listing_title_ops SET updated_at=updated_at-600000 WHERE owner=? AND request_id=?").bind(owner,reqOld).run();
    P1.title="Eski başlık D1"; // hedef aynı; yeni istek kendi kilidiyle yazar
    const fresh=await apply(five,tD1);
    assert.equal(fresh.status,200,"D1: süresi dolan kilit başka isteğe geçti "+JSON.stringify(fresh.result));
  });
  assert.deepEqual([oldTitle.status,sendCount("title")-titlesD1],[409,1],"D1: kilidi devredilen eski istek başlık yazmadı "+JSON.stringify(oldTitle.result));
  }

  if(want("D2")){
  const P1=test.products.get("gid://shopify/Product/1");
  // D2) Son kontrol panel kartını yeniden okur: sıra alındıktan sonra kartın SKU'su veya standart adı değişirse Shopify'a yazılmaz.
  const creates=()=>sendCount("create");
  const t80=(await pv(k80)).result.preview.token, c80=creates();
  const r80=await paused("listing_locked",()=>apply(k80,t80),async()=>{
    await db.prepare("UPDATE direct_products SET sku='0105-0001-80-YENI' WHERE owner=? AND id=?").bind(owner,k80).run();
  });
  assert.deepEqual([r80.status,r80.result.stale,r80.result.preview?.sku,creates()-c80,withSku("0105-0001-80").length],[409,true,"0105-0001-80-YENI",0,0],
    "D2: kartın SKU'su değişti → eski SKU ile taslak açılmadı "+JSON.stringify(r80.result).slice(0,200));
  await db.prepare("UPDATE direct_products SET sku='0105-0001-80' WHERE owner=? AND id=?").bind(owner,k80).run();
  const t85=(await pv(k85)).result.preview.token, c85=creates();
  const rename=name=>db.prepare("UPDATE product_models SET name=? WHERE owner=? AND id=?").bind(name,owner,maketModel).run();
  const r85=await paused("listing_locked",()=>apply(k85,t85),async()=>{await rename("Çelik Maket Bıçağı");});
  assert.deepEqual([r85.status,r85.result.stale,r85.result.preview?.newTitle,creates()-c85],[409,true,"Çelik Maket Bıçağı 85 mm",0],
    "D2: standart ad değişti → taslak açılmadı "+JSON.stringify(r85.result).slice(0,200));
  await rename("Metal Gövdeli Maket Bıçağı");
  // Güncelleme yolunda da: kilitten sonra standart ad değişirse başlık yazılmaz.
  P1.variants=[{id:"gid://shopify/ProductVariant/11",sku:"0105-0001-18-PAK5"}]; P1.title="Eski başlık D2";
  const tU=(await pv(five)).result.preview.token, titlesD2=sendCount("title");
  const rU=await paused("listing_locked",()=>apply(five,tU),async()=>{await rename("Çelik Maket Bıçağı");});
  await rename("Metal Gövdeli Maket Bıçağı");
  assert.deepEqual([rU.status,rU.result.stale,rU.result.preview?.newTitle,sendCount("title")-titlesD2,P1.title],[409,true,"Çelik Maket Bıçağı 18 mm (5'li Paket)",0,"Eski başlık D2"],
    "D2: güncellemede standart ad değişti → başlık yazılmadı "+JSON.stringify(rU.result).slice(0,200));
  }

  if(want("D3")){
  // D3) Kapatma sırasında Shopify okuması 502: kayıt önceki açık durumuna döner, önceki doğrulama bilgisi korunur; sağlayıcı
  // toparlanınca hemen yeniden doğrulanır (409 "başka istekte sürüyor" yok).
  const t90=(await pv(k90)).result.preview.token, req90=uuid();
  test.mode.create="lost";
  r=await apply(k90,t90,req90);
  test.mode.create=undefined;
  await db.prepare("UPDATE listing_title_ops SET missing_since=12345 WHERE owner=? AND request_id=?").bind(owner,req90).run();
  const before90=JSON.parse(await opRow(req90));
  test.mode.readDown=true;
  r=await call(owner,"listing-titles",{action:"release",product:k90,account:"test-shop.myshopify.com",requestId:req90});
  test.mode.readDown=false;
  const after90=JSON.parse(await opRow(req90));
  assert.deepEqual([r.status>=500,"released" in r.result,after90.state,after90.missing_since],[true,false,before90.state,12345],"D3: hata sonrası kayıt açık durumda, doğrulama bilgisi korundu "+JSON.stringify({status:r.status,after90}));
  r=await call(owner,"listing-titles",{action:"resume",product:k90,account:"test-shop.myshopify.com",requestId:req90});
  assert.deepEqual([r.status,r.result.result?.kind,withSku("0105-0001-90").length],[200,"create",1],"D3: sağlayıcı toparlanınca hemen tamamlandı "+JSON.stringify(r.result));
  // Gerçekten oluşmamış istekte de 502 sonrası kapatma hemen yeniden denenebilir.
  const t95=(await pv(k95)).result.preview.token, req95=uuid(), before95=test.products.size;
  test.mode.create="lost";
  r=await apply(k95,t95,req95);
  test.mode.create=undefined;
  test.products.delete([...test.products.keys()][before95]);
  test.mode.readDown=true;
  r=await call(owner,"listing-titles",{action:"release",product:k95,account:"test-shop.myshopify.com",requestId:req95});
  test.mode.readDown=false;
  assert.ok(r.status>=500,"D3: 502 kapatmayı tamamlamadı");
  r=await call(owner,"listing-titles",{action:"release",product:k95,account:"test-shop.myshopify.com",requestId:req95});
  assert.deepEqual([r.status,r.result.released],[200,true],"D3: sağlayıcı toparlanınca kapatma hemen yeniden denendi "+JSON.stringify(r.result));
  }

  // ══ İnceleme 7865498041 regresyonları: son Shopify SKU taraması sürerken panel kartı değişir ══════════════════════
  // Kilitten sonra son tarama (`PanelListingBySku`) bekletilir; kart D1'de değiştirilir, tarama sonra tamamlanır.
  const duringScan=async (request,change)=>{
    let open; const gate=new Promise(res=>{open=res;});
    const pending=paused("listing_locked",request,async()=>{test.scanGate=gate;});
    for(let i=0;i<500&&!test.scanHeld;i++)await new Promise(res=>setTimeout(res,10));
    assert.ok(test.scanHeld,"son Shopify taraması bekletildi");
    try{await change();}finally{open();}
    return pending;
  };
  const skuless=()=>[...test.products.values()].filter(p=>p.variants.some(v=>!v.sku)).length;

  if(want("E1")){
  // E1) Taslak: son tarama sürerken panel SKU'su değişir → productCreate yok, Shopify'da SKU'suz ürün kalmaz.
  const t100=(await pv(k100)).result.preview.token, creates=sendCount("create"), skulessBefore=skuless(), sizeBefore=test.products.size;
  const r100=await duringScan(()=>apply(k100,t100),async()=>{
    await db.prepare("UPDATE direct_products SET sku='0105-0001-100-YENI' WHERE owner=? AND id=?").bind(owner,k100).run();
  });
  assert.deepEqual([r100.status,r100.result.stale,"result" in r100.result,sendCount("create")-creates],
    [409,true,false,0],"E1: tarama sürerken SKU değişti → create yok "+JSON.stringify(r100.result).slice(0,200));
  assert.deepEqual([skuless(),test.products.size],[skulessBefore,sizeBefore],"E1: Shopify'da SKU'suz (veya yeni) ürün kalmadı");
  const after=await pv(k100);
  assert.deepEqual([after.result.preview?.kind,after.result.preview?.sku],["create","0105-0001-100-YENI"],"E1: yeni önizleme yeni SKU ile yeniden taranır");
  await db.prepare("UPDATE direct_products SET sku='0105-0001-100' WHERE owner=? AND id=?").bind(owner,k100).run();
  }

  if(want("E2")){
  // E2) Başlık: son tarama sürerken standart ad (model adı) değişir → productUpdate yok, Shopify başlığı aynı.
  const P1=test.products.get("gid://shopify/Product/1");
  P1.variants=[{id:"gid://shopify/ProductVariant/11",sku:"0105-0001-18-PAK5"}]; P1.title="Eski başlık E2";
  const tE=(await pv(five)).result.preview.token, titles=sendCount("title");
  const rename=name=>db.prepare("UPDATE product_models SET name=? WHERE owner=? AND id=?").bind(name,owner,maketModel).run();
  const rE=await duringScan(()=>apply(five,tE),async()=>{await rename("Çelik Maket Bıçağı");});
  await rename("Metal Gövdeli Maket Bıçağı");
  assert.deepEqual([rE.status,rE.result.stale,"result" in rE.result,sendCount("title")-titles,P1.title],[409,true,false,0,"Eski başlık E2"],
    "E2: tarama sürerken standart ad değişti → başlık yazılmadı "+JSON.stringify(rE.result).slice(0,200));
  }

  // ── Stok, kart ve maliyet değişmedi; işlem kayıtları sahibe bağlı ─────────────────────────────────────────────
  assert.deepEqual({moves:await count("stock_movements",owner),balances:JSON.stringify((await db.prepare("SELECT product_id,units,value_minor,revision FROM stock_balances WHERE owner=? ORDER BY product_id").bind(owner).all()).results),
    cards:JSON.stringify((await db.prepare("SELECT id,sku,name,sale_minor,cost_minor FROM direct_products WHERE owner=? ORDER BY id").bind(owner).all()).results)},stockBefore,"stok defteri, kart, fiyat ve maliyet değişmedi");
  assert.equal(await count("listing_title_ops",other),0,"başka hesaba işlem kaydı yazılmadı");
  assert.ok(!JSON.stringify((await db.prepare("SELECT * FROM listing_title_ops").all()).results).includes("fixture-"),"işlem kaydında anahtar yok");
  assert.equal(shops["other-shop.myshopify.com"].mutations.length,0,"başka hesabın mağazasına yazılmadı");

  console.log("PASS Shopify ilan başlığı: doğru mağaza/ürün ve birebir SKU, başka hesap, salt okunur üye, onay öncesi yazmama, yalnız başlık, tekrar, "+
    "eski önizleme (başlık ve eşleşme), çok varyant, izin eksikliği, sağlayıcı hatası, taslak + belirsiz yanıt sonrası tek ürün, dizin gecikmesi, kesin ret, eşzamanlı onay; "+
    "B1 salt okunur önizleme, B2 son kontrol ve sıralama, B3 belirsiz taslak süre/boş okuma/yeni kimlik, B4 sayfalı SKU araması; "+
    "C1 gönderimi süren taslak kapatılamaz, C2 tamamlamada yeniden doğrulama, C3 gönderim öncesi son SKU taraması; "+
    "D1 devredilen istek yazamaz, D2 son kontrolde kart yeniden okunur, D3 kapatmada geçici Shopify hatası; "+
    "E1/E2 son tarama sürerken kart değişir");
} finally {
  await mf.dispose();
}
