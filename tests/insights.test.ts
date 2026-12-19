import assert from "node:assert/strict";
import { test } from "node:test";
import { commissionKey, type CommissionResult } from "../lib/commerce/commission";
import { addMonths, businessMonth, cashForecast, cashLookback, cashWindow, change, channelComparison, comparePeriods, highReturn, lineReturn, periodCoverage, periodOf, periodSummary, periodText, presetPeriods,
  monthOf, realizedExpenseId, monthPeriod, returnAnalysis, shiftMonth, stockCoverage, type CoverageWindow } from "../lib/commerce/insights";
import type { BusinessExpense } from "../lib/commerce/expenses";
import { directCommand, expenseCommand, payoutCommand } from "../lib/commerce/panel-commands";
import type { PayoutTerm } from "../lib/commerce/payout";
import type { ReportEntry, SalesLine, Shipment } from "../lib/commerce/management";
import { day, type Product, type SalesChannel } from "../lib/commerce/model";
import { salesLineReport } from "../lib/commerce/sales-lines";
import { createDemoBackend, demoAccounts } from "../demo/demo-backend";

const now = Date.parse("2026-12-05T15:00:00+03:00");
const accounts: Record<string, string> = {trendyol: "TY Mağaza", hepsiburada: "HB Mağaza", shopify: "Shop"};
const line = (sku: string, units: number, sales: number | null): SalesLine =>
  ({id: "1", sku, name: "Ürün " + sku, variant: "v-" + sku, ordered: units, units, sales, shippedValue: sales});
let seq = 0;
const pkg = (channel: SalesChannel, date: string, l: SalesLine, extra: Partial<Shipment> = {}): Shipment =>
  ({id: "p" + ++seq, number: "S-" + seq, channel, account: accounts[channel], at: Date.parse(date + "T12:00:00+03:00"), status: "delivered",
    currency: "TRY", raw: "", amount: null, title: "", sku: l.sku, lines: [l], ...extra});
const entry = (s: Shipment, kind: ReportEntry["kind"], key: string, amount: number): ReportEntry =>
  ({channel: s.channel as ReportEntry["channel"], account: s.account, currency: s.currency, kind, key, effective: 0, amount, source: "test", revision: "r"});
const product = (channel: SalesChannel, sku: string, currency = "TRY"): Product =>
  ({id: "v-" + sku, channel, account: accounts[channel], name: "Ürün " + sku, sku, quantity: 5, price: 100, currency});

// Kabul ölçütü örneği: aynı SKU Trendyol'da 2, Hepsiburada'da 3 adet.
// Dönem A (Kasım 16–30): ₺1.000 + ₺1.500; Dönem B (Kasım 1–15): ₺800 + ₺1.500 → +₺200 (+%8,70).
const a = periodOf("2026-11-16", "2026-11-30"), b = periodOf("2026-11-01", "2026-11-15");
const tyA = pkg("trendyol", "2026-11-20", line("EV-207", 2, 100000)), hbA = pkg("hepsiburada", "2026-11-21", line("EV-207", 3, 150000));
const tyB = pkg("trendyol", "2026-11-05", line("EV-207", 2, 80000)), hbB = pkg("hepsiburada", "2026-11-06", line("EV-207", 3, 150000));
// Komisyonu bilinmeyen satır kâr kapsamı dışında; USD satır TRY toplamına girmez; iptal ve bekleyen hariç.
const noCommission = pkg("trendyol", "2026-11-22", line("MT-132", 1, 40000));
const usd = pkg("shopify", "2026-11-23", line("EV-207", 1, 5000), {currency: "USD"});
const cancelled = pkg("trendyol", "2026-11-24", line("EV-207", 0, 0), {status: "cancelled"});
const shipments = [tyA, hbA, tyB, hbB, noCommission, usd, cancelled];
const entries = shipments.flatMap(s => [entry(s, "cost", s.sku, 20000), entry(s, "freight", s.id, 4500)]);
const commissionOf = new Map<string, number>([[tyA.id, 15000], [hbA.id, 22500], [tyB.id, 12000], [hbB.id, 22500], [usd.id, 500]]);
const report = salesLineReport({shipments, products: [product("trendyol", "EV-207"), product("trendyol", "MT-132"), product("hepsiburada", "EV-207"), product("shopify", "EV-207", "USD")],
  entries, commission: (s, l) => commissionOf.has(s.id)
    ? {key: commissionKey(s, l), amount: commissionOf.get(s.id)!, source: "verified", snapshot: ""} as CommissionResult : undefined});

test("#52 dönem özeti: aynı SKU'nun iki kanal ve farklı adetleri, TRY ayrı, komisyonu eksik satır kâr kapsamı dışında", () => {
  const sa = periodSummary(report.rows, a, "TRY");
  assert.equal(sa.orders, 3); // TY, HB ve komisyonu eksik paket; iptal hariç
  assert.deepEqual(sa.units, {amount: 6, known: 3});
  assert.deepEqual(sa.sales, {amount: 290000, known: 3});
  // Kâr: TY 100000 − 2×20000 − 4500 − 15000 = 40500; HB 150000 − 3×20000 − 4500 − 22500 = 63000.
  assert.deepEqual(sa.profit, {amount: 103500, known: 2});
  assert.equal(sa.margin, 100 * 103500 / 250000);
  const usdSummary = periodSummary(report.rows, a, "USD");
  assert.deepEqual(usdSummary.sales, {amount: 5000, known: 1});
});

test("#52 dönem karşılaştırması: değişim A − B, yüzde B'ye göre", () => {
  const onlyEv = report.rows.filter(r => r.line.sku === "EV-207");
  const c = comparePeriods(onlyEv, a, b, "TRY");
  assert.equal(c.changes.sales.delta, 20000);
  assert.equal(c.changes.sales.percent!.toFixed(2), "8.70");
  assert.equal(c.changes.orders.delta, 0);
  // Kâr B: TY 80000 − 40000 − 4500 − 12000 = 23500; HB 63000 → 86500; A 103500 → +17000.
  assert.equal(c.changes.profit.delta, 17000);
  assert.deepEqual(c.stores.map(s => [s.channel, s.a.sales.amount, s.b.sales.amount]), [["hepsiburada", 150000, 150000], ["trendyol", 100000, 80000]]);
  assert.deepEqual(c.products.map(p => [p.sku, p.profit.a, p.profit.b, p.profit.delta]), [["EV-207", 103500, 86500, 17000]]);
  // Ürünün bir satırının kârı bilinmiyorsa ürün listesine girmez (kısmi toplam yanıltıcıdır).
  const withMissing = comparePeriods(report.rows, a, b, "TRY");
  assert.ok(!withMissing.products.some(p => p.sku === "MT-132"));
  assert.deepEqual(change(5, 0), {a: 5, b: 0, delta: 5, percent: null});
  assert.deepEqual(change(null, 3), {a: null, b: 3, delta: null, percent: null});
});

test("#52 hazır dönemler Türkiye saatine göre ve ay sonu kırpmasıyla", () => {
  const text = (p: {a: ReturnType<typeof periodOf>; b: ReturnType<typeof periodOf>}) => [periodText(p.a), periodText(p.b)];
  assert.deepEqual(text(presetPeriods("month-to-date", now)), [{start: "2026-12-01", end: "2026-12-05"}, {start: "2026-11-01", end: "2026-11-05"}]);
  assert.deepEqual(text(presetPeriods("last-30", now)), [{start: "2026-11-06", end: "2026-12-05"}, {start: "2026-10-07", end: "2026-11-05"}]);
  assert.deepEqual(text(presetPeriods("last-month", now)), [{start: "2026-11-01", end: "2026-11-30"}, {start: "2026-10-01", end: "2026-10-31"}]);
  assert.deepEqual(text(presetPeriods("year-over-year", now)), [{start: "2026-12-01", end: "2026-12-05"}, {start: "2025-12-01", end: "2025-12-05"}]);
  assert.equal(addMonths("2026-03-31", -1), "2026-02-28");
  assert.equal(addMonths("2024-03-31", -1), "2024-02-29");
  // Gece yarısından hemen sonra (İstanbul) yeni gün başlar.
  const lateNight = Date.parse("2026-11-30T21:30:00Z"); // 1 Aralık 00:30 TSİ
  assert.deepEqual(periodText(presetPeriods("month-to-date", lateNight).a), {start: "2026-12-01", end: "2026-12-01"});
});

test("#52 geçmiş kapsamı: başlangıç öncesi Geçmiş yok, boşluk ve son aktarım sonrası eksik gün, aktarım sınırı", () => {
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}, {channel: "hepsiburada" as const, label: "HB Mağaza"}];
  const w = (channel: "trendyol" | "hepsiburada", synced: string, from: string, partial = false): CoverageWindow =>
    ({channel, account: channel === "trendyol" ? "TY Mağaza" : "HB Mağaza", syncedAt: Date.parse(synced), from: Date.parse(from + "T00:00:00+03:00"), partial});
  const windows = [
    w("trendyol", "2026-11-14T10:00:00+03:00", "2026-11-01"), w("trendyol", "2026-12-05T10:00:00+03:00", "2026-11-22"),
    w("hepsiburada", "2026-12-05T10:00:00+03:00", "2026-11-22", true),
  ];
  assert.deepEqual(periodCoverage(periodOf("2026-10-01", "2026-10-31"), stores, windows, now).status, "none");
  const nov = periodCoverage(periodOf("2026-11-01", "2026-11-30"), stores, windows, now);
  // Trendyol 15–21 Kasım boşluğu (7 gün); Hepsiburada 1–21 Kasım (21 gün).
  assert.equal(nov.status, "partial");
  assert.deepEqual(nov.stores.map(s => s.missingDays), [7, 21]);
  assert.equal(nov.limited, true);
  const recent = periodCoverage(periodOf("2026-11-22", "2026-12-05"), stores, windows, now);
  assert.equal(recent.status, "full");
  // Bugünden sonraki günler sayılmaz; son aktarımdan sonraki bugün ise aktarımın günü olduğu için kapsanır.
  assert.equal(periodCoverage(periodOf("2026-12-05", "2026-12-20"), stores, windows, now).missingDays, 0);
  assert.equal(periodCoverage(periodOf("2026-12-05", "2026-12-05"), stores, [], now).status, "none");
});

test("#52 statik demo geçmişi: 14 günden eski paketler, son aktarım önceliği, bağlantı kaldırılınca geçmiş silinir", async () => {
  const start = Date.parse("2026-12-04T15:00:00+03:00");
  const backend = createDemoBackend(start, () => start);
  const res = await backend.client.history({start: "2026-08-01", end: "2026-12-04"});
  assert.equal(res.ok, true);
  const orders = res.body.orders!;
  assert.ok(orders.some(o => o.at < start - 30 * day && o.channel === "trendyol"));
  assert.ok(orders.some(o => o.at < start - 30 * day && o.channel === "hepsiburada"));
  assert.equal(new Set(orders.map(o => o.channel + o.account + o.id)).size, orders.length);
  assert.ok(res.body.windows!.length > 10);
  assert.equal((await backend.client.history({start: "2025-01-01", end: "2026-12-04"})).status, 400);
  const list = await backend.client.channels.list();
  const hb = list.body.channels!.find(c => c.channel === "hepsiburada")!;
  await backend.client.channels.act({action: "disconnect", channel: "hepsiburada", account: demoAccounts.hepsiburada, revision: hb.revision});
  const after = await backend.client.history({start: "2026-08-01", end: "2026-12-04"});
  assert.ok(!after.body.orders!.some(o => o.channel === "hepsiburada"));
  assert.ok(!after.body.windows!.some(w => w.channel === "hepsiburada"));
});

