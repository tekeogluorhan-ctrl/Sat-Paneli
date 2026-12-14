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
  // Uygula her zaman önizleme kimliğiyle (#118 inceleme 4919322581): önce önizle, aynı komutu kimlikle uygula.
  const raw=(user,command,preview,token)=>call(user,"product-structure",{...command,preview,...(token?{token}:{})});
  const save=async (user,command,preview=false)=>{
    const seen=await raw(user,command,true);
    if(preview||seen.status!==200)return seen;
    return raw(user,command,false,seen.result.effects.token);
  };
  const pause=async point=>{
    await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
    await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES (?, 'armed')").bind(point).run();
  };
  const held=async point=>{
    for(let i=0;i<500&&(await db.prepare("SELECT state FROM qa_pause WHERE point=?").bind(point).first()).state!=="held";i++)await new Promise(r=>setTimeout(r,10));
    return (await db.prepare("SELECT state FROM qa_pause WHERE point=?").bind(point).first()).state==="held";
  };
  const release=point=>db.prepare("UPDATE qa_pause SET state='released' WHERE point=?").bind(point).run();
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

  // ── İnceleme 6338719884: paket içeriği adet bazlı; PAK = 10 KG Hazır/Değişmez görünmez ve yazılmaz ───────────────
  const kgRow={...rows[0],unit:"PAK = 10 KG"};
  const kgExisting=await save(owner,{action:"classify",rows:[rows[0],kgRow].map((r,i)=>({...r,row:2+i})),approve:[],expect:{}},true);
  assert.deepEqual(kgExisting.result.effects.classify.map(r=>r.status),["error","error"],"aynı karta iki satır");
  const kgOnly=await save(owner,{action:"classify",rows:[kgRow],approve:[],expect:{}},true);
  assert.equal(kgOnly.result.effects.classify[0].status,"error","mevcut sınıflandırmada KG Değişmez değil");
  assert.match(kgOnly.result.effects.classify[0].reasons.join(" "),/Paket içeriği yalnız adet \(ADT\).*PAK = 10 KG/);
  assert.equal((await save(owner,{action:"classify",rows:[rows[0]],approve:[],expect:{}},true)).result.effects.classify[0].status,"unchanged","geçerli PAK = 10 ADT Değişmez");
  const skuBefore=await db.prepare("SELECT model_id,variant_key,unit,content,revision FROM product_skus WHERE owner=? AND product_id=?").bind(owner,legacy).first();
  assert.equal((await save(owner,{action:"classify",rows:[kgRow],approve:[2],expect:{}})).status,200);
  assert.deepEqual(await db.prepare("SELECT model_id,variant_key,unit,content,revision FROM product_skus WHERE owner=? AND product_id=?").bind(owner,legacy).first(),skuBefore,"KG satırı yazılmadı");
  // İlk sınıflandırma: aynı paket adedinde KG reddedilir, ADT ve paketsiz ADT kabul edilir.
  const kgCard=uuid(), adtCard=uuid();
  assert.equal((await direct(owner,{action:"add-product",id:kgCard,sku:"0401-0001-M8X50",name:"Cıvata M8x50",barcode:"",quantity:0,price:0,totalCost:null})).status,200);
  assert.equal((await direct(owner,{action:"add-product",id:adtCard,sku:"0401-0001-M8X60",name:"Cıvata M8x60 tekli",barcode:"",quantity:0,price:0,totalCost:null})).status,200);
  const fresh=[{row:2,sku:"0401-0001-M8X50",barcode:"",name:"",modelCode:"0401-0001",external:"040101",values:"Diş ölçüsü = M10 · Boy = 50",unit:"PAK = 10 KG"},
    {row:3,sku:"0401-0001-M8X60",barcode:"",name:"",modelCode:"0401-0001",external:"040101",values:"Diş ölçüsü = M10 · Boy = 60",unit:"ADT"}];
  const freshPreview=await save(owner,{action:"classify",rows:fresh,approve:[],expect:{}},true);
  assert.deepEqual(freshPreview.result.effects.classify.map(r=>r.status),["error","ready"]);
  assert.equal((await save(owner,{action:"classify",rows:[{...fresh[0],unit:"PAK = 10 ADT"}],approve:[],expect:{}},true)).result.effects.classify[0].status,"ready","aynı satır ADT ile Hazır");
  await ok({action:"classify",rows:fresh,approve:[2],expect:Object.fromEntries(freshPreview.result.effects.classify.map(r=>[String(r.row),r.fingerprint]))},"ilk sınıflandırma");
  assert.deepEqual([await count("product_skus",owner,"product_id='"+kgCard+"'"),await count("product_skus",owner,"product_id='"+adtCard+"'")],[0,1],"KG yazılmadı, ADT yazıldı");

  // ── İnceleme 6338500377 ───────────────────────────────────────────────────────────────────────────────────────
  // 1) Uygula kullanıcının gördüğü önizlemeye bağlı (genişlik ekseni yukarıda pasife alındı; model tekil SKU açar): önizleme 0 kart; başka oturum SKU ekler; eski kimlikle 409, yazma yok.
  s=await read(owner);
  const bare=uuid();
  await ok({action:"save-model",id:bare,revision:null,nodeId:maket.id,code:"0105-0009",name:"Plastik Maket Bıçağı",attrs:{}},"boş model");
  const bareRev=()=>s.models.find(m=>m.id===bare).revision;
  const renameBare={action:"save-model",id:bare,revision:bareRev(),nodeId:maket.id,code:"0105-0009",name:"Sert Plastik Maket Bıçağı",attrs:{}};
  const seen=await raw(owner,renameBare,true);
  assert.deepEqual([seen.status,seen.result.effects.renamed.length],[200,0],"önizleme 0 kart");
  assert.equal((await raw(owner,renameBare,false)).status,409,"önizleme kimliği olmadan uygulama yok");
  const sneaky=uuid();
  await ok({action:"add-sku",productId:sneaky,combo:{modelId:bare,values:{},unit:"ADT",content:null},sku:null,barcode:""},"başka oturum SKU");
  const stale1=await raw(owner,renameBare,false,seen.result.effects.token);
  assert.equal(stale1.status,409,"etki değişti: yazmadan 409");
  assert.deepEqual(stale1.result.effects.renamed.map(r=>r.productId),[sneaky],"yeni önizleme gösterilmemiş SKU'yu içerir");
  assert.equal((await db.prepare("SELECT name FROM product_models WHERE owner=? AND id=?").bind(owner,bare).first()).name,"Plastik Maket Bıçağı","model yazılmadı");
  assert.equal((await db.prepare("SELECT name FROM direct_products WHERE owner=? AND id=?").bind(owner,sneaky).first()).name,"Plastik Maket Bıçağı","kart adı yazılmadı");
  const fresh1=await raw(owner,renameBare,false,stale1.result.effects.token);
  assert.equal(fresh1.status,200,"yeni önizleme onaylanınca yazılır");
  assert.equal((await db.prepare("SELECT name FROM direct_products WHERE owner=? AND id=?").bind(owner,sneaky).first()).name,"Sert Plastik Maket Bıçağı");
  s=fresh1.result.structure;

  // 2) Tanım güncelliği aynı batch'te: A add-sku planlayıp bekler, B kullanılmayan M12'yi siler → A 409, SKU yok.
  await ok({action:"save-option",id:uuid(),revision:null,fieldId:thread.id,label:"M12"},"M12");
  const m12=()=>s.options.find(o=>o.label==="M12");
  const m12Id=m12().id, orphan=uuid();
  const addM12={action:"add-sku",productId:orphan,combo:{modelId:civataModel,values:{[thread.id]:m12Id,[length.id]:"30"},unit:"PAK",content:10},sku:null,barcode:""};
  const tokenM12=(await raw(owner,addM12,true)).result.effects.token;
  await pause("structure:add-sku");
  const pendingA=raw(owner,addM12,false,tokenM12);
  assert.ok(await held("structure:add-sku"),"A planladı ve bekliyor");
  assert.equal((await save(owner,{action:"remove",table:"options",key:m12Id,revision:m12().revision})).status,200,"B M12'yi sildi");
  await release("structure:add-sku");
  const doneA=await pendingA;
  assert.equal(doneA.status,409,"A yazmadan 409: "+JSON.stringify(doneA.result.error));
  assert.match(doneA.result.error,/izinli seçenek/);
  assert.equal(await count("direct_products",owner,"id='"+orphan+"'"),0,"kart açılmadı");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM product_skus AS s, json_each(s.axis_values) AS v WHERE s.owner=? AND v.value=?").bind(owner,m12Id).first()).n,0,"silinen seçeneğe SKU bağlı değil");
  // Pasif seçenek: yeni SKU ve Excel'de yeni bağlama yok.
  s=await read(owner);
  await ok({action:"save-option",id:uuid(),revision:null,fieldId:thread.id,label:"M16"},"M16");
  const m16=s.options.find(o=>o.label==="M16");
  await ok({action:"set-active",table:"options",key:m16.id,revision:m16.revision,active:false},"M16 pasif");
  assert.equal((await save(owner,{action:"add-sku",productId:uuid(),combo:{modelId:civataModel,values:{[thread.id]:m16.id,[length.id]:"30"},unit:"PAK",content:10},sku:null,barcode:""})).status,422,"pasif seçeneğe yeni SKU yok");
  const m14card=uuid();
  assert.equal((await direct(owner,{action:"add-product",id:m14card,sku:"0401-0001-M14X30",name:"Cıvata M14x30",barcode:"",quantity:0,price:0,totalCost:null})).status,200);
  const m16row={row:2,sku:"0401-0001-M14X30",barcode:"",name:"",modelCode:"0401-0001",external:"040101",values:"Diş ölçüsü = M16 · Boy = 30",unit:"PAK = 10 ADT"};
  const m16preview=await save(owner,{action:"classify",rows:[m16row],approve:[],expect:{}},true);
  assert.deepEqual([m16preview.result.effects.classify[0].status,/Pasif tanıma yeni kart bağlanmaz/.test(m16preview.result.effects.classify[0].reasons.join(" "))],["error",true]);
  // Excel: A sınıflandırmayı planlayıp bekler, B M14'ü siler → A 409, sınıflandırma yazılmaz.
  await ok({action:"save-option",id:uuid(),revision:null,fieldId:thread.id,label:"M14"},"M14");
  const m14=s.options.find(o=>o.label==="M14");
  const m14row={...m16row,values:"Diş ölçüsü = M14 · Boy = 30"};
  const m14seen=(await raw(owner,{action:"classify",rows:[m14row],approve:[],expect:{}},true)).result.effects;
  assert.equal(m14seen.classify[0].status,"ready");
  const classifyA={action:"classify",rows:[m14row],approve:[],expect:{2:m14seen.classify[0].fingerprint}};
  await pause("structure:classify");
  const pendingX=raw(owner,classifyA,false,(await raw(owner,classifyA,true)).result.effects.token);
  assert.ok(await held("structure:classify"),"Excel uygulaması planladı ve bekliyor");
  assert.equal((await save(owner,{action:"remove",table:"options",key:m14.id,revision:m14.revision})).status,200,"B M14'ü sildi");
  await release("structure:classify");
  const doneX=await pendingX;
  assert.equal(doneX.status,409,"Excel yazmadan 409: "+JSON.stringify(doneX.result.error));
  assert.equal(await count("product_skus",owner,"product_id='"+m14card+"'"),0,"silinen seçenekle sınıflandırma yazılmadı");
  await db.prepare("DROP TABLE qa_pause").run();

  // 3) Şablon: mevcut kodun üst yolu doğrulanır; çakışma önizlemede, yanlış dala kayıt yok.
  const tree="agac";
  const main99=uuid(), g0105=uuid();
  assert.equal((await save(tree,{action:"save-node",id:main99,revision:null,level:"main",parentId:null,code:"99",name:"Deneme"})).status,200);
  assert.equal((await save(tree,{action:"save-node",id:g0105,revision:null,level:"group",parentId:main99,code:"0105",name:"Kesici"})).status,200);
  const tPreview=await raw(tree,{action:"load-template"},true);
  assert.equal(tPreview.status,200);
  assert.deepEqual(tPreview.result.effects.conflicts,["Mal grubu 0105 Kesici: mevcut kayıt 99 Deneme altında; şablonda 01 El Aletleri altında."]);
  assert.deepEqual(tPreview.result.effects.counts,{},"çakışmada yazılacak değişiklik yok");
  const tApply=await raw(tree,{action:"load-template"},false,tPreview.result.effects.token);
  assert.equal(tApply.status,409,"çakışmalı şablon uygulanmaz");
  assert.deepEqual([await count("product_nodes",tree),await count("product_nodes",tree,"code='010501'"),await count("product_templates",tree)],[2,0,0],"yanlış dala kategori eklenmedi");
  // Farklı üst gruptaki harici mal grubu kodu da çakışmadır.
  await save(tree,{action:"remove",table:"nodes",key:g0105,revision:(await read(tree)).nodes.find(n=>n.id===g0105).revision});
  const g9901=uuid();
  await save(tree,{action:"save-node",id:g9901,revision:null,level:"group",parentId:main99,code:"9901",name:"Özel"});
  await save(tree,{action:"save-node",id:uuid(),revision:null,level:"external",parentId:g9901,code:"010501",name:"Maket"});
  const extConflict=await raw(tree,{action:"load-template"},true);
  assert.deepEqual(extConflict.result.effects.conflicts,["Harici mal grubu 010501 Maket: mevcut kayıt 9901 Özel altında; şablonda 0105 Kesici El Aletleri altında."]);
  // Aynı yapıdaki tekrar yükleme çakışmasız.
  assert.equal((await raw(owner,{action:"load-template"},true)).result.effects.conflicts,undefined);

  console.log("PASS ürün yapısı: oturum, şablon 10/55/163 ve tekrar yükleme, alan/seçenek/model, 5'li/10'lu SKU, eşzamanlı tek kart, iki hesap, sahte üst kayıt, pasif/silme, tanım önizlemesi, Excel sınıflandırma (kart/bakiye/fatura aynı)");
}finally{
  await mf.dispose();
}
