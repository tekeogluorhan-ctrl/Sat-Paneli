import { test } from "node:test";
import assert from "node:assert/strict";
import { compareOffers, listingLink, serpOffers } from "../lib/commerce/market";
import { findRecord, marketRange, measure, priceAdvice, requiredSale, sharedSku, type PriceListing, type ProfitRecord } from "../lib/commerce/profit";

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

// ── PR #25 inceleme regresyonları ──
const full = (query: string, rows: ReturnType<typeof row>[], kind: "text" | "barcode" = "text") => {
  const r = compareOffers(query, kind, serpOffers(rows));
  return {query, kind, currency: "TRY" as const, checkedAt: 1, ...r};
};

test("inceleme: öneri seçili ürünün kendi aramasına ve varyantına bağlı; bağımsız arama ve model seçeneği İncele", () => {
  const arcelik = {...listing, name: "Arçelik TKM 3341"};
  const own = full("Arçelik TKM 3341", [row(1, "A", 950), row(2, "B", 960), row(3, "C", 990)]);
  assert.equal(listingLink(arcelik, own), null);
  assert.equal(priceAdvice({listing: arcelik, record, result: own, target: 15000, link: listingLink(arcelik, own)}).action, "lower");
  // Arçelik seçiliyken Samsung Galaxy S24 araması üç doğrulanmış teklif döndürse de öneri verilmez.
  const samsung = full("Samsung Galaxy S24", [1, 2, 3].map(i => row(i, "S" + i, 35000 + i, "Samsung Galaxy S24 Akıllı Telefon")));
  const other = priceAdvice({listing: arcelik, record, result: samsung, target: 15000, link: listingLink(arcelik, samsung)});
  assert.deepEqual([other.action, other.suggested], ["review", null]);
  assert.match(other.reasons.join(" "), /seçili ürünün adıyla yapılmadı/);
  // Ürün "iPhone 15 128GB" iken Plus/Pro seçeneğine geçilirse sorgu değişir: İncele.
  const phone = {...listing, sku: "IP15", name: "Apple iPhone 15 128GB"};
  const plus = full("Apple iPhone 15 128GB Plus", [1, 2, 3].map(i => row(i, "P" + i, 40000 + i, "Apple iPhone 15 Plus 128GB")));
  assert.match(listingLink(phone, plus)!, /adıyla yapılmadı/);
  // Ürün adında kapasite yokken arama tekliflerden 256GB seçtiyse varyant doğrulanamaz.
  const bare = {...listing, sku: "IP15", name: "Apple iPhone 15"};
  const picked = full("Apple iPhone 15", [1, 2, 3].map(i => row(i, "T" + i, 40000 + i, "Apple iPhone 15 256GB Siyah")));
  assert.match(listingLink(bare, picked)!, /arama 256GB tekliflerini karşılaştırdı/);
  // Barkod araması yalnızca ürünün barkoduyla ve doğrulanmış barkodla bağlanır.
  const coded = {...listing, barcode: "8690000000013"};
  const barcode = full("8690000000013", [row(1, "A", 950, "Arçelik TKM 3341 8690000000013"), row(2, "B", 960, "Arçelik TKM 3341 8690000000013")], "barcode");
  assert.equal(listingLink(coded, barcode), null);
  assert.match(listingLink({...coded, barcode: "8690000000020"}, barcode)!, /barkoduyla yapılmadı/);
});

