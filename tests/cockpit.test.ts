import assert from "node:assert/strict";
import { test } from "node:test";
import { commissionKey, commissionReview, commissionSnapshot, type CommissionResult, type CommissionRule } from "../lib/commerce/commission";
import type { ReportEntry, SalesLine, Shipment } from "../lib/commerce/management";
import { storeKey, type Product } from "../lib/commerce/model";
import { cockpitSummary, filterSalesLines, focusSalesLines, missingExpenses, reportReadiness, revisionsMatch, salesLineRange, salesLineReport,
  salesLineTotals, type CockpitScope, type SalesLineFocus, type SalesLineInput } from "../lib/commerce/sales-lines";

const at = Date.parse("2026-12-02T12:00:00+03:00");
const account = "Mağaza A";
const scope: CockpitScope = {...salesLineRange("2026-11-28", "2026-12-04"), currency: "TRY"};
const line = (id: string, sku: string, sales: number | null, units = 1, extra: Partial<SalesLine> = {}): SalesLine =>
  ({id, sku, name: "Ürün " + sku, variant: "v-" + sku, ordered: units, units, sales, shippedValue: sales, ...extra});
const pkg = (id: string, lines: SalesLine[], extra: Partial<Shipment> = {}): Shipment =>
  ({id, number: "S-" + id, channel: "trendyol", account, at, status: "delivered", currency: "TRY", raw: "", amount: null,
    title: "", sku: "", lines, ...extra});
const entry = (kind: ReportEntry["kind"], key: string, amount: number, extra: Partial<ReportEntry> = {}): ReportEntry =>
  ({channel: "trendyol", account, currency: "TRY", kind, key, effective: 0, amount, source: "test", revision: "r", ...extra});
const product = (sku: string): Product => ({id: "v-" + sku, channel: "trendyol", account, name: "Ürün " + sku, sku, quantity: 5, price: 1, currency: "TRY"});
const commissions = (list: [Shipment, SalesLine, number, CommissionResult["source"]][]) => {
  const map = new Map(list.map(([s, l, amount, source]) => [commissionKey(s, l), {key: commissionKey(s, l), amount, source, snapshot: ""} as CommissionResult]));
  return (s: Shipment, l: SalesLine) => map.get(commissionKey(s, l));
};
/** Kartın açtığı liste: aynı satır kümesi, aynı filtre, istenen kapsam. */
const listOf = (input: SalesLineInput, focus: SalesLineFocus, s = scope) =>
  focusSalesLines(filterSalesLines(salesLineReport(input).rows, {...s, channel: "all", store: s.store ?? "all", status: "all", query: ""}), focus);

// Issue senaryosu: ₺216 doğrulanmış kâr, ₺78 tahmini kâr, maliyeti eksik üçüncü satır.
const kupa = line("1", "KUPA", 80000, 2), tahta = line("2", "TAHTA", 40000), pecete = line("1", "PECETE", 30000);
const twoLines = pkg("p-1", [kupa, tahta]), third = pkg("p-2", [pecete]);
const base = (extra: ReportEntry[] = [], shipments: Shipment[] = [twoLines, third]): SalesLineInput => ({
  shipments, products: [product("KUPA"), product("TAHTA"), product("PECETE")],
  entries: [entry("cost", "KUPA", 22000), entry("cost", "TAHTA", 25000), entry("freight", "p-1", 7200), entry("freight", "p-2", 2000), ...extra],
  commission: commissions([[twoLines, kupa, 9600, "verified"], [twoLines, tahta, 4800, "rule"], [third, pecete, 3000, "verified"]]),
});

