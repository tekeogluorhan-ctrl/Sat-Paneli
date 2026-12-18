// #127: birden çok sekmeye hizmet eden okuma yanıtlarından üyenin göremediği sekmelerin alanlarını çıkarır. Sahip için
// yanıt değişmez. Sayfanın ilk sunucu yanıtı ve API uçları aynı süzgeçten geçer.
import { channelFields, directFields, permits, needs, type Access } from "./access";
import type { DirectPanel } from "./direct-sale";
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
  return {products: f.products ? panel.products : [], orders: f.orders ? panel.orders : [],
    deductions: f.products ? panel.deductions : {}, storeStock: f.products ? panel.storeStock : {}, ...(f.stock && panel.stock ? {stock: panel.stock} : {})};
}
