// #104 Siparişlerde manuel fatura ve kargo: kimlikler, doğrulama, eksik durumları, belge değiştirme sırası, demo kayıtları
// ve ortak gönderim kuyruğu. Ağ, D1 ve R2 kullanılmaz (üretim uçları tests/panel-api.mjs içinde).
import assert from "node:assert/strict";
import test from "node:test";
import {
  channelPackageId, checkCarrier, checkInvoiceNumber, checkPackage, checkTracking, dispatchProblem, emptyFulfillment, fulfillmentTarget,
  invoiceState, orderPackages, orderSiblings, pdfProblem, replaceFile, rowTracking, safeFileName, targetKey, fileSizeText,
  type FulfillmentData, type FulfillmentTarget,
} from "../lib/commerce/fulfillment";
import { createMemoryFulfillment } from "../lib/commerce/fulfillment-memory";
import { fulfillmentCommand } from "../lib/commerce/panel-commands";
import type { Order } from "../lib/commerce/model";

const order = (extra: Partial<Order>): Order => ({id: "p1", number: "S-1", channel: "trendyol", account: "Mağaza A", at: 0, status: "shipped",
  amount: 100, currency: "TRY", raw: "", title: "Kupa", sku: "EV-1", ...extra});
const pdf = (text = "fatura") => new TextEncoder().encode("%PDF-1.4\n" + text + "\n%%EOF");
const file = (bytes: Uint8Array, name = "fatura.pdf") => Object.assign(new Blob([bytes as BlobPart], {type: "application/pdf"}), {name});

test("#104 kararlı sipariş kimliği: iki paket aynı sipariş, başka mağazada aynı numara ayrı hedef", () => {
  const a1 = order({id: "pkg-1"}), a2 = order({id: "pkg-2"}), b = order({id: "pkg-9", account: "Mağaza B"});
  assert.equal(targetKey(fulfillmentTarget(a1)), targetKey(fulfillmentTarget(a2)));
  assert.notEqual(targetKey(fulfillmentTarget(a1)), targetKey(fulfillmentTarget(b)));
  assert.deepEqual(orderSiblings(a1, [a1, a2, b]).map(o => o.id), ["pkg-1", "pkg-2"]);
  assert.deepEqual(fulfillmentTarget(order({channel: "shopify", id: "gid://shopify/Order/7", number: "#1001"})),
    {channel: "shopify", account: "Mağaza A", order: "gid://shopify/Order/7"});
  assert.deepEqual(fulfillmentTarget(order({channel: "manual", id: "sale-uuid", number: "DS-1", account: "Fiziki envanter"})),
    {channel: "manual", account: "", order: "sale-uuid"});
});

test("#104 kanal paketi kimliği: Trendyol paketi, n11 paketsiz satır, Hepsiburada paket numarası", () => {
  assert.equal(channelPackageId(order({id: "pkg-1"})), "pkg-1");
  assert.equal(channelPackageId(order({channel: "n11", id: "direct:N-1"})), null);
  assert.equal(channelPackageId(order({channel: "n11", id: "778"})), "778");
  assert.equal(channelPackageId(order({channel: "hepsiburada", id: JSON.stringify(["H-1", "", "TRY"])})), null);
  assert.equal(channelPackageId(order({channel: "hepsiburada", id: JSON.stringify(["H-1", "PK-5", "TRY"])})), JSON.stringify(["H-1", "PK-5", "TRY"]));
  assert.equal(channelPackageId(order({channel: "shopify", id: "gid://x"})), null);
  assert.equal(channelPackageId(order({channel: "manual", id: "s"})), null);
});