test("issue scenario: ₺216 verified + ₺78 estimated + missing cost → ₺294 · 2/3 · 1 estimated; the card's list has the same footer", () => {
  const summary = cockpitSummary(salesLineReport(base()), scope);
  assert.deepEqual(summary.profit, {amount: 29400, computed: 2, total: 3, estimated: 1});
  const list = salesLineTotals(listOf(base(), "coverage"));
  assert.deepEqual([list.profit.amount, list.profit.known, list.count, list.estimated], [29400, 2, 3, 1]);
  const missingCost = listOf(base(), "missing-cost");
  assert.deepEqual(missingCost.map(r => r.line.sku), ["PECETE"]);
  assert.deepEqual(summary.missing, {cost: 1, shipping: 0, commission: 0, rows: 1});
  // Aynı kümeye eklenen onay bekleyen kalem kapsamı değiştirmez.
  const pending = pkg("p-3", [line("1", "KUPA", 40000)], {status: "pending"});
  const withPending = cockpitSummary(salesLineReport(base([], [twoLines, third, pending])), scope);
  assert.deepEqual(withPending.profit, summary.profit);
  assert.deepEqual(withPending.missing, summary.missing);
});

test("issue scenario: saving the ₺120 cost makes the line profit ₺130 and the card ₺424 · 3/3; the row leaves the cost list", () => {
  const saved = base([entry("cost", "PECETE", 12000)]);
  const row = listOf(saved, "coverage").find(r => r.line.sku === "PECETE")!;
  assert.equal(row.profit, 13000);
  const summary = cockpitSummary(salesLineReport(saved), scope);
  assert.deepEqual(summary.profit, {amount: 42400, computed: 3, total: 3, estimated: 1});
  assert.equal(listOf(saved, "missing-cost").length, 0);
  assert.equal(summary.missing.rows, 0);
});

test("a row with several missing expenses counts once overall and once in each expense list; zero is not missing", () => {
  const bare = pkg("p-b", [line("1", "YOK", 20000)]);
  const zero = pkg("p-z", [line("1", "SIFIR", 20000)]);
  const input: SalesLineInput = {shipments: [bare, zero], products: [product("YOK"), product("SIFIR")],
    entries: [entry("cost", "SIFIR", 0), entry("freight", "p-z", 0)],
    commission: commissions([[zero, zero.lines![0], 0, "verified"]])};
  const rows = salesLineReport(input).rows;
  assert.deepEqual(missingExpenses(rows.find(r => r.shipment.id === "p-b")!), ["cost", "shipping", "commission"]);
  assert.deepEqual(missingExpenses(rows.find(r => r.shipment.id === "p-z")!), []);
  const summary = cockpitSummary(salesLineReport(input), scope);
  assert.deepEqual(summary.missing, {cost: 1, shipping: 1, commission: 1, rows: 1});
  for (const focus of ["missing-cost", "missing-shipping", "missing-commission", "missing"] as const)
    assert.deepEqual(listOf(input, focus).map(r => r.shipment.id), ["p-b"], focus);
  assert.deepEqual(summary.profit, {amount: 20000, computed: 1, total: 2, estimated: 0});
});

