/**
 * Cari İşlemler deposu (#137). Bütün okuma ve yazmalar doğrulanmış çalışma alanına (`owner`) sınırlıdır; satıcı, fatura,
 * ödeme ve dağıtım kimlikleri o alana bağlıdır.
 * - Ödeme ve dağıtımları tek koşullu batch'te yazılır: ödeme kimliği yoksa, her faturanın güncel açık tutarı dağıtılan tutarı
 *   karşılıyorsa ve fatura aynı satıcının/para biriminin işlenmiş faturasıysa. Aynı kimlikle aynı içerik tekrar gelirse tek
 *   ödeme kalır (`repeated`); farklı içerik 409.
 * - Ters kayıt: ödeme silinmez; tek bir ters kayıt satırı eklenir (benzersiz dizin). Ters kayıtlı ödemenin dağıtımları bakiyeye
 *   girmez.
 * - İşlenmiş faturanın ödenecek toplamı ve vadesi revizyon koşuluyla değişir; önce/sonra değerleri, kişi ve neden ayrı satıra
 *   yazılır. Stok adedine ve maliyetine yazım yoktur.
 */
import { sql } from "drizzle-orm";
import { getD1 } from "@/db";
import {
  allocationProblem, paidByInvoice, resolveDue, supplierAccounts, validDate,
  type AllocationRecord, type DueBasis, type PayableSource, type PaymentInput, type PaymentRecord, type SupplierAccount, type SupplierCard,
} from "./payables";
import { PanelError } from "./provider-http";
import { StockConflict } from "./stock-plan";
import { guardedBatch, statement, testPause } from "./stock-store";

type InvoiceRow = Omit<PayableSource, "payable"> & {payable: string | null};

async function readAll(owner: string) {
  const [cards, invoices, payments, allocations] = await getD1().batch([
    statement(sql`SELECT id, name, tax_no AS taxNo, phone, email, note, due_days AS dueDays, revision FROM suppliers WHERE owner=${owner} ORDER BY name_key`),
    statement(sql`SELECT id, supplier_id AS supplierId, invoice_no AS invoiceNo, invoice_date AS invoiceDate, currency, payable_total AS payable,
      due_days AS dueDays, due_date AS dueDate, posted_at AS postedAt, revision
      FROM purchase_invoices WHERE owner=${owner} AND status='posted' AND supplier_id IS NOT NULL`),
    statement(sql`SELECT id, supplier_id AS supplierId, currency, amount, method, paid_on AS paidOn, note, reference, reverses, created_at AS createdAt, actor
      FROM supplier_payments WHERE owner=${owner}`),
    statement(sql`SELECT payment_id AS paymentId, invoice_id AS invoiceId, amount FROM payment_allocations WHERE owner=${owner}`),
  ]);
  return {cards: cards.results as SupplierCard[], invoices: invoices.results as InvoiceRow[], payments: payments.results as PaymentRecord[],
    allocations: allocations.results as AllocationRecord[]};
}

/** Cari listesi: her satıcının kartı, para birimi başına toplamları, faturaları ve ödemeleri. `today`: İstanbul takvim günü. */
export async function readPayables(owner: string, today: string): Promise<SupplierAccount[]> {
  const all = await readAll(owner);
  return supplierAccounts(all.cards, all.invoices, all.payments, all.allocations, today);
}

/** Cari kart: iletişim, not ve varsayılan vade günü. Ad ve vergi no Satın alma'daki satıcı kaydıdır. */
export async function saveCard(owner: string, c: {id: string; revision: string | null; phone: string | null; email: string | null; note: string;
  dueDays: number | null}): Promise<string> {
  const next = crypto.randomUUID();
  const same = c.revision === null ? sql`revision IS NULL` : sql`revision=${c.revision}`;
  const result = await statement(sql`UPDATE suppliers SET phone=${c.phone || null}, email=${c.email || null}, note=${c.note}, due_days=${c.dueDays},
    revision=${next} WHERE owner=${owner} AND id=${c.id} AND ${same}`).run();
  if (!result.meta.changes) {
    const exists = await statement(sql`SELECT 1 FROM suppliers WHERE owner=${owner} AND id=${c.id}`).first();
    throw exists ? new PanelError("Cari kart başka bir oturumda değişti. Güncel kartı açıp yeniden kaydedin.", 409)
      : new PanelError("Satıcı bulunamadı.", 404);
  }
  return next;
}

const hashOf = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)))),
  b => b.toString(16).padStart(2, "0")).join("");
const priorPayment = (owner: string, id: string) =>
  statement(sql`SELECT request_hash AS hash FROM supplier_payments WHERE owner=${owner} AND id=${id}`).first<{hash: string}>();
const replayed = "Bu işlem numarasıyla farklı bir ödeme kaydedilmiş. Ödeme geçmişini kontrol edin.";

