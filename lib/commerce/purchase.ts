/**
 * Satın alma (#114): fatura taslağı, kontrol kuralları, önizleme ve arama normalizasyonu. Sunucu (`purchase-store.ts`),
 * PDF okuma (`purchase-reader.ts`) ve statik demo (`demo/demo-backend.ts`) aynı kuralları kullanır. Ağ veya veritabanı kodu
 * içermez.
 *
 * Tutarlar KDV hariç TRY kuruş, kanonik metin (#112 `stockMoney`). Birim alış = satır toplam matrahı ÷ adet (yalnız gösterim);
 * stok defterine satırın tam toplam tutarı gider.
 */
import { averageCost, emptyPool, moneyText, parseMoney, type CostState, type Pool } from "./stock-ledger";
import { applyReceipt } from "./stock-ledger";

import type { DueBasis, InvoicePayment } from "./payables";

export const purchaseSources = ["online", "offline"] as const;
export type PurchaseSource = typeof purchaseSources[number];
export const purchasePlatforms = ["trendyol", "hepsiburada", "n11", "shopify", "other"] as const;
export type PurchasePlatform = typeof purchasePlatforms[number];
export const platformNames: Record<PurchasePlatform, string> = {
  trendyol: "Trendyol", hepsiburada: "Hepsiburada", n11: "n11", shopify: "Shopify mağazası", other: "Diğer",
};
export const sourceNames: Record<PurchaseSource, string> = {online: "İnternet / pazaryeri", offline: "Dışarıdan alım"};
export const maxPurchaseLines = 200;
export const searchPage = 20;

/** Başlık işaretleri: okuma veya kurallardan gelen, kullanıcı doğrulayınca kalkan "Kontrol gerekli" alanları. */
export const headerFlags = ["supplier", "invoiceNo", "invoiceDate", "currency", "stockTotal"] as const;
export type HeaderFlag = typeof headerFlags[number];
/** Satır işaretleri. `unit`: koli/paket/adet farkı (adet dönüşümü kullanıcı doğrulaması olmadan yapılmaz). */
export const lineFlags = ["name", "units", "total", "unit", "match", "vat"] as const;
export type LineFlag = typeof lineFlags[number];
export const flagNames: Record<HeaderFlag | LineFlag, string> = {
  supplier: "Satıcı kontrol gerekli", invoiceNo: "Fatura no kontrol gerekli", invoiceDate: "Fatura tarihi kontrol gerekli",
  currency: "Para birimi kontrol gerekli", stockTotal: "Stok matrahı kontrol gerekli",
  name: "Ürün adı okunamadı", units: "Adet kontrol gerekli", total: "Tutar kontrol gerekli",
  unit: "Koli/paket – adet farkı: gelen adet doğrulanmalı", match: "Ürün eşleşmesi belirsiz", vat: "KDV/matrah ayrımı kontrol gerekli",
};