test("inceleme: aynı mağazada aynı SKU'lu farklı varyantlar tek maliyete bağlanmaz; farklı mağaza ayrımı korunur", () => {
  const a = {...listing, id: "a", barcode: "111"}, b = {...listing, id: "b", barcode: "222", name: "Arçelik TKM 3341 Kırmızı"};
  const other = {...listing, id: "c", account: "Başka mağaza"}, usd = {...listing, id: "d", currency: "USD"};
  assert.equal(sharedSku([a, b, other, usd], a), true);
  assert.equal(sharedSku([a, other, usd], a), false, "farklı mağaza ve para birimi aynı SKU sayılmaz");
  const advice = priceAdvice({listing: a, record, result: devices(950, 960, 990), target: 15000, shared: true});
  assert.deepEqual([advice.action, advice.suggested], ["review", null]);
  assert.match(advice.reasons.join(" "), /aynı SKU'yu taşıyan başka bir ürün veya varyant/);
});

test("inceleme: aynı ilanın tekrarlanan satırları tek teklif sayılır", () => {
  const same = (position: number) => ({...row(position, "Mağaza A", 950), product_id: "g1", link: "https://magaza.example/urun/1"});
  const repeated = market("Arçelik TKM 3341", [same(1), same(2), same(3)]);
  const range = marketRange(repeated);
  assert.deepEqual([range.count, range.min, range.median, range.sources.length], [1, 95000, 95000, 1]);
  const advice = priceAdvice({listing, record, result: repeated, target: 15000});
  assert.deepEqual([advice.action, advice.suggested], ["review", null]);
  assert.match(advice.reasons.join(" "), /1 \/ 3/);
  // Farklı satıcılar ayrı sayılır.
  assert.equal(marketRange(market("Arçelik TKM 3341", [same(1), {...same(2), source: "Mağaza B", link: "https://b.example/1"}, {...same(3), source: "Mağaza C", link: "https://c.example/1"}])).count, 3);
});

test("inceleme: hedef kâr tabanı piyasanın üstündeyse fiyat piyasa dışına taşınmaz; İncele ve açık gerekçe", () => {
  // Mevcut 1.000,00 TL, kâr 200,00 TL; 300,00 TL hedef 1.111,11 TL ister. Piyasa 1.050,00 / 1.075,00 / 1.100,00 TL.
  const advice = priceAdvice({listing, record, result: devices(1050, 1075, 1100), target: 30000});
  assert.equal(requiredSale(record, 30000), 111111);
  assert.deepEqual([advice.action, advice.suggested, advice.currentProfit, advice.floor], ["review", null, 20000, 111111]);
  assert.match(advice.reasons[0], /₺1\.111,11 gerekir.*₺1\.050,00.*₺61,11 üzerinde/);
  assert.ok(!advice.reasons.join(" ").includes("en düşük teklif olarak kalırsınız"));
  // Taban piyasanın altındaysa Yükselt piyasanın en düşüğüne kadar.
  const raise = priceAdvice({listing, record, result: devices(1050, 1075, 1100), target: 15000});
  assert.deepEqual([raise.action, raise.suggested, raise.suggestedProfit], ["raise", 105000, 24500]);
  // Düşür dalında taban piyasanın üstündeyse gerekçe bunu söyler.
  assert.match(priceAdvice({listing, record, result: devices(900, 960, 990), target: 15000}).reasons[0], /₺944,44.*₺44,44 yüksektir/);
});

test("inceleme: geçersiz dolu hedef alanı başabaş sayılmaz; düzeltilene kadar sayısal öneri yok", () => {
  const invalid = priceAdvice({listing, record, result: devices(900, 960, 990), target: "invalid"});
  assert.deepEqual([invalid.action, invalid.suggested, invalid.currentProfit], ["review", null, 20000]);
  assert.match(invalid.reasons.join(" "), /Hedef birim kâr geçersiz/);
  assert.equal(priceAdvice({listing, record, result: devices(900, 960, 990), target: 15000}).suggested, 94444);
  assert.equal(priceAdvice({listing, record, result: devices(900, 960, 990), target: null}).suggested, 90000, "boş alan başabaş");
});

// ── PR #25 ikinci inceleme regresyonları ──
test("inceleme 2: seçili ürüne bağlanamayan aramada piyasa değerleri, farklar ve kaynaklar boş", () => {
  const arcelik = {...listing, name: "Arçelik TKM 3341"};
  const samsung = full("Samsung Galaxy S24", [1, 2, 3].map(i => row(i, "S" + i, 20000 + (i - 1) * 1000, "Samsung Galaxy S24 Akıllı Telefon")));
  const other = priceAdvice({listing: arcelik, record, result: samsung, target: null, link: listingLink(arcelik, samsung)});
  assert.deepEqual([other.action, other.current, other.market.count, other.market.min, other.market.median, other.market.sources, other.diffMin, other.diffMedian, other.suggested],
    ["review", 100000, 0, null, null, [], null, null, null]);
  assert.ok(!other.reasons.some(r => r.includes("Yeterli doğrulanmış teklif")), "gerekçe bağ kurulamamasıdır");
  // Alternatif varyant araması da aynı şekilde boş kalır.
  const phone = {...listing, sku: "IP15", name: "Apple iPhone 15 128GB"};
  const plus = full("Apple iPhone 15 128GB Plus", [1, 2, 3].map(i => row(i, "P" + i, 40000 + i, "Apple iPhone 15 Plus 128GB")));
  const alt = priceAdvice({listing: phone, record: {...record, sku: "IP15"}, result: plus, target: null, link: listingLink(phone, plus)});
  assert.deepEqual([alt.market.min, alt.market.median, alt.market.sources.length, alt.diffMin, alt.diffMedian], [null, null, 0, null, null]);
});

test("inceleme 2: ortak SKU'da maliyet kaydı hiçbir kâr hesabına katılmaz; katalog fiyatı görünür", () => {
  const advice = priceAdvice({listing: {...listing, id: "a"}, record: {...record, sale: 99000}, result: devices(950, 960, 990), target: null, shared: true});
  assert.deepEqual([advice.action, advice.current, advice.currentProfit, advice.suggestedProfit, advice.suggested], ["review", 100000, null, null, null]);
  assert.ok(!advice.reasons.some(r => r.includes("Kârlılık kaydındaki satış fiyatı")), "kayıttaki satış fiyatı gerekçesi yok");
  assert.ok(!advice.reasons.some(r => r.includes("Maliyet girdisi yok")));
  assert.match(advice.reasons.join(" "), /aynı SKU'yu taşıyan başka bir ürün veya varyant/);
});

test("inceleme 2: aynı satıcı bağlantısı farklı Google ürün kimlikleriyle gelse de tek teklif", () => {
  const same = (position: number) => ({...row(position, "Mağaza A", 950), product_id: "g" + position, link: "https://example.com/ayni-ilan"});
  const repeated = market("Arçelik TKM 3341", [same(1), same(2), same(3)]);
  assert.deepEqual([marketRange(repeated).count, marketRange(repeated).sources.length], [1, 1]);
  const advice = priceAdvice({listing, record, result: repeated, target: 15000});
  assert.deepEqual([advice.action, advice.suggested], ["review", null]);
  // Doğrudan bağlantı yoksa Google ürün kimliği yedek kimliktir: farklı kimlikler ayrı teklif.
  const noLink = market("Arçelik TKM 3341", [1, 2, 3].map(i => ({...row(i, "Mağaza A", 950), product_id: "g" + i})));
  assert.equal(marketRange(noLink).count, 3);
});

test("#127: maliyet kaydı yetkisi olmayan üyede öneri birim kâr hesaplamaz, piyasa karşılaştırması aynı kalır; yetkili öneri değişmez", () => {
  const result = devices(950, 960, 990);
  const authorized = priceAdvice({listing, record, result, target: 15000});
  const restricted = priceAdvice({listing, record: null, result, target: 15000});
  assert.deepEqual([authorized.action, authorized.suggested, authorized.suggestedProfit], ["lower", 95000, 15500], "yetkili: mevcut öneri");
  assert.deepEqual([restricted.market.min, restricted.market.median, restricted.market.count, restricted.diffMin, restricted.current],
    [authorized.market.min, authorized.market.median, authorized.market.count, authorized.diffMin, authorized.current], "piyasa karşılaştırması aynı");
  assert.deepEqual([restricted.currentProfit, restricted.suggestedProfit], [null, null], "maliyetsiz: birim kâr yok");
});