// ── #53 Stok yeterliliği ──
test("#53 stok yeterliliği: bütün kanallardan net satış hızı, kalan gün, durumlar ve atıl sermaye", () => {
  const today = "2026-12-05";
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}, {channel: "hepsiburada" as const, label: "HB Mağaza"}];
  const full = (channel: "trendyol" | "hepsiburada"): CoverageWindow =>
    ({channel, account: accounts[channel], syncedAt: now - 3_600_000, from: Date.parse("2026-10-01T00:00:00+03:00"), partial: false});
  const sales: Shipment[] = [];
  // EV-207: 30 günde Trendyol 12 + Hepsiburada 6 = 18 adet → 0,6/gün.
  for (let i = 0; i < 6; i++) sales.push(pkg("trendyol", `2026-11-${String(10 + i).padStart(2, "0")}`, line("EV-207", 2, 60000)));
  for (let i = 0; i < 3; i++) sales.push(pkg("hepsiburada", `2026-11-${String(20 + i).padStart(2, "0")}`, line("EV-207", 2, 60000)));
  // Pencere dışı, bekleyen ve iptal satırlar sayılmaz; kısmi iadede net adet.
  sales.push(pkg("trendyol", "2026-10-20", line("EV-207", 5, 150000)));
  sales.push(pkg("trendyol", "2026-12-04", line("EV-207", 3, 90000), {status: "pending"}));
  sales.push(pkg("trendyol", "2026-12-04", line("EV-207", 0, 0), {status: "cancelled"}));
  sales.push(pkg("trendyol", "2026-12-03", {...line("TS-310", 1, 30000), ordered: 2}));
  // KP-9: net adedi bilinmeyen tek satır → Veri yetersiz, atıl sayılmaz.
  sales.push(pkg("hepsiburada", "2026-12-01", line("KP-9", 1, null)));
  const unknownUnits = sales.at(-1)!; unknownUnits.lines![0].units = null;
  const rows = salesLineReport({shipments: sales, products: [], entries: [], commission: () => undefined}).rows;
  const cards = [
    {id: "1", sku: "EV-207", name: "Kupa", quantity: 9, unitCost: 22000},
    {id: "2", sku: "EV-207B", name: "Kupa B", quantity: 4, unitCost: null},
    {id: "3", sku: "MT-132", name: "Tahta", quantity: 7, unitCost: 25000},
    {id: "4", sku: "TS-310", name: "Tabak", quantity: 0, unitCost: 1000},
    {id: "5", sku: "KP-9", name: "Kapak", quantity: 3, unitCost: 1000},
    {id: "6", sku: "MT-999", name: "Maliyetsiz", quantity: 2, unitCost: null},
  ];
  const c = stockCoverage({rows, cards, stores, windows: [full("trendyol"), full("hepsiburada")], now});
  assert.equal(c.days, 30);
  assert.equal(periodText({start: c.start, end: c.end}).end, today);
  const by = Object.fromEntries(c.items.map(i => [i.sku, i]));
  assert.equal(by["EV-207"].units, 18);
  assert.equal(by["EV-207"].daily, 0.6);
  assert.equal(by["EV-207"].remaining, 15);
  assert.equal(by["EV-207"].state, "ok");
  assert.equal(by["MT-132"].state, "idle");
  assert.equal(by["MT-132"].idleValue, BigInt(175000));
  assert.equal(by["TS-310"].state, "out");
  assert.equal(by["TS-310"].units, 1, "kısmi iadede net adet");
  assert.equal(by["KP-9"].state, "unknown");
  assert.equal(by["MT-999"].idleValue, null);
  assert.equal(by["EV-207B"].state, "idle");
  assert.deepEqual(c.idle, {amount: BigInt(175000), missingCost: 2}, "maliyeti eksik atıl kartlar ayrı sayılır");
  assert.equal(c.items[0].state, "out", "Tükendi önce sıralanır");
  // Aynı satış hızında stok 4 → 6,67 gün → Kritik; 8 → 13,3 gün → Az.
  const critical = stockCoverage({rows, cards: [{...cards[0], quantity: 4}], stores, windows: [full("trendyol"), full("hepsiburada")], now});
  assert.equal(critical.items[0].state, "critical");
  assert.equal(Math.floor(critical.items[0].remaining!), 6);
  assert.equal(stockCoverage({rows, cards: [{...cards[0], quantity: 8}], stores, windows: [full("trendyol"), full("hepsiburada")], now}).items[0].state, "low");
  // #127 (7860681269): aynı SKU iki kanalda satılmış (18 adet); defteri doğrulanmayı bekleyen kartta kalan gün, uyarı ve öneri yok.
  const pending = stockCoverage({rows, cards: [{...cards[0], quantity: 0, leadDays: 30, ledger: "pending" as const}], stores, windows: [full("trendyol"), full("hepsiburada")], now});
  assert.deepEqual([pending.items[0].state, pending.items[0].level, pending.items[0].units, pending.items[0].remaining, pending.items[0].reorder, pending.items[0].idleValue],
    ["pending", "pending", 18, null, null, null]);
  assert.deepEqual([pending.counts.out, pending.counts.critical, pending.counts.order, pending.counts.pending, pending.reorder.count], [0, 0, 0, 1, 0]);
  const verified = stockCoverage({rows, cards: [{...cards[0], quantity: 4, leadDays: 30}], stores, windows: [full("trendyol"), full("hepsiburada")], now});
  assert.deepEqual([verified.items[0].state, verified.items[0].reorder?.quantity], ["order", 19], "doğrulanmış adette öneri: ⌈18 × 37 ÷ 30⌉ − 4 = 23 − 4");
  // Hepsiburada geçmişi 5 gün önce başladıysa pencere 5 güne kırpılır → Veri yetersiz; boşluk yok.
  const short = stockCoverage({rows, cards, stores, windows: [full("trendyol"), {...full("hepsiburada"), from: Date.parse("2026-12-01T00:00:00+03:00")}], now});
  assert.equal(short.days, 5);
  assert.equal(short.items.find(i => i.sku === "EV-207")!.state, "unknown");
  assert.equal(short.items.find(i => i.sku === "TS-310")!.state, "out");
  // Mağazasız hesapta (yalnız doğrudan satış) pencere tam 30 gündür.
  assert.equal(stockCoverage({rows, cards, stores: [], windows: [], now}).days, 30);
});

test("#53 inceleme 7579082927: boşluk, kısmi aktarım veya kesik okumada satışsız ürün Atıl değil; tam kapsamda Atıl", () => {
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}];
  const win = (extra: Partial<CoverageWindow> = {}): CoverageWindow =>
    ({channel: "trendyol", account: "TY Mağaza", syncedAt: now - 3_600_000, from: Date.parse("2026-10-01T00:00:00+03:00"), partial: false, ...extra});
  // Aynı SKU iki kanalda satılıyor; satılmayan MT-132 yalnız tam kapsamda Atıl.
  const rows = salesLineReport({shipments: [pkg("trendyol", "2026-11-20", line("EV-207", 3, 90000)), pkg("hepsiburada", "2026-11-22", line("EV-207", 1, 30000))],
    products: [], entries: [], commission: () => undefined}).rows;
  const cards = [{id: "1", sku: "EV-207", name: "Kupa", quantity: 9, unitCost: 22000}, {id: "2", sku: "MT-132", name: "Tahta", quantity: 7, unitCost: 25000}];
  const state = (c: ReturnType<typeof stockCoverage>) => Object.fromEntries(c.items.map(i => [i.sku, i.state]));
  const fullCase = stockCoverage({rows, cards, stores, windows: [win()], now});
  assert.deepEqual([state(fullCase)["MT-132"], fullCase.counts.idle, fullCase.idle.amount], ["idle", 1, BigInt(7 * 25000)]);
  assert.deepEqual([fullCase.gaps, fullCase.limited, fullCase.partial], [false, false, false]);
  // Kesik okuma (5.000 paket sınırı): satışları sınırın dışında kalmış olabilir.
  const cut = stockCoverage({rows, cards, stores, windows: [win()], now, partial: true});
  assert.deepEqual([state(cut)["MT-132"], cut.counts.idle, cut.idle.amount, cut.partial], ["unknown", 0, BigInt(0), true]);
  // Pencerenin tamamı kısmi aktarımla kapsanıyor.
  const limited = stockCoverage({rows, cards, stores, windows: [win({partial: true})], now});
  assert.deepEqual([state(limited)["MT-132"], limited.counts.idle, limited.limited], ["unknown", 0, true]);
  // Gün boşluğu: 30 günlük pencerenin ortasında yenilenmeyen günler.
  const gap = stockCoverage({rows, cards, stores, now, windows: [
    win({syncedAt: Date.parse("2026-11-12T12:00:00+03:00"), from: Date.parse("2026-10-01T00:00:00+03:00")}),
    win({syncedAt: now - 3_600_000, from: Date.parse("2026-11-25T00:00:00+03:00")})]});
  assert.deepEqual([state(gap)["MT-132"], gap.counts.idle, gap.gaps], ["unknown", 0, true]);
  // Satışı olan ürünün durumu kapsamdan bağımsız hesaplanır (iki kanalın toplamı 4 adet).
  for (const c of [fullCase, cut, limited, gap]) assert.equal(c.items.find(i => i.sku === "EV-207")!.units, 4);
});

test("#53 ürün kodu olmayan satır sessizce düşmez", () => {
  const noSku = pkg("trendyol", "2026-12-02", line("", 2, 20000));
  const rows = salesLineReport({shipments: [noSku], products: [], entries: [], commission: () => undefined}).rows;
  const c = stockCoverage({rows, cards: [{id: "1", sku: "EV-207", name: "Kupa", quantity: 5, unitCost: 100}], stores: [], windows: [], now});
  assert.equal(c.unmatched, 1);
  assert.equal(c.items[0].state, "idle");
});

// ── #54 İşletme giderleri ve reklam ──
test("#54 işletme net kârı: ürün kârı − giderler, ACoS, para birimi ayrı, aynı SKU'nun iki kanalına ayrı reklam", () => {
  // Trendyol EV-207 10 adet ₺30.000 net satış; maliyet 10 × ₺1.000, kargo ₺3.000, komisyon ₺5.000 → kâr ₺12.000.
  const ty = pkg("trendyol", "2026-11-10", line("EV-207", 10, 3_000_000));
  // Aralık satırı ve USD satır Kasım TRY hesabına girmez.
  const dec = pkg("trendyol", "2026-12-01", line("EV-207", 1, 300_000));
  const usdSale = pkg("shopify", "2026-11-12", line("EV-207", 1, 5_000), {currency: "USD"});
  const all = [ty, dec, usdSale];
  const entries = all.flatMap(s => [entry(s, "cost", s.sku, 100_000), entry(s, "freight", s.id, s === ty ? 300_000 : 0)]);
  const fee = new Map([[ty.id, 500_000], [dec.id, 50_000], [usdSale.id, 500]]);
  const rows = salesLineReport({shipments: all, products: [], entries,
    commission: (s, l) => ({key: commissionKey(s, l), amount: fee.get(s.id)!, source: "verified", snapshot: ""}) as CommissionResult}).rows;
  const expense = (category: BusinessExpense["category"], amount: number, extra: Partial<BusinessExpense> = {}): BusinessExpense =>
    ({id: "e" + ++seq, revision: "r", month: "2026-11", category, channel: null, account: null, sku: null, currency: "TRY", amount, note: "", recurring: false, ...extra});
  const expenses = [
    expense("rent", 400_000), expense("packaging", 50_000),
    expense("ads", 150_000, {channel: "trendyol", account: accounts.trendyol}),
    expense("ads", 9_999, {currency: "USD", channel: "shopify", account: accounts.shopify}),
    expense("rent", 400_000, {month: "2026-12"}),
  ];
  const m = businessMonth({rows, expenses, month: "2026-11", currency: "TRY"});
  assert.deepEqual(m.summary.profit, {amount: 1_200_000, known: 1});
  assert.equal(m.expenses, 600_000);
  assert.equal(m.ads, 150_000);
  assert.equal(m.other, 450_000);
  assert.equal(m.net, 600_000, "₺12.000 − ₺4.000 − ₺1.500 − ₺500 = ₺6.000");
  assert.deepEqual(m.categories.map(c => [c.category, c.amount]), [["rent", 400_000], ["packaging", 50_000], ["ads", 150_000]]);
  assert.equal(m.stores.length, 1);
  assert.equal(m.stores[0].sales.amount, 3_000_000);
  assert.equal(m.stores[0].acos!.toFixed(2), "5.00");
  assert.equal(m.stores[0].afterAds, 1_050_000);
  assert.equal(m.acos!.toFixed(2), "5.00");
  // USD ayrı: TRY gideri USD sonucuna girmez.
  const usdMonth = businessMonth({rows, expenses, month: "2026-11", currency: "USD"});
  assert.equal(usdMonth.expenses, 9_999);
  assert.equal(usdMonth.net, (5_000 - 100_000 - 500) - 9_999);

  // Aynı SKU'nun iki kanalına ayrı reklam: her biri kendi kanalının satışıyla oranlanır.
  const hb = pkg("hepsiburada", "2026-11-15", line("EV-207", 4, 1_000_000));
  const both = salesLineReport({shipments: [ty, hb], products: [], entries: [...entries, entry(hb, "cost", hb.sku, 100_000), entry(hb, "freight", hb.id, 0)],
    commission: (s, l) => ({key: commissionKey(s, l), amount: s === hb ? 150_000 : 500_000, source: "verified", snapshot: ""}) as CommissionResult}).rows;
  const split = businessMonth({rows: both, month: "2026-11", currency: "TRY", expenses: [
    expense("ads", 60_000, {channel: "trendyol", account: accounts.trendyol, sku: "EV-207"}),
    expense("ads", 50_000, {channel: "hepsiburada", account: accounts.hepsiburada, sku: "EV-207"}),
    expense("ads", 20_000)]});
  assert.deepEqual(split.skus.map(s => [s.channel, s.sku, s.sales.amount, s.acos!.toFixed(2), s.afterAds]),
    [["trendyol", "EV-207", 3_000_000, "2.00", 1_140_000], ["hepsiburada", "EV-207", 1_000_000, "5.00", 1_000_000 - 400_000 - 150_000 - 50_000]]);
  assert.equal(split.general, 20_000);
  assert.equal(split.net, 1_200_000 + 450_000 - 130_000);
});

