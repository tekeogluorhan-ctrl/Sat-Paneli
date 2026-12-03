import { salesNames, recordKey, stockGroups, storeKey, type SalesChannel, type Connected, type Product, type StockGroup } from "./model";

export const stockFilterLabels = {
  all: "Tüm ürünler",
  low: "Düşük stok",
  out: "Tükenen",
  diff: "Stok farkı",
  unknown: "Stok belirtilmedi",
};
export type StockFilter = keyof typeof stockFilterLabels;
type StockState = "low" | "out" | "unknown" | "available";

export const stockStateLabels: Record<StockState, string> = {
  low: stockFilterLabels.low,
  out: stockFilterLabels.out,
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

const stockQuantity = (product: Product) => product.quantity;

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

export function inventoryCsvRows(rows: InventoryRow[], quantityOf = stockQuantity) {
  return [["Ürün kodu","Ürün","Barkod","Kanal","Mağaza","Stok","Satış fiyatı","Para birimi","Stok durumu"],
    ...rows.flatMap(row => row.entries.map(product => {
      const quantity = quantityOf(product);
      return [product.sku,product.name,product.barcode ?? "",salesNames[product.channel],product.account ?? "",
        quantity,product.price,product.currency,stockStateLabels[stockState(quantity)]];
    }))];
}

// ── Fiziki envanter değeri (#26) ──────────────────────────────────────────────────────────────
// Kaynak yalnızca fiziki ürün kartındaki birim alış maliyetidir (`DirectProduct.unitCost`, KDV hariç, TRY, kuruş).
// Son kaydedilen birim maliyet, aynı fiziki SKU'nun güncel fiziki adedinin tamamına uygulanır. Mağaza satış
// fiyatı ve demo fiyatı maliyet sayılmaz. Çarpım ve toplam BigInt ile kuruş hassasiyetinde tutulur.
export const physicalCurrency = "TRY";
export type PhysicalValue =
  | {status: "valued"; id: string; quantity: number; unitCost: number; value: bigint}
  | {status: "missing-cost" | "uncounted"; id: string; quantity: number; unitCost: number | null; value: null}
  | {status: "no-physical"; id: null; quantity: null; unitCost: null; value: null};
export const physicalStatusLabels = {"missing-cost": "Maliyet girilmedi", uncounted: "Sayım bekliyor", "no-physical": "Fiziki kayıt yok"} as const;

type PhysicalFields = {unitCost?: unknown; countedAt?: unknown; revision?: unknown};
/** Fiziki kayıt: `readDirectPanel`'den gelen ve sayım/maliyet alanlarını taşıyan "manual" ürün (demo kaydı sayılmaz). */
const physicalOf = (entries: Product[]) =>
  entries.find((p): p is Product & PhysicalFields => p.channel === "manual" && typeof (p as PhysicalFields).revision === "string");

export function physicalValue(entries: Product[]): PhysicalValue {
  const p = physicalOf(entries);
  if (!p) return {status: "no-physical", id: null, quantity: null, unitCost: null, value: null};
  const id = recordKey(p), quantity = Math.max(0, p.quantity ?? 0);
  const unitCost = typeof p.unitCost === "number" && Number.isSafeInteger(p.unitCost) && p.unitCost >= 0 ? p.unitCost : null;
  if (typeof p.countedAt !== "number" || p.quantity === null) return {status: "uncounted", id, quantity, unitCost, value: null};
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
