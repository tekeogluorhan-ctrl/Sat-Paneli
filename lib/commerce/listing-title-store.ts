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
 * - İnceleme 7864932475: taslak işlemi sahipliklidir (`claim`). Gönderim, tamamlama ve kapatma önce koşullu geçişle sahipliği
 *   alır (`sending`); her sonraki durum yazımı aynı sahiplik koşuluyla yapılır, sahipliği kaybeden istek ilerletemez. Gönderimi
 *   veya tamamlaması süren işlem kapatılamaz, ikinci taslak açılmaz. Çöken isteğin sahipliği `staleSending` sonra devralınabilir.
 * - Tamamlamada ürün kimliği, varyant kimliği, DRAFT durumu, varyant SKU'su (boş veya aynı) ve kartın güncel SKU'su yeniden
 *   denetlenir; tutmazsa SKU yazılmaz ve işlem açık kalır (yeni taslak açılmaz).
 * - Taslak gönderiminden hemen önce, yerel sıra alındıktan sonra tam SKU araması yeniden yapılır; eşleşme oluştuysa 409 ve güncel
 *   önizleme, tarama tamamlanamadıysa hata; ikisinde de gönderim yok.
 * - Kayıtlı Shopify ürün kimliği olan işlem tek boş okumayla oluşmamış sayılmaz: kapatma için en az `missingWait` arayla ikinci
 *   boş okuma gerekir.
 * - İnceleme 7865312292: her Shopify mutasyonundan (create, SKU, başlık) hemen önce sahiplik/kilit koşullu yenilenir; devredilmiş
 *   istek yazamaz. Son kontrol panel kartını D1'den yeniden okur. Kapatmadaki geçici Shopify hatası kaydı açık durumuna döndürür.
 * - Aynı istek kimliği tamamlanmışsa önceki sonuç döner (`repeated`).
 * - Shopify arama dizini gecikse de yerelde tamamlanmış taslak eşleşmeye eklenir (ikinci ilan açılmaz).
 */
/** Bu süreden eski "yazılıyor" başlık kilidi (çöken istek) belirsiz sayılır ve kilit bırakılır; sonuç yeniden önizlemeyle görülür. */
const lockTimeout = 120_000;
/** Taslak gönderimi/tamamlaması bu süreden uzun "sending" kalırsa istek çökmüş sayılır; sahiplik devralınabilir (Shopify isteği 18 sn'de zaman aşımına uğrar). */
const staleSending = 300_000;
/** Kayıtlı ürün kimliği olan işlemi kapatmak için iki boş okuma arasındaki en kısa süre. */
const missingWait = 60_000;
type OpState = "sending" | "uncertain" | "partial" | "done" | "failed";
type Op = {requestId: string; kind: "update" | "create"; account: string; productId: string; sku: string; handle: string | null; oldTitle: string | null;
  newTitle: string; shopifyProductId: string | null; shopifyVariantId: string | null; state: OpState; message: string | null; createdAt: number; updatedAt: number;
  claim: string | null; missingSince: number | null};
const opColumns = `request_id AS requestId, kind, account, product_id AS productId, sku, handle, old_title AS oldTitle, new_title AS newTitle,
  shopify_product_id AS shopifyProductId, shopify_variant_id AS shopifyVariantId, state, message, created_at AS createdAt, updated_at AS updatedAt,
  claim, missing_since AS missingSince`;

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
/** Taslak işleminin sahipliğini alır: yalnız açık ve şu an sürmeyen (`uncertain`, `partial`) veya çökmüş (`sending`, eski) kayıt. */
async function claimOp(owner: string, requestId: string, claim: string) {
  const now = Date.now();
  const r = await getD1().prepare(`UPDATE listing_title_ops SET state='sending', claim=?, updated_at=? WHERE owner=? AND request_id=? AND kind='create'
    AND (state IN ('uncertain','partial') OR (state='sending' AND updated_at<?))`).bind(claim, now, owner, requestId, now - staleSending).run();
  return (r.meta?.changes ?? 0) > 0;
}
const lostClaim = () => new ListingError("Bu taslak işlemi başka bir istekte ilerletildi; durum değişmedi. Yeniden doğrulayın.", 409);
/** Sahiplik koşuluyla durum yazımı; sahiplik kaybedildiyse yazmaz ve hata verir. `keep`: sahiplik bırakılmaz (`sending` kalır). */
async function moveOp(owner: string, requestId: string, claim: string, state: OpState,
  fields: {message?: string | null; shopifyProductId?: string | null; shopifyVariantId?: string | null; missingSince?: number | null} = {}) {
  const r = await getD1().prepare(`UPDATE listing_title_ops SET state=?, message=COALESCE(?, message), shopify_product_id=COALESCE(?, shopify_product_id),
    shopify_variant_id=COALESCE(?, shopify_variant_id), missing_since=CASE WHEN ?=1 THEN ? ELSE missing_since END, updated_at=?
    WHERE owner=? AND request_id=? AND claim=? AND state='sending'`)
    .bind(state, fields.message ?? null, fields.shopifyProductId ?? null, fields.shopifyVariantId ?? null,
      fields.missingSince === undefined ? 0 : 1, fields.missingSince ?? null, Date.now(), owner, requestId, claim).run();
  if ((r.meta?.changes ?? 0) === 0) throw lostClaim();
}
/**
 * #120 inceleme 7865312292: Shopify mutasyonundan hemen önce sahiplik koşullu yenilenir (`updated_at` tazelenir). Sahiplik
 * devredildiyse mutasyon başlamaz; yenilenen kayıt `staleSending` dolana kadar devralınamaz, bu süre Shopify isteğinin zaman
 * aşımından (18 sn) çok uzundur. Böylece devredilmiş eski istek Shopify'a yazamaz.
 */
