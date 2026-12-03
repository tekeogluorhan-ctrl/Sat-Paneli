import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareOffers, serpOffers } from "../lib/commerce/market";
import { diagnoseLive, diagnoseMarket, diagnosisMarkdown, hasTarget, httpFailureMarkdown, panelOfferLimit, scrub, targetOf } from "../lib/commerce/market-diagnose";

// Temsili gizli değerler: çıktıda hiçbiri geçmemeli.
const key = "sk_test_DIAGNOSE_0123456789abcdef";
const secretBits = [key, "https://", "http://", "www.", "gshop-123", "gshop-456", "TOKEN-abc", "thumb.example", "Gizli Mağaza", "api_key"];
type Row = Record<string, unknown>;
const item = (position: number, title: string, price: string, extra: Row = {}): Row => ({
  position, title, price, extracted_price: Number(price.replace(/[^\d,]/g, "").replace(",", ".")),
  product_id: "gshop-" + (100 + position), product_link: `https://www.google.com.tr/shopping/product/${position}?gl=tr`,
  link: `https://satici.example/urun-${position}?ref=x`, immersive_product_page_token: "TOKEN-abc" + position,
  serpapi_product_api: `https://serpapi.com/search.json?engine=google_product&api_key=${key}`,
  source: "Gizli Mağaza", source_icon: "https://thumb.example/i.png", thumbnail: "https://thumb.example/t.jpg", ...extra,
});
const response = (q: string, shopping: Row[], extra: Row = {}): Row => ({
  search_metadata: {id: "abc", status: "Success", json_endpoint: `https://serpapi.com/searches/abc.json`, raw_html_file: "https://serpapi.com/x.html"},
  search_parameters: {engine: "google_shopping", q, gl: "tr", hl: "tr", google_domain: "google.com.tr", device: "desktop", api_key: key},
  search_information: {query_displayed: q, shopping_results_state: "Results for exact spelling", total_results: 40},
  shopping_results: shopping, filters: [{type: "Fiyat", options: [{text: "x", serpapi_link: `https://serpapi.com/?api_key=${key}`}]}], ...extra,
});
const allText = (d: ReturnType<typeof diagnoseMarket>) => JSON.stringify(d) + diagnosisMarkdown(d);

test("hedef model: marka sonrası model kodu; M17 ≠ M170, iPhone 15 ≠ iPhone 150", () => {
  assert.equal(targetOf("Arçelik TKM 3341 Türk Kahve Makinesi"), "TKM 3341");
  assert.equal(targetOf("Apple iPhone 15 128GB"), "iPhone 15");
  assert.equal(targetOf("Mipo M17 128 GB"), "M17");
  assert.ok(hasTarget("Arçelik TKM3341 Telve-X", "TKM 3341"));
  assert.ok(hasTarget("Mipo M17 128 Gb", "M17"));
  assert.ok(!hasTarget("Mipo M170 128 GB", "M17"));
  assert.ok(!hasTarget("Apple iPhone 150", "iPhone 15"));
  assert.ok(hasTarget("APPLE iPhone 15 PLUS", "iPhone 15"), "hedef geçer; varyant ayrımı panel gerekçesinde görünür");
});

test("Arçelik (#27 canlı başlıkları): hedef model sağlayıcı yanıtında yok; 40/40 benzer gerekçesiyle ayrılır", () => {
  const q = "Arçelik TKM 3341 Türk Kahve Makinesi";
  const d = diagnoseMarket(q, response(q, [
    item(1, "Elektrikli - 527 - Cam Kahve Makinesi 650w 0.5 Litre Kapasiteli Türk - Shophnrl - Kahvesi Makinesi Cam", "₺1.941,00"),
    item(2, "Philips 8000 Serisi LatteGo Pro EP8757/20 Tam Otomatik Espresso Makinesi", "₺68.799,00"),
    item(3, "Vestel Sade S915 Türk Kahve Makinesi", "₺7.499,00"),
    item(4, "Nespresso Essenza Mini C30 Kahve Makinesi", "₺9.499,00"),
  ]), [key]);
  assert.equal(d.stage, "Hedef model sağlayıcı yanıtında yok");
  assert.deepEqual([d.counts.provider, d.counts.normalized, d.counts.targetProvider, d.counts.groups], [4, 4, 0, {Benzer: 4}]);
  assert.ok(d.rows.every(r => r.reason === "Model eşleşmesi doğrulanamadı" && r.shipping === "Kargo bilgisi eksik" && r.delivery === null));
  assert.equal(d.target, "TKM 3341");
});

