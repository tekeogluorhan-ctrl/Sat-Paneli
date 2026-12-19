import { getD1 } from "@/db";
import {
  draftHandle, ListingError, listingMessages, listingPreview,
  type ListingCard, type ListingCommand, type ListingMatch, type ListingPreview, type ListingProduct, type ListingReply, type ListingResult,
} from "./listing-title";
import { skuProblem, standardName } from "./product-structure";
import { readStructure } from "./product-structure-store";
import { PanelError } from "./provider-http";
import { ShopifyRejected, shopifyListing, type ShopifyListing } from "./shopify-listing";
import { listingCredentials, listingStores } from "./storage";
import { testPause } from "./stock-store";

/**
 * Shopify ilan başlığı (#120), Worker tarafı. Her sorgu oturum sahibine (`owner`) bağlıdır: kart, sınıflandırma, mağaza ve
 * işlem kaydı başka hesaptan okunmaz. Hedef mağaza ve Shopify ürün/varyant kimliği istemciden alınmaz, sunucuda canlı okunur;
 * istemci yalnız önizleme kimliğini (`token`) ve istek kimliğini (`requestId`) taşır.
 *
 * Tekrar güvenliği (`listing_title_ops`):
 * - Aynı istek kimliği: tamamlanmışsa önceki sonuç döner (`repeated`), çözülmemişse Shopify'dan doğrulanır; yeniden gönderilmez.
 * - Aynı mağaza + kart için çözülmemiş taslak oluşturma varken yeni gönderim yapılmaz (kısmi tekil indeks); önce doğrulanır.
 * - Belirsiz yanıt (ağ, 5xx, okunamayan yanıt): taslak kararlı adresiyle (`handle`) aranır. Bulunursa tamamlanır; bulunmazsa
 *   kısa bekleme (`settle`) dolana kadar "doğrulanıyor" kalır, sonra başarısız sayılır ve yeni önizleme açılabilir.
 * - Shopify arama dizini gecikse de yerelde tamamlanmış taslak eşleşmeye eklenir (ikinci ilan açılmaz).
 */
const settle = 60_000;
type OpState = "sending" | "uncertain" | "partial" | "done" | "failed";
type Op = {requestId: string; kind: "update" | "create"; account: string; productId: string; sku: string; handle: string | null; oldTitle: string | null;
  newTitle: string; shopifyProductId: string | null; shopifyVariantId: string | null; state: OpState; message: string | null; createdAt: number; updatedAt: number};
const opColumns = `request_id AS requestId, kind, account, product_id AS productId, sku, handle, old_title AS oldTitle, new_title AS newTitle,
  shopify_product_id AS shopifyProductId, shopify_variant_id AS shopifyVariantId, state, message, created_at AS createdAt, updated_at AS updatedAt`;

/** Kart, SKU ve standart ad (yalnız sahibin yapısından; sınıflandırma incelemedeyse ad kesin değildir). */
export async function listingCard(owner: string, productId: string): Promise<{card: ListingCard | null; name: string; sku: string; problem: string | null}> {
  const s = await readStructure(owner);
  const card = s.cards.find(c => c.id === productId);
  if (!card) throw new ListingError("Fiziki kart bulunamadı.", 404);
  const k = s.skus.find(x => x.productId === productId);
  const problem = !card.sku.trim() ? listingMessages.noSku : !k ? listingMessages.notClassified
    : k.status === "review" || skuProblem(s, k) ? listingMessages.review : null;
  return {card: problem ? null : {id: card.id, sku: card.sku, standardName: standardName(s, k!)}, name: card.name, sku: card.sku, problem};
}

async function readOp(owner: string, requestId: string) {
  return getD1().prepare(`SELECT ${opColumns} FROM listing_title_ops WHERE owner=? AND request_id=?`).bind(owner, requestId).first<Op>();
}
async function openCreate(owner: string, account: string, productId: string) {
  return getD1().prepare(`SELECT ${opColumns} FROM listing_title_ops WHERE owner=? AND channel='shopify' AND account=? AND product_id=? AND kind='create'
    AND state IN ('sending','uncertain','partial') LIMIT 1`).bind(owner, account, productId).first<Op>();
}
async function doneCreates(owner: string, account: string, productId: string) {
  return (await getD1().prepare(`SELECT ${opColumns} FROM listing_title_ops WHERE owner=? AND channel='shopify' AND account=? AND product_id=? AND kind='create'
    AND state='done' AND shopify_product_id IS NOT NULL ORDER BY updated_at DESC LIMIT 3`).bind(owner, account, productId).all<Op>()).results;
}
async function setOp(owner: string, requestId: string, state: OpState, fields: {message?: string | null; shopifyProductId?: string | null; shopifyVariantId?: string | null} = {}) {
  await getD1().prepare(`UPDATE listing_title_ops SET state=?, message=COALESCE(?, message), shopify_product_id=COALESCE(?, shopify_product_id),
    shopify_variant_id=COALESCE(?, shopify_variant_id), updated_at=? WHERE owner=? AND request_id=?`)
    .bind(state, fields.message ?? null, fields.shopifyProductId ?? null, fields.shopifyVariantId ?? null, Date.now(), owner, requestId).run();
}
const resultOf = (op: Op, product: Pick<ListingProduct, "id" | "title" | "status">): ListingResult =>
  ({kind: op.kind, account: op.account, productId: product.id, title: product.title, status: product.status, sku: op.sku});