export type NewProduct = {id: string; name: string; sku: string; barcode: string; variant: string};
export type LineMatch = {product: string} | {new: NewProduct} | null;
export type PurchaseLineInput = {
  id: string; docName: string; docCode: string; docUnit: string; units: number | null; total: string | null;
  match: LineMatch; link: string | null; review: LineFlag[];
};
export type PurchaseDraftInput = {
  id: string; revision: string | null; source: PurchaseSource; platform: PurchasePlatform | null; supplierId: string | null;
  invoiceNo: string; invoiceDate: string | null; purchaseDate: string | null; deliveredDate: string | null; currency: string;
  stockTotal: string | null; waybillNo: string | null; waybillDate: string | null; review: HeaderFlag[];
  lines: PurchaseLineInput[];
  /** Cari (#137): KDV dahil ödenecek toplam (kuruş metni) ve vade (`resolveDue`). Eski istemcide yoksa "girilmedi". */
  payableTotal?: string | null; dueBasis?: DueBasis | null; dueDays?: number | null; dueDate?: string | null;
  /** Faturayla birlikte ödeme (#148); boşsa yalnız fatura işlenir. */
  payment?: InvoicePayment | null;
};
export type PurchaseDoc = {name: string; size: number} | null;
/** Satır görünümü: eşlenen kartın güncel adı/SKU'su ve (onaydan sonra) stok hareketi. */
export type PurchaseLine = PurchaseLineInput & {
  product: {id: string; name: string; sku: string; barcode: string; variant: string} | null; movementId: string | null;
};
export type PurchaseStatus = "draft" | "posted";
export type Purchase = Omit<PurchaseDraftInput, "lines" | "revision"> & {
  revision: string; status: PurchaseStatus; supplierName: string | null; file: PurchaseDoc; waybill: PurchaseDoc;
  createdAt: number; updatedAt: number; postedAt: number | null; lines: PurchaseLine[];
  /** Son okuma: belge özeti aynıysa geçerli (`stale` false); belge değiştiyse yeniden okunmalı. */
  read: {at: number; stale: boolean} | null;
};
export type PurchaseSummary = {
  id: string; status: PurchaseStatus; source: PurchaseSource; platform: PurchasePlatform | null; supplierName: string | null;
  invoiceNo: string; invoiceDate: string | null; purchaseDate: string | null; total: string | null; lines: number; hasFile: boolean;
  updatedAt: number; postedAt: number | null;
};
/** `dueDays` (#137): cari karttaki varsayılan vade günü; yeni faturaya önerilir. */
export type Supplier = {id: string; name: string; taxNo: string | null; dueDays?: number | null};
/**
 * Arama sonucu. `units`: kartın defterdeki bakiyesi (kartın satış biriminde). `unit`/`content` (#119 inceleme): ürün yapısında
 * sınıflandırılmışsa satış birimi ve paket içeriği (ADT, paketsizse 0); sınıflandırılmamış kartta null/0 (birim "adet").
 */
export type SearchItem = {id: string; name: string; sku: string; barcode: string; variant: string; units: number; exact: boolean; unit?: string | null; content?: number;
  /** #127: "pending" kartın defter adedi doğrulanmayı bekliyor (`units` adet olarak gösterilmez); "opening" açılış formülüyle güncel adet. */
  ledger?: "opening" | "pending"};
/** "30 PAK · 5 ADT/PAK", "12 ADT", sınıflandırılmamış kartta "30 adet". */
export function stockText(item: Pick<SearchItem, "units" | "unit" | "content" | "ledger">, count: (n: number) => string): string {
  // #127: bekleyen kartta adet yazılmaz; paket birimi ve içeriği korunur.
  if (item.ledger === "pending") return "Stok doğrulanmayı bekliyor" + (item.unit ? " · " + item.unit + (item.content ? " · " + item.content + " ADT/" + item.unit : "") : "");
  if (!item.unit) return count(item.units) + " adet";
  return count(item.units) + " " + item.unit + (item.content ? " · " + item.content + " ADT/" + item.unit : "");
}
export type HistoryRow = {
  invoiceId: string; lineId: string; postedAt: number; invoiceDate: string | null; purchaseDate: string | null; deliveredDate: string | null;
  supplierName: string | null; platform: PurchasePlatform | null; source: PurchaseSource; invoiceNo: string; docName: string;
  productId: string; productName: string; sku: string; units: number; total: string; movementId: string | null; hasFile: boolean;
  hasWaybill: boolean;
};

/** Nesnenin kopyasından verilen alanları çıkarır. */
export function omit<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const copy = {...value};
  for (const k of keys) delete copy[k];
  return copy;
}

