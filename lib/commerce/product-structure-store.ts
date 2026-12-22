/**
 * Ürün yapısının D1 tarafı (#118). Her sorgu oturum sahibine (`owner`) sınırlıdır; başka hesabın kategori, model, seçenek
 * veya kart kimliği okunamaz ve yazılamaz (planlayıcı yalnız sahibin yüklenmiş yapısını görür, yazma koşulları da sahibe
 * bağlıdır).
 *
 * Yazma: planlayıcının ürettiği değişiklikler tek native D1 batch'inde (tek SQLite işlemi) yazılır. Batch başındaki
 * koşullar (`guardedBatch`): güncellenen/silinen her satırın beklenen revizyonu, silinen kaydın hâlâ kullanılmadığı ve
 * eklenen kaydın üst kaydının var olduğu. Biri tutmazsa bütün batch geri alınır (409). Aynı model + varyant + birim +
 * içerik için ikinci SKU `product_skus_combo` benzersizlik kuralıyla reddedilir; eşzamanlı ikinci istek mevcut kartı döndürür.
 * Bakiye, maliyet, stok hareketi ve fatura bu dosyada yazılmaz; yeni kart stoksuz (0 adet) açılır.
 */
import { sql, type SQL } from "drizzle-orm";
import {
  confirmPreview, effectsToken, labelKey, parseTemplate, plan, StructureError, view, type Change, type Plan, type PCard, type PField, type PModel, type PNode, type POption, type PSku,
  type PTemplate, type PUnit, type Structure, type StructureCommand, type Table, type TemplateRows,
} from "./product-structure";
import { nalburiyeRows, nalburiyeTemplate } from "./product-template-nalburiye";
import { StockConflict } from "./stock-plan";
import { guardedBatch, statement, testPause, type Statement } from "./stock-store";

let template: TemplateRows | null = null;
export const nalburiye = () => template ??= parseTemplate(nalburiyeTemplate.id, nalburiyeTemplate.version, nalburiyeRows);

// ── Okuma ──────────────────────────────────────────────────────────────────────────────────────────────────────
const all = async <T>(query: SQL) => (await statement(query).all<T>()).results;
const bool = (v: unknown) => v === 1 || v === true;
const json = <T>(v: unknown, fallback: T): T => { try { return typeof v === "string" ? JSON.parse(v) as T : fallback; } catch { return fallback; } };

export async function readStructure(owner: string): Promise<Structure> {
  const [nodes, fields, options, units, models, skus, cards, templates] = await Promise.all([
    all<Record<string, unknown>>(sql`SELECT id, level, parent_id AS parentId, code, name, class_code AS classCode, axis_note AS axisNote, sort, active, revision
      FROM product_nodes WHERE owner=${owner} ORDER BY sort, code`),
    all<Record<string, unknown>>(sql`SELECT id, scope_id AS scopeId, label, kind, unit, required, show_when AS showWhen, sort, active, revision
      FROM product_fields WHERE owner=${owner} ORDER BY sort`),
    all<Record<string, unknown>>(sql`SELECT id, field_id AS fieldId, label, sort, active, revision FROM product_options WHERE owner=${owner} ORDER BY sort`),
    all<Record<string, unknown>>(sql`SELECT code, name, packaged, sort, active, revision FROM product_units WHERE owner=${owner} ORDER BY sort`),
    all<Record<string, unknown>>(sql`SELECT id, node_id AS nodeId, code, name, attrs, sort, active, revision FROM product_models WHERE owner=${owner} ORDER BY sort, code`),
    all<Record<string, unknown>>(sql`SELECT product_id AS productId, model_id AS modelId, variant_key AS variantKey, axis_values AS "values", unit, content,
      status, revision FROM product_skus WHERE owner=${owner} ORDER BY created_at`),
    all<Omit<PCard, "archived"> & {archived: number}>(sql`SELECT id, sku, name, barcode, variant, revision, archived_at IS NOT NULL AS archived FROM direct_products WHERE owner=${owner} ORDER BY sku`),
    all<PTemplate>(sql`SELECT template, version, loaded_at AS loadedAt FROM product_templates WHERE owner=${owner}`),
  ]);
  return {
    nodes: nodes.map(r => ({...r, active: bool(r.active)}) as PNode),
    fields: fields.map(r => ({...r, required: bool(r.required), active: bool(r.active), showWhen: json(r.showWhen, null)}) as PField),
    options: options.map(r => ({...r, active: bool(r.active)}) as POption),
    units: units.map(r => ({...r, packaged: bool(r.packaged), active: bool(r.active)}) as PUnit),
    models: models.map(r => ({...r, attrs: json(r.attrs, {}), active: bool(r.active)}) as PModel),
    skus: skus.map(r => ({...r, values: json(r.values, {})}) as PSku),
    cards: cards.map(({archived, ...c}) => archived ? {...c, archived: true} : c), templates,
  };
}

