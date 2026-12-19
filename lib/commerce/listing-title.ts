/**
 * Shopify ilan başlığı (#120): panelde üretilen standart ürün adını (#118 `standardName`) tek SKU'lu Shopify ürününe aktarma.
 * Saf kurallar; Worker (`listing-title-store.ts`) ve statik demo (`demo/demo-backend.ts`) aynı kararı ve önizleme kimliğini
 * kullanır. Ağ isteği, anahtar veya oturum bilgisi bu modülde yoktur.
 *
 * - Hedef: oturum sahibinin bağlı Shopify mağazası (`account`) ve fiziki kart (`product`). Kartın SKU'su ile Shopify varyant
 *   SKU'su birebir aynı olmalıdır (doğrulanmış fiziki SKU eşleşmesi).
 * - Mağazada bu SKU'lu varyant yoksa yeni ürün **taslak** (DRAFT) açılır; başlık standart addır. Stok, fiyat ve yayın kanalı
 *   yazılmaz.
 * - Tek SKU'lu (tek varyantlı) mevcut üründe yalnız başlık güncellenir. Shopify'da başlık ürün düzeyindedir: çok varyantlı
 *   üründe tek SKU'nun adı uygulanamaz.
 * - Önizleme kimliği (`token`) mağaza + işlem + Shopify ürün/varyant kimliği + SKU + eski/yeni başlıkla bağlıdır. Onay anında
 *   sunucu önizlemeyi canlı veriden yeniden üretir; kimlik değiştiyse yazmaz, güncel önizlemeyi döndürür.
 */

export type ListingVariant = {id: string; sku: string};
/** Shopify'dan canlı okunan ürün: başlık, durum, varyant sayısı ve ilk varyantlar. */
export type ListingProduct = {id: string; title: string; status: string; variantsCount: number; variants: ListingVariant[]};
/** Mağazada SKU'su kartla birebir aynı olan varyantlar ve ürünleri (SKU araması sonrası tam eşleşmeye süzülmüş). */
export type ListingMatch = {variant: ListingVariant; product: ListingProduct};
export type ListingCard = {id: string; sku: string; standardName: string};

type Common = {channel: "shopify"; account: string; cardId: string; sku: string; newTitle: string; token: string};
export type ListingPreview =
  | (Common & {kind: "update"; productId: string; variantId: string; variantSku: string; oldTitle: string; status: string; unchanged: boolean})
  | (Common & {kind: "create"; status: "DRAFT"});

export type ListingResult = {kind: "update" | "create"; account: string; productId: string; title: string; status: string; sku: string};
export type ListingStore = {account: string};
export type ListingCommand =
  | {action: "preview"; product: string; account: string}
  | {action: "apply"; product: string; account: string; token: string; requestId: string}
  /** Bekleyen (belirsiz) taslak oluşturmayı aynı işlem numarasıyla açıkça doğrulayıp tamamlar; Shopify'a yeni ürün göndermez. */
  | {action: "resume"; product: string; account: string; requestId: string}
  /** Bekleyen işlemin Shopify'da oluşmadığını kullanıcı açıkça onaylar; taslak o anda bulunursa kapatılmaz. */
  | {action: "release"; product: string; account: string; requestId: string};
/** Bekleyen taslak oluşturma: işlem numarası, kararlı adres, Shopify'da şu an görünüp görünmediği ve başlangıç zamanı. */
export type PendingCreate = {requestId: string; handle: string; found: boolean; productId: string | null; createdAt: number};
/**
 * Yanıt: `preview` önizleme; `result` uygulama sonucu (Shopify'dan geri okunan başlık); `stale` onay anında hedef veya başlık
 * değişti (yeni önizleme `preview`'da); `repeated` aynı istek kimliğinin önceki sonucu; `pending` belirsiz yanıt doğrulanıyor.
 */
export type ListingReply = {stores?: ListingStore[]; card?: {id: string; sku: string; name: string; standardName: string | null; problem: string | null};
  preview?: ListingPreview; result?: ListingResult; stale?: boolean; repeated?: boolean; pending?: boolean; pendingCreate?: PendingCreate;
  released?: boolean; error?: string};

export class ListingError extends Error {
  constructor(message: string, public status = 422) { super(message); }
}

