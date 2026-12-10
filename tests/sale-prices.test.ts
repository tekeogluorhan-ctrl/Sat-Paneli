// #98 Satış fiyatları: piyasa özeti kuralı, kartın kendi sorgusu, liste yardımcıları ve statik demo akışı.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareOffers, serpOffers, type MarketResult } from "../lib/commerce/market";
import { cardMarketQuery, marketCheckOf, ownCardQuery, safeOfferLink, safeSeller, sameCardVariant } from "../lib/commerce/profit";
import { matchesSearch, priceChange, unlinkedSkus } from "../app/sale-prices";
import { linkedCard } from "../app/market-analysis";
import { createDemoBackend } from "../demo/demo-backend";
import type { Product } from "../lib/commerce/model";

const code = "8690000000207";
const card = {id: "6f1c2d3e-4b5a-4c6d-8e7f-001122334455", name: "Taş seramik kupa EV-207", barcode: code};
type Row = Record<string, unknown>;
const row = (position: number, store: string, price: string, extracted: number, delivery: string | null, title = card.name, extra: Row = {}): Row =>
  ({position, title, source: store, price, extracted_price: extracted, extensions: ["Barkod " + code], product_id: "g" + position,
    link: "https://magaza" + position + ".example/ev-207", ...(delivery ? {delivery} : {}), ...extra});
const run = (query: string, kind: "text" | "barcode", rows: Row[]): MarketResult =>
  ({query, kind, provider: "serpapi-google-shopping", currency: "TRY", checkedAt: Date.UTC(2026, 11, 10, 9), ...compareOffers(query, kind, serpOffers(rows))});
// Test senaryosu 3: 719 + 30 = 749 ve 760 + 0 = 760 doğrulanmış; 690 kargo bilinmiyor; 599 farklı varyant (6'lı set); USD teklif.
const scenario = [
  row(1, "Mağaza A", "₺719,00", 719, "+₺30,00 kargo"),
  row(2, "Mağaza B", "₺760,00", 760, "Ücretsiz kargo"),
  row(3, "Mağaza C", "₺690,00", 690, null),
  row(4, "Mağaza D", "₺599,00", 599, "Ücretsiz kargo", card.name + " 6'lı set"),
  row(5, "Shop E", "$20.00", 20, "Free shipping"),
];

test("en düşük piyasa toplamı: yalnız kesin eşleşen, kargosu bilinen TRY teklifi (₺749, satıcı ve bağlantı)", () => {
  const check = marketCheckOf(card, run(code, "barcode", scenario));
  assert.deepEqual({status: check.status, total: check.total, price: check.price, shipping: check.shipping, seller: check.seller, link: check.link, note: check.note},
    {status: "found", total: 74900, price: 71900, shipping: 3000, seller: "Mağaza A", link: "https://magaza1.example/ev-207", note: null});
  assert.equal(check.checkedAt, Date.UTC(2026, 11, 10, 9));
  // Doğrulanmış teklif kalmayınca sayısal toplam yok.
  const none = marketCheckOf(card, run(code, "barcode", [scenario[2], scenario[3], scenario[4]]));
  assert.deepEqual([none.status, none.total, none.seller, none.link], ["none", null, null, null]);
});

test("model, barkod veya varyant doğrulanmazsa sayısal toplam kaydedilmez", () => {
  // Barkod tekliflerde geçmiyor.
  const unverified = marketCheckOf(card, run(code, "barcode", scenario.map(r => ({...r, extensions: []}))));
  assert.equal(unverified.status, "none"); assert.equal(unverified.total, null); assert.match(unverified.note!, /doğrulanamadı/);
  // Başka barkodla yapılan arama karta bağlanmaz.
  const other = marketCheckOf(card, run("8690000000999", "barcode", scenario));
  assert.equal(other.total, null); assert.match(other.note!, /barkoduyla yapılmadı/);
  // Model kodu olmayan genel ad araması doğrulanmış sayılmaz.
  const plain = {...card, name: "Seramik kupa", barcode: ""};
  const generic = marketCheckOf(plain, run("Seramik kupa", "text", scenario.map(r => ({...r, title: "Seramik kupa", extensions: []}))));
  assert.equal(generic.total, null); assert.match(generic.note!, /belirsiz/);
  // Güvenli olmayan bağlantı yazılmaz.
  const http = marketCheckOf(card, run(code, "barcode", [row(1, "Mağaza A", "₺719,00", 719, "+₺30,00 kargo", card.name, {link: "http://magaza1.example/x"})]));
  assert.equal(http.total, 74900); assert.equal(http.link, null);
});

