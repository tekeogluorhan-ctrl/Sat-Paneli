// #118 Ürün yapısı: saf kurallar (varyant anahtarı, standart ad, PAK/ADT, şablon, pasif/silme, tanım önizlemesi, Excel
// sınıflandırma). Örnek SKU'lar Nalburiye çalışma kitabından ayıklanmış fixture'dır; kişisel veri içermez.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkCombo, classifyPreview, confirmPreview, countSuffix, effectsToken, emptyStructure, parseTemplate, parseUnit, parseValuePairs, plan, standardName, StructureError,
  variantKey, type PlanContext, type Structure, type StructureCommand,
} from "../lib/commerce/product-structure";
import { nalburiyeRows, nalburiyeTemplate } from "../lib/commerce/product-template-nalburiye";
import { nalburiyeSampleRows, sampleStructure } from "../lib/commerce/product-samples-nalburiye";
import { structureCommand } from "../lib/commerce/panel-commands";

let seq = 0;
const id = () => "30000000-0000-4000-8000-" + String(++seq).padStart(12, "0");
const template = parseTemplate(nalburiyeTemplate.id, nalburiyeTemplate.version, nalburiyeRows);
const ctx: PlanContext = {now: 1_800_000_000_000, newId: id, template};
const run = (s: Structure, c: StructureCommand) => plan(s, c, ctx);
const apply = (s: Structure, c: StructureCommand) => run(s, c).next;
const ext = (s: Structure, code: string) => s.nodes.find(n => n.level === "external" && n.code === code)!;

const nalburiyeFixture = () => sampleStructure(ctx);

test("şablon: 10 ana grup, 55 mal grubu, 163 harici mal grubu; tekrar yükleme çoğaltmaz, stok/model/SKU açmaz", () => {
  assert.equal(template.rows.length, 163);
  const first = run(emptyStructure(), {action: "load-template"});
  const s = first.next;
  assert.deepEqual(["main", "group", "external"].map(l => s.nodes.filter(n => n.level === l).length), [10, 55, 163]);
  assert.equal(s.nodes.find(n => n.code === "01")?.name, "El Aletleri");
  assert.equal(s.nodes.find(n => n.code === "010101")?.code, "010101", "baştaki sıfır korunur");
  assert.deepEqual(s.fields.filter(f => f.scopeId === ext(s, "010201").id).map(f => f.label), ["Uç tipi", "Uç ölçüsü", "Boy"]);
  assert.equal(s.fields.filter(f => f.scopeId === ext(s, "010105").id).length, 0, "Yok (tekil ürün) eksen üretmez");
  assert.ok(s.fields.every(f => !f.required && f.kind === "text"), "kaynakta olmayan değer zorunlu varsayılmaz");
  assert.equal(s.options.length + s.models.length + s.skus.length + s.cards.length, 0);
  assert.deepEqual(s.units.map(u => [u.code, u.packaged]), [["ADT", false], ["PAK", true]]);
  const again = plan(s, {action: "load-template"}, {...ctx, now: ctx.now + 1});
  assert.deepEqual(again.changes.map(c => c.table), ["templates"], "yalnız yükleme zamanı güncellenir");
  assert.match(again.effects.notes[0], /zaten yüklü/);
});

test("standart ad, Türkçe paket eki ve sayı biçimi", () => {
  assert.deepEqual([1, 2, 3, 5, 6, 9, 10, 20, 40, 60, 100, 1000, 12].map(countSuffix), ["'li", "'li", "'lü", "'li", "'lı", "'lu", "'lu", "'li", "'lı", "'lı", "'lü", "'li", "'li"]);
  const {s, maketModel, width} = nalburiyeFixture();
  assert.equal(standardName(s, {modelId: maketModel, values: {[width]: "18"}, unit: "PAK", content: 5}), "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)");
  assert.equal(standardName(s, {modelId: maketModel, values: {[width]: "9.5"}, unit: "ADT", content: 0}), "Metal Gövdeli Maket Bıçağı 9,5 mm");
});

