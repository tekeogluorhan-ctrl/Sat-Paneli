import assert from "node:assert/strict";
import { test } from "node:test";
import { commissionKey, type CommissionResult } from "../lib/commerce/commission";
import { dateFloor, type ReportEntry, type SalesLine, type Shipment } from "../lib/commerce/management";
import { day, storeKey, type Product } from "../lib/commerce/model";
import { loadChannel } from "../lib/commerce/providers";
import { calculateOrderProfits, orderProfitKey } from "../lib/commerce/order-profit";
import { filterSalesLines, perUnit, salesLineRange, salesLineReport, salesLinesDemo, salesLineTotals,
  type SalesLineFilter, type SalesLineInput, type SalesLineRow } from "../lib/commerce/sales-lines";

const now = Date.parse("2026-12-04T15:00:00+03:00");
const at = Date.parse("2026-12-02T12:00:00+03:00");
const account = "Mağaza A";
const line = (id: string, sku: string, sales: number | null, units: number | null = 1, extra: Partial<SalesLine> = {}): SalesLine =>
  ({id, sku, name: "Ürün " + sku, variant: "v-" + sku, ordered: units ?? 1, units, sales, shippedValue: sales, ...extra});
const pkg = (id: string, lines: SalesLine[], extra: Partial<Shipment> = {}): Shipment =>
  ({id, number: "S-1", channel: "trendyol", account, at, status: "delivered", currency: "TRY", raw: "", amount: null,
    title: "", sku: "", lines, ...extra});
const entry = (kind: ReportEntry["kind"], key: string, amount: number, extra: Partial<ReportEntry> = {}): ReportEntry =>
  ({channel: "trendyol", account, currency: "TRY", kind, key, effective: 0, amount, source: "test", revision: "r", ...extra});
const product = (sku: string, extra: Partial<Product> = {}): Product =>
  ({id: "v-" + sku, channel: "trendyol", account, name: "Ürün " + sku, sku, quantity: 5, price: 999, currency: "TRY", ...extra});
const commissions = (list: [Shipment, SalesLine, number, CommissionResult["source"]][]) => {
  const map = new Map(list.map(([s, l, amount, source]) => [commissionKey(s, l), {key: commissionKey(s, l), amount, source, snapshot: ""} as CommissionResult]));
  return (s: Shipment, l: SalesLine) => map.get(commissionKey(s, l));
};
const allFilter = (extra: Partial<SalesLineFilter> = {}): SalesLineFilter =>
  ({...salesLineRange("2026-11-21", "2026-12-04"), channel: "all", store: "all", currency: "TRY", status: "all", query: "", ...extra});
const sorted = <T,>(list: T[]) => [...list].sort();
const byKey = (rows: SalesLineRow[], s: Shipment, l: SalesLine) => rows.find(r => r.key === commissionKey(s, l))!;

// Kabul ölçütündeki sayısal örnek: ₺800 + ₺400 net satış, ₺72 paket kargosu.
const first = line("1", "KUPA", 80000, 2), second = line("2", "TAHTA", 40000, 1);
const example = pkg("p-1", [first, second]);
const exampleInput = (extra: Partial<SalesLineInput> = {}): SalesLineInput => ({
  shipments: [example], products: [product("KUPA"), product("TAHTA")],
  entries: [entry("cost", "KUPA", 22000), entry("cost", "TAHTA", 25000), entry("freight", "p-1", 7200)],
  commission: commissions([[example, first, 9600, "verified"], [example, second, 4800, "rule"]]), ...extra,
});

