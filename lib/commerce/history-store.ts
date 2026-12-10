// Kalıcı sipariş geçmişi (#52). Yazma, mağaza aktarımının D1 batch'inde yapılır: aynı batch'teki `channels` satırı yeni
// revizyonu taşımıyorsa (eşzamanlı değişiklik) hiçbir geçmiş satırı yazılmaz. Okuma yalnızca oturumdaki kullanıcıya aittir.
import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { getDb } from "@/db";
import { orderHistory, orderHistoryWindows } from "@/db/schema";
import { type Channel, type Connected, type Order, since } from "./model";
import type { Shipment } from "./management";

type Db = ReturnType<typeof getDb>;
/** Bir ifadeye bağlanan JSON dizisindeki paket sayısı (D1 bağlama ve ifade boyutu sınırları için). */
export const archiveChunk = 100;
/** Bir geçmiş okumasında dönen en çok paket; fazlası `partial`. */
export const historyLimit = 5000;
/** Bir geçmiş okumasının en uzun aralığı (gün). */
export const historyMaxDays = 400;
export type HistoryWindow = {channel: Channel; account: string; syncedAt: number; from: number; partial: boolean};

/**
 * Aktarımın sipariş kapsamı eksik mi (#52 inceleme 7580734923)? Genel `partial` veya sipariş bayrağı `stockOrdersPartial`
 * (ör. n11'de tarihi olmayan paket atlandı) kapsamı kısmi yapar. Bayrağı olmayan eski anlık görüntülerde yalnız `partial`.
 * Arşiv penceresi ve son aktarım penceresi bu tek kuralı kullanır.
 */
export const ordersPartial = (s: {partial: boolean; stockOrdersPartial?: boolean}) => s.partial || s.stockOrdersPartial === true;

const current = (owner: string, channel: Channel, account: string, revision: string) => sql`EXISTS (
  SELECT 1 FROM channels WHERE owner=${owner} AND channel=${channel} AND label=${account} AND revision=${revision})`;

/**
 * Son aktarımdaki paketleri geçmişe yazar (upsert) ve aktarım penceresini kaydeder. Batch'e eklenecek ifadeleri döner.
 * Yeni aktarım aynı paketin önceki kaydının yerine geçer; aktarımda olmayan eski paket son bilinen hâliyle kalır.
 */
export function archiveOrders(db: Db, owner: string, channel: Channel, account: string, revision: string,
  snapshot: {orders: Order[]; partial: boolean; stockOrdersPartial?: boolean}, syncedAt: number) {
  const orders = snapshot.orders.map(order => { const copy = {...order}; delete copy.account; return copy; });
  const statements = [];
  // `db.insert(...).select(sql)` D1 batch'ine eklenebilir (ham `db.run` eklenemez). Sütun sırası tablo tanımıyla aynıdır.
  for (let i = 0; i < orders.length; i += archiveChunk) {
    statements.push(db.insert(orderHistory).select(sql`
      SELECT ${owner},${channel},${account},json_extract(value,'$.id'),json_extract(value,'$.currency'),
             json_extract(value,'$.at'),json_extract(value,'$.status'),value,${syncedAt}
      FROM json_each(${JSON.stringify(orders.slice(i, i + archiveChunk))})
      WHERE ${current(owner, channel, account, revision)}`).onConflictDoUpdate({
      target: [orderHistory.owner, orderHistory.channel, orderHistory.account, orderHistory.orderId],
      set: {currency: sql`excluded.currency`, at: sql`excluded.ordered_at`, status: sql`excluded.status`,
        payload: sql`excluded.payload`, seenAt: sql`excluded.seen_at`},
    }));
  }
  statements.push(db.insert(orderHistoryWindows).select(sql`
    SELECT ${owner},${channel},${account},${syncedAt},${since(syncedAt, 14)},${ordersPartial(snapshot) ? 1 : 0}
    WHERE ${current(owner, channel, account, revision)}`).onConflictDoNothing());
  return statements;
}

/**
 * Bağlantı kaldırıldıktan sonra (aynı batch) bu kanalda artık bağlı olmayan mağazaların geçmişini siler. Mağaza aynı
 * anda yeniden bağlandıysa geçmişi kalır.
 */
