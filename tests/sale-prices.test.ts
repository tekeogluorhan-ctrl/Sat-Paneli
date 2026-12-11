// #98 Satış fiyatları: piyasa özeti kuralı, kartın kendi sorgusu, liste yardımcıları ve statik demo akışı.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareOffers, serpOffers, type MarketResult } from "../lib/commerce/market";
import { cardMarketQuery, marketCheckOf, ownCardQuery, safeOfferLink, safeSeller, storedOffers, type MarketCheck } from "../lib/commerce/profit";
import { bulkRefresh, emptyBook, matchesSearch, matchGate, matchTarget, mergeRead, mergeRow, offerHref, priceChange, unlinkedSkus, type RefreshOutcome } from "../app/sale-prices";
import { directCommand } from "../lib/commerce/panel-commands";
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
  // Altılı kart: tekliflerin çoğunluğu tekli olsa da referans karttan gelir; doğrulanmış altılı teklif bulunur (4874391227).
  const sixCard = {...card, name: card.name + " 6'lı set"};
  const single2 = row(3, "Mağaza B", "₺760,00", 760, "Ücretsiz kargo");
  const general = run(code, "barcode", [single, six, single2]);
  assert.equal(general.reference.pack, 1, "genel Piyasa Analizi tekli referansı korur");
  const multi = marketCheckOf(sixCard, general);
  assert.deepEqual([multi.status, multi.total, multi.seller, multi.link], ["found", 59900, "Mağaza D", "https://setci.example/ev-207-6li"]);
});

// İnceleme 4874391211: kartta yazan ölçü teklifte eşdeğer değerle doğrulanmalı (500 ml = 0,5 L).
test("ölçülü kart: ölçüsüz, farklı veya çelişkili teklif sayılmaz; eşdeğer birim kabul edilir", () => {
  const termos = {...card, name: "Termos X123 500 ml"};
  const bare = row(1, "Ucuz Mağaza", "₺599,00", 599, "Ücretsiz kargo", "Termos X123");
  const onlyBare = marketCheckOf(termos, run(code, "barcode", [bare]));
  assert.deepEqual([onlyBare.status, onlyBare.total, onlyBare.seller, onlyBare.note], ["none", null, null, null]);
  const litre = row(2, "Doğru Mağaza", "₺720,00", 720, "+₺29,00 kargo", "Termos X123 0,5 L", {link: "https://dogru.example/termos-x123"});
  const other = row(3, "Büyük Mağaza", "₺650,00", 650, "Ücretsiz kargo", "Termos X123 750 ml");
  const mixed = row(4, "Karışık Mağaza", "₺610,00", 610, "Ücretsiz kargo", "Termos X123 500 ml / 750 ml");
  for (const rows of [[bare, litre, other, mixed], [mixed, other, litre, bare]]) {
    const check = marketCheckOf(termos, run(code, "barcode", rows));
    assert.deepEqual([check.status, check.total, check.price, check.shipping, check.seller, check.link],
      ["found", 74900, 72000, 2900, "Doğru Mağaza", "https://dogru.example/termos-x123"]);
  }
  // Ad araması (barkodsuz kart) da aynı kuralı kullanır.
  const named = {...termos, barcode: ""};
  const byName = marketCheckOf(named, run("Termos X123 500 ml", "text", [bare, litre].map(r => ({...r, extensions: []}))));
  assert.deepEqual([byName.status, byName.total], ["found", 74900]);
});

