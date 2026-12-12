// #112 Fiziki stokta hareketli ağırlıklı ortalama: uçtan uca kabul (demo bellek kaydı + rapor hesapları). Siparişler
// (directOrderProfit / calculateOrderProfits), Yönetim Raporu (reportRows) ve Satış satırları (salesLineReport) aynı kesin
// tahsis tutarını kullanır. Üretim D1 + API senaryoları tests/panel-api.mjs içinde.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoBackend } from "../demo/demo-backend";
import { applySharedStock, directAccount, type DirectPanel } from "../lib/commerce/direct-sale";
import { istanbulDate, reportRows, totals, type ReportEntry, type Shipment } from "../lib/commerce/management";
import { calculateOrderCharges, calculateOrderProfits, directOrderCharges, directOrderProfit, orderProfitKey } from "../lib/commerce/order-profit";
import { panelReportInput, salesLineReport } from "../lib/commerce/sales-lines";
import { planShopSales } from "../lib/commerce/physical-stock";
import { emptyPool } from "../lib/commerce/stock-ledger";
import { newBalance, StockPlan, type StockBalance } from "../lib/commerce/stock-plan";
import { allocationShare, stockReportEntries, stockSummary } from "../lib/commerce/stock-view";
import type { Snapshot } from "../lib/commerce/model";

const start = Date.UTC(2026, 11, 4, 12, 0);
const today = istanbulDate(start);
const uuid = (n: number) => "30000000-0000-4000-8000-" + String(n).padStart(12, "0");
let tick = 0;
const open = () => { tick = 0; return createDemoBackend(start, () => start + 60_000 + 1_000 * ++tick); };
type Backend = ReturnType<typeof open>;
const read = async (b: Backend) => (await b.client.direct.read()).body.panel!;
const card = (panel: DirectPanel, id: string) => panel.products.find(p => p.id === id)!;
const sell = (b: Backend, id: string, product: string, units: number, price: number, date = today) =>
  b.client.direct.save({action: "sell", id, source: {channel: "manual", account: directAccount}, currency: "TRY", date,
    lines: [{productId: product, units, price, vatBp: 0}]});
const receive = async (b: Backend, product: string, units: number, totalCost: string, requestId = crypto.randomUUID()) => {
  const p = card(await read(b), product);
  return b.client.direct.save({action: "add-stock", id: product, revision: p.stock!.revision, requestId, units, totalCost});
};
const allocation = (panel: DirectPanel, sale: string) => panel.stock!.allocations.find(a => a.source === "direct" && a.ref === sale)!;
async function screens(b: Backend, sale: string) {
  const [channels, panel] = [await b.client.channels.list(), await read(b)];
  const input = panelReportInput({demo: false, now: start + 600_000, connections: applySharedStock(channels.body.channels!, panel.storeStock),
    direct: panel, entries: [], commissions: []});
  const order = panel.orders.find(o => o.id === sale)!;
  const entries = stockReportEntries(panel.stock!, new Map(panel.products.map(p => [p.id, p.sku])));
  return {
    orders: {profit: directOrderProfit(order, entries).amount, cost: directOrderCharges(order, entries).goodsCost},
    report: reportRows(input.shipments, input.products, input.entries).filter(r => r.shipment.id === sale).map(r => r.cost),
    lines: salesLineReport(input).rows.filter(r => r.shipment.id === sale).map(r => [r.cost, r.profit]),
  };
}

