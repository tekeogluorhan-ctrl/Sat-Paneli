// Trendyol hakediş mutabakatı (#50). Sürümlü UTF-8 CSV şablonunu ayrıştırır, ekstre hareketlerini ödeme emri bazında
// işaretli tam sayı kuruşla toplar ve seçilen Trendyol mağazasının mevcut sipariş aktarımıyla salt okunur eşleştirir.
// Saf hesap: ağ isteği, kayıt veya tarayıcı deposu yoktur. Üretim ve statik demo aynı işlevleri kullanır.
import { csvText } from "./csv";
import { states, type Order } from "./model";

export const settlementVersion = "1";
export const settlementCurrency = "TRY";

/** Şablon sütunları. `required` sütunlar başlıkta bulunmalıdır; diğerleri yalnızca kaynak sağlıyorsa doldurulur. */
export const settlementColumns = [
  {key: "version", title: "Şablon sürümü", required: true},
  {key: "seller", title: "Satıcı kimliği", required: true},
  {key: "id", title: "İşlem kimliği", required: true},
  {key: "date", title: "İşlem tarihi", required: true},
  {key: "type", title: "İşlem türü", required: true},
  {key: "currency", title: "Para birimi", required: true},
  {key: "amount", title: "Tutar", required: true},
  {key: "basis", title: "Tutar esası", required: false},
  {key: "order", title: "Sipariş no", required: false},
  {key: "package", title: "Paket kimliği", required: false},
  {key: "paymentOrder", title: "Ödeme emri kimliği", required: false},
  {key: "paymentStatus", title: "Ödeme durumu", required: false},
  {key: "relatedDate", title: "İlgili tarih", required: false},
] as const;
type ColumnKey = typeof settlementColumns[number]["key"];

/** İşlem türleri. Ödeme: Trendyol'un bildirdiği ödeme; hareket netine girmez. */
export const settlementKinds = {sale: "Satış", return: "İade", commission: "Komisyon", shipping: "Kargo", other: "Diğer kesinti", payment: "Ödeme"} as const;
export type SettlementKind = keyof typeof settlementKinds;
const kindAliases: Record<string, SettlementKind> = {
  "satış": "sale", "iade": "return", "komisyon": "commission", "kargo": "shipping", "diğer kesinti": "other", "diğer": "other", "ödeme": "payment",
};
/**
 * Satış ve iade tutarının komisyon esası. Yalnızca açık değer kabul edilir: Brüt (komisyon ayrı satırda) veya Komisyon
 * düşülmüş. Boş hücre veya dosyada olmayan sütun belirsizdir (PR #51 4808122899): ödeme emri kesin net ve Mutabık üretmez.
 */
export type SettlementBasis = "gross" | "net";
const basisAliases: Record<string, SettlementBasis> = {"brüt": "gross", "komisyon düşülmüş": "net"};
export type PaymentStatus = "paid" | "waiting";
const statusAliases: Record<string, PaymentStatus | null> = {"": null, "ödendi": "paid", "bekliyor": "waiting"};
export const paymentStatusNames: Record<PaymentStatus, string> = {paid: "Ödendi", waiting: "Bekliyor"};

export type SettlementRow = {
  line: number; seller: string; id: string; at: number; kind: SettlementKind; currency: string; amount: number;
  basis: SettlementBasis | null; basisText: string; order: string; package: string; paymentOrder: string; paymentStatus: PaymentStatus | null; relatedAt: number | null;
};
export type RowProblem = {line: number; id: string; paymentOrder: string; reason: string};
export type ParsedSettlement =
  | {ok: false; error: string}
  | {ok: true; rows: SettlementRow[]; invalid: RowProblem[]; total: number; columns: ColumnKey[]};

const norm = (s: string) => s.normalize("NFC").trim().toLocaleLowerCase("tr").replace(/\s+/g, " ");

