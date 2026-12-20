// #137 Cari İşlemler: saf kurallar (vade, durum, dağıtım, ters kayıt) ve statik demonun bellek içi aynı akışı.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoBackend } from "../demo/demo-backend";
import {
  addDays, allocationProblem, daysBetween, dueInputOf, dueText, editDue, emptyDue, invoiceState, paidByInvoice, resolveDue, supplierAccounts,
  type PayableSource, type PaymentRecord, type SupplierCard,
} from "../lib/commerce/payables";
import { istanbulDate } from "../lib/commerce/management";
import { textInvoicePdf } from "./pdf-fixtures.mjs";

test("vade: 19.12.2026 + 30 gün = 18.01.2027; 18.01.2027 → 30 gün; 0 gün aynı gün; boş vade girilmedi", () => {
  assert.equal(addDays("2026-12-19", 30), "2027-01-18");
  assert.equal(daysBetween("2026-12-19", "2027-01-18"), 30);
  assert.deepEqual(resolveDue("2026-12-19", {basis: "days", days: 30, date: null}).due, {dueBasis: "days", dueDays: 30, dueDate: "2027-01-18"});
  assert.deepEqual(resolveDue("2026-12-19", {basis: "date", days: 7, date: "2027-01-18"}).due, {dueBasis: "date", dueDays: 30, dueDate: "2027-01-18"},
    "son düzenlenen alan kaynak; çelişen gün yeniden hesaplanır");
  assert.equal(dueText(resolveDue("2026-12-19", {basis: "days", days: 0, date: null}).due), "Aynı gün · 19.12.2026");
  assert.equal(dueText(resolveDue("2026-12-19", {basis: null, days: null, date: null}).due), "Vade girilmedi");
  assert.match(resolveDue("2026-12-19", {basis: "date", days: null, date: "2026-12-01"}).error!, /önce olamaz/);
  assert.match(resolveDue("2026-12-19", {basis: "days", days: -1, date: null}).error!, /tam sayı/);
  assert.equal(addDays("2028-02-28", 1), "2028-02-29", "artık yıl");
  // Form: fatura tarihi değişince aktif kaynağa göre yeniden hesaplanır.
  const days = editDue("2026-12-19", {...emptyDue, basis: "days", daysText: "30"});
  assert.equal(days.date, "2027-01-18");
  assert.equal(editDue("2026-12-20", days).date, "2027-01-19", "gün kaynağı: tarih kayar");
  const date = editDue("2026-12-19", {...emptyDue, basis: "date", date: "2027-01-18"});
  assert.equal(date.daysText, "30");
  assert.equal(editDue("2026-12-20", date).daysText, "29", "tarih kaynağı: gün değişir");
  assert.deepEqual(dueInputOf(days).input, {basis: "days", days: 30, date: "2027-01-18"});
  assert.match(dueInputOf({...emptyDue, basis: "days", daysText: "3,5"}).error!, /tam sayı/);
});

const card = (id: string): SupplierCard => ({id, name: id, taxNo: null, phone: null, email: null, note: "", dueDays: null, revision: null});
const inv = (id: string, payable: string | null, extra: Partial<PayableSource> = {}): PayableSource => ({id, supplierId: "S", invoiceNo: id, invoiceDate: "2026-12-19",
  currency: "TRY", payable, dueDays: 30, dueDate: "2027-01-18", postedAt: 1, revision: "r", ...extra});
const payment = (id: string, amount: string, extra: Partial<PaymentRecord> = {}): PaymentRecord => ({id, supplierId: "S", currency: "TRY", amount, method: "card",
  paidOn: "2026-12-19", note: "", reference: "", reverses: null, createdAt: 1, actor: "a", ...extra});

test("durum ve toplamlar: 12.000 → kart 5.000 kısmi (7.000 açık) → havale 7.000 kapandı; vadesi geçen yalnız açık; para birimleri ayrı; eksik toplam", () => {
  const invoices = [inv("F1", "1200000"), inv("ESK", null), inv("USD", "50000", {currency: "USD", dueDate: "2026-12-01"})];
  const a1 = [{paymentId: "P1", invoiceId: "F1", amount: "500000"}];
  let acc = supplierAccounts([card("S")], invoices, [payment("P1", "500000")], a1, "2027-02-01")[0];
  const f1 = acc.invoices.find(i => i.id === "F1")!;
  assert.deepEqual([f1.state, f1.open, f1.overdue], ["partial", "700000", "700000"]);
  acc = supplierAccounts([card("S")], invoices, [payment("P1", "500000"), payment("P2", "700000", {method: "transfer"})],
    [...a1, {paymentId: "P2", invoiceId: "F1", amount: "700000"}], "2027-02-01")[0];
  assert.deepEqual([acc.invoices.find(i => i.id === "F1")!.state, acc.invoices.find(i => i.id === "F1")!.open], ["closed", "0"]);
  assert.deepEqual(acc.totals.map(t => [t.currency, t.open, t.overdue, t.missing]), [["TRY", "0", "0", 1], ["USD", "50000", "50000", 0]]);
  assert.equal(acc.invoices.find(i => i.id === "ESK")!.state, "missing");
  assert.equal(invoiceState(inv("X", "100"), BigInt(0), "2027-01-18").overdue, "0", "vade günü henüz geçmedi");
});