// ── Normalizasyon ──────────────────────────────────────────────────────────────────────────────────────────────
/** Arama anahtarı: Türkçe harfler ASCII karşılığına katlanır, küçük harf, boşluklar tekleşir (SQL `foldSql` ile aynı). */
export const foldPairs: [string, string][] = [
  ["İ", "i"], ["I", "i"], ["ı", "i"], ["Ş", "s"], ["ş", "s"], ["Ğ", "g"], ["ğ", "g"], ["Ü", "u"], ["ü", "u"],
  ["Ö", "o"], ["ö", "o"], ["Ç", "c"], ["ç", "c"], ["Â", "a"], ["â", "a"], ["Î", "i"], ["î", "i"], ["Û", "u"], ["û", "u"],
];
export function fold(text: string): string {
  let out = text.normalize("NFC");
  for (const [from, to] of foldPairs) out = out.split(from).join(to);
  return out.toLowerCase().replace(/\s+/g, " ").trim();
}
/** Fatura numarası anahtarı: büyük harf, yalnız harf ve rakam (boşluk, tire, eğik çizgi atılır). */
export const invoiceKey = (no: string) => fold(no).replace(/[^a-z0-9]/g, "").toUpperCase();
/** Tedarikçi eşleşme anahtarı: faturadaki ürün kodu varsa kod, yoksa ad. */
export const docKey = (line: Pick<PurchaseLineInput, "docCode" | "docName">) =>
  line.docCode.trim() ? "code:" + fold(line.docCode).replace(/\s/g, "") : "name:" + fold(line.docName);
/** Paket birimi: koli, paket, kutu, düzine vb. Adet dönüşümü kullanıcı doğrulaması ister. */
export const packageUnit = (unit: string) => /\b(koli|paket|pk|kutu|kt|duzine|düzine|set|takim|takım|balya|cuval|çuval|palet|box|pack|case|dz)\b/i.test(fold(unit));

// ── Tutar ──────────────────────────────────────────────────────────────────────────────────────────────────────
export const lineTotal = (lines: Pick<PurchaseLineInput, "total">[]) => {
  let sum = BigInt(0);
  for (const l of lines) { const v = parseMoney(l.total); if (v === null) return null; sum += v; }
  return sum;
};
/** Birim alış (yalnız gösterim): toplam ÷ adet, kuruşa yuvarlanmış. */
export function unitCost(total: string | null, units: number | null): string | null {
  const t = parseMoney(total);
  if (t === null || !units || units <= 0) return null;
  const u = BigInt(units);
  return moneyText((t * BigInt(2) + u) / (u * BigInt(2)));
}

// ── Kontrol ────────────────────────────────────────────────────────────────────────────────────────────────────
export type Problem = {line: string | null; text: string};
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Stoğa dahil etmeyi engelleyen sorunlar. Boş liste → "Onayla ve stoğa dahil et" açılır. Bir şüpheli satırı atlayıp faturayı
 * işleme seçeneği yoktur: her satır eşlenmiş, adet/tutar dolu ve işaretsiz olmalı.
 */
export function purchaseProblems(p: Pick<PurchaseDraftInput, "supplierId" | "invoiceNo" | "invoiceDate" | "currency" | "stockTotal" | "review" | "lines">,
  options: {hasFile: boolean}): Problem[] {
  const out: Problem[] = [];
  const add = (text: string, line: string | null = null) => out.push({line, text});
  if (!p.supplierId) add("Satıcıyı seçin.");
  if (!invoiceKey(p.invoiceNo)) add("Fatura numarasını girin.");
  if (!p.invoiceDate || !datePattern.test(p.invoiceDate)) add("Fatura tarihini girin.");
  if (p.currency !== "TRY") add("Stok değerlemesi TRY ile çalışır. Dövizli faturada doğrulanmış KDV hariç TRY tutarlarını girin ve para birimini TRY yapın.");
  if (!options.hasFile) add("Fatura PDF'ini yükleyin.");
  for (const f of p.review) add(flagNames[f]);
  if (!p.lines.length) add("En az bir stok satırı girin.");
  for (const l of p.lines) {
    const label = (l.docName || "Adsız satır") + ": ";
    if (!l.docName.trim()) add(label + "Faturadaki ürün adını girin.", l.id);
    if (!l.units || l.units <= 0) add(label + "Gelen adedi girin.", l.id);
    if (parseMoney(l.total) === null) add(label + "Toplam matrahı (KDV hariç) girin.", l.id);
    if (!l.match) add(label + "Panel ürününü seçin veya yeni ürün açın.", l.id);
    for (const f of l.review) add(label + flagNames[f], l.id);
  }
  const sum = lineTotal(p.lines), doc = parseMoney(p.stockTotal);
  if (doc === null) add("Faturadaki stok ürünlerinin KDV hariç toplam matrahını girin.");
  else if (sum !== null && sum !== doc) add(`Satır toplamı (${money(sum)}) faturadaki stok matrahıyla (${money(doc)}) uyuşmuyor.`);
  return out;
}
const money = (v: bigint) => {
  const s = v.toString().padStart(3, "0");
  return s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + s.slice(-2) + " TL";
};