/**
 * CSV satırları (tırnak, `""` kaçışı ve satır sonu içeren hücre desteği). Bozuk tırnak yapısı (kapanmayan tırnak veya
 * kapanış tırnağından sonra ayırıcı/satır sonu dışında karakter) dosya hatasıdır; sonraki satırlar sessizce bir hücreye
 * yutulmaz (PR #51 4808122917). Hata satırı, dosyadaki fiziksel satır numarasıdır.
 */
export function csvRows(text: string, delimiter: string): {ok: true; rows: string[][]} | {ok: false; line: number; error: string} {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, i = 0, line = 1, openedAt = 0;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
        const next = text[i + 1];
        if (next !== undefined && next !== delimiter && next !== "\r" && next !== "\n")
          return {ok: false, line, error: `Satır ${line}: kapanış tırnağından sonra beklenmeyen karakter. Tırnak içindeki tırnak "" olarak yazılmalı.`};
        quoted = false; i++; continue;
      }
      if (ch === "\n") line++;
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === "") { quoted = true; openedAt = line; i++; continue; }
    if (ch === delimiter) { row.push(cell); cell = ""; i++; continue; }
    if (ch === "\r" || ch === "\n") {
      row.push(cell); rows.push(row); row = []; cell = "";
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1; line++; continue;
    }
    cell += ch; i++;
  }
  if (quoted) return {ok: false, line: openedAt, error: `Satır ${openedAt}: kapanmayan tırnak. Sonraki satırlar okunamadığı için dosya karşılaştırılmadı.`};
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return {ok: true, rows: rows.filter(r => r.some(c => c.trim() !== ""))};
}

/** Excel'in formül korumasıyla eklenen baştaki kesme işareti (`'`) metinden çıkarılır. */
const cellText = (s: string | undefined) => (s ?? "").replace(/^'(?=[\s=+@\-−])/, "").trim();

/**
 * Tutar → işaretli kuruş. "1.200,00", "1200,00", "1200.00", "-200", "−200,00", "₺1.200", "1 200,50" kabul edilir; en çok iki
 * ondalık. Kayan nokta kullanılmaz. Geçersizse null.
 */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/[\s ₺]|TL|TRY/gi, "").replace(/−/g, "-");
  let sign = 1;
  if (s.startsWith("-")) { sign = -1; s = s.slice(1); } else if (s.startsWith("+")) s = s.slice(1);
  if (!s || !/^[\d.,]+$/.test(s)) return null;
  const lastComma = s.lastIndexOf(","), lastDot = s.lastIndexOf(".");
  let whole: string, frac = "";
  if (lastComma >= 0 && lastDot >= 0) {
    const dec = lastComma > lastDot ? "," : ".", group = dec === "," ? "." : ",";
    const [w, f, ...rest] = s.split(dec);
    if (rest.length || !new RegExp("^\\d{1,3}(\\" + group + "\\d{3})*$").test(w)) return null;
    whole = w.split(group).join(""); frac = f;
  } else if (lastComma >= 0) {
    const parts = s.split(",");
    if (parts.length !== 2) return null;
    [whole, frac] = parts;
  } else if (lastDot >= 0) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) whole = s.split(".").join("");
    else { const parts = s.split("."); if (parts.length !== 2) return null; [whole, frac] = parts; }
  } else whole = s;
  if (!/^\d+$/.test(whole) || !/^\d{0,2}$/.test(frac) || whole.length > 13) return null;
  const minor = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(minor) ? sign * minor : null;
}

/** Türkiye saatiyle tarih: "GG.AA.YYYY", "GG.AA.YYYY SS:DD[:ss]", "YYYY-AA-GG", "YYYY-AA-GG[T ]SS:DD[:ss]". */
export function parseDate(raw: string): number | null {
  const s = raw.trim();
  const m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s)
    ?? /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (!m) return null;
  const iso = s.includes("-");
  const [y, mo, d] = iso ? [+m[1], +m[2], +m[3]] : [+m[3], +m[2], +m[1]];
  const h = +(m[4] ?? 0), mi = +(m[5] ?? 0), se = +(m[6] ?? 0);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null;
  const local = Date.UTC(y, mo - 1, d, h, mi, se);
  const check = new Date(local);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return local - 3 * 3_600_000;
}

