// #127 Kullanıcılar ve yetkiler: Worker + yerel D1 + yerel R2. Sahip, bekleyen davet, yanlış e-posta, yazma yetkili üye,
// salt okunur üye, erişimi kapatılmış üye ve farklı hesap. İzin matrisi komut düzeyinde (okuma, kayıt, yükleme, iptal, sahibe
// ayrılmış işlemler), ilk sayfa yanıtı (menü ve gömülü veri), doğru çalışma alanına yazım, eşzamanlı ilk giriş, eski revizyon ve
// kapatma sonrası açık oturumdan gelen istek. Önce `npm run build`. Kişisel veri ve gerçek anahtar yok.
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
    "purchase_lines","supplier_product_matches","purchase_file_cleanup","product_fields","product_options","product_models","product_skus","workspace_member_events"]);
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
