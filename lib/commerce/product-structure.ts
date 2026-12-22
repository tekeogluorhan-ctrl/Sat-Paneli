/**
 * Ürün yapısı (#118): kategori ağacı, alan tanımları, izinli seçenekler, satış birimleri, modeller ve fiziki karta bağlı SKU
 * sınıflandırması. Bu dosya saf kurallardır; sunucu (`product-structure-store.ts`, D1) ve statik demo
 * (`product-structure-memory.ts`) aynı planlayıcıyı kullanır.
 *
 * Planlayıcı, sahibin bütün yapısının bir kopyası üzerinde komutu uygular, sonra eski ve yeni durumu karşılaştırarak
 * satır değişikliklerini (`Change`) ve kullanıcıya gösterilecek etkileri (`Effects`) üretir. Önizleme ile uygulama aynı
 * hesaptır; uygulama yalnız değişiklikleri yazar.
 *
 * SKU anahtarı: model + normalleştirilmiş varyant değerleri (alan kimliğine göre sıralı; alan sırası, etiket ve gösterim
 * adından bağımsız) + satış birimi + içerik (paketsiz birimde 0). Şablon sürümü anahtara girmez.
 */
import { fold } from "./purchase";

export class StructureError extends Error {
  /** `effects`: önizleme değiştiyse güncel etkiler (kullanıcı yeniden onaylar). */
  constructor(message: string, public status = 422, public effects?: Effects & {token: string}) { super(message); }
}

// ── Tipler ─────────────────────────────────────────────────────────────────────────────────────────────────────
export const levels = ["main", "group", "external"] as const;
export type Level = (typeof levels)[number];
export const levelNames: Record<Level, string> = {main: "Ana grup", group: "Mal grubu", external: "Harici mal grubu"};
export const parentLevel: Record<Level, Level | null> = {main: null, group: "main", external: "group"};
export const childLevel: Record<Level, Level | null> = {main: "group", group: "external", external: null};
export const fieldKinds = ["number", "option", "bool", "text"] as const;
export type FieldKind = (typeof fieldKinds)[number];
export const kindNames: Record<FieldKind, string> = {number: "Sayısal ölçü", option: "İzinli seçenek", bool: "Evet / hayır", text: "Metin"};

/** Görünme koşulu: satış birimi kodlarından biri seçiliyse veya bir seçenek alanında belirtilen seçeneklerden biri seçiliyse. */
export type Condition = {unit: string[]} | {field: string; options: string[]};
/** Değerler kanonik metin: seçenek → seçenek kimliği, sayı → "18" / "2.5", evet/hayır → "1" / "0", metin → metin. */
export type Values = Record<string, string>;

export type PNode = {id: string; level: Level; parentId: string | null; code: string; name: string; classCode: string; axisNote: string;
  sort: number; active: boolean; revision: string};
export type PField = {id: string; scopeId: string; label: string; kind: FieldKind; unit: string; required: boolean; showWhen: Condition | null;
  sort: number; active: boolean; revision: string};
export type POption = {id: string; fieldId: string; label: string; sort: number; active: boolean; revision: string};
export type PUnit = {code: string; name: string; packaged: boolean; sort: number; active: boolean; revision: string};
export type PModel = {id: string; nodeId: string; code: string; name: string; attrs: Values; sort: number; active: boolean; revision: string};
export type PSku = {productId: string; modelId: string; variantKey: string; values: Values; unit: string; content: number; status: "ok" | "review";
  revision: string};
/** Fiziki kartın bu ekranda kullanılan alanları (kimlik, SKU, ad); bakiye ve maliyet burada okunmaz ve yazılmaz. */
export type PCard = {id: string; sku: string; name: string; barcode: string; variant: string; revision: string;
  /** Kart arşivde (#145): yapı kaydı kalır, ürün seçicide önerilmez. */
  archived?: boolean};
export type PTemplate = {template: string; version: string; loadedAt: number};
export type Structure = {nodes: PNode[]; fields: PField[]; options: POption[]; units: PUnit[]; models: PModel[]; skus: PSku[]; cards: PCard[];
  templates: PTemplate[]};
export const emptyStructure = (): Structure => ({nodes: [], fields: [], options: [], units: [], models: [], skus: [], cards: [], templates: []});

export const tables = ["nodes", "fields", "options", "units", "models", "skus", "cards", "templates"] as const;
export type Table = (typeof tables)[number];
type RowOf<T extends Table> = Structure[T][number];
export const rowKey = (table: Table, row: Record<string, unknown>): string =>
  table === "units" ? String(row.code) : table === "skus" ? String(row.productId) : table === "templates" ? row.template + "|" + row.version : String(row.id);

export type Change =
  | {op: "insert"; table: Table; key: string; row: Record<string, unknown>}
  | {op: "update"; table: Table; key: string; expect: string; row: Record<string, unknown>}
  | {op: "delete"; table: Table; key: string; expect: string; row: Record<string, unknown>};

export type Rename = {productId: string; sku: string; before: string; after: string};
export type Review = {productId: string; sku: string; name: string; reason: string};
export type Effects = {
  /** Uygulanınca yazılacak satır sayıları (tabloya göre). */
  counts: Partial<Record<Table, {insert: number; update: number; delete: number}>>;
  /** Standart adı değişen kartlar (kart adı eski standart adla aynıysa güncellenir; kimlik ve SKU değişmez). */
  renamed: Rename[];
  /** Anlamı belirsizleşen ve incelemeye bırakılan kartlar. */
  review: Review[];
  notes: string[];
  /** SKU kombinasyonu: bulunan veya açılacak kart. */
  sku?: {productId: string; sku: string; name: string; existing: boolean};
  /** Excel sınıflandırma önizlemesi (satır başına durum). */
  classify?: Omit<ClassifyRow, "combo">[];
  /** Şablon: mevcut kategori kodu şablondan farklı bir üst yolda (yükleme yapılmaz). */
  conflicts?: string[];
};

/**
 * Önizleme kimliği: etkilerin kararlı özeti (FNV-1a 64). Uygula isteği kullanıcının gördüğü önizlemenin kimliğini taşır;
 * sunucu aynı komutu güncel yapıda yeniden planlar ve kimlik tutmazsa yazmadan 409 ile yeni önizlemeyi döndürür.
 */