test("cancelled, pending, currency mismatch and mixed-package shipping are not expense work; full refund tracks only shipping", () => {
  const cancelled = pkg("p-c", [line("1", "YOK", 0, 0, {ordered: 1})], {status: "cancelled"});
  const pending = pkg("p-w", [line("1", "YOK", 20000)], {status: "pending"});
  const usd = line("2", "USD", 2500, 1, {currency: "USD"}), tl = line("1", "KUPA", 40000);
  const mixed = pkg("p-m", [tl, usd]);
  const refund = pkg("p-r", [line("1", "YOK", 0, 0, {ordered: 1})], {status: "returned"});
  const refundOk = pkg("p-rv", [line("1", "YOK", 0, 0, {ordered: 1})], {status: "returned"});
  const input: SalesLineInput = {shipments: [cancelled, pending, mixed, refund, refundOk], products: [product("KUPA")],
    entries: [entry("cost", "KUPA", 22000), entry("freight", "p-m", 4000), entry("freight", "p-rv", 1500)],
    commission: commissions([[mixed, tl, 4800, "verified"]])};
  const rows = salesLineReport(input).rows, by = (id: string, sku = "YOK") => rows.find(r => r.shipment.id === id && r.line.sku === sku)!;
  assert.deepEqual(missingExpenses(by("p-c")), []);
  assert.deepEqual(missingExpenses(by("p-w")), []);
  assert.deepEqual(missingExpenses(by("p-m", "USD")), [], "para birimi uyuşmazlığı gider kuyruğuna girmez");
  assert.deepEqual(missingExpenses(by("p-m", "KUPA")), [], "karışık paketteki ortak kargo doğrulama sorunudur");
  assert.deepEqual(missingExpenses(by("p-r")), ["shipping"]);
  assert.deepEqual(missingExpenses(by("p-rv")), []);
  const summary = cockpitSummary(salesLineReport(input), scope);
  // Kapsam: karışık paketin iki satırı + iki iade = 4; kârı hesaplanan yalnızca doğrulanmış kargolu iade (−₺15).
  assert.deepEqual(summary.profit, {amount: -1500, computed: 1, total: 4, estimated: 0});
  assert.deepEqual(summary.loss, {rows: 1, amount: -1500, estimated: 0});
  assert.deepEqual(summary.missing, {cost: 0, shipping: 1, commission: 0, rows: 1});
});

test("loss list shows computable negative profits and marks estimates", () => {
  const a = line("1", "A", 10000), b = line("2", "B", 10000), c = line("3", "C", 10000);
  const s = pkg("p-l", [a, b, c]);
  const input: SalesLineInput = {shipments: [s], products: [product("A"), product("B"), product("C")],
    entries: [entry("cost", "A", 12000), entry("cost", "B", 12000), entry("cost", "C", 1000), entry("freight-line", JSON.stringify(["p-l", "1"]), 0),
      entry("freight-line", JSON.stringify(["p-l", "2"]), 0), entry("freight-line", JSON.stringify(["p-l", "3"]), 0)],
    commission: commissions([[s, a, 1000, "verified"], [s, b, 1000, "rule"], [s, c, 1000, "rule"]])};
  const loss = listOf(input, "loss");
  assert.deepEqual(loss.map(r => [r.line.sku, r.profit, r.estimated]), [["A", -3000, false], ["B", -3000, true]]);
  assert.deepEqual(cockpitSummary(salesLineReport(input), scope).loss, {rows: 2, amount: -6000, estimated: 1});
});

test("orders to prepare count unique channel + store + order number; packages and stores are not merged", () => {
  const p1 = pkg("p-a", [line("1", "A", 1000)], {number: "N-1", status: "new"});
  const p2 = pkg("p-b", [line("1", "B", 1000)], {number: "N-1", status: "preparing"});
  const otherStore = pkg("p-a", [line("1", "A", 1000)], {number: "N-1", status: "new", account: "Mağaza B"});
  const shipped = pkg("p-s", [line("1", "A", 1000)], {number: "N-2", status: "shipped"});
  const input: SalesLineInput = {shipments: [p1, p2, otherStore, shipped], products: [], entries: [], commission: () => undefined};
  assert.equal(cockpitSummary(salesLineReport(input), scope).open.orders, 2);
  assert.equal(listOf(input, "open").length, 3);
  // Mağaza kapsamı taşınır.
  const store = storeKey("trendyol", "Mağaza B");
  assert.equal(cockpitSummary(salesLineReport(input), {...scope, store}).open.orders, 1);
  assert.equal(listOf(input, "open", {...scope, store}).length, 1);
});