async function renewClaim(owner: string, requestId: string, claim: string) {
  const r = await getD1().prepare(`UPDATE listing_title_ops SET updated_at=? WHERE owner=? AND request_id=? AND claim=? AND state='sending'`)
    .bind(Date.now(), owner, requestId, claim).run();
  if ((r.meta?.changes ?? 0) === 0) throw lostClaim();
}
/** Sahiplik bırakılırken dönülecek açık durum: Shopify ürünü biliniyorsa `partial`, değilse `uncertain`. */
const openState = (op: Pick<Op, "shopifyProductId">): OpState => op.shopifyProductId ? "partial" : "uncertain";
const busyReply = (): ListingReply => ({pending: true, error: "Bu taslağın gönderimi veya tamamlaması başka bir istekte sürüyor. Bitince yeniden doğrulayın; yeni taslak açılmaz."});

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
 * Bekleyen taslağı tamamlar. Çağıran işlemin sahibidir (`claim`, durum `sending`); sahiplik her yazımda denetlenir. Taslak
 * bulunursa ürün/varyant kimliği, DRAFT durumu, varyant SKU'su ve kartın güncel SKU'su yeniden doğrulanır; yalnız hepsi
 * tutarsa (ve SKU boşsa) SKU yazılır. Bulunmazsa veya doğrulama tutmazsa işlem açık kalır (yeni taslak açılmaz). Yeni ürün göndermez.
 */