test("shares package shipping by discounted value and keeps line profit when filtering by product", () => {
  const {rows} = salesLineReport(exampleInput());
  const a = byKey(rows, example, first), b = byKey(rows, example, second);
  assert.deepEqual([a.shipping, b.shipping], [4800, 2400]);
  assert.equal(a.cost, 44000);
  assert.equal(a.commission, 9600);
  assert.equal(a.profit, 21600);
  assert.equal(a.estimated, false);
  assert.equal(a.unitSale, 40000);
  assert.equal(b.profit, 40000 - 25000 - 2400 - 4800);
  assert.equal(b.estimated, true, "orandan hesaplanan komisyonla kâr tahminidir");
  for (const query of ["KUPA", "ürün kupa", "S-1"]) {
    const only = filterSalesLines(rows, allFilter({query}));
    const row = only.find(r => r.line.sku === "KUPA")!;
    assert.equal(row.shipping, 4800, query);
    assert.equal(row.profit, 21600, query);
  }
  const filtered = filterSalesLines(rows, allFilter({query: "kupa"}));
  assert.equal(filtered.length, 1);
  assert.deepEqual(salesLineTotals(filtered).profit, {amount: 21600, known: 1});
  assert.equal(salesLineTotals(filtered).shipping.amount, 4800);
});

test("allocates the kuruş remainder so line shares add up to the package cost", () => {
  const lines = [line("1", "A", 10000), line("2", "B", 10000), line("3", "C", 10000)];
  const s = pkg("p-2", lines);
  const {rows} = salesLineReport({shipments: [s], products: [], entries: [entry("freight", "p-2", 1000)], commission: () => undefined});
  const shares = rows.map(r => r.shipping!);
  assert.equal(shares.reduce((x, y) => x + y, 0), 1000);
  assert.deepEqual([...shares].sort((x, y) => y - x), [334, 333, 333]);
  // Doğrudan satır kargosu önce, kalan pay diğer satırlara.
  const direct = salesLineReport({shipments: [s], products: [], commission: () => undefined,
    entries: [entry("freight", "p-2", 1000), entry("freight-line", JSON.stringify(["p-2", "1"]), 400)]}).rows;
  assert.deepEqual(sorted(direct.map(r => [r.line.id, r.shipping])), [["1", 400], ["2", 300], ["3", 300]]);
});

test("keeps the price of a past sale when today's cost or catalog price changes", () => {
  const before = byKey(salesLineReport(exampleInput()).rows, example, first);
  const changed = exampleInput({
    products: [product("KUPA", {price: 1}), product("TAHTA")],
    entries: [...exampleInput().entries, entry("cost", "KUPA", 99000, {effective: dateFloor("2026-12-03")})],
  });
  const after = byKey(salesLineReport(changed).rows, example, first);
  assert.equal(after.unitCost, 22000);
  assert.equal(after.profit, before.profit);
  // Siparişe özel satır maliyeti dönemsel maliyetten önce gelir.
  const own = exampleInput({entries: [...exampleInput().entries, entry("cost-line", JSON.stringify(["p-1", "1"]), 20000)]});
  assert.equal(byKey(salesLineReport(own).rows, example, first).cost, 40000);
});

test("cancelled lines have zero effect, full refunds lose only the verified shipping share", () => {
  const cancelled = pkg("p-c", [line("1", "KUPA", 0, 0, {ordered: 1})], {status: "cancelled"});
  const returned = pkg("p-r", [line("1", "KUPA", 0, 0, {ordered: 2, shippedValue: 80000}), line("2", "TAHTA", 0, 0, {ordered: 1, shippedValue: 40000})], {status: "returned"});
  const unverified = pkg("p-u", [line("1", "KUPA", 0, 0, {ordered: 1})], {status: "returned"});
  const {rows} = salesLineReport({shipments: [cancelled, returned, unverified], products: [product("KUPA"), product("TAHTA")],
    entries: [entry("cost", "KUPA", 22000), entry("freight", "p-r", 7200), entry("freight", "p-c", 5000)], commission: () => undefined});
  const c = rows.find(r => r.shipment.id === "p-c")!;
  assert.deepEqual([c.state, c.profit, c.shipping, c.commission, c.cost], ["cancelled", 0, 0, 0, 0]);
  const r = rows.filter(row => row.shipment.id === "p-r");
  assert.deepEqual(r.map(row => [row.state, row.shipping, row.profit]), [["returned", 4800, -4800], ["returned", 2400, -2400]]);
  // Satır kârlarının toplamı mevcut sipariş kârı politikasıyla aynıdır.
  const order = calculateOrderProfits([returned], [product("KUPA"), product("TAHTA")], [entry("freight", "p-r", 7200)], []);
  assert.equal(order[orderProfitKey(returned)].amount, r.reduce((n, row) => n + row.profit!, 0));
  const u = rows.find(row => row.shipment.id === "p-u")!;
  assert.deepEqual([u.state, u.shipping, u.profit], ["returned", null, null]);
});

