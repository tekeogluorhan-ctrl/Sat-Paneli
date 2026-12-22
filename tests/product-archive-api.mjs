// #145 Ürün kartı silme ve arşivleme: Worker + yerel D1. Migration uyumu (0028 öncesi kart), yanlış açılan kartın silinmesi,
// her bağlantı türünde ret ve nedeni, silme sırasında araya giren stok girişi, arşivde yeni alış/satış reddi, geçmişin aynen
// kalması, stok ve mağaza kaydına yazım olmaması, yetki ve çalışma alanı ayrımı. Önce `npm run build`. Gerçek anahtar yok.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";
import { textInvoicePdf } from "./pdf-fixtures.mjs";

const root=resolve("dist/server");
const paths=(await readdir(root,{recursive:true})).filter(p=>p.endsWith(".js")&&p!=="index.js"&&!p.startsWith("."));
const outbound=[];
const mf=new Miniflare({
  modules:["index.js",...paths].map(file=>({type:"ESModule",path:resolve(root,file)})),
  modulesRoot:root, compatibilityDate:"2026-05-15", compatibilityFlags:["nodejs_compat"],
  bindings:{PANEL_OWNER_EMAIL:"panel-owner@example.test",PANEL_OWNER_ACCOUNT_ID:"qa-panel-owner",CHANNEL_VAULT_KEY:Buffer.alloc(32,7).toString("base64"),PANEL_TEST_HOOKS:"1"},
  outboundService:async r=>{outbound.push(r.url);return new Response("unexpected test request",{status:502});},
  d1Databases:["DB"], r2Buckets:["BUCKET"], cf:false,
});
try{
  const db=await mf.getD1Database("DB");
  const uuid=()=>crypto.randomUUID(), now=Date.now();
  const owner="kart-owner", other="kart-baska";
  // ── 0028 öncesi kart: bakiyesi ve hareketi yok; alınan adet 12. Dönüşümden sonra aktif, bilgileri aynı. ─────────────
  const legacy=uuid();
  for(const name of (await readdir("drizzle")).filter(n=>n.endsWith(".sql")).sort()){
    if(name.startsWith("0028_"))await db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(owner,legacy,uuid(),"ESKI-1","Eski kart","",12,now,10000,5000).run();
    const commands=(await readFile("drizzle/"+name,"utf8")).split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean);
    await db.batch(commands.map(s=>db.prepare(s)));
  }
  const origin="http://localhost:43899";
  const headersFor=user=>({"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"});
  const call=async (user,route,payload)=>{
    const headers=user?headersFor(user):{};
    if(payload)Object.assign(headers,{Origin:origin,"Content-Type":"application/json"});
    const res=await mf.dispatchFetch(origin+"/api/"+route,{method:payload?"POST":"GET",headers,body:payload&&JSON.stringify(payload)});
    return {status:res.status,result:await res.json()};
  };
  const direct=(user,payload)=>call(user,"direct-sales",payload);
  const purchases=(user,query="",payload)=>call(user,"purchases"+query,payload);
  const card=async (id,user=owner)=>(await direct(user)).result.panel.products.find(p=>p.id===id);
  const add=async (sku,name,quantity=0,user=owner)=>{const id=uuid();
    const r=await direct(user,{action:"add-product",id,sku,name,barcode:"",quantity,price:10000,totalCost:quantity?String(quantity*5000):null});
    assert.equal(r.status,200,JSON.stringify(r.result));return id;};
  const del=async (id,user=owner,revision)=>direct(user,{action:"delete-product",id,revision:revision??(await card(id))?.revision??uuid()});
  const archive=async (id,archived=true,user=owner)=>direct(user,{action:"archive-product",id,revision:(await card(id)).revision,archived});
  const n=async (q,...b)=>(await db.prepare("SELECT COUNT(*) AS n FROM "+q).bind(...b).first()).n;
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Istanbul"}).format(now);
  const sell=(id,units,key=uuid(),user=owner)=>direct(user,{action:"sell",id:key,source:{channel:"manual",account:"İşletme stoğu"},currency:"TRY",date:today,
    lines:[{productId:id,units,price:10000,vatBp:2000,unitCost:5000}]});
  const listing=sku=>({id:"L-"+sku,title:sku,sku,channel:"trendyol",quantity:1,price:100,currency:"TRY",category:"",active:true});
  const shop=(user,label,snapshot)=>db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)")
    .bind(user,"trendyol",label,"opaque-fixture",JSON.stringify({partial:false,products:[],orders:[],...snapshot}),now,uuid()).run();

  const old=await card(legacy);
  assert.deepEqual([old.quantity,old.sku,old.archivedAt],[12,"ESKI-1",null],"0028 öncesi kart aktif ve aynı stokla");

  // ── 1. Yanlış açılan kart: onaylı silme kalıcı; aynı SKU yeniden açılır; bağlı ayar satırı kalmaz ───────────────────
  const wrong=await add("YANLIS-1","Yanlış açılan kart");
  assert.equal((await direct(owner,{action:"delete-product",id:wrong,revision:uuid()})).status,409,"eski revizyonla silinmez");
  assert.ok(await card(wrong));
  let r=await del(wrong);
  assert.equal(r.status,200,JSON.stringify(r.result));
  assert.equal(r.result.panel.products.some(p=>p.id===wrong),false);
  for(const [table,column] of [["direct_products","id"],["stock_balances","product_id"],["stock_movements","product_id"],["product_skus","product_id"]])
    assert.equal(await n(table+" WHERE owner=? AND "+column+"=?",owner,wrong),0,table);
  assert.equal((await del(wrong)).status,409,"silinmiş kart ikinci kez: güncel kaydı kontrol edin");
  await add("YANLIS-1","Doğru kart");

  // Ürün yapısından açılan kart: sistemin 0 adetlik açılış kaydı hareket sayılmaz; sınıflandırma da silinir.
  const structure=async command=>{const seen=await call(owner,"product-structure",{...command,preview:true});assert.equal(seen.status,200,JSON.stringify(seen.result));
    return call(owner,"product-structure",{...command,preview:false,token:seen.result.effects.token});};
  await structure({action:"load-template"});
  let s=(await call(owner,"product-structure")).result.structure;
  const maket=s.nodes.find(x=>x.level==="external"&&x.code==="010501"), width=s.fields.find(f=>f.scopeId===maket.id&&f.label==="Bıçak genişliği / Boy");
  const model=uuid(), five=uuid();
  assert.equal((await structure({action:"save-model",id:model,revision:null,nodeId:maket.id,code:"0105-0001",name:"Maket",attrs:{}})).status,200);
  const combo={modelId:model,values:{[width.id]:"18"},unit:"PAK",content:5};
  assert.equal((await structure({action:"add-sku",productId:five,combo,sku:null,barcode:""})).status,200);
  assert.equal((await card(five)).quantity,0);
  assert.equal(await n("stock_movements WHERE owner=? AND product_id=? AND kind='opening' AND units=0",owner,five),1,"sistem açılışı var");
  const stateBefore=(await db.prepare("SELECT revision FROM product_structure_state WHERE owner=?").bind(owner).first()).revision;
  r=await del(five);
  assert.equal(r.status,200,JSON.stringify(r.result));
  assert.deepEqual([await n("product_skus WHERE owner=? AND product_id=?",owner,five),await n("stock_movements WHERE owner=? AND product_id=?",owner,five)],[0,0]);
  assert.notEqual((await db.prepare("SELECT revision FROM product_structure_state WHERE owner=?").bind(owner).first()).revision,stateBefore,"yapı sürümü ilerledi");

  // ── 2. Bağlı kartta silme reddi: her bağlantı türü kendi nedenini gösterir ve kart kalır ───────────────────────────
  const refused=async (id,pattern,label)=>{const x=await del(id);
    assert.equal(x.status,409,label+": "+JSON.stringify(x.result.error));
    assert.ok(x.result.blockers.some(b=>pattern.test(b)),label+": "+JSON.stringify(x.result.blockers));
    assert.ok(await card(id),label+": kart duruyor");return x.result.blockers;};
  await refused(legacy,/Fiziki stok sıfır değil \(12\)/,"eski kart");
  const sold=await add("SATIS-1","Satılan kart",2);
  r=await sell(sold,2);
  assert.equal(r.status,200,JSON.stringify(r.result));
  const reasons=await refused(sold,/Doğrudan satışta kullanılmış \(1\)/,"satış");
  assert.ok(reasons.some(b=>/Stok hareketi var/.test(b))&&!reasons.some(b=>/Fiziki stok/.test(b)),"stok 0: "+reasons.join(" "));
  const listed=await add("ILAN-1","İlanlı kart"), ordered=await add("SIPARIS-\"1","Siparişli kart");
  await shop(owner,"4101",{products:[listing("ILAN-1")],orders:[{id:"o1",channel:"trendyol",status:"cancelled",at:now,currency:"TRY",lines:[{id:"l1",sku:"SIPARIS-\"1",units:1}]}]});
  await shop(other,"9999",{products:[listing("BASKA-1")]});
  assert.deepEqual(await refused(listed,/Mağaza ilanına bağlı \(1\)/,"ilan"),["Mağaza ilanına bağlı (1)."]);
  assert.deepEqual(await refused(ordered,/Mağaza siparişinde geçiyor \(1\)/,"sipariş"),["Mağaza siparişinde geçiyor (1)."]);
  assert.equal((await del(await add("BASKA-1","Başkasının ilanı"))).status,200,"başka çalışma alanının ilanı engel değil");

  // Alış: taslakta seçili kart; sonra kesinleşen fatura.
  const bought=await add("ALIS-1","Alınan kart");
  const supplier=(await purchases(owner,"",{action:"save-supplier",id:uuid(),name:"Örnek Tedarik",taxNo:"9876543210"})).result.supplier;
  const invoice=(id,no,product,revision=null)=>({id,revision,source:"offline",platform:null,supplierId:supplier.id,invoiceNo:no,invoiceDate:today,purchaseDate:today,deliveredDate:today,
    currency:"TRY",stockTotal:"50000",waybillNo:null,waybillDate:null,review:[],payableTotal:"60000",dueBasis:null,dueDays:null,dueDate:null,
    lines:[{id:uuid(),docName:"Kalem",docCode:"",docUnit:"ADET",units:10,total:"50000",match:{product},link:null,review:[]}]});
  const pdf=textInvoicePdf([["ORNEK TEDARIK","Fatura No: A1","Tarih: "+today]]);
  const draft=async (id,no,product,body=invoice(id,no,product))=>{
    const saved=await purchases(owner,"",{action:"save-draft",draft:body});
    assert.equal(saved.status,200,JSON.stringify(saved.result));
    const res=await mf.dispatchFetch(origin+"/api/purchases/file?"+new URLSearchParams({id,kind:"invoice",revision:saved.result.purchase.revision,name:"F.pdf"}),{method:"POST",
      headers:{...headersFor(owner),Origin:origin,"Content-Type":"application/pdf"},body:pdf});
    assert.equal(res.status,200);
    return {revision:(await purchases(owner,"?id="+id)).result.purchase.revision,check:(await purchases(owner,"?check="+id)).result.check};
  };
  const inv=uuid(), d=await draft(inv,"A-1",bought);
  assert.deepEqual(await refused(bought,/Taslak alış faturasında seçili \(1\)/,"taslak"),["Taslak alış faturasında seçili (1)."]);
  const post=(id,x,product)=>purchases(owner,"",{action:"post",id,revision:x.revision,stock:{[product]:x.check.items.find(i=>i.productId===product)?.revision??null},acknowledge:true});
  r=await post(inv,d,bought);
  assert.equal(r.status,200,JSON.stringify(r.result));
  await refused(bought,/Alış faturasında kullanılmış \(1\)/,"alış");

  // Koşullar silme anında: okuma temizken araya giren stok girişi silmeyi durdurur.
  await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
  const race=await add("YARIS-1","Yarış kartı");
  await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES ('product_delete','armed')").run();
  const pending=del(race);
  let held=false;
  for(let i=0;i<500&&!held;i++){held=(await db.prepare("SELECT state FROM qa_pause WHERE point='product_delete'").first()).state==="held";if(!held)await new Promise(x=>setTimeout(x,10));}
  assert.ok(held,"silme koşul okumasından sonra bekledi");
  assert.equal((await direct(owner,{action:"add-stock",id:race,revision:(await card(race)).stock.revision,requestId:uuid(),units:3,totalCost:"3000"})).status,200);
  await db.prepare("UPDATE qa_pause SET state='released' WHERE point='product_delete'").run();
  r=await pending;
  assert.deepEqual([r.status,r.result.blockers.some(b=>/Fiziki stok sıfır değil \(3\)/.test(b)),(await card(race)).quantity],[409,true,3],"araya giren giriş: kart ve stok duruyor");

  // ── 3. Arşiv: yeni alış/satış seçimi yok, geçmiş aynen; stok ve mağaza kaydına yazım yok ───────────────────────────
  const item=await add("ARSIV-1","Arşivlenecek kart",10);
  const other2=await add("ARSIV-2","Yerine seçilen kart"), late=await add("ARSIV-3","Geç arşivlenen kart");
  assert.equal((await sell(item,2)).status,200);
  await shop(owner,"4102",{products:[listing("ARSIV-1")]});
  const world=async ()=>JSON.stringify([await db.prepare("SELECT product_id,units,value_minor,revision FROM stock_balances WHERE owner=? ORDER BY product_id").bind(owner).all().then(x=>x.results),
    await n("stock_movements WHERE owner=?",owner),(await db.prepare("SELECT label,revision,snapshot FROM channels WHERE owner=? ORDER BY label").bind(owner).all()).results,
    (await db.prepare("SELECT * FROM stock_sync_runs WHERE owner=?").bind(owner).all()).results]);
  const before=await world();
  const report=async ()=>JSON.stringify((await call(owner,"management?view=cockpit")).result);
  const reportBefore=[JSON.stringify((await direct(owner)).result.panel.orders),await report()];
  assert.equal((await purchases(owner,"?search=ARSIV-1")).result.items.length,1);
  const inv2=uuid(), before2=invoice(inv2,"A-2",item);
  const d2=await draft(inv2,"A-2",item,before2);
  r=await archive(item);
  assert.deepEqual([r.status,typeof r.result.revision],[200,"string"]);
  const archivedCard=await card(item);
  assert.deepEqual([archivedCard.archivedAt>0,archivedCard.quantity],[true,8],"arşivde; stok aynı");
  assert.equal(await world(),before,"stok bakiyesi, hareket, ilan ve eşitleme kaydı değişmedi");
  assert.deepEqual((await purchases(owner,"?search=ARSIV-1")).result.items,[],"alış aramasında yok");
  r=await sell(item,1);
  assert.deepEqual([r.status,/arşivde/.test(r.result.error)],[422,true],"yeni satış reddi");
  assert.equal((await direct(owner,{action:"add-stock",id:item,revision:archivedCard.stock.revision,requestId:uuid(),units:1,totalCost:"100"})).status,422,"yeni stok girişi reddi");
  // İnceleme 5016484061: arşivdeki karta yeni taslak bağı kurulmaz.
  const saveDraft=(id,body,revision=null)=>purchases(owner,"",{action:"save-draft",draft:{...body,id,revision}});
  const drafts=()=>n("purchase_invoices WHERE owner=?",owner), lines=()=>n("purchase_lines WHERE owner=?",owner);
  const stored=[await drafts(),await lines()], fresh=uuid();
  r=await saveDraft(fresh,invoice(fresh,"A-3",item));
  assert.deepEqual([r.status,/Arşivlenecek kart arşivde/.test(r.result.error)],[422,true],"yeni taslakta arşivli kart reddi");
  assert.deepEqual([await drafts(),await lines()],stored,"reddedilen taslak yazılmadı");
  // Arşivden önceki taslak: okunur, öteki alanları kaydedilir, kesinleşmez; bağ başka satıra taşınamaz; kart değiştirilebilir.
  let kept=(await purchases(owner,"?id="+inv2)).result.purchase;
  assert.equal(kept.lines[0].match.product,item,"eski taslak bağıyla okunur");
  const check2=(await purchases(owner,"?check="+inv2)).result.check;
  assert.ok(check2.problems.some(p=>/Arşivlenecek kart arşivde/.test(p.text)),JSON.stringify(check2.problems));
  assert.equal((await post(inv2,{revision:kept.revision,check:check2},item)).status,422,"arşivdeki kartla alış kesinleşmez");
  r=await saveDraft(inv2,{...before2,waybillNo:"IRS-1"},kept.revision);
  assert.equal(r.status,200,"eski bağ dururken öteki alan kaydedilir: "+JSON.stringify(r.result));
  kept=r.result.purchase;
  r=await saveDraft(inv2,{...before2,lines:[{...before2.lines[0],id:uuid()}]},kept.revision);
  assert.deepEqual([r.status,/arşivde/.test(r.result.error)],[422,true],"yeni satırda aynı arşivli kart yeni bağdır");
  r=await saveDraft(inv2,{...before2,lines:[{...before2.lines[0],match:{product:other2}}]},kept.revision);
  assert.deepEqual([r.status,r.result.purchase?.lines[0].match.product],[200,other2],"kart değiştirilir");
  r=await saveDraft(inv2,before2,r.result.purchase.revision);
  assert.deepEqual([r.status,(await purchases(owner,"?id="+inv2)).result.purchase.lines[0].match.product],[422,other2],"değiştirilen satır arşivli karta dönemez");
  // Yarış: ön denetim aktif kartı gördü, yazmadan önce başka oturum arşivledi. Koşul yazmayla aynı batch'te: taslak yazılmaz.
  const lateDraft=uuid(), storedLate=[await drafts(),await lines()];
  await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES ('purchase_draft','armed')").run();
  const saving=saveDraft(lateDraft,invoice(lateDraft,"A-4",late));
  held=false;
  for(let i=0;i<500&&!held;i++){held=(await db.prepare("SELECT state FROM qa_pause WHERE point='purchase_draft'").first()).state==="held";if(!held)await new Promise(x=>setTimeout(x,10));}
  assert.ok(held,"taslak kaydı ön denetimden sonra bekledi");
  assert.equal((await archive(late)).status,200);
  await db.prepare("UPDATE qa_pause SET state='released' WHERE point='purchase_draft'").run();
  r=await saving;
  assert.deepEqual([r.status,/Geç arşivlenen kart arşivde/.test(r.result.error)],[422,true],"araya giren arşiv: "+JSON.stringify(r.result));
  assert.deepEqual([await drafts(),await lines()],storedLate,"araya giren arşivde taslak yazılmadı");
  assert.equal(await world(),before,"reddedilen işlemler stok yazmadı");
  // Geçmiş: satış, hareketler, fatura ve rapor girdisi.
  const panel=(await direct(owner)).result.panel;
  assert.ok(panel.orders.some(o=>o.lines.some(l=>l.sku==="ARSIV-1")),"eski satış görünür");
  assert.equal((await call(owner,"direct-sales?movements="+item)).result.items.length,2,"açılış ve satış hareketi görünür");
  assert.deepEqual([JSON.stringify(panel.orders),await report()],reportBefore,"satış kayıtları ve rapor girdileri arşivlemeden etkilenmez");
  assert.equal((await archive(bought)).status,200);
  assert.equal((await purchases(owner,"?id="+inv)).result.purchase.lines[0].match.product,bought,"eski fatura satırı aynı");
  // Aynı SKU ile yeni kart: arşivdeki kart söylenir. Arşivden çıkınca satış açılır.
  r=await direct(owner,{action:"add-product",id:uuid(),sku:"ARSIV-1",name:"Yeni",barcode:"",quantity:0,price:0,totalCost:null});
  assert.deepEqual([r.status,/arşivdeki Arşivlenecek kart/.test(r.result.error)],[409,true]);
  assert.equal((await archive(item,false)).status,200);
  assert.equal((await sell(item,1)).status,200,"arşivden çıkan kart satılır");
  assert.equal((await card(item)).quantity,7);
  // Yapı seçicide de önerilmez; aynı kombinasyon yeni kart açmaz.
  const ten=uuid();
  assert.equal((await structure({action:"add-sku",productId:ten,combo:{...combo,content:10},sku:null,barcode:""})).status,200);
  const resolvePick=()=>call(owner,"product-structure?"+new URLSearchParams({pick:JSON.stringify({kind:"resolve",selection:{main:s.nodes.find(x=>x.code==="01").id,
    group:s.nodes.find(x=>x.code==="0105").id,external:maket.id,model,values:{[width.id]:"18"},unit:"PAK",content:10}})}));
  assert.equal((await resolvePick()).result.products.length,1);
  assert.equal((await archive(ten)).status,200);
  assert.equal((await resolvePick()).result.products?.length??0,0,"seçicide arşivdeki kart yok");
  r=await call(owner,"product-structure",{action:"add-sku",productId:uuid(),combo:{...combo,content:10},sku:null,barcode:"",preview:true});
  assert.deepEqual([r.status,/arşivdeki/.test(r.result.error)],[409,true],JSON.stringify(r.result));

  // ── 4. Oturum, çalışma alanı ve yetki ────────────────────────────────────────────────────────────────────────────
  const free=await add("SERBEST-1","Serbest kart"), rev=(await card(free)).revision;
  assert.equal((await del(free,null,rev)).status,401);
  assert.equal((await del(free,other,rev)).status,409,"başka çalışma alanı kartı silemez");
  assert.equal((await direct(other,{action:"archive-product",id:free,revision:rev,archived:true})).status,409);
  for(const [id,permissions] of [["kart-okur",{urunler:"view","dogrudan-satis":"write"}],["kart-yazar",{urunler:"write"}]])
    await db.prepare("INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(owner,uuid(),id+"@example.test",id,"active",JSON.stringify(permissions),uuid(),now,owner,now,owner,now).run();
  assert.equal((await del(free,"kart-okur",rev)).status,403);
  assert.equal((await direct("kart-okur",{action:"archive-product",id:free,revision:rev,archived:true})).status,403);
  assert.equal((await card(free)).archivedAt,null);
  assert.equal((await del(free,"kart-yazar",rev)).status,200,"Ürünler ve stok yazma yetkisi yeter");
  assert.deepEqual(outbound,[],"mağazaya istek yok");
  console.log("product-archive-api: tamam");
}finally{ await mf.dispose(); }