// ── Önizleme ───────────────────────────────────────────────────────────────────────────────────────────────────
export type PreviewSide = {units: number; value: string | null; costState: CostState; average: string | null};
export type PreviewItem = {
  productId: string; name: string; sku: string; isNew: boolean; lines: string[]; units: number; total: string;
  /** Mevcut kartta bakiye revizyonu (onay bununla koşullanır); yeni kartta null. */
  revision: string | null; before: PreviewSide | null; after: PreviewSide | null; linked: number;
  /** İşlenmiş fatura: `none` → bu üründe yalnız önceki elle girişe bağlı satırlar var, yeni stok etkisi yok. */
  effect?: "none";
};
const side = (pool: Pool): PreviewSide => {
  const a = averageCost(pool);
  return {units: Number(pool.units), value: pool.state === "known" && pool.value !== null ? moneyText(pool.value) : null, costState: pool.state,
    average: a === null ? null : moneyText(a)};
};
/**
 * Ürün başına stok etkisi: aynı ürünün birden çok satırı tek etkide toplanır. Önceki elle girişe bağlanan satır (`link`)
 * stok etkisi taşımaz. `balances`: mevcut kartların güncel defter durumu.
 */
export function purchasePreview(lines: PurchaseLine[], balances: Map<string, {units: number; value: string | null; costState: CostState; revision: string}>): PreviewItem[] {
  const items = new Map<string, PreviewItem & {pool: Pool}>();
  for (const l of lines) {
    if (!l.match || !l.units || l.units <= 0) continue;
    const total = parseMoney(l.total);
    if (total === null) continue;
    const isNew = "new" in l.match;
    const id = "new" in l.match ? l.match.new.id : l.match.product;
    let item = items.get(id);
    if (!item) {
      const b = isNew ? null : balances.get(id);
      if (!isNew && !b) continue;
      const pool: Pool = b ? {units: BigInt(b.units), value: parseMoney(b.value), state: b.costState} : {units: BigInt(0), value: BigInt(0), state: "known"};
      const name = "new" in l.match ? l.match.new.name : l.product?.name ?? "";
      const sku = "new" in l.match ? l.match.new.sku : l.product?.sku ?? "";
      item = {productId: id, name, sku, isNew, lines: [], units: 0, total: "0", revision: b?.revision ?? null, before: side(pool), after: side(pool), linked: 0, pool};
      items.set(id, item);
    }
    item.lines.push(l.id);
    item.units += l.units;
    item.total = moneyText(BigInt(item.total) + total);
    if (l.link) { item.linked += l.units; continue; }
    item.pool = applyReceipt(item.pool, BigInt(l.units), total);
    item.after = side(item.pool);
  }
  return [...items.values()].map(item => omit(item, "pool"));
}

/**
 * İşlenmiş faturanın stok etkisi (yayın bulgusu, #117): güncel bakiyeden yeniden önizlenmez; yalnız faturanın kendi yazdığı
 * stok hareketlerinden okunur. Bir faturanın hareketleri tek batch'te yazıldığından aynı kartta ardışıktır:
 * - sonra = faturanın o karttaki son hareketinin sonucu;
 * - önce = aynı karttaki bir önceki hareketin sonucu (`previous`): kesin onay anı bakiyesidir. Kartın ilk hareketiyse 0.
 *   Önceki hareket bulunamazsa önce gösterilmez (tahmin yok).
 * Önceki elle girişe bağlanan satırlar yeni stok etkisi taşımaz; üründe yalnız bağlı satır varsa `effect: "none"`.
 */
