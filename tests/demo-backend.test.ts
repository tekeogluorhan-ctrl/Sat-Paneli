// Statik demonun bellek içi örnek çalışma alanı (#48): üretim panelinin istemci arayüzü, ortak doğrulama ve hesaplarla.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoBackend, demoAccounts, failingSample } from "../demo/demo-backend";
import { applySharedStock, directAccount } from "../lib/commerce/direct-sale";
import { stockDiffCount } from "../lib/commerce/inventory";
import { dateFloor, istanbulDate } from "../lib/commerce/management";
import { day, recordKey, since, storeKey, type Connected } from "../lib/commerce/model";
import { listingLink } from "../lib/commerce/market";
import { findRecord, priceMinor, rebuyScenario, stockScenario, storeScenarioSummaries } from "../lib/commerce/profit";
import { cockpitSummary, panelReportInput, salesLineRange, salesLineReport } from "../lib/commerce/sales-lines";
import type { DirectPanel } from "../lib/commerce/direct-sale";
import { saleSyncNames, stockEventSyncView } from "../lib/commerce/cancel-sync";
import { supplierStatements } from "../lib/commerce/payables";
import { historyCsv } from "../lib/commerce/supplier-history";
import type { StockSyncStatus } from "../lib/commerce/stock-sync-model";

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

