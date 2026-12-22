/**
 * Satın alma deposu (#114). Bütün okuma ve yazmalar doğrulanmış oturum sahibine (`owner`) sınırlıdır.
 * - Taslak: fatura başlığı ve satırları revizyon koşullu tek batch'te yazılır; stok değişmez.
 * - Stoğa dahil et: fatura durumu, yeni kartlar, alış hareketleri, bakiyeler, `received_units` ve tedarikçi eşleşmeleri #112
 *   stok yazıcısının (`commitStock`) tek D1 batch'inde yazılır. Bir satır başarısız olursa (ör. yeni kartın SKU'su kullanılıyor)
 *   bütün batch geri alınır ve fatura taslak kalır. Aynı fatura (satıcı + normalize numara) ikinci kez stoğa girmez (kısmi
 *   benzersiz dizin); çift tıklama ve eşzamanlı onay revizyon koşulu ve hareket `op_key`'iyle tek giriş yazar.
 * - Belgeler: özel R2 (`purchases/…`), #104'teki `replaceFile` sırasıyla; açma her seferinde sahiplik denetler.
 */
import { env } from "cloudflare:workers";
import { sql, type SQL } from "drizzle-orm";
import { getD1 } from "@/db";
import { maxDirectStock } from "./direct-sale";
import { maxPdfBytes, pdfFileProblem, pdfType, replaceFile, safeFileName } from "./fulfillment";
import { PanelError } from "./provider-http";
import {
  diffFieldNames, docKey, fold, postedPreview, type PostedMovement, foldPairs, invoiceKey, purchasePreview, purchaseProblems, readDifferences, searchPage,
  type ReadCompare, type ReadLine,
  type HeaderFlag, type LinkCandidate, type PurchaseCheck, type HistoryRow, type LineFlag, type LineMatch, type NewProduct, type Purchase,
  type PurchaseDraftInput, type PurchaseLine, type PurchasePlatform, type PurchaseSource, type PurchaseStatus, type PurchaseSummary,
  type SearchItem, type Supplier,
} from "./purchase";
import { readSchema, suggestionFromRead, type ReadSuggestion } from "./purchase-read";
import { istanbulDate } from "./management";
import { invoicePaymentProblem, noPayRight, resolveDue, samePayment, type DueBasis, type InvoicePayment } from "./payables";
import { invoicePaymentWrites } from "./payables-store";
import { archivedCard } from "./product-archive";
import { activeCards } from "./product-archive-store";
import { parseMoney } from "./stock-ledger";
import { newBalance, StockConflict, StockPlan, type StockBalance } from "./stock-plan";
import { commitStock, ensureBalances, guardedBatch, ledgerPreviewStatements, parseLedgerPreview, readBalances, readBalancesPreview, statement, StockReplay, testPause, type Statement } from "./stock-store";
import { ledgerPending } from "./ledger-scope";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const changedMessage = "Bu fatura başka bir oturumda değişti. Güncel taslağı açıp yeniden kaydedin.";

/** SQL tarafı `fold`: Türkçe harfler ASCII'ye katlanır, sonra küçük harf (JS `fold` ile aynı eşleme). */
export const foldSql = (column: SQL): SQL => {
  // Eşleme sabittir (kullanıcı girdisi değil); bağlı parametre yerine metin olarak yazılır (D1 sorgu başına 100 parametre).
  let out = column;
  for (const [from, to] of foldPairs) out = sql`replace(${out},${sql.raw(`'${from}'`)},${sql.raw(`'${to}'`)})`;
  return sql`lower(${out})`;
};
/** LIKE kalıbı: `%`, `_` ve `\` kaçışlı. */
const likeText = (text: string) => text.replace(/[\\%_]/g, c => "\\" + c);

// ── Okuma ──────────────────────────────────────────────────────────────────────────────────────────────────────
type InvoiceRow = {
  id: string; revision: string; status: PurchaseStatus; source: PurchaseSource; platform: PurchasePlatform | null; supplierId: string | null;
  supplierName: string | null; invoiceNo: string; invoiceDate: string | null; purchaseDate: string | null; deliveredDate: string | null;
  currency: string; stockTotal: string | null; waybillNo: string | null; waybillDate: string | null; fileName: string | null; fileSize: number | null;
  fileSha: string | null; waybillName: string | null; waybillSize: number | null; review: string; readSha: string | null; readAt: number | null;
  createdAt: number; updatedAt: number; postedAt: number | null;
  payableTotal: string | null; dueBasis: DueBasis | null; dueDays: number | null; dueDate: string | null; paymentDraft: string | null;
};
type LineRow = {
  id: string; docName: string; docCode: string; docUnit: string; units: number | null; total: string | null; productId: string | null;
  newProduct: string | null; linkMovement: string | null; movementId: string | null; review: string;
  pName: string | null; pSku: string | null; pBarcode: string | null; pVariant: string | null;
};
const invoiceColumns = sql`i.id, i.revision, i.status, i.source, i.platform, i.supplier_id AS supplierId, s.name AS supplierName,
  i.invoice_no AS invoiceNo, i.invoice_date AS invoiceDate, i.purchase_date AS purchaseDate, i.delivered_date AS deliveredDate,
  i.currency, i.stock_total AS stockTotal, i.waybill_no AS waybillNo, i.waybill_date AS waybillDate, i.file_name AS fileName,
  i.file_size AS fileSize, i.file_sha AS fileSha, i.waybill_name AS waybillName, i.waybill_size AS waybillSize, i.review,
  i.read_sha AS readSha, i.read_at AS readAt, i.created_at AS createdAt, i.updated_at AS updatedAt, i.posted_at AS postedAt,
  i.payable_total AS payableTotal, i.due_basis AS dueBasis, i.due_days AS dueDays, i.due_date AS dueDate, i.payment_draft AS paymentDraft`;

const lineOf = (r: LineRow): PurchaseLine => ({
  id: r.id, docName: r.docName, docCode: r.docCode, docUnit: r.docUnit, units: r.units, total: r.total,
  match: r.newProduct ? {new: JSON.parse(r.newProduct) as NewProduct} : r.productId ? {product: r.productId} : null,
  link: r.linkMovement, review: JSON.parse(r.review) as LineFlag[], movementId: r.movementId,
  product: r.newProduct ? {...JSON.parse(r.newProduct) as NewProduct}
    : r.productId && r.pName !== null ? {id: r.productId, name: r.pName, sku: r.pSku ?? "", barcode: r.pBarcode ?? "", variant: r.pVariant ?? ""} : null,
});
const purchaseOf = (r: InvoiceRow, lines: LineRow[]): Purchase => ({
  id: r.id, revision: r.revision, status: r.status, source: r.source, platform: r.platform, supplierId: r.supplierId, supplierName: r.supplierName,
  invoiceNo: r.invoiceNo, invoiceDate: r.invoiceDate, purchaseDate: r.purchaseDate, deliveredDate: r.deliveredDate, currency: r.currency,
  stockTotal: r.stockTotal, waybillNo: r.waybillNo, waybillDate: r.waybillDate, review: JSON.parse(r.review) as HeaderFlag[],
  file: r.fileName === null ? null : {name: r.fileName, size: r.fileSize ?? 0},
  waybill: r.waybillName === null ? null : {name: r.waybillName, size: r.waybillSize ?? 0},
  createdAt: r.createdAt, updatedAt: r.updatedAt, postedAt: r.postedAt,
  read: r.readAt === null ? null : {at: r.readAt, stale: r.readSha !== r.fileSha},
  payableTotal: r.payableTotal, dueBasis: r.dueBasis, dueDays: r.dueDays, dueDate: r.dueDate,
  payment: r.paymentDraft ? JSON.parse(r.paymentDraft) as InvoicePayment : null,
  lines: lines.map(lineOf),
});

