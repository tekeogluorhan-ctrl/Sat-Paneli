// #119 Ortak ürün seçici: üst zincir, yalnız aktif ve üst seçime bağlı öneriler, Türkçe eşleşme, kartlardan daralan varyant/birim/
// içerik, ürün → seçim, paket içeriği ile alınan miktar ayrımı ve birim alış fiyatı. Veriler Nalburiye fixture'ıdır.
import { test } from "node:test";
import assert from "node:assert/strict";
import { candidates, pickOptions, resolve, runPick, selectionOf, unitPrice, type Selection } from "../lib/commerce/product-picker";
import { parseTemplate, plan, StructureError, type PlanContext, type Structure, type StructureCommand } from "../lib/commerce/product-structure";
import { nalburiyeRows, nalburiyeTemplate } from "../lib/commerce/product-template-nalburiye";
import { sampleStructure } from "../lib/commerce/product-samples-nalburiye";
import { pickQuery } from "../lib/commerce/panel-commands";

let seq = 0;
const id = () => "40000000-0000-4000-8000-" + String(++seq).padStart(12, "0");
const ctx: PlanContext = {now: 1_800_000_000_000, newId: id, template: parseTemplate(nalburiyeTemplate.id, nalburiyeTemplate.version, nalburiyeRows)};
const apply = (s: Structure, c: StructureCommand) => plan(s, c, ctx).next;
const opts = (s: Structure, step: "main" | "group" | "external" | "model" | "unit" | "content", selection: Selection, q = "") =>
  pickOptions(s, {kind: "options", step, selection, q, offset: 0}).items!.map(i => i.label);

function fixture() {
  const f = sampleStructure(ctx);
  let s = f.s;
  const m8 = s.options.find(o => o.label === "M8")!.id, m10 = s.options.find(o => o.label === "M10")!.id;
  const add = (combo: StructureCommand & {action: "add-sku"}) => { s = apply(s, combo); };
  const five = id(), ten = id(), adt = id(), c1 = id(), c2 = id();
  add({action: "add-sku", productId: five, combo: {modelId: f.maketModel, values: {[f.width]: "18"}, unit: "PAK", content: 5}, sku: null, barcode: "8690000000501"});
  add({action: "add-sku", productId: ten, combo: {modelId: f.maketModel, values: {[f.width]: "18"}, unit: "PAK", content: 10}, sku: null, barcode: ""});
  add({action: "add-sku", productId: adt, combo: {modelId: f.maketModel, values: {[f.width]: "9"}, unit: "ADT", content: null}, sku: null, barcode: ""});
  add({action: "add-sku", productId: c1, combo: {modelId: f.civataModel, values: {[f.thread]: m10, [f.length]: "30"}, unit: "PAK", content: 10}, sku: null, barcode: ""});
  add({action: "add-sku", productId: c2, combo: {modelId: f.civataModel, values: {[f.thread]: m8, [f.length]: "20"}, unit: "PAK", content: 20}, sku: null, barcode: ""});
  const node = (code: string) => s.nodes.find(n => n.code === code)!.id;
  return {...f, s, five, ten, adt, c1, c2, m8, m10, node};
}

test("adım önerileri: yalnız seçili üst kayda bağlı aktif kayıtlar, Türkçe yazdıkça eşleşme", () => {
  const f = fixture();
  assert.equal(opts(f.s, "main", {}).length, 10);
  assert.deepEqual(opts(f.s, "group", {main: f.node("01")}, "kesi"), ["Kesici El Aletleri"], "El Aletleri seçiliyken kesi");
  assert.deepEqual(opts(f.s, "external", {main: f.node("01"), group: f.node("0105")}, "maket"), ["Maket Bıçağı ve Yedek Uç"]);
  assert.deepEqual(opts(f.s, "group", {main: f.node("04")}, "kesi"), [], "başka ana grubun mal grubu gelmez");
  assert.deepEqual(opts(f.s, "main", {}, "BAGLANTI"), ["Bağlantı Elemanları"], "Türkçe harf katlama");
  assert.deepEqual(opts(f.s, "main", {}, "zzz"), []);
  // Üst zincir: başka dala ait seçim 422.
  assert.throws(() => opts(f.s, "external", {main: f.node("04"), group: f.node("0105")}), (e: StructureError) => e.status === 422);
  // Pasif mal grubu ve altındakiler önerilmez.
  const g = f.s.nodes.find(n => n.code === "0105")!;
  const off = apply(f.s, {action: "set-active", table: "nodes", key: g.id, revision: g.revision, active: false});
  assert.equal(opts(off, "group", {main: f.node("01")}).includes("Kesici El Aletleri"), false);
  assert.throws(() => opts(off, "external", {main: f.node("01"), group: g.id}), /artık aktif değil/);
});

