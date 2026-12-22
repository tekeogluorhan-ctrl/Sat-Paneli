// #138: cari alış ve ödeme geçmişi (saf fonksiyonlar). Kabul senaryosu: iki faturada aynı SKU, ilk faturada iki ürün ve iki kısmi ödeme.
import assert from "node:assert/strict";
import test from "node:test";
import { supplierAccounts, supplierStatements, type AllocationRecord, type PayableSource, type PaymentRecord, type ReturnRecord, type SupplierCard } from "../lib/commerce/payables";
import { historyCsv, historyPage, parseHistoryFilter, supplierHistory, type InvoiceProduct, type SupplierHistoryFilter } from "../lib/commerce/supplier-history";

const card = (id: string): SupplierCard => ({id, name: id, taxNo: null, phone: null, email: null, note: "", dueDays: null, revision: null});
const inv = (id: string, payable: string | null, extra: Partial<PayableSource> = {}): PayableSource => ({id, supplierId: "S", invoiceNo: id, invoiceDate: "2026-11-01",
  currency: "TRY", payable, dueDays: null, dueDate: null, postedAt: 1, revision: "r", ...extra});
const pay = (id: string, amount: string, paidOn: string, extra: Partial<PaymentRecord> = {}): PaymentRecord => ({id, supplierId: "S", currency: "TRY", amount, method: "transfer",
  paidOn, note: "", reference: "", reverses: null, createdAt: 2, actor: "a", ...extra});
const line = (invoiceId: string, id: string, name: string, sku: string, units: number, unit: string | null = null): InvoiceProduct => ({invoiceId, id, name, sku, docName: name, units, unit, content: unit ? 5 : 0});
const invoices = [inv("F-1", "1000000", {dueDate: "2026-12-01", dueDays: 30}), inv("F-2", "200000", {invoiceDate: "2026-12-10"}), inv("USD-1", "5000", {currency: "USD", invoiceDate: "2026-12-11"}),
  inv("ESKI", null, {invoiceDate: null, postedAt: Date.UTC(2026, 9, 31, 22)}), inv("X", "900", {supplierId: "T", invoiceNo: "F-1"})];
const payments = [pay("P1", "300000", "2026-11-05"), pay("P2", "250000", "2026-11-20", {method: "card"}), pay("P3", "77700", "2026-12-12", {method: "cash"}),
  pay("P4", "200000", "2026-12-13"), pay("R4", "200000", "2026-12-14", {reverses: "P4"})];
const allocations: AllocationRecord[] = [["P1", "F-1", "300000"], ["P2", "F-1", "200000"], ["P4", "F-2", "200000"]].map(([paymentId, invoiceId, amount]) => ({paymentId, invoiceId, amount}));
const goods: ReturnRecord = {id: "G", supplierId: "S", kind: "goods", currency: "TRY", amount: "50000", method: null, returnedOn: "2026-12-15", note: "", reference: "", invoiceId: "F-2", paymentId: null,
  reverses: null, createdAt: 3, actor: "a"};
const products = [line("F-1", "l1", "Maket bıçağı", "0105-1", 10, "PAK"), line("F-1", "l2", "Çelik cetvel", "CTV-1", 3), line("F-2", "l3", "Maket bıçağı", "0105-1", 4, "PAK"), line("X", "l4", "Başka ürün", "0105-1", 1)];
const account = supplierAccounts([card("S")], invoices, payments, allocations, "2026-12-22", [goods])[0];
const details = invoices.map(i => ({id: i.id, purchaseDate: i.invoiceDate, platform: i.id === "F-2" ? "trendyol" as const : null, source: "offline" as const, hasFile: i.id === "F-1"}));
const run = (f: SupplierHistoryFilter = {}, offset: number | null = 0) => supplierHistory(account, details, products, f, offset);
const ids = (f: SupplierHistoryFilter) => run(f).invoices.map(i => i.id);

test("fatura başına tek tutar; ürün ve ödeme sayısı toplamı katlamaz; ekstreyle aynı hesap", () => {
  const h = run(), f1 = h.invoices.find(i => i.id === "F-1")!;
  assert.deepEqual([f1.payable, f1.paid, f1.open, f1.state], ["1000000", "500000", "500000", "partial"]);
  assert.deepEqual(f1.products.map(p => p.sku), ["0105-1", "CTV-1"]);
  assert.deepEqual(f1.payments.map(p => [p.paidOn, p.method, p.amount]), [["2026-11-05", "transfer", "300000"], ["2026-11-20", "card", "200000"]], "bu faturaya ayrılan tutar");
  assert.equal(h.invoices.some(i => i.id === "X"), false, "başka carinin aynı numaralı faturası yok");
  assert.deepEqual(h.totals, [{currency: "TRY", invoices: 3, payable: "1200000", paid: "500000", open: "650000"}, {currency: "USD", invoices: 1, payable: "5000", paid: "0", open: "5000"}]);
  const total = account.totals.find(t => t.currency === "TRY")!, closing = supplierStatements(account).find(s => s.currency === "TRY")!.closing;
  assert.deepEqual([h.totals[0].open, (BigInt(total.open) - BigInt(total.advance)).toString()], [total.open, closing], "ekstre kapanışı = açık − avans");
  const f2 = h.invoices.find(i => i.id === "F-2")!;
  assert.deepEqual([f2.payments, f2.returned, f2.open], [[], "50000", "150000"], "ters kayıtlı ödeme sayılmaz; mal iadesi ayrı");
});

