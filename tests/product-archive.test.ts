// #145 kart silme ve arşivleme: ortak kural metinleri ve demo çalışma alanı (üretimle aynı komutlar, bellekte).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoBackend } from "../demo/demo-backend";
import { permits, needs } from "../lib/commerce/access";
import { directAccount } from "../lib/commerce/direct-sale";
import { istanbulDate } from "../lib/commerce/management";
import { directCommand } from "../lib/commerce/panel-commands";
import { cardUseKeys, deleteBlockers, type CardUse } from "../lib/commerce/product-archive";
import { panelReportInput, salesLineReport } from "../lib/commerce/sales-lines";

const start = Date.UTC(2026, 11, 4, 12, 0);
const uuid = (n: number) => "14500000-0000-4000-8000-" + String(n).padStart(12, "0");
const unused = Object.fromEntries(cardUseKeys.map(k => [k, 0])) as CardUse;
const open = () => createDemoBackend(start, () => start + 60_000).client;
type Client = ReturnType<typeof open>;
const panelOf = async (c: Client) => (await c.direct.read()).body.panel!;
const cardOf = async (c: Client, sku: string) => (await panelOf(c)).products.find(p => p.sku === sku)!;
const sell = (c: Client, productId: string, n: number) => c.direct.save({action: "sell", id: uuid(n), source: {channel: "manual", account: directAccount},
  currency: "TRY", date: istanbulDate(start), lines: [{productId, units: 1, price: 46500, vatBp: 2000, unitCost: 22000}]});

test("silme nedenleri: kullanılmamış kart silinir; her kullanım türü ayrı neden verir", () => {
  assert.deepEqual(deleteBlockers(unused), []);
  for (const key of cardUseKeys) assert.equal(deleteBlockers({...unused, [key]: 1}).length, 1, key);
  assert.match(deleteBlockers({...unused, units: -2})[0], /-2|−2/, "eksik stok da sıfır sayılmaz");
  assert.equal(deleteBlockers({...unused, shopSales: 1, orders: 3}).length, 1, "aynı sipariş iki neden yazılmaz");
});

test("komutlar: kimlik, revizyon ve açık arşiv değeri ister; Ürünler ve stok yazma yetkisi", () => {
  assert.equal(directCommand.safeParse({action: "delete-product", id: uuid(1), revision: uuid(2)}).success, true);
  assert.equal(directCommand.safeParse({action: "delete-product", id: uuid(1)}).success, false);
  assert.equal(directCommand.safeParse({action: "archive-product", id: uuid(1), revision: uuid(2)}).success, false);
  assert.equal(directCommand.safeParse({action: "delete-product", id: uuid(1), revision: uuid(2), force: true}).success, false);
  for (const action of ["delete-product", "archive-product"] as const) {
    assert.equal(permits({owner: false, permissions: {urunler: "view", "dogrudan-satis": "write"}} as never, needs.directActions[action]), false);
    assert.equal(permits({owner: false, permissions: {urunler: "write"}} as never, needs.directActions[action]), true);
  }
});

test("demo: yanlış açılan kart silinir; stoklu, satılmış ve ilanlı kart nedenle reddedilir", async () => {
  const c = open();
  await c.direct.save({action: "add-product", id: uuid(10), sku: "YANLIS-1", name: "Yanlış kart", barcode: "", quantity: 0, price: 0, totalCost: null});
  const wrong = await cardOf(c, "YANLIS-1");
  const done = await c.direct.save({action: "delete-product", id: wrong.id, revision: wrong.revision});
  assert.equal(done.ok, true, JSON.stringify(done.body));
  assert.equal(await cardOf(c, "YANLIS-1"), undefined);
  const card = await cardOf(c, "EV-405");
  const refused = await c.direct.save({action: "delete-product", id: card.id, revision: card.revision});
  assert.equal(refused.status, 409);
  assert.ok(refused.body.blockers!.some(b => /Fiziki stok/.test(b)) && refused.body.blockers!.some(b => /Mağaza ilanına bağlı/.test(b)), JSON.stringify(refused.body));
  assert.ok(await cardOf(c, "EV-405"));
});

