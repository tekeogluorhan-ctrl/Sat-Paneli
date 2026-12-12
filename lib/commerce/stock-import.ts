// Excel'den stok yükleme (#100): şablon, dosya satırlarının ayrıştırılması, önizleme ve onaylanan planın parçaları.
// Excel'deki adet mutlak fiziki sayımdır (mevcut 34, dosyada 30 → 30). Eşleşme SKU iledir; dosyada olmayan karta, mevcut kartın
// satış fiyatına veya alış maliyetine dokunulmaz. Ayrıştırma ve önizleme tarayıcıda yapılır; sunucu (ve statik demo) aynı
// satırları `import-stock` komutunda yetkili kartlar üzerinde yeniden doğrular. Sunucu veya ağ kodu içermez.
import { maxDirectStock, type DirectProduct } from "./direct-sale";
import { columnName, readXlsx, writeXlsx, XlsxError, type XlsxCell, type XlsxRow } from "./xlsx";

export const importColumns = ["SKU", "Ürün adı", "Barkod", "Fiziki stok adedi"] as const;
/** Ekranda bildirilen sınırlar. */
export const maxImportBytes = 2 * 1024 * 1024;
export const maxImportRows = 1000;
/** Bir istekte gönderilen satır sayısı (gövde sınırının altında kalır). */
export const importChunk = 20;
export const templateName = "fiziki-stok-sablonu.xlsx";

/** Şablon: başlık ve mevcut fiziki kartlar (SKU, ad, barkod, güncel adet; sayımı olmayan kartta adet boş). SKU ve barkod metin. */
export function stockTemplate(cards: Pick<DirectProduct, "sku" | "name" | "barcode" | "quantity" | "countedAt">[]): Uint8Array {
  const rows: (string | number | null)[][] = [[...importColumns],
    ...[...cards].sort((a, b) => a.sku.localeCompare(b.sku, "tr")).map(c => [c.sku, c.name, c.barcode || null, c.countedAt === null ? null : c.quantity])];
  return writeXlsx({sheet: "Fiziki stok", rows, textColumns: [0, 2], widths: [18, 42, 18, 18]});
}

export type SheetLine = {row: number; sku: string; name: string; barcode: string; quantity: number | null; problems: string[]};
export type SheetRead = {lines: SheetLine[]} | {error: string};

const fold = (s: string) => s.toLocaleLowerCase("tr-TR").replace(/ı/g, "i").normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]/g, "");
const headerNames: Record<"sku" | "name" | "barcode" | "quantity", string[]> = {
  sku: ["sku", "urunkodu", "stokkodu"],
  name: ["urunadi", "ad", "urun"],
  barcode: ["barkod", "barcode", "gtin", "ean"],
  quantity: ["fizikistokadedi", "fizikistok", "fizikiadet", "stokadedi", "adet", "sayim", "sayimadedi", "miktar"],
};
const controls = /[\u0000-\u001f\u007f]/;

/** Hücrenin metni; sayı hücresindeki SKU veya barkod sağlayıcının yazdığı tam sayı metnidir. */
const cellText = (cell: XlsxCell | undefined) => (cell?.text ?? "").normalize("NFC").trim();

function quantityOf(cell: XlsxCell | undefined): {quantity: number | null; problem: string | null} {
  const text = cellText(cell);
  if (!text) return {quantity: null, problem: "Fiziki stok adedi boş."};
  if (cell!.kind === "boolean" || cell!.kind === "error") return {quantity: null, problem: "Fiziki stok adedi sayı olmalı."};
  // Sayı hücresi Excel'in ondalık noktasıyla yazılır (30 veya 30.0); metin hücresinde yalnız rakam kabul edilir
  // ("1.000" binlik ayracı mı ondalık mı belirsizdir).
  const integer = cell!.kind === "number" ? /^-?\d+(?:\.0+)?$/ : /^-?\d+$/;
  if (!integer.test(text)) {
    return {quantity: null, problem: /^-\d/.test(text) ? "Fiziki stok adedi negatif olamaz." : "Fiziki stok adedi tam sayı olmalı (ör. 30)."};
  }
  const n = Number(text.replace(/\.0+$/, ""));
  if (n < 0) return {quantity: null, problem: "Fiziki stok adedi negatif olamaz."};
  if (!Number.isSafeInteger(n) || n > maxDirectStock) return {quantity: null, problem: "Fiziki stok adedi çok büyük."};
  return {quantity: n, problem: null};
}