// İnceleme 4874391227: varyant referansı tekliflerin çoğunluğundan değil fiziki karttan gelir.
test("43 inç kart: çoğunluk 55 inç olsa da 43 inç teklifin fiyatı, satıcısı ve bağlantısı", () => {
  const tv = {...card, name: "Televizyon T5 43 inç"};
  const rows = [
    row(1, "Mağaza 55a", "₺599,00", 599, "Ücretsiz kargo", "Televizyon T5 55 inç"),
    row(2, "Mağaza 55b", "₺630,00", 630, "Ücretsiz kargo", "Televizyon T5 55\""),
    row(3, "Mağaza 43", "₺749,00", 749, "Ücretsiz kargo", "Televizyon T5 43 inç", {link: "https://tv.example/t5-43"}),
  ];
  const general = run(code, "barcode", rows);
  assert.deepEqual(general.reference.measures, ["55 inç"], "genel Piyasa Analizi çoğunluk ölçüsünü korur");
  assert.equal(general.offers.find(o => o.store === "Mağaza 43")!.match, "similar");
  const check = marketCheckOf(tv, general);
  assert.deepEqual([check.status, check.total, check.seller, check.link], ["found", 74900, "Mağaza 43", "https://tv.example/t5-43"]);
  // Kapasite ve durum da karttan: çoğunluk 256GB/yenilenmiş olsa da 128GB yeni teklif.
  const phone = {...card, name: "Telefon X1 128GB"};
  const phones = [
    row(1, "A", "₺500,00", 500, "Ücretsiz kargo", "Telefon X1 256GB"), row(2, "B", "₺510,00", 510, "Ücretsiz kargo", "Telefon X1 256GB"),
    row(3, "C", "₺400,00", 400, "Ücretsiz kargo", "Telefon X1 128GB yenilenmiş"), row(4, "D", "₺650,00", 650, "Ücretsiz kargo", "Telefon X1 128GB"),
  ];
  const p = marketCheckOf(phone, run(code, "barcode", phones));
  assert.deepEqual([p.status, p.total, p.seller], ["found", 65000, "D"]);
  // Barkod doğrulanmazsa (teklifte barkod yok) yine sayısal toplam yok; USD ve kargosuz teklif sayılmaz.
  assert.equal(marketCheckOf(tv, run(code, "barcode", rows.map(r => ({...r, extensions: []})))).total, null);
  const usd = marketCheckOf(tv, run(code, "barcode", [row(1, "Shop", "$20.00", 20, "Free shipping", "Televizyon T5 43 inç"),
    row(2, "Kargosuz", "₺500,00", 500, null, "Televizyon T5 43 inç")]));
  assert.deepEqual([usd.status, usd.total], ["none", null]);
});

// İnceleme 4874559289: kartın adında ölçü yoksa tekliflerde çelişen ölçüden fiyat seçilmez; kart ölçüsü yazıyorsa doğru teklif.
test("ölçüsüz kart: çelişen 55/43 inç tekliflerden fiyat seçilmez; 43 inç kart ₺599 teklifi bulur", () => {
  const rows = [
    row(1, "Mağaza 55a", "₺800,00", 800, "Ücretsiz kargo", "Televizyon T500 55 inç"),
    row(2, "Mağaza 55b", "₺830,00", 830, "Ücretsiz kargo", "Televizyon T500 55 inç"),
    row(3, "Mağaza 43", "₺599,00", 599, "Ücretsiz kargo", "Televizyon T500 43 inç", {link: "https://tv.example/t500-43"}),
  ];
  const general = run(code, "barcode", rows);
  // Genel Piyasa Analizi: çoğunluk ölçüsü (55 inç) karşılaştırılır, kazanan ₺800.
  assert.deepEqual(general.reference.measures, ["55 inç"]);
  assert.equal(general.offers.find(o => o.id === general.winnerId)!.store, "Mağaza 55a");
  const bare = marketCheckOf({...card, name: "Televizyon T500"}, general);
  assert.deepEqual([bare.status, bare.total, bare.price, bare.seller, bare.link], ["none", null, null, null, null]);
  const sized = marketCheckOf({...card, name: "Televizyon T500 43 inç"}, general);
  assert.deepEqual([sized.status, sized.total, sized.seller, sized.link], ["found", 59900, "Mağaza 43", "https://tv.example/t500-43"]);
  // Teklifler aynı ölçüde birleşiyorsa ölçüsüz kart en düşüğü alır; tek teklifte çelişen ölçü ("55 / 43 inç") de belirsizliktir.
  const agreed = marketCheckOf({...card, name: "Televizyon T500"}, run(code, "barcode", [rows[0], rows[1]]));
  assert.deepEqual([agreed.status, agreed.total, agreed.seller], ["found", 80000, "Mağaza 55a"]);
  const mixed = row(4, "Karışık", "₺500,00", 500, "Ücretsiz kargo", "Televizyon T500 55 inç / 43 inç");
  const oneMixed = marketCheckOf({...card, name: "Televizyon T500"}, run(code, "barcode", [rows[1], mixed]));
  assert.deepEqual([oneMixed.status, oneMixed.total], ["none", null]);
});

