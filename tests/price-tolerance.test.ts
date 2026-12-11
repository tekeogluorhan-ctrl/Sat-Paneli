// #102 Satış fiyatlarında piyasa farkı ve ürün bazlı tolerans aralığı.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardReview, cardTolerance, gapText, toleranceAction } from "../app/sale-prices";
import { createDemoBackend } from "../demo/demo-backend";
import { directCommand } from "../lib/commerce/panel-commands";
import {
  defaultTolerance, parsePercentBp, percentText, priceGap, priceReview, toleranceRange, toleranceText, type MarketCheck,
} from "../lib/commerce/profit";

const found = (total: number | null, status: MarketCheck["status"] = "found"): MarketCheck =>
  ({productId: "p", status, checkedAt: 1, total, price: total, shipping: 0, seller: "A", link: null, note: null, offers: [], checkRevision: 1});
const review = (price: number, market: number, lowerBp = 500, upperBp = 500) => priceReview(priceGap(price, found(market)), {lowerBp, upperBp});

test("₺465,00 satış ve ₺440,68 piyasa: ₺24,32 · %5,52 üstünde; varsayılanda gözden geçir, üst %8 ile aralıkta", () => {
  const gap = priceGap(46500, found(44068));
  assert.deepEqual(gap, {status: "above", price: 46500, market: 44068, diff: 2432, pctBp: 552});
  assert.equal(gapText(gap), "₺24,32 · %5,52 üstünde");
  assert.equal(priceReview(gap, defaultTolerance), "above");
  assert.equal(priceReview(gap, {lowerBp: 500, upperBp: 800}), "in");
  const below = priceGap(41000, found(44068));
  assert.equal(gapText(below), "₺30,68 · %6,96 altında");
  assert.equal(priceReview(below, defaultTolerance), "below");
  assert.equal(gapText(priceGap(44068, found(44068))), "Piyasa fiyatıyla eşit");
});

test("sınırlar dahil: ₺100'de ±%5 → ₺95 ve ₺105 içeride, ₺94,99 ve ₺105,01 dışarıda; %3 / %8 → ₺97–₺108", () => {
  assert.deepEqual([9500, 10500, 9499, 10501].map(p => review(p, 10000)), ["in", "in", "below", "above"]);
  assert.deepEqual([9700, 10800, 9699, 10801].map(p => review(p, 10000, 300, 800)), ["in", "in", "below", "above"]);
  assert.deepEqual(toleranceRange(10000, {lowerBp: 300, upperBp: 800}), {min: 9700, max: 10800});
  // Tam karşılaştırma: gösterimde %5,00'a yuvarlanan ama sınırı aşan tutar dışarıda.
  const edge = priceGap(105_001, found(100_000));
  assert.equal(percentText(edge.status === "above" ? edge.pctBp : 0), "%5");
  assert.equal(priceReview(edge, defaultTolerance), "above");
});

test("fiyatı eksik, teklifi olmayan veya piyasa toplamı geçersiz satır uyarı üretmez", () => {
  for (const [price, check] of [[null, found(10000)], [0, found(10000)], [10000, found(null, "none")], [10000, undefined], [10000, found(0)], [10000, found(-5)]] as const) {
    const gap = priceGap(price, check);
    assert.ok(gap.status === "no-price" || gap.status === "no-offer");
    assert.equal(priceReview(gap, defaultTolerance), "none");
  }
  assert.match(gapText(priceGap(null, found(1))), /Satış fiyatı girilmemiş/);
  assert.match(gapText(priceGap(1, undefined)), /Karşılaştırılabilir teklif yok/);
});

test("yüzde girişi: virgül ve nokta eşdeğer, en çok iki ondalık; alt ≤ %100, üst ≤ %1.000; sunucu şeması aynı sınırlar", () => {
  assert.deepEqual(["3", "7,5", "7.25", "%8", "0", "100"].map(t => parsePercentBp(t, 10_000)), [300, 750, 725, 800, 0, 10_000]);
  for (const bad of ["", "-1", "1,234", "1.000,5", "abc", "100,01"]) assert.equal(parsePercentBp(bad, 10_000), null, bad);
  assert.equal(parsePercentBp("1000", 100_000), 100_000);
  assert.equal(toleranceText({lowerBp: 300, upperBp: 750}), "−%3 / +%7,50");
  const id = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
  assert.equal(directCommand.safeParse({action: "set-tolerance", id, revision: null, lowerBp: 300, upperBp: 800}).success, true);
  for (const bad of [{lowerBp: 10_001, upperBp: 1}, {lowerBp: 1, upperBp: 100_001}, {lowerBp: 1.5, upperBp: 1}, {lowerBp: -1, upperBp: 1}])
    assert.equal(directCommand.safeParse({action: "set-tolerance", id, revision: null, ...bad}).success, false);
});