/** Faturaya bağlı etkin dağıtım toplamı (kuruş): ters kaydı olmayan ödemelerin dağıtımları. */
const paidSql = (owner: string, invoice: string) => sql`COALESCE((SELECT SUM(CAST(a.amount AS INTEGER)) FROM payment_allocations AS a
  WHERE a.owner=${owner} AND a.invoice_id=${invoice}
    AND NOT EXISTS (SELECT 1 FROM supplier_payments AS r WHERE r.owner=${owner} AND r.reverses=a.payment_id)), 0)`;
/** Faturanın güncel açık tutarı (kuruş): ödenecek toplam − etkin dağıtımlar. */
const openSql = (owner: string, invoice: string) => sql`(CAST((SELECT payable_total FROM purchase_invoices WHERE owner=${owner} AND id=${invoice}) AS INTEGER)
  - ${paidSql(owner, invoice)})`;

/**
 * Gerçekleşmiş ödemeyi kaydeder ve faturalara dağıtır. Kurallar `allocationProblem` (okunan anlık görüntüde) ve aynı koşulların
 * SQL karşılığı (yazma anında) ile iki kez denetlenir; eşzamanlı ikinci ödeme açık tutarı aşamaz.
 */
export async function recordPayment(owner: string, actor: string, input: PaymentInput, today: string): Promise<{repeated: boolean}> {
  const hash = await hashOf(["pay", input.supplierId, input.currency, input.amount, input.method, input.paidOn, input.note, input.reference,
    input.allocations]);
  const prior = await priorPayment(owner, input.id);
  if (prior) { if (prior.hash !== hash) throw new PanelError(replayed, 409); return {repeated: true}; }
  if (!validDate(input.paidOn) || input.paidOn > today) throw new PanelError("Ödeme tarihi bugün veya daha önce olmalı.", 422);
  const all = await readAll(owner);
  if (!all.cards.some(c => c.id === input.supplierId)) throw new PanelError("Satıcı bulunamadı.", 404);
  const problem = allocationProblem(input, new Map(all.invoices.map(i => [i.id, i])), paidByInvoice(all.payments, all.allocations));
  if (problem) throw new PanelError(problem, 422);
  const conditions = [
    sql`NOT EXISTS (SELECT 1 FROM supplier_payments WHERE owner=${owner} AND id=${input.id})`,
    sql`EXISTS (SELECT 1 FROM suppliers WHERE owner=${owner} AND id=${input.supplierId})`,
    ...input.allocations.flatMap(a => [
      sql`EXISTS (SELECT 1 FROM purchase_invoices WHERE owner=${owner} AND id=${a.invoiceId} AND status='posted' AND supplier_id=${input.supplierId}
        AND currency=${input.currency} AND payable_total IS NOT NULL)`,
      sql`${openSql(owner, a.invoiceId)} >= ${Number(a.amount)}`,
    ]),
  ];
  const now = Date.now();
  await testPause("payment_write");
  try {
    await guardedBatch(conditions, [
      statement(sql`INSERT INTO supplier_payments (owner,id,request_hash,supplier_id,currency,amount,method,paid_on,note,reference,reverses,created_at,actor)
        VALUES (${owner},${input.id},${hash},${input.supplierId},${input.currency},${input.amount},${input.method},${input.paidOn},${input.note},
          ${input.reference},NULL,${now},${actor})`),
      ...input.allocations.map(a => statement(sql`INSERT INTO payment_allocations (owner,payment_id,invoice_id,amount)
        VALUES (${owner},${input.id},${a.invoiceId},${a.amount})`)),
    ]);
    return {repeated: false};
  } catch (e) {
    const again = await priorPayment(owner, input.id);
    if (again) { if (again.hash !== hash) throw new PanelError(replayed, 409); return {repeated: true}; }
    if (e instanceof StockConflict) throw new PanelError("Fatura bakiyesi bu arada değişti. Güncel açık tutarı kontrol edip yeniden kaydedin.", 409);
    throw e;
  }
}

/** Hatalı ödemeyi ters kayıtla düzeltir: aynı tutar, para birimi ve yöntem; dağıtımları bakiyeden çıkar. Tek ters kayıt. */
export async function reversePayment(owner: string, actor: string, id: string, payment: string, reason: string, today: string): Promise<{repeated: boolean}> {
  const hash = await hashOf(["reverse", payment, reason]);
  const prior = await priorPayment(owner, id);
  if (prior) { if (prior.hash !== hash) throw new PanelError(replayed, 409); return {repeated: true}; }
  const original = await statement(sql`SELECT supplier_id AS supplierId, currency, amount, method, reverses FROM supplier_payments
    WHERE owner=${owner} AND id=${payment}`).first<{supplierId: string; currency: string; amount: string; method: string; reverses: string | null}>();
  if (!original) throw new PanelError("Ödeme bulunamadı.", 404);
  if (original.reverses) throw new PanelError("Ters kayıt yeniden ters çevrilemez.", 422);
  try {
    await guardedBatch([sql`NOT EXISTS (SELECT 1 FROM supplier_payments WHERE owner=${owner} AND (id=${id} OR reverses=${payment}))`], [
      statement(sql`INSERT INTO supplier_payments (owner,id,request_hash,supplier_id,currency,amount,method,paid_on,note,reference,reverses,created_at,actor)
        VALUES (${owner},${id},${hash},${original.supplierId},${original.currency},${original.amount},${original.method},${today},${reason},'',
          ${payment},${Date.now()},${actor})`),
    ]);
    return {repeated: false};
  } catch (e) {
    const again = await priorPayment(owner, id);
    if (again) { if (again.hash !== hash) throw new PanelError(replayed, 409); return {repeated: true}; }
    if (e instanceof StockConflict) throw new PanelError("Bu ödeme daha önce ters kayıtla düzeltildi.", 409);
    throw e;
  }
}