/** Sağlayıcı işlemi kesin reddetti mi (4xx, kullanıcı hatası); değilse yanıt belirsizdir (gönderilmiş olabilir). */
const rejected = (e: unknown) => e instanceof ShopifyRejected || (e instanceof PanelError && e.status < 500);

/** Canlı SKU eşleşmesi + yerelde tamamlanmış taslaklar (arama dizini gecikmesine karşı). */
async function liveMatches(owner: string, account: string, card: ListingCard, api: ShopifyListing): Promise<ListingMatch[]> {
  const found = await api.bySku(card.sku);
  for (const op of await doneCreates(owner, account, card.id)) {
    if (found.some(m => m.product.id === op.shopifyProductId)) continue;
    const p = await api.byId(op.shopifyProductId!);
    const v = p?.variants.find(x => x.sku.trim() === card.sku.trim());
    if (p && v) found.push({variant: v, product: p});
  }
  return found;
}

/** Çözülmemiş taslak oluşturmayı Shopify'dan doğrular; asla yeniden göndermez. */
async function resolveCreate(owner: string, op: Op, api: ShopifyListing): Promise<{state: "done"; result: ListingResult} | {state: "pending" | "failed"}> {
  const product = op.shopifyProductId ? await api.byId(op.shopifyProductId) : await api.byHandle(op.handle!);
  if (!product) {
    if (op.state === "partial" || Date.now() - op.updatedAt > settle) {
      await setOp(owner, op.requestId, "failed", {message: "Shopify'da taslak bulunamadı."});
      return {state: "failed"};
    }
    return {state: "pending"};
  }
  const variant = product.variants[0];
  if (product.variantsCount !== 1 || !variant) {
    await setOp(owner, op.requestId, "failed", {message: listingMessages.multiVariant(product.variantsCount), shopifyProductId: product.id});
    return {state: "failed"};
  }
  await setOp(owner, op.requestId, "partial", {shopifyProductId: product.id, shopifyVariantId: variant.id});
  if (variant.sku.trim() !== op.sku) await api.setSku(product.id, variant.id, op.sku);
  await setOp(owner, op.requestId, "done");
  return {state: "done", result: resultOf(op, product)};
}

async function api(owner: string, account: string) {
  const c = await listingCredentials(owner, account);
  if (!c) throw new ListingError(listingMessages.noStore, 404);
  return shopifyListing(c);
}

export async function readListing(owner: string, productId: string): Promise<ListingReply> {
  const {card, name, sku, problem} = await listingCard(owner, productId);
  return {stores: await listingStores(owner), card: {id: productId, sku, name, standardName: card?.standardName ?? null, problem}};
}

export async function previewListing(owner: string, command: Extract<ListingCommand, {action: "preview"}>): Promise<ListingReply> {
  const {card, problem} = await listingCard(owner, command.product);
  if (!card) throw new ListingError(problem!);
  const shop = await api(owner, command.account);
  const open = await openCreate(owner, command.account, card.id);
  if (open) {
    const r = await resolveCreate(owner, open, shop);
    if (r.state === "pending") return {pending: true, error: listingMessages.pending};
  }
  return {preview: listingPreview(command.account, card, await liveMatches(owner, command.account, card, shop))};
}