export function effectsToken(e: Effects): string {
  const text = JSON.stringify(e);
  const prime = BigInt("0x100000001b3");
  let h = BigInt("0xcbf29ce484222325");
  for (let i = 0; i < text.length; i++) h = BigInt.asUintN(64, (h ^ BigInt(text.charCodeAt(i))) * prime);
  return h.toString(16).padStart(16, "0");
}
export const changedPreview = "Önizlemeden sonra ürün yapısı veya etkilenen kartlar değişti. Yeni önizlemeyi kontrol edip yeniden onaylayın.";
/** Uygula: kullanıcının onayladığı önizleme kimliği güncel planla aynı olmalı. */
export function confirmPreview(result: Plan, token: string | undefined) {
  const current = effectsToken(result.effects);
  if (token !== current) throw new StructureError(token ? changedPreview : "Önce önizleyin; uygulama önizleme onayıyla yapılır.", 409, {...result.effects, token: current});
}
export type Plan = {next: Structure; changes: Change[]; effects: Effects};

// ── Normalizasyon ve biçim ─────────────────────────────────────────────────────────────────────────────────────
const controls = /[\u0000-\u001f\u007f]/;
export const cleanText = (value: string, max: number, what: string) => {
  const text = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!text) throw new StructureError(what + " boş olamaz.");
  if (text.length > max || controls.test(text)) throw new StructureError(what + " geçersiz (en çok " + max + " karakter).");
  return text;
};
export const labelKey = (label: string) => fold(label);
export const codePattern = /^[0-9A-Za-z][0-9A-Za-z._-]{0,31}$/;

/** Sayıyı kanonik metne çevirir: "18", "18,0", "18.50" → "18" / "18.5". Pozitif, en çok 4 ondalık. */
export function canonicalNumber(raw: string): string | null {
  const text = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d{1,9}(\.\d{1,4})?$/.test(text)) return null;
  const [int, frac = ""] = text.split(".");
  const i = int.replace(/^0+(?=\d)/, ""), f = frac.replace(/0+$/, "");
  if (Number(i) === 0 && !f) return null;
  return f ? i + "." + f : i;
}
export const trNumber = (canonical: string) => canonical.replace(".", ",");

/** Türkçe sayı eki: 5'li, 10'lu, 3'lü, 6'lı, 100'lü, 1000'li. */
export function countSuffix(n: number): string {
  const ones = ["", "li", "li", "lü", "lü", "li", "lı", "li", "li", "lu"];
  const tens = ["", "lu", "li", "lu", "lı", "li", "lı", "li", "li", "lı"];
  if (n % 10) return "'" + ones[n % 10];
  if (n % 100) return "'" + tens[(n % 100) / 10];
  if (n % 1000) return "'lü";
  if (n % 1_000_000) return "'li";
  return "'lu";
}
export const maxContent = 100_000;

// ── Okuma yardımcıları ─────────────────────────────────────────────────────────────────────────────────────────
const bySort = <T extends {sort: number}>(a: T, b: T) => a.sort - b.sort;
export const nodeOf = (s: Structure, id: string | null | undefined) => id ? s.nodes.find(n => n.id === id) : undefined;
export const ancestors = (s: Structure, node: PNode | undefined): PNode[] => {
  const out: PNode[] = [];
  for (let n = node; n; n = nodeOf(s, n.parentId)) out.unshift(n);
  return out;
};
/** Düğüm ve bütün üstleri aktif mi (pasif üst, alt kayıtları yeni seçimlerden çıkarır). */
export const nodeUsable = (s: Structure, node: PNode | undefined) => !!node && ancestors(s, node).every(n => n.active);
export const mainOf = (s: Structure, node: PNode | undefined) => ancestors(s, node)[0];
/** Harici mal grubunun varyant eksenleri (sıralı). `all`: pasifler dahil. */
export const axesOf = (s: Structure, nodeId: string, all = true) => s.fields.filter(f => f.scopeId === nodeId && (all || f.active)).sort(bySort);
/** Modelin ana grup alanları (model özellikleri). */
export const attributesOf = (s: Structure, nodeId: string, all = true) => {
  const main = mainOf(s, nodeOf(s, nodeId));
  return main ? s.fields.filter(f => f.scopeId === main.id && (all || f.active)).sort(bySort) : [];
};
export const optionsOf = (s: Structure, fieldId: string, all = true) => s.options.filter(o => o.fieldId === fieldId && (all || o.active)).sort(bySort);
export const unitOf = (s: Structure, code: string) => s.units.find(u => u.code === code);

export function visible(field: PField, ctx: {unit: string; values: Values}): boolean {
  const w = field.showWhen;
  if (!w) return true;
  if ("unit" in w) return w.unit.includes(ctx.unit);
  return w.options.includes(ctx.values[w.field] ?? "");
}

/** Varyant anahtarı: alan kimliğine göre sıralı `alan=değer`; metin katlanır. Alan sırası ve etiketlerden bağımsız. */
export function variantKey(s: Structure, values: Values): string {
  return Object.keys(values).sort().map(id => {
    const f = s.fields.find(x => x.id === id);
    const v = values[id];
    return id + "=" + (f?.kind === "text" ? fold(v) : v);
  }).join("|");
}

function valueText(s: Structure, f: PField, v: string): string | null {
  if (f.kind === "number") return trNumber(v) + (f.unit ? " " + f.unit : "");
  if (f.kind === "option") return s.options.find(o => o.id === v)?.label ?? null;
  if (f.kind === "bool") return v === "1" ? f.label : null;
  return v;
}
export function packageText(s: Structure, unit: string, content: number): string {
  const u = unitOf(s, unit);
  return u?.packaged && content > 0 ? content + countSuffix(content) + " " + u.name : "";
}
/** Varyant özeti (kartın `variant` alanı): "18 mm · 5'li Paket". */
export function variantText(s: Structure, sku: Pick<PSku, "modelId" | "values" | "unit" | "content">): string {
  const model = s.models.find(m => m.id === sku.modelId);
  const parts = model ? axesOf(s, model.nodeId).flatMap(f => sku.values[f.id] === undefined ? [] : [valueText(s, f, sku.values[f.id])].filter(Boolean) as string[]) : [];
  const pack = packageText(s, sku.unit, sku.content);
  return [...parts, ...(pack ? [pack] : [])].join(" · ");
}
/** Standart ürün adı: "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)". Sunucuda üretilir; demo aynı fonksiyonu kullanır. */
export function standardName(s: Structure, sku: Pick<PSku, "modelId" | "values" | "unit" | "content">): string {
  const model = s.models.find(m => m.id === sku.modelId);
  if (!model) return "";
  const parts = axesOf(s, model.nodeId).flatMap(f => sku.values[f.id] === undefined ? [] : [valueText(s, f, sku.values[f.id])].filter(Boolean) as string[]);
  const pack = packageText(s, sku.unit, sku.content);
  return [model.name, ...parts].join(" ") + (pack ? " (" + pack + ")" : "");
}

