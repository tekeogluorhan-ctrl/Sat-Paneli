// Görünümler arası tutarlılık (#75). Aynı satır kümesi ve dönem için Dönemler (A özeti), Kanallar (kanal toplamları),
// İşletme (ürün satışı ve kârı) ve İadeler (genel toplam) aynı rakamı vermelidir. Bilinmeyen tutar 0 sayılmaz:
// karşılaştırma tutarla birlikte bilinen satır sayısını da içerir. Para birimleri ayrı karşılaştırılır.
import assert from "node:assert/strict";
import test from "node:test";
import { commissionKey, type CommissionResult } from "../lib/commerce/commission";
import { businessMonth, channelComparison, comparePeriods, monthPeriod, periodOf, presetPeriods, returnAnalysis, type Amount, type Period } from "../lib/commerce/insights";
import { istanbulDate, reportRows, type ReportEntry, type SalesLine, type Shipment } from "../lib/commerce/management";
import { day, type SalesChannel } from "../lib/commerce/model";
import { filterSalesLines, profitSummary, salesLineReport, type SalesLineRow } from "../lib/commerce/sales-lines";
import { createDemoBackend } from "../demo/demo-backend";

const now = Date.parse("2026-12-05T15:00:00+03:00");
const sum = (xs: Amount[]): Amount => xs.reduce((n, x) => ({amount: n.amount + x.amount, known: n.known + x.known}), {amount: 0, known: 0});

/** Dört görünümün aynı dönem ve para birimindeki ortak rakamlarını karşılaştırır; ay dönemi verilirse İşletme de katılır. */
function assertConsistent(rows: SalesLineRow[], period: Period, currency: string, label: string, month?: string) {
  const previous = {start: period.start - (period.end - period.start), end: period.start};
  const periods = comparePeriods(rows, period, previous, currency).a;
  const channels = channelComparison(rows, period, currency, now).totals;
  const returns = returnAnalysis(rows, period, currency).total;
  assert.deepEqual(sum(channels.map(s => s.sales)), periods.sales, label + ": net satış Dönemler = Kanallar");
  assert.deepEqual(sum(channels.map(s => s.profit)), periods.profit, label + ": kâr ve bilinen satır Dönemler = Kanallar");
  assert.deepEqual(sum(channels.map(s => s.units)), periods.units, label + ": net adet Dönemler = Kanallar");
  assert.equal(channels.reduce((n, s) => n + s.lines, 0), periods.lines, label + ": satır sayısı Dönemler = Kanallar");
  assert.equal(channels.reduce((n, s) => n + s.estimated, 0), periods.estimated, label + ": tahmini satır Dönemler = Kanallar");
  assert.equal(channels.reduce((n, s) => n + s.returns.returned, 0), returns.returned, label + ": iade adedi İadeler = Kanallar");
  assert.equal(channels.reduce((n, s) => n + s.returns.ordered, 0), returns.ordered, label + ": iade oranı paydası İadeler = Kanallar");
  assert.equal(channels.reduce((n, s) => n + s.returns.unknown, 0), returns.pending, label + ": sonucu bekleyen satır İadeler = Kanallar");
  assert.equal(returns.lines, periods.lines, label + ": İadeler ve Dönemler aynı satır kümesi");
  if (month) {
    const business = businessMonth({rows, expenses: [], month, currency}).summary;
    assert.deepEqual([business.sales, business.profit, business.lines], [periods.sales, periods.profit, periods.lines], label + ": İşletme ürün satışı ve kârı = Dönemler");
  }
  return {periods, channels, returns};
}

// ── Senaryo: Kasım 2026, aynı SKU'nun kanal ve adetleri, doğrudan satış, kısmi ve tam iade, eksik komisyon, USD, dönem sınırı ──
const accounts: Record<SalesChannel, string> = {trendyol: "TY Mağaza", hepsiburada: "HB Mağaza", shopify: "Shop", n11: "N11 Mağaza", manual: "Merkez depo"};
let seq = 0;
const line = (sku: string, ordered: number, units: number | null, sales: number | null, shippedValue = sales, extra: Partial<SalesLine> = {}): SalesLine =>
  ({id: "1", sku, name: "Ürün " + sku, variant: "v-" + sku, ordered, units, sales, shippedValue, ...extra});
const pkg = (channel: SalesChannel, at: string, l: SalesLine, extra: Partial<Shipment> = {}): Shipment =>
  ({id: "p" + ++seq, number: "S-" + seq, channel, account: accounts[channel], at: Date.parse(at.includes("T") ? at : at + "T12:00:00+03:00"),
    status: "delivered", currency: "TRY", raw: "", amount: null, title: "", sku: l.sku, lines: [l], ...extra});