test("TRY and USD stay separate and the period uses Turkey-time boundaries", () => {
  const tl = pkg("p-t", [line("1", "A", 10000)]);
  const usd = pkg("p-u", [line("1", "A", 1000)], {currency: "USD"});
  const outside = pkg("p-o", [line("1", "A", 10000)], {at: Date.parse("2026-11-27T23:59:00+03:00")});
  const e = [entry("cost", "A", 1000), entry("freight", "p-t", 0), entry("freight", "p-o", 0),
    entry("cost", "A", 100, {currency: "USD"}), entry("freight", "p-u", 0, {currency: "USD"})];
  const input: SalesLineInput = {shipments: [tl, usd, outside], products: [product("A")], entries: e,
    commission: commissions([[tl, tl.lines![0], 0, "verified"], [usd, usd.lines![0], 0, "verified"], [outside, outside.lines![0], 0, "verified"]])};
  assert.deepEqual(cockpitSummary(salesLineReport(input), scope).profit, {amount: 9000, computed: 1, total: 1, estimated: 0});
  assert.deepEqual(cockpitSummary(salesLineReport(input), {...scope, currency: "USD"}).profit, {amount: 900, computed: 1, total: 1, estimated: 0});
});

test("more than 20 lines: card amount equals the list footer, independent of pagination", () => {
  const many = Array.from({length: 47}, (_, i) => pkg("p-" + i, [line("1", "A", 1000 + i)], {at: at - i * 60000}));
  const input: SalesLineInput = {shipments: many, products: [product("A")],
    entries: [entry("cost", "A", 500), ...many.map(s => entry("freight", s.id, 100))],
    commission: (s, l) => ({key: commissionKey(s, l), amount: 50, source: "rule", snapshot: ""})};
  const summary = cockpitSummary(salesLineReport(input), scope);
  const list = listOf(input, "coverage");
  const pages = [0, 1, 2].map(p => list.slice(p * 20, p * 20 + 20));
  assert.equal(pages.flat().reduce((n, r) => n + r.profit!, 0), summary.profit.amount);
  assert.deepEqual([summary.profit.computed, summary.profit.total, summary.profit.estimated], [47, 47, 47]);
  assert.equal(salesLineTotals(list).profit.amount, summary.profit.amount);
});

test("load/read error and loading show no financial amounts; order and stock counts stay from their own scope", async () => {
  const {createElement} = await import("react");
  const {renderToStaticMarkup} = await import("react-dom/server");
  const {Cockpit} = await import("../app/cockpit");
  const html = (finance: Parameters<typeof Cockpit>[0]["finance"]) => renderToStaticMarkup(createElement(Cockpit,
    {finance, currency: "TRY", period: "28 Kas – 4 Ara", openOrders: 3, stockDiff: 2, onOpen: () => {}}));
  const failed = html({status: "error", message: "Rapor kayıtları yüklenemedi."});
  assert.match(failed, /role="alert"/);
  assert.match(failed, /Rapor kayıtları yüklenemedi\. Finansal tutarlar gösterilmiyor\./);
  assert.doesNotMatch(failed, /₺|data-cockpit|Zarar eden|Alış maliyeti/);
  assert.match(failed, /Hazırlanacak sipariş[\s\S]*>3</);
  assert.match(failed, /Stok farkı[\s\S]*>2</);
  const loading = html({status: "loading"});
  assert.doesNotMatch(loading, /₺|data-cockpit/);
  const ready = html({status: "ready", summary: cockpitSummary(salesLineReport(base()), scope)});
  assert.match(ready, /₺294,00/);
  assert.match(ready, /2 \/ 3 satır hesaplandı · <span class="sales-line-badge">1 tahmini/);
});

test("stock diff on the overview uses the Ürünler ve stok “Stok farkı” filter count", async () => {
  const {stockDiffCount, inventoryPivot, inventoryRows, inventoryStores} = await import("../lib/commerce/inventory");
  const p = (channel: Product["channel"], sku: string, quantity: number, account = "A"): Product =>
    ({id: channel + sku, channel, account, name: sku, sku, quantity, price: 1, currency: "TRY"});
  const example = [p("trendyol", "X", 5), p("shopify", "X", 7), p("trendyol", "Y", 3), p("shopify", "Y", 3), p("manual", "Z", 1)];
  const expected = inventoryPivot(inventoryRows(inventoryStores([], example)), "", "diff").counts.diff;
  assert.equal(stockDiffCount([], example), expected);
  assert.equal(expected, 1);
});

