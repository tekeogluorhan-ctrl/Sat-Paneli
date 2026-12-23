// #147: tedarikçi iadesi kuralları ve cari ekstre (saf fonksiyonlar).
import assert from "node:assert/strict";
import test from "node:test";
import {
  balanceSide, invoicePaymentProblem, returnInputProblem, returnProblem, supplierAccounts, supplierStatements,
  type AllocationRecord, type PayableSource, type PaymentRecord, type ReturnInput, type ReturnRecord, type SupplierCard,
} from "../lib/commerce/payables";

const card: SupplierCard = {id: "S", name: "S", taxNo: null, phone: null, email: null, note: "", dueDays: null, revision: null};
const inv = (id: string, payable: string | null, extra: Partial<PayableSource> = {}): PayableSource => ({id, supplierId: "S", invoiceNo: id, invoiceDate: "2026-12-01",
  currency: "TRY", payable, dueDays: null, dueDate: null, postedAt: 1, revision: "r", ...extra});
const pay = (id: string, amount: string, extra: Partial<PaymentRecord> = {}): PaymentRecord => ({id, supplierId: "S", currency: "TRY", amount, method: "transfer",
  paidOn: "2026-12-05", note: "", reference: "", reverses: null, createdAt: 2, actor: "a", ...extra});
const ret = (id: string, kind: "goods" | "refund", amount: string, extra: Partial<ReturnRecord> = {}): ReturnRecord => ({id, supplierId: "S", kind, currency: "TRY", amount,
  method: kind === "refund" ? "transfer" : null, returnedOn: "2026-12-10", note: "", reference: "", invoiceId: null, paymentId: null, reverses: null, createdAt: 3, actor: "a", ...extra});
const account = (i: PayableSource[], p: PaymentRecord[] = [], a: AllocationRecord[] = [], r: ReturnRecord[] = []) => supplierAccounts([card], i, p, a, "2026-12-22", r)[0];
const alloc = (paymentId: string, invoiceId: string, amount: string) => ({paymentId, invoiceId, amount});

test("kabul örneği: 10.000 alış faturası Alacak, 3.000 havale Borç, kalan 7.000 Alacak", () => {
  const [s] = supplierStatements(account([inv("F-1", "1000000")], [pay("P", "300000")], [alloc("P", "F-1", "300000")]));
  assert.deepEqual(s.rows.map(r => [r.label, r.invoiceIds[0], r.method, r.debit, r.credit, r.balance, balanceSide(r.balance)]), [
    ["Alış faturası", "F-1", null, null, "1000000", "1000000", "Alacak"],
    ["Ödeme", "F-1", "transfer", "300000", null, "700000", "Alacak"]]);
  assert.deepEqual(s.rows.map(r => [r.reference, r.description, r.invoiceIds]), [["", "Satın alma kaydı", ["F-1"]], ["", "", ["F-1"]]]);
  assert.deepEqual([s.debit, s.credit, s.closing], ["300000", "1000000", "700000"]);
});

test("mal iadesi borçtan düşer; para iadesi ayrı hareket ve aynı tutar iki kez düşmez", () => {
  const invoices = [inv("F-1", "1000000")], full = [pay("P", "1000000")], a = [alloc("P", "F-1", "1000000")];
  const goods = ret("G", "goods", "200000", {invoiceId: "F-1"}), refund = ret("R", "refund", "200000", {invoiceId: "F-1", createdAt: 4});
  // Ödenmiş faturaya mal iadesi: tedarikçideki alacağımız 2.000; para gelince hesap kapanır.
  let acc = account(invoices, full, a, [goods]);
  assert.deepEqual([acc.invoices[0].state, acc.totals[0].open, acc.totals[0].advance], ["closed", "0", "200000"]);
  acc = account(invoices, full, a, [goods, refund]);
  assert.deepEqual([acc.invoices[0].state, acc.totals[0].open, acc.totals[0].advance], ["closed", "0", "0"]);
  const [s] = supplierStatements(acc);
  assert.deepEqual(s.rows.map(r => [r.label, r.debit, r.credit, r.balance, balanceSide(r.balance)]), [
    ["Alış faturası", null, "1000000", "1000000", "Alacak"], ["Ödeme", "1000000", null, "0", "Kapalı"],
    ["Mal iadesi", "200000", null, "-200000", "Borç"], ["Para iadesi", null, "200000", "0", "Kapalı"]]);
  assert.equal(returnProblem(invoices, full, a, [goods, refund]), null);
  assert.match(returnProblem(invoices, full, a, [goods, refund, ret("R2", "refund", "1")])!, /alacağınızı aşıyor/, "ikinci para iadesi dayanaksız");
  // Ödenmemiş fatura: mal iadesi açığı düşürür, dayanaksız para iadesi reddedilir.
  acc = account(invoices, [], [], [goods]);
  assert.deepEqual([acc.invoices[0].open, acc.invoices[0].state], ["800000", "partial"]);
  assert.match(returnProblem(invoices, [], [], [goods, refund])!, /ödemeyi aşamaz/);
  assert.match(returnProblem(invoices, [], [], [goods, ret("G2", "goods", "800001", {invoiceId: "F-1"})])!, /toplamını aşamaz/);
  assert.match(returnProblem([inv("M", null)], [], [], [ret("G", "goods", "1", {invoiceId: "M"})])!, /toplamı eksik/);
});