const tyEv = pkg("trendyol", "2026-11-03", line("EV-207", 2, 2, 100_000));
const hbEv = pkg("hepsiburada", "2026-11-04", line("EV-207", 3, 3, 150_000));
const direct = pkg("manual", "2026-11-05", line("EV-207", 1, 1, 52_000, 52_000, {unitCost: 20_000}));
const partial = pkg("trendyol", "2026-11-06", line("TS-310", 3, 2, 60_000, 90_000));
const noCommission = pkg("trendyol", "2026-11-07", line("MT-132", 1, 1, 40_000));
const fullReturn = pkg("hepsiburada", "2026-11-08", line("TS-310", 1, 0, 0, 30_000), {status: "returned"});
const lastMinute = pkg("trendyol", "2026-11-30T23:59:00+03:00", line("EV-207", 1, 1, 50_000));
const nextMonth = pkg("trendyol", "2026-12-01T00:00:00+03:00", line("EV-207", 1, 1, 50_000));
const waiting = pkg("trendyol", "2026-11-09", line("EV-207", 1, 1, 50_000), {status: "pending"});
const cancelled = pkg("trendyol", "2026-11-10", line("EV-207", 1, 0, 0), {status: "cancelled"});
const usd = pkg("shopify", "2026-11-11", line("EV-207", 1, 1, 5_000), {currency: "USD"});
const usdReturn = pkg("shopify", "2026-11-12", line("TS-310", 2, 1, 2_500, 5_000), {currency: "USD"});
const shipments = [tyEv, hbEv, direct, partial, noCommission, fullReturn, lastMinute, nextMonth, waiting, cancelled, usd, usdReturn];
const entry = (s: Shipment, kind: ReportEntry["kind"], k: string, amount: number): ReportEntry =>
  ({channel: s.channel as ReportEntry["channel"], account: s.account, currency: s.currency, kind, key: k, effective: 0, amount, source: "test", revision: "r"});
const unitCost: Record<string, number> = {"EV-207": 20_000, "TS-310": 10_000, "MT-132": 15_000};
const entries = shipments.filter(s => s.channel !== "manual").flatMap(s => [entry(s, "cost", s.sku, s.currency === "USD" ? 1_000 : unitCost[s.sku]),
  entry(s, "freight", s.id, s.currency === "USD" ? 300 : 4_500)]);
// Komisyon: satış × %15 (USD %10); MT-132 satırının komisyonu yok.
const commission = (s: Shipment, l: SalesLine): CommissionResult | undefined => s === noCommission ? undefined
  : {key: commissionKey(s, l), amount: Math.round((l.sales ?? 0) * (s.currency === "USD" ? 0.10 : 0.15)), source: "verified", snapshot: ""} as CommissionResult;
const rows = salesLineReport({shipments, products: [], entries, commission}).rows;
const november = monthPeriod("2026-11");

test("#75 Kasım TRY: Dönemler = Kanallar = İşletme = İadeler; eksik komisyon sıfır sayılmaz, dönem sınırı", () => {
  const {periods, channels, returns} = assertConsistent(rows, november, "TRY", "Kasım TRY", "2026-11");
  // Bekleyen, iptal, USD ve 1 Aralık 00:00 satırı hariç 7 satır; 30 Kasım 23:59 satırı Kasım'dadır.
  // Net satış: 1.000 + 1.500 + 520 (doğrudan) + 600 (kısmi iade) + 400 (komisyonsuz) + 0 (tam iade) + 500 (23:59) = ₺4.520.
  assert.deepEqual([periods.lines, periods.sales], [7, {amount: 452_000, known: 7}]);
  // Kâr: 405 + 630 + 320 + 265 − 45 (iade kargosu) + 180 = ₺1.755; komisyonu olmayan MT-132 satırı 0 sayılmaz, kâra girmez.
  assert.deepEqual(periods.profit, {amount: 175_500, known: 6});
  assert.deepEqual(channels.map(s => [s.channel, s.sales.amount, s.profit.amount, s.profit.known, s.lines]),
    [["trendyol", 250_000, 85_000, 3, 4], ["hepsiburada", 150_000, 58_500, 2, 2], ["manual", 52_000, 32_000, 1, 1]]);
  // İade: kısmi (3'ten 1) + tam (1) = 2 adet, sipariş edilen 12 adette.
  assert.deepEqual([returns.returned, returns.full, returns.partial, returns.ordered], [2, 1, 1, 12]);
  // Aynı SKU'nun kanal ve adetleri: EV-207 Trendyol 3 (2 + 1), Hepsiburada 3, doğrudan satış 1.
  const ev = channelComparison(rows, november, "TRY", now).skus.find(s => s.sku === "EV-207")!;
  assert.deepEqual(ev.stores.map(s => [s.channel, s.units.amount, s.sales.amount]).sort(),
    [["hepsiburada", 3, 150_000], ["manual", 1, 52_000], ["trendyol", 3, 150_000]]);
  assert.deepEqual(sum(ev.stores.map(s => s.sales)), {amount: 352_000, known: 4});
});

/**
 * Kârlılık (#84) yolu: Yönetim raporu `reportRows` satırlarını süzer, her satırın kârını Satış satırlarının satır kuralından
 * alır (`commissionKey`) ve `profitSummary` ile toplar. Kokpit aynı satırları `filterSalesLines` ile seçer.
 */