// ── PR #47 inceleme düzeltmeleri ──────────────────────────────────────────────────────────────────────────────────

// 4800304381: aynı paket ve satır kimliği, mağaza aktarımı ₺800 → ₺400. Sunucu komisyonu yeni aktarımdan (₺48) hesapladı.
const kitchen = {id: "cat", name: "Mutfak"};
const rule: CommissionRule = {id: "rule-1", revision: "r", channel: "trendyol", account, categoryId: "cat", categoryName: "Mutfak",
  currency: "TRY", from: 0, until: null, minimum: 0, maximum: null, basis: "net", rateBp: 1200, includedVatBp: 0, note: ""};
const sold = (sales: number) => pkg("qa-pkg", [line("l1", "QA", sales, 1, {category: kitchen})]);
const revisionInput = (client: Shipment, server: Shipment, source: "rule" | "verified" = "rule"): SalesLineInput => {
  const result = commissionReview(server, server.lines![0], rule, kitchen);
  const served = source === "verified" ? {...result, source: "verified" as const, amount: 4800, verifiedNote: "Hakediş"} : result;
  return {shipments: [client], products: [product("QA")], entries: [entry("cost", "QA", 30000), entry("freight", "qa-pkg", 2000)],
    commission: (s, l) => commissionKey(s, l) === served.key ? served : undefined};
};

test("4800304381: commission from another store revision is not applied to the old sale; profit stays empty", () => {
  const before = sold(80000), after = sold(40000);
  assert.equal(commissionKey(before, before.lines![0]), commissionKey(after, after.lines![0]), "aynı paket ve satır kimliği");
  // Eşleşen aktarımlar: eski ₺384, yeni ₺32.
  assert.equal(salesLineReport(revisionInput(before, before)).rows[0].profit, 38400);
  assert.equal(salesLineReport(revisionInput(after, after)).rows[0].profit, 3200);
  // Uyuşmazlık: ₺800 satışa ₺48 komisyon uygulanıp ₺432 gösterilmez.
  for (const source of ["rule", "verified"] as const) {
    const row = salesLineReport(revisionInput(before, after, source)).rows[0];
    assert.notEqual(commissionSnapshot(before, before.lines![0]), commissionSnapshot(after, after.lines![0]));
    assert.deepEqual([row.commission, row.profit, row.issue], [null, null, "revision"], source);
    assert.deepEqual(missingExpenses(row), [], "doğrulama sorunu gider kuyruğuna girmez");
    assert.deepEqual(cockpitSummary(salesLineReport(revisionInput(before, after, source)), scope).profit, {amount: null, computed: 0, total: 1, estimated: 0});
  }
});

test("4800304381: report revisions must match the panel's store revisions before amounts are shown", () => {
  const stores = [{channel: "trendyol" as const, label: account, revision: "rev-old"}];
  const key = storeKey("trendyol", account);
  assert.equal(revisionsMatch(stores, {[key]: "rev-old"}), true);
  assert.equal(revisionsMatch(stores, {[key]: "rev-new"}), false);
  assert.equal(revisionsMatch(stores, {[key]: "rev-old", [storeKey("n11", "X")]: "r"}), false, "sunucuda fazladan mağaza");
  assert.equal(revisionsMatch(stores, null), false);
  const state = (status: "idle" | "loading" | "ready" | "error", revisions: Record<string, string> | null, needed = true) =>
    reportReadiness({needed, status, problem: "Rapor kayıtları yüklenemedi.", revisions, connections: stores}).state;
  assert.equal(state("ready", {[key]: "rev-old"}), "ready");
  assert.equal(state("ready", {[key]: "rev-new"}), "stale");
  assert.equal(state("loading", null), "loading");
  assert.equal(state("idle", null), "loading");
  assert.equal(state("error", null), "error");
  assert.equal(state("idle", null, false), "ready", "rapor gerekmeyen (örnek/mağazasız) hesap");
});

