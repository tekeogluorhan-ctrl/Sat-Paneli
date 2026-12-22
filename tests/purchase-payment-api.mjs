// #148 Faturayla birlikte ödeme: taslakta ödeme yok, tek batch, tekrar ve eşzamanlı istek, başarısız kesinleştirme, kısmi/tam/boş
// ödeme, cari yetkisi, 0030 öncesi taslakla uyumluluk. Worker + yerel D1/R2; önce `npm run build`. Gerçek veri ve anahtar içermez.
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
  bindings:{PANEL_OWNER_EMAIL:"panel-owner@example.test",PANEL_OWNER_ACCOUNT_ID:"qa-panel-owner",CHANNEL_VAULT_KEY:Buffer.alloc(32,7).toString("base64"),PANEL_TEST_HOOKS:"1"},
  outboundService:async ()=>new Response("unexpected test request",{status:502}),
  d1Databases:["DB"], r2Buckets:["BUCKET"], cf:false,
});
try{
  const db=await mf.getD1Database("DB");
  const migrations=(await readdir("drizzle")).filter(n=>n.endsWith(".sql")).sort();
  const run=async name=>{const commands=(await readFile("drizzle/"+name,"utf8")).split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean);
    await db.batch(commands.map(s=>db.prepare(s)));};
  const uuid=()=>crypto.randomUUID();
  const owner="fatura-odeme", now=Date.now();
  // ── 0030 öncesi taslak ───────────────────────────────────────────────────────────────────────────────────────────────
  const legacy=uuid(), legacyRevision=uuid();
  for(const name of migrations){
    if(name.startsWith("0030_"))await db.prepare(`INSERT INTO purchase_invoices (owner,id,revision,status,source,invoice_no,invoice_key,currency,review,created_at,updated_at,payable_total)
      VALUES (?,?,?,'draft','offline','ESK-T','ESKT','TRY','[]',?,?,'100000')`).bind(owner,legacy,legacyRevision,now,now).run();
    await run(name);
  }
  const origin="http://localhost:43899";
  const headersFor=user=>({"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"});
  const call=async (user,route,payload)=>{
    const headers=user?headersFor(user):{};
    if(payload)Object.assign(headers,{Origin:origin,"Content-Type":"application/json"});
    const res=await mf.dispatchFetch(origin+"/api/"+route,{method:payload?"POST":"GET",headers,body:payload&&JSON.stringify(payload)});
    return {status:res.status,result:await res.json()};
  };
  const cari=(user,payload)=>call(user,"payables",payload);
  const purchases=(user,query="",payload)=>call(user,"purchases"+query,payload);
  const account=(r,id)=>r.result.accounts.find(a=>a.supplier.id===id);
  const stockState=async ()=>JSON.stringify(await db.prepare(`SELECT (SELECT COUNT(*) FROM stock_movements) AS m,(SELECT COUNT(*) FROM stock_balances) AS b,
    (SELECT COALESCE(SUM(received_units),0) FROM direct_products) AS r`).first());

  const old=(await purchases(owner,"?id="+legacy)).result.purchase;
  assert.deepEqual([old.status,old.revision,old.payableTotal,old.payment],["draft",legacyRevision,"100000",null],"eski taslak ödeme bilgisiz okunur");

  const today=(await cari(owner)).result.today, supplier=uuid(), card=uuid(); const other=uuid();
  assert.equal((await cari(owner,{action:"add-supplier",id:supplier,name:"Ödemeli Tedarik",taxNo:null,phone:null,email:null,note:"",dueDays:null})).status,200);
  for(const [id,sku] of [[card,"OD-1"],[other,"OD-2"]])
    assert.equal((await call(owner,"direct-sales",{action:"add-product",id,sku,name:"Ürün "+sku,barcode:"",quantity:0,price:1000,totalCost:null})).status,200);
  const draftOf=(id,no,payment,extra={})=>({id,revision:null,source:"offline",platform:null,supplierId:supplier,invoiceNo:no,invoiceDate:today,purchaseDate:today,deliveredDate:today,currency:"TRY",
    stockTotal:"800000",waybillNo:null,waybillDate:null,review:[],payableTotal:"1000000",payment,
    lines:[{id:uuid(),docName:"Kalem",docCode:"",docUnit:"ADET",units:10,total:"800000",match:{product:card},link:null,review:[]}],...extra});
  const save=(user,draft)=>purchases(user,"",{action:"save-draft",draft});
  /** Taslak + PDF + kontrol; kesinleştirme komutunu döndürür. */
  const prepare=async (no,payment,extra)=>{
    const id=uuid(), saved=await save(owner,draftOf(id,no,payment,extra));
    assert.equal(saved.status,200,JSON.stringify(saved.result));
    const res=await mf.dispatchFetch(origin+"/api/purchases/file?"+new URLSearchParams({id,kind:"invoice",revision:saved.result.purchase.revision,name:"F.pdf"}),
      {method:"POST",headers:{...headersFor(owner),Origin:origin,"Content-Type":"application/pdf"},body:textInvoicePdf([["Fatura "+no]])});
    assert.equal(res.status,200,await res.text());
    return {id,...await ready(id)};
  };
  const ready=async id=>{const {check}=(await purchases(owner,"?check="+id)).result;
    return {check,command:{action:"post",id,revision:check.purchase.revision,stock:Object.fromEntries(check.items.filter(i=>i.revision).map(i=>[i.productId,i.revision])),acknowledge:true}};};
  const payments=async id=>(await db.prepare(`SELECT p.id,p.amount,p.method,p.paid_on AS paidOn,p.actor,a.invoice_id AS invoiceId,a.amount AS part FROM supplier_payments p
    LEFT JOIN payment_allocations a ON a.owner=p.owner AND a.payment_id=p.id WHERE p.owner=? AND (p.id=? OR a.invoice_id=?)`).bind(owner,id,id).all()).results;
  const view=async id=>account(await cari(owner),supplier).invoices.find(i=>i.id===id);
  const cash={amount:"300000",method:"transfer",paidOn:today};

  // ── Kısmi ödeme: taslakta yok; kesinleşince tek ödeme, faturaya bağlı ───────────────────────────────────────────────
  const a=await prepare("K-1",cash);
  assert.deepEqual([a.check.problems,a.check.purchase.payment],[[],cash]);
  assert.deepEqual([await payments(a.id),await view(a.id)],[[],undefined],"taslaktan ödeme ve borç doğmaz");
  const done=await purchases(owner,"",a.command);
  assert.equal(done.status,200,JSON.stringify(done.result));
  assert.deepEqual(await payments(a.id),[{id:a.id,amount:"300000",method:"transfer",paidOn:today,actor:owner+"@example.test",invoiceId:a.id,part:"300000"}]);
  let v=await view(a.id);
  assert.deepEqual([v.state,v.open],["partial","700000"]);
  assert.equal(done.result.check.purchase.payment,null,"taslak bilgisi işlenmiş faturada kalmaz");
  assert.equal((await purchases(owner,"",a.command)).result.repeated,true);
  assert.equal((await payments(a.id)).length,1,"tekrar ikinci ödeme yazmaz");

  // ── Tam ödeme kapatır; boş ödeme yalnız fatura ───────────────────────────────────────────────────────────────────────
  const full=await prepare("K-2",{...cash,amount:"1000000",method:"card"});
  const twin=await Promise.all([purchases(owner,"",full.command),purchases(owner,"",full.command)]);
  assert.deepEqual(twin.map(r=>r.status),[200,200],JSON.stringify(twin.map(r=>r.result.error)));
  assert.deepEqual([(await payments(full.id)).length,(await view(full.id)).state],[1,"closed"],"eşzamanlı onayda tek ödeme");
  const none=await prepare("K-3",null);
  assert.equal((await purchases(owner,"",none.command)).status,200);
  assert.deepEqual([await payments(none.id),(await view(none.id)).open],[[],"1000000"]);
  // Ters kayıt mevcut akışla: açık tutar geri gelir.
  assert.equal((await cari(owner,{action:"reverse",id:uuid(),payment:full.id,reason:"Yanlış ödeme"})).status,200);
  assert.equal((await view(full.id)).open,"1000000");
  assert.equal((await purchases(owner,"",full.command)).result.repeated,true);
  assert.equal((await view(full.id)).open,"1000000","tekrar ters çevrilen ödemeyi geri getirmez");

  // ── Eksik veya hatalı ödeme bilgisi kesinleştirmeyi durdurur ─────────────────────────────────────────────────────────
  for(const [payment,extra,pattern] of [[{...cash,amount:null},{},/tutarı girin/],[{...cash,method:null},{},/yöntemi seçin/],[{...cash,paidOn:"2999-01-01"},{},/bugün veya daha önce/],
    [{...cash,amount:"1000001"},{},/aşamaz/],[cash,{payableTotal:null},/önce ödenecek toplam/]]){
    const x=await prepare("H-"+uuid().slice(0,8),payment,extra);
    const r=await purchases(owner,"",x.command);
    assert.equal(r.status,422); assert.match(r.result.error,pattern);
    assert.deepEqual(await payments(x.id),[]);
  }

  // ── Kesinleştirme başarısızsa ödeme kalmaz ───────────────────────────────────────────────────────────────────────────
  const dup=await prepare("K-1",cash);
  assert.equal((await purchases(owner,"",dup.command)).status,409,"aynı fatura");
  assert.deepEqual(await payments(dup.id),[]);
  const raced=await prepare("K-4",cash);
  await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
  await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES ('purchase_post','armed')").run();
  const pending=purchases(owner,"",raced.command);
  let held=false;
  for(let i=0;i<500&&!held;i++){held=(await db.prepare("SELECT state FROM qa_pause WHERE point='purchase_post'").first())?.state==="held";if(!held)await new Promise(r=>setTimeout(r,10));}
  assert.ok(held);
  await db.prepare("UPDATE stock_balances SET revision=? WHERE owner=? AND product_id=?").bind(uuid(),owner,card).run();
  await db.prepare("UPDATE qa_pause SET state='released' WHERE point='purchase_post'").run();
  assert.equal((await pending).status,409,"araya giren stok değişimi");
  assert.deepEqual([await payments(raced.id),(await purchases(owner,"?id="+raced.id)).result.purchase.status],[[],"draft"]);
  // Yazmanın içinde patlayan batch: son ifade hata verir, ödeme satırları da geri alınır.
  const broken=await ready(raced.id);
  await db.prepare("CREATE TRIGGER qa_break BEFORE UPDATE OF status ON purchase_invoices WHEN NEW.status='posted' BEGIN SELECT RAISE(ABORT,'qa'); END").run();
  assert.equal((await purchases(owner,"",broken.command)).status,503);
  await db.prepare("DROP TRIGGER qa_break").run();
  const kept=(await purchases(owner,"?id="+raced.id)).result.purchase;
  assert.deepEqual([await payments(raced.id),kept.status,kept.payment],[[],"draft",cash],"batch geri alınır, taslak ve ödeme bilgisi durur");
  assert.equal((await purchases(owner,"",(await ready(raced.id)).command)).status,200,"yeniden denemede bir kez");
  assert.equal((await payments(raced.id)).length,1);

  // ── Yetki: cari yazma yoksa ödeme girilemez ve ödemeli taslak kesinleşmez ────────────────────────────────────────────
  const member=(id,perms)=>db.prepare(`INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at)
    VALUES (?,?,?,?,'active',?,?,?,?,?,?,?)`).bind(owner,uuid(),id+"@example.test",id,JSON.stringify(perms),uuid(),now,owner,now,owner,now).run();
  await member("alici",{"satin-alma":"write"}); await member("alici-okur",{"satin-alma":"write",cari:"view"}); await member("tam",{"satin-alma":"write",cari:"write"});
  for(const user of ["alici","alici-okur"]){
    assert.equal((await save(user,draftOf(uuid(),"Y-"+user,cash))).status,403,user+" ödeme giremez");
    const x=await prepare("Z-"+user,cash), p=x.check.purchase;
    const strip=payment=>({...draftOf(x.id,"Z-"+user,payment),revision:p.revision});
    assert.equal((await purchases(user,"",x.command)).status,403,user+" ödemeli taslağı kesinleştiremez");
    assert.deepEqual([await payments(x.id),(await purchases(owner,"?id="+x.id)).result.purchase.status],[[],"draft"]);
    assert.equal((await save(user,strip({...cash,amount:"1"}))).status,403,"tutarı değiştiremez");
    assert.equal((await save(user,strip(null))).status,200,"ödeme bilgisini kaldırabilir");
    assert.equal((await purchases(user,"",(await ready(x.id)).command)).status,200,"ödemesiz faturayı işler");
    assert.deepEqual(await payments(x.id),[]);
  }
  const t=await prepare("Z-tam",cash);
  assert.equal((await purchases("tam","",t.command)).status,200);
  assert.equal((await payments(t.id))[0].actor,"tam@example.test");
  assert.equal((await purchases("baska","",t.command)).status,404,"başka çalışma alanı");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM supplier_payments WHERE owner<>?").bind(owner).first()).n,0);
  console.log("PASS faturayla ödeme: 0030 uyumluluğu, taslakta ödeme yok, kısmi/tam/boş, tekrar ve eşzamanlı onay, geri alınan batch, hatalı bilgi, cari yetkisi, çalışma alanı");
} finally {
  await mf.dispose();
}