function profitability(shipments: Shipment[], entries: ReportEntry[], lines: SalesLineRow[], period: Period, currency: string) {
  const byKey = new Map(lines.map(r => [r.key, r]));
  const visible = reportRows(shipments, [], entries).filter(r => r.shipment.at >= period.start && r.shipment.at < period.end && r.shipment.currency === currency);
  return profitSummary(visible.flatMap(r => byKey.get(commissionKey(r.shipment, r.line)) ?? []));
}

test("#84 Kârlılık = Genel bakış kokpiti = Dönemler: aynı Net kâr ve satır sayısı; tam iade kargo zararı dahil, döküm tam tutar", () => {
  for (const currency of ["TRY", "USD"]) {
    const report = profitability(shipments, entries, rows, november, currency);
    const cockpit = profitSummary(filterSalesLines(rows, {start: november.start, end: november.end, channel: "all", store: "all", currency, status: "all", query: ""}));
    const periods = comparePeriods(rows, november, {start: november.start - 30 * day, end: november.start}, currency).a;
    assert.deepEqual([report.net, report.computed, report.total, report.estimated], [cockpit.net, cockpit.computed, cockpit.total, cockpit.estimated], currency + ": Kârlılık = kokpit");
    assert.deepEqual([report.net, report.computed, report.total], [periods.profit.amount, periods.profit.known, periods.lines], currency + ": Kârlılık = Dönemler");
    const b = report.breakdown;
    assert.equal(b.sales - b.cost - b.shipping - b.commission, b.profit, currency + ": döküm Net kâra eşit");
  }
  const tr = profitability(shipments, entries, rows, november, "TRY");
  // Kasım TRY: ₺1.755 (tam iadenin −₺45 kargo zararı dahil); komisyonu eksik MT-132 kâra girmez: 6 / 7 satır.
  assert.deepEqual([tr.net, tr.computed, tr.total], [175_500, 6, 7]);
  const withoutReturn = profitability(shipments.filter(s => s !== fullReturn), entries, rows.filter(r => r.shipment !== fullReturn), november, "TRY");
  assert.equal(tr.net! - withoutReturn.net!, -4_500, "tam iade satırı kâra satıcı kargo zararıyla girer");
});

test("#75 dönem sınırı: 1 Aralık 00:00 satırı Aralık'ta, Kasım'ın son dakikası Kasım'da; Aralık ayı da tutarlı", () => {
  const december = monthPeriod("2026-12");
  const {periods} = assertConsistent(rows, december, "TRY", "Aralık TRY", "2026-12");
  assert.deepEqual([periods.lines, periods.sales, periods.profit], [1, {amount: 50_000, known: 1}, {amount: 18_000, known: 1}]);
  // 30 Kasım tek günlük dönem: yalnız 23:59 satırı.
  const last = assertConsistent(rows, periodOf("2026-11-30", "2026-11-30"), "TRY", "30 Kasım").periods;
  assert.deepEqual([last.lines, last.sales.amount], [1, 50_000]);
});

test("#75 USD ayrı: TRY toplamlarına girmez, kendi içinde tutarlı", () => {
  const {periods, channels, returns} = assertConsistent(rows, november, "USD", "Kasım USD", "2026-11");
  assert.deepEqual([periods.lines, periods.sales, periods.profit], [2, {amount: 7_500, known: 2}, {amount: 5_000 - 1_000 - 300 - 500 + 2_500 - 1_000 - 300 - 250, known: 2}]);
  assert.deepEqual(channels.map(s => s.channel), ["shopify"]);
  assert.deepEqual([returns.returned, returns.ordered], [1, 3]);
  assert.ok(!channelComparison(rows, november, "TRY", now).totals.some(s => s.channel === "shopify"));
});

test("#75 statik demo verisi: TRY ve USD, hazır dönemler ve aylar için görünümler aynı rakamı verir", async () => {
  const demoNow = Date.now();
  const backend = createDemoBackend(demoNow, () => demoNow);
  const panel = (await backend.client.direct.read()).body.panel!;
  const range = {start: demoNow - 90 * day, end: demoNow + day};
  const res = await backend.client.history({start: istanbulDate(range.start), end: istanbulDate(demoNow)});
  const byLine = new Map(res.body.commissions!.map(r => [r.key, r]));
  const demoRows = salesLineReport({shipments: [...res.body.orders!, ...panel.orders.filter(o => o.at >= range.start)], products: [], entries: res.body.entries!,
    commission: (s, l) => byLine.get(commissionKey(s, l))}).rows;
  let checked = 0;
  for (const currency of ["TRY", "USD"]) {
    for (const preset of ["last-30", "month-to-date", "last-month"] as const) {
      const {a} = presetPeriods(preset, demoNow);
      const month = preset === "last-30" ? undefined : istanbulDate(a.start).slice(0, 7);
      const {periods} = assertConsistent(demoRows, a, currency, "demo " + currency + " " + preset, month);
      if (periods.lines) checked++;
    }
  }
  assert.ok(checked >= 4, "örnek veride en az dört dönem-para birimi satırlı");
});