test("statik demo: tolerans yalnız o kartı değiştirir; fiyat ve kart revizyonu değişmez; eşzamanlı kayıt 409; varsayılana dön", async () => {
  const start = Date.UTC(2026, 11, 11, 9);
  const b = createDemoBackend(start, () => start);
  const before = b.peek().panel.products;
  const ev207 = before.find(p => p.sku === "EV-207")!, mt = before.find(p => p.sku === "MT-132")!;
  assert.deepEqual(ev207.tolerance && [ev207.tolerance.lowerBp, ev207.tolerance.upperBp], [300, 1000], "örnek özel aralık");
  assert.equal(mt.tolerance, null); assert.deepEqual(cardTolerance(mt), defaultTolerance, "özel ayarı olmayan kart varsayılan");
  const saved = await b.client.direct.save({action: "set-tolerance", id: mt.id, revision: null, lowerBp: 300, upperBp: 800});
  assert.equal(saved.ok, true, JSON.stringify(saved.body));
  const after = b.peek().panel.products, mt2 = after.find(p => p.sku === "MT-132")!;
  assert.deepEqual([mt2.tolerance!.lowerBp, mt2.tolerance!.upperBp, mt2.tolerance!.revision, mt2.price, mt2.revision], [300, 800, saved.body.revision, mt.price, mt.revision]);
  for (const p of after.filter(p => p.id !== mt.id)) assert.deepEqual(p, before.find(x => x.id === p.id), "diğer kartlar değişmez");
  assert.equal((await b.client.direct.save({action: "set-tolerance", id: mt.id, revision: null, lowerBp: 100, upperBp: 100})).status, 409, "ikinci oturum eski durumla");
  assert.equal((await b.client.direct.save({action: "reset-tolerance", id: mt.id, revision: "00000000-0000-4000-8000-999999999999"})).status, 409);
  const reset = await b.client.direct.save({action: "reset-tolerance", id: mt.id, revision: mt2.tolerance!.revision});
  assert.equal(reset.ok, true);
  const final = b.peek().panel.products;
  assert.equal(final.find(p => p.id === mt.id)!.tolerance, null);
  assert.deepEqual(final.find(p => p.id === ev207.id)!.tolerance, ev207.tolerance, "varsayılana dön yalnız seçilen kartı etkiler");
});

test("statik demo: tolerans dışı sayısı tüm kartlarda; fiyat ve tolerans değişince güncellenir; aramaya göre daralır", async () => {
  const start = Date.UTC(2026, 11, 11, 9);
  const b = createDemoBackend(start, () => start);
  const checks = new Map((await b.client.market.checks()).map(c => [c.productId, c]));
  const outside = () => b.peek().panel.products.filter(c => ["above", "below"].includes(cardReview(c, checks.get(c.id)).review));
  const ev207 = b.peek().panel.products.find(p => p.sku === "EV-207")!, mt = b.peek().panel.products.find(p => p.sku === "MT-132")!;
  const r207 = cardReview(ev207, checks.get(ev207.id)), r132 = cardReview(mt, checks.get(mt.id));
  assert.equal(r207.review, "in", "EV-207 (+%8,70) özel −%3 / +%10 ile aralıkta");
  assert.equal(r132.review, "above", "MT-132 varsayılan ±%5 dışında");
  const n = outside().length;
  assert.ok(n >= 1 && outside().every(c => checks.get(c.id)?.status === "found"));
  // Fiyatı piyasaya eşitleyince uyarı kalkar; tolerans genişletilince de kalkar.
  await b.client.direct.save({action: "set-price", id: mt.id, revision: mt.revision, price: checks.get(mt.id)!.total!});
  assert.equal(outside().length, n - 1);
  const raised = b.peek().panel.products.find(p => p.id === mt.id)!;
  await b.client.direct.save({action: "set-price", id: mt.id, revision: raised.revision, price: Math.round(checks.get(mt.id)!.total! * 1.2)});
  assert.equal(outside().length, n);
  await b.client.direct.save({action: "set-tolerance", id: mt.id, revision: null, lowerBp: 500, upperBp: 2500});
  assert.equal(outside().length, n - 1);
});

