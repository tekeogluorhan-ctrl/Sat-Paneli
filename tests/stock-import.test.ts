// #100 Excel'den stok yükleme: .xlsx okuma/yazma, satır doğrulaması, önizleme, onaylanan planın yazımı ve yeniden denemesi.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateRawSync } from "node:zlib";
import { createDemoBackend } from "../demo/demo-backend";
import { directCommand } from "../lib/commerce/panel-commands";
import {
  chunks, importChunk, importPlan, maxImportRows, previewCounts, previewImport, readStockFile, stockTemplate, type SheetLine,
} from "../lib/commerce/stock-import";
import { readXlsx, writeXlsx } from "../lib/commerce/xlsx";

const start = Date.UTC(2026, 11, 11, 9);
const open = () => createDemoBackend(start, () => start + 60_000);
let n = 0;
const uuid = () => "20000000-0000-4000-8000-" + String(++n).padStart(12, "0");

/** Excel'in yazdığı gibi sıkıştırılmış (deflate) .xlsx: paylaşılan metinler, sayı, formül ve str hücreleri. */
function excelFile(rows: string, strings: string[]) {
  const files: [string, string][] = [
    ["[Content_Types].xml", "<Types/>"],
    ["xl/workbook.xml", `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Stok" sheetId="1" r:id="rId3"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId3" Target="worksheets/sayim.xml"/></Relationships>`],
    ["xl/sharedStrings.xml", `<sst>${strings.map(s => `<si><t>${s.replace(/&/g, "&amp;")}</t></si>`).join("")}</sst>`],
    ["xl/worksheets/sayim.xml", `<worksheet><sheetData>${rows}</sheetData></worksheet>`],
  ];
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, xml] of files) {
    const data = Buffer.from(xml), packed = deflateRawSync(data), nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const head = Buffer.alloc(46); head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(8, 10);
    head.writeUInt32LE(crc32(data), 16); head.writeUInt32LE(packed.length, 20); head.writeUInt32LE(data.length, 24); head.writeUInt16LE(nameBytes.length, 28); head.writeUInt32LE(offset, 42);
    parts.push(local, nameBytes, packed); central.push(head, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}
const s = (ref: string, i: number) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
const num = (ref: string, v: string) => `<c r="${ref}"><v>${v}</v></c>`;
const header = `<row r="1">${s("A1", 0)}${s("B1", 1)}${s("C1", 2)}${s("D1", 3)}</row>`;
const head = ["SKU", "Ürün adı", "Barkod", "Fiziki stok adedi"];

async function lines(data: Uint8Array): Promise<SheetLine[]> {
  const read = await readStockFile(data);
  assert.ok("lines" in read, "error" in read ? read.error : "");
  return read.lines;
}

test("şablon: SKU ve barkod metin; baştaki sıfır, sayımsız kartın boş adedi ve özel karakterler korunur", async () => {
  const file = stockTemplate([
    {sku: "EV-405", name: "Amber kokulu mum & <kutu>", barcode: "0869000000405", quantity: 34, countedAt: start},
    {sku: "00123", name: "Yeni kart", barcode: "", quantity: 0, countedAt: null},
  ]);
  const rows = await readXlsx(file, 10);
  assert.deepEqual([...rows[0].cells.values()].map(c => c.text), head);
  const read = await lines(file);
  assert.deepEqual(read.map(l => [l.row, l.sku, l.name, l.barcode, l.quantity]),
    [[2, "00123", "Yeni kart", "", null], [3, "EV-405", "Amber kokulu mum & <kutu>", "0869000000405", 34]]);
  assert.match(read[0].problems.join(), /adedi boş/);
  // Aynı kartlar aynı baytları verir (zaman damgası yok).
  assert.deepEqual(stockTemplate([{sku: "A", name: "A", barcode: "", quantity: 1, countedAt: 1}]), stockTemplate([{sku: "A", name: "A", barcode: "", quantity: 1, countedAt: 1}]));
});

test("Excel dosyası: sıkıştırılmış parçalar, paylaşılan metin, sayı hücresi ve satır atlama okunur", async () => {
  const strings = [...head, "EV-405", "0123456789012", "Yeni bardak", "YN-1"];
  const data = excelFile(header +
    `<row r="2">${s("A2", 4)}${s("C2", 5)}${num("D2", "30")}</row>` +
    `<row r="5">${s("A5", 7)}${s("B5", 6)}${num("C5", "8.690000000011E+12")}${num("D5", "0")}</row>`, strings);
  assert.deepEqual((await lines(data)).map(l => [l.row, l.sku, l.name, l.barcode, l.quantity, l.problems.length]),
    [[2, "EV-405", "", "0123456789012", 30, 0], [5, "YN-1", "Yeni bardak", "8690000000011", 0, 0]]);
});

test("satır doğrulaması: tekrar, negatif ve ondalıklı adet, formül, boş SKU; satır numarasıyla", async () => {
  const strings = [...head, "EV-405", "MT-132", "x"];
  const data = excelFile(header +
    `<row r="2">${s("A2", 4)}${num("D2", "30")}</row>` +
    `<row r="3">${s("A3", 4)}${num("D3", "31")}</row>` +
    `<row r="4">${s("A4", 5)}${num("D4", "-2")}</row>` +
    `<row r="6"><c r="A6" t="str"><f>A2</f><v>EV-405X</v></c>${num("D6", "3")}</row>` +
    `<row r="7">${s("B7", 6)}${num("D7", "2.5")}</row>` +
    `<row r="8">${s("A8", 6)}<c r="D8" t="s"><v>6</v></c></row>`, strings);
  const read = await lines(data), by = (row: number) => read.find(l => l.row === row)!.problems.join(" | ");
  assert.match(by(2), /birden çok satırda \(2, 3\. satır\)/); assert.match(by(3), /birden çok satırda/);
  assert.match(by(4), /negatif/);
  assert.match(by(6), /Formül kullanılamaz \(A sütunu\)/);
  assert.match(by(7), /SKU boş/); assert.match(by(7), /tam sayı/);
  assert.match(by(8), /tam sayı/);
});

test("bozuk, .xlsx olmayan, başlıksız ve sınırı aşan dosya açıklayıcı hatayla reddedilir", async () => {
  const error = async (data: Uint8Array) => { const r = await readStockFile(data); return "error" in r ? r.error : ""; };
  assert.match(await error(new TextEncoder().encode("SKU;Adet\nEV-405;30")), /\.xlsx\) biçiminde değil/);
  assert.match(await error(new TextEncoder().encode("PK\u0003\u0004bozuk")), /bozuk/);
  const truncated = stockTemplate([{sku: "A", name: "A", barcode: "", quantity: 1, countedAt: 1}]);
  assert.match(await error(truncated.subarray(0, truncated.length - 30)), /bozuk/);
  assert.match(await error(writeXlsx({sheet: "x", rows: [["Ad", "Adet"], ["a", 1]], textColumns: [], widths: [10, 10]})), /"SKU" ve "Fiziki stok adedi"/);
  assert.match(await error(writeXlsx({sheet: "x", rows: [[...head]], textColumns: [], widths: [10]})), /ürün satırı yok/);
  const big = writeXlsx({sheet: "x", rows: [[...head], ...Array.from({length: maxImportRows + 1}, (_, i) => ["S" + i, "Ad", null, 1])], textColumns: [0], widths: [10]});
  assert.match(await error(big), /1\.000 satırdan fazla/);
  assert.match(await error(new Uint8Array(2 * 1024 * 1024 + 1)), /2 MB/);
});

