// #114 Satın alma: saf kurallar (normalizasyon, kontrol, önizleme), PDF okuma sonucunun dönüşümü ve statik demonun bellek
// istemcisiyle kabul örneği. Test verileri kişisel veri içermez.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoBackend } from "../demo/demo-backend";
import { directAccount } from "../lib/commerce/direct-sale";
import { istanbulDate } from "../lib/commerce/management";
import { purchaseCommand } from "../lib/commerce/panel-commands";
import {
  docKey, fold, invoiceKey, packageUnit, postedPreview, purchasePreview, purchaseProblems, unitCost,
  type PurchaseDraftInput, type PurchaseLine,
} from "../lib/commerce/purchase";
import { moneyFromText, readSchema, suggestionFromRead, type InvoiceRead } from "../lib/commerce/purchase-read";
import { demoReaderMessage } from "../lib/commerce/purchase-memory";

const uuid = (n: number) => "20000000-0000-4000-8000-" + String(n).padStart(12, "0");
const line = (over: Partial<PurchaseLine> = {}): PurchaseLine => ({id: uuid(900), docName: "Kalem", docCode: "", docUnit: "ADET", units: 1, total: "100",
  match: {product: uuid(1)}, link: null, review: [], product: null, movementId: null, ...over});

test("normalizasyon: Türkçe harf katlama, fatura no anahtarı, tedarikçi anahtarı ve paket birimi", () => {
  assert.equal(fold("  ÇAY  Bardağı İNCE ılık "), "cay bardagi ince ilik");
  assert.equal(invoiceKey("ftr 2026-000001"), invoiceKey("FTR2026000001"));
  assert.equal(invoiceKey("ABC/12"), "ABC12");
  assert.equal(docKey({docCode: " 869 0001 ", docName: "x"}), "code:8690001");
  assert.equal(docKey({docCode: "", docName: "Silikon KAP"}), "name:silikon kap");
  assert.deepEqual(["KOLİ", "Paket", "12'li kutu", "ADET", "KG", "düzine"].map(packageUnit), [true, true, true, false, false, true]);
});

test("birim alış = toplam matrah ÷ adet (yalnız gösterim, kuruşa yuvarlanır)", () => {
  assert.equal(unitCost("150000", 5), "30000");
  assert.equal(unitCost("96000", 8), "12000");
  assert.equal(unitCost("100", 3), "33");
  assert.equal(unitCost("200", 3), "67");
  assert.equal(unitCost(null, 3), null);
  assert.equal(unitCost("100", 0), null);
});

test("kabul örneği önizlemesi: 10/6.000 + 5/1.500 → 15/7.500/500; yeni ürün 8/960/120; aynı ürünün iki satırı tek etki", () => {
  const balances = new Map([[uuid(1), {units: 10, value: "600000", costState: "known" as const, revision: uuid(50)}]]);
  const items = purchasePreview([
    line({id: uuid(901), units: 2, total: "60000", product: {id: uuid(1), name: "Cam kavanoz 1 L", sku: "CK-100", barcode: "", variant: ""}}),
    line({id: uuid(902), units: 3, total: "90000"}),
    line({id: uuid(903), units: 8, total: "96000", match: {new: {id: uuid(2), name: "Silikon saklama kabı", sku: "SSK-750", barcode: "", variant: "750 ml"}}}),
  ], balances);
  assert.deepEqual(items.map(i => [i.productId, i.lines.length, i.units, i.total, i.revision, i.before, i.after]), [
    [uuid(1), 2, 5, "150000", uuid(50), {units: 10, value: "600000", costState: "known", average: "60000"}, {units: 15, value: "750000", costState: "known", average: "50000"}],
    [uuid(2), 1, 8, "96000", null, {units: 0, value: "0", costState: "known", average: null}, {units: 8, value: "96000", costState: "known", average: "12000"}],
  ]);
  // Bağlanan satır stok etkisi taşımaz.
  const linked = purchasePreview([line({units: 5, total: "150000", link: uuid(70)})], balances);
  assert.deepEqual([linked[0].linked, linked[0].after!.units], [5, 10]);
  // Maliyetsiz stoklu kartta ortalama bekler (mevcut defter kuralı).
  const unknown = purchasePreview([line({units: 5, total: "150000"})], new Map([[uuid(1), {units: 4, value: null, costState: "unknown" as const, revision: uuid(51)}]]));
  assert.deepEqual(unknown[0].after, {units: 9, value: null, costState: "unknown", average: null});
});