test("kabul: 10/6.000 alım, 4 satış, 5/4.000 alım, 2 satış; üç ekran aynı tutar, ilk satış sabit", async () => {
  const b = open(), product = uuid(1);
  const created = await b.client.direct.save({action: "add-product", id: product, sku: "AGR-1", name: "Ağırlıklı ürün", barcode: "",
    quantity: 10, price: 100_000, totalCost: "600000"});
  assert.equal(created.ok, true, JSON.stringify(created.body));
  let p = card(await read(b), product);
  assert.deepEqual([p.quantity, p.stock!.value, p.unitCost, p.stock!.costState], [10, "600000", 60_000, "known"]);
  assert.equal((await sell(b, uuid(11), product, 4, 100_000)).ok, true);
  assert.equal(allocation(await read(b), uuid(11)).cost, "240000");
  const second = await receive(b, product, 5, "400000");
  assert.equal(second.ok, true, JSON.stringify(second.body));
  p = card(await read(b), product);
  assert.deepEqual([p.quantity, p.stock!.value, p.unitCost], [11, "760000", 69_091]);
  // Formdan gelen birim maliyet satışın resmî maliyetini etkilemez.
  const tampered = await b.client.direct.save({action: "sell", id: uuid(12), source: {channel: "manual", account: directAccount}, currency: "TRY",
    date: today, lines: [{productId: product, units: 2, price: 100_000, vatBp: 0, unitCost: 1}]});
  assert.equal(tampered.ok, true);
  const panel = await read(b);
  p = card(panel, product);
  assert.deepEqual([p.quantity, p.stock!.value, p.unitCost], [9, "621818", 69_091]);
  assert.equal(allocation(panel, uuid(12)).cost, "138182");
  assert.equal(allocation(panel, uuid(11)).cost, "240000", "ilk satışın 2.400 TL'si sonraki alımla değişmez");
  // Doğrudan satış: komisyon ve kargo yok → net kâr 2.000 − 1.381,82 = 618,18 TL; üç ekran aynı maliyet.
  const view = await screens(b, uuid(12));
  assert.deepEqual(view.orders, {profit: 61_818, cost: 138_182});
  assert.deepEqual(view.report, [138_182]);
  assert.deepEqual(view.lines, [[138_182, 61_818]]);
  assert.deepEqual((await screens(b, uuid(11))).report, [240_000]);
});

test("kabul: pazaryeri siparişi 2.000 satış, 200 komisyon, 100 kargo → net kâr 318,18 TL (Siparişler, rapor, satış satırları)", () => {
  // İkinci alım sonrası havuz 11 / 7.600 TL; Trendyol siparişi 2 adet aktarılınca tüketilir.
  const now = start, balances = new Map<string, StockBalance>([["P", {...newBalance("P", now, "r0"), lastCostAt: now - 10}]]);
  const opening = new StockPlan(balances, now - 10, () => crypto.randomUUID());
  opening.receipt("P", 11, BigInt(760_000), {type: "form"}, "r");
  const after = opening.writes(() => "r1")[0].next;
  const plan = new StockPlan(new Map([["P", after]]), now, () => crypto.randomUUID());
  const order: Shipment = {id: "pkg-1", number: "TY-1", channel: "trendyol", account: "Mağaza", at: now, status: "delivered", currency: "TRY", amount: 2400,
    raw: "", title: "Ürün", sku: "AGR-1", lines: [{id: "l1", sku: "AGR-1", name: "Ürün", ordered: 2, units: 2, sales: 200_000, shippedValue: 240_000}]};
  const snapshot = {orders: [order], products: [], partial: false} as unknown as Snapshot;
  const booked = new Map<string, number>();
  const bookings = planShopSales(plan, "trendyol", "Mağaza", snapshot, [{id: "P", sku: "AGR-1", countedAt: now - 100}], booked);
  assert.deepEqual(bookings, [{productId: "P", orderNumber: "TY-1", units: 2}]);
  assert.equal(plan.movements[0].cost, "138182");
  // Yeniden aktarım ve paket değişimi: aynı sipariş tekrar düşmez.
  const again = new StockPlan(new Map([["P", plan.writes(() => "r2")[0].next]]), now + 1, () => crypto.randomUUID());
  const repack = {...snapshot, orders: [{...order, id: "pkg-2"}]} as unknown as Snapshot;
  assert.deepEqual(planShopSales(again, "trendyol", "Mağaza", repack, [{id: "P", sku: "AGR-1", countedAt: now - 100}], booked), []);
  // Aynı numaralı başka mağaza ayrıdır (üretim tüketim adedini kanal + mağaza başına okur).
  assert.equal(planShopSales(again, "trendyol", "Diğer mağaza", repack, [{id: "P", sku: "AGR-1", countedAt: now - 100}], new Map()).length, 1);
  // Kısmi aktarım önceki doğrulanmış adedi geri alamaz.
  const partial = {...snapshot, orders: [{...order, lines: [{...order.lines![0], units: 1}]}]} as unknown as Snapshot;
  assert.deepEqual(planShopSales(again, "trendyol", "Mağaza", partial, [{id: "P", sku: "AGR-1", countedAt: now - 100}], booked), []);
  const summary = stockSummary(plan.movements, new Map([["P", "AGR-1"]]), {P: now - 10});
  const entries: ReportEntry[] = [...stockReportEntries(summary, new Map([["P", "AGR-1"]])),
    {channel: "trendyol", account: "Mağaza", currency: "TRY", kind: "freight", key: "pkg-1", effective: 0, amount: 10_000, source: "Fatura", revision: "f"},
    // Geçiş öncesi dönemsel maliyet: tahsis varken kullanılmaz.
    {channel: "trendyol", account: "Mağaza", currency: "TRY", kind: "cost", key: "AGR-1", effective: 0, amount: 1, source: "Eski", revision: "c"}];
  const commission = [{key: JSON.stringify(["trendyol", "Mağaza", "TRY", "pkg-1", "l1"]), amount: 20_000, source: "verified" as const}];
  const rows = reportRows([order], [], entries);
  assert.deepEqual(rows.map(r => [r.cost, r.costSource.kind]), [[138_182, "stock"]]);
  const key = orderProfitKey(order);
  const results = commission.map(c => ({...c, shipment: order, line: order.lines![0]}));
  const profits = calculateOrderProfits([order], [], entries, results as never);
  const charges = calculateOrderCharges([order], [], entries, results as never);
  assert.equal(profits[key].amount, 31_818, JSON.stringify(profits[key]));
  assert.deepEqual([charges[key].goodsCost, charges[key].sellerShipping, charges[key].costSource?.kinds], [138_182, 10_000, ["stock"]]);
  const lines = salesLineReport({shipments: [order], products: [], entries, commission: () => results[0] as never});
  assert.deepEqual(lines.rows.map(r => [r.cost, r.profit]), [[138_182, 31_818]]);
  // Kur farkı: USD siparişinde TRY tahsis doğrudan çıkarılmaz, kâr bekler.
  const usd = {...order, currency: "USD"};
  assert.deepEqual(reportRows([usd], [], entries.map(e => e.kind === "stock" ? e : {...e, currency: "USD"})).map(r => [r.cost, r.costSource.reason]), [[null, "currency"]]);
});

