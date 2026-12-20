/**
 * Piyasa Analizi'nde yazdıkça kendi ürün önerisi (#139). Kaynak, Piyasa Analizi'nin zaten okuduğu katalogdur (canlıda sahibin
 * mağaza ilanları ve fiziki kartları, demoda örnek/bellek katalog); yazarken ağ isteği ve piyasa sorgusu yapılmaz.
 * Sıralama: tam SKU veya barkod → SKU/barkod başı → ad, SKU, barkod ve varyantta bütün kelimeler. Türkçe harfler katlanır.
 */
import type { Product } from "./model";
import { countSuffix } from "./product-structure";
import { fold } from "./purchase";

export const suggestionLimit = 8;
type Packed = Product & {pack?: {unit: string; content: number} | null; variant?: string};

/** Paket içeriği: "5'li paket" (paketsiz birimde boş). */
export function packLabel(p: Product): string {
  const pack = (p as Packed).pack;
  return pack && pack.unit !== "ADT" && pack.content > 0 ? pack.content + countSuffix(pack.content) + " paket" : "";
}
const code = (v: string | undefined) => (v ?? "").trim().toLocaleUpperCase("tr");

/** Sorgu ürünün kendi araması mı: adı (arama metni), SKU'su veya barkodu. Metin değişince bağın geçerliliği buna göre denetlenir. */
export function ownQuery(p: Product, raw: string): boolean {
  const text = raw.trim();
  if (!text) return false;
  return fold(text) === fold(p.name.trim().slice(0, 120)) || (!!p.sku && code(text) === code(p.sku)) || (!!p.barcode && text === p.barcode.trim());
}

export function suggestProducts(catalog: Product[], raw: string, limit = suggestionLimit): Product[] {
  const text = raw.trim(), key = fold(text);
  if (key.length < 2) return [];
  const tokens = key.split(/\s+/).filter(Boolean).slice(0, 6), upper = code(text);
  const rank = (p: Product) => {
    if ((p.sku && code(p.sku) === upper) || (p.barcode && p.barcode === text)) return 0;
    if ((p.sku && code(p.sku).startsWith(upper)) || (p.barcode && p.barcode.startsWith(text))) return 1;
    const hay = fold([p.name, p.sku, p.barcode ?? "", (p as Packed).variant ?? "", packLabel(p)].join(" "));
    return tokens.every(t => hay.includes(t)) ? 2 : -1;
  };
  return catalog.map(p => ({p, r: rank(p)})).filter(x => x.r >= 0)
    // Aynı sırada fiziki kart (Kendi ürünüm fiyat önerisinin kaynağı) önce, sonra ada göre.
    .sort((a, b) => a.r - b.r || Number(b.p.channel === "manual") - Number(a.p.channel === "manual") || a.p.name.localeCompare(b.p.name, "tr"))
    .slice(0, limit).map(x => x.p);
}