/** Kimlik metin olarak taşınır. Excel'in bilimsel gösterime çevirdiği kimlik (ör. 1,23457E+11) geçersizdir. */
const idProblem = (s: string, label: string) => /^\d+([.,]\d+)?e[+-]?\d+$/i.test(s)
  ? `${label} Excel tarafından sayıya çevrilmiş (${s}); sütunu Metin olarak içe aktarın.` : s.length > 120 ? `${label} çok uzun.` : null;

/**
 * Dosya baytlarını UTF-8 olarak çözer. Geçersiz UTF-8 (ör. Excel'in varsayılan Windows-1254 CSV'si) sessizce
 * bozulmaz; kullanıcıya "CSV UTF-8" olarak kaydetmesi söylenir.
 */
export function decodeSettlement(bytes: ArrayBuffer | Uint8Array): {ok: true; text: string} | {ok: false; error: string} {
  try {
    return {ok: true, text: new TextDecoder("utf-8", {fatal: true}).decode(bytes)};
  } catch {
    return {ok: false, error: "Dosya UTF-8 değil. Excel'de Farklı Kaydet → \"CSV UTF-8 (Virgülle ayrılmış)\" seçin ve yeniden yükleyin."};
  }
}

/**
 * Sürümlü CSV'yi ayrıştırır. Başlık satırı Türkçe sütun adlarıdır; ayırıcı başlıktan bulunur (`;` Türkçe Excel, `,`).
 * Bilinmeyen sütunlar (ör. müşteri alanları) okunmaz ve gösterilmez. Satır hataları gerekçeyle ayrılır.
 */
export function parseSettlement(text: string): ParsedSettlement {
  const body = text.replace(/^﻿/, "");
  const first = body.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const read = csvRows(body, delimiter);
  if (!read.ok) return {ok: false, error: `Bozuk CSV: ${read.error}`};
  const all = read.rows;
  if (!all.length) return {ok: false, error: "Dosya boş."};
  const header = all[0].map(c => norm(cellText(c)));
  const index = new Map<ColumnKey, number>();
  for (const c of settlementColumns) {
    const at = header.indexOf(norm(c.title));
    if (at >= 0) index.set(c.key, at);
  }
  const missing = settlementColumns.filter(c => c.required && !index.has(c.key)).map(c => c.title);
  if (missing.length) return {ok: false, error: `Geçersiz başlık: ${missing.join(", ")} sütunu bulunamadı. Hakediş şablonunu (sürüm ${settlementVersion}) kullanın.`};
  const get = (r: string[], k: ColumnKey) => index.has(k) ? cellText(r[index.get(k)!]) : "";
  const rows: SettlementRow[] = [], invalid: RowProblem[] = [];
  all.slice(1).forEach((r, i) => {
    const line = i + 2, id = get(r, "id"), paymentOrder = get(r, "paymentOrder");
    const fail = (reason: string) => { invalid.push({line, id, paymentOrder, reason}); };
    if (get(r, "version") !== settlementVersion) return fail(`Şablon sürümü ${settlementVersion} olmalı.`);
    const seller = get(r, "seller");
    if (!seller) return fail("Satıcı kimliği boş.");
    if (!id) return fail("İşlem kimliği boş.");
    for (const [value, label] of [[seller, "Satıcı kimliği"], [id, "İşlem kimliği"], [get(r, "order"), "Sipariş no"], [get(r, "package"), "Paket kimliği"], [paymentOrder, "Ödeme emri kimliği"]] as const) {
      const p = idProblem(value, label);
      if (p) return fail(p);
    }
    const at = parseDate(get(r, "date"));
    if (at === null) return fail("İşlem tarihi geçersiz (GG.AA.YYYY veya YYYY-AA-GG).");
    const kind = kindAliases[norm(get(r, "type"))];
    if (!kind) return fail(`Bilinmeyen işlem türü: “${get(r, "type") || "boş"}”.`);
    const currency = get(r, "currency").toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return fail("Para birimi geçersiz (ör. TRY).");
    const amount = parseAmount(get(r, "amount"));
    if (amount === null) return fail("Tutar geçersiz (ör. 1.200,00 veya -200,00).");
    if ((kind === "sale" || kind === "payment") && amount < 0) return fail(`${settlementKinds[kind]} tutarı negatif olamaz.`);
    if (kind === "return" && amount > 0) return fail("İade tutarı eksi işaretli olmalı.");
    const basisText = norm(get(r, "basis"));
    const basis = basisText in basisAliases ? basisAliases[basisText] : null;
    const statusText = norm(get(r, "paymentStatus"));
    if (!(statusText in statusAliases)) return fail(`Bilinmeyen ödeme durumu: “${get(r, "paymentStatus")}”.`);
    const related = get(r, "relatedDate");
    const relatedAt = related ? parseDate(related) : null;
    if (related && relatedAt === null) return fail("İlgili tarih geçersiz.");
    rows.push({line, seller, id, at, kind, currency, amount, basis: kind === "sale" || kind === "return" ? basis : null, basisText: get(r, "basis"),
      order: get(r, "order"), package: get(r, "package"), paymentOrder, paymentStatus: statusAliases[statusText], relatedAt});
  });
  return {ok: true, rows, invalid, total: all.length - 1, columns: [...index.keys()]};
}