test("#54 kârı hesaplanamayan ayda işletme net kârı tahmin edilmez; satışsız ayda yalnız gider", () => {
  const s = pkg("trendyol", "2026-11-03", line("MT-132", 1, 40_000));
  const rows = salesLineReport({shipments: [s], products: [], entries: [], commission: () => undefined}).rows;
  const rent: BusinessExpense = {id: "x", revision: "r", month: "2026-11", category: "rent", channel: null, account: null, sku: null, currency: "TRY", amount: 100_000, note: "", recurring: false};
  assert.equal(businessMonth({rows, expenses: [rent], month: "2026-11", currency: "TRY"}).net, null);
  assert.equal(businessMonth({rows, expenses: [{...rent, month: "2026-10"}], month: "2026-10", currency: "TRY"}).net, -100_000);
  assert.deepEqual([monthPeriod("2026-12").start, monthPeriod("2026-12").end].map(n => periodText({start: n, end: n + day}).start), ["2026-12-01", "2027-01-01"]);
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(monthOf(Date.parse("2026-11-30T21:30:00Z")), "2026-12");
});

test("#54 inceleme 7579080860: geçmişi olmayan ay ≠ tam kapsamlı satışsız ay; kısmi kapsam ve okuma sınırı taşınır", () => {
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}];
  const rent: BusinessExpense = {id: "y", revision: "r", month: "2026-09", category: "rent", channel: null, account: null, sku: null, currency: "TRY", amount: 100_000, note: "", recurring: false};
  const win = (from: string, to: string): CoverageWindow =>
    ({channel: "trendyol", account: "TY Mağaza", syncedAt: Date.parse(to + "T12:00:00+03:00"), from: Date.parse(from + "T00:00:00+03:00"), partial: false});
  // Mağaza Ekim'de bağlandı: Eylül'ün hiç kapsamı yok → net kâr bilinmiyor, gider yine listelenir.
  const none = periodCoverage(monthPeriod("2026-09"), stores, [win("2026-10-01", "2026-12-05")], now);
  const unknown = businessMonth({rows: [], expenses: [rent], month: "2026-09", currency: "TRY", coverage: none});
  assert.deepEqual([none.status, unknown.net, unknown.expenses, unknown.categories.length], ["none", null, 100_000, 1]);
  // Eylül'ün tamamı kapsanmış ve satış yok → net kâr = −gider.
  const full = periodCoverage(monthPeriod("2026-09"), stores, [win("2026-08-20", "2026-12-05")], now);
  const empty = businessMonth({rows: [], expenses: [rent], month: "2026-09", currency: "TRY", coverage: full});
  assert.deepEqual([full.status, empty.net], ["full", -100_000]);
  // Yarısı kapsanan ay: net hesaplanır, kapsam ve okuma sınırı ekrana taşınır.
  const half = periodCoverage(monthPeriod("2026-09"), stores, [win("2026-09-16", "2026-12-05")], now);
  const partial = businessMonth({rows: [], expenses: [rent], month: "2026-09", currency: "TRY", coverage: half, partial: true});
  assert.deepEqual([partial.coverage?.status, partial.coverage?.missingDays, partial.partial, partial.net], ["partial", 15, true, -100_000]);
});

test("#54 gider komutu: kanal/mağaza birlikte, yalnız reklamda; SKU mağazaya bağlı; ay ve tutar sınırları", () => {
  const base = {action: "save", id: "6f1c2e8a-1b2c-4d5e-8f90-123456789abc", revision: null,
    entry: {month: "2026-11", category: "ads", channel: "trendyol", account: "TY", sku: "EV-207", currency: "TRY", amount: 150_000, note: ""}};
  const ok = (entry: object) => expenseCommand.safeParse({...base, entry: {...base.entry, ...entry}}).success;
  assert.ok(ok({}));
  assert.ok(ok({channel: null, account: null, sku: null}));
  assert.ok(!ok({account: null}), "kanal mağazasız olmaz");
  assert.ok(!ok({channel: null, account: null}), "SKU mağazasız olmaz");
  assert.ok(!ok({category: "rent"}), "kira mağazaya bağlanmaz");
  assert.ok(ok({category: "rent", channel: null, account: null, sku: null}));
  assert.ok(!ok({month: "2026-13"}));
  assert.ok(!ok({amount: 0}));
  assert.ok(!ok({amount: 12.5}));
  assert.ok(!ok({currency: "try"}));
  assert.ok(!expenseCommand.safeParse({...base, owner: "başka"}).success, "fazla alan reddedilir");
});

// ── #55 Kanal karşılaştırması ──
test("#55 kanal karşılaştırması: aynı SKU'nun kanal ve adetleri, birim kâr, en iyi kanal yalnız karşılaştırılabilirse", () => {
  const nov = periodOf("2026-11-01", "2026-11-30");
  // EV-207: Trendyol 3 adet ₺900 net, kâr ₺210 (birim ₺70); Hepsiburada 2 adet ₺640, kâr ₺180 (birim ₺90).
  const ty1 = pkg("trendyol", "2026-11-03", line("EV-207", 2, 60_000)), ty2 = pkg("trendyol", "2026-11-04", line("EV-207", 1, 30_000));
  const hb1 = pkg("hepsiburada", "2026-11-05", line("EV-207", 2, 64_000));
  // Hepsiburada'da 1 adedi iade edilen satır: sipariş 2, net 1 → iade oranı.
  const hbReturn = pkg("hepsiburada", "2026-11-06", {...line("EV-207", 0, 0), ordered: 1}, {status: "returned"});
  // Tek kanallı SKU ve USD satırı.
  const solo = pkg("trendyol", "2026-11-07", line("MT-132", 1, 40_000));
  const usdLine = pkg("shopify", "2026-11-08", line("EV-207", 1, 5_000), {currency: "USD"});
  const shipmentsAll = [ty1, ty2, hb1, hbReturn, solo, usdLine];
  // Maliyet birim ₺200 (TY) ve ₺200 (HB); kargo ve komisyon paket bazında: TY 2 paket toplam ₺90 → ₺900 − ₺600 − ₺90 = ₺210.
  const fees: Record<string, [number, number]> = {[ty1.id]: [3000, 3000], [ty2.id]: [1500, 1500], [hb1.id]: [3000, 3000], [hbReturn.id]: [0, 0], [solo.id]: [1000, 1000], [usdLine.id]: [0, 100]};
  const entriesAll = shipmentsAll.flatMap(s => [entry(s, "cost", s.sku, 20_000), entry(s, "freight", s.id, fees[s.id][0])]);
  const rows = salesLineReport({shipments: shipmentsAll, products: [], entries: entriesAll,
    commission: (s, l) => ({key: commissionKey(s, l), amount: fees[s.id][1], source: "verified", snapshot: ""}) as CommissionResult}).rows;
  const c = channelComparison(rows, nov, "TRY", now);
  assert.equal(c.days, 30);
  const ev = c.skus.find(s => s.sku === "EV-207")!;
  assert.ok(ev.comparable);
  const [hb, ty] = [ev.stores.find(s => s.channel === "hepsiburada")!, ev.stores.find(s => s.channel === "trendyol")!];
  assert.deepEqual([ty.units.amount, ty.sales.amount, ty.profit.amount, ty.unitProfit], [3, 90_000, 21_000, 7_000]);
  assert.deepEqual([hb.units.amount, hb.sales.amount, hb.profit.amount, hb.unitProfit], [2, 64_000, 18_000, 9_000]);
  assert.ok(hb.best && !ty.best, "en iyi Hepsiburada");
  assert.equal(hb.returns.rate!.toFixed(2), "33.33");
  assert.equal(ty.returns.rate, 0);
  assert.equal(ty.daily, 0.1);
  assert.equal(ty.margin!.toFixed(2), (100 * 21_000 / 90_000).toFixed(2));
  const soloSku = c.skus.find(s => s.sku === "MT-132")!;
  assert.ok(!soloSku.comparable && !soloSku.stores[0].best, "tek kanallı SKU işaretlenmez");
  assert.ok(!c.skus.some(s => s.stores.some(x => x.channel === "shopify")), "USD satırı TRY tablosuna girmez");
  assert.deepEqual(c.totals.map(t => [t.channel, t.sales.amount]), [["trendyol", 130_000], ["hepsiburada", 64_000]]);
  assert.deepEqual(channelComparison(rows, nov, "USD", now).totals.map(t => t.channel), ["shopify"]);
  // Eşit birim kârda işaret yok; kârı hesaplanamayan mağaza karşılaştırmaya girmez.
  const tyTie = pkg("trendyol", "2026-11-10", line("KP-1", 1, 50_000)), hbTie = pkg("hepsiburada", "2026-11-11", line("KP-1", 1, 50_000));
  const tieRows = salesLineReport({shipments: [tyTie, hbTie], products: [], entries: [tyTie, hbTie].flatMap(s => [entry(s, "cost", s.sku, 20_000), entry(s, "freight", s.id, 5_000)]),
    commission: (s, l) => ({key: commissionKey(s, l), amount: 5_000, source: "verified", snapshot: ""}) as CommissionResult}).rows;
  const tie = channelComparison(tieRows, nov, "TRY", now).skus[0];
  assert.ok(tie.comparable && tie.stores.every(s => s.unitProfit === 20_000 && !s.best), "eşit birim kârda işaret yok");
  const unpriced = salesLineReport({shipments: [ty1, hb1], products: [], entries: entriesAll, commission: (s, l) => s === ty1
    ? {key: commissionKey(s, l), amount: 3000, source: "verified", snapshot: ""} as CommissionResult : undefined}).rows;
  const one = channelComparison(unpriced, nov, "TRY", now).skus[0];
  assert.ok(!one.comparable && one.stores.every(s => !s.best), "yalnız bir mağazada birim kâr hesaplanabiliyorsa işaret yok");
  assert.equal(one.stores.find(s => s.channel === "hepsiburada")!.unitProfit, null);
});