test("partial refunds use the verified net quantity and pending orders have no numeric profit", () => {
  const partial = pkg("p-p", [line("1", "KUPA", 40000, 1, {ordered: 2, shippedValue: 80000})]);
  const pending = pkg("p-w", [line("1", "KUPA", 40000, 1)], {status: "pending"});
  const {rows} = salesLineReport({shipments: [partial, pending], products: [product("KUPA")],
    entries: [entry("cost", "KUPA", 22000), entry("freight", "p-p", 4500), entry("freight", "p-w", 4500)],
    commission: commissions([[partial, partial.lines![0], 4800, "verified"], [pending, pending.lines![0], 4800, "rule"]])});
  const p = rows.find(r => r.shipment.id === "p-p")!;
  assert.deepEqual([p.state, p.units, p.cost, p.profit], ["partial", 1, 22000, 40000 - 22000 - 4500 - 4800]);
  const w = rows.find(r => r.shipment.id === "p-w")!;
  assert.deepEqual([w.state, w.profit, w.commission, w.shipping], ["pending", null, null, null]);
});

test("direct sales use the saved line cost, no commission and no seller shipping", () => {
  const sale: Shipment = {...pkg("d-1", [line("1", "TAHTA", 52000, 1, {unitCost: 38000})]), channel: "manual", account: "Depo"};
  const today = {channel: "manual" as const, account: "Depo", currency: "TRY", kind: "cost" as const, key: "TAHTA", effective: 0, amount: 1, source: "x", revision: "r"};
  const [row] = salesLineReport({shipments: [sale], products: [], entries: [today], commission: () => undefined}).rows;
  assert.deepEqual([row.cost, row.commission, row.commissionSource, row.shipping, row.profit], [38000, 0, "direct", 0, 14000]);
});

test("unknown amounts stay null while a verified zero stays zero", () => {
  const s = pkg("p-z", [line("1", "YOK", 30000), line("2", "SIFIR", 30000)]);
  const {rows} = salesLineReport({shipments: [s], products: [product("YOK"), product("SIFIR")],
    entries: [entry("cost", "SIFIR", 0), entry("freight", "p-z", 0)],
    commission: commissions([[s, s.lines![0], 3600, "rule"], [s, s.lines![1], 0, "verified"]])});
  const unknown = byKey(rows, s, s.lines![0]), zero = byKey(rows, s, s.lines![1]);
  assert.deepEqual([unknown.cost, unknown.unitCost, unknown.profit], [null, null, null]);
  assert.deepEqual([zero.cost, zero.shipping, zero.commission, zero.profit], [0, 0, 0, 30000]);
  const totals = salesLineTotals(rows);
  assert.deepEqual(totals.profit, {amount: 30000, known: 1});
  assert.deepEqual(totals.cost, {amount: 0, known: 1});
  // Komisyonu bilinmeyen satırda kâr hesaplanmaz.
  const missing = salesLineReport({shipments: [s], products: [product("SIFIR")], entries: [entry("cost", "SIFIR", 0), entry("freight", "p-z", 0)],
    commission: () => undefined}).rows;
  assert.deepEqual([byKey(missing, s, s.lines![1]).profit, byKey(missing, s, s.lines![1]).commissionSource], [null, "missing"]);
});

test("separates verified commission from rate-based commission", () => {
  const {rows} = salesLineReport(exampleInput());
  assert.deepEqual(rows.map(r => [r.commissionSource, r.estimated]), [["verified", false], ["rule", true]]);
  assert.equal(salesLineTotals(rows).estimated, 1);
});