test("kontrol: eksik bilgi, tutar uyuşmazlığı, döviz, PDF ve işaretler onayı kapatır; bir satır atlanamaz", () => {
  const base: Pick<PurchaseDraftInput, "supplierId" | "invoiceNo" | "invoiceDate" | "currency" | "stockTotal" | "review" | "lines"> = {
    supplierId: uuid(3), invoiceNo: "A-1", invoiceDate: "2026-12-01", currency: "TRY", stockTotal: "246000", review: [],
    lines: [line({units: 5, total: "150000"}), line({id: uuid(904), units: 8, total: "96000"})]};
  assert.deepEqual(purchaseProblems(base, {hasFile: true}), []);
  const texts = (p: Partial<typeof base>, hasFile = true) => purchaseProblems({...base, ...p}, {hasFile}).map(x => x.text);
  assert.match(texts({}, false).join(), /PDF/);
  assert.match(texts({stockTotal: "250000"}).join(), /uyuşmuyor/);
  assert.match(texts({stockTotal: null}).join(), /toplam matrahını/);
  assert.match(texts({currency: "EUR"}).join(), /TRY/);
  assert.match(texts({supplierId: null, invoiceNo: " ", invoiceDate: null}).join(), /Satıcıyı.*Fatura numarasını.*Fatura tarihini/);
  assert.match(texts({review: ["invoiceNo"]}).join(), /Fatura no kontrol gerekli/);
  assert.match(texts({lines: [base.lines[0], line({id: uuid(905), match: null, units: null, total: null, review: ["unit"]})], stockTotal: "150000"}).join(),
    /Gelen adedi.*Toplam matrahı.*Panel ürününü.*Koli/);
  assert.match(texts({lines: []}).join(), /En az bir stok satırı/);
});

test("PDF okuma sonucu: tutar biçimleri, stok dışı kalemler, koli işareti ve belirsiz alanlar", () => {
  assert.deepEqual(["1.500,00", "1500.00", "1,500.00", "1.500", "960", "12,5", "₺ 2.460,00", "abc", "1.2.3,456", null].map(moneyFromText),
    ["150000", "150000", "150000", "150000", "96000", "1250", "246000", null, null, null]);
  const f = (value: string | null, sure = true) => ({value, sure, page: 1});
  const read: InvoiceRead = {supplierName: f("Örnek Tedarik"), supplierTaxNo: f("123 456 7890"), invoiceNo: f("A-1"), invoiceDate: f("2026-12-01"),
    currency: f("TL"), stockNetTotal: f("2.460,00"), warnings: ["2. sayfa kısmen okunamıyor"], lines: [
      {kind: "stock", name: "Kavanoz", code: "869", unit: "ADET", quantity: 5, netTotal: "1500.00", vatRate: 20, sure: true, page: 1, note: ""},
      {kind: "stock", name: "Silikon kap", code: "", unit: "KOLİ", quantity: 1, netTotal: "960.00", vatRate: 20, sure: true, page: 2, note: ""},
      {kind: "stock", name: "Bulanık", code: "", unit: "ADET", quantity: 2.5, netTotal: null, vatRate: null, sure: false, page: 2, note: ""},
      {kind: "service", name: "Kargo", code: "", unit: "", quantity: 1, netTotal: "90.00", vatRate: 20, sure: true, page: 2, note: ""},
      {kind: "subtotal", name: "Nakli yekün", code: "", unit: "", quantity: null, netTotal: "1500.00", vatRate: null, sure: true, page: 2, note: ""},
      {kind: "discount", name: "İskonto", code: "", unit: "", quantity: null, netTotal: "10.00", vatRate: null, sure: true, page: 2, note: ""}]};
  assert.equal(readSchema.safeParse(read).success, true);
  const s = suggestionFromRead(read);
  assert.deepEqual([s.supplierName, s.supplierTaxNo, s.invoiceNo, s.currency, s.stockTotal, s.review], ["Örnek Tedarik", "1234567890", "A-1", "TRY", "246000", []]);
  assert.deepEqual(s.lines.map(l => [l.docName, l.units, l.total, l.review.sort()]), [
    ["Kavanoz", 5, "150000", []], ["Silikon kap", 1, "96000", ["unit"]], ["Bulanık", null, null, ["total", "units"]]]);
  assert.deepEqual(s.skipped.map(x => x.kind), ["service", "subtotal", "discount"]);
  assert.deepEqual(s.pages.lines, [1, 2, 2]);
  // Belirsiz kritik başlık alanları tahminle doldurulmaz, işaretlenir.
  const unsure = suggestionFromRead({...read, invoiceNo: f(null, false), invoiceDate: f("01.12.2026"), currency: f("TRY", false), supplierName: f("X", false)});
  assert.deepEqual(unsure.review.sort(), ["currency", "invoiceDate", "invoiceNo", "supplier"]);
  assert.equal(unsure.invoiceDate, null);
  assert.equal(readSchema.safeParse({...read, lines: [{...read.lines[0], kind: "yorum"}]}).success, false, "şemaya uymayan çıktı reddedilir");
});

