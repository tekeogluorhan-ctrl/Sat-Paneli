// #104 Siparişlerde manuel fatura ve kargo: kimlikler, doğrulama, eksik durumları, belge değiştirme sırası, demo kayıtları
// ve ortak gönderim kuyruğu. Ağ, D1 ve R2 kullanılmaz (üretim uçları tests/panel-api.mjs içinde).
import assert from "node:assert/strict";
import test from "node:test";
import {
  channelPackageId, checkCarrier, checkInvoiceNumber, checkPackage, checkTracking, dispatchProblem, emptyFulfillment, fulfillmentTarget,
  invoiceState, orderPackages, orderSiblings, pdfFileProblem, pdfHeaderProblem, replaceFile, rowTracking, safeFileName, targetKey, fileSizeText,
  type FulfillmentData, type FulfillmentTarget,
} from "../lib/commerce/fulfillment";
import { createMemoryFulfillment } from "../lib/commerce/fulfillment-memory";
import { fulfillmentCommand } from "../lib/commerce/panel-commands";
import type { Order } from "../lib/commerce/model";
import { shopShipments } from "../lib/commerce/providers";

const order = (extra: Partial<Order>): Order => ({id: "p1", number: "S-1", channel: "trendyol", account: "Mağaza A", at: 0, status: "shipped",
  amount: 100, currency: "TRY", raw: "", title: "Kupa", sku: "EV-1", ...extra});