test("yetersiz stokta satış reddedilir; mağaza ilanı kaynaklı yeni satış kaydedilmez (#136)", async () => {
  const backend = open();
  const refused = await sell(backend, 35);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error!, /stok yetersiz/i);
  assert.equal(ev405((await backend.client.direct.read()).body.panel!).quantity, 34);
  const listingBefore = (await backend.client.channels.list()).body.channels!.find(c => c.channel === "trendyol")!.products.find(p => p.id === "v-EV-405")!.quantity;
  const fromStore = await sell(backend, 3, uuid(2), {channel: "trendyol", account: demoAccounts.trendyol}, "v-EV-405");
  assert.equal(fromStore.status, 422, JSON.stringify(fromStore.body));
  assert.match(fromStore.body.error!, /fiziki envanter/);
  const panel = (await backend.client.direct.read()).body.panel!;
  assert.equal(ev405(panel).quantity, 34, "reddedilen satış stok düşmez");
  assert.equal(panel.orders.some(o => o.id === uuid(2)), false, "satış kaydı yok");
  assert.equal(panel.deductions[recordKey({channel: "trendyol", account: demoAccounts.trendyol, id: "v-EV-405"})], undefined);
  assert.equal((await backend.client.channels.list()).body.channels!.find(c => c.channel === "trendyol")!.products.find(p => p.id === "v-EV-405")!.quantity,
    listingBefore, "mağaza ilanına yazım yok");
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

// ── İnceleme düzeltmeleri (PR #49): örnek KDV esası, doğrulanmış giderler ve fiziki kârlılık kaydı ─────────────────
async function scenarioOf(backend: ReturnType<typeof open>) {
  const {channels, panel} = await snapshot(backend);
  const stores = applySharedStock(channels, panel.storeStock), catalog = stores.flatMap(c => c.products);
  const data = await backend.client.scenario(new AbortController().signal);
  const scenarioStores = [...stores.map(c => ({key: storeKey(c.channel, c.label), channel: c.channel, account: c.label, label: c.channel as string})),
    {key: storeKey("manual"), channel: "manual" as const, label: "Doğrudan satış"}];
  const card = ev405(panel);
  const one = (channel: string) => {
    const listing = channel === "manual" ? card : catalog.find(p => p.channel === channel && p.sku === "EV-405")!;
    return stockScenario({listing, physical: panel.products, storeCatalog: catalog.filter(p => p.channel === listing.channel), ...data, at: start});
  };
  const totals = storeScenarioSummaries({cards: [card], stores: scenarioStores, catalog, physical: panel.products, ...data, at: start, overrides: {}});
  return {panel, data, card, one, totals: (channel: string) => totals.find(t => t.channel === channel)!};
}

test("EV-405 stok satış senaryosu girişsiz: Trendyol, Hepsiburada ve Doğrudan satış kârı; Shopify USD ayrı kalır", async () => {
  const {one, totals} = await scenarioOf(open());
  // Trendyol: ₺465 − %12 kural (₺55,80) − ₺220 maliyet − ₺45 kargo − ₺15 diğer = ₺129,20 × 34.
  // Hepsiburada: ₺479 − %15 kural (₺71,85) − ₺220 − ₺49 − ₺15 = ₺123,15 × 34. Doğrudan satış: ₺465 − ₺220 − ₺60 − ₺19 = ₺166 × 34.
  for (const [channel, unit, total] of [["trendyol", 12920, BigInt(439280)], ["hepsiburada", 12315, BigInt(418710)], ["manual", 16600, BigInt(564400)]] as const) {
    const s = one(channel);
    assert.deepEqual(s.gaps, [], channel + ": " + s.reasons.join(" "));
    assert.equal(s.priceBasis, "net");
    assert.equal(s.quantity, 34);
    assert.equal(s.unitProfit, unit, channel);
    assert.equal(s.profit, total, channel);
    const t = totals(channel);
    assert.equal(t.complete, true, channel);
    assert.equal(t.profit, total, channel);
  }
  assert.equal(totals("manual").best, true, "aynı stok kümesinde tek en yüksek kâr");
  assert.deepEqual(totals("trendyol").sales, [{currency: "TRY", basis: "net", amount: BigInt(1581000), skus: 1, units: 34}], "34 × ₺465 = ₺15.810");
  // Shopify: USD ilan TRY maliyetiyle karışmaz; bilinen satış USD satırında, kâr yok.
  const usd = one("shopify");
  assert.equal(usd.currency, "USD");
  assert.ok(usd.gaps.includes("currency"));
  assert.equal(usd.profit, null);
  const shop = totals("shopify");
  assert.deepEqual(shop.sales, [{currency: "USD", basis: "net", amount: BigInt(40800), skus: 1, units: 34}]);
  assert.equal(shop.skus, 0);
  assert.equal(shop.complete, false);
});

test("filtresiz Fiziki envanter özeti: Trendyol ve Doğrudan satış 12 SKU / 235 adet, Hepsiburada 4 TRY ilan, Shopify USD ayrı", async () => {
  const backend = open();
  const {channels, panel} = await snapshot(backend);
  const stores = applySharedStock(channels, panel.storeStock), catalog = stores.flatMap(c => c.products);
  const data = await backend.client.scenario(new AbortController().signal);
  const scenarioStores = [...stores.map(c => ({key: storeKey(c.channel, c.label), channel: c.channel, account: c.label, label: c.channel as string})),
    {key: storeKey("manual"), channel: "manual" as const, label: "Doğrudan satış"}];
  const all = storeScenarioSummaries({cards: panel.products, stores: scenarioStores, catalog, physical: panel.products, ...data, at: start, overrides: {}});
  const of = (channel: string) => all.find(t => t.channel === channel)!;
  assert.equal(panel.products.length, 12);
  // Kâr kapsamı ve toplamlar (kuruş, KDV hariç TRY). Komisyon Trendyol'da kategori kuralından, Hepsiburada'da kural/kayıt oranından.
  const expect = {
    trendyol: {skus: 12, units: 235, profit: BigInt(4041214), netSales: BigInt(16181400), commission: BigInt(1771186), complete: true, best: false},
    manual: {skus: 12, units: 235, profit: BigInt(5365900), netSales: BigInt(16181400), commission: BigInt(0), complete: true, best: true},
    hepsiburada: {skus: 4, units: 100, profit: BigInt(1525040), netSales: BigInt(6262000), commission: BigInt(872960), complete: false, best: false},
  } as const;
  for (const [channel, e] of Object.entries(expect)) {
    const t = of(channel);
    assert.deepEqual({skus: t.skus, units: t.units, profit: t.profit, netSales: t.netSales, commission: t.commission, complete: t.complete, best: t.best}, e, channel);
  }
  assert.deepEqual(of("trendyol").gaps, {});
  assert.deepEqual(of("manual").gaps, {});
  assert.deepEqual(of("hepsiburada").gaps, {listing: {skus: 8, units: 135}}, "ilanı olmayan SKU'lar ayrı kapsamda");
  // Shopify: yalnız USD ilanlar; kâr kapsamı yok, satış USD satırında.
  const usd = of("shopify");
  assert.equal(usd.skus, 0);
  assert.deepEqual(usd.gaps, {currency: {skus: 2, units: 64}, listing: {skus: 10, units: 171}});
  assert.deepEqual(usd.sales.map(x => [x.currency, x.amount, x.skus, x.units]), [["USD", BigInt(106800), 2, 64]]);
  // Kayıt kapsamı: Trendyol 12 + Hepsiburada 4 TRY ilan + 12 fiziki kart; USD kaydı yok, hepsi doğrulanmış örnek.
  assert.equal(data.records.length, 28);
  assert.equal(data.records.some(r => r.currency !== "TRY"), false);
  assert.equal(data.records.every(r => r.expenseBasis === "net" && r.commissionBasis === "net"), true);
});

test("üretim doğrulamaları korunur: düzenlenen örnek kayıt ve kullanıcının eklediği kart onay ister", async () => {
  const backend = open();
  const {data} = await scenarioOf(backend);
  const seed = data.records.find(r => r.channel === "trendyol" && r.sku === "EV-405")!;
  assert.equal(seed.expenseBasis, "net");
  const edited = await backend.client.profits({action: "save", id: seed.id, revision: seed.revision, entry: {sku: "EV-405", name: seed.name, channel: "trendyol",
    account: demoAccounts.trendyol, currency: "TRY", sale: 46500, purchase: 22000, shipping: 4500, extra: 1500, commissionBp: 1200, units: 10}});
  assert.equal(edited.ok, true, JSON.stringify(edited.body));
  const after = await scenarioOf(backend);
  assert.equal(after.data.records.find(r => r.id === seed.id)!.expenseBasis, undefined, "düzenlenen kayıt doğrulanmış sayılmaz");
  const ty = after.one("trendyol");
  assert.ok(ty.gaps.includes("expense"));
  assert.equal(ty.profit, null);
  assert.deepEqual(ty.recordExpenses, {shipping: 4500, extra: 1500}, "kayıttaki giderler onay için gösterilir");
  assert.deepEqual(after.one("manual").gaps, [], "diğer örnek kayıtlar etkilenmez");
  // Kullanıcının eklediği fiziki kartta KDV esası yok: senaryo üretimdeki gibi KDV hariç fiyat veya KDV oranı ister.
  const added = await backend.client.direct.save({action: "add-product", id: uuid(20), sku: "YENI-1", name: "Yeni ürün", barcode: "", price: 10000, totalCost: "15000", quantity: 3});
  assert.equal(added.ok, true, JSON.stringify(added.body));
  const card = added.body.panel!.products.find(p => p.sku === "YENI-1")!;
  assert.equal((card as {priceBasis?: unknown}).priceBasis, undefined);
  const s = stockScenario({listing: card, physical: added.body.panel!.products, storeCatalog: [], ...after.data, at: start});
  assert.ok(s.gaps.includes("vat"));
  assert.ok(s.gaps.includes("expense"));
  assert.equal(s.profit, null);
});

test("Fiziki EV-405 → Piyasada ara: aynı çalışma alanının kaydıyla ₺166 birim kâr, ₺250 maliyette ₺136 ve +₺30 fark", async () => {
  const backend = open();
  const {card} = await scenarioOf(backend);
  const found = await backend.client.market.search(card.name, new AbortController().signal);
  assert.equal(found.ok, true);
  const result = found.reply!.result!;
  const records = await backend.client.market.records();
  const listing = {id: recordKey(card), sku: card.sku, name: card.name, barcode: card.barcode, channel: card.channel, account: undefined,
    currency: card.currency, price: priceMinor(card.price)};
  const record = findRecord(records, listing);
  assert.ok(record, "fiziki kartın doğrudan satış kaydı bulunur");
  assert.deepEqual([record!.channel, record!.account, record!.currency], ["manual", undefined, "TRY"]);
  const s = rebuyScenario({listing, record, result, cost: 25000, link: listingLink(listing, result), physicalCost: card.unitCost ?? null});
  assert.equal(s.currentProfit, 16600);
  assert.equal(s.profit, 13600);
  assert.equal(s.physicalDiff, 3000);
});

// #136: doğrudan satış fiziki envanterden bir kez düşer; satıştan sonra SKU'ya bağlı her mağaza ilanının hedefi kalan fiziki adettir.
test("#136 fiziki 10, iki bağlı mağaza: 2 satış → fiziki 8, iki ilan 8; tekrar ikinci düşüm yapmaz; yetersiz stokta kayıt ve yazım yok", async () => {
  const backend = open();
  const card = (await backend.client.direct.read()).body.panel!.products.find(p => p.sku === "EV-207")!;
  const counted = await backend.client.direct.save({action: "count-stock", id: card.id, revision: card.stock?.revision ?? card.revision, balance: card.quantity, quantity: 10});
  assert.equal(counted.ok, true, JSON.stringify(counted.body));
  const listings = async () => (await backend.client.channels.list()).body.channels!.flatMap(c => c.products.filter(p => p.sku === "EV-207")
    .map(p => [c.channel, p.quantity] as const));
  const sale = {action: "sell" as const, id: uuid(136), source: {channel: "manual" as const, account: directAccount}, currency: "TRY", date: today,
    lines: [{productId: card.id, units: 2, price: 46500, vatBp: 2000}]};
  const sold = await backend.client.direct.save(sale);
  assert.equal(sold.ok, true, JSON.stringify(sold.body));
  const panel = sold.body.panel!;
  assert.equal(panel.products.find(p => p.id === card.id)!.quantity, 8, "fiziki 10 − 2");
  assert.deepEqual(await listings(), [["hepsiburada", 8], ["trendyol", 8]], "iki bağlı ilanın hedefi 8");
  // Eşitleme mevcut SKU akışıdır (üretimdeki gibi): her bağlı ilan kendi kartının fiziki adedine çekilir; satış başka kartı düşürmez.
  const physical = new Map(panel.products.map(p => [p.sku, p.quantity]));
  for (const c of (await backend.client.channels.list()).body.channels!) for (const p of c.products)
    assert.equal(p.quantity, physical.get(p.sku), c.channel + " " + p.sku + " fiziki adede eşit");
  assert.equal(physical.get("EV-405"), 34, "başka kart değişmez");
  const order = panel.orders.find(o => o.id === sale.id)!;
  assert.deepEqual([order.stockSource, order.lines![0].sku, order.lines![0].units], [{channel: "manual", account: directAccount}, "EV-207", 2]);
  // Mağaza bazında durum: satıştan sonra yazılmış sonuç, güncel adetle doğrulanmış.
  const syncFrom = sold.body.syncFrom!;
  assert.ok(Number.isFinite(syncFrom));
  const status = (await backend.client.stockSync.read(new AbortController().signal)).body;
  const shops = applySharedStock((await backend.client.channels.list()).body.channels!, panel.storeStock);
  const view = stockEventSyncView({at: syncFrom, skus: ["EV-207"], phrase: "Satış sonrası"}, shops, status, panel.storeStock);
  assert.ok(view.kind === "stores", JSON.stringify(view));
  assert.deepEqual(view.stores.map(s => [s.channel, s.state]), [["hepsiburada", "done"], ["trendyol", "done"]]);
  // Aynı istek tekrarı: ikinci satış, stok hareketi veya maliyet tahsisi yok.
  const allocations = panel.stock!.allocations.filter(a => a.ref === sale.id).length;
  const again = await backend.client.direct.save(sale);
  assert.equal(again.ok, true);
  assert.equal(again.body.panel!.products.find(p => p.id === card.id)!.quantity, 8, "tekrar ikinci kez düşmez");
  assert.equal(again.body.panel!.orders.filter(o => o.id === sale.id).length, 1);
  assert.equal(again.body.panel!.stock!.allocations.filter(a => a.ref === sale.id).length, allocations);
  assert.deepEqual(await listings(), [["hepsiburada", 8], ["trendyol", 8]]);
  // Aynı kimlikle farklı içerik: ilk kayıt değişmez.
  assert.equal((await backend.client.direct.save({...sale, lines: [{...sale.lines[0], units: 3}]})).status, 409);
  // Yetersiz stok: satış kaydı ve mağaza yazımı yok.
  const short = await backend.client.direct.save({...sale, id: uuid(137), lines: [{...sale.lines[0], units: 9}]});
  assert.equal(short.status, 409);
  const after = (await backend.client.direct.read()).body.panel!;
  assert.equal(after.orders.some(o => o.id === uuid(137)), false);
  assert.equal(after.products.find(p => p.id === card.id)!.quantity, 8);
  assert.deepEqual(await listings(), [["hepsiburada", 8], ["trendyol", 8]]);
});

test("#136 satış sonrası eşitleme: bir mağaza hata verirse diğerinin teyidi bağımsız; satıştan önceki sonuç sayılmaz; bağsız ilan listelenmez", () => {
  const at = start + 5_000;
  const key = (channel: string, id: string) => recordKey({channel: channel as never, account: "A", id});
  const shops = [
    {channel: "trendyol", label: "A", products: [{id: "T1", sku: "KP-1", quantity: 8, reportedQuantity: 8, physicalLinked: true}]},
    {channel: "hepsiburada", label: "A", products: [{id: "H1", sku: "KP-1", quantity: 8, reportedQuantity: 10, physicalLinked: true}]},
    {channel: "shopify", label: "A", products: [{id: "S1", sku: "KP-1", quantity: 8, reportedQuantity: 10, physicalLinked: true}]},
  ] as unknown as Connected[];
  const storeStock = {[key("trendyol", "T1")]: {quantity: 8, linked: true}, [key("hepsiburada", "H1")]: {quantity: 8, linked: true},
    [key("shopify", "S1")]: {quantity: 8, linked: true}};
  const status = {running: false, finishedAt: at + 10, stores: [
    {channel: "trendyol", account: "A", state: "matched", detail: "1 ilanın stoğu fiziki adetle eşleşiyor.", updatedAt: at + 10},
    {channel: "hepsiburada", account: "A", state: "error", detail: "Mağaza bazı stok güncellemelerini reddetti.", updatedAt: at + 10},
    {channel: "shopify", account: "A", state: "matched", detail: "eski", updatedAt: at - 1},
  ]} as StockSyncStatus;
  const view = stockEventSyncView({at, skus: ["KP-1"], phrase: "Satış sonrası"}, shops, status, storeStock);
  assert.ok(view.kind === "stores");
  assert.deepEqual(view.stores.map(s => [s.channel, s.state]), [["trendyol", "done"], ["hepsiburada", "failed"], ["shopify", "not-run"]]);
  assert.equal(view.retry, true, "hatalı ve çalışmamış mağaza için yeniden deneme");
  assert.equal(saleSyncNames["not-run"], "Satış sonrası eşitleme henüz çalışmadı");
  // Mağaza 10 bildiriyor, fiziki 8: "eşitlendi" yazılsa bile güncel adet doğrulanmadan teyit verilmez.
  const late = stockEventSyncView({at, skus: ["KP-1"], phrase: "Satış sonrası"}, shops,
    {...status, stores: status.stores.map(s => ({...s, state: "matched" as const, updatedAt: at + 10}))}, storeStock);
  assert.ok(late.kind === "stores");
  assert.deepEqual(late.stores.map(s => s.state), ["done", "waiting", "waiting"]);
  assert.match(late.stores[1].detail!, /Satış sonrası adet henüz mağazaya yazılmadı/);
  assert.deepEqual(stockEventSyncView({at, skus: ["YOK-1"], phrase: "Satış sonrası"}, shops, status, storeStock), {kind: "no-stores"});
});

test("#141 inceleme: makbuz teyidi yalnız satışın bağlı ilanlarını ve onların mağaza sonucunu taşır", async () => {
  const backend = open();
  const card = (await backend.client.direct.read()).body.panel!.products.find(p => p.sku === "EV-207")!;
  const sale = {action: "sell" as const, id: uuid(141), source: {channel: "manual" as const, account: directAccount}, currency: "TRY", date: today,
    lines: [{productId: card.id, units: 2, price: 46500, vatBp: 2000}]};
  assert.equal((await backend.client.direct.save(sale)).ok, true);
  const r = await backend.client.direct.saleSync!(sale.id);
  assert.equal(r.ok, true);
  const sync = r.body.sync!;
  assert.deepEqual(sync.connections.map(c => [c.channel, c.products.map(p => p.sku)]), [["hepsiburada", ["EV-207"]], ["trendyol", ["EV-207"]]]);
  assert.deepEqual(sync.status.stores.map(s => s.channel).sort(), ["hepsiburada", "trendyol"], "başka mağazanın sonucu yok");
  assert.ok(Object.values(sync.storeStock).every(x => x.linked && x.quantity === card.quantity - 2));
  assert.equal((await backend.client.direct.saleSync!(uuid(999))).status, 404);
});


test("#154 Demo Atlas her yeni oturumda örnek fatura, PDF, ekstre ve CSV ile görünür", async () => {
  for (const openedAt of [start, start + 32 * day]) {
    const demo = createDemoBackend(openedAt, () => openedAt);
    const {accounts} = (await demo.client.payables!.read()).body;
    const atlas = accounts!.find(a => a.supplier.name === "Demo Atlas Tedarik")!;
    const invoice = atlas.invoices[0];
    assert.deepEqual([atlas.invoices.length, atlas.supplier.dueDays, invoice.invoiceNo, invoice.dueDays, invoice.open],
      [1, 15, "DEMO-ATLAS-02", 15, "12000"]);
    assert.deepEqual(supplierStatements(atlas)[0].rows.map(row => [row.kind, row.method, row.balance]), [
      ["invoice", null, "36000"], ["payment", "cash", "24000"], ["payment", "card", "15000"], ["goods", null, "12000"],
    ]);
    const {history} = (await demo.client.payables!.history(atlas.supplier.id, {product: "EV-118", method: "card"})).body;
    assert.deepEqual(history!.invoices[0].products.map(product => [product.sku, product.units]), [["EV-118", 3]]);
    assert.deepEqual(historyCsv(atlas.supplier.name, history!)[1].slice(9, 14), ["360,00", "210,00", "30,00", "0,00", "120,00"]);
    const unfiltered = (await demo.client.payables!.history(atlas.supplier.id, {method: "transfer"})).body.history!;
    assert.equal(unfiltered.count, 0);
    const url = demo.client.purchases!.fileUrl!(invoice.id, "invoice")!;
    try {
      const document = await fetch(url);
      assert.equal(document.headers.get("content-type"), "application/pdf");
      assert.match(await document.text(), /DEMO - GECERSIZ ORNEK FATURA/);
    } finally {
      URL.revokeObjectURL(url);
    }
    assert.equal(demo.initial.panel.products.find(product => product.sku === "EV-118")!.quantity, 26);
  }
});