test("dağıtım: ödeme toplamı aşılamaz; açık tutar aşılamaz; başka satıcı/para birimi ve eksik toplam reddedilir; kalan avans; ters kayıt bakiyeden çıkarır", () => {
  const invoices = new Map([["A", inv("A", "300000")], ["B", inv("B", "100000")], ["U", inv("U", "100", {currency: "USD"})],
    ["O", inv("O", "100", {supplierId: "Other"})], ["M", inv("M", null)]]);
  const paid = new Map<string, bigint>();
  const base = {supplierId: "S", currency: "TRY", amount: "450000"};
  assert.equal(allocationProblem({...base, allocations: [{invoiceId: "A", amount: "300000"}, {invoiceId: "B", amount: "100000"}]}, invoices, paid), null);
  assert.match(allocationProblem({...base, amount: "350000", allocations: [{invoiceId: "A", amount: "300000"}, {invoiceId: "B", amount: "100000"}]}, invoices, paid)!, /aşamaz/);
  assert.match(allocationProblem({...base, allocations: [{invoiceId: "B", amount: "100001"}]}, invoices, paid)!, /açık tutarını aşıyor/);
  assert.match(allocationProblem({...base, allocations: [{invoiceId: "U", amount: "1"}]}, invoices, paid)!, /para birimi/);
  assert.match(allocationProblem({...base, allocations: [{invoiceId: "O", amount: "1"}]}, invoices, paid)!, /aynı satıcı/);
  assert.match(allocationProblem({...base, allocations: [{invoiceId: "M", amount: "1"}]}, invoices, paid)!, /toplamı eksik/);
  assert.match(allocationProblem({...base, allocations: [{invoiceId: "A", amount: "1"}, {invoiceId: "A", amount: "1"}]}, invoices, paid)!, /tek dağıtım/);
  const payments = [payment("P", "450000"), payment("R", "450000", {reverses: "P"})];
  const allocations = [{paymentId: "P", invoiceId: "A", amount: "300000"}];
  assert.equal(paidByInvoice(payments, allocations).get("A"), undefined, "ters kayıtlı ödemenin dağıtımı sayılmaz");
  const acc = supplierAccounts([card("S")], [...invoices.values()].filter(i => i.supplierId === "S"), payments, allocations, "2026-12-19")[0];
  assert.deepEqual([acc.totals.find(t => t.currency === "TRY")!.advance, acc.payments.find(p => p.id === "P")!.reversedBy], ["0", "R"]);
  const live = supplierAccounts([card("S")], [inv("A", "300000")], [payment("P", "450000")], allocations, "2026-12-19")[0];
  assert.equal(live.totals[0].advance, "150000", "faturaya bağlanmayan kısım avans");
});