test("varyant anahtarı alan sırasından ve yazımdan bağımsız; PAK içeriği ayırt edici; ADT'de içerik uygulanamaz", () => {
  const {s, civataModel, thread, length, maketModel, width} = nalburiyeFixture();
  const m10 = s.options.find(o => o.label === "M10")!.id;
  const a = checkCombo(s, {modelId: civataModel, values: {[thread]: "m10", [length]: "30,0"}, unit: "PAK", content: 10}, false);
  const b = checkCombo(s, {modelId: civataModel, values: {[length]: "30 mm", [thread]: m10}, unit: "PAK", content: 10}, false);
  assert.equal(a.variantKey, b.variantKey);
  assert.equal(a.variantKey, variantKey(s, {[length]: "30", [thread]: m10}));
  const five = checkCombo(s, {modelId: maketModel, values: {[width]: "18"}, unit: "PAK", content: 5}, false);
  const ten = checkCombo(s, {modelId: maketModel, values: {[width]: "18"}, unit: "PAK", content: 10}, false);
  assert.equal(five.variantKey, ten.variantKey);
  assert.notEqual(five.content, ten.content);
  assert.throws(() => checkCombo(s, {modelId: maketModel, values: {[width]: "18"}, unit: "ADT", content: 5}, false), /içeriği uygulanamaz/);
  assert.throws(() => checkCombo(s, {modelId: maketModel, values: {[width]: "18"}, unit: "PAK", content: null}, false), /birim içeriğini/);
  assert.throws(() => checkCombo(s, {modelId: maketModel, values: {}, unit: "ADT", content: null}, false), /zorunlu/);
  assert.throws(() => checkCombo(s, {modelId: maketModel, values: {[width]: "-1"}, unit: "ADT", content: null}, false), /pozitif sayı/);
});

test("SKU: 18 mm / 5 ADT PAK doğru ad; eşdeğer kombinasyon aynı kartı bulur, 10 ADT PAK ayrı kart", () => {
  const f = nalburiyeFixture();
  let s = f.s;
  const five = id();
  const first = run(s, {action: "add-sku", productId: five, combo: {modelId: f.maketModel, values: {[f.width]: "18"}, unit: "PAK", content: 5}, sku: null, barcode: ""});
  assert.deepEqual(first.effects.sku, {productId: five, sku: "0105-0001-18-PAK5", name: "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)", existing: false});
  assert.deepEqual(first.changes.map(c => c.op + ":" + c.table).sort(), ["insert:cards", "insert:skus"]);
  s = first.next;
  assert.equal(s.cards[0].variant, "18 mm · 5'li Paket");
  const again = run(s, {action: "add-sku", productId: id(), combo: {modelId: f.maketModel, values: {[f.width]: "18,0 mm"}, unit: "pak", content: 5}, sku: "BASKA", barcode: ""});
  assert.equal(again.effects.sku?.existing, true);
  assert.equal(again.effects.sku?.productId, five);
  assert.equal(again.changes.length, 0, "ikinci kart açılmaz");
  const ten = run(s, {action: "add-sku", productId: id(), combo: {modelId: f.maketModel, values: {[f.width]: "18"}, unit: "PAK", content: 10}, sku: null, barcode: ""});
  assert.equal(ten.effects.sku?.name, "Metal Gövdeli Maket Bıçağı 18 mm (10'lu Paket)");
  assert.equal(ten.effects.sku?.existing, false);
  assert.notEqual(ten.effects.sku?.sku, first.effects.sku?.sku);
});