test("komut şeması: platform yalnız internet alımında; satır tekrarı ve geçersiz tutar reddedilir", () => {
  const draft = {id: uuid(10), revision: null, source: "online", platform: "trendyol", supplierId: null, invoiceNo: "", invoiceDate: null, purchaseDate: null,
    deliveredDate: null, currency: "TRY", stockTotal: null, waybillNo: null, waybillDate: null, review: [], lines: []};
  assert.equal(purchaseCommand.safeParse({action: "save-draft", draft}).success, true);
  assert.equal(purchaseCommand.safeParse({action: "save-draft", draft: {...draft, platform: null}}).success, false);
  assert.equal(purchaseCommand.safeParse({action: "save-draft", draft: {...draft, source: "offline"}}).success, false);
  const l = {id: uuid(11), docName: "a", docCode: "", docUnit: "", units: 1, total: "1,5", match: null, link: null, review: []};
  assert.equal(purchaseCommand.safeParse({action: "save-draft", draft: {...draft, lines: [l]}}).success, false, "kuruş metni");
  assert.equal(purchaseCommand.safeParse({action: "save-draft", draft: {...draft, lines: [{...l, total: "150"}, {...l, total: "150"}]}}).success, false, "aynı satır kimliği");
  assert.equal(purchaseCommand.safeParse({action: "save-supplier", id: uuid(12), name: "X", taxNo: "12"}).success, false, "vergi no 10-11 hane");
});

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
  out += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return Uint8Array.from(out, c => c.charCodeAt(0));
}

