/**
 * Ortak ürün seçici (#119): Satın alma ve Fiziki envanter → Stok ekle. Saf kurallar; sunucu (`/api/product-structure?pick=`)
 * ve statik demo aynı fonksiyonları kullanır.
 *
 * Sıra: Ana grup → Mal grubu → Harici mal grubu → Model → Varyant eksenleri → Satış birimi → Birim içeriği. Her adım yalnız
 * seçili üst kayda bağlı aktif kayıtları önerir; üst zincir her istekte doğrulanır (başka dala ait veya pasif üst 422).
 * Model sonrası adımlar modelin sınıflandırılmış kartlarından daralır: varyant değeri, birim ve içerik ancak o seçimle var
 * olan bir karta götürüyorsa önerilir. Yazılan metin yalnız aramadır; kayıt seçilmeden değer oluşmaz.
 */
import { fold } from "./purchase";
import {
  axesOf, nodeOf, nodeUsable, packageText, standardName, StructureError, trNumber, unitOf, type PField, type PNode, type PSku,
  type Structure,
} from "./product-structure";

export const pickPage = 20;
/**
 * Boş eksen değeri (#119 inceleme): isteğe bağlı veya koşulu tutmayan eksende değeri olmayan kart bu değerle seçilir.
 * Kanonik değerler boş olamadığından ("" hiçbir gerçek değerle karışmaz) seçimde "bu eksende değer yok" demektir.
 */
export const noValue = "";
export const noValueLabel = "Boş (uygulanmaz)";
export const pickSteps = ["main", "group", "external", "model", "axis", "unit", "content"] as const;
export type PickStep = (typeof pickSteps)[number];
/** Seçim: kimlikler; `values` alan kimliği → kanonik değer (seçenek kimliği, "18", metin). */
export type Selection = {main?: string; group?: string; external?: string; model?: string; values?: Record<string, string>; unit?: string; content?: number};
export type PickItem = {value: string; label: string; code?: string; hint?: string};
export type PickQuery =
  | {kind: "options"; step: PickStep; field?: string; selection: Selection; q: string; offset: number}
  | {kind: "resolve"; selection: Selection}
  | {kind: "of"; product: string};
/** Seçimle eşleşen kart (fiziki SKU). */
export type PickProduct = {productId: string; sku: string; name: string; barcode: string; variant: string; unit: string; content: number; packLabel: string};
export type PickFields = {field: string; label: string}[];
/** Ürün → seçim (otomatik doldurma): kimlikler ve her adımın gösterilen adı. */
export type PickOf = {selection: Selection; labels: Record<string, string>; product: PickProduct} | null;
export type PickReply = {items?: PickItem[]; next?: number | null; axes?: PickFields; products?: PickProduct[]; of?: PickOf; error?: string};

const levelOf: Record<"main" | "group" | "external", PNode["level"]> = {main: "main", group: "group", external: "external"};
const invalid = (what: string) => new StructureError(what + " seçimi geçersiz veya artık aktif değil. Üst seçimi yeniden yapın.", 422);

/** Üst zinciri doğrular: her seçim bir öncekinin aktif çocuğu olmalı. Geçerli düğümleri döndürür. */
export function checkChain(s: Structure, sel: Selection, upTo: PickStep) {
  const order = pickSteps.indexOf(upTo);
  const need = (step: PickStep) => pickSteps.indexOf(step) < order;
  const node = (id: string | undefined, level: "main" | "group" | "external", parent: PNode | null, what: string) => {
    const n = nodeOf(s, id);
    if (!n || n.level !== levelOf[level] || (n.parentId ?? null) !== (parent?.id ?? null) || !nodeUsable(s, n)) throw invalid(what);
    return n;
  };
  const main = need("main") ? node(sel.main, "main", null, "Ana grup") : undefined;
  const group = need("group") ? node(sel.group, "group", main!, "Mal grubu") : undefined;
  const external = need("external") ? node(sel.external, "external", group!, "Harici mal grubu") : undefined;
  let model;
  if (need("model")) {
    model = s.models.find(m => m.id === sel.model);
    if (!model || model.nodeId !== external!.id || !model.active) throw invalid("Model");
  }
  return {main, group, external, model};
}

/**
 * Modelin seçimle uyumlu kartları: seçili varyant değerleri; `unit`/`content` true ise birim ve içerik de. Pasif alan, pasif
 * seçenek veya pasif birimdeki kart yeni seçimde çıkmaz (ürün aramasıyla yine bulunur).
 */
