/**
 * Fiziki kartı silme ve arşivleme kuralları (#145). Saf kurallar; sunucu (`product-archive-store.ts`) ve statik demo ortak kullanır.
 *
 * Silme yalnız yanlış açılmış, hiç kullanılmamış kart içindir: fiziki stok sıfır, stok hareketi, alış, satış ve mağaza ilanı
 * bağlantısı yok. Kullanılmış kart arşivlenir: geçmişi ve stok bakiyesi olduğu gibi kalır, yalnız yeni alış ve satış
 * seçimlerine gelmez.
 */
export type CardUse = {
  /** Fiziki bakiye (eksi olabilir). */
  units: number;
  /** Stok hareketleri; sistemin 0 adetlik açılış kaydı sayılmaz. */
  movements: number;
  directSales: number; shopSales: number;
  /** Kesinleşmiş fatura satırları ve taslak satırları. */
  purchases: number; drafts: number;
  /** Aynı SKU'yu taşıyan mağaza ilanları ve Shopify ilan işlemleri. */
  listings: number; listingOps: number;
  /** Aynı SKU'yu taşıyan mağaza siparişleri (güncel aktarım ve kalıcı geçmiş). */
  orders: number;
};
export const cardUseKeys = ["units", "movements", "directSales", "shopSales", "purchases", "drafts", "listings", "listingOps", "orders"] as const satisfies readonly (keyof CardUse)[];

const count = (n: number) => n.toLocaleString("tr-TR");
/** Kartın silinememe nedenleri; boşsa silinebilir. */
export function deleteBlockers(use: CardUse): string[] {
  const out: string[] = [];
  if (use.units !== 0) out.push("Fiziki stok sıfır değil (" + count(use.units) + ").");
  if (use.movements) out.push("Stok hareketi var (" + count(use.movements) + ").");
  if (use.directSales) out.push("Doğrudan satışta kullanılmış (" + count(use.directSales) + ").");
  if (use.shopSales || use.orders) out.push("Mağaza siparişinde geçiyor (" + count(Math.max(use.shopSales, use.orders)) + ").");
  if (use.purchases) out.push("Alış faturasında kullanılmış (" + count(use.purchases) + ").");
  if (use.drafts) out.push("Taslak alış faturasında seçili (" + count(use.drafts) + ").");
  if (use.listings || use.listingOps) out.push("Mağaza ilanına bağlı (" + count(Math.max(use.listings, use.listingOps)) + ").");
  return out;
}
export const cardChanged = "Ürün kaydı değişti veya bulunamadı. Güncel kartı kontrol edip yeniden deneyin.";
export const cardNotDeletable = "Bu kart silinemez.";
/** Arşivdeki kart yeni alış, satış ve stok girişinde kullanılamaz. */
export const archivedCard = (name: string) => name + " arşivde. Kullanmak için önce kartı arşivden çıkarın.";