test("never mixes packages, stores, channels or currencies with the same SKU or order number", () => {
  const p1 = pkg("p-a", [line("1", "KUPA", 30000)], {parcel: "T-1", trackingNumber: "T-1"});
  const p2 = pkg("p-b", [line("1", "KUPA", 30000)], {parcel: "T-2", trackingNumber: "T-2"});
  const otherStore = pkg("p-a", [line("1", "KUPA", 30000)], {account: "Mağaza B"});
  const otherChannel: Shipment = {...pkg("p-a", [line("1", "KUPA", 30000)]), channel: "n11"};
  const usd = pkg("p-a", [line("1", "KUPA", 3000)], {currency: "USD"});
  const {rows} = salesLineReport({shipments: [p1, p2, otherStore, otherChannel, usd], products: [], commission: () => undefined,
    entries: [entry("freight", "p-a", 1000), entry("freight", "p-b", 2000)]});
  assert.equal(new Set(rows.map(r => r.key)).size, 5);
  assert.deepEqual(rows.filter(r => r.shipment.channel === "trendyol" && r.shipment.account === account && r.shipment.currency === "TRY")
    .map(r => [r.shipment.id, r.shipping, r.tracking]).sort(), [["p-a", 1000, "T-1"], ["p-b", 2000, "T-2"]]);
  assert.equal(rows.find(r => r.shipment.account === "Mağaza B")!.shipping, null, "başka mağazanın kargo kaydı kullanılmaz");
  assert.equal(filterSalesLines(rows, allFilter({store: storeKey("trendyol", "Mağaza B")})).length, 1);
  assert.equal(filterSalesLines(rows, allFilter({channel: "n11"})).length, 1);
  assert.equal(filterSalesLines(rows, allFilter({currency: "USD"})).length, 1);
  assert.throws(() => salesLineTotals(rows), /para birim/);
});

test("shows tracking only from a verified, unambiguous package field and never invents an invoice", () => {
  const a = pkg("p-a", [line("1", "KUPA", 1000)], {trackingNumber: "T-SHARED", invoiceNumber: "FTR-1"});
  const b = pkg("p-b", [line("1", "KUPA", 1000)], {trackingNumber: "T-SHARED"});
  const hb: Shipment = {...pkg("h-1", [line("1", "KUPA", 1000)], {parcel: "BARKOD-1"}), channel: "hepsiburada"};
  const {rows} = salesLineReport({shipments: [a, b, hb], products: [], entries: [entry("freight", "p-a", 5000)], commission: () => undefined});
  assert.deepEqual(sorted(rows.map(r => [r.shipment.id, r.tracking, r.invoice])),
    [["h-1", null, null], ["p-a", null, "FTR-1"], ["p-b", null, null]]);
  // Sipariş numarası veya Trendyol kargo faturası seri numarası satış faturası olarak gösterilmez.
  assert.ok(rows.every(r => r.invoice !== r.shipment.number));
  assert.ok(!JSON.stringify(Object.keys(rows[0])).includes("customer"));
});

test("reports imports without product lines and keeps totals independent of pagination", () => {
  const old = pkg("p-old", []);
  const many = Array.from({length: 45}, (_, i) => pkg("p-" + i, [line("1", "SKU" + i, 1000 + i)], {number: "S-" + i, at: at - i * 1000}));
  const report = salesLineReport({shipments: [old, ...many], products: [], entries: [], commission: () => undefined});
  assert.deepEqual(report.withoutLines.map(s => s.id), ["p-old"]);
  const filtered = filterSalesLines(report.rows, allFilter());
  const total = salesLineTotals(filtered);
  const pages = [0, 1, 2].map(p => filtered.slice(p * 20, p * 20 + 20));
  assert.equal(total.count, 45);
  assert.equal(total.sales.amount, pages.flat().reduce((n, r) => n + r.sales!, 0));
  assert.equal(total.sales.amount, 45 * 1000 + (44 * 45) / 2);
});