test("model sonrası adımlar kartlardan daralır; pasif seçenek gizli; birim ve içerik", () => {
  const f = fixture();
  const sel: Selection = {main: f.node("04"), group: f.node("0401"), external: f.node("040101"), model: f.civataModel};
  assert.deepEqual(opts(f.s, "model", {...sel, model: undefined}), ["Altıbaşlı Cıvata DIN 933 8.8 Galvaniz"]);
  const axis = (field: string, selection: Selection) => pickOptions(f.s, {kind: "options", step: "axis", field, selection, q: "", offset: 0}).items!.map(i => i.label);
  assert.deepEqual(axis(f.thread, sel), ["M10", "M8"]);
  assert.deepEqual(axis(f.length, {...sel, values: {[f.thread]: f.m10}}), ["30 mm"], "M10 seçiliyken yalnız M10 kartlarının boyu");
  assert.deepEqual(opts(f.s, "unit", {...sel, values: {[f.thread]: f.m10, [f.length]: "30"}}), ["PAK · Paket"]);
  const maket: Selection = {main: f.node("01"), group: f.node("0105"), external: f.node("010501"), model: f.maketModel, values: {[f.width]: "18"}};
  assert.deepEqual(opts(f.s, "content", {...maket, unit: "PAK"}), ["5 ADT", "10 ADT"], "aynı varyantın 5'li ve 10'lu paketi");
  assert.deepEqual(resolve(f.s, {...maket, unit: "PAK", content: 5}).map(p => [p.productId, p.packLabel]), [[f.five, "5'li Paket"]]);
  assert.equal(resolve(f.s, {...maket, unit: "PAK"}).length, 2, "içerik seçilmeden iki kart");
  // Pasif seçenek yeni seçimde çıkmaz.
  const m8 = f.s.options.find(o => o.id === f.m8)!;
  const off = apply(f.s, {action: "set-active", table: "options", key: m8.id, revision: m8.revision, active: false});
  assert.deepEqual(pickOptions(off, {kind: "options", step: "axis", field: f.thread, selection: sel, q: "", offset: 0}).items!.map(i => i.label), ["M10"]);
  assert.equal(candidates(off, sel, {unit: false, content: false}).some(k => k.productId === f.c2), false);
  // Başka modelin ekseni reddedilir.
  assert.throws(() => pickOptions(f.s, {kind: "options", step: "axis", field: f.width, selection: sel, q: "", offset: 0}), /Varyant ekseni/);
});

test("ürün → seçim: kategori, model, varyant, birim ve içerik otomatik dolar; sınıflandırılmamış kart null", () => {
  const f = fixture();
  const of = runPick(f.s, {kind: "of", product: f.five}).of!;
  assert.deepEqual(of.selection, {main: f.node("01"), group: f.node("0105"), external: f.node("010501"), model: f.maketModel, values: {[f.width]: "18"}, unit: "PAK", content: 5});
  assert.deepEqual([of.labels.main, of.labels.group, of.labels.external, of.labels.model, of.labels["axis:" + f.width], of.labels.unit, of.labels.content],
    ["El Aletleri", "Kesici El Aletleri", "Maket Bıçağı ve Yedek Uç", "Metal Gövdeli Maket Bıçağı", "18 mm", "PAK · Paket", "5 ADT"]);
  assert.equal(of.product.name, "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)");
  assert.equal(selectionOf({...f.s, cards: [...f.s.cards, {id: id(), sku: "X", name: "X", barcode: "", variant: "", revision: id()}]}, "yok"), null);
  assert.equal(runPick(f.s, {kind: "resolve", selection: {...of.selection}}).products!.length, 1);
});

test("paket içeriği ile alınan miktar ayrı; birim alış fiyatı 3.000 TL / 20 PAK = 150 TL/PAK; tam sayı doğrulaması", () => {
  assert.equal(unitPrice(BigInt(300000), 20), BigInt(15000));
  assert.equal(unitPrice(BigInt(120000), 10), BigInt(12000));
  assert.equal(unitPrice(BigInt(100), 3), BigInt(33));
  assert.equal(unitPrice(BigInt(100), 0), null);
  assert.equal(pickQuery.safeParse({kind: "options", step: "content", selection: {content: 1.5}, q: "", offset: 0}).success, false, "kesirli içerik yok");
  assert.equal(pickQuery.safeParse({kind: "options", step: "renk", selection: {}, q: "", offset: 0}).success, false);
  assert.equal(pickQuery.safeParse({kind: "options", step: "main", selection: {}, q: "kesi", offset: 0}).success, true);
});

