import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { profitCommand } from "@/lib/commerce/panel-commands";
import { getDb } from "@/db";
import { channels, productAnalyses as table } from "@/db/schema";
import { authorize } from "@/app/access";
import { needs, permits } from "@/lib/commerce/access";

export const dynamic = "force-dynamic";
const mutation=profitCommand;
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const unauth=()=>json({error:"Analizlerinizi kaydetmek için hesabınızla oturum açın."},401);
const stale=()=>json({error:"Bu analiz başka bir oturumda değişti. Güncel kaydı yeniden açın."},409);
const duplicate=()=>json({error:"Bu ürün kodu, mağaza ve para birimi için bir analiz zaten var. Rapordaki mevcut kaydı düzenleyin."},409);
function publicRecord(row: typeof table.$inferSelect) {
  const {owner,...record}=row;
  return {...record,account:record.account||undefined};
}
export async function GET() {
  const auth=await authorize(needs.profits.read);
  if(auth.kind==="anon")return unauth();
  if(auth.kind==="denied")return auth.response;
  // #127: ham kayıtlar yalnız maliyet gösteren yetkiyle; yalnız Piyasa yetkisinde D1'den okunmaz bile.
  if(!permits(auth.access,needs.profits.records))return json({records:[],restricted:true});
  try {
    const rows=await getDb().select().from(table).where(eq(table.owner,auth.access.owner)).orderBy(table.sku,table.channel);
    return json({records:rows.map(publicRecord)});
  } catch { return json({error:"Kârlılık kayıtları yüklenemedi."},503); }
}
export async function POST(request: Request) {
  const auth=await authorize(needs.profits.save);
  if(auth.kind==="anon")return unauth();
  if(auth.kind==="denied")return auth.response;
  if (request.headers.get("origin")!==new URL(request.url).origin) return json({error:"İstek kaynağı doğrulanamadı."},403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error:"İstek biçimi geçersiz."},415);
  if (Number(request.headers.get("content-length"))>8192) return json({error:"Form çok büyük."},413);
  let m:z.infer<typeof mutation>;
  try {
    const raw=await request.text();
    if(raw.length>8192) return json({error:"Form çok büyük."},413);
    m=mutation.parse(JSON.parse(raw));
  } catch { return json({error:"Ürün, tutar, oran veya adet geçersiz. Girdiğiniz değerleri kontrol edin."},400); }
  try {
    const db=getDb(), owner=auth.access.owner;
    const identity=and(eq(table.owner,owner),eq(table.id,m.id));
    if(m.action==="remove") {
      const deleted=await db.delete(table).where(and(identity,eq(table.revision,m.revision))).returning({id:table.id}).get();
      if(!deleted&&await db.select({id:table.id}).from(table).where(identity).get()) return stale();
      return json({removed:m.id});
    }
    const revision=crypto.randomUUID(), fields={...m.entry,account:m.entry.account??""};
    if(fields.account) {
      const connection=fields.channel==="manual"?null:await db.select({label:channels.label}).from(channels)
        .where(and(eq(channels.owner,owner),eq(channels.channel,fields.channel),eq(channels.label,fields.account))).get();
      if(!connection) {
        const previous=await db.select({account:table.account,channel:table.channel}).from(table).where(identity).get();
        if(!m.revision||previous?.account!==fields.account||previous.channel!==fields.channel)
          return json({error:"Analiz için seçilen mağaza bulunamadı."},422);
      }
    }
    const saved=m.revision
      ? await db.update(table).set({...fields,revision}).where(and(identity,eq(table.revision,m.revision))).returning().get()
      : await db.insert(table).values({...fields,owner,id:m.id,revision}).onConflictDoNothing().returning().get();
    if(saved) return json({record:publicRecord(saved)});
    const existing=await db.select().from(table).where(identity).get();
    if(existing&&Object.entries(fields).every(([key,value])=>existing[key as keyof typeof fields]===value)) return json({record:publicRecord(existing)});
    return !m.revision&&!existing?duplicate():stale();
  } catch(e) {
    const message=e instanceof Error ? e.message+" "+String(e.cause??"") : "";
    if(/UNIQUE constraint/i.test(message)) return duplicate();
    return json({error:"Kayıt işlemi tamamlanamadı. Raporu yenileyip tekrar deneyin."},503);
  }
}
