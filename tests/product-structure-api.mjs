// #118 Ürün yapısı: Worker + yerel D1. Oturum ve kaynak, şablon (10/55/163, tekrar yükleme, stok yok), alan/seçenek/model,
// 18 mm / 5 ADT PAK standart adı ve aynı SKU, 10 ADT PAK ayrı kart, eşzamanlı iki kayıt tek kart, iki ayrı hesap, sahte üst kayıt,
// pasif/silme, tanım önizlemesi ve Excel sınıflandırması (belirsiz eşleşme onayı; kart, bakiye, değer, maliyet, hareket ve fatura
// geçmişi aynı). Önce `npm run build`. Test verileri kişisel veri ve gerçek anahtar içermez.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

const root=resolve("dist/server");
const paths=(await readdir(root,{recursive:true})).filter(p=>p.endsWith(".js")&&p!=="index.js"&&!p.startsWith("."));
const mf=new Miniflare({
  modules:["index.js",...paths].map(file=>({type:"ESModule",path:resolve(root,file)})),
  modulesRoot:root, compatibilityDate:"2026-05-15", compatibilityFlags:["nodejs_compat"],
  bindings:{PANEL_OWNER_EMAIL:"panel-owner@example.test",PANEL_OWNER_ACCOUNT_ID:"qa-panel-owner",PANEL_STOCK_JOB_TOKEN:"test-stock-job",
    CHANNEL_VAULT_KEY:Buffer.alloc(32,7).toString("base64"),PANEL_TEST_HOOKS:"1"},
  outboundService:async()=>new Response("unexpected test request",{status:502}),
  d1Databases:["DB"], r2Buckets:["BUCKET"], cf:false,
});
try{
  const db=await mf.getD1Database("DB");
  for(const name of (await readdir("drizzle")).filter(n=>n.endsWith(".sql")).sort()){
    const commands=(await readFile("drizzle/"+name,"utf8")).split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean);
    await db.batch(commands.map(s=>db.prepare(s)));
  }
  const origin="http://localhost:43899";
  const headersFor=user=>({"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"});
  const call=async (user,route,payload,extra={})=>{
    const headers={...(user?headersFor(user):{}),...extra};
    if(payload)Object.assign(headers,{Origin:origin,"Content-Type":"application/json"},extra);
    const res=await mf.dispatchFetch(origin+"/api/"+route,{method:payload?"POST":"GET",headers,body:payload&&JSON.stringify(payload)});
    return {status:res.status,result:await res.json()};
  };
  const read=async user=>(await call(user,"product-structure")).result.structure;
  const save=(user,command,preview=false)=>call(user,"product-structure",{...command,preview});
  const direct=(user,payload)=>call(user,"direct-sales",payload);
  const uuid=()=>crypto.randomUUID();
  const count=async (table,user,where="1")=>(await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner=? AND ${where}`).bind(user).first()).n;
  const owner="nalbur", other="baska";

  // ── Oturum ve kaynak ──────────────────────────────────────────────────────────────────────────────────────────
  assert.equal((await call(null,"product-structure")).status,401);
  assert.equal((await save(null,{action:"load-template"})).status,401);
  const forged=await mf.dispatchFetch(origin+"/api/product-structure",{method:"POST",headers:{...headersFor(owner),Origin:"http://wrong.example","Content-Type":"application/json"},
    body:JSON.stringify({action:"load-template",preview:true})});
  assert.equal(forged.status,403);
  assert.equal((await save(owner,{action:"save-field",id:uuid(),revision:null,scopeId:uuid(),label:"X",kind:"renk",unit:"",required:false,showWhen:null})).status,400);

  // ── Mevcut kart: stok, maliyet, hareket ve işlenmiş fatura (sınıflandırma öncesi/sonrası karşılaştırılır) ─────────────
  const legacy=uuid(), legacy2=uuid();
  assert.equal((await direct(owner,{action:"add-product",id:legacy,sku:"0401-0001-M10X30",name:"Cıvata M10x30 10'lu",barcode:"8690000000011",quantity:10,price:9900,totalCost:"120000"})).status,200);
  assert.equal((await direct(owner,{action:"add-product",id:legacy2,sku:"0401-0001-M10X40",name:"Cıvata M10x40",barcode:"8690000000012",quantity:0,price:0,totalCost:null})).status,200);
  const stockRev=(await db.prepare("SELECT revision FROM stock_balances WHERE owner=? AND product_id=?").bind(owner,legacy).first()).revision;
  assert.equal((await direct(owner,{action:"add-stock",id:legacy,revision:stockRev,requestId:uuid(),units:20,totalCost:"300000"})).status,200);
  const receipt=(await db.prepare("SELECT id FROM stock_movements WHERE owner=? AND product_id=? ORDER BY seq DESC LIMIT 1").bind(owner,legacy).first()).id;
  const inv=uuid(), now=Date.now();
  await db.batch([
    db.prepare("INSERT INTO purchase_invoices (owner,id,revision,status,source,invoice_no,invoice_key,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(owner,inv,uuid(),"posted","local","FTR-118","FTR118",now,now),
    db.prepare("INSERT INTO purchase_lines (owner,invoice_id,id,position,doc_name,units,total_minor,product_id,movement_id) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(owner,inv,uuid(),0,"Cıvata M10x30",20,"300000",legacy,receipt),
  ]);
  const snapshot=async ()=>({
    card:await db.prepare("SELECT id,sku,name,barcode,variant,received_units,cost_minor,sale_minor FROM direct_products WHERE owner=? AND id=?").bind(owner,legacy).first(),
    balance:await db.prepare("SELECT units,value_minor,cost_state,revision,seq FROM stock_balances WHERE owner=? AND product_id=?").bind(owner,legacy).first(),
    movements:(await db.prepare("SELECT id,seq,kind,units,value_minor FROM stock_movements WHERE owner=? AND product_id=? ORDER BY seq").bind(owner,legacy).all()).results,
    lines:(await db.prepare("SELECT id,invoice_id,product_id,movement_id,units,total_minor FROM purchase_lines WHERE owner=?").bind(owner).all()).results,
    invoices:(await db.prepare("SELECT id,revision,status FROM purchase_invoices WHERE owner=?").bind(owner).all()).results,
  });
  const before=await snapshot();
  assert.deepEqual([before.balance.units,before.balance.value_minor],[30,"420000"],"10 PAK/1.200 TL + 20 PAK/3.000 TL = 30 PAK/4.200 TL");

  // ── Şablon: önizleme yazmaz; onayla 10/55/163; tekrar yükleme çoğaltmaz; stok ve kart oluşturmaz ─────────────────
  const cardsBefore=await count("direct_products",owner), movesBefore=await count("stock_movements",owner);
  const pre=await save(owner,{action:"load-template"},true);
  assert.equal(pre.status,200);
  assert.match(pre.result.effects.notes[0],/10 ana grup, 55 mal grubu, 163 harici mal grubu/);
  assert.equal(await count("product_nodes",owner),0,"önizleme yazmaz");
  assert.equal((await save(owner,{action:"load-template"})).status,200);
  const levels=async user=>(await db.prepare("SELECT level, COUNT(*) AS n FROM product_nodes WHERE owner=? GROUP BY level ORDER BY level").bind(user).all()).results.map(r=>r.level+":"+r.n);
  assert.deepEqual(await levels(owner),["external:163","group:55","main:10"]);
  assert.equal((await save(owner,{action:"load-template"})).status,200);
  assert.deepEqual(await levels(owner),["external:163","group:55","main:10"],"tekrar yükleme ağacı çoğaltmaz");
  assert.equal(await count("product_fields",owner) > 100, true);
  assert.deepEqual([await count("direct_products",owner),await count("stock_movements",owner),await count("product_models",owner),await count("product_skus",owner)],
    [cardsBefore,movesBefore,0,0],"şablon kart, stok, model veya SKU açmaz");
  assert.equal((await db.prepare("SELECT code FROM product_nodes WHERE owner=? AND code='010501'").bind(owner).first()).code,"010501","kod metin, baştaki sıfır korunur");

  // ── Alanlar, seçenekler, modeller ────────────────────────────────────────────────────────────────────────────
  let s=await read(owner);
  const ext=code=>s.nodes.find(n=>n.level==="external"&&n.code===code);
  const field=(scope,label)=>s.fields.find(f=>f.scopeId===scope&&f.label===label);
  const maket=ext("010501"), civata=ext("040101");
  const width=field(maket.id,"Bıçak genişliği / Boy"), thread=field(civata.id,"Diş ölçüsü"), length=field(civata.id,"Boy");
  const ok=async (command,msg)=>{ const r=await save(owner,command); assert.equal(r.status,200,msg+": "+JSON.stringify(r.result.error)); s=r.result.structure; return r; };
  await ok({action:"save-field",id:width.id,revision:width.revision,scopeId:maket.id,label:width.label,kind:"number",unit:"mm",required:true,showWhen:null},"genişlik mm");
  await ok({action:"save-field",id:thread.id,revision:thread.revision,scopeId:civata.id,label:thread.label,kind:"option",unit:"",required:true,showWhen:null},"diş seçenek");
  await ok({action:"save-field",id:length.id,revision:length.revision,scopeId:civata.id,label:length.label,kind:"number",unit:"mm",required:true,showWhen:null},"boy mm");
  for(const label of ["M8","M10"])await ok({action:"save-option",id:uuid(),revision:null,fieldId:thread.id,label},"seçenek");
  const stale=await save(owner,{action:"save-field",id:width.id,revision:width.revision,scopeId:maket.id,label:"X",kind:"number",unit:"mm",required:true,showWhen:null});
  assert.equal(stale.status,409,"eski revizyon");
  assert.ok(stale.result.structure,"çakışmada güncel yapı döner");
  const maketModel=uuid(), civataModel=uuid();
  await ok({action:"save-model",id:maketModel,revision:null,nodeId:maket.id,code:"0105-0001",name:"Metal Gövdeli Maket Bıçağı",attrs:{}},"maket");
  await ok({action:"save-model",id:civataModel,revision:null,nodeId:civata.id,code:"0401-0001",name:"Altıbaşlı Cıvata DIN 933 8.8 Galvaniz",attrs:{}},"cıvata");
  assert.equal((await save(owner,{action:"save-model",id:uuid(),revision:null,nodeId:maket.id,code:"0105-0001",name:"Kopya",attrs:{}})).status,409,"model kodu tekil");

  // ── Sahte üst kayıt ve iki ayrı hesap ────────────────────────────────────────────────────────────────────────
  assert.equal((await save(owner,{action:"save-node",id:uuid(),revision:null,level:"group",parentId:uuid(),code:"9901",name:"Sahte"})).status,404);
  assert.equal((await save(owner,{action:"save-node",id:uuid(),revision:null,level:"group",parentId:maket.id,code:"9902",name:"Yanlış düzey"})).status,404);
  assert.equal((await save(other,{action:"save-model",id:uuid(),revision:null,nodeId:maket.id,code:"X-1",name:"Başka hesap",attrs:{}})).status,404,"başka hesabın grubu görünmez");
  assert.equal((await save(other,{action:"set-active",table:"nodes",key:maket.id,revision:maket.revision,active:false})).status,404);
  assert.equal((await save(other,{action:"add-sku",productId:uuid(),combo:{modelId:maketModel,values:{[width.id]:"18"},unit:"PAK",content:5},sku:null,barcode:""})).status,404);
  assert.equal((await save(other,{action:"classify",rows:[{row:2,sku:"0401-0001-M10X30",barcode:"",name:"",modelCode:"0401-0001",external:"040101",values:"Diş ölçüsü = M10 · Boy = 30",unit:"PAK = 10 ADT"}],approve:[],expect:{}},true)).result.effects.classify[0].status,"error","başka hesabın kartı ve modeli yok");
  assert.equal((await read(other)).nodes.length,0);
  assert.equal(await count("product_nodes",other),0);

  // ── SKU: 18 mm / 5 ADT PAK, eşdeğer kombinasyon aynı kart, 10 ADT PAK ayrı ──────────────────────────────────────
  const five=uuid();
  const skuPreview=await save(owner,{action:"add-sku",productId:five,combo:{modelId:maketModel,values:{[width.id]:"18"},unit:"PAK",content:5},sku:null,barcode:""},true);
  assert.deepEqual(skuPreview.result.effects.sku,{productId:five,sku:"0105-0001-18-PAK5",name:"Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)",existing:false});
  assert.equal(await count("direct_products",owner,"id='"+five+"'"),0,"önizleme kart açmaz");
  await ok({action:"add-sku",productId:five,combo:{modelId:maketModel,values:{[width.id]:"18"},unit:"PAK",content:5},sku:null,barcode:""},"5'li");
  const card5=await db.prepare("SELECT sku,name,variant,received_units FROM direct_products WHERE owner=? AND id=?").bind(owner,five).first();
  assert.deepEqual(card5,{sku:"0105-0001-18-PAK5",name:"Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)",variant:"18 mm · 5'li Paket",received_units:0});
  assert.equal(await count("stock_movements",owner,"product_id='"+five+"'"),0,"stoksuz kart");
  const same=await ok({action:"add-sku",productId:uuid(),combo:{modelId:maketModel,values:{[width.id]:"18,0 mm"},unit:"pak",content:5},sku:"BASKA",barcode:""},"eşdeğer");
  assert.deepEqual([same.result.effects.sku.existing,same.result.effects.sku.productId],[true,five]);
  const ten=uuid();
  await ok({action:"add-sku",productId:ten,combo:{modelId:maketModel,values:{[width.id]:"18"},unit:"PAK",content:10},sku:null,barcode:""},"10'lu");
  assert.equal((await db.prepare("SELECT name FROM direct_products WHERE owner=? AND id=?").bind(owner,ten).first()).name,"Metal Gövdeli Maket Bıçağı 18 mm (10'lu Paket)");
  assert.equal(await count("product_skus",owner,"model_id='"+maketModel+"'"),2);
  assert.equal((await save(owner,{action:"add-sku",productId:uuid(),combo:{modelId:maketModel,values:{[width.id]:"18"},unit:"ADT",content:5},sku:null,barcode:""})).status,422,"ADT'de içerik uygulanamaz");

  // ── Eşzamanlı iki kayıt: aynı kombinasyon tek karta iner ────────────────────────────────────────────────────────
  await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
  await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES ('structure:add-sku','armed')").run();
  const a=uuid(), b=uuid(), combo={modelId:maketModel,values:{[width.id]:"25"},unit:"ADT",content:null};
  const first=save(owner,{action:"add-sku",productId:a,combo,sku:null,barcode:""});
  for(let i=0;i<500&&(await db.prepare("SELECT state FROM qa_pause WHERE point='structure:add-sku'").first()).state!=="held";i++)await new Promise(r=>setTimeout(r,10));
  assert.equal((await db.prepare("SELECT state FROM qa_pause WHERE point='structure:add-sku'").first()).state,"held","ilk istek planladı ve bekliyor");
  const second=await save(owner,{action:"add-sku",productId:b,combo,sku:null,barcode:""});
  assert.equal(second.status,200);
  await db.prepare("UPDATE qa_pause SET state='released' WHERE point='structure:add-sku'").run();
  const firstDone=await first;
  assert.equal(firstDone.status,200,JSON.stringify(firstDone.result.error));
  assert.deepEqual([firstDone.result.effects.sku.existing,firstDone.result.effects.sku.productId],[true,b],"yarışı kaybeden mevcut kartı döndürür");
  assert.equal(await count("direct_products",owner,"id='"+a+"'"),0,"ikinci kart açılmadı");
  assert.equal(await count("product_skus",owner,"model_id='"+maketModel+"' AND unit='ADT'"),1);
  await db.prepare("DROP TABLE qa_pause").run();

  // ── Tanım önizlemesi, pasif ve silme ───────────────────────────────────────────────────────────────────────────
  const model=s.models.find(m=>m.id===maketModel);
  const rename=await save(owner,{action:"save-model",id:model.id,revision:model.revision,nodeId:model.nodeId,code:model.code,name:"Çelik Maket Bıçağı",attrs:{}},true);
  assert.equal(rename.result.effects.renamed.length,3);
  assert.equal((await db.prepare("SELECT name FROM direct_products WHERE owner=? AND id=?").bind(owner,five).first()).name,"Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)","önizleme yazmaz");
  s=await read(owner);
  await ok({action:"save-model",id:model.id,revision:s.models.find(m=>m.id===maketModel).revision,nodeId:model.nodeId,code:model.code,name:"Çelik Maket Bıçağı",attrs:{}},"ad");
  assert.deepEqual(await db.prepare("SELECT sku,name FROM direct_products WHERE owner=? AND id=?").bind(owner,five).first(),{sku:"0105-0001-18-PAK5",name:"Çelik Maket Bıçağı 18 mm (5'li Paket)"},"SKU aynı");
  const usedWidth=s.fields.find(f=>f.id===width.id);
  assert.equal((await save(owner,{action:"remove",table:"fields",key:usedWidth.id,revision:usedWidth.revision})).status,409,"kullanılan alan silinmez");
  assert.equal((await save(owner,{action:"set-active",table:"fields",key:usedWidth.id,revision:usedWidth.revision,active:false})).status,200,"pasife alınır");
  s=await read(owner);
  assert.equal(s.names[five],"Çelik Maket Bıçağı 18 mm (5'li Paket)","pasif alan eski kartta görünür");
  const m8=s.options.find(o=>o.label==="M8");
  assert.equal((await save(owner,{action:"remove",table:"options",key:m8.id,revision:m8.revision})).status,200,"kullanılmamış seçenek silinir");
  const extra=uuid();
  await ok({action:"save-node",id:extra,revision:null,level:"main",parentId:null,code:"99",name:"Deneme grubu"},"yeni ana grup");
  const extraNode=s.nodes.find(n=>n.id===extra);
  assert.equal((await save(owner,{action:"remove",table:"nodes",key:extra,revision:extraNode.revision})).status,200,"boş kategori silinir");
  assert.equal(await count("product_nodes",owner,"id='"+extra+"'"),0);
  // Silme yarışı: alan önizlemeden sonra kullanılırsa batch koşulu reddeder.
  const unused=uuid();
  await ok({action:"save-field",id:unused,revision:null,scopeId:civata.id,label:"Kaplama",kind:"text",unit:"",required:false,showWhen:null},"kaplama");
  const unusedRev=s.fields.find(f=>f.id===unused).revision;
  await db.prepare("UPDATE product_skus SET axis_values=json_set(axis_values,'$.'||?, 'X') WHERE owner=? AND product_id=?").bind(unused,owner,ten).run();
  assert.equal((await save(owner,{action:"remove",table:"fields",key:unused,revision:unusedRev})).status,409);
  await db.prepare("UPDATE product_skus SET axis_values=json_remove(axis_values,'$.'||?) WHERE owner=? AND product_id=?").bind(unused,owner,ten).run();

  // ── Excel sınıflandırma: tam SKU, belirsiz eşleşme onayı, kart ve stok aynı ─────────────────────────────────────
  const rows=[
    {row:2,sku:"0401-0001-M10X30",barcode:"8690000000011",name:"",modelCode:"0401-0001",external:"040101 Altıbaşlı Cıvata",values:"Diş ölçüsü = M10 · Boy = 30",unit:"PAK = 10 ADT"},
    {row:3,sku:"0401-0001-M10X40",barcode:"8690000000099",name:"",modelCode:"0401-0001",external:"040101 Altıbaşlı Cıvata",values:"Diş ölçüsü = M10 · Boy = 40",unit:"PAK = 10 ADT"},
    {row:4,sku:"YOK-1",barcode:"",name:"",modelCode:"0401-0001",external:"040101",values:"Diş ölçüsü = M10 · Boy = 50",unit:"PAK = 10 ADT"},
  ];
  const preview=await save(owner,{action:"classify",rows,approve:[],expect:{}},true);
  assert.deepEqual(preview.result.effects.classify.map(r=>r.status),["ready","review","error"]);
  assert.equal(await count("product_skus",owner,"product_id IN ('"+legacy+"','"+legacy2+"')"),0,"önizleme yazmaz");
  const expect=Object.fromEntries(preview.result.effects.classify.map(r=>[String(r.row),r.fingerprint]));
  await ok({action:"classify",rows,approve:[],expect},"yalnız hazır satır");
  assert.equal(await count("product_skus",owner,"product_id='"+legacy+"'"),1);
  assert.equal(await count("product_skus",owner,"product_id='"+legacy2+"'"),0,"belirsiz satır onaysız uygulanmaz");
  const stalePreview=await save(owner,{action:"classify",rows,approve:[3],expect});
  assert.equal(stalePreview.status,409,"önizlemeden sonra değişen durum");
  const again=await save(owner,{action:"classify",rows,approve:[],expect:{}},true);
  assert.deepEqual(again.result.effects.classify.map(r=>r.status),["unchanged","review","error"]);
  await ok({action:"classify",rows,approve:[3],expect:Object.fromEntries(again.result.effects.classify.map(r=>[String(r.row),r.fingerprint]))},"onaylı satır");
  assert.equal(await count("product_skus",owner,"product_id='"+legacy2+"'"),1);
  const after=await snapshot();
  assert.deepEqual(after,before,"kart kimliği, SKU, ad, bakiye, stok değeri, maliyet, hareketler ve fatura geçmişi aynı");
  assert.equal(after.balance.value_minor,"420000");
  assert.equal(Number(after.balance.value_minor)/after.balance.units,14000,"140 TL/PAK ortalama");
  // Sınıflandırılmış eski kart aynı kombinasyonu tekrar açtırmaz.
  const dup=await ok({action:"add-sku",productId:uuid(),combo:{modelId:civataModel,values:{[thread.id]:s.options.find(o=>o.label==="M10").id,[length.id]:"30"},unit:"PAK",content:10},sku:null,barcode:""},"tekrar");
  assert.deepEqual([dup.result.effects.sku.existing,dup.result.effects.sku.productId],[true,legacy]);

  console.log("PASS ürün yapısı: oturum, şablon 10/55/163 ve tekrar yükleme, alan/seçenek/model, 5'li/10'lu SKU, eşzamanlı tek kart, iki hesap, sahte üst kayıt, pasif/silme, tanım önizlemesi, Excel sınıflandırma (kart/bakiye/fatura aynı)");
}finally{
  await mf.dispose();
}
