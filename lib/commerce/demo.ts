import { type Channel, type Connected, type Snapshot, type Order, type Product, type Status, day, startOfDay } from "./model";
import { compareOffers, marketCurrency, serpOffers, type MarketResult } from "./market";
import type { CategoryMapping, CommissionRule } from "./commission";
import { directAccount, type DirectPanel, type DirectProduct } from "./direct-sale";
import { sameListing, type PriceBasis, type ProfitCommissionBasis, type ProfitRecord } from "./profit";
import { exampleAnalyses } from "./profit-demo";

const items: [string,string,number,number,number][] = [
  ["Keten masa örtüsü · Kum","EV-104",849,24,24],
  ["Taş seramik kupa · Adaçayı","EV-207",369,4,12],
  ["Meşe servis tahtası","MT-132",695,18,18],
  ["Pamuklu koltuk şalı · Tarçın","EV-316",1190,22,22],
  ["El yapımı cam sürahi","MT-218",925,14,14],
  ["Çizgili yastık kılıfı","EV-231",459,8,6],
  ["Kahve demleme seti","MT-306",1540,12,12],
  ["Hasır ekmek sepeti","MT-411",595,5,5],
  ["Amber kokulu mum","EV-405",465,32,32],
  ["Emaye sütlük · Fildişi","MT-116",720,0,3],
  ["Bambu düzenleyici","EV-502",535,38,38],
  ["Keten peçete · İkili set","EV-118",329,26,26],
];
const quantities = [19, 16, 22, 15, 11, 14, 9, 15, 13, 17, 9, 12, 15, 10];
export function demoData(now: number): Snapshot {
  const products: Product[] = [];
  for (const [name, sku, price, ty, sh] of items) {
    for (const channel of ["trendyol","shopify"] as Channel[]) {
      products.push({ id: channel + "-" + sku, channel, name, sku, quantity: channel === "trendyol" ? ty : sh, price, currency: "TRY" });
    }
  }
  const orders: Order[] = [];
  const today = startOfDay(now);
  for (let d = 0; d < 14; d++) {
    const window = d === 0 ? Math.max(1, now - today) : 19 * 3600000;
    const base = d === 0 ? today : today - d * day + 4 * 3600000;
    for (let j = 0; j < quantities[d]; j++) {
      const index = d * 29 + j;
      const channel: Channel = ((j * 3 + d) % 8 < 5) ? "trendyol" : "shopify";
      const [title, sku, price] = items[(j * 5 + d * 3) % items.length];
      let status: Status = d < 2 ? (["new","preparing","shipped","preparing"] as Status[])[j % 4] : d < 4 ? "shipped" : "delivered";
      if (index % 31 === 19) status = "cancelled";
      if (index % 47 === 13 && d > 3) status = "returned";
      const number = channel === "trendyol" ? String(74813265 - index) : "#" + (10499 - index);
      orders.push({ id: channel + "-" + index, number, channel, at: Math.floor(base + window * (j + 0.5) / quantities[d]),
        amount: price * (index % 5 === 0 ? 2 : 1), currency: "TRY", status, raw: "", title, sku });
    }
  }
  return { products, orders: orders.sort((a,b) => b.at - a.at), partial: false };
}

// ── Örnek fiziki kayıtlar ve örnek teklifler (#33) ─────────────────────────────────────────────
// Yalnızca gösterim içindir: bellekte türetilir; satış, sayım, maliyet kaydı veya stok senkronu akışlarına verilmez,
// sağlayıcıya (SerpApi) istek göndermez. Gerçek bir kayıt (bağlı mağaza, fiziki ürün veya doğrudan satış) varsa
// panel örnekleri hiç göstermez (`demoMode`).

/** Örnek ürün işareti: sunucudan gelen kayıtlarda bu alan yoktur. */
/** Örnek fiyatlar KDV hariç kabul edilir (#38); gerçek katalog kayıtlarında KDV esası yoktur. */
export type ExampleProduct = Product & { example: true; priceBasis: PriceBasis };
export const isExample = (p: Product | null | undefined): p is ExampleProduct => (p as {example?: unknown} | null | undefined)?.example === true;
/** Örnek fiziki kartların revizyonu; gerçek kayıtlar sunucudan rastgele revizyon alır. */
export const exampleRevision = "example";

