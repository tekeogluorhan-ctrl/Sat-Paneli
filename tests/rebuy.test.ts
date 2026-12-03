import { test } from "node:test";
import assert from "node:assert/strict";
import { compareOffers, listingLink, serpOffers } from "../lib/commerce/market";
import { marketRange, marketStats, priceAdvice, rebuyScenario, findRecord, sharedSku, type PriceListing, type ProfitRecord } from "../lib/commerce/profit";
import { linkedPhysical, physicalTotals, physicalValue, inventoryRows, inventoryStores } from "../lib/commerce/inventory";
import { applySharedStock, directAccount, type DirectProduct } from "../lib/commerce/direct-sale";
import { recordKey, type Connected, type Product } from "../lib/commerce/model";

// #27: 1.000,00 TL satış, 600,00 TL mevcut alış, 60,00 TL satıcı kargosu, 40,00 TL diğer gider, %10 komisyon (kuruş).
const record: ProfitRecord = {id: "r1", revision: "v1", sku: "TKM-3341", name: "Arçelik TKM 3341", channel: "trendyol", account: "Mağazam",
  currency: "TRY", sale: 100000, purchase: 60000, shipping: 6000, extra: 4000, commissionBp: 1000, units: 1};
const listing: PriceListing = {id: "t1", sku: "TKM-3341", name: "Arçelik TKM 3341", channel: "trendyol", account: "Mağazam", currency: "TRY", price: 100000};
type Row = Record<string, unknown>;
const tl = (n: number) => "₺" + n.toLocaleString("tr-TR", {minimumFractionDigits: 2});
const row = (position: number, store: string, price: number, delivery: string | null, extra: Row = {}): Row =>
  ({position, title: "Arçelik TKM 3341 Telve X Türk Kahve Makinesi", product_id: "g" + position, source: store, price: tl(price),
    extracted_price: price, link: "https://" + store.toLocaleLowerCase("tr").replace(/ğ/g, "g").replace(/\W/g, "") + ".example/tkm-3341-" + position, ...(delivery ? {delivery} : {}), ...extra});
const run = (query: string, rows: Row[]) => {
  const r = compareOffers(query, "text", serpOffers(rows));
  return {query, kind: "text" as const, currency: "TRY" as const, checkedAt: Date.UTC(2026, 11, 3, 8, 15), ...r};
};
// Issue örneği: 720 + 30, 800 + 0, 920 + 50 ve 700 + bilinmeyen kargo.
const issueRows = [
  row(1, "Mağaza A", 720, "+₺30,00 kargo"),
  row(2, "Mağaza B", 800, "Ücretsiz kargo"),
  row(3, "Mağaza C", 920, "+₺50,00 kargo"),
  row(4, "Mağaza D", 700, null),
];

test("4 ilan / 3 teslimat: ilan 700,00 / 785,00 (4), teslimat 750,00 / 840,00 (3), ortanca 800,00", () => {
  const result = run("Arçelik TKM 3341", issueRows);
  const stats = marketStats(result);
  assert.deepEqual(stats.listing, {count: 4, min: 70000, average: 78500});
  assert.deepEqual(stats.delivery, {count: 3, min: 75000, average: 84000});
  assert.equal(marketRange(result).median, 80000, "#21 ortancası ayrı istatistik olarak kalır");
  // Referans 720 + 30 teklifidir; kargosu bilinmeyen 700,00 TL ilan referans olamaz.
  assert.deepEqual(stats.reference, {id: result.winnerId, store: "Mağaza A", price: 72000, shipping: 3000, total: 75000,
    link: "https://magazaa.example/tkm-3341-1", checkedAt: Date.UTC(2026, 11, 3, 8, 15)});
});

