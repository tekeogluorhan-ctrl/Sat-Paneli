// Sipariş faturası, paket kargosu ve ortak gönderim kuyruğu (#104): D1 kayıtları ve özel R2 belgeleri. Her işlem oturumdaki
// kullanıcının kimliğiyle sınırlanır ve sipariş sahipliği sunucudaki kayıtlardan (bağlı mağazanın son aktarımı veya kalıcı
// doğrudan satış) yeniden doğrulanır. Kanal aktarımı bu tablolara yazmaz; elle girilen bilgi ezilmez. Mağazaya yazma yoktur.
import { env } from "cloudflare:workers";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { channels, directSales, dispatchJobs, invoiceFileCleanup, orderInvoices, orderPackages } from "@/db/schema";
import {
  checkInvoiceNumber, checkPackage, conflictMessage, dispatchProblem, isPanelPackage, orderRef, pdfFileProblem,
  pdfType, replaceFile, rowChannelPackages, safeFileName, maxPdfBytes,
  type DispatchJob, type FulfillmentCommand, type FulfillmentData, type FulfillmentTarget, type InvoiceRecord, type PackageRecord,
} from "./fulfillment";
import type { Channel, Snapshot } from "./model";
import { PanelError } from "./provider-http";
import { loadOrderDetail } from "./providers";
import { readStoreOrder } from "./storage";

type Command<A extends FulfillmentCommand["action"]> = Extract<FulfillmentCommand, {action: A}>;
const notFound = () => new PanelError("Sipariş bu mağazada bulunamadı.", 404);
const conflict = () => new PanelError(conflictMessage, 409);
/** Panel içi paket üst sınırı (sipariş başına). */
const maxPanelPackages = 20;

const invoiceKey = (owner: string, t: FulfillmentTarget) => and(eq(orderInvoices.owner, owner), eq(orderInvoices.channel, t.channel),
  eq(orderInvoices.account, t.account), eq(orderInvoices.orderRef, t.order));
const packageKey = (owner: string, t: FulfillmentTarget, id?: string) => and(eq(orderPackages.owner, owner), eq(orderPackages.channel, t.channel),
  eq(orderPackages.account, t.account), eq(orderPackages.orderRef, t.order), id === undefined ? undefined : eq(orderPackages.packageRef, id));

export async function readFulfillment(owner: string): Promise<FulfillmentData> {
  const db = getDb();
  const [invoices, packages, jobs] = await Promise.all([
    db.select().from(orderInvoices).where(eq(orderInvoices.owner, owner)).all(),
    db.select().from(orderPackages).where(eq(orderPackages.owner, owner)).all(),
    db.select().from(dispatchJobs).where(eq(dispatchJobs.owner, owner)).orderBy(desc(dispatchJobs.createdAt)).limit(500).all(),
  ]);
  return {
    // Depo anahtarı (`file_key`) yanıtta yer almaz.
    invoices: invoices.map((r): InvoiceRecord => ({channel: r.channel, account: r.account, order: r.orderRef, number: r.number,
      file: r.fileKey ? {name: r.fileName ?? "fatura.pdf", size: r.fileSize ?? 0, uploadedAt: r.fileAt ?? r.updatedAt} : null,
      revision: r.revision, updatedAt: r.updatedAt})),
    packages: packages.map((r): PackageRecord => ({channel: r.channel, account: r.account, order: r.orderRef, id: r.packageRef,
      source: r.source, delivery: r.delivery, carrier: r.carrier, tracking: r.tracking, revision: r.revision, updatedAt: r.updatedAt})),
    jobs: jobs.map((r): DispatchJob => ({id: r.id, channel: r.channel, account: r.account, order: r.orderRef, kind: r.kind,
      package: r.packageRef || null, revision: r.recordRevision, status: r.status, createdAt: r.createdAt})),
  };
}

/**
 * Siparişin oturumdaki kullanıcıya ait olduğunu doğrular. Mağaza siparişi: kullanıcının bu kanal ve mağazadaki bağlantısı
 * ve son aktarımda aynı kararlı sipariş kimliği. Kanal paketi o siparişin satırlarından biri olmalıdır. Son aktarımdan
 * düşmüş sipariş için yalnız bu kullanıcının daha önce kaydettiği bilgi açılır. Doğrudan satış: kullanıcının kalıcı satışı.
 * `create`: yeni panel paketi; siparişin kanal paketi varsa reddedilir.
 */