// ── #57 İade analizi ──
test("#57 iade analizi: TS-310 tam ve kısmi iade, kargo zararı, mağaza ortalaması, Yüksek iade ve Sonuç bekliyor", () => {
  const nov = periodOf("2026-11-01", "2026-11-30");
  const ts = (units: number | null, ordered: number, value: number, sales: number | null): SalesLine =>
    ({...line("TS-310", 0, 0), units, ordered, shippedValue: value, sales});
  // Trendyol TS-310: 10 adet; 2 tam iade paketi (1'er adet) + 1 kısmi iade (3'ten 1) = 3 iade, %30,00.
  const full1 = pkg("trendyol", "2026-11-02", ts(0, 1, 30_000, 0), {status: "returned"});
  const full2 = pkg("trendyol", "2026-11-03", ts(0, 1, 30_000, 0), {status: "returned"});
  const part = pkg("trendyol", "2026-11-04", ts(2, 3, 90_000, 60_000));
  const kept = pkg("trendyol", "2026-11-05", ts(5, 5, 150_000, 150_000));
  // Trendyol'un iadesiz diğer ürünü: 15 adet → mağaza 25 adette 3 iade = %12,00.
  const other = [6, 7, 8].map(d => pkg("trendyol", "2026-11-0" + d, line("MT-132", 5, 200_000)));
  // Hepsiburada TS-310: 5 adet, iade yok; net adedi bilinmeyen paket "Sonuç bekliyor".
  const hb = pkg("hepsiburada", "2026-11-09", ts(5, 5, 150_000, 150_000));
  const unknown = pkg("hepsiburada", "2026-11-10", ts(null, 2, 60_000, null));
  // USD iade TRY dökümüne girmez; bekleyen ve iptal paketler kapsam dışı; dönem dışı iade sayılmaz.
  const usdReturn = pkg("shopify", "2026-11-11", ts(0, 1, 1_000, 0), {status: "returned", currency: "USD"});
  const waiting = pkg("trendyol", "2026-11-12", ts(1, 1, 30_000, 30_000), {status: "pending"});
  const cancelledPkg = pkg("trendyol", "2026-11-13", ts(0, 1, 0, 0), {status: "cancelled"});
  const outside = pkg("trendyol", "2026-10-20", ts(0, 1, 30_000, 0), {status: "returned"});
  const all = [full1, full2, part, kept, ...other, hb, unknown, usdReturn, waiting, cancelledPkg, outside];
  const rows = salesLineReport({shipments: all, products: [], entries: all.flatMap(s => [entry(s, "cost", s.sku, 10_000), entry(s, "freight", s.id, 4_500)]),
    commission: (s, l) => ({key: commissionKey(s, l), amount: 1_000, source: "verified", snapshot: ""}) as CommissionResult}).rows;
  const r = returnAnalysis(rows, nov, "TRY");
  const ty = r.stores.find(s => s.channel === "trendyol")!, hbStore = r.stores.find(s => s.channel === "hepsiburada")!;
  assert.deepEqual([ty.ordered, ty.returned, ty.rate!.toFixed(2)], [25, 3, "12.00"]);
  const tyTs = r.skus.find(s => s.sku === "TS-310" && s.channel === "trendyol")!;
  assert.deepEqual([tyTs.ordered, tyTs.returned, tyTs.full, tyTs.partial, tyTs.rate!.toFixed(2), tyTs.packages], [10, 3, 2, 1, "30.00", 2]);
  // Kargo zararı yalnız tam iade paketlerinin satıcı kargosu: ₺45 + ₺45 = ₺90 (kısmi iade paketinin kargosu satışın gideridir).
  assert.deepEqual(tyTs.shipping, {amount: 9_000, known: 2, of: 2});
  // İade edilen satış: ₺300 + ₺300 (tam) + ₺900 − ₺600 (kısmi) = ₺900.
  assert.deepEqual(tyTs.refunded, {amount: 90_000, known: 3, of: 3});
  assert.equal(tyTs.high, true, "30,00 ≥ 10 ve ≥ 1,5 × 12,00");
  assert.equal(r.skus[0], tyTs, "Yüksek iade başta");
  const hbTs = r.skus.find(s => s.sku === "TS-310" && s.channel === "hepsiburada")!;
  assert.deepEqual([hbTs.ordered, hbTs.returned, hbTs.rate, hbTs.pending, hbTs.high], [5, 0, 0, 1, false]);
  assert.deepEqual([hbStore.ordered, hbStore.pending], [5, 1]);
  assert.ok(!r.skus.find(s => s.sku === "MT-132")!.high);
  assert.deepEqual([r.total.ordered, r.total.returned, r.total.pending, r.total.rate!.toFixed(2), r.total.shipping.amount], [30, 3, 1, "10.00", 9_000]);
  assert.ok(!r.stores.some(s => s.channel === "shopify"), "USD ayrı");
  const usd = returnAnalysis(rows, nov, "USD");
  assert.deepEqual(usd.stores.map(s => [s.channel, s.returned, s.rate]), [["shopify", 1, 100]]);
  assert.equal(usd.skus[0].high, false, "tek iade işaret almaz");
  // Kural sınırları tam sayıyla: %10 ve 1,5 kat dahil; 2'den az iade işaret almaz.
  assert.equal(highReturn({returned: 2, ordered: 20}, {returned: 4, ordered: 60}), true);
  assert.equal(highReturn({returned: 2, ordered: 21}, {returned: 2, ordered: 100}), false);
  assert.equal(highReturn({returned: 3, ordered: 20}, {returned: 7, ordered: 60}), false);
  assert.equal(highReturn({returned: 1, ordered: 2}, {returned: 1, ordered: 100}), false);
});

test("#57 tam iade paketinde kanal kalemi adet taşısa da sipariş edilen adedin tamamı iadedir; Kanallar iade oranı aynı kuralla", () => {
  // Para birimi doğrulanamayan satır net adedini korur (ör. Shopify currentQuantity 1); iade paketinde yine tam iadedir.
  const odd = pkg("trendyol", "2026-11-14", {...line("TS-310", 1, 30_000), ordered: 2, currency: "USD"}, {status: "returned"});
  const row = salesLineReport({shipments: [odd], products: [], entries: [], commission: () => undefined}).rows[0];
  assert.equal(row.state, "returned");
  assert.deepEqual(lineReturn(row), {ordered: 2, full: 2, partial: 0});
  const c = channelComparison([row], periodOf("2026-11-01", "2026-11-30"), "TRY", now);
  assert.deepEqual([c.totals[0].returns.returned, c.totals[0].returns.ordered], [2, 2]);
});

// ── #58 Nakit akışı takvimi ──
test("#58 hafta sınırları: ilk hafta bugünden pazar sonuna, sonrakiler pazartesi–pazar; vade kadar geriden okunur", () => {
  const at = (date: string) => Date.parse(date + "T00:00:00+03:00");
  const wed = cashWindow(Date.parse("2026-11-25T15:00:00+03:00"));
  assert.equal(wed.length, 8);
  assert.deepEqual([wed[0].start, wed[0].end, wed[1].end, wed[7].end], [at("2026-11-25"), at("2026-11-30"), at("2026-12-07"), at("2027-01-18")]);
  const mon = cashWindow(Date.parse("2026-11-30T09:00:00+03:00"));
  assert.deepEqual([mon[0].start, mon[0].end], [at("2026-11-30"), at("2026-12-07")], "pazartesi tam hafta");
  const sun = cashWindow(Date.parse("2026-11-29T23:30:00+03:00"));
  assert.deepEqual([sun[0].start, sun[0].end], [at("2026-11-29"), at("2026-11-30")], "pazar tek gün");
  assert.deepEqual(cashLookback([{days: 28}, {days: 7}], Date.parse("2026-11-25T15:00:00+03:00")), {start: at("2026-10-28"), end: at("2026-11-26")});
  assert.deepEqual(cashLookback([], Date.parse("2026-11-25T15:00:00+03:00")), {start: at("2026-11-25"), end: at("2026-11-26")});
});

test("#58 nakit tahmini: Trendyol 28 gün vadeyle ₺805, Aralık kirası ilk haftada, kümülatif; vadesiz, eksik ve USD ayrı", () => {
  const today = Date.parse("2026-11-25T15:00:00+03:00");
  const sku = (units: number, sales: number) => line("NK-1", units, sales);
  // Aynı SKU: Trendyol 1 adet (1 Kasım) ve 3 adet (10 Kasım); Hepsiburada 2 adet (vadesiz).
  const ty1 = pkg("trendyol", "2026-11-01", sku(1, 100_000)), ty3 = pkg("trendyol", "2026-11-10", sku(3, 270_000));
  const hb2 = pkg("hepsiburada", "2026-11-12", sku(2, 180_000));
  // Komisyonu bilinmeyen satır, iade, bekleyen, ödeme günü geçmiş satır ve doğrudan satış tahsilata girmez.
  const noFee = pkg("trendyol", "2026-11-15", sku(1, 90_000));
  const returned = pkg("trendyol", "2026-11-05", {...sku(0, 0), ordered: 1}, {status: "returned"});
  const waiting = pkg("trendyol", "2026-11-20", sku(1, 90_000), {status: "pending"});
  const paid = pkg("trendyol", "2026-10-20", sku(1, 90_000));
  const usd = pkg("shopify", "2026-11-24", sku(1, 5_000), {currency: "USD"});
  const all = [ty1, ty3, hb2, noFee, returned, waiting, paid, usd];
  const fees: Record<string, [number, number]> = {[ty1.id]: [4_500, 15_000], [ty3.id]: [4_500, 40_500], [hb2.id]: [4_900, 30_000], [noFee.id]: [4_500, -1],
    [returned.id]: [4_500, 0], [waiting.id]: [4_500, 13_500], [paid.id]: [4_500, 13_500], [usd.id]: [0, 500]};
  const rows = salesLineReport({shipments: all, products: [], entries: all.flatMap(s => [entry(s, "cost", s.sku, 20_000), entry(s, "freight", s.id, fees[s.id][0])]),
    commission: (s, l) => fees[s.id][1] < 0 ? undefined : {key: commissionKey(s, l), amount: fees[s.id][1], source: "verified", snapshot: ""} as CommissionResult}).rows;
  const manualRow = salesLineReport({shipments: [{...pkg("manual", "2026-11-24", sku(1, 50_000)), account: "Fiziki envanter"}], products: [], entries: [],
    commission: () => undefined}).rows;
  const terms: PayoutTerm[] = [{channel: "trendyol", account: accounts.trendyol, days: 28, revision: "r1", updatedAt: 0},
    {channel: "shopify", account: accounts.shopify, days: 7, revision: "r2", updatedAt: 0}];
  const exp = (id: string, month: string, amount: number, currency = "TRY"): BusinessExpense =>
    ({id, revision: "r", month, category: "rent", channel: null, account: null, sku: null, currency, amount, note: "", recurring: false});
  const expenses = [exp("dec", "2026-12", 400_000), exp("nov", "2026-11", 400_000), exp("jan", "2027-01", 400_000), exp("oct", "2026-10", 400_000),
    exp("mar", "2027-03", 400_000), exp("usd", "2026-12", 2_000, "USD")];
  const stores = [{channel: "trendyol" as const, account: accounts.trendyol}, {channel: "hepsiburada" as const, account: accounts.hepsiburada},
    {channel: "shopify" as const, account: accounts.shopify}];
  const f = cashForecast({rows: [...rows, ...manualRow], terms, expenses, stores, currency: "TRY", now: today});
  // 1 Kasım + 28 gün = 29 Kasım (ilk hafta): ₺1.000 − ₺150 − ₺45 = ₺805.
  assert.equal(f.weeks[0].collections, 80_500);
  assert.deepEqual(f.weeks[0].stores.map(s => [s.channel, s.amount]), [["trendyol", 80_500]]);
  // Aralık kirası 1 Aralık haftasında (30 Kasım – 6 Aralık); kümülatif ₺805 − ₺4.000.
  assert.deepEqual([f.weeks[1].expenses, f.weeks[1].net, f.weeks[1].cumulative], [400_000, -400_000, -319_500]);
  // 10 Kasım + 28 = 8 Aralık: 3 adet ₺2.700 − ₺405 − ₺45 = ₺2.250.
  assert.deepEqual([f.weeks[2].collections, f.weeks[2].cumulative], [225_000, -94_500]);
  // Ocak kirası 1 Ocak haftasına (29 Aralık – 4 Ocak); Mart pencere dışı; Ekim yok sayılır; Kasım gerçekleşmiş sayılır.
  assert.equal(f.weeks.findIndex(w => w.expenses > 0 && w.items.some(i => i.month === "2027-01")), 5);
  assert.equal(f.pastExpenses, 400_000);
  assert.deepEqual([f.collections, f.expenses, f.net], [305_500, 800_000, -494_500]);
  assert.equal(f.weeks[7].cumulative, f.net);
  // Vadesiz Hepsiburada tahmine girmez; komisyonu bilinmeyen satır sayı ve bilinen net satışla ayrı.
  const hb = f.stores.find(s => s.channel === "hepsiburada")!, ty = f.stores.find(s => s.channel === "trendyol")!;
  assert.deepEqual([hb.days, hb.amount, hb.lines], [null, 0, 0]);
  assert.deepEqual([ty.days, ty.amount, ty.lines, ty.unknown], [28, 305_500, 2, {lines: 1, sales: 90_000}]);
  assert.deepEqual({lines: f.unknown.lines, sales: f.unknown.sales, keys: f.unknown.keys.length}, {lines: 1, sales: 90_000, keys: 1});
  assert.equal(f.lookback, 28);
  // USD ayrı: 24 Kasım + 7 = 1 Aralık haftası $50 − $5; Aralık USD gideri aynı haftada.
  const u = cashForecast({rows, terms, expenses, stores, currency: "USD", now: today});
  assert.deepEqual([u.weeks[1].collections, u.weeks[1].expenses, u.collections, u.pastExpenses], [4_500, 2_000, 4_500, 0]);
  assert.ok(!u.weeks.some(w => w.stores.some(s => s.channel === "trendyol")));
  // Vade komutu: 0–120 gün tam sayı, pazaryeri mağazası.
  assert.equal(payoutCommand.safeParse({action: "save", channel: "trendyol", account: "TY", revision: null, days: 28}).success, true);
  assert.equal(payoutCommand.safeParse({action: "save", channel: "trendyol", account: "TY", revision: null, days: 0}).success, true);
  for (const bad of [121, -1, 1.5]) assert.equal(payoutCommand.safeParse({action: "save", channel: "trendyol", account: "TY", revision: null, days: bad}).success, false);
  assert.equal(payoutCommand.safeParse({action: "save", channel: "manual", account: "TY", revision: null, days: 0}).success, false);
});

