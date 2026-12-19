import { countText, salesNames, recordKey, stockGroups, stockPending, storeKey, type SalesChannel, type Connected, type Product, type StockGroup } from "./model";
import { stockUnit } from "./direct-sale";

// Birleşik envanter süzgeçleri mağaza ilan adedine bakar (#84): fiziki stok durumlarıyla ("Tükendi", Stok yeterliliği)
// karışmasın diye adlarında "ilan" geçer. Hücre etiketleri mağaza sütununda kaldığı için kısa adlarını korur.
export const stockFilterLabels = {
  all: "Tüm ürünler",
  low: "İlan stoğu düşük",
  out: "İlanı tükenen",
  diff: "Stok farkı",
  unknown: "Stok belirtilmedi",
};
export type StockFilter = keyof typeof stockFilterLabels;
type StockState = "low" | "out" | "unknown" | "available";

export const stockStateLabels: Record<StockState, string> = {
  low: "Düşük stok",
  out: "Tükenen",
  unknown: stockFilterLabels.unknown,
  available: "Stokta",
};

export function stockState(quantity: number | null): StockState {
  if (quantity === null) return "unknown";
  if (quantity <= 0) return "out";
  return quantity <= 5 ? "low" : "available";
}

export type InventoryStore = {key: string; channel: SalesChannel; account?: string; products: Product[]; connection?: Connected};
export type InventoryRow = Pick<StockGroup, "key" | "name" | "sku" | "entries" | "diff" | "ambiguous">;
type StockTotal = {quantity: number; known: number; unknown: number};

/** #127: doğrulanmayı bekleyen fiziki adet bilinmiyor sayılır (toplamda "bilinmiyor", filtrede sayısız). */
const stockQuantity = (product: Product) => stockPending(product) ? null : product.quantity;

export function inventoryQuantity(product: Product) {
  return product.reportedQuantity === undefined ? product.quantity : product.reportedQuantity;
}

export function inventoryStores(connections: Connected[], example: Product[], direct: Product[] = []): InventoryStore[] {
  const connected:InventoryStore[]=connections.map(connection => ({
      key:storeKey(connection.channel,connection.label),
      channel:connection.channel,
      account:connection.label,
      products:connection.products,
      connection,
  }));
  const stores = new Map<string, InventoryStore>();
  for (const product of connections.length||direct.length?direct:example) {
    const {channel,account} = product;
    const key = storeKey(channel,account);
    const store = stores.get(key) ?? {key,channel,account,products:[]};
    store.products.push(product);
    stores.set(key,store);
  }
  return [...connected,...stores.values()];
}

export function inventoryRows(stores: InventoryStore[], selected?: InventoryStore): InventoryRow[] {
  if (!selected) {
    return stockGroups(stores.flatMap(store => store.products)).map(row => {
      const physical = row.entries.find(product => product.channel === "manual");
      return physical ? {...row, name:physical.name} : row;
    }).sort((a,b) => a.name.localeCompare(b.name,"tr") || a.sku.localeCompare(b.sku,"tr"));
  }
  return stockGroups(selected.products)
    .flatMap(group => group.entries.map(product => ({
      key:recordKey(product), name:product.name, sku:product.sku, entries:[product],
      diff:false, ambiguous:group.ambiguous,
    })))
    .sort((a,b) => a.name.localeCompare(b.name,"tr"));
}

export function inventoryPivot(rows: InventoryRow[], query: string, filter: StockFilter, quantityOf = stockQuantity) {
  const term = query.trim();
  const nameTerm = term.toLocaleLowerCase("tr");
  const codeTerm = term.toLowerCase();
  const found = term ? rows.filter(row => row.entries.some(product =>
    product.name.toLocaleLowerCase("tr").includes(nameTerm) ||
    product.sku.toLowerCase().includes(codeTerm) ||
    product.barcode?.toLowerCase().includes(codeTerm)
  )) : rows;
  const counts: Record<StockFilter, number> = {all:found.length, low:0, out:0, diff:0, unknown:0};
  const filtered: InventoryRow[] = [];
  for (const row of found) {
    const states = new Set(row.entries.map(product => stockState(quantityOf(product))));
    if (row.diff) counts.diff++;
    for (const state of states) {
      if (state !== "available") counts[state]++;
    }
    if (filter === "all" || (filter === "diff" ? row.diff : states.has(filter))) filtered.push(row);
  }
  return {rows:filtered,counts};
}

