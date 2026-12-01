import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

const root=resolve("dist/server");
const paths=(await readdir(root,{recursive:true})).filter(p=>p.endsWith(".js")&&p!=="index.js"&&!p.startsWith("."));
const panelOwnerEmail="panel-owner@example.test";
const mf = new Miniflare({
  modules:["index.js",...paths].map(file=>({type:"ESModule",path:resolve(root,file)})),
  modulesRoot:root,
  compatibilityDate: "2026-05-15",
  compatibilityFlags: ["nodejs_compat"],
  bindings: {PANEL_OWNER_EMAIL:panelOwnerEmail,PANEL_OWNER_ACCOUNT_ID:"qa-panel-owner"},
  d1Databases: ["DB"],
  cf: false,
});
try {
  const db = await mf.getD1Database("DB");
  const legacyStoreRevision=crypto.randomUUID(),legacyAnalysisId=crypto.randomUUID();
  for (const name of (await readdir("drizzle")).filter(name => name.endsWith(".sql")).sort()) {
    if(name.startsWith("0004_")){
      await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)")
        .bind("legacy","shopify","example.myshopify.com","opaque-fixture",JSON.stringify({orders:[],products:[],partial:false}),1,legacyStoreRevision).run();
      await db.prepare("INSERT INTO product_analyses (owner,id,revision,sku,name,channel,currency,sale_minor,purchase_minor,shipping_minor,extra_minor,commission_bp,units) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind("legacy",legacyAnalysisId,crypto.randomUUID(),"X","Ürün","shopify","TRY",1000,100,0,0,0,2).run();
    }
    const commands = (await readFile("drizzle/" + name,"utf8")).split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean);
    await db.batch(commands.map(sql=>db.prepare(sql)));
  }
  const origin="http://localhost:43899";
  const api=async (user, payload, requestOrigin=origin, route="profits") => {
    const headers = typeof user==="string"
      ? {"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"}
      : {...user};
    if (payload) Object.assign(headers, {Origin:requestOrigin,"Content-Type":"application/json"});
    const res = await mf.dispatchFetch(origin+"/api/"+route,{method:payload?"POST":"GET",headers,body:payload&&JSON.stringify(payload)});
    const result = await res.json();
    return {status:res.status,result};
  };
  assert.equal((await api(null)).status,401);
  assert.deepEqual((await api("alpha")).result,{records:[]});
  const id=crypto.randomUUID();
  const entry={sku:"QA",name:"QA",channel:"manual",currency:"TRY",sale:100000,purchase:60000,shipping:6000,extra:4000,commissionBp:1000,units:10};
  const create={action:"save",id,revision:null,entry};
  assert.equal((await api("alpha",create,"http://wrong.example")).status,403);
  assert.equal((await api("alpha",{...create,entry:{...entry,units:-1}})).status,400);
  const saved=await api("alpha",create);
  assert.equal(saved.status,200,JSON.stringify(saved.result));
  const first=saved.result.record;
  assert.equal(first.id,id);
  assert.equal(first.owner,undefined);
  assert.equal((await api("alpha",create)).result.record.revision,first.revision);
  assert.equal((await api("alpha",{...create,id:crypto.randomUUID()})).status,409);
  const update={...create,revision:first.revision,entry:{...entry,units:12}};
  const changed=await api("alpha",update);
  assert.equal(changed.result.record.units,12);
  assert.equal((await api("alpha",{...update,entry:{...entry,units:99}})).status,409);
  assert.equal((await api("beta",update)).status,409);
  assert.deepEqual((await api("beta")).result,{records:[]});
  assert.equal((await api("alpha")).result.records[0].units,12);
  const removed=await api("alpha",{action:"remove",id,revision:changed.result.record.revision});
  assert.equal(removed.result.removed,id);
  assert.deepEqual((await api("alpha")).result,{records:[]});
  const catalog={...entry,channel:"trendyol",currency:"EUR",sku:"CAT-1",sale:34900};
  const catalogReply=await api("alpha",{...create,id:crypto.randomUUID(),entry:catalog});
  assert.equal(catalogReply.status,200);
  assert.equal((await api("alpha")).result.records[0].sale,34900);

  const report=(user,payload,requestOrigin)=>api(user,payload,requestOrigin,"management");
  const at=Date.parse("2026-11-25T11:00:00+03:00");
  const snapshot={partial:false,products:[{sku:"EV-207",currency:"TRY"}],orders:[{id:"pkg-1042",currency:"TRY",lines:[{id:"line-1"}]}]};
  await db.prepare("INSERT INTO channels (owner, channel, label, secret, snapshot, synced_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind("alpha","trendyol","1234","unused-in-this-test",JSON.stringify(snapshot),at,crypto.randomUUID()).run();
  const cost={action:"save",kind:"cost",account:"1234",channel:"trendyol",currency:"TRY",key:"EV-207",effective:Date.parse("2026-11-24T00:00:00+03:00"),amount:18000};
  assert.equal((await report(null)).status,401);
  assert.deepEqual((await report("alpha")).result,{entries:[]});
  assert.equal((await report("beta",cost)).status,404);
  assert.equal((await report("alpha",cost,"http://wrong.example")).status,403);
  assert.equal((await report("alpha",{...cost,effective:at})).status,422);
  const dated=await report("alpha",cost);
  assert.equal(dated.status,200,JSON.stringify(dated.result));
  assert.equal(dated.result.entry.owner,undefined);
  assert.equal((await report("alpha",cost)).status,409);
  const updatedCost={...cost,revision:dated.result.entry.revision,amount:19000};
  assert.equal((await report("alpha",updatedCost)).status,200);
  assert.equal((await report("alpha",updatedCost)).status,409);
  const lineFreight={...cost,kind:"freight-line",key:JSON.stringify(["pkg-1042","line-1"]),effective:0,amount:0};
  const oldLineFreight=(await report("alpha",lineFreight)).result.entry;
  assert.equal(oldLineFreight.amount,0);
  assert.equal((await report("alpha",{...lineFreight,key:"nonexistent"})).status,422);
  assert.deepEqual((await report("beta")).result,{entries:[]});
  assert.equal((await report("alpha")).result.entries.length,2);
  const commissions=(user,payload,requestOrigin)=>api(user,payload,requestOrigin,"commissions");
  const baseRule={action:"save",channel:"trendyol",account:"1234",categoryId:"cat",categoryName:"Mutfak",currency:"TRY",
    from:Date.parse("2026-11-20T00:00:00+03:00"),until:null,minimum:100000,maximum:null,basis:"net",rateBp:1200,includedVatBp:0,note:""};
  assert.equal((await commissions(null)).status,401);
  assert.equal((await commissions("alpha",baseRule,"http://wrong.example")).status,403);
  assert.equal((await commissions("beta",baseRule)).status,404);
  const concurrent=await Promise.all([commissions("alpha",baseRule),commissions("alpha",baseRule)]);
  assert.deepEqual(concurrent.map(c=>c.status).sort(),[201,409],JSON.stringify(concurrent));
  assert.equal((await commissions("alpha",{...baseRule,minimum:0,maximum:100000,rateBp:1500})).status,201);
  assert.equal((await commissions("alpha",{...baseRule,minimum:0,maximum:50000,basis:"gross"})).status,409);
  assert.equal((await commissions("alpha",{...baseRule,currency:"EUR",rateBp:0})).status,201);
  const settings=(await commissions("alpha")).result;
  assert.equal(settings.rules.length,3);
  assert.equal(settings.rules[0].owner,undefined);
  assert.deepEqual((await commissions("beta")).result,{rules:[],mappings:[]});
  const commissionProduct={id:"p-1",sku:"EV-207",name:"QA kupa",currency:"TRY",channel:"trendyol",price:1000,quantity:1};
  const commissionLine={id:"line-1",sku:"EV-207",name:"QA kupa",variant:"p-1",ordered:1,units:1,sales:100000,shippedValue:100000};
  const commissionOrder={id:"pkg-1042",number:"QA",at,currency:"TRY",channel:"trendyol",status:"delivered",lines:[commissionLine]};
  const setOrder=order=>db.prepare("UPDATE channels SET snapshot=? WHERE owner=?")
    .bind(JSON.stringify({orders:[order],products:[commissionProduct],partial:false}),"alpha").run();
  await setOrder(commissionOrder);
  const runReport=async()=>{
    const reply=await commissions("alpha",{action:"report"});
    assert.equal(reply.status,200,JSON.stringify(reply.result));
    assert.equal(reply.result.results.length,1);
    return reply.result.results[0];
  };
  assert.equal((await runReport()).amount,null);
  assert.equal((await commissions("alpha",{action:"map",channel:"trendyol",account:"1234",productId:"p-1",categoryId:"cat",categoryName:"Mutfak"})).status,200);
  const match=await runReport();
  assert.equal(match.source,"rule");
  assert.equal(match.amount,12000);
  assert.equal((await runReport()).rule.id,match.rule.id);
  const cutoff=Date.parse("2026-11-25T00:00:00+03:00");
  const close={action:"close",id:match.rule.id,revision:match.rule.revision,until:cutoff};
  assert.equal((await commissions("beta",close)).status,409);
  assert.equal((await commissions("alpha",close)).status,200);
  assert.equal((await commissions("alpha",close)).status,409);
  assert.equal((await commissions("alpha",{...baseRule,from:cutoff,rateBp:800})).status,201);
  assert.equal((await runReport()).amount,12000);
  const verify={action:"verify",key:match.key,snapshot:match.snapshot,revision:null,amount:10000,reference:"QA-01"};
  assert.equal((await commissions("beta",verify)).status,404);
  assert.equal((await commissions("alpha",verify)).status,200);
  assert.equal((await commissions("alpha",verify)).status,409);
  const verified=await runReport();
  assert.equal(verified.amount,10000);
  assert.equal(verified.source,"verified");
  const netRequest={action:"order-profits"};
  const netKey=JSON.stringify(["trendyol","1234","TRY","pkg-1042"]);
  assert.equal((await report(null,netRequest)).status,401);
  assert.equal((await report("alpha",netRequest,"http://wrong.example")).status,403);
  assert.deepEqual((await report("beta",netRequest)).result.profits,{});
  const net=(await report("alpha",netRequest)).result;
  assert.deepEqual(net.profits[netKey],{amount:71000,source:"net"});
  assert.equal(typeof net.revisions[JSON.stringify(["trendyol","1234"])],"string");
  const chargedFreight=await report("alpha",{...lineFreight,revision:oldLineFreight.revision,amount:5500});
  assert.equal(chargedFreight.status,200);
  await setOrder({...commissionOrder,status:"cancelled"});
  assert.deepEqual((await report("alpha",netRequest)).result.profits[netKey],{amount:0,source:"cancelled"});
  await setOrder({...commissionOrder,status:"returned",lines:[{...commissionLine,units:0,sales:0}]});
  const returned=await runReport();
  assert.equal(returned.amount,null);
  assert.deepEqual((await report("alpha",netRequest)).result.profits[netKey],{amount:-5500,source:"returned"});
  assert.equal(returned.rule.id,match.rule.id);
  assert.equal((await commissions("alpha",{...verify,revision:verified.revision})).status,409);
  assert.equal((await commissions("alpha",{...verify,revision:verified.revision,snapshot:returned.snapshot,amount:0})).status,200);
  assert.equal((await runReport()).amount,0);
  assert.equal((await db.prepare("SELECT count(*) AS count FROM commission_facts WHERE owner=?").bind("alpha").first()).count,1);
  const links=(user,payload)=>api(user,payload,origin,"channels");
  const previous=(await links("legacy")).result.channels[0];
  assert.equal(previous.revision,legacyStoreRevision);
  assert.equal(previous.label,"example.myshopify.com");
  assert.equal(previous.secret,undefined);
  const legacyAnalysis=(await api("legacy")).result.records[0];
  assert.equal(legacyAnalysis.id,legacyAnalysisId);
  assert.equal(legacyAnalysis.account,undefined);
  assert.equal(legacyAnalysis.purchase,100);

  const otherRevision=crypto.randomUUID();
  await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)")
    .bind("alpha","trendyol","5678","opaque-fixture",JSON.stringify({orders:[commissionOrder],products:[commissionProduct],partial:false}),at,otherRevision).run();
  const stores=(await links("alpha")).result.channels;
  assert.deepEqual(stores.map(c=>[c.label,c.orders[0].account,c.products[0].account]),[["1234","1234","1234"],["5678","5678","5678"]]);
  assert.deepEqual((await links("beta")).result.channels,[]);
  const otherCost={...cost,account:"5678",amount:22000};
  assert.equal((await report("alpha",otherCost)).status,200);
  assert.equal((await commissions("alpha",{...baseRule,account:"5678"})).status,201);

  for(const account of ["1234","5678"]){
    const reply=await api("alpha",{...create,id:crypto.randomUUID(),entry:{...catalog,sku:"EV-207",account,currency:"TRY"}});
    assert.equal(reply.status,200,JSON.stringify(reply.result));
    assert.equal(reply.result.record.account,account);
  }
  const unauthorized=await api("beta",{...create,id:crypto.randomUUID(),entry:{...catalog,account:"5678"}});
  assert.equal(unauthorized.status,422);
  const unlink={action:"disconnect",channel:"trendyol",account:"5678",revision:otherRevision};
  assert.equal((await links("beta",unlink)).status,409);
  assert.equal((await links("alpha",{...unlink,account:"1234"})).status,409);
  const disconnected=await links("alpha",unlink);
  assert.equal(disconnected.status,200);
  assert.deepEqual(disconnected.result.channels.map(c=>c.label),["1234"]);
  const direct=(user,payload,requestOrigin)=>api(user,payload,requestOrigin,"direct-sales");
  const date=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
  const physical={channel:"manual",account:"İşletme stoğu"};
  const add={action:"add-product",id:crypto.randomUUID(),sku:"EL-1",name:"Elden satış ürünü",barcode:"123456",quantity:7,price:12000,unitCost:5000};
  const ownerEmailOnly={"oai-authenticated-user-email":panelOwnerEmail.toUpperCase()};
  const ownerWithSiteId={...ownerEmailOnly,"oai-authenticated-user-id":"qa-site-subject"};
  assert.equal((await direct({"oai-authenticated-user-email":"other@example.test"},add)).status,401);
  assert.equal((await direct(ownerEmailOnly,add)).status,200);
  assert.equal((await direct(ownerWithSiteId)).result.panel.products[0].id,add.id);
  assert.deepEqual((await direct("beta")).result.panel.products,[]);

  const addSecond={...add,id:crypto.randomUUID(),sku:"EL-2",name:"İkinci ürün",quantity:1};
  const line={productId:add.id,units:2,price:12000,vatBp:2000,unitCost:5000};
  const sale={action:"sell",id:crypto.randomUUID(),source:physical,currency:"TRY",date,lines:[line]};
  assert.equal((await direct(null,sale)).status,401);
  assert.equal((await direct("alpha",sale,"http://wrong.example")).status,403);
  assert.equal((await direct("alpha",add)).status,200);
  assert.equal((await direct("alpha",addSecond)).status,200);
  assert.equal((await direct("alpha",{...add,id:crypto.randomUUID()})).status,409);
  assert.equal((await direct("beta",sale)).status,422);
  assert.equal((await direct("alpha",{...sale,lines:[line,line]})).status,400);
  assert.equal((await direct("alpha",{...sale,lines:[line,{...line,productId:addSecond.id}]})).status,409);
  assert.equal((await direct("alpha")).result.panel.products.find(p=>p.id===add.id).quantity,7);
  assert.equal((await direct("alpha")).result.panel.orders.length,0);
  const firstSale=await direct("alpha",sale);
  assert.equal(firstSale.status,200,JSON.stringify(firstSale.result));
  assert.equal(firstSale.result.saleId,sale.id);
  const directOrder=firstSale.result.panel.orders[0];
  assert.equal(directOrder.channel,"manual");
  assert.deepEqual(directOrder.stockSource,physical);
  assert.equal(directOrder.amount,240);
  assert.equal(directOrder.lines[0].sales,20000);
  assert.equal(directOrder.lines[0].unitCost,5000);
  assert.equal((await direct("alpha",sale)).result.panel.orders.length,1);
  assert.equal((await direct("alpha",{...sale,lines:[{...line,units:3}]})).status,409);
  const sales=await Promise.all(Array.from({length:2},()=>direct("alpha",{...sale,id:crypto.randomUUID(),lines:[{...line,units:3}]})));
  assert.deepEqual(sales.map(result=>result.status).sort(),[200,409],JSON.stringify(sales));
  assert.equal((await direct("alpha",{...sale,id:crypto.randomUUID(),lines:[{...line,units:3}]})).status,409);
  const local=(await direct("alpha")).result.panel.products.find(p=>p.id===add.id);
  assert.equal(local.quantity,2);
  const replenish={action:"add-stock",id:add.id,revision:local.revision,units:2};
  assert.equal((await direct("alpha",replenish)).status,200);
  assert.equal((await direct("alpha",replenish)).status,409);
  assert.equal((await direct("alpha")).result.panel.products.find(p=>p.id===add.id).quantity,4);
  const multi={...sale,id:crypto.randomUUID(),lines:[line,{...line,productId:addSecond.id,units:1,price:3000,vatBp:null}]};
  assert.equal((await direct("alpha",multi)).result.panel.orders.find(o=>o.id===multi.id).amount,270);
  const fromStore={...sale,id:crypto.randomUUID(),source:{channel:"trendyol",account:"1234"},
    lines:[{...line,productId:commissionProduct.id,units:1}]};
  assert.equal((await direct("beta",fromStore)).status,404);
  assert.equal((await direct("alpha",fromStore)).status,200);
  assert.equal((await direct("alpha",{...fromStore,id:crypto.randomUUID()})).status,409);
  await db.prepare("UPDATE channels SET snapshot=?, revision=? WHERE owner=? AND channel=? AND label=?")
    .bind(JSON.stringify({orders:[],products:[{...commissionProduct,quantity:3}],partial:false}),crypto.randomUUID(),"alpha","trendyol","1234").run();
  const afterSync=(await direct("alpha")).result.panel;
  assert.equal(afterSync.deductions[JSON.stringify(["trendyol","1234",commissionProduct.id])],1);
  assert.equal((await direct("alpha",{...fromStore,id:crypto.randomUUID(),lines:[{...fromStore.lines[0],units:3}]})).status,409);
  assert.equal((await direct("alpha",{...fromStore,id:crypto.randomUUID(),lines:[{...fromStore.lines[0],units:2}]})).status,200);
  assert.deepEqual((await direct("beta")).result.panel,{products:[],orders:[],deductions:{}});
  console.log("PASS Worker and D1 API checks for existing features, direct sales, stock isolation, refresh, concurrency and retries");
} finally {
  await mf.dispose();
}