/** Çalışma sayfası satırlarından stok satırları. Başlık ilk dolu satırdır; SKU ve Fiziki stok adedi sütunları zorunludur. */
export function stockLines(rows: XlsxRow[]): SheetRead {
  const [head, ...data] = rows;
  if (!head) return {error: "Dosyada satır yok. Şablonu indirip doldurun."};
  const columns = new Map<keyof typeof headerNames, number>();
  for (const [index, cell] of head.cells) {
    const key = (Object.keys(headerNames) as (keyof typeof headerNames)[]).find(k => headerNames[k].includes(fold(cell.text)));
    if (key && !columns.has(key)) columns.set(key, index);
  }
  if (!columns.has("sku") || !columns.has("quantity")) {
    return {error: `İlk satırda "SKU" ve "Fiziki stok adedi" başlıkları bulunamadı (${head.row}. satır). Şablondaki başlıkları kullanın.`};
  }
  if (data.length > maxImportRows) return {error: `Dosyada ${maxImportRows.toLocaleString("tr-TR")} satırdan fazla ürün var. Dosyayı bölerek yükleyin.`};
  const lines: SheetLine[] = [];
  for (const r of data) {
    const at = (key: keyof typeof headerNames) => columns.has(key) ? r.cells.get(columns.get(key)!) : undefined;
    const used = (["sku", "name", "barcode", "quantity"] as const).map(at);
    if (used.every(c => !cellText(c) && !c?.formula)) continue;
    const problems: string[] = [];
    const formulas = (["sku", "name", "barcode", "quantity"] as const).filter((k, i) => used[i]?.formula).map(k => columnName(columns.get(k)!));
    if (formulas.length) problems.push(`Formül kullanılamaz (${formulas.join(", ")} sütunu); hücreye değeri yazın.`);
    const sku = cellText(at("sku")), name = cellText(at("name")), barcode = cellText(at("barcode"));
    if (!sku) problems.push("SKU boş.");
    else if (sku.length > 150 || controls.test(sku)) problems.push("SKU en çok 150 karakter olmalı ve denetim karakteri içermemeli.");
    if (name.length > 180 || controls.test(name)) problems.push("Ürün adı en çok 180 karakter olmalı.");
    if (barcode.length > 100 || controls.test(barcode)) problems.push("Barkod en çok 100 karakter olmalı.");
    if (at("barcode")?.kind === "number" && /[.,e]/i.test(barcode)) problems.push("Barkod tam sayı veya metin olmalı; hücreyi metin biçimine çevirin.");
    const {quantity, problem} = quantityOf(at("quantity"));
    if (problem && !formulas.length) problems.push(problem);
    lines.push({row: r.row, sku, name, barcode, quantity: formulas.length ? null : quantity, problems});
  }
  if (!lines.length) return {error: "Dosyada ürün satırı yok. Şablondaki başlıkların altına SKU ve adet yazın."};
  // Aynı SKU birden çok satırda: hangisinin geçerli olduğu bilinmez, hiçbiri işlenmez.
  const bySku = new Map<string, number[]>();
  for (const l of lines) if (l.sku) bySku.set(l.sku, [...bySku.get(l.sku) ?? [], l.row]);
  for (const l of lines) {
    const rows = bySku.get(l.sku);
    if (rows && rows.length > 1) l.problems.push(`SKU dosyada birden çok satırda (${rows.join(", ")}. satır).`);
  }
  return {lines};
}

/** Dosyayı okur. Bozuk, şifreli, çok büyük veya .xlsx olmayan dosyada açıklayıcı hata. */
export async function readStockFile(data: Uint8Array): Promise<SheetRead> {
  if (data.length > maxImportBytes) return {error: "Dosya 2 MB sınırını aşıyor. Yalnız SKU ve adet sütunlarını bırakıp yeniden deneyin."};
  if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) {
    return {error: "Dosya Excel (.xlsx) biçiminde değil veya bozuk. Eski .xls ve .csv dosyalarını Excel'de .xlsx olarak kaydedin."};
  }
  try { return stockLines(await readXlsx(data, maxImportRows + 1)); }
  catch (e) { return {error: e instanceof XlsxError ? e.message : "Dosya okunamadı. Excel'de .xlsx olarak yeniden kaydedip deneyin."}; }
}

export type PreviewKind = "create" | "count" | "unchanged" | "error";
/**
 * Önizleme satırı. before: kartın güncel fiziki adedi (sayım yoksa null); after: dosyadaki adet. count/unchanged satırları
 * önizleme anındaki kart revizyonu ve bakiyesini taşır; onaydan önce kart değiştiyse sunucu satırı çakışma diye reddeder.
 */
export type PreviewRow = {row: number; sku: string; name: string; barcode: string; kind: PreviewKind; before: number | null; after: number | null;
  problems: string[]; card?: {id: string; revision: string; balance: number}};

