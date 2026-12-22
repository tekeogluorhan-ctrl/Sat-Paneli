// #147 Cari: yeni cari, tedarikçi iadesi (mal / para), ters kayıtlar, çift düşümün önlenmesi, yarış, yetki ve çalışma alanı;
// 0029 öncesi kayıtlarla uyumluluk. Worker + yerel D1; önce `npm run build`. Test verileri kişisel veri ve gerçek anahtar içermez.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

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
  const owner="iade-owner", now=Date.now();
  const invoice=async (supplier,no,payable,extra={})=>{const id=uuid();
    await db.prepare(`INSERT INTO purchase_invoices (owner,id,revision,status,source,supplier_id,invoice_no,invoice_key,invoice_date,currency,stock_total,review,created_at,updated_at,posted_at,payable_total)
      VALUES (?,?,?,'posted','offline',?,?,?,?,?,?,'[]',?,?,?,?)`).bind(extra.owner??owner,id,uuid(),supplier,no,no.replace(/\W/g,""),"2026-11-01",extra.currency??"TRY",payable??"1",now,now,now,payable).run();
    return id;};
  // ── 0029 öncesi satıcı, fatura ve dağıtılmış ödeme ───────────────────────────────────────────────────────────────────
  const legacySupplier=uuid(), legacyPayment=uuid(); let legacyInvoice;
  for(const name of migrations){
    if(name.startsWith("0029_")){
      await db.prepare("INSERT INTO suppliers (owner,id,name,name_key,tax_no,created_at) VALUES (?,?,?,?,?,?)").bind(owner,legacySupplier,"Eski Tedarik","eski tedarik",null,now).run();
      legacyInvoice=await invoice(legacySupplier,"ESK-1","1000000");
      await db.prepare(`INSERT INTO supplier_payments (owner,id,request_hash,supplier_id,currency,amount,method,paid_on,note,reference,reverses,created_at,actor)
        VALUES (?,?,'h',?,'TRY','300000','transfer','2026-11-05','','',NULL,?,'a')`).bind(owner,legacyPayment,legacySupplier,now).run();
      await db.prepare("INSERT INTO payment_allocations (owner,payment_id,invoice_id,amount) VALUES (?,?,?,'300000')").bind(owner,legacyPayment,legacyInvoice).run();
    }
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

  const today=(await cari(owner)).result.today;
  const summary=async id=>{const a=account(await cari(owner),id), t=a.totals.find(x=>x.currency==="TRY"); return [t?.open,t?.advance];};
  const ret=(supplierId,kind,amount,extra={})=>({action:"return",id:uuid(),supplierId,kind,currency:"TRY",amount,method:kind==="refund"?"transfer":null,returnedOn:today,note:"",reference:"",
    invoiceId:null,paymentId:null,...extra});
  const pay=(supplierId,amount,allocations=[])=>({action:"pay",id:uuid(),supplierId,currency:"TRY",amount,method:"transfer",paidOn:today,note:"",reference:"",allocations});
  const count=async (table,who=owner)=>(await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner=?`).bind(who).first()).n;

  // ── Uyumluluk: eski kayıtlar aynı bakiyeyle okunur (kabul örneği 10.000 − 3.000 = 7.000) ─────────────────────────────
  assert.deepEqual(await summary(legacySupplier),["700000","0"]);
  assert.deepEqual(account(await cari(owner),legacySupplier).returns,[]);
  const stockBefore=await stockState();

  // ── Yeni cari: Satın alma ile aynı kayıt, aynı ad ikinci kart açmaz ──────────────────────────────────────────────────
  const add=(name,extra={})=>({action:"add-supplier",id:uuid(),name,taxNo:null,phone:null,email:null,note:"",dueDays:null,...extra});
  const fresh=add("Yeni Tedarik Ltd.",{taxNo:"1234567890",phone:"0212 000 00 00",email:"cari@example.test",note:"Not",dueDays:15});
  assert.deepEqual([(await cari(owner,fresh)).result.repeated,(await cari(owner,fresh)).result.repeated],[false,true],"tekrarlanan istek tek kart");
  const card=account(await cari(owner),fresh.id).supplier;
  assert.deepEqual([card.name,card.taxNo,card.phone,card.email,card.note,card.dueDays],["Yeni Tedarik Ltd.","1234567890","0212 000 00 00","cari@example.test","Not",15]);
  assert.equal((await purchases(owner)).result.suppliers.find(s=>s.id===fresh.id).dueDays,15,"Satın alma'da seçilebilir");
  assert.equal((await cari(owner,add("  yeni tedarik ltd. "))).status,409,"aynı ad ikinci cari açmaz");
  assert.equal((await cari(owner,add(""))).status,400);
  assert.equal((await cari(owner,add("X",{taxNo:"12"}))).status,400);
  assert.equal(await count("suppliers"),2);

  // ── Mal iadesi: borçtan düşer, yöntem istemez; tekrar tek kayıt ──────────────────────────────────────────────────────
  const goods=ret(legacySupplier,"goods","200000",{invoiceId:legacyInvoice,note:"Kırık koli"});
  const first=await cari(owner,goods);
  assert.equal(first.status,200,JSON.stringify(first.result));
  assert.equal((await cari(owner,goods)).result.repeated,true);
  assert.equal((await cari(owner,{...goods,amount:"200001"})).status,409,"aynı numara farklı içerik");
  assert.deepEqual([await count("supplier_returns"),...await summary(legacySupplier)],[1,"500000","0"]);
  const seen=account(await cari(owner),legacySupplier).returns[0];
  assert.deepEqual([seen.kind,seen.method,seen.invoiceNo,seen.note],["goods",null,"ESK-1","Kırık koli"]);
  assert.equal((await cari(owner,ret(legacySupplier,"goods","1",{method:"cash"}))).status,422,"mal iadesinde yöntem olmaz");
  assert.equal((await cari(owner,ret(legacySupplier,"goods","900000",{invoiceId:legacyInvoice}))).status,422,"fatura toplamını aşamaz");
  // Ödeme, iadeden sonraki açık tutarı aşamaz.
  assert.equal((await cari(owner,pay(legacySupplier,"500001",[{invoiceId:legacyInvoice,amount:"500001"}]))).status,422);
  const rest=pay(legacySupplier,"500000",[{invoiceId:legacyInvoice,amount:"500000"}]);
  assert.equal((await cari(owner,rest)).status,200);
  assert.deepEqual(await summary(legacySupplier),["0","0"]);

  // ── Para iadesi: yöntem zorunlu, dayanaksız olamaz, bakiyeyi ikinci kez azaltmaz ─────────────────────────────────────
  assert.equal((await cari(owner,ret(legacySupplier,"refund","100",{method:null}))).status,422,"yöntem zorunlu");
  assert.equal((await cari(owner,ret(legacySupplier,"refund","100"))).status,422,"alacak yokken bağsız para iadesi");
  const goods2=ret(legacySupplier,"goods","100000",{invoiceId:legacyInvoice});
  assert.equal((await cari(owner,goods2)).status,200);
  assert.deepEqual(await summary(legacySupplier),["0","100000"],"ödenmiş fatura: tedarikçide alacak");
  const refund=ret(legacySupplier,"refund","100000",{invoiceId:legacyInvoice,method:"cash"});
  assert.equal((await cari(owner,refund)).status,200);
  assert.deepEqual(await summary(legacySupplier),["0","0"],"para iadesi alacağı kapatır, borç doğurmaz");
  assert.equal((await cari(owner,ret(legacySupplier,"refund","100000"))).status,422,"aynı tutar ikinci kez iade edilemez");

  // ── Ters kayıtlar: dayanağı olan kayıt önce çözülmeden düzeltilemez ──────────────────────────────────────────────────
  const undo=(entry,id=uuid())=>({action:"reverse-return",id,entry,reason:"Yanlış kayıt"});
  const undoRefund=undo(refund.id);
  assert.equal((await cari(owner,undoRefund)).status,200);
  assert.equal((await cari(owner,undoRefund)).result.repeated,true);
  assert.equal((await cari(owner,undo(refund.id))).status,409,"tek ters kayıt");
  assert.equal((await cari(owner,undo(undoRefund.id))).status,422,"ters kaydın tersi yok");
  assert.equal((await cari(owner,undo(uuid()))).status,404);
  assert.deepEqual(await summary(legacySupplier),["0","100000"]);
  assert.equal((await cari(owner,ret(legacySupplier,"refund","100000"))).status,200,"bağsız para iadesi alacağa dayanır");
  assert.equal((await cari(owner,undo(goods2.id))).status,422,"para iadesi varken mal iadesi geri alınamaz");

  // ── Avans ve ödemeye bağlı para iadesi ───────────────────────────────────────────────────────────────────────────────
  const advance=pay(fresh.id,"50000");
  assert.equal((await cari(owner,advance)).status,200);
  const back=ret(fresh.id,"refund","20000",{paymentId:advance.id});
  assert.equal((await cari(owner,back)).status,200);
  assert.deepEqual(await summary(fresh.id),["0","30000"]);
  assert.equal((await cari(owner,ret(fresh.id,"refund","30001",{paymentId:advance.id}))).status,422);
  assert.equal((await cari(owner,{action:"reverse",id:uuid(),payment:advance.id,reason:"Yanlış ödeme"})).status,422,"iadesi olan ödeme ters çevrilemez");
  assert.equal((await cari(owner,undo(back.id))).status,200);
  assert.equal((await cari(owner,{action:"reverse",id:uuid(),payment:advance.id,reason:"Yanlış ödeme"})).status,200);
  assert.deepEqual(await summary(fresh.id),["0","0"]);
  assert.equal((await cari(owner,ret(fresh.id,"goods","1",{invoiceId:legacyInvoice}))).status,422,"başka carinin faturası");
  const usd=await invoice(fresh.id,"USD-1","5000",{currency:"USD"});
  assert.equal((await cari(owner,ret(fresh.id,"goods","1",{invoiceId:usd}))).status,422,"başka para birimi");

  // ── Fatura toplamı iadenin altına inemez ─────────────────────────────────────────────────────────────────────────────
  const small=await invoice(fresh.id,"K-1","100000");
  assert.equal((await cari(owner,ret(fresh.id,"goods","60000",{invoiceId:small}))).status,200);
  const terms=async payableTotal=>{const p=(await purchases(owner,"?id="+small)).result.purchase;
    return (await purchases(owner,"",{action:"set-terms",id:small,revision:p.revision,payableTotal,dueBasis:null,dueDays:null,dueDate:null,reason:"Toplam düzeltme"})).status;};
  assert.deepEqual([await terms("50000"),await terms(null),await terms("60000")],[422,422,200]);

  // ── Yarış: iki ayrı para iadesi aynı alacağa dayanırsa yalnız biri yazılır ───────────────────────────────────────────
  const race=await invoice(fresh.id,"Y-1","100000");
  assert.equal((await cari(owner,pay(fresh.id,"100000",[{invoiceId:race,amount:"100000"}]))).status,200);
  assert.equal((await cari(owner,ret(fresh.id,"goods","40000",{invoiceId:race}))).status,200);
  await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
  await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES ('return_write','armed')").run();
  const slow=cari(owner,ret(fresh.id,"refund","40000"));
  let held=false;
  for(let i=0;i<500&&!held;i++){held=(await db.prepare("SELECT state FROM qa_pause WHERE point='return_write'").first())?.state==="held";if(!held)await new Promise(r=>setTimeout(r,10));}
  assert.ok(held,"ilk iade yazmadan önce bekliyor");
  const quick=await cari(owner,ret(fresh.id,"refund","40000"));
  await db.prepare("UPDATE qa_pause SET state='released' WHERE point='return_write'").run();
  assert.deepEqual([quick.status,(await slow).status],[200,409],"eşzamanlı ikinci para iadesi yazılmaz");
  assert.equal((await summary(fresh.id))[1],"0");

  // ── Stok yazımı yok, yetki ve çalışma alanı ──────────────────────────────────────────────────────────────────────────
  assert.equal(await stockState(),stockBefore,"iade ve cari stok yazmaz");
  assert.equal((await cari(null,fresh)).status,401);
  assert.equal((await cari("baska",ret(legacySupplier,"goods","1"))).status,404);
  assert.equal((await cari("baska",undo(goods.id))).status,404);
  assert.equal(await count("supplier_returns","baska"),0);
  const member=(id,perms)=>db.prepare(`INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at)
    VALUES (?,?,?,?,'active',?,?,?,?,?,?,?)`).bind(owner,uuid(),id+"@example.test",id,JSON.stringify(perms),uuid(),now,owner,now,owner,now).run();
  await member("okur",{cari:"view"}); await member("yazar",{cari:"write"}); await member("alici",{"satin-alma":"write"});
  for(const user of ["okur","alici"])for(const command of [add("Yetkisiz"),ret(legacySupplier,"goods","1"),undo(goods.id)])assert.equal((await cari(user,command)).status,403,user+" "+command.action);
  assert.equal((await cari("yazar",add("Üyenin carisi"))).status,200);
  assert.equal((await cari("yazar",ret(legacySupplier,"goods","1",{invoiceId:legacyInvoice}))).status,200);
  assert.ok((await cari(owner)).result.accounts.some(a=>a.supplier.name==="Üyenin carisi"),"üyenin carisi sahibin alanında");
  console.log("PASS cari iade: 0029 uyumluluğu, yeni cari, mal ve para iadesi, çift düşüm engeli, ters kayıtlar, avans iadesi, toplam düzeltme, yarış, stok yazımı yok, yetki");
} finally {
  await mf.dispose();
}
