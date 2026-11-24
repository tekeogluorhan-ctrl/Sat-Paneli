import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { channels } from "@/db/schema";
import { type Channel, type Connected, type Snapshot } from "./model";
import { loadChannel, PanelError, validateCredentials } from "./providers";
import { seal, unseal } from "./vault";

const owned = (owner: string, channel: Channel) => and(eq(channels.owner, owner),eq(channels.channel, channel));
const changed = () => new PanelError("Bu bağlantı başka bir işlemde değişti. Paneli yenileyip tekrar deneyin.",409);
export async function listChannels(owner: string): Promise<Connected[]> {
  const rows = await getDb().select({
    channel:channels.channel,label:channels.label,syncedAt:channels.syncedAt,revision:channels.revision,error:channels.error,snapshot:channels.snapshot,
  }).from(channels).where(eq(channels.owner, owner));
  return rows.map(({snapshot,channel,...rest}) => ({ ...rest,channel:channel as Channel,...JSON.parse(snapshot) as Snapshot }));
}
export async function connect(owner: string, channel: Channel, values: unknown) {
  const db=getDb();
  const c = validateCredentials(channel, values);
  const exists = await db.select({revision:channels.revision}).from(channels).where(owned(owner,channel)).get();
  if (exists) throw new PanelError("Bu kanal zaten bağlı. Güncel kayıtları almak için verileri yenileyin.",409);
  const secret = await seal(c,env.CHANNEL_VAULT_KEY,owner,channel);
  const snapshot = await loadChannel(channel,c);
  const revision = crypto.randomUUID();
  const result = await db.insert(channels).values({owner,channel,label:c.account,secret,snapshot:JSON.stringify(snapshot),
    revision,syncedAt:Date.now()}).onConflictDoNothing().returning({revision:channels.revision}).get();
  if (!result) throw changed();
}
export async function updateChannel(owner: string, channel: Channel, revision: string, remove: boolean) {
  const db=getDb(), condition=and(owned(owner,channel),eq(channels.revision,revision));
  if (remove) {
    const result = await db.delete(channels).where(condition).returning({id:channels.revision}).get();
    if (!result) throw changed();
    return;
  }
  const row = await db.select({secret:channels.secret}).from(channels).where(condition).get();
  if (!row) throw changed();
  let snapshot: Snapshot;
  try { snapshot = await loadChannel(channel,await unseal(row.secret,env.CHANNEL_VAULT_KEY,owner,channel)); }
  catch (err) {
    const message = err instanceof PanelError ? err.message : "Aktarım tamamlanamadı.";
    await db.update(channels).set({error:message}).where(condition);
    throw err;
  }
  const result = await db.update(channels).set({snapshot:JSON.stringify(snapshot),revision:crypto.randomUUID(),error:null,syncedAt:Date.now()})
    .where(condition).returning({id:channels.revision}).get();
  if (!result) throw changed();
}
