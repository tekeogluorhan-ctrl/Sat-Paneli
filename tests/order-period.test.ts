// #140 Siparişler dönemi: yıl (1 Ocak–31 Aralık), özel aralık (iki uç dahil), Türkiye saati sınırları, 29 Şubat, ters aralık,
// iki mağazada aynı numara ve para birimi; liste/sayaç/CSV aynı `periodOrders` kümesini kullanır.
import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarDate, orderYears, periodOrders, resolveOrderPeriod } from "../lib/commerce/order-period";
import { periodCoverage } from "../lib/commerce/insights";
import { dateFloor } from "../lib/commerce/management";

const now = Date.parse("2026-12-20T10:00:00+03:00");
const at = (iso: string) => Date.parse(iso + "+03:00");
const order = (id: string, iso: string, account = "A", currency = "TRY", number = id) => ({id, number, account, channel: "trendyol", at: at(iso), currency});

test("yıl 2026: 1 Ocak 00:00 – 31 Aralık 23:59 Türkiye saati, geçmişten okunur", () => {
  const r = resolveOrderPeriod({kind: "year", year: 2026}, now);
  assert.deepEqual(r.history, {start: "2026-01-01", end: "2026-12-31"});
  assert.equal(r.period!.start, dateFloor("2026-01-01"));
  assert.equal(r.period!.end, dateFloor("2027-01-01"));
  const rows = periodOrders([order("a", "2025-12-31T23:59:59"), order("b", "2026-01-01T00:00:00"), order("c", "2026-12-31T23:59:59"),
    order("d", "2027-01-01T00:00:00")], r.period!, "TRY");
  assert.deepEqual(rows.map(o => o.id), ["c", "b"], "iki sınır dahil, dışı hariç; yeniden eskiye");
  assert.equal(r.label, "2026");
});

test("1–31 Mart 2026 + Trendyol: iki uç dahil; iki mağazada aynı numara ayrı kayıt; para birimi ayrı", () => {
  const r = resolveOrderPeriod({kind: "range", start: "2026-03-01", end: "2026-03-31"}, now);
  assert.equal(r.label, "01.03.2026 – 31.03.2026");
  const all = [order("x", "2026-02-28T23:59:59"), order("m1", "2026-03-01T00:00:00"), order("m2", "2026-03-31T23:59:59", "B", "TRY", "m1"),
    order("m3", "2026-03-15T12:00:00", "A", "USD"), order("y", "2026-04-01T00:00:00")];
  assert.deepEqual(periodOrders(all, r.period!, "TRY").map(o => [o.account, o.number]), [["B", "m1"], ["A", "m1"]]);
  assert.deepEqual(periodOrders(all, r.period!, "USD").map(o => o.id), ["m3"]);
});

test("29 Şubat, ters aralık, eksik tarih ve 400 günden uzun aralık", () => {
  assert.equal(calendarDate("2028-02-29"), true);
  assert.equal(calendarDate("2026-02-29"), false);
  const leap = resolveOrderPeriod({kind: "range", start: "2028-02-29", end: "2028-02-29"}, now);
  assert.equal(leap.period!.end - leap.period!.start, 86_400_000, "tek gün");
  assert.deepEqual(periodOrders([order("l", "2028-02-29T23:59:00"), order("n", "2028-03-01T00:00:00")], leap.period!, "TRY").map(o => o.id), ["l"]);
  assert.match(resolveOrderPeriod({kind: "range", start: "2026-03-31", end: "2026-03-01"}, now).error!, /sonra olamaz/);
  assert.equal(resolveOrderPeriod({kind: "range", start: "2026-03-31", end: "2026-03-01"}, now).period, null);
  assert.match(resolveOrderPeriod({kind: "range", start: "", end: "2026-03-01"}, now).error!, /seçin/);
  assert.match(resolveOrderPeriod({kind: "range", start: "2025-01-01", end: "2026-03-01"}, now).error!, /400 gün/);
  assert.equal(resolveOrderPeriod({kind: "days", days: 14}, now).history, null, "son günler panel kayıtlarından");
  assert.deepEqual(orderYears(now, at("2019-05-01T00:00:00")).slice(-2), [2020, 2019]);
  assert.deepEqual(orderYears(now, null), [2026, 2025, 2024, 2023, 2022]);
});

test("eksik geçmiş: hiç arşivlenmemiş ve kısmen arşivlenmiş dönem ayrılır", () => {
  const march = resolveOrderPeriod({kind: "range", start: "2026-03-01", end: "2026-03-31"}, now).period!;
  const stores = [{channel: "trendyol" as const, label: "A"}, {channel: "trendyol" as const, label: "B"}];
  assert.equal(periodCoverage(march, stores, [], now).status, "none");
  const half = [{channel: "trendyol" as const, account: "A", from: at("2026-03-01T00:00:00"), syncedAt: at("2026-04-02T00:00:00"), partial: false}];
  const partial = periodCoverage(march, stores, half, now);
  assert.deepEqual([partial.status, partial.stores.map(s => s.missingDays)], ["partial", [0, 31]]);
  const full = periodCoverage(march, stores, [...half, {...half[0], account: "B"}], now);
  assert.equal(full.status, "full");
});

test("demo: yıl seçimi aynı geçmiş ucundan okunur; liste kümesi seçili para birimi ve dönemle sınırlı", async () => {
  const {createDemoBackend} = await import("../demo/demo-backend");
  const start = Date.UTC(2026, 11, 4, 12, 0), backend = createDemoBackend(start, () => start);
  const r = resolveOrderPeriod({kind: "year", year: 2026}, start);
  const reply = await backend.client.history(r.history!, new AbortController().signal);
  assert.equal(reply.ok, true);
  const orders = reply.body.orders!;
  assert.ok(orders.length > 0 && Array.isArray(reply.body.windows));
  const rows = periodOrders(orders, r.period!, "TRY");
  assert.ok(rows.length > 0 && rows.every(o => o.currency === "TRY" && o.at >= r.period!.start && o.at < r.period!.end));
  assert.deepEqual(rows.map(o => o.at), [...rows.map(o => o.at)].sort((a, b) => b - a));
});