test("#104 doğrulama: fatura no, firma, takip no, elden teslim ve PDF", () => {
  assert.deepEqual(checkInvoiceNumber("  ABC 2026/000123 "), {value: "ABC 2026/000123"});
  assert.deepEqual(checkInvoiceNumber("  "), {value: null});
  assert.ok(checkInvoiceNumber("-ABC").error);
  assert.ok(checkInvoiceNumber("A".repeat(65)).error);
  assert.ok(checkInvoiceNumber("ABC<script>").error);
  assert.deepEqual(checkTracking(" 7300 1234 5678 "), {value: "730012345678"});
  assert.ok(checkTracking("12").error);
  assert.ok(checkTracking("ABC_123").error);
  assert.deepEqual(checkCarrier("Yurtiçi Kargo"), {value: "Yurtiçi Kargo"});
  assert.deepEqual(checkPackage({delivery: "handover", carrier: "X", tracking: "bozuk değer"}), {value: {delivery: "handover", carrier: null, tracking: null}});
  assert.deepEqual(checkPackage({delivery: "cargo", carrier: "", tracking: ""}), {value: {delivery: "cargo", carrier: null, tracking: null}});
  assert.equal(pdfProblem(pdf()), null);
  assert.match(pdfProblem(new TextEncoder().encode("<html>"))!, /PDF değil/);
  assert.match(pdfProblem(new Uint8Array(0))!, /boş/);
  assert.match(pdfProblem(pdf(), 5 * 1024 * 1024 + 1)!, /5 MB/);
  assert.equal(safeFileName("C:\\Belgeler\\Fatura Ekim.PDF"), "Fatura Ekim.pdf");
  assert.equal(safeFileName("../<>.pdf"), "fatura.pdf");
  assert.equal(fileSizeText(1536), "1,5 KB");
  const valid = {action: "save-package", channel: "trendyol", account: "Mağaza A", order: "S-1", id: null, revision: null, delivery: "cargo", carrier: null, tracking: null};
  assert.ok(fulfillmentCommand.safeParse(valid).success);
  assert.equal(fulfillmentCommand.safeParse({...valid, channel: "manual"}).success, false, "doğrudan satışta mağaza boş olmalı");
  assert.equal(fulfillmentCommand.safeParse({...valid, account: ""}).success, false, "mağaza siparişinde mağaza zorunlu");
  assert.equal(fulfillmentCommand.safeParse({...valid, id: "pkg-1"}).success, false, "paket kimliği ch:/pn: önekli");
});

test("#104 eksik durumları: fatura siparişe, takip pakete bağlı; elden teslim ve kanal takibi eksik sayılmaz", () => {
  const a = order({id: "pkg-1"}), b = order({id: "pkg-2"}), t = fulfillmentTarget(a);
  const data: FulfillmentData = {...emptyFulfillment, invoices: [{...t, number: "F-1", file: null, revision: "r", updatedAt: 1}],
    packages: [{...t, id: "ch:pkg-1", source: "channel", delivery: "cargo", carrier: "Aras Kargo", tracking: "TRK1234", revision: "r1", updatedAt: 1}]};
  assert.equal(invoiceState([a, b], data), "no-file");
  assert.equal(invoiceState([a, b], emptyFulfillment), "missing");
  assert.equal(invoiceState([order({invoiceNumber: "KANAL-1"})], emptyFulfillment), "no-file", "kanalın doğrulanmış fatura numarası sayılır");
  assert.equal(invoiceState([order({status: "cancelled"})], emptyFulfillment), "none");
  assert.deepEqual([rowTracking(a, data), rowTracking(b, data)], ["ok", "missing"], "ikinci paket ilkinin takibini almaz");
  assert.equal(rowTracking(order({id: "pkg-2", trackingNumber: "KANAL-TRK"}), data), "ok", "kanalın takip numarası eksik sayılmaz");
  const handover: FulfillmentData = {...data, packages: [...data.packages, {...t, id: "ch:pkg-2", source: "channel", delivery: "handover", carrier: null, tracking: null, revision: "r2", updatedAt: 2}]};
  assert.equal(rowTracking(b, handover), "handover");
  // Başka mağazada aynı numara: kayıt oraya geçmez.
  assert.equal(rowTracking(order({id: "pkg-1", account: "Mağaza B"}), data), "missing");
  assert.equal(invoiceState([order({account: "Mağaza B"})], data), "missing");
  // Doğrudan satış: panel paketi yoksa elden teslim; kargolu paket eklenince takip beklenir.
  const sale = order({channel: "manual", id: "sale-1", account: "Fiziki envanter"}), st = fulfillmentTarget(sale);
  assert.equal(rowTracking(sale, emptyFulfillment), "handover");
  const cargo: FulfillmentData = {...emptyFulfillment, packages: [{...st, id: "pn:00000000-0000-4000-8000-000000000001", source: "panel", delivery: "cargo", carrier: null, tracking: null, revision: "r", updatedAt: 1}]};
  assert.equal(rowTracking(sale, cargo), "missing");
  // Paket vermeyen mağaza siparişi (Shopify): panel paketi yoksa takip eksik.
  assert.equal(rowTracking(order({channel: "shopify", id: "gid://o/1"}), emptyFulfillment), "missing");
  assert.equal(rowTracking(order({status: "cancelled"}), emptyFulfillment), "none");
  assert.deepEqual(orderPackages([a, b], data).map(v => [v.id, v.state]), [["ch:pkg-1", "ok"], ["ch:pkg-2", "missing"]]);
});