export const listingMessages = {
  notClassified: "Kart ürün yapısında sınıflandırılmamış; standart ad yok. Önce Ürün Yapısı Bakımı'nda SKU kombinasyonunu bağlayın.",
  review: "Kartın sınıflandırması incelemede; standart ad kesinleşmeden başlık aktarılmaz.",
  noSku: "Kartın SKU kodu yok; Shopify ürünü SKU ile eşleştirilemez.",
  multiVariant: (n: number) => `Shopify ürününde ${n} varyant var. Başlık ürün düzeyinde olduğu için tek SKU'nun standart adı çok varyantlı ürüne uygulanmaz.`,
  ambiguous: (n: number) => `Bu SKU mağazada ${n} varyantta kullanılıyor; hangi ürünün güncelleneceği belirsiz. Shopify'da SKU'yu tekilleştirin.`,
  noStore: "Bu Shopify mağazası oturumunuzun bağlı mağazaları arasında yok.",
  noWrite: "Shopify ürün yazma izni yok. Uygulamada ürün yazma iznini (write_products) açıp bağlantıyı yenileyin; başlık değiştirilmedi.",
  stale: "Önizlemeden sonra Shopify'daki ürün, SKU eşleşmesi veya başlık değişti. Güncel önizlemeyi kontrol edip yeniden onaylayın.",
  unchanged: "Shopify başlığı zaten standart adla aynı; güncellenecek bir şey yok.",
  pending: "Shopify'a gönderilen taslak oluşturma isteğinin sonucu henüz doğrulanamadı. İkinci ürün açmamak için yeniden gönderilmedi; biraz sonra tekrar deneyin.",
  failed: "Shopify işlemi tamamlamadı; başlık değişmedi. Sorunu giderip yeniden önizleyin.",
  readBack: "Shopify yanıtındaki başlık beklenen standart adla aynı değil; işlem başarılı sayılmadı.",
  searchIncomplete: "Shopify'da bu SKU araması tamamlanamadı (çok sayıda benzer sonuç veya okunamayan yanıt). SKU'nun mağazada olmadığı doğrulanamadığı için yeni taslak önerilmez.",
  busy: "Bu Shopify ürününe başka bir başlık güncellemesi yazılıyor. Bitince güncel önizlemeyle yeniden deneyin.",
  pendingFound: "Önceki taslak Shopify'da bulundu ama SKU'su henüz yazılmadı. Tamamlamak için bekleyen işlemi açıkça onaylayın; yeni taslak açılmaz.",
  pendingMissing: "Önceki taslak oluşturma isteğinin sonucu belirsiz ve taslak Shopify'da henüz görünmüyor. Yeni taslak açılmaz; Shopify'da kontrol edip bekleyen işlemi doğrulayın.",
  released: "Bekleyen işlem onayınızla kapatıldı. Yeni önizleme açabilirsiniz.",
  releaseFound: "Taslak Shopify'da bulundu; işlem kapatılmadı. Bekleyen işlemi tamamlayın.",
} as const;

/** Kısa, kararlı karma (cyrb53): önizleme kimliği gizli değildir, yalnız eşitlik denetimi içindir. */
function hash(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
type Untokened = ListingPreview extends infer P ? P extends ListingPreview ? Omit<P, "token"> : never : never;
export function previewToken(p: Untokened): string {
  return hash(JSON.stringify(p.kind === "update"
    ? ["update", p.account, p.cardId, p.sku, p.productId, p.variantId, p.variantSku, p.oldTitle, p.newTitle]
    : ["create", p.account, p.cardId, p.sku, p.newTitle]));
}

/** Shopify SKU araması gevşektir; yalnız kartın SKU'suyla birebir aynı (baş/son boşluk hariç) varyantlar eşleşme sayılır. */
export const exactMatches = (sku: string, rows: ListingMatch[]) => rows.filter(r => r.variant.sku.trim() === sku.trim());

/** Canlı mağaza durumundan önizleme. Eşleşme yoksa yeni taslak, tek eşleşme tek varyantlıysa başlık güncellemesi. */
export function listingPreview(account: string, card: ListingCard, matches: ListingMatch[]): ListingPreview {
  if (!card.sku.trim()) throw new ListingError(listingMessages.noSku);
  const own = exactMatches(card.sku, matches);
  if (own.length > 1) throw new ListingError(listingMessages.ambiguous(own.length), 409);
  const base = {channel: "shopify" as const, account, cardId: card.id, sku: card.sku, newTitle: card.standardName};
  if (!own.length) {
    const p = {...base, kind: "create" as const, status: "DRAFT" as const};
    return {...p, token: previewToken(p)};
  }
  const {variant, product} = own[0];
  if (product.variantsCount !== 1) throw new ListingError(listingMessages.multiVariant(product.variantsCount));
  const p = {...base, kind: "update" as const, productId: product.id, variantId: variant.id, variantSku: variant.sku, oldTitle: product.title,
    status: product.status, unchanged: product.title === card.standardName};
  return {...p, token: previewToken(p)};
}

/** Yeni taslağın kararlı Shopify adresi (handle): istek kimliğinden; belirsiz yanıttan sonra ürün bu adresle doğrulanır. */
export const draftHandle = (requestId: string) => "panel-" + requestId.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 32);

/**
 * Kartın başlık bağlamı (sunucu ve demo ortak): SKU, sınıflandırma ve standart ad. Sınıflandırılmamış, incelemede veya SKU'suz
 * kartta `card` yoktur ve `problem` nedeni yazar. Girdi `view(structure)` çıktısıdır (yalnız oturum sahibinin yapısı).
 */
export type CardContext = {card: ListingCard | null; name: string; sku: string; problem: string | null};
export function cardContext(v: {cards: {id: string; sku: string; name: string}[]; skus: {productId: string; status: string}[];
  names: Record<string, string>; problems: Record<string, string>}, productId: string): CardContext | null {
  const card = v.cards.find(c => c.id === productId);
  if (!card) return null;
  const k = v.skus.find(x => x.productId === productId);
  const problem = !card.sku.trim() ? listingMessages.noSku : !k ? listingMessages.notClassified
    : k.status === "review" || v.problems[productId] ? listingMessages.review : null;
  return {card: problem ? null : {id: card.id, sku: card.sku, standardName: v.names[productId]}, name: card.name, sku: card.sku, problem};
}