async function requireOrder(owner: string, t: FulfillmentTarget, pkg?: {id: string; create: boolean}) {
  const db = getDb();
  if (t.channel === "manual") {
    if (t.account !== "" || (pkg && !isPanelPackage(pkg.id))) throw notFound();
    const sale = await db.select({id: directSales.id}).from(directSales).where(and(eq(directSales.owner, owner), eq(directSales.id, t.order))).get();
    if (!sale) throw notFound();
    return;
  }
  const store = await db.select({snapshot: channels.snapshot}).from(channels)
    .where(and(eq(channels.owner, owner), eq(channels.channel, t.channel), eq(channels.label, t.account))).get();
  if (!store) throw notFound();
  const rows = (JSON.parse(store.snapshot) as Snapshot).orders.filter(o => orderRef({...o, channel: t.channel}) === t.order);
  if (!rows.length) {
    const saved = pkg && !pkg.create
      ? await db.select({r: orderPackages.revision}).from(orderPackages).where(packageKey(owner, t, pkg.id)).get()
      : pkg ? undefined
        : await db.select({r: orderInvoices.revision}).from(orderInvoices).where(invoiceKey(owner, t)).get()
          ?? await db.select({r: orderPackages.revision}).from(orderPackages).where(packageKey(owner, t)).get();
    if (!saved) throw notFound();
    return;
  }
  if (!pkg) return;
  const channelIds = rows.flatMap(row => rowChannelPackages({...row, channel: t.channel}).map(p => p.id));
  if (pkg.id.startsWith("ch:")) {
    const id = pkg.id.slice(3);
    if (channelIds.includes(id)) return;
    // Daha önce doğrulanıp kaydedilmiş kanal paketi (ör. sonraki aktarımda görünmeyen gönderi) sahibine açık kalır.
    if (!pkg.create && await db.select({r: orderPackages.revision}).from(orderPackages).where(packageKey(owner, t, pkg.id)).get()) return;
    // Shopify: aktarımdaki ilk gönderilerde olmayan kimlik siparişin canlı kanal ayrıntısıyla doğrulanır (gerçek fulfillment).
    if (t.channel === "shopify" && pkg.create && await liveShipment(owner, t, id)) return;
    throw notFound();
  }
  if (!isPanelPackage(pkg.id)) throw notFound();
  if (pkg.create && channelIds.length) throw new PanelError("Bu siparişin kanal paketleri var; kargo bilgisini ilgili pakete girin.", 409);
}

/** Shopify siparişinin canlı ayrıntısında bu fulfillment kimliği var mı (kimlik bilgisi yalnız sunucuda çözülür). */
async function liveShipment(owner: string, t: FulfillmentTarget, id: string) {
  const {order, credentials} = await readStoreOrder(owner, "shopify", t.account, t.order);
  const detail = await loadOrderDetail("shopify", credentials, order);
  return detail.packages.some(p => p.id === id);
}

/** Aynı hedefin sıradaki eski işleri, yeni kayıt revizyonu yazıldıysa (`written`) geçersiz olur. Batch'e eklenir. */
function supersede(db: ReturnType<typeof getDb>, t: FulfillmentTarget & {channel: Channel}, owner: string, kind: "invoice" | "tracking",
  pkg: string, next: string, written: ReturnType<typeof sql>) {
  return db.update(dispatchJobs).set({status: "superseded", updatedAt: Date.now()}).where(and(
    eq(dispatchJobs.owner, owner), eq(dispatchJobs.channel, t.channel), eq(dispatchJobs.account, t.account), eq(dispatchJobs.kind, kind),
    eq(dispatchJobs.orderRef, t.order), eq(dispatchJobs.packageRef, pkg), eq(dispatchJobs.status, "queued"),
    ne(dispatchJobs.recordRevision, next), written));
}
const isStore = (t: FulfillmentTarget): t is FulfillmentTarget & {channel: Channel} => t.channel !== "manual";

// ── İptal edilen doğrudan satış (#106) ─────────────────────────────────────────────────────────────────────────
// Kayıtlar ve PDF sahibine okunur kalır; yazma, değiştirme ve silme reddedilir. Koşul her yazma deyiminin içindedir: iptalden
// önce açılmış form veya iptalle yarışan R2 yüklemesi, iptal yazıldıktan sonra kayda bağlanamaz.
export const cancelledSaleMessage = "Satış iptal edildi; fatura ve kargo kayıtları değiştirilemez. PDF ve önceki kayıtlar açılabilir.";
const openGuard = (owner: string, t: FulfillmentTarget) => t.channel === "manual"
  ? sql`NOT EXISTS (SELECT 1 FROM direct_sale_cancellations WHERE owner=${owner} AND sale_id=${t.order})` : sql`1=1`;