// ── Mutabakat ─────────────────────────────────────────────────────────────────────────────────────────────────
export type SettlementStatus = "waiting" | "confirm" | "different" | "reconciled" | "review";
export const settlementStatusNames: Record<SettlementStatus, string> = {
  waiting: "Ödeme bekliyor", confirm: "Tahsilat teyidi bekliyor", different: "Tutar farklı", reconciled: "Mutabık", review: "İnceleme gerekli",
};
export type OrderMatch =
  | {state: "matched"; order: Order}
  | {state: "missing"; old: boolean}
  | {state: "conflict"; reason: string}
  | {state: "none"};
export type SettlementLine = SettlementRow & {
  /** Ekstre netine giren tutar (Ödeme ve daha önce netleştirilmiş komisyon için null). */ counted: number | null;
  duplicates: number; note: string; match: OrderMatch;
};
export type Breakdown = Record<Exclude<SettlementKind, "payment">, number>;
export type PaymentOrderView = {
  id: string; lines: SettlementLine[];
  /** Ekstre hareketlerinin neti (tam ve kesin kapsamda); değilse null. */ net: number | null;
  /** Doğrulanabilen hareketlerin toplamı (kısmi kapsamda da gösterilir). */ known: number; breakdown: Breakdown;
  /** Trendyol'un bildirdiği ödeme (Ödeme satırları); yoksa null. */ notice: number | null;
  paymentStatus: PaymentStatus | null; paidAt: number | null;
  bank: number | null; bankDate: string;
  /** banka − Trendyol ödemesi; ödeme bildirimi − ekstre neti. */ paymentDiff: number | null; statementDiff: number | null;
  status: SettlementStatus; reasons: string[]; complete: boolean;
};
export type ExcludedRow = {line: number; id: string; reason: string};
export type SettlementView = {
  orders: PaymentOrderView[]; unassigned: SettlementLine[];
  invalid: RowProblem[]; excluded: ExcludedRow[]; conflicts: string[];
  counts: {total: number; valid: number; duplicates: number; invalid: number; excluded: number; conflicts: number};
  orderCoverage: {matched: number; missing: number; conflict: number; none: number};
  fileReasons: string[];
};
export type BankEntry = {amount: string; date: string};

/** Komisyon ve satış satırı aynı kimlik alanında eşleşiyor mu? Paket varsa paket; yoksa sipariş no (ikisinde de dolu olan alan). */
const linked = (c: SettlementRow, s: SettlementRow) => c.package && s.package
  ? c.package === s.package && (!c.order || !s.order || c.order === s.order)
  : !!c.order && !!s.order && c.order === s.order;