test("pasif kayıt yeni seçimde çıkmaz, eski kartta görünür; kullanılmış kayıt silinmez, kullanılmamış silinir", () => {
  const f = nalburiyeFixture();
  let s = apply(f.s, {action: "add-sku", productId: id(), combo: {modelId: f.civataModel, values: {[f.thread]: "M10", [f.length]: "30"}, unit: "PAK", content: 10}, sku: null, barcode: ""});
  const m10 = s.options.find(o => o.label === "M10")!, m8 = s.options.find(o => o.label === "M8")!;
  assert.throws(() => run(s, {action: "remove", table: "options", key: m10.id, revision: m10.revision}), (e: StructureError) => e.status === 409 && /pasife/.test(e.message));
  assert.throws(() => run(s, {action: "remove", table: "models", key: f.civataModel, revision: s.models.find(m => m.id === f.civataModel)!.revision}), /SKU'ya bağlı/);
  assert.throws(() => run(s, {action: "remove", table: "nodes", key: f.civata.id, revision: f.civata.revision}), /Modelleri var/);
  s = apply(s, {action: "set-active", table: "options", key: m10.id, revision: m10.revision, active: false});
  assert.throws(() => checkCombo(s, {modelId: f.civataModel, values: {[f.thread]: "M10", [f.length]: "40"}, unit: "PAK", content: 10}, false), /izinli seçenek/);
  assert.equal(standardName(s, s.skus[0]), "Altıbaşlı Cıvata DIN 933 8.8 Galvaniz M10 30 mm (10'lu Paket)", "pasif seçenek eski kartta görünür");
  const removed = run(s, {action: "remove", table: "options", key: m8.id, revision: m8.revision});
  assert.deepEqual(removed.changes.map(c => c.op + ":" + c.table), ["delete:options"]);
  // Boş harici mal grubu kendi kullanılmamış eksenleriyle silinir.
  const empty = ext(s, "010102");
  const gone = run(s, {action: "remove", table: "nodes", key: empty.id, revision: empty.revision});
  assert.deepEqual(gone.changes.map(c => c.op + ":" + c.table).sort(), ["delete:fields", "delete:nodes"]);
  // Pasif ana grup altında yeni model açılamaz.
  const main = s.nodes.find(n => n.code === "04")!;
  s = apply(s, {action: "set-active", table: "nodes", key: main.id, revision: main.revision, active: false});
  assert.throws(() => run(s, {action: "save-model", id: id(), revision: null, nodeId: f.civata.id, code: "0401-0009", name: "Yeni", attrs: {}}), /Pasif/);
});

test("tanım önizlemesi: model adı değişince standart adlı kart güncellenir (kimlik ve SKU aynı), zorunlu yeni eksen incelemeye bırakır", () => {
  const f = nalburiyeFixture();
  const card = id(), custom = id();
  let s = apply(f.s, {action: "add-sku", productId: card, combo: {modelId: f.maketModel, values: {[f.width]: "18"}, unit: "PAK", content: 5}, sku: null, barcode: ""});
  s = apply(s, {action: "add-sku", productId: custom, combo: {modelId: f.maketModel, values: {[f.width]: "9"}, unit: "ADT", content: null}, sku: null, barcode: ""});
  s.cards.find(c => c.id === custom)!.name = "Elle verilmiş ad";
  const model = s.models.find(m => m.id === f.maketModel)!;
  const rename = run(s, {action: "save-model", id: model.id, revision: model.revision, nodeId: model.nodeId, code: model.code, name: "Çelik Maket Bıçağı", attrs: {}});
  assert.deepEqual(rename.effects.renamed.map(r => [r.productId, r.after]), [[card, "Çelik Maket Bıçağı 18 mm (5'li Paket)"]]);
  const updated = rename.next.cards.find(c => c.id === card)!;
  assert.equal(updated.sku, s.cards.find(c => c.id === card)!.sku);
  assert.equal(rename.next.cards.find(c => c.id === custom)!.name, "Elle verilmiş ad", "standart addan farklı ad korunur");
  const blade = id();
  const review = run(s, {action: "save-field", id: blade, revision: null, scopeId: f.maket.id, label: "Bıçak tipi", kind: "text", unit: "", required: true, showWhen: null});
  assert.equal(review.effects.review.length, 2);
  assert.ok(review.next.skus.every(k => k.status === "review"));
  assert.ok(review.next.skus.every(k => k.variantKey === s.skus.find(x => x.productId === k.productId)!.variantKey), "anahtar değişmez");
  // Kullanımdaki alanın türü değişmez.
  const w = s.fields.find(x => x.id === f.width)!;
  assert.throws(() => run(s, {action: "save-field", id: w.id, revision: w.revision, scopeId: f.maket.id, label: w.label, kind: "text", unit: "", required: true, showWhen: null}), /türü/);
});

test("görünme koşulu: paket içeriği alanı PAK'ta görünür, ADT'de uygulanamaz", () => {
  const f = nalburiyeFixture();
  const note = id();
  const s = apply(f.s, {action: "save-field", id: note, revision: null, scopeId: f.maket.id, label: "Paket tipi", kind: "text", unit: "", required: true, showWhen: {unit: ["PAK"]}});
  assert.ok(checkCombo(s, {modelId: f.maketModel, values: {[f.width]: "18", [note]: "Blister"}, unit: "PAK", content: 5}, false));
  assert.throws(() => checkCombo(s, {modelId: f.maketModel, values: {[f.width]: "18", [note]: "Blister"}, unit: "ADT", content: null}, false), /uygulanamaz/);
  assert.ok(checkCombo(s, {modelId: f.maketModel, values: {[f.width]: "18"}, unit: "ADT", content: null}, false));
});

test("Excel sınıflandırma: tam SKU eşleşir, barkod çelişkisi ve belirsizlik onaya kalır; kart ve stok yazılmaz", () => {
  const f = nalburiyeFixture();
  const cards = [
    {id: id(), sku: "0401-0001-M10X30", name: "Cıvata M10x30 10'lu", barcode: "8690000000011", variant: "", revision: id()},
    {id: id(), sku: "0401-0001-M10X40", name: "Cıvata M10x40", barcode: "8690000000012", variant: "", revision: id()},
    {id: id(), sku: "0105-0001-18", name: "Maket 18", barcode: "", variant: "", revision: id()},
  ];
  const s: Structure = {...f.s, cards};
  assert.deepEqual(parseValuePairs("Diş ölçüsü = M10 · Boy = 30"), [["Diş ölçüsü", "M10"], ["Boy", "30"]]);
  assert.deepEqual(parseUnit("PAK = 10 ADT"), {unit: "PAK", content: 10});
  const rows = nalburiyeSampleRows.trim().split("\n").map((line, i) => {
    const [modelCode, sku, name, external, values, unit] = line.split("\t");
    return {row: i + 2, sku, barcode: sku === "0401-0001-M10X40" ? "8690000000099" : "", name, modelCode, external, values, unit};
  });
  const preview = classifyPreview(s, rows);
  assert.deepEqual(preview.map(r => [r.sku, r.status]), [
    ["0105-0001-18", "ready"], ["0401-0001-M10X30", "ready"], ["0401-0001-M10X40", "review"], ["0401-0001-M8X20", "error"], ["0401-0001-M8X30", "error"]]);
  assert.equal(preview[0].standard, "Metal Gövdeli Maket Bıçağı 18 mm");
  assert.match(preview[2].reasons.join(" "), /barkodu farklı/);
  assert.match(preview[3].reasons.join(" "), /fiziki kart yok/);
  const expect = Object.fromEntries(preview.map(r => [r.row, r.fingerprint]));
  const onlyReady = run(s, {action: "classify", rows, approve: [], expect});
  assert.equal(onlyReady.next.skus.length, 2);
  assert.ok(onlyReady.changes.every(c => c.table === "skus" && c.op === "insert"), "kart, bakiye, hareket yazılmaz");
  assert.deepEqual(onlyReady.next.cards, cards, "kart kimliği, SKU ve ad aynı");
  const approved = run(s, {action: "classify", rows, approve: [4], expect});
  assert.equal(approved.next.skus.length, 3);
  // Önizlemeden sonra değişen durum uygulanmaz.
  assert.throws(() => run(onlyReady.next, {action: "classify", rows, approve: [], expect}), (e: StructureError) => e.status === 409);
  // Tekrar: aynı sınıflandırma değişmez.
  assert.deepEqual(classifyPreview(onlyReady.next, rows).slice(0, 2).map(r => r.status), ["unchanged", "unchanged"]);
  // Barkodu başka kartta olan SKU çelişkidir; aynı kombinasyona iki satır uygulanmaz.
  const clash = classifyPreview(s, [{...rows[1], barcode: "8690000000012"}]);
  assert.match(clash[0].reasons.join(" "), /Barkod başka kartta/);
  const twice = classifyPreview(s, [rows[1], {...rows[2], values: "Diş ölçüsü = M10 · Boy = 30", row: 9}]);
  assert.ok(twice.every(r => r.status === "error"));
});

test("komut şeması: geçersiz alan türü ve koşul reddedilir", () => {
  assert.ok(structureCommand.safeParse({action: "load-template", preview: true}).success);
  assert.equal(structureCommand.safeParse({action: "save-field", id: id(), revision: null, scopeId: id(), label: "X", kind: "renk", unit: "", required: false, showWhen: null, preview: false}).success, false);
});

test("demo (#118): örnek ağaç hazır; SKU önizlemesi yazmaz, onay bellek içi stoksuz kart açar; eşdeğer kombinasyon aynı kart", async () => {
  const {createDemoBackend} = await import("../demo/demo-backend");
  const b = createDemoBackend(Date.now(), () => Date.now());
  const structure = b.client.structure!;
  const s = (await structure.read()).body.structure!;
  assert.deepEqual(["main", "group", "external"].map(l => s.nodes.filter(n => n.level === l).length), [10, 55, 163]);
  const maket = s.models.find(m => m.code === "0105-0001")!;
  const width = s.fields.find(f => f.scopeId === maket.nodeId && f.kind === "number")!;
  const cards = async () => (await b.client.direct.read()).body.panel?.products.length ?? 0;
  const before = await cards();
  const command = {action: "add-sku", productId: id(), combo: {modelId: maket.id, values: {[width.id]: "18"}, unit: "PAK", content: 5}, sku: null, barcode: ""};
  const preview = await structure.save({...command, preview: true});
  assert.equal(preview.body.effects?.sku?.name, "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)");
  assert.equal(await cards(), before, "önizleme kart açmaz");
  assert.equal((await structure.save({...command, preview: false})).status, 409, "önizlemesiz uygulama yok");
  const applied = await structure.save({...command, preview: false, token: preview.body.effects!.token});
  assert.equal(applied.ok, true);
  assert.equal(await cards(), before + 1);
  const second = {...command, productId: id()};
  const again = await structure.save({...second, preview: false, token: (await structure.save({...second, preview: true})).body.effects!.token});
  assert.deepEqual([again.body.effects?.sku?.existing, again.body.effects?.sku?.productId], [true, command.productId]);
  assert.equal(await cards(), before + 1, "ikinci kart açılmaz");
  const reload = await structure.save({action: "load-template", preview: true});
  assert.equal((await structure.save({action: "load-template", preview: false, token: reload.body.effects!.token})).body.structure?.nodes.length, 228, "tekrar yükleme çoğaltmaz");
  // Önizlemeden sonra etki değişirse (#118 inceleme 4919322581) demo da yazmaz ve yeni önizleme döner.
  const model = (await structure.read()).body.structure!.models.find(m => m.id === maket.id)!;
  const rename = {action: "save-model", id: model.id, revision: model.revision, nodeId: model.nodeId, code: model.code, name: "Çelik Maket Bıçağı", attrs: {}};
  const seen = (await structure.save({...rename, preview: true})).body.effects!;
  assert.equal(seen.renamed.length, 1);
  const extra = {action: "add-sku", productId: id(), combo: {modelId: maket.id, values: {[width.id]: "25"}, unit: "ADT", content: null}, sku: null, barcode: ""};
  await structure.save({...extra, preview: false, token: (await structure.save({...extra, preview: true})).body.effects!.token});
  const stale = await structure.save({...rename, preview: false, token: seen.token});
  assert.equal(stale.status, 409);
  assert.equal(stale.body.effects?.renamed.length, 2, "yeni SKU yeni önizlemede");
  assert.equal((await structure.save({...rename, preview: false, token: stale.body.effects!.token})).ok, true);
});

test("inceleme 6338500377: önizleme kimliği etkiye bağlı; şablon üst yol çakışması; pasif tanıma yeni bağlama yok", () => {
  const f = nalburiyeFixture();
  // 1) Model adı önizlemesi 0 kart; başka oturum SKU ekler → kimlik değişir.
  const model = f.s.models.find(m => m.id === f.maketModel)!;
  const rename: StructureCommand = {action: "save-model", id: model.id, revision: model.revision, nodeId: model.nodeId, code: model.code, name: "Çelik", attrs: {}};
  const seen = run(f.s, rename);
  assert.equal(seen.effects.renamed.length, 0);
  const withSku = apply(f.s, {action: "add-sku", productId: id(), combo: {modelId: f.maketModel, values: {[f.width]: "18"}, unit: "ADT", content: null}, sku: null, barcode: ""});
  const now = run(withSku, rename);
  assert.equal(now.effects.renamed.length, 1);
  assert.notEqual(effectsToken(now.effects), effectsToken(seen.effects));
  assert.throws(() => confirmPreview(now, effectsToken(seen.effects)), (e: StructureError) => e.status === 409 && e.effects?.renamed.length === 1);
  assert.throws(() => confirmPreview(now, undefined), (e: StructureError) => e.status === 409);
  assert.doesNotThrow(() => confirmPreview(now, effectsToken(now.effects)));
  assert.equal(effectsToken(run(withSku, rename).effects), effectsToken(now.effects), "aynı durumda kararlı");
  // 3) Şablon: mevcut 0105 kullanıcının 99 ana grubu altında → çakışma, ağaç değişmez.
  let t = apply(emptyStructure(), {action: "save-node", id: id(), revision: null, level: "main", parentId: null, code: "99", name: "Deneme"});
  t = apply(t, {action: "save-node", id: id(), revision: null, level: "group", parentId: t.nodes[0].id, code: "0105", name: "Kesici"});
  const conflict = run(t, {action: "load-template"});
  assert.equal(conflict.changes.length, 0, "yanlış dala ekleme yok");
  assert.equal(conflict.effects.conflicts?.length, 1);
  assert.match(conflict.effects.conflicts![0], /0105 Kesici: mevcut kayıt 99 Deneme altında; şablonda 01 El Aletleri altında/);
  assert.equal(run(f.s, {action: "load-template"}).effects.conflicts, undefined, "aynı yapıda tekrar yükleme çakışmasız");
  // 2) Pasif seçenek: yeni SKU ve Excel'de yeni bağlama yok.
  const m10 = f.s.options.find(o => o.label === "M10")!;
  const off = apply(f.s, {action: "set-active", table: "options", key: m10.id, revision: m10.revision, active: false});
  assert.throws(() => run(off, {action: "add-sku", productId: id(), combo: {modelId: f.civataModel, values: {[f.thread]: m10.id, [f.length]: "30"}, unit: "PAK", content: 10}, sku: null, barcode: ""}), /izinli seçenek/);
  const cards = [{id: id(), sku: "C-1", name: "Cıvata", barcode: "", variant: "", revision: id()}];
  const row = {row: 2, sku: "C-1", barcode: "", name: "", modelCode: "0401-0001", external: "040101", values: "Diş ölçüsü = M10 · Boy = 30", unit: "PAK = 10 ADT"};
  const r = classifyPreview({...off, cards}, [row])[0];
  assert.equal(r.status, "error");
  assert.match(r.reasons.join(" "), /Pasif tanıma yeni kart bağlanmaz/);
});

test("inceleme 6338719884: paket içeriği adet bazlı; PAK = 10 KG yeni ve mevcut sınıflandırmada reddedilir", () => {
  assert.deepEqual(parseUnit("PAK = 10 ADT"), {unit: "PAK", content: 10});
  assert.deepEqual(parseUnit("pak = 10 adet"), {unit: "PAK", content: 10});
  assert.deepEqual(parseUnit("ADT"), {unit: "ADT", content: null});
  for (const t of ["PAK = 10 KG", "PAK = 10 LT", "PAK = 10 KOLİ"]) assert.throws(() => parseUnit(t), /yalnız adet \(ADT\)/);
  const f = nalburiyeFixture();
  const cards = [{id: id(), sku: "C-1", name: "Cıvata", barcode: "", variant: "", revision: id()}];
  const row = {row: 2, sku: "C-1", barcode: "", name: "", modelCode: "0401-0001", external: "040101", values: "Diş ölçüsü = M10 · Boy = 30", unit: "PAK = 10 ADT"};
  const s = {...f.s, cards};
  const kg = {...row, unit: "PAK = 10 KG"};
  const first = classifyPreview(s, [kg])[0];
  assert.deepEqual([first.status, /PAK = 10 KG/.test(first.reasons.join(" "))], ["error", true], "ilk sınıflandırmada Hazır değil");
  assert.equal(classifyPreview(s, [row])[0].status, "ready");
  const classified = plan(s, {action: "classify", rows: [row], approve: [], expect: {}}, ctx).next;
  assert.equal(classifyPreview(classified, [row])[0].status, "unchanged", "geçerli ADT satırı Değişmez");
  const again = classifyPreview(classified, [kg])[0];
  assert.equal(again.status, "error", "mevcut sınıflandırmada Değişmez değil");
  assert.match(again.reasons.join(" "), /yalnız adet/);
  assert.equal(plan(classified, {action: "classify", rows: [kg], approve: [2], expect: {}}, ctx).changes.length, 0, "yazılmaz");
});