export function candidates(s: Structure, sel: Selection, use: {unit: boolean; content: boolean}): PSku[] {
  const {model} = checkChain(s, sel, "axis");
  const values = sel.values ?? {};
  const axes = axesOf(s, model!.nodeId, false);
  for (const id of Object.keys(values)) if (!axes.some(f => f.id === id)) throw invalid("Varyant ekseni");
  return s.skus.filter(k => k.modelId === model!.id && s.cards.some(c => c.id === k.productId && !c.archived)
    && Object.entries(values).every(([f, v]) => v === noValue ? k.values[f] === undefined : k.values[f] === v)
    && Object.entries(k.values).every(([f, v]) => { const field = axes.find(x => x.id === f); return !!field && (field.kind !== "option" || !!s.options.find(o => o.id === v && o.active)); })
    && (!use.unit || !sel.unit || k.unit === sel.unit)
    && (!use.content || sel.content === undefined || k.content === sel.content)
    && !!unitOf(s, k.unit)?.active);
}

export function valueLabel(s: Structure, f: PField, v: string): string {
  if (f.kind === "number") return trNumber(v) + (f.unit ? " " + f.unit : "");
  if (f.kind === "option") return s.options.find(o => o.id === v)?.label ?? v;
  if (f.kind === "bool") return v === "1" ? "Evet" : "Hayır";
  return v;
}
const matches = (q: string, ...texts: string[]) => {
  const tokens = fold(q).split(" ").filter(Boolean);
  const hay = fold(texts.join(" "));
  return tokens.every(t => hay.includes(t));
};
const page = (items: PickItem[], q: string, offset: number) => {
  const hit = items.filter(i => !q.trim() || matches(q, i.label, i.code ?? "", i.hint ?? ""));
  const start = Math.max(0, Math.min(offset, 10_000));
  return {items: hit.slice(start, start + pickPage), next: hit.length > start + pickPage ? start + pickPage : null};
};
const byCode = (a: PickItem, b: PickItem) => (a.code ?? a.label).localeCompare(b.code ?? b.label, "tr", {numeric: true});

/** Modelin seçicide gösterilecek varyant eksenleri: aktif ve en az bir uygun kartta değeri olan. */
export function pickAxes(s: Structure, sel: Selection): PickFields {
  const pool = candidates(s, {...sel, values: {}}, {unit: false, content: false});
  return axesOf(s, s.models.find(m => m.id === sel.model)!.nodeId, false).filter(f => pool.some(k => k.values[f.id] !== undefined))
    .map(f => ({field: f.id, label: f.label + (f.kind === "number" && f.unit ? " (" + f.unit + ")" : "")}));
}

export function pickOptions(s: Structure, query: Extract<PickQuery, {kind: "options"}>): PickReply {
  const {step, selection: sel, q, offset} = query;
  if (step === "main" || step === "group" || step === "external") {
    const {main, group} = checkChain(s, sel, step);
    const parent = step === "main" ? null : step === "group" ? main! : group!;
    const items = s.nodes.filter(n => n.level === step && (n.parentId ?? null) === (parent?.id ?? null) && n.active)
      .map(n => ({value: n.id, label: n.name, code: n.code})).sort(byCode);
    return page(items, q, offset);
  }
  if (step === "model") {
    const {external} = checkChain(s, sel, "model");
    const items = s.models.filter(m => m.nodeId === external!.id && m.active).map(m => {
      const n = s.skus.filter(k => k.modelId === m.id && !s.cards.find(c => c.id === k.productId)?.archived).length;
      return {value: m.id, label: m.name, code: m.code, hint: n + " SKU"};
    }).sort(byCode);
    return page(items, q, offset);
  }
  if (step === "axis") {
    const field = s.fields.find(f => f.id === query.field && f.active);
    const model = checkChain(s, sel, "axis").model!;
    if (!field || field.scopeId !== model.nodeId) throw invalid("Varyant ekseni");
    // Yalnız sıradaki önceki eksenlerin seçimleriyle daraltılır (#119 inceleme): sonraki eksen seçimi önceki eksenin
    // seçeneklerini gizlemez; önceki eksen değişince ekran sonraki eksenleri temizler.
    const order = axesOf(s, model.nodeId, false).map(f => f.id);
    const before = new Set(order.slice(0, order.indexOf(field.id)));
    const earlier = Object.fromEntries(Object.entries(sel.values ?? {}).filter(([f]) => before.has(f)));
    const pool = candidates(s, {...sel, values: earlier}, {unit: false, content: false});
    const seen = new Map<string, PickItem>();
    let empty = false;
    for (const k of pool) {
      const v = k.values[field.id];
      if (v === undefined) empty = true; else if (!seen.has(v)) seen.set(v, {value: v, label: valueLabel(s, field, v)});
    }
    const items = [...seen.values()].sort((a, b) => field.kind === "number" ? Number(a.value) - Number(b.value) : a.label.localeCompare(b.label, "tr"));
    // İsteğe bağlı veya koşullu eksende değeri olmayan kart da seçilebilir.
    if (empty) items.push({value: noValue, label: noValueLabel, hint: "Bu eksende değeri olmayan kart"});
    return page(items, q, offset);
  }
  if (step === "unit") {
    const pool = candidates(s, sel, {unit: false, content: false});
    const items = [...new Set(pool.map(k => k.unit))].map(code => ({value: code, label: code + " · " + (unitOf(s, code)?.name ?? "")}))
      .sort((a, b) => (unitOf(s, a.value)?.sort ?? 0) - (unitOf(s, b.value)?.sort ?? 0));
    return page(items, q, offset);
  }
  if (!sel.unit) throw invalid("Satış birimi");
  const pool = candidates(s, sel, {unit: true, content: false});
  if (!unitOf(s, sel.unit)?.packaged) return {items: [], next: null};
  const items = [...new Set(pool.map(k => k.content))].sort((a, b) => a - b)
    .map(c => ({value: String(c), label: c + " ADT", hint: packageText(s, sel.unit!, c)}));
  return page(items, q, offset);
}