async function saleCancelled(owner: string, t: FulfillmentTarget) {
  return t.channel === "manual" && !!await getDb().get(sql`SELECT 1 AS x FROM direct_sale_cancellations WHERE owner=${owner} AND sale_id=${t.order}`);
}
async function assertOpen(owner: string, t: FulfillmentTarget) {
  if (await saleCancelled(owner, t)) throw new PanelError(cancelledSaleMessage, 409);
}
/** Koşullu yazma uygulanmadıysa nedeni: iptal edilmiş satış veya revizyon çakışması. */
async function refusal(owner: string, t: FulfillmentTarget) {
  return await saleCancelled(owner, t) ? new PanelError(cancelledSaleMessage, 409) : conflict();
}
type InvoiceValues = {number: string | null; fileKey: string | null; fileName: string | null; fileSize: number | null; fileAt: number | null;
  revision: string; updatedAt: number};
const insertInvoice = (db: ReturnType<typeof getDb>, owner: string, t: FulfillmentTarget, v: InvoiceValues) =>
  db.insert(orderInvoices).select(sql`SELECT ${owner},${t.channel},${t.account},${t.order},${v.number},${v.fileKey},${v.fileName},${v.fileSize},
    ${v.fileAt},${v.revision},${v.updatedAt} WHERE ${openGuard(owner, t)}`).onConflictDoNothing().returning({revision: orderInvoices.revision});
const invoiceWritten = (owner: string, t: FulfillmentTarget, next: string) => sql`EXISTS (SELECT 1 FROM order_invoices WHERE owner=${owner}
  AND channel=${t.channel} AND account=${t.account} AND order_ref=${t.order} AND revision=${next})`;

export async function saveInvoiceNumber(owner: string, c: Command<"set-invoice-number">) {
  const checked = checkInvoiceNumber(c.number);
  if (checked.error !== undefined) throw new PanelError(checked.error, 400);
  await requireOrder(owner, c);
  const db = getDb(), next = crypto.randomUUID(), now = Date.now(), t = {channel: c.channel, account: c.account, order: c.order};
  await assertOpen(owner, t);
  const write = c.revision === null
    ? insertInvoice(db, owner, t, {number: checked.value, fileKey: null, fileName: null, fileSize: null, fileAt: null, revision: next, updatedAt: now})
    : db.update(orderInvoices).set({number: checked.value, revision: next, updatedAt: now})
      .where(and(invoiceKey(owner, t), eq(orderInvoices.revision, c.revision), openGuard(owner, t))).returning({revision: orderInvoices.revision});
  const [saved] = isStore(t) ? await db.batch([write, supersede(db, t, owner, "invoice", "", next, invoiceWritten(owner, t, next))]) : [await write];
  if (!saved.length) throw await refusal(owner, t);
}

export async function savePackage(owner: string, c: Command<"save-package">) {
  const checked = checkPackage(c);
  if (checked.error !== undefined) throw new PanelError(checked.error, 400);
  if ((c.id === null && c.revision !== null) || (c.id !== null && !c.id.startsWith("ch:") && !isPanelPackage(c.id)))
    throw new PanelError("Paket seçimi geçersiz.", 400);
  const db = getDb(), t = {channel: c.channel, account: c.account, order: c.order};
  const id = c.id ?? "pn:" + crypto.randomUUID(), source = id.startsWith("ch:") ? "channel" as const : "panel" as const;
  await requireOrder(owner, t, {id, create: c.revision === null});
  await assertOpen(owner, t);
  if (c.id === null) {
    const count = await db.get<{n: number}>(sql`SELECT COUNT(*) AS n FROM order_packages WHERE owner=${owner} AND channel=${t.channel}
      AND account=${t.account} AND order_ref=${t.order} AND source='panel'`);
    if ((count?.n ?? 0) >= maxPanelPackages) throw new PanelError("Bir siparişe en çok " + maxPanelPackages + " panel paketi eklenebilir.", 422);
  }
  const next = crypto.randomUUID(), now = Date.now(), fields = {...checked.value, revision: next, updatedAt: now};
  const v = checked.value;
  const write = c.revision === null
    ? db.insert(orderPackages).select(sql`SELECT ${owner},${t.channel},${t.account},${t.order},${id},${source},${v.delivery},${v.carrier},
        ${v.tracking},${next},${now} WHERE ${openGuard(owner, t)}`).onConflictDoNothing().returning({revision: orderPackages.revision})
    : db.update(orderPackages).set(fields).where(and(packageKey(owner, t, id), eq(orderPackages.revision, c.revision), openGuard(owner, t)))
      .returning({revision: orderPackages.revision});
  const written = sql`EXISTS (SELECT 1 FROM order_packages WHERE owner=${owner} AND channel=${t.channel} AND account=${t.account}
    AND order_ref=${t.order} AND package_ref=${id} AND revision=${next})`;
  const [saved] = isStore(t) ? await db.batch([write, supersede(db, t, owner, "tracking", id, next, written)]) : [await write];
  if (!saved.length) throw await refusal(owner, t);
  return id;
}