test("avans ödemesinin para iadesi avansı düşürür, dağıtılmış kısmı aşamaz", () => {
  const invoices = [inv("F-1", "100000")], p = [pay("P", "150000")], a = [alloc("P", "F-1", "100000")];
  const r = ret("R", "refund", "50000", {paymentId: "P"});
  assert.equal(returnProblem(invoices, p, a, [r]), null);
  const acc = account(invoices, p, a, [r]);
  assert.deepEqual([acc.payments[0].advance, acc.totals[0].advance, acc.totals[0].open], ["0", "0", "0"]);
  assert.match(returnProblem(invoices, p, a, [r, ret("R2", "refund", "1", {paymentId: "P"})])!, /dağıtılmamış kısmını aşıyor/);
});

test("alan kuralları: yöntem yalnız para iadesinde zorunlu; başka cari, para birimi ve çift bağ reddedilir", () => {
  const input: ReturnInput = {id: "X", supplierId: "S", kind: "goods", currency: "TRY", amount: "100", method: null, returnedOn: "2026-12-10", note: "", reference: "", invoiceId: null, paymentId: null};
  const invoices = [inv("F-1", "1000"), inv("U", "1000", {currency: "USD"}), inv("O", "1000", {supplierId: "T"})], payments = [pay("P", "100"), pay("V", "100"), pay("V2", "100", {reverses: "V"})];
  const problem = (x: Partial<ReturnInput>) => returnInputProblem({...input, ...x}, invoices, payments, "2026-12-22");
  assert.equal(problem({}), null, "mahsup edilen iade yöntemsiz");
  assert.match(problem({kind: "refund"})!, /yöntemini seçin/);
  assert.equal(problem({kind: "refund", method: "cash"}), null);
  assert.match(problem({method: "cash"})!, /ayrıca para iadesi/);
  assert.match(problem({amount: "0"})!, /sıfırdan büyük/);
  assert.match(problem({returnedOn: "2026-12-23"})!, /bugün veya daha önce/);
  assert.match(problem({invoiceId: "O"})!, /aynı cari/);
  assert.match(problem({invoiceId: "yok"})!, /aynı cari/);
  assert.match(problem({invoiceId: "U"})!, /aynı para birimi/);
  assert.match(problem({kind: "refund", method: "cash", invoiceId: "F-1", paymentId: "P"})!, /ikisine birden/);
  assert.match(problem({kind: "refund", method: "cash", paymentId: "V"})!, /Ters kayıtla/);
});