test("avans faturadan ayrı; kısmen dağıtılan ödemenin kalanı da görünür", () => {
  assert.deepEqual(run().advances.map(a => [a.id, a.amount]), [["P3", "77700"], ["P2", "50000"]]);
  assert.deepEqual(run({method: "cash"}).advances.map(a => a.id), ["P3"]);
  assert.deepEqual(run({to: "2026-11-30"}).advances.map(a => a.id), ["P2"]);
});

test("filtreler: tarih, ürün/SKU, fatura no, yöntem ve durum", () => {
  assert.deepEqual(ids({product: "0105-1"}), ["F-2", "F-1"], "aynı SKU'nun her belgesi ayrı");
  const f1 = run({product: "CELIK"}).invoices[0];
  assert.deepEqual([f1.id, f1.products.length, f1.hidden, f1.payable], ["F-1", 1, 1, "1000000"], "Türkçe katlama; fatura tutarı bütün kalır");
  assert.deepEqual(ids({invoice: "f-2"}), ["F-2"]);
  assert.deepEqual(ids({method: "card"}), ["F-1"]);
  assert.deepEqual([ids({state: "unpaid"}), ids({state: "partial"}), ids({state: "closed"}), ids({state: "overdue"}), ids({state: "missing"})], [["USD-1"], ["F-2", "F-1"], [], ["F-1"], ["ESKI"]]);
  assert.deepEqual(ids({from: "2026-12-10", to: "2026-12-10"}), ["F-2"], "uçlar dahil");
  assert.deepEqual(ids({from: "2026-11-01", to: "2026-11-01"}), ["F-1", "ESKI"], "fatura tarihi yoksa İstanbul işlenme günü");
  assert.equal(run({product: "yok"}).count, 0);
});

test("sayfalama ve CSV: bütün sonuç, tutar yalnız fatura satırında", () => {
  const many = supplierAccounts([card("S")], Array.from({length: historyPage + 3}, (_, n) => inv("N" + n, "100")), [], [], "2026-12-22")[0];
  const first = supplierHistory(many, [], [], {}), second = supplierHistory(many, [], [], {}, first.next);
  assert.deepEqual([first.invoices.length, first.next, second.invoices.length, second.next, first.totals[0].payable], [historyPage, historyPage, 3, null, "2300"]);
  assert.equal(supplierHistory(many, [], [], {}, null).invoices.length, historyPage + 3);
  const rows = historyCsv("S", run({product: "0105-1"}, null)), head = rows[0], col = (name: string) => rows.slice(1).map(r => r[head.indexOf(name)]).filter(v => v !== null);
  assert.ok(rows.every(r => r.length === head.length), "sütun sayısı");
  assert.deepEqual([col("Ödenecek"), col("Ödenen"), col("Kalan")], [["2000,00", "10000,00"], ["0,00", "5000,00"], ["1500,00", "5000,00"]]);
  assert.deepEqual([col("SKU"), col("Ödeme tutarı")], [["0105-1", "0105-1"], ["3000,00", "2000,00", "777,00", "500,00"]]);
  assert.deepEqual(rows.slice(1).map(r => r[0]), ["Fatura", "Ürün", "Fatura", "Ürün", "Ödeme", "Ödeme", "Avans", "Avans"]);
  assert.equal(col("Birim")[0], "PAK (5 ADT/PAK)");
});

test("filtre ayrıştırma tanınmayan değeri reddeder", () => {
  const parse = (q: Record<string, string>) => parseHistoryFilter(k => q[k]);
  assert.deepEqual(parse({from: "2026-01-01", product: " x ", method: "card", state: "overdue"}), {from: "2026-01-01", to: undefined, product: "x", invoice: undefined, method: "card", state: "overdue"});
  for (const bad of [{from: "2026-02-30"}, {from: "2026-02-02", to: "2026-02-01"}, {method: "cek"}, {state: "acik"}, {product: "x".repeat(101)}]) assert.equal(parse(bad as never), null, JSON.stringify(bad));
});
