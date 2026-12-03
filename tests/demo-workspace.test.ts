import { test } from "node:test";
import assert from "node:assert/strict";
import {
  carriedRequest, demoData, demoMode, exampleCatalog, exampleFor, exampleListings, exampleMarket, examplePhysical, examplePhysicalSpec,
  exampleProfitRecords, exampleQueryOf, exampleWorkspace, isExample,
} from "../lib/commerce/demo";
import { exampleAnalyses } from "../lib/commerce/profit-demo";
import { inventoryRows, inventoryStores, inventoryTotals, linkedPhysical, minorText, physicalTotals, physicalValue } from "../lib/commerce/inventory";
import { emptyDirectPanel, type DirectPanel, type DirectProduct } from "../lib/commerce/direct-sale";
import { listingLink } from "../lib/commerce/market";
import { findRecord, marketStats, priceAdvice, priceMinor, rebuyScenario, sharedSku } from "../lib/commerce/profit";
import { recordKey, storeKey, type Connected, type Product } from "../lib/commerce/model";

const now = Date.UTC(2026, 11, 3, 9);
const listingOf = (p: Product) => ({id: p.id, sku: p.sku, name: p.name, barcode: p.barcode, channel: p.channel,
  account: p.channel === "manual" ? undefined : p.account, currency: p.currency, price: priceMinor(p.price)});

/** Ağ isteği sayacı: örnek akışında fetch hiç çağrılmamalı (SerpApi, kayıt veya stok senkronu yok). */
function withoutNetwork<T>(run: () => T): {value: T; calls: string[]} {
  const original = globalThis.fetch, calls: string[] = [];
  globalThis.fetch = ((input: RequestInfo | URL) => { calls.push(String(input)); throw new Error("ağ isteği beklenmiyor"); }) as typeof fetch;
  try { return {value: run(), calls}; } finally { globalThis.fetch = original; }
}

// Test senaryosu: tek örnek fiziki SKU, Trendyol 7 ve Shopify 4 adet; fiziki 10 × 600,00 TL.
const scenarioCatalog: Product[] = [
  {id: "trendyol-T-1", channel: "trendyol", name: "Döküm demlik 1 L", sku: "T-1", quantity: 7, price: 1000, currency: "TRY"},
  {id: "shopify-T-1", channel: "shopify", name: "Döküm demlik 1 L", sku: "T-1", quantity: 4, price: 1000, currency: "TRY"},
];
const scenarioSpec = {"T-1": {quantity: 10, unitCost: 60000}};

test("tek örnek fiziki SKU: 10 × 600,00 TL = 6.000,00 TL; iki mağaza ilanı dip toplamı çoğaltmaz", () => {
  const listings = exampleListings(scenarioCatalog, scenarioSpec);
  const physical = examplePhysical(listings, now, scenarioSpec);
  assert.equal(physical.length, 1, "aynı SKU için tek fiziki kart");
  const stores = inventoryStores([], [...listings, ...physical]);
  const rows = inventoryRows(stores);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].entries.map(p => p.channel).sort(), ["manual", "shopify", "trendyol"]);
  // Tüm envanter: mağaza sütunları 7 ve 4, fiziki sütun 10; fiziki değer 6.000,00 TL.
  const totals = inventoryTotals(rows);
  assert.deepEqual(["trendyol", "shopify"].map(c => totals.get(storeKey(c as "trendyol", undefined))?.quantity), [7, 4]);
  assert.equal(physicalValue(rows[0].entries).status, "valued");
  const total = physicalTotals(rows);
  assert.equal(minorText(total.value), "₺6.000,00");
  assert.deepEqual([total.valued, total.complete], [1, true]);
  // Fiziki envanter görünümü ve ürün detayı aynı değeri verir.
  const manual = stores.find(s => s.channel === "manual")!;
  assert.equal(minorText(physicalTotals(inventoryRows(stores, manual)).value), "₺6.000,00");
  assert.equal(minorText(physicalValue([physical[0]]).value!), "₺6.000,00");
});