test("#104 belge değiştirme sırası: yükleme veya kayıt başarısızsa önceki belge kalır, yarım nesne bulunabilir kalır", async () => {
  const run = async (fail: "put" | "conflict" | "commit" | null) => {
    const log: string[] = [];
    const steps = {
      reserve: async (k: string) => { log.push("reserve " + k); },
      put: async (k: string) => { log.push("put " + k); if (fail === "put") throw new Error("R2"); },
      commit: async (k: string) => { log.push("commit " + k); if (fail === "commit") throw new Error("D1"); return fail === "conflict" ? null : {previous: "old"}; },
      release: async (k: string) => { log.push("release " + k); },
      retire: async (k: string) => { log.push("retire " + k); },
    };
    const result = await replaceFile("new", steps).catch(e => "throw " + (e as Error).message);
    return {result, log};
  };
  assert.deepEqual(await run(null), {result: "saved", log: ["reserve new", "put new", "commit new", "retire old"]});
  assert.deepEqual(await run("put"), {result: "throw R2", log: ["reserve new", "put new", "release new"]}, "önceki belgeye dokunulmaz");
  assert.deepEqual(await run("conflict"), {result: "conflict", log: ["reserve new", "put new", "commit new", "release new"]});
  assert.deepEqual(await run("commit"), {result: "throw D1", log: ["reserve new", "put new", "commit new"]},
    "kayıt sonucu bilinmiyorsa yeni nesne silinmez, temizlenecekler listesinde kalır");
});

// Demo bellek kaydı: iki mağaza aynı numara, iki paketli sipariş, doğrudan satış.
function memory() {
  const stores: Record<string, Pick<Order, "channel" | "id">[]> = {
    [JSON.stringify(["trendyol", "Mağaza A", "S-1"])]: [{channel: "trendyol", id: "pkg-1"}, {channel: "trendyol", id: "pkg-2"}],
    [JSON.stringify(["trendyol", "Mağaza B", "S-1"])]: [{channel: "trendyol", id: "pkg-9"}],
    [JSON.stringify(["shopify", "Shop", "gid://o/1"])]: [{channel: "shopify", id: "gid://o/1"}],
    [JSON.stringify(["manual", "", "sale-1"])]: [{channel: "manual", id: "sale-1"}],
  };
  let n = 0, urls = 0;
  const revoked: string[] = [];
  const store = createMemoryFulfillment({
    orders: (t: FulfillmentTarget) => stores[JSON.stringify([t.channel, t.account, t.order])] ?? [],
    now: () => 1_000 + n, newId: () => "00000000-0000-4000-8000-" + String(++n).padStart(12, "0"),
    objectUrl: () => "blob:demo/" + (++urls), revokeUrl: url => { revoked.push(url); },
  });
  return {store, revoked};
}
const A: FulfillmentTarget = {channel: "trendyol", account: "Mağaza A", order: "S-1"};
const B: FulfillmentTarget = {channel: "trendyol", account: "Mağaza B", order: "S-1"};

