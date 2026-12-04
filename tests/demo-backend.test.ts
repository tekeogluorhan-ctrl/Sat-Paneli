// Statik demonun bellek içi örnek çalışma alanı (#48): üretim panelinin istemci arayüzü, ortak doğrulama ve hesaplarla.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoBackend, demoAccounts, failingSample } from "../demo/demo-backend";
import { applySharedStock, directAccount } from "../lib/commerce/direct-sale";
import { stockDiffCount } from "../lib/commerce/inventory";
import { dateFloor, istanbulDate } from "../lib/commerce/management";
import { day, recordKey, since, type Connected } from "../lib/commerce/model";
import { cockpitSummary, panelReportInput, salesLineRange, salesLineReport } from "../lib/commerce/sales-lines";
import type { DirectPanel } from "../lib/commerce/direct-sale";

const start = Date.UTC(2026, 11, 4, 12, 0); // 15:00 Türkiye
const uuid = (n: number) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
const open = () => createDemoBackend(start, () => start + 60_000);
const ev405 = (panel: DirectPanel) => panel.products.find(p => p.sku === "EV-405")!;
const today = istanbulDate(start);

async function snapshot(backend: ReturnType<typeof open>) {
  const [stores, direct, report] = await Promise.all([backend.client.channels.list(), backend.client.direct.read(), backend.client.management({view: "cockpit"})]);
  return {channels: stores.body.channels!, panel: direct.body.panel!, report: report.body};
}
function summary(channels: Connected[], panel: DirectPanel, report: {entries?: unknown; commissions?: unknown}, currency = "TRY", days = 7) {
  const input = panelReportInput({demo: false, now: start, connections: applySharedStock(channels, panel.storeStock), direct: panel,
    entries: report.entries as never, commissions: report.commissions as never});
  return {input, summary: cockpitSummary(salesLineReport(input), {...salesLineRange(istanbulDate(since(start, days)), today), currency})};
}
const sell = (backend: ReturnType<typeof open>, units: number, id = uuid(1), source: {channel: "manual" | "trendyol"; account: string} = {channel: "manual", account: directAccount}, productId?: string) =>
  backend.client.direct.read().then(r => backend.client.direct.save({action: "sell", id, source, currency: "TRY", date: today,
    lines: [{productId: productId ?? ev405(r.body.panel!).id, units, price: 46500, vatBp: 2000, unitCost: 22000}]}));

test("EV-405: fiziki 34 → 2 adet örnek doğrudan satışla 32; satış siparişte ve raporda; yenilemede 34'e döner", async () => {
  const backend = open();
  const before = await snapshot(backend);
  assert.equal(ev405(before.panel).quantity, 34);
  const base = summary(before.channels, before.panel, before.report).summary;
  const reply = await sell(backend, 2);
  assert.equal(reply.ok, true, JSON.stringify(reply.body));
  const after = await snapshot(backend);
  assert.equal(ev405(after.panel).quantity, 32);
  const order = after.panel.orders.find(o => o.id === reply.body.saleId)!;
  assert.equal(order.channel, "manual");
  assert.equal(order.lines![0].sku, "EV-405");
  assert.equal(order.lines![0].units, 2);
  assert.equal(order.lines![0].sales, 77500, "₺930 KDV dahil → ₺775 KDV hariç");
  // Bağlı mağaza ilanları paylaşılan fiziki adedi gösterir.
  const shared = applySharedStock(after.channels, after.panel.storeStock).flatMap(c => c.products).filter(p => p.sku === "EV-405" && p.currency === "TRY");
  assert.deepEqual(shared.map(p => p.quantity), [32, 32]);
  // Rapor: yeni satır, kâr = 77500 − 2×22000 = 33500 (doğrudan satışta komisyon ve kargo yok).
  const {input, summary: next} = summary(after.channels, after.panel, after.report);
  const row = salesLineReport(input).rows.find(r => r.shipment.id === reply.body.saleId)!;
  assert.equal(row.profit, 33500);
  assert.equal(next.profit.total, base.profit.total + 1);
  assert.equal(next.profit.amount, (base.profit.amount ?? 0) + 33500);
  // Aynı istek tekrar gönderilirse ikinci satış oluşmaz.
  assert.equal((await sell(backend, 2)).ok, true);
  assert.equal(ev405((await backend.client.direct.read()).body.panel!).quantity, 32);
  // Sayfa yenileme = yeni çalışma alanı: stok 34, deneme satışı yok.
  const fresh = await snapshot(open());
  assert.equal(ev405(fresh.panel).quantity, 34);
  assert.equal(fresh.panel.orders.some(o => o.id === reply.body.saleId), false);
});