/** Gerçek, açılabilir tek sayfalık PDF: nesne konumları ve `startxref` hesaplanır (pdf.js ile açılabildiği doğrulandı). */
function realPdf(text = "Fatura"): Uint8Array {
  const stream = "BT /F1 18 Tf 72 770 Td (" + text.replace(/[()\\]/g, "") + ") Tj ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
  const xref = out.length;
  out += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + offsets.map(n => String(n).padStart(10, "0") + " 00000 n \n").join("");
  out += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return Uint8Array.from(out, c => c.charCodeAt(0));
}
const pdf = (text = "fatura") => realPdf(text);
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
  // İstemci ön kontrolü yalnız ilk baytlara ve boyuta bakar; kayıt için tam dosya denetimi ayrıdır.
  assert.equal(pdfHeaderProblem(pdf().subarray(0, 1024), pdf().length), null);
  assert.equal(pdfHeaderProblem(new TextEncoder().encode("%PDF-"), 5), null, "ön kontrol kesik dosyayı ayırt etmez");
  assert.match(pdfHeaderProblem(new TextEncoder().encode("<html>"), 6)!, /PDF değil/);
  assert.match(pdfHeaderProblem(new Uint8Array(0), 0)!, /boş/);
  assert.match(pdfHeaderProblem(pdf(), 5 * 1024 * 1024 + 1)!, /5 MB/);
  assert.equal(pdfFileProblem(pdf()), null);
  const whole = pdf("Ekim faturası");
  for (const cut of [5, 9, Math.floor(whole.length / 2), whole.length - 8])
    assert.match(pdfFileProblem(whole.subarray(0, cut)) ?? "", /bozuk|PDF değil|boş/, "kesik PDF reddedilir: " + cut + " bayt");
  assert.match(pdfFileProblem(new TextEncoder().encode("%PDF-1.4\nstartxref\n999999\n%%EOF"))!, /bozuk/, "dosya dışını gösteren startxref");
  assert.match(pdfFileProblem(new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"))!, /bozuk/, "çapraz başvurusuz");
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

test("#104 inceleme 4897655026: Shopify gönderileri ayrı kanal paketi; kanalın takip numarası eksik sayılmaz", () => {
  const shop = order({channel: "shopify", id: "gid://shopify/Order/7", number: "#1007", shipments: [
    {id: "gid://shopify/Fulfillment/71", trackingNumber: "1Z0001", carrier: "UPS"}, {id: "gid://shopify/Fulfillment/72"}]});
  const t = fulfillmentTarget(shop);
  assert.deepEqual(orderPackages([shop], emptyFulfillment).map(v => [v.id, v.channelTracking, v.state]),
    [["ch:gid://shopify/Fulfillment/71", "1Z0001", "ok"], ["ch:gid://shopify/Fulfillment/72", null, "missing"]]);
  assert.equal(rowTracking(shop, emptyFulfillment), "missing", "ikinci gönderinin takibi yok");
  const second: FulfillmentData = {...emptyFulfillment, packages: [{...t, id: "ch:gid://shopify/Fulfillment/72", source: "channel", delivery: "cargo",
    carrier: "Aras Kargo", tracking: "ARAS72", revision: "r", updatedAt: 1}]};
  assert.equal(rowTracking(shop, second), "ok");
  assert.equal(rowTracking({...shop, shipments: [{id: "gid://shopify/Fulfillment/71", trackingNumber: "1Z0001"}]}, emptyFulfillment), "ok");
  // Aktarım: Shopify fulfillment kimliği ve ilk dolu takip numarası; gönderisi olmayan siparişte alan yok.
  assert.deepEqual(shopShipments([{id: "gid://shopify/Fulfillment/71", trackingInfo: [{company: null, number: " "}, {company: "UPS", number: "1Z0001"}]},
    {id: "gid://shopify/Fulfillment/72", trackingInfo: []}]),
  [{id: "gid://shopify/Fulfillment/71", trackingNumber: "1Z0001", carrier: "UPS"}, {id: "gid://shopify/Fulfillment/72"}]);
  assert.equal(shopShipments([]), undefined);
  assert.equal(shopShipments(null), undefined);
  // Canlı ayrıntıdaki gönderi (aktarımda yok) de ayrı paket olarak düzenlenir; tekrar eden kimlik tek kez.
  assert.deepEqual(orderPackages([shop], emptyFulfillment, [{id: "gid://shopify/Fulfillment/72", tracking: null, carrier: null},
    {id: "gid://shopify/Fulfillment/73", tracking: "PTT73", carrier: "PTT"}]).map(v => v.channelId),
  ["gid://shopify/Fulfillment/71", "gid://shopify/Fulfillment/72", "gid://shopify/Fulfillment/73"]);
});

test("#104 inceleme 4897700342: aynı Shopify gönderisinde canlı takip esas; sonradan eklenen ve değişen takip; panel kaydı korunur", () => {
  const id = "gid://shopify/Fulfillment/81";
  const shop = order({channel: "shopify", id: "gid://shopify/Order/8", number: "#1008", shipments: [{id, trackingNumber: "OLD-1", carrier: "Aras Kargo"}]});
  const t = fulfillmentTarget(shop);
  const changed = orderPackages([shop], emptyFulfillment, [{id, tracking: "NEW-1", carrier: "UPS"}]);
  assert.deepEqual(changed.map(v => [v.id, v.channelTracking, v.channelCarrier, v.state]), [["ch:" + id, "NEW-1", "UPS", "ok"]], "değişen takip");
  const empty = order({...shop, shipments: [{id}]});
  assert.equal(orderPackages([empty], emptyFulfillment)[0].state, "missing");
  assert.deepEqual(orderPackages([empty], emptyFulfillment, [{id, tracking: "ADDED-1", carrier: "PTT"}]).map(v => [v.channelTracking, v.state]),
    [["ADDED-1", "ok"]], "sonradan eklenen takip eksik sayılmaz");
  const manual: FulfillmentData = {...emptyFulfillment, packages: [{...t, id: "ch:" + id, source: "channel", delivery: "cargo", carrier: "MNG Kargo",
    tracking: "PANEL-1", revision: "r", updatedAt: 1}]};
  const kept = orderPackages([shop], manual, [{id, tracking: "NEW-1", carrier: "UPS"}])[0];
  assert.deepEqual([kept.record?.tracking, kept.record?.carrier, kept.channelTracking], ["PANEL-1", "MNG Kargo", "NEW-1"], "elle girilen kayıt değişmez");
});

test("#104 inceleme 4897700344: ilk beşi takipli, altıncısı takipsiz Shopify siparişi listede tamam görünmez", () => {
  const five = Array.from({length: 5}, (_, i) => ({id: "gid://shopify/Fulfillment/9" + i, trackingNumber: "TRK9" + i}));
  const rows = Array.from({length: 6}, (_, i) => ({id: "gid://shopify/Fulfillment/9" + i, trackingInfo: i < 5 ? [{company: "UPS", number: "TRK9" + i}] : []}));
  const stored = shopShipments(rows)!;
  assert.equal(stored.length, 5, "aktarım ilk beşi saklar");
  const shop = order({channel: "shopify", id: "gid://shopify/Order/9", number: "#1009", shipments: stored, shipmentsMore: true});
  assert.equal(rowTracking(shop, emptyFulfillment), "unverified", "altıncı gönderi bilinmeden tamam sayılmaz");
  assert.equal(rowTracking({...shop, shipments: [...five.slice(0, 4), {id: "gid://shopify/Fulfillment/94"}]}, emptyFulfillment), "missing",
    "bilinen gönderide eksik varsa eksik");
  assert.equal(rowTracking({...shop, shipmentsMore: undefined}, emptyFulfillment), "ok");
  // Detay canlı ayrıntıyla altıncıyı da gösterir: altıncı eksik.
  const live = [...rows.map(r => ({id: r.id, tracking: r.trackingInfo[0]?.number ?? null, carrier: null}))];
  assert.deepEqual(orderPackages([shop], emptyFulfillment, live).map(v => v.state), ["ok", "ok", "ok", "ok", "ok", "missing"]);
});

test("#104 inceleme 4897655030: paketsiz sipariş → panel takibi → kanal paketi gelir; panel kaydı görünür kalır, pakete bağlanmaz", () => {
  for (const channel of ["n11", "hepsiburada"] as const) {
    const before = order({channel, id: channel === "n11" ? "direct:N-9" : JSON.stringify(["H-9", "", "TRY"]), number: channel === "n11" ? "N-9" : "H-9"});
    const t = fulfillmentTarget(before);
    const data: FulfillmentData = {...emptyFulfillment, packages: [{...t, id: "pn:00000000-0000-4000-8000-000000000009", source: "panel", delivery: "cargo",
      carrier: "Yurtiçi Kargo", tracking: "YK123456", revision: "r", updatedAt: 1}]};
    assert.deepEqual(orderPackages([before], data).map(v => [v.source, v.detached]), [["panel", false]]);
    assert.equal(rowTracking(before, data), "ok");
    const after = order({channel, id: channel === "n11" ? "778" : JSON.stringify(["H-9", "PK-1", "TRY"]), number: before.number});
    const views = orderPackages([after], data);
    assert.deepEqual(views.map(v => [v.source, v.detached, v.record?.tracking ?? null]), [["channel", false, null], ["panel", true, "YK123456"]],
      channel + ": panel kaydı kaybolmaz, kanal paketine kendiliğinden bağlanmaz");
    assert.equal(rowTracking(after, data), "missing", channel + ": bağlanmamış panel takibi kanal paketini tamamlamaz");
  }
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
  const stores: Record<string, Pick<Order, "channel" | "id" | "shipments">[]> = {
    [JSON.stringify(["trendyol", "Mağaza A", "S-1"])]: [{channel: "trendyol", id: "pkg-1"}, {channel: "trendyol", id: "pkg-2"}],
    [JSON.stringify(["trendyol", "Mağaza B", "S-1"])]: [{channel: "trendyol", id: "pkg-9"}],
    [JSON.stringify(["shopify", "Shop", "gid://o/1"])]: [{channel: "shopify", id: "gid://o/1"}],
    [JSON.stringify(["shopify", "Shop", "gid://o/2"])]: [{channel: "shopify", id: "gid://o/2",
      shipments: [{id: "gid://shopify/Fulfillment/21", trackingNumber: "1Z21"}, {id: "gid://shopify/Fulfillment/22"}]}],
    [JSON.stringify(["n11", "N", "N-5"])]: [{channel: "n11", id: "direct:N-5"}],
    [JSON.stringify(["manual", "", "sale-1"])]: [{channel: "manual", id: "sale-1"}],
  };
  let n = 0, urls = 0;
  const arrive = (key: string, rows: Pick<Order, "channel" | "id" | "shipments">[]) => { stores[key] = rows; };
  const revoked: string[] = [];
  const store = createMemoryFulfillment({
    orders: (t: FulfillmentTarget) => stores[JSON.stringify([t.channel, t.account, t.order])] ?? [],
    now: () => 1_000 + n, newId: () => "00000000-0000-4000-8000-" + String(++n).padStart(12, "0"),
    objectUrl: () => "blob:demo/" + (++urls), revokeUrl: url => { revoked.push(url); },
  });
  return {store, revoked, arrive};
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
  const whole = pdf("üçüncü");
  const cut = await store.upload(A, withFile.revision, file(whole.subarray(0, Math.floor(whole.length / 2))));
  assert.deepEqual([cut.ok, cut.status], [false, 400], "kesik PDF tam dosya denetiminde reddedilir");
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

test("#104 inceleme: demo kaydında Shopify gönderileri ayrı düzenlenir, siparişe ait olmayan gönderi reddedilir; kanal paketi sonradan gelir", async () => {
  const {store, arrive} = memory();
  const shop: FulfillmentTarget = {channel: "shopify", account: "Shop", order: "gid://o/2"};
  const save = (t: FulfillmentTarget, id: string | null, revision: string | null, tracking: string | null) =>
    store.save({action: "save-package", ...t, id, revision, delivery: "cargo", carrier: null, tracking});
  assert.equal((await save(shop, "ch:gid://shopify/Fulfillment/21", null, "1Z21X")).ok, true);
  const two = await save(shop, "ch:gid://shopify/Fulfillment/22", null, "ARAS22");
  assert.deepEqual(two.body.packages!.map(p => [p.id, p.tracking]), [["ch:gid://shopify/Fulfillment/21", "1Z21X"], ["ch:gid://shopify/Fulfillment/22", "ARAS22"]]);
  assert.equal((await save(shop, "ch:gid://shopify/Fulfillment/99", null, "X1234")).status, 404, "siparişe ait olmayan gönderi");
  assert.equal((await save({...shop, order: "gid://o/1"}, "ch:gid://shopify/Fulfillment/21", null, "X1234")).status, 404, "başka siparişin gönderisi");
  // n11: paketsiz sipariş → panel takibi → kanal paketi gelir: panel kaydı düzenlenebilir ve kaldırılabilir kalır.
  const n11: FulfillmentTarget = {channel: "n11", account: "N", order: "N-5"};
  const panel = (await save(n11, null, null, "YK555555")).body.packages!.find(p => p.channel === "n11")!;
  arrive(JSON.stringify(["n11", "N", "N-5"]), [{channel: "n11", id: "778"}]);
  assert.equal((await save(n11, null, null, "YK666666")).status, 409, "kanal paketi varken yeni panel paketi açılmaz");
  const edited = await save(n11, panel.id, panel.revision, "YK777777");
  assert.equal(edited.ok, true, "mevcut panel kaydı düzenlenir");
  const kept = edited.body.packages!.find(p => p.id === panel.id)!;
  assert.equal((await save(n11, "ch:778", null, "N11-778")).ok, true, "doğru kanal paketine ayrıca girilir");
  assert.equal((await store.save({action: "remove-package", ...n11, id: panel.id, revision: kept.revision})).ok, true, "panel kaydı kaldırılır");
});

