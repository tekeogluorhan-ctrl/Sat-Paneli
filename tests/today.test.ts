// #132 Genel Bakış → Bugün yapılacaklar: mağaza kapsamı, bekleyen işler, aşamalar ve stok farkı kapsamı. Saf hesap; ağ yok.
import assert from "node:assert/strict";
import test from "node:test";
import { emptyFulfillment, fulfillmentTarget, type FulfillmentData } from "../lib/commerce/fulfillment";
import { storeKey, type Connected, type Order } from "../lib/commerce/model";
import { scopeOf, stageLabels, storeHealth, storeScopes, todayWork } from "../lib/commerce/today";

const order = (extra: Partial<Order>): Order => ({id: "p1", number: "10001", channel: "trendyol", account: "Mağaza A", at: 0, status: "shipped",
  amount: 100, currency: "TRY", raw: "", title: "Kupa", sku: "EV-1", ...extra});
const shop = (channel: Connected["channel"], label: string, extra: Partial<Connected> = {}): Connected =>
  ({channel, label, products: [], orders: [], partial: false, syncedAt: 1, revision: "r-" + label, error: null, ...extra});
const connections = [shop("trendyol", "Mağaza A"), shop("shopify", "dukkan.myshopify.com"), shop("trendyol", "Mağaza B")];
const TY = storeKey("trendyol", "Mağaza A"), SH = storeKey("shopify", "dukkan.myshopify.com");

test("#132 aynı 10001 numarası iki mağazada iki ayrı iş; mağaza seçimi kapsamı daraltır", () => {
  const orders = [order({id: "ty-1", status: "new"}), order({id: "gid://shopify/Order/9", channel: "shopify", account: "dukkan.myshopify.com", status: "new"})];
  const all = todayWork({orders, data: emptyFulfillment, store: "all", connections});
  assert.equal(all.open.count, 2, "Tümü: iki ayrı sipariş");
  assert.equal(all.invoices.length, 2);
  const ty = todayWork({orders, data: emptyFulfillment, store: TY, connections});
  assert.deepEqual([ty.open.count, ty.open.single?.channel, ty.open.single?.target.order], [1, "trendyol", "10001"], "Trendyol: yalnız Trendyol kaydı, tek kayıt doğrudan açılır");
  assert.deepEqual(ty.invoices.map(i => i.key), [JSON.stringify(["trendyol", "Mağaza A", "10001"])]);
  const sh = todayWork({orders, data: emptyFulfillment, store: SH, connections});
  assert.deepEqual([sh.open.single?.target.order, sh.invoices[0].target.channel], ["gid://shopify/Order/9", "shopify"], "Shopify kaydı kendi kimliğiyle");
  assert.equal(todayWork({orders, data: emptyFulfillment, store: storeKey("trendyol", "Mağaza B"), connections}).open.count, 0, "aynı platformdaki diğer mağaza ayrı");
});

test("#132 iki paketli sipariş: özet 1 sipariş, iş 2. paketi açar; takip kaydı tamamlanınca iş düşer", () => {
  const rows = [order({id: "pkg-1", trackingNumber: "TR1"}), order({id: "pkg-2"})];
  let w = todayWork({orders: rows, data: emptyFulfillment, store: TY, connections});
  assert.deepEqual([w.tracking.orders, w.tracking.items.length, w.tracking.items[0].pkg, w.tracking.items[0].order.id, w.tracking.items[0].index, w.tracking.items[0].total],
    [1, 1, "pkg-2", "pkg-2", 1, 2]);
  const target = fulfillmentTarget(rows[0]);
  const data: FulfillmentData = {...emptyFulfillment, packages: [{...target, id: "ch:pkg-2", source: "channel", delivery: "cargo", carrier: "Aras Kargo",
    tracking: "AR123", revision: "1", updatedAt: 1}]};
  w = todayWork({orders: rows, data, store: TY, connections});
  assert.deepEqual([w.tracking.orders, w.tracking.items.length], [0, 0], "takip tamamlanınca iş listesi güncellenir");
});