// 4800304405: kayıtsız kargo eksik gider; doğrulanmış sıfır tamam; çelişkili kayıt (paket ₺10, satır ₺15) doğrulama sorunu.
test("4800304405: missing shipping record vs verified zero vs conflicting package/line freight", () => {
  const none = pkg("p-none", [line("1", "A", 10000)]);
  const zero = pkg("p-zero", [line("1", "A", 10000)]);
  const clash = pkg("p-clash", [line("1", "A", 10000), line("2", "A", 10000)]);
  const refund = pkg("p-refund", [line("1", "A", 0, 0, {ordered: 1})], {status: "returned"});
  const input: SalesLineInput = {shipments: [none, zero, clash, refund], products: [product("A")],
    entries: [entry("cost", "A", 4000), entry("freight", "p-zero", 0), entry("freight", "p-clash", 1000),
      entry("freight-line", JSON.stringify(["p-clash", "1"]), 1500), entry("freight", "p-refund", 1000),
      entry("freight-line", JSON.stringify(["p-refund", "1"]), 1500)],
    commission: (s, l) => ({key: commissionKey(s, l), amount: 1000, source: "verified", snapshot: ""})};
  const rows = salesLineReport(input).rows, by = (id: string, lineId = "1") => rows.find(r => r.shipment.id === id && r.line.id === lineId)!;
  assert.deepEqual([by("p-none").shipping, missingExpenses(by("p-none")), by("p-none").issue], [null, ["shipping"], undefined]);
  assert.deepEqual([by("p-zero").shipping, missingExpenses(by("p-zero")), by("p-zero").profit], [0, [], 5000]);
  for (const r of [by("p-clash"), by("p-clash", "2"), by("p-refund")]) {
    assert.deepEqual([r.shipping, r.profit, r.issue], [null, null, "shipping-conflict"], r.key);
    assert.deepEqual(missingExpenses(r), [], "çelişkili kayıt kargo kuyruğuna girmez");
    assert.match(r.profitNote ?? "", /Kargo kaydı doğrulanamadı/);
  }
  const summary = cockpitSummary(salesLineReport(input), scope);
  assert.deepEqual(summary.missing, {cost: 0, shipping: 1, commission: 0, rows: 1});
  // Çelişkili satırlar kâr kapsamında hesaplanamayan satır olarak kalır.
  assert.deepEqual(summary.profit, {amount: 5000, computed: 1, total: 5, estimated: 0});
  assert.deepEqual(listOf(input, "missing-shipping").map(r => r.shipment.id), ["p-none"]);
});

// 4800304392 ve 4800304417: Satış Satırları görünümü (sunucu tarafı işleme, tarayıcı testi ayrıca).
test("4800304392: carried TRY stays selected with only USD orders and shows the empty result", async () => {
  const {createElement} = await import("react");
  const {renderToStaticMarkup} = await import("react-dom/server");
  const {SalesLines} = await import("../app/management/sales-lines");
  const usd = pkg("p-usd", [line("1", "A", 48000)], {currency: "USD"});
  const input: SalesLineInput = {shipments: [usd], products: [product("A")], entries: [], commission: () => undefined};
  const html = renderToStaticMarkup(createElement(SalesLines, {input, now: at, warnings: [], onOpen: () => {},
    initial: {start: "2026-11-28", end: "2026-12-04", currency: "TRY", focus: "coverage"}}));
  assert.match(html, /<option selected="">TRY<\/option><option>USD<\/option>/, "TRY seçili, USD elle seçilebilir");
  assert.match(html, /Satış satırı bulunamadı/);
  assert.doesNotMatch(html, /\$|384/);
  assert.match(html, /value="2026-11-28"/);
  assert.match(html, /value="2026-12-04"/);
});