test("yetersiz stokta satış reddedilir; mağaza kaynaklı satış da aynı fiziki stoktan düşer", async () => {
  const backend = open();
  const refused = await sell(backend, 35);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error!, /Stok yetersiz/);
  assert.equal(ev405((await backend.client.direct.read()).body.panel!).quantity, 34);
  const fromStore = await sell(backend, 3, uuid(2), {channel: "trendyol", account: demoAccounts.trendyol}, "v-EV-405");
  assert.equal(fromStore.ok, true, JSON.stringify(fromStore.body));
  const panel = fromStore.body.panel!;
  assert.equal(ev405(panel).quantity, 31);
  assert.equal(panel.deductions[recordKey({channel: "trendyol", account: demoAccounts.trendyol, id: "v-EV-405"})], 3);
  // Yarın tarihli satış ve fiziki kaydı olmayan ürün reddedilir.
  const tomorrow = await backend.client.direct.save({action: "sell", id: uuid(3), source: {channel: "manual", account: directAccount}, currency: "TRY",
    date: istanbulDate(start + day), lines: [{productId: ev405(panel).id, units: 1, price: 100, vatBp: 0, unitCost: null}]});
  assert.equal(tomorrow.status, 422);
  const invalid = await backend.client.direct.save({action: "sell", id: "geçersiz", source: {channel: "manual", account: directAccount}, currency: "TRY",
    date: today, lines: []} as never);
  assert.equal(invalid.status, 400);
});

test("aynı SKU iki mağazada farklı oran: Hepsiburada kuralı değişince yalnızca o mağazanın satırı değişir; TRY ve USD ayrı", async () => {
  const backend = open();
  const first = await snapshot(backend);
  const find = (r: typeof first, id: string) => r.report.commissions!.find(c => c.key.includes(JSON.stringify(id)))!;
  const hb = find(first, "hb-3001"), ty = find(first, "pkg-2046");
  assert.equal(hb.amount, 6000, "HB kupa %15 × ₺400");
  assert.equal(ty.source, "verified", "Trendyol EV-405 satırı doğrulanmış kesinti");
  const tyRule = find(first, "pkg-2045-1");
  assert.equal(tyRule.amount, 4560, "Trendyol kupa %12 × ₺380");
  // HB kupa kuralını HB-3001'in gününden itibaren kapat ve %20'lik yeni dönem ekle.
  const rules = (await backend.client.commissions()).body.rules!;
  const cup = rules.find(r => r.channel === "hepsiburada" && r.categoryId === "demo-cups")!;
  const from = dateFloor(istanbulDate(start - day));
  assert.equal((await backend.client.commissions({action: "close", id: cup.id, revision: cup.revision, until: from})).ok, true);
  const overlap = await backend.client.commissions({action: "save", channel: "hepsiburada", account: demoAccounts.hepsiburada, categoryId: "demo-cups",
    categoryName: "Kupa ve fincan", currency: "TRY", from: dateFloor(istanbulDate(start - 30 * day)), until: null, minimum: 0, maximum: null, basis: "net", rateBp: 2000, includedVatBp: 0, note: ""});
  assert.equal(overlap.status, 409, "çakışan dönem reddedilir");
  const saved = await backend.client.commissions({action: "save", channel: "hepsiburada", account: demoAccounts.hepsiburada, categoryId: "demo-cups",
    categoryName: "Kupa ve fincan", currency: "TRY", from, until: null, minimum: 0, maximum: null, basis: "net", rateBp: 2000, includedVatBp: 0, note: ""});
  assert.equal(saved.status, 201);
  const second = await snapshot(backend);
  assert.equal(second.report.commissions!.find(c => c.key === hb.key)!.amount, 8000, "HB satırı %20");
  assert.equal(second.report.commissions!.find(c => c.key === tyRule.key)!.amount, 4560, "Trendyol satırı değişmez");
  const before = summary(first.channels, first.panel, first.report).summary, after = summary(second.channels, second.panel, second.report).summary;
  assert.equal((before.profit.amount ?? 0) - (after.profit.amount ?? 0), 2000);
  // USD toplamı TRY'ye girmez.
  const usd = summary(second.channels, second.panel, second.report, "USD", 14).summary;
  assert.equal(usd.profit.total, 1);
  assert.equal(usd.profit.amount, 4800 - 2 * 520 - 600 - 96);
  assert.equal(after.profit.total, before.profit.total);
});