test("ekstre: aynı tarih sırası girişten bağımsız, tarih filtresi önceki bakiyeyi devreder, para birimleri ayrı", () => {
  const day = "2026-12-10";
  const invoices = [inv("F-1", "1000000"), inv("F-2", "50000", {invoiceDate: day, postedAt: 9}), inv("F-0", "20000", {invoiceDate: day, postedAt: 5}),
    inv("U-1", "7000", {currency: "USD"}), inv("M-1", null, {invoiceDate: day, postedAt: 99})];
  const payments = [pay("P", "300000"), pay("P2", "10000", {paidOn: day, createdAt: 1}), pay("P2x", "10000", {paidOn: day, createdAt: 12, reverses: "P2"})];
  const returns = [ret("G", "goods", "5000", {createdAt: 2})];
  const a = [alloc("P", "F-1", "300000")];
  const [try1, usd] = supplierStatements(account(invoices, payments, a, returns), {from: day, to: day});
  const [try2] = supplierStatements(account([...invoices].reverse(), [...payments].reverse(), a, returns), {from: day, to: day});
  assert.deepEqual(try1, try2);
  assert.deepEqual(try1.rows.map(r => r.id), ["F-0", "F-2", "M-1", "P2", "G", "P2x"]);
  assert.equal(try1.opening, "700000", "önceki bakiye");
  assert.deepEqual(try1.rows.map(r => r.balance), ["720000", "770000", "770000", "760000", "755000", "765000"]);
  assert.deepEqual([try1.debit, try1.credit, try1.closing], ["15000", "80000", "765000"]);
  assert.match(try1.rows[2].description, /toplamı eksik/);
  assert.deepEqual([usd.currency, usd.opening, usd.rows.length, usd.closing], ["USD", "7000", 0, "7000"]);
});

test("ekstre kapanışı her durumda açık borç − alacak toplamına eşittir", () => {
  const invoices = [inv("A", "100000"), inv("B", "30000"), inv("C", "5000", {currency: "EUR"})];
  const payments = [pay("P", "120000"), pay("Q", "9000"), pay("Qx", "9000", {reverses: "Q"})], a = [alloc("P", "A", "100000"), alloc("Q", "B", "9000")];
  const returns = [ret("1", "goods", "40000", {invoiceId: "A"}), ret("2", "refund", "15000", {invoiceId: "A"}), ret("3", "refund", "20000", {paymentId: "P"}), ret("4", "goods", "700"),
    ret("5", "goods", "600"), ret("5x", "goods", "600", {reverses: "5"})];
  assert.equal(returnProblem(invoices, payments, a, returns), null);
  const acc = account(invoices, payments, a, returns);
  for (const s of supplierStatements(acc)) {
    const t = acc.totals.find(x => x.currency === s.currency)!;
    assert.equal(s.closing, (BigInt(t.open) - BigInt(t.advance)).toString(), s.currency);
  }
});

test("faturayla ödeme (#148): boş geçerli; tutar, yöntem, tarih ve toplam denetimi", () => {
  const p = {amount: "300000", method: "transfer" as const, paidOn: "2026-12-22"}, day = "2026-12-22";
  assert.equal(invoicePaymentProblem(null, null, day), null);
  assert.equal(invoicePaymentProblem(p, "1000000", day), null);
  assert.equal(invoicePaymentProblem(p, "300000", day), null, "tam ödeme");
  assert.match(invoicePaymentProblem({...p, amount: "0"}, "1000000", day)!, /tutarı girin/);
  assert.match(invoicePaymentProblem({...p, method: null}, "1000000", day)!, /yöntemi seçin/);
  assert.match(invoicePaymentProblem({...p, paidOn: "2026-12-23"}, "1000000", day)!, /bugün veya daha önce/);
  assert.match(invoicePaymentProblem(p, null, day)!, /önce ödenecek toplam/);
  assert.match(invoicePaymentProblem(p, "299999", day)!, /aşamaz/);
});


test("ekstre: iki faturaya dağıtılan ödeme ve ters kaydı, dekont ve fatura bağlarını ayrı tutar", () => {
  const invoices = [inv("F-1", "20000"), inv("F-2", "10000")];
  const payments = [pay("P", "30000", {reference: "DEK-1"}), pay("PX", "30000", {reverses: "P"})];
  const [s] = supplierStatements(account(invoices, payments, [alloc("P", "F-1", "20000"), alloc("P", "F-2", "10000")]));
  const [paid, reversed] = s.rows.filter(r => r.kind === "payment");
  assert.deepEqual([paid.reference, paid.invoiceIds, reversed.invoiceIds, s.closing], ["DEK-1", ["F-1", "F-2"], ["F-1", "F-2"], "30000"]);
});