/** Ürünler ve stok “Stok farkı” filtresinin (tüm envanter, arama yok) sayısı; Genel Bakış aynı hesabı kullanır (#46). */
export const stockDiffCount = (connections: Connected[], example: Product[], direct: Product[] = []) =>
  inventoryPivot(inventoryRows(inventoryStores(connections, example, direct)), "", "diff").counts.diff;

export function inventoryTotals(rows: InventoryRow[], quantityOf = stockQuantity) {
  const totals = new Map<string, StockTotal>();
  for (const row of rows) {
    for (const product of row.entries) {
      const key = storeKey(product.channel, product.account);
      const total = totals.get(key) ?? {quantity:0, known:0, unknown:0};
      const quantity = quantityOf(product);
      if (quantity === null) {
        total.unknown++;
      } else {
        total.quantity += quantity;
        total.known++;
      }
      totals.set(key, total);
    }
  }
  return totals;
}

/**
 * Kaydın satış birimi (#125, inceleme 7745266691): fiziki kartın kendi birimi (PAK) ya da stok eşitlemesinde o karta gerçekten
 * bağlanmış (`physicalLinked === true`, `linkedPhysical`) ilan için kartın birimi. Eşleşmemiş veya bağlantısı bilinmeyen ilanın
 * birimi SKU metninden türetilmez: "adet". `physical` görünümden bağımsız tüm fiziki kartlardır; böylece Tüm envanter ile tek
 * mağaza görünümü aynı ilanı aynı birimle gösterir. Hücre, detay ve dip toplam bu kuralı kullanır. Paket içeriği miktara katılmaz.
 */
export function entryUnit(product: Product, physical: Product[]): string {
  if (product.channel === "manual") return stockUnit(product);
  const card = linkedPhysical(product, physical);
  return card ? stockUnit(card) : "adet";
}

/** Sütun toplamı birim birim (#125): her kayıt `entryUnit` ile; farklı birimler (PAK ve adet) tek sayıda toplanmaz. */
export function inventoryUnitTotals(rows: InventoryRow[], physical: Product[], quantityOf = stockQuantity) {
  const totals = new Map<string, Map<string, number>>();
  for (const row of rows) {
    for (const product of row.entries) {
      const quantity = quantityOf(product);
      // #127: doğrulanmayı bekleyen fiziki kartın (eski defter) adedi toplama girmez.
      if (quantity === null || stockPending(product)) continue;
      const unit = entryUnit(product, physical);
      const key = storeKey(product.channel, product.account), units = totals.get(key) ?? new Map<string, number>();
      units.set(unit, (units.get(unit) ?? 0) + quantity);
      totals.set(key, units);
    }
  }
  return totals;
}

/** "12 adet · 30 PAK": önce adet, sonra birim kodları alfabetik. Boşsa "0 adet". */
export const unitTotalText = (units: Map<string, number> | undefined) => units?.size
  ? [...units].sort(([a], [b]) => a === "adet" ? -1 : b === "adet" ? 1 : a.localeCompare(b)).map(([unit, n]) => countText(n) + " " + unit).join(" · ")
  : "0 adet";

export function inventoryCsvRows(rows: InventoryRow[], quantityOf = stockQuantity) {
  return [["Ürün kodu","Ürün","Barkod","Kanal","Mağaza","Stok","Satış fiyatı","Para birimi","Stok durumu"],
    ...rows.flatMap(row => row.entries.map(product => {
      const quantity = quantityOf(product);
      return [product.sku,product.name,product.barcode ?? "",salesNames[product.channel],product.account ?? "",
        quantity,product.price,product.currency,stockStateLabels[stockState(quantity)]];
    }))];
}

// ── Fiziki envanter değeri (#26) ──────────────────────────────────────────────────────────────
// #112: kaynak stok defterindeki kesin toplam değerdir (`DirectProduct.stock.value`); ortalama (`unitCost`) yalnız gösterimdir.
// Defter alanı olmayan eski/örnek kayıtta birim maliyet × güncel fiziki adet kullanılır. Mağaza satış
// fiyatı ve demo fiyatı maliyet sayılmaz. Çarpım ve toplam BigInt ile kuruş hassasiyetinde tutulur.
export const physicalCurrency = "TRY";
export type PhysicalValue =
  | {status: "valued"; id: string; quantity: number; unitCost: number; value: bigint}
  | {status: "missing-cost" | "uncounted"; id: string; quantity: number; unitCost: number | null; value: null}
  | {status: "no-physical"; id: null; quantity: null; unitCost: null; value: null};