test("bağlantılar: örnek mağaza eklenir, yenilenir ve kaldırılır; hatalı ve tekrar bağlantı üretim mesajlarıyla reddedilir", async () => {
  const backend = open();
  const added = await backend.client.channels.act({action: "connect", channel: "n11", values: {account: demoAccounts.n11, key: "", secret: ""}});
  assert.equal(added.ok, true);
  const n11 = added.body.channels!.find(c => c.channel === "n11")!;
  assert.equal(n11.label, demoAccounts.n11);
  assert.equal(n11.orders.length, 1);
  const again = await backend.client.channels.act({action: "connect", channel: "n11", values: {account: demoAccounts.n11, key: "", secret: ""}});
  assert.deepEqual([again.status, again.body.error], [409, "Bu mağaza zaten bağlı. Güncel kayıtları almak için verileri yenileyin."]);
  const wrong = await backend.client.channels.act({action: "connect", channel: "trendyol", values: {account: failingSample, key: "", secret: ""}});
  assert.deepEqual([wrong.status, wrong.body.error], [422, "Sayısal satıcı ID’sini ve Trendyol API bilgilerini kontrol edin."]);
  const synced = await backend.client.channels.act({action: "sync", channel: "n11", account: n11.label, revision: n11.revision});
  const next = synced.body.channels!.find(c => c.channel === "n11")!;
  assert.notEqual(next.revision, n11.revision);
  const stale = await backend.client.channels.act({action: "disconnect", channel: "n11", account: n11.label, revision: n11.revision});
  assert.equal(stale.status, 409);
  const removed = await backend.client.channels.act({action: "disconnect", channel: "n11", account: n11.label, revision: next.revision});
  assert.equal(removed.body.channels!.some(c => c.channel === "n11"), false);
});

test("stok eşitleme: Trendyol EV-405 bildirilen 32 → fiziki 34; stok farkı kalmaz", async () => {
  const backend = open();
  const before = await snapshot(backend);
  assert.ok(stockDiffCount(applySharedStock(before.channels, before.panel.storeStock), [], before.panel.products) > 0);
  const run = await backend.client.stockSync.run();
  assert.equal(run.ok, true);
  assert.ok(run.body.stores.some(s => s.channel === "trendyol" && /ilan gönderildi/.test(s.detail)));
  const after = await snapshot(backend);
  assert.equal(after.channels.find(c => c.channel === "trendyol")!.products.find(p => p.sku === "EV-405")!.quantity, 34);
  assert.equal(stockDiffCount(applySharedStock(after.channels, after.panel.storeStock), [], after.panel.products), 0);
});

test("rapor kaydı, ürün analizi ve piyasa örnekleri üretim kurallarıyla", async () => {
  const backend = open();
  const {report} = await snapshot(backend);
  const save = await backend.client.management({body: {action: "save", channel: "hepsiburada", account: demoAccounts.hepsiburada, currency: "TRY",
    kind: "freight", key: "hb-3003", effective: 0, amount: 5100}});
  assert.equal(save.ok, true);
  const duplicate = await backend.client.management({body: {action: "save", channel: "hepsiburada", account: demoAccounts.hepsiburada, currency: "TRY",
    kind: "freight", key: "hb-3003", effective: 0, amount: 5100}});
  assert.equal(duplicate.status, 409);
  assert.equal((await backend.client.management({view: "cockpit"})).body.entries!.length, report.entries!.length + 1);
  const profit = await backend.client.profits({action: "save", id: uuid(9), revision: null, entry: {sku: "EV-405", name: "Amber kokulu mum", channel: "trendyol",
    account: demoAccounts.trendyol, currency: "TRY", sale: 1, purchase: 1, shipping: 0, extra: 0, commissionBp: 0, units: 1}});
  assert.equal(profit.status, 409, "aynı ilan için ikinci analiz");
  const found = await backend.client.market.search("Amber kokulu mum", new AbortController().signal);
  assert.equal(found.ok, true);
  assert.equal(found.reply?.result?.provider, "example");
  const none = await backend.client.market.search("bulunmayan ürün", new AbortController().signal);
  assert.equal(none.ok, false);
  assert.match(none.reply!.error!, /örnek teklif yok/);
});
