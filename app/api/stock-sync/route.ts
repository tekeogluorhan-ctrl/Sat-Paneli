import { env } from "cloudflare:workers";
import { timingSafeEqual } from "node:crypto";
import { authorize } from "@/app/access";
import { needs, type Need } from "@/lib/commerce/access";
import { readStockSync, runStockSync } from "@/lib/commerce/stock-sync";

export const dynamic="force-dynamic";
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{
  "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
}});

function jobOwner(request:Request) {
  const received=request.headers.get("x-panel-stock-job-token");
  const token=env.PANEL_STOCK_JOB_TOKEN;
  if(!received||!token)return null;
  const actual=Buffer.from(received),expected=Buffer.from(token);
  return actual.length===expected.length&&timingSafeEqual(actual,expected)?env.PANEL_OWNER_ACCOUNT_ID?.trim():null;
}

/** Zamanlanmış iş (sahibin otomasyonu, belirteçle) ya da oturumdaki erişim (#127: üye sahibin çalışma alanında, yetkiyle). */
async function ownerFor(need:Need):Promise<string|Response|null>{
  const auth=await authorize(need);
  if(auth.kind==="anon")return null;
  return auth.kind==="denied"?auth.response:auth.access.owner;
}

export async function GET(request:Request) {
  const owner=jobOwner(request)??await ownerFor(needs.stockSync.read);
  if(owner instanceof Response)return owner;
  if(!owner)return json({error:"Stok eşitlemesini görmek için oturum açın."},401);
  try{return json(await readStockSync(owner));}
  catch{return json({error:"Stok eşitleme durumu yüklenemedi."},503);}
}

export async function POST(request:Request) {
  const scheduled=jobOwner(request);
  const owner=scheduled??await ownerFor(needs.stockSync.run);
  if(owner instanceof Response)return owner;
  if(!owner)return json({error:"Stokları eşitlemek için oturum açın."},401);
  if(!scheduled&&request.headers.get("origin")!==new URL(request.url).origin)return json({error:"İstek kaynağı doğrulanamadı."},403);
  try{return json(await runStockSync(owner));}
  catch{return json({error:"Stok eşitlemesi tamamlanamadı. Biraz sonra yeniden deneyin."},503);}
}
