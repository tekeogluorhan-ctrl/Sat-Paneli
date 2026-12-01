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