export type TermsInput = {id: string; revision: string; payableTotal: string | null; dueBasis: DueBasis | null; dueDays: number | null;
  dueDate: string | null; reason: string};
/**
 * İşlenmiş faturanın ödenecek toplamı ve vadesi (#137). Taslakta bu alanlar taslak kaydıyla değişir; işlenmiş faturada yalnız
 * bu işlemle ve izlenebilir kayıtla. Toplam, faturaya bağlanmış ödemelerin altına indirilemez. Stok ve satırlar değişmez.
 */
export async function setInvoiceTerms(owner: string, actor: string, t: TermsInput): Promise<string> {
  const row = await statement(sql`SELECT status, invoice_date AS invoiceDate, payable_total AS payable, due_basis AS dueBasis, due_days AS dueDays,
    due_date AS dueDate, revision FROM purchase_invoices WHERE owner=${owner} AND id=${t.id}`).first<{status: string; invoiceDate: string | null;
    payable: string | null; dueBasis: DueBasis | null; dueDays: number | null; dueDate: string | null; revision: string}>();
  if (!row) throw new PanelError("Fatura bulunamadı.", 404);
  if (row.status !== "posted") throw new PanelError("Taslak faturada vade ve toplam taslakla birlikte kaydedilir.", 422);
  if (row.revision !== t.revision) throw new PanelError("Bu fatura başka bir oturumda değişti. Güncel faturayı açıp yeniden deneyin.", 409);
  const {due, error} = resolveDue(row.invoiceDate, {basis: t.dueBasis, days: t.dueDays, date: t.dueDate});
  if (error) throw new PanelError(error, 422);
  const all = await readAll(owner);
  const paid = paidByInvoice(all.payments, all.allocations).get(t.id) ?? BigInt(0);
  if (paid > BigInt(0) && (t.payableTotal === null || BigInt(t.payableTotal) < paid))
    throw new PanelError("Ödenecek toplam, faturaya bağlanmış ödemelerin altında olamaz. Önce hatalı ödemeyi ters kayıtla düzeltin.", 422);
  const before = {payableTotal: row.payable, dueBasis: row.dueBasis, dueDays: row.dueDays, dueDate: row.dueDate};
  const after = {payableTotal: t.payableTotal, ...due};
  const next = crypto.randomUUID(), now = Date.now();
  await testPause("terms_write");
  try {
    await guardedBatch([
      sql`EXISTS (SELECT 1 FROM purchase_invoices WHERE owner=${owner} AND id=${t.id} AND revision=${t.revision} AND status='posted')`,
      // #142 inceleme 4990985198: toplam silinirken etkin dağıtım 0, değişirken yeni toplamı aşmaz. Koşul yazmayla aynı D1
      // batch'inde (tek işlem) değerlendirilir; arada işlenen bir ödeme varsa düzeltme 409 ile geri alınır.
      t.payableTotal === null ? sql`${paidSql(owner, t.id)} = 0` : sql`${paidSql(owner, t.id)} <= ${Number(t.payableTotal)}`,
    ], [
      statement(sql`UPDATE purchase_invoices SET payable_total=${t.payableTotal}, due_basis=${due.dueBasis}, due_days=${due.dueDays}, due_date=${due.dueDate},
        revision=${next}, updated_at=${now} WHERE owner=${owner} AND id=${t.id} AND revision=${t.revision}`),
      statement(sql`INSERT INTO purchase_term_changes (owner,id,invoice_id,at,actor,before,after,reason)
        VALUES (${owner},${crypto.randomUUID()},${t.id},${now},${actor},${JSON.stringify(before)},${JSON.stringify(after)},${t.reason})`),
    ]);
  } catch (e) {
    if (e instanceof StockConflict) throw new PanelError("Bu fatura veya ödemeleri bu arada değişti. Güncel faturayı açıp yeniden deneyin.", 409);
    throw e;
  }
  return next;
}

export type TermChange = {at: number; actor: string; reason: string; before: Record<string, unknown>; after: Record<string, unknown>};
export async function readTermChanges(owner: string, invoiceId: string): Promise<TermChange[]> {
  const {results} = await statement(sql`SELECT at, actor, reason, before, after FROM purchase_term_changes WHERE owner=${owner} AND invoice_id=${invoiceId}
    ORDER BY at DESC`).all<{at: number; actor: string; reason: string; before: string; after: string}>();
  return results.map(r => ({...r, before: JSON.parse(r.before), after: JSON.parse(r.after)}));
}