test("inceleme: eksen önerisi yalnız önceki eksenlerle daralır; isteğe bağlı/koşullu boş eksen seçilebilir; arama birimi", async () => {
  const {noValue, noValueLabel} = await import("../lib/commerce/product-picker");
  const {stockText} = await import("../lib/commerce/purchase");
  const f = fixture();
  const sel: Selection = {main: f.node("04"), group: f.node("0401"), external: f.node("040101"), model: f.civataModel};
  const axis = (s: Structure, field: string, selection: Selection) => pickOptions(s, {kind: "options", step: "axis", field, selection, q: "", offset: 0}).items!.map(i => i.label);
  // M8/20 mm seçiliyken Diş ölçüsü yine M8 ve M10'u önerir (sonraki eksen öncekini daraltmaz).
  assert.deepEqual(axis(f.s, f.thread, {...sel, values: {[f.thread]: f.m8, [f.length]: "20"}}), ["M10", "M8"]);
  // Boy isteğe bağlı: M10 kartlarından biri Boy'suz.
  const len = f.s.fields.find(x => x.id === f.length)!;
  let s = apply(f.s, {action: "save-field", id: len.id, revision: len.revision, scopeId: len.scopeId, label: len.label, kind: "number", unit: "mm", required: false, showWhen: null});
  const bare = id();
  s = apply(s, {action: "add-sku", productId: bare, combo: {modelId: f.civataModel, values: {[f.thread]: f.m10}, unit: "PAK", content: 10}, sku: null, barcode: ""});
  assert.deepEqual(axis(s, f.length, {...sel, values: {[f.thread]: f.m10}}), ["30 mm", noValueLabel]);
  assert.deepEqual(resolve(s, {...sel, values: {[f.thread]: f.m10, [f.length]: noValue}, unit: "PAK", content: 10}).map(p => p.productId), [bare], "boş Boy kartı tekil");
  assert.deepEqual(resolve(s, {...sel, values: {[f.thread]: f.m10, [f.length]: "30"}, unit: "PAK", content: 10}).map(p => p.productId), [f.c1]);
  const of = selectionOf(s, bare)!;
  assert.deepEqual([of.selection.values![f.length], of.labels["axis:" + f.length]], [noValue, noValueLabel], "ürün → seçimde boş eksen dolar");
  assert.equal(resolve(s, of.selection).length, 1);
  // Koşullu eksen (yalnız PAK'ta): ADT kartında değeri yok, seçilebilir.
  const tip = id();
  let m = apply(f.s, {action: "save-field", id: tip, revision: null, scopeId: f.node("010501"), label: "Paket tipi", kind: "text", unit: "", required: false, showWhen: {unit: ["PAK"]}});
  const blister = id();
  m = apply(m, {action: "add-sku", productId: blister, combo: {modelId: f.maketModel, values: {[f.width]: "18", [tip]: "Blister"}, unit: "PAK", content: 5}, sku: null, barcode: ""});
  const maket: Selection = {main: f.node("01"), group: f.node("0105"), external: f.node("010501"), model: f.maketModel, values: {[f.width]: "18"}};
  assert.deepEqual(axis(m, tip, maket), ["Blister", noValueLabel]);
  assert.deepEqual(resolve(m, {...maket, values: {[f.width]: "18", [tip]: noValue}, unit: "PAK", content: 5}).map(p => p.productId), [f.five]);
  assert.deepEqual(resolve(m, {...maket, values: {[f.width]: "18", [tip]: "Blister"}, unit: "PAK", content: 5}).map(p => p.productId), [blister]);
  // Arama sonucu birimi.
  assert.equal(stockText({units: 30, unit: "PAK", content: 5}, String), "30 PAK · 5 ADT/PAK");
  assert.equal(stockText({units: 12, unit: "ADT", content: 0}, String), "12 ADT");
  assert.equal(stockText({units: 30, unit: null, content: 0}, String), "30 adet");
  // #127: defteri doğrulanmayı bekleyen kartta adet yazılmaz; paket birimi korunur.
  assert.equal(stockText({units: 0, unit: "PAK", content: 5, ledger: "pending"}, String), "Stok doğrulanmayı bekliyor · PAK · 5 ADT/PAK");
  assert.equal(stockText({units: 0, unit: null, content: 0, ledger: "pending"}, String), "Stok doğrulanmayı bekliyor");
  assert.equal(stockText({units: 7, unit: null, content: 0, ledger: "opening"}, String), "7 adet");
});