// ── Yazma ──────────────────────────────────────────────────────────────────────────────────────────────────────
type Meta = {table: string; key: string; cols: Record<string, string>; created?: boolean};
const meta: Record<Exclude<Table, "cards" | "templates">, Meta> = {
  nodes: {table: "product_nodes", key: "id", created: true, cols: {id: "id", level: "level", parentId: "parent_id", code: "code", name: "name",
    classCode: "class_code", axisNote: "axis_note", sort: "sort", active: "active", revision: "revision"}},
  fields: {table: "product_fields", key: "id", cols: {id: "id", scopeId: "scope_id", label: "label", labelKey: "label_key", kind: "kind", unit: "unit",
    required: "required", showWhen: "show_when", sort: "sort", active: "active", revision: "revision"}},
  options: {table: "product_options", key: "id", cols: {id: "id", fieldId: "field_id", label: "label", labelKey: "label_key", sort: "sort", active: "active",
    revision: "revision"}},
  units: {table: "product_units", key: "code", cols: {code: "code", name: "name", packaged: "packaged", sort: "sort", active: "active", revision: "revision"}},
  models: {table: "product_models", key: "id", cols: {id: "id", nodeId: "node_id", code: "code", name: "name", attrs: "attrs", sort: "sort", active: "active",
    revision: "revision"}},
  skus: {table: "product_skus", key: "product_id", created: true, cols: {productId: "product_id", modelId: "model_id", variantKey: "variant_key",
    values: "axis_values", unit: "unit", content: "content", status: "status", revision: "revision"}},
};

/** Satırı SQL sütun adlarıyla JSON nesnesine çevirir (mantıksal → 0/1, nesne → JSON metni). */
function encode(m: Meta, row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [prop, col] of Object.entries(m.cols)) {
    const v = prop === "labelKey" ? labelKey(String(row.label)) : row[prop];
    out[col] = typeof v === "boolean" ? (v ? 1 : 0) : v !== null && typeof v === "object" ? JSON.stringify(v) : v ?? null;
  }
  return out;
}
const raw = (s: string) => sql.raw(s);
const extract = (col: string) => sql`json_extract(j.value, ${"$." + col})`;
const list = (items: unknown[]) => JSON.stringify(items);

/** Sahibin yapı sürümü; hiç yazılmamışsa "". */
export async function readStateRevision(owner: string): Promise<string> {
  return (await statement(sql`SELECT revision FROM product_structure_state WHERE owner=${owner}`).first<{revision: string}>())?.revision ?? "";
}