test("önizleme: 34 → 30, sıfır adet, değişmeyen, yeni kart, barkodu uyuşmayan ve belirsiz SKU", async () => {
  const cards = [
    {id: uuid(), sku: "EV-405", name: "Amber kokulu mum", barcode: "8690000000405", revision: uuid(), quantity: 34, shortage: 0, countedAt: start},
    {id: uuid(), sku: "EV-207", name: "Kupa", barcode: "8690000000207", revision: uuid(), quantity: 12, shortage: 0, countedAt: start},
    {id: uuid(), sku: "MT-132", name: "Sunum tahtası", barcode: "", revision: uuid(), quantity: 5, shortage: 0, countedAt: null},
    {id: uuid(), sku: "AB-1", name: "Eksi", barcode: "", revision: uuid(), quantity: 0, shortage: 2, countedAt: start},
  ];
  const line = (row: number, sku: string, quantity: number | null, extra: Partial<SheetLine> = {}): SheetLine => ({row, sku, name: "", barcode: "", quantity, problems: [], ...extra});
  const rows = previewImport([
    line(2, "EV-405", 30), line(3, "EV-207", 12), line(4, "MT-132", 5), line(5, "AB-1", 0), line(6, "YN-1", 0, {name: "Yeni", barcode: "0012345678905"}),
    line(7, "ev-207", 1, {name: "Küçük harf"}), line(8, "YN-2", 3, {name: "Barkodu var", barcode: "8690000000405"}),
    line(9, "EV-405X", 3), line(10, "AB-1X", 1, {name: "x", problems: ["SKU dosyada birden çok satırda."]}),
  ], cards);
  const at = (row: number) => rows.find(r => r.row === row)!;
  assert.deepEqual([at(2).kind, at(2).before, at(2).after], ["count", 34, 30]);
  assert.equal(at(3).kind, "unchanged");
  assert.deepEqual([at(4).kind, at(4).before, at(4).after], ["count", null, 5], "sayımı olmayan kart aynı adetle de sayılır");
  assert.deepEqual([at(5).kind, at(5).before, at(5).card?.balance], ["count", -2, -2], "açıklı kartta bakiye negatif");
  assert.deepEqual([at(6).kind, at(6).barcode, at(6).after], ["create", "0012345678905", 0]);
  assert.match(at(7).problems.join(), /büyük\/küçük harf/);
  assert.match(at(8).problems.join(), /Barkod mevcut bir kartta \(SKU EV-405\)/);
  assert.match(at(9).problems.join(), /ürün adı gerekli/);
  assert.equal(at(10).kind, "error");
  assert.deepEqual(previewCounts(rows), {create: 1, count: 3, unchanged: 1, error: 4});
  // Mevcut kartta dosyadaki farklı barkod eşleşmeyi belirsiz yapar.
  const mismatch = previewImport([line(2, "EV-405", 30, {barcode: "8690000000207"})], cards)[0];
  assert.equal(mismatch.kind, "error"); assert.match(mismatch.problems.join(" "), /uyuşmuyor/); assert.match(mismatch.problems.join(" "), /başka bir kartta/);
  const plan = importPlan(rows, uuid);
  assert.deepEqual(plan.map(r => [r.row, r.kind]), [[2, "count"], [4, "count"], [5, "count"], [6, "create"]]);
  assert.equal(chunks(Array.from({length: 45}, (_, i) => i)).map(c => c.length).join(), [importChunk, importChunk, 5].join());
});