test("4800304417: while the shared report is loading or failed the list shows no amounts and no expense editing", async () => {
  const {createElement} = await import("react");
  const {renderToStaticMarkup} = await import("react-dom/server");
  const {SalesLines} = await import("../app/management/sales-lines");
  const render = (blocked?: string) => renderToStaticMarkup(createElement(SalesLines, {input: base(), now: at, warnings: [], onOpen: () => {},
    onEdit: () => {}, initial: {start: "2026-11-28", end: "2026-12-04", currency: "TRY", focus: "coverage"},
    blocked: blocked ? createElement("p", {role: "alert"}, blocked) : undefined}));
  const failed = render("Rapor kayıtları yüklenemedi.");
  assert.match(failed, /Rapor kayıtları yüklenemedi\./);
  assert.doesNotMatch(failed, /₺|Gideri tamamla|<table/);
  assert.match(failed, /<option value="coverage" selected="">|<option selected="" value="coverage">/, "taşınan kapsam korunur");
  const ready = render();
  assert.match(ready, /₺294,00/, "başarılı okumada kartla aynı dip toplam");
  assert.match(ready, /Gideri tamamla/);
});

test("4800547935: failed store refresh shows the error with a retry option and no amounts", async () => {
  const {createElement} = await import("react");
  const {renderToStaticMarkup} = await import("react-dom/server");
  const {Cockpit} = await import("../app/cockpit");
  const html = renderToStaticMarkup(createElement(Cockpit, {finance: {status: "error", message: "Mağaza verileri yenilenemedi; tutarlar tutarlı veri gelene kadar gösterilmiyor."},
    onRetry: () => {}, currency: "TRY", period: "28 Kas – 4 Ara", openOrders: 0, stockDiff: 0, onOpen: () => {}}));
  assert.match(html, /role="alert"[^]*Mağaza verileri yenilenemedi/);
  assert.equal((html.match(/>Yeniden dene</g) ?? []).length, 1);
  assert.doesNotMatch(html, /₺|data-cockpit/);
});

test("#85 Bugün yapılacaklar: sayısı 0 olan madde gizli, okunuyor gösterilir; gösterilecek madde yoksa boş durum", async () => {
  const {createElement} = await import("react");
  const {renderToStaticMarkup} = await import("react-dom/server");
  const {Cockpit} = await import("../app/cockpit");
  const todo = (props: Partial<Parameters<typeof Cockpit>[0]>) => {
    const html = renderToStaticMarkup(createElement(Cockpit, {finance: {status: "ready", summary: cockpitSummary(salesLineReport({...base(), shipments: []}), scope)},
      currency: "TRY", period: "28 Kas – 4 Ara", openOrders: 0, stockDiff: 0, onOpen: () => {}, ...props}));
    return html.slice(html.indexOf("cockpit-todo-title"), html.indexOf("cockpit-missing-title"));
  };
  const empty = todo({lowStock: 0, rules: []});
  assert.match(empty, /data-cockpit="todo-empty"[^]*Bugün acil iş yok/);
  assert.doesNotMatch(empty, /Hazırlanacak sipariş|Stok farkı|Tükenmek üzere|Zarar eden/);
  const some = todo({openOrders: 2, lowStock: null});
  assert.match(some, /Hazırlanacak sipariş[^]*>2</);
  assert.match(some, /Tükenmek üzere[^]*>…</, "okunuyor gizlenmez");
  assert.doesNotMatch(some, /Stok farkı|Zarar eden|Bugün acil iş yok/);
  const loading = todo({finance: {status: "loading"}});
  assert.doesNotMatch(loading, /Bugün acil iş yok/, "okunamayan finans maddesi gizlenmez");
});