test("demo: arşivlenen kart yeni alış ve satışa girmez; stok, satış geçmişi ve rapor aynı kalır; arşivden çıkınca satılır", async () => {
  const c = open();
  const card = await cardOf(c, "EV-405");
  assert.equal((await sell(c, card.id, 20)).ok, true);
  const before = await panelOf(c), fresh = before.products.find(p => p.id === card.id)!;
  const stores = JSON.stringify((await c.channels.list()).body.channels);
  const archived = await c.direct.save({action: "archive-product", id: fresh.id, revision: fresh.revision, archived: true});
  assert.equal(archived.ok, true, JSON.stringify(archived.body));
  const after = await panelOf(c), held = after.products.find(p => p.id === card.id)!;
  assert.deepEqual([held.quantity, held.archivedAt != null], [fresh.quantity, true]);
  assert.deepEqual(after.orders, before.orders, "eski satış aynı");
  assert.equal(JSON.stringify((await c.channels.list()).body.channels), stores, "mağaza ilanı değişmez");
  const rows = (panel: typeof after) => salesLineReport(panelReportInput({demo: false, now: start, connections: [], direct: panel, entries: [], commissions: []})).rows;
  assert.deepEqual(rows(after).map(r => [r.shipment.id, r.profit]), rows(before).map(r => [r.shipment.id, r.profit]), "rapor satırı ve kârı aynı");
  const sale = await sell(c, card.id, 21);
  assert.deepEqual([sale.status, /arşivde/.test(sale.body.error!)], [422, true]);
  const found = async () => (await c.purchases!.search("EV-405", 0)).body.items!.length;
  assert.equal(await found(), 0, "alış aramasında yok");
  assert.equal((await c.direct.save({action: "archive-product", id: held.id, revision: held.revision, archived: false})).ok, true);
  assert.equal(await found(), 1);
  assert.equal((await sell(c, card.id, 21)).ok, true);
});

test("demo: arşivdeki karta yeni alış taslağı bağı kurulmaz; arşivden önceki taslak okunur ve kartı değiştirilir (inceleme 5016484061)", async () => {
  const c = open(), today = istanbulDate(start), card = await cardOf(c, "EV-405"), spare = await cardOf(c, "EV-207");
  const supplier = (await c.purchases!.save({action: "save-supplier", id: uuid(30), name: "Örnek Tedarik", taxNo: null})).body.supplier!;
  const line = (id: number, product: string) => ({id: uuid(id), docName: "Kalem", docCode: "", docUnit: "ADET", units: 2, total: "100000", match: {product}, link: null, review: []});
  const save = (id: number, revision: string | null, lines: ReturnType<typeof line>[], waybillNo: string | null = null) => c.purchases!.save({action: "save-draft", draft: {
    id: uuid(id), revision, source: "offline", platform: null, supplierId: supplier.id, invoiceNo: "F-" + id, invoiceDate: today, purchaseDate: today, deliveredDate: today,
    currency: "TRY", stockTotal: "100000", waybillNo, waybillDate: null, review: [], payableTotal: null, dueBasis: null, dueDays: null, dueDate: null, lines}});
  const old = await save(31, null, [line(41, card.id)]);
  assert.equal(old.ok, true, JSON.stringify(old.body));
  assert.equal((await c.direct.save({action: "archive-product", id: card.id, revision: card.revision, archived: true})).ok, true);
  const refused = await save(32, null, [line(42, card.id)]);
  assert.deepEqual([refused.status, /arşivde/.test(refused.body.error!)], [422, true]);
  assert.deepEqual((await c.purchases!.list({status: "draft"})).body.invoices!.map(i => i.id), [uuid(31)], "reddedilen taslak yazılmadı");
  assert.deepEqual((await c.purchases!.get(uuid(31))).body.purchase!.lines[0].match, {product: card.id}, "eski taslak okunur");
  const kept = await save(31, old.body.purchase!.revision, [line(41, card.id)], "IRS-1");
  assert.equal(kept.ok, true, "eski bağ dururken öteki alan kaydedilir");
  assert.equal((await save(31, kept.body.purchase!.revision, [line(43, card.id)])).status, 422, "yeni satırda aynı kart yeni bağdır");
  const changed = await save(31, kept.body.purchase!.revision, [line(41, spare.id)]);
  assert.deepEqual([changed.ok, changed.body.purchase!.lines[0].match], [true, {product: spare.id}], "kart değiştirilir");
  assert.equal((await save(31, changed.body.purchase!.revision, [line(41, card.id)])).status, 422, "arşivli karta dönülemez");
});