// ── Değer ve kombinasyon doğrulaması ───────────────────────────────────────────────────────────────────────────
/** Ham değeri alan türüne göre kanonik değere çevirir. `allowInactive`: eski kayıtlar için pasif seçenek kabul edilir. */
export function canonicalValue(s: Structure, f: PField, raw: string, allowInactive: boolean): string {
  const text = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  if (f.kind === "number") {
    const unit = f.unit && text.toLocaleLowerCase("tr").endsWith(f.unit.toLocaleLowerCase("tr")) ? text.slice(0, -f.unit.length) : text;
    const n = canonicalNumber(unit);
    if (n === null) throw new StructureError(f.label + ": pozitif sayı girin (en çok 4 ondalık).");
    return n;
  }
  if (f.kind === "bool") {
    const k = fold(text);
    if (["1", "evet", "var", "true"].includes(k)) return "1";
    if (["0", "hayir", "yok", "false"].includes(k)) return "0";
    throw new StructureError(f.label + ": evet veya hayır seçin.");
  }
  if (f.kind === "option") {
    const options = optionsOf(s, f.id).filter(o => allowInactive || o.active);
    const hit = options.find(o => o.id === text) ?? options.find(o => labelKey(o.label) === fold(text));
    if (!hit) throw new StructureError(f.label + ": izinli seçeneklerden birini seçin" + (text ? " (" + text + " yok)" : "") + ".");
    return hit.id;
  }
  if (!text || text.length > 80 || controls.test(text)) throw new StructureError(f.label + ": metin 1–80 karakter olmalı.");
  return text;
}

export type ComboInput = {modelId: string; values: Record<string, string>; unit: string; content: number | null};
export type Combo = {modelId: string; values: Values; unit: string; content: number; variantKey: string};

/**
 * Kombinasyonu doğrular ve kanonik biçime getirir. Yeni SKU (`existing=false`) için model, grup, alan, seçenek ve birim
 * aktif olmalı; mevcut kart sınıflandırmasında (`existing=true`) pasif kayıtlar kabul edilir (eski kayıtlar görünür kalır).
 */
export function checkCombo(s: Structure, input: ComboInput, existing: boolean): Combo {
  const model = s.models.find(m => m.id === input.modelId);
  if (!model) throw new StructureError("Model bulunamadı.", 404);
  const node = nodeOf(s, model.nodeId);
  if (!node || node.level !== "external") throw new StructureError("Modelin harici mal grubu bulunamadı.", 404);
  if (!existing && (!model.active || !nodeUsable(s, node))) throw new StructureError("Pasif model veya kategoride yeni SKU açılamaz.");
  const unit = unitOf(s, input.unit.trim().toLocaleUpperCase("tr"));
  if (!unit || (!existing && !unit.active)) throw new StructureError("Satış birimini seçin.");
  let content = 0;
  if (unit.packaged) {
    if (input.content === null || !Number.isInteger(input.content) || input.content < 1 || input.content > maxContent)
      throw new StructureError(unit.code + " için birim içeriğini (kaç adet) 1–" + maxContent + " arası tam sayı girin.");
    content = input.content;
  } else if (input.content !== null && input.content !== 0) throw new StructureError(unit.code + " seçiminde birim içeriği uygulanamaz.");
  const axes = axesOf(s, node.id).filter(f => existing || f.active);
  for (const id of Object.keys(input.values)) if (!axes.some(f => f.id === id)) throw new StructureError("Bu harici mal grubunda olmayan alan: " + id + ".");
  const values: Values = {};
  // Koşullu alanlar önceki seçimlere bağlı olabilir: sırayla değerlendir.
  for (const f of axes) {
    const raw = input.values[f.id];
    const given = raw !== undefined && raw.trim() !== "";
    if (!visible(f, {unit: unit.code, values})) {
      if (given) throw new StructureError(f.label + " bu seçimde uygulanamaz.");
      continue;
    }
    if (!given) { if (f.required) throw new StructureError(f.label + " zorunlu."); continue; }
    values[f.id] = canonicalValue(s, f, raw, existing);
  }
  return {modelId: model.id, values, unit: unit.code, content, variantKey: variantKey(s, values)};
}
export const comboId = (c: Pick<Combo, "modelId" | "variantKey" | "unit" | "content">) => [c.modelId, c.variantKey, c.unit, c.content].join("\u0000");
export const findCombo = (s: Structure, c: Combo) => s.skus.find(k => comboId(k) === comboId(c));

/** SKU kodu önerisi: model kodu + varyant değerleri (+ paketli birimde birim ve içerik). Kullanılıyorsa -2, -3… */
export function suggestSku(s: Structure, c: Combo): string {
  const model = s.models.find(m => m.id === c.modelId)!;
  const part = (f: PField, v: string) => f.kind === "option" ? s.options.find(o => o.id === v)?.label ?? v : f.kind === "bool" ? (v === "1" ? f.label : "") : v;
  const tokens = axesOf(s, model.nodeId).flatMap(f => c.values[f.id] === undefined ? [] : [part(f, c.values[f.id])])
    .map(t => fold(t).replace(/[^a-z0-9.]/g, "").toUpperCase()).filter(Boolean);
  let base = model.code + (tokens.length ? "-" + tokens.join("X") : "");
  if (unitOf(s, c.unit)?.packaged) base += "-" + c.unit + c.content;
  base = base.slice(0, 140);
  const taken = new Set(s.cards.map(k => k.sku.toLocaleUpperCase("tr")));
  let sku = base;
  for (let i = 2; taken.has(sku.toLocaleUpperCase("tr")); i++) sku = base + "-" + i;
  return sku;
}

// ── Komutlar ───────────────────────────────────────────────────────────────────────────────────────────────────
export type StructureCommand =
  | {action: "save-node"; id: string; revision: string | null; level: Level; parentId: string | null; code: string; name: string}
  | {action: "save-field"; id: string; revision: string | null; scopeId: string; label: string; kind: FieldKind; unit: string; required: boolean;
      showWhen: Condition | null}
  | {action: "move-field"; id: string; revision: string; direction: -1 | 1}
  | {action: "save-option"; id: string; revision: string | null; fieldId: string; label: string}
  | {action: "save-unit"; code: string; revision: string | null; name: string; packaged: boolean}
  | {action: "save-model"; id: string; revision: string | null; nodeId: string; code: string; name: string; attrs: Record<string, string>}
  | {action: "set-active"; table: "nodes" | "fields" | "options" | "units" | "models"; key: string; revision: string; active: boolean}
  | {action: "remove"; table: "nodes" | "fields" | "options" | "units" | "models"; key: string; revision: string}
  | {action: "add-sku"; productId: string; combo: ComboInput; sku: string | null; barcode: string}
  | {action: "load-template"}
  | {action: "classify"; rows: SheetRow[]; approve: number[]; expect: Record<number, string>};