/** Değişiklikleri koşullar + ifadeler olarak kurar. `cards` yalnız ad/varyant güncellemesi; kart ekleme çağıranın işidir. */
function build(owner: string, changes: Change[], now: number, read: string): {conditions: SQL[]; statements: Statement[]} {
  const conditions: SQL[] = [], statements: Statement[] = [];
  // Plan okunduğundan beri yapıya başka yazma olmadı (seçenek silme/pasife alma, yeni SKU, şablon…); yazma sürümü ilerletir.
  conditions.push(sql`COALESCE((SELECT revision FROM product_structure_state WHERE owner=${owner}), '') = ${read}`);
  statements.push(statement(sql`INSERT INTO product_structure_state (owner, revision) VALUES (${owner}, ${crypto.randomUUID()})
    ON CONFLICT (owner) DO UPDATE SET revision=excluded.revision`));
  const of = (t: Table, op: Change["op"]) => changes.filter(c => c.table === t && c.op === op);
  const inserted = (t: Table) => new Set(of(t, "insert").map(c => String(c.row[t === "units" ? "code" : t === "skus" ? "productId" : "id"])));
  const deleted = (t: Table) => of(t, "delete").map(c => c.key);
  // Üst kayıt var olmalı (aynı batch'te eklenmiyorsa).
  const refs = (t: string, ids: string[]) => {
    const unique = [...new Set(ids)];
    if (unique.length) conditions.push(sql`(SELECT COUNT(*) FROM ${raw(t)} WHERE owner=${owner} AND id IN (SELECT value FROM json_each(${list(unique)}))) = ${unique.length}`);
  };
  const ups = (t: Table) => [...of(t, "insert"), ...of(t, "update")].map(c => c.row);
  refs("product_nodes", ups("nodes").flatMap(r => r.parentId && !inserted("nodes").has(String(r.parentId)) ? [String(r.parentId)] : []));
  refs("product_nodes", ups("fields").flatMap(r => inserted("nodes").has(String(r.scopeId)) ? [] : [String(r.scopeId)]));
  refs("product_fields", ups("options").flatMap(r => inserted("fields").has(String(r.fieldId)) ? [] : [String(r.fieldId)]));
  refs("product_nodes", ups("models").flatMap(r => inserted("nodes").has(String(r.nodeId)) ? [] : [String(r.nodeId)]));
  refs("product_models", ups("skus").flatMap(r => inserted("models").has(String(r.modelId)) ? [] : [String(r.modelId)]));
  refs("direct_products", of("skus", "insert").flatMap(r => inserted("cards").has(String(r.row.productId)) ? [] : [String(r.row.productId)]));

  // Silinen kayıt kullanılmıyor olmalı (SKU, model değeri, alt kayıt).
  const dn = deleted("nodes"), dm = deleted("models"), df = deleted("fields"), dopt = deleted("options"), du = deleted("units");
  if (dn.length) {
    conditions.push(sql`NOT EXISTS (SELECT 1 FROM product_nodes WHERE owner=${owner} AND parent_id IN (SELECT value FROM json_each(${list(dn)}))
      AND id NOT IN (SELECT value FROM json_each(${list(dn)})))`);
    conditions.push(sql`NOT EXISTS (SELECT 1 FROM product_models WHERE owner=${owner} AND node_id IN (SELECT value FROM json_each(${list(dn)}))
      AND id NOT IN (SELECT value FROM json_each(${list(dm)})))`);
    conditions.push(sql`NOT EXISTS (SELECT 1 FROM product_fields WHERE owner=${owner} AND scope_id IN (SELECT value FROM json_each(${list(dn)}))
      AND id NOT IN (SELECT value FROM json_each(${list(df)})))`);
  }
  if (dm.length) conditions.push(sql`NOT EXISTS (SELECT 1 FROM product_skus WHERE owner=${owner} AND model_id IN (SELECT value FROM json_each(${list(dm)})))`);
  const valueUse = (ids: string[], by: "key" | "value") => [
    sql`NOT EXISTS (SELECT 1 FROM product_skus AS s, json_each(s.axis_values) AS v WHERE s.owner=${owner} AND v.${raw(by)} IN (SELECT value FROM json_each(${list(ids)})))`,
    sql`NOT EXISTS (SELECT 1 FROM product_models AS m, json_each(m.attrs) AS v WHERE m.owner=${owner} AND v.${raw(by)} IN (SELECT value FROM json_each(${list(ids)})))`];
  if (df.length) {
    conditions.push(...valueUse(df, "key"));
    conditions.push(sql`NOT EXISTS (SELECT 1 FROM product_options WHERE owner=${owner} AND field_id IN (SELECT value FROM json_each(${list(df)}))
      AND id NOT IN (SELECT value FROM json_each(${list(dopt)})))`);
  }
  if (dopt.length) conditions.push(...valueUse(dopt, "value"));
  if (du.length) conditions.push(sql`NOT EXISTS (SELECT 1 FROM product_skus WHERE owner=${owner} AND unit IN (SELECT value FROM json_each(${list(du)})))`);

  for (const t of ["skus", "models", "options", "fields", "units", "nodes"] as const) {
    const m = meta[t];
    // Güncellenen ve silinen satırlar beklenen revizyonda olmalı.
    const touched = [...of(t, "update"), ...of(t, "delete")].map(c => ({k: c.key, e: (c as {expect: string}).expect}));
    if (touched.length) conditions.push(sql`(SELECT COUNT(*) FROM ${raw(m.table)} AS t, json_each(${list(touched)}) AS j
      WHERE t.owner=${owner} AND t.${raw(m.key)}=json_extract(j.value,'$.k') AND t.revision=json_extract(j.value,'$.e')) = ${touched.length}`);
  }
  // Silme: alttan üste (seçenek → alan → düğüm), ekleme: üstten alta.
  for (const t of ["skus", "models", "options", "fields", "units", "nodes"] as const) {
    const keys = deleted(t);
    if (keys.length) statements.push(statement(sql`DELETE FROM ${raw(meta[t].table)} WHERE owner=${owner} AND ${raw(meta[t].key)} IN (SELECT value FROM json_each(${list(keys)}))`));
  }
  for (const t of ["units", "nodes", "fields", "options", "models", "skus"] as const) {
    const m = meta[t], cols = Object.values(m.cols);
    const updates = of(t, "update").map(c => ({...encode(m, c.row), __e: (c as {expect: string}).expect}));
    if (updates.length) statements.push(statement(sql`UPDATE ${raw(m.table)} AS t SET ${sql.join(cols.filter(c => c !== m.key).map(c => sql`${raw(c)}=${extract(c)}`), sql`, `)}
      FROM json_each(${list(updates)}) AS j WHERE t.owner=${owner} AND t.${raw(m.key)}=${extract(m.key)} AND t.revision=json_extract(j.value,'$.__e')`));
    const inserts = of(t, "insert").map(c => encode(m, c.row));
    if (t === "nodes") inserts.sort((a, b) => ["main", "group", "external"].indexOf(String(a.level)) - ["main", "group", "external"].indexOf(String(b.level)));
    // Her ifade tek JSON parametresiyle çok satır ekler (D1 parametre sınırı); büyük şablon parçalara bölünür.
    for (let i = 0; i < inserts.length; i += 100) statements.push(statement(sql`INSERT INTO ${raw(m.table)} (owner, ${raw(cols.join(", "))}${raw(m.created ? ", created_at" : "")})
      SELECT ${owner}, ${sql.join(cols.map(extract), sql`, `)}${m.created ? sql`, ${now}` : sql``} FROM json_each(${list(inserts.slice(i, i + 100))}) AS j`));
  }
  const cardUpdates = of("cards", "update").map(c => ({id: c.key, e: (c as {expect: string}).expect, name: c.row.name, variant: c.row.variant, revision: c.row.revision}));
  if (cardUpdates.length) {
    conditions.push(sql`(SELECT COUNT(*) FROM direct_products AS t, json_each(${list(cardUpdates)}) AS j
      WHERE t.owner=${owner} AND t.id=json_extract(j.value,'$.id') AND t.revision=json_extract(j.value,'$.e')) = ${cardUpdates.length}`);
    statements.push(statement(sql`UPDATE direct_products AS t SET name=json_extract(j.value,'$.name'), variant=json_extract(j.value,'$.variant'),
      revision=json_extract(j.value,'$.revision') FROM json_each(${list(cardUpdates)}) AS j
      WHERE t.owner=${owner} AND t.id=json_extract(j.value,'$.id') AND t.revision=json_extract(j.value,'$.e')`));
  }
  for (const c of of("cards", "insert")) {
    const r = c.row as PCard;
    statements.unshift(statement(sql`INSERT INTO direct_products (owner,id,revision,sku,name,barcode,variant,received_units,counted_at,sale_minor,cost_minor)
      VALUES (${owner},${r.id},${r.revision},${r.sku},${r.name},${r.barcode},${r.variant},0,${now},0,NULL)`));
  }
  for (const c of [...of("templates", "insert"), ...of("templates", "update")]) {
    const r = c.row as PTemplate;
    statements.push(statement(sql`INSERT INTO product_templates (owner,template,version,loaded_at) VALUES (${owner},${r.template},${r.version},${r.loadedAt})
      ON CONFLICT (owner,template,version) DO UPDATE SET loaded_at=excluded.loaded_at`));
  }
  return {conditions, statements};
}