/** Faturanın başlığı ve satırları tek batch'te (aynı görünüm). Yoksa null. */
export async function readPurchase(owner: string, id: string): Promise<Purchase | null> {
  const [head, lines] = await getD1().batch([
    statement(sql`SELECT ${invoiceColumns} FROM purchase_invoices AS i LEFT JOIN suppliers AS s ON s.owner=i.owner AND s.id=i.supplier_id
      WHERE i.owner=${owner} AND i.id=${id}`),
    statement(sql`SELECT l.id, l.doc_name AS docName, l.doc_code AS docCode, l.doc_unit AS docUnit, l.units, l.total_minor AS total,
      l.product_id AS productId, l.new_product AS newProduct, l.link_movement AS linkMovement, l.movement_id AS movementId, l.review,
      p.name AS pName, p.sku AS pSku, p.barcode AS pBarcode, p.variant AS pVariant
      FROM purchase_lines AS l LEFT JOIN direct_products AS p ON p.owner=l.owner AND p.id=l.product_id
      WHERE l.owner=${owner} AND l.invoice_id=${id} ORDER BY l.position`),
  ]);
  const row = head.results[0] as InvoiceRow | undefined;
  return row ? purchaseOf(row, lines.results as LineRow[]) : null;
}

export async function readSuppliers(owner: string): Promise<Supplier[]> {
  const {results} = await statement(sql`SELECT id, name, tax_no AS taxNo, due_days AS dueDays FROM suppliers WHERE owner=${owner} ORDER BY name_key`).all<Supplier>();
  return results;
}

export type InvoiceFilter = {status?: PurchaseStatus; supplierId?: string; platform?: PurchasePlatform; from?: string; to?: string; q?: string};
/** Faturalar listesi (en yeni önce, en çok 100). `q`: fatura no, satıcı, faturadaki ürün adı, panel ürün adı veya SKU. */
export async function listPurchases(owner: string, f: InvoiceFilter = {}): Promise<PurchaseSummary[]> {
  const where: SQL[] = [sql`i.owner=${owner}`];
  if (f.status) where.push(sql`i.status=${f.status}`);
  if (f.supplierId) where.push(sql`i.supplier_id=${f.supplierId}`);
  if (f.platform) where.push(sql`i.platform=${f.platform}`);
  if (f.from) where.push(sql`COALESCE(i.invoice_date,i.purchase_date,'')>=${f.from}`);
  if (f.to) where.push(sql`COALESCE(i.invoice_date,i.purchase_date,'')<=${f.to}`);
  const q = f.q ? fold(f.q).slice(0, 80) : "";
  if (q) {
    const like = "%" + likeText(q) + "%";
    where.push(sql`(${foldSql(sql`i.invoice_no`)} LIKE ${like} ESCAPE '\\' OR ${foldSql(sql`COALESCE(s.name,'')`)} LIKE ${like} ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM purchase_lines AS l LEFT JOIN direct_products AS p ON p.owner=l.owner AND p.id=l.product_id
        WHERE l.owner=i.owner AND l.invoice_id=i.id AND (${foldSql(sql`l.doc_name`)} LIKE ${like} ESCAPE '\\'
          OR ${foldSql(sql`COALESCE(p.name,'')`)} LIKE ${like} ESCAPE '\\' OR ${foldSql(sql`COALESCE(p.sku,'')`)} LIKE ${like} ESCAPE '\\')))`);
  }
  const {results} = await statement(sql`SELECT i.id, i.status, i.source, i.platform, s.name AS supplierName, i.invoice_no AS invoiceNo,
      i.invoice_date AS invoiceDate, i.purchase_date AS purchaseDate, i.stock_total AS total, i.file_key IS NOT NULL AS hasFile,
      (SELECT COUNT(*) FROM purchase_lines AS l WHERE l.owner=i.owner AND l.invoice_id=i.id) AS lines, i.updated_at AS updatedAt, i.posted_at AS postedAt
    FROM purchase_invoices AS i LEFT JOIN suppliers AS s ON s.owner=i.owner AND s.id=i.supplier_id
    WHERE ${sql.join(where, sql` AND `)} ORDER BY COALESCE(i.posted_at,i.updated_at) DESC LIMIT 100`).all<Omit<PurchaseSummary, "hasFile"> & {hasFile: number}>();
  return results.map(r => ({...r, hasFile: !!r.hasFile}));
}

export type HistoryFilter = {productId?: string; supplierId?: string; from?: string; to?: string; q?: string; offset?: number};
/**
 * Ürün bazında alış geçmişi: stoğa dahil edilmiş satırlar (en yeni önce, sayfa 50). `q`: ürün adı/SKU/barkod, satıcı, fatura no
 * veya faturadaki ad.
 */
export async function purchaseHistory(owner: string, f: HistoryFilter = {}): Promise<{rows: HistoryRow[]; next: number | null}> {
  const where: SQL[] = [sql`i.owner=${owner}`, sql`i.status='posted'`];
  if (f.productId) where.push(sql`l.product_id=${f.productId}`);
  if (f.supplierId) where.push(sql`i.supplier_id=${f.supplierId}`);
  if (f.from) where.push(sql`COALESCE(i.invoice_date,i.purchase_date,'')>=${f.from}`);
  if (f.to) where.push(sql`COALESCE(i.invoice_date,i.purchase_date,'')<=${f.to}`);
  const q = f.q ? fold(f.q).slice(0, 80) : "";
  if (q) {
    const like = "%" + likeText(q) + "%";
    where.push(sql`(${foldSql(sql`p.name`)} LIKE ${like} ESCAPE '\\' OR ${foldSql(sql`p.sku`)} LIKE ${like} ESCAPE '\\' OR p.barcode=${f.q!.trim()}
      OR ${foldSql(sql`COALESCE(s.name,'')`)} LIKE ${like} ESCAPE '\\' OR ${foldSql(sql`i.invoice_no`)} LIKE ${like} ESCAPE '\\'
      OR ${foldSql(sql`l.doc_name`)} LIKE ${like} ESCAPE '\\')`);
  }
  const offset = Math.max(0, Math.min(f.offset ?? 0, 100_000)), page = 50;
  const {results} = await statement(sql`SELECT i.id AS invoiceId, l.id AS lineId, i.posted_at AS postedAt, i.invoice_date AS invoiceDate,
      i.purchase_date AS purchaseDate, i.delivered_date AS deliveredDate, s.name AS supplierName, i.platform, i.source, i.invoice_no AS invoiceNo,
      l.doc_name AS docName, l.product_id AS productId, p.name AS productName, p.sku, l.units, l.total_minor AS total, l.movement_id AS movementId,
      i.file_key IS NOT NULL AS hasFile, i.waybill_key IS NOT NULL AS hasWaybill
    FROM purchase_lines AS l JOIN purchase_invoices AS i ON i.owner=l.owner AND i.id=l.invoice_id
    JOIN direct_products AS p ON p.owner=l.owner AND p.id=l.product_id
    LEFT JOIN suppliers AS s ON s.owner=i.owner AND s.id=i.supplier_id
    WHERE ${sql.join(where, sql` AND `)} ORDER BY i.posted_at DESC, l.position LIMIT ${page + 1} OFFSET ${offset}`)
    .all<Omit<HistoryRow, "hasFile" | "hasWaybill"> & {hasFile: number; hasWaybill: number}>();
  const rows = results.slice(0, page).map(r => ({...r, hasFile: !!r.hasFile, hasWaybill: !!r.hasWaybill}));
  return {rows, next: results.length > page ? offset + page : null};
}