test("paket değişimi: aynı sipariş + SKU tahsisi paket satırlarına adetle bölünür; eşleşmezse bekler", () => {
  const plan = new StockPlan(new Map([["P", {...newBalance("P", 0, "r"), lastCostAt: 0}]]), 10, () => crypto.randomUUID());
  plan.receipt("P", 3, BigInt(1_000), {type: "form"}, "r", {occurredAt: 1});
  plan.exit("P", 3, 5, {type: "shop-order", channel: "trendyol", account: "M", ref: "TY-9"}, "s");
  const entries = stockReportEntries(stockSummary(plan.movements, new Map([["P", "S"]])), new Map([["P", "S"]]));
  const pkg = (id: string, units: number): Shipment => ({id, number: "TY-9", channel: "trendyol", account: "M", at: 5, status: "delivered", currency: "TRY",
    amount: 1, raw: "", title: "", sku: "S", lines: [{id: "l", sku: "S", name: "", ordered: units, units, sales: 100 * units, shippedValue: 100 * units}]});
  assert.deepEqual(reportRows([pkg("a", 1), pkg("b", 2)], [], entries).map(r => r.cost), [333, 667]);
  assert.equal(reportRows([pkg("a", 1), pkg("b", 2)], [], entries).reduce((n, r) => n + r.cost!, 0), 1_000, "paketlerin toplamı sipariş toplamı");
  assert.deepEqual(reportRows([pkg("a", 1)], [], entries).map(r => [r.cost, r.costSource.reason]), [[null, "package"]]);
  // Geçiş sonrası tahsissiz fiziki SKU eski/manuel maliyete düşmez.
  const cut: ReportEntry = {channel: "manual", account: "", currency: "TRY", kind: "stock-cutover", key: "Z", effective: 0, amount: 0, source: "stock", revision: "x"};
  const manualCost: ReportEntry = {channel: "trendyol", account: "M", currency: "TRY", kind: "cost", key: "Z", effective: 0, amount: 500, source: "Eski", revision: "y"};
  const z = {...pkg("c", 1), number: "TY-10", sku: "Z", lines: [{id: "l", sku: "Z", name: "", ordered: 1, units: 1, sales: 100, shippedValue: 100}]};
  assert.deepEqual(reportRows([z], [], [cut, manualCost]).map(r => [r.cost, r.costSource.reason]), [[null, "no-allocation"]]);
  assert.deepEqual(reportRows([z], [], [manualCost]).map(r => [r.cost, r.costSource.kind]), [[500, "legacy"]], "geçiş öncesi tarihsel maliyet korunur");
});

