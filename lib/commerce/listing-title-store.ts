import { getD1 } from "@/db";
import {
  cardContext, draftHandle, ListingError, listingMessages, listingPreview,
  type CardContext, type ListingCard, type ListingCommand, type PendingCreate, type ListingMatch, type ListingPreview, type ListingProduct, type ListingReply, type ListingResult,
} from "./listing-title";
import { view } from "./product-structure";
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
 * İnceleme 7864670778 kuralları:
 * - Önizleme yalnız okur: Shopify'a ve `listing_title_ops`'a yazmaz. Bekleyen taslak varsa yalnız durumu bildirir.
 * - Bekleyen taslağın SKU'su ve işlem durumunun ilerlemesi yalnız açık onaylı devam (`resume`) veya aynı işlem numarasıyla
 *   tekrar (`apply`) yolunda yazılır.
 * - Başlık güncellemesi hedef Shopify ürünü başına sıralanır (`listing_title_ops_writing` kısmi tekil indeksi: yazım sürerken
 *   ikinci yazım 409). Kilit alındıktan sonra, mutasyondan hemen önce önizleme canlı veriden yeniden üretilir (ürün, varyant,
 *   SKU, tek varyant koşulu, eski başlık); kimlik tutmazsa yazılmaz. Shopify `productUpdate` koşullu (karşılaştır-yaz) güncelleme
 *   sunmaz: son okuma ile mutasyon arasındaki milisaniyelik pencerede panel dışından (Shopify yöneticisi veya başka uygulama)
 *   yapılan değişiklik engellenemez; yanıttaki başlık yine doğrulanır.
 * - Belirsiz taslak oluşturma süre dolmasıyla veya boş bir Shopify okumasıyla başarısız sayılmaz; aynı mağaza + kart için
 *   açık kaldıkça (yeni işlem numarasıyla da) ikinci taslak gönderilmez. Taslak kararlı adresiyle (`handle`) bulunursa açık
 *   onayla tamamlanır. Bulunmazsa yalnız kullanıcı "oluşmadı" diye açıkça kapatabilir (`release`); kapatma anında taslak
 *   Shopify'da görünüyorsa kapatılmaz.
 * - Aynı istek kimliği tamamlanmışsa önceki sonuç döner (`repeated`).
 * - Shopify arama dizini gecikse de yerelde tamamlanmış taslak eşleşmeye eklenir (ikinci ilan açılmaz).
 */
/** Bu süreden eski "yazılıyor" başlık kilidi (çöken istek) belirsiz sayılır ve kilit bırakılır; sonuç yeniden önizlemeyle görülür. */
const lockTimeout = 120_000;
type OpState = "sending" | "uncertain" | "partial" | "done" | "failed";
type Op = {requestId: string; kind: "update" | "create"; account: string; productId: string; sku: string; handle: string | null; oldTitle: string | null;
  newTitle: string; shopifyProductId: string | null; shopifyVariantId: string | null; state: OpState; message: string | null; createdAt: number; updatedAt: number};
const opColumns = `request_id AS requestId, kind, account, product_id AS productId, sku, handle, old_title AS oldTitle, new_title AS newTitle,
  shopify_product_id AS shopifyProductId, shopify_variant_id AS shopifyVariantId, state, message, created_at AS createdAt, updated_at AS updatedAt`;