export type PlanContext = {now: number; newId: () => string; template: TemplateRows};

/** Komutu uygular; geçersizse `StructureError`. Dönen plan önizleme ve uygulama için aynıdır. */
export function plan(current: Structure, command: StructureCommand, ctx: PlanContext): Plan {
  const next = structuredClone(current);
  const notes: string[] = [];
  let sku: Effects["sku"];
  let classified: Effects["classify"];
  const rev = () => ctx.newId();
  const find = <T extends Table>(table: T, key: string) => (next[table] as RowOf<T>[]).find(r => rowKey(table, r as Record<string, unknown>) === key);
  const expectRev = (row: {revision: string} | undefined, revision: string | null, what: string) => {
    if (!row) throw new StructureError(what + " bulunamadı.", 404);
    if (row.revision !== revision) throw new StructureError(what + " bu arada değişti. Güncel hâlini görüp yeniden deneyin.", 409);
  };
  switch (command.action) {
    case "save-node": {
      const code = command.code.trim(), name = cleanText(command.name, 120, "Kategori adı");
      if (!codePattern.test(code)) throw new StructureError("Kod harf, rakam, nokta, tire veya alt çizgi olmalı (en çok 32).");
      const parentLv = parentLevel[command.level];
      const parent = nodeOf(next, command.parentId);
      if (parentLv ? !parent || parent.level !== parentLv : command.parentId !== null) throw new StructureError("Üst kategori bulunamadı.", 404);
      if (next.nodes.some(n => n.level === command.level && n.code === code && n.id !== command.id))
        throw new StructureError(levelNames[command.level] + " kodu " + code + " kullanılıyor.", 409);
      const row = find("nodes", command.id);
      if (row) {
        expectRev(row, command.revision, "Kategori");
        if (row.level !== command.level || row.parentId !== command.parentId) throw new StructureError("Kategori düzeyi veya üstü değiştirilemez.");
        Object.assign(row, {code, name});
      } else {
        if (command.revision !== null) throw new StructureError("Kategori bulunamadı.", 404);
        if (parent && !nodeUsable(next, parent)) throw new StructureError("Pasif kategorinin altına kayıt eklenemez.");
        next.nodes.push({id: command.id, level: command.level, parentId: command.parentId, code, name, classCode: "", axisNote: "",
          sort: next.nodes.filter(n => n.parentId === command.parentId).length, active: true, revision: rev()});
      }
      break;
    }
    case "save-field": {
      const label = cleanText(command.label, 60, "Alan adı");
      const scope = nodeOf(next, command.scopeId);
      if (!scope || scope.level === "group") throw new StructureError("Alan ana grup (model özelliği) veya harici mal grubu (varyant ekseni) için tanımlanır.", 404);
      const unit = command.kind === "number" ? command.unit.trim() : "";
      if (unit.length > 12 || controls.test(unit)) throw new StructureError("Ölçü birimi en çok 12 karakter.");
      if (next.fields.some(f => f.scopeId === scope.id && labelKey(f.label) === labelKey(label) && f.id !== command.id))
        throw new StructureError("Bu grupta " + label + " alanı zaten var.", 409);
      const w = command.showWhen;
      if (w && "unit" in w) {
        if (scope.level !== "external") throw new StructureError("Satış birimine bağlı koşul yalnız varyant ekseninde kullanılır.");
        if (!w.unit.length || w.unit.some(c => !unitOf(next, c))) throw new StructureError("Koşuldaki satış birimi bulunamadı.");
      }
      if (w && "field" in w) {
        const by = next.fields.find(f => f.id === w.field);
        if (!by || by.scopeId !== scope.id || by.kind !== "option" || by.id === command.id) throw new StructureError("Koşul aynı gruptaki bir seçenek alanına bağlanmalı.");
        if (!w.options.length || w.options.some(o => !next.options.some(x => x.id === o && x.fieldId === by.id))) throw new StructureError("Koşuldaki seçenek bulunamadı.");
      }
      const row = find("fields", command.id);
      if (row) {
        expectRev(row, command.revision, "Alan");
        if (row.scopeId !== scope.id) throw new StructureError("Alanın grubu değiştirilemez.");
        const used = fieldUsed(next, row.id);
        if (used && row.kind !== command.kind) throw new StructureError("Kullanımdaki alanın türü değiştirilemez. Yeni alan açıp eskisini pasife alın.");
        if (used && row.kind === "number" && row.unit !== unit) throw new StructureError("Kullanımdaki sayısal alanın ölçü birimi değiştirilemez. Yeni alan açın.");
        Object.assign(row, {label, kind: command.kind, unit, required: command.required, showWhen: w});
      } else {
        if (command.revision !== null) throw new StructureError("Alan bulunamadı.", 404);
        if (!nodeUsable(next, scope)) throw new StructureError("Pasif kategoriye alan eklenemez.");
        next.fields.push({id: command.id, scopeId: scope.id, label, kind: command.kind, unit, required: command.required, showWhen: w,
          sort: Math.max(-1, ...next.fields.filter(f => f.scopeId === scope.id).map(f => f.sort)) + 1, active: true, revision: rev()});
      }
      break;
    }
    case "move-field": {
      const row = find("fields", command.id);
      expectRev(row, command.revision, "Alan");
      const list = next.fields.filter(f => f.scopeId === row!.scopeId).sort(bySort);
      const i = list.indexOf(row!), j = i + command.direction;
      if (j < 0 || j >= list.length) break;
      [list[i], list[j]] = [list[j], list[i]];
      list.forEach((f, k) => { f.sort = k; });
      break;
    }
    case "save-option": {
      const label = cleanText(command.label, 60, "Seçenek");
      const field = next.fields.find(f => f.id === command.fieldId);
      if (!field || field.kind !== "option") throw new StructureError("Seçenek alanı bulunamadı.", 404);
      if (next.options.some(o => o.fieldId === field.id && labelKey(o.label) === labelKey(label) && o.id !== command.id))
        throw new StructureError(label + " seçeneği zaten var.", 409);
      const row = find("options", command.id);
      if (row) { expectRev(row, command.revision, "Seçenek"); if (row.fieldId !== field.id) throw new StructureError("Seçeneğin alanı değiştirilemez."); row.label = label; }
      else {
        if (command.revision !== null) throw new StructureError("Seçenek bulunamadı.", 404);
        next.options.push({id: command.id, fieldId: field.id, label, sort: optionsOf(next, field.id).length, active: true, revision: rev()});
      }
      break;
    }
    case "save-unit": {
      const code = command.code.trim().toLocaleUpperCase("tr"), name = cleanText(command.name, 30, "Birim adı");
      if (!/^[A-ZÇĞİÖŞÜ0-9]{1,8}$/.test(code)) throw new StructureError("Birim kodu 1–8 harf veya rakam (örn. ADT, PAK).");
      const row = find("units", code);
      if (row) {
        expectRev(row, command.revision, "Birim");
        if (row.packaged !== command.packaged && next.skus.some(k => k.unit === code)) throw new StructureError("Kullanımdaki birimin paket özelliği değiştirilemez.");
        Object.assign(row, {name, packaged: command.packaged});
      } else {
        if (command.revision !== null) throw new StructureError("Birim bulunamadı.", 404);
        next.units.push({code, name, packaged: command.packaged, sort: next.units.length, active: true, revision: rev()});
      }
      break;
    }
    case "save-model": {
      const code = command.code.trim(), name = cleanText(command.name, 120, "Model adı");
      if (!codePattern.test(code)) throw new StructureError("Model kodu harf, rakam, nokta, tire veya alt çizgi olmalı (en çok 32).");
      const node = nodeOf(next, command.nodeId);
      if (!node || node.level !== "external") throw new StructureError("Model bir harici mal grubuna eklenir.", 404);
      if (next.models.some(m => m.code === code && m.id !== command.id)) throw new StructureError("Model kodu " + code + " kullanılıyor.", 409);
      const row = find("models", command.id);
      const fields = attributesOf(next, node.id).filter(f => f.active || (row && row.attrs[f.id] !== undefined));
      for (const id of Object.keys(command.attrs)) if (!fields.some(f => f.id === id)) throw new StructureError("Bu ana grupta olmayan özellik: " + id + ".");
      const attrs: Values = {};
      for (const f of fields) {
        const raw = command.attrs[f.id];
        if (!visible(f, {unit: "", values: attrs})) continue;
        if (raw === undefined || raw.trim() === "") { if (f.required) throw new StructureError(f.label + " zorunlu."); continue; }
        attrs[f.id] = canonicalValue(next, f, raw, !!row && row.attrs[f.id] === raw);
      }
      if (row) {
        expectRev(row, command.revision, "Model");
        if (row.nodeId !== node.id && next.skus.some(k => k.modelId === row.id)) throw new StructureError("SKU'su olan modelin grubu değiştirilemez.");
        Object.assign(row, {code, name, nodeId: node.id, attrs});
      } else {
        if (command.revision !== null) throw new StructureError("Model bulunamadı.", 404);
        if (!nodeUsable(next, node)) throw new StructureError("Pasif kategoriye model eklenemez.");
        next.models.push({id: command.id, nodeId: node.id, code, name, attrs, sort: next.models.filter(m => m.nodeId === node.id).length, active: true, revision: rev()});
      }
      break;
    }
    case "set-active": {
      const row = find(command.table, command.key) as {revision: string; active: boolean} | undefined;
      expectRev(row, command.revision, recordName[command.table]);
      row!.active = command.active;
      break;
    }
    case "remove": {
      const row = find(command.table, command.key) as Record<string, unknown> & {revision: string} | undefined;
      expectRev(row, command.revision, recordName[command.table]);
      const why = removeBlock(next, command.table, command.key);
      if (why) throw new StructureError(why + " Silmek yerine pasife alın.", 409);
      if (command.table === "nodes") {
        // Boş düğümün kendi alanları ve seçenekleri (kullanılmıyorsa) birlikte silinir.
        const fields = next.fields.filter(f => f.scopeId === command.key).map(f => f.id);
        next.options = next.options.filter(o => !fields.includes(o.fieldId));
        next.fields = next.fields.filter(f => f.scopeId !== command.key);
      }
      if (command.table === "fields") next.options = next.options.filter(o => o.fieldId !== command.key);
      (next[command.table] as Record<string, unknown>[]) = (next[command.table] as Record<string, unknown>[]).filter(r => rowKey(command.table, r) !== command.key);
      break;
    }
    case "add-sku": {
      const combo = checkCombo(next, command.combo, false);
      const held = findCombo(next, combo);
      if (held) {
        const card = next.cards.find(c => c.id === held.productId);
        if (card?.archived) throw new StructureError("Bu kombinasyon arşivdeki " + card.sku + " kartında. Yeni kart açmak yerine kartı arşivden çıkarın.", 409);
        sku = {productId: held.productId, sku: card?.sku ?? "", name: card?.name ?? standardName(next, held), existing: true};
        notes.push("Bu kombinasyon zaten " + (card?.sku ?? "bir") + " kartında. Yeni kart açılmaz.");
        break;
      }
      const code = command.sku === null || command.sku.trim() === "" ? suggestSku(next, combo) : command.sku.trim();
      if (code.length > 150 || controls.test(code)) throw new StructureError("SKU kodu en çok 150 karakter.");
      if (next.cards.some(c => c.sku.toLocaleUpperCase("tr") === code.toLocaleUpperCase("tr"))) throw new StructureError("SKU kodu " + code + " başka bir kartta kullanılıyor.", 409);
      const barcode = command.barcode.trim();
      if (barcode.length > 64 || (barcode && !/^[0-9A-Za-z-]+$/.test(barcode))) throw new StructureError("Barkod geçersiz.");
      if (barcode && next.cards.some(c => c.barcode === barcode)) throw new StructureError("Barkod " + barcode + " başka bir kartta kullanılıyor.", 409);
      if (next.cards.some(c => c.id === command.productId)) throw new StructureError("Kart kimliği kullanılıyor.", 409);
      const name = standardName(next, combo);
      next.cards.push({id: command.productId, sku: code, name, barcode, variant: variantText(next, combo), revision: rev()});
      next.skus.push({productId: command.productId, ...combo, status: "ok", revision: rev()});
      sku = {productId: command.productId, sku: code, name, existing: false};
      notes.push("Stoksuz yeni fiziki kart açılır (0 adet). Stok girişi satın alma ile yapılır.");
      break;
    }
    case "load-template": {
      const conflicts = templateConflicts(next, ctx.template);
      if (conflicts.length) {
        notes.push(`Şablon yüklenemez: ${conflicts.length} kategori kodu şablondan farklı bir üst grupta. Yanlış dala kayıt eklenmez; çakışan kategorinin kodunu değiştirip yeniden önizleyin.`);
        const result = finish(current, next, notes, sku, false, ctx);
        result.effects.conflicts = conflicts;
        return result;
      }
      const added = applyTemplate(next, ctx);
      notes.push(`Şablon: ${added.main} ana grup, ${added.group} mal grubu, ${added.external} harici mal grubu, ${added.fields} varyant ekseni, ${added.units} birim eklenecek.`
        + (added.main + added.group + added.external + added.fields + added.units === 0 ? " Şablon zaten yüklü; ağaç değişmez." : "")
        + " Model, SKU, seçenek değeri veya stok oluşturulmaz.");
      break;
    }
    case "classify": {
      const preview = classifyPreview(next, command.rows);
      classified = preview.map(({combo: _c, ...r}) => r);
      for (const r of preview) {
        if (command.expect[r.row] !== undefined && command.expect[r.row] !== r.fingerprint)
          throw new StructureError("Kartlar veya sınıflandırma önizlemeden sonra değişti. Güncel önizlemeyi kontrol edin.", 409);
        const apply = r.status === "ready" || (r.status === "review" && command.approve.includes(r.row));
        if (!apply || !r.combo || !r.cardId) continue;
        const prior = next.skus.find(k => k.productId === r.cardId);
        if (prior) Object.assign(prior, {...r.combo, status: "ok"});
        else next.skus.push({productId: r.cardId, ...r.combo, status: "ok", revision: rev()});
      }
      notes.push("Yalnız sınıflandırma yazılır: kart kimliği, SKU, ad, bakiye, maliyet, hareket ve fatura geçmişi değişmez.");
      break;
    }
  }
  const result = finish(current, next, notes, sku, command.action === "classify", ctx);
  if (classified) result.effects.classify = classified;
  return result;
}