export type PostedMovement = {id: string; productId: string; seq: number; units: number; value: string | null; unitsAfter: number;
  valueAfter: string | null; stateAfter: CostState};
const sideAfter = (m: Pick<PostedMovement, "unitsAfter" | "valueAfter" | "stateAfter">): PreviewSide =>
  side({units: BigInt(m.unitsAfter), value: m.stateAfter === "known" ? parseMoney(m.valueAfter) : null, state: m.stateAfter});
/** `previous`: ürün → faturanın ilk hareketinden önceki hareket; `null` kartın ilk hareketi, `undefined` bulunamadı. */
export function postedPreview(lines: PurchaseLine[], own: PostedMovement[], previous: Map<string, PostedMovement | null>): PreviewItem[] {
  const written = new Set(lines.flatMap(l => !l.link && l.movementId ? [l.movementId] : []));
  const byId = new Map(own.filter(m => written.has(m.id)).map(m => [m.id, m]));
  const items = new Map<string, PreviewItem & {first: PostedMovement | null; last: PostedMovement | null}>();
  for (const l of lines) {
    if (!l.match || !l.units) continue;
    const id = "new" in l.match ? l.match.new.id : l.match.product;
    let item = items.get(id);
    if (!item) {
      item = {productId: id, name: l.product?.name ?? ("new" in l.match ? l.match.new.name : ""), sku: l.product?.sku ?? ("new" in l.match ? l.match.new.sku : ""),
        isNew: "new" in l.match, lines: [], units: 0, total: "0", revision: null, before: null, after: null, linked: 0, first: null, last: null};
      items.set(id, item);
    }
    item.lines.push(l.id);
    item.units += l.units;
    item.total = moneyText(BigInt(item.total) + (parseMoney(l.total) ?? BigInt(0)));
    if (l.link) { item.linked += l.units; continue; }
    const m = l.movementId ? byId.get(l.movementId) : undefined;
    if (!m) continue;
    if (!item.first || m.seq < item.first.seq) item.first = m;
    if (!item.last || m.seq > item.last.seq) item.last = m;
  }
  return [...items.values()].map(({first, last, ...item}) => {
    if (item.linked === item.units) return {...item, effect: "none" as const};
    if (!first || !last) return item;
    const prior = previous.get(item.productId);
    const before = prior === null ? side(emptyPool()) : prior && prior.seq === first.seq - 1 ? sideAfter(prior) : null;
    return {...item, before, after: sideAfter(last)};
  });
}

// ── Kontrol yanıtı ve okuma önerisi (sunucu, demo ve arayüz ortak tipleri) ─────────────────────────────────────
export type LinkCandidate = {id: string; productId: string; units: number; value: string | null; at: number; source: string};
export type PurchaseCheck = {
  purchase: Purchase; problems: Problem[]; items: PreviewItem[];
  /** Satır → aynı ürün/adet/tutardaki bağlanmamış elle giriş (bire bir eşleşme). */
  links: Record<string, LinkCandidate[]>;
  /** Aynı ürüne son 60 günde bağlanmamış elle giriş var: onay ikinci stok etkisi yaratır, bilinçli onay ister. */
  nearby: LinkCandidate[];
  /** Aynı satıcı + fatura no ile stoğa dahil edilmiş fatura. */
  duplicate: {id: string; postedAt: number} | null;
  /** Güncel PDF sürümünün okuması varsa taslakla karşılaştırma; farklar doğrulanmadıkça onay kapalı. */
  read?: ReadCompare;
};
export type ReadLine = {docName: string; docCode: string; docUnit: string; units: number | null; total: string | null; review: LineFlag[];
  match: LineMatch; candidates: SearchItem[];
  /** Önerilen eşleşmenin gerçek kartı (ad, SKU, barkod, varyant); faturadaki ad `docName` olarak ayrıca korunur. */
  product: {id: string; name: string; sku: string; barcode: string; variant: string} | null};