/** SKU → fiziki sayım adedi ve birim alış maliyeti (kuruş, TRY, KDV hariç). Maliyetler örnek kârlılık girdileriyle aynıdır. */
export type ExamplePhysicalSpec = Record<string, {quantity: number; unitCost: number}>;
export const examplePhysicalSpec: ExamplePhysicalSpec = {
  "EV-104": {quantity: 30, unitCost: 46000}, "EV-207": {quantity: 16, unitCost: 21000}, "MT-132": {quantity: 20, unitCost: 38000},
  "EV-316": {quantity: 24, unitCost: 64000}, "MT-218": {quantity: 15, unitCost: 51000}, "EV-231": {quantity: 9, unitCost: 24000},
  "MT-306": {quantity: 12, unitCost: 95000}, "MT-411": {quantity: 6, unitCost: 31000}, "EV-405": {quantity: 34, unitCost: 22000},
  "MT-116": {quantity: 3, unitCost: 54000}, "EV-502": {quantity: 40, unitCost: 27000}, "EV-118": {quantity: 26, unitCost: 25000},
};
/** Örnek barkod: GS1 "2" ön ekli (mağaza içi) 13 hane; gerçek ürüne ait değildir. */
const exampleBarcode = (sku: string) => "2000000" + String(items.findIndex(i => i[1] === sku) + 1).padStart(3, "0") + "000";

/**
 * Örnek mağaza ilanları: demo kataloğu, örnek barkod ve fiziki SKU bağı ile. Mağaza adetleri mağazanın bildirdiği
 * değerdir; fiziki stok ayrı sütunda gösterilir.
 */
export function exampleListings(products: Product[], spec: ExamplePhysicalSpec = examplePhysicalSpec): ExampleProduct[] {
  return products.map(p => ({...p, barcode: p.barcode ?? exampleBarcode(p.sku), physicalLinked: !!spec[p.sku], example: true, priceBasis: "net" as const}));
}
/** SKU başına tek örnek fiziki kart (aynı SKU'lu mağaza ilanları bu karta bağlıdır). */
export function examplePhysical(listings: Product[], countedAt: number, spec: ExamplePhysicalSpec = examplePhysicalSpec): (DirectProduct & {example: true; priceBasis: PriceBasis})[] {
  const seen = new Set<string>();
  return listings.flatMap(p => {
    const s = spec[p.sku];
    if (!s || seen.has(p.sku)) return [];
    seen.add(p.sku);
    return [{id: "example-physical-" + p.sku, channel: "manual" as const, account: directAccount, name: p.name, sku: p.sku,
      barcode: p.barcode, quantity: s.quantity, price: p.price, currency: "TRY", revision: exampleRevision,
      unitCost: s.unitCost, countedAt, shortage: 0, example: true as const, priceBasis: "net" as const}];
  });
}
/** Örnek çalışma alanı: mağaza ilanları ve fiziki kartlar. */
export function exampleWorkspace(now: number) {
  const listings = exampleListings(demoData(now).products);
  return {listings, physical: examplePhysical(listings, startOfDay(now) - 2 * day + 10 * 3600000)};
}

/**
 * Örnek gösterimi yalnızca kayıtları başarıyla okunmuş ve hiç gerçek kaydı olmayan hesapta açılır. Başarılı bağlantıyla
 * raporlanan bir mağaza (katalog boş olsa da), bir fiziki ürün kaydı veya bir doğrudan satış tek başına örnekleri kapatır.
 * Kayıt sorgusu başarısızsa hesap boş sayılmaz.
 */
export function demoMode(s: {channelsError: string; directError: string; connected: Connected[]; direct: Pick<DirectPanel, "products" | "orders">}) {
  return !s.channelsError && !s.directError && s.connected.length === 0 && s.direct.products.length === 0 && s.direct.orders.length === 0;
}

/**
 * Piyasa Analizi'ne taşınan ürün isteği: örnekten gerçek görünüme geçildiyse kalmış örnek ürün taşınmaz.
 */
export const carriedRequest = <T extends Product>(request: T | null, demo: boolean): T | null => !demo && isExample(request) ? null : request;

const tl = (minor: number) => "₺" + (minor / 100).toLocaleString("tr-TR", {minimumFractionDigits: 2, maximumFractionDigits: 2});
/**
 * Seçili örnek ürün için yerel, sabit örnek teklifler. Sağlayıcı satırları gibi kurulur ve panelin kendi eşleştirme
 * (`serpOffers`, `compareOffers`) adımlarından geçer; barkodla eşleştirilir. Satıcı veya Google bağlantısı yoktur.
 * Örnek olmayan veya fiyatı/barkodu olmayan üründe null döner (gerçek ürün canlı arama akışında kalır).
 */
export function exampleMarket(product: Product, checkedAt: number): MarketResult | null {
  if (!isExample(product) || product.price === null || !product.barcode) return null;
  const base = Math.round(product.price * 100), code = product.barcode;
  const row = (position: number, store: string, factor: number, delivery: string | null, title = product.name) => {
    const minor = Math.round(base * factor);
    return {position, title, source: store, price: tl(minor), extracted_price: minor / 100, extensions: ["Barkod " + code], ...(delivery ? {delivery} : {})};
  };
  const drafts = serpOffers([
    row(1, "Örnek Mağaza A", 0.92, "Ücretsiz kargo"),
    row(2, "Örnek Mağaza B", 0.95, "Kargo " + tl(3990)),
    row(3, "Örnek Mağaza C", 1.01, "Ücretsiz kargo"),
    row(4, "Örnek Mağaza D", 0.9, null),
    row(5, "Örnek Mağaza E", 1.8, "Ücretsiz kargo", product.name + " 2'li paket"),
  ]).map(d => ({...d, id: "example:" + product.sku + ":" + d.position}));
  return {query: code, kind: "barcode", provider: "example", currency: marketCurrency, checkedAt, ...compareOffers(code, "barcode", drafts)};
}

