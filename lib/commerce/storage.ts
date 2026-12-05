import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { channels } from "@/db/schema";
import { type Channel, type Connected, type Snapshot } from "./model";
import { loadChannel, PanelError, validateCredentials } from "./providers";
import { bookShopSales } from "./physical-stock";
import { seal, unseal } from "./vault";
import { archiveOrders, forgetOrders } from "./history-store";

const owned = (owner: string, channel: Channel, label?: string) =>
  and(eq(channels.owner,owner),eq(channels.channel,channel),label===undefined?undefined:eq(channels.label,label));
const changed = () => new PanelError("Bu bağlantı başka bir işlemde değişti. Paneli yenileyip tekrar deneyin.",409);

async function channelCredentials(owner:string, channel:Channel, shop:{secret:string;label:string}) {
  const credentials=await unseal(shop.secret,env.CHANNEL_VAULT_KEY,owner,channel);
  if(credentials.account!==shop.label)throw new PanelError("Mağaza kimliği doğrulanamadı.",422);
  return validateCredentials(channel,credentials);
}

export async function stockWriteCredentials(owner:string, channel:Channel, account:string, revision:string) {
  const row=await getDb().select({secret:channels.secret,label:channels.label}).from(channels)
    .where(and(owned(owner,channel,account),eq(channels.revision,revision))).get();
  if(!row)throw changed();
  return channelCredentials(owner,channel,row);
}
/** Siparişi yalnızca oturumdaki kullanıcının bu kanal ve mağazasına ait son aktarımda arar. */
export async function readStoreOrder(owner:string, channel:Channel, account:string, id:string) {
  const row=await getDb().select({secret:channels.secret,label:channels.label,snapshot:channels.snapshot}).from(channels)
    .where(owned(owner,channel,account)).get();
  const order=row?(JSON.parse(row.snapshot) as Snapshot).orders.find(o=>o.id===id):undefined;
  if(!row||!order)throw new PanelError("Sipariş bu mağazada bulunamadı.",404);
  return {order:{...order,account:row.label},credentials:await channelCredentials(owner,channel,row)};
}
export async function listChannels(owner: string): Promise<Connected[]> {
  const rows = await getDb().select({
    channel:channels.channel,label:channels.label,syncedAt:channels.syncedAt,revision:channels.revision,error:channels.error,snapshot:channels.snapshot,
  }).from(channels).where(eq(channels.owner, owner)).orderBy(channels.channel,channels.label);
  return rows.map(({snapshot,channel,...rest}) => {
    const data=JSON.parse(snapshot) as Snapshot;
    return {...data,...rest,channel:channel as Channel,
      orders:data.orders.map(o=>({...o,account:rest.label})),
      products:data.products.map(p=>({...p,account:rest.label}))};
  });
}
export async function connect(owner: string, channel: Channel, values: unknown) {
  const db=getDb();
  const c = validateCredentials(channel, values);
  const exists = await db.select({revision:channels.revision}).from(channels).where(owned(owner,channel,c.account)).get();
  if (exists) throw new PanelError("Bu mağaza zaten bağlı. Güncel kayıtları almak için verileri yenileyin.",409);
  const secret = await seal(c,env.CHANNEL_VAULT_KEY,owner,channel);
  const snapshot = await loadChannel(channel,c);
  const revision = crypto.randomUUID(), syncedAt = Date.now();
  const [saved] = await db.batch([
    db.insert(channels).values({owner,channel,label:c.account,secret,snapshot:JSON.stringify(snapshot),
      revision,syncedAt}).onConflictDoNothing().returning({revision:channels.revision}),
    bookShopSales(db,owner,channel,c.account,revision,snapshot),
    ...archiveOrders(db,owner,channel,c.account,revision,snapshot,syncedAt),
  ]);
  if (!saved.length) throw changed();
}
export async function updateChannel(owner: string, channel: Channel, revision: string, remove: boolean, account?: string) {
  const db=getDb(), condition=and(owned(owner,channel,account),eq(channels.revision,revision));
  if (remove) {
    const [result] = await db.batch([
      db.delete(channels).where(condition).returning({id:channels.revision}),
      ...forgetOrders(db,owner,channel),
    ]);
    if (!result.length) throw changed();
    return;
  }
  const row = await db.select({secret:channels.secret,label:channels.label}).from(channels).where(condition).get();
  if (!row) throw changed();
  let snapshot: Snapshot;
  try {
    const credentials=await channelCredentials(owner,channel,row);
    snapshot=await loadChannel(channel,credentials);
  }
  catch (err) {
    const message = err instanceof PanelError ? err.message : "Aktarım tamamlanamadı.";
    await db.update(channels).set({error:message}).where(condition);
    throw err;
  }
  const nextRevision=crypto.randomUUID(), syncedAt=Date.now();
  const [saved] = await db.batch([
    db.update(channels).set({snapshot:JSON.stringify(snapshot),revision:nextRevision,error:null,syncedAt})
      .where(condition).returning({id:channels.revision}),
    bookShopSales(db,owner,channel,row.label,nextRevision,snapshot),
    ...archiveOrders(db,owner,channel,row.label,nextRevision,snapshot,syncedAt),
  ]);
  if (!saved.length) throw changed();
  return nextRevision;
}
