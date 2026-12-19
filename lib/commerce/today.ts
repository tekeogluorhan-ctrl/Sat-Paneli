/**
 * Genel Bakış → Bugün yapılacaklar: mağaza kapsamı ve bekleyen işler (#132). Saf kurallar; üretim paneli ve statik demo aynı
 * hesabı kullanır. Yeni eşik yoktur: hazırlanacak sipariş (`new`/`preparing`), fatura (`invoiceState`), takip
 * (`orderPackages` → paket durumu) ve stok farkı (`inventoryPivot` "diff") mevcut kurallardan gelir.
 *
 * - Mağaza kimliği kanal + bağlı mağaza (`storeKey`); sipariş kimliği fulfillment hedefi (`fulfillmentTarget`), paket kimliği
 *   kanal veya panel paket kimliği. Görünen sipariş numarası tek başına eşleştirme anahtarı değildir (Trendyol ve Shopify'da
 *   aynı `10001` iki ayrı iştir).
 * - Fatura işi sipariş düzeyinde (siparişin bütün satırları), takip işi paket düzeyinde. Özet sayaç tekil sipariş; iş listesi
 *   paket ayrıntısını taşır. Sayaç ve açılan liste aynı kalemlerden üretilir.
 * - Aşama: yerel kayıt "Panelde kaydedildi", kuyruktaki gönderim talebi "Gönderim talebi kaydedildi", kanalın doğrulanmış verisi
 *   "Mağazada doğrulandı". Eksik iş hiçbir zaman tamamlandı olarak gösterilmez.
 */
import {
  fulfillmentTarget, invoiceFor, invoiceState, openJob, orderPackages, targetKey,
  type FulfillmentData, type FulfillmentTarget, type InvoiceState,
} from "./fulfillment";
import { inventoryPivot, inventoryRows, inventoryStores, type InventoryStore } from "./inventory";
import { counted, salesNames, stockPending, storeKey, type Channel, type Connected, type Order, type Product } from "./model";
import type { StockSyncState, StoreStockSyncStatus } from "./stock-sync-model";

export type StoreScope = {key: string; channel: Channel; account: string; label: string};
/** Bağlı mağazalar: kanal ve mağaza adı birlikte (aynı platformda birden çok mağaza ayırt edilir). Sıra: kanal, mağaza. */
export function storeScopes(connections: Pick<Connected, "channel" | "label">[]): StoreScope[] {
  return [...connections].sort((a, b) => a.channel.localeCompare(b.channel) || a.label.localeCompare(b.label, "tr"))
    .map(c => ({key: storeKey(c.channel, c.label), channel: c.channel, account: c.label, label: salesNames[c.channel] + " · " + c.label}));
}
/** "all" veya bağlı mağaza anahtarı; seçili mağaza artık bağlı değilse "all". */
export const scopeOf = (store: string, scopes: StoreScope[]) => scopes.some(s => s.key === store) ? store : "all";
const inScope = (store: string) => (o: Pick<Order, "channel" | "account">) => store === "all" || storeKey(o.channel, o.account) === store;

export type Stage = "panel" | "requested" | "verified";
export const stageLabels: Record<Stage, string> = {panel: "Panelde kaydedildi", requested: "Gönderim talebi kaydedildi", verified: "Mağazada doğrulandı"};

/** Açılacak sipariş: fulfillment hedefi + liste satırı (paket düzeyindeki kanallarda ilgili paket satırı). */
export type WorkOrder = {target: FulfillmentTarget; key: string; number: string; channel: Order["channel"]; account: string; order: Order};
export type InvoiceWork = WorkOrder & {kind: "invoice"; state: Exclude<InvoiceState, "none" | "complete">; stages: Stage[]};
/** `pkg`: ayrıntıdaki paket kimliği (kanal paketinde kanal kimliği, panel paketinde `pn:` kimliği). */
export type TrackingWork = WorkOrder & {kind: "tracking"; pkg: string; index: number; total: number; stages: Stage[]};
export type TodayWork = {
  /** Hazırlanacak (yeni ve hazırlanan) tekil sipariş; liste Siparişler ekranında aynı kapsamla açılır. */
  open: {count: number; single: WorkOrder | null};
  /** Fatura eksiği: sipariş başına bir kalem. */
  invoices: InvoiceWork[];
  /** Takip eksiği: paket başına bir kalem; `orders` tekil sipariş sayısı (özet sayaç). */
  tracking: {items: TrackingWork[]; orders: number};
  /** Stok farkı: Ürünler ve stok "Stok farkı" süzgeciyle aynı kapsamda (seçili mağaza görünümü). null: kaynak yok. */
  stockDiff: number;
};

const work = (rows: Order[]): WorkOrder => {
  const o = rows[0], target = fulfillmentTarget(o);
  return {target, key: targetKey(target), number: o.number, channel: o.channel, account: o.account ?? "", order: o};
};
/** Siparişleri fulfillment hedefine göre gruplar (aynı siparişin paket satırları bir arada). */
function bySiparis(orders: Order[]) {
  const map = new Map<string, Order[]>();
  for (const o of orders) { const k = targetKey(fulfillmentTarget(o)); map.set(k, [...(map.get(k) ?? []), o]); }
  return [...map.values()];
}

