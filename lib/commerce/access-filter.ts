// #127: birden çok sekmeye hizmet eden okuma yanıtlarından üyenin göremediği sekmelerin alanlarını çıkarır. Sahip için
// yanıt değişmez. Sayfanın ilk sunucu yanıtı ve API uçları aynı süzgeçten geçer.
import { allowsAny, channelFields, directFields, permits, needs, type Access } from "./access";
import type { DirectPanel, DirectProduct } from "./direct-sale";
import type { SalesLine } from "./management";
import type { Connected } from "./model";

type Who = Pick<Access, "role" | "permissions">;
export function filterChannels(a: Who, list: Connected[]): Connected[] {
  if (a.role === "owner") return list;
  if (!permits(a, needs.channels.read)) return [];
  const f = channelFields(a);
  return list.map(c => ({...c, orders: f.orders ? c.orders : [], products: f.products ? c.products : []}));
}
export function filterDirect(a: Who, panel: DirectPanel): DirectPanel {
  if (a.role === "owner") return panel;
  if (!permits(a, needs.direct.read)) return {products: [], orders: [], deductions: {}, storeStock: {}};
  const f = directFields(a);
  return {products: f.products ? panel.products.map(f.costs ? p => p : publicCard) : [], orders: f.orders ? panel.orders : [],
    deductions: f.products ? panel.deductions : {}, storeStock: f.products ? panel.storeStock : {}, ...(f.stock && panel.stock ? {stock: panel.stock} : {})};
}

/**
 * #127 inceleme 7852694611: maliyet alanları olmayan kart. Yalnız maliyet gösteren sekmesi açık olmayan üye (ör. Piyasa Analizi
 * veya Doğrudan satış) için: alış maliyeti, stok değeri, tedarik fiyatı/süresi ve tolerans açıkça seçilmez.
 */
export const publicCard = (p: DirectProduct): DirectProduct => ({id: p.id, channel: p.channel, account: p.account, currency: p.currency,
  sku: p.sku, name: p.name, barcode: p.barcode, revision: p.revision, countedAt: p.countedAt, quantity: p.quantity, shortage: p.shortage,
  price: p.price, unitCost: null, ...(p.pack !== undefined ? {pack: p.pack} : {}), ...(p.ledger ? {ledger: p.ledger} : {}),
  ...(p.archivedAt != null ? {archivedAt: p.archivedAt} : {})});

/** Sipariş geçmişinin tam hâli (Yönetim girdileri, komisyon sonuçları, tutarlar) yalnız Yönetim veya Genel bakış açıksa. */
export const fullHistory = (a: Who) => a.role === "owner" || allowsAny(a, ["yonetim", "ozet"]);
type DemandOrder = {id: string; number: string; channel: string; account?: string; at: number; status: string; currency: string; raw: string;
  title: string; sku: string; amount: number | null; lines?: SalesLine[]};
/**
 * Stok planı ve sipariş görünümü için talep girdisi: sipariş kimliği, tarih, durum, satırların SKU ve adetleri. Tutar, satış,
 * kargo, fatura, takip ve sevkiyat alanları çıkarılır (Yönetim yetkisi olmayan üye).
 */
export function demandOrders<T extends DemandOrder>(orders: T[]): T[] {
  return orders.map(o => ({id: o.id, number: o.number, channel: o.channel, account: o.account, at: o.at, status: o.status, currency: o.currency,
    raw: o.raw, title: o.title, sku: o.sku, amount: null,
    lines: o.lines?.map(l => ({id: l.id, name: l.name, sku: l.sku, currency: l.currency, ordered: l.ordered, units: l.units, sales: null, shippedValue: null}))}) as T);
}