test("uses Turkey-time day boundaries for the date range", () => {
  const late = pkg("p-late", [line("1", "A", 1000)], {at: Date.parse("2026-12-03T23:59:00+03:00")});
  const next = pkg("p-next", [line("1", "A", 1000)], {at: Date.parse("2026-12-04T00:00:00+03:00")});
  const {rows} = salesLineReport({shipments: [late, next], products: [], entries: [], commission: () => undefined});
  assert.deepEqual(filterSalesLines(rows, allFilter(salesLineRange("2026-12-03", "2026-12-03"))).map(r => r.shipment.id), ["p-late"]);
  assert.equal(salesLineRange("2026-12-03", "2026-12-03").end - salesLineRange("2026-12-03", "2026-12-03").start, day);
  assert.equal(perUnit(10000, 3), 3333);
  assert.equal(perUnit(10000, 0), null);
});

test("demo example: two-product package keeps ₺48 shipping and ₺216 profit under a product filter", () => {
  const input = salesLinesDemo(now);
  const {rows, withoutLines} = salesLineReport(input);
  const pkg2044 = rows.filter(r => r.shipment.id === "pkg-2044");
  assert.deepEqual(pkg2044.map(r => [r.sales, r.shipping]), [[80000, 4800], [40000, 2400]]);
  assert.deepEqual([pkg2044[0].cost, pkg2044[0].commission, pkg2044[0].profit], [44000, 9600, 21600]);
  assert.equal(pkg2044[0].invoice, "ÖRN-FTR-000044");
  const filter = allFilter({...salesLineRange("2026-11-27", "2026-12-04"), query: "seramik"});
  const kupa = filterSalesLines(rows, filter).find(r => r.shipment.id === "pkg-2044")!;
  assert.deepEqual([kupa.shipping, kupa.profit], [4800, 21600]);
  assert.equal(withoutLines.length, 1);
  assert.deepEqual(new Set(rows.map(r => r.state)), new Set(["sale", "partial", "returned", "cancelled", "pending"]));
  assert.ok(rows.some(r => r.shipment.channel === "manual" && r.profit === 14000));
  assert.ok(rows.some(r => r.shipment.currency === "USD"));
});

// ── PR #45 inceleme regresyonları ───────────────────────────────────────────────────────────────────────────────
test("review 4798949874: n11 tracking comes from cargoSenderNumber, never from the campaign code in parcel", async t => {
  const n11 = {account: "4001", key: "test-app", secret: "test-secret"};
  const created = Date.parse("2026-12-03T12:00:00+03:00");
  t.mock.method(globalThis, "fetch", async (url: string | URL) => {
    const input = new URL(url);
    if (input.pathname === "/ms/product-query") return Response.json({content: [], totalPages: 1});
    const common = {sellerId: 4001, shipmentPackageStatus: "Shipped", totalAmount: 240, packageHistories: [{status: "Created", createdDate: created}],
      lines: [{orderLineId: 1, productId: 9, stockCode: "X", productName: "Kupa", quantity: 1, sellerInvoiceAmount: 240, vatRate: 20}]};
    return Response.json({totalPages: 1, content: [
      {...common, id: 11, orderNumber: "N-1", cargoTrackingNumber: "KAMPANYA-1", cargoSenderNumber: "TRACK-1"},
      {...common, id: 12, orderNumber: "N-2", cargoTrackingNumber: "KAMPANYA-2"},
    ]});
  });
  const snapshot = await loadChannel("n11", n11, now);
  const both = snapshot.orders.find(o => o.number === "N-1")!, campaign = snapshot.orders.find(o => o.number === "N-2")!;
  assert.deepEqual([both.parcel, both.trackingNumber], ["KAMPANYA-1", "TRACK-1"]);
  assert.deepEqual([campaign.parcel, campaign.trackingNumber], ["KAMPANYA-2", undefined]);
  const shipments = snapshot.orders.map(o => ({...o, account: "4001"}));
  const {rows} = salesLineReport({shipments, products: [], entries: [], commission: () => undefined});
  assert.deepEqual(sorted(rows.map(r => [r.shipment.number, r.tracking])), [["N-1", "TRACK-1"], ["N-2", null]]);
  // Eski n11 kaydı yalnız kampanya kodunu (parcel) taşıyor: takip no “—”.
  const old: Shipment = {...pkg("n-old", [line("1", "X", 1000)], {parcel: "KAMPANYA-3"}), channel: "n11"};
  assert.equal(salesLineReport({shipments: [old], products: [], entries: [], commission: () => undefined}).rows[0].tracking, null);
});