test("kargo dahil veri yoksa ilan istatistiği görünür, referans boş; tek teslimatta referans var, öneri İncele", () => {
  const none = marketStats(run("Arçelik TKM 3341", [row(1, "Mağaza A", 720, null), row(2, "Mağaza B", 800, "1.000 TL üzeri ücretsiz kargo")]));
  assert.deepEqual([none.listing, none.delivery, none.reference], [{count: 2, min: 72000, average: 76000}, {count: 0, min: null, average: null}, null]);
  const one = run("Arçelik TKM 3341", [row(1, "Mağaza A", 720, "+₺30,00 kargo"), row(2, "Mağaza D", 700, null)]);
  const stats = marketStats(one);
  assert.deepEqual([stats.delivery.count, stats.reference?.total], [1, 75000]);
  const advice = priceAdvice({listing, record, result: one, target: null, link: listingLink(listing, one)});
  assert.deepEqual([advice.action, advice.suggested], ["review", null]);
  assert.match(advice.reasons.join(" "), /1 \/ 3/);
});

test("aynı ilanın üç Google kimliği tek teklif; yedek parça, varyant, paket ve başka para birimi ortalamaya girmez", () => {
  // İlk ilanla aynı mağaza ve bağlantı; Google ürün kimlikleri farklı.
  const same = {link: "https://magazaa.example/tkm-3341-1"};
  const result = run("Arçelik TKM 3341", [
    ...issueRows,
    row(5, "Mağaza A", 720, "+₺30,00 kargo", {...same, product_id: "x1"}),
    row(6, "mağaza a", 725, "+₺30,00 kargo", {...same, product_id: "x2"}),
    row(7, "Mağaza A", 730, "+₺30,00 kargo", {...same, product_id: "x3"}),
    row(8, "Trendyol", 1197, "Ücretsiz kargo", {title: "Arçelik TKM 3341 Cezve Yedek Parça"}),
    row(9, "Mağaza E", 1300, "Ücretsiz kargo", {title: "Arçelik TKM 3341 Türk Kahve Makinesi 2'li Paket"}),
    row(10, "US Store", 40, "Free delivery", {price: "$40.00"}),
  ]);
  const stats = marketStats(result);
  // Aynı ilanın dört kaydı bir teklif (en düşüğü 720 + 30); dört ilan ve üç teslimatla aynı istatistik.
  assert.deepEqual([stats.listing, stats.delivery], [{count: 4, min: 70000, average: 78500}, {count: 3, min: 75000, average: 84000}]);
  assert.equal(stats.reference?.total, 75000);
  const base = run("Arçelik TKM 3341", [...issueRows, row(8, "Trendyol", 1197, "Ücretsiz kargo", {title: "Arçelik TKM 3341 Cezve Yedek Parça"}),
    row(9, "Mağaza E", 1300, "Ücretsiz kargo", {title: "Arçelik TKM 3341 Türk Kahve Makinesi 2'li Paket"}), row(10, "US Store", 40, "Free delivery", {price: "$40.00"})]);
  assert.deepEqual([marketStats(base).listing, marketStats(base).delivery], [{count: 4, min: 70000, average: 78500}, {count: 3, min: 75000, average: 84000}],
    "1.197,00 TL yedek cezve, 2'li paket ve USD teklif taban ortalamayı değiştirmez");
});

test("S24: Plus/Ultra, farklı paket ve USD teklifler taban TRY ortalamasını değiştirmez", () => {
  const phone = (position: number, store: string, price: number, title: string, extra: Row = {}) =>
    row(position, store, price, "Ücretsiz kargo", {title, ...extra});
  const base = [phone(1, "Trendyol", 35000, "Samsung Galaxy S24 128 GB Akıllı Telefon"), phone(2, "Hepsiburada", 36000, "Samsung Galaxy S24 128 GB Siyah")];
  const plain = marketStats(run("Samsung Galaxy S24 128 GB", base));
  const noisy = marketStats(run("Samsung Galaxy S24 128 GB", [...base,
    phone(3, "n11", 42000, "Samsung Galaxy S24 Plus 128 GB"), phone(4, "Mağaza", 52000, "Samsung Galaxy S24 Ultra 128 GB"),
    phone(5, "Mağaza B", 70000, "Samsung Galaxy S24 128 GB 2'li Paket"), phone(6, "US Store", 799, "Samsung Galaxy S24 128 GB", {price: "$799.00"})]));
  assert.deepEqual(plain.listing, {count: 2, min: 3500000, average: 3550000});
  assert.deepEqual([noisy.listing, noisy.delivery], [plain.listing, plain.delivery]);
});

