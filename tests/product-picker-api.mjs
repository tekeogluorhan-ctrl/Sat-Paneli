// #119 Ortak ürün seçici ve SKU bazlı alış: Worker + yerel D1 + yerel R2. Seçici ucu (oturum, sahiplik, üst zincir, yalnız aktif
// kayıtlar, Türkçe eşleşme, ürün → seçim), kabul örneği Stok ekle ve Satın alma yollarından: 10 PAK / 1.200 TL + 20 PAK / 3.000 TL
// = 30 PAK, 4.200 TL, 140 TL/PAK; alış 150 TL/PAK. Çift onay, ağ sonrası tekrar, eşzamanlı onay, bakiye revizyonu ve önceki elle
// girişe bağlı fatura ikinci stok hareketi üretmez. Önce `npm run build`. Kişisel veri ve gerçek anahtar yok.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";
import { textInvoicePdf } from "./pdf-fixtures.mjs";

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
  const call=async (user,route,payload)=>{
    const headers=user?headersFor(user):{};
    if(payload)Object.assign(headers,{Origin:origin,"Content-Type":"application/json"});
    const res=await mf.dispatchFetch(origin+"/api/"+route,{method:payload?"POST":"GET",headers,body:payload&&JSON.stringify(payload)});
    return {status:res.status,result:await res.json()};
  };
  const save=async (user,command)=>{
    const seen=await call(user,"product-structure",{...command,preview:true});
    if(seen.status!==200)return seen;
    return call(user,"product-structure",{...command,preview:false,token:seen.result.effects.token});
  };
  const pick=(user,query)=>call(user,"product-structure?"+new URLSearchParams({pick:JSON.stringify(query)}));
  const labels=r=>r.result.items.map(i=>i.label);
  const purchases=(user,query="",payload)=>call(user,"purchases"+query,payload);
  const direct=(user,payload)=>call(user,"direct-sales",payload);
  const upload=async (user,id,revision,bytes)=>{
    const res=await mf.dispatchFetch(origin+"/api/purchases/file?"+new URLSearchParams({id,kind:"invoice",revision,name:"Fatura.pdf"}),{method:"POST",
      headers:{...headersFor(user),Origin:origin,"Content-Type":"application/pdf"},body:bytes});
    return {status:res.status,result:await res.json()};
  };
  const uuid=()=>crypto.randomUUID();
  const balance=async (user,id)=>db.prepare("SELECT units,value_minor AS value FROM stock_balances WHERE owner=? AND product_id=?").bind(user,id).first();
  const moves=async (user,id,where="1")=>(await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=? AND product_id=? AND "+where).bind(user,id).first()).n;
  const stockRev=async (user,id)=>(await direct(user)).result.panel.products.find(p=>p.id===id).stock.revision;
  const owner="nalbur", other="baska";
  const pdf=textInvoicePdf([["NALBUR TEDARIK A.S.","Fatura No: NB2026000001","Tarih: 2026-12-10","Maket bicagi 5li paket 20 PAK 3000.00"]]);

  // ── Ürün yapısı: şablon, maket bıçağı (bıçak genişliği mm), 5'li ve 10'lu PAK kartları ─────────────────────────────
  assert.equal((await save(owner,{action:"load-template"})).status,200);
  let s=(await call(owner,"product-structure")).result.structure;
  const ext=code=>s.nodes.find(n=>n.level==="external"&&n.code===code), node=code=>s.nodes.find(n=>n.code===code);
  const maket=ext("010501"), width=s.fields.find(f=>f.scopeId===maket.id&&f.label==="Bıçak genişliği / Boy");
  assert.equal((await save(owner,{action:"save-field",id:width.id,revision:width.revision,scopeId:maket.id,label:width.label,kind:"number",unit:"mm",required:true,showWhen:null})).status,200);
  const model=uuid(), five=uuid(), ten=uuid();
  assert.equal((await save(owner,{action:"save-model",id:model,revision:null,nodeId:maket.id,code:"0105-0001",name:"Metal Gövdeli Maket Bıçağı",attrs:{}})).status,200);
  assert.equal((await save(owner,{action:"add-sku",productId:five,combo:{modelId:model,values:{[width.id]:"18"},unit:"PAK",content:5},sku:null,barcode:"8690000000501"})).status,200);
  assert.equal((await save(owner,{action:"add-sku",productId:ten,combo:{modelId:model,values:{[width.id]:"18"},unit:"PAK",content:10},sku:null,barcode:""})).status,200);
  s=(await call(owner,"product-structure")).result.structure;

  // ── Seçici: oturum, zincir, aktif kayıtlar, Türkçe eşleşme ───────────────────────────────────────────────────────
  assert.equal((await pick(null,{kind:"options",step:"main",selection:{},q:"",offset:0})).status,401);
  assert.equal((await call(owner,"product-structure?pick=%7Bbozuk")).status,400);
  assert.equal(labels(await pick(owner,{kind:"options",step:"main",selection:{},q:"",offset:0})).length,10);
  const main01=node("01").id, g0105=node("0105").id;
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"group",selection:{main:main01},q:"kesi",offset:0})),["Kesici El Aletleri"],"El Aletleri + kesi");
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"external",selection:{main:main01,group:g0105},q:"maket",offset:0})),["Maket Bıçağı ve Yedek Uç"]);
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"group",selection:{main:node("04").id},q:"kesi",offset:0})),[],"başka ana grup");
  assert.equal((await pick(owner,{kind:"options",step:"external",selection:{main:node("04").id,group:g0105},q:"",offset:0})).status,422,"üst zincir sunucuda doğrulanır");
  const sel={main:main01,group:g0105,external:maket.id,model};
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"model",selection:{main:main01,group:g0105,external:maket.id},q:"metal",offset:0})),["Metal Gövdeli Maket Bıçağı"]);
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"axis",field:width.id,selection:sel,q:"",offset:0})),["18 mm"]);
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"unit",selection:{...sel,values:{[width.id]:"18"}},q:"",offset:0})),["PAK · Paket"]);
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"content",selection:{...sel,values:{[width.id]:"18"},unit:"PAK"},q:"",offset:0})),["5 ADT","10 ADT"]);
  const resolved=await pick(owner,{kind:"resolve",selection:{...sel,values:{[width.id]:"18"},unit:"PAK",content:5}});
  assert.deepEqual(resolved.result.products.map(p=>[p.productId,p.sku,p.packLabel]),[[five,"0105-0001-18-PAK5","5'li Paket"]]);
  // Ürün ara: tam barkod ilk sırada; ürün → seçim (otomatik doldurma).
  const found=(await purchases(owner,"?search=8690000000501")).result.items;
  assert.deepEqual([found[0].id,found[0].exact],[five,true],"tam barkod ilk sırada");
  const of=(await pick(owner,{kind:"of",product:five})).result.of;
  assert.deepEqual([of.labels.main,of.labels.group,of.labels.external,of.labels.model,of.labels["axis:"+width.id],of.labels.unit,of.labels.content],
    ["El Aletleri","Kesici El Aletleri","Maket Bıçağı ve Yedek Uç","Metal Gövdeli Maket Bıçağı","18 mm","PAK · Paket","5 ADT"]);
  // Sahiplik: başka hesap seçimi göremez.
  assert.deepEqual(labels(await pick(other,{kind:"options",step:"main",selection:{},q:"",offset:0})),[]);
  assert.equal((await pick(other,{kind:"options",step:"group",selection:{main:main01},q:"",offset:0})).status,422);
  assert.equal((await pick(other,{kind:"of",product:five})).result.of,null);
  assert.deepEqual((await purchases(other,"?search=8690000000501")).result.items,[]);
  // Pasif model yeni seçimde çıkmaz.
  const extraModel=uuid();
  assert.equal((await save(owner,{action:"save-model",id:extraModel,revision:null,nodeId:maket.id,code:"0105-0002",name:"Plastik Maket",attrs:{}})).status,200);
  s=(await call(owner,"product-structure")).result.structure;
  assert.equal((await save(owner,{action:"set-active",table:"models",key:extraModel,revision:s.models.find(m=>m.id===extraModel).revision,active:false})).status,200);
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"model",selection:{main:main01,group:g0105,external:maket.id},q:"",offset:0})),["Metal Gövdeli Maket Bıçağı"]);

  // ── Kabul (Stok ekle yolu): 10 PAK / 1.200 TL + 20 PAK / 3.000 TL → 30 PAK, 4.200 TL, 140 TL/PAK; alış 150 TL/PAK ──────────
  const req1=uuid();
  assert.equal((await direct(owner,{action:"add-stock",id:five,revision:await stockRev(owner,five),requestId:req1,units:10,totalCost:"120000"})).status,200);
  const req2=uuid(), rev2=await stockRev(owner,five);
  const add2={action:"add-stock",id:five,revision:rev2,requestId:req2,units:20,totalCost:"300000"};
  const [x,y]=await Promise.all([direct(owner,add2),direct(owner,add2)]);
  assert.deepEqual([x.status,y.status].sort(),[200,200],"çift onay: ikisi de başarılı yanıt, tek yazma");
  assert.equal((await direct(owner,add2)).status,200,"ağ sonrası tekrar");
  assert.deepEqual(await balance(owner,five),{units:30,value:"420000"},"30 PAK, 4.200 TL");
  assert.equal(420000/30,14000,"140 TL/PAK ortalama");
  const receipt=await db.prepare("SELECT units,value_minor AS value FROM stock_movements WHERE owner=? AND op_key=?").bind(owner,"receipt:"+req2).first();
  assert.deepEqual([receipt.units,receipt.value,Number(receipt.value)/receipt.units],[20,"300000",15000],"alış 150 TL/PAK");
  assert.equal(await moves(owner,five,"kind='receipt'"),2,"iki giriş, tekrar yazılmadı");
  const stale=await direct(owner,{action:"add-stock",id:five,revision:rev2,requestId:uuid(),units:1,totalCost:"1000"});
  assert.equal(stale.status,409,"bakiye revizyonu uyuşmazlığı");
  assert.deepEqual(await balance(owner,five),{units:30,value:"420000"});

  // ── İnceleme: arama sonucu birim ve paket içeriği; isteğe bağlı eksen boş kartı seçilebilir; eksen sırası ──────────────
  const hit=(await purchases(owner,"?search=0105-0001-18-PAK5")).result.items[0];
  assert.deepEqual([hit.id,hit.units,hit.unit,hit.content],[five,30,"PAK",5],"30 PAK · 5 ADT/PAK");
  const plain=uuid();
  assert.equal((await direct(owner,{action:"add-product",id:plain,sku:"SINIFSIZ-1",name:"Sınıflandırılmamış kart",barcode:"",quantity:0,price:0,totalCost:null})).status,200);
  const plainHit=(await purchases(owner,"?search=SINIFSIZ-1")).result.items[0];
  assert.deepEqual([plainHit.id,plainHit.unit,plainHit.content],[plain,null,0],"sınıflandırılmamış kart aranır");
  // #125: envanter okuması kartın satış birimini aynı yanıtta taşır (30 PAK, 5 ADT/PAK ayrı; 150 ADT miktara yazılmaz);
  // sınıflandırılmamış kart null (adet); başka hesabın okuması bu birimi görmez.
  const cardsOf=async user=>(await direct(user)).result.panel.products;
  const fiveCard=(await cardsOf(owner)).find(p=>p.id===five), plainCard=(await cardsOf(owner)).find(p=>p.id===plain);
  assert.deepEqual([fiveCard.quantity,fiveCard.pack],[30,{unit:"PAK",content:5}],"envanter 30 PAK · 5 ADT/PAK");
  assert.equal(plainCard.pack,null,"sınıflandırılmamış kart adet");
  assert.equal((await cardsOf(other)).some(p=>p.id===five||p.pack),false,"başka hesap kartı ve birimi görmez");
  assert.deepEqual((await purchases(other,"?search=0105-0001")).result.items,[],"başka hesap");
  // İsteğe bağlı "Kaplama" ekseni: değeri olan ve olmayan iki 18 mm / 5'li kart.
  const coat=uuid(), black=uuid();
  assert.equal((await save(owner,{action:"save-field",id:coat,revision:null,scopeId:maket.id,label:"Kaplama",kind:"text",unit:"",required:false,showWhen:null})).status,200);
  assert.equal((await save(owner,{action:"add-sku",productId:black,combo:{modelId:model,values:{[width.id]:"18",[coat]:"Siyah"},unit:"PAK",content:5},sku:null,barcode:""})).status,200);
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"axis",field:coat,selection:{...sel,values:{[width.id]:"18"}},q:"",offset:0})),["Siyah","Boş (uygulanmaz)"]);
  const both=await pick(owner,{kind:"resolve",selection:{...sel,values:{[width.id]:"18"},unit:"PAK",content:5}});
  assert.equal(both.result.products.length,2,"Kaplama seçilmeden iki kart");
  const empty=await pick(owner,{kind:"resolve",selection:{...sel,values:{[width.id]:"18",[coat]:""},unit:"PAK",content:5}});
  assert.deepEqual(empty.result.products.map(p=>p.productId),[five],"boş Kaplama ile tek kart");
  assert.deepEqual(labels(await pick(owner,{kind:"options",step:"axis",field:width.id,selection:{...sel,values:{[width.id]:"18",[coat]:"Siyah"}},q:"",offset:0})),["18 mm"],"önceki eksen sonraki seçimle daralmaz (tek değer zaten 18)");
  const fiveOf=(await pick(owner,{kind:"of",product:five})).result.of;
  assert.deepEqual([fiveOf.selection.values[coat],fiveOf.labels["axis:"+coat]],["","Boş (uygulanmaz)"]);

  // ── Kabul (Satın alma yolu): 10'lu PAK kartı, 10 PAK / 1.200 TL stok + 20 PAK / 3.000 TL fatura ─────────────────────
  assert.equal((await direct(owner,{action:"add-stock",id:ten,revision:await stockRev(owner,ten),requestId:uuid(),units:10,totalCost:"120000"})).status,200);
  const supplier=(await purchases(owner,"",{action:"save-supplier",id:uuid(),name:"Nalbur Tedarik A.Ş.",taxNo:null})).result.supplier;
  const inv=uuid(), line=uuid();
  const draft={id:inv,revision:null,source:"offline",platform:null,supplierId:supplier.id,invoiceNo:"NB2026000001",invoiceDate:"2026-12-10",purchaseDate:null,
    deliveredDate:null,currency:"TRY",stockTotal:"300000",waybillNo:null,waybillDate:null,review:[],
    lines:[{id:line,docName:"Maket bıçağı 10'lu paket",docCode:"",docUnit:"PAK",units:20,total:"300000",match:{product:ten},link:null,review:[]}]};
  let saved=await purchases(owner,"",{action:"save-draft",draft});
  assert.equal(saved.status,200,JSON.stringify(saved.result));
  assert.equal(saved.result.purchase.lines[0].docUnit,"PAK","belge birimi korunur");
  const up=await upload(owner,inv,saved.result.purchase.revision,pdf);
  assert.equal(up.status,200,JSON.stringify(up.result));
  let check=(await purchases(owner,"?check="+inv)).result.check;
  const item=check.items[0];
  assert.deepEqual([item.before.units,item.before.value,item.after.units,item.after.value,item.after.average],[10,"120000",30,"420000","14000"],"önizleme 30 PAK / 4.200 / 140");
  const post={action:"post",id:inv,revision:up.result.purchase.revision,stock:{[ten]:item.revision},acknowledge:true};
  assert.equal((await purchases(owner,"",{...post,stock:{[ten]:uuid()}})).status,409,"önizleme revizyonu tutmazsa yazılmaz");
  const [a,b]=await Promise.all([purchases(owner,"",post),purchases(owner,"",post)]);
  assert.deepEqual([a.status,b.status],[200,200]);
  assert.deepEqual([a.result.repeated,b.result.repeated].sort(),[false,true],"eşzamanlı ikinci onay tekrar");
  assert.equal((await purchases(owner,"",post)).result.repeated,true,"ağ sonrası tekrar");
  assert.deepEqual(await balance(owner,ten),{units:30,value:"420000"});
  assert.equal(await moves(owner,ten,"source_type='purchase'"),1,"tek fatura hareketi");
  const history=(await purchases(owner,"?history=1&product="+ten)).result.rows;
  assert.deepEqual(history.map(r=>[r.units,r.total]),[[20,"300000"]],"fatura geçmişi");

  // ── İnceleme 7734588265: SKU değişirken eski önizleme/onay ile stok yazılmaz ──────────────────────────────────────────
  // A (10'lu) ile önizleme alınır; satır B'ye (5'li) değiştirilip kaydedilir; A önizlemesinin revizyonlarıyla onay 409, hareket yok.
  const sw=uuid(), swLine=uuid();
  saved=await purchases(owner,"",{action:"save-draft",draft:{...draft,id:sw,invoiceNo:"NB2026000009",stockTotal:"30000",
    lines:[{id:swLine,docName:"Maket bıçağı",docCode:"",docUnit:"PAK",units:2,total:"30000",match:{product:ten},link:null,review:[]}]}});
  const upSw=await upload(owner,sw,saved.result.purchase.revision,pdf);
  const checkA=(await purchases(owner,"?check="+sw)).result.check;
  const tenBefore=await balance(owner,ten), fiveBefore=await balance(owner,five);
  const toB=await purchases(owner,"",{action:"save-draft",draft:{...draft,id:sw,revision:upSw.result.purchase.revision,invoiceNo:"NB2026000009",stockTotal:"30000",
    lines:[{id:swLine,docName:"Maket bıçağı",docCode:"",docUnit:"PAK",units:2,total:"30000",match:{product:five},link:null,review:[]}]}});
  assert.equal(toB.status,200);
  const stalePost=await purchases(owner,"",{action:"post",id:sw,revision:upSw.result.purchase.revision,stock:{[ten]:checkA.items[0].revision},acknowledge:true});
  assert.equal(stalePost.status,409,"eski A önizlemesiyle onay yazılmaz");
  assert.deepEqual([await balance(owner,ten),await balance(owner,five),await moves(owner,ten,"source_ref='"+sw+"'"),await moves(owner,five,"source_ref='"+sw+"'")],
    [tenBefore,fiveBefore,0,0],"A ve B'de hareket yok");
  const staleB=await purchases(owner,"",{action:"post",id:sw,revision:toB.result.purchase.revision,stock:{[ten]:checkA.items[0].revision},acknowledge:true});
  assert.notEqual(staleB.status,200,"B taslağı A'nın bakiye revizyonuyla onaylanmaz");
  assert.equal(await moves(owner,five,"source_ref='"+sw+"'"),0);
  await purchases(owner,"",{action:"delete-draft",id:sw,revision:(await purchases(owner,"?id="+sw)).result.purchase.revision});

  // ── Önceki elle girişe bağlanan fatura ikinci stok hareketi oluşturmaz ─────────────────────────────────────────────
  const manualReq=uuid();
  assert.equal((await direct(owner,{action:"add-stock",id:ten,revision:await stockRev(owner,ten),requestId:manualReq,units:5,totalCost:"75000"})).status,200);
  const manual=(await db.prepare("SELECT id FROM stock_movements WHERE owner=? AND op_key=?").bind(owner,"receipt:"+manualReq).first()).id;
  const before=await balance(owner,ten), movesBefore=await moves(owner,ten);
  const lk=uuid();
  saved=await purchases(owner,"",{action:"save-draft",draft:{...draft,id:lk,invoiceNo:"NB2026000002",stockTotal:"75000",
    lines:[{id:uuid(),docName:"Maket bıçağı 10'lu paket",docCode:"",docUnit:"PAK",units:5,total:"75000",match:{product:ten},link:manual,review:[]}]}});
  assert.equal(saved.status,200,JSON.stringify(saved.result));
  const up2=await upload(owner,lk,saved.result.purchase.revision,pdf);
  check=(await purchases(owner,"?check="+lk)).result.check;
  assert.deepEqual([check.items[0].linked,check.nearby.length],[5,0]);
  const linked=await purchases(owner,"",{action:"post",id:lk,revision:up2.result.purchase.revision,stock:{[ten]:check.items[0].revision},acknowledge:false});
  assert.equal(linked.status,200,JSON.stringify(linked.result).slice(0,300));
  assert.deepEqual([await balance(owner,ten),await moves(owner,ten)],[before,movesBefore],"bağlı fatura yeni hareket yazmaz");

  console.log("PASS ürün seçici: oturum, sahiplik, üst zincir, aktif kayıtlar, kesi/maket, barkod, ürün → seçim; 30 PAK / 4.200 TL / 140 TL/PAK (Stok ekle ve Satın alma), alış 150 TL/PAK, çift onay, tekrar, revizyon, bağlı giriş");
}finally{
  await mf.dispose();
}