test("yedi adet / 100 TL parça parça satış: çıkışlar 100 TL, son adetle bakiye 0", async () => {
  const b = open(), product = uuid(2);
  await b.client.direct.save({action: "add-product", id: product, sku: "YEDI", name: "Yedi", barcode: "", quantity: 7, price: 1_000, totalCost: "10000"});
  let n = 20;
  for (const units of [1, 2, 1, 3]) assert.equal((await sell(b, uuid(++n), product, units, 1_000)).ok, true);
  const panel = await read(b);
  const total = panel.stock!.allocations.filter(a => a.productId === product).reduce((s, a) => s + Number(a.cost), 0);
  assert.equal(total, 10_000);
  assert.deepEqual([card(panel, product).quantity, card(panel, product).stock!.value, card(panel, product).stock!.costState], [0, "0", "known"]);
});

test("tekrar ve paralel: aynı kayıt tek alım/tek satış; eski önizleme güncel değerle 409; son adedi iki satış tüketemez", async () => {
  const b = open(), product = uuid(3);
  await b.client.direct.save({action: "add-product", id: product, sku: "TEK", name: "Tek", barcode: "", quantity: 1, price: 1_000, totalCost: "500"});
  const requestId = crypto.randomUUID(), p = card(await read(b), product);
  const r1 = await b.client.direct.save({action: "add-stock", id: product, revision: p.stock!.revision, requestId, units: 1, totalCost: "700"});
  const r2 = await b.client.direct.save({action: "add-stock", id: product, revision: p.stock!.revision, requestId, units: 1, totalCost: "700"});
  assert.deepEqual([r1.ok, r2.ok, card(await read(b), product).quantity], [true, true, 2], "aynı istek ikinci giriş yazmaz");
  const other = await b.client.direct.save({action: "add-stock", id: product, revision: p.stock!.revision, requestId: crypto.randomUUID(), units: 1, totalCost: "1"});
  assert.equal(other.status, 409);
  const current = (other.body as {current?: {units: number; value: string; revision: string}}).current!;
  assert.deepEqual([current.units, current.value], [2, "1200"], "çakışan giriş güncel önizleme ister");
  assert.equal((await sell(b, uuid(40), product, 2, 1_000)).ok, true);
  assert.equal((await sell(b, uuid(40), product, 2, 1_000)).ok, true, "aynı satış tekrar: tek düşüm");
  const panel = await read(b);
  assert.deepEqual([card(panel, product).quantity, panel.stock!.allocations.filter(a => a.ref === uuid(40)).length], [0, 1]);
  assert.equal((await sell(b, uuid(41), product, 1, 1_000)).status, 409, "son adet ikinci kez tüketilemez");
});

test("geç tarihli elden satış bugünkü ortalamayı almaz; kronolojik düzeltme bekleyeni çözer, kesinleşmiş değişmez", async () => {
  // Zaman çizelgesi: D-3 açılış 10/6.000 ve 4 satış; D alımı 5/4.000; D'de D-1 tarihli 2 adetlik satış geç kaydediliyor.
  const day = 86_400_000;
  let clock = start - 3 * day;
  const b = createDemoBackend(start - 3 * day, () => clock), product = uuid(4);
  await b.client.direct.save({action: "add-product", id: product, sku: "GEC", name: "Geç", barcode: "", quantity: 10, price: 1_000, totalCost: "600000"});
  clock += 3_600_000;
  assert.equal((await sell(b, uuid(51), product, 4, 100_000, istanbulDate(clock))).ok, true);
  clock = start;
  assert.equal((await receive(b, product, 5, "400000")).ok, true);
  clock = start + 60_000;
  assert.equal((await sell(b, uuid(52), product, 2, 100_000, istanbulDate(start - day))).ok, true);
  let panel = await read(b);
  const late = allocation(panel, uuid(52));
  assert.deepEqual([late.state, late.cost, card(panel, product).quantity, card(panel, product).stock!.costState], ["review", null, 9, "review"]);
  const lateOrder = panel.orders.find(o => o.id === uuid(52))!;
  const lateEntries = stockReportEntries(panel.stock!, new Map(panel.products.map(x => [x.id, x.sku])));
  assert.deepEqual([directOrderCharges(lateOrder, lateEntries).goodsCost, directOrderProfit(lateOrder, lateEntries).amount], [null, null],
    "bekleyen maliyet manuel maliyete düşmez");
  const sim = await b.client.direct.simulate!(product, null);
  assert.equal(sim.body.resolvable, true);
  const fixed = await b.client.direct.save({action: "resolve-stock", id: product, revision: sim.body.revision, openingValue: null, note: "Geç aktarım düzeltmesi"});
  assert.equal(fixed.ok, true, JSON.stringify(fixed.body));
  panel = await read(b);
  // Kronoloji: D-1'de havuz 6/3.600 → 2 adet 1.200 TL; sonra 4/2.400 + 5/4.000 = 9/6.400.
  assert.deepEqual([allocation(panel, uuid(52)).state, allocation(panel, uuid(52)).cost], ["final", "120000"]);
  assert.equal(allocation(panel, uuid(51)).cost, "240000", "kesinleşmiş tahsis sessizce değişmez");
  assert.deepEqual([card(panel, product).stock!.costState, card(panel, product).stock!.value], ["known", "640000"]);
  const moves = await b.client.direct.movements!(product, null);
  assert.ok(moves.body.items!.some(m => m.kind === "cost-fix") && moves.body.items!.some(m => m.kind === "revalue"));
});