export const physicalStatusLabels = {"missing-cost": "Maliyet girilmedi", uncounted: "Sayım bekliyor", "no-physical": "Fiziki kayıt yok"} as const;

type PhysicalFields = {unitCost?: unknown; countedAt?: unknown; revision?: unknown; stock?: {value?: unknown; costState?: unknown}};
/** #112: stok defterindeki kesin toplam değer (kanonik kuruş metni); yoksa null. */
const exactValue = (p: PhysicalFields) => typeof p.stock?.value === "string" && /^(0|[1-9]\d*)$/.test(p.stock.value) && p.stock.costState === "known"
  ? BigInt(p.stock.value) : null;
/** Fiziki kayıt: `readDirectPanel`'den gelen ve sayım/maliyet alanlarını taşıyan "manual" ürün (demo kaydı sayılmaz). */
const physicalOf = (entries: Product[]) =>
  entries.find((p): p is Product & PhysicalFields => p.channel === "manual" && typeof (p as PhysicalFields).revision === "string");

export function physicalValue(entries: Product[]): PhysicalValue {
  const p = physicalOf(entries);
  if (!p) return {status: "no-physical", id: null, quantity: null, unitCost: null, value: null};
  const id = recordKey(p), quantity = Math.max(0, p.quantity ?? 0);
  const unitCost = typeof p.unitCost === "number" && Number.isSafeInteger(p.unitCost) && p.unitCost >= 0 ? p.unitCost : null;
  if (typeof p.countedAt !== "number" || p.quantity === null) return {status: "uncounted", id, quantity, unitCost, value: null};
  // #112: defter durumu biliniyorsa değer kesin toplamdır (adet × görünen ortalama değil); bilinmiyorsa maliyet bekler.
  if (p.stock && typeof p.stock === "object") {
    const exact = exactValue(p);
    if (exact === null || unitCost === null) return {status: "missing-cost", id, quantity, unitCost, value: null};
    return {status: "valued", id, quantity, unitCost, value: exact};
  }
  if (unitCost === null) return {status: "missing-cost", id, quantity, unitCost, value: null};
  return {status: "valued", id, quantity, unitCost, value: BigInt(quantity) * BigInt(unitCost)};
}

/**
 * "Fiziki kayıt yok" yalnızca kesin bilgiyle gösterilir: satırda fiziki kayıt yoktur ve satırdaki her mağaza ilanı
 * stok eşitlemesinde fiziki SKU'ya bağlanamamıştır (`physicalLinked === false`). Mağaza görünümünde satır yalnızca
 * ilanı taşır; fiziki stoğa bağlı ilan (`true`) veya bağlantısı bilinmeyen ilan (demo) için uyarı verilmez.
 */
export function physicalUnlinked(entries: Product[]): boolean {
  if (physicalValue(entries).status !== "no-physical") return false;
  const listings = entries.filter(p => p.channel !== "manual");
  return listings.length > 0 && listings.every(p => p.physicalLinked === false);
}

/** ES2017 hedefinde BigInt sabiti (0n) yazılamaz; değerler BigInt(...) ile üretilir. */
const zeroMinor = BigInt(0), minorPerUnit = BigInt(100);

export type PhysicalTotal = {value: bigint; valued: number; missingSkus: number; missingUnits: number; uncounted: number; unlinked: number; complete: boolean};
/** Filtreye uyan bütün satırlar (tüm sayfalar) üzerinden; aynı fiziki kayıt bir kez sayılır. */
export function physicalTotals(rows: InventoryRow[]): PhysicalTotal {
  const seen = new Set<string>();
  const total: PhysicalTotal = {value: zeroMinor, valued: 0, missingSkus: 0, missingUnits: 0, uncounted: 0, unlinked: 0, complete: true};
  for (const row of rows) {
    const v = physicalValue(row.entries);
    if (v.status === "no-physical") { total.unlinked++; continue; }
    if (seen.has(v.id)) continue;
    seen.add(v.id);
    if (v.status === "valued") { total.value += v.value; total.valued++; }
    else if (v.status === "uncounted") total.uncounted++;
    else if (v.quantity > 0) { total.missingSkus++; total.missingUnits += v.quantity; }
  }
  total.complete = total.missingSkus === 0 && total.uncounted === 0;
  return total;
}