// ── Ürün arama yardımı ─────────────────────────────────────────────────────────────────────────────────────────
/**
 * Sunucu tarafı arama: yalnız sahibin fiziki kartları, sayfa başına `searchPage` (20) kayıt. Her kelime ad, varyant, SKU veya
 * barkodda geçmeli (Türkçe harf katlamalı). Tam SKU/barkod eşleşmesi üstte, sonra SKU/barkod başı, sonra ad. Barkod metin
 * olarak karşılaştırılır (baştaki sıfırlar korunur).
 */
export async function searchProducts(owner: string, raw: string, offset = 0): Promise<{items: SearchItem[]; next: number | null}> {
  const text = raw.trim().slice(0, 100), q = fold(text);
  if (!q) return {items: [], next: null};
  const tokens = q.split(" ").filter(Boolean).slice(0, 5);
  const name = foldSql(sql`p.name`), sku = foldSql(sql`p.sku`), variant = foldSql(sql`p.variant`);
  const conditions = tokens.map(t => {
    const like = "%" + likeText(t) + "%";
    return sql`(${name} LIKE ${like} ESCAPE '\\' OR ${variant} LIKE ${like} ESCAPE '\\' OR ${sku} LIKE ${like} ESCAPE '\\' OR p.barcode LIKE ${like} ESCAPE '\\')`;
  });
  const start = Math.max(0, Math.min(offset, 10_000));
  const prefix = likeText(q) + "%", barcodePrefix = likeText(text) + "%";
  // #127 inceleme 7860849337: bakım izinli okumada defter önce güncellenir (salt okunurda yazılmaz). Adet ve defter durumu aynı
  // D1 batch'inden (aynı görünüm) okunur: açılmamış kart açılış formülünün adedini, eski kayıtları aktarılmamış kart adet yerine
  // "doğrulanmayı bekliyor" durumunu taşır.
  await ensureBalances(owner);
  // #119: sınıflandırılmışsa satış birimi ve paket içeriği (aynı sahip); sınıflandırılmamış kart yine bulunur.
  const [found, openRes, pendingRes] = await getD1().batch([statement(sql`SELECT p.id, p.name, p.sku, p.barcode, p.variant, COALESCE(b.units,0) AS units,
      (${sku}=${q} OR (p.barcode<>'' AND p.barcode=${text})) AS exact, ps.unit AS unit, COALESCE(ps.content,0) AS content
    FROM direct_products AS p LEFT JOIN stock_balances AS b ON b.owner=p.owner AND b.product_id=p.id
      LEFT JOIN product_skus AS ps ON ps.owner=p.owner AND ps.product_id=p.id
    WHERE p.owner=${owner} AND p.archived_at IS NULL AND ${sql.join(conditions, sql` AND `)}
    ORDER BY CASE WHEN ${sku}=${q} OR (p.barcode<>'' AND p.barcode=${text}) THEN 0
      WHEN ${sku} LIKE ${prefix} ESCAPE '\\' OR (p.barcode<>'' AND p.barcode LIKE ${barcodePrefix} ESCAPE '\\') THEN 1 ELSE 2 END,
      ${name}, p.variant, p.sku LIMIT ${searchPage + 1} OFFSET ${start}`), ...ledgerPreviewStatements(owner)]);
  const results = found.results as (Omit<SearchItem, "exact"> & {exact: number})[], preview = parseLedgerPreview(openRes, pendingRes);
  return {items: results.slice(0, searchPage).map(r => {
    const open = preview.opening.get(r.id), pending = preview.pending.has(r.id);
    return {...r, exact: !!r.exact, unit: r.unit ?? null, content: r.content ?? 0, units: pending ? 0 : open ? open.units : r.units,
      ...(pending ? {ledger: "pending" as const} : open ? {ledger: "opening" as const} : {})};
  }), next: results.length > searchPage ? start + searchPage : null};
}

// ── Taslak ─────────────────────────────────────────────────────────────────────────────────────────────────────
export async function saveSupplier(owner: string, id: string, name: string, taxNo: string | null): Promise<Supplier> {
  const key = fold(name);
  const existing = await statement(sql`SELECT id, name, tax_no AS taxNo, due_days AS dueDays FROM suppliers WHERE owner=${owner} AND name_key=${key}`).first<Supplier>();
  if (existing) return existing;
  await statement(sql`INSERT INTO suppliers (owner,id,name,name_key,tax_no,created_at) VALUES (${owner},${id},${name.trim()},${key},${taxNo},${Date.now()})
    ON CONFLICT DO NOTHING`).run();
  const saved = await statement(sql`SELECT id, name, tax_no AS taxNo, due_days AS dueDays FROM suppliers WHERE owner=${owner} AND name_key=${key}`).first<Supplier>();
  if (!saved) throw new PanelError("Satıcı kaydedilemedi.", 503);
  return saved;
}

/**
 * #145: taslağın yeni kurduğu bağlardan arşivdeki karta giden. Aynı satırda aynı kartla önceden kaydedilmiş bağ yeni sayılmaz:
 * arşivden önceki taslağın öteki alanları düzenlenebilir. Eski satırlar silinmeden önce değerlendirilmelidir.
 */
const newArchivedLinks = (owner: string, d: PurchaseDraftInput) => sql`FROM json_each(${JSON.stringify(
  d.lines.flatMap(l => l.match && "product" in l.match ? [{line: l.id, product: l.match.product}] : []))}) AS j
  JOIN direct_products AS p ON p.owner=${owner} AND p.id=json_extract(j.value,'$.product') AND p.archived_at IS NOT NULL
  WHERE NOT EXISTS (SELECT 1 FROM purchase_lines AS l WHERE l.owner=${owner} AND l.invoice_id=${d.id}
    AND l.id=json_extract(j.value,'$.line') AND l.product_id=p.id)`;

/** Satırların gösterdiği kartlar, bağlanan hareketler ve satıcı sahibe ait olmalı; yeni kart kimliği boş, yeni seçilen kart aktif olmalı. */
async function checkReferences(owner: string, d: PurchaseDraftInput) {
  const products = [...new Set(d.lines.flatMap(l => l.match && "product" in l.match ? [l.match.product] : []))];
  const fresh = d.lines.flatMap(l => l.match && "new" in l.match ? [l.match.new.id] : []);
  if (new Set(fresh).size !== fresh.length) throw new PanelError("Aynı yeni ürün iki satırda açılamaz; ikinci satırda açılan ürünü seçin.", 422);
  const links = d.lines.flatMap(l => l.link ? [l.link] : []);
  if (new Set(links).size !== links.length) throw new PanelError("Aynı stok girişi iki satıra bağlanamaz.", 422);
  const ids = [...products, ...fresh];
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const {results} = await statement(sql`SELECT id FROM direct_products WHERE owner=${owner} AND id IN (${sql.join(part.map(x => sql`${x}`), sql`,`)})`).all<{id: string}>();
    for (const r of results) known.add(r.id);
  }
  if (products.some(p => !known.has(p))) throw new PanelError("Seçilen ürün bulunamadı. Ürünü yeniden arayın.", 404);
  const archived = await statement(sql`SELECT p.name AS name ${newArchivedLinks(owner, d)} ORDER BY p.name LIMIT 1`).first<{name: string}>();
  if (archived) throw new PanelError(archivedCard(archived.name), 422);
  if (fresh.some(p => known.has(p))) throw new PanelError("Yeni ürün kimliği kullanılıyor. Satırı yeniden açın.", 409);
  if (d.supplierId && !await statement(sql`SELECT 1 FROM suppliers WHERE owner=${owner} AND id=${d.supplierId}`).first())
    throw new PanelError("Satıcı bulunamadı.", 404);
  for (const l of d.lines) if (l.link) {
    const pid = l.match && "product" in l.match ? l.match.product : null;
    const m = await statement(sql`SELECT 1 FROM stock_movements WHERE owner=${owner} AND id=${l.link} AND product_id=${pid}
      AND kind IN ('receipt','opening') AND source_type IN ('form','excel')`).first();
    if (!m) throw new PanelError("Bağlanacak stok girişi bulunamadı veya bu ürüne ait değil.", 404);
  }
}