test("ortalama toplam kuruşun teklif sayısına bölünüp bir kez yuvarlanmasıdır", () => {
  const stats = marketStats(run("Arçelik TKM 3341", [row(1, "A", 100, "Ücretsiz kargo"), row(2, "B", 100.01, "Ücretsiz kargo"), row(3, "C", 100.01, "Ücretsiz kargo")]));
  // 30.002 / 3 = 10.000,67 kuruş → 10.001 (ara adımda yuvarlama yok).
  assert.deepEqual(stats.listing, {count: 3, min: 10000, average: 10001});
});

test("yeniden alım: mevcut kâr 200,00; 750,00 TL senaryoda kâr 50,00, başabaş 944,44", () => {
  const result = run("Arçelik TKM 3341", issueRows);
  const s = rebuyScenario({listing, record, result, cost: 75000, link: listingLink(listing, result), physicalCost: 60000});
  assert.deepEqual([s.current, s.currentProfit, s.cost, s.profit, s.breakEven, s.physicalCost, s.physicalDiff], [100000, 20000, 75000, 5000, 94444, 60000, 15000]);
  assert.deepEqual(s.reasons, []);
  // Senaryo kayıtları değiştirmez.
  assert.deepEqual([record.purchase, record.sale, listing.price], [60000, 100000, 100000]);
});

test("boş/geçersiz girdi, eksik gider, belirsiz model, başka arama ve uyuşmayan para biriminde sayısal kâr yok", () => {
  const result = run("Arçelik TKM 3341", issueRows);
  const base = {listing, record: record as ProfitRecord | null, result, cost: 75000 as number | null | "invalid", link: null as string | null};
  const empty = (over: Partial<typeof base> & {shared?: boolean}) => {
    const s = rebuyScenario({...base, ...over});
    return [s.profit, s.breakEven];
  };
  assert.deepEqual(empty({cost: null}), [null, null]);
  assert.deepEqual(empty({cost: "invalid"}), [null, null], "“750,0x” parseMinor ile geçersiz");
  assert.deepEqual(empty({record: null}), [null, null]);
  assert.deepEqual(empty({shared: true}), [null, null]);
  assert.deepEqual(empty({listing: {...listing, price: null}}), [null, null]);
  assert.deepEqual(empty({result: {...result, modelCheck: "generic"}}), [null, null]);
  assert.deepEqual(empty({listing: {...listing, currency: "USD"}, record: {...record, currency: "USD"}}), [null, null]);
  // Başka ürünle yapılan arama seçili ürüne bağlanmaz: piyasa farkı ve senaryo kârı boş.
  const other = run("Philips HD7462", [row(1, "A", 900, "Ücretsiz kargo", {title: "Philips HD7462 Kahve Makinesi"})]);
  const link = listingLink(listing, other);
  assert.ok(link);
  assert.deepEqual(empty({result: other, link}), [null, null]);
  const advice = priceAdvice({listing, record, result: other, target: null, link});
  assert.deepEqual([advice.market.min, advice.diffMin, advice.diffMedian], [null, null, null]);
});

// ── Ürünler ve Stok → Piyasa Analizi geçişi ve fiziki maliyet ──
const fiz: DirectProduct = {id: "p-1", channel: "manual", account: directAccount, name: "Arçelik TKM 3341", sku: "TKM-3341", barcode: "8690000000001",
  quantity: 10, price: 900, currency: "TRY", revision: "r1", unitCost: 60000, countedAt: 1, shortage: 0};