const recordName: Record<"nodes" | "fields" | "options" | "units" | "models", string> = {nodes: "Kategori", fields: "Alan", options: "Seçenek", units: "Birim", models: "Model"};

export const fieldUsed = (s: Structure, id: string) =>
  s.skus.some(k => k.values[id] !== undefined) || s.models.some(m => m.attrs[id] !== undefined);
export const optionUsed = (s: Structure, id: string) =>
  s.skus.some(k => Object.values(k.values).includes(id)) || s.models.some(m => Object.values(m.attrs).includes(id));

/** Silmeyi engelleyen kullanım; yoksa null. Kullanım: SKU'ya bağlı sınıflandırma, model değeri, alt kayıt veya koşul. */
export function removeBlock(s: Structure, table: "nodes" | "fields" | "options" | "units" | "models", key: string): string | null {
  if (table === "nodes") {
    if (s.nodes.some(n => n.parentId === key)) return "Alt kategorileri var.";
    if (s.models.some(m => m.nodeId === key)) return "Modelleri var.";
    const fields = s.fields.filter(f => f.scopeId === key);
    if (fields.some(f => fieldUsed(s, f.id))) return "Alanları kullanımda.";
    return null;
  }
  if (table === "models") return s.skus.some(k => k.modelId === key) ? "SKU'ya bağlı." : null;
  if (table === "fields") {
    if (fieldUsed(s, key)) return "SKU veya model değerinde kullanılıyor.";
    if (s.fields.some(f => f.showWhen && "field" in f.showWhen && f.showWhen.field === key)) return "Başka bir alanın görünme koşulunda kullanılıyor.";
    return null;
  }
  if (table === "options") {
    if (optionUsed(s, key)) return "SKU veya model değerinde kullanılıyor.";
    if (s.fields.some(f => f.showWhen && "field" in f.showWhen && f.showWhen.options.includes(key))) return "Bir alanın görünme koşulunda kullanılıyor.";
    return null;
  }
  if (s.skus.some(k => k.unit === key)) return "SKU'ya bağlı.";
  if (s.fields.some(f => f.showWhen && "unit" in f.showWhen && f.showWhen.unit.includes(key))) return "Bir alanın görünme koşulunda kullanılıyor.";
  return null;
}