export async function removePackage(owner: string, c: Command<"remove-package">) {
  if (!isPanelPackage(c.id)) throw new PanelError("Kanal paketi kaldırılamaz.", 400);
  const db = getDb(), t = {channel: c.channel, account: c.account, order: c.order};
  await requireOrder(owner, t, {id: c.id, create: false});
  await assertOpen(owner, t);
  const remove = db.delete(orderPackages).where(and(packageKey(owner, t, c.id), eq(orderPackages.revision, c.revision), openGuard(owner, t)))
    .returning({revision: orderPackages.revision});
  const gone = sql`NOT EXISTS (SELECT 1 FROM order_packages WHERE owner=${owner} AND channel=${t.channel} AND account=${t.account}
    AND order_ref=${t.order} AND package_ref=${c.id})`;
  const [removed] = isStore(t) ? await db.batch([remove, supersede(db, t, owner, "tracking", c.id, "", gone)]) : [await remove];
  if (!removed.length) throw await refusal(owner, t);
}

/**
 * Gönderim talebi: kullanıcının açıkça seçtiği kanal gönderimi için kalıcı iş. İş yalnız kaydın istenen revizyonu hâlâ
 * güncelse ve gönderilecek bilgi varsa aynı koşullu yazmada oluşur; aynı hedef ve revizyon için ikinci iş açılmaz (benzersiz
 * dizin). Bu aşamada iş yürütülmez ve mağazaya yazılmaz.
 */
export async function requestDispatch(owner: string, c: Command<"request-dispatch">): Promise<{job: DispatchJob; repeated: boolean}> {
  const t = {channel: c.channel, account: c.account, order: c.order};
  if (!isStore(t)) throw new PanelError("Doğrudan satış bir mağazaya gönderilmez.", 422);
  if ((c.kind === "invoice") !== (c.package === null)) throw new PanelError("Gönderim hedefi geçersiz.", 400);
  const pkg = c.package ?? "";
  await requireOrder(owner, t, c.package ? {id: c.package, create: false} : undefined);
  const db = getDb();
  const record = c.kind === "invoice"
    ? await db.select().from(orderInvoices).where(invoiceKey(owner, t)).get().then(r => r && {number: r.number, file: r.fileKey ? {} : null, revision: r.revision})
    : await db.select().from(orderPackages).where(packageKey(owner, t, pkg)).get();
  const problem = dispatchProblem(c.kind, t, record as InvoiceRecord | PackageRecord | undefined);
  if (problem && !record) throw new PanelError(problem, 409);
  if (record && record.revision !== c.revision) throw conflict();
  if (problem) throw new PanelError(problem, 422);
  const table = c.kind === "invoice" ? sql`order_invoices` : sql`order_packages`;
  const packageMatch = c.kind === "invoice" ? sql`` : sql`AND package_ref=${pkg}`;
  const id = crypto.randomUUID(), now = Date.now();
  await db.run(sql`INSERT INTO dispatch_jobs (owner,id,channel,account,kind,order_ref,package_ref,record_revision,status,created_at,updated_at)
    SELECT ${owner},${id},${t.channel},${t.account},${c.kind},${t.order},${pkg},${c.revision},'queued',${now},${now}
    WHERE EXISTS (SELECT 1 FROM ${table} WHERE owner=${owner} AND channel=${t.channel} AND account=${t.account} AND order_ref=${t.order}
      ${packageMatch} AND revision=${c.revision})
    ON CONFLICT DO NOTHING`);
  const job = await db.select().from(dispatchJobs).where(and(eq(dispatchJobs.owner, owner), eq(dispatchJobs.channel, t.channel),
    eq(dispatchJobs.account, t.account), eq(dispatchJobs.kind, c.kind), eq(dispatchJobs.orderRef, t.order), eq(dispatchJobs.packageRef, pkg),
    eq(dispatchJobs.recordRevision, c.revision))).get();
  if (!job) throw conflict();
  return {job: {id: job.id, channel: job.channel, account: job.account, order: job.orderRef, kind: job.kind, package: job.packageRef || null,
    revision: job.recordRevision, status: job.status, createdAt: job.createdAt}, repeated: job.id !== id};
}