/**
 * Piyasa Analizi'nde seçilebilen örnek ürünler: mağaza ilanları ve fiziki kartlar. Gerçek hesapta katalog mağaza ilanlarını
 * ve fiziki ürünleri birlikte içerdiği için fiziki örnek karttan gelen "Piyasada ara" da aynı kaydı (kanal, mağaza,
 * kayıt kimliği) bulur.
 */
export const exampleCatalog = (w: {listings: Product[]; physical: Product[]}): Product[] => [...w.listings, ...w.physical];

/** Kanal başına örnek satış gideri (kuruş / baz puan). Fiziki (doğrudan) satışta komisyon yoktur. */
const exampleCosts: Record<"trendyol" | "shopify" | "manual", {shipping: number; extra: number; commissionBp: number}> = {
  trendyol: {shipping: 5900, extra: 1500, commissionBp: 1000},
  shopify: {shipping: 4900, extra: 1500, commissionBp: 300},
  manual: {shipping: 6000, extra: 1900, commissionBp: 0},
};
/**
 * Örnek katalogdaki her seçilebilir ürün için kanal, mağaza, SKU ve para birimiyle eşleşen bellek içi kârlılık girdisi.
 * `exampleAnalyses` içinde aynı ilana ait girdi varsa o kullanılır; yoksa satış fiyatı ilanın fiyatından, alış maliyeti
 * örnek fiziki karttan, giderler kanalın örnek giderinden türetilir. Hiçbir kayıt yazılmaz.
 */
export function exampleProfitRecords(catalog: Product[], spec: ExamplePhysicalSpec = examplePhysicalSpec): ProfitRecord[] {
  const out: ProfitRecord[] = [];
  for (const p of catalog) {
    const s = spec[p.sku], costs = exampleCosts[p.channel as keyof typeof exampleCosts];
    if (!isExample(p) || !s || !costs || p.price === null) continue;
    const listing = {sku: p.sku, channel: p.channel, account: p.channel === "manual" ? undefined : p.account, currency: p.currency};
    if (out.some(r => sameListing(r, listing))) continue;
    const known = exampleAnalyses.find(r => sameListing(r, listing));
    out.push(known ?? {id: "example-market-" + p.channel + "-" + p.sku, revision: "example-initial", sku: p.sku, name: p.name,
      channel: p.channel as ProfitRecord["channel"], ...(listing.account ? {account: listing.account} : {}), currency: p.currency,
      sale: Math.round(p.price * 100), purchase: s.unitCost, ...costs, units: Math.max(1, p.quantity ?? 0)});
  }
  return out;
}

/**
 * Stok satış senaryosunun örnek verisi (#38): örnek kârlılık girdileri; oran matrahı ve giderleri doğrulanmış KDV hariç
 * olarak işaretli (örnek fiyatlar da KDV hariçtir). Komisyon kuralı ve kategori eşlemesi yok; hiçbir istek gönderilmez.
 */
export const exampleScenarioData = (catalog: Product[]) => ({
  records: exampleProfitRecords(catalog).map((r): ProfitRecord & ProfitCommissionBasis => ({...r, commissionBasis: "net", expenseBasis: "net"})),
  rules: [] as CommissionRule[], mappings: [] as CategoryMapping[],
});

/** Arama metni karşılaştırması: Unicode biçimi, büyük/küçük harf, noktalama ve boşluk farkları yok sayılır. */
export const exampleText = (s: string) => s.normalize("NFKC").toLocaleLowerCase("tr").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Arama metni bu örnek ürünün kendi araması mı: normalleştirilmiş ad veya barkod. */
export function exampleQueryOf(product: Product | null | undefined, raw: string): boolean {
  if (!isExample(product)) return false;
  const text = exampleText(raw);
  return !!text && (text === exampleText(product.name) || (!!product.barcode && text === product.barcode));
}
/**
 * Örnek hesapta aramanın ait olduğu örnek ürün: önce seçili ürün, yoksa katalogda adı veya barkodu eşleşen ilk örnek.
 * Eşleşme yoksa null (bağımsız arama).
 */
export const exampleFor = (raw: string, selected: Product | null, catalog: Product[]): Product | null =>
  exampleQueryOf(selected, raw) ? selected : catalog.find(p => exampleQueryOf(p, raw)) ?? null;