async function completeCreate(owner: string, op: Op, claim: string, api: ShopifyListing, known?: ListingProduct):
  Promise<{state: "done"; result: ListingResult} | {state: "pending"; pending: PendingCreate} | {state: "blocked"; message: string}> {
  const product = known ?? (op.shopifyProductId ? await api.byId(op.shopifyProductId) : await api.byHandle(op.handle!));
  if (!product) {
    await moveOp(owner, op.requestId, claim, openState(op));
    return {state: "pending", pending: {requestId: op.requestId, handle: op.handle ?? "", found: false, productId: op.shopifyProductId, createdAt: op.createdAt}};
  }
  const variant = product.variants[0];
  const problem = op.shopifyProductId && product.id !== op.shopifyProductId ? "Shopify ürün kimliği kayıtlı taslakla aynı değil."
    : product.status !== "DRAFT" ? `Shopify ürünü artık taslak değil (${product.status}); SKU yazılmadı.`
    : product.variantsCount !== 1 || !variant ? listingMessages.multiVariant(product.variantsCount)
    : op.shopifyVariantId && variant.id !== op.shopifyVariantId ? "Shopify varyantı kayıtlı taslakla aynı değil; SKU yazılmadı."
    : variant.sku.trim() && variant.sku.trim() !== op.sku ? `Shopify varyantına başka bir SKU (${variant.sku.trim()}) atanmış; SKU yazılmadı.`
    : null;
  if (problem) {
    // Engellenen işlem açık kalır (`partial`): aynı kart için yeni taslak açılmaz; Shopify'da düzeltilip yeniden doğrulanır.
    // İlk görülen ürün/varyant kimliği kaydedilir; sonraki doğrulamada değişirse yine yazılmaz.
    await moveOp(owner, op.requestId, claim, "partial", {message: problem, shopifyProductId: op.shopifyProductId ?? product.id,
      shopifyVariantId: op.shopifyVariantId ?? variant?.id ?? null});
    return {state: "blocked", message: problem};
  }
  // Panel kartının güncel SKU'su SKU mutasyonuna en yakın anda yeniden okunur (inceleme 7865312292).
  const cardSku = (await listingCard(owner, op.productId)).sku.trim();
  if (op.sku !== cardSku) {
    const message = `Panel kartının SKU'su değişti (${op.sku} → ${cardSku}); SKU yazılmadı.`;
    await moveOp(owner, op.requestId, claim, "partial", {message, shopifyProductId: op.shopifyProductId ?? product.id, shopifyVariantId: op.shopifyVariantId ?? variant.id});
    return {state: "blocked", message};
  }
  await moveOp(owner, op.requestId, claim, "sending", {shopifyProductId: product.id, shopifyVariantId: variant.id});
  if (!variant.sku.trim()) {
    await renewClaim(owner, op.requestId, claim);
    await api.setSku(product.id, variant.id, op.sku);
  }
  await moveOp(owner, op.requestId, claim, "done", {message: null});
  return {state: "done", result: resultOf(op, product)};
}
/**
 * #120 inceleme 7865498041: son Shopify SKU taraması sürerken panel kartı değişebilir. Mutasyondan hemen önce kart D1'den
 * yeniden okunur ve önizlemenin kurulduğu bağlamla (SKU, sınıflandırma, standart ad) karşılaştırılır. Değiştiyse eski SKU'nun
 * tarama sonucu yeni SKU için kullanılmaz: Shopify'a yazılmaz, yeni önizleme istenir.
 */
const cardMoved = "Shopify taraması sürerken panel kartının SKU'su, sınıflandırması veya standart adı değişti; Shopify'a yazılmadı. Yeniden önizleyin.";
async function cardStill(owner: string, p: Pick<ListingPreview, "cardId" | "sku" | "newTitle">) {
  const now = await listingCard(owner, p.cardId);
  return !!now.card && now.card.sku === p.sku && now.card.standardName === p.newTitle;
}

const blockedError = (message: string) => new ListingError(message + " Shopify'da düzeltip (taslak, tek varyant, SKU boş veya aynı) yeniden doğrulayın; yeni taslak açılmaz.", 409);

