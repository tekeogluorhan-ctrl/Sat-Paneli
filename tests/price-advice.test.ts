import { test } from "node:test";
import assert from "node:assert/strict";
import { compareOffers, serpOffers } from "../lib/commerce/market";
import { findRecord, marketRange, measure, priceAdvice, requiredSale, type PriceListing, type ProfitRecord } from "../lib/commerce/profit";

// Issue #21 senaryosu: satış 1.000,00 TL, alış 600,00, satıcı kargosu 60,00, diğer 40,00, komisyon %10 (tutarlar kuruş).
const record: ProfitRecord = {id: "r1", revision: "v1", sku: "TKM-3341", name: "Arçelik TKM 3341", channel: "trendyol", account: "Mağazam",
  currency: "TRY", sale: 100000, purchase: 60000, shipping: 6000, extra: 4000, commissionBp: 1000, units: 10};
const listing: PriceListing = {sku: "TKM-3341", name: "Arçelik TKM 3341", channel: "trendyol", account: "Mağazam", currency: "TRY", price: 100000};
const row = (position: number, source: string, price: number, title = "Arçelik TKM 3341 Telve X Türk Kahve Makinesi", delivery = "Ücretsiz kargo") =>
  ({position, title, product_id: "p" + position, source, price: "₺" + price.toLocaleString("tr-TR", {minimumFractionDigits: 2}), extracted_price: price, delivery});
const market = (query: string, rows: ReturnType<typeof row>[]) => {
  const r = compareOffers(query, "text", serpOffers(rows));
  return {currency: "TRY" as const, checkedAt: Date.UTC(2026, 11, 3, 6, 0), modelCheck: r.modelCheck, offers: r.offers};
};
const devices = (...prices: number[]) => market("Arçelik TKM 3341", prices.map((p, i) => row(i + 1, "Mağaza " + (i + 1), p)));

test("issue senaryosu: mevcut, 950,00 ve 900,00 TL birim kârları ve hedef karşılaştırması", () => {
  assert.equal(measure({...record, sale: 100000}).profit, 20000);
  assert.equal(measure({...record, sale: 95000}).profit, 15500);
  assert.equal(measure({...record, sale: 90000}).profit, 11000);
  // 150,00 TL hedef için en düşük fiyat: 944,44 TL (komisyon yuvarlaması denetlenir).
  assert.equal(requiredSale(record, 15000), 94444);
  assert.equal(measure({...record, sale: 94444}).profit, 15000);
  assert.equal(measure({...record, sale: 94443}).profit < 15000, true);
  assert.equal(requiredSale(record, 0), 77778, "başabaş");
});

test("piyasa en düşük 950,00 TL: hedef karşılanır, Düşür ve 155,00 TL birim kâr", () => {
  const advice = priceAdvice({listing, record, result: devices(950, 960, 990), target: 15000});
  assert.deepEqual([advice.action, advice.current, advice.suggested, advice.currentProfit, advice.suggestedProfit], ["lower", 100000, 95000, 20000, 15500]);
  assert.deepEqual([advice.market.count, advice.market.min, advice.market.median, advice.diffMin, advice.diffMedian], [3, 95000, 96000, 5000, 4000]);
  assert.match(advice.reasons[0], /₺950,00.*₺155,00.*karşılanıyor/);
  assert.deepEqual(advice.market.sources.map(s => s.total), [95000, 96000, 99000]);
});

test("piyasa en düşük 900,00 TL: 110,00 TL kâr hedefin altında; hedefi koruyan fiyat önerilir", () => {
  const advice = priceAdvice({listing, record, result: devices(900, 960, 990), target: 15000});
  assert.deepEqual([advice.action, advice.suggested, advice.suggestedProfit, advice.floor], ["lower", 94444, 15000, 94444]);
  assert.match(advice.reasons[0], /₺900,00.*₺110,00.*altında/);
  // Hedef daha yüksekse mevcut fiyattan inmek hedefi bozar: Koru.
  assert.equal(priceAdvice({listing, record, result: devices(900, 960, 990), target: 20000}).action, "keep");
  // Mevcut fiyatta bile hedef karşılanmıyorsa İncele.
  const low = priceAdvice({listing, record, result: devices(900, 960, 990), target: 25000});
  assert.deepEqual([low.action, low.suggested], ["review", null]);
});

test("Yükselt, Koru ve hedef girilmediğinde başabaş alt sınırı", () => {
  const raise = priceAdvice({listing, record, result: devices(1050, 1100, 1200), target: null});
  assert.deepEqual([raise.action, raise.suggested, raise.suggestedProfit], ["raise", 105000, 24500]);
  assert.ok(raise.reasons.some(r => r.includes("başabaş")));
  assert.deepEqual([priceAdvice({listing, record, result: devices(1000, 1100, 1200), target: null}).action], ["keep"]);
});