const insertLine = (owner: string, invoiceId: string, l: PurchaseDraftInput["lines"][number], position: number) => statement(sql`
  INSERT INTO purchase_lines (owner,invoice_id,id,position,doc_name,doc_code,doc_unit,units,total_minor,product_id,new_product,link_movement,review)
  VALUES (${owner},${invoiceId},${l.id},${position},${l.docName},${l.docCode},${l.docUnit},${l.units},${l.total},
    ${l.match && "product" in l.match ? l.match.product : null},${l.match && "new" in l.match ? JSON.stringify(l.match.new) : null},
    ${l.link},${JSON.stringify(l.review)})`);

/**
 * Taslağı kaydeder (stok etkisi yok). Yeni taslakta `revision` null; mevcut taslakta son revizyon. Stoğa dahil edilmiş fatura
 * değiştirilemez. Satırlar bütünüyle yeniden yazılır (aynı batch). `canPay` (#148): Cari yazma yetkisi; yoksa ödeme bilgisi yalnız
 * olduğu gibi kalabilir veya kaldırılabilir.
 */
export async function saveDraft(owner: string, d: PurchaseDraftInput, canPay = false): Promise<string> {
  const payment = d.payment ?? null;
  if (payment && !canPay) {
    const held = await statement(sql`SELECT payment_draft AS p FROM purchase_invoices WHERE owner=${owner} AND id=${d.id}`).first<{p: string | null}>();
    if (!samePayment(held?.p ? JSON.parse(held.p) as InvoicePayment : null, payment)) throw new PanelError(noPayRight, 403);
  }
  await checkReferences(owner, d);
  // #137: vade son düzenlenen alandan ve fatura tarihinden yeniden türetilir; gün ile tarih çelişkili kaydedilmez.
  const {due, error} = resolveDue(d.invoiceDate, {basis: d.dueBasis ?? null, days: d.dueDays ?? null, date: d.dueDate ?? null});
  if (error) throw new PanelError(error, 422);
  const payable = d.payableTotal ?? null;
  const now = Date.now(), next = crypto.randomUUID();
  const head = {platform: d.platform, supplier: d.supplierId, no: d.invoiceNo.trim(), key: invoiceKey(d.invoiceNo)};
  const condition = d.revision === null
    ? sql`NOT EXISTS (SELECT 1 FROM purchase_invoices WHERE owner=${owner} AND id=${d.id})`
    : sql`EXISTS (SELECT 1 FROM purchase_invoices WHERE owner=${owner} AND id=${d.id} AND revision=${d.revision} AND status='draft')`;
  const write = d.revision === null
    ? statement(sql`INSERT INTO purchase_invoices (owner,id,revision,status,source,platform,supplier_id,invoice_no,invoice_key,invoice_date,purchase_date,
        delivered_date,currency,stock_total,waybill_no,waybill_date,review,created_at,updated_at,payable_total,due_basis,due_days,due_date,payment_draft)
      VALUES (${owner},${d.id},${next},'draft',${d.source},${head.platform},${head.supplier},${head.no},${head.key},${d.invoiceDate},${d.purchaseDate},
        ${d.deliveredDate},${d.currency},${d.stockTotal},${d.waybillNo},${d.waybillDate},${JSON.stringify(d.review)},${now},${now},
        ${payable},${due.dueBasis},${due.dueDays},${due.dueDate},${payment && JSON.stringify(payment)})`)
    : statement(sql`UPDATE purchase_invoices SET revision=${next},source=${d.source},platform=${head.platform},supplier_id=${head.supplier},
        invoice_no=${head.no},invoice_key=${head.key},invoice_date=${d.invoiceDate},purchase_date=${d.purchaseDate},delivered_date=${d.deliveredDate},
        currency=${d.currency},stock_total=${d.stockTotal},waybill_no=${d.waybillNo},waybill_date=${d.waybillDate},review=${JSON.stringify(d.review)},
        payable_total=${payable},due_basis=${due.dueBasis},due_days=${due.dueDays},due_date=${due.dueDate},payment_draft=${payment && JSON.stringify(payment)},
        updated_at=${now} WHERE owner=${owner} AND id=${d.id} AND revision=${d.revision}`);
  try {
    // #145: seçilen kart kayıt sırasında silindiyse taslak yazılmaz (kart silme, taslakta seçili kartı reddeder).
    const chosen = [...new Set(d.lines.flatMap(l => l.match && "product" in l.match ? [l.match.product] : []))];
    const cards = sql`(SELECT COUNT(*) FROM direct_products WHERE owner=${owner} AND id IN (SELECT value FROM json_each(${JSON.stringify(chosen)})))=${chosen.length}`;
    // Kart seçildikten sonra arşivlendiyse yeni bağ da yazılmaz; koşul bu batch'te, eski satırlar silinmeden denetlenir.
    const active = sql`NOT EXISTS (SELECT 1 ${newArchivedLinks(owner, d)})`;
    await testPause("purchase_draft");
    await guardedBatch([condition, cards, active], [write, statement(sql`DELETE FROM purchase_lines WHERE owner=${owner} AND invoice_id=${d.id}`),
      ...d.lines.map((l, i) => insertLine(owner, d.id, l, i))]);
  } catch (e) {
    if (e instanceof StockConflict) {
      const current = await statement(sql`SELECT status FROM purchase_invoices WHERE owner=${owner} AND id=${d.id}`).first<{status: string}>();
      if (current?.status === "posted") throw new PanelError("Bu fatura stoğa dahil edildi; tutarlar doğrudan değiştirilemez.", 409);
      await checkReferences(owner, d);
      throw new PanelError(changedMessage, 409);
    }
    throw e;
  }
  return next;
}

export async function deleteDraft(owner: string, id: string, revision: string) {
  const row = await statement(sql`SELECT file_key AS fileKey, waybill_key AS waybillKey FROM purchase_invoices WHERE owner=${owner} AND id=${id}
    AND revision=${revision} AND status='draft'`).first<{fileKey: string | null; waybillKey: string | null}>();
  if (!row) throw new PanelError(changedMessage, 409);
  const now = Date.now(), keys = [row.fileKey, row.waybillKey].filter((k): k is string => !!k);
  try {
    await guardedBatch([sql`EXISTS (SELECT 1 FROM purchase_invoices WHERE owner=${owner} AND id=${id} AND revision=${revision} AND status='draft')`], [
      ...keys.map(k => statement(sql`INSERT INTO purchase_file_cleanup (key,owner,reason,created_at) VALUES (${k},${owner},'replaced',${now}) ON CONFLICT DO NOTHING`)),
      statement(sql`DELETE FROM purchase_lines WHERE owner=${owner} AND invoice_id=${id}`),
      statement(sql`DELETE FROM purchase_invoices WHERE owner=${owner} AND id=${id}`)]);
  } catch (e) { if (e instanceof StockConflict) throw new PanelError(changedMessage, 409); throw e; }
  const store = env.BUCKET;
  if (store) for (const k of keys) {
    await store.delete(k).catch(() => undefined);
    await statement(sql`DELETE FROM purchase_file_cleanup WHERE key=${k}`).run().catch(() => undefined);
  }
}