test("iptal: stoğa dönüş orijinal maliyetle bir kez; dönüşsüz iptal stok kaybı; geçiş öncesi satış kayıtlı maliyetle", async () => {
  const b = open(), product = uuid(5);
  await b.client.direct.save({action: "add-product", id: product, sku: "IPT", name: "İptal", barcode: "", quantity: 10, price: 1_000, totalCost: "600000"});
  await sell(b, uuid(61), product, 4, 100_000);
  await receive(b, product, 5, "400000");
  const restock = await b.client.direct.save({action: "cancel-sale", id: uuid(61), reason: "Müşteri vazgeçti", restock: true});
  assert.equal(restock.ok, true);
  let p = card(await read(b), product);
  assert.deepEqual([p.quantity, p.stock!.value], [15, "1000000"], "4 adet 2.400 TL ile döner: 11/7.600 + 4/2.400");
  await b.client.direct.save({action: "cancel-sale", id: uuid(61), reason: "Müşteri vazgeçti", restock: true});
  assert.equal(card(await read(b), product).quantity, 15, "tekrar ikinci kez eklemez");
  await sell(b, uuid(62), product, 3, 100_000);
  const lost = await b.client.direct.save({action: "cancel-sale", id: uuid(62), reason: "Kargoda kayboldu", restock: false});
  assert.equal(lost.ok, true);
  const panel = await read(b);
  p = card(panel, product);
  assert.deepEqual([p.quantity, allocation(panel, uuid(62)).lostUnits, allocation(panel, uuid(62)).lostCost], [12, 3, "200000"]);
  assert.equal(panel.stock!.loss.total, "200000", "stok kaybı yönetim toplamında bir kez");
  assert.deepEqual((await screens(b, uuid(62))).report, [], "iptal edilen satış kârı 0 (rapora girmez)");
  // Örnek çalışma alanındaki geçiş öncesi satış (MT-132, satırında 380 TL maliyet) stoğa döner.
  const seeded = panel.orders.find(o => o.sku === "MT-132" && o.channel === "manual")!;
  const board = panel.products.find(x => x.sku === "MT-132")!;
  await b.client.direct.save({action: "cancel-sale", id: seeded.id, reason: "Örnek iade", restock: true});
  const boardAfter = card(await read(b), board.id);
  assert.equal(boardAfter.quantity, board.quantity + 1);
  assert.equal(BigInt(boardAfter.stock!.value!) - BigInt(board.stock!.value!), BigInt(38_000));
});