/** Kesin olarak farklı satış mı? Aynı alanda dolu ve farklı kimlik. */
const distinct = (c: SettlementRow, s: SettlementRow) => !!c.package && !!s.package && c.package !== s.package || !!c.order && !!s.order && c.order !== s.order;
const sameRow = (a: SettlementRow, b: SettlementRow) => a.seller === b.seller && a.at === b.at && a.kind === b.kind && a.currency === b.currency &&
  a.amount === b.amount && a.basis === b.basis && a.order === b.order && a.package === b.package && a.paymentOrder === b.paymentOrder &&
  a.paymentStatus === b.paymentStatus && a.relatedAt === b.relatedAt;

/**
 * Seçili mağazanın (TRY) siparişleriyle eşleştirme. Önce paket kimliği (Trendyol `shipmentPackageId` = panel `Order.id`);
 * paket kimliği yoksa tekil sipariş numarası. Paket bulunur ama sipariş no çelişirse veya sipariş no birden çok pakete
 * karşılık gelirse atama yapılmaz. Başka mağaza veya para birimindeki kayıt aday değildir.
 */
export function matchOrder(row: Pick<SettlementRow, "order" | "package" | "at">, orders: Order[], coverageStart: number): OrderMatch {
  if (!row.order && !row.package) return {state: "none"};
  if (row.package) {
    const pkg = orders.filter(o => o.id === row.package);
    if (pkg.length === 1) {
      if (row.order && pkg[0].number !== row.order) return {state: "conflict", reason: `Paket ${row.package} panelde ${pkg[0].number} siparişine ait; dosyadaki sipariş no ${row.order}. Paket atanmadı.`};
      return {state: "matched", order: pkg[0]};
    }
    if (pkg.length > 1) return {state: "conflict", reason: "Paket kimliği panelde birden fazla kayda karşılık geliyor; atanmadı."};
    return {state: "missing", old: row.at < coverageStart};
  }
  const byNumber = orders.filter(o => o.number === row.order);
  if (byNumber.length === 1) return {state: "matched", order: byNumber[0]};
  if (byNumber.length > 1) return {state: "conflict", reason: `Sipariş ${row.order} panelde ${byNumber.length} pakete karşılık geliyor; paket kimliği olmadan otomatik atanmadı.`};
  return {state: "missing", old: row.at < coverageStart};
}

/**
 * Ödeme emri bazında mutabakat. store: seçili Trendyol mağazası (satıcı kimliği = mağaza kimliği, siparişleri ve
 * aktarım zamanı). bank: ödeme emri kimliği → elle girilen banka tutarı ve tarihi (boş tutar = girilmedi, "0" = sıfır).
 */