test("Apple: hedef model var, 128 GB başlıkta yok → kapasite aşaması; Mipo M17 Apple sorgusunda hedef sayılmaz", () => {
  const q = "Apple iPhone 15 128GB";
  const d = diagnoseMarket(q, response(q, [
    item(1, "Omix X5 128 Gb", "₺10.996,00"), item(5, "Mipo M17 128 Gb", "₺7.500,00"),
    item(20, "Apple iPhone 15", "₺58.409,51"), item(36, "APPLE iPhone 16", "₺63.239,07"),
  ]), [key]);
  assert.equal(d.stage, "Hedef model var; aranan kapasite başlıkta yok veya farklı");
  const iphone = d.rows.find(r => r.position === 20)!;
  assert.deepEqual([iphone.target, iphone.capacity, iphone.group, iphone.reason], [true, "missing", "Benzer", "Depolama kapasitesi doğrulanamadı"]);
  const mipo = d.rows.find(r => r.position === 5)!;
  assert.deepEqual([mipo.target, mipo.capacity], [false, "yes"]);
  assert.equal(d.counts.targetProvider, 1);
});

test("hedef model ve kapasite varsa dönüştürme ve eşleşme ayrı görünür: kabul edilen ve kuralla elenen", () => {
  const q = "Apple iPhone 15 128GB";
  const ok = diagnoseMarket(q, response(q, [item(1, "Apple iPhone 15 128 GB Siyah", "₺47.679,00", {delivery: "Ücretsiz kargo"})]), [key]);
  assert.equal(ok.stage, "Hedef model karşılaştırmaya girdi");
  assert.deepEqual([ok.rows[0].group, ok.rows[0].reason, ok.rows[0].delivery, ok.rows[0].shipping, ok.rows[0].capacity], ["Karşılaştırılabilir", null, "Ücretsiz kargo", "Ücretsiz", "yes"]);
  const ruled = diagnoseMarket(q, response(q, [item(1, "iPhone 15 128GB Mavi MTP43TU/A", "₺47.999,00")]), [key]);
  assert.equal(ruled.stage, "Hedef model ve kapasite var; eşleşme kuralı eliyor (gerekçeye bakın)");
  assert.equal(ruled.rows[0].reason, "Model eşleşmesi doğrulanamadı");
  const mipo = diagnoseMarket("Mipo M17 128 GB", response("Mipo M17 128 GB", [item(1, "Mipo M17 4 GB 128 GB Gri", "₺6.060,00")]), [key]);
  assert.deepEqual([mipo.rows[0].capacity, mipo.rows[0].reason], ["yes", "Farklı depolama kapasitesi"]);
});

test("hedef yalnızca panelin okumadığı dizideyse ayrı aşama; shopping_results yoksa doğrulanamadı", () => {
  const q = "Mipo M17 128 GB";
  const d = diagnoseMarket(q, response(q, [item(1, "Omix X5 128 Gb", "₺10.996,00")], {
    categorized_shopping_results: [{title: "Telefonlar", shopping_results: [item(1, "Mipo M17 128 GB Gri", "₺7.050,00")]}],
    inline_shopping_results: [item(1, "Mipo M17 128 GB Gri", "₺7.050,00")],
  }), [key]);
  assert.equal(d.stage, "Hedef model yalnızca panelin okumadığı dizide");
  assert.deepEqual(d.lists, {shopping_results: 1, "categorized_shopping_results[0].shopping_results": 1, inline_shopping_results: 1});
  assert.ok(d.rows.filter(r => r.list !== "shopping_results").every(r => r.group === null && r.target));
  const empty = diagnoseMarket(q, {search_metadata: {status: "Success"}});
  assert.equal(empty.stage, "Sağlayıcı yanıtında shopping_results yok");
  assert.deepEqual([empty.echoed, empty.information], ["doğrulanamadı", "doğrulanamadı"]);
});

test("çıktıda anahtar, URL, bağlantı, ürün kimliği, belirteç, görsel ve mağaza adı yok; yalnızca beyaz liste", () => {
  const q = "Apple iPhone 15 128GB";
  const d = diagnoseMarket(q, response(q, [
    item(1, `Apple iPhone 15 128 GB https://satici.example/x api_key=${key}`, "₺47.679,00", {delivery: `Kargo bilgisi: www.kargo.example ${key}`}),
  ]), [key]);
  const out = allText(d);
  for (const bit of secretBits) assert.ok(!out.includes(bit), `${bit} çıktıda geçmemeli`);
  assert.deepEqual(Object.keys(d.echoed), ["engine", "q", "gl", "hl", "google_domain", "device"]);
  assert.deepEqual(Object.keys(d.rows[0]).sort(), ["capacity", "delivery", "group", "list", "position", "price", "reason", "shipping", "target", "title"]);
  assert.equal(d.rows[0].title, "Apple iPhone 15 128 GB [bağlantı] [gizli]");
  assert.deepEqual(d.sent, {engine: "google_shopping", gl: "tr", hl: "tr", google_domain: "google.com.tr", q});
  assert.equal(scrub(`a\u0000b ${key}`, [key]), "a b [gizli]");
});

// ── PR #31 inceleme regresyonları ──

