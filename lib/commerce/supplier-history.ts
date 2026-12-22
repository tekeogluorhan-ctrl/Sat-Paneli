/**
 * Cari alış ve ödeme geçmişi (#138). Sunucu ve demo ortaktır. Tutar, ödeme ve durum, ekstrenin de kullandığı cari hesaptan
 * (`supplierAccounts`) gelir; ayrı bir hesap yapılmaz. Birim faturadır: ürün satırları ve ödemeler faturanın altında durur,
 * fatura toplamı ürün veya ödeme sayısınca katlanmaz. Kümülatif bakiye burada değil Ekstre'dedir.
 */
import { dueText, invoiceStateNames, methodNames, paymentMethods, validDate, type PayableInvoice, type PaymentMethod, type SupplierAccount } from "./payables";
import { fold, platformNames, sourceNames, type PurchasePlatform, type PurchaseSource } from "./purchase";

export const historyStates = ["unpaid", "partial", "closed", "overdue", "missing"] as const;
export type HistoryState = typeof historyStates[number];
export const historyStateNames: Record<HistoryState, string> = {unpaid: "Açık (ödenmedi)", partial: "Kısmi ödendi", closed: "Kapandı", overdue: "Vadesi geçmiş",
  missing: "Fatura toplamı eksik"};
export const historyPage = 20;

export type SupplierHistoryFilter = {from?: string; to?: string; product?: string; invoice?: string; method?: PaymentMethod; state?: HistoryState};
/** Faturanın hesap dışı alanları. `hasFile`: kullanıcının açabileceği PDF var. */
export type InvoiceDetail = {id: string; purchaseDate: string | null; platform: PurchasePlatform | null; source: PurchaseSource; hasFile: boolean};
/** `units` kartın satış birimindedir; sınıflandırılmamış kartta `unit` null ("adet"), `content` 0. */
export type InvoiceProduct = {invoiceId: string; id: string; name: string; sku: string; docName: string; units: number; unit: string | null; content: number};
export type InvoicePaymentPart = {id: string; paidOn: string; method: PaymentMethod; amount: string};
/** `products`: ürün filtresine uyan satırlar; `hidden`: aynı faturada filtre dışında kalan satır sayısı. */
export type HistoryInvoice = Pick<PayableInvoice, "id" | "invoiceNo" | "invoiceDate" | "currency" | "payable" | "paid" | "returned" | "refunded" | "open" | "overdue"
  | "state" | "dueDays" | "dueDate"> & Omit<InvoiceDetail, "id"> & {products: InvoiceProduct[]; hidden: number; payments: InvoicePaymentPart[]};
export type HistoryAdvance = {id: string; paidOn: string; method: PaymentMethod; currency: string; amount: string};
export type HistoryTotal = {currency: string; invoices: number; payable: string; paid: string; open: string};
export type SupplierHistory = {supplierId: string; invoices: HistoryInvoice[]; next: number | null; count: number; totals: HistoryTotal[]; advances: HistoryAdvance[]};

/** Adres sorgusundan filtre; tanınmayan değer sessizce yok sayılmaz, null döner. */
export function parseHistoryFilter(get: (key: string) => string | null | undefined): SupplierHistoryFilter | null {
  const from = get("from") || undefined, to = get("to") || undefined, method = get("method") || undefined, state = get("state") || undefined;
  const product = get("product")?.trim() || undefined, invoice = get("invoice")?.trim() || undefined;
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) return null;
  if ((product?.length ?? 0) > 100 || (invoice?.length ?? 0) > 100) return null;
  if (method && !paymentMethods.includes(method as PaymentMethod)) return null;
  if (state && !historyStates.includes(state as HistoryState)) return null;
  return {from, to, product, invoice, method: method as PaymentMethod | undefined, state: state as HistoryState | undefined};
}

/** Ekstreyle aynı fatura günü: fatura tarihi, yoksa işlendiği İstanbul takvim günü. */
const invoiceDay = (i: PayableInvoice) => i.invoiceDate ?? (i.postedAt ? new Date(i.postedAt + 3 * 3_600_000).toISOString().slice(0, 10) : "");

/**
 * Filtrelenmiş geçmiş. Tarih fatura gününe, avansta ödeme gününe uygulanır; ödeme yöntemi faturaya bağlı geçerli ödemelerden
 * birine uymalıdır. Ters kayıtla düzeltilen ödeme listelenmez (ödenen tutara da girmez). Avanslar ürün, fatura ve durum
 * filtresinden bağımsız, ayrı listedir. `offset` null ise bütün faturalar döner (CSV).
 */