// ── Belgeler ───────────────────────────────────────────────────────────────────────────────────────────────────
function bucket() {
  if (!env.BUCKET) throw new PanelError("Belge deposu bu ortamda bağlı değil. Yöneticiye bildirin.", 503);
  return env.BUCKET;
}
export const sha256 = async (bytes: Uint8Array) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>))].map(b => b.toString(16).padStart(2, "0")).join("");
type DocKind = "invoice" | "waybill";
const docColumns = {
  invoice: {key: sql`file_key`, name: sql`file_name`, size: sql`file_size`},
  waybill: {key: sql`waybill_key`, name: sql`waybill_name`, size: sql`waybill_size`},
};
/**
 * Fatura/irsaliye PDF'i (yalnız taslakta). Bütün dosya `pdfFileProblem` ile denetlenir; bozuk dosya önceki belgenin yerine
 * geçmez. Fatura değişince önceki okuma sonucu geçersiz olur (`file_sha` değişir). Dönen değer yeni fatura revizyonudur.
 */
export async function savePurchaseFile(owner: string, id: string, kind: DocKind, revision: string, name: string, bytes: Uint8Array): Promise<string> {
  const problem = pdfFileProblem(bytes);
  if (problem) throw new PanelError(problem, bytes.length > maxPdfBytes ? 413 : 400);
  const store = bucket();
  const row = await statement(sql`SELECT status FROM purchase_invoices WHERE owner=${owner} AND id=${id}`).first<{status: string}>();
  if (!row) throw new PanelError("Önce taslağı kaydedin.", 404);
  if (row.status !== "draft") throw new PanelError("Stoğa dahil edilmiş faturanın belgesi değiştirilemez.", 409);
  const key = "purchases/" + crypto.randomUUID() + ".pdf", fileName = safeFileName(name), sha = kind === "invoice" ? await sha256(bytes) : null;
  const next = crypto.randomUUID(), c = docColumns[kind];
  const forget = async (k: string) => {
    await store.delete(k);
    await statement(sql`DELETE FROM purchase_file_cleanup WHERE key=${k}`).run();
  };
  const result = await replaceFile(key, {
    reserve: async k => { await statement(sql`INSERT INTO purchase_file_cleanup (key,owner,reason,created_at) VALUES (${k},${owner},'pending',${Date.now()})`).run(); },
    put: async k => { await store.put(k, bytes, {httpMetadata: {contentType: pdfType}}); },
    commit: async k => {
      const prior = await statement(sql`SELECT ${c.key} AS k FROM purchase_invoices WHERE owner=${owner} AND id=${id} AND revision=${revision} AND status='draft'`)
        .first<{k: string | null}>();
      if (!prior) return null;
      const now = Date.now();
      try {
        await guardedBatch([sql`EXISTS (SELECT 1 FROM purchase_invoices WHERE owner=${owner} AND id=${id} AND revision=${revision} AND status='draft')`], [
          statement(sql`UPDATE purchase_invoices SET ${c.key}=${k}, ${c.name}=${fileName}, ${c.size}=${bytes.length},
            ${kind === "invoice" ? sql`file_sha=${sha},` : sql``} revision=${next}, updated_at=${now} WHERE owner=${owner} AND id=${id} AND revision=${revision}`),
          statement(sql`DELETE FROM purchase_file_cleanup WHERE key=${k}`),
          ...(prior.k ? [statement(sql`INSERT INTO purchase_file_cleanup (key,owner,reason,created_at) VALUES (${prior.k},${owner},'replaced',${now}) ON CONFLICT DO NOTHING`)] : []),
        ]);
      } catch (e) { if (e instanceof StockConflict) return null; throw e; }
      return {previous: prior.k};
    },
    release: forget,
    retire: forget,
  });
  if (result === "conflict") throw new PanelError(changedMessage, 409);
  return next;
}

/** Belgeyi açar: sahibin faturası ve kaydın gösterdiği anahtar; yoksa 404. */
export async function readPurchaseFile(owner: string, id: string, kind: DocKind) {
  const c = docColumns[kind];
  const row = await statement(sql`SELECT ${c.key} AS k, ${c.name} AS name, ${c.size} AS size FROM purchase_invoices WHERE owner=${owner} AND id=${id}`)
    .first<{k: string | null; name: string | null; size: number | null}>();
  if (!row?.k) throw new PanelError("Belge bulunamadı.", 404);
  const object = await bucket().get(row.k);
  if (!object) throw new PanelError("Belge bulunamadı.", 404);
  return {body: object.body, size: object.size, name: row.name ?? "belge.pdf"};
}

/** Ürün önerisi: benzersiz SKU/barkod → önceden onaylanmış tedarikçi eşleşmesi → (öneri yok) ad adayları. */
export async function suggestMatches(owner: string, supplierId: string | null, lines: ReadSuggestion["lines"]): Promise<ReadLine[]> {
  const out: ReadLine[] = [];
  for (const l of lines) {
    let match: LineMatch = null, candidates: SearchItem[] = [];
    const code = l.docCode.trim();
    if (code) {
      const {results} = await statement(sql`SELECT id FROM direct_products WHERE owner=${owner} AND archived_at IS NULL AND (barcode=${code} OR sku=${code}) LIMIT 2`).all<{id: string}>();
      if (results.length === 1) match = {product: results[0].id};
    }
    if (!match && supplierId) {
      const prior = await statement(sql`SELECT m.product_id AS id FROM supplier_product_matches AS m JOIN direct_products AS p ON p.owner=m.owner AND p.id=m.product_id
        WHERE m.owner=${owner} AND p.archived_at IS NULL AND m.supplier_id=${supplierId} AND m.doc_key=${docKey(l)}`).first<{id: string}>();
      if (prior) match = {product: prior.id};
    }
    const review = [...l.review];
    if (!match && l.docName) {
      // Ad yalnız aday getirir; birden çok benzer kart (varyant) varsa satır belirsiz işaretlenir, kullanıcı seçer.
      candidates = (await searchProducts(owner, fold(l.docName).split(" ").slice(0, 3).join(" "))).items.slice(0, 5);
      if (candidates.length) review.push("match");
    }
    const product = match && "product" in match ? await statement(sql`SELECT id, name, sku, barcode, variant FROM direct_products
      WHERE owner=${owner} AND id=${match.product}`).first<{id: string; name: string; sku: string; barcode: string; variant: string}>() : null;
    out.push({...l, review: [...new Set(review)], match, candidates, product});
  }
  return out;
}

/**
 * Güncel PDF sürümünün okuması ile taslağın karşılaştırması (inceleme 4903060975). Okuma yoksa veya PDF değiştiyse null (manuel
 * yol). Parmak izi PDF özetine ve farkların kendisine bağlıdır: taslak veya PDF değişince önceki doğrulama geçersiz olur.
 */