export type ReadReply = {
  supplierName: string | null; supplierTaxNo: string | null; supplierId: string | null; invoiceNo: string; invoiceDate: string | null;
  currency: string; stockTotal: string | null; review: HeaderFlag[]; lines: ReadLine[];
  skipped: {name: string; kind: string; netTotal: string | null}[]; warnings: string[];
  pages: {invoiceNo: number | null; lines: (number | null)[]}; cached: boolean;
};

// ── Taslak ↔ okunan PDF karşılaştırması (#114 inceleme 4903060975) ────────────────────────────────────────────
export type ReadDiffField = "lines" | "product" | "units" | "total" | "invoiceNo" | "invoiceDate" | "currency" | "stockTotal";
/** `line`: satır sırası (0'dan); başlık alanında null. `draft`/`read`: karşılaştırılan değerler (kuruş metni, adet, ürün kimliği). */
export type ReadDiff = {line: number | null; field: ReadDiffField; draft: string | null; read: string | null};
export type ReadSide = {invoiceNo: string; invoiceDate: string | null; currency: string; stockTotal: string | null;
  lines: {units: number | null; total: string | null; match: LineMatch}[]};
/**
 * PDF'den okunan değerle taslaktaki değer çelişiyorsa fark. Okunamayan (null) değer çelişki sayılmaz; okunan ürün önerisi
 * yoksa ürün karşılaştırılmaz. Satır sayısı farklıysa ortak satırlar yine karşılaştırılır.
 */
export function readDifferences(read: ReadSide, draft: ReadSide): ReadDiff[] {
  const out: ReadDiff[] = [];
  const head = (field: ReadDiffField, r: string | null, d: string | null, same = r === d) => { if (r !== null && r !== "" && !same) out.push({line: null, field, draft: d, read: r}); };
  head("invoiceNo", read.invoiceNo || null, draft.invoiceNo || null, invoiceKey(read.invoiceNo) === invoiceKey(draft.invoiceNo));
  head("invoiceDate", read.invoiceDate, draft.invoiceDate);
  head("currency", read.currency, draft.currency);
  head("stockTotal", read.stockTotal, draft.stockTotal);
  if (read.lines.length !== draft.lines.length) out.push({line: null, field: "lines", draft: String(draft.lines.length), read: String(read.lines.length)});
  const id = (m: LineMatch) => !m ? null : "product" in m ? m.product : "new:" + m.new.sku;
  read.lines.forEach((r, i) => {
    const d = draft.lines[i];
    if (!d) return;
    if (r.units !== null && r.units !== d.units) out.push({line: i, field: "units", draft: d.units === null ? null : String(d.units), read: String(r.units)});
    if (r.total !== null && r.total !== d.total) out.push({line: i, field: "total", draft: d.total, read: r.total});
    if (r.match && "product" in r.match && id(r.match) !== id(d.match)) out.push({line: i, field: "product", draft: id(d.match), read: r.match.product});
  });
  return out;
}
export const diffFieldNames: Record<ReadDiffField, string> = {lines: "Satır sayısı", product: "Ürün", units: "Adet", total: "Toplam matrah",
  invoiceNo: "Fatura no", invoiceDate: "Fatura tarihi", currency: "Para birimi", stockTotal: "Stok matrahı"};
/** Kontrol yanıtındaki karşılaştırma: farklar, parmak izi ve kullanıcının bu farkları doğrulayıp doğrulamadığı. */
export type ReadCompare = {diffs: ReadDiff[]; fingerprint: string; accepted: boolean;
  /** Okunan satırlar (ürün önerisi ve gerçek kart bilgisiyle): "PDF'deki değeri uygula" için. */
  lines: ReadLine[]} | null;

