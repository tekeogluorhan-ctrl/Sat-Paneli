// Yönetim Raporu gezinmesi (#68): görünüm grupları ve adres ayrıştırması.
import assert from "node:assert/strict";
import test from "node:test";
import { managementViews, viewFromHash, viewGroups, viewHash, viewLabel } from "../app/management/views";
import { viewFromLocation } from "../lib/site-name";

test("görünümler üç başlıkta, sırası ve adları sabit (#68)", () => {
  assert.deepEqual(viewGroups.map(g => [g.label, g.views.map(([, label]) => label)]), [
    ["Kâr", ["Gerçekleşen kâr", "Satış satırları", "Dönemler"]],
    ["Ürün ve kanal", ["Kanallar", "İadeler"]],
    ["Para", ["İşletme", "Nakit", "Hakediş"]],
  ]);
  assert.deepEqual(managementViews, ["karlilik", "satirlar", "donemler", "kanallar", "iadeler", "isletme", "nakit", "hakedis"]);
  assert.equal(viewLabel("nakit"), "Nakit");
});

test("adresteki görünüm: alt yol, bilinmeyen görünüm ve başka bölüm (#68)", () => {
  assert.equal(viewFromHash("#yonetim/nakit"), "nakit");
  assert.equal(viewFromHash("#yonetim/iadeler?donem=bu-ay"), "iadeler", "sorgu yok sayılır");
  assert.equal(viewFromHash("#yonetim"), "karlilik");
  assert.equal(viewFromHash("#yonetim/xyz"), "karlilik", "bilinmeyen görünüm Kârlılık");
  assert.equal(viewFromHash("#ozet"), null, "Yönetim Raporu dışı");
  assert.equal(viewFromHash(""), null);
  assert.equal(viewHash("nakit"), "yonetim/nakit");
  const sections = ["ozet", "yonetim", "piyasa"];
  assert.equal(viewFromLocation("#yonetim/nakit", "", sections), "yonetim", "ana bölüm alt yolu yok sayar");
  assert.equal(viewFromLocation("#yonetim?donem=bu-ay", "", sections), "yonetim");
  assert.equal(viewFromLocation("#bilinmeyen/nakit", "", sections), null);
});

// ── Ortak dönem ve para birimi (#69) ──
import { customPeriod, defaultScope, monthScope, presetPatch, scopeCurrencies, scopeFromHash, scopeMonth, scopePeriod, scopeQuery, singlePreset } from "../app/management/views";
import { istanbulDate } from "../lib/commerce/management";

const now = Date.parse("2026-12-05T09:00:00Z");
const text = (p: {start: number; end: number} | null) => p && istanbulDate(p.start) + "…" + istanbulDate(p.end - 86_400_000);

test("adresteki ortak seçim: hazır dönem, özel tarih, para birimi ve geçersiz değerler (#69)", () => {
  assert.deepEqual(scopeFromHash("#yonetim/kanallar", now), defaultScope(now));
  assert.equal(text(scopePeriod(defaultScope(now), now)), "2026-11-06…2026-12-05", "Son 30 gün");
  const month = scopeFromHash("#yonetim/iadeler?donem=bu-ay", now);
  assert.equal(month.preset, "month-to-date");
  assert.equal(text(scopePeriod(month, now)), "2026-12-01…2026-12-05");
  assert.equal(scopeFromHash("#yonetim?donem=gecen-ay&para=usd", now).currency, "USD", "para birimi büyük harfe çevrilir");
  assert.equal(text(scopePeriod(scopeFromHash("#yonetim?donem=gecen-ay", now), now)), "2026-11-01…2026-11-30");
  const custom = scopeFromHash("#yonetim/donemler?donem=2026-11-01_2026-11-30&para=EUR", now);
  assert.deepEqual(custom, {preset: "custom", start: "2026-11-01", end: "2026-11-30", currency: "EUR"});
  for (const bad of ["2026-11-30_2026-11-01", "2025-01-01_2026-12-01", "2026-13-01_2026-13-02", "abc", "2026-11-01"])
    assert.deepEqual(scopeFromHash("#yonetim?donem=" + bad + "&para=1Y", now), defaultScope(now), "geçersiz: " + bad);
  assert.equal(customPeriod("2026-01-01", "2027-02-05"), null, "401 gün: 400 günden uzun");
  assert.notEqual(customPeriod("2026-01-01", "2027-02-04"), null, "tam 400 gün");
});