// ── Stok elden çıkarma senaryosu (#42) ───────────────────────────────────────────────────────────
// Fiziki stokun tamamı bugün maliyetinin belirli bir yüzde altında satılırsa: tahsilat ve zarar. Matrah, `physicalTotals`
// sonucudur (filtreye uyan bütün satırlar, her fiziki kayıt bir kez, KDV hariç TRY alış maliyeti). Salt okunur; KDV,
// komisyon, kargo ve diğer satış giderleri hariçtir.
const bpScale = BigInt(10_000), halfBp = BigInt(5_000);
export type DiscountRate = {bp: number | null; error: string | null};
/**
 * "Maliyetten zarar oranı (%)" girişi → tam sayı baz puan (%12,50 = 1250). Virgül ve nokta eşdeğerdir; 0–100 arası,
 * en fazla iki ondalık. Boş giriş hata değildir (bp null, error null).
 */
export function parseDiscountRate(input: string): DiscountRate {
  const text = input.trim();
  if (!text) return {bp: null, error: null};
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(text);
  if (!m) return {bp: null, error: /^-/.test(text) ? "Oran negatif olamaz; 0 ile 100 arasında girin." : /[.,]\d{3,}$/.test(text)
    ? "En fazla iki ondalık girin (ör. 12,50)." : "Yalnızca sayı girin; 0 ile 100 arasında, en fazla iki ondalık (ör. 12,50)."};
  const bp = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  if (bp > 10_000) return {bp: null, error: "Oran 100'ü aşamaz; 0 ile 100 arasında girin."};
  return {bp, error: null};
}
export type Liquidation = {proceeds: bigint | null; loss: bigint | null; partial: boolean};
/**
 * Tahmini tahsilat = fiziki değer × (10000 − bp) ÷ 10000; toplam üzerinden bir kez en yakın kuruşa yuvarlanır (yarım
 * kuruş yukarı). Tahmini zarar = fiziki değer − yuvarlanmış tahsilat. Oran yoksa veya değerlenebilen fiziki kayıt yoksa
 * iki tutar da null. Maliyeti eksik pozitif stok veya sayım bekleyen kayıt varsa sonuç bilinen değerler üzerinden kısmidir.
 */
export function liquidation(total: PhysicalTotal, bp: number | null): Liquidation {
  const partial = !total.complete;
  if (bp === null || !Number.isInteger(bp) || bp < 0 || bp > 10_000 || total.valued === 0) return {proceeds: null, loss: null, partial};
  const proceeds = (total.value * (bpScale - BigInt(bp)) + halfBp) / bpScale;
  return {proceeds, loss: total.value - proceeds, partial};
}

/** Kuruş (BigInt) → "₺6.000,00"; büyük tutarlarda kayıpsız. */
export function minorText(minor: bigint, currency = physicalCurrency) {
  const negative = minor < zeroMinor, abs = negative ? -minor : minor;
  const whole = new Intl.NumberFormat("tr-TR", {style: "currency", currency, maximumFractionDigits: 0, minimumFractionDigits: 0}).format(abs / minorPerUnit);
  const fraction = "," + String(abs % minorPerUnit).padStart(2, "0");
  // Para simgesi başta: "₺6.000" → "₺6.000,00".
  return (negative ? "−" : "") + whole.replace(/(\d)(?!.*\d)/, "$1" + fraction);
}

/**
 * Seçili ürünün kesin bağlı fiziki kaydı (#27): fiziki kartın kendisi ya da stok eşitlemesinde fiziki SKU'ya bağlanmış
 * (`physicalLinked === true`) ilanın aynı SKU'lu tek fiziki kaydı (sunucu `physical_stock.sku = catalog.sku` ile bağlar).
 * Bağlantı bilinmiyor, SKU yok veya birden çok aday varsa null; maliyet tahmin edilmez.
 */
export function linkedPhysical(product: Product, physical: Product[]): (Product & {unitCost?: number | null}) | null {
  const own = physical.filter(p => p.channel === "manual" && typeof (p as {revision?: unknown}).revision === "string");
  if (product.channel === "manual") return own.find(p => recordKey(p) === recordKey(product)) ?? null;
  if (product.physicalLinked !== true || !product.sku) return null;
  const matches = own.filter(p => p.sku === product.sku);
  return matches.length === 1 ? matches[0] : null;
}
