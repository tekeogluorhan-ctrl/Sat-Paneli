import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

const root=resolve("dist/server");
const paths=(await readdir(root,{recursive:true})).filter(p=>p.endsWith(".js")&&p!=="index.js"&&!p.startsWith("."));
const mf = new Miniflare({
  modules:["index.js",...paths].map(file=>({type:"ESModule",path:resolve(root,file)})),
  modulesRoot:root,
  compatibilityDate: "2026-05-15",
  compatibilityFlags: ["nodejs_compat"],
  d1Databases: ["DB"],
  cf: false,
});
try {
  const db = await mf.getD1Database("DB");
  for (const name of (await readdir("drizzle")).filter(name => name.endsWith(".sql")).sort()) {
    const commands = (await readFile("drizzle/" + name,"utf8")).split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean);
    await db.batch(commands.map(sql=>db.prepare(sql)));
  }
  const origin="http://localhost:43899";
  const api=async (user, payload, requestOrigin=origin, route="profits") => {
    const headers = user ? {"oai-authenticated-user-id":user,"oai-authenticated-user-email":user+"@example.test"} : {};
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
  assert.equal((await report("alpha",lineFreight)).result.entry.amount,0);
  assert.equal((await report("alpha",{...lineFreight,key:"nonexistent"})).status,422);
  assert.deepEqual((await report("beta")).result,{entries:[]});
  assert.equal((await report("alpha")).result.entries.length,2);
  console.log("PASS Worker and D1 API checks for scenario calculations and management report records");
} finally {
  await mf.dispose();
}