test("adres yazımı varsayılanı atlar; özel tarih ve tek dönemli seçenek (#69)", () => {
  assert.equal(scopeQuery(defaultScope(now)), "");
  assert.equal(scopeQuery({...defaultScope(now), preset: "last-month", currency: "USD"}), "?donem=gecen-ay&para=USD");
  assert.equal(scopeQuery({preset: "custom", start: "2026-10-01", end: "2026-10-31", currency: "TRY"}), "?donem=2026-10-01_2026-10-31");
  for (const s of [{...defaultScope(now), preset: "year-over-year" as const}, {preset: "custom" as const, start: "2026-10-01", end: "2026-10-31", currency: "USD"}])
    assert.deepEqual(scopeFromHash("#yonetim/kanallar" + scopeQuery(s), now), s, "gidiş-dönüş");
  assert.equal(singlePreset({...defaultScope(now), preset: "year-over-year"}), "month-to-date", "Geçen yılın aynı günleri → tek dönemde Bu ay");
  assert.deepEqual(presetPatch("custom", {...defaultScope(now), preset: "last-month"}, now), {preset: "custom", start: "2026-11-01", end: "2026-11-30"}, "özel tarih mevcut dönemle dolar");
  assert.deepEqual(presetPatch("bilinmeyen", defaultScope(now), now), {});
});

test("İşletme ayı ↔ ortak dönem; yıl sınırı (#69)", () => {
  assert.equal(scopeMonth(defaultScope(now), now), "2026-12", "Son 30 gün → bitiş ayı");
  assert.equal(scopeMonth({...defaultScope(now), preset: "last-month"}, now), "2026-11");
  assert.equal(scopeMonth({preset: "custom", start: "2026-10-15", end: "2026-11-02", currency: "TRY"}, now), "2026-11");
  assert.equal(scopeMonth({preset: "custom", start: "x", end: "y", currency: "TRY"}, now), "2026-12", "geçersiz → bu ay");
  assert.deepEqual(monthScope("2026-12", now), {preset: "month-to-date", start: "2026-12-01", end: "2026-12-05"});
  assert.deepEqual(monthScope("2026-11", now), {preset: "last-month", start: "2026-11-01", end: "2026-11-30"});
  assert.deepEqual(monthScope("2026-10", now), {preset: "custom", start: "2026-10-01", end: "2026-10-31"});
  const january = Date.parse("2027-01-10T09:00:00Z");
  assert.deepEqual(monthScope("2026-12", january), {preset: "last-month", start: "2026-12-01", end: "2026-12-31"}, "Ocak'ta Aralık geçen aydır");
  assert.equal(scopeMonth({...defaultScope(january), preset: "last-month"}, january), "2026-12");
});

import { returnKindFromHash } from "../app/management/views";

test("Bugün yapılacaklar → İadeler kapsamı adresten (#72)", () => {
  assert.equal(returnKindFromHash("#yonetim/iadeler?kapsam=yuksek"), "high");
  assert.equal(returnKindFromHash("#yonetim/iadeler?donem=bu-ay&kapsam=tum&para=USD"), "all");
  assert.equal(returnKindFromHash("#yonetim/iadeler?kapsam=iade-alanlar"), "returned");
  assert.equal(returnKindFromHash("#yonetim/iadeler?kapsam=toString"), null, "nesne özelliği kapsam değildir");
  assert.equal(returnKindFromHash("#yonetim/iadeler"), null);
});

import { productTabFromHash } from "../lib/site-name";

test("#86 Ürünler ve stok sekmeleri adresten okunur; bilinmeyen alt yol Envanter", () => {
  assert.equal(productTabFromHash("#urunler"), "envanter");
  assert.equal(productTabFromHash("#urunler/stok-plani"), "stok-plani");
  assert.equal(productTabFromHash("#urunler/tedarik?x=1"), "tedarik");
  assert.equal(productTabFromHash("#urunler/satis-fiyatlari"), "satis-fiyatlari");
  assert.equal(productTabFromHash("#urunler/yok"), "envanter");
  assert.equal(productTabFromHash("#yonetim/tedarik"), "envanter");
});

test("#69 inceleme 7579082598: seçili para birimi veride olmasa da korunur, seçeneklere eklenir ve boş sonuç işaretlenir", () => {
  // Yalnız TRY verisi olan dönem, ?para=USD adresinde USD kalır; TRY tutarı gösterilmez.
  const usd = scopeFromHash("#yonetim/iadeler?para=USD", Date.parse("2026-12-05T15:00:00+03:00"));
  assert.equal(usd.currency, "USD");
  assert.deepEqual(scopeCurrencies(["TRY", "TRY"], usd.currency), {codes: ["TRY", "USD"], currency: "USD", empty: true});
  assert.equal(scopeQuery({...usd}), "?para=USD");
  // Veride olan birim: seçenekler değişmez, boş değil.
  assert.deepEqual(scopeCurrencies(["USD", "TRY"], "TRY"), {codes: ["TRY", "USD"], currency: "TRY", empty: false});
  // Hiç veri yokken varsayılan TRY korunur.
  assert.deepEqual(scopeCurrencies([], "TRY"), {codes: ["TRY"], currency: "TRY", empty: true});
});