export function reconcile(parsed: Extract<ParsedSettlement, {ok: true}>, store: {seller: string; orders: Order[]; syncedAt: number},
  bank: Record<string, BankEntry> = {}): SettlementView {
  const coverageStart = store.syncedAt - 14 * 86_400_000;
  const candidates = store.orders.filter(o => o.channel === "trendyol" && o.currency === settlementCurrency);
  const excluded: ExcludedRow[] = [], conflicts: string[] = [];
  const partialOrders = new Map<string, string[]>();
  const flag = (paymentOrder: string, reason: string) => {
    const list = partialOrders.get(paymentOrder) ?? [];
    if (!list.includes(reason)) list.push(reason);
    partialOrders.set(paymentOrder, list);
  };
  // Mağaza ve para birimi kapsamı.
  const own: SettlementRow[] = [];
  for (const r of parsed.rows) {
    if (r.seller !== store.seller) { excluded.push({line: r.line, id: r.id, reason: `Başka mağaza (satıcı kimliği ${r.seller}).`}); if (r.paymentOrder) flag(r.paymentOrder, "Ödeme emrinde başka mağazaya ait satır var."); continue; }
    if (r.currency !== settlementCurrency) { excluded.push({line: r.line, id: r.id, reason: `Para birimi ${r.currency}; bu sürüm yalnızca TRY karşılaştırır, kur çevrilmez.`}); if (r.paymentOrder) flag(r.paymentOrder, `Ödeme emrinde ${r.currency} satırı var; kapsam dışı bırakıldı.`); continue; }
    own.push(r);
  }
  // Tekrarlar: aynı işlem kimliği ve aynı içerik bir kez; farklı içerik çelişki (hepsi incelemeye ayrılır).
  const byId = new Map<string, SettlementRow[]>();
  for (const r of own) byId.set(r.id, [...(byId.get(r.id) ?? []), r]);
  const unique: {row: SettlementRow; duplicates: number}[] = [];
  let duplicates = 0;
  for (const [id, list] of byId) {
    if (list.every(r => sameRow(r, list[0]))) { unique.push({row: list[0], duplicates: list.length - 1}); duplicates += list.length - 1; continue; }
    conflicts.push(id);
    for (const r of list) {
      excluded.push({line: r.line, id, reason: "Aynı işlem kimliği farklı içerikle tekrar ediyor; incelemeye ayrıldı."});
      if (r.paymentOrder) flag(r.paymentOrder, `İşlem ${id} çelişen tekrar içeriyor; hesaba alınmadı.`);
    }
  }
  const fileReasons: string[] = [];
  for (const p of parsed.invalid) {
    if (p.paymentOrder) flag(p.paymentOrder, `Satır ${p.line} geçersiz: ${p.reason}`);
  }
  const orphanInvalid = parsed.invalid.filter(p => !p.paymentOrder);
  if (orphanInvalid.length) fileReasons.push(`${orphanInvalid.length} geçersiz satır bir ödeme emrine bağlanamadı; ödeme emirleri kesin mutabık sayılmaz.`);

  // Satır bazında hesap: komisyonu içeren net satış satırında komisyon ikinci kez düşülmez.
  const groups = new Map<string, {row: SettlementRow; duplicates: number}[]>();
  for (const u of unique) groups.set(u.row.paymentOrder, [...(groups.get(u.row.paymentOrder) ?? []), u]);
  const lineOf = (u: {row: SettlementRow; duplicates: number}, siblings: SettlementRow[], reasons: string[]): SettlementLine => {
    const r = u.row, match = matchOrder(r, candidates, coverageStart);
    let counted: number | null = r.amount, note = u.duplicates ? `${u.duplicates} birebir tekrar bir kez sayıldı.` : "";
    if (r.kind === "payment") { counted = null; note = [note, "Ödeme bildirimi; hareket netine eklenmez."].filter(Boolean).join(" "); }
    else if ((r.kind === "sale" || r.kind === "return") && r.basis === null) {
      reasons.push(`İşlem ${r.id}: tutar esası belirsiz (${!parsed.columns.includes("basis") ? "Tutar esası sütunu dosyada yok" : r.basisText ? `“${r.basisText}” tanınmıyor` : "hücre boş"}); Brüt veya Komisyon düşülmüş yazılmalı. Kesin net üretilmedi.`);
    } else if (r.kind === "commission") {
      // Paket kimliği ve sipariş no ayrı kimlik alanlarıdır (PR #51 4808122907): yalnız aynı alan karşılaştırılır.
      const sales = siblings.filter(x => x.kind === "sale" || x.kind === "return");
      const related = sales.filter(x => linked(r, x)), unknown = sales.filter(x => !linked(r, x) && !distinct(r, x));
      const netted = related.filter(x => x.basis === "net"), gross = related.filter(x => x.basis === "gross");
      const packages = new Set(netted.map(x => x.package).filter(Boolean));
      if (unknown.some(x => x.basis === "net")) reasons.push(`İşlem ${r.id}: komisyonun bağlı olduğu satış belirlenemiyor ve ödeme emrinde komisyonu düşülmüş satış var; kesin net üretilmedi.`);
      else if (netted.length && gross.length) reasons.push(`İşlem ${r.id}: aynı siparişte Brüt ve Komisyon düşülmüş satış birlikte; komisyonun netleştirilip netleştirilmediği belirsiz, kesin net üretilmedi.`);
      else if (netted.length && !r.package && packages.size > 1) reasons.push(`İşlem ${r.id}: komisyon sipariş düzeyinde, siparişte birden çok paket var; kesin net üretilmedi.`);
      else if (netted.length) { counted = null; note = [note, "Komisyon satış satırında zaten düşülmüş; ikinci kez düşülmedi."].filter(Boolean).join(" "); }
    }
    return {...r, counted, duplicates: u.duplicates, note, match};
  };
  const orders: PaymentOrderView[] = [];
  let unassigned: SettlementLine[] = [];
  for (const [id, list] of groups) {
    const siblings = list.map(u => u.row), reasons = [...(partialOrders.get(id) ?? []), ...fileReasons];
    const lines = list.map(u => lineOf(u, siblings, reasons)).sort((a, b) => a.at - b.at || a.line - b.line);
    if (!id) { unassigned = lines; continue; }
    const breakdown: Breakdown = {sale: 0, return: 0, commission: 0, shipping: 0, other: 0};
    let known = 0, notice: number | null = null, paidAt: number | null = null;
    for (const l of lines) {
      if (l.kind === "payment") { notice = (notice ?? 0) + l.amount; paidAt = l.relatedAt ?? l.at; continue; }
      if (l.counted === null) continue;
      breakdown[l.kind] += l.counted; known += l.counted;
    }
    const statuses = new Set(lines.map(l => l.paymentStatus).filter((s): s is PaymentStatus => s !== null));
    if (statuses.size > 1) reasons.push("Ödeme durumu satırlar arasında çelişiyor.");
    const paymentStatus: PaymentStatus | null = statuses.has("waiting") ? "waiting" : statuses.has("paid") ? "paid" : null;
    if (notice === null && paymentStatus !== "waiting") reasons.push("Trendyol ödeme bildirimi (Ödeme satırı) yok.");
    // Yalnız ödeme bildirimi olan grup: hareketler doğrulanmış sıfır sayılmaz (PR #51 4808122913). Açık ₺0,00 hareket sayılır.
    if (!lines.some(l => l.kind !== "payment")) reasons.push("Ödeme emrinde geçerli ekstre hareketi yok; ekstre neti hesaplanmadı (eksik kapsam).");
    const complete = reasons.length === 0;
    const net = complete ? known : null;
    const entry = bank[id], bankAmount = entry && entry.amount.trim() ? parseAmount(entry.amount) : null;
    if (entry && entry.amount.trim() && bankAmount === null) reasons.push("Banka tutarı geçersiz.");
    const paymentDiff = bankAmount !== null && notice !== null ? bankAmount - notice : null;
    const statementDiff = net !== null && notice !== null ? notice - net : null;
    const status: SettlementStatus = paymentStatus === "waiting" ? "waiting"
      : paymentDiff !== null && paymentDiff !== 0 || statementDiff !== null && statementDiff !== 0 ? "different"
      : !complete || notice === null || reasons.length ? "review"
      : bankAmount === null ? "confirm" : "reconciled";
    orders.push({id, lines, net, known, breakdown, notice, paymentStatus, paidAt, bank: bankAmount, bankDate: entry?.date ?? "",
      paymentDiff, statementDiff, status, reasons, complete});
  }
  orders.sort((a, b) => a.id.localeCompare(b.id, "tr", {numeric: true}));
  const every = [...orders.flatMap(o => o.lines), ...unassigned];
  const orderCoverage = {matched: 0, missing: 0, conflict: 0, none: 0};
  for (const l of every) orderCoverage[l.match.state]++;
  return {orders, unassigned, invalid: parsed.invalid, excluded, conflicts, fileReasons,
    counts: {total: parsed.total, valid: parsed.rows.length, duplicates, invalid: parsed.invalid.length, excluded: excluded.length, conflicts: conflicts.length},
    orderCoverage};
}

