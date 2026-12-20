// #137 Cari İşlemler: Worker + yerel D1. Migration dönüşümü (eski satıcı ve işlenmiş fatura), fatura vadesi (gün ↔ tarih),
// ödeme ve dağıtım (kısmi/tam, iki fatura, fazla tutar avans), başka satıcı/para birimi, mükerrer ve eşzamanlı istek, ters kayıt,
// işlenmiş faturanın izlenebilir vade/toplam düzeltmesi, stok tablolarına yazım olmaması ve yetkiler. Önce `npm run build`.
// Test verileri kişisel veri ve gerçek anahtar içermez.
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
  const owner="cari-owner", now=Date.now();
  // ── Dönüşüm: 0027 öncesi satıcı ve işlenmiş fatura (ödenecek toplam ve vade yok) ─────────────────────────────────────
  const legacySupplier=uuid(), legacyInvoice=uuid();
  for(const name of migrations){
    if(name.startsWith("0027_")){
      await db.prepare("INSERT INTO suppliers (owner,id,name,name_key,tax_no,created_at) VALUES (?,?,?,?,?,?)").bind(owner,legacySupplier,"Eski Tedarik","eski tedarik","1234567890",now).run();
      await db.prepare(`INSERT INTO purchase_invoices (owner,id,revision,status,source,supplier_id,invoice_no,invoice_key,invoice_date,currency,stock_total,review,created_at,updated_at,posted_at)
        VALUES (?,?,?,'posted','offline',?,?,?,?,?,?,'[]',?,?,?)`).bind(owner,legacyInvoice,uuid(),legacySupplier,"ESK-1","ESK1","2026-11-01","TRY","250000",now,now,now).run();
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

  assert.equal((await cari(null)).status,401);
  assert.equal((await cari(owner,{action:"save-card",id:legacySupplier,revision:null,phone:null,email:null,note:"",dueDays:30}).then(r=>r.status)),200);
  const converted=await cari(owner);
  assert.equal(converted.status,200,JSON.stringify(converted.result));
  const legacy=account(converted,legacySupplier);
  assert.deepEqual([legacy.supplier.name,legacy.supplier.taxNo,legacy.supplier.note,legacy.supplier.dueDays],["Eski Tedarik","1234567890","",30],"dönüşüm: kart varsayılanları");
  assert.deepEqual([legacy.invoices[0].state,legacy.invoices[0].open,legacy.totals[0].missing,legacy.totals[0].open],["missing",null,1,"0"],"eski fatura: Fatura toplamı eksik");
  assert.equal(legacy.invoices[0].stockTotal,undefined,"KDV hariç matrah borç sayılmaz");
  const legacyPurchase=(await purchases(owner,"?id="+legacyInvoice)).result.purchase;
  assert.deepEqual([legacyPurchase.payableTotal,legacyPurchase.dueBasis,legacyPurchase.dueDays,legacyPurchase.dueDate],[null,null,null,null]);

  // ── Satın alma'da yeni satıcı → cari kartı; taslakta vade gün ↔ tarih ───────────────────────────────────────────────
  const supplier=(await purchases(owner,"",{action:"save-supplier",id:uuid(),name:"Örnek Tedarik A.Ş.",taxNo:"9876543210"})).result.supplier;
  assert.ok(account(await cari(owner),supplier.id),"Satın alma'da eklenen satıcı cari listede");
  const draftId=uuid();
  const base={id:draftId,revision:null,source:"offline",platform:null,supplierId:supplier.id,invoiceNo:"FTR-137",invoiceDate:"2026-12-19",purchaseDate:"2026-12-19",
    deliveredDate:"2026-12-19",currency:"TRY",stockTotal:"1000000",waybillNo:null,waybillDate:null,review:[],lines:[],payableTotal:"1200000"};
  const byDays=await purchases(owner,"",{action:"save-draft",draft:{...base,dueBasis:"days",dueDays:30,dueDate:null}});
  assert.equal(byDays.status,200,JSON.stringify(byDays.result));
  assert.deepEqual([byDays.result.purchase.dueDays,byDays.result.purchase.dueDate,byDays.result.purchase.payableTotal],[30,"2027-01-18","1200000"],"19.12.2026 + 30 = 18.01.2027");
  const byDate=await purchases(owner,"",{action:"save-draft",draft:{...base,revision:byDays.result.purchase.revision,dueBasis:"date",dueDays:999,dueDate:"2027-01-18"}});
  assert.deepEqual([byDate.result.purchase.dueBasis,byDate.result.purchase.dueDays],["date",30],"tarih kaynağı: gün yeniden hesaplanır (çelişen gün kaydedilmez)");
  const sameDay=await purchases(owner,"",{action:"save-draft",draft:{...base,revision:byDate.result.purchase.revision,invoiceDate:"2026-12-20",dueBasis:"days",dueDays:0,dueDate:null}});
  assert.deepEqual([sameDay.result.purchase.dueDays,sameDay.result.purchase.dueDate],[0,"2026-12-20"],"0 gün aynı gün; fatura tarihi değişince yeniden");
  const early=await purchases(owner,"",{action:"save-draft",draft:{...base,revision:sameDay.result.purchase.revision,dueBasis:"date",dueDays:null,dueDate:"2026-12-01"}});
  assert.equal(early.status,422,"vade fatura tarihinden önce olamaz");
  const empty=await purchases(owner,"",{action:"save-draft",draft:{...base,revision:sameDay.result.purchase.revision,dueBasis:null,dueDays:null,dueDate:null}});
  assert.deepEqual([empty.result.purchase.dueDays,empty.result.purchase.dueDate],[null,null],"boş: Vade girilmedi");
  assert.equal((await purchases(owner,"",{action:"set-terms",id:draftId,revision:empty.result.purchase.revision,payableTotal:"1",dueBasis:null,dueDays:null,dueDate:null,reason:"deneme"})).status,422,
    "taslakta düzeltme işlemi yok");
  assert.equal(account(await cari(owner),supplier.id).invoices.length,0,"taslak cari borç oluşturmaz");

  // ── İşlenmiş faturalar (stok onayı #114'te sınanır; burada cari alanlarıyla) ─────────────────────────────────────────
  const posted=async (no,payable,currency="TRY",sup=supplier.id,due="2027-01-18")=>{const id=uuid();
    await db.prepare(`INSERT INTO purchase_invoices (owner,id,revision,status,source,supplier_id,invoice_no,invoice_key,invoice_date,currency,stock_total,review,created_at,updated_at,
      posted_at,payable_total,due_basis,due_days,due_date) VALUES (?,?,?,'posted','offline',?,?,?,?,?,?,'[]',?,?,?,?,'days',30,?)`)
      .bind(owner,id,uuid(),sup,no,no.replace(/\W/g,""),"2026-12-19",currency,"100",now,now,now,payable,due).run();return id;};
  const inv1=await posted("F-1","1200000"), inv2=await posted("F-2","300000"), usd=await posted("F-USD","50000","USD"), late=await posted("F-OLD","100000","TRY",supplier.id,"2026-12-01");
  const other=await posted("F-OTHER","100000","TRY",legacySupplier);
  const stockBefore=await stockState();
  const today=(await cari(owner)).result.today;
  const pay=(amount,method,allocations,extra={})=>({action:"pay",id:uuid(),supplierId:supplier.id,currency:"TRY",amount,method,paidOn:today,note:"",reference:"",allocations,...extra});
  let r=await cari(owner);
  assert.deepEqual(account(r,supplier.id).invoices.find(i=>i.id===late).overdue,"100000","vadesi geçen yalnız açık tutar");
  // 12.000 TL: kartla 5.000 → 7.000 açık "Kısmi ödendi"; havale ile 7.000 → 0 "Kapandı".
  const first=pay("500000","card",[{invoiceId:inv1,amount:"500000"}],{reference:"POS-1"});
  r=await cari(owner,first);
  assert.equal(r.status,200,JSON.stringify(r.result));
  let i1=account(r,supplier.id).invoices.find(i=>i.id===inv1);
  assert.deepEqual([i1.state,i1.open,i1.paid],["partial","700000","500000"]);
  const again=await cari(owner,first);
  assert.deepEqual([again.status,again.result.repeated],[200,true],"aynı istek tek ödeme");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM supplier_payments WHERE owner=? AND id=?").bind(owner,first.id).first()).n,1);
  assert.equal((await cari(owner,{...first,amount:"500001"})).status,409,"aynı kimlik farklı içerik");
  r=await cari(owner,pay("700000","transfer",[{invoiceId:inv1,amount:"700000"}]));
  i1=account(r,supplier.id).invoices.find(i=>i.id===inv1);
  assert.deepEqual([i1.state,i1.open],["closed","0"]);
  // Dağıtım kuralları
  assert.equal((await cari(owner,pay("100000","cash",[{invoiceId:inv1,amount:"1"}]))).status,422,"kapanmış fatura açık tutarı aşılamaz");
  assert.equal((await cari(owner,pay("100000","cash",[{invoiceId:inv2,amount:"100000"},{invoiceId:late,amount:"50000"}]))).status,422,"dağıtım ödeme toplamını aşamaz");
  assert.equal((await cari(owner,pay("50000","cash",[{invoiceId:usd,amount:"50000"}]))).status,422,"başka para birimi");
  assert.equal((await cari(owner,pay("50000","cash",[{invoiceId:other,amount:"50000"}]))).status,422,"başka satıcı");
  assert.equal((await cari(owner,pay("50000","cash",[{invoiceId:legacyInvoice,amount:"50000"}]))).status,422,"başka satıcının eski faturası");
  assert.equal((await cari(owner,pay("0","cash",[]))).status,422);
  assert.equal((await cari(owner,pay("100","cheque",[]))).status,400,"yöntem yalnız Kart, Nakit, Havale/EFT");
  assert.equal((await cari(owner,{...pay("100","cash",[]),paidOn:"2099-01-01"})).status,422,"gerçekleşmiş ödeme: gelecek tarih yok");
  // Tek ödeme iki faturaya + avans
  const split=pay("450000","transfer",[{invoiceId:inv2,amount:"300000"},{invoiceId:late,amount:"100000"}],{note:"Toplu ödeme"});
  r=await cari(owner,split);
  assert.equal(r.status,200,JSON.stringify(r.result));
  let acc=account(r,supplier.id), t=acc.totals.find(x=>x.currency==="TRY");
  assert.deepEqual([acc.invoices.find(i=>i.id===inv2).state,acc.invoices.find(i=>i.id===late).state,t.open,t.overdue,t.advance],["closed","closed","0","0","50000"],"kalan 500 TL avans");
  assert.deepEqual(acc.payments.find(p=>p.id===split.id).allocations.map(a=>[a.invoiceNo,a.amount]).sort(),[["F-2","300000"],["F-OLD","100000"]]);
  assert.deepEqual(acc.totals.find(x=>x.currency==="USD"),{currency:"USD",payable:"50000",paid:"0",open:"50000",overdue:"0",advance:"0",missing:0},"para birimleri ayrı");
  // Eşzamanlı iki ödeme aynı açık tutar için: biri yazılır.
  const inv3=await posted("F-3","200000");
  const race=await Promise.all([1,2].map(()=>cari(owner,pay("200000","cash",[{invoiceId:inv3,amount:"200000"}]))));
  // İkinci istek ya yazma koşuluna (409) ya güncel bakiyeye (422) takılır; açık tutar bir kez kapanır.
  assert.deepEqual(race.map(x=>x.status===200?200:[409,422].includes(x.status)?"red":x.status).sort(),[200,"red"],JSON.stringify(race.map(x=>x.result.error)));
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM payment_allocations WHERE owner=? AND invoice_id=?").bind(owner,inv3).first()).n,1);
  // Ters kayıt: dağıtımlar bakiyeden çıkar; ikinci ters kayıt ve ters kaydın tersi yok.
  const reverse={action:"reverse",id:uuid(),payment:split.id,reason:"Yanlış hesaba kaydedildi"};
  r=await cari(owner,reverse);
  assert.equal(r.status,200,JSON.stringify(r.result));
  acc=account(r,supplier.id);t=acc.totals.find(x=>x.currency==="TRY");
  assert.deepEqual([acc.invoices.find(i=>i.id===inv2).state,acc.invoices.find(i=>i.id===late).open,t.advance,acc.payments.find(p=>p.id===split.id).reversedBy],
    ["unpaid","100000","0",reverse.id]);
  assert.equal((await cari(owner,reverse)).result.repeated,true);
  assert.equal((await cari(owner,{...reverse,id:uuid()})).status,409,"tek ters kayıt");
  assert.equal((await cari(owner,{action:"reverse",id:uuid(),payment:reverse.id,reason:"Tekrar"})).status,422);
  // İşlenmiş faturanın vade/toplam düzeltmesi: izlenebilir kayıt; ödenen tutarın altına inmez.
  const p1=(await purchases(owner,"?id="+inv1)).result.purchase;
  assert.equal((await purchases(owner,"",{action:"set-terms",id:inv1,revision:p1.revision,payableTotal:"100",dueBasis:"days",dueDays:45,dueDate:null,reason:"Hatalı tutar"})).status,422);
  const fixed=await purchases(owner,"",{action:"set-terms",id:legacyInvoice,revision:legacyPurchase.revision,payableTotal:"300000",dueBasis:"days",dueDays:45,dueDate:null,reason:"Fatura toplamı girildi"});
  assert.equal(fixed.status,200,JSON.stringify(fixed.result));
  assert.deepEqual([fixed.result.purchase.payableTotal,fixed.result.purchase.dueDate,fixed.result.terms.length,fixed.result.terms[0].actor,fixed.result.terms[0].before.payableTotal],
    ["300000","2026-12-16",1,owner+"@example.test",null]);
  assert.equal((await purchases(owner,"",{action:"set-terms",id:legacyInvoice,revision:legacyPurchase.revision,payableTotal:"1",dueBasis:null,dueDays:null,dueDate:null,reason:"Eski"})).status,409,"eski revizyon");
  assert.equal(account(await cari(owner),legacySupplier).invoices.find(i=>i.id===legacyInvoice).state,"unpaid");
  assert.equal(await stockState(),stockBefore,"vade ve ödeme kayıtları stok adedi ve maliyetine yazmaz");
  // #142 inceleme 4990985198: toplam silme ile ödeme aynı anda. Her iki sırada da biri yazmadan önce bekletilir (ön okuma geçmiştir),
  // diğeri tamamlanır; bekleyen yazma aynı batch'teki koşula takılıp 409 alır. Sonuçta "toplam yok + etkin ödeme" kalmaz.
  await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
  const hold=async point=>{for(let i=0;i<500;i++){if((await db.prepare("SELECT state FROM qa_pause WHERE point=?").bind(point).first())?.state==="held")return;
    await new Promise(res=>setTimeout(res,10));}throw new Error(point+" beklemeye girmedi");};
  const arm=point=>db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES (?,'armed')").bind(point).run();
  const release=point=>db.prepare("UPDATE qa_pause SET state='released' WHERE point=?").bind(point).run();
  const activePaid=async id=>(await db.prepare(`SELECT COALESCE(SUM(CAST(a.amount AS INTEGER)),0) AS n FROM payment_allocations a WHERE a.owner=? AND a.invoice_id=?
    AND NOT EXISTS (SELECT 1 FROM supplier_payments r WHERE r.owner=a.owner AND r.reverses=a.payment_id)`).bind(owner,id).first()).n;
  const payableOf=async id=>(await db.prepare("SELECT payable_total AS p FROM purchase_invoices WHERE owner=? AND id=?").bind(owner,id).first()).p;
  const clearTerms=async id=>{const p=(await purchases(owner,"?id="+id)).result.purchase;
    return purchases(owner,"",{action:"set-terms",id,revision:p.revision,payableTotal:null,dueBasis:null,dueDays:null,dueDate:null,reason:"Toplam silindi"});};
  // Sıra 1: toplam silme ön okumayı geçti ve bekliyor → ödeme yazılır → silme koşula takılır.
  const raceA=await posted("F-RACE-A","200000");
  await arm("terms_write");
  const clearingA=clearTerms(raceA);
  await hold("terms_write");
  const payA=await cari(owner,pay("100000","card",[{invoiceId:raceA,amount:"100000"}]));
  await release("terms_write");
  const clearedA=await clearingA;
  assert.deepEqual([payA.status,clearedA.status,await payableOf(raceA),await activePaid(raceA)],[200,409,"200000",100000],"ödeme önce: toplam silinmez "+JSON.stringify(clearedA.result));
  // Sıra 2: ödeme ön okumayı geçti ve bekliyor → toplam silinir → ödeme koşula takılır.
  const raceB=await posted("F-RACE-B","200000");
  await arm("payment_write");
  const payingB=cari(owner,pay("100000","card",[{invoiceId:raceB,amount:"100000"}]));
  await hold("payment_write");
  const clearedB=await clearTerms(raceB);
  await release("payment_write");
  const payB=await payingB;
  assert.deepEqual([clearedB.status,payB.status,await payableOf(raceB),await activePaid(raceB)],[200,409,null,0],"toplam silme önce: ödeme yazılmaz "+JSON.stringify(payB.result));
  // Ters kayıtla etkin dağıtım sıfırlanınca toplam silinebilir.
  const payment=(await db.prepare("SELECT payment_id AS id FROM payment_allocations WHERE owner=? AND invoice_id=?").bind(owner,raceA).first()).id;
  assert.equal((await cari(owner,{action:"reverse",id:uuid(),payment,reason:"Yarış testi"})).status,200);
  assert.equal((await clearTerms(raceA)).status,200,"etkin dağıtım 0 iken toplam silinir");

  // Kart: revizyon koşulu
  const card=account(await cari(owner),supplier.id).supplier;
  assert.equal((await cari(owner,{action:"save-card",id:supplier.id,revision:card.revision,phone:"0212 000 00 00",email:"satis@example.test",note:"Pazartesi teslim",dueDays:30})).status,200);
  assert.equal((await cari(owner,{action:"save-card",id:supplier.id,revision:card.revision,phone:null,email:null,note:"",dueDays:null})).status,409);
  assert.equal((await cari(owner,{action:"save-card",id:supplier.id,revision:null,phone:null,email:"geçersiz",note:"",dueDays:null})).status,400);
  assert.equal((await purchases(owner)).result.suppliers.find(s=>s.id===supplier.id).dueDays,30,"varsayılan vade Satın alma'ya gelir");

  // ── Çalışma alanı ve yetkiler ─────────────────────────────────────────────────────────────────────────────────────
  assert.deepEqual((await cari("baska")).result.accounts,[],"başka çalışma alanı görmez");
  assert.equal((await cari("baska",pay("100","cash",[]))).status,404,"başka alanın satıcısına ödeme yok");
  assert.equal((await cari("baska",{action:"reverse",id:uuid(),payment:first.id,reason:"Deneme"})).status,404);
  const member=async (id,perms)=>db.prepare(`INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at)
    VALUES (?,?,?,?,'active',?,?,?,?,?,?,?)`).bind(owner,uuid(),id+"@example.test",id,JSON.stringify(perms),uuid(),now,owner,now,owner,now).run();
  await member("cari-viewer",{cari:"view"});
  await member("cari-writer",{cari:"write"});
  await member("buyer-only",{"satin-alma":"write"});
  const viewed=await cari("cari-viewer");
  assert.equal(viewed.status,200);
  assert.ok(account(viewed,supplier.id),"üye sahibin çalışma alanını görür");
  assert.equal((await cari("cari-viewer",pay("100","cash",[]))).status,403,"salt okunur üye ödeme kaydedemez");
  assert.equal((await cari("cari-writer",pay("100","cash",[]))).status,200,"yazma yetkili üye");
  assert.equal((await cari("buyer-only")).status,403,"Cari yetkisi olmayan üye");
  assert.equal((await purchases("cari-writer","",{action:"set-terms",id:inv1,revision:p1.revision,payableTotal:"1200000",dueBasis:null,dueDays:null,dueDate:null,reason:"Deneme"})).status,403,
    "işlenmiş fatura düzeltmesi Satın alma yazma yetkisi ister");
  console.log("PASS cari işlemler: dönüşüm, vade gün/tarih, kısmi/tam ödeme, iki faturaya dağıtım ve avans, başka satıcı/para birimi, mükerrer ve eşzamanlı ödeme, ters kayıt, izlenebilir vade/toplam düzeltmesi, stok yazımı yok, çalışma alanı ve yetkiler");
} finally {
  await mf.dispose();
}
