// #106 Doğrudan satış iptali: sipariş görünümü, rapor ve kâr dışı bırakma, stok geri dönüşü (10 → 8 → 10 / 8), tek iptal,
// farklı içerikle tekrar, eski sayım formu, mağaza kaynaklı satış ve iptal edilen satışta fatura/kargo kilidi (demo bellek
// kaydı üzerinden; üretim D1/R2 senaryoları tests/panel-api.mjs içinde).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoBackend, demoAccounts } from "../demo/demo-backend";
import { applySharedStock, checkCancelReason, directAccount, directSaleOrder, type DirectPanel, type DirectSaleRecord } from "../lib/commerce/direct-sale";
import { istanbulDate, reportRows, totals } from "../lib/commerce/management";
import { counted } from "../lib/commerce/model";
import { summaryOrderDetail } from "../lib/commerce/order-detail";
import { directOrderProfit, initialOrderProfit } from "../lib/commerce/order-profit";
import { panelReportInput, salesLineReport } from "../lib/commerce/sales-lines";
import { cancelSyncView } from "../lib/commerce/cancel-sync";
import { CancelSyncTracker, reloadPanelStock, type StockReloadClient } from "../lib/commerce/cancel-sync-flow";
import type { Connected } from "../lib/commerce/model";
import type { StockSyncStatus } from "../lib/commerce/stock-sync-model";