const productOf = (s: Structure, k: PSku): PickProduct => {
  const card = s.cards.find(c => c.id === k.productId)!;
  return {productId: card.id, sku: card.sku, name: card.name, barcode: card.barcode, variant: card.variant, unit: k.unit, content: k.content,
    packLabel: packageText(s, k.unit, k.content) || k.unit};
};

/** Seçimle eşleşen kartlar (en çok 20). Model seçilmeden boş. */
export function resolve(s: Structure, sel: Selection): PickProduct[] {
  if (!sel.model) return [];
  return candidates(s, sel, {unit: true, content: true}).slice(0, pickPage).map(k => productOf(s, k));
}

/** Kartın sınıflandırmasından seçim (otomatik doldurma). Sınıflandırılmamış kart → null. */
export function selectionOf(s: Structure, productId: string): PickOf {
  const k = s.skus.find(x => x.productId === productId);
  if (!k || !s.cards.some(c => c.id === productId)) return null;
  const model = s.models.find(m => m.id === k.modelId);
  const ext = nodeOf(s, model?.nodeId), group = nodeOf(s, ext?.parentId), main = nodeOf(s, group?.parentId);
  if (!model || !ext || !group || !main) return null;
  const labels: Record<string, string> = {main: main.name, group: group.name, external: ext.name, model: model.name, unit: k.unit + " · " + (unitOf(s, k.unit)?.name ?? "")};
  // Seçicide görünen her eksen dolar: değeri olmayan eksen "Boş (uygulanmaz)" olarak seçilir.
  let shown = new Set<string>();
  try { shown = new Set(pickAxes(s, {main: main.id, group: group.id, external: ext.id, model: model.id}).map(a => a.field)); }
  catch { /* pasif model veya kategori: yalnız kartın kendi değerleri */ }
  const values: Record<string, string> = {};
  for (const f of axesOf(s, ext.id)) {
    if (k.values[f.id] !== undefined) { values[f.id] = k.values[f.id]; labels["axis:" + f.id] = valueLabel(s, f, k.values[f.id]); }
    else if (shown.has(f.id)) { values[f.id] = noValue; labels["axis:" + f.id] = noValueLabel; }
  }
  if (k.content) labels.content = k.content + " ADT";
  return {selection: {main: main.id, group: group.id, external: ext.id, model: model.id, values, unit: k.unit, content: k.content || undefined},
    labels, product: productOf(s, k)};
}

export function runPick(s: Structure, query: PickQuery): PickReply {
  if (query.kind === "of") return {of: selectionOf(s, query.product)};
  if (query.kind === "resolve") return {products: resolve(s, query.selection), axes: query.selection.model ? pickAxes(s, query.selection) : []};
  return pickOptions(s, query);
}

/** Satır ve stok girişinde gösterilen birim alış fiyatı: toplam ÷ alınan miktar (kuruş, yarım yukarı). */
export const unitPrice = (total: bigint, units: number) => units > 0 ? (total * BigInt(2) + BigInt(units)) / (BigInt(2) * BigInt(units)) : null;
export { standardName };