/** Sınıflandırılmış kartın mevcut tanımlara göre sorunu (yoksa null). */
export function skuProblem(s: Structure, k: PSku): string | null {
  try {
    const c = checkCombo(s, {modelId: k.modelId, values: Object.fromEntries(Object.entries(k.values).map(([f, v]) => [f, v])), unit: k.unit, content: k.content || null}, true);
    if (c.variantKey !== k.variantKey) return "Varyant anahtarı değişti.";
    return null;
  } catch (e) { return e instanceof StructureError ? e.message : "Tanım doğrulanamadı."; }
}

function finish(current: Structure, next: Structure, notes: string[], sku: Effects["sku"], classify: boolean, ctx: PlanContext): Plan {
  // Türetilmiş etkiler: tanım değişikliğiyle standart adı değişen kartlar ve anlamı belirsizleşen sınıflandırmalar.
  const renamed: Rename[] = [], review: Review[] = [];
  if (!classify) for (const k of next.skus) {
    const card = next.cards.find(c => c.id === k.productId);
    const before = current.skus.find(x => x.productId === k.productId);
    if (!card || !before) continue;
    const problem = skuProblem(next, k);
    if (problem && k.status === "ok" && !skuProblem(current, before)) {
      k.status = "review";
      review.push({productId: k.productId, sku: card.sku, name: card.name, reason: problem});
      continue;
    }
    const oldName = standardName(current, before), newName = standardName(next, k);
    if (oldName !== newName && card.name === oldName) {
      renamed.push({productId: card.id, sku: card.sku, before: oldName, after: newName});
      card.name = newName;
      card.variant = variantText(next, k);
    }
  }
  const changes = diff(current, next, ctx);
  const counts: Effects["counts"] = {};
  for (const c of changes) {
    const t = counts[c.table] ??= {insert: 0, update: 0, delete: 0};
    t[c.op]++;
  }
  return {next, changes, effects: {counts, renamed, review, notes, sku}};
}

const strip = ({revision: _r, ...rest}: Record<string, unknown>) => JSON.stringify(rest);
/** Eski ve yeni durum farkı. Değişen her satır yeni revizyon alır; güncelleme ve silme eski revizyonu bekler. */
export function diff(current: Structure, next: Structure, ctx: Pick<PlanContext, "newId">): Change[] {
  const out: Change[] = [];
  for (const table of tables) {
    const before = new Map((current[table] as Record<string, unknown>[]).map(r => [rowKey(table, r), r]));
    const after = new Map((next[table] as Record<string, unknown>[]).map(r => [rowKey(table, r), r]));
    for (const [key, row] of before) if (!after.has(key)) out.push({op: "delete", table, key, expect: String(row.revision ?? ""), row});
    for (const [key, row] of after) {
      const old = before.get(key);
      if (!old) { out.push({op: "insert", table, key, row}); continue; }
      if (strip(old) === strip(row)) continue;
      if (table !== "templates") row.revision = ctx.newId();
      out.push({op: "update", table, key, expect: String(old.revision ?? ""), row});
    }
  }
  return out;
}

// ── Kategori şablonu ───────────────────────────────────────────────────────────────────────────────────────────
export type TemplateRow = {mainCode: string; mainName: string; groupCode: string; groupName: string; externalCode: string; externalName: string;
  classCode: string; axisNote: string; axes: string[]};