test("#132 aşamalar: panel kaydı, gönderim talebi ve mağaza doğrulaması ayrı; eksik iş tamamlandı sayılmaz", () => {
  const o = order({id: "ty-2", number: "20002"}), target = fulfillmentTarget(o);
  // Yalnız PDF panelde: fatura eksik (no-number), aşama "Panelde kaydedildi"; kuyrukta iş varsa "Gönderim talebi kaydedildi".
  const data: FulfillmentData = {invoices: [{...target, number: null, file: {name: "f.pdf", size: 10, uploadedAt: 1}, revision: "v1", updatedAt: 1}], packages: [],
    jobs: [{...target, id: "j1", kind: "invoice", package: null, revision: "v1", status: "queued", createdAt: 2}]};
  const [inv] = todayWork({orders: [o], data, store: TY, connections}).invoices;
  assert.deepEqual([inv.state, inv.stages.map(s => stageLabels[s])], ["no-number", ["Panelde kaydedildi", "Gönderim talebi kaydedildi"]]);
  // Kanal numarası doğrulanmış ama PDF yok: hâlâ iş, aşama "Mağazada doğrulandı".
  const [v] = todayWork({orders: [{...o, invoiceNumber: "GIB2026"}], data: emptyFulfillment, store: TY, connections}).invoices;
  assert.deepEqual([v.state, v.stages], ["no-file", ["verified"]]);
  // Fatura okunamadıysa (null) fatura ve takip işi üretilmez (yükleniyor/okunamadı ayrı gösterilir).
  const none = todayWork({orders: [o], data: null, store: TY, connections});
  assert.deepEqual([none.invoices.length, none.tracking.items.length, none.open.count], [0, 0, 0]);
  // İptal ve iade siparişinde fatura/takip işi yok.
  assert.equal(todayWork({orders: [{...o, status: "cancelled"}], data: emptyFulfillment, store: TY, connections}).invoices.length, 0);
});

test("#132 mağaza listesi, seçim ve durum: son başarılı aktarım ve hata mağaza bazında", () => {
  const scopes = storeScopes(connections);
  assert.deepEqual(scopes.map(s => s.label), ["Shopify · dukkan.myshopify.com", "Trendyol · Mağaza A", "Trendyol · Mağaza B"]);
  assert.equal(scopeOf("yok", scopes), "all");
  assert.equal(scopeOf(TY, scopes), TY);
  const failing = [shop("trendyol", "Mağaza A", {syncedAt: Date.parse("2026-12-19T07:00:00Z"), error: "Mağaza erişimi reddetti."}),
    shop("shopify", "dukkan.myshopify.com", {syncedAt: Date.parse("2026-12-19T07:15:00Z")})];
  const health = storeHealth(failing, [{channel: "shopify", account: "dukkan.myshopify.com", state: "matched", detail: "1 ilan eşleşiyor", updatedAt: 5}]);
  assert.deepEqual(health.map(h => [h.scope.channel, h.syncedAt, h.error, h.stock?.state ?? null]),
    [["shopify", Date.parse("2026-12-19T07:15:00Z"), null, "matched"], ["trendyol", Date.parse("2026-12-19T07:00:00Z"), "Mağaza erişimi reddetti.", null]]);
});

test("#132 stok farkı: seçili mağazanın Ürünler ve stok “Stok farkı” kapsamıyla aynı", () => {
  const listing = (account: string, quantity: number, reported: number) => ({id: "l-" + account, channel: "trendyol" as const, account, name: "Kupa", sku: "EV-1",
    quantity, reportedQuantity: reported, physicalLinked: true, price: 10, currency: "TRY"});
  const conns = [shop("trendyol", "Mağaza A", {products: [listing("Mağaza A", 5, 7)]}), shop("trendyol", "Mağaza B", {products: [listing("Mağaza B", 5, 5)]})];
  const direct = [{id: "kart", channel: "manual" as const, account: "İşletme stoğu", name: "Kupa", sku: "EV-1", quantity: 5, price: 10, currency: "TRY"}];
  assert.equal(todayWork({orders: [], data: null, store: TY, connections: conns, direct}).stockDiff, 1, "A'da fark var");
  assert.equal(todayWork({orders: [], data: null, store: storeKey("trendyol", "Mağaza B"), connections: conns, direct}).stockDiff, 0, "B'de yok");
  assert.equal(todayWork({orders: [], data: null, store: "all", connections: conns, direct}).stockDiff, 1, "Tümü");
});
