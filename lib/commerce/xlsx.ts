// Excel'den stok yükleme (#100) için küçük .xlsx okuyucu ve yazıcı. Bağımlılık eklemez: ZIP kabı elle çözülür, sıkıştırılmış
// parçalar tarayıcının ve Node'un yerleşik `DecompressionStream("deflate-raw")` akışıyla açılır. Yalnız ilk çalışma sayfasının
// hücre değerleri okunur (paylaşılan metin, satır içi metin, sayı, mantıksal); formül içeren hücre işaretlenir, hesaplanmaz.
// Yazıcı sıkıştırmasız (stored) ZIP üretir: şablon küçük olduğu için yeterlidir ve her Excel sürümü açar.
// Sunucu veya ağ kodu içermez; ayrıştırma tarayıcıda yapılır, sunucu aynı satırları ayrıca doğrular.

export type XlsxCell = {text: string; kind: "string" | "number" | "boolean" | "error"; formula: boolean};
export type XlsxRow = {row: number; cells: Map<number, XlsxCell>};

export class XlsxError extends Error {}

/** Açılan dosyaların toplam boyutu (sıkıştırma bombasına karşı) ve ZIP girdi sayısı sınırı. */
const maxUnpacked = 24 * 1024 * 1024;
const maxEntries = 2000;

// ── ZIP ────────────────────────────────────────────────────────────────────────────────────────────────────────────
type Entry = {name: string; method: number; compressed: number; size: number; offset: number};

function zipEntries(data: Uint8Array): Map<string, Entry> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 65_535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new XlsxError("Dosya Excel (.xlsx) biçiminde değil veya bozuk.");
  const count = view.getUint16(end + 10, true), dirOffset = view.getUint32(end + 16, true);
  if (count === 0xffff || dirOffset === 0xffffffff) throw new XlsxError("Dosya çok büyük veya desteklenmeyen ZIP64 biçiminde.");
  if (count > maxEntries) throw new XlsxError("Dosya beklenenden çok parça içeriyor.");
  const entries = new Map<string, Entry>(), decoder = new TextDecoder();
  let p = dirOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > data.length || view.getUint32(p, true) !== 0x02014b50) throw new XlsxError("Dosya Excel (.xlsx) biçiminde değil veya bozuk.");
    const method = view.getUint16(p + 10, true), compressed = view.getUint32(p + 20, true), size = view.getUint32(p + 24, true);
    const nameLength = view.getUint16(p + 28, true), extra = view.getUint16(p + 30, true), comment = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    const name = decoder.decode(data.subarray(p + 46, p + 46 + nameLength)).replace(/\\/g, "/").replace(/^\//, "");
    entries.set(name, {name, method, compressed, size, offset});
    p += 46 + nameLength + extra + comment;
  }
  return entries;
}

async function inflate(bytes: Uint8Array, size: number): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader(), parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    length += value.length;
    if (length > Math.max(size, 1) || length > maxUnpacked) { await reader.cancel(); throw new XlsxError("Dosya beklenenden büyük açılıyor."); }
    parts.push(value);
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

async function readEntry(data: Uint8Array, entry: Entry, budget: {left: number}): Promise<string> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), p = entry.offset;
  if (p + 30 > data.length || view.getUint32(p, true) !== 0x04034b50) throw new XlsxError("Dosya Excel (.xlsx) biçiminde değil veya bozuk.");
  const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true);
  const raw = data.subarray(start, start + entry.compressed);
  if (raw.length !== entry.compressed) throw new XlsxError("Dosya eksik veya bozuk.");
  budget.left -= entry.size;
  if (budget.left < 0) throw new XlsxError("Dosya beklenenden büyük açılıyor.");
  let bytes: Uint8Array;
  if (entry.method === 0) bytes = raw;
  else if (entry.method === 8) {
    try { bytes = await inflate(raw, entry.size); }
    catch (e) { throw e instanceof XlsxError ? e : new XlsxError("Dosya açılamadı; Excel'de yeniden kaydedip deneyin."); }
  } else throw new XlsxError("Dosya desteklenmeyen bir sıkıştırma kullanıyor; Excel'de .xlsx olarak yeniden kaydedin.");
  return new TextDecoder().decode(bytes);
}