export type TemplateRows = {id: string; version: string; rows: TemplateRow[]};

/** Şablon metnini (TSV) ayrıştırır. "Yok (tekil ürün)" eksen üretmez; "A × B" iki eksendir; "A / B" tek eksenin adıdır. */
export function parseTemplate(id: string, version: string, tsv: string): TemplateRows {
  const rows = tsv.split("\n").map(l => l.replace(/\r$/, "")).filter(l => l.trim()).map(line => {
    const [main, groupCode, groupName, externalCode, externalName, classCode, axis] = line.split("\t").map(c => (c ?? "").trim());
    const m = /^(\d+)\s+(.+)$/.exec(main ?? "");
    if (!m || !groupCode || !externalCode || !externalName) throw new Error("Şablon satırı okunamadı: " + line);
    const axes = !axis || /^yok\b/i.test(fold(axis)) ? [] : axis.split(/\s+×\s+/).map(a => a.trim()).filter(Boolean);
    return {mainCode: m[1], mainName: m[2], groupCode, groupName, externalCode, externalName, classCode, axisNote: axis, axes};
  });
  return {id, version, rows};
}
export const defaultUnits: Omit<PUnit, "revision" | "sort" | "active">[] = [{code: "ADT", name: "Adet", packaged: false}, {code: "PAK", name: "Paket", packaged: true}];

/**
 * Şablondaki kodu mevcut ağaçta farklı üst yolda olan kategoriler (#118 inceleme 4919322604). Mevcut mal grubu şablondaki ana
 * grubun, mevcut harici mal grubu şablondaki mal grubunun altında olmalı; değilse şablon o koda kayıt eklemez.
 */
export function templateConflicts(s: Structure, template: TemplateRows): string[] {
  const out = new Set<string>();
  const code = (id: string | null) => s.nodes.find(n => n.id === id);
  const label = (n: PNode | undefined) => n ? n.code + " " + n.name : "üst kategorisiz";
  for (const r of template.rows) {
    const group = s.nodes.find(n => n.level === "group" && n.code === r.groupCode);
    if (group && code(group.parentId)?.code !== r.mainCode)
      out.add(`${levelNames.group} ${group.code} ${group.name}: mevcut kayıt ${label(code(group.parentId))} altında; şablonda ${r.mainCode} ${r.mainName} altında.`);
    const ext = s.nodes.find(n => n.level === "external" && n.code === r.externalCode);
    if (ext && code(ext.parentId)?.code !== r.groupCode)
      out.add(`${levelNames.external} ${ext.code} ${ext.name}: mevcut kayıt ${label(code(ext.parentId))} altında; şablonda ${r.groupCode} ${r.groupName} altında.`);
  }
  return [...out];
}

function applyTemplate(s: Structure, ctx: PlanContext) {
  const added = {main: 0, group: 0, external: 0, fields: 0, units: 0};
  const ensure = (level: Level, code: string, name: string, parentId: string | null, extra: Partial<PNode> = {}) => {
    const hit = s.nodes.find(n => n.level === level && n.code === code);
    if (hit) return hit;
    const node: PNode = {id: ctx.newId(), level, parentId, code, name, classCode: "", axisNote: "", sort: s.nodes.filter(n => n.parentId === parentId).length,
      active: true, revision: ctx.newId(), ...extra};
    s.nodes.push(node);
    added[level]++;
    return node;
  };
  for (const r of ctx.template.rows) {
    const main = ensure("main", r.mainCode, r.mainName, null);
    const group = ensure("group", r.groupCode, r.groupName, main.id);
    const ext = ensure("external", r.externalCode, r.externalName, group.id, {classCode: r.classCode, axisNote: r.axisNote});
    for (const axis of r.axes) {
      if (s.fields.some(f => f.scopeId === ext.id && labelKey(f.label) === labelKey(axis))) continue;
      s.fields.push({id: ctx.newId(), scopeId: ext.id, label: axis, kind: "text", unit: "", required: false, showWhen: null,
        sort: s.fields.filter(f => f.scopeId === ext.id).length, active: true, revision: ctx.newId()});
      added.fields++;
    }
  }
  for (const u of defaultUnits) if (!unitOf(s, u.code)) { s.units.push({...u, sort: s.units.length, active: true, revision: ctx.newId()}); added.units++; }
  const t = s.templates.find(x => x.template === ctx.template.id && x.version === ctx.template.version);
  if (t) t.loadedAt = ctx.now; else s.templates.push({template: ctx.template.id, version: ctx.template.version, loadedAt: ctx.now});
  return added;
}

// ── Excel sınıflandırma ────────────────────────────────────────────────────────────────────────────────────────
export const classifyColumns = ["SKU", "Barkod", "Ürün adı", "Model kodu", "Harici mal grubu", "Varyant değerleri", "Satış birimi"] as const;
export const maxClassifyRows = 500;
export type SheetRow = {row: number; sku: string; barcode: string; name: string; modelCode: string; external: string; values: string; unit: string};
export type ClassifyStatus = "ready" | "review" | "unchanged" | "error";
export type ClassifyRow = {row: number; sku: string; cardId: string | null; cardName: string; status: ClassifyStatus; reasons: string[];
  standard: string; fingerprint: string; combo?: Combo};

/** "Diş ölçüsü = M10 · Boy = 30" → [["Diş ölçüsü","M10"],["Boy","30"]]. */
export function parseValuePairs(text: string): [string, string][] {
  return text.split(/\s*[·;]\s*/).map(p => p.trim()).filter(Boolean).map(p => {
    const i = p.indexOf("=");
    if (i < 0) throw new StructureError("Varyant değeri “Alan = değer” biçiminde olmalı: " + p);
    return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  });
}
/**
 * "PAK = 10 ADT" → {unit: "PAK", content: 10}; "ADT" → {unit: "ADT", content: null}. Paket içeriği adet bazlıdır (#118):
 * içerik birimi yazılmamışsa veya ADT/Adet ise kabul edilir; başka bir birim (KG, LT, MT, KOLİ…) sessizce yok sayılmaz,
 * satır gerekçeyle reddedilir (#118 inceleme 4919504694).
 */
