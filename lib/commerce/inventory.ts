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
  if (!selected) return stockGroups(stores.flatMap(store => store.products));
  return stockGroups(selected.products)
    .flatMap(group => group.entries.map(product => ({
      key:recordKey(product), name:product.name, sku:product.sku, entries:[product],
      diff:false, ambiguous:group.ambiguous,
    })))
    .sort((a,b) => a.name.localeCompare(b.name,"tr"));
}

export function inventoryPivot(rows: InventoryRow[], query: string, filter: StockFilter) {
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
    const states = new Set(row.entries.map(product => stockState(product.quantity)));
    if (row.diff) counts.diff++;
    for (const state of states) {
      if (state !== "available") counts[state]++;
    }
    if (filter === "all" || (filter === "diff" ? row.diff : states.has(filter))) filtered.push(row);
  }
  return {rows:filtered,counts};
}

export function inventoryCsvRows(rows: InventoryRow[]) {
  return [["Ürün kodu","Ürün","Barkod","Kanal","Mağaza","Stok","Satış fiyatı","Para birimi","Stok durumu"],
    ...rows.flatMap(row => row.entries.map(product => [
      product.sku,product.name,product.barcode ?? "",salesNames[product.channel],product.account ?? "",
      product.quantity,product.price,product.currency,stockStateLabels[stockState(product.quantity)],
    ]))];
}