export async function applyListing(owner: string, command: Extract<ListingCommand, {action: "apply"}>): Promise<{status: number; body: ListingReply}> {
  const {card, problem} = await listingCard(owner, command.product);
  if (!card) throw new ListingError(problem!);
  const shop = await api(owner, command.account);
  const prior = await readOp(owner, command.requestId);
  if (prior) {
    if (prior.productId !== card.id || prior.account !== command.account) throw new ListingError("Bu işlem numarası başka bir ürün için kullanıldı.", 409);
    if (prior.state === "done") {
      const p = prior.shopifyProductId ? await shop.byId(prior.shopifyProductId) : null;
      return {status: 200, body: {repeated: true, result: resultOf(prior, p ?? {id: prior.shopifyProductId ?? "", title: prior.newTitle, status: ""})}};
    }
    if (prior.state === "failed") throw new ListingError((prior.message ? prior.message + " " : "") + listingMessages.failed, 409);
    if (prior.kind === "update") throw new ListingError("Önceki başlık güncellemesinin sonucu doğrulanamadı. Yeniden önizleyin.", 409);
    const r = await resolveCreate(owner, prior, shop);
    if (r.state === "done") return {status: 200, body: {repeated: true, result: r.result}};
    if (r.state === "pending") return {status: 409, body: {pending: true, error: listingMessages.pending}};
    throw new ListingError("Shopify'da taslak oluşmadı. " + listingMessages.failed, 409);
  }
  const open = await openCreate(owner, command.account, card.id);
  if (open && (await resolveCreate(owner, open, shop)).state === "pending") return {status: 409, body: {pending: true, error: listingMessages.pending}};
  const preview = listingPreview(command.account, card, await liveMatches(owner, command.account, card, shop));
  if (preview.token !== command.token) return {status: 409, body: {stale: true, preview, error: listingMessages.stale}};
  if (preview.kind === "update" && preview.unchanged) throw new ListingError(listingMessages.unchanged, 409);
  // Test kancası (yalnız PANEL_TEST_HOOKS): önizleme doğrulandıktan sonra, yazmadan önce bekletilir (yarış testi).
  await testPause("listing_apply");
  return preview.kind === "update" ? applyUpdate(owner, command.requestId, preview, shop) : applyCreate(owner, command.requestId, preview, shop);
}

async function insertOp(owner: string, requestId: string, p: ListingPreview, handle: string | null) {
  const now = Date.now();
  await getD1().prepare(`INSERT INTO listing_title_ops (owner,request_id,kind,channel,account,product_id,sku,handle,old_title,new_title,shopify_product_id,
    shopify_variant_id,state,message,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'sending',NULL,?,?)`)
    .bind(owner, requestId, p.kind, "shopify", p.account, p.cardId, p.sku, handle, p.kind === "update" ? p.oldTitle : null, p.newTitle,
      p.kind === "update" ? p.productId : null, p.kind === "update" ? p.variantId : null, now, now).run();
}

async function applyUpdate(owner: string, requestId: string, p: Extract<ListingPreview, {kind: "update"}>, shop: ShopifyListing) {
  await insertOp(owner, requestId, p, null);
  const op = (await readOp(owner, requestId))!;
  let product: ListingProduct;
  try { product = await shop.setTitle(p.productId, p.newTitle); }
  catch (e) {
    await setOp(owner, requestId, rejected(e) ? "failed" : "uncertain", {message: e instanceof Error ? e.message.slice(0, 300) : null});
    if (rejected(e)) throw e;
    throw new PanelError("Shopify yanıtı alınamadı; başlığın güncellenip güncellenmediği doğrulanamadı. Yeniden önizleyip Shopify'daki güncel başlığı kontrol edin.", 502);
  }
  if (product.title !== p.newTitle) {
    await setOp(owner, requestId, "failed", {message: listingMessages.readBack});
    throw new PanelError(listingMessages.readBack, 502);
  }
  await setOp(owner, requestId, "done");
  return {status: 200, body: {result: resultOf(op, product)} as ListingReply};
}

async function applyCreate(owner: string, requestId: string, p: Extract<ListingPreview, {kind: "create"}>, shop: ShopifyListing) {
  const handle = draftHandle(requestId);
  try { await insertOp(owner, requestId, p, handle); }
  catch (e) {
    // Aynı mağaza + kart için çözülmemiş oluşturma başka bir istekte başladı (kısmi tekil indeks): ikinci gönderim yok.
    if (/UNIQUE|constraint/i.test(String((e as Error)?.message))) return {status: 409, body: {pending: true, error: listingMessages.pending} as ListingReply};
    throw e;
  }
  const op = (await readOp(owner, requestId))!;
  let product: ListingProduct;
  try { product = await shop.createDraft(p.newTitle, handle); }
  catch (e) {
    if (rejected(e)) {
      await setOp(owner, requestId, "failed", {message: e instanceof Error ? e.message.slice(0, 300) : null});
      throw e;
    }
    await setOp(owner, requestId, "uncertain", {message: e instanceof Error ? e.message.slice(0, 300) : null});
    return {status: 409, body: {pending: true, error: listingMessages.pending} as ListingReply};
  }
  const r = await (async () => {
    try { return await resolveCreate(owner, {...op, state: "partial", shopifyProductId: product.id}, {...shop, byId: async () => product}); }
    catch (e) {
      // Taslak açıldı ama SKU yazılamadı: kayıt `partial` kalır; tekrar deneme yalnız SKU'yu tamamlar (ikinci ürün açmaz).
      await setOp(owner, requestId, "partial", {message: e instanceof Error ? e.message.slice(0, 300) : null, shopifyProductId: product.id});
      throw new PanelError("Shopify taslağı oluşturuldu ama SKU yazılamadı. Aynı işlemi tekrar deneyin; yeni ürün açılmaz, yalnız SKU tamamlanır.", 502);
    }
  })();
  if (r.state !== "done") throw new PanelError(listingMessages.failed, 502);
  return {status: 200, body: {result: r.result} as ListingReply};
}
