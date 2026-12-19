import { z } from "zod";
import type { Credentials } from "./model";
import { exactMatches, ListingError, listingMessages, type ListingMatch, type ListingProduct } from "./listing-title";
import { invalidReply, PanelError } from "./provider-http";
import { shopifyGraphQL } from "./providers";

/**
 * Shopify ilan başlığı adaptörü (#120, Worker sağlayıcı sınırı). Yalnız ürün başlığı okunur/yazılır; yeni ürün taslak (DRAFT)
 * açılır ve tek varyantına yalnız SKU yazılır. Stok, fiyat, yayın kanalı ve ürün durumu bu adaptörde değiştirilmez.
 * İzin reddi `listingMessages.noWrite` ile 422 döner; anahtar ve erişim belirteci yanıta veya hataya girmez.
 */
const product = z.object({
  id: z.string(), title: z.string(), status: z.string(),
  variantsCount: z.object({count: z.number().int().nonnegative()}),
  variants: z.object({nodes: z.array(z.object({id: z.string(), sku: z.string().nullish()}))}),
});
const toProduct = (p: z.infer<typeof product>): ListingProduct => ({id: p.id, title: p.title, status: p.status, variantsCount: p.variantsCount.count,
  variants: p.variants.nodes.map(v => ({id: v.id, sku: v.sku ?? ""}))});
const productFields = `id title status variantsCount { count } variants(first: 3) { nodes { id sku } }`;
const userErrors = z.array(z.object({field: z.array(z.string()).nullish(), message: z.string()}));

/** SKU araması sayfalıdır (#120 inceleme 7864670778): gevşek sonuçların ardındaki tam eşleşme de bulunur. */
const findBySku = `query PanelListingBySku($q: String!, $cursor: String) {
  productVariants(first: 50, after: $cursor, query: $q) { nodes { id sku product { ${productFields} } } pageInfo { hasNextPage endCursor } }
}`;
/** En çok bu kadar sayfa (50 × 10 = 500 varyant) taranır; tamamlanamayan tarama "SKU yok" sayılmaz. */
export const skuSearchPages = 10;
const productById = `query PanelListingProduct($id: ID!) { product(id: $id) { ${productFields} } }`;
const productByHandle = `query PanelListingHandle($handle: String!) { productByIdentifier(identifier: {handle: $handle}) { ${productFields} } }`;
const updateTitle = `mutation PanelListingTitle($product: ProductUpdateInput!) {
  productUpdate(product: $product) { product { ${productFields} } userErrors { field message } }
}`;
const createDraft = `mutation PanelListingDraft($product: ProductCreateInput!) {
  productCreate(product: $product) { product { ${productFields} } userErrors { field message } }
}`;
const setSku = `mutation PanelListingSku($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id sku } userErrors { field message } }
}`;

/** Sağlayıcının işlemi kesin reddettiği hata (kullanıcı hatası); belirsiz yanıttan (ağ, 5xx, okunamayan yanıt) ayrılır. */
export class ShopifyRejected extends PanelError {}

export async function shopifyListing(c: Credentials) {
  const query = await shopifyGraphQL(c);
  const run = (doc: string, variables: Record<string, unknown>) => query(doc, variables, {denied: listingMessages.noWrite});
  const parse = <T>(schema: z.ZodType<T>, data: unknown): T => {
    const r = schema.safeParse(data);
    if (!r.success) throw invalidReply();
    return r.data;
  };
  const rejected = (errors: z.infer<typeof userErrors>) =>
    new ShopifyRejected("Shopify isteği reddetti: " + errors.map(e => e.message).join(" · ").slice(0, 300), 422);
  return {
    /** SKU'su kartla birebir aynı varyantlar (Shopify araması gevşek olduğu için tam eşleşmeye süzülür). */
    async bySku(sku: string): Promise<ListingMatch[]> {
      const page = z.object({productVariants: z.object({nodes: z.array(z.object({id: z.string(), sku: z.string().nullish(), product})),
        pageInfo: z.object({hasNextPage: z.boolean(), endCursor: z.string().nullish()})})});
      const found: ListingMatch[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < skuSearchPages; i++) {
        const data: z.infer<typeof page> = parse(page, await run(findBySku, {q: "sku:" + JSON.stringify(sku), cursor}));
        found.push(...exactMatches(sku, data.productVariants.nodes.map(n => ({variant: {id: n.id, sku: n.sku ?? ""}, product: toProduct(n.product)}))));
        const next = data.productVariants.pageInfo;
        if (!next.hasNextPage) return found;
        if (!next.endCursor || next.endCursor === cursor) throw invalidReply();
        cursor = next.endCursor;
      }
      // Tarama sınırda kesildi: eşleşmenin sonraki sayfada olmadığı doğrulanamaz; yeni taslak önerilmez.
      throw new ListingError(listingMessages.searchIncomplete, 503);
    },
    async byId(id: string): Promise<ListingProduct | null> {
      const data = parse(z.object({product: product.nullable()}), await run(productById, {id}));
      return data.product ? toProduct(data.product) : null;
    },
    async byHandle(handle: string): Promise<ListingProduct | null> {
      const data = parse(z.object({productByIdentifier: product.nullable()}), await run(productByHandle, {handle}));
      return data.productByIdentifier ? toProduct(data.productByIdentifier) : null;
    },
    /** Yalnız başlık; dönen ürün Shopify'dan geri okunan durumdur. */
    async setTitle(id: string, title: string): Promise<ListingProduct> {
      const data = parse(z.object({productUpdate: z.object({product: product.nullable(), userErrors})}), await run(updateTitle, {product: {id, title}}));
      if (data.productUpdate.userErrors.length) throw rejected(data.productUpdate.userErrors);
      if (!data.productUpdate.product) throw invalidReply();
      return toProduct(data.productUpdate.product);
    },
    /** Taslak ürün: başlık, kararlı adres (handle) ve DRAFT durumu; fiyat, stok ve yayın kanalı verilmez. */
    async createDraft(title: string, handle: string): Promise<ListingProduct> {
      const data = parse(z.object({productCreate: z.object({product: product.nullable(), userErrors})}),
        await run(createDraft, {product: {title, handle, status: "DRAFT"}}));
      if (data.productCreate.userErrors.length) throw rejected(data.productCreate.userErrors);
      if (!data.productCreate.product) throw invalidReply();
      return toProduct(data.productCreate.product);
    },
    /** Tek varyantın yalnız SKU'su (stok takibi, fiyat ve adet değiştirilmez). */
    async setSku(productId: string, variantId: string, sku: string): Promise<void> {
      const data = parse(z.object({productVariantsBulkUpdate: z.object({productVariants: z.array(z.object({id: z.string(), sku: z.string().nullish()})).nullish(), userErrors})}),
        await run(setSku, {productId, variants: [{id: variantId, inventoryItem: {sku}}]}));
      if (data.productVariantsBulkUpdate.userErrors.length) throw rejected(data.productVariantsBulkUpdate.userErrors);
      if (data.productVariantsBulkUpdate.productVariants?.find(v => v.id === variantId)?.sku !== sku) throw invalidReply();
    },
  };
}
export type ShopifyListing = Awaited<ReturnType<typeof shopifyListing>>;