// ── #70 tekrar eden giderler ──
import { expenseKey, monthExpenses, plannedExpenses } from "../lib/commerce/insights";

const repeat = (id: string, month: string, amount: number, extra: Partial<BusinessExpense> = {}): BusinessExpense =>
  ({id, revision: "r", month, category: "rent", channel: null, account: null, sku: null, currency: "TRY", amount, note: "Depo kirası", recurring: true, ...extra});
const plan = (list: BusinessExpense[], month: string) => plannedExpenses(list, month).map(e => [e.source, e.amount]);

test("#70 tekrar eden kira: zincirleme yerine geçme, aynı ayda kayıt, durdurma, yıl sınırı", () => {
  const oct = repeat("oct", "2026-10", 400_000);
  assert.deepEqual(plan([oct], "2026-10"), [], "kaydın kendi ayında plan yok");
  assert.deepEqual(plan([oct], "2026-09"), [], "önceki aylarda plan yok");
  assert.deepEqual(plan([oct], "2026-11"), [["oct", 400_000]]);
  assert.deepEqual(plan([oct], "2026-12"), [["oct", 400_000]]);
  const p = plannedExpenses([oct], "2026-11")[0];
  assert.equal(p.id, "plan:oct:2026-11");
  assert.equal(p.month, "2026-11");
  assert.equal(p.planned, true);
  // Kasım'da elle girilen ₺4.500 (tekrar eden) Kasım planını kaldırır; Aralık ₺4.500 planlanır.
  const nov = repeat("nov", "2026-11", 450_000, {note: "  depo   KİRASI "});
  assert.equal(expenseKey(nov), expenseKey(oct), "açıklamada boşluk ve büyük/küçük harf yok sayılır");
  assert.deepEqual(plan([oct, nov], "2026-11"), []);
  assert.deepEqual(plan([oct, nov], "2026-12"), [["nov", 450_000]]);
  // Kasım kaydı tekrar etmiyorsa Aralık'ta plan yok (durdurma).
  assert.deepEqual(plan([oct, {...nov, recurring: false}], "2026-12"), []);
  assert.deepEqual(plan([{...oct, recurring: false}], "2026-11"), [], "işaretsiz kayıt tekrar etmez");
  // Yıl sınırı.
  assert.deepEqual(plan([repeat("dec", "2026-12", 400_000)], "2027-01"), [["dec", 400_000]]);
  const months = monthExpenses([oct, nov, repeat("ads", "2026-12", 1, {category: "ads", note: ""})], "2026-12");
  assert.deepEqual(months.map(e => e.id), ["ads", "plan:nov:2026-12"], "ayın gerçek ve planlı giderleri");
});

test("#70 anahtar: farklı açıklama, SKU, mağaza ve para birimi ayrı tekrar eder; aynı ayda birden çok kayıt", () => {
  const list = [
    repeat("depo", "2026-10", 400_000),
    repeat("ofis", "2026-10", 150_000, {note: "Ofis kirası"}),
    repeat("ad1", "2026-10", 50_000, {category: "ads", channel: "trendyol", account: "4101", sku: "EV-405", note: ""}),
    repeat("ad2", "2026-10", 30_000, {category: "ads", channel: "trendyol", account: "4101", sku: "TS-310", note: ""}),
    repeat("usd", "2026-10", 2_000, {currency: "USD"}),
    repeat("pk1", "2026-10", 10_000, {category: "packaging", note: ""}), repeat("pk2", "2026-10", 5_000, {category: "packaging", note: ""}),
  ];
  // Ofis kirası Kasım'da girildi: yalnız onun planı kalkar.
  const nov = repeat("ofis-nov", "2026-11", 160_000, {note: "Ofis kirası", recurring: false});
  assert.deepEqual(plannedExpenses([...list, nov], "2026-11").map(e => e.source),
    ["depo", "usd", "pk1", "pk2", "ad1", "ad2"], "kategori sırası (kira, paketleme, reklam), sonra açıklama");
  assert.deepEqual(plan([...list, nov], "2026-12").map(([id]) => id).includes("ofis"), false, "işaretsiz Kasım kaydı Ofis kirasını durdurur");
});

test("#70 işletme ayı ve nakit: planlı gider net kâra ve ayın ilk haftasına girer; para birimleri ayrı", () => {
  const list = [repeat("oct", "2026-10", 400_000), repeat("usd", "2026-10", 2_000, {currency: "USD"})];
  const nov = businessMonth({rows: [], expenses: list, month: "2026-11", currency: "TRY"});
  assert.equal(nov.expenses, 400_000);
  assert.equal(nov.planned, 400_000);
  assert.deepEqual(nov.categories, [{category: "rent", amount: 400_000, count: 1}]);
  assert.equal(nov.net, -400_000, "satır yokken ürün kârı 0; planlı kira düşülür");
  const usd = businessMonth({rows: [], expenses: list, month: "2026-11", currency: "USD"});
  assert.equal(usd.planned, 2_000);
  const oct = businessMonth({rows: [], expenses: list, month: "2026-10", currency: "TRY"});
  assert.equal(oct.planned, 0, "kaynak ayında plan yok");
  // 25 Kasım'dan 8 hafta: Aralık ve Ocak kirası planlı olarak ayın ilk gününün haftasında; Kasım kirası geçmiş.
  const now = Date.parse("2026-11-25T15:00:00+03:00");
  const f = cashForecast({rows: [], terms: [], expenses: list, stores: [], currency: "TRY", now});
  const items = f.weeks.flatMap(w => w.items.map(x => [istanbulMonth(w.start), x.month, x.amount, x.planned]));
  assert.deepEqual(items, [["2026-11", "2026-12", 400_000, 400_000], ["2026-12", "2027-01", 400_000, 400_000]]);
  assert.equal(f.pastExpenses, 400_000, "Kasım'ın planlı kirası ay başında gerçekleşmiş sayılır");
  assert.equal(f.expenses, 800_000);
  // Aralık kirası elle girildiyse (₺4.200) plan yerine gerçek tutar; Ocak ₺4.200 planlı.
  const g = cashForecast({rows: [], terms: [], expenses: [...list, repeat("dec", "2026-12", 420_000)], stores: [], currency: "TRY", now});
  assert.deepEqual(g.weeks.flatMap(w => w.items.map(x => [x.month, x.amount, x.planned])), [["2026-12", 420_000, 0], ["2027-01", 420_000, 420_000]]);
});

function istanbulMonth(time: number) { return new Date(time + 3 * 3_600_000).toISOString().slice(0, 7); }

// ── #71 sipariş önerisi ──
import { coverageStates, reorderSafetyDays } from "../lib/commerce/insights";

test("#71 sipariş önerisi: hedef, öneri, Hemen ve en geç tarih; tedarik fiyatı / alış maliyeti / maliyet yok", () => {
  assert.equal(reorderSafetyDays, 7);
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}, {channel: "hepsiburada" as const, label: "HB Mağaza"}];
  const windows: CoverageWindow[] = stores.map(s => ({channel: s.channel, account: accounts[s.channel], syncedAt: now - 3_600_000,
    from: Date.parse("2026-10-01T00:00:00+03:00"), partial: false}));
  // EV-207: 30 günde Trendyol 40 + Hepsiburada 20 = 60 adet → 2/gün (aynı SKU, farklı kanal ve adetler).
  const sales = [pkg("trendyol", "2026-11-10", line("EV-207", 25, 1)), pkg("trendyol", "2026-11-20", line("EV-207", 15, 1)),
    pkg("hepsiburada", "2026-12-01", line("EV-207", 20, 1)), pkg("trendyol", "2026-11-15", line("MT-1", 1, 1))];
  const rows = salesLineReport({shipments: sales, products: [], entries: [], commission: () => undefined}).rows;
  const card = {id: "1", sku: "EV-207", name: "Kupa", quantity: 20, unitCost: 22_000, leadDays: 10, replacementCost: 32_000};
  const run = (patch: {quantity?: number; unitCost?: number | null; leadDays?: number | null; replacementCost?: number | null}) =>
    stockCoverage({rows, cards: [{...card, ...patch}], stores, windows, now});
  const today = Date.parse("2026-12-05T00:00:00+03:00");
  // Stok 20, tedarik 10: hedef ⌈2 × 17⌉ = 34 → 14 adet; kalan 10 gün ≤ 10 → Hemen; ₺320 × 14 = ₺4.480.
  const a = run({});
  assert.deepEqual(a.items[0].reorder, {quantity: 14, by: null, cost: BigInt(448_000), basis: "replacement"});
  assert.deepEqual(a.reorder, {count: 1, cost: BigInt(448_000), missingCost: 0, missingLead: 0, unknownRate: 0});
  // Stok 40 → kalan 20 gün; 34 − 40 < 0 → öneri yok. Stok 34 → öneri 0 → yok; stok 33 → 1 adet, en geç bugün + ⌊16,5⌋ − 10 = 6 gün.
  assert.equal(run({quantity: 40}).items[0].reorder, null);
  assert.equal(run({quantity: 34}).items[0].reorder, null, "hedef stokla eşit");
  assert.deepEqual(run({quantity: 33}).items[0].reorder, {quantity: 1, by: today + 6 * day, cost: BigInt(32_000), basis: "replacement"});
  // Kalan gün tedarikten bir gün fazla: stok 22 → kalan 11 > 10 → en geç yarın.
  assert.equal(run({quantity: 22}).items[0].reorder!.by, today + day);
  // Tükenmiş ürün (satışı var): hedefin tamamı, Hemen.
  assert.deepEqual(run({quantity: 0}).items[0].reorder, {quantity: 34, by: null, cost: BigInt(34 * 32_000), basis: "replacement"});
  // Tedarik fiyatı yok → alış maliyetiyle; ikisi de yok → tutar yok.
  assert.deepEqual(run({replacementCost: null}).items[0].reorder, {quantity: 14, by: null, cost: BigInt(14 * 22_000), basis: "purchase"});
  const none = run({replacementCost: null, unitCost: null});
  assert.deepEqual(none.items[0].reorder, {quantity: 14, by: null, cost: null, basis: null});
  assert.deepEqual(none.reorder, {count: 1, cost: BigInt(0), missingCost: 1, missingLead: 0, unknownRate: 0});
  // Kesirli hız: tedarik 4 gün → ⌈2 × 11⌉ = 22; 1 adetlik MT-1 (1/30 gün) 30 gün tedarikle ⌈37/30⌉ = 2 − stok 1 = 1 adet.
  assert.equal(run({leadDays: 4}).items[0].reorder!.quantity, 2);
  const slow = stockCoverage({rows, cards: [{id: "2", sku: "MT-1", name: "Tahta", quantity: 1, unitCost: 100, leadDays: 30}], stores, windows, now});
  assert.deepEqual(slow.items[0].reorder, {quantity: 1, by: null, cost: BigInt(100), basis: "purchase"});
  // Tedarik süresi girilmemiş satan ürün sayılır; atıl ve hızı bilinmeyen ürüne öneri yok.
  const noLead = run({leadDays: null});
  assert.equal(noLead.items[0].reorder, null);
  assert.equal(noLead.reorder.missingLead, 1);
  const idle = stockCoverage({rows, cards: [{id: "3", sku: "YOK-1", name: "Atıl", quantity: 5, unitCost: 100, leadDays: 10}], stores, windows, now});
  assert.equal(idle.items[0].state, "idle");
  assert.equal(idle.items[0].reorder, null);
  assert.equal(idle.reorder.missingLead, 0);
  const short = stockCoverage({rows, cards: [card], stores, windows: windows.map(w => ({...w, from: now - 3 * day})), now});
  assert.equal(short.items[0].state, "unknown");
  assert.equal(short.items[0].reorder, null, "pencere 7 günden kısa: hız bilinmiyor");
});