export function parseUnit(text: string): {unit: string; content: number | null} {
  const m = /^\s*([A-Za-zÇĞİÖŞÜçğıöşü0-9]{1,8})\s*(?:=\s*(\d{1,6})\s*([A-Za-zÇĞİÖŞÜçğıöşü.]+)?)?\s*$/.exec(text);
  if (!m) throw new StructureError("Satış birimi “ADT” veya “PAK = 10 ADT” biçiminde olmalı.");
  const unit = m[1].toLocaleUpperCase("tr"), inner = m[3]?.toLocaleUpperCase("tr").replace(/\.$/, "");
  if (inner !== undefined && inner !== "ADT" && inner !== "ADET")
    throw new StructureError(`Paket içeriği yalnız adet (ADT) olarak tanımlanır: “${text.trim()}” desteklenmiyor. ${unit} = ${m[2]} ADT yazın veya satırı düzeltin.`);
  return {unit, content: m[2] ? Number(m[2]) : null};
}

/**
 * Mevcut kartları Excel satırlarıyla eşleştirir. Eşleşme: tam SKU; barkod yalnız doğrulama içindir (barkodla bulunan ama
 * SKU'su farklı kart çelişkidir). Belirsiz durumlar (`review`: barkod farkı, kartın mevcut farklı sınıflandırması) kullanıcı
 * onayı ister; hatalı satırlar uygulanmaz. Kart, bakiye, maliyet ve fatura yazılmaz.
 */
export function classifyPreview(s: Structure, rows: SheetRow[]): ClassifyRow[] {
  const out: ClassifyRow[] = rows.map(r => {
    const reasons: string[] = [];
    const bySku = s.cards.find(c => c.sku.toLocaleUpperCase("tr") === r.sku.trim().toLocaleUpperCase("tr"));
    const barcode = r.barcode.trim(), byBarcode = barcode ? s.cards.find(c => c.barcode === barcode) : undefined;
    const base = {row: r.row, sku: r.sku.trim(), cardId: bySku?.id ?? null, cardName: bySku?.name ?? "", standard: "", reasons};
    const error = (why: string): ClassifyRow => ({...base, status: "error", reasons: [...reasons, why], fingerprint: "error"});
    if (!r.sku.trim()) return error("SKU boş.");
    if (!bySku) return error(byBarcode ? "SKU bulunamadı; barkod " + byBarcode.sku + " kartında. Çelişki: SKU'yu düzeltin." : "Bu SKU ile fiziki kart yok.");
    if (byBarcode && byBarcode.id !== bySku.id) return error("Barkod başka kartta (" + byBarcode.sku + "). Çelişki.");
    let status: ClassifyStatus = "ready";
    if (barcode && bySku.barcode && bySku.barcode !== barcode) { status = "review"; reasons.push("Kartın barkodu farklı (" + bySku.barcode + ")."); }
    if (barcode && !bySku.barcode) reasons.push("Kartta barkod yok; Excel barkodu yazılmaz.");
    const model = s.models.find(m => m.code === r.modelCode.trim());
    if (!model) return error("Model kodu " + (r.modelCode.trim() || "(boş)") + " bulunamadı. Önce modeli ekleyin.");
    const node = nodeOf(s, model.nodeId);
    const extCode = /^\s*(\S+)/.exec(r.external)?.[1] ?? "";
    if (extCode && node?.code !== extCode) return error("Model " + model.code + " " + (node?.code ?? "?") + " grubunda; Excel " + extCode + " diyor.");
    let combo: Combo;
    try {
      const axes = axesOf(s, model.nodeId);
      const values: Record<string, string> = {};
      for (const [label, value] of parseValuePairs(r.values)) {
        const f = axes.find(x => labelKey(x.label) === labelKey(label));
        if (!f) throw new StructureError("Grupta " + label + " ekseni yok.");
        values[f.id] = value;
      }
      const unit = parseUnit(r.unit);
      combo = checkCombo(s, {modelId: model.id, values, unit: unit.unit, content: unit.content}, true);
    } catch (e) { return error(e instanceof StructureError ? e.message : "Değerler okunamadı."); }
    const standard = standardName(s, combo);
    const held = findCombo(s, combo);
    if (held && held.productId !== bySku.id) {
      const other = s.cards.find(c => c.id === held.productId);
      return {...error("Bu kombinasyon " + (other?.sku ?? "başka bir") + " kartında."), standard};
    }
    const prior = s.skus.find(k => k.productId === bySku.id);
    const same = !!prior && comboId(prior) === comboId(combo);
    // Yeni bağlama yalnız aktif tanımlara (#118 inceleme 4919322593): pasif model, kategori, alan, seçenek veya birime yeni kart bağlanmaz.
    if (!same) try { checkCombo(s, {modelId: model.id, values: combo.values, unit: combo.unit, content: combo.content || null}, false); }
    catch (e) { return {...error("Pasif tanıma yeni kart bağlanmaz: " + (e instanceof StructureError ? e.message : "tanım doğrulanamadı.")), standard}; }
    if (same && prior!.status === "ok") status = "unchanged";
    else if (prior) { status = "review"; reasons.push(prior.status === "review" ? "İncelemedeki sınıflandırma güncellenecek." : "Kart başka bir kombinasyonla sınıflandırılmış; değişecek."); }
    if (bySku.name !== standard) reasons.push("Kart adı korunur (standart ad: " + standard + ").");
    return {...base, status, reasons, standard, combo,
      fingerprint: [status, bySku.id, prior?.revision ?? "-", comboId(combo)].join("|")};
  });
  // Aynı karta veya aynı kombinasyona giden iki satır uygulanmaz.
  const seen = new Map<string, number[]>();
  out.forEach((r, i) => { if (r.cardId) seen.set("c" + r.cardId, [...(seen.get("c" + r.cardId) ?? []), i]); if (r.combo) seen.set("k" + comboId(r.combo), [...(seen.get("k" + comboId(r.combo)) ?? []), i]); });
  for (const idx of seen.values()) if (idx.length > 1) for (const i of idx) {
    const r = out[i];
    out[i] = {...r, status: "error", fingerprint: "error", reasons: [...r.reasons, "Dosyada aynı karta veya kombinasyona giden başka satır var (satır " + idx.map(j => out[j].row).join(", ") + ")."]};
  }
  return out;
}
export const classifyCounts = (rows: ClassifyRow[]) => ({
  ready: rows.filter(r => r.status === "ready").length, review: rows.filter(r => r.status === "review").length,
  unchanged: rows.filter(r => r.status === "unchanged").length, error: rows.filter(r => r.status === "error").length,
});

/** Ekrana giden görünüm: yapı + her sınıflandırmanın standart adı ve sorunu. */
export type StructureView = Omit<Structure, "cards"> & {cards: PCard[]; names: Record<string, string>; problems: Record<string, string>};
export function view(s: Structure): StructureView {
  const names: Record<string, string> = {}, problems: Record<string, string> = {};
  for (const k of s.skus) { names[k.productId] = standardName(s, k); const p = skuProblem(s, k); if (p) problems[k.productId] = p; }
  return {...s, names, problems};
}