// İnceleme 4887172241: taslak açılış revizyonuna bağlı; arka planda gelen başka oturum ayarı kendiliğinden kullanılmaz.
test("tolerans penceresi: açık pencere → başka oturum kaydeder → arka plan okuması → eski Kaydet ve Varsayılana dön engellenir", async () => {
  const start = Date.UTC(2026, 11, 11, 9);
  const b = createDemoBackend(start, () => start);
  const card = () => b.peek().panel.products.find(p => p.sku === "MT-132")!;
  const first = await b.client.direct.save({action: "set-tolerance", id: card().id, revision: null, lowerBp: 300, upperBp: 800});
  assert.equal(first.ok, true);
  const opened = card().tolerance!;                                   // pencere −%3/+%8, r1 ile açılır
  const cardRevision = card().revision;
  // Kullanıcı alt sınırı %2 yaparken başka oturum −%4/+%10 kaydeder; panel arka planda okur.
  const other = await b.client.direct.save({action: "set-tolerance", id: card().id, revision: opened.revision, lowerBp: 400, upperBp: 1000});
  assert.equal(other.ok, true);
  const current = card().tolerance!;
  assert.notEqual(current.revision, opened.revision);
  assert.equal(card().revision, cardRevision, "tolerans kart revizyonunu değiştirmez");
  const save = toleranceAction(opened, current, card().id, {kind: "save", lowerBp: 200, upperBp: 800});
  const reset = toleranceAction(opened, current, card().id, {kind: "reset"});
  assert.ok("blocked" in save && "blocked" in reset, "iki eylem de yeni revizyona kendiliğinden geçmez");
  // Açılış revizyonuyla gönderilse de sunucu (demo) 409 verir; diğer oturumun ayarı korunur.
  assert.equal((await b.client.direct.save({action: "set-tolerance", id: card().id, revision: opened.revision, lowerBp: 200, upperBp: 800})).status, 409);
  assert.equal((await b.client.direct.save({action: "reset-tolerance", id: card().id, revision: opened.revision})).status, 409);
  assert.deepEqual([card().tolerance!.lowerBp, card().tolerance!.upperBp], [400, 1000]);
  // Kullanıcı güncel ayarı açıkça yükleyince (taban = güncel) kaydedebilir ya da varsayılana dönebilir.
  const loaded = card().tolerance!;
  const after = toleranceAction(loaded, card().tolerance!, card().id, {kind: "save", lowerBp: 200, upperBp: 1000});
  assert.ok(!("blocked" in after));
  assert.equal((await b.client.direct.save(after)).ok, true);
  assert.deepEqual([card().tolerance!.lowerBp, card().tolerance!.upperBp], [200, 1000]);
  const resetNow = toleranceAction(card().tolerance!, card().tolerance!, card().id, {kind: "reset"});
  assert.equal((await b.client.direct.save(resetNow as never)).ok, true);
  assert.equal(card().tolerance, null);
});

test("tolerans penceresi: açılışta özel ayar yokken başka oturum özel aralık oluşturur; kullanıcı güncel ayarı gördükten sonra kaydeder", async () => {
  const start = Date.UTC(2026, 11, 11, 9);
  const b = createDemoBackend(start, () => start);
  const card = () => b.peek().panel.products.find(p => p.sku === "EV-104")!;
  const opened = card().tolerance ?? null;                            // varsayılan, revizyon yok
  assert.equal(opened, null);
  assert.equal((await b.client.direct.save({action: "set-tolerance", id: card().id, revision: null, lowerBp: 400, upperBp: 1000})).ok, true);
  const current = card().tolerance!;
  const blocked = toleranceAction(opened, current, card().id, {kind: "save", lowerBp: 300, upperBp: 800});
  assert.ok("blocked" in blocked, "özel ayar yokken açılan taslak yeni özel ayarın üstüne yazmaz");
  assert.ok("blocked" in toleranceAction(null, null, card().id, {kind: "reset"}), "özel ayar yokken varsayılana dön yok");
  assert.equal((await b.client.direct.save({action: "set-tolerance", id: card().id, revision: null, lowerBp: 300, upperBp: 800})).status, 409);
  const reviewed = toleranceAction(current, card().tolerance!, card().id, {kind: "save", lowerBp: 300, upperBp: 800});
  assert.deepEqual(reviewed, {action: "set-tolerance", id: card().id, revision: current.revision, lowerBp: 300, upperBp: 800});
  assert.equal((await b.client.direct.save(reviewed as never)).ok, true);
  assert.deepEqual([card().tolerance!.lowerBp, card().tolerance!.upperBp], [300, 800]);
  // Tersi: açılışta özel ayar varken başka oturum varsayılana döner; eski taslak da engellenir.
  const before = card().tolerance!;
  assert.equal((await b.client.direct.save({action: "reset-tolerance", id: card().id, revision: before.revision})).ok, true);
  assert.ok("blocked" in toleranceAction(before, null, card().id, {kind: "save", lowerBp: 100, upperBp: 100}));
});