test("#84 Sipariş zamanı: 14 günden fazla yeten ama önerisi olan ürün 'Yeterli' değildir; Az/Kritik ve önerisiz ürün değişmez", () => {
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}];
  const windows: CoverageWindow[] = [{channel: "trendyol", account: accounts.trendyol, syncedAt: now - 3_600_000, from: Date.parse("2026-10-01T00:00:00+03:00"), partial: false}];
  // 30 günde 60 adet → 2/gün; tedarik 10 gün → hedef 34.
  const rows = salesLineReport({shipments: [pkg("trendyol", "2026-11-20", line("EV-207", 60, 1))], products: [], entries: [], commission: () => undefined}).rows;
  const run = (quantity: number, leadDays: number | null = 10) =>
    stockCoverage({rows, cards: [{id: "1", sku: "EV-207", name: "Kupa", quantity, unitCost: 100, leadDays}], stores, windows, now});
  const order = run(33); // 16,5 gün yeter ama hedef 34 → 1 adet öneri
  assert.deepEqual([order.items[0].state, order.counts.order, order.counts.ok, order.reorder.count], ["order", 1, 0, 1]);
  assert.equal(coverageStates.order, "Sipariş zamanı");
  assert.equal(run(40).items[0].state, "ok", "önerisi olmayan ürün Yeterli");
  assert.equal(run(33, null).items[0].state, "ok", "tedarik süresi yoksa öneri yok, durum Yeterli");
  // #84 inceleme 7579081169: önerisi olan Az ürün de Sipariş zamanı; aciliyet `level` ile korunur.
  const low = run(20);
  assert.deepEqual([low.items[0].state, low.items[0].level, low.counts.order, low.counts.low, low.reorder.count], ["order", "low", 1, 1, 1]);
  assert.equal(run(40).items[0].level, "ok");
});

test("#84 inceleme 7579081169: Kritik öneri Sipariş zamanı sayılır, aciliyet korunur; Sipariş ver = Sipariş zamanı", () => {
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}, {channel: "hepsiburada" as const, label: "HB Mağaza"}];
  const windows: CoverageWindow[] = stores.map(s => ({channel: s.channel, account: accounts[s.channel], syncedAt: now - 3_600_000,
    from: Date.parse("2026-10-01T00:00:00+03:00"), partial: false}));
  // Yorumdaki örnek: 30 günde 60 adet (aynı SKU, iki kanal: 45 + 15), stok 10, tedarik 10 gün → 5 gün yeter: Kritik, öneri 24.
  const rows = salesLineReport({shipments: [pkg("trendyol", "2026-11-12", line("KR-1", 45, 1)), pkg("hepsiburada", "2026-12-02", line("KR-1", 15, 1)),
    pkg("trendyol", "2026-11-18", line("YT-1", 30, 1)), pkg("trendyol", "2026-11-18", line("TK-1", 30, 1))], products: [], entries: [], commission: () => undefined}).rows;
  const cards = [
    {id: "1", sku: "KR-1", name: "Kritik", quantity: 10, unitCost: 100, leadDays: 10},
    {id: "2", sku: "YT-1", name: "Yeterli öneri", quantity: 30, unitCost: 100, leadDays: 30}, // 30 gün yeter; hedef 37 → 7 adet
    {id: "3", sku: "TK-1", name: "Tükendi", quantity: 0, unitCost: 100, leadDays: 5},          // tükendi; hedef 12
    {id: "4", sku: "KR-2", name: "Önerisiz kritik", quantity: 0, unitCost: 100, leadDays: null}, // satış yok, tükendi; öneri yok
  ];
  const c = stockCoverage({rows, cards, stores, windows, now});
  const by = (sku: string) => c.items.find(i => i.sku === sku)!;
  assert.deepEqual([by("KR-1").state, by("KR-1").level, by("KR-1").reorder!.quantity, by("KR-1").reorder!.by], ["order", "critical", 24, null]);
  assert.deepEqual([by("YT-1").state, by("YT-1").level], ["order", "ok"]);
  assert.deepEqual([by("TK-1").state, by("TK-1").level], ["order", "out"]);
  assert.deepEqual([by("KR-2").state, by("KR-2").level, by("KR-2").reorder], ["out", "out", null]);
  // Ortak kural: "Sipariş ver" süzgeci (reorder !== null) = Sipariş zamanı durumu.
  const ordered = c.items.filter(i => i.reorder !== null).map(i => i.sku).sort();
  assert.deepEqual(c.items.filter(i => i.state === "order").map(i => i.sku).sort(), ordered);
  assert.equal(c.reorder.count, 3);
  assert.equal(c.counts.order, c.reorder.count);
  // Aciliyet sayıları korunur: Tükenmek üzere = Tükendi + Kritik = 3 (TK-1, KR-2, KR-1).
  assert.deepEqual([c.counts.out, c.counts.critical, c.counts.ok], [2, 1, 0]);
  // Sıra aciliyete göre: tükenenler, Kritik, sonra önerisi olan Yeterli.
  // Sıra (#86): önce Sipariş zamanı grubu kaç gün yeter artan (TK-1 0, KR-1 5, YT-1 30 gün), sonra önerisiz tükenen.
  assert.deepEqual(c.items.map(i => i.sku), ["TK-1", "KR-1", "YT-1", "KR-2"]);
  assert.deepEqual(coverageFilterCounts(c.items), {reorder: 3, declining: 3, idle: 0, all: 4});
});

test("#71 tedarik süresi komutu: 1–180 gün tam sayı veya temizleme", () => {
  const base = {action: "set-lead-time", id: crypto.randomUUID(), revision: crypto.randomUUID()};
  for (const leadDays of [1, 180, null]) assert.equal(directCommand.safeParse({...base, leadDays}).success, true, String(leadDays));
  for (const leadDays of [0, 181, 2.5, "10", undefined]) assert.equal(directCommand.safeParse({...base, leadDays}).success, false, String(leadDays));
  assert.equal(directCommand.safeParse({...base, leadDays: 10, extra: 1}).success, false, "fazla alan");
});

import { minorText } from "../lib/commerce/inventory";
import { todoLimit, todoRules, type CashForecast, type ReturnAnalysis, type StockCoverage } from "../lib/commerce/insights";

test("#72 bugün yapılacaklar: öncelik sırası, en çok üç madde, sıfır ve okunamayan kaynak yok", () => {
  // Kurallar yalnız görünümlerin sonuç alanlarını okur; fikstür bu alanlarla sınırlıdır.
  const cash = (cumulative: number[], currency = "TRY") =>
    ({currency, weeks: cumulative.map((c, i) => ({start: i * 7 * day, cumulative: c}))}) as unknown as CashForecast;
  const coverage = (reorder: number, idle: number) => ({
    reorder: {count: reorder, cost: BigInt(reorder * 10_000), missingCost: reorder ? 1 : 0, missingLead: 2},
    counts: {idle}, idle: {amount: BigInt(idle * 5_000), missingCost: 0},
  }) as unknown as StockCoverage;
  const returns = (high: number, currency = "TRY") =>
    ({currency, skus: [...Array.from({length: high}, () => ({high: true})), {high: false}]}) as unknown as ReturnAnalysis;

  const all = todoRules({cash: cash([500, -1, -300, 200]), coverage: coverage(2, 4), returns: returns(1)});
  assert.equal(todoLimit, 3);
  assert.deepEqual(all.map(r => r.kind), ["cash", "reorder", "returns"], "atıl stok dördüncü: sınırın dışında");
  assert.deepEqual(all[0], {kind: "cash", amount: -300, week: 14 * day, currency: "TRY"}, "en düşük kümülatif hafta");
  assert.deepEqual(all[1], {kind: "reorder", count: 2, amount: BigInt(20_000), missingCost: 1});
  assert.deepEqual(all[2], {kind: "returns", count: 1, currency: "TRY"});

  // Kümülatif tam sıfır eksiye düşmek değildir; −1 kuruş maddedir.
  assert.deepEqual(todoRules({cash: cash([100, 0]), coverage: null, returns: null}), []);
  assert.equal(todoRules({cash: cash([100, -1, 50]), coverage: null, returns: null})[0].kind, "cash");
  // Sayısı sıfır olan madde yok; boş tahmin madde üretmez.
  assert.deepEqual(todoRules({cash: cash([]), coverage: coverage(0, 0), returns: returns(0)}), []);
  // Okunamayan kaynak (null) atlanır; kalanlar sırasını korur.
  assert.deepEqual(todoRules({cash: null, coverage: coverage(0, 3), returns: returns(2, "USD")}),
    [{kind: "returns", count: 2, currency: "USD"}, {kind: "idle", count: 3, amount: BigInt(15_000), missingCost: 0}]);
});

test("#58 inceleme 7579081453: 60 gün vadeli mağazada yalnız 14 günlük aktarım → kapsamsız haftalar eksik işaretli, kesin sıfır değil", () => {
  const today = Date.parse("2026-12-05T15:00:00+03:00");
  const stores = [{channel: "trendyol" as const, account: accounts.trendyol}, {channel: "hepsiburada" as const, account: accounts.hepsiburada}];
  const terms: PayoutTerm[] = [{channel: "trendyol", account: accounts.trendyol, days: 60, revision: "r", updatedAt: 0},
    {channel: "hepsiburada", account: accounts.hepsiburada, days: 7, revision: "r", updatedAt: 0}];
  const synced = today - 3_600_000;
  const recent = (channel: "trendyol" | "hepsiburada"): CoverageWindow => ({channel, account: accounts[channel], syncedAt: synced, from: synced - 13 * day, partial: false});
  const f = cashForecast({rows: [], terms, expenses: [], stores, currency: "TRY", now: today, windows: [recent("trendyol"), recent("hepsiburada")]});
  // Trendyol: 8 haftanın ödemesi 60 gün önceki siparişlerden gelir; son 14 gün dışında kalan sipariş günleri okunamadı.
  const ty = f.weeks.filter(w => w.missing.some(m => m.channel === "trendyol"));
  assert.ok(ty.length >= 6, "en az 6 hafta eksik: " + ty.length);
  assert.equal(f.weeks[0].collections, 0);
  assert.ok(f.weeks[0].missing.find(m => m.channel === "trendyol")!.days > 0);
  // Hepsiburada 7 gün vade: ödemesi bu ve gelecek haftaya düşen siparişler son 14 günde, kapsam tam.
  assert.equal(f.weeks.some(w => w.missing.some(m => m.channel === "hepsiburada")), false);
  assert.equal(f.incomplete, ty.length);
  // Geçmişi 90 gün olan mağazada eksik hafta yok; pencere verilmezse denetim yapılmaz.
  const long: CoverageWindow = {...recent("trendyol"), from: synced - 89 * day};
  assert.equal(cashForecast({rows: [], terms, expenses: [], stores, currency: "TRY", now: today, windows: [long, recent("hepsiburada")]}).incomplete, 0);
  assert.equal(cashForecast({rows: [], terms, expenses: [], stores, currency: "TRY", now: today}).incomplete, 0);
  // Kısmi aktarım kapsamı da eksik sayılır.
  const partialHb = cashForecast({rows: [], terms, expenses: [], stores, currency: "TRY", now: today, windows: [long, {...recent("hepsiburada"), partial: true}]});
  assert.ok(partialHb.weeks.some(w => w.missing.some(m => m.channel === "hepsiburada" && m.limited)));
});

test("#70 inceleme 7579083574: gerçekleşme kimliği kaynak ve aydan türetilir", async () => {
  const a = await realizedExpenseId("kira-1", "2026-08");
  assert.equal(a, await realizedExpenseId("kira-1", "2026-08"), "iki sekme aynı kimliği üretir");
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(expenseCommand.safeParse({action: "save", id: a, revision: null, entry: {month: "2026-08", category: "rent", channel: null, account: null, sku: null,
    currency: "TRY", amount: 100, note: "", recurring: true}}).success, "komut şeması kimliği kabul eder");
  assert.notEqual(a, await realizedExpenseId("kira-1", "2026-09"), "başka ay ayrı kayıt");
  assert.notEqual(a, await realizedExpenseId("kira-2", "2026-08"), "başka kaynak ayrı kayıt");
});