test("#104 demo: numara ve PDF ayrı kaydedilir; başarısız değiştirmede önceki PDF açılır; yetkisiz ve geçersiz reddedilir", async () => {
  const {store, revoked} = memory();
  const numbered = await store.save({action: "set-invoice-number", ...A, revision: null, number: "F-2026-1"});
  assert.equal(numbered.ok, true, JSON.stringify(numbered.body));
  const first = numbered.body.invoices![0];
  assert.deepEqual([first.number, first.file], ["F-2026-1", null]);
  assert.equal(store.fileUrl(A), null);
  const up = await store.upload(A, first.revision, file(pdf("ilk")));
  assert.equal(up.ok, true);
  const withFile = up.body.invoices![0];
  assert.deepEqual([withFile.number, withFile.file?.name], ["F-2026-1", "fatura.pdf"], "PDF numarayı değiştirmez");
  assert.equal(store.fileUrl(A), "blob:demo/1");
  // Geçersiz dosya ve eski revizyon: önceki belge açılabilir, kayıt değişmez.
  const bad = await store.upload(A, withFile.revision, file(new TextEncoder().encode("<html>")));
  assert.deepEqual([bad.ok, bad.status], [false, 400]);
  const stale = await store.upload(A, first.revision, file(pdf("ikinci")));
  assert.deepEqual([stale.ok, stale.status], [false, 409]);
  assert.equal(store.fileUrl(A), "blob:demo/1");
  assert.deepEqual(revoked, []);
  assert.equal((await store.read()).body.invoices![0].revision, withFile.revision);
  const replaced = await store.upload(A, withFile.revision, file(pdf("ikinci"), "Yeni fatura.pdf"));
  assert.equal(replaced.ok, true);
  assert.equal(store.fileUrl(A), "blob:demo/2");
  assert.deepEqual(revoked, ["blob:demo/1"]);
  // Başka mağazadaki aynı numaralı sipariş ayrı kayıttır; bilinmeyen sipariş reddedilir.
  assert.equal(store.fileUrl(B), null);
  assert.equal((await store.save({action: "set-invoice-number", ...B, revision: null, number: "F-B"})).ok, true);
  assert.deepEqual((await store.read()).body.invoices!.map(r => [r.account, r.number]), [["Mağaza A", "F-2026-1"], ["Mağaza B", "F-B"]]);
  const unknown = await store.upload({...A, order: "BASKA"}, null, file(pdf()));
  assert.deepEqual([unknown.ok, unknown.status], [false, 404]);
  // Numara kaldırılabilir, PDF kalır.
  const cleared = await store.save({action: "set-invoice-number", ...A, revision: replaced.body.invoices![0].revision, number: ""});
  assert.deepEqual([cleared.body.invoices![0].number, cleared.body.invoices![0].file?.name], [null, "Yeni fatura.pdf"]);
});

test("#104 demo: iki paket ayrı takip; kanal paketi varken panel paketi yok; doğrudan satışta kargolu paket; eşzamanlı yazma", async () => {
  const {store} = memory();
  const save = (t: FulfillmentTarget, id: string | null, revision: string | null, delivery: "cargo" | "handover", carrier: string | null, tracking: string | null) =>
    store.save({action: "save-package", ...t, id, revision, delivery, carrier, tracking});
  const p1 = await save(A, "ch:pkg-1", null, "cargo", "Aras Kargo", "TRK0001");
  const p2 = await save(A, "ch:pkg-2", null, "cargo", "MNG Kargo", "TRK0002");
  assert.equal(p2.ok, true);
  assert.deepEqual(p2.body.packages!.map(p => [p.id, p.carrier, p.tracking]), [["ch:pkg-1", "Aras Kargo", "TRK0001"], ["ch:pkg-2", "MNG Kargo", "TRK0002"]]);
  assert.equal((await save(A, "ch:pkg-9", null, "cargo", null, "TRK0009")).status, 404, "başka mağazanın paketi bu siparişe bağlanmaz");
  assert.equal((await save(A, null, null, "cargo", null, null)).status, 409, "kanal paketi varken panel paketi eklenmez");
  // Başka oturum pkg-1'i güncelledi: eski revizyonla yazma 409, güncel kayıt korunur.
  const rev1 = p1.body.packages![0].revision;
  const other = await save(A, "ch:pkg-1", rev1, "cargo", "Aras Kargo", "TRK1111");
  assert.equal(other.ok, true);
  assert.equal((await save(A, "ch:pkg-1", rev1, "cargo", "Aras Kargo", "TRK2222")).status, 409);
  assert.equal((await store.read()).body.packages!.find(p => p.id === "ch:pkg-1")!.tracking, "TRK1111");
  // Shopify: kanal paketi yok, panel paketi eklenir.
  const shop: FulfillmentTarget = {channel: "shopify", account: "Shop", order: "gid://o/1"};
  const added = await save(shop, null, null, "cargo", "UPS", "1Z999AA1012");
  assert.equal(added.ok, true);
  assert.match(added.body.package!, /^pn:/);
  // Doğrudan satış: kargolu paket, sonra elden teslime çevrilir (takip aranmaz) ve kaldırılır.
  const sale: FulfillmentTarget = {channel: "manual", account: "", order: "sale-1"};
  assert.equal((await save(sale, "ch:x", null, "cargo", null, null)).status, 404);
  const cargo = await save(sale, null, null, "cargo", "PTT Kargo", null);
  const rec = cargo.body.packages!.find(p => p.channel === "manual")!;
  const hand = await save(sale, rec.id, rec.revision, "handover", "PTT Kargo", "TRK5555");
  const handRec = hand.body.packages!.find(p => p.id === rec.id)!;
  assert.deepEqual([handRec.delivery, handRec.carrier, handRec.tracking], ["handover", null, null]);
  assert.equal((await store.save({action: "remove-package", ...sale, id: rec.id, revision: rec.revision})).status, 409);
  assert.equal((await store.save({action: "remove-package", ...sale, id: rec.id, revision: handRec.revision})).ok, true);
  assert.equal((await store.save({action: "remove-package", ...A, id: "ch:pkg-1", revision: rev1})).status, 400, "kanal paketi kaldırılamaz");
  assert.equal((await save(sale, null, null, "cargo", null, "AB")).status, 400);
});