test("demo: satın almada satıcı ve işlenmiş fatura → cari; kısmi ve tam ödeme, tekrar, ters kayıt; stok değişmez", async () => {
  const start = Date.UTC(2026, 11, 19, 12, 0), backend = createDemoBackend(start, () => start), today = istanbulDate(start);
  const purchases = backend.client.purchases!, payables = backend.client.payables!;
  const supplier = (await purchases.save({action: "save-supplier", id: crypto.randomUUID(), name: "Örnek Tedarik", taxNo: null})).body.supplier!;
  assert.equal((await payables.read()).body.accounts!.find(a => a.supplier.id === supplier.id)!.invoices.length, 0);
  // Kart: varsayılan vade 30 gün → Satın alma'daki satıcı listesine gelir.
  const sup = (await payables.read()).body.accounts!.find(a => a.supplier.id === supplier.id)!.supplier;
  assert.equal((await payables.save({action: "save-card", id: sup.id, revision: sup.revision, phone: null, email: null, note: "Not", dueDays: 30})).ok, true);
  assert.equal((await purchases.list({})).body.suppliers!.find(s => s.id === supplier.id)!.dueDays, 30);
  const card0 = (await backend.client.direct.read()).body.panel!.products.find(p => p.sku === "EV-405")!;
  const id = crypto.randomUUID();
  const draft = {id, revision: null, source: "offline", platform: null, supplierId: supplier.id, invoiceNo: "F-137", invoiceDate: "2026-12-19", purchaseDate: today,
    deliveredDate: today, currency: "TRY", stockTotal: "100000", waybillNo: null, waybillDate: null, review: [], payableTotal: "1200000", dueBasis: "days", dueDays: 30, dueDate: null,
    lines: [{id: crypto.randomUUID(), docName: "Mum", docCode: "", docUnit: "ADET", units: 2, total: "100000", match: {product: card0.id}, link: null, review: []}]};
  const saved = await purchases.save({action: "save-draft", draft});
  assert.equal(saved.ok, true, JSON.stringify(saved.body));
  assert.equal(saved.body.purchase!.dueDate, "2027-01-18");
  const pdf = new File([textInvoicePdf([["Fatura No: F-137"]]) as BlobPart], "f.pdf", {type: "application/pdf"});
  const up = await purchases.upload(id, "invoice", saved.body.purchase!.revision, pdf);
  assert.equal(up.ok, true, JSON.stringify(up.body));
  const check = (await purchases.check(id)).body.check!;
  const post = await purchases.save({action: "post", id, revision: (up.ok ? up.body.purchase! : saved.body.purchase!).revision,
    stock: Object.fromEntries(check.items.map(i => [i.productId, i.revision])), acknowledge: true});
  assert.equal(post.ok, true, JSON.stringify(post.body));
  const stockAfterPost = (await backend.client.direct.read()).body.panel!.products.find(p => p.id === card0.id)!.quantity;
  const pay = (amount: string, method: "card" | "transfer", rid = crypto.randomUUID()) => payables.save({action: "pay", id: rid, supplierId: supplier.id, currency: "TRY",
    amount, method, paidOn: today, note: "", reference: "", allocations: [{invoiceId: id, amount}]});
  const first = crypto.randomUUID();
  let r = await pay("500000", "card", first);
  let invoice = r.body.accounts!.find(a => a.supplier.id === supplier.id)!.invoices[0];
  assert.deepEqual([invoice.state, invoice.open], ["partial", "700000"]);
  r = await pay("500000", "card", first);
  assert.equal(r.body.repeated, true, "aynı istek tek ödeme");
  r = await pay("700000", "transfer");
  invoice = r.body.accounts!.find(a => a.supplier.id === supplier.id)!.invoices[0];
  assert.deepEqual([invoice.state, invoice.open], ["closed", "0"]);
  r = await payables.save({action: "reverse", id: crypto.randomUUID(), payment: first, reason: "Yanlış kart"});
  invoice = r.body.accounts!.find(a => a.supplier.id === supplier.id)!.invoices[0];
  assert.deepEqual([invoice.state, invoice.open], ["partial", "500000"]);
  assert.equal((await payables.save({action: "pay", id: crypto.randomUUID(), supplierId: supplier.id, currency: "TRY", amount: "1", method: "cash", paidOn: today,
    note: "", reference: "", allocations: [{invoiceId: id, amount: "600000"}]})).status, 422);
  assert.equal((await payables.save({action: "pay"} as never)).status, 400, "üretimdeki komut doğrulaması");
  // İşlenmiş fatura düzeltmesi: izlenebilir kayıt.
  const p = (await purchases.get(id)).body.purchase!;
  const terms = await purchases.save({action: "set-terms", id, revision: p.revision, payableTotal: "1200000", dueBasis: "date", dueDays: null, dueDate: "2027-02-02",
    reason: "Satıcı vadeyi uzattı"});
  assert.equal(terms.ok, true, JSON.stringify(terms.body));
  assert.deepEqual([terms.body.purchase!.dueDays, terms.body.terms!.length, terms.body.terms![0].reason], [45, 1, "Satıcı vadeyi uzattı"]);
  assert.equal((await backend.client.direct.read()).body.panel!.products.find(x => x.id === card0.id)!.quantity, stockAfterPost, "cari kayıtlar stoğa yazmaz");
});

test("#142 inceleme: satıcı varsayılan vadesi elle seçim, PDF ve satıcı değişiminde aynı kural; elle girilen vade korunur", async () => {
  const {supplierDue} = await import("../lib/commerce/payables");
  const start = {due: emptyDue, auto: false};
  const a = supplierDue("2026-12-19", start, 30);
  assert.deepEqual([a.due.daysText, a.due.date, a.auto], ["30", "2027-01-18", true], "boş vade → satıcı varsayılanı");
  const b = supplierDue("2026-12-19", a, 45);
  assert.deepEqual([b.due.daysText, b.due.date, b.auto], ["45", "2027-02-02", true], "satıcı değişince yeni varsayılan");
  assert.deepEqual(supplierDue("2026-12-19", b, null), {due: emptyDue, auto: false}, "varsayılanı olmayan satıcı → otomatik vade kalkar");
  const manual = {due: editDue("2026-12-19", {...emptyDue, basis: "days", daysText: "10"}), auto: false};
  assert.deepEqual(supplierDue("2026-12-19", manual, 30), manual, "elle girilen vade korunur");
  assert.deepEqual(supplierDue("2026-12-19", start, undefined), start, "satıcı yok/bilinmiyor → değişmez");
});
