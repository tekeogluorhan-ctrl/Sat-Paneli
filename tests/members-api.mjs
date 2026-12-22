// #127 Kullanıcılar ve yetkiler: Worker + yerel D1 + yerel R2. Sahip, bekleyen davet, yanlış e-posta, yazma yetkili üye,
// salt okunur üye, erişimi kapatılmış üye ve farklı hesap. İzin matrisi komut düzeyinde (okuma, kayıt, yükleme, iptal, sahibe
// ayrılmış işlemler), ilk sayfa yanıtı (menü ve gömülü veri), doğru çalışma alanına yazım, eşzamanlı ilk giriş, eski revizyon ve
// kapatma sonrası açık oturumdan gelen istek. Önce `npm run build`. Kişisel veri ve gerçek anahtar yok.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";
import { register } from "tsx/esm/api";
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
  // Kimlik: [Sites kimliği, doğrulanmış e-posta]. Sahip e-postası PANEL_OWNER_ACCOUNT_ID'ye eşlenir (mevcut davranış).
  const owner=["sites-owner-variant","panel-owner@example.test"], OWNER="qa-panel-owner";
  const writer=["uye-yazar","Ekip.Yazar@Example.test "], reader=["uye-okur","okur@example.test"], stranger=["yabanci","baska@example.test"];
  const racer=["uye-yarisan","yarisan@example.test"];
  const headersFor=([id,email])=>({"oai-authenticated-user-id":id,"oai-authenticated-user-email":email.trim()});
  const call=async (user,route,payload,extra={})=>{
    const headers={...headersFor(user),...extra.headers};
    if(payload!==undefined)Object.assign(headers,{Origin:origin,"Content-Type":"application/json"});
    const res=await mf.dispatchFetch(origin+"/api/"+route,{method:payload!==undefined||extra.post?"POST":"GET",headers:{...headers,...(extra.post?{Origin:origin}:{})},
      body:payload!==undefined?JSON.stringify(payload):extra.body});
    return {status:res.status,result:await res.json().catch(()=>({}))};
  };
  const page=async user=>(await mf.dispatchFetch(origin+"/",{headers:headersFor(user)})).text();
  const uuid=()=>crypto.randomUUID();
  const one=async (q,...b)=>db.prepare(q).bind(...b).first();
  const members=async user=>call(user,"members");
  const act=(user,command)=>call(user,"members",command);
  const none={ozet:"none",siparisler:"none","dogrudan-satis":"none","satin-alma":"none",urunler:"none",karlilik:"none",piyasa:"none",yonetim:"none",komisyonlar:"none",kanallar:"none"};
  const stockRev=async (user,id)=>(await call(user,"direct-sales")).result.panel.products.find(p=>p.id===id).stock.revision;

  // ── Sahibin mevcut verisi: fiziki kart (12 adet / 1.200 TL) ─────────────────────────────────────────────────────────
  const card=uuid();
  assert.equal((await call(owner,"direct-sales",{action:"add-product",id:card,sku:"EKIP-1",name:"Ekip kartı",barcode:"",quantity:12,price:15000,totalCost:"120000"})).status,200);
  const ownerPage=await page(owner);
  assert.ok(ownerPage.includes('href="#yonetim"')&&ownerPage.includes('href="#kanallar"')&&ownerPage.includes('href="#kullanicilar"'),"sahip menüsü tam");

  // ── Davet: normalize e-posta, yinelenen davet ikinci üyelik açmaz, kendini ekleyemez, geçersiz yetki reddedilir ─────────
  let r=await act(owner,{action:"invite",email:"  EKIP.yazar@example.TEST",permissions:{urunler:"write",siparisler:"view"}});
  assert.equal(r.status,200,JSON.stringify(r.result));
  const w=r.result.member;
  assert.deepEqual([w.email,w.status,w.permissions.urunler,w.permissions.siparisler,w.permissions.yonetim,r.result.repeated],["ekip.yazar@example.test","invited","write","view","none",false]);
  r=await act(owner,{action:"invite",email:"ekip.yazar@example.test",permissions:{}});
  assert.deepEqual([r.status,r.result.repeated,r.result.members.length,r.result.member.permissions.urunler],[200,true,1,"write"],"tekrar: aynı üyelik");
  assert.equal((await act(owner,{action:"invite",email:"panel-owner@example.test",permissions:{}})).status,422,"sahip kendini ekleyemez");
  assert.equal((await act(owner,{action:"invite",email:"kotu",permissions:{}})).status,400);
  assert.equal((await act(owner,{action:"invite",email:"x@example.test",permissions:{bilinmeyen:"write"}})).status,400);
  r=await act(owner,{action:"invite",email:"okur@example.test",permissions:{urunler:"view"}});
  const rd=r.result.member;
  r=await act(owner,{action:"invite",email:"yarisan@example.test",permissions:{urunler:"view"}});
  assert.equal((await one("SELECT COUNT(*) AS n FROM workspace_members WHERE owner=?",OWNER)).n,3);

  // ── Yanlış e-posta / farklı hesap: kendi (boş) çalışma alanı; sahibin kartını ve üyelerini görmez, değiştiremez ──────────
  r=await call(stranger,"direct-sales");
  assert.deepEqual([r.status,r.result.panel.products.length],[200,0],"farklı hesap sahibin kartını görmez");
  assert.deepEqual((await members(stranger)).result.members,[],"farklı hesabın kendi listesi boş");
  assert.equal((await act(stranger,{action:"disable",id:w.id,revision:w.revision})).status,404,"başka çalışma alanının üyesini değiştiremez");
  assert.equal((await one("SELECT user_id FROM workspace_members WHERE id=?",w.id)).user_id,null,"davet yanlış hesaba bağlanmadı");

  // ── Yazma yetkili üye (Envanter Yaz + Siparişler Görüntüle): ilk girişte bağlanır, sahibin çalışma alanında çalışır ───────
  r=await call(writer,"direct-sales");
  assert.deepEqual([r.status,r.result.panel.products.map(p=>p.id)],[200,[card]],"üye sahibin envanterini görür");
  const bound=await one("SELECT user_id,status,activated_at FROM workspace_members WHERE id=?",w.id);
  assert.deepEqual([bound.user_id,bound.status,!!bound.activated_at],["uye-yazar","active",true]);
  r=await call(writer,"direct-sales",{action:"add-stock",id:card,revision:await stockRev(writer,card),requestId:uuid(),units:3,totalCost:"30000"});
  assert.equal(r.status,200,JSON.stringify(r.result));
  assert.deepEqual(await one("SELECT units,value_minor AS v FROM stock_balances WHERE owner=? AND product_id=?",OWNER,card),{units:15,v:"150000"},"stok sahibin çalışma alanına yazıldı");
  assert.equal((await one("SELECT COUNT(*) AS n FROM stock_balances WHERE owner=?","uye-yazar")).n,0,"üyenin kendi alanına yazılmadı");
  const deny=async (user,route,payload,label,extra)=>{const x=await call(user,route,payload,extra);assert.equal(x.status,403,label+" "+JSON.stringify(x.result));};
  const allow=async (user,route,payload,label,extra)=>{const x=await call(user,route,payload,extra);assert.ok(x.status<300,label+" "+x.status+" "+JSON.stringify(x.result).slice(0,200));return x;};
  await deny(writer,"direct-sales",{action:"sell",id:uuid(),source:{channel:"manual",account:"İşletme stoğu"},currency:"TRY",date:"2026-12-18",
    lines:[{productId:card,units:1,price:15000,vatBp:null}]},"doğrudan satış yetkisi yok");
  await deny(writer,"direct-sales",{action:"cancel-sale",id:uuid(),reason:"Deneme",restock:true},"sipariş iptali (Siparişler yalnız görüntüleme)");
  for(const route of ["management","management?view=cockpit","expenses","payout-terms","purchases","members"])await deny(writer,route,undefined,"okuma "+route);
  await allow(writer,"management?view=history&start=2026-12-01&end=2026-12-10",undefined,"sipariş geçmişi (Siparişler/Ürünler)");
  await allow(writer,"purchases?search=EKIP",undefined,"ürün arama (Ürünler)");
  await allow(writer,"fulfillment",undefined,"fatura/kargo okuma (Siparişler görüntüle)");
  await deny(writer,"fulfillment",{action:"set-invoice-number",channel:"manual",account:"İşletme stoğu",order:uuid(),revision:null,number:"A1"},"fatura numarası yazma");
  await deny(writer,"channels",{action:"connect",channel:"trendyol",values:{}},"mağaza bağlama sahibin");
  await deny(writer,"channels",{action:"sync",channel:"trendyol",revision:uuid(),account:"1"},"mağaza yenileme Bağlantılar yazma");
  await deny(writer,"members",{action:"set-permissions",id:w.id,revision:w.revision,permissions:{...none,yonetim:"write"}},"üye kendi yetkisini değiştiremez");
  await deny(writer,"members",{action:"disable",id:rd.id,revision:rd.revision},"üye başka üyenin durumunu değiştiremez");
  await deny(writer,"commissions",{action:"report"},"komisyon raporu");
  await deny(writer,"profits",{action:"remove",id:uuid(),revision:uuid()},"kârlılık kaydı");
  const pdf=textInvoicePdf([["TEDARIK","Fatura No: X1"]]);
  await deny(writer,"purchases/file?"+new URLSearchParams({id:uuid(),kind:"invoice",revision:uuid(),name:"a.pdf"}),undefined,"satın alma PDF yükleme",
    {post:true,headers:{"Content-Type":"application/pdf"},body:pdf});
  await deny(writer,"purchases/read?"+new URLSearchParams({id:uuid()}),undefined,"PDF okuma",{post:true});
  await deny(writer,"purchases/file?"+new URLSearchParams({id:uuid(),kind:"invoice"}),undefined,"satın alma PDF indirme");
  await allow(writer,"product-structure",{action:"load-template",preview:true},"ürün yapısı önizleme");
  await allow(writer,"stock-sync",undefined,"stok eşitleme durumu");
  // Birden çok sekmeye hizmet eden okuma: yalnız açık sekmelerin alanları (doğrudan satışlar ve stok defteri Siparişler/Ürünler'le).
  r=await call(writer,"channels");
  assert.equal(r.status,200);
  // İlk sayfa yanıtı: menüde yetkisiz bölümler yok, sahibin kartı gömülü.
  const writerPage=await page(writer);
  assert.ok(writerPage.includes('href="#urunler"')&&writerPage.includes('href="#siparisler"'),"üye menüsünde açık bölümler");
  for(const hidden of ["yonetim","kanallar","kullanicilar","satin-alma","dogrudan-satis","komisyonlar"])
    assert.ok(!writerPage.includes('href="#'+hidden+'"'),"üye menüsünde "+hidden+" yok");
  assert.ok(writerPage.includes("EKIP-1"),"ilk yanıtta sahibin envanteri");

  // ── Salt okunur üye (Envanter Görüntüle): okur, hiçbir kayıt/yükleme komutu çalışmaz ────────────────────────────────
  r=await call(reader,"direct-sales");
  assert.deepEqual([r.status,r.result.panel.products.length,r.result.panel.orders.length],[200,1,0],"salt okunur: kartlar var, satışlar yok");
  const rev=await stockRev(reader,card);
  await deny(reader,"direct-sales",{action:"add-stock",id:card,revision:rev,requestId:uuid(),units:1,totalCost:"1000"},"salt okunur stok girişi");
  await deny(reader,"direct-sales",{action:"set-price",id:card,revision:(await call(reader,"direct-sales")).result.panel.products[0].revision,price:100},"salt okunur fiyat");
  await deny(reader,"direct-sales",{action:"import-stock",rows:[{row:2,kind:"create",id:uuid(),sku:"EXCEL-1",name:"Excel kartı",barcode:"",quantity:0}]},"salt okunur Excel");
  await deny(reader,"direct-sales",{action:"add-product",id:uuid(),sku:"YENI",name:"Yeni",barcode:"",quantity:0,price:0,totalCost:null},"salt okunur yeni kart");
  await deny(reader,"product-structure",{action:"load-template",preview:false},"salt okunur ürün yapısı uygulama");
  await allow(reader,"product-structure",{action:"load-template",preview:true},"salt okunur önizleme (görüntüleme)");
  await deny(reader,"stock-sync",undefined,"salt okunur stok eşitleme çalıştırma",{post:true});
  await deny(reader,"fulfillment",undefined,"Siparişler kapalı");
  assert.deepEqual(await one("SELECT units FROM stock_balances WHERE owner=? AND product_id=?",OWNER,card),{units:15},"salt okunur komutlar yazmadı");

  // ── Eşzamanlı ilk giriş: tek bağlama, tek olay ─────────────────────────────────────────────────────────────────────
  await Promise.all([call(racer,"direct-sales"),call(racer,"direct-sales"),call(racer,"direct-sales")]);
  assert.deepEqual(await one("SELECT COUNT(*) AS n FROM workspace_member_events WHERE owner=? AND action='activate' AND actor='uye-yarisan'",OWNER),{n:1});

  // ── Eski revizyonla yetki düzenleme 409; yetki değişikliği ve olay kaydı ────────────────────────────────────────────
  r=await members(owner);
  const wNow=r.result.members.find(m=>m.id===w.id);
  r=await act(owner,{action:"set-permissions",id:w.id,revision:wNow.revision,permissions:{urunler:"write",siparisler:"view",yonetim:"view"}});
  assert.equal(r.status,200);
  assert.equal((await act(owner,{action:"set-permissions",id:w.id,revision:wNow.revision,permissions:{...none}})).status,409,"eski revizyon");
  await allow(writer,"management",undefined,"yeni yetki bir sonraki istekte geçerli");

  // ── Erişimi kapat: açık oturumdan gelen sonraki okuma ve yazma reddedilir; yeniden aç ──────────────────────────────
  let cur=(await members(owner)).result.members.find(m=>m.id===w.id);
  r=await act(owner,{action:"disable",id:w.id,revision:cur.revision});
  assert.deepEqual([r.status,r.result.member.status],[200,"disabled"]);
  await deny(writer,"direct-sales",undefined,"kapatılan üye okuyamaz");
  await deny(writer,"direct-sales",{action:"add-stock",id:card,revision:await stockRev(owner,card),requestId:uuid(),units:1,totalCost:"1000"},"kapatılan üye yazamaz");
  await deny(writer,"channels",undefined,"kapatılan üye mağaza verisi okuyamaz");
  const closedPage=await page(writer);
  assert.ok(closedPage.includes("erişiminiz kapatıldı")&&!closedPage.includes("EKIP-1"),"kapatılan üyenin sayfası veri içermez");
  cur=r.result.member;
  r=await act(owner,{action:"enable",id:w.id,revision:cur.revision});
  assert.deepEqual([r.status,r.result.member.status],[200,"active"]);
  await allow(writer,"direct-sales",undefined,"yeniden açılan üye okur");
  const ev=(await members(owner)).result.events.map(e=>e.action);
  for(const a of ["invite","activate","permissions","disable","enable"])assert.ok(ev.includes(a),"olay kaydı "+a);
  const log=await one("SELECT actor,actor_email AS e,before,after FROM workspace_member_events WHERE owner=? AND member_id=? AND action='permissions'",OWNER,w.id);
  assert.equal(log.actor,OWNER); assert.equal(log.e,"panel-owner@example.test");
  assert.equal(JSON.parse(log.after).permissions.yonetim,"view"); assert.equal(JSON.parse(log.before).permissions.yonetim,"none");

  // ── Güvenlik incelemesi: yalnız tedarikçi kaydı olan (kart/mağaza yok) hesap da davetle başka alana bağlanmaz ─────────────
  const supplierOnly=["yalniz-tedarikci","tedarikci@example.test"];
  assert.equal((await call(supplierOnly,"purchases",{action:"save-supplier",id:uuid(),name:"Kendi tedarikçim",taxNo:null})).status,200);
  assert.equal((await act(owner,{action:"invite",email:"tedarikci@example.test",permissions:{urunler:"write"}})).status,200);
  r=await call(supplierOnly,"direct-sales");
  assert.deepEqual([r.status,r.result.panel.products.length],[200,0],"kendi kaydı olan hesap sahibin alanına bağlanmadı");
  assert.equal((await one("SELECT user_id FROM workspace_members WHERE owner=? AND email='tedarikci@example.test'",OWNER)).user_id,null);
  // Kök tablo listesi şemadaki bütün hesap kapsamlı kök tabloları kapsar (yeni tablo eklenince bu test hatırlatır).
  const schema=await readFile("db/schema.ts","utf8");
  const ownerTables=[...schema.matchAll(/sqliteTable\("(\w+)", \{\n\s*owner\s*:/g)].map(m=>m[1]);
  const store=await readFile("lib/commerce/members-store.ts","utf8");
  const derived=new Set(["direct_sale_cancellations","shop_stock_sales","stock_sync_stores","order_history_windows","dispatch_jobs","invoice_file_cleanup",
    "purchase_lines","supplier_product_matches","purchase_file_cleanup","product_fields","product_options","product_models","product_skus","workspace_member_events",
    // #137: satıcıdan (suppliers) ve işlenmiş faturadan (purchase_invoices) türeyen cari kayıtları.
    "supplier_payments","payment_allocations","purchase_term_changes","supplier_returns"]);
  for(const t of ownerTables)assert.ok(derived.has(t)||store.includes('"'+t+'"'),"kendi veri denetimi tabloyu kapsamalı: "+t);

  // ══ İnceleme 7852694611 regresyonları: yanıt alanları ve D1'deki kalıcı değişiklikler ayrı ayrı ══════════════════════
  const day=86_400_000, istanbul=3*3_600_000, startOfDay=t=>Math.floor((t+istanbul)/day)*day-istanbul, ymd=t=>new Date(t+istanbul).toISOString().slice(0,10);
  const now=Date.now();
  await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)").bind(OWNER,"trendyol","5127","opaque-fixture",
    JSON.stringify({partial:false,products:[],orders:[{id:"c127-1",number:"7001",channel:"trendyol",at:now-2*day,status:"delivered",amount:500,currency:"TRY",raw:"Delivered",
      title:"Kupa",sku:"EKIP-1",lines:[{id:"c127-1-l",name:"Kupa",sku:"EKIP-1",currency:"TRY",ordered:1,units:1,sales:500,shippedValue:500,category:{id:"KUPA",name:"Kupa"}}]}]}),
    now,uuid()).run();
  assert.equal((await call(owner,"commissions",{action:"save",channel:"trendyol",account:"5127",categoryId:"KUPA",categoryName:"Kupa",currency:"TRY",
    from:startOfDay(now-30*day),until:null,minimum:0,maximum:null,basis:"net",rateBp:1000,includedVatBp:0,note:""})).status,201);
  assert.equal((await call(owner,"management",{action:"save",channel:"trendyol",account:"5127",currency:"TRY",key:"EKIP-1",kind:"cost",effective:startOfDay(now-10*day),amount:12000})).status,200);
  const join=async (user,emailAddr,permissions)=>{
    assert.equal((await act(owner,{action:"invite",email:emailAddr,permissions})).status,200);
    assert.equal((await call(user,"direct-sales")).status,200);
  };
  const facts=async()=>(await one("SELECT COUNT(*) AS n FROM commission_facts WHERE owner=?",OWNER)).n;
  // 1) Komisyonlar Görüntüle: rapor veri döner, commission_facts yazılmaz; Siparişler'in sipariş kârı da yazmaz.
  const viewer=["uye-komisyon","komisyon@example.test"];
  await join(viewer,"komisyon@example.test",{komisyonlar:"view",siparisler:"view"});
  assert.equal(await facts(),0,"henüz sabitlenmemiş satır");
  r=await call(viewer,"commissions",{action:"report"});
  assert.equal(r.status,200);
  const line=r.result.results.find(x=>x.key.includes("c127-1"));
  assert.ok(line&&line.amount===50,"salt okunur rapor komisyonu hesaplar "+JSON.stringify(r.result.results).slice(0,200));
  assert.equal(await facts(),0,"salt okunur rapor commission_facts'e yazmadı");
  assert.equal((await call(viewer,"management",{action:"order-profits"})).status,200);
  assert.equal(await facts(),0,"Siparişler görüntüleme (sipariş kârı) commission_facts'e yazmadı");
  // Sahip (yazma) mevcut davranış: rapor kuralı sabitler.
  r=await call(owner,"commissions",{action:"report"});
  assert.equal(r.status,200); assert.ok(await facts()>=1,"sahip raporu kuralı sabitler (mevcut davranış)");

  // 2) Yalnız Ürünler ve stok: stok planının sipariş geçmişi talep girdisiyle; Yönetim girdileri/komisyon/tutar yok.
  const range="start="+ymd(now-7*day)+"&end="+ymd(now);
  const ownerHistory=(await call(owner,"management?view=history&"+range)).result;
  assert.ok(ownerHistory.entries.some(e=>e.key==="EKIP-1"&&e.amount===12000)&&ownerHistory.commissions.length>0&&ownerHistory.orders.find(o=>o.id==="c127-1").amount===500,"sahip geçmişi tam");
  r=await call(reader,"management?view=history&"+range);
  assert.equal(r.status,200);
  const demand=r.result.orders.find(o=>o.id==="c127-1");
  assert.deepEqual([r.result.entries,r.result.commissions,demand.amount,demand.lines[0].sales,demand.lines[0].shippedValue,demand.lines[0].units,demand.lines[0].sku],
    [[],[],null,null,null,1,"EKIP-1"],"talep girdisi: SKU ve adet var, rapor verisi yok");
  const body=JSON.stringify(r.result);
  assert.ok(!body.includes("12000")&&!body.includes('"rateBp"')&&!body.includes("category"),"gövdede Yönetim/komisyon verisi yok");
  // #144 inceleme 6428499830: yalnız Siparişler görüntüleme yetkili üye, Siparişler arşivinde (scope=orders) sipariş tutarını
  // son 7/14 gündeki mağaza aktarımıyla aynı görür; rapor girdisi/komisyon yok. Stok planı isteği (scope yok) talep girdisiyle kalır.
  const ordersOnly=["uye-siparis","siparis@example.test"];
  await join(ordersOnly,"siparis@example.test",{siparisler:"view"});
  r=await call(ordersOnly,"management?view=history&scope=orders&"+range);
  assert.equal(r.status,200);
  const archived=r.result.orders.find(o=>o.id==="c127-1");
  assert.deepEqual([r.result.entries,r.result.commissions,archived.amount,archived.lines[0].sales!==null],[[],[],500,true],"Siparişler arşivi tutarlı "+JSON.stringify(archived).slice(0,200));
  assert.ok(!JSON.stringify(r.result).includes("12000")&&!JSON.stringify(r.result).includes('"rateBp"'),"Siparişler arşivinde Yönetim/komisyon verisi yok");
  assert.equal((await call(ordersOnly,"management?view=history&"+range)).result.orders.find(o=>o.id==="c127-1").amount,null,"stok planı kapsamı değişmedi");
  assert.equal((await call(reader,"management?view=history&scope=orders&"+range)).status,403,"Siparişler yetkisi olmayan üye arşiv tutarını alamaz");
  assert.equal((await call(ordersOnly,"management?view=cockpit")).status,403,"Genel Bakış kapalı");
  assert.equal((await call(ordersOnly,"management")).status,403,"Yönetim girdileri kapalı");

  // 3) Yalnız Piyasa Analizi + değerli stok: kartlar maliyetsiz; API gövdesi ve ilk sayfa verisi ayrı ayrı.
  const market=["uye-piyasa","piyasa@example.test"];
  await join(market,"piyasa@example.test",{piyasa:"view"});
  const book=await one("SELECT value_minor AS v FROM stock_balances WHERE owner=? AND product_id=?",OWNER,card);
  assert.equal((await call(owner,"direct-sales",{action:"set-replacement",id:card,revision:(await call(owner,"direct-sales")).result.panel.products[0].revision,replacementCost:9876})).status,200);
  r=await call(market,"direct-sales");
  const seen=r.result.panel.products.find(p=>p.id===card);
  assert.ok(seen&&seen.sku==="EKIP-1"&&seen.unitCost===null&&!("stock" in seen)&&!("replacementCost" in seen)&&!("tolerance" in seen)&&!("leadDays" in seen),
    "Piyasa: kart maliyetsiz "+JSON.stringify(seen));
  assert.ok(!JSON.stringify(r.result).includes(book.v)&&!JSON.stringify(r.result).includes("9876")&&!("stock" in r.result.panel),"API gövdesinde stok değeri/tedarik fiyatı yok");
  const ownerHtml=await page(owner), marketHtml=await page(market);
  assert.ok(ownerHtml.includes(book.v)&&ownerHtml.includes("9876"),"sondaj: sahip sayfasında değer ve tedarik fiyatı var");
  assert.ok(marketHtml.includes("EKIP-1")&&!marketHtml.includes(book.v)&&!marketHtml.includes("9876")&&!marketHtml.includes("12000"),"ilk sayfa verisinde maliyet yok");

  // 4) İlk girişten önce kapatılan davet: erişimi kapalı (kişisel alan açılmaz, D1'e kayıt yazılamaz); yeniden açılınca bağlanır.
  const late=["uye-gec","gec@example.test"];
  r=await act(owner,{action:"invite",email:"gec@example.test",permissions:{urunler:"view"}});
  r=await act(owner,{action:"disable",id:r.result.member.id,revision:r.result.member.revision});
  assert.deepEqual([r.result.member.status,r.result.member.activatedAt],["disabled",null]);
  r=await call(late,"direct-sales");
  assert.deepEqual([r.status,r.result.error?.includes("kapatıldı")],[403,true],"kapalı bekleyen davet → erişim kapalı");
  await deny(late,"direct-sales",{action:"add-product",id:uuid(),sku:"KENDI",name:"Kendi",barcode:"",quantity:0,price:0,totalCost:null},"kapalı davetli kişisel kart açamaz");
  await deny(late,"members",undefined,"kapalı davetli kendi alanının sahibi sayılmaz");
  const lateHtml=await page(late);
  assert.ok(lateHtml.includes("erişiminiz kapatıldı")&&!lateHtml.includes("EKIP-1"),"ilk sayfa: kapalı, veri yok");
  const anyRow=await one(`SELECT ${["channels","direct_products","stock_balances","stock_movements","suppliers","workspace_members"].map(t=>`(SELECT COUNT(*) FROM ${t} WHERE owner='uye-gec')`).join("+")} AS n`);
  assert.equal(anyRow.n,0,"D1: kapalı davetlinin kişisel kaydı yok");
  assert.equal((await one("SELECT user_id FROM workspace_members WHERE owner=? AND email='gec@example.test'",OWNER)).user_id,null);
  const lateRow=(await members(owner)).result.members.find(m=>m.email==="gec@example.test");
  r=await act(owner,{action:"enable",id:lateRow.id,revision:lateRow.revision});
  assert.equal(r.result.member.status,"invited","yeniden açılan bağlanmamış davet bekliyor");
  r=await call(late,"direct-sales");
  assert.deepEqual([r.status,r.result.panel.products.map(p=>p.id)],[200,[card]],"yeniden açılınca ilk girişte bağlanır");
  assert.deepEqual(await one("SELECT user_id AS u,status FROM workspace_members WHERE owner=? AND email='gec@example.test'",OWNER),{u:"uye-gec",status:"active"});
  // Bağımsız sahip korunur: kendi kaydı olan hesabın başka alandaki daveti kapatılsa da kendi alanına erişir.
  const ted=(await members(owner)).result.members.find(m=>m.email==="tedarikci@example.test");
  assert.equal((await act(owner,{action:"disable",id:ted.id,revision:ted.revision})).status,200);
  r=await call(supplierOnly,"purchases");
  assert.deepEqual([r.status,r.result.suppliers?.map(x=>x.name)],[200,["Kendi tedarikçim"]],"bağımsız sahip kendi verisine erişir");
  assert.equal((await one("SELECT user_id FROM workspace_members WHERE owner=? AND email='tedarikci@example.test'",OWNER)).user_id,null);

  // ══ İnceleme 7853058366 regresyonları ═══════════════════════════════════════════════════════════════════════════════
  // 1) Kârlılık kayıtları: dolu kayıt; yalnız Piyasa üyesine alış/kargo/ek gider/komisyon gitmez; yetkili kullanıcı tam kaydı alır.
  const profitId=uuid();
  r=await call(owner,"profits",{action:"save",id:profitId,revision:null,entry:{sku:"EKIP-1",name:"Ekip kartı",channel:"trendyol",account:"5127",
    currency:"TRY",sale:15000,purchase:6123,shipping:777,extra:333,commissionBp:1250,units:4}});
  assert.equal(r.status,200,JSON.stringify(r.result));
  r=await call(market,"profits");
  assert.deepEqual([r.status,r.result],[200,{records:[],restricted:true}],"yalnız Piyasa: ham kayıt yok");
  assert.ok(!/6123|777|333|1250/.test(JSON.stringify(r.result)));
  const fullRecord=rec=>rec&&rec.purchase===6123&&rec.shipping===777&&rec.extra===333&&rec.commissionBp===1250&&rec.sale===15000;
  assert.ok(fullRecord((await call(owner,"profits")).result.records.find(x=>x.id===profitId)),"sahip tam kaydı alır");
  const planner=["uye-plan","plan@example.test"];
  await join(planner,"plan@example.test",{karlilik:"view"});
  assert.ok(fullRecord((await call(planner,"profits")).result.records.find(x=>x.id===profitId)),"Fiyat ve maliyet planı yetkili üye tam kaydı alır (fiyat önerisi)");
  assert.ok(!/6123|1250/.test(await page(market)),"yalnız Piyasa üyesinin ilk sayfasında kârlılık maliyeti yok");

  // 2) Stok defteri bakımı: bakiyesi açılmamış eski kart + eski satış, iade (stoğa dönüşlü iptal) ve mağaza düşümü.
  const legacy=["eski-sahip","eski-sahip@example.test"], LEG="eski-sahip", legCard=uuid(), soldId=uuid(), returnedId=uuid();
  const legLine=units=>JSON.stringify([{productId:legCard,physicalProductId:legCard,units,price:1000,vatBp:0,unitCost:60000,name:"Eski",sku:"LEG-127",barcode:""}]);
  await db.batch([
    db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(LEG,legCard,uuid(),"LEG-127","Eski kart","",12,now-5*day,1000,60000),
    db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
      .bind(LEG,soldId,"h1","manual","İşletme stoğu","TRY",now-3*day,legLine(3)),
    db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
      .bind(LEG,returnedId,"h2","manual","İşletme stoğu","TRY",now-2*day,legLine(1)),
    db.prepare("INSERT INTO direct_sale_cancellations (owner,sale_id,reason,restock,cancelled_at) VALUES (?,?,?,?,?)").bind(LEG,returnedId,"Eski iade",1,now-day),
    db.prepare("INSERT INTO shop_stock_sales (owner,channel,account,order_number,product_id,units) VALUES (?,?,?,?,?,?)").bind(LEG,"trendyol","9","O-127",legCard,2),
  ]);
  const ledger=async()=>({balances:(await one("SELECT COUNT(*) AS n FROM stock_balances WHERE owner=?",LEG)).n,
    movements:(await one("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=?",LEG)).n,
    rows:JSON.stringify((await db.prepare("SELECT * FROM stock_balances WHERE owner=? ORDER BY product_id").bind(LEG).all()).results)});
  const legReader=["eski-okur","eski-okur@example.test"], legWriter=["eski-yazar","eski-yazar@example.test"];
  assert.equal((await act(legacy,{action:"invite",email:"eski-okur@example.test",permissions:{urunler:"view",siparisler:"view",piyasa:"view"}})).status,200);
  assert.equal((await act(legacy,{action:"invite",email:"eski-yazar@example.test",permissions:{urunler:"write"}})).status,200);
  const before=await ledger();
  assert.deepEqual([before.balances,before.movements],[0,0],"bakiyesi açılmamış eski kart");
  const readerHtml=await page(legReader);
  r=await call(legReader,"direct-sales");
  const legSeen=r.result.panel.products.find(p=>p.id===legCard);
  await call(legReader,"direct-sales?"+new URLSearchParams({simulate:legCard}));
  await call(legReader,"direct-sales?"+new URLSearchParams({movements:legCard}));
  await call(legReader,"channels");
  const afterReader=await ledger();
  assert.deepEqual(afterReader,before,"salt okunur ilk sayfa ve GET'ler stok defterine yazmadı");
  assert.ok(readerHtml.includes("LEG-127"),"ilk sayfa kartı eski hesapla gösterir");
  assert.equal(legSeen.quantity,7,"eski hesap: 12 − 3 satış − 2 mağaza (iade edilen satış düşmez)");
  // Yetkili bakım (Ürünler yazma): açılış ve eski kayıt aktarımı doğru; tekrar okuma ikinci hareket yazmaz.
  r=await call(legWriter,"direct-sales");
  const opened=await one("SELECT units,value_minor AS v,cost_state AS st FROM stock_balances WHERE owner=? AND product_id=?",LEG,legCard);
  assert.deepEqual([opened.units,opened.v,opened.st],[7,"420000","known"],"bakım: 7 adet × 600,00 TL açılış");
  assert.equal(r.result.panel.products.find(p=>p.id===legCard).quantity,7,"bakım sonrası adet aynı");
  const afterWriter=await ledger();
  assert.ok(afterWriter.movements>=1&&afterWriter.balances===1,"açılış hareketi ve bakiye yazıldı");
  await call(legWriter,"direct-sales"); await call(legReader,"direct-sales"); await page(legacy);
  assert.deepEqual(await ledger(),afterWriter,"tekrar okuma ikinci açılış yazmaz");
  assert.equal((await call(legacy,"direct-sales")).result.panel.products.find(p=>p.id===legCard).stock.costState,"known","sahip defteri görür");

  // ══ İnceleme 7860387049 regresyonları (iki ayrı yerel D1 senaryosu) ═══════════════════════════════════════════════
  const ledgerOf=async owner=>({balances:(await one("SELECT COUNT(*) AS n FROM stock_balances WHERE owner=?",owner)).n,
    movements:(await one("SELECT COUNT(*) AS n FROM stock_movements WHERE owner=?",owner)).n,
    rows:JSON.stringify((await db.prepare("SELECT product_id,units,value_minor,cost_state,revision,direct_mark,cancel_mark FROM stock_balances WHERE owner=? ORDER BY product_id").bind(owner).all()).results)});
  // R1) Defteri açılmış kartta eski sürüm satışı (aktarılmamış): salt okunur liste eski adedi göstermez, yazmaz; yetkili bakım işler.
  const legacySaleId=uuid();
  await db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
    .bind(LEG,legacySaleId,"h3","manual","İşletme stoğu","TRY",now-3_600_000,legLine(2)).run();
  // İnceleme 7860681269: aynı SKU'ya bağlı mağaza ilanı (mağazanın kendi bildirdiği adet 9) ve Stok planı için tedarik süresi.
  await db.batch([
    db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)").bind(LEG,"trendyol","9","opaque-fixture",
      JSON.stringify({partial:false,orders:[],products:[{id:"leg-ilan",channel:"trendyol",account:"9",name:"Eski ilan",sku:"LEG-127",quantity:9,price:10,currency:"TRY"}]}),now,uuid()),
    db.prepare("UPDATE direct_products SET lead_days=60 WHERE owner=? AND id=?").bind(LEG,legCard),
  ]);
  // Stok planı ve bağlı ilan panelde hesaplanır: aynı modüllerle (applySharedStock, salesLineReport, stockCoverage) API yanıtından.
  register();
  const ts=m=>import("../lib/commerce/"+m+".ts");
  const [{applySharedStock},{salesLineReport},{stockCoverage}]=await Promise.all([ts("direct-sale"),ts("sales-lines"),ts("insights")]);
  const views=async user=>{
    const [d,c]=await Promise.all([call(user,"direct-sales"),call(user,"channels")]);
    assert.deepEqual([d.status,c.status],[200,200]);
    const panel=d.result.panel, listing=applySharedStock(c.result.channels,panel.storeStock).flatMap(x=>x.products).find(p=>p.id==="leg-ilan");
    const rows=salesLineReport({shipments:panel.orders,products:[],entries:[],commission:()=>undefined}).rows;
    const plan=stockCoverage({rows,cards:panel.products,stores:[],windows:[],now}).items.find(i=>i.id===legCard);
    return {panel,card:panel.products.find(p=>p.id===legCard),listing,plan};
  };
  // RSC yükü kaçışlı JSON taşır; ters bölüler atılınca alanlar düz metin olarak aranır.
  const flat=html=>html.replaceAll("\\","");
  const legKey=JSON.stringify(["trendyol","9","leg-ilan"]);
  const r1Before=await ledgerOf(LEG);
  const pre=await views(legReader);
  const stale=pre.card;
  assert.deepEqual([stale.ledger,stale.unitCost,stale.stock.value],["pending",null,null],"R1: eski defter adedi doğrulanmayı bekliyor "+JSON.stringify(stale));
  assert.deepEqual([stale.quantity,stale.shortage],[0,0],"R1: bekleyen kartın eski defter adedi (7) API yanıtında yok "+JSON.stringify(stale));
  assert.deepEqual(pre.panel.storeStock[legKey],{quantity:null,linked:true,pending:true},"R1: bağlı ilana fiziki adet gönderilmez, bekleme durumu taşınır");
  assert.deepEqual([pre.listing.quantity,pre.listing.reportedQuantity,pre.listing.physicalLinked,pre.listing.physicalPending],[null,9,true,true],
    "R1: bağlı ilan bekliyor; mağazanın kendi adedi (9) ayrı korunur "+JSON.stringify(pre.listing));
  assert.deepEqual([pre.plan.state,pre.plan.remaining,pre.plan.reorder,pre.plan.idleValue],["pending",null,null,null],
    "R1: Stok planı doğrulanmamış adetten kalan gün, uyarı veya sipariş önerisi üretmez "+JSON.stringify(pre.plan));
  const r1Html=flat(await page(legReader));
  assert.ok(r1Html.includes('"ledger":"pending"'),"R1: ilk sayfa verisi aynı durumu taşır");
  assert.ok(new RegExp('"id":"'+legCard+'","sku":"LEG-127"[^{}]*"quantity":0,"shortage":0').test(r1Html),"R1: ilk sayfada bekleyen kartın eski adedi yok");
  assert.ok(r1Html.includes(flat(JSON.stringify({[legKey]:{quantity:null,linked:true,pending:true}})).slice(1,-1)),"R1: ilk sayfada bağlı ilan bekliyor");
  assert.ok(r1Html.includes('"sku":"LEG-127","quantity":9'),"R1: ilk sayfada mağazanın kendi adedi ayrı");
  r=await call(legReader,"direct-sales?"+new URLSearchParams({simulate:legCard}));
  assert.deepEqual([r.status,/aktarılmadı/.test(r.result.error)],[409,true],"R1: düzeltme önizlemesi nedenini yazar");
  assert.deepEqual(await ledgerOf(LEG),r1Before,"R1: salt okunur liste, ilk sayfa ve önizleme D1'e yazmadı");
  r=await call(legWriter,"direct-sales");
  const synced=r.result.panel.products.find(p=>p.id===legCard);
  assert.deepEqual([synced.quantity,synced.ledger],[5,undefined],"R1: yetkili bakım eski satışı işler (7 − 2 = 5)");
  const r1After=await ledgerOf(LEG);
  assert.ok(r1After.movements===r1Before.movements+1&&(await one("SELECT units FROM stock_balances WHERE owner=? AND product_id=?",LEG,legCard)).units===5,"R1: tek satış hareketi, bakiye 5");
  const post=await views(legReader);
  assert.deepEqual([post.card.quantity,post.card.ledger],[5,undefined],"R1: bakım sonrası üye güncel adedi görür");
  assert.deepEqual(post.panel.storeStock[legKey],{quantity:5,linked:true},"R1: bakım sonrası bağlı ilan fiziki 5");
  assert.deepEqual([post.listing.quantity,post.listing.reportedQuantity,post.listing.physicalPending],[5,9,undefined],"R1: ilan 5, mağaza bildirimi 9 ayrı");
  // Satış hızı: 30 günde 3 + 2 = 5 adet (iade edilen satış hariç); hedef ⌈5 × (60 + 7) ÷ 30⌉ = 12 → öneri 12 − 5 = 7.
  assert.deepEqual([post.plan.state,post.plan.quantity,post.plan.units,post.plan.remaining,post.plan.reorder?.quantity],["order",5,5,30,7],
    "R1: bakım sonrası Stok planı 5 adetten hesaplanır "+JSON.stringify(post.plan));
  const r1PostHtml=flat(await page(legReader));
  assert.ok(new RegExp('"id":"'+legCard+'","sku":"LEG-127"[^{}]*"quantity":5,"shortage":0').test(r1PostHtml)&&!r1PostHtml.includes('"ledger":"pending"'),"R1: bakım sonrası ilk sayfa 5 adet");
  assert.ok(r1PostHtml.includes(flat(JSON.stringify({[legKey]:{quantity:5,linked:true}})).slice(1,-1)),"R1: bakım sonrası ilk sayfada bağlı ilan 5");
  assert.deepEqual(await ledgerOf(LEG),r1After,"R1: üyenin sonraki okumaları (API ve ilk sayfa) yazmaz");

  // ══ İnceleme 7860849337 ═══════════════════════════════════════════════════════════════════════════════════════════
  // Test kancası: salt okunur okuma, adet/bekleme sorgusundan sonra `ledger_read` noktasında bekletilir; bu sırada yetkili bakım
  // tamamlanır. Yanıt, okunan tek görünümle tutarlı olmalı: ya bekleme işaretli (adetsiz) ya bakım sonrası adet; eski adet asla.
  await db.prepare("CREATE TABLE IF NOT EXISTS qa_pause (point TEXT PRIMARY KEY, state TEXT NOT NULL)").run();
  const paused=async (point,request,during)=>{
    await db.prepare("INSERT OR REPLACE INTO qa_pause (point,state) VALUES (?,'armed')").bind(point).run();
    const pending=request();
    let held=false;
    for(let i=0;i<500&&!held;i++){held=(await one("SELECT state FROM qa_pause WHERE point=?",point)).state==="held";if(!held)await new Promise(r=>setTimeout(r,10));}
    assert.ok(held,point+": istek kancada bekledi");
    try{await during();}finally{await db.prepare("UPDATE qa_pause SET state='released' WHERE point=?").bind(point).run();}
    return pending;
  };
  // P2) Ortak ürün seçici: R1 kartı (defteri açılmış) bakım sonrası 5 adet; aynı SKU ve barkodla bulunur.
  const pick=async (user,q)=>{const x=await call(user,"purchases?"+new URLSearchParams({search:q}));assert.equal(x.status,200,JSON.stringify(x.result));return x.result.items;};
  let hit;
  [hit]=await pick(legReader,"LEG-127");
  assert.deepEqual([hit.id,hit.exact,hit.units,hit.ledger,hit.unit],[legCard,true,5,undefined,null],"P2: bakım sonrası arama 5 adet "+JSON.stringify(hit));

  // C1) Envanter: yeni aktarılmamış eski satış (1). Salt okunur panel okuması kancada beklerken yetkili bakım 5 → 4 yazar.
  await db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
    .bind(LEG,uuid(),"h6","manual","İşletme stoğu","TRY",now-1_800_000,legLine(1)).run();
  [hit]=await pick(legReader,"LEG-127");
  assert.deepEqual([hit.id,hit.units,hit.ledger],[legCard,0,"pending"],"P2: bekleyen kartın eski adedi (5) aramada yok "+JSON.stringify(hit));
  const c1Before=await ledgerOf(LEG);
  let racing=await paused("ledger_read",()=>call(legReader,"direct-sales"),async()=>{
    const w=await call(legWriter,"direct-sales");
    assert.equal(w.result.panel.products.find(p=>p.id===legCard).quantity,4,"C1: yetkili bakım 5 − 1 = 4");
  });
  const c1Card=racing.result.panel.products.find(p=>p.id===legCard), c1Store=racing.result.panel.storeStock[legKey];
  assert.ok((c1Card.ledger==="pending"&&c1Card.quantity===0&&c1Store.pending===true&&c1Store.quantity===null)||(c1Card.ledger===undefined&&c1Card.quantity===4&&c1Store.quantity===4),
    "C1: kart ve bağlı ilan tek görünümden (eski 5 işaretsiz dönmez) "+JSON.stringify({c1Card,c1Store}));
  assert.equal(c1Card.ledger,"pending","C1: okunan görünüm bakım öncesi; kart ve ilan bekliyor");
  const c1After=await ledgerOf(LEG);
  assert.equal(c1After.movements,c1Before.movements+1,"C1: yalnız yetkili bakım tek satış hareketi yazdı");
  assert.deepEqual(await ledgerOf(LEG),c1After);
  r=await call(legReader,"direct-sales");
  assert.deepEqual([r.result.panel.products.find(p=>p.id===legCard).quantity,r.result.panel.storeStock[legKey]],[4,{quantity:4,linked:true}],"C1: sonraki okuma 4");
  [hit]=await pick(legReader,"LEG-127");
  assert.deepEqual([hit.units,hit.ledger],[4,undefined],"P2: bakım sonrası arama 4");
  assert.deepEqual(await ledgerOf(LEG),c1After,"C1/P2: üyenin okumaları ve aramaları D1'e yazmaz");

  // R2) Defteri hiç açılmamış kart: salt okunur envanter ve satın alma önizlemesi güncel değeri yazmadan hesaplar.
  const own2=["eski-sahip-2","eski-sahip-2@example.test"], O2="eski-sahip-2", card2=uuid();
  await db.batch([
    db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(O2,card2,uuid(),"LEG-227","Eski kart 2","",12,now-5*day,1000,60000),
    db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
      .bind(O2,uuid(),"h4","manual","İşletme stoğu","TRY",now-3*day,JSON.stringify([{productId:card2,physicalProductId:card2,units:3,price:1000,vatBp:0,unitCost:60000,name:"Eski",sku:"LEG-227",barcode:""}])),
    db.prepare("INSERT INTO shop_stock_sales (owner,channel,account,order_number,product_id,units) VALUES (?,?,?,?,?,?)").bind(O2,"trendyol","9","O-227",card2,2),
  ]);
  const buyer=["eski-alici","eski-alici@example.test"];
  assert.equal((await act(own2,{action:"invite",email:"eski-alici@example.test",permissions:{urunler:"view","satin-alma":"view"}})).status,200);
  const sup=uuid();
  assert.equal((await call(own2,"purchases",{action:"save-supplier",id:sup,name:"Eski tedarikçi",taxNo:null})).status,200);
  const inv2=uuid();
  r=await call(own2,"purchases",{action:"save-draft",draft:{id:inv2,revision:null,source:"offline",platform:null,supplierId:sup,invoiceNo:"ES2026000001",
    invoiceDate:"2026-12-18",purchaseDate:null,deliveredDate:null,currency:"TRY",stockTotal:"100000",waybillNo:null,waybillDate:null,review:[],
    lines:[{id:uuid(),docName:"Eski kart 2",docCode:"",docUnit:"ADT",units:2,total:"100000",match:{product:card2},link:null,review:[]}]}});
  assert.equal(r.status,200,JSON.stringify(r.result));
  const r2Before=await ledgerOf(O2);
  assert.deepEqual([r2Before.balances,r2Before.movements],[0,0],"R2: defter açılmamış");
  r=await call(buyer,"direct-sales");
  const open2=r.result.panel.products.find(p=>p.id===card2);
  assert.deepEqual([open2.ledger,open2.quantity,open2.stock.value,open2.stock.costState,open2.unitCost],["opening",7,"420000","known",60000],"R2: güncel adet ve değer açılış formülüyle "+JSON.stringify(open2));
  r=await call(buyer,"purchases?"+new URLSearchParams({check:inv2}));
  assert.equal(r.status,200);
  const it=r.result.check.items.find(x=>x.productId===card2);
  assert.deepEqual([it?.before.units,it?.before.value,it?.after.units,it?.after.value],[7,"420000",9,"520000"],"R2: önizleme 7 → 9 (sessizce çıkarılmadı) "+JSON.stringify(r.result.check.items));
  r=await call(buyer,"direct-sales?"+new URLSearchParams({simulate:card2}));
  assert.deepEqual([r.status,/henüz açılmadı/.test(r.result.error)],[409,true],"R2: düzeltme önizlemesi nedenini yazar");
  await page(buyer);
  // P2) Defteri açılmamış kart: arama açılış formülüyle 7 adet (panel envanteriyle tutarlı); salt okunur arama yazmaz.
  [hit]=await pick(buyer,"LEG-227");
  assert.deepEqual([hit.id,hit.exact,hit.units,hit.ledger],[card2,true,7,"opening"],"P2: açılmamış kart aramada açılış adedi "+JSON.stringify(hit));
  assert.deepEqual(await ledgerOf(O2),r2Before,"R2: salt okunur envanter, ilk sayfa, kontrol, arama ve önizleme D1'e yazmadı");
  // Yetkili bakım (sahibin kontrolü) aynı önizlemeyi verir ve açılışı doğru yazar.
  r=await call(own2,"purchases?"+new URLSearchParams({check:inv2}));
  const ownIt=r.result.check.items.find(x=>x.productId===card2);
  assert.deepEqual([ownIt.before.units,ownIt.before.value,ownIt.after.units,ownIt.after.value],[7,"420000",9,"520000"],"R2: sahibin önizlemesi aynı");
  assert.deepEqual(await one("SELECT units,value_minor AS v,cost_state AS st FROM stock_balances WHERE owner=? AND product_id=?",O2,card2),{units:7,v:"420000",st:"known"},"R2: bakım açılışı 7 / 4.200 TL");
  // Açılmış kartta aktarılmamış eski satış: salt okunur kontrol etkiyi hesaplamaz, nedenini sorun olarak yazar; yazmaz.
  await db.prepare("INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines) VALUES (?,?,?,?,?,?,?,?)")
    .bind(O2,uuid(),"h5","manual","İşletme stoğu","TRY",now-3_600_000,JSON.stringify([{productId:card2,physicalProductId:card2,units:1,price:1000,vatBp:0,unitCost:60000,name:"Eski",sku:"LEG-227",barcode:""}])).run();
  const r2Mid=await ledgerOf(O2);
  r=await call(buyer,"purchases?"+new URLSearchParams({check:inv2}));
  assert.ok(!r.result.check.items.some(x=>x.productId===card2)&&r.result.check.problems.some(p=>/aktarılmadı/.test(p.text)),"R2: eski defterli kartta neden yazılı "+JSON.stringify(r.result.check.problems));
  assert.deepEqual(await ledgerOf(O2),r2Mid,"R2: kontrol yazmadı");
  // C2) Satın alma kontrolü: salt okunur kontrol kancada beklerken sahibin bakımı 7 → 6 yazar. Önizleme 7 → 9'u işaretsiz vermez.
  racing=await paused("ledger_read",()=>call(buyer,"purchases?"+new URLSearchParams({check:inv2})),async()=>{
    assert.equal((await call(own2,"direct-sales")).result.panel.products.find(p=>p.id===card2).quantity,6,"C2: sahibin bakımı 7 − 1 = 6");
  });
  assert.equal(racing.status,200);
  const c2It=racing.result.check.items.find(x=>x.productId===card2), c2Pending=racing.result.check.problems.some(p=>/aktarılmadı/.test(p.text));
  assert.ok((c2Pending&&!c2It)||(!c2Pending&&c2It?.before.units===6&&c2It?.after.units===8),"C2: bakiye ve bekleme durumu tek görünümden "+JSON.stringify(racing.result.check));
  assert.ok(c2Pending,"C2: okunan görünüm bakım öncesi; etki hesaplanmaz, neden yazılı");
  const r2End=await ledgerOf(O2);
  assert.equal(r2End.movements,r2Mid.movements+1,"C2: yalnız sahibin bakımı tek satış hareketi yazdı");
  r=await call(buyer,"purchases?"+new URLSearchParams({check:inv2}));
  const c2Next=r.result.check.items.find(x=>x.productId===card2);
  assert.deepEqual([c2Next?.before.units,c2Next?.after.units],[6,8],"C2: sonraki kontrol 6 → 8");
  [hit]=await pick(buyer,"LEG-227");
  assert.deepEqual([hit.units,hit.ledger],[6,undefined],"P2: bakım sonrası arama 6");
  assert.deepEqual(await ledgerOf(O2),r2End,"C2/P2: üyenin kontrolü ve araması D1'e yazmaz");

  // ── Kendi verisi olan hesap (panel sahibi) başka çalışma alanının davetine bağlanmaz; sahip erişimi korunur ───────────
  assert.equal((await act(stranger,{action:"invite",email:"panel-owner@example.test",permissions:{urunler:"write"}})).status,200);
  r=await call(owner,"direct-sales");
  assert.deepEqual([r.status,r.result.panel.products.map(p=>p.id)],[200,[card]],"sahip kendi kartını görmeye devam eder");
  assert.equal((await one("SELECT user_id FROM workspace_members WHERE owner='yabanci'")).user_id,null);
  for(const route of ["management","expenses","payout-terms","purchases","members","fulfillment","commissions","profits"])await allow(owner,route,undefined,"sahip "+route);

  console.log("PASS üyelik ve yetkiler: davet (normalize, tekrar, kendini ekleme), yanlış e-posta/farklı hesap, ilk girişte bağlama (eşzamanlı tek), "+
    "Envanter Yaz + Siparişler Görüntüle (stok girişi sahibin alanına; satış/iptal/fatura/yönetim/bağlantı/üye/PDF reddi), salt okunur (kayıt/yükleme/uygulama reddi, önizleme açık), "+
    "ilk sayfa menüsü ve gömülü veri, eski revizyon 409, kapatma (açık oturumun okuma/yazması reddi) ve yeniden açma, olay kaydı, sahip korunur");
} finally {
  await mf.dispose();
}