test("#71 inceleme 7579082038: net adedi belirsiz karma satışa öneri yok; büyük tutar kuruş hassasiyetinde", () => {
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}, {channel: "hepsiburada" as const, label: "HB Mağaza"}];
  const windows: CoverageWindow[] = stores.map(s => ({channel: s.channel, account: accounts[s.channel], syncedAt: now - 3_600_000,
    from: Date.parse("2026-10-01T00:00:00+03:00"), partial: false}));
  const known = [pkg("trendyol", "2026-11-10", line("EV-207", 40, 1)), pkg("hepsiburada", "2026-12-01", line("EV-207", 20, 1))];
  const card = {id: "1", sku: "EV-207", name: "Kupa", quantity: 10, unitCost: 22_000, leadDays: 10, replacementCost: 32_000};
  const report = (shipments: Shipment[]) => salesLineReport({shipments, products: [], entries: [], commission: () => undefined}).rows;
  // Yalnız bilinen 60 adet: 30 günde 2/gün, stok 10, tedarik 10 → hedef 34, öneri 24.
  const clean = stockCoverage({rows: report(known), cards: [card], stores, windows, now});
  assert.equal(clean.items[0].reorder!.quantity, 24);
  // Aynı SKU'ya net adedi belirsiz bir satır eklenince (farklı kanal) kesin öneri yok; ayrıca sayılır.
  const rows = report(known).concat({...report([pkg("trendyol", "2026-11-25", line("EV-207", 3, 1))])[0], units: null});
  const mixed = stockCoverage({rows, cards: [card], stores, windows, now});
  assert.ok(mixed.items[0].unknown > 0, "belirsiz satır sayıldı");
  assert.equal(mixed.items[0].reorder, null);
  assert.deepEqual(mixed.reorder, {count: 0, cost: BigInt(0), missingCost: 0, missingLead: 0, unknownRate: 1});
  // Büyük tutar: adet × fiyat ve toplam güvenli tamsayı sınırını aşar, kuruşu kaybolmaz.
  const big = Number.MAX_SAFE_INTEGER - 2, cards = [{...card, replacementCost: big}, {...card, id: "2", sku: "MT-1", replacementCost: big}];
  const many = stockCoverage({rows: report([...known, pkg("hepsiburada", "2026-11-20", line("MT-1", 60, 1))]), cards, stores, windows, now});
  assert.equal(many.items.find(i => i.sku === "EV-207")!.reorder!.cost, BigInt(24) * BigInt(big));
  assert.equal(many.reorder.cost, BigInt(48) * BigInt(big));
  assert.equal(many.reorder.cost.toString(), "432345564227567472");
});

test("#72 inceleme 7579083286: atıl stok uyarısı stok ekranıyla aynı kesin kuruşu ve metni gösterir", () => {
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}, {channel: "hepsiburada" as const, label: "HB Mağaza"}];
  const windows: CoverageWindow[] = stores.map(s => ({channel: s.channel, account: accounts[s.channel], syncedAt: now - 3_600_000,
    from: Date.parse("2026-10-01T00:00:00+03:00"), partial: false}));
  // 999.999.999 adet × 999.999.999 kuruş: Number'a çevrilince son kuruş kaybolur.
  const coverage = stockCoverage({rows: [], cards: [{id: "1", sku: "ATIL-1", name: "Atıl", quantity: 999_999_999, unitCost: 999_999_999}], stores, windows, now});
  assert.equal(coverage.items[0].state, "idle");
  assert.equal(coverage.idle.amount, BigInt("999999998000000001"));
  assert.notEqual(BigInt(Number(coverage.idle.amount)), coverage.idle.amount, "Number dönüşümü kuruş kaybettirirdi");
  const [rule] = todoRules({cash: null, coverage, returns: null});
  assert.equal(rule.kind, "idle");
  if (rule.kind !== "idle") return;
  assert.equal(rule.amount, coverage.idle.amount, "uyarı tutarı stok ekranındaki bigint");
  // Kokpit notu ve Stok yeterliliği özeti aynı biçimleyiciyi (`minorText`) kullanır: aynı metin.
  assert.equal(minorText(rule.amount), minorText(coverage.idle.amount));
  assert.match(minorText(rule.amount), /9\.999\.999\.980\.000\.000,01/);
});

import { setupChecklist } from "../lib/commerce/insights";

test("#73/#85 panel kurulumu: dört kalıcı adım, yüzde tamamlanan / hesaplanabilen, sıradaki adım, bekleyen ve okunamayan adım yüzde dışında", () => {
  const stores = [{channel: "trendyol" as const, label: "Ana mağaza"}, {channel: "hepsiburada" as const, label: "Ana mağaza"}];
  const expense = (month: string, recurring: boolean): BusinessExpense => ({id: crypto.randomUUID(), revision: crypto.randomUUID(), month, category: "rent",
    channel: null, account: null, sku: null, currency: "TRY", amount: 4_000_00, note: "Kira", recurring});
  const full = {stores, terms: stores.map(s => ({channel: s.channel, account: s.label})), expenses: [expense("2026-12", false)],
    cards: [{quantity: 5, units: 4, replacementCost: 32_000, leadDays: 14}], month: "2026-12"};
  const ok = setupChecklist(full);
  // #85: alış/kargo/komisyon satır eksikleri kurulumda değil, kokpitin "Eksik giderler" kartında.
  assert.deepEqual(ok.steps.map(s => s.id), ["store", "terms", "expenses", "supply"]);
  assert.deepEqual([ok.done, ok.counted, ok.percent, ok.complete, ok.next], [4, 4, 100, true, null]);

  // Bağlı mağaza yok: yalnız 1. adım eksik, diğerleri bekler; yüzde 0 / 1; sıradaki "Mağaza".
  const none = setupChecklist({...full, stores: []});
  assert.deepEqual(none.steps.map(s => s.state), ["missing", "waiting", "waiting", "waiting"]);
  assert.deepEqual([none.done, none.counted, none.percent, none.complete, none.next?.id], [0, 1, 0, false, "store"]);

  // Vadesi eksik mağaza sayısı; aynı kanalın başka hesabı vade saymaz.
  const terms = setupChecklist({...full, terms: [{channel: "trendyol", account: "İkinci mağaza"}]});
  assert.deepEqual(terms.steps[1], {id: "terms", state: "missing", count: 2});
  assert.deepEqual([terms.done, terms.counted, terms.percent, terms.next?.id], [3, 4, 75, "terms"]);

  // Sıradaki adım listedeki ilk eksik adımdır.
  const two = setupChecklist({...full, terms: [], expenses: []});
  assert.deepEqual([two.next?.id, two.percent], ["terms", 50]);

  // Planlı gider (geçen ayın tekrar eden kirası) bu ayın işletme adımını tamamlar; tekrar etmeyen geçen ay gideri tamamlamaz.
  assert.equal(setupChecklist({...full, expenses: [expense("2026-11", true)]}).steps[2].state, "done");
  assert.deepEqual(setupChecklist({...full, expenses: [expense("2026-11", false)]}).steps[2], {id: "expenses", state: "missing", count: 1});
  assert.equal(setupChecklist({...full, month: "2027-01", expenses: [expense("2026-12", true)]}).steps[2].state, "done", "yıl sınırı");

  // Stoksuz kart tedarik adımına sayılmaz; stoklu kartta fiyat veya süre eksikse sayılır. #84: satışı olmayan (atıl) kart
  // sayılmaz; stok yeterliliği okunamadıysa adım "unknown".
  const supply = setupChecklist({...full, cards: [{quantity: 0, units: 3, replacementCost: null, leadDays: null}, {quantity: 2, units: 1, replacementCost: 100, leadDays: null},
    {quantity: 1, units: 5, leadDays: 7}, {quantity: 4, units: 2, replacementCost: 100, leadDays: 7}, {quantity: 9, units: 0, replacementCost: null, leadDays: null}]});
  assert.deepEqual(supply.steps[3], {id: "supply", state: "missing", count: 2});
  assert.equal(setupChecklist({...full, cards: [{quantity: 0, units: 0, replacementCost: null, leadDays: null}]}).steps[3].state, "done");
  assert.equal(setupChecklist({...full, cards: [{quantity: 6, units: 0, replacementCost: null, leadDays: null}]}).steps[3].state, "done", "atıl ürün sayılmaz");
  assert.equal(setupChecklist({...full, cards: null}).steps[3].state, "unknown");

  // Okunamayan kaynak: adım "unknown", yüzdeye katılmaz ve sıradaki olmaz; kalanlar tamamsa %100 olur ama kurulum tamam sayılmaz.
  const unknown = setupChecklist({...full, terms: null, expenses: null});
  assert.deepEqual(unknown.steps.map(s => s.state), ["done", "unknown", "unknown", "done"]);
  assert.deepEqual([unknown.done, unknown.counted, unknown.percent, unknown.complete, unknown.next], [2, 2, 100, false, null]);
});

import { completeness } from "../lib/commerce/insights";

test("#74 veri tamlığı: aşağı yuvarlama, %100 yalnız eksik yokken, satır yoksa rozet yok", () => {
  assert.deepEqual(completeness(999, 1000), {percent: 99, missing: 1});
  assert.deepEqual(completeness(996, 1000), {percent: 99, missing: 4}, "%99,6 → %99");
  assert.deepEqual(completeness(1000, 1000), {percent: 100, missing: 0});
  assert.deepEqual(completeness(0, 5), {percent: 0, missing: 5});
  assert.deepEqual(completeness(14, 15), {percent: 93, missing: 1});
  assert.equal(completeness(0, 0), null);
});

import { coverageFilterCounts, coverageMatches, defaultCoverageFilter, visibleCoverageFilters } from "../lib/commerce/insights";

test("#86 stok planı: acil iş önce sıralanır, süzgeç sayıları, varsayılan süzgeç ve 0 olan çip gizli", () => {
  const stores = [{channel: "trendyol" as const, label: "TY Mağaza"}];
  const windows: CoverageWindow[] = [{channel: "trendyol", account: accounts.trendyol, syncedAt: now - 3_600_000, from: Date.parse("2026-10-01T00:00:00+03:00"), partial: false}];
  // 30 günde her SKU 60 adet → 2/gün; tedarik 10 gün → hedef 34. Aynı SKU'nun iki kanaldaki satışı birlikte sayılır.
  const sold = ["A", "B", "C", "D", "E", "F"].flatMap(sku => [pkg("trendyol", "2026-11-20", line(sku, 40, 1)), pkg("hepsiburada", "2026-11-22", line(sku, 20, 1))]);
  const rows = salesLineReport({shipments: sold, products: [], entries: [], commission: () => undefined}).rows;
  const card = (sku: string, quantity: number, leadDays: number | null = null) => ({id: sku, sku, name: "Ürün " + sku, quantity, unitCost: 100, leadDays});
  const c = stockCoverage({rows, stores, windows, now, cards: [
    card("A", 100), card("Z", 5), card("B", 20), card("C", 10), card("D", 0), card("E", 33, 10), card("F", 26, 10)]});
  // Sipariş zamanı → Tükendi → Kritik → Az → Yeterli → Atıl; aynı grupta kaç gün yeter artan.
  // #84 inceleme 7579081169: önerisi olan Az ürün F de Sipariş zamanı; aciliyeti `level` "low" olarak korunur ve Azalıyor'da sayılır.
  assert.deepEqual(c.items.map(i => [i.sku, i.state, i.level]), [["F", "order", "low"], ["E", "order", "ok"], ["D", "out", "out"], ["C", "critical", "critical"],
    ["B", "low", "low"], ["A", "ok", "ok"], ["Z", "idle", "idle"]]);
  const counts = coverageFilterCounts(c.items);
  assert.deepEqual(counts, {reorder: 2, declining: 4, idle: 1, all: 7}, "Sipariş ver önerisi olan her ürün (Az durumdaki F dahil)");
  assert.equal(defaultCoverageFilter(counts), "reorder");
  assert.deepEqual(c.items.filter(i => coverageMatches(i, "reorder")).map(i => i.sku), ["F", "E"], "ilk satırlar sipariş zamanı gelen ürünler, kaç gün yeter artan");
  assert.deepEqual(c.items.filter(i => coverageMatches(i, "reorder")), c.items.filter(i => i.state === "order"), "Sipariş ver = Sipariş zamanı");
  const none = {reorder: 0, declining: 0, idle: 3, all: 3};
  assert.equal(defaultCoverageFilter(none), "all");
  assert.deepEqual(visibleCoverageFilters(none, "all"), ["idle", "all"]);
  assert.deepEqual(visibleCoverageFilters(none, "reorder"), ["reorder", "idle", "all"], "bağlantıyla açılan süzgeç 0 olsa da görünür");
});

import { supplyChange } from "../app/supply-dialog";

test("#86 tedarik bilgisi penceresi: fiyat ve süre birlikte doğrulanır, yalnız değişen alan gönderilir, boş alan siler", () => {
  const item = {id: "1", name: "Kupa", sku: "EV-207", unitCost: 22_000, replacementCost: 26_500, leadDays: 14};
  assert.deepEqual(supplyChange(item, "265,00", "14"), {change: {}});
  assert.deepEqual(supplyChange(item, "280,50", "21"), {change: {replacementCost: 28_050, leadDays: 21}});
  assert.deepEqual(supplyChange(item, "265,00", ""), {change: {leadDays: null}});
  assert.deepEqual(supplyChange({...item, replacementCost: null, leadDays: null}, "300", ""), {change: {replacementCost: 30_000}});
  assert.match((supplyChange(item, "265,00", "0") as {error: string}).error, /1 ile 180 gün/);
  assert.match((supplyChange(item, "265,00", "181") as {error: string}).error, /1 ile 180 gün/);
  assert.match((supplyChange(item, "abc", "10") as {error: string}).error, /320,00/);
});

import { groupCashWeeks, type CashWeek } from "../lib/commerce/insights";