test("örnek kâr: 1.000 satış, 600 alış, 60 kargo, 40 gider, %10 komisyon → 200; 750 yeniden alımda 50, başabaş 944,44; SerpApi çağrısı yok", () => {
  const [listing] = exampleListings(scenarioCatalog, scenarioSpec);
  const physical = examplePhysical(exampleListings(scenarioCatalog, scenarioSpec), now, scenarioSpec);
  const record = {sku: "T-1", name: listing.name, channel: "trendyol" as const, currency: "TRY", sale: 100000, purchase: 60000, shipping: 6000, extra: 4000, commissionBp: 1000, units: 1};
  const {value: result, calls} = withoutNetwork(() => exampleMarket(listing, now));
  assert.deepEqual(calls, []);
  assert.ok(result);
  assert.equal(result.provider, "example");
  const l = listingOf(listing), own = linkedPhysical(listing, physical);
  assert.equal(own?.unitCost, 60000, "kayıtlı fiziki alış maliyeti örnek karttan");
  const scenario = rebuyScenario({listing: l, record, result, cost: 75000, link: listingLink(l, result), physicalCost: own!.unitCost!});
  assert.deepEqual([scenario.currentProfit, scenario.profit, scenario.breakEven, scenario.physicalDiff], [20000, 5000, 94444, 15000]);
  const advice = priceAdvice({listing: l, record, result, target: null, link: listingLink(l, result)});
  assert.equal(advice.currentProfit, 20000);
  assert.notEqual(advice.action, "review");
});

test("örnek teklifler yerel ve sabit: bağlantı yok, barkodla doğrulanır, gerçek üründe üretilmez", () => {
  const {listings} = exampleWorkspace(now);
  const cup = listings.find(p => p.sku === "EV-207" && p.channel === "trendyol")!;
  const {value: a, calls} = withoutNetwork(() => [exampleMarket(cup, now), exampleMarket(cup, now)]);
  assert.deepEqual(calls, []);
  assert.deepEqual(a[0], a[1], "aynı ürün için aynı teklifler");
  const result = a[0]!;
  assert.deepEqual([result.kind, result.query, result.modelCheck], ["barcode", cup.barcode, "verified"]);
  assert.ok(result.offers.every(o => o.links.merchant === null && o.links.google === null && o.store.startsWith("Örnek Mağaza")));
  assert.equal(marketStats(result).delivery.count, 3);
  assert.deepEqual(result.offers.map(o => o.group), ["verified", "verified", "verified", "missing-shipping", "similar"]);
  // Gerçek ürün (örnek işareti yok) canlı arama akışında kalır.
  const {example: _drop, ...real} = cup;
  void _drop;
  assert.equal(isExample(real), false);
  assert.equal(exampleMarket(real, now), null);
});

test("örnek katalog tutarlı: her SKU'ya tek fiziki kart, maliyetler örnek kârlılık girdileriyle aynı, öneri hesaplanır", () => {
  const {listings, physical} = exampleWorkspace(now);
  assert.equal(listings.length, demoData(now).products.length);
  assert.ok(listings.every(p => isExample(p) && p.physicalLinked && /^\d{13}$/.test(p.barcode!)));
  assert.equal(new Set(listings.map(p => p.barcode)).size, listings.length / 2, "aynı SKU'nun ilanları aynı barkodu taşır");
  assert.deepEqual(physical.map(p => p.sku).sort(), Object.keys(examplePhysicalSpec).sort());
  for (const r of exampleAnalyses) assert.equal(physical.find(p => p.sku === r.sku)?.unitCost, r.purchase, r.sku + " maliyeti");
  // Tüm envanter dip toplamı: her fiziki SKU bir kez.
  const rows = inventoryRows(inventoryStores([], [...listings, ...physical]));
  const expected = Object.values(examplePhysicalSpec).reduce((sum, s) => sum + s.quantity * s.unitCost, 0);
  const total = physicalTotals(rows);
  assert.equal(total.value, BigInt(expected));
  assert.deepEqual([total.valued, total.complete, total.unlinked], [12, true, 0]);
  // Örnek ürün detayından "Piyasada ara": örnek kârlılık girdisiyle öneri İncele'ye düşmez.
  const cup = listings.find(p => p.sku === "EV-207" && p.channel === "trendyol")!, l = listingOf(cup), result = exampleMarket(cup, now)!;
  const advice = priceAdvice({listing: l, record: findRecord(exampleAnalyses, l), result, target: null, link: listingLink(l, result), shared: sharedSku(listings.map(listingOf), l)});
  assert.notEqual(advice.action, "review");
  assert.ok(advice.currentProfit !== null && advice.market.count === 3);
});

