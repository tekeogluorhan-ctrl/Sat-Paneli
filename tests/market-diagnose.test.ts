import { test } from "node:test";
import assert from "node:assert/strict";
import { diagnoseMarket, diagnosisMarkdown, hasTarget, scrub, targetOf } from "../lib/commerce/market-diagnose";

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