test("review 4798949883: a line in another currency is kept out of cells and the package currency total", () => {
  const tl = line("1", "KUPA", 40000), usd = line("2", "USD-SKU", 2500, 1, {currency: "USD"});
  const mixed = pkg("p-mix", [tl, usd]);
  const {rows} = salesLineReport({shipments: [mixed], products: [product("KUPA")], entries: [entry("cost", "KUPA", 22000), entry("freight", "p-mix", 4000)],
    commission: commissions([[mixed, tl, 4800, "verified"], [mixed, usd, 300, "verified"]])});
  const a = byKey(rows, mixed, tl), b = byKey(rows, mixed, usd);
  assert.deepEqual([b.sales, b.unitSale, b.cost, b.commission, b.shipping, b.profit], [null, null, null, null, null, null]);
  assert.equal(b.units, 1, "adet para birimi değildir");
  // TRY satırının kendi tutarları korunur; karışık tutarla paylaştırılan paket kargosu doğrulanamadığı için kâr hesaplanmaz.
  assert.deepEqual([a.sales, a.cost, a.commission, a.shipping, a.profit], [40000, 22000, 4800, null, null]);
  const totals = salesLineTotals(filterSalesLines(rows, allFilter()));
  assert.deepEqual([totals.count, totals.sales, totals.commission], [2, {amount: 40000, known: 1}, {amount: 4800, known: 1}]);
  // Satıra doğrudan girilen kargo geçerlidir.
  const direct = salesLineReport({shipments: [mixed], products: [product("KUPA")], commission: commissions([[mixed, tl, 4800, "verified"]]),
    entries: [entry("cost", "KUPA", 22000), entry("freight", "p-mix", 4000), entry("freight-line", JSON.stringify(["p-mix", "1"]), 1500)]}).rows;
  assert.deepEqual([byKey(direct, mixed, tl).shipping, byKey(direct, mixed, tl).profit], [1500, 40000 - 22000 - 1500 - 4800]);
});

test("review 4798949892: pending Shopify items stay out of realised totals; full refunds follow the refund policy", () => {
  const shop = (id: string, status: Shipment["status"], l: SalesLine): Shipment =>
    ({...pkg(id, [l]), channel: "shopify", account: "Mağaza S", number: "#" + id, status});
  const pending = shop("w1", "pending", line("1", "MUM", 40000, 1));
  // Shopify iade kalemi pozitif currentQuantity ve tutar taşıyabilir.
  const returned = shop("r1", "returned", line("1", "MUM", 5000, 1, {commissionAdjusted: true}));
  const e = (kind: ReportEntry["kind"], key: string, amount: number) => entry(kind, key, amount, {channel: "shopify", account: "Mağaza S"});
  const {rows} = salesLineReport({shipments: [pending, returned], products: [product("MUM", {channel: "shopify", account: "Mağaza S"})],
    entries: [e("cost", "MUM", 5000), e("freight", "r1", 1000), e("freight", "w1", 1000)], commission: () => undefined});
  const w = byKey(rows, pending, pending.lines![0]), r = byKey(rows, returned, returned.lines![0]);
  assert.deepEqual([w.state, w.units, w.sales, w.cost, w.shipping, w.profit], ["pending", null, null, null, null, null]);
  assert.deepEqual([r.state, r.units, r.sales, r.cost, r.shipping, r.profit], ["returned", 0, 0, 0, 1000, -1000]);
  const totals = salesLineTotals(filterSalesLines(rows, allFilter()));
  assert.equal(totals.count, 2, "bekleyen satır kimliğiyle tabloda kalır");
  assert.deepEqual([totals.units, totals.sales, totals.cost, totals.profit],
    [{amount: 0, known: 1}, {amount: 0, known: 1}, {amount: 0, known: 1}, {amount: -1000, known: 1}]);
  // Sipariş kârı politikasıyla aynı sonuç.
  const order = calculateOrderProfits([returned], [product("MUM", {channel: "shopify", account: "Mağaza S"})], [e("freight", "r1", 1000)], []);
  assert.equal(order[orderProfitKey(returned)].amount, r.profit);
});