// İnceleme 4873690762: aynı barkod farklı paket adedinde (altılı set) de geçer; tekli kartın özeti yalnız tekli tekliften gelir.
test("tekli kart: yalnız aynı barkodlu altılı set gelirse doğrulanmış teklif yok", () => {
  const six = row(4, "Mağaza D", "₺599,00", 599, "Ücretsiz kargo", card.name + " 6'lı set");
  const result = run(code, "barcode", [six]);
  // Karşılaştırma tek paket türünü referans alıp seti "exact" sayar; özet kartın paketini ayrıca denetler.
  assert.equal(result.reference.pack, 6); assert.equal(result.offers[0].match, "exact");
  const check = marketCheckOf(card, result);
  assert.deepEqual([check.status, check.total, check.price, check.seller, check.link, check.note], ["none", null, null, null, null, null]);
});
test("tekli kart: daha ucuz altılı set ile geçerli tekli teklif birlikteyse tekli teklifin fiyatı, satıcısı ve bağlantısı", () => {
  const six = row(1, "Mağaza D", "₺599,00", 599, "Ücretsiz kargo", card.name + " 6'lı set", {link: "https://setci.example/ev-207-6li"});
  const single = row(2, "Mağaza A", "₺719,00", 719, "+₺30,00 kargo");
  for (const rows of [[six, single], [single, six]]) {
    const check = marketCheckOf(card, run(code, "barcode", rows));
    assert.deepEqual([check.status, check.total, check.price, check.shipping, check.seller, check.link],
      ["found", 74900, 71900, 3000, "Mağaza A", "https://magaza2.example/ev-207"]);
  }
  // Altılı kart için tersi: yalnız altılı teklif sayılır.
  const sixCard = {...card, name: card.name + " 6'lı set"};
  const multi = marketCheckOf(sixCard, run(code, "barcode", [single, six]));
  assert.equal(multi.status, "none"); // referans tekli; altılı teklif "Farklı paket adedi" (benzer) kalır.
  assert.equal(sameCardVariant(sixCard, {title: six.title as string, pack: 6, storage: null, condition: "new"}), true);
  assert.equal(sameCardVariant(card, {title: six.title as string, pack: 6, storage: null, condition: "new"}), false);
  // Kapasite, durum ve ölçü de kartın adına göre denetlenir.
  const phone = {name: "Telefon X1 128GB 6,1 inç"};
  assert.equal(sameCardVariant(phone, {title: "Telefon X1 128GB", pack: 1, storage: "128GB", condition: "new"}), true);
  assert.equal(sameCardVariant(phone, {title: "Telefon X1 256GB", pack: 1, storage: "256GB", condition: "new"}), false);
  assert.equal(sameCardVariant(phone, {title: "Telefon X1 128GB yenilenmiş", pack: 1, storage: "128GB", condition: "refurbished"}), false);
  assert.equal(sameCardVariant({name: "Televizyon T5 55 inç"}, {title: "Televizyon T5 65 inç", pack: 1, storage: null, condition: "new"}), false);
});