const emptyAccount = {channelsError: "", directError: "", connected: [] as Connected[], direct: emptyDirectPanel};
const connection: Connected = {channel: "trendyol", label: "Mağazam", revision: "r1", syncedAt: now, products: [], orders: [], partial: false} as unknown as Connected;
const physicalCard = {id: "p-1", channel: "manual", account: "İşletme stoğu", name: "Gerçek ürün", sku: "G-1", quantity: 5, price: 100, currency: "TRY",
  revision: "rev-1", unitCost: 5000, countedAt: now, shortage: 0} as DirectProduct;

test("geçiş 1: başarılı ilk mağaza bağlantısı, katalog boşken bile örnekleri kaldırır; yeniden yüklemede örnek dönmez", () => {
  assert.equal(demoMode(emptyAccount), true, "boş hesapta örnekler");
  // /api/channels başarılı yanıtı: bağlı mağaza, henüz ürün yok; fiziki kayıt yok.
  const afterConnect = {...emptyAccount, connected: [connection]};
  assert.equal(demoMode(afterConnect), false);
  // Sayfa yenilenince sunucu aynı kayıtları döndürür (page.tsx → listChannels).
  assert.equal(demoMode({...afterConnect}), false);
  // Örnekler gerçek envantere karışmaz.
  const {listings, physical} = exampleWorkspace(now);
  const stores = inventoryStores([connection], [...listings, ...physical], []);
  assert.deepEqual(stores.flatMap(s => s.products), []);
});

test("geçiş 2: yalnızca ilk fiziki ürün kaydı örnekleri kaldırır; satış yoksa ve mağaza bağlı değilken de", () => {
  const afterProduct: DirectPanel = {...emptyDirectPanel, products: [physicalCard]};
  assert.equal(demoMode({...emptyAccount, direct: afterProduct}), false);
  const {listings, physical} = exampleWorkspace(now);
  const stores = inventoryStores([], [...listings, ...physical], afterProduct.products);
  assert.deepEqual(stores.flatMap(s => s.products), [physicalCard], "yalnızca gerçek fiziki kart");
  assert.equal(physicalTotals(inventoryRows(stores)).value, BigInt(25000));
  // Mevcut gerçek doğrudan satış da örnekleri açmaz.
  assert.equal(demoMode({...emptyAccount, direct: {...emptyDirectPanel, orders: [{id: "s-1"} as DirectPanel["orders"][number]]}}), false);
});

test("başarısız kayıt veya bağlantı geçiş yapmaz; kayıt sorgusu başarısızsa hesap boş sayılmaz", () => {
  // Başarısız bağlantı/kayıt yanıtında panel durumu değişmez: örnekler kalır.
  assert.equal(demoMode({...emptyAccount}), true);
  // Kayıtlar okunamadıysa örnekler boş hesap gibi gösterilmez.
  assert.equal(demoMode({...emptyAccount, channelsError: "Kayıtlı mağazalar yüklenemedi."}), false);
  assert.equal(demoMode({...emptyAccount, directError: "Doğrudan satış kayıtları yüklenemedi."}), false);
});

