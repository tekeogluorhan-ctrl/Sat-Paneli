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
  return {products:new Map(products.map(p=>[p.id,p])),mutations:[],mode:{},seq:100,searchLag:new Set()};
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
  if(query.startsWith("query PanelListingBySku")){
    const sku=JSON.parse(variables.q.slice(4));
    const nodes=[...shop.products.values()].filter(p=>!shop.searchLag.has(p.id)).flatMap(p=>p.variants.filter(v=>v.sku.startsWith(sku)).map(v=>({...v,product:node(p)})));
    return Response.json({data:{productVariants:{nodes}}});
  }
  if(query.startsWith("query PanelListingProduct")){const p=shop.products.get(variables.id);return Response.json({data:{product:p?node(p):null}});}
  if(query.startsWith("query PanelListingHandle")){const p=[...shop.products.values()].find(x=>x.handle===variables.handle);return Response.json({data:{productByIdentifier:p?node(p):null}});}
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

  // ── Stok, kart ve maliyet değişmedi; işlem kayıtları sahibe bağlı ─────────────────────────────────────────────
  assert.deepEqual({moves:await count("stock_movements",owner),balances:JSON.stringify((await db.prepare("SELECT product_id,units,value_minor,revision FROM stock_balances WHERE owner=? ORDER BY product_id").bind(owner).all()).results),
    cards:JSON.stringify((await db.prepare("SELECT id,sku,name,sale_minor,cost_minor FROM direct_products WHERE owner=? ORDER BY id").bind(owner).all()).results)},stockBefore,"stok defteri, kart, fiyat ve maliyet değişmedi");
  assert.equal(await count("listing_title_ops",other),0,"başka hesaba işlem kaydı yazılmadı");
  assert.ok(!JSON.stringify((await db.prepare("SELECT * FROM listing_title_ops").all()).results).includes("fixture-"),"işlem kaydında anahtar yok");
  assert.equal(shops["other-shop.myshopify.com"].mutations.length,0,"başka hesabın mağazasına yazılmadı");

  console.log("PASS Shopify ilan başlığı: doğru mağaza/ürün ve birebir SKU, başka hesap, salt okunur üye, onay öncesi yazmama, yalnız başlık, tekrar, "+
    "eski önizleme (başlık ve eşleşme), çok varyant, izin eksikliği, sağlayıcı hatası, taslak + belirsiz yanıt sonrası tek ürün, dizin gecikmesi, kesin ret, eşzamanlı onay");
} finally {
  await mf.dispose();
}
