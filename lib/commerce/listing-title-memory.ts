import {
  draftHandle, ListingError, listingMessages, listingPreview,
  type CardContext, type ListingCommand, type ListingMatch, type ListingProduct, type ListingReply, type ListingResult,
} from "./listing-title";

/**
 * Shopify ilan başlığı (#120), statik demo. Sunucuyla aynı kural (`listingPreview`, önizleme kimliği, çok varyant engeli,
 * eski önizleme ve tekrar güvenliği) bellekteki örnek Shopify ürünleri üzerinde çalışır. Ağ isteği yoktur; Shopify'a yazılmaz.
 */
export type MemoryShopProduct = ListingProduct & {handle: string};
type Reply = {ok: boolean; status: number; body: ListingReply};

export function createMemoryListing(d: {stores: () => string[]; card: (id: string) => Promise<CardContext | null>; seed: () => MemoryShopProduct[];
  newId: () => string}) {
  const shops = new Map<string, MemoryShopProduct[]>();
  const shop = (account: string) => { if (!shops.has(account)) shops.set(account, structuredClone(d.seed())); return shops.get(account)!; };
  const ops = new Map<string, {account: string; cardId: string; result: ListingResult}>();
  const ok = (body: ListingReply, status = 200): Reply => ({ok: status < 300, status, body: structuredClone(body)});
  const matches = (account: string, sku: string): ListingMatch[] =>
    shop(account).flatMap(p => p.variants.filter(v => v.sku.trim() === sku.trim()).map(v => ({variant: v, product: p})));
  const target = async (product: string, account: string) => {
    const c = await d.card(product);
    if (!c) throw new ListingError("Fiziki kart bulunamadı.", 404);
    if (!c.card) throw new ListingError(c.problem ?? listingMessages.notClassified);
    if (!d.stores().includes(account)) throw new ListingError(listingMessages.noStore, 404);
    return c.card;
  };
  const run = async (fn: () => Promise<Reply>): Promise<Reply> => {
    try { return await fn(); } catch (e) { if (e instanceof ListingError) return ok({error: e.message}, e.status); throw e; }
  };
  return {
    /** Örnek mağazanın güncel ürünleri (test ve demo doğrulaması için). */
    peek: (account: string) => structuredClone(shop(account)),
    /** Örnek mağazada başlığı dışarıdan değiştirir (eski önizleme senaryosu). */
    rename: (account: string, id: string, title: string) => { const p = shop(account).find(x => x.id === id); if (p) p.title = title; },
    read: (product: string) => run(async () => {
      const c = await d.card(product);
      if (!c) throw new ListingError("Fiziki kart bulunamadı.", 404);
      return ok({stores: d.stores().map(account => ({account})), card: {id: product, sku: c.sku, name: c.name, standardName: c.card?.standardName ?? null, problem: c.problem}});
    }),
    act: (command: ListingCommand) => run(async () => {
      const card = await target(command.product, command.account);
      if (command.action === "preview") return ok({preview: listingPreview(command.account, card, matches(command.account, card.sku))});
      // Demoda Shopify yanıtı hep kesindir; bekleyen (belirsiz) taslak oluşmaz.
      if (command.action === "resume" || command.action === "release") throw new ListingError("Bekleyen taslak işlemi bulunamadı.", 404);
      const prior = ops.get(command.requestId);
      if (prior) {
        if (prior.cardId !== card.id || prior.account !== command.account) throw new ListingError("Bu işlem numarası başka bir ürün için kullanıldı.", 409);
        return ok({repeated: true, result: prior.result});
      }
      const preview = listingPreview(command.account, card, matches(command.account, card.sku));
      if (preview.token !== command.token) return ok({stale: true, preview, error: listingMessages.stale}, 409);
      if (preview.kind === "update" && preview.unchanged) throw new ListingError(listingMessages.unchanged, 409);
      let product: MemoryShopProduct;
      if (preview.kind === "update") {
        product = shop(command.account).find(p => p.id === preview.productId)!;
        product.title = preview.newTitle;
      } else {
        const n = d.newId().replace(/\D/g, "").slice(0, 10) || String(shop(command.account).length + 1);
        product = {id: "gid://shopify/Product/" + n, title: preview.newTitle, status: "DRAFT", variantsCount: 1, handle: draftHandle(command.requestId),
          variants: [{id: "gid://shopify/ProductVariant/" + n, sku: card.sku}]};
        shop(command.account).push(product);
      }
      const result: ListingResult = {kind: preview.kind, account: command.account, productId: product.id, title: product.title, status: product.status, sku: card.sku};
      ops.set(command.requestId, {account: command.account, cardId: card.id, result});
      return ok({result});
    }),
  };
}

/**
 * Örnek Shopify mağazası: 5'li maket bıçağı tek varyantlı mevcut ürün (eski başlık), cıvata M10 iki varyantlı tek ürün
 * (çok varyant engeli). Diğer SKU'lar mağazada yoktur (taslak oluşturma).
 */
export const sampleShopProducts = (): MemoryShopProduct[] => [
  {id: "gid://shopify/Product/9120001", title: "Maket bıçağı 18mm 5 li", status: "ACTIVE", variantsCount: 1, handle: "maket-bicagi-18mm",
    variants: [{id: "gid://shopify/ProductVariant/9120101", sku: "0105-0001-18-PAK5"}]},
  {id: "gid://shopify/Product/9120002", title: "Altıbaşlı cıvata M10", status: "ACTIVE", variantsCount: 2, handle: "civata-m10",
    variants: [{id: "gid://shopify/ProductVariant/9120201", sku: "0401-0001-M10X30-PAK10"}, {id: "gid://shopify/ProductVariant/9120202", sku: "0401-0001-M10X40-PAK10"}]},
];