test("demo: aynı faturada mevcut ve yeni ürün tek onayla; tekrar onay ikinci giriş yazmaz; sonraki 2 adet satış 1.000 TL; geçmiş", async () => {
  const start = Date.now();
  const b = createDemoBackend(start, () => Date.now());
  const p = b.client.purchases!;
  const card = uuid(20), fresh = uuid(21), inv = uuid(22);
  assert.equal((await b.client.direct.save({action: "add-product", id: card, sku: "CK-100", name: "Cam kavanoz 1 L", barcode: "", quantity: 10, price: 50000, totalCost: "600000"})).ok, true);
  const supplier = (await p.save({action: "save-supplier", id: uuid(23), name: "Örnek Tedarik", taxNo: null})).body.supplier!;
  const draft = {id: inv, revision: null, source: "offline", platform: null, supplierId: supplier.id, invoiceNo: "A-77", invoiceDate: "2026-12-01",
    purchaseDate: "2026-12-01", deliveredDate: "2026-12-02", currency: "TRY", stockTotal: "246000", waybillNo: null, waybillDate: null, review: [],
    lines: [{id: uuid(24), docName: "Büyük kapaklı cam kavanoz", docCode: "", docUnit: "ADET", units: 5, total: "150000", match: {product: card}, link: null, review: []},
      {id: uuid(25), docName: "Silikon saklama kabı 750 ml", docCode: "", docUnit: "ADET", units: 8, total: "96000",
        match: {new: {id: fresh, name: "Silikon saklama kabı 750 ml", sku: "SSK-750", barcode: "", variant: "750 ml"}}, link: null, review: []}]};
  let r = await p.save({action: "save-draft", draft});
  assert.equal(r.ok, true, JSON.stringify(r.body));
  assert.equal((await b.client.direct.read()).body.panel!.products.find(x => x.id === card)!.quantity, 10, "taslak stoğu değiştirmez");
  // Arama: ilk 20, tam SKU üstte
  const found = (await p.search("ck-100", 0)).body.items!;
  assert.deepEqual([found[0].sku, found[0].exact], ["CK-100", true]);
  r = await p.upload(inv, "invoice", r.body.purchase!.revision, new File([realPdf("Fatura A-77") as BlobPart], "fatura.pdf", {type: "application/pdf"}));
  assert.equal(r.ok, true, JSON.stringify(r.body));
  assert.equal((await p.upload(inv, "invoice", r.body.purchase!.revision, new File([new Uint8Array([37, 80, 68, 70, 45])], "kesik.pdf"))).status, 400, "bozuk PDF");
  assert.deepEqual([(await p.read(inv)).status, (await p.read(inv)).body.error], [503, demoReaderMessage], "demoda okuma yok, manuel yol");
  const check = (await p.check(inv)).body.check!;
  assert.deepEqual(check.problems, []);
  assert.equal(check.nearby.length, 1, "kart açılışı elle giriş sayılır");
  const post = {action: "post", id: inv, revision: r.body.purchase!.revision, stock: {[card]: check.items.find(i => i.productId === card)!.revision!}, acknowledge: true};
  r = await p.save(post);
  assert.deepEqual([r.ok, r.body.repeated], [true, false], JSON.stringify(r.body));
  assert.equal((await p.save(post)).body.repeated, true, "çift tıklama");
  const panel = (await b.client.direct.read()).body.panel!;
  const ck = panel.products.find(x => x.id === card)!, ssk = panel.products.find(x => x.id === fresh)!;
  assert.deepEqual([ck.quantity, ck.stock?.value, ck.unitCost, ssk.quantity, ssk.stock?.value, ssk.unitCost], [15, "750000", 50000, 8, "96000", 12000]);
  const sold = await b.client.direct.save({action: "sell", id: uuid(26), source: {channel: "manual", account: directAccount}, currency: "TRY",
    date: istanbulDate(Date.now()), lines: [{productId: card, units: 2, price: 60000, vatBp: 0}]});
  const alloc = sold.body.panel!.stock!.allocations.find(a => a.ref === uuid(26))!;
  assert.deepEqual([alloc.state, alloc.cost], ["final", "100000"]);
  const history = (await p.history({product: card})).body.rows!;
  assert.deepEqual(history.map(h => [h.supplierName, h.invoiceNo, h.docName, h.units, h.total]), [["Örnek Tedarik", "A-77", "Büyük kapaklı cam kavanoz", 5, "150000"]]);
  assert.ok((await p.history({q: "silikon"})).body.rows!.length === 1);
  // Mükerrer fatura
  const dup = {...draft, id: uuid(27), invoiceNo: "a 77", lines: [{...draft.lines[0], id: uuid(28)}], stockTotal: "150000"};
  r = await p.save({action: "save-draft", draft: dup});
  r = await p.upload(uuid(27), "invoice", r.body.purchase!.revision, new File([realPdf("A 77") as BlobPart], "f.pdf"));
  const dc = (await p.check(uuid(27))).body.check!;
  assert.ok(dc.duplicate);
  assert.equal((await p.save({action: "post", id: uuid(27), revision: r.body.purchase!.revision, stock: {[card]: dc.items[0].revision!}, acknowledge: true})).status, 409);
  assert.equal((await b.client.direct.read()).body.panel!.products.find(x => x.id === card)!.quantity, 13, "mükerrer fatura stok eklemez");
});