test("yorum 1: tam eşleşmede kargo eksikse ilan fiyatı karşılaştırılabilir; kural aşaması yalnızca gerçek retle; fiyat/para birimi ayrı", () => {
  const q = "Apple iPhone 15 128GB";
  const shippingless = diagnoseMarket(q, response(q, [item(1, "Apple iPhone 15 128 GB Siyah", "₺47.679,00")]), [key]);
  assert.deepEqual([shippingless.rows[0].group, shippingless.rows[0].reason, shippingless.rows[0].shipping],
    ["Karşılaştırılabilir (kargo eksik)", null, "Kargo bilgisi eksik"]);
  assert.equal(shippingless.stage, "Hedef model eşleşti; kargo bilgisi eksik (ilan fiyatı karşılaştırılabilir)");
  assert.equal(shippingless.counts.targetCompared, 1);
  const usd = diagnoseMarket(q, response(q, [item(1, "Apple iPhone 15 128 GB Siyah", "$799.00")]), [key]);
  assert.deepEqual([usd.rows[0].group, usd.stage], ["Başka para birimi", "Hedef model eşleşti; teklif başka para biriminde"]);
  const bare = diagnoseMarket(q, response(q, [item(1, "Apple iPhone 15 128 GB Siyah", "47.679,00")]), [key]);
  assert.deepEqual([bare.rows[0].group, bare.stage], ["Para birimi belirsiz", "Hedef model eşleşti; para birimi belirsiz"]);
  const priceless = diagnoseMarket(q, response(q, [{position: 1, title: "Apple iPhone 15 128 GB Siyah"}]), [key]);
  assert.deepEqual([priceless.rows[0].group, priceless.stage], ["Fiyatsız", "Hedef model eşleşti; teklif fiyatsız"]);
  // Gerçek ret: panel aynı satırı "Benzer" ve gerekçeyle ayırır.
  const ruled = diagnoseMarket(q, response(q, [item(1, "Apple iPhone 15 Pro 128 GB", "₺60.000,00", {delivery: "Ücretsiz kargo"})]), [key]);
  assert.deepEqual([ruled.rows[0].group, ruled.rows[0].reason, ruled.stage],
    ["Benzer", "Farklı model veya varyant", "Hedef model ve kapasite var; eşleşme kuralı eliyor (gerekçeye bakın)"]);
});

test("yorum 2: shopping_results yokken hedef alternatif dizideyse 'yalnızca panelin okumadığı dizide'", () => {
  const q = "Mipo M17 128 GB";
  const body = {search_metadata: {status: "Success"}, inline_shopping_results: [item(1, "Mipo M17 128 GB Gri", "₺7.050,00")]};
  const d = diagnoseMarket(q, body, [key]);
  assert.equal(d.stage, "Hedef model yalnızca panelin okumadığı dizide");
  assert.deepEqual([d.counts.provider, d.counts.targetOther, d.lists], [0, 1, {inline_shopping_results: 1}]);
  const none = diagnoseMarket(q, {search_metadata: {status: "Success"}, inline_shopping_results: [item(1, "Omix X5 128 Gb", "₺10.996,00")]});
  assert.equal(none.stage, "Sağlayıcı yanıtında shopping_results yok");
});

test("yorum 3: shopping_results yalnızca fiyatsız tekliflerse hedef sayılır ve 'Fiyatsız' grubu görünür", () => {
  const q = "Mipo M17 128 GB";
  const d = diagnoseMarket(q, {search_metadata: {status: "Success"}, shopping_results: [{position: 1, title: "Mipo M17 128 GB Gri"}, {position: 2, title: "Omix X5 128 Gb"}]});
  assert.deepEqual(d.lists, {shopping_results: 2});
  assert.deepEqual([d.counts.provider, d.counts.normalized, d.counts.targetProvider, d.counts.groups], [2, 2, 1, {Fiyatsız: 2}]);
  assert.deepEqual([d.rows[0].group, d.rows[0].target], ["Fiyatsız", true]);
  assert.equal(d.stage, "Hedef model eşleşti; teklif fiyatsız");
});

test("yorum 4: aynı position'lı iki teklifin grubu ve gerekçesi kendi ham satırına bağlanır", () => {
  const q = "Apple iPhone 15 128GB";
  const shopping = [
    item(7, "Apple iPhone 15 128 GB Siyah", "₺47.679,00", {delivery: "Ücretsiz kargo", product_id: "same"}),
    item(7, "Apple iPhone 15 Pro 128 GB Siyah", "₺60.000,00", {delivery: "Ücretsiz kargo", product_id: "same"}),
  ];
  const d = diagnoseMarket(q, response(q, shopping), [key]);
  assert.deepEqual(d.rows.map(r => [r.position, r.group, r.reason]), [
    [7, "Karşılaştırılabilir", null], [7, "Benzer", "Farklı model veya varyant"]]);
  // Panelin kendi grupları da bir karşılaştırılabilir, bir benzer.
  const panel = compareOffers(q, "text", serpOffers(shopping)).offers.map(o => o.group).sort();
  assert.deepEqual(panel, ["similar", "verified"]);
  assert.deepEqual(d.counts.groups, {Karşılaştırılabilir: 1, Benzer: 1});
  assert.equal(d.stage, "Hedef model karşılaştırmaya girdi");
});