test("geçişte örnek seçim taşınmaz: örnek ürün isteği gerçek görünümde düşer, gerçek ürün isteği korunur", () => {
  const {listings} = exampleWorkspace(now);
  const sample = listings[0];
  assert.equal(carriedRequest(sample, true), sample);
  assert.equal(carriedRequest(sample, false), null);
  assert.equal(carriedRequest(physicalCard, false), physicalCard);
  assert.equal(carriedRequest(null, false), null);
  // Gerçek ürün örnek teklif üretmez. Gerçek görünümde fiziki liste gerçek kartlardır: aynı SKU'lu gerçek ilan örnek maliyete bağlanmaz.
  assert.equal(exampleMarket(physicalCard, now), null);
  const realListing = {id: "ty-1", channel: "trendyol", name: sample.name, sku: sample.sku, quantity: 3, price: 10, currency: "TRY", physicalLinked: true} as Product;
  assert.equal(linkedPhysical(realListing, [physicalCard]), null);
});

// ── İnceleme düzeltmeleri (PR #34): fiziki kısayol, yazım farkı, tüm katalog için kârlılık girdileri ──────────────

test("fiziki örnek kart: Amber kokulu mum → Piyasada ara aynı fiziki kaydı seçer; kendi aramasında örnek teklif ve kartlar çalışır", () => {
  const w = exampleWorkspace(now), catalog = exampleCatalog(w);
  const request = w.physical.find(p => p.name === "Amber kokulu mum")!;
  assert.equal(request.channel, "manual");
  // MarketAnalysis gelen ürünü katalogda recordKey ile arar (fiziki kartlar artık katalogda).
  const selected = catalog.find(p => recordKey(p) === recordKey(request));
  assert.ok(selected, "fiziki örnek kart katalogda bulunur");
  assert.equal(selected!.sku, "EV-405");
  const {value, calls} = withoutNetwork(() => {
    const own = exampleFor(selected!.name, selected!, catalog)!;
    const result = exampleMarket(own, now)!;
    const records = exampleProfitRecords(catalog), listing = listingOf(own);
    const record = findRecord(records, listing);
    const advice = priceAdvice({listing, record, result, target: null, link: listingLink(listing, result), shared: sharedSku(catalog.map(listingOf), listing)});
    const own2 = linkedPhysical(own, w.physical);
    const rebuy = rebuyScenario({listing, record, result, cost: 25000, link: listingLink(listing, result),
      shared: sharedSku(catalog.map(listingOf), listing), physicalCost: own2?.unitCost ?? null});
    return {own, result, record, advice, rebuy};
  });
  assert.deepEqual(calls, []);
  assert.equal(value.own, selected);
  assert.equal(value.result.provider, "example");
  assert.equal(value.record?.channel, "manual");
  assert.equal(value.record?.purchase, 22000);
  assert.notEqual(value.advice.action, "review");
  assert.equal(value.advice.currentProfit, 46500 - 22000 - 6000 - 1900);
  assert.equal(value.rebuy.physicalCost, 22000);
  assert.equal(value.rebuy.physicalDiff, 3000);
  assert.ok(value.rebuy.breakEven !== null);
});

test("örnek ürün araması harf, boşluk ve noktalama farkını yok sayar; barkod da eşleşir; başka metin bağımsız aramadır", () => {
  const w = exampleWorkspace(now), catalog = exampleCatalog(w);
  const cup = catalog.find(p => p.sku === "EV-207" && p.channel === "trendyol")!;
  for (const raw of ["taş seramik kupa · adaçayı", "  TAŞ SERAMİK  KUPA  ·  ADAÇAYI ", "Taş seramik kupa Adaçayı", "Taş seramik kupa\u00a0·\u00a0Adaçayı", cup.barcode!])
    assert.equal(exampleQueryOf(cup, raw), true, raw);
  assert.equal(exampleFor("taş seramik kupa · adaçayı", cup, catalog), cup, "seçili ürün korunur");
  // Seçim yokken de örnek ürünün adı yerelde çözülür (ilk eşleşen ilan seçilir).
  assert.equal(exampleFor("taş seramik KUPA adaçayı", null, catalog)?.sku, "EV-207");
  // Kısmi ad, başka ürün veya farklı barkod bağımsız (canlı) aramadır.
  for (const raw of ["kupa", "Taş seramik kupa", "Apple iPhone 15 128GB", "8690000000000", ""])
    assert.equal(exampleFor(raw, cup, catalog), null, raw);
  // Gerçek ürün örnek teklif üretmez, adı aynı olsa bile.
  const real: Product = {...scenarioCatalog[0], name: cup.name, barcode: cup.barcode};
  assert.equal(exampleQueryOf(real, cup.name), false);
  assert.equal(exampleFor(cup.name, real, [real]), null);
});