// İnceleme 4873690780: özet ham sorgu taşımaz; satıcı adı ve bağlantı kişisel veri ve kimlik bilgisinden arındırılır.
test("piyasa özetinde kişisel veri ve kimlik bilgisi saklanmaz", () => {
  const leaky = row(1, "Ayşe Yılmaz ayse.yilmaz@example.test 0532 123 45 67 www.ornek.example", "₺719,00", 719, "+₺30,00 kargo", card.name,
    {link: "https://magaza.example/urun/ev-207-p-123?email=ayse.yilmaz%40example.test&token=gizli-oturum&sid=abc#tel=05321234567"});
  const check = marketCheckOf(card, run(code, "barcode", [leaky]));
  assert.equal("query" in check, false);
  assert.equal(check.seller, "Ayşe Yılmaz");
  assert.equal(check.link, "https://magaza.example/urun/ev-207-p-123");
  const text = JSON.stringify(check);
  for (const secret of ["@", "example.test", "0532", "123 45 67", "token", "gizli", "sid=", "www.", code]) assert.equal(text.includes(secret), false, secret);
  // Satıcı adı: e-posta, telefon ve adres atılır; ad bölümleri ve kısa sayılar kalır; yalnız kişisel veriyse null.
  assert.equal(safeSeller("Mağaza 2024 · Çarşı"), "Mağaza 2024 · Çarşı");
  assert.equal(safeSeller("+90 (532) 123-45-67"), null);
  assert.equal(safeSeller("kisi@example.test"), null);
  assert.equal(safeSeller("Satıcı https://x.example/u?id=1"), "Satıcı");
  // Bağlantı: yalnız kök ve ürün yolu; ürünü tanımlamayan, yönlendiren veya e-posta taşıyan yol saklanmaz.
  assert.equal(safeOfferLink("https://www.google.com/shopping/product/123456?q=Ay%C5%9Fe&gl=tr"), "https://www.google.com/shopping/product/123456");
  assert.equal(safeOfferLink("https://www.google.com/search?q=Taş+seramik+kupa&ibp=oshop"), null);
  assert.equal(safeOfferLink("https://www.google.com/url?url=https://magaza.example/x"), null);
  assert.equal(safeOfferLink("https://magaza.example/?ref=1"), null);
  assert.equal(safeOfferLink("https://magaza.example/u/ayse%40example.test/ev-207"), null);
  assert.equal(safeOfferLink("https://magaza.example/ev-207;jsessionid=ABC"), null);
  assert.equal(safeOfferLink("https://kullanici:sifre@magaza.example/ev-207"), null);
  assert.equal(safeOfferLink("http://magaza.example/ev-207"), null);
  // Satıcı bağlantısı temizlenemezse Google ürün sayfası kullanılır.
  const redirect = marketCheckOf(card, run(code, "barcode", [row(1, "Mağaza A", "₺719,00", 719, "+₺30,00 kargo", card.name,
    {link: "https://www.google.com/url?q=https://magaza.example/x&usg=abc", product_link: "https://www.google.com/shopping/product/77?prds=x"})]));
  assert.equal(redirect.total, 74900);
  assert.equal(redirect.link, "https://www.google.com/shopping/product/77");
});

test("kartın kendi sorgusu: barkod öncelikli; bağımsız sorgu karta yazılmaz", () => {
  assert.deepEqual(cardMarketQuery(card), {query: code, kind: "barcode"});
  assert.deepEqual(cardMarketQuery({name: "  Taş seramik kupa EV-207 ", barcode: "ABC"}), {query: "Taş seramik kupa EV-207", kind: "text"});
  assert.equal(ownCardQuery(card, code), true);
  assert.equal(ownCardQuery(card, "Taş seramik kupa EV-207"), true);
  assert.equal(ownCardQuery(card, "seramik kupa"), false);
  assert.equal(ownCardQuery(card, "8690000000999"), false);
});

test("liste yardımcıları: arama, fiyat girişi, fiziki kartı olmayan ilanlar, Kendi ürünüm kart bağı", () => {
  const c = {name: "Taş seramik kupa", sku: "EV-207", barcode: code};
  assert.ok(matchesSearch(c, "ev-207") && matchesSearch(c, "TAŞ") && matchesSearch(c, "0000207") && matchesSearch(c, ""));
  assert.ok(!matchesSearch(c, "MT-411"));
  assert.deepEqual(priceChange(79990, "779,90"), {price: 77990});
  assert.equal(priceChange(79990, "799,90"), null);
  assert.ok("error" in priceChange(79990, "0")! && "error" in priceChange(79990, "abc")!);
  assert.equal(unlinkedSkus([{sku: "EV-207"}], [{sku: "EV-207", channel: "trendyol"}, {sku: "EV-207", channel: "hepsiburada"}, {sku: "MT-1", channel: "trendyol"},
    {sku: "MT-1", channel: "shopify"}, {sku: "X", channel: "manual"}]), 1);
  const physical = [{id: card.id, sku: "EV-207", channel: "manual", account: "İşletme stoğu", revision: "r1"},
    {id: "example-physical-MT", sku: "MT", channel: "manual", account: "İşletme stoğu", revision: "r1"}] as unknown as Product[];
  assert.equal(linkedCard({id: "t1", sku: "EV-207", channel: "trendyol", physicalLinked: true} as Product, physical)?.id, card.id);
  assert.equal(linkedCard({id: "t1", sku: "EV-207", channel: "trendyol", physicalLinked: false} as Product, physical), null, "doğrulanmamış bağ");
  assert.equal(linkedCard({id: card.id, sku: "EV-207", channel: "manual", account: "İşletme stoğu"} as Product, physical)?.id, card.id);
  assert.equal(linkedCard({id: "example-physical-MT", sku: "MT", channel: "manual", account: "İşletme stoğu"} as Product, physical), null, "örnek kart kimliği uuid değil");
});