/** Kontrolün değerlendirdiği PDF/okuma durumu (inceleme 4903398494): onay ve doğrulama yazmaları bu durumun aynı kalmasına bağlıdır. */
type ReadState = {json: string | null; readSha: string | null; readAt: number | null; fileSha: string | null; ack: string | null};
const readStateOf = (owner: string, id: string) => statement(sql`SELECT read_json AS json, read_sha AS readSha, read_at AS readAt, file_sha AS fileSha,
  read_ack AS ack FROM purchase_invoices WHERE owner=${owner} AND id=${id}`).first<ReadState>();
/** Yazma koşulu: belge, okuma sonucu (sürüm ve zaman) ve fark doğrulaması kontrol anındakiyle aynı (NULL güvenli `IS`). */
const sameReadState = (owner: string, id: string, s: ReadState | null) => sql`EXISTS (SELECT 1 FROM purchase_invoices WHERE owner=${owner} AND id=${id}
  AND file_sha IS ${s?.fileSha ?? null} AND read_sha IS ${s?.readSha ?? null} AND read_at IS ${s?.readAt ?? null} AND read_ack IS ${s?.ack ?? null})`;
/** Kontrol yanıtı → değerlendirdiği okuma durumu (yalnız sunucuda; yanıta girmez). */
const checkedReads = new WeakMap<PurchaseCheck, ReadState | null>();

async function compareRead(owner: string, purchase: Purchase, row: ReadState | null): Promise<ReadCompare> {
  if (!row?.json || !row.fileSha || row.readSha !== row.fileSha) return null;
  const parsed = readSchema.safeParse(JSON.parse(row.json));
  if (!parsed.success) return null;
  const suggestion = suggestionFromRead(parsed.data);
  let supplierId = purchase.supplierId;
  if (suggestion.supplierName) {
    const named = await statement(sql`SELECT id FROM suppliers WHERE owner=${owner} AND name_key=${fold(suggestion.supplierName)}`).first<{id: string}>();
    supplierId = named?.id ?? supplierId;
  }
  const lines = await suggestMatches(owner, supplierId, suggestion.lines);
  const diffs = readDifferences({invoiceNo: suggestion.invoiceNo, invoiceDate: suggestion.invoiceDate, currency: suggestion.currency, stockTotal: suggestion.stockTotal, lines},
    {invoiceNo: purchase.invoiceNo, invoiceDate: purchase.invoiceDate, currency: purchase.currency, stockTotal: purchase.stockTotal, lines: purchase.lines});
  const fingerprint = await sha256(new TextEncoder().encode(JSON.stringify({pdf: row.fileSha, diffs})));
  return {diffs, fingerprint, accepted: !diffs.length || row.ack === fingerprint, lines};
}

/** Kullanıcı taslaktaki değerlerini doğruladı: yalnız gösterilen farklar (aynı parmak izi) ve güncel fatura revizyonu için kaydedilir. */
export async function acceptRead(owner: string, id: string, revision: string, fingerprint: string): Promise<void> {
  const purchase = await readPurchase(owner, id);
  if (!purchase || purchase.status !== "draft" || purchase.revision !== revision) throw new PanelError(changedMessage, 409);
  const state = await readStateOf(owner, id);
  const compare = await compareRead(owner, purchase, state ?? null);
  if (!compare || compare.fingerprint !== fingerprint) throw new PanelError("Taslak veya PDF bu arada değişti. Farkları yeniden kontrol edin.", 409);
  try {
    await guardedBatch([sql`EXISTS (SELECT 1 FROM purchase_invoices WHERE owner=${owner} AND id=${id} AND revision=${revision} AND status='draft')`,
      sameReadState(owner, id, state ?? null)],
      [statement(sql`UPDATE purchase_invoices SET read_ack=${fingerprint}, revision=${crypto.randomUUID()}, updated_at=${Date.now()} WHERE owner=${owner} AND id=${id}`)]);
  } catch (e) { if (e instanceof StockConflict) throw new PanelError(changedMessage, 409); throw e; }
}

/** Faturanın kendi yazdığı hareketler (bağlı elle girişler hariç; parametre sınırı için 90'lık parçalar). */
async function postedMovements(owner: string, lines: PurchaseLine[]): Promise<PostedMovement[]> {
  const ids = [...new Set(lines.flatMap(l => !l.link && l.movementId ? [l.movementId] : []))], out: PostedMovement[] = [];
  for (let i = 0; i < ids.length; i += 90) {
    const {results} = await statement(sql`SELECT id, product_id AS productId, seq, units, value_minor AS value, units_after AS unitsAfter,
      value_after AS valueAfter, state_after AS stateAfter FROM stock_movements WHERE owner=${owner}
      AND id IN (${sql.join(ids.slice(i, i + 90).map(x => sql`${x}`), sql`,`)})`).all<PostedMovement>();
    out.push(...results);
  }
  return out;
}
/** Kart başına faturanın ilk hareketinden hemen önceki hareket: kesin onay anı bakiyesi (kartın ilk hareketiyse null). */
async function previousMovements(owner: string, own: PostedMovement[]): Promise<Map<string, PostedMovement | null>> {
  const first = new Map<string, PostedMovement>();
  for (const m of own) if (!first.has(m.productId) || m.seq < first.get(m.productId)!.seq) first.set(m.productId, m);
  const out = new Map<string, PostedMovement | null>();
  for (const [pid, m] of first) {
    if (m.seq <= 1) { out.set(pid, null); continue; }
    const prior = await statement(sql`SELECT id, product_id AS productId, seq, units, value_minor AS value, units_after AS unitsAfter,
      value_after AS valueAfter, state_after AS stateAfter FROM stock_movements WHERE owner=${owner} AND product_id=${pid} AND seq=${m.seq - 1}`).first<PostedMovement>();
    if (prior) out.set(pid, prior);
  }
  return out;
}

// ── Kontrol ve önizleme ────────────────────────────────────────────────────────────────────────────────────────
const manualReceipts = (owner: string, invoiceId: string, since: number) => statement(sql`
  SELECT m.id, m.product_id AS productId, m.units, m.value_minor AS value, m.recorded_at AS at, m.source_type AS source FROM stock_movements AS m
  WHERE m.owner=${owner} AND m.kind IN ('receipt','opening') AND m.source_type IN ('form','excel') AND m.recorded_at>=${since}
    AND m.product_id IN (SELECT product_id FROM purchase_lines WHERE owner=${owner} AND invoice_id=${invoiceId} AND product_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM purchase_lines AS l WHERE l.owner=m.owner AND (l.movement_id=m.id OR (l.link_movement=m.id AND l.invoice_id<>${invoiceId})))
  ORDER BY m.recorded_at DESC LIMIT 50`);