/** Kart, SKU ve standart ad (yalnız sahibin yapısından; sınıflandırma incelemedeyse ad kesin değildir). */
export async function listingCard(owner: string, productId: string): Promise<CardContext> {
  const c = cardContext(view(await readStructure(owner)), productId);
  if (!c) throw new ListingError("Fiziki kart bulunamadı.", 404);
  return c;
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

/** Bekleyen taslağın Shopify'daki durumu; yalnız okur (önizleme ve yeni işlem numarası bu yolu kullanır). */
async function inspectCreate(op: Op, api: ShopifyListing): Promise<{pending: PendingCreate; product: ListingProduct | null}> {
  const product = op.shopifyProductId ? await api.byId(op.shopifyProductId) ?? await api.byHandle(op.handle!) : await api.byHandle(op.handle!);
  return {product, pending: {requestId: op.requestId, handle: op.handle ?? "", found: !!product, productId: product?.id ?? op.shopifyProductId, createdAt: op.createdAt}};
}
const pendingReply = (p: PendingCreate): ListingReply => ({pending: true, pendingCreate: p, error: p.found ? listingMessages.pendingFound : listingMessages.pendingMissing});

/**
 * Bekleyen taslağı açık onayla tamamlar (yalnız `resume` ve aynı işlem numarasıyla `apply`). Taslak bulunursa SKU yazılır;
 * bulunmazsa kayıt açık kalır (süre veya tek boş okuma başarısızlık sayılmaz). Asla yeni ürün göndermez.
 */
async function completeCreate(owner: string, op: Op, api: ShopifyListing, known?: ListingProduct):
  Promise<{state: "done"; result: ListingResult} | {state: "pending"; pending: PendingCreate} | {state: "failed"; message: string}> {
  const seen = known ? {product: known, pending: {requestId: op.requestId, handle: op.handle ?? "", found: true, productId: known.id, createdAt: op.createdAt}}
    : await inspectCreate(op, api);
  const product = seen.product;
  if (!product) return {state: "pending", pending: seen.pending};
  const variant = product.variants[0];
  if (product.variantsCount !== 1 || !variant) {
    const message = listingMessages.multiVariant(product.variantsCount);
    await setOp(owner, op.requestId, "failed", {message, shopifyProductId: product.id});
    return {state: "failed", message};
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
  // Yalnız okur: bekleyen taslak tamamlanmaz, SKU yazılmaz, işlem kaydı değişmez.
  const open = await openCreate(owner, command.account, card.id);
  if (open) return pendingReply((await inspectCreate(open, shop)).pending);
  return {preview: listingPreview(command.account, card, await liveMatches(owner, command.account, card, shop))};
}

/** Açık onaylı devam (`resume`) veya kapatma (`release`): yalnız bu kartın bekleyen taslak oluşturma işlemi. */
export async function settleListing(owner: string, command: Extract<ListingCommand, {action: "resume" | "release"}>): Promise<{status: number; body: ListingReply}> {
  const {card, problem} = await listingCard(owner, command.product);
  if (!card) throw new ListingError(problem!);
  const shop = await api(owner, command.account);
  const op = await readOp(owner, command.requestId);
  if (!op || op.kind !== "create" || op.productId !== card.id || op.account !== command.account) throw new ListingError("Bekleyen taslak işlemi bulunamadı.", 404);
  if (op.state === "done") {
    const p = op.shopifyProductId ? await shop.byId(op.shopifyProductId) : null;
    return {status: 200, body: {repeated: true, result: resultOf(op, p ?? {id: op.shopifyProductId ?? "", title: op.newTitle, status: ""})}};
  }
  if (op.state === "failed") throw new ListingError((op.message ? op.message + " " : "") + listingMessages.failed, 409);
  if (command.action === "resume") {
    const r = await completeCreate(owner, op, shop);
    if (r.state === "done") return {status: 200, body: {result: r.result}};
    if (r.state === "failed") throw new ListingError(r.message + " " + listingMessages.failed, 409);
    return {status: 409, body: pendingReply(r.pending)};
  }
  // Kapatma: taslak şu an Shopify'da görünüyorsa kapatılmaz (ikinci taslağa yol açmaz).
  const seen = await inspectCreate(op, shop);
  if (seen.product) return {status: 409, body: {...pendingReply(seen.pending), error: listingMessages.releaseFound}};
  await getD1().prepare(`UPDATE listing_title_ops SET state='failed', message=?, updated_at=? WHERE owner=? AND request_id=? AND state IN ('sending','uncertain','partial')`)
    .bind("Kullanıcı Shopify'da oluşmadığını onayladı.", Date.now(), owner, op.requestId).run();
  return {status: 200, body: {released: true, error: undefined}};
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
    // Aynı işlem numarasıyla tekrar = açık onaylı devam: yalnız doğrular ve SKU'yu tamamlar, yeni ürün göndermez.
    const r = await completeCreate(owner, prior, shop);
    if (r.state === "done") return {status: 200, body: {repeated: true, result: r.result}};
    if (r.state === "failed") throw new ListingError(r.message + " " + listingMessages.failed, 409);
    return {status: 409, body: pendingReply(r.pending)};
  }
  // Yeni işlem numarası bekleyen taslağı aşamaz: yalnız okunur, durum bildirilir.
  const open = await openCreate(owner, command.account, card.id);
  if (open) return {status: 409, body: pendingReply((await inspectCreate(open, shop)).pending)};
  const checkedAt = Date.now();
  const preview = listingPreview(command.account, card, await liveMatches(owner, command.account, card, shop));
  if (preview.token !== command.token) return {status: 409, body: {stale: true, preview, error: listingMessages.stale}};
  if (preview.kind === "update" && preview.unchanged) throw new ListingError(listingMessages.unchanged, 409);
  // Test kancası (yalnız PANEL_TEST_HOOKS): önizleme doğrulandıktan sonra, yazmadan önce bekletilir (yarış testi).
  await testPause("listing_apply");
  if (preview.kind === "update") return applyUpdate(owner, command.requestId, preview, shop, () => liveMatches(owner, command.account, card, shop).then(m => listingPreview(command.account, card, m)));
  const created = await applyCreate(owner, command.requestId, preview, shop, checkedAt);
  if (created !== "raced") return created;
  // Önizleme doğrulandıktan sonra aynı kart için başka bir oluşturma başladı veya bitti: ikinci ürün açılmaz, güncel önizleme döner.
  const open2 = await openCreate(owner, command.account, card.id);
  if (open2) return {status: 409, body: pendingReply((await inspectCreate(open2, shop)).pending)};
  return {status: 409, body: {stale: true, preview: listingPreview(command.account, card, await liveMatches(owner, command.account, card, shop)), error: listingMessages.stale}};
}

/**
 * İşlem kaydı. Taslak oluşturmada (`since`) koşullu: önizlemenin doğrulandığı andan sonra aynı mağaza + kart için başlamış
 * (çözülmemiş veya tamamlanmış) bir oluşturma varsa satır yazılmaz ve false döner; böylece yarışta ikinci ürün açılmaz.
 */
async function insertOp(owner: string, requestId: string, p: ListingPreview, handle: string | null, since?: number) {
  const now = Date.now();
  const r = await getD1().prepare(`INSERT INTO listing_title_ops (owner,request_id,kind,channel,account,product_id,sku,handle,old_title,new_title,shopify_product_id,
    shopify_variant_id,state,message,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'sending',NULL,?,?
    WHERE ? IS NULL OR NOT EXISTS (SELECT 1 FROM listing_title_ops WHERE owner=? AND channel='shopify' AND account=? AND product_id=? AND kind='create'
      AND state<>'failed' AND created_at>=?)`)
    .bind(owner, requestId, p.kind, "shopify", p.account, p.cardId, p.sku, handle, p.kind === "update" ? p.oldTitle : null, p.newTitle,
      p.kind === "update" ? p.productId : null, p.kind === "update" ? p.variantId : null, now, now,
      since ?? null, owner, p.account, p.cardId, since ?? 0).run();
  return (r.meta?.changes ?? 0) > 0;
}

/**
 * Başlık güncellemesi: önce hedef ürün kilidi (kayıt `sending`), sonra mutasyondan hemen önce canlı yeniden önizleme
 * (`recheck`); kimlik değiştiyse yazılmaz (409 + güncel önizleme), kilit bırakılır.
 */
async function applyUpdate(owner: string, requestId: string, p: Extract<ListingPreview, {kind: "update"}>, shop: ShopifyListing,
  recheck: () => Promise<ListingPreview>) {
  const d1 = getD1();
  // Çöken bir isteğin kilidi süresiz kalmaz: eski "yazılıyor" kaydı belirsiz sayılır (sonuç yeniden önizlemeyle görülür).
  await d1.prepare(`UPDATE listing_title_ops SET state='uncertain', message='Yazım zaman aşımına uğradı.', updated_at=? WHERE owner=? AND channel='shopify'
    AND account=? AND shopify_product_id=? AND kind='update' AND state='sending' AND updated_at<?`)
    .bind(Date.now(), owner, p.account, p.productId, Date.now() - lockTimeout).run();
  try { await insertOp(owner, requestId, p, null); }
  catch (e) {
    if (/UNIQUE|constraint/i.test(String((e as Error)?.message))) throw new ListingError(listingMessages.busy, 409);
    throw e;
  }
  const op = (await readOp(owner, requestId))!;
  // Test kancası (yalnız PANEL_TEST_HOOKS): kilit alındıktan sonra bekletilir (sıralama testi).
  await testPause("listing_locked");
  let fresh: ListingPreview;
  try { fresh = await recheck(); }
  catch (e) { await setOp(owner, requestId, "failed", {message: e instanceof Error ? e.message.slice(0, 300) : null}); throw e; }
  if (fresh.token !== p.token) {
    await setOp(owner, requestId, "failed", {message: listingMessages.stale});
    return {status: 409, body: {stale: true, preview: fresh, error: listingMessages.stale} as ListingReply};
  }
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

async function applyCreate(owner: string, requestId: string, p: Extract<ListingPreview, {kind: "create"}>, shop: ShopifyListing, checkedAt: number) {
  const handle = draftHandle(requestId);
  try { if (!await insertOp(owner, requestId, p, handle, checkedAt)) return "raced" as const; }
  catch (e) {
    // Aynı mağaza + kart için çözülmemiş oluşturma başka bir istekte başladı (kısmi tekil indeks): ikinci gönderim yok.
    if (/UNIQUE|constraint/i.test(String((e as Error)?.message))) return "raced" as const;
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
    return {status: 409, body: {...pendingReply({requestId, handle, found: false, productId: null, createdAt: op.createdAt}), error: listingMessages.pending}};
  }
  const r = await (async () => {
    try { return await completeCreate(owner, {...op, state: "partial", shopifyProductId: product.id}, shop, product); }
    catch (e) {
      // Taslak açıldı ama SKU yazılamadı: kayıt `partial` kalır; tekrar deneme yalnız SKU'yu tamamlar (ikinci ürün açmaz).
      await setOp(owner, requestId, "partial", {message: e instanceof Error ? e.message.slice(0, 300) : null, shopifyProductId: product.id});
      throw new PanelError("Shopify taslağı oluşturuldu ama SKU yazılamadı. Aynı işlemi tekrar deneyin; yeni ürün açılmaz, yalnız SKU tamamlanır.", 502);
    }
  })();
  if (r.state === "failed") throw new PanelError(r.message + " " + listingMessages.failed, 502);
  if (r.state !== "done") throw new PanelError(listingMessages.failed, 502);
  return {status: 200, body: {result: r.result} as ListingReply};
}