test("işlenmiş fatura yeniden önizlenmez (yayın bulgusu DEMO-115-001): EV-405 34 / 7.480 + 5 / 1.500 → 34 → 39, 8.980 TL, 230,26 TL; tek hareket; tekrar onay bakiyeyi değiştirmez", async () => {
  const b = createDemoBackend(Date.now(), () => Date.now());
  const p = b.client.purchases!;
  const ev = (await b.client.direct.read()).body.panel!.products.find(x => x.sku === "EV-405")!;
  assert.deepEqual([ev.quantity, ev.stock?.value], [34, "748000"]);
  const supplier = (await p.save({action: "save-supplier", id: uuid(60), name: "Demo Tedarik", taxNo: null})).body.supplier!;
  const inv = uuid(61);
  let r = await p.save({action: "save-draft", draft: {id: inv, revision: null, source: "offline", platform: null, supplierId: supplier.id, invoiceNo: "DEMO-115-001",
    invoiceDate: "2026-12-13", purchaseDate: null, deliveredDate: null, currency: "TRY", stockTotal: "150000", waybillNo: null, waybillDate: null, review: [],
    lines: [{id: uuid(62), docName: "Amber kokulu mum", docCode: "", docUnit: "ADET", units: 5, total: "150000", match: {product: ev.id}, link: null, review: []}]}});
  r = await p.upload(inv, "invoice", r.body.purchase!.revision, new File([realPdf("DEMO-115-001") as BlobPart], "f.pdf"));
  const draft = (await p.check(inv)).body.check!;
  const side = (s: {units: number; value: string | null; average: string | null} | null) => s && [s.units, s.value, s.average];
  assert.deepEqual([side(draft.items[0].before), side(draft.items[0].after)], [[34, "748000", "22000"], [39, "898000", "23026"]], "onay önizlemesi");
  const post = {action: "post", id: inv, revision: r.body.purchase!.revision, stock: {[ev.id]: draft.items[0].revision!}, acknowledge: true};
  r = await p.save(post);
  assert.equal(r.ok, true, JSON.stringify(r.body));
  const shown = r.body.check!.items[0];
  assert.deepEqual([side(shown.before), side(shown.after)], [[34, "748000", "22000"], [39, "898000", "23026"]], "onay yanıtında işlenmiş görünüm 34 → 39");
  const reopened = (await p.check(inv)).body.check!.items[0];
  assert.deepEqual([side(reopened.before), side(reopened.after), reopened.revision], [[34, "748000", "22000"], [39, "898000", "23026"], null],
    "yeniden açılan işlenmiş fatura 39 → 44 göstermez");
  const repeated = await p.save(post);
  assert.equal(repeated.body.repeated, true);
  assert.deepEqual(side(repeated.body.check!.items[0].after), [39, "898000", "23026"]);
  const after = (await b.client.direct.read()).body.panel!.products.find(x => x.id === ev.id)!;
  assert.deepEqual([after.quantity, after.stock?.value, after.unitCost], [39, "898000", 23026], "tekrar onayda bakiye değişmedi");
  const moves = (await b.client.direct.movements!(ev.id, null)).body.items!.filter(m => m.sourceType === "purchase");
  assert.deepEqual(moves.map(m => [m.units, m.value, m.unitsAfter, m.valueAfter]), [[5, "150000", 39, "898000"]], "tek stok hareketi");
  const history = (await p.history({product: ev.id})).body.rows!;
  assert.deepEqual(history.map(h => [h.invoiceNo, h.units, h.total]), [["DEMO-115-001", 5, "150000"]], "alış geçmişinde tek satır");
  // Sonraki satış işlenmiş faturanın görünümünü değiştirmez (tarihî değerler).
  await b.client.direct.save({action: "sell", id: uuid(63), source: {channel: "manual", account: directAccount}, currency: "TRY", date: istanbulDate(Date.now()),
    lines: [{productId: ev.id, units: 2, price: 46500, vatBp: 2000}]});
  assert.deepEqual(side((await p.check(inv)).body.check!.items[0].after), [39, "898000", "23026"]);
});