/**
 * Seçili mağazanın bekleyen işleri. `orders`: Siparişler ekranının satırları (aynı dönem ve para birimi), `data`: fatura ve
 * kargo kayıtları (okunamadıysa null: fatura ve takip işi hesaplanmaz). Fatura ve takip yalnız tutara dahil (iptal, iade ve
 * bekleyen ödeme dışı) siparişlerde; doğrudan satış bağlı mağaza değildir, yalnız "Tüm mağazalar"da sayılır.
 */
export function todayWork({orders, data, store, connections, example = [], direct = []}: {
  orders: Order[]; data: FulfillmentData | null; store: string; connections: Connected[]; example?: Product[]; direct?: Product[];
}): TodayWork {
  const scoped = orders.filter(inScope(store));
  const openGroups = bySiparis(scoped.filter(o => o.status === "new" || o.status === "preparing"));
  const groups = bySiparis(scoped.filter(counted));
  const invoices: InvoiceWork[] = [], tracking: TrackingWork[] = [];
  if (data) for (const rows of groups) {
    const w = work(rows), state = invoiceState(rows, data);
    if (state !== "none" && state !== "complete") {
      const record = invoiceFor(data, w.target), stages: Stage[] = [];
      if (record?.number || record?.file) stages.push("panel");
      if (record && openJob(data, w.target, "invoice", null, record.revision)) stages.push("requested");
      if (rows.some(r => !!r.invoiceNumber)) stages.push("verified");
      invoices.push({...w, kind: "invoice", state, stages});
    }
    // Doğrudan satışta panel paketi yoksa elden teslimdir; takip işi yalnız kayıtlı kargo paketinden doğar (mevcut kural).
    const packages = orderPackages(rows, data);
    packages.forEach((p, index) => {
      if (p.state !== "missing") return;
      const stages: Stage[] = [];
      if (p.record?.carrier) stages.push("panel");
      if (p.record && openJob(data, w.target, "tracking", p.id, p.record.revision)) stages.push("requested");
      // Paketin satırı: paket düzeyindeki kanallarda ilgili paket satırı açılır (sipariş numarası yeniden aranmaz).
      const row = rows.find(r => r.id === p.channelId) ?? rows[0];
      tracking.push({...w, order: row, kind: "tracking", pkg: p.channelId ?? p.id, index, total: packages.length, stages});
    });
  }
  const stockDiff = inventoryPivot(storeInventoryRows(inventoryStores(connections, example, direct), store), "", "diff").counts.diff;
  return {
    open: {count: openGroups.length, single: openGroups.length === 1 ? work(openGroups[0]) : null},
    invoices, tracking: {items: tracking, orders: new Set(tracking.map(t => t.key)).size}, stockDiff,
  };
}

/**
 * Mağaza kapsamlı envanter satırları: Tüm envanter görünümündeki satırlardan (fiziki kart ve bütün mağaza ilanları yan yana;
 * stok farkı bu görünümde hesaplanır) seçili mağazanın kaydını içerenler. Genel Bakış sayacı ve Ürünler ve stok ekranındaki
 * mağaza süzgeci aynı yardımcıyı kullanır.
 */
export function storeInventoryRows(stores: InventoryStore[], store: string) {
  const rows = inventoryRows(stores);
  if (store === "all") return rows;
  return rows.flatMap(row => {
    const own = row.entries.filter(e => storeKey(e.channel, e.account) === store);
    if (!own.length) return [];
    // Fark bu mağazanın kaydından doğmalı: fiziki karta bağlı ilanda mağaza bildirimi fiziki adetten farklı; bağlı değilse
    // satırın mağazalar arası farkı bu mağazayı da kapsar. Başka mağazanın farkı bu mağazada sayılmaz.
    const causes = own.some(e => e.physicalLinked ? !stockPending(e) && e.reportedQuantity != null && e.reportedQuantity !== e.quantity : true);
    return [{...row, diff: row.diff && causes}];
  });
}

/** Mağaza durumu: son başarılı aktarım, son hata ve stok eşitleme sonucu (okunamadıysa null). */
export type StoreHealth = {scope: StoreScope; syncedAt: number; error: string | null; revision: string;
  stock: Pick<StoreStockSyncStatus, "state" | "detail" | "updatedAt"> | null};
export const syncStateLabels: Record<StockSyncState, string> = {matched: "Eşitlendi", sending: "Gönderiliyor", pending: "Mağaza işliyor", waiting: "Bekliyor", error: "Hata"};
export function storeHealth(connections: Connected[], stock: StoreStockSyncStatus[] | null): StoreHealth[] {
  return storeScopes(connections).map(scope => {
    const c = connections.find(x => x.channel === scope.channel && x.label === scope.account)!;
    const s = stock?.find(x => x.channel === scope.channel && x.account === scope.account);
    return {scope, syncedAt: c.syncedAt, error: c.error, revision: c.revision, stock: s ? {state: s.state, detail: s.detail, updatedAt: s.updatedAt} : null};
  });
}