export function supplierHistory(account: SupplierAccount, details: InvoiceDetail[], products: InvoiceProduct[], f: SupplierHistoryFilter, offset: number | null = 0): SupplierHistory {
  const detail = new Map(details.map(d => [d.id, d])), lines = new Map<string, InvoiceProduct[]>(), paidBy = new Map<string, InvoicePaymentPart[]>();
  for (const p of products) lines.set(p.invoiceId, [...(lines.get(p.invoiceId) ?? []), p]);
  const live = account.payments.filter(p => !p.reverses && !p.reversedBy);
  for (const p of live) for (const a of p.allocations)
    paidBy.set(a.invoiceId, [...(paidBy.get(a.invoiceId) ?? []), {id: p.id, paidOn: p.paidOn, method: p.method, amount: a.amount}]);
  const within = (day: string) => (!f.from || day >= f.from) && (!f.to || day <= f.to);
  const product = f.product ? fold(f.product) : "", invoice = f.invoice ? fold(f.invoice) : "";
  const found: HistoryInvoice[] = [];
  for (const i of account.invoices) {
    const all = lines.get(i.id) ?? [], payments = (paidBy.get(i.id) ?? []).sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.id.localeCompare(b.id));
    const shown = product ? all.filter(l => [l.name, l.sku, l.docName].some(v => fold(v).includes(product))) : all;
    if (!within(invoiceDay(i)) || (product && !shown.length) || (invoice && !fold(i.invoiceNo).includes(invoice))) continue;
    if (f.method && !payments.some(p => p.method === f.method)) continue;
    if (f.state && (f.state === "overdue" ? i.overdue === "0" : i.state !== f.state)) continue;
    const d = detail.get(i.id);
    found.push({id: i.id, invoiceNo: i.invoiceNo, invoiceDate: i.invoiceDate, currency: i.currency, payable: i.payable, paid: i.paid, returned: i.returned,
      refunded: i.refunded, open: i.open, overdue: i.overdue, state: i.state, dueDays: i.dueDays, dueDate: i.dueDate, purchaseDate: d?.purchaseDate ?? null,
      platform: d?.platform ?? null, source: d?.source ?? "offline", hasFile: d?.hasFile ?? false, products: shown, hidden: all.length - shown.length, payments});
  }
  const sum = (rows: HistoryInvoice[], key: "payable" | "paid" | "open") => rows.reduce((n, r) => n + BigInt(r[key] ?? "0"), BigInt(0)).toString();
  const totals = [...new Set(found.map(i => i.currency))].sort().map(currency => {
    const own = found.filter(i => i.currency === currency);
    return {currency, invoices: own.length, payable: sum(own, "payable"), paid: sum(own, "paid"), open: sum(own, "open")};
  });
  const advances = live.filter(p => BigInt(p.advance) > BigInt(0) && within(p.paidOn) && (!f.method || p.method === f.method))
    .map(p => ({id: p.id, paidOn: p.paidOn, method: p.method, currency: p.currency, amount: p.advance}));
  const page = offset === null ? found : found.slice(offset, offset + historyPage);
  return {supplierId: account.supplier.id, invoices: page, next: offset !== null && found.length > offset + historyPage ? offset + historyPage : null,
    count: found.length, totals, advances};
}

export const productUnits = (p: Pick<InvoiceProduct, "unit" | "content">) => !p.unit ? "adet" : p.unit + (p.content ? " (" + p.content + " ADT/" + p.unit + ")" : "");
export const invoiceOrigin = (i: Pick<HistoryInvoice, "platform" | "source">) => i.platform ? platformNames[i.platform] : sourceNames[i.source];

const day = (d: string | null) => d ? d.split("-").reverse().join(".") : "";
const amount = (v: string | null) => { if (v === null) return ""; const s = v.padStart(3, "0"); return s.slice(0, -2) + "," + s.slice(-2); };
/**
 * Seçili görünümün CSV satırları. Fatura toplamı, ödenen ve kalan yalnız "Fatura" satırındadır; ürün ve ödeme kendi satırında,
 * ödeme tutarı ayrı sütundadır. Sütun toplamı bu yüzden katlanmaz.
 */
export function historyCsv(supplier: string, h: Pick<SupplierHistory, "invoices" | "advances">): (string | number | null)[][] {
  const head = ["Satır", "Cari", "Fatura no", "Fatura tarihi", "Alış tarihi", "Platform", "Vade", "Durum", "Para birimi", "Ödenecek", "Ödenen", "Mal iadesi", "Para iadesi", "Kalan",
    "Ürün", "SKU", "Miktar", "Birim", "Ödeme tarihi", "Ödeme yöntemi", "Ödeme tutarı"];
  const rows: (string | number | null)[][] = [head], none = (n: number) => Array<null>(n).fill(null);
  for (const i of h.invoices) {
    const base = [supplier, i.invoiceNo, day(i.invoiceDate), day(i.purchaseDate), invoiceOrigin(i), dueText(i), invoiceStateNames[i.state] + (i.overdue !== "0" ? " · vadesi geçmiş" : ""), i.currency];
    rows.push(["Fatura", ...base, amount(i.payable), amount(i.paid), amount(i.returned), amount(i.refunded), amount(i.open), ...none(7)]);
    for (const p of i.products) rows.push(["Ürün", ...base, ...none(5), p.name, p.sku, p.units, productUnits(p), ...none(3)]);
    for (const p of i.payments) rows.push(["Ödeme", ...base, ...none(9), day(p.paidOn), methodNames[p.method], amount(p.amount)]);
  }
  for (const a of h.advances) rows.push(["Avans", supplier, ...none(6), a.currency, ...none(9), day(a.paidOn), methodNames[a.method], amount(a.amount)]);
  return rows;
}