const item = (fields: Partial<Product>): Product => ({id: "t1", channel: "trendyol", account: "Mağazam", name: "Arçelik TKM 3341", sku: "TKM-3341",
  barcode: "8690000000001", quantity: 7, price: 1000, currency: "TRY", ...fields});
const shop = (channel: Product["channel"], label: string, products: Product[]): Connected =>
  ({channel, label, products, orders: [], partial: false, syncedAt: 0, revision: "qa", error: null} as Connected);

test("aynı SKU'lu Trendyol TRY ve Shopify USD ilanları ayrı seçilir; fiziki TRY maliyet USD'den çıkarılmaz", () => {
  const trendyol = item({}), usd = item({id: "s1", channel: "shopify", account: "global", price: 30, currency: "USD"});
  const [t, s] = applySharedStock([shop("trendyol", "Mağazam", [trendyol]), shop("shopify", "global", [usd])], {
    [recordKey(trendyol)]: {quantity: 10, linked: true}, [recordKey(usd)]: {quantity: 10, linked: true},
  }).map(c => c.products[0]);
  assert.notEqual(recordKey(t), recordKey(s));
  assert.equal(linkedPhysical(t, [fiz])?.id, "p-1");
  assert.equal(linkedPhysical(s, [fiz])?.id, "p-1");
  assert.equal(linkedPhysical(fiz, [fiz])?.id, "p-1");
  const usdListing: PriceListing = {id: recordKey(s), sku: s.sku, name: s.name, channel: "shopify", account: "global", currency: "USD", price: 3000};
  const result = run("Arçelik TKM 3341", issueRows);
  const sc = rebuyScenario({listing: usdListing, record: {...record, channel: "shopify", account: "global", currency: "USD"}, result, cost: 2500, physicalCost: 60000});
  assert.deepEqual([sc.physicalCost, sc.physicalDiff, sc.profit], [null, null, null]);
  assert.match(sc.reasons.join(" "), /Fiziki alış maliyeti TRY; ürün USD/);
  // Kârlılık kaydı yalnızca seçilen mağaza ve para biriminden okunur.
  assert.equal(findRecord([record], usdListing), null);
  assert.equal(findRecord([record], {...listing, id: recordKey(t)})?.id, "r1");
});

test("bağsız, bağlantısı bilinmeyen veya birden çok aday fiziki kayıtta maliyet okunmaz", () => {
  assert.equal(linkedPhysical(item({physicalLinked: false}), [fiz]), null);
  assert.equal(linkedPhysical(item({}), [fiz]), null, "eşitleme bilgisi yok (demo)");
  assert.equal(linkedPhysical(item({physicalLinked: true}), [fiz, {...fiz, id: "p-2"}]), null);
  assert.equal(linkedPhysical(item({physicalLinked: true, sku: ""}), [fiz]), null);
  assert.equal(linkedPhysical(item({physicalLinked: true}), [{...fiz, revision: undefined} as unknown as Product]), null, "demo fiziki kart");
  // Aynı SKU'yu taşıyan iki Trendyol varyantında kârlılık kaydı kullanılmaz.
  const a = {...listing, id: "a"}, b = {...listing, id: "b"};
  assert.equal(sharedSku([a, b], a), true);
});

test("senaryo hesabından sonra #26 stok değeri ve mağaza fiyatı aynı kalır", () => {
  const trendyol = item({physicalLinked: true});
  const stores = inventoryStores([shop("trendyol", "Mağazam", [trendyol])], [], [fiz]);
  const before = physicalTotals(inventoryRows(stores)).value;
  const result = run("Arçelik TKM 3341", issueRows);
  rebuyScenario({listing, record, result, cost: 75000, physicalCost: linkedPhysical(trendyol, [fiz])?.unitCost ?? null});
  assert.equal(physicalTotals(inventoryRows(stores)).value, before);
  assert.equal(physicalValue([fiz]).value, BigInt(600000));
  assert.deepEqual([trendyol.price, fiz.unitCost, fiz.quantity], [1000, 60000, 10]);
});