test("statik demo: fiyat düzenleme stok, ilan fiyatı ve satışları değiştirmez; eski revizyon 409; yeni fiziki satışta varsayılan", async () => {
  const start = Date.UTC(2026, 11, 10, 9);
  const b = createDemoBackend(start, () => start);
  const before = b.peek(), ev = before.panel.products.find(p => p.sku === "EV-207")!;
  const listings = before.channels.flatMap(c => c.products).filter(p => p.sku === "EV-207").map(p => [p.price, p.quantity]);
  const saved = await b.client.direct.save({action: "set-price", id: ev.id, revision: ev.revision, price: 77990});
  assert.equal(saved.ok, true); assert.ok(saved.body.revision && saved.body.revision !== ev.revision);
  const after = b.peek(), card2 = after.panel.products.find(p => p.sku === "EV-207")!;
  assert.equal(card2.price, 779.9); assert.equal(card2.quantity, ev.quantity);
  assert.deepEqual(after.channels.flatMap(c => c.products).filter(p => p.sku === "EV-207").map(p => [p.price, p.quantity]), listings);
  assert.deepEqual(after.panel.orders, before.panel.orders, "geçmiş satışlar değişmez");
  const stale = await b.client.direct.save({action: "set-price", id: ev.id, revision: ev.revision, price: 70000});
  assert.equal(stale.status, 409); assert.equal(b.peek().panel.products.find(p => p.sku === "EV-207")!.price, 779.9);
  // Fiziki satış 1 adet düşer: liste aynı satır, adet 1 az.
  const sold = await b.client.direct.save({action: "sell", id: "0d1c2b3a-4f5e-4a6b-8c7d-112233445566", source: {channel: "manual", account: "İşletme stoğu"},
    currency: "TRY", date: "2026-12-10", lines: [{productId: ev.id, units: 1, price: 77990, vatBp: 2000, unitCost: null}]});
  assert.equal(sold.ok, true, JSON.stringify(sold.body));
  assert.equal(b.peek().panel.products.filter(p => p.sku === "EV-207").length, 1);
  assert.equal(b.peek().panel.products.find(p => p.sku === "EV-207")!.quantity, ev.quantity - 1);
});

test("statik demo: piyasa yenilemesi yalnız o ürünü günceller; bağımsız arama yazmaz; özetler sağlayıcısız okunur", async () => {
  const start = Date.UTC(2026, 11, 10, 9);
  let now = start;
  const b = createDemoBackend(start, () => now);
  const checks = await b.client.market.checks();
  assert.deepEqual(checks.map(c => c.status).sort(), ["found", "found", "none"]);
  const ev104 = b.peek().panel.products.find(p => p.sku === "EV-104")!, mt411 = b.peek().panel.products.find(p => p.sku === "MT-411")!;
  now += 60_000;
  const r = await b.client.market.refresh(ev104.id, new AbortController().signal);
  assert.equal(r.ok, true); assert.equal(r.reply?.check?.status, "found");
  const next = await b.client.market.checks();
  assert.equal(next.length, 4);
  assert.deepEqual(next.find(c => c.productId === mt411.id), checks.find(c => c.productId === mt411.id), "diğer ürün değişmez");
  // Satış fiyatım düzenlemesi örnek piyasa toplamını değiştirmez.
  const total = r.reply!.check!.total;
  await b.client.direct.save({action: "set-price", id: ev104.id, revision: ev104.revision, price: 1000});
  now += 60_000;
  assert.equal((await b.client.market.refresh(ev104.id, new AbortController().signal)).reply?.check?.total, total);
  // Bağımsız sorgu (kartın adı veya barkodu değil) karta yazılmaz.
  const before = await b.client.market.checks();
  const free = await b.client.market.search("Taş seramik kupa · Adaçayı", new AbortController().signal, mt411.id);
  assert.equal(free.reply?.check, undefined);
  assert.deepEqual(await b.client.market.checks(), before);
});
