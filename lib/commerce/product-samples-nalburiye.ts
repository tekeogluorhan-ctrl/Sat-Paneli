/**
 * Nalburiye örnek SKU'ları (#118). Kaynak: aynı çalışma kitabının "Örnek Ürünler" sekmesi. YALNIZ test, fixture ve statik
 * demo içindir; üretim kodu bu dosyayı içe aktarmaz. Sütunlar: Model kodu · SKU · Ürün adı · Harici mal grubu ·
 * Varyant değerleri · Satış birimi.
 */
import { plan, emptyStructure, type PlanContext, type Structure, type StructureCommand } from "./product-structure";

export const nalburiyeSampleRows = `
0105-0001	0105-0001-18	Maket Bıçağı 18 mm Otomatik Kilitli	010501 Maket Bıçağı ve Yedek Uç	Bıçak genişliği / Boy = 18	ADT
0401-0001	0401-0001-M10X30	Altıbaşlı Cıvata DIN 933 8.8 Galvaniz M10×30 (10'lu)	040101 Altıbaşlı Cıvata	Diş ölçüsü = M10 · Boy = 30	PAK = 10 ADT
0401-0001	0401-0001-M10X40	Altıbaşlı Cıvata DIN 933 8.8 Galvaniz M10×40 (10'lu)	040101 Altıbaşlı Cıvata	Diş ölçüsü = M10 · Boy = 40	PAK = 10 ADT
0401-0001	0401-0001-M8X20	Altıbaşlı Cıvata DIN 933 8.8 Galvaniz M8×20 (20'li)	040101 Altıbaşlı Cıvata	Diş ölçüsü = M8 · Boy = 20	PAK = 20 ADT
0401-0001	0401-0001-M8X30	Altıbaşlı Cıvata DIN 933 8.8 Galvaniz M8×30 (20'li)	040101 Altıbaşlı Cıvata	Diş ölçüsü = M8 · Boy = 30	PAK = 20 ADT
`;


/**
 * Örnek yapı (test ve statik demo): Nalburiye şablonu + maket bıçağı (bıçak genişliği, mm) ve altıbaşlı cıvata (diş ölçüsü
 * seçenekleri M8/M10, boy mm) modelleri. SKU ve kart açmaz.
 */
export function sampleStructure(ctx: PlanContext) {
  let s: Structure = emptyStructure();
  const run = (c: StructureCommand) => { s = plan(s, c, ctx).next; };
  run({action: "load-template"});
  const ext = (code: string) => s.nodes.find(n => n.level === "external" && n.code === code)!;
  const field = (scope: string, label: string) => s.fields.find(f => f.scopeId === scope && f.label === label)!;
  const maket = ext("010501"), civata = ext("040101");
  const width = field(maket.id, "Bıçak genişliği / Boy"), thread = field(civata.id, "Diş ölçüsü"), length = field(civata.id, "Boy");
  run({action: "save-field", id: width.id, revision: width.revision, scopeId: maket.id, label: width.label, kind: "number", unit: "mm", required: true, showWhen: null});
  run({action: "save-field", id: thread.id, revision: thread.revision, scopeId: civata.id, label: thread.label, kind: "option", unit: "", required: true, showWhen: null});
  run({action: "save-field", id: length.id, revision: length.revision, scopeId: civata.id, label: length.label, kind: "number", unit: "mm", required: true, showWhen: null});
  for (const label of ["M8", "M10"]) run({action: "save-option", id: ctx.newId(), revision: null, fieldId: thread.id, label});
  const maketModel = ctx.newId(), civataModel = ctx.newId();
  run({action: "save-model", id: maketModel, revision: null, nodeId: maket.id, code: "0105-0001", name: "Metal Gövdeli Maket Bıçağı", attrs: {}});
  run({action: "save-model", id: civataModel, revision: null, nodeId: civata.id, code: "0401-0001", name: "Altıbaşlı Cıvata DIN 933 8.8 Galvaniz", attrs: {}});
  return {s, maket, civata, width: width.id, thread: thread.id, length: length.id, maketModel, civataModel};
}

/** Örnek SKU satırları Excel sınıflandırma satırına çevrilir (satır numarası 2'den). */
export const sampleSheetRows = () => nalburiyeSampleRows.trim().split("\n").map((line, i) => {
  const [modelCode, sku, name, external, values, unit] = line.split("\t");
  return {row: i + 2, sku, barcode: "", name, modelCode, external, values, unit};
});