/** Kontrol et: sorunlar, ürün başına işlem öncesi/sonrası stok, bağlanabilecek elle girişler ve mükerrer fatura. */
export async function checkPurchase(owner: string, id: string): Promise<PurchaseCheck> {
  const purchase = await readPurchase(owner, id);
  if (!purchase) throw new PanelError("Fatura bulunamadı.", 404);
  // #127 inceleme 7860387049: salt okunur kontrolde defteri açılmamış kart açılış formülünün güncel değeriyle önizlenir (yazmaz);
  // eski kayıtları aktarılmamış kartın etkisi hesaplanmaz ve sorun olarak açıkça yazılır (sessizce çıkarılmaz).
  // İnceleme 7860849337: bakiye ve bekleme durumu aynı D1 batch'inden (aynı görünüm) okunur.
  const {balances, preview} = await readBalancesPreview(owner);
  if (preview) for (const [pid, o] of preview.opening) balances.set(pid, {...newBalance(pid, Date.now(), ""), units: o.units, value: o.value, costState: o.costState});
  // İşlenmiş fatura yeniden önizlenmez: stok etkisi faturanın yazdığı hareketlerden okunur (yayın bulgusu, DEMO-115-001).
  const own = purchase.status === "posted" ? await postedMovements(owner, purchase.lines) : [];
  const items = purchase.status === "posted" ? postedPreview(purchase.lines, own, await previousMovements(owner, own))
    : purchasePreview(purchase.lines, balances);
  const problems = purchase.status === "posted" ? [] : purchaseProblems(purchase, {hasFile: !!purchase.file});
  const paymentProblem = purchase.status === "draft" ? invoicePaymentProblem(purchase.payment, purchase.payableTotal, istanbulDate(Date.now())) : null;
  if (paymentProblem) problems.push({line: null, text: paymentProblem});
  if (preview && purchase.status === "draft") for (const item of [...items]) if (preview.pending.has(item.productId)) {
    items.splice(items.indexOf(item), 1);
    problems.push({line: null, text: item.name + ": " + ledgerPending});
  }
  // #145: arşivdeki kart yeni alışa girmez; kullanıcı kartı arşivden çıkarır veya başka ürün seçer.
  if (purchase.status === "draft") {
    const chosen = purchase.lines.flatMap(l => l.match && "product" in l.match ? [l.match.product] : []);
    const {results} = await statement(sql`SELECT id, name FROM direct_products WHERE owner=${owner} AND archived_at IS NOT NULL
      AND id IN (SELECT value FROM json_each(${JSON.stringify(chosen)}))`).all<{id: string; name: string}>();
    for (const l of purchase.lines) {
      const held = results.find(r => l.match && "product" in l.match && l.match.product === r.id);
      if (held) problems.push({line: l.id, text: archivedCard(held.name)});
    }
  }
  // Yeni kart SKU/barkod çakışması: mevcut ürün gösterilir.
  if (purchase.status === "draft") for (const l of purchase.lines) if (l.match && "new" in l.match) {
    const n = l.match.new;
    const clash = await statement(sql`SELECT name, sku FROM direct_products WHERE owner=${owner} AND (sku=${n.sku} OR (${n.barcode}<>'' AND barcode=${n.barcode})) LIMIT 1`)
      .first<{name: string; sku: string}>();
    if (clash) problems.push({line: l.id, text: `${l.docName}: Yeni ürünün SKU/barkodu "${clash.name} · ${clash.sku}" kartında kullanılıyor. Mevcut ürünü seçin veya kodu değiştirin.`});
  }
  if (purchase.status === "draft") for (const item of items) if (item.after && item.after.units > maxDirectStock) problems.push({line: null, text: item.name + ": fiziki stok üst sınırı aşılıyor."});
  const since = Date.now() - 60 * 86_400_000;
  const receipts = purchase.status === "draft" ? (await manualReceipts(owner, id, since).all<LinkCandidate>()).results : [];
  const links: Record<string, LinkCandidate[]> = {};
  const linkedIds = new Set(purchase.lines.flatMap(l => l.link ? [l.link] : []));
  for (const l of purchase.lines) {
    const pid = l.match && "product" in l.match ? l.match.product : null;
    const exact = receipts.filter(r => r.productId === pid && r.units === l.units && r.value === l.total);
    if (exact.length) links[l.id] = exact;
  }
  const nearby = receipts.filter(r => !linkedIds.has(r.id) && purchase.lines.some(l => !l.link && l.match && "product" in l.match && l.match.product === r.productId));
  let duplicate: PurchaseCheck["duplicate"] = null;
  if (purchase.supplierId && invoiceKey(purchase.invoiceNo)) {
    duplicate = await statement(sql`SELECT id, posted_at AS postedAt FROM purchase_invoices WHERE owner=${owner} AND supplier_id=${purchase.supplierId}
      AND invoice_key=${invoiceKey(purchase.invoiceNo)} AND status='posted' AND id<>${id}`).first<{id: string; postedAt: number}>();
    if (duplicate) problems.push({line: null, text: "Bu satıcının aynı numaralı faturası daha önce stoğa dahil edildi."});
  }
  // PDF ile taslak çelişiyorsa (ürün, adet, matrah, satır sayısı, başlık) kullanıcı PDF değerini uygulayana veya kendi değerini
  // doğrulayana kadar onay kapalı. Doğrulama sunucuda saklanır; sayfa yenilemek veya API'den doğrudan onay bu kontrolü atlamaz.
  const state = purchase.status === "draft" ? await readStateOf(owner, id) ?? null : null;
  const read = purchase.status === "draft" ? await compareRead(owner, purchase, state) : null;
  if (read && !read.accepted) for (const d of read.diffs) {
    const show = (v: string | null, side: "draft" | "read") => v === null ? "boş" : d.field === "total" || d.field === "stockTotal" ? moneyText2(v)
      : d.field === "product" ? (p => p ? p.name + " · " + p.sku : v)(side === "read" ? read.lines[d.line!]?.product : purchase.lines[d.line!]?.product) : v;
    problems.push({line: d.line === null ? null : purchase.lines[d.line]?.id ?? null, text: "PDF ile taslak farklı: " + (d.line === null ? "" : "satır " + (d.line + 1) + " ")
      + diffFieldNames[d.field].toLocaleLowerCase("tr") + " (taslak " + show(d.draft, "draft") + ", PDF " + show(d.read, "read") + "). PDF değerini uygulayın veya kendi değerinizi doğrulayın."});
  }
  const result: PurchaseCheck = {purchase, problems, items, links, nearby, duplicate, read};
  checkedReads.set(result, state);
  return result;
}

// ── Stoğa dahil et ─────────────────────────────────────────────────────────────────────────────────────────────
export class PurchaseBlocked extends PanelError {
  constructor(readonly check: PurchaseCheck, message: string, status = 409) { super(message, status); }
}
const newCardStatement = (owner: string, n: NewProduct, units: number, now: number) => statement(sql`
  INSERT INTO direct_products (owner,id,revision,sku,name,barcode,variant,received_units,counted_at,sale_minor,cost_minor)
  VALUES (${owner},${n.id},${crypto.randomUUID()},${n.sku},${n.name},${n.barcode},${n.variant},${units},${now},0,NULL)`);

/**
 * Onayla ve stoğa dahil et. Dönen `repeated`: fatura zaten stoğa dahil edilmişti (çift tıklama, ağ sonrası tekrar veya başka
 * oturumun eşzamanlı onayı); ikinci giriş yazılmadı.
 */