test("komut şeması: parça sınırı, tekrar eden SKU/kimlik/satır ve denetim karakteri reddedilir", () => {
  const row = (i: number) => ({row: i + 2, kind: "create" as const, id: uuid(), sku: "S" + i, name: "Ad", barcode: "", quantity: 1});
  assert.equal(directCommand.safeParse({action: "import-stock", rows: Array.from({length: importChunk}, (_, i) => row(i))}).success, true);
  assert.equal(directCommand.safeParse({action: "import-stock", rows: Array.from({length: importChunk + 1}, (_, i) => row(i))}).success, false);
  assert.equal(directCommand.safeParse({action: "import-stock", rows: [row(1), {...row(2), sku: "S1"}]}).success, false);
  assert.equal(directCommand.safeParse({action: "import-stock", rows: [{...row(1), quantity: -1}]}).success, false);
  assert.equal(directCommand.safeParse({action: "import-stock", rows: [{...row(1), name: "A\u0007"}]}).success, false);
  assert.equal(directCommand.safeParse({action: "import-stock", rows: []}).success, false);
});

test("statik demo: EV-405 34 → 30, yeni kart, sıfır adet; fiyat, maliyet ve dosyada olmayan kart değişmez; ilan eşitlenir", async () => {
  const b = open(), before = b.peek().panel.products;
  const ev = before.find(p => p.sku === "EV-405")!, other = before.find(p => p.sku === "EV-207")!;
  assert.equal(ev.quantity, 34);
  const file = writeXlsx({sheet: "Stok", rows: [[...head], ["EV-405", "", "", 30], ["YN-100", "Yeni bardak", "0012345678905", 0], ["YN-101", "Yeni tabak", "", 7]], textColumns: [0, 2], widths: [10, 10, 10, 10]});
  const preview = previewImport(await lines(file), before);
  assert.deepEqual(preview.map(r => [r.sku, r.kind, r.before, r.after]), [["EV-405", "count", 34, 30], ["YN-100", "create", null, 0], ["YN-101", "create", null, 7]]);
  const plan = importPlan(preview, uuid);
  const reply = await b.client.direct.save({action: "import-stock", rows: plan});
  assert.equal(reply.ok, true, JSON.stringify(reply.body));
  assert.deepEqual(reply.body.imported!.map(r => [r.row, r.status, r.repeated ?? false]), [[2, "counted", false], [3, "created", false], [4, "created", false]]);
  const after = b.peek();
  const ev2 = after.panel.products.find(p => p.sku === "EV-405")!;
  assert.deepEqual([ev2.quantity, ev2.price, ev2.unitCost], [30, ev.price, ev.unitCost], "adet mutlak sayım; fiyat ve maliyet değişmez");
  assert.deepEqual(after.panel.products.find(p => p.sku === "EV-207"), other, "dosyada olmayan kart değişmez");
  const fresh = after.panel.products.find(p => p.sku === "YN-100")!;
  assert.deepEqual([fresh.barcode, fresh.quantity, fresh.price, fresh.unitCost, after.panel.products.filter(p => p.sku === "YN-100").length], ["0012345678905", 0, 0, null, 1]);
  // Bağlı ilanlar mevcut eşitleme akışıyla fiziki adede çekilir ve durum okunur.
  const trendyol = after.channels.find(c => c.channel === "trendyol")!.products.find(p => p.sku === "EV-405")!;
  assert.equal(trendyol.quantity, 30);
  const sync = await b.client.stockSync.read(new AbortController().signal);
  assert.ok(sync.body.finishedAt && sync.body.stores.some(st => st.channel === "trendyol" && st.state === "matched"));
});

