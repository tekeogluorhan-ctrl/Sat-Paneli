/**
 * Mevcut kartların Excel sınıflandırma dosyası (#118): şablon yazımı ve okuma (tarayıcıda). Satırlar sunucuya JSON olarak
 * gider; eşleşme ve onay sunucuda `classifyPreview` ile yeniden hesaplanır. Dosyada kart, bakiye veya stok yazılmaz.
 */
import { classifyColumns, maxClassifyRows, type PCard, type SheetRow } from "./product-structure";
import { readXlsx, writeXlsx, XlsxError, type XlsxCell, type XlsxRow } from "./xlsx";

export const classifyTemplateName = "urun-yapisi-siniflandirma.xlsx";
export const maxClassifyBytes = 2 * 1024 * 1024;
const fold = (s: string) => s.toLocaleLowerCase("tr-TR").replace(/ı/g, "i").normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]/g, "");
const keys = ["sku", "barcode", "name", "modelCode", "external", "values", "unit"] as const;
const headers: Record<(typeof keys)[number], string[]> = {
  sku: ["sku", "urunkodu", "stokkodu"], barcode: ["barkod", "barcode", "gtin", "ean"], name: ["urunadi", "ad"],
  modelCode: ["modelkodu", "model"], external: ["haricimalgrubu", "haricimalgrubukodu"], values: ["varyantdegerleri", "varyant"], unit: ["satisbirimi", "birim"],
};

/** Şablon: başlık + mevcut kartlar (SKU, barkod, ad; sınıflandırma sütunları boş). Kodlar metin. */
export function classifyTemplate(cards: Pick<PCard, "sku" | "barcode" | "name">[]): Uint8Array {
  const rows: (string | number | null)[][] = [[...classifyColumns],
    ...[...cards].sort((a, b) => a.sku.localeCompare(b.sku, "tr")).map(c => [c.sku, c.barcode || null, c.name, null, null, null, null])];
  return writeXlsx({sheet: "Sınıflandırma", rows, textColumns: [0, 1, 3, 4], widths: [20, 18, 42, 14, 30, 40, 16]});
}

const text = (c: XlsxCell | undefined) => (c?.text ?? "").normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
export function classifyRows(rows: XlsxRow[]): {rows: SheetRow[]} | {error: string} {
  const [head, ...data] = rows;
  if (!head) return {error: "Dosyada satır yok. Şablonu indirip doldurun."};
  const col = new Map<(typeof keys)[number], number>();
  for (const [i, c] of head.cells) { const k = keys.find(k => headers[k].includes(fold(c.text))); if (k && !col.has(k)) col.set(k, i); }
  if (!col.has("sku") || !col.has("modelCode") || !col.has("values") || !col.has("unit"))
    return {error: "İlk satırda SKU, Model kodu, Varyant değerleri ve Satış birimi başlıkları bulunamadı. Şablondaki başlıkları kullanın."};
  if (data.length > maxClassifyRows) return {error: `En çok ${maxClassifyRows} satır yüklenebilir. Dosyayı bölün.`};
  const out: SheetRow[] = [];
  for (const r of data) {
    const at = (k: (typeof keys)[number]) => col.has(k) ? r.cells.get(col.get(k)!) : undefined;
    const row = Object.fromEntries(keys.map(k => [k, text(at(k))])) as Record<(typeof keys)[number], string>;
    if (!row.modelCode && !row.values && !row.unit) continue; // sınıflandırılmamış kart satırı atlanır
    out.push({row: r.row, sku: row.sku.slice(0, 150), barcode: row.barcode.slice(0, 64), name: row.name.slice(0, 300), modelCode: row.modelCode.slice(0, 32),
      external: row.external.slice(0, 200), values: row.values.slice(0, 500), unit: row.unit.slice(0, 40)});
  }
  if (!out.length) return {error: "Sınıflandırılacak satır yok. Model kodu, varyant değerleri ve satış birimini doldurun."};
  return {rows: out};
}
export async function readClassifyFile(data: Uint8Array): Promise<{rows: SheetRow[]} | {error: string}> {
  if (data.length > maxClassifyBytes) return {error: "Dosya 2 MB sınırını aşıyor."};
  if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) return {error: "Dosya Excel (.xlsx) biçiminde değil veya bozuk."};
  try { return classifyRows(await readXlsx(data, maxClassifyRows + 1)); }
  catch (e) { return {error: e instanceof XlsxError ? e.message : "Dosya okunamadı. Excel'de .xlsx olarak yeniden kaydedip deneyin."}; }
}