test("eksik maliyet, okunamayan fiyat ve farklı varyant tekliflerinde sayısal öneri yok", () => {
  const missing = priceAdvice({listing, record: null, result: devices(950, 960, 990), target: 15000});
  assert.deepEqual([missing.action, missing.suggested, missing.currentProfit], ["review", null, null]);
  assert.match(missing.reasons.join(" "), /Maliyet girdisi yok/);
  const noPrice = priceAdvice({listing: {...listing, price: null}, record, result: devices(950, 960, 990), target: null});
  assert.deepEqual([noPrice.action, noPrice.suggested], ["review", null]);
  // Farklı varyantlar (Pro, farklı kapasite) aralığa girmez; doğrulanmış teklif yetersiz kalır.
  const variants = market("iPhone 15 128GB", [
    row(1, "A", 30000, "Apple iPhone 15 Pro 128GB"), row(2, "B", 34000, "Apple iPhone 15 256GB"), row(3, "C", 35000, "Apple iPhone 15 128GB")]);
  const advice = priceAdvice({listing: {...listing, sku: "IP15", price: 3600000}, record: {...record, sku: "IP15"}, result: variants, target: null});
  assert.deepEqual([advice.action, advice.market.count, advice.market.min, advice.suggested], ["review", 1, 3500000, null]);
  assert.match(advice.reasons.join(" "), /Yeterli doğrulanmış teklif yok: 1 \/ 3/);
  // Genel aramada model doğrulanmadığı için İncele.
  const generic = market("Kahve makinesi", [row(1, "A", 900, "Philips EP2220 Kahve Makinesi")]);
  assert.match(priceAdvice({listing, record, result: generic, target: null}).reasons.join(" "), /eşleşmesi belirsiz/);
});

test("Arçelik TKM 3341: 1.197,00 TL yedek cezve aralığa ve öneriye girmez; yetersiz veride İncele", () => {
  const withPart = market("Arçelik TKM 3341", [
    row(1, "Trendyol", 1197, "Arçelik TKM 3341 Cezve Yedek Parça"),
    row(2, "Arçelik", 2999, "Arçelik TKM 3341 Telve X Türk Kahve Makinesi", "Kargo 90 TL"),
    row(3, "Hepsiburada", 3050), row(4, "n11", 3100)]);
  assert.deepEqual([marketRange(withPart).min, marketRange(withPart).count], [305000, 3]);
  const device = {...listing, price: 320000};
  const advice = priceAdvice({listing: device, record: {...record, sale: 320000}, result: withPart, target: null});
  assert.deepEqual([advice.action, advice.suggested, advice.market.min], ["lower", 305000, 305000]);
  assert.ok(!advice.market.sources.some(s => s.total === 119700));
  const thin = market("Arçelik TKM 3341", [row(1, "Trendyol", 1197, "Arçelik TKM 3341 Cezve Yedek Parça"), row(2, "Arçelik", 2999, undefined, "Kargo 90 TL")]);
  const review = priceAdvice({listing: device, record: {...record, sale: 320000}, result: thin, target: null});
  assert.deepEqual([review.action, review.market.count, review.market.min], ["review", 1, 308900]);
});

test("aynı SKU farklı kanal ve para biriminde: kayıtlar, adetler ve para birimleri karışmaz", () => {
  const records: ProfitRecord[] = [
    record, // Trendyol · Mağazam · TRY · 10 adet
    {...record, id: "r2", channel: "shopify", account: "Global", currency: "USD", sale: 3000, purchase: 1500, shipping: 300, extra: 100, commissionBp: 500, units: 3},
  ];
  const tr = findRecord(records, listing), us = findRecord(records, {...listing, channel: "shopify", account: "Global", currency: "USD", price: 3000});
  assert.deepEqual([tr?.id, tr?.units, tr?.currency, us?.id, us?.units, us?.currency], ["r1", 10, "TRY", "r2", 3, "USD"]);
  assert.equal(findRecord(records, {...listing, account: "Başka mağaza"}), null, "aynı kanalda başka mağaza");
  const usd = priceAdvice({listing: {...listing, channel: "shopify", account: "Global", currency: "USD", price: 3000}, record: us, result: devices(950, 960, 990), target: null});
  assert.deepEqual([usd.action, usd.currentProfit, usd.diffMin, usd.suggested], ["review", 950, null, null]);
  assert.match(usd.reasons.join(" "), /Piyasa teklifleri TRY; ürün USD/);
  // Başka kanalın kaydı verilirse kullanılmaz.
  assert.match(priceAdvice({listing, record: us, result: devices(950, 960, 990), target: null}).reasons.join(" "), /Maliyet girdisi yok/);
});