function bucket() {
  if (!env.BUCKET) throw new PanelError("Belge deposu bu ortamda bağlı değil. Yöneticiye bildirin.", 503);
  return env.BUCKET;
}

/**
 * Fatura PDF'ini yükler veya değiştirir (`replaceFile` sırası). Önceki belge, yeni belge kayda bağlanana kadar açılabilir
 * kalır; yükleme veya kayıt başarısız olursa önceki belge değişmez. `revision`: kaydın bilinen revizyonu, kayıt yoksa null.
 */
export async function saveInvoiceFile(owner: string, t: FulfillmentTarget, revision: string | null, name: string, bytes: Uint8Array) {
  // Kayıttan önce bütün dosyanın yapısı denetlenir: kesik veya bozuk PDF önceki belgenin yerine geçmez.
  const problem = pdfFileProblem(bytes);
  if (problem) throw new PanelError(problem, bytes.length > maxPdfBytes ? 413 : 400);
  const store = bucket();
  await requireOrder(owner, t);
  await assertOpen(owner, t);
  const db = getDb(), fileName = safeFileName(name), key = "invoices/" + crypto.randomUUID() + ".pdf";
  const holds = (k: string) => sql`EXISTS (SELECT 1 FROM order_invoices WHERE owner=${owner} AND channel=${t.channel}
    AND account=${t.account} AND order_ref=${t.order} AND file_key=${k})`;
  const forget = async (k: string) => {
    await store.delete(k);
    await db.delete(invoiceFileCleanup).where(eq(invoiceFileCleanup.key, k));
  };
  const result = await replaceFile(key, {
    reserve: async k => { await db.insert(invoiceFileCleanup).values({key: k, owner, reason: "pending", createdAt: Date.now()}); },
    put: async k => { await store.put(k, bytes, {httpMetadata: {contentType: pdfType}}); },
    commit: async k => {
      const next = crypto.randomUUID(), now = Date.now(), file = {fileKey: k, fileName, fileSize: bytes.length, fileAt: now};
      let previous: string | null = null;
      if (revision !== null) {
        const prior = await db.select({fileKey: orderInvoices.fileKey}).from(orderInvoices)
          .where(and(invoiceKey(owner, t), eq(orderInvoices.revision, revision))).get();
        if (!prior) return null;
        previous = prior.fileKey;
      }
      // İptal (#106) R2 yüklemesinden sonra araya girdiyse koşul yazmayı engeller; yeni nesne `release` ile temizlenir.
      const write = revision === null
        ? insertInvoice(db, owner, t, {number: null, ...file, revision: next, updatedAt: now})
        : db.update(orderInvoices).set({...file, revision: next, updatedAt: now})
          .where(and(invoiceKey(owner, t), eq(orderInvoices.revision, revision), openGuard(owner, t))).returning({revision: orderInvoices.revision});
      const statements = [];
      // Yeni anahtar kayda bağlandıysa "temizlenecek" listesinden çıkar; önceki anahtar listeye girer (aynı batch).
      statements.push(db.delete(invoiceFileCleanup).where(and(eq(invoiceFileCleanup.key, k), holds(k))));
      if (previous) statements.push(db.insert(invoiceFileCleanup).select(sql`SELECT ${previous},${owner},'replaced',${now} WHERE ${holds(k)}`)
        .onConflictDoNothing());
      if (isStore(t)) statements.push(supersede(db, t, owner, "invoice", "", next, invoiceWritten(owner, t, next)));
      const [saved] = await db.batch([write, ...statements]);
      return saved.length ? {previous} : null;
    },
    release: forget,
    retire: forget,
  });
  if (result === "conflict") throw await refusal(owner, t);
}

/** Fatura PDF'i: her erişimde sipariş sahipliği yeniden doğrulanır; kalıcı açık bağlantı üretilmez. */
export async function readInvoiceFile(owner: string, t: FulfillmentTarget) {
  await requireOrder(owner, t);
  const row = await getDb().select({key: orderInvoices.fileKey, name: orderInvoices.fileName}).from(orderInvoices).where(invoiceKey(owner, t)).get();
  if (!row?.key) throw new PanelError("Bu sipariş için PDF yüklenmemiş.", 404);
  const object = await bucket().get(row.key);
  if (!object) throw new PanelError("Belge bulunamadı. PDF'i yeniden yükleyin.", 404);
  return {body: object.body, size: object.size, name: row.name ?? "fatura.pdf"};
}
