import type { SalesLine } from "./management";

export const channelIds = ["trendyol", "shopify", "hepsiburada", "n11"] as const;
export type Channel = typeof channelIds[number];
export const names: Record<Channel, string> = { trendyol: "Trendyol", shopify: "Shopify", hepsiburada: "Hepsiburada", n11: "n11" };
export const salesChannelIds = [...channelIds, "manual"] as const;
export type SalesChannel = typeof salesChannelIds[number];
export const salesNames: Record<SalesChannel, string> = {...names, manual:"Doğrudan satış"};
export type StockSource = {channel: SalesChannel; account: string};
export const states = {
  new: "Yeni", preparing: "Hazırlanıyor", shipped: "Kargoda", fulfilled: "Karşılandı",
  delivered: "Teslim edildi", cancelled: "İptal", returned: "İade", pending: "Onay bekliyor",
  failed: "Teslim edilemedi", other: "Diğer",
};
export type Status = keyof typeof states;
export type Order = {
  id: string; number: string; channel: SalesChannel; account?: string; at: number; status: Status; commissionAt?:number;
  amount: number | null; currency: string; raw: string; title: string; sku: string; lines?: SalesLine[]; parcel?: string; customerShipping?: number | null;
  stockSource?: StockSource;
  /** Sağlayıcının bu sipariş/paket için doğrulanmış alanla verdiği satış faturası numarası (#44). Adres, sipariş no veya kargo faturası değildir. */
  invoiceNumber?: string;
  /**
   * Sağlayıcının paket kaydında doğrulanmış kargo takip numarası (#44): Trendyol `cargoTrackingNumber`, n11 `cargoSenderNumber`.
   * `parcel` kanal içi paket/kampanya kodu olabilir (n11 `cargoTrackingNumber`, Hepsiburada barkod); takip numarası sayılmaz.
   */
  trackingNumber?: string;
  /**
   * Sipariş düzeyindeki kanalda aktarımın getirdiği gönderiler (#104 inceleme): Shopify fulfillment kimliği ve doğrulanmış
   * takip numarası/firması. Paket düzeyindeki kanallarda satırın kendisi pakettir; bu alan kullanılmaz.
   */
  shipments?: {id: string; trackingNumber?: string; carrier?: string}[];
  /**
   * Doğrudan satış iptali (#106): neden, zaman, stok kararı ve satışın orijinal kalemleri/tutarı (kuruş, KDV dahil).
   * Aktif alanlar (`lines` adet ve satışları) iptalde sıfırdır; tarihçe buradan gösterilir.
   */
  cancellation?: {reason: string; at: number; restock: boolean; gross: number;
    lines: {id: string; name: string; sku: string; units: number; gross: number}[]};
  /** Kanal `shipments` dışında başka gönderi de bildirdi (Shopify'da 5'ten fazla); takip durumu aktarımdan kesinleşmez. */
  shipmentsMore?: boolean;
};
export type ProductCategory = {id:string; name:string};
export type Product = {
  id: string; channel: SalesChannel; account?: string; name: string; sku: string; barcode?: string; quantity: number | null;
  price: number | null; currency: string; category?:ProductCategory;
  reportedQuantity?:number|null; physicalLinked?:boolean;
  /** #127: bağlı fiziki kart doğrulanmayı bekliyor; `quantity` fiziki adet olarak kullanılmaz (`reportedQuantity` mağazanın kendi adedi). */
  physicalPending?:boolean;
};
/** #127: fiziki adedi doğrulanmayı bekleyen kayıt (eski kayıtları deftere aktarılmamış kart veya ona bağlı ilan). */
export const stockPending = (p: Product) => p.physicalPending === true || (p as {ledger?: string}).ledger === "pending";
export type Snapshot = { orders: Order[]; products: Product[]; partial: boolean; reportPartial?: boolean; stockOrdersPartial?:boolean };
export type Connected = Snapshot & {
  channel: Channel; label: string; syncedAt: number; revision: string; error: string | null;
};
export type Credentials = { account: string; key: string; secret: string };
export const day = 86_400_000;
const istanbul = 3 * 3_600_000;
export const startOfDay = (t: number) => Math.floor((t + istanbul) / day) * day - istanbul;
export const since = (t: number, days: number) => startOfDay(t) - (days - 1) * day;
export const dateTime = (t: number, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", ...opts }).format(t);
export const amountText = (n: number | null, code = "TRY", decimals = false) =>
  n === null ? "—" : new Intl.NumberFormat("tr-TR", {
    style: "currency", currency: code, minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  }).format(n);
export const countText = (n: number) => n.toLocaleString("tr-TR");
export const counted = (o: Order) => !["cancelled","returned","pending"].includes(o.status);
export const storeKey = (channel: SalesChannel, account?: string) => JSON.stringify([channel, account ?? ""]);
export const recordKey = (r: Pick<Order,"channel"|"account"|"id">) => JSON.stringify([r.channel, r.account ?? "", r.id]);
export const keyOf = (o: Order) => JSON.stringify([o.channel, o.account ?? "", o.number]);
export const countOrders = (orders: Order[]) => new Set(orders.map(keyOf)).size;

export type StockGroup = { key: string; sku: string; name: string; entries: Product[]; diff: boolean; low: boolean; ambiguous: boolean };
export function stockGroups(products: Product[]): StockGroup[] {
  const groups = new Map<string, Product[]>();
  for (const item of products) {
    const key = item.sku ? "sku:" + item.sku : "id:" + recordKey(item);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return [...groups].map(([key, entries]) => {
    const distinct = new Set(entries.map(p => storeKey(p.channel, p.account)));
    const ambiguous = distinct.size < entries.length;
    const quantities = entries.map(p => stockPending(p) ? null : p.quantity);
    const shared = entries.some(p=>p.channel==="manual") && entries.some(p=>p.physicalLinked);
    const diff = !ambiguous && (shared
      ? entries.some(p=>p.physicalLinked && !stockPending(p) && p.reportedQuantity != null && p.reportedQuantity!==p.quantity)
      : distinct.size > 1 && quantities.every(q => q !== null) && new Set(quantities).size > 1);
    return { key, sku: entries[0].sku, name: entries[0].name, entries, diff, ambiguous,
      low: quantities.some(q => q !== null && q <= 5) };
  }).sort((a, b) => Number(b.diff) - Number(a.diff) || Number(b.low) - Number(a.low) || a.name.localeCompare(b.name, "tr"));
}