export async function postPurchase(owner: string, id: string, revision: string, stock: Record<string, string>, acknowledge: boolean,
  by: {actor: string; canPay: boolean}): Promise<{repeated: boolean}> {
  const check = await checkPurchase(owner, id);
  const p = check.purchase;
  if (p.status === "posted") return {repeated: true};
  if (p.revision !== revision) throw new PurchaseBlocked(check, changedMessage);
  if (p.payment && !by.canPay) throw new PurchaseBlocked(check, noPayRight, 403);
  if (check.duplicate) throw new PurchaseBlocked(check, "Bu satıcının aynı numaralı faturası daha önce stoğa dahil edildi.");
  if (check.problems.length) throw new PurchaseBlocked(check, "Fatura kontrolden geçmedi: " + check.problems[0].text, 422);
  for (const item of check.items) if (!item.isNew && stock[item.productId] !== item.revision)
    throw new PurchaseBlocked(check, "Stok bu arada değişti (satış, sayım veya başka bir giriş). Güncel önizlemeyi kontrol edip yeniden onaylayın.");
  if (check.nearby.length && !acknowledge)
    throw new PurchaseBlocked(check, "Bu faturadaki ürünlere son 60 günde elle stok girişi yapılmış. Aynı mal ise girişi faturaya bağlayın; değilse ikinci stok etkisini onaylayın.");
  // İnceleme 4903021531: kontrol ile yazma arasında bekletme noktası (yalnız testte). Araya giren stok hareketi aşağıda yakalanır.
  await testPause("purchase_post");
  const changed = "Stok bu arada değişti (satış, sayım veya başka bir giriş). Güncel önizlemeyi kontrol edip yeniden onaylayın.";
  const balances = await readBalances(owner);
  // Plan, kullanıcının onayladığı önizlemenin bakiyeleriyle kurulur: okunan bakiye o revizyonda değilse yazılmaz, güncel önizleme döner.
  for (const item of check.items) if (!item.isNew && balances.get(item.productId)?.revision !== stock[item.productId])
    throw new PurchaseBlocked(await checkPurchase(owner, id), changed);
  const now = Date.now();
  const fresh = new Map<string, NewProduct>();
  for (const l of p.lines) if (l.match && "new" in l.match) fresh.set(l.match.new.id, l.match.new);
  const all = new Map<string, StockBalance>(balances);
  for (const pid of fresh.keys()) all.set(pid, newBalance(pid, now, ""));
  const plan = new StockPlan(all, now, () => crypto.randomUUID(), "purchase:" + id);
  const received = new Map<string, number>(), conditions: SQL[] = [], after: Statement[] = [];
  const opened = new Set<string>(), moves = new Map<string, string>();
  conditions.push(sql`EXISTS (SELECT 1 FROM purchase_invoices WHERE owner=${owner} AND id=${id} AND revision=${revision} AND status='draft')`);
  // İnceleme 4903398494: onaylanan kontrolün PDF okuma durumu yazma içinde de aynı olmalı (araya okunan/değişen sonuç → 409).
  conditions.push(sameReadState(owner, id, checkedReads.get(check) ?? null));
  // Yazma içinde de kullanıcının onayladığı revizyonlar zorunlu (bağlanan satırların kartları dahil); tutmazsa bütün batch geri alınır.
  for (const item of check.items) if (!item.isNew)
    conditions.push(sql`EXISTS (SELECT 1 FROM stock_balances WHERE owner=${owner} AND product_id=${item.productId} AND revision=${stock[item.productId]})`);
  conditions.push(activeCards(owner, p.lines.flatMap(l => l.match && "product" in l.match ? [l.match.product] : [])));
  for (const l of p.lines) {
    const match = l.match as Exclude<LineMatch, null>;
    const pid = "new" in match ? match.new.id : match.product;
    if (l.link) {
      // Önceki elle girişe bağlama: hareket aynı ürün/adet/tutarda, sahibin, başka satıra bağlı değil (yazma içinde denetlenir).
      conditions.push(sql`EXISTS (SELECT 1 FROM stock_movements WHERE owner=${owner} AND id=${l.link} AND product_id=${pid} AND units=${l.units}
        AND value_minor=${l.total} AND kind IN ('receipt','opening') AND source_type IN ('form','excel'))`);
      moves.set(l.id, l.link);
      continue;
    }
    const isNew = "new" in match, first = isNew && !opened.has(pid);
    if (first) opened.add(pid);
    const note = JSON.stringify({purchase: id, line: l.id, doc: l.docName.slice(0, 120), invoiceNo: p.invoiceNo});
    const m = plan.receipt(pid, l.units!, parseMoney(l.total), {type: "purchase", ref: id}, "purchase:" + id + ":" + l.id,
      {kind: first ? "opening" : "receipt", note});
    moves.set(l.id, m.id);
    received.set(pid, (received.get(pid) ?? 0) + l.units!);
  }
  const before = [...fresh.values()].map(n => newCardStatement(owner, n, received.get(n.id) ?? 0, now));
  for (const [pid, units] of received) if (!fresh.has(pid))
    after.push(statement(sql`UPDATE direct_products SET received_units=received_units+${units} WHERE owner=${owner} AND id=${pid}`));
  const nextRevision = crypto.randomUUID();
  // #148: ödeme faturayla aynı batch'te; kesinleştirme geri alınırsa ödeme de yazılmaz. Alanlar `check.problems` ile doğrulandı.
  if (p.payment) {
    const {condition, writes} = await invoicePaymentWrites(owner, by.actor, {id, supplierId: p.supplierId!, currency: p.currency},
      {amount: p.payment.amount!, method: p.payment.method!, paidOn: p.payment.paidOn!}, now);
    conditions.push(condition);
    after.push(...writes);
  }
  after.push(statement(sql`UPDATE purchase_invoices SET status='posted', payment_draft=NULL, revision=${nextRevision}, posted_at=${now}, updated_at=${now}
    WHERE owner=${owner} AND id=${id} AND revision=${revision}`));
  for (const l of p.lines) {
    const match = l.match as Exclude<LineMatch, null>, pid = "new" in match ? match.new.id : match.product;
    after.push(statement(sql`UPDATE purchase_lines SET movement_id=${moves.get(l.id)!}, product_id=${pid} WHERE owner=${owner} AND invoice_id=${id} AND id=${l.id}`));
    if (p.supplierId) after.push(statement(sql`INSERT INTO supplier_product_matches (owner,supplier_id,doc_key,product_id,confirmed_at)
      VALUES (${owner},${p.supplierId},${docKey(l)},${pid},${now}) ON CONFLICT DO UPDATE SET product_id=excluded.product_id, confirmed_at=excluded.confirmed_at`));
  }
  try {
    await commitStock(owner, plan, {inserted: new Set(fresh.keys()), receivedDelta: received, conditions, before, after});
    return {repeated: false};
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    const current = await statement(sql`SELECT status FROM purchase_invoices WHERE owner=${owner} AND id=${id}`).first<{status: string}>();
    if (current?.status === "posted") return {repeated: true};
    if (/purchase_invoices\.owner, purchase_invoices\.supplier_id|purchase_invoices_posted/i.test(message))
      throw new PanelError("Bu satıcının aynı numaralı faturası daha önce stoğa dahil edildi.", 409);
    if (/direct_products\.owner, direct_products\.sku|direct_products\.owner, direct_products\.id/i.test(message))
      throw new PanelError("Yeni ürünün SKU'su veya kimliği başka bir kartta kullanılıyor. Fatura taslak kaldı; satırı düzeltin.", 409);
    if (/purchase_lines\.owner, purchase_lines\.movement_id|purchase_lines_movement/i.test(message))
      throw new PanelError("Bağlanan stok girişi başka bir faturaya bağlandı. Fatura taslak kaldı.", 409);
    if (e instanceof StockConflict || e instanceof StockReplay) throw new PurchaseBlocked(await checkPurchase(owner, id), changed);
    throw e;
  }
}

/** Kuruş metni → "1.500,00 TL". */
const moneyText2 = (v: string) => { const s = v.padStart(3, "0"); return s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + s.slice(-2) + " TL"; };
export const isUuid = (s: string | null): s is string => !!s && uuidPattern.test(s);