test("ölçüsüz kart: farklı paketteki ölçü geçerli tekli teklifi elemez", () => {
  const termos = {...card, name: "Termos X123"};
  const single = row(1, "Tekli Mağaza", "₺749,00", 749, "Ücretsiz kargo", "Termos X123 500 ml",
    {link: "https://magaza.example/termos-x123-500"});
  const set = row(2, "Set Mağazası", "₺599,00", 599, "Ücretsiz kargo", "Termos X123 350 ml 6'lı set");
  const result = marketCheckOf(termos, run(code, "barcode", [set, single]));
  assert.deepEqual([result.status, result.total, result.seller, result.link],
    ["found", 74900, "Tekli Mağaza", "https://magaza.example/termos-x123-500"]);
});

test("ekran boyutu karşılaştırılıyorsa ölçüsüz ucuz teklif doğrulanmış teklifin önüne geçmez", () => {
  const tv = {...card, name: "Televizyon T500"};
  const sized = row(1, "Ölçülü Mağaza", "₺800,00", 800, "Ücretsiz kargo", "Televizyon T500 55 inç",
    {link: "https://magaza.example/t500-55"});
  const bare = row(2, "Ölçüsüz Mağaza", "₺599,00", 599, "Ücretsiz kargo", "Televizyon T500");
  const result = marketCheckOf(tv, run(code, "barcode", [bare, sized]));
  assert.deepEqual([result.status, result.total, result.seller, result.link],
    ["found", 80000, "Ölçülü Mağaza", "https://magaza.example/t500-55"]);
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
  // İnceleme 4874391234: fiziki adres ve yoldaki iletişim bilgisi.
  assert.equal(safeSeller("Örnek Mağaza · Atatürk Mahallesi, İsmet İnönü Caddesi No: 12 Daire: 4"), "Örnek Mağaza");
  assert.equal(safeSeller("Örnek Mağaza - Cumhuriyet Mah. Gül Sk. No:5 34710 Kadıköy"), "Örnek Mağaza");
  assert.equal(safeSeller("Örnek Mağaza (Tel: 0212 555 44 33)"), "Örnek Mağaza");
  assert.equal(safeSeller("Atatürk Mahallesi İsmet İnönü Caddesi No 12"), null);
  assert.equal(safeOfferLink("https://magaza.example/urun/termos-x123/iletisim/05321234567"), null);
  assert.equal(safeOfferLink("https://magaza.example/urun/termos-x123-0532-123-45-67"), null);
  assert.equal(safeOfferLink("https://magaza.example/satici/profil/ev-207"), null);
  assert.equal(safeOfferLink("https://magaza.example/urun/termos-x123-p-1234567890"), "https://magaza.example/urun/termos-x123-p-1234567890");
  // İnceleme 4874559305: Türkçe büyük harf ve URL kodlu yol; satıcı adının özgün yazımı korunur.
  assert.equal(safeSeller("Örnek Mağaza · ATATÜRK MAHALLESİ, İSMET İNÖNÜ CADDESİ, DAİRE 4"), "Örnek Mağaza");
  assert.equal(safeSeller("ÖRNEK MAĞAZA | CUMHURİYET MAH. GÜL SK. NO:5"), "ÖRNEK MAĞAZA");
  assert.equal(safeSeller("Örnek Mağaza · ILETISIM: bilgi"), "Örnek Mağaza");
  for (const path of ["%C4%B0LET%C4%B0%C5%9E%C4%B0M", "İLETİŞİM", "ILETISIM", "Iletisim", "I%CC%87LETI%CC%87S%CC%A7I%CC%87M", "KULLANICI", "ÜYE"])
    assert.equal(safeOfferLink("https://magaza.example/urun/termos-x123/" + path), null, path);
  assert.equal(safeOfferLink("https://magaza.example/urun/TERMOS-X123"), "https://magaza.example/urun/TERMOS-X123");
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

// ── #100 Teklif detayları, piyasa fiyatına eşitleme ─────────────────────────────────────────────────────────────────
test("teklif detayları: ₺700 + ₺30 ve ₺750 + ₺0 kargo dahil toplama göre ₺730, ₺750; kargosu bilinmeyen ve farklı varyant girmez", () => {
  const rows = [
    row(1, "Mağaza B", "₺750,00", 750, "Ücretsiz kargo"),
    row(2, "Mağaza A", "₺700,00", 700, "+₺30,00 kargo"),
    row(3, "Kargosuz", "₺650,00", 650, null),
    row(4, "Set Mağazası", "₺599,00", 599, "Ücretsiz kargo", card.name + " 6'lı set"),
    row(5, "Shop E", "$20.00", 20, "Free shipping"),
  ];
  const check = marketCheckOf(card, run(code, "barcode", rows));
  assert.equal(check.total, 73000, "eşitleme fiyatı en düşük doğrulanmış toplam");
  assert.deepEqual(check.offers, [
    {seller: "Mağaza A", price: 70000, shipping: 3000, total: 73000, link: "https://magaza2.example/ev-207"},
    {seller: "Mağaza B", price: 75000, shipping: 0, total: 75000, link: "https://magaza1.example/ev-207"},
  ]);
  // Uygun teklif yoksa detay boş; doğrulanmamış eşleşmede de detay yazılmaz.
  assert.deepEqual(marketCheckOf(card, run(code, "barcode", [rows[2], rows[3]])).offers, []);
  assert.deepEqual(marketCheckOf(card, run(code, "barcode", rows.map(r => ({...r, extensions: []})))).offers, []);
});

test("kayıtlı teklif detayları: eski kayıt açıklamalı (null), hatalı kayıt reddedilir, güvensiz bağlantı gösterilmez", () => {
  assert.equal(storedOffers(null), null, "sütun eklenmeden önceki kayıt");
  assert.equal(storedOffers("[]"), null);
  assert.equal(storedOffers([{seller: "A", price: 100, shipping: 10, total: 999, link: null}]), null, "toplam tutarsız");
  assert.equal(storedOffers([{seller: "A", price: -1, shipping: 0, total: -1, link: null}]), null);
  assert.deepEqual(storedOffers([
    {seller: "Pahalı", price: 900, shipping: 0, total: 900, link: "javascript:alert(1)"},
    {seller: "Ucuz 0532 123 45 67", price: 700, shipping: 30, total: 730, link: "http://magaza.example/urun"},
    {seller: "Orta", price: 800, shipping: 0, total: 800, link: "https://magaza.example/urun?utm=x#y"},
  ]), [
    {seller: "Ucuz", price: 700, shipping: 30, total: 730, link: null},
    {seller: "Orta", price: 800, shipping: 0, total: 800, link: "https://magaza.example/urun"},
    {seller: "Pahalı", price: 900, shipping: 0, total: 900, link: null},
  ]);
  assert.equal(offerHref("https://magaza.example/urun"), "https://magaza.example/urun");
  for (const bad of ["http://magaza.example/x", "javascript:alert(1)", "data:text/html,x", "https://kullanici:sifre@magaza.example/x", null]) assert.equal(offerHref(bad), null);
});

test("piyasa fiyatına eşitle: yalnız doğrulanmış toplam; eşit fiyatta, teklifsiz ve işlem sürerken eylem yok", () => {
  const found: MarketCheck = {productId: card.id, status: "found", checkedAt: 1, total: 73000, price: 70000, shipping: 3000, seller: "A", link: null, note: null, offers: [], checkRevision: 42};
  assert.deepEqual(matchTarget({price: 780}, found, false), {total: 73000, check: 42});
  assert.ok("reason" in matchTarget({price: 780}, {...found, checkRevision: undefined}, false), "saklanmamış özetle eşitleme yok");
  assert.ok("reason" in matchTarget({price: 730}, found, false));
  assert.ok("reason" in matchTarget({price: 780}, found, true));
  assert.ok("reason" in matchTarget({price: 780}, {...found, status: "none", total: null}, false));
  assert.ok("reason" in matchTarget({price: 780}, undefined, false));
  assert.equal(directCommand.safeParse({action: "match-market", id: card.id, revision: card.id, total: 0, check: 1}).success, false);
  assert.equal(directCommand.safeParse({action: "match-market", id: card.id, revision: card.id, total: 73000, check: 1, price: 1}).success, false);
  assert.equal(directCommand.safeParse({action: "match-market", id: card.id, revision: card.id, total: 73000}).success, false, "kontrol kimliği zorunlu");
});

test("statik demo: piyasa fiyatına eşitleme fiyatı günceller; ilan, stok ve geçmiş satış değişmez; değişen teklif ve revizyon 409", async () => {
  const start = Date.UTC(2026, 11, 11, 9);
  let now = start;
  const b = createDemoBackend(start, () => now);
  const before = b.peek(), ev = before.panel.products.find(p => p.sku === "EV-207")!;
  const check = (await b.client.market.checks()).find(c => c.productId === ev.id)!;
  assert.equal(check.status, "found"); assert.ok(check.total! < Math.round(ev.price! * 100), "örnek piyasa toplamı mevcut fiyatın altında");
  assert.ok(check.offers!.length >= 2 && check.offers!.every((o, i, all) => i === 0 || all[i - 1].total <= o.total), "detaylar toplam artan");
  assert.equal(check.offers![0].total, check.total);
  assert.ok(check.offers!.every(o => o.link === null), "örnek teklif bağlantısı yok");
  const listings = before.channels.flatMap(c => c.products).filter(p => p.sku === "EV-207").map(p => [p.price, p.quantity]);
  // Onaylanan tutar kayıtlı kontrolle uyuşmazsa (teklif değişti) yazılmaz.
  const changed = await b.client.direct.save({action: "match-market", id: ev.id, revision: ev.revision, total: check.total! + 100, check: check.checkRevision!});
  assert.equal(changed.status, 409); assert.match(changed.body.error!, /teklifi değişti/);
  const stale = await b.client.direct.save({action: "match-market", id: ev.id, revision: "00000000-0000-4000-8000-999999999999", total: check.total!, check: check.checkRevision!});
  assert.equal(stale.status, 409); assert.match(stale.body.error!, /başka bir oturumda/);
  const ok = await b.client.direct.save({action: "match-market", id: ev.id, revision: ev.revision, total: check.total!, check: check.checkRevision!});
  assert.equal(ok.ok, true, JSON.stringify(ok.body)); assert.ok(ok.body.revision && ok.body.revision !== ev.revision);
  const after = b.peek(), card2 = after.panel.products.find(p => p.sku === "EV-207")!;
  assert.deepEqual([Math.round(card2.price! * 100), card2.quantity], [check.total, ev.quantity]);
  assert.deepEqual(after.channels.flatMap(c => c.products).filter(p => p.sku === "EV-207").map(p => [p.price, p.quantity]), listings, "mağaza ilanı değişmez");
  assert.deepEqual(after.panel.orders, before.panel.orders, "geçmiş satışlar değişmez");
  const again = await b.client.direct.save({action: "match-market", id: ev.id, revision: card2.revision, total: check.total!, check: check.checkRevision!});
  assert.equal(again.status, 409); assert.match(again.body.error!, /zaten/);
  // Teklifi olmayan kartta eşitleme yok.
  const quiet = after.panel.products.find(p => p.sku === "MT-411")!;
  assert.equal((await b.client.direct.save({action: "match-market", id: quiet.id, revision: quiet.revision, total: 1000, check: 1})).status, 409);
  // Yeni kontrol başka tutar getirince eski tutarla onay reddedilir, yeni tutarla yazılır.
  const raised = await b.client.direct.save({action: "set-price", id: ev.id, revision: card2.revision, price: 99900});
  now += 60_000;
  const refreshed = (await b.client.market.refresh(ev.id, new AbortController().signal)).reply!.check!;
  assert.notEqual(refreshed.total, check.total, "örnek yenileme başka mağaza ilanından türer");
  const old = await b.client.direct.save({action: "match-market", id: ev.id, revision: raised.body.revision!, total: check.total!, check: check.checkRevision!});
  assert.equal(old.status, 409);
  const fresh = await b.client.direct.save({action: "match-market", id: ev.id, revision: raised.body.revision!, total: refreshed.total!, check: refreshed.checkRevision!});
  assert.equal(fresh.ok, true);
  assert.equal(Math.round(b.peek().panel.products.find(p => p.sku === "EV-207")!.price! * 100), refreshed.total);
});

test("statik demo: toplu yenileme satış fiyatlarını değiştirmez ve detaylar sağlayıcısız okunur", async () => {
  const start = Date.UTC(2026, 11, 11, 9);
  let now = start;
  const b = createDemoBackend(start, () => now);
  const prices = () => b.peek().panel.products.map(p => [p.sku, p.price, p.revision]);
  const before = prices();
  for (const p of b.peek().panel.products) { now += 1000; await b.client.market.refresh(p.id, new AbortController().signal); }
  assert.deepEqual(prices(), before);
  const checks = await b.client.market.checks();
  assert.equal(checks.length, b.peek().panel.products.length);
  assert.ok(checks.every(c => Array.isArray(c.offers)));
});

test("toplu yenileme: sırayla tek tek; başarısız satır sayılır ve sürer; kota kalan satırları sorgulamadan durdurur", async () => {
  const cards = ["a", "b", "c", "d", "e"].map(id => ({id, name: id.toUpperCase()}));
  const order: string[] = [];
  let active = 0, peak = 0;
  const outcomes: Record<string, RefreshOutcome> = {a: {kind: "found"}, b: {kind: "failed", error: "Zaman aşımı."}, c: {kind: "none"},
    d: {kind: "stop", error: "Fiyat arama kotası doldu."}, e: {kind: "found"}};
  const refresh = async (card: {id: string}) => {
    active++; peak = Math.max(peak, active); order.push(card.id);
    await new Promise(r => setTimeout(r, 1)); active--;
    return outcomes[card.id];
  };
  const seen: number[] = [];
  const result = await bulkRefresh(cards, refresh, () => false, s => seen.push(s.checked));
  assert.deepEqual(order, ["a", "b", "c", "d"], "kotadan sonra sorgu yok");
  assert.equal(peak, 1, "eşzamanlı sorgu yok");
  assert.deepEqual(seen, [1, 2, 3]);
  assert.deepEqual([result.status, result.checked, result.found, result.none, result.failed.map(f => f.id), result.skipped],
    ["stopped", 4, 1, 1, ["b", "d"], 1]);
  assert.match(result.message, /kotası doldu.*Kalan 1 ürün sorgulanmadı/);
  // Kullanıcı durdurursa kalanlar sorgulanmaz; sorun yoksa "done".
  let stop = false;
  const halted = await bulkRefresh(cards, async c => { if (c.id === "b") stop = true; return {kind: "found"}; }, () => stop, () => undefined);
  assert.deepEqual([halted.status, halted.checked, halted.skipped], ["stopped", 2, 3]);
  const all = await bulkRefresh(cards, async () => ({kind: "none"}), () => false, () => undefined);
  assert.deepEqual([all.status, all.checked, all.none, all.skipped], ["done", 5, 5, 0]);
});

// ── #100 inceleme düzeltmeleri ──────────────────────────────────────────────────────────────────────────────────────
// 4886598605: aynı toplamlı yeni kontrol (ör. A ₺735 ücretsiz → B ₺715 + ₺20) eski onayı geçersiz kılar.
test("statik demo: onay kontrol kimliğine bağlı; aynı toplamlı yeni kontrolde eski onay 409, yeni kimlikle yazılır", async () => {
  const start = Date.UTC(2026, 11, 11, 9);
  let now = start;
  const b = createDemoBackend(start, () => now);
  const ev = b.peek().panel.products.find(p => p.sku === "EV-104")!;
  now += 60_000;
  const first = (await b.client.market.refresh(ev.id, new AbortController().signal)).reply!.check!;
  // İkinci oturum aynı kartı yeniler: teklif aynı toplamla gelir ama kontrol yenidir.
  now += 60_000;
  const second = (await b.client.market.refresh(ev.id, new AbortController().signal)).reply!.check!;
  assert.equal(second.total, first.total); assert.notEqual(second.checkRevision, first.checkRevision);
  const old = await b.client.direct.save({action: "match-market", id: ev.id, revision: ev.revision, total: first.total!, check: first.checkRevision!});
  assert.equal(old.status, 409); assert.match(old.body.error!, /teklifi değişti/);
  assert.equal(b.peek().panel.products.find(p => p.sku === "EV-104")!.price, ev.price, "eski onay yazmaz");
  const listed = (await b.client.market.checks()).find(c => c.productId === ev.id)!;
  assert.equal(listed.checkRevision, second.checkRevision, "toplu okuma kimliği taşır");
  const ok = await b.client.direct.save({action: "match-market", id: ev.id, revision: ev.revision, total: second.total!, check: second.checkRevision!});
  assert.equal(ok.ok, true, JSON.stringify(ok.body));
});

// 4886598620: tekli/toplu yenileme → ikinci oturumda teklif değişir → ilk oturumda onay 409 → güncel özet gelir.
test("özet defteri: geciken açılış okuması satır sonucunu ezmez; çakışmadan sonra başlayan okuma yenilenmiş kartı da günceller", async () => {
  const start = Date.UTC(2026, 11, 11, 9);
  let now = start, clock = 0;
  const b = createDemoBackend(start, () => now);
  const ev = b.peek().panel.products.find(p => p.sku === "EV-104")!, other = b.peek().panel.products.find(p => p.sku === "MT-132")!;
  let book = emptyBook();
  // Açılış okuması başlar ama yanıtı gecikir.
  const openingStamp = ++clock, opening = await b.client.market.checks();
  // İlk oturum satırı (veya toplu yenileme aynı yolu kullanır) yeniler.
  now += 60_000;
  const rowStamp = ++clock, row = (await b.client.market.refresh(ev.id, new AbortController().signal)).reply!.check!;
  book = mergeRow(book, row, rowStamp);
  book = mergeRead(book, opening, openingStamp);
  assert.equal(book.checks.get(ev.id)!.checkRevision, row.checkRevision, "geciken açılış okuması yeni satır sonucunu ezmez");
  assert.ok(book.checks.has(other.id), "diğer kartlar açılış okumasından gelir");
  // İkinci oturum aynı kartı yeniler.
  now += 60_000;
  const newer = (await b.client.market.refresh(ev.id, new AbortController().signal)).reply!.check!;
  // İlk oturum ekrandaki özetle onaylar: 409.
  const shown = book.checks.get(ev.id)!;
  const conflict = await b.client.direct.save({action: "match-market", id: ev.id, revision: ev.revision, total: shown.total!, check: shown.checkRevision!});
  assert.equal(conflict.status, 409);
  // Çakışmadan sonra başlayan okuma kartın güncel özetini uygular; yeni kimlikle onay yazılır.
  const afterStamp = ++clock;
  book = mergeRead(book, await b.client.market.checks(), afterStamp);
  const fresh = book.checks.get(ev.id)!;
  assert.equal(fresh.checkRevision, newer.checkRevision);
  assert.deepEqual(matchTarget({price: ev.price}, fresh, false), {total: newer.total, check: newer.checkRevision});
  assert.equal((await b.client.direct.save({action: "match-market", id: ev.id, revision: ev.revision, total: fresh.total!, check: fresh.checkRevision!})).ok, true);
  // Doğrulanmış teklif kalmadıysa (ikinci oturumda "none") okunan özet eşitlemeyi kapatır.
  const none = {...fresh, status: "none" as const, total: null, price: null, shipping: null, seller: null, checkRevision: fresh.checkRevision! + 1};
  book = mergeRead(book, [none], ++clock);
  assert.ok("reason" in matchTarget({price: 1}, book.checks.get(ev.id), false));
  // Okumadan önce başlamış geç satır yanıtı da daha yeni okumayı ezmez.
  assert.equal(mergeRow(book, fresh, afterStamp).checks.get(ev.id)!.status, "none");
});

// 4886739197: sıra kayıt kimliğiyle. B'nin toplu yenilemesi (POST) sürerken başka karttaki 409 sonrası GET B'nin eski ₺730
// kaydını okur; POST ardından ₺750'lik yeni kayıtla dönünce ekranda yeni kayıt kalır. Ters sırada da eski kayıt yeniyi ezmez.
test("özet defteri: daha erken başlayan POST'un yeni kaydı sonra başlayan GET'in eski kaydına üstün; eski GET yeniyi ezmez", () => {
  const base: MarketCheck = {productId: "B", status: "found", checkedAt: 1, total: 73000, price: 73000, shipping: 0, seller: "A", link: null, note: null, offers: [], checkRevision: 100};
  const old730 = base, new750 = {...base, total: 75000, price: 75000, checkRevision: 200};
  let book = mergeRead(emptyBook(), [old730], 1);
  const postStamp = 2, getStamp = 3;                       // B'nin POST'u önce başlar, 409 sonrası GET sonra
  book = mergeRead(book, [old730], getStamp);              // GET, POST yazmadan önce eski kaydı okur
  book = mergeRow(book, new750, postStamp);                // POST yeni kayıtla döner (damgası küçük)
  assert.equal(book.checks.get("B")!.total, 75000, "daha yeni kayıt ekranda");
  book = mergeRead(book, [old730], 4);                     // daha geç başlayıp gecikmeli dönen GET eski kaydı taşırsa
  assert.equal(book.checks.get("B")!.total, 75000, "eski kayıt yeniyi ezmez");
  // Ters sıra: POST önce döner, sonra geciken açılış GET'i eski kaydı getirir.
  let other = mergeRow(emptyBook(), new750, 5);
  other = mergeRead(other, [old730], 1);
  assert.equal(other.checks.get("B")!.checkRevision, 200);
  // Kimliksiz özette damga kuralı sürer.
  const bare = {...base, checkRevision: undefined};
  assert.equal(mergeRead(mergeRow(emptyBook(), bare, 5), [{...bare, total: 1}], 4).checks.get("B")!.total, 73000);
});

// 4886739201: açık pencere → toplu yenileme ürüne ulaşır → onay engellenir → yeni teklif gelince yeniden onay.
test("eşitleme penceresi: kart sorgulanırken onay kapalı; yeni teklif gelince yeniden onay, aynı kimlikte hazır", () => {
  const approved = {total: 73000, check: 100, revision: "r1"};
  assert.equal(matchGate({approved, total: 73000, check: 100, revision: "r1", checking: false}), "ready");
  assert.equal(matchGate({approved, total: 73000, check: 100, revision: "r1", checking: true}), "checking", "toplu yenileme ürüne ulaştı");
  assert.equal(matchGate({approved, total: 75000, check: 200, revision: "r1", checking: false}), "changed", "yeni teklif");
  assert.equal(matchGate({approved, total: 73000, check: 200, revision: "r1", checking: false}), "changed", "aynı toplam, yeni kontrol");
  assert.equal(matchGate({approved: {...approved, total: 75000, check: 200}, total: 75000, check: 200, revision: "r1", checking: false}), "ready");
  assert.equal(matchGate({approved, total: null, check: null, revision: "r1", checking: true}), "none", "teklif kalmadı");
});