test("review 4799114523: in a mixed-currency package, line shipping is used only if the existing freight check accepts it", () => {
  const tl = line("1", "KUPA", 40000), usd = line("2", "USD-SKU", 2500, 1, {currency: "USD"});
  const lineFreight = (id: string, amount: number) => entry("freight-line", JSON.stringify([id, "1"]), amount);
  const run = (s: Shipment, entries: ReportEntry[]) => {
    const {rows} = salesLineReport({shipments: [s], products: [product("KUPA")], entries: [entry("cost", "KUPA", 22000), ...entries],
      commission: commissions([[s, s.lines![0], 4800, "verified"]])});
    return {row: byKey(rows, s, s.lines![0]), totals: salesLineTotals(filterSalesLines(rows, allFilter()))};
  };
  // Çelişkili: paket kargosu ₺10, TRY satır kargosu ₺15 → doğrulamadan geçmez; hücre ve dip toplamda yok.
  const delivered = pkg("p-dl", [tl, usd]);
  const conflict = run(delivered, [entry("freight", "p-dl", 1000), lineFreight("p-dl", 1500)]);
  assert.deepEqual([conflict.row.shipping, conflict.row.profit], [null, null]);
  assert.deepEqual([conflict.totals.shipping, conflict.totals.profit], [{amount: 0, known: 0}, {amount: 0, known: 0}]);
  const returned = pkg("p-rt", [line("1", "KUPA", 0, 0, {ordered: 1, shippedValue: 40000}), {...usd, units: 0, sales: 0}], {status: "returned"});
  const refund = run(returned, [entry("freight", "p-rt", 1000), lineFreight("p-rt", 1500)]);
  assert.deepEqual([refund.row.state, refund.row.shipping, refund.row.profit], ["returned", null, null]);
  assert.deepEqual([refund.totals.shipping, refund.totals.profit], [{amount: 0, known: 0}, {amount: 0, known: 0}]);
  // Sipariş kârı da bu kayıtlarda hesaplanamaz.
  const orders = calculateOrderProfits([delivered, returned], [product("KUPA")],
    [entry("cost", "KUPA", 22000), entry("freight", "p-dl", 1000), lineFreight("p-dl", 1500), entry("freight", "p-rt", 1000), lineFreight("p-rt", 1500)], []);
  assert.equal(orders[orderProfitKey(delivered)].amount, null);
  // Paketle uyumlu doğrudan kargo (₺40 paket, ₺15 satır) kullanılır; teslimde kâr, tam iadede −₺15 zarar.
  const ok = run(delivered, [entry("freight", "p-dl", 4000), lineFreight("p-dl", 1500)]);
  assert.deepEqual([ok.row.shipping, ok.row.profit], [1500, 40000 - 22000 - 1500 - 4800]);
  assert.deepEqual([ok.totals.shipping, ok.totals.profit], [{amount: 1500, known: 1}, {amount: 11700, known: 1}]);
  const okRefund = run(returned, [entry("freight", "p-rt", 4000), lineFreight("p-rt", 1500)]);
  assert.deepEqual([okRefund.row.shipping, okRefund.row.profit], [1500, -1500]);
  assert.deepEqual([okRefund.totals.shipping, okRefund.totals.profit], [{amount: 1500, known: 1}, {amount: -1500, known: 1}]);
});