test("sayım ve Excel: azalış ortalamayla stok farkı, artış maliyet bekler; maliyetsiz açılış ve açık sıfır farklı; değer mutabakatı", async () => {
  const b = open(), product = uuid(6);
  await b.client.direct.save({action: "add-product", id: product, sku: "SAY", name: "Sayım", barcode: "", quantity: 10, price: 1_000, totalCost: "10000"});
  let p = card(await read(b), product);
  assert.equal((await b.client.direct.save({action: "count-stock", id: product, revision: p.stock!.revision, balance: 10, quantity: 7})).ok, true);
  let panel = await read(b);
  p = card(panel, product);
  assert.deepEqual([p.quantity, p.stock!.value, panel.stock!.loss.total], [7, "7000", "3000"]);
  assert.equal((await b.client.direct.save({action: "count-stock", id: product, revision: p.stock!.revision, balance: 7, quantity: 9})).ok, true);
  p = card(await read(b), product);
  assert.deepEqual([p.quantity, p.stock!.value, p.stock!.costState, p.unitCost], [9, null, "unknown", null]);
  await sell(b, uuid(71), product, 1, 1_000);
  assert.deepEqual([allocation(await read(b), uuid(71)).state, allocation(await read(b), uuid(71)).reason], ["pending", "unknown-cost"]);
  p = card(await read(b), product);
  assert.equal((await b.client.direct.save({action: "revalue-stock", id: product, revision: p.stock!.revision, value: "8000", note: "Sayım tutanağı 12"})).ok, true);
  panel = await read(b);
  assert.deepEqual([card(panel, product).stock!.value, card(panel, product).unitCost, allocation(panel, uuid(71)).state], ["8000", 1_000, "pending"],
    "eski eksik satış açık kalır");
  // Açık sıfır ve maliyetsiz açılış farklıdır.
  await b.client.direct.save({action: "add-product", id: uuid(7), sku: "BEDAVA", name: "Bedava", barcode: "", quantity: 2, price: 1_000, totalCost: "0"});
  const missing = await b.client.direct.save({action: "add-product", id: uuid(8), sku: "EKSIK", name: "Eksik", barcode: "", quantity: 2, price: 1_000, totalCost: null});
  assert.equal(missing.status, 422, "stoklu kartta boş tutar reddedilir");
  const free = card(await read(b), uuid(7));
  assert.deepEqual([free.stock!.value, free.stock!.costState, free.unitCost], ["0", "known", 0]);
  // Excel ile açılan stoklu kart maliyet bekler.
  const excel = await b.client.direct.save({action: "import-stock", rows: [{row: 2, kind: "create", id: uuid(9), sku: "XLS", name: "Excel", barcode: "", quantity: 4}]});
  assert.equal(excel.ok, true);
  assert.deepEqual([card(await read(b), uuid(9)).stock!.costState, card(await read(b), uuid(9)).quantity], ["unknown", 4]);
});

test("iade payı ve depoya dönüşsüz iade: dönen + kaybedilen tahsis adedini aşamaz; pay toplamı orijinali aşmaz", () => {
  const a = {units: 3, cost: "1000", returnedUnits: 0, lostUnits: 0};
  const first = allocationShare(a, 1)!;
  const second = allocationShare({...a, returnedUnits: 1}, 1)!;
  const third = allocationShare({...a, returnedUnits: 1, lostUnits: 1}, 1)!;
  assert.equal(first + second + third, BigInt(1_000));
  assert.throws(() => allocationShare({...a, returnedUnits: 3}, 1));
  assert.equal(allocationShare({...a, cost: null as never}, 1), null);
  assert.deepEqual(emptyPool().units, BigInt(0));
});