test("#88 nakit: tahsilatı ve gideri olmayan art arda haftalar tek satır; tek boş hafta, baş, orta, son ve hiç boş yok", () => {
  const week = (i: number, collections: number, expenses = 0): CashWeek => ({start: i * 7 * day, end: (i + 1) * 7 * day, collections, expenses,
    net: collections - expenses, cumulative: 0, stores: [], items: [], missing: []});
  const shape = (rows: ReturnType<typeof groupCashWeeks>) => rows.map(r => r.kind === "week" ? r.index : "boş×" + r.weeks);
  assert.deepEqual(shape(groupCashWeeks([0, 1, 2, 3].map(i => week(i, 100)))), [0, 1, 2, 3], "hiç boş yok");
  assert.deepEqual(shape(groupCashWeeks([week(0, 0), week(1, 0), week(2, 100), week(3, 0, 50)])), ["boş×2", 2, 3], "baş");
  assert.deepEqual(shape(groupCashWeeks([week(0, 100), week(1, 0), week(2, 0), week(3, 0), week(4, 100)])), [0, "boş×3", 4], "orta");
  assert.deepEqual(shape(groupCashWeeks([week(0, 100), week(1, 0), week(2, 0)])), [0, "boş×2"], "son");
  assert.deepEqual(shape(groupCashWeeks([week(0, 100), week(1, 0), week(2, 100)])), [0, 1, 2], "tek boş hafta kendi satırında");
  const [empty] = groupCashWeeks([{...week(0, 0), cumulative: 5}, {...week(1, 0), cumulative: 5}]);
  assert.deepEqual(empty, {kind: "empty", start: 0, end: 14 * day, weeks: 2, cumulative: 5});
  // Geçmişi eksik hafta (#58 inceleme) "beklenen tahsilat yok" satırına katılmaz.
  const gap = {...week(1, 0), missing: [{key: "trendyol:4201", channel: "trendyol" as const, account: "4201", days: 3, limited: false}]};
  assert.deepEqual(shape(groupCashWeeks([week(0, 100), gap, week(2, 0), week(3, 0)])), [0, 1, "boş×2"]);
});

import { writeSupply, type SupplyBase, type SupplyCommand } from "../app/supply-dialog";

test("#86 inceleme 7579081739: tedarik penceresi açılış revizyonuyla yazar; dış güncelleme ezilmez, ikinci adım yeniden denenir", async () => {
  // Sunucu benzeri kart: her yazma revizyonu kontrol eder ve yeni revizyon verir; eski revizyon 409.
  const server = (initial: {revision: string; replacementCost: number | null; leadDays: number | null}) => {
    const card = {...initial}, sent: SupplyCommand[] = [];
    let n = 0, failLead = 0;
    const save = async (c: SupplyCommand) => {
      sent.push(c);
      if (c.revision !== card.revision) throw new Error("Kayıt başka bir oturumda değişti (409).");
      if (c.action === "set-lead-time" && failLead > 0) { failLead--; throw new Error("Bağlantı kesildi."); }
      if (c.action === "set-replacement") card.replacementCost = c.replacementCost; else card.leadDays = c.leadDays;
      card.revision = "r" + ++n;
      return card.revision;
    };
    return {card, sent, save, external: (patch: Partial<typeof card>) => { Object.assign(card, patch, {revision: "dis" + ++n}); },
      failLeadOnce: () => { failLead = 1; }};
  };
  const opening: SupplyBase = {revision: "r0", replacementCost: 26_500, leadDays: 14};

  // 1) Pencere açıkken başka oturum tedarik fiyatını değiştirir; eski form açılış revizyonuyla gider → 409, dış değer korunur.
  const a = server(opening);
  a.external({replacementCost: 30_000});
  const steps: SupplyBase[] = [];
  await assert.rejects(writeSupply("1", opening, {replacementCost: 28_050, leadDays: 21}, a.save, s => steps.push(s)), /409/);
  assert.deepEqual(a.sent.map(c => [c.action, c.revision]), [["set-replacement", "r0"]], "en yeni revizyon kullanılmadı");
  assert.deepEqual([a.card.replacementCost, a.card.leadDays], [30_000, 14], "eşzamanlı değişiklik ezilmedi");
  assert.equal(steps.length, 0);

  // 2) İlk adım başarılı, ikinci adım kesilir; yeniden denemede yalnız ikinci adım ilk yanıtın revizyonuyla gider.
  const b = server(opening);
  b.failLeadOnce();
  let base = opening;
  await assert.rejects(writeSupply("1", base, {replacementCost: 28_050, leadDays: 21}, b.save, s => { base = s; }),
    /Tedarik fiyatı kaydedildi; tedarik süresi kaydedilemedi/);
  assert.deepEqual(base, {revision: "r1", replacementCost: 28_050, leadDays: 14}, "ilk adımın sonucu forma işlendi");
  const retry = supplyChange(base, "280,50", "21");
  assert.ok("change" in retry);
  assert.deepEqual(retry.change, {leadDays: 21}, "yeniden denemede fiyat tekrar gönderilmez");
  const done = await writeSupply("1", base, retry.change, b.save, s => { base = s; });
  assert.deepEqual(b.sent.map(c => [c.action, c.revision]), [["set-replacement", "r0"], ["set-lead-time", "r1"], ["set-lead-time", "r1"]]);
  assert.deepEqual([b.card.replacementCost, b.card.leadDays, done.revision], [28_050, 21, "r2"]);

  // 3) İki adım arasında dış güncelleme: ikinci adım ilk yanıtın revizyonuyla gider ve 409 alır; dış süre korunur.
  const c = server(opening);
  const save = async (cmd: SupplyCommand) => { const r = await c.save(cmd); if (cmd.action === "set-replacement") c.external({leadDays: 30}); return r; };
  await assert.rejects(writeSupply("1", opening, {replacementCost: 28_050, leadDays: 21}, save, () => {}), /tedarik süresi kaydedilemedi.*409/);
  assert.deepEqual(c.sent.map(x => [x.action, x.revision]), [["set-replacement", "r0"], ["set-lead-time", "r1"]]);
  assert.equal(c.card.leadDays, 30);
});

import { keyReach } from "../lib/commerce/insights";

test("#74 inceleme 7580735314: Nakit rozeti ve Tamamla aynı satırlar; farklı vadeli iki mağaza", () => {
  const today = Date.parse("2026-12-05T15:00:00+03:00");
  const stores = [{channel: "trendyol" as const, account: accounts.trendyol}, {channel: "hepsiburada" as const, account: accounts.hepsiburada}];
  const terms: PayoutTerm[] = [{channel: "trendyol", account: accounts.trendyol, days: 5, revision: "r", updatedAt: 0},
    {channel: "hepsiburada", account: accounts.hepsiburada, days: 30, revision: "r", updatedAt: 0}];
  const report = (shipments: Shipment[]) => salesLineReport({shipments, products: [], entries: [], commission: () => undefined}).rows;
  // Satırları istenen eksiklerle kur: tam satır (alış maliyeti dahil hepsi bilinir), yalnız alış maliyeti eksik, komisyon eksik.
  const known = {cost: 1_000, commission: 1_000, shipping: 500};
  const make = (s: Shipment, missing: Partial<Record<"cost" | "commission" | "shipping", null>>) => {
    const r = report([s])[0], v = {...known, ...missing};
    return {...r, cost: v.cost, unitCost: v.cost, commission: v.commission, shipping: v.shipping,
      profit: v.cost === null || v.commission === null || v.shipping === null ? null : r.sales! - v.cost - v.commission - v.shipping};
  };
  // Trendyol 5 gün: 20 gün önceki sipariş yalnız alış maliyeti eksik → ödemesi geçti, geriye bakışta kalsa da tahsilat eksiği değil.
  const tyOld = make(pkg("trendyol", "2026-11-15", line("A", 1, 10_000)), {cost: null});
  // Trendyol 5 gün: dünkü siparişin komisyonu eksik → ödemesi bu hafta, tahsilatı hesaplanamaz.
  const tyNew = make(pkg("trendyol", "2026-12-04", line("B", 1, 10_000)), {commission: null});
  // Hepsiburada 30 gün: 20 gün önceki siparişin kargosu eksik → ödemesi pencerede, tahsilatı hesaplanamaz; tabloda yok (arşiv).
  const hbOld = make(pkg("hepsiburada", "2026-11-15", line("C", 1, 10_000)), {shipping: null});
  // Hepsiburada 30 gün: tam satır.
  const hbOk = make(pkg("hepsiburada", "2026-11-20", line("D", 1, 10_000)), {});
  const f = cashForecast({rows: [tyOld, tyNew, hbOld, hbOk], terms, expenses: [], stores, currency: "TRY", now: today});
  assert.equal(f.lookback, 30, "geriye bakış en uzun vadeye göre: Trendyol'un eski satırı da bu aralıkta");
  assert.deepEqual(new Set(f.unknown.keys), new Set([tyNew.key, hbOld.key]), "rozet kümesi: tahsilatı hesaplanamayanlar");
  assert.equal(f.unknown.lines, f.unknown.keys.length);
  assert.ok(!f.unknown.keys.includes(tyOld.key), "yalnız alış maliyeti eksik ve ödemesi geçmiş satır sayılmaz");
  // Satış satırları son 14 günü içerir: tyNew (eksik gider süzgecinde), tyOld yok, hbOld yok (arşiv).
  const table = new Set([tyNew.key, hbOk.key]), fixable = new Set([tyNew.key]);
  const reach = keyReach(f.unknown.keys, table, fixable);
  assert.deepEqual(reach, {keys: [tyNew.key], reachable: 1, older: 1});
  // Eski hesap (lineReach) geriye bakışın bütün kâr eksiklerini sayardı; yeni küme tyOld'u içermez.
  assert.equal(reach.keys.includes(tyOld.key), false);
});

import { writtenRevision } from "../app/supply-dialog";

test("#86 inceleme 7580735789: ikinci yazma ilk UPDATE'in ürettiği revizyonu kullanır; panel okumasından önce gelen dış değişiklik korunur", async () => {
  // Sunucu modeli (route.ts): UPDATE … RETURNING r1 → (başka oturum süreyi 15 güne çevirir, r2) → panel okunur → yanıt {panel, revision}.
  const card = {revision: "r0", replacementCost: 26_500 as number | null, leadDays: 14 as number | null};
  let n = 0, raceOnce = true;
  const sent: SupplyCommand[] = [];
  const route = async (c: SupplyCommand) => {
    sent.push(c);
    if (c.revision !== card.revision) return {status: 409, body: {error: "Ürün kaydı değişti veya bulunamadı."}};
    if (c.action === "set-replacement") card.replacementCost = c.replacementCost; else card.leadDays = c.leadDays;
    const written = card.revision = "r" + ++n;
    if (raceOnce) { raceOnce = false; card.leadDays = 15; card.revision = "r" + ++n; } // başka oturum, panel okumasından önce
    return {status: 200, body: {panel: {products: [{id: "1", ...card}]}, revision: written}};
  };
  const save = async (c: SupplyCommand) => {
    const res = await route(c);
    if (res.status !== 200) throw new Error((res.body as {error: string}).error + " (409)");
    return writtenRevision(res.body as {revision?: string});
  };
  const opening: SupplyBase = {revision: "r0", replacementCost: 26_500, leadDays: 14};
  let base = opening;
  await assert.rejects(writeSupply("1", opening, {replacementCost: 28_050, leadDays: 20}, save, s => { base = s; }), /tedarik süresi kaydedilemedi.*409/);
  assert.deepEqual(sent.map(c => [c.action, c.revision]), [["set-replacement", "r0"], ["set-lead-time", "r1"]], "ikinci yazma r1 ile (panelin r2'si değil)");
  assert.deepEqual([card.replacementCost, card.leadDays, card.revision], [28_050, 15, "r2"], "15 gün korunur, 20 yazılmaz");
  // Tekrar denemede fiyat yeniden yazılmaz; yalnız süre, ilk yazmanın revizyonuyla gider ve yine 409 alır.
  assert.deepEqual(base, {revision: "r1", replacementCost: 28_050, leadDays: 14});
  const retry = supplyChange(base, "280,50", "20");
  assert.ok("change" in retry);
  assert.deepEqual(retry.change, {leadDays: 20});
  await assert.rejects(writeSupply("1", base, retry.change, save, s => { base = s; }), /409/);
  assert.deepEqual(sent.slice(2).map(c => [c.action, c.revision]), [["set-lead-time", "r1"]]);
  assert.equal(card.leadDays, 15);
  // Revizyon alanı olmayan yanıt panelden tamamlanmaz.
  assert.throws(() => writtenRevision({}), /yeniden açın/);
});