/** Dosya satırlarını önizleme anındaki fiziki kartlarla karşılaştırır. */
export function previewImport(lines: SheetLine[], cards: Pick<DirectProduct, "id" | "sku" | "name" | "barcode" | "revision" | "quantity" | "shortage" | "countedAt" | "stock">[]): PreviewRow[] {
  const bySku = new Map(cards.map(c => [c.sku, c]));
  const byFold = new Map<string, typeof cards[number]>();
  for (const c of cards) byFold.set(c.sku.toLocaleLowerCase("tr-TR"), c);
  const byBarcode = new Map<string, typeof cards[number]>();
  for (const c of cards) if (c.barcode) byBarcode.set(c.barcode, c);
  const newBarcodes = new Map<string, number[]>();
  for (const l of lines) if (l.barcode && !bySku.has(l.sku)) newBarcodes.set(l.barcode, [...newBarcodes.get(l.barcode) ?? [], l.row]);
  return lines.map(l => {
    const problems = [...l.problems], card = l.sku ? bySku.get(l.sku) : undefined;
    const base = {row: l.row, sku: l.sku, name: card?.name ?? l.name, barcode: card?.barcode || l.barcode, after: l.quantity};
    if (card) {
      if (l.barcode && card.barcode && l.barcode !== card.barcode) problems.push(`Barkod karttaki barkodla (${card.barcode}) uyuşmuyor; eşleşme belirsiz.`);
      const other = l.barcode ? byBarcode.get(l.barcode) : undefined;
      if (other && other.id !== card.id) problems.push(`Barkod başka bir kartta (SKU ${other.sku}); eşleşme belirsiz.`);
      const balance = card.quantity - card.shortage, before = card.countedAt === null ? null : balance;
      const kind: PreviewKind = problems.length ? "error" : before === l.quantity ? "unchanged" : "count";
      // #112: sayım stok bakiyesi revizyonuyla koşullanır (kart revizyonu fiyat/tedarik yazmalarındandır).
      return {...base, kind, before, problems, card: {id: card.id, revision: card.stock?.revision || card.revision, balance}};
    }
    const near = l.sku ? byFold.get(l.sku.toLocaleLowerCase("tr-TR")) : undefined;
    if (near) problems.push(`SKU büyük/küçük harf farkıyla mevcut kartla (${near.sku}) çakışıyor; eşleşme belirsiz.`);
    if (l.sku && !l.name) problems.push("Yeni kart için ürün adı gerekli.");
    const owner = l.barcode ? byBarcode.get(l.barcode) : undefined;
    if (owner) problems.push(`Barkod mevcut bir kartta (SKU ${owner.sku}); SKU'yu kontrol edin.`);
    const twins = l.barcode ? newBarcodes.get(l.barcode) ?? [] : [];
    if (twins.length > 1) problems.push(`Aynı barkod birden çok yeni satırda (${twins.join(", ")}. satır).`);
    return {...base, kind: problems.length ? "error" : "create", before: null, problems};
  });
}

export const previewCounts = (rows: PreviewRow[]) => ({
  create: rows.filter(r => r.kind === "create").length, count: rows.filter(r => r.kind === "count").length,
  unchanged: rows.filter(r => r.kind === "unchanged").length, error: rows.filter(r => r.kind === "error").length,
});

/**
 * Onaylanan planın satırı. count: `next` bu yazmanın kart revizyonudur; yeniden denemede kart bu revizyondaysa sayım önceki
 * denemede yazılmıştır ve tekrarlanmaz. create: `id` yeni kartın kimliğidir; aynı kimlikle tekrar gelen satır ikinci kart açmaz.
 */
export type ImportRow =
  | {row: number; kind: "count"; id: string; sku: string; revision: string; balance: number; quantity: number; next: string}
  | {row: number; kind: "create"; id: string; sku: string; name: string; barcode: string; quantity: number};
export type ImportStatus = "counted" | "created" | "conflict" | "error";
/** repeated: satır önceki bir denemede yazılmıştı (bu istekte değişiklik yapılmadı). */
export type ImportResult = {row: number; sku: string; status: ImportStatus; repeated?: boolean; message?: string};

/** Onaylanan satırlardan gönderilecek plan; kimlikler ve revizyonlar burada bir kez üretilir ve yeniden denemede aynı kalır. */
export function importPlan(rows: PreviewRow[], id: () => string = () => crypto.randomUUID()): ImportRow[] {
  return rows.flatMap((r): ImportRow[] => {
    if (r.kind === "count" && r.card && r.after !== null) return [{row: r.row, kind: "count", id: r.card.id, sku: r.sku, revision: r.card.revision,
      balance: r.card.balance, quantity: r.after, next: id()}];
    if (r.kind === "create" && r.after !== null) return [{row: r.row, kind: "create", id: id(), sku: r.sku, name: r.name, barcode: r.barcode, quantity: r.after}];
    return [];
  });
}

export function chunks<T>(items: T[], size = importChunk): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const importMessages = {
  conflict: "Önizlemeden sonra kartın stoku veya kaydı değişti; işlenmedi. Yeni önizleme yapın.",
  missing: "Kart bulunamadı veya SKU değişti; işlenmedi.",
  skuTaken: "Bu SKU önizlemeden sonra başka bir kartta açıldı; işlenmedi.",
  limit: "Adet stok sınırını aşıyor; işlenmedi.",
  barcodeTaken: (sku: string) => `Barkod önizlemeden sonra başka bir kartta (SKU ${sku}) kullanılmaya başlandı; yeni kart açılmadı.`,
} as const;