test("işlenmiş fatura (#117): yalnız faturanın yazdığı hareketler; bağlı elle giriş yeni etki değil; önce kesin değilse gösterilmez", () => {
  const mv = (id: string, seq: number, units: number, value: string | null, unitsAfter: number, valueAfter: string | null) =>
    ({id, productId: uuid(1), seq, units, value, unitsAfter, valueAfter, stateAfter: "known" as const});
  const manual = mv(uuid(70), 5, 3, "30000", 13, "130000"), prior = mv(uuid(71), 6, 2, "20000", 15, "150000"), own = mv(uuid(72), 7, 2, "20000", 17, "170000");
  const lines = [line({id: uuid(73), units: 3, total: "30000", link: manual.id, movementId: manual.id}), line({id: uuid(74), units: 2, total: "20000", movementId: own.id})];
  const [mixed] = postedPreview(lines, [manual, own], new Map([[uuid(1), prior]]));
  assert.deepEqual([mixed.before?.units, mixed.before?.value, mixed.after?.units, mixed.after?.value, mixed.linked, mixed.effect], [15, "150000", 17, "170000", 3, undefined],
    "karma: 15 → 17 (bağlı 3 adet karışmaz)");
  const [none] = postedPreview([line({id: uuid(75), units: 3, total: "30000", link: manual.id, movementId: manual.id}),
    line({id: uuid(76), units: 2, total: "20000", link: prior.id, movementId: prior.id})], [manual, prior], new Map());
  assert.deepEqual([none.effect, none.before, none.after], ["none", null, null], "yalnız bağlı satırlar: yeni stok etkisi yok");
  const [unknown] = postedPreview(lines, [own], new Map());
  assert.deepEqual([unknown.before, unknown.after?.units], [null, 17], "önceki hareket bulunamazsa önce tahmin edilmez");
  const [gap] = postedPreview(lines, [own], new Map([[uuid(1), manual]]));
  assert.equal(gap.before, null, "önceki hareket bitişik değilse kullanılmaz");
  const [first] = postedPreview([line({id: uuid(77), units: 8, total: "96000", movementId: uuid(78)})], [{...mv(uuid(78), 1, 8, "96000", 8, "96000")}], new Map([[uuid(1), null]]));
  assert.deepEqual([first.before?.units, first.before?.value, first.after?.units], [0, "0", 8], "kartın ilk hareketi: önce 0");
});