test("panel sınırı ve nesne olmayan öğe: ham satır panelle aynı taslağa bağlanır, sınır dışı satır grupsuz kalır", () => {
  const q = "Mipo M17 128 GB";
  const filler = Array.from({length: panelOfferLimit}, (_, i) => item(i + 1, "Omix X5 128 Gb", "₺10.996,00"));
  const d = diagnoseMarket(q, response(q, ["bozuk" as unknown as Row, ...filler, item(61, "Mipo M17 128 GB Gri", "₺7.050,00")]), [key]);
  assert.equal(serpOffers([...filler, {}]).length, panelOfferLimit, "serpOffers sınırı ile aynı");
  assert.equal(d.counts.normalized, panelOfferLimit);
  const last = d.rows.find(r => r.position === 61)!;
  assert.deepEqual([last.target, last.group], [true, null]);
  assert.equal(d.stage, "Hedef model dönüştürmede kayboluyor");
});

// Temsili gizli değerler: sorgu, başlık ve kargo metnine yerleştirilir.
const leakyQuery = `Apple iPhone 15 128GB ${key} https://evil.example/q?a=1 Gizli Mağaza`;
const leakyBody = () => response("Apple iPhone 15 128GB", [
  item(1, "Apple iPhone 15 128 GB Siyah · Gizli Mağaza satici.example.com.tr", "₺47.679,00",
    {delivery: `GİZLİ MAĞAZA ile ücretsiz kargo www.kargo.example ${key}`}),
  item(2, "Apple iPhone 15 Pro 128 GB", "₺60.000,00", {source: "Başka Satıcı Ltd", delivery: "Başka Satıcı Ltd teslimatı"}),
], {search_information: {query_displayed: leakyQuery, total_results: 2}});
const leaks = (out: string) => [key, "http", "www.", "example", "Gizli Mağaza", "GİZLİ MAĞAZA", "Başka Satıcı", "api_key", "?a=1"].filter(bit => out.includes(bit));

test("yorum 5: başarılı raporda sorgu, başlık ve kargo metnindeki anahtar, URL, bağlantı ve mağaza adı maskelenir; hesap özgün veriyle", () => {
  // Sızdıran sorgu: her alan maskeli.
  const leaky = diagnoseMarket(leakyQuery, leakyBody(), [key]);
  assert.deepEqual(leaks(allText(leaky)), []);
  assert.equal(leaky.sent.q, "Apple iPhone 15 128GB [gizli] [bağlantı] [mağaza]");
  assert.equal(leaky.query, leaky.sent.q);
  assert.equal(leaky.information !== "doğrulanamadı" && leaky.information.query_displayed, leaky.sent.q);
  // Normal sorgu, sızdıran başlık ve kargo metni: çıktı maskeli, hesap özgün metinle.
  const d = diagnoseMarket("Apple iPhone 15 128GB", leakyBody(), [key]);
  assert.deepEqual(leaks(allText(d)), []);
  assert.equal(d.rows[0].title, "Apple iPhone 15 128 GB Siyah · [mağaza] [bağlantı]");
  assert.equal(d.rows[0].delivery, "[mağaza] ile ücretsiz kargo [bağlantı] [gizli]");
  assert.equal(d.rows[1].delivery, "[mağaza] teslimatı");
  // Panel kargoyu özgün metinden okudu ("ücretsiz kargo"); hedef ve kapasite özgün başlıktan.
  assert.deepEqual([d.rows[0].target, d.rows[0].capacity, d.rows[0].group, d.rows[0].shipping], [true, "yes", "Karşılaştırılabilir", "Ücretsiz"]);
  assert.equal(d.stage, "Hedef model karşılaştırmaya girdi");
  assert.equal(scrub("Gizli Mağaza A.Ş.", [], 200, ["Gizli Mağaza", "Gizli Mağaza A.Ş."]), "[mağaza]");
  assert.equal(scrub("GİZLİ MAĞAZA ve gizli mağaza", [], 200, ["Gizli Mağaza"]), "[mağaza] ve [mağaza]");
});

test("yorum 5: CLI HTTP hata çıktısı ve canlı yol ağsız; anahtar, URL ve mağaza adı yok, hata gövdesi okunmaz", async () => {
  assert.equal(httpFailureMarkdown(0, 3, 500), "## Sorgu 1/3\n\n- Sağlayıcı HTTP 500 döndürdü; teşhis yapılamadı.");
  const urls: string[] = [];
  const fake = (async (url: URL | RequestInfo) => {
    urls.push(String(url));
    return urls.length === 1 ? Response.json({error: `Invalid api_key ${key} https://serpapi.com/x`}, {status: 401}) : Response.json(leakyBody());
  }) as typeof fetch;
  const parts = await diagnoseLive([leakyQuery, leakyQuery], key, fake);
  assert.equal(parts.length, 2);
  assert.equal(parts[0], "## Sorgu 1/2\n\n- Sağlayıcı HTTP 401 döndürdü; teşhis yapılamadı.");
  assert.deepEqual(leaks(parts.join("\n")), []);
  // İstek panelle aynı parametrelerle gitti (anahtar yalnızca istekte).
  const sent = new URL(urls[0]);
  assert.deepEqual([sent.searchParams.get("engine"), sent.searchParams.get("gl"), sent.searchParams.get("hl"), sent.searchParams.get("api_key")], ["google_shopping", "tr", "tr", key]);
});