const start = Date.UTC(2026, 11, 4, 12, 0);
const today = istanbulDate(start);
const uuid = (n: number) => "20000000-0000-4000-8000-" + String(n).padStart(12, "0");
const open = () => createDemoBackend(start, () => start + 60_000);
/** Gerçek, açılabilir PDF (nesne konumları ve startxref hesaplanır). */
function realPdf(text: string): Uint8Array {
  const stream = "BT /F1 18 Tf 72 770 Td (" + text + ") Tj ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
  const xref = out.length;
  out += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + offsets.map(n => String(n).padStart(10, "0") + " 00000 n \n").join("");
  return new TextEncoder().encode(out + "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
}

const record = (cancellation: DirectSaleRecord["cancellation"] = null): DirectSaleRecord => ({
  id: uuid(1), sourceChannel: "manual", sourceAccount: directAccount, currency: "TRY", at: start, cancellation,
  lines: [{productId: "p1", physicalProductId: "p1", units: 2, price: 22950, vatBp: 2000, unitCost: 10000, name: "Kupa", sku: "KP-1", barcode: ""}],
});

test("#106 iptal edilen satış: listede İptal, orijinal ₺459 tarihçede; aktif adet, ciro, kâr ve rapor sıfır", () => {
  const active = directSaleOrder(record()), cancelled = directSaleOrder(record({reason: "Müşteri vazgeçti", at: start + 5, restock: true}));
  assert.deepEqual([active.status, active.amount, active.lines![0].units], ["delivered", 459, 2]);
  assert.deepEqual([cancelled.status, cancelled.amount, cancelled.at, cancelled.raw], ["cancelled", 459, start, "İptal edildi"]);
  assert.deepEqual(cancelled.lines!.map(l => [l.ordered, l.units, l.sales, l.shippedValue, l.stockUnits]), [[0, 0, 0, 0, 0]]);
  assert.deepEqual(cancelled.cancellation, {reason: "Müşteri vazgeçti", at: start + 5, restock: true, gross: 45900,
    lines: [{id: "p1", name: "Kupa", sku: "KP-1", units: 2, gross: 45900}]});
  assert.equal(counted(cancelled), false, "aktif ciroya girmez");
  assert.deepEqual(initialOrderProfit(cancelled), {amount: 0, source: "cancelled"});
  assert.deepEqual(directOrderProfit(cancelled), {amount: 0, source: "cancelled"});
  // Yönetim raporu ve satış satırları.
  const shipments = [{...cancelled, account: cancelled.account!}];
  assert.equal(reportRows(shipments, [], []).length, 0, "iptal edilen doğrudan satış rapora girmez");
  assert.deepEqual(totals(reportRows([{...active, account: active.account!}], [], [])).units, 2);
  // Detay: orijinal kalemler ve tutar; teslimat kartı yok.
  const detail = summaryOrderDetail(cancelled);
  assert.deepEqual(detail.lines.map(l => [l.quantity, l.unitPrice, l.total]), [[2, 22950, 45900]]);
  assert.deepEqual([detail.totals.total, detail.handover, detail.cancelled, detail.packages.length], [45900, false, true, 0]);
  assert.equal(summaryOrderDetail(active).handover, true);
});

test("#106 iptal nedeni zorunlu ve sadeleşir", () => {
  assert.deepEqual(checkCancelReason("  Müşteri   teslim almadı "), {value: "Müşteri teslim almadı"});
  assert.ok(checkCancelReason("  a ").error);
  assert.ok(checkCancelReason("x".repeat(301)).error);
});

async function setup() {
  const backend = open();
  const product = uuid(10);
  const added = await backend.client.direct.save({action: "add-product", id: product, sku: "KP-106", name: "İptal kupası", barcode: "",
    quantity: 10, price: 22950, totalCost: "100000"});
  assert.equal(added.ok, true, JSON.stringify(added.body));
  const sale = uuid(20);
  const sold = await backend.client.direct.save({action: "sell", id: sale, source: {channel: "manual", account: directAccount}, currency: "TRY",
    date: today, lines: [{productId: product, units: 2, price: 22950, vatBp: 2000, unitCost: 10000}]});
  assert.equal(sold.ok, true, JSON.stringify(sold.body));
  const stock = (panel: DirectPanel) => panel.products.find(p => p.id === product)!.quantity;
  assert.equal(stock(sold.body.panel!), 8);
  return {backend, product, sale, stock};
}
const cancel = (backend: ReturnType<typeof open>, id: string, restock: boolean, reason = "Müşteri teslim almadı") =>
  backend.client.direct.save({action: "cancel-sale", id, reason, restock});
const report = async (backend: ReturnType<typeof open>) => {
  const [channels, direct] = await Promise.all([backend.client.channels.list(), backend.client.direct.read()]);
  return salesLineReport(panelReportInput({demo: false, now: start + 60_000, connections: applySharedStock(channels.body.channels!, direct.body.panel!.storeStock),
    direct: direct.body.panel!, entries: [], commissions: []}));
};

test("#106 stoğa dönüşlü iptal 10 → 8 → 10; tekrar ikinci kez eklemez; farklı içerik 409; satış isteğinin tekrarı iptali geri almaz", async () => {
  const {backend, sale, stock, product} = await setup();
  const before = (await report(backend)).rows.find(r => r.shipment.id === sale)!;
  assert.deepEqual([before.state, before.units], ["sale", 2]);
  const first = await cancel(backend, sale, true);
  assert.equal(first.ok, true, JSON.stringify(first.body));
  assert.deepEqual([first.body.repeated, stock(first.body.panel!)], [false, 10]);
  const again = await cancel(backend, sale, true);
  assert.deepEqual([again.ok, again.body.repeated, stock(again.body.panel!)], [true, true, 10], "aynı içerikli tekrar");
  const other = await cancel(backend, sale, false);
  assert.equal(other.status, 409);
  const otherReason = await cancel(backend, sale, true, "Başka neden");
  assert.equal(otherReason.status, 409);
  const panel = (await backend.client.direct.read()).body.panel!;
  assert.equal(stock(panel), 10);
  const order = panel.orders.find(o => o.id === sale)!;
  assert.deepEqual([order.status, order.amount, order.cancellation?.restock, order.cancellation?.reason], ["cancelled", 459, true, "Müşteri teslim almadı"]);
  // Özgün satış isteğinin tekrarı (aynı kimlik ve içerik) satışı yeniden etkinleştirmez, stok düşmez.
  const replay = await backend.client.direct.save({action: "sell", id: sale, source: {channel: "manual", account: directAccount}, currency: "TRY",
    date: today, lines: [{productId: product, units: 2, price: 22950, vatBp: 2000, unitCost: 10000}]});
  assert.equal(replay.ok, true);
  assert.deepEqual([stock(replay.body.panel!), replay.body.panel!.orders.find(o => o.id === sale)!.status], [10, "cancelled"]);
  // Rapor: satır iptal durumunda, adet ve kâr sıfır.
  const row = (await report(backend)).rows.find(r => r.shipment.id === sale)!;
  assert.deepEqual([row.state, row.units ?? 0, row.profit], ["cancelled", 0, 0]);
  assert.equal((await cancel(backend, uuid(99), true)).status, 404, "olmayan satış");
  assert.equal((await backend.client.direct.save({action: "cancel-sale", id: sale, reason: "", restock: true} as never)).status, 400);
});

test("#106 stoğa dönüşsüz iptal 10 → 8 → 8; ciro ve kâr yine 0; sonraki sayımı içeren kullanıcı stoğa eklememeyi seçebilir", async () => {
  const {backend, sale, stock, product} = await setup();
  // Sayım ürünü zaten içeriyor (fiziksel adet 10 sayıldı); kullanıcı stoğa eklememeyi seçer.
  const card = (await backend.client.direct.read()).body.panel!.products.find(p => p.id === product)!;
  const counted10 = await backend.client.direct.save({action: "count-stock", id: product, revision: card.stock!.revision, balance: 8, quantity: 10});
  assert.equal(stock(counted10.body.panel!), 10);
  const done = await cancel(backend, sale, false);
  assert.equal(done.ok, true);
  assert.equal(stock(done.body.panel!), 10, "sayımdaki adet ikinci kez eklenmez");
  const order = done.body.panel!.orders.find(o => o.id === sale)!;
  assert.deepEqual([order.status, order.amount, order.cancellation?.restock], ["cancelled", 459, false]);
  const row = (await report(backend)).rows.find(r => r.shipment.id === sale)!;
  assert.deepEqual([row.state, row.profit], ["cancelled", 0]);
  // Sayımsız senaryo: 10 → 8 → 8.
  const second = await setup();
  const plain = await cancel(second.backend, second.sale, false);
  assert.equal(second.stock(plain.body.panel!), 8);
});

test("#106 eski sayım formu: iptalden sonra bakiye değiştiği için 409; iki farklı ürün tek iptalde birlikte döner", async () => {
  const {backend, sale, stock, product} = await setup();
  const card = (await backend.client.direct.read()).body.panel!.products.find(p => p.id === product)!;
  assert.equal((await cancel(backend, sale, true)).ok, true);
  const stale = await backend.client.direct.save({action: "count-stock", id: product, revision: card.stock!.revision, balance: 8, quantity: 8});
  assert.equal(stale.status, 409, "eski sayım formu güncel bakiyeyi ezmez");
  assert.equal(stock((await backend.client.direct.read()).body.panel!), 10);
  // İki farklı ürünlü satış.
  const other = uuid(11);
  await backend.client.direct.save({action: "add-product", id: other, sku: "KP-107", name: "İkinci ürün", barcode: "", quantity: 5, price: 1000, totalCost: "5000"});
  const two = uuid(21);
  const sold = await backend.client.direct.save({action: "sell", id: two, source: {channel: "manual", account: directAccount}, currency: "TRY", date: today,
    lines: [{productId: product, units: 3, price: 22950, vatBp: 2000, unitCost: 10000}, {productId: other, units: 2, price: 1000, vatBp: 2000, unitCost: null}]});
  assert.equal(sold.ok, true, JSON.stringify(sold.body));
  const q = (panel: DirectPanel, id: string) => panel.products.find(p => p.id === id)!.quantity;
  assert.deepEqual([q(sold.body.panel!, product), q(sold.body.panel!, other)], [7, 3]);
  const back = await cancel(backend, two, true);
  assert.deepEqual([q(back.body.panel!, product), q(back.body.panel!, other)], [10, 5]);
});

test("#106 mağaza stok kaynaklı doğrudan satış: stoğa dönüşte fiziki bağ kullanılır ve bağlı ilan eşitlenir", async () => {
  const backend = open();
  const channels = (await backend.client.channels.list()).body.channels!;
  const shop = channels.find(c => c.channel === "trendyol")!;
  const listing = shop.products.find(p => p.sku === "EV-405" && p.currency === "TRY")!;
  const ev405 = () => backend.client.direct.read().then(r => r.body.panel!.products.find(p => p.sku === "EV-405")!.quantity);
  const before = await ev405();
  const sold = await backend.client.direct.save({action: "sell", id: uuid(30), source: {channel: "trendyol", account: demoAccounts.trendyol},
    currency: "TRY", date: today, lines: [{productId: listing.id, units: 1, price: 46500, vatBp: 2000, unitCost: 22000}]});
  assert.equal(sold.ok, true, JSON.stringify(sold.body));
  assert.equal(await ev405(), before - 1);
  const back = await cancel(backend, uuid(30), true);
  assert.equal(back.ok, true, JSON.stringify(back.body));
  assert.equal(await ev405(), before);
  const synced = (await backend.client.channels.list()).body.channels!.find(c => c.channel === "trendyol")!.products.find(p => p.id === listing.id)!;
  assert.equal(synced.quantity, before, "stok eşitlemesi yalnız stoğa dönüşte ve güncel bakiyeyle");
});

test("#106 iptal edilen satışta fatura ve kargo kilitli; PDF ve kayıtlar okunur kalır", async () => {
  const {backend, sale} = await setup();
  const ff = backend.client.fulfillment!;
  const target = {channel: "manual" as const, account: "", order: sale};
  const number = await ff.save({action: "set-invoice-number", ...target, revision: null, number: "F-106"});
  assert.equal(number.ok, true, JSON.stringify(number.body));
  const pkg = await ff.save({action: "save-package", ...target, id: null, revision: null, delivery: "cargo", carrier: "PTT Kargo", tracking: "PTT106106"});
  assert.equal(pkg.ok, true, JSON.stringify(pkg.body));
  const p = pkg.body.packages!.find(r => r.order === sale)!;
  const pdf = new File([realPdf("Fatura DS") as BlobPart], "fatura.pdf", {type: "application/pdf"});
  const up = await ff.upload(target, number.body.invoices!.find(r => r.order === sale)!.revision, pdf);
  assert.equal(up.ok, true, JSON.stringify(up.body));
  const inv = up.body.invoices!.find(r => r.order === sale)!, url = ff.fileUrl(target);
  assert.ok(url);
  assert.equal((await cancel(backend, sale, false)).ok, true);
  const replace = await ff.upload(target, inv.revision, new File([realPdf("Yeni") as BlobPart], "yeni.pdf", {type: "application/pdf"}));
  assert.equal(replace.status, 409, "iptal sonrası PDF değiştirilemez");
  assert.equal(ff.fileUrl(target), url, "önceki PDF sahibine açık");
  // İptalden önce açılmış formların yazmaları.
  const late = [
    await ff.save({action: "set-invoice-number", ...target, revision: inv.revision, number: "F-107"}),
    await ff.save({action: "save-package", ...target, id: p.id, revision: p.revision, delivery: "cargo", carrier: "PTT Kargo", tracking: "PTT999999"}),
    await ff.save({action: "remove-package", ...target, id: p.id, revision: p.revision}),
    await ff.save({action: "save-package", ...target, id: null, revision: null, delivery: "cargo", carrier: null, tracking: null}),
  ];
  assert.deepEqual(late.map(r => r.status), [409, 409, 409, 409]);
  assert.match(late[0].body.error!, /Satış iptal edildi/);
  const data = (await ff.read()).body;
  const kept = data.invoices!.find(r => r.order === sale)!;
  assert.deepEqual([kept.number, kept.file?.name, kept.revision, data.packages!.find(r => r.order === sale)!.tracking],
    ["F-106", "fatura.pdf", inv.revision, "PTT106106"]);
});

test("#106 inceleme 4898082476: iptal sonrası eşitleme yerel iptalden ayrı; önceki ve başka mağaza çalışması sayılmaz", () => {
  const at = start + 1_000;
  const order = directSaleOrder(record({reason: "İade", at, restock: true}));
  const shop = (channel: Connected["channel"], label: string, sku: string) => ({channel, label, products: [{id: "L-" + label, sku, quantity: 10}]}) as unknown as Connected;
  const shops = [shop("trendyol", "A", "KP-1"), shop("hepsiburada", "B", "KP-1"), shop("n11", "C", "BASKA")];
  const verified = Object.fromEntries(shops.map(c => [JSON.stringify([c.channel, c.label, "L-" + c.label]), {quantity: 10, linked: true}]));
  const status = (stores: StockSyncStatus["stores"], running = false): StockSyncStatus => ({running, finishedAt: at, stores});
  assert.deepEqual(cancelSyncView(directSaleOrder(record({reason: "İade", at, restock: false})), shops, null, verified), {kind: "not-needed"});
  assert.deepEqual(cancelSyncView(order, [shop("n11", "C", "BASKA")], null, verified), {kind: "no-stores"});
  // İptalden önceki "matched" ve ilgisiz mağazanın sonucu bu iptalin başarısı sayılmaz.
  const before = cancelSyncView(order, shops, status([
    {channel: "trendyol", account: "A", state: "matched", detail: "eski", updatedAt: at - 1},
    {channel: "n11", account: "C", state: "matched", detail: "başka", updatedAt: at + 5}]), verified);
  assert.ok(before.kind === "stores");
  assert.deepEqual(before.stores.map(s => [s.account, s.state]), [["A", "not-run"], ["B", "not-run"]]);
  assert.deepEqual([before.complete, before.retry], [false, true]);
  // Bu iptalden sonra: biri başarısız, biri eşitlendi → yeniden deneme yolu açık.
  const failed = cancelSyncView(order, shops, status([
    {channel: "trendyol", account: "A", state: "error", detail: "Mağaza erişimi reddetti.", updatedAt: at + 5},
    {channel: "hepsiburada", account: "B", state: "matched", detail: "1 ilan eşleşiyor.", updatedAt: at + 5}]), verified);
  assert.ok(failed.kind === "stores");
  assert.deepEqual(failed.stores.map(s => [s.state, s.detail]), [["failed", "Mağaza erişimi reddetti."], ["done", "1 ilan eşleşiyor."]]);
  assert.deepEqual([failed.complete, failed.retry], [false, true]);
  const running = cancelSyncView(order, shops, status([], true), verified);
  assert.ok(running.kind === "stores" && !running.retry, "eşitleme sürerken yeniden deneme düğmesi yok");
  const done = cancelSyncView(order, shops, status([
    {channel: "trendyol", account: "A", state: "matched", detail: "", updatedAt: at + 9},
    {channel: "hepsiburada", account: "B", state: "matched", detail: "", updatedAt: at + 9}]), verified);
  assert.ok(done.kind === "stores" && done.complete && !done.retry);
});

test("#106 inceleme 4898177997: iptalden önce 8 okuyan çalışma iptalden sonra matched yazsa da Eşitlendi gösterilmez", () => {
  const at = start + 1_000;
  const order = directSaleOrder(record({reason: "İade", at, restock: true}));
  const listing = (quantity: number) => ({channel: "trendyol", label: "A", products: [{id: "L1", sku: "KP-1", quantity}]}) as unknown as Connected;
  const late: StockSyncStatus = {running: false, finishedAt: at + 50, stores: [{channel: "trendyol", account: "A", state: "matched", detail: "1 ilanın stoğu fiziki adetle eşleşiyor.", updatedAt: at + 40}]};
  const stock = (quantity: number) => ({[JSON.stringify(["trendyol", "A", "L1"])]: {quantity, linked: true}});
  // Mağaza 8 bildiriyor, iptal sonrası fiziki 10: geç gelen matched bu iptalin sonucu değildir.
  const stale = cancelSyncView(order, [listing(8)], late, stock(10));
  assert.ok(stale.kind === "stores");
  assert.deepEqual([stale.stores[0].state, stale.complete, stale.retry], ["waiting", false, true]);
  assert.match(stale.stores[0].detail!, /Mağazada 8 adet, fiziki stok 10 adet/);
  // Mağaza güncel adedi (10) bildirince Eşitlendi.
  const fresh = cancelSyncView(order, [listing(10)], late, stock(10));
  assert.ok(fresh.kind === "stores" && fresh.complete && fresh.stores[0].state === "done");
  // Uygulanmış paylaşımlı stokta mağaza adedi reportedQuantity alanındadır.
  const shared = {channel: "trendyol", label: "A", products: [{id: "L1", sku: "KP-1", quantity: 10, reportedQuantity: 8}]} as unknown as Connected;
  const sharedView = cancelSyncView(order, [shared], late, stock(10));
  assert.ok(sharedView.kind === "stores");
  assert.deepEqual([sharedView.stores[0].state, sharedView.complete, sharedView.retry], ["waiting", false, true]);
});

test("#106 inceleme 4898218480: fiziki veya mağaza adedi doğrulanamazsa Eşitlendi gösterilmez; yeniden kontrol açık", () => {
  const at = start + 1_000;
  const order = directSaleOrder(record({reason: "İade", at, restock: true}));
  const listing = (quantity: number | null) => ({channel: "trendyol", label: "A", products: [{id: "L1", sku: "KP-1", quantity}]}) as unknown as Connected;
  const matched: StockSyncStatus = {running: false, finishedAt: at + 50, stores: [{channel: "trendyol", account: "A", state: "matched", detail: "", updatedAt: at + 40}]};
  const key = JSON.stringify(["trendyol", "A", "L1"]);
  const open = (view: ReturnType<typeof cancelSyncView>, why: string) => {
    assert.ok(view.kind === "stores", why);
    assert.deepEqual([view.stores[0].state, view.complete, view.retry], ["waiting", false, true], why);
    return view.stores[0].detail ?? "";
  };
  assert.match(open(cancelSyncView(order, [listing(8)], matched, {}), "stok satırı eksik"), /doğrulanamadı \(KP-1\)/);
  open(cancelSyncView(order, [listing(8)], matched, {[key]: {quantity: null, linked: true}}), "fiziki adet null");
  open(cancelSyncView(order, [listing(8)], matched, {[key]: {quantity: 8, linked: false}}), "fiziki ürüne bağlı değil");
  open(cancelSyncView(order, [listing(null)], matched, {[key]: {quantity: 10, linked: true}}), "mağaza adedi null");
  open(cancelSyncView(order, [listing(10)], matched, undefined), "stok görünümü yok");
  // Durum yanıtı başarılı ama güncel stok okuması başarısız: eşit görünen eski veri doğrulanmış sayılmaz.
  assert.match(open(cancelSyncView(order, [listing(10)], matched, {[key]: {quantity: 10, linked: true}}, false), "stok okuması başarısız"),
    /henüz doğrulanmadı/);
  // Okuma düzelince Eşitlendi.
  const ok = cancelSyncView(order, [listing(10)], matched, {[key]: {quantity: 10, linked: true}}, true);
  assert.ok(ok.kind === "stores");
  assert.deepEqual([ok.stores[0].state, ok.complete], ["done", true]);
});

test("#106 inceleme 4898178001: mağaza işlemi pending ve çalışma durmuşken durum kontrolü sunulur", () => {
  const at = start + 1_000;
  const order = directSaleOrder(record({reason: "İade", at, restock: true}));
  const shops = [{channel: "trendyol", label: "A", products: [{id: "L1", sku: "KP-1", quantity: 8}]}] as unknown as Connected[];
  const pending = (running: boolean): StockSyncStatus => ({running, finishedAt: at + 5,
    stores: [{channel: "trendyol", account: "A", state: "pending", detail: "Mağaza stok güncellemesini işliyor.", updatedAt: at + 5}]});
  const stock = {[JSON.stringify(["trendyol", "A", "L1"])]: {quantity: 10, linked: true}};
  const idle = cancelSyncView(order, shops, pending(false), stock);
  assert.ok(idle.kind === "stores");
  assert.deepEqual([idle.stores[0].state, idle.check, idle.retry, idle.complete], ["working", true, false, false]);
  const busy = cancelSyncView(order, shops, pending(true), stock);
  assert.ok(busy.kind === "stores" && !busy.check && !busy.retry, "çalışma sürerken düğme yok");
});

test("#106 inceleme: demoda mağaza kaynaklı satış iptali sonrası eşitleme durumu bu iptalden sonra güncellenir; yeniden deneme adedi artırmaz", async () => {
  const backend = open();
  const channels = (await backend.client.channels.list()).body.channels!;
  const listing = channels.find(c => c.channel === "trendyol")!.products.find(p => p.sku === "EV-405" && p.currency === "TRY")!;
  await backend.client.direct.save({action: "sell", id: uuid(40), source: {channel: "trendyol", account: demoAccounts.trendyol},
    currency: "TRY", date: today, lines: [{productId: listing.id, units: 1, price: 46500, vatBp: 2000, unitCost: 22000}]});
  const back = await cancel(backend, uuid(40), true);
  const order = back.body.panel!.orders.find(o => o.id === uuid(40))!;
  const ev = () => backend.client.direct.read().then(r => r.body.panel!.products.find(p => p.sku === "EV-405")!.quantity);
  const qty = await ev();
  const view = cancelSyncView(order, (await backend.client.channels.list()).body.channels!, (await backend.client.stockSync.read(new AbortController().signal)).body,
    (await backend.client.direct.read()).body.panel!.storeStock);
  assert.ok(view.kind === "stores" && view.stores.length >= 1 && view.stores.every(s => s.state !== "not-run"), JSON.stringify(view));
  await backend.client.stockSync.run();
  await backend.client.stockSync.run();
  assert.equal(await ev(), qty, "yeniden deneme adedi ikinci kez eklemez");
  assert.equal((await backend.client.direct.read()).body.panel!.orders.find(o => o.id === uuid(40))!.status, "cancelled");
});


// #106 inceleme 4898262569: gerçek yenileme akışı (reloadPanelStock + CancelSyncTracker) sahte istemciyle.
function refreshFlow() {
  const at = start + 1_000;
  const order = directSaleOrder(record({reason: "İade", at, restock: true}));
  const key = JSON.stringify(["trendyol", "A", "L1"]);
  // Önbellek: fiziki 10, mağaza 10. Güncel durum: fiziki 12 (iptal sonrası), mağaza 10.
  const state = {connections: [{channel: "trendyol", label: "A", products: [{id: "L1", sku: "KP-1", quantity: 10}]}] as unknown as Connected[],
    storeStock: {[key]: {quantity: 10, linked: true}} as DirectPanel["storeStock"]};
  const served = {direct: {status: 200, quantity: 12}, store: 10};
  let gate: Promise<void> | null = null;
  // Çağrı başına kapı: yanıt, istek başladığı andaki veriyle, kapı açılınca döner (geciken eski yanıt).
  const gates: Promise<void>[] = [];
  const counter = {reads: 0};
  const client: StockReloadClient = {
    direct: {read: async () => {
      counter.reads++;
      const snap = {...served.direct};
      const own = gates.shift();
      if (own) await own;
      if (gate) await gate;
      return snap.status === 200
        ? {ok: true, status: 200, body: {panel: {products: [], orders: [], deductions: {}, storeStock: {[key]: {quantity: snap.quantity, linked: true}}} as DirectPanel}}
        : {ok: false, status: snap.status, body: {}};
    }},
    channels: {list: async () => ({ok: true, status: 200, body: {signedIn: true,
      channels: [{channel: "trendyol", label: "A", products: [{id: "L1", sku: "KP-1", quantity: served.store}]}] as unknown as Connected[]}})},
  };
  const apply = {direct: (panel: DirectPanel) => { state.storeStock = panel.storeStock; return true; },
    stores: (channels: Connected[]) => { state.connections = channels; }};
  let finished = at + 50;
  const sync = {
    read: async () => ({ok: true, status: 200, body: {running: false, finishedAt: finished,
      stores: [{channel: "trendyol" as const, account: "A", state: "matched" as const, detail: "", updatedAt: finished}]}}),
    run: async () => { finished += 10; return sync.read(); },
  };
  const tracker = new CancelSyncTracker({sync, changed: () => {},
    refresh: async () => { const r = await reloadPanelStock(client, apply); return r.stores && r.direct; }});
  const view = () => tracker.view(order, state.connections, state.storeStock);
  const hold = () => { let open!: () => void; gates.push(new Promise<void>(r => { open = r; })); return () => open(); };
  return {state, served, tracker, view, counter, hold, finish: () => { finished += 10; }, setGate: (g: Promise<void> | null) => { gate = g; }};
}

test("#106 inceleme 4898262569: fiziki stok 503 ve mağaza 200 iken iptal ekranı Eşitlendi demez; yeniden kontrol açık", async () => {
  const f = refreshFlow();
  f.served.direct.status = 503;
  // Panelin mevcut reloadStock sözleşmesi: mağaza listesi alındığı için true; fiziki stok uygulanmadı.
  const contract = await reloadPanelStock({direct: {read: async () => ({ok: false, status: 503, body: {}})},
    channels: {list: async () => ({ok: true, status: 200, body: {signedIn: true, channels: []}})}}, {direct: () => true, stores: () => {}});
  assert.deepEqual(contract, {stores: true, direct: false});
  await f.tracker.poll(new AbortController().signal);
  const v = f.view();
  assert.ok(v.kind === "stores");
  // Önbellekte fiziki 10 = mağaza 10 olsa da güncel stok uygulanmadığı için doğrulanmış sayılmaz.
  assert.deepEqual([f.tracker.stock, v.stores[0].state, v.complete, v.retry], ["failed", "waiting", false, true]);
  assert.equal(f.state.storeStock[JSON.stringify(["trendyol", "A", "L1"])].quantity, 10, "eski fiziki stok korunur");
  // Sonraki okuma turu stoğu yeniden dener: fiziki 12 gelir, mağaza 10 → hâlâ bekliyor (fark görünür).
  f.served.direct.status = 200;
  await f.tracker.poll(new AbortController().signal);
  const gap = f.view();
  assert.ok(gap.kind === "stores");
  assert.deepEqual([f.tracker.stock, gap.stores[0].state, gap.complete], ["ok", "waiting", false]);
  assert.match(gap.stores[0].detail!, /Mağazada 10 adet, fiziki stok 12 adet/);
  // Yeniden deneme mağazaya 12 yazar; stok iki kaynaktan okununca Eşitlendi.
  f.served.store = 12;
  await f.tracker.retry();
  const done = f.view();
  assert.ok(done.kind === "stores");
  assert.deepEqual([f.tracker.stock, done.stores[0].state, done.complete], ["ok", "done", true]);
});

test("#106 inceleme 4898262569: stok yanıtı gecikirken yeni matched sonucu beklemede kalır", async () => {
  const f = refreshFlow();
  f.served.direct.quantity = 10;
  // İlk doğrulama tamamlanır (fiziki 10, mağaza 10).
  await f.tracker.poll(new AbortController().signal);
  const first = f.view();
  assert.ok(first.kind === "stores" && first.complete);
  // Yeni çalışma biter; stok yanıtı gecikir.
  let release!: () => void;
  f.setGate(new Promise<void>(r => { release = r; }));
  f.served.direct.quantity = 12; f.served.store = 12;
  const pending = f.tracker.retry();
  await new Promise(r => setTimeout(r, 0));
  const waiting = f.view();
  assert.ok(waiting.kind === "stores");
  assert.deepEqual([f.tracker.stock, waiting.stores[0].state, waiting.complete, waiting.retry], ["checking", "waiting", false, true]);
  release(); f.setGate(null);
  await pending;
  const done = f.view();
  assert.ok(done.kind === "stores");
  assert.deepEqual([f.tracker.stock, done.stores[0].state, done.complete], ["ok", "done", true]);
});

const tick = () => new Promise(r => setTimeout(r, 0));

test("#106 inceleme 4898301723: aynı finishedAt ile ikinci yoklama sürmekte olan stok doğrulamasını geçersiz saymaz", async () => {
  const f = refreshFlow();
  f.served.direct.quantity = 10;
  const openA = f.hold();
  // A: ilk yoklama stok isteğini başlatır; yanıt gecikir.
  const a = f.tracker.poll(new AbortController().signal);
  await tick();
  assert.deepEqual([f.tracker.stock, f.counter.reads], ["checking", 1]);
  // B: aynı finishedAt ile ikinci yoklama, ilk stok isteği sürerken başlar; yeni istek açmaz.
  const b = f.tracker.poll(new AbortController().signal);
  await tick();
  assert.deepEqual([f.tracker.stock, f.counter.reads], ["checking", 1], "aynı sonuç için ikinci stok isteği açılmaz");
  // İlk başarılı yanıt gelince doğrulama tamamlanır; iki yoklama da biter.
  openA();
  await Promise.all([a, b]);
  const done = f.view();
  assert.ok(done.kind === "stores");
  assert.deepEqual([f.tracker.stock, done.stores[0].state, done.complete, done.retry], ["ok", "done", true, false]);
  // Aynı sonuçla sonraki yoklama doğrulanmış durumu bozmaz, yeni istek açmaz.
  await f.tracker.poll(new AbortController().signal);
  assert.deepEqual([f.tracker.stock, f.counter.reads], ["ok", 1]);
});

test("#106 inceleme 4898301723: aynı finishedAt ile başarısız okuma sonraki yoklamada yeniden denenir", async () => {
  const f = refreshFlow();
  f.served.direct.status = 503;
  await f.tracker.poll(new AbortController().signal);
  assert.deepEqual([f.tracker.stock, f.counter.reads], ["failed", 1]);
  f.served.direct.status = 200; f.served.direct.quantity = 10;
  await f.tracker.poll(new AbortController().signal);
  const v = f.view();
  assert.ok(v.kind === "stores");
  assert.deepEqual([f.tracker.stock, f.counter.reads, v.complete], ["ok", 2, true]);
});

test("#106 inceleme 4898301723: yeni eşitleme sonucu gelince eski stok yanıtı yeni doğrulamanın üzerine yazmaz", async () => {
  const f = refreshFlow();
  // Eski doğrulama (sonuç 1): başarılı ama eski veri (fiziki 10, mağaza 10); yanıt gecikir.
  f.served.direct.quantity = 10;
  const openOld = f.hold();
  const old = f.tracker.poll(new AbortController().signal);
  await tick();
  // Gerçekten yeni eşitleme sonucu (sonuç 2): yeni doğrulama başlar, o da gecikir.
  f.finish();
  f.served.direct.quantity = 12; f.served.store = 12;
  const openNew = f.hold();
  const fresh = f.tracker.poll(new AbortController().signal);
  await tick();
  assert.deepEqual([f.tracker.stock, f.counter.reads], ["checking", 2]);
  // Eski başarılı yanıt önce gelir: yeni doğrulama hâlâ beklemede, "Eşitlendi" gösterilmez.
  openOld();
  await old;
  const waiting = f.view();
  assert.ok(waiting.kind === "stores");
  assert.deepEqual([f.tracker.stock, waiting.complete, waiting.retry], ["checking", false, true]);
  // Yeni yanıt gelince doğrulama tamamlanır.
  openNew();
  await fresh;
  const done = f.view();
  assert.ok(done.kind === "stores");
  assert.deepEqual([f.tracker.stock, done.stores[0].state, done.complete], ["ok", "done", true]);

  // Ters sıra: yeni sonuç doğrulandıktan sonra gelen eski başarısız yanıt durumu "failed" yapmaz.
  f.served.direct.status = 503;
  const openOld2 = f.hold();
  f.finish();
  const old2 = f.tracker.poll(new AbortController().signal);
  await tick();
  f.finish();
  f.served.direct.status = 200;
  const fresh2 = f.tracker.poll(new AbortController().signal);
  await fresh2;
  assert.equal(f.tracker.stock, "ok");
  openOld2();
  await old2;
  const after = f.view();
  assert.ok(after.kind === "stores");
  assert.deepEqual([f.tracker.stock, after.complete], ["ok", true], "eski başarısız yanıt yeni doğrulamayı ezmez");
});