test("demo (#117): stok 15, bağlı eski giriş 3 + yeni giriş 2 → 15 → 17; iki bağlı eski giriş → yeni stok etkisi yok; tekrar onay ve satış değiştirmez", async () => {
  const b = createDemoBackend(Date.now(), () => Date.now());
  const p = b.client.purchases!;
  const card = uuid(80);
  assert.equal((await b.client.direct.save({action: "add-product", id: card, sku: "MX-1", name: "Karma kap", barcode: "", quantity: 12, price: 50000, totalCost: "120000"})).ok, true);
  const addStock = async (units: number, total: string) => {
    const c = (await b.client.direct.read()).body.panel!.products.find(x => x.id === card)!, req = crypto.randomUUID();
    assert.equal((await b.client.direct.save({action: "add-stock", id: card, revision: c.stock!.revision, requestId: req, units, totalCost: total})).ok, true);
    return (await b.client.direct.movements!(card, null)).body.items![0].id;
  };
  const m3 = await addStock(3, "30000");
  const supplier = (await p.save({action: "save-supplier", id: uuid(81), name: "Karma Tedarik", taxNo: null})).body.supplier!;
  const pdf = () => new File([realPdf("MX") as BlobPart], "f.pdf");
  const postInvoice = async (id: string, no: string, lines: unknown[], total: string) => {
    let r = await p.save({action: "save-draft", draft: {id, revision: null, source: "offline", platform: null, supplierId: supplier.id, invoiceNo: no, invoiceDate: "2026-12-13",
      purchaseDate: null, deliveredDate: null, currency: "TRY", stockTotal: total, waybillNo: null, waybillDate: null, review: [], lines}});
    assert.equal(r.ok, true, JSON.stringify(r.body));
    r = await p.upload(id, "invoice", r.body.purchase!.revision, pdf());
    const c = (await p.check(id)).body.check!;
    assert.deepEqual(c.problems, []);
    const post = {action: "post", id, revision: r.body.purchase!.revision, stock: {[card]: c.items[0].revision!}, acknowledge: true};
    r = await p.save(post);
    assert.equal(r.ok, true, JSON.stringify(r.body));
    return post;
  };
  const view = async (id: string) => { const i = (await p.check(id)).body.check!.items[0];
    return [i.effect ?? null, i.before?.units ?? null, i.before?.value ?? null, i.after?.units ?? null, i.after?.value ?? null, i.linked]; };
  const mixed = uuid(82);
  const mixedPost = await postInvoice(mixed, "MX-1", [
    {id: uuid(83), docName: "Eski giriş", docCode: "", docUnit: "ADET", units: 3, total: "30000", match: {product: card}, link: m3, review: []},
    {id: uuid(84), docName: "Yeni giriş", docCode: "", docUnit: "ADET", units: 2, total: "20000", match: {product: card}, link: null, review: []}], "50000");
  assert.deepEqual(await view(mixed), [null, 15, "150000", 17, "170000", 3], "karma işlenmiş fatura: 15 → 17");
  const purchaseMoves = async () => (await b.client.direct.movements!(card, null)).body.items!.filter(m => m.sourceType === "purchase");
  assert.equal((await purchaseMoves()).length, 1, "yalnız yeni giriş hareket yazdı");
  // İki eski elle giriş bağlı, yeni giriş yok → yeni stok etkisi yok.
  const a1 = await addStock(1, "10000"), a2 = await addStock(4, "40000");
  const linkedOnly = uuid(85);
  await postInvoice(linkedOnly, "MX-2", [
    {id: uuid(86), docName: "Eski 1", docCode: "", docUnit: "ADET", units: 1, total: "10000", match: {product: card}, link: a1, review: []},
    {id: uuid(87), docName: "Eski 2", docCode: "", docUnit: "ADET", units: 4, total: "40000", match: {product: card}, link: a2, review: []}], "50000");
  assert.deepEqual(await view(linkedOnly), ["none", null, null, null, null, 5], "yalnız bağlı satırlar: sıfır yeni stok etkisi");
  assert.equal((await purchaseMoves()).length, 1, "bağlı faturada hareket yok");
  // Tekrar onay ve sonraki satış tarihî sonucu değiştirmez.
  assert.equal((await p.save(mixedPost)).body.repeated, true);
  await b.client.direct.save({action: "sell", id: uuid(88), source: {channel: "manual", account: directAccount}, currency: "TRY", date: istanbulDate(Date.now()),
    lines: [{productId: card, units: 2, price: 60000, vatBp: 0}]});
  assert.deepEqual(await view(mixed), [null, 15, "150000", 17, "170000", 3]);
  assert.equal((await b.client.direct.read()).body.panel!.products.find(x => x.id === card)!.quantity, 20, "12 + 3 + 2 + 1 + 4 − 2");
});