test("seçilebilen tüm örnek ürünlerde kanal, mağaza, SKU ve para birimiyle eşleşen kârlılık girdisi var; öneri ve yeniden alım hesaplanır", () => {
  const w = exampleWorkspace(now), catalog = exampleCatalog(w);
  assert.equal(catalog.length, 36, "24 mağaza ilanı + 12 fiziki kart");
  const reviewed: string[] = [];
  const {value: records, calls} = withoutNetwork(() => {
    const records = exampleProfitRecords(catalog);
    for (const p of catalog) {
      const listing = listingOf(p), shared = sharedSku(catalog.map(listingOf), listing);
      assert.ok(exampleFor(p.name, p, catalog) === p, p.id + " kendi araması");
      const result = exampleMarket(p, now)!;
      const record = findRecord(records, listing);
      assert.ok(record, p.id + " kârlılık girdisi");
      assert.equal(record!.channel, p.channel);
      assert.equal(record!.sku, p.sku);
      assert.equal(record!.currency, p.currency);
      assert.equal(record!.purchase, examplePhysicalSpec[p.sku].unitCost, p.id + " alış maliyeti fiziki kartla aynı");
      assert.equal(shared, false, p.id);
      const link = listingLink(listing, result);
      assert.equal(link, null, p.id);
      const advice = priceAdvice({listing, record, result, target: null, link, shared});
      // Öneri hesaplanır: maliyet girdisi, piyasa veya eşleşme eksikliği gerekçesi yok.
      assert.ok(advice.currentProfit !== null && advice.floor !== null, p.id + ": " + advice.reasons.join(" "));
      assert.ok(!advice.reasons.some(r => /girdisi yok|eşleşmesi belirsiz|Yeterli doğrulanmış/.test(r)), p.id + ": " + advice.reasons.join(" "));
      if (advice.action === "review") reviewed.push(p.id);
      const physicalCost = linkedPhysical(p, w.physical)?.unitCost ?? null;
      assert.equal(physicalCost, examplePhysicalSpec[p.sku].unitCost, p.id + " fiziki bağ");
      const rebuy = rebuyScenario({listing, record, result, cost: 75000, link, shared, physicalCost});
      assert.ok(rebuy.profit !== null && rebuy.breakEven !== null, p.id + ": " + rebuy.reasons.join(" "));
      assert.equal(rebuy.physicalDiff, 75000 - physicalCost!);
    }
    return records;
  });
  assert.deepEqual(calls, []);
  assert.equal(records.length, 36);
  // "İncele" yalnızca hesaplanmış zararlı örneklerde: başabaş fiyatı en düşük doğrulanmış teklifin üstünde (gerekçeli).
  assert.deepEqual(reviewed.sort(), ["trendyol-EV-118", "trendyol-MT-116"]);
  // Mevcut örnek analizlerdeki ilanlar aynen kullanılır; gerçek veya örnek olmayan ürün girdi üretmez.
  for (const a of exampleAnalyses.filter(a => a.channel !== "manual" || a.sku === "EV-118"))
    assert.ok(records.some(r => r === a), a.id);
  assert.deepEqual(exampleProfitRecords(scenarioCatalog), []);
});