// ── XML (yalnız .xlsx'in kullandığı basit alt küme) ───────────────────────────────────────────────────────────────────
const entities: Record<string, string> = {amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'"};
function unescape(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] !== "#") return entities[code] ?? m;
    const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
}
const attr = (attrs: string, name: string) => new RegExp("(?:^|\\s)" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')").exec(attrs)?.slice(1).find(v => v !== undefined) ?? null;
/** `<t>` parçalarının birleşimi; fonetik ek (`<rPh>`) okunmaz. */
function textRuns(xml: string) {
  const plain = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "");
  let out = "";
  for (const m of plain.matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)) out += unescape(m[1] ?? "");
  return out;
}

function sharedStrings(xml: string | null) {
  if (!xml) return [];
  return [...xml.matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map(m => textRuns(m[1] ?? ""));
}

/** "A1" → 0 tabanlı sütun numarası. */
export function columnIndex(ref: string): number | null {
  const letters = /^([A-Z]{1,3})\d*$/i.exec(ref)?.[1]?.toUpperCase();
  if (!letters) return null;
  let n = 0;
  for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}
export const columnName = (index: number) => {
  let n = index + 1, out = "";
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
  return out;
};

/** Sayı hücresi metni: üstel yazım tam sayıya güvenle dönüyorsa düz yazılır (1.23E+12 → 1230000000000). */
function numberText(raw: string) {
  const value = raw.trim();
  if (/e/i.test(value)) {
    const n = Number(value);
    if (Number.isSafeInteger(n)) return String(n);
  }
  return value;
}

function sheetRows(xml: string, strings: string[], maxRows: number): XlsxRow[] {
  const rows: XlsxRow[] = [];
  let next = 1;
  for (const r of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const number = Number(attr(r[1], "r") ?? next);
    if (!Number.isSafeInteger(number) || number < 1) throw new XlsxError("Dosyadaki satır numaraları okunamadı.");
    next = number + 1;
    const cells = new Map<number, XlsxCell>();
    let col = 0;
    for (const c of (r[2] ?? "").matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = attr(c[1], "r"), index = ref ? columnIndex(ref) : col;
      if (index === null) throw new XlsxError("Dosyadaki hücre adresleri okunamadı.");
      col = index + 1;
      const type = attr(c[1], "t") ?? "n", body = c[2] ?? "";
      const formula = /<(?:\w+:)?f\b/.test(body);
      const value = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
      let cell: XlsxCell | null = null;
      if (type === "s") {
        const i = Number(value);
        if (value !== undefined) {
          if (!Number.isInteger(i) || i < 0 || i >= strings.length) throw new XlsxError("Dosyadaki paylaşılan metinler okunamadı.");
          cell = {text: strings[i], kind: "string", formula};
        }
      } else if (type === "inlineStr") cell = {text: textRuns(/<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/.exec(body)?.[1] ?? ""), kind: "string", formula};
      else if (type === "str") cell = {text: unescape(value ?? ""), kind: "string", formula};
      else if (type === "b") cell = value === undefined ? null : {text: value.trim() === "1" ? "DOĞRU" : "YANLIŞ", kind: "boolean", formula};
      else if (type === "e") cell = {text: unescape(value ?? "#HATA"), kind: "error", formula};
      else if (value !== undefined) cell = {text: numberText(unescape(value)), kind: "number", formula};
      if (!cell && formula) cell = {text: "", kind: "string", formula};
      if (cell) cells.set(index, cell);
    }
    if (cells.size) {
      rows.push({row: number, cells});
      if (rows.length > maxRows) break;
    }
  }
  return rows;
}

/**
 * İlk çalışma sayfasının dolu satırları (en çok `maxRows + 1`; fazlası sınırı aştığını göstermek içindir).
 * Bozuk, şifreli veya .xlsx olmayan dosyada `XlsxError` atar.
 */
export async function readXlsx(data: Uint8Array, maxRows: number): Promise<XlsxRow[]> {
  const entries = zipEntries(data), budget = {left: maxUnpacked};
  if (entries.has("EncryptedPackage") || entries.has("EncryptionInfo")) throw new XlsxError("Şifreli dosya okunamaz. Şifreyi kaldırıp yeniden kaydedin.");
  const file = async (name: string) => { const e = entries.get(name); return e ? readEntry(data, e, budget) : null; };
  const workbook = await file("xl/workbook.xml");
  if (workbook === null) throw new XlsxError("Dosyada Excel çalışma kitabı bulunamadı. .xlsx biçiminde kaydedin.");
  let sheetPath = "xl/worksheets/sheet1.xml";
  const firstSheet = /<(?:\w+:)?sheet\b([^>]*)\/?>/.exec(workbook)?.[1];
  const relId = firstSheet ? attr(firstSheet, "r:id") ?? attr(firstSheet, "\\w+:id") : null;
  const rels = await file("xl/_rels/workbook.xml.rels");
  if (relId && rels) {
    for (const m of rels.matchAll(/<(?:\w+:)?Relationship\b([^>]*)\/?>/g)) {
      if (attr(m[1], "Id") !== relId) continue;
      const target = attr(m[1], "Target") ?? "";
      sheetPath = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
      break;
    }
  }
  const sheet = await file(sheetPath);
  if (sheet === null) throw new XlsxError("Dosyada çalışma sayfası bulunamadı.");
  return sheetRows(sheet, sharedStrings(await file("xl/sharedStrings.xml")), maxRows);
}

// ── Yazıcı (şablon) ──────────────────────────────────────────────────────────────────────────────────────────────────
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Sıkıştırmasız ZIP. Tarih sabittir: aynı içerik aynı baytları verir. */
export function zipStored(files: {name: string; data: Uint8Array}[]): Uint8Array {
  const encoder = new TextEncoder(), locals: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  const dosTime = 0, dosDate = (2026 - 1980) << 9 | 1 << 5 | 1;
  for (const file of files) {
    const name = encoder.encode(file.name), crc = crc32(file.data), size = file.data.length;
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true); lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true); lv.setUint32(22, size, true); lv.setUint16(26, name.length, true); lv.setUint16(28, 0, true);
    local.set(name, 30);
    const head = new Uint8Array(46 + name.length), cv = new DataView(head.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true); cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true); cv.setUint32(24, size, true); cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true); head.set(name, 46);
    locals.push(local, file.data); central.push(head);
    offset += local.length + size;
  }
  const dirSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, dirSize, true); ev.setUint32(16, offset, true);
  const parts = [...locals, ...central, end], out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const escape = (text: string) => text.replace(/[&<>"]/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;"})[ch]!)
  // XML 1.0'da geçersiz denetim karakterleri yazılmaz.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

/**
 * Tek sayfalı .xlsx. `textColumns` metin biçimli sütunlardır (Excel'de yeni girilen barkodun baştaki sıfırı korunur);
 * metin hücreleri satır içi metin olarak, sayılar sayı olarak yazılır. İlk satır kalın başlıktır.
 */
export function writeXlsx({sheet, rows, textColumns, widths}: {sheet: string; rows: (string | number | null)[][]; textColumns: number[]; widths: number[]}): Uint8Array {
  const encoder = new TextEncoder(), text = new Set(textColumns);
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${text.has(i) ? " style=\"1\"" : ""}/>`).join("");
  const body = rows.map((row, r) => `<row r="${r + 1}">` + row.map((value, c) => {
    if (value === null || value === "") return "";
    const ref = columnName(c) + (r + 1), style = r === 0 ? 2 : text.has(c) ? 1 : 0;
    return typeof value === "number"
      ? `<c r="${ref}" s="${style}"><v>${value}</v></c>`
      : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
  }).join("") + "</row>").join("");
  const files: [string, string][] = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escape(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ["xl/worksheets/sheet1.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`],
  ];
  return zipStored(files.map(([name, xml]) => ({name, data: encoder.encode(xml)})));
}