/** Sipariş durumu metni (ödeme durumundan ayrı). */
export const orderStatusText = (o: Order) => states[o.status];

// ── Şablon ve örnek dosya ─────────────────────────────────────────────────────────────────────────────────────
const header = settlementColumns.map(c => c.title);
/** Boş şablon (başlık satırı). Excel uyumlu: UTF-8 BOM, `;` ayırıcı. */
export const settlementTemplate = () => csvText([header]);

export type SampleRef = {order: string; package: string};
/**
 * Sentetik örnek ekstre (kişisel veri yok). refs: örnek satırların bağlanacağı sipariş/paket (demo kendi örnek
 * siparişlerini verir); verilmezse panelde bulunmayan temsili numaralar kullanılır.
 * Ödeme emri HK-1001: ₺1.200 satış − ₺200 iade − ₺120 komisyon − ₺50 kargo − ₺30 diğer = ₺800; Trendyol ₺800 bildirir.
 * HK-1002: ödeme bekliyor. HK-1003: komisyonu düşülmüş satış, bilgi amaçlı komisyon satırı ve birebir tekrar.
 */
export function settlementSample(seller: string, refs: SampleRef[] = []): string {
  const ref = (i: number): SampleRef => refs[i] ?? {order: String(91000001 + i), package: String(5510001 + i)};
  const [a, b, c, d] = [ref(0), ref(1), ref(2), ref(3)];
  const row = (id: string, date: string, type: string, amount: number, basis: string, r: SampleRef | null, po: string, status: string, related = "") =>
    [settlementVersion, seller, id, date, type, "TRY", amount / 100, basis, r?.order ?? "", r?.package ?? "", po, status, related];
  return csvText([header,
    row("TX-1001", "21.11.2026 10:15", "Satış", 120000, "Brüt", a, "HK-1001", "Ödendi"),
    row("TX-1002", "22.11.2026 14:40", "İade", -20000, "Brüt", a, "HK-1001", "Ödendi"),
    row("TX-1003", "21.11.2026 10:15", "Komisyon", -12000, "", a, "HK-1001", "Ödendi"),
    row("TX-1004", "21.11.2026 18:05", "Kargo", -5000, "", a, "HK-1001", "Ödendi"),
    row("TX-1005", "23.11.2026 09:00", "Diğer kesinti", -3000, "", null, "HK-1001", "Ödendi"),
    row("TX-1006", "28.11.2026 09:30", "Ödeme", 80000, "", null, "HK-1001", "Ödendi", "28.11.2026"),
    row("TX-2001", "01.12.2026 11:20", "Satış", 45000, "Brüt", b, "HK-1002", "Bekliyor"),
    row("TX-2002", "01.12.2026 11:20", "Komisyon", -5400, "", b, "HK-1002", "Bekliyor"),
    row("TX-3001", "25.11.2026 16:45", "Satış", 61600, "Komisyon düşülmüş", c, "HK-1003", "Ödendi"),
    row("TX-3002", "25.11.2026 16:45", "Komisyon", -8400, "", c, "HK-1003", "Ödendi"),
    row("TX-3003", "26.11.2026 12:00", "Kargo", -4500, "", c, "HK-1003", "Ödendi"),
    row("TX-3003", "26.11.2026 12:00", "Kargo", -4500, "", c, "HK-1003", "Ödendi"),
    row("TX-3004", "14.10.2026 08:10", "Satış", 30000, "Brüt", d, "HK-1003", "Ödendi"),
    row("TX-3005", "14.10.2026 08:10", "Komisyon", -3600, "", d, "HK-1003", "Ödendi"),
    row("TX-3006", "01.12.2026 09:30", "Ödeme", 83500, "", null, "HK-1003", "Ödendi", "01.12.2026"),
  ]);
}