test("yorum 5: CLI --input çıktısı ağsız çalışır ve maskelidir", () => {
  const dir = mkdtempSync(join(tmpdir(), "teshis-"));
  try {
    const file = join(dir, "yanit.json");
    writeFileSync(file, JSON.stringify(leakyBody()));
    const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/market-diagnose.ts", "--input", file, leakyQuery],
      {encoding: "utf8", env: {...process.env, SERPAPI_API_KEY: key}});
    assert.match(out, /\*\*Aşama:\*\* /);
    assert.deepEqual(leaks(out), []);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

// ── PR #31 ikinci inceleme regresyonları ──

test("yorum 6: bölünemez/dar boşluk ve ayrışık harfle yazılan bilinen mağaza adı başlıkta ve kargo metninde maskelenir", () => {
  const q = "Apple iPhone 15 128GB";
  const nbsp = "Örnek Mağaza", narrow = "Örnek Mağaza", decomposed = "Örnek Mağaza";
  const d = diagnoseMarket(q, response(q, [
    item(1, `Apple iPhone 15 128 GB Siyah ${nbsp}`, "₺47.679,00", {source: "Örnek Mağaza", delivery: `${narrow} ile ücretsiz kargo`}),
    item(2, `Apple iPhone 15 Pro 128 GB ${decomposed}`, "₺60.000,00", {source: "Başka Satıcı", delivery: "Başka  Satıcı​ teslimatı"}),
  ]), [key]);
  const out = allText(d);
  for (const bit of ["Örnek", "Örnek", "Mağaza", "Mağaza", "Başka", " ", " ", "​"]) assert.ok(!out.includes(bit), `${JSON.stringify(bit)} çıktıda geçmemeli`);
  assert.deepEqual(d.rows.map(r => [r.title, r.delivery]), [
    ["Apple iPhone 15 128 GB Siyah [mağaza]", "[mağaza] ile ücretsiz kargo"],
    ["Apple iPhone 15 Pro 128 GB [mağaza]", "[mağaza] teslimatı"],
  ]);
  // Hesap özgün metinle: panel kargoyu okudu, hedef ve kapasite doğru.
  assert.deepEqual([d.rows[0].group, d.rows[0].shipping, d.rows[0].target, d.rows[0].capacity], ["Karşılaştırılabilir", "Ücretsiz", true, "yes"]);
  // Mağaza adı source alanında bölünemez boşlukla, metinde normal boşlukla da eşleşir.
  assert.equal(scrub("Satıcı: Örnek Mağaza", [], 200, [nbsp]), "Satıcı: [mağaza]");
});

test("yorum 7: bilinmeyen dizi adı güvenli rapor adı alır; dizi özeti ve teklif tablosu aynı adı kullanır, anahtar iki yerde de yok", () => {
  const q = "Mipo M17 128 GB";
  const d = diagnoseMarket(q, response(q, [item(1, "Omix X5 128 Gb", "₺10.996,00")], {
    [`${key}_results`]: [item(1, "Mipo M17 128 GB Gri", "₺7.050,00")],
    "Gizli Mağaza https://evil.example/x": [item(2, "Mipo M17 128 GB Siyah", "₺7.100,00")],
    inline_shopping_results: [item(3, "Mipo M17 128 GB Mavi", "₺7.200,00")],
    categorized_shopping_results: [{title: "Telefonlar", shopping_results: [item(4, "Mipo M17 128 GB Beyaz", "₺7.300,00")]}],
  }), [key]);
  // Güvenilir şema adları ve iç içe indeks korunur; bilinmeyen adlar yanıttaki sırayla numaralanır.
  assert.deepEqual(d.lists, {
    shopping_results: 1, "bilinmeyen-dizi-1": 1, "bilinmeyen-dizi-2": 1, inline_shopping_results: 1,
    "categorized_shopping_results[0].shopping_results": 1,
  });
  assert.deepEqual(d.rows.map(r => r.list), Object.keys(d.lists), "teklif tablosu dizi özetiyle aynı adı kullanır");
  assert.equal(d.counts.targetOther, 4);
  const markdown = diagnosisMarkdown(d);
  assert.deepEqual(leaks(allText(d)), []);
  // Markdown'da dizi özeti satırı ve teklif tablosu satırı aynı güvenli adı taşır; temsili anahtar ikisinde de yok.
  const summary = markdown.split("\n").find(l => l.startsWith("- Yanıttaki ürün dizileri:"))!;
  const tableRows = markdown.split("\n").filter(l => l.startsWith("| bilinmeyen-dizi-"));
  assert.ok(summary.includes("bilinmeyen-dizi-1=1") && summary.includes("bilinmeyen-dizi-2=1"));
  assert.deepEqual(tableRows.map(l => l.split(" | ")[0]), ["| bilinmeyen-dizi-1", "| bilinmeyen-dizi-2"]);
  for (const line of [summary, ...tableRows]) assert.ok(!line.includes(key) && !line.includes("sk_test"), "anahtar dizi adında geçmemeli");
});

test("yorum 8: kargo metnindeki göreli Markdown bağlantısının hedefi rapora taşınmaz ve bağlantı etkin kalmaz", () => {
  const q = "Apple iPhone 15 128GB";
  const d = diagnoseMarket(q, response(q, [
    item(1, "Apple iPhone 15 128 GB Siyah", "₺47.679,00", {delivery: "Ücretsiz kargo [Kargo bilgisi](/kargo)"}),
    item(2, "Apple iPhone 15 128 GB Mavi [Gizli Mağaza](/magaza \"başlık\")", "₺47.999,00",
      {delivery: "Teslimat ![simge](./i.png) [ayrıntı][r] <kargo/takip> [r]: /takip"}),
  ]), [key]);
  assert.deepEqual(d.rows.map(r => [r.title, r.delivery]), [
    ["Apple iPhone 15 128 GB Siyah", "Ücretsiz kargo Kargo bilgisi"],
    ["Apple iPhone 15 128 GB Mavi [mağaza]", "Teslimat simge ayrıntı"],
  ]);
  const markdown = diagnosisMarkdown(d);
  for (const bit of ["/kargo", "/magaza", "./i.png", "/takip", "kargo/takip", "](", "<"]) assert.ok(!markdown.includes(bit), `${bit} raporda geçmemeli`);
  // Kalan köşeli parantezler ve Markdown işaretleri düz metin olarak kaçışlanır.
  assert.ok(markdown.includes("Apple iPhone 15 128 GB Mavi \\[mağaza\\]"));
  assert.ok(markdown.includes("| Ücretsiz kargo Kargo bilgisi |"));
  assert.equal(scrub("[a [b](/y) c](/x) d](/z)"), "a b c d]");
  assert.deepEqual(leaks(allText(d)), []);
});

test("yorum 9: iç içe dengeli parantezli Markdown ve göreli href'li HTML bağlantısında etiket kalır, hedef yol tam Markdown raporunda yok", () => {
  const q = "Apple iPhone 15 128GB";
  const d = diagnoseMarket(q, response(q, [
    item(1, "Apple iPhone 15 128 GB Siyah [Ürün sayfası](/urun/(renk(siyah)(128))/detay)", "₺47.679,00",
      {delivery: "Ücretsiz kargo [Kargo bilgisi](/kargo/(bolge(ic(anadolu)))/sure \"başlık\")"}),
    item(2, "Apple iPhone 15 128 GB Mavi", "₺47.999,00",
      {delivery: "Ücretsiz kargo <a href=\"/kargo/takip?no=1\">Kargo takibi</a> ve <A HREF='./iade'>İade koşulları</A> <img src=\"../g/i.png\">"}),
    item(3, "Apple iPhone 15 128 GB Beyaz <a href=/magaza/gizli>Satıcı sayfası</a>", "₺48.100,00",
      {delivery: "Ücretsiz kargo [Detay] (/a(b)c) [yarım](/kapanmayan(yol"}),
  ]), [key]);
  assert.deepEqual(d.rows.map(r => [r.title, r.delivery]), [
    ["Apple iPhone 15 128 GB Siyah Ürün sayfası", "Ücretsiz kargo Kargo bilgisi"],
    ["Apple iPhone 15 128 GB Mavi", "Ücretsiz kargo Kargo takibi ve İade koşulları"],
    ["Apple iPhone 15 128 GB Beyaz Satıcı sayfası", "Ücretsiz kargo Detay yarım"],
  ]);
  // Hesap özgün metinle: hedef ve kapasite bulunur, kargo metni panelce okunur.
  assert.deepEqual(d.rows.map(r => [r.target, r.capacity]), Array(3).fill([true, "yes"]));
  assert.deepEqual(d.rows.map(r => r.shipping), ["Ücretsiz", "Koşullu ücretsiz", "Ücretsiz"]);
  const markdown = diagnosisMarkdown(d);
  for (const bit of ["/urun", "renk", "siyah)", "/kargo", "bolge", "anadolu", "/sure", "takip?no", "./iade", "../g", "i.png", "/magaza", "gizli",
    "/a(", "kapanmayan", "href", "HREF", "src", "<", ">", "](", "\\]\\("]) assert.ok(!markdown.includes(bit), `${bit} raporda geçmemeli`);
  // Tam tablo satırları: görünür etiketler var, hedef yollar yok.
  assert.deepEqual(markdown.split("\n").filter(l => l.startsWith("| shopping\\_results |")), [
    "| shopping\\_results | 1 | Apple iPhone 15 128 GB Siyah Ürün sayfası | ₺47.679,00 | Ücretsiz kargo Kargo bilgisi | Ücretsiz | Benzer | Ek model kodu doğrulanamadı | evet | yes |",
    "| shopping\\_results | 2 | Apple iPhone 15 128 GB Mavi | ₺47.999,00 | Ücretsiz kargo Kargo takibi ve İade koşulları | Koşullu ücretsiz | Karşılaştırılabilir \\(kargo eksik\\) | — | evet | yes |",
    "| shopping\\_results | 3 | Apple iPhone 15 128 GB Beyaz Satıcı sayfası | ₺48.100,00 | Ücretsiz kargo Detay yarım | Ücretsiz | Karşılaştırılabilir | — | evet | yes |",
  ]);
  assert.deepEqual(leaks(allText(d)), []);
});

test("yorum 10: kısa mağaza adı bağımsız kelime olarak maskelenir; daha uzun kelime ve ürün kodu içindeki eşleşme korunur", () => {
  const q = "Mipo M17 128 GB";
  const d = diagnoseMarket(q, response(q, [
    item(1, "Mipo M17 128 GB Gri XY-200 uyumlu", "₺7.050,00", {source: "XY", delivery: "XY ile ücretsiz kargo; xy. teslimat (XY)"}),
    item(2, "Mipo M17 128 GB Siyah XYZ kılıf", "₺7.100,00", {source: "Ab", delivery: "AB/XY-3 kod, aXY ve AB teslimatı"}),
    item(3, "Mipo M17 128 GB Mavi", "₺7.200,00", {source: "M1", delivery: "M1 kargo, M17 değil"}),
  ]), [key]);
  assert.deepEqual(d.rows.map(r => [r.title, r.delivery]), [
    ["Mipo M17 128 GB Gri XY-200 uyumlu", "[mağaza] ile ücretsiz kargo; [mağaza]. teslimat ([mağaza])"],
    ["Mipo M17 128 GB Siyah XYZ kılıf", "AB/XY-3 kod, aXY ve [mağaza] teslimatı"],
    ["Mipo M17 128 GB Mavi", "[mağaza] kargo, M17 değil"],
  ]);
  // Hesap özgün metinle: hedef model ve kapasite bulunur.
  assert.deepEqual(d.rows.map(r => [r.target, r.capacity]), Array(3).fill([true, "yes"]));
  const markdown = diagnosisMarkdown(d);
  // Tam tablo satırları: kısa ad maskeli, ürün kodu ve uzun kelime yerinde.
  assert.deepEqual(markdown.split("\n").filter(l => l.startsWith("| shopping\\_results |")), [
    "| shopping\\_results | 1 | Mipo M17 128 GB Gri XY-200 uyumlu | ₺7.050,00 | \\[mağaza\\] ile ücretsiz kargo; \\[mağaza\\]. teslimat \\(\\[mağaza\\]\\) | Ücretsiz | Benzer | Uyumlu yedek parça veya aksesuar | evet | yes |",
    "| shopping\\_results | 2 | Mipo M17 128 GB Siyah XYZ kılıf | ₺7.100,00 | AB/XY-3 kod, aXY ve \\[mağaza\\] teslimatı | Kargo bilgisi eksik | Benzer | Ürün türü doğrulanamadı | evet | yes |",
    "| shopping\\_results | 3 | Mipo M17 128 GB Mavi | ₺7.200,00 | \\[mağaza\\] kargo, M17 değil | Kargo bilgisi eksik | Karşılaştırılabilir \\(kargo eksik\\) | — | evet | yes |",
  ]);
  // Tam raporda kısa mağaza adları bağımsız kelime olarak geçmez; ürün kodları ve uzun kelimeler yerinde.
  const standalone = (w: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?<![\\p{L}\\p{N}][-_/.+])${w}(?![\\p{L}\\p{N}])(?![-_/.+][\\p{L}\\p{N}])`, "iu");
  for (const word of ["XY", "AB", "M1"]) assert.ok(!standalone(word).test(markdown), `${word} raporda bağımsız geçmemeli`);
  for (const code of ["XY-200", "XYZ", "AB/XY-3", "aXY", "M17"]) assert.ok(markdown.includes(code), `${code} korunmalı`);
  assert.equal(scrub("İŞ teslimatı, iş, işler", [], 200, ["iş"]), "[mağaza] teslimatı, [mağaza], işler");
});

test("yorum 11: düz e-posta adresi ve mailto: bağlantısı tam Markdown raporunda yok; ürün kodu ve fiyat korunur", () => {
  const q = "Mipo M17 128 GB";
  const mail = "destek.ekibi+tr@ornek-satici.com.tr", other = "Satış@örnek-mağaza.net";
  const d = diagnoseMarket(q, response(q, [
    item(1, `Mipo M17 128 GB Gri M17-128GB sorular: ${mail}`, "₺7.050,00",
      {delivery: `Ücretsiz kargo; iletişim mailto:${mail}?subject=Sipari%C5%9F ve <mailto:${other}>`}),
    item(2, "Mipo M17 128 GB Siyah AB-12@2x", "₺7.100,00",
      {delivery: `Ücretsiz kargo [E-posta gönder](mailto:${mail}) <a href="MAILTO:${other}">Yaz</a> ${other.toUpperCase()}`}),
  ]), [key]);
  assert.deepEqual(d.rows.map(r => [r.title, r.price, r.delivery]), [
    ["Mipo M17 128 GB Gri M17-128GB sorular: [e-posta]", "₺7.050,00", "Ücretsiz kargo; iletişim [e-posta] ve"],
    ["Mipo M17 128 GB Siyah AB-12@2x", "₺7.100,00", "Ücretsiz kargo E-posta gönder Yaz [e-posta]"],
  ]);
  // Hesap özgün metinle: hedef ve kapasite bulunur, kargo metni panelce okunur.
  assert.deepEqual(d.rows.map(r => [r.target, r.capacity]), Array(2).fill([true, "yes"]));
  assert.ok(d.rows.every(r => r.shipping && r.shipping !== "Kargo bilgisi eksik"));
  const markdown = diagnosisMarkdown(d);
  assert.deepEqual(markdown.split("\n").filter(l => l.startsWith("| shopping\\_results |")).map(l => l.split(" | ").slice(2, 5).join(" | ")), [
    "Mipo M17 128 GB Gri M17-128GB sorular: \\[e-posta\\] | ₺7.050,00 | Ücretsiz kargo; iletişim \\[e-posta\\] ve",
    "Mipo M17 128 GB Siyah AB-12@2x | ₺7.100,00 | Ücretsiz kargo E-posta gönder Yaz \\[e-posta\\]",
  ]);
  for (const bit of ["destek", "ekibi", "ornek-satici", "örnek-mağaza", "Satış@", "SATIŞ", "mailto", "MAILTO", "subject", "%C5", "@ornek", "satici.com", "mağaza.net", "href", "<", ">"])
    assert.ok(!markdown.toLowerCase().includes(bit.toLowerCase()), `${bit} raporda geçmemeli`);
  for (const kept of ["M17-128GB", "AB-12@2x", "₺7.050,00", "₺7.100,00"]) assert.ok(markdown.includes(kept), `${kept} korunmalı`);
  assert.deepEqual(leaks(allText(d)), []);
});

test("yorum 12: parantezli parametreli mailto: bağlantısının ve kesme işaretli e-posta adresinin tamamı tam Markdown raporunda yok", () => {
  const q = "Mipo M17 128 GB";
  const d = diagnoseMarket(q, response(q, [
    item(1, "Mipo M17 128 GB Gri AB-12@2x", "₺7.050,00",
      {delivery: "Ücretsiz kargo; mailto:destek@ornek-satici.com.tr?subject=Takip(No(TAKIP-7781))&body=Gizli%20not(ek) bitti."}),
    item(2, "Mipo M17 128 GB Siyah M17-128GB", "₺7.100,00",
      {delivery: "Ücretsiz kargo; o'brien.destek@ornek-satici.com.tr veya D’Angelo@örnek-mağaza.net'e yazın (mailto:x@y.co?cc=gizli(1))."}),
  ]), [key]);
  assert.deepEqual(d.rows.map(r => [r.title, r.price, r.delivery]), [
    ["Mipo M17 128 GB Gri AB-12@2x", "₺7.050,00", "Ücretsiz kargo; [e-posta] bitti."],
    ["Mipo M17 128 GB Siyah M17-128GB", "₺7.100,00", "Ücretsiz kargo; [e-posta] veya [e-posta]'e yazın ([e-posta])."],
  ]);
  assert.deepEqual(d.rows.map(r => [r.target, r.capacity]), Array(2).fill([true, "yes"]));
  const markdown = diagnosisMarkdown(d);
  // Tam tablo sütunları: bağlantı dışındaki metin, ürün kodu ve fiyat yerinde.
  assert.deepEqual(markdown.split("\n").filter(l => l.startsWith("| shopping\\_results |")).map(l => l.split(" | ").slice(2, 5).join(" | ")), [
    "Mipo M17 128 GB Gri AB-12@2x | ₺7.050,00 | Ücretsiz kargo; \\[e-posta\\] bitti.",
    "Mipo M17 128 GB Siyah M17-128GB | ₺7.100,00 | Ücretsiz kargo; \\[e-posta\\] veya \\[e-posta\\]'e yazın \\(\\[e-posta\\]\\).",
  ]);
  for (const bit of ["mailto", "subject", "Takip", "TAKIP-7781", "No(", "body", "Gizli%20", "not(ek", "(ek)", "o'brien", "brien", "destek",
    "D’Angelo", "Angelo", "ornek-satici", "örnek-mağaza", "x@y", "cc=", "gizli(1"])
    assert.ok(!markdown.toLowerCase().includes(bit.toLowerCase()), `${bit} raporda geçmemeli`);
  for (const kept of ["AB-12@2x", "M17-128GB", "₺7.050,00", "₺7.100,00", "bitti.", "veya", "yazın"]) assert.ok(markdown.includes(kept), `${kept} korunmalı`);
  assert.deepEqual(leaks(allText(d)), []);
});