export function forgetOrders(db: Db, owner: string, channel: Channel) {
  return [
    db.delete(orderHistory).where(and(eq(orderHistory.owner, owner), eq(orderHistory.channel, channel), sql`NOT EXISTS (
      SELECT 1 FROM channels WHERE channels.owner=${orderHistory.owner} AND channels.channel=${orderHistory.channel}
        AND channels.label=${orderHistory.account})`)),
    db.delete(orderHistoryWindows).where(and(eq(orderHistoryWindows.owner, owner), eq(orderHistoryWindows.channel, channel), sql`NOT EXISTS (
      SELECT 1 FROM channels WHERE channels.owner=${orderHistoryWindows.owner} AND channels.channel=${orderHistoryWindows.channel}
        AND channels.label=${orderHistoryWindows.account})`)),
  ];
}

type HistoryRow = {channel: Channel; account: string; payload: string};

/**
 * Arşiv satırlarını ve son aktarımı birleştirir (#52, inceleme 7579040753). Önce tekilleştirir (son aktarımdaki paket
 * arşivdeki aynı paketin yerine geçer), tarihe göre sıralar, sonra `historyLimit` sınırını uygular; sınır aşılırsa veya
 * arşiv okuması kesildiyse `partial`. Her bağlı mağazanın son aktarımı da bir kapsam penceresi olarak eklenir; böylece
 * migration'dan sonra henüz yenilenmemiş mağazanın son 14 günü "Geçmiş yok" sayılmaz.
 */
export function mergeHistory(rows: HistoryRow[], windows: HistoryWindow[], stores: Connected[], start: number, end: number, archiveCut: boolean) {
  const connected = new Set(stores.map(s => JSON.stringify([s.channel, s.label])));
  const byKey = new Map<string, Shipment>();
  for (const row of rows) {
    if (!connected.has(JSON.stringify([row.channel, row.account]))) continue;
    const order = JSON.parse(row.payload) as Order;
    byKey.set(JSON.stringify([row.channel, row.account, order.id]), {...order, account: row.account});
  }
  for (const store of stores) for (const order of store.orders) {
    if (order.at < start || order.at >= end) continue;
    byKey.set(JSON.stringify([store.channel, store.label, order.id]), {...order, account: store.label});
  }
  const merged = [...byKey.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const snapshotWindows: HistoryWindow[] = stores.filter(s => s.syncedAt > 0)
    .map(s => ({channel: s.channel, account: s.label, syncedAt: s.syncedAt, from: since(s.syncedAt, 14), partial: ordersPartial(s)}));
  return {
    orders: merged.slice(0, historyLimit),
    windows: [...windows.filter(w => connected.has(JSON.stringify([w.channel, w.account]))), ...snapshotWindows],
    partial: archiveCut || merged.length > historyLimit,
  };
}

/**
 * Oturumdaki kullanıcının [start, end) aralığındaki geçmiş paketleri. Yalnızca hâlâ bağlı mağazalar; birleştirme ve sınır
 * `mergeHistory` içindedir. Arşivden en yeni `historyLimit + 1` satır okunur; fazlası varsa okuma kesilmiştir (`partial`).
 */
export async function readHistory(db: Db, owner: string, stores: Connected[], start: number, end: number) {
  const [rows, windows] = await Promise.all([
    db.select({channel: orderHistory.channel, account: orderHistory.account, payload: orderHistory.payload}).from(orderHistory)
      .where(and(eq(orderHistory.owner, owner), gte(orderHistory.at, start), lt(orderHistory.at, end)))
      .orderBy(desc(orderHistory.at), asc(orderHistory.orderId)).limit(historyLimit + 1),
    db.select({channel: orderHistoryWindows.channel, account: orderHistoryWindows.account, syncedAt: orderHistoryWindows.syncedAt,
      from: orderHistoryWindows.from, partial: orderHistoryWindows.partial}).from(orderHistoryWindows)
      .where(eq(orderHistoryWindows.owner, owner)).orderBy(asc(orderHistoryWindows.syncedAt)),
  ]);
  const cut = rows.length > historyLimit;
  return mergeHistory(cut ? rows.slice(0, historyLimit) : rows, windows as HistoryWindow[], stores, start, end, cut);
}