test("#104 demo: yinelenen gönderim talebi tek iş; iş doğru mağaza/sipariş/pakete ve revizyona bağlı; yeni revizyon eskisini geçersiz kılar", async () => {
  const {store} = memory();
  const inv = (await store.save({action: "set-invoice-number", ...A, revision: null, number: "F-1"})).body.invoices![0];
  const ask = () => store.save({action: "request-dispatch", ...A, kind: "invoice", package: null, revision: inv.revision});
  const first = await ask(), again = await ask();
  assert.deepEqual([first.ok, first.body.repeated, again.ok, again.body.repeated], [true, false, true, true]);
  assert.equal(first.body.job!.id, again.body.job!.id);
  assert.equal(again.body.jobs!.length, 1, "aynı hedef ve revizyon için tek iş");
  assert.deepEqual([first.body.job!.account, first.body.job!.order, first.body.job!.package, first.body.job!.status], ["Mağaza A", "S-1", null, "queued"]);
  // Paket işi ilgili pakete bağlıdır.
  const pkg = (await store.save({action: "save-package", ...A, id: "ch:pkg-2", revision: null, delivery: "cargo", carrier: "Aras Kargo", tracking: "TRK0002"})).body.packages![0];
  const track = await store.save({action: "request-dispatch", ...A, kind: "tracking", package: "ch:pkg-2", revision: pkg.revision});
  assert.deepEqual([track.body.job!.kind, track.body.job!.package], ["tracking", "ch:pkg-2"]);
  // Yeni revizyon: eski iş "superseded"; eski revizyonla talep 409.
  const next = (await store.save({action: "set-invoice-number", ...A, revision: inv.revision, number: "F-2"})).body;
  assert.equal(next.jobs!.find(j => j.id === first.body.job!.id)!.status, "superseded");
  assert.equal((await ask()).status, 409);
  assert.equal(next.jobs!.find(j => j.kind === "tracking")!.status, "queued", "başka hedefin işi etkilenmez");
  // Gönderilecek bilgi yoksa veya doğrudan satışsa iş açılmaz.
  const sale: FulfillmentTarget = {channel: "manual", account: "", order: "sale-1"};
  assert.equal((await store.save({action: "request-dispatch", ...sale, kind: "invoice", package: null, revision: inv.revision})).status, 422);
  const hand = (await store.save({action: "save-package", ...A, id: "ch:pkg-1", revision: null, delivery: "handover", carrier: null, tracking: null})).body.packages!
    .find(p => p.id === "ch:pkg-1")!;
  assert.equal((await store.save({action: "request-dispatch", ...A, kind: "tracking", package: "ch:pkg-1", revision: hand.revision})).status, 422);
  assert.equal((await store.save({action: "request-dispatch", ...B, kind: "invoice", package: null, revision: inv.revision})).status, 409, "başka mağazada kayıt yok");
  assert.equal(dispatchProblem("invoice", A, {...A, number: null, file: null, revision: "r", updatedAt: 0}), "Gönderilecek fatura numarası veya PDF yok.");
});