test("kısmi iade (inceleme 4899727141): ilk çıkış 2 adet / 1.200 TL, net satış 1 adet → kalan maliyet 600 TL; üç ekran aynı", () => {
  const plan = new StockPlan(new Map([["P", {...newBalance("P", 0, "r"), lastCostAt: 0}]]), 10, () => crypto.randomUUID());
  plan.receipt("P", 10, BigInt(600_000), {type: "form"}, "r", {occurredAt: 1});
  plan.exit("P", 2, 5, {type: "shop-order", channel: "trendyol", account: "M", ref: "TY-R"}, "s");
  assert.equal(plan.movements[1].cost, "120000");
  // Müşteri 1 adedi iade etti; satıcı depoya dönmeyen ürünü stok kaybına yazar (1 adet × 600).
  const summary0 = stockSummary(plan.movements, new Map([["P", "S"]]));
  const share = allocationShare(summary0.allocations[0], 1)!;
  plan.loss("P", 1, share, {type: "stock-return", channel: "trendyol", account: "M", ref: "TY-R"}, "l", summary0.allocations[0].movements[0]);
  const summary = stockSummary(plan.movements, new Map([["P", "S"]]));
  assert.deepEqual([summary.loss.total, summary.allocations[0].lostUnits], ["60000", 1]);
  const entries: ReportEntry[] = [...stockReportEntries(summary, new Map([["P", "S"]])),
    {channel: "trendyol", account: "M", currency: "TRY", kind: "freight", key: "pkg-r", effective: 0, amount: 10_000, source: "Fatura", revision: "f"}];
  // İlk fiziki çıkış 2 (stockUnits), iade sonrası net 1 adet ve 1.000 TL net satış.
  const order: Shipment = {id: "pkg-r", number: "TY-R", channel: "trendyol", account: "M", at: 5, status: "delivered", currency: "TRY", amount: 1200, raw: "",
    title: "", sku: "S", lines: [{id: "l1", sku: "S", name: "", ordered: 2, units: 1, stockUnits: 2, sales: 100_000, shippedValue: 120_000}]};
  const rows = reportRows([order], [], entries);
  assert.deepEqual(rows.map(r => [r.cost, r.costSource.kind, r.unitCost]), [[60_000, "stock", 60_000]], "Kârlılık: kalan 600 TL");
  const commission = [{key: JSON.stringify(["trendyol", "M", "TRY", "pkg-r", "l1"]), amount: 10_000, source: "verified" as const, shipment: order, line: order.lines![0]}];
  const key = orderProfitKey(order);
  assert.equal(calculateOrderProfits([order], [], entries, commission as never)[key].amount, 100_000 - 60_000 - 10_000 - 10_000, "Siparişler: net kâr 200 TL");
  assert.equal(calculateOrderCharges([order], [], entries, commission as never)[key].goodsCost, 60_000);
  const lines = salesLineReport({shipments: [order], products: [], entries, commission: () => commission[0] as never});
  assert.deepEqual(lines.rows.map(r => [r.cost, r.profit]), [[60_000, 20_000]], "Satış satırları aynı tutar");
  // Stok kaybı satır kârına ikinci kez girmez: kayıp 600 yalnız stok kaybında; satır maliyeti kalan 600.
  assert.equal(totals(rows).cost + Number(summary.loss.total), 120_000, "1.200 TL bir kez: 600 satış maliyeti + 600 stok kaybı");
  // Kuruş mutabakatı: 3 adet / 10,00 TL tek pakette net 2 adet → 6,67 TL (yukarı yuvarlama); iki pakette paylar toplamı korunur.
  const p3 = new StockPlan(new Map([["Q", {...newBalance("Q", 0, "r"), lastCostAt: 0}]]), 10, () => crypto.randomUUID());
  p3.receipt("Q", 3, BigInt(1_000), {type: "form"}, "r", {occurredAt: 1});
  p3.exit("Q", 3, 5, {type: "shop-order", channel: "trendyol", account: "M", ref: "TY-K"}, "s");
  const e3 = stockReportEntries(stockSummary(p3.movements, new Map([["Q", "K"]])), new Map([["Q", "K"]]));
  const pkg = (id: string, stock: number, net: number): Shipment => ({id, number: "TY-K", channel: "trendyol", account: "M", at: 5, status: "delivered", currency: "TRY",
    amount: 1, raw: "", title: "", sku: "K", lines: [{id: "l", sku: "K", name: "", ordered: stock, units: net, stockUnits: stock, sales: 100 * net, shippedValue: 100 * stock}]});
  assert.deepEqual(reportRows([pkg("a", 3, 2)], [], e3).map(r => r.cost), [667]);
  assert.deepEqual(reportRows([pkg("a", 1, 1), pkg("b", 2, 2)], [], e3).map(r => r.cost), [333, 667]);
  assert.deepEqual(reportRows([pkg("a", 1, 0), pkg("b", 2, 1)], [], e3).map(r => r.cost), [0, 334], "paket payı 667 → net 1/2 = 333,5 → 334");
  // Eksik paket koruması: ilk çıkış kapsamı tahsisle eşleşmezse satır maliyeti bekler.
  assert.deepEqual(reportRows([pkg("b", 2, 1)], [], e3).map(r => [r.cost, r.costSource.reason]), [[null, "package"]]);
  // Tam iade (pakette stockUnits 0, ordered korunur): kapsam sipariş adedinden; net 0 → maliyet 0.
  const full = {...pkg("a", 3, 0), status: "returned" as const, lines: [{id: "l", sku: "K", name: "", ordered: 3, units: 0, stockUnits: 0, sales: 0, shippedValue: 300}]};
  assert.deepEqual(reportRows([full], [], e3).map(r => r.cost), [0]);
});
