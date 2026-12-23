// #138 Cari alış ve ödeme geçmişi: sunucuda filtre ve sayfalama, fatura başına tek tutar, yetki ve çalışma alanı. Worker + yerel
// D1/R2; önce `npm run build`. Gerçek veri ve anahtar içermez.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

const root=resolve("dist/server");
const paths=(await readdir(root,{recursive:true})).filter(p=>p.endsWith(".js")&&p!=="index.js"&&!p.startsWith("."));
const mf=new Miniflare({
  modules:["index.js",...paths].map(file=>({type:"ESModule",path:resolve(root,file)})),
  modulesRoot:root, compatibilityDate:"2026-05-15", compatibilityFlags:["nodejs_compat"],
  bindings:{PANEL_OWNER_EMAIL:"panel-owner@example.test",PANEL_OWNER_ACCOUNT_ID:"qa-panel-owner",CHANNEL_VAULT_KEY:Buffer.alloc(32,7).toString("base64")},
  outboundService:async ()=>new Response("unexpected test request",{status:502}),
  d1Databases:["DB"], r2Buckets:["BUCKET"], cf:false,
});
try{
  const db=await mf.getD1Database("DB"), bucket=await mf.getR2Bucket("BUCKET");
  for(const name of (await readdir("drizzle")).filter(n=>n.endsWith(".sql")).sort())
    await db.batch((await readFile("drizzle/"+name,"utf8")).split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
  const uuid=()=>crypto.randomUUID(), owner="gecmis", now=Date.now(), origin="http://localhost:43898";
  const call=async (user,route,payload)=>{
    const headers=user?{"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"}:{};
    if(payload)Object.assign(headers,{Origin:origin,"Content-Type":"application/json"});
    const res=await mf.dispatchFetch(origin+"/api/"+route,{method:payload?"POST":"GET",headers,body:payload&&JSON.stringify(payload)});
    return {status:res.status,result:res.headers.get("content-type")?.includes("json")?await res.json():await res.text()};
  };
  const cari=(user,payload)=>call(user,"payables",payload);
  const history=(id,query={},user=owner)=>call(user,"payables?"+new URLSearchParams({...query,history:id}));
  const get=async (id,query)=>{const r=await history(id,query);assert.equal(r.status,200,JSON.stringify(r.result));return r.result.history;};
  const nos=h=>h.invoices.map(i=>i.invoiceNo);

  // ── Kayıtlar: iki faturada aynı SKU, ilk faturada iki ürün; ikinci satıcıda aynı fatura numarası ─────────────────────
  const [first,second]=[uuid(),uuid()];
  for(const [id,name] of [[first,"Birinci Tedarik"],[second,"İkinci Tedarik"]])
    assert.equal((await cari(owner,{action:"add-supplier",id,name,taxNo:null,phone:null,email:null,note:"",dueDays:null})).status,200);
  const product=async (sku,name)=>{const id=uuid();assert.equal((await call(owner,"direct-sales",{action:"add-product",id,sku,name,barcode:"",quantity:0,price:1000,totalCost:null})).status,200);return id;};
  const knife=await product("MB-18","Maket bıçağı"), ruler=await product("CTV-30","Çelik cetvel 30");
  const invoice=async (supplier,no,date,payable,lines,extra={})=>{
    const id=uuid(), key="purchases/test/"+id+".pdf", body="%PDF-1.4 "+supplier+" "+no;
    await bucket.put(key,body);
    await db.prepare(`INSERT INTO purchase_invoices (owner,id,revision,status,source,platform,supplier_id,invoice_no,invoice_key,invoice_date,purchase_date,currency,stock_total,review,created_at,updated_at,posted_at,
      payable_total,due_days,due_date,file_key,file_name,file_size,file_sha) VALUES (?,?,?,?,'online','trendyol',?,?,?,?,?,?,'1','[]',?,?,?,?,?,?,?,?,?,'x')`)
      .bind(owner,id,uuid(),extra.status??"posted",supplier,no,no.replace(/\W/g,""),date,date,extra.currency??"TRY",now,now,extra.status==="draft"?null:now,payable,extra.dueDate?30:null,extra.dueDate??null,key,no+".pdf",body.length).run();
    for(const [n,[card,units]] of lines.entries())
      await db.prepare("INSERT INTO purchase_lines (owner,invoice_id,id,position,doc_name,doc_code,doc_unit,units,total_minor,product_id,review) VALUES (?,?,?,?,?,'','ADET',?,'100',?,'[]')")
        .bind(owner,id,uuid(),n,"Belge adı "+n,units,card).run();
    return id;
  };
  const f1=await invoice(first,"F-1","2026-11-01","1000000",[[knife,10],[ruler,3]],{dueDate:"2026-12-01"});
  const f2=await invoice(first,"F-2","2026-12-02","200000",[[knife,4]]);
  await invoice(first,"TASLAK","2026-12-03","500000",[[knife,1]],{status:"draft"});
  const twin=await invoice(second,"F-1","2026-11-01","90000",[[knife,7]]);
  const pay=(supplierId,amount,method,paidOn,allocations)=>({action:"pay",id:uuid(),supplierId,currency:"TRY",amount,method,paidOn,note:"",reference:"",allocations});
  for(const p of [pay(first,"300000","transfer","2026-11-05",[{invoiceId:f1,amount:"300000"}]),pay(first,"250000","card","2026-11-20",[{invoiceId:f1,amount:"200000"}]),
    pay(second,"90000","cash","2026-11-06",[{invoiceId:twin,amount:"90000"}])])assert.equal((await cari(owner,p)).status,200);
  const wrong=pay(first,"200000","cash","2026-12-04",[{invoiceId:f2,amount:"200000"}]);
  assert.equal((await cari(owner,wrong)).status,200);
  assert.equal((await get(first,{method:"cash"})).count,1);
  assert.equal((await cari(owner,{action:"reverse",id:uuid(),payment:wrong.id,reason:"Yanlış fatura"})).status,200);

  // ── Seçili cari: ürünler, ödemeler, tekil tutar, avans ─────────────────────────────────────────────────────────
  const all=await get(first,{}), one=all.invoices.find(i=>i.id===f1);
  assert.deepEqual([all.supplierId,nos(all)],[first,["F-2","F-1"]],"taslak ve başka cari yok");
  assert.deepEqual(one.products.map(p=>[p.name,p.sku,p.units,p.unit]),[["Maket bıçağı","MB-18",10,null],["Çelik cetvel 30","CTV-30",3,null]]);
  assert.deepEqual(one.payments.map(p=>[p.paidOn,p.method,p.amount]),[["2026-11-05","transfer","300000"],["2026-11-20","card","200000"]]);
  assert.deepEqual([one.payable,one.paid,one.open,one.state,one.overdue,one.platform,one.dueDate,one.hasFile],["1000000","500000","500000","partial","500000","trendyol","2026-12-01",true]);
  assert.deepEqual(all.totals,[{currency:"TRY",invoices:2,payable:"1200000",paid:"500000",open:"700000"}],"iki ürün ve iki ödeme toplamı katlamaz");
  assert.deepEqual(all.advances.map(a=>[a.paidOn,a.method,a.amount]),[["2026-11-20","card","50000"]]);
  const account=(await cari(owner)).result.accounts.find(a=>a.supplier.id===first);
  assert.deepEqual([account.totals[0].open,account.totals[0].advance],[all.totals[0].open,"50000"],"cari hesapla aynı veri");
  const two=await get(second,{});
  assert.deepEqual([two.invoices.map(i=>[i.id,i.products[0].units,i.state]),two.totals[0].payable],[[[twin,7,"closed"]],"90000"],"aynı numaralı fatura kendi carisinde");
  const pdf=async (user,id)=>call(user,"purchases/file?id="+id+"&kind=invoice");
  assert.deepEqual([(await pdf(owner,f1)).result,(await pdf(owner,twin)).result],["%PDF-1.4 "+first+" F-1","%PDF-1.4 "+second+" F-1"],"doğru PDF");

  // ── Filtreler sunucuda ─────────────────────────────────────────────────────────────────────────────────────────
  const filtered=async q=>nos(await get(first,q));
  assert.deepEqual(await filtered({product:"mb-18"}),["F-2","F-1"]);
  assert.deepEqual(await filtered({product:"celik"}),["F-1"]);
  assert.deepEqual(await filtered({invoice:"F-2"}),["F-2"]);
  assert.deepEqual([await filtered({method:"card"}),await filtered({method:"cash"})],[["F-1"],[]],"ters kayıtlı nakit ödeme sayılmaz");
  assert.deepEqual([await filtered({state:"unpaid"}),await filtered({state:"partial"}),await filtered({state:"closed"}),await filtered({state:"overdue"})],[["F-2"],["F-1"],[],["F-1"]]);
  assert.deepEqual([await filtered({from:"2026-12-02"}),await filtered({to:"2026-11-01"})],[["F-2"],["F-1"]]);
  for(const bad of [{from:"2026-02-30"},{from:"2026-12-02",to:"2026-12-01"},{method:"cek"},{state:"x"},{offset:"-1"},{offset:"a"}])assert.equal((await history(first,bad)).status,400,JSON.stringify(bad));
  assert.equal((await history("x")).status,400);

  // ── Sayfalama ve CSV kümesi ────────────────────────────────────────────────────────────────────────────────────
  for(let n=0;n<21;n++)await invoice(second,"S-"+n,"2026-10-"+String(n+1).padStart(2,"0"),"100",[[ruler,1]]);
  const p1=await get(second,{}), p2=await get(second,{offset:String(p1.next)}), whole=await get(second,{all:"1"});
  assert.deepEqual([p1.invoices.length,p1.next,p2.invoices.length,p2.next,p1.count,whole.invoices.length,whole.next],[20,20,2,null,22,22,null]);
  assert.deepEqual([...nos(p1),...nos(p2)],nos(whole));
  assert.deepEqual([p1.totals[0].payable,(await get(second,{all:"1",product:"ctv"})).invoices.length],["92100",21],"toplam bütün sonuçtan; CSV filtreli");

  // ── Yetki ve çalışma alanı ─────────────────────────────────────────────────────────────────────────────────────
  assert.equal((await history(first,{},null)).status,401);
  assert.equal((await history(first,{},"baska")).status,404,"başka çalışma alanı");
  for(const [id,perms] of [["cari-okur",{cari:"view"}],["alici",{"satin-alma":"write"}]])
    await db.prepare(`INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at) VALUES (?,?,?,?,'active',?,?,?,?,?,?,?)`)
      .bind(owner,uuid(),id+"@example.test",id,JSON.stringify(perms),uuid(),now,owner,now,owner,now).run();
  assert.equal((await history(first,{},"alici")).status,403,"cari yetkisi olmayan üye ödeme ayrıntısını göremez");
  const reader=await history(first,{},"cari-okur");
  assert.deepEqual([reader.status,reader.result.history.count,reader.result.history.invoices.some(i=>i.hasFile),(await pdf("cari-okur",f1)).status],[200,2,false,403],"PDF yalnız Satın alma yetkisiyle");
  const hasStatementPdf = reply => reply.result.accounts.flatMap(a => a.invoices).find(i => i.id === f1)?.hasFile;
  assert.equal(hasStatementPdf(await cari(owner)), true, "#158 yetkili ekstrede PDF bilgisi var");
  assert.equal(hasStatementPdf(await cari("cari-okur")), false, "#158 yetkisiz ekstrede PDF bilgisi kapalı");
  console.log("PASS cari geçmiş: tekil fatura toplamı, iki kısmi ödeme, avans, doğru PDF, filtreler, sayfalama, yetki ve çalışma alanı");
} finally {
  await mf.dispose();
}