const conflict = "Ürün yapısı bu arada değişti. Güncel hâlini görüp yeniden deneyin.";
const isUnique = (e: unknown) => /UNIQUE constraint failed/i.test(String((e as Error)?.message ?? e));

/**
 * Komutu sahibin güncel yapısı üzerinde planlar; `preview` ise yazmaz. Uygulamada değişiklikler tek batch'te yazılır.
 * SKU kombinasyonu eşzamanlı yarışta ikinci kez açılmaz: benzersizlik reddinde yapı yeniden okunur ve mevcut kart döner.
 */
export async function runStructure(owner: string, command: StructureCommand, preview: boolean, token?: string): Promise<Plan> {
  const now = Date.now(), ctx = {now, newId: () => crypto.randomUUID(), template: nalburiye()};
  // Sürüm yapıdan önce okunur: arada yazma olursa koşul tutmaz (güvenli yönde 409).
  const read = await readStateRevision(owner);
  const current = await readStructure(owner);
  const result = plan(current, command, ctx);
  if (preview) return result;
  confirmPreview(result, token);
  if (result.effects.conflicts?.length) throw new StructureError(result.effects.notes[0] ?? "Şablon çakışması.", 409);
  if (!result.changes.length) return result;
  const {conditions, statements} = build(owner, result.changes, now, read);
  await testPause("structure:" + command.action);
  try {
    await guardedBatch(conditions, statements);
  } catch (e) {
    if (!(e instanceof StockConflict || isUnique(e))) throw e;
    // Yazma geri alındı. Güncel yapıda yeniden planla: eşzamanlı aynı kombinasyon kazanan karta iner; değilse yeni önizleme
    // (veya güncel tanımla artık geçersizse sebebi) 409 ile döner, kullanıcı yeniden onaylar.
    let again: Plan;
    try { again = plan(await readStructure(owner), command, ctx); }
    catch (x) { throw x instanceof StructureError ? new StructureError(conflict + " " + x.message, 409) : x; }
    if (command.action === "add-sku" && again.effects.sku?.existing) return again;
    const message = isUnique(e) && /direct_products/.test(String((e as Error).message)) ? "SKU kodu veya kart başka bir kayıtta kullanılıyor." : conflict;
    throw new StructureError(message, 409, {...again.effects, token: effectsToken(again.effects)});
  }
  return result;
}

export const readStructureView = async (owner: string) => view(await readStructure(owner));
