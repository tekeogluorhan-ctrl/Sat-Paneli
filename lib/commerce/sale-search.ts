/**
 * Doğrudan satış satırında fiziki kart araması (#146). Panelde yüklü kartlar üzerinde çalışır; yazarken ağ isteği yoktur.
 * Sıralama Piyasa önerisiyle aynıdır (`market-suggest.ts`): tam SKU/barkod → SKU/barkod başı → ad, SKU ve barkodda
 * bütün kelimeler; Türkçe harfler katlanır.
 */
import type { DirectProduct } from "./direct-sale";
import { fold } from "./purchase";

export const saleSearchLimit = 20;
const code = (v: string | undefined) => (v ?? "").trim().toLocaleUpperCase("tr");

/** Sorgu kartın tam SKU'su veya barkodu mu. */
export function exactCard(p: DirectProduct, raw: string): boolean {
  const text = raw.trim();
  return !!text && (code(p.sku) === code(text) || (!!p.barcode && p.barcode.trim() === text));
}
/** Boş sorguda kartlar ada göre listelenir. */
export function searchCards(cards: DirectProduct[], raw: string): DirectProduct[] {
  const text = raw.trim(), upper = code(text), tokens = fold(text).split(/\s+/).filter(Boolean);
  const rank = (p: DirectProduct) => {
    if (exactCard(p, text)) return 0;
    if (text && (code(p.sku).startsWith(upper) || (p.barcode ?? "").startsWith(text))) return 1;
    const hay = fold([p.name, p.sku, p.barcode ?? ""].join(" "));
    return tokens.every(t => hay.includes(t)) ? 2 : -1;
  };
  return cards.map(p => ({p, r: rank(p)})).filter(x => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.p.name.localeCompare(b.p.name, "tr") || a.p.sku.localeCompare(b.p.sku, "tr")).map(x => x.p);
}
