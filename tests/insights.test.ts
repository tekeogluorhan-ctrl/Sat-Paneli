import assert from "node:assert/strict";
import { test } from "node:test";
import { commissionKey, type CommissionResult } from "../lib/commerce/commission";
import { addMonths, change, comparePeriods, periodCoverage, periodOf, periodSummary, periodText, presetPeriods,
  type CoverageWindow } from "../lib/commerce/insights";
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