test("statik demo: yarıda kalan yükleme aynı planla yeniden denenince sayım tekrarlanmaz, ikinci kart açılmaz", async () => {
  const b = open(), cards = b.peek().panel.products;
  const file = writeXlsx({sheet: "Stok", rows: [[...head], ["EV-405", "", "", 30], ["YN-200", "Yeni", "", 4]], textColumns: [0, 2], widths: [10, 10, 10, 10]});
  const plan = importPlan(previewImport(await lines(file), cards), uuid);
  const first = await b.client.direct.save({action: "import-stock", rows: plan});
  assert.equal(first.ok, true);
  // Yanıt kaybolmuş gibi aynı plan yeniden gönderilir.
  const again = await b.client.direct.save({action: "import-stock", rows: plan});
  assert.deepEqual(again.body.imported!.map(r => [r.status, r.repeated]), [["counted", true], ["created", true]]);
  const after = b.peek().panel.products;
  assert.equal(after.find(p => p.sku === "EV-405")!.quantity, 30);
  assert.equal(after.filter(p => p.sku === "YN-200").length, 1);
});

test("statik demo: önizlemeden sonra stok veya kart değişirse satır işlenmez; diğer satırlar işlenir", async () => {
  const b = open(), cards = b.peek().panel.products;
  const file = writeXlsx({sheet: "Stok", rows: [[...head], ["EV-405", "", "", 30], ["EV-207", "", "", 3]], textColumns: [0, 2], widths: [10, 10, 10, 10]});
  const plan = importPlan(previewImport(await lines(file), cards), uuid);
  // Önizlemeden sonra EV-405'ten bir doğrudan satış: bakiye 33.
  const ev = cards.find(p => p.sku === "EV-405")!;
  const sold = await b.client.direct.save({action: "sell", id: uuid(), source: {channel: "manual", account: "İşletme stoğu"}, currency: "TRY",
    date: new Date(start).toISOString().slice(0, 10), lines: [{productId: ev.id, units: 1, price: 46500, vatBp: 2000, unitCost: null}]});
  assert.equal(sold.ok, true, JSON.stringify(sold.body));
  const reply = await b.client.direct.save({action: "import-stock", rows: plan});
  assert.deepEqual(reply.body.imported!.map(r => [r.sku, r.status]), [["EV-405", "conflict"], ["EV-207", "counted"]]);
  assert.match(reply.body.imported![0].message!, /Önizlemeden sonra/);
  const after = b.peek().panel.products;
  assert.equal(after.find(p => p.sku === "EV-405")!.quantity, 33);
  assert.equal(after.find(p => p.sku === "EV-207")!.quantity, 3);
  // Önizlemeden sonra aynı SKU'yla kart açıldıysa yeni kart satırı işlenmez.
  const late = importPlan(previewImport([{row: 2, sku: "YN-300", name: "Geç", barcode: "", quantity: 1, problems: []}], after), uuid);
  await b.client.direct.save({action: "add-product", id: uuid(), sku: "YN-300", name: "Başka oturum", barcode: "", quantity: 2, price: 100, totalCost: "200"});
  const lateReply = await b.client.direct.save({action: "import-stock", rows: late});
  assert.deepEqual(lateReply.body.imported!.map(r => r.status), ["conflict"]);
  assert.equal(b.peek().panel.products.filter(p => p.sku === "YN-300").length, 1);
});