/** Açık onaylı devam: sahipliği alır, tamamlamayı dener; süren işlem varsa beklenir (yeni gönderim yok). */
async function resumeCreate(owner: string, op: Op, api: ShopifyListing, repeated: boolean): Promise<{status: number; body: ListingReply}> {
  const claim = crypto.randomUUID();
  if (!await claimOp(owner, op.requestId, claim)) {
    const now = await readOp(owner, op.requestId);
    if (now?.state === "done") return {status: 200, body: {repeated: true, result: resultOf(now, {id: now.shopifyProductId ?? "", title: now.newTitle, status: "DRAFT"})}};
    return {status: 409, body: busyReply()};
  }
  let r: Awaited<ReturnType<typeof completeCreate>>;
  try { r = await completeCreate(owner, {...op, claim}, claim, api); }
  catch (e) {
    // Shopify okuması/SKU yazımı belirsiz kaldı: sahiplik bırakılır, işlem açık kalır.
    await moveOp(owner, op.requestId, claim, openState((await readOp(owner, op.requestId)) ?? op), {message: e instanceof Error ? e.message.slice(0, 300) : null}).catch(() => {});
    throw e;
  }
  if (r.state === "done") return {status: 200, body: {result: r.result, ...(repeated ? {repeated: true} : {})}};
  if (r.state === "blocked") throw blockedError(r.message);
  return {status: 409, body: pendingReply(r.pending)};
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
  if (open) {
    const reply = pendingReply((await inspectCreate(open, shop)).pending);
    // Tamamlaması engellenmiş işlemin nedeni (ör. ürün artık taslak değil) önizlemede de gösterilir.
    return open.state === "partial" && open.message ? {...reply, error: open.message + " " + listingMessages.pendingFound} : reply;
  }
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
  if (command.action === "resume") return resumeCreate(owner, op, shop, false);
  // Kapatma: önce sahiplik (gönderimi veya tamamlaması süren işlem kapatılamaz), sonra Shopify okuması.
  const claim = crypto.randomUUID();
  if (!await claimOp(owner, op.requestId, claim)) return {status: 409, body: busyReply()};
  let product: ListingProduct | null;
  try { product = op.shopifyProductId ? await shop.byId(op.shopifyProductId) ?? await shop.byHandle(op.handle!) : await shop.byHandle(op.handle!); }
  catch (e) {
    // Geçici Shopify hatası (inceleme 7865312292): kayıt önceki açık durumuna döner, sahiplik bırakılır, önceki doğrulama bilgisi
    // (`missing_since`) korunur; sağlayıcı toparlanınca hemen yeniden doğrulanabilir.
    await moveOp(owner, op.requestId, claim, openState(op));
    throw e;
  }
  if (product) {
    await moveOp(owner, op.requestId, claim, openState(op), {missingSince: null});
    return {status: 409, body: {...pendingReply({requestId: op.requestId, handle: op.handle ?? "", found: true, productId: product.id, createdAt: op.createdAt}),
      error: listingMessages.releaseFound}};
  }
  // Kayıtlı Shopify ürünü olan işlem tek boş okumayla oluşmamış sayılmaz: en az `missingWait` arayla ikinci boş okuma gerekir.
  if (op.shopifyProductId && (op.missingSince === null || Date.now() - op.missingSince < missingWait)) {
    await moveOp(owner, op.requestId, claim, openState(op), {missingSince: op.missingSince ?? Date.now()});
    throw new ListingError("Kayıtlı Shopify ürünü şu an okunamadı. Tek okuma yeterli değil; en az bir dakika sonra yeniden doğrulayıp kapatın.", 409);
  }
  await moveOp(owner, op.requestId, claim, "failed", {message: "Kullanıcı Shopify'da oluşmadığını onayladı."});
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
    return resumeCreate(owner, prior, shop, true);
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
  // Son kontrol (inceleme 7865312292): yazım sırası alındıktan sonra panel kartı (SKU, sınıflandırma, standart ad) D1'den
  // yeniden okunur ve önizleme canlı Shopify verisiyle yeniden üretilir; kart değiştiyse kimlik tutmaz, Shopify'a yazılmaz.
  const recheck = async () => {
    const now = await listingCard(owner, command.product);
    if (!now.card) throw new ListingError(now.problem! + " Önizlemeden sonra kart değişti; Shopify'a yazılmadı.", 409);
    return listingPreview(command.account, now.card, await liveMatches(owner, command.account, now.card, shop));
  };
  if (preview.kind === "update") return applyUpdate(owner, command.requestId, preview, shop, recheck);
  const created = await applyCreate(owner, command.requestId, preview, shop, checkedAt, recheck);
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
async function insertOp(owner: string, requestId: string, p: ListingPreview, handle: string | null, since?: number, claim?: string) {
  const now = Date.now();
  const r = await getD1().prepare(`INSERT INTO listing_title_ops (owner,request_id,kind,channel,account,product_id,sku,handle,old_title,new_title,shopify_product_id,
    shopify_variant_id,state,message,created_at,updated_at,claim) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'sending',NULL,?,?,?
    WHERE ? IS NULL OR NOT EXISTS (SELECT 1 FROM listing_title_ops WHERE owner=? AND channel='shopify' AND account=? AND product_id=? AND kind='create'
      AND state<>'failed' AND created_at>=?)`)
    .bind(owner, requestId, p.kind, "shopify", p.account, p.cardId, p.sku, handle, p.kind === "update" ? p.oldTitle : null, p.newTitle,
      p.kind === "update" ? p.productId : null, p.kind === "update" ? p.variantId : null, now, now, claim ?? null,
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
  // Test kancası: son kontrolden sonra, Shopify mutasyonundan önce (kilit devri testi).
  await testPause("listing_title_send");
  // Kilit süresi dolup başka istek devraldıysa (kayıt artık `sending` değil) eski istek Shopify'a yazmaz.
  const lease = await getD1().prepare(`UPDATE listing_title_ops SET updated_at=? WHERE owner=? AND request_id=? AND kind='update' AND state='sending'`)
    .bind(Date.now(), owner, requestId).run();
  if ((lease.meta?.changes ?? 0) === 0) throw new ListingError("Bu başlık güncellemesinin kilidi zaman aşımıyla başka bir isteğe geçti; Shopify'a yazılmadı. Yeniden önizleyin.", 409);
  if (!await cardStill(owner, p)) {
    await setOp(owner, requestId, "failed", {message: cardMoved});
    return {status: 409, body: {stale: true, error: cardMoved} as ListingReply};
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

/**
 * Yeni taslak: önce yerel sıra (koşullu kayıt + kısmi tekil indeks, sahiplik bu istekte), sonra Shopify mutasyonundan hemen
 * önce tam SKU aramasıyla yeniden önizleme. Eşleşme oluştuysa 409 + güncel önizleme; arama tamamlanamadıysa hata; ikisinde de
 * gönderim yok ve kayıt kapanır (`failed`, Shopify'a hiçbir şey gitmedi).
 */
async function applyCreate(owner: string, requestId: string, p: Extract<ListingPreview, {kind: "create"}>, shop: ShopifyListing, checkedAt: number,
  recheck: () => Promise<ListingPreview>) {
  const handle = draftHandle(requestId), claim = crypto.randomUUID();
  try { if (!await insertOp(owner, requestId, p, handle, checkedAt, claim)) return "raced" as const; }
  catch (e) {
    // Aynı mağaza + kart için çözülmemiş oluşturma başka bir istekte başladı (kısmi tekil indeks): ikinci gönderim yok.
    if (/UNIQUE|constraint/i.test(String((e as Error)?.message))) return "raced" as const;
    throw e;
  }
  const op = (await readOp(owner, requestId))!;
  // Test kancası (yalnız PANEL_TEST_HOOKS): yerel sıra alındıktan sonra, son taramadan önce bekletilir.
  await testPause("listing_locked");
  let fresh: ListingPreview;
  try { fresh = await recheck(); }
  catch (e) { await moveOp(owner, requestId, claim, "failed", {message: e instanceof Error ? e.message.slice(0, 300) : null}); throw e; }
  if (fresh.token !== p.token) {
    await moveOp(owner, requestId, claim, "failed", {message: listingMessages.stale});
    return {status: 409, body: {stale: true, preview: fresh, error: listingMessages.stale} as ListingReply};
  }
  // Test kancası: son taramadan sonra, Shopify gönderiminden önce (gönderim süren işlemin kapatılamadığını sınar).
  await testPause("listing_send");
  // Sahiplik mutasyondan hemen önce koşullu yenilenir; devredildiyse create gönderilmez.
  await renewClaim(owner, requestId, claim);
  if (!await cardStill(owner, p)) {
    await moveOp(owner, requestId, claim, "failed", {message: cardMoved});
    return {status: 409, body: {stale: true, error: cardMoved} as ListingReply};
  }
  let product: ListingProduct;
  try { product = await shop.createDraft(p.newTitle, handle); }
  catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 300) : null;
    if (rejected(e)) { await moveOp(owner, requestId, claim, "failed", {message}); throw e; }
    await moveOp(owner, requestId, claim, "uncertain", {message});
    return {status: 409, body: {...pendingReply({requestId, handle, found: false, productId: null, createdAt: op.createdAt}), error: listingMessages.pending}};
  }
  // Ürün açıldı: kimlik hemen kaydedilir (sahiplik korunur), sonra aynı doğrulamayla SKU tamamlanır.
  await moveOp(owner, requestId, claim, "sending", {shopifyProductId: product.id, shopifyVariantId: product.variants[0]?.id ?? null});
  let r: Awaited<ReturnType<typeof completeCreate>>;
  try { r = await completeCreate(owner, {...op, shopifyProductId: product.id, shopifyVariantId: product.variants[0]?.id ?? null}, claim, shop, product); }
  catch (e) {
    // Taslak açıldı ama SKU yazılamadı: kayıt `partial` kalır; açık devam yalnız SKU'yu tamamlar (ikinci ürün açmaz).
    await moveOp(owner, requestId, claim, "partial", {message: e instanceof Error ? e.message.slice(0, 300) : null}).catch(() => {});
    throw new PanelError("Shopify taslağı oluşturuldu ama SKU yazılamadı. Aynı işlemi tekrar deneyin; yeni ürün açılmaz, yalnız SKU tamamlanır.", 502);
  }
  if (r.state === "blocked") throw blockedError(r.message);
  if (r.state !== "done") throw new PanelError(listingMessages.failed, 502);
  return {status: 200, body: {result: r.result} as ListingReply};
}