// 4886598593: önizlemeden sonra barkod başka SKU'ya bağlanırsa yeni kart açılmaz; aynı planın tekrarı önceki başarılı kaydı yinelemez.
test("statik demo: önizlemeden sonra barkodu başka karta bağlanan yeni SKU açılmaz; plan tekrarı başarılı satırı yinelemez", async () => {
  const b = open(), cards = b.peek().panel.products;
  const file = writeXlsx({sheet: "Stok", rows: [[...head], ["YN-400", "Yeni kase", "0012345678912", 3], ["YN-401", "Yeni tabak", "0012345678929", 2]], textColumns: [0, 2], widths: [10, 10, 10, 10]});
  const plan = importPlan(previewImport(await lines(file), cards), uuid);
  assert.deepEqual(plan.map(r => r.kind), ["create", "create"]);
  // Başka oturum önizlemeden sonra aynı barkodla farklı SKU'lu kart açar.
  assert.equal((await b.client.direct.save({action: "add-product", id: uuid(), sku: "BASKA-1", name: "Başka", barcode: "0012345678912", quantity: 1, price: 100, totalCost: "100"})).ok, true);
  const reply = await b.client.direct.save({action: "import-stock", rows: plan});
  assert.deepEqual(reply.body.imported!.map(r => [r.row, r.status]), [[2, "conflict"], [3, "created"]]);
  assert.match(reply.body.imported![0].message!, /Barkod önizlemeden sonra başka bir kartta \(SKU BASKA-1\)/);
  const again = await b.client.direct.save({action: "import-stock", rows: plan});
  assert.deepEqual(again.body.imported!.map(r => [r.status, !!r.repeated]), [["conflict", false], ["created", true]]);
  const after = b.peek().panel.products;
  assert.equal(after.filter(p => p.barcode === "0012345678912").length, 1, "aynı barkoda ikinci kart yok");
  assert.equal(after.filter(p => p.sku === "YN-400").length, 0);
  assert.equal(after.filter(p => p.sku === "YN-401").length, 1);
});
