// #59 Fiyat simülasyonu: aynı SKU'nun kanal/mağaza kayıtlarına aynı değişiklik; kayıt değişmez.
import assert from "node:assert/strict";
import { test } from "node:test";
import { noSimulationChange, parseSigned, simulate, simulateSku, simulationSkus, type ProfitRecord, type SimulationChange } from "../lib/commerce/profit";

const record = (extra: Partial<ProfitRecord> = {}): ProfitRecord => ({id: "r-ty", revision: "v1", sku: "SM-1", name: "Simülasyon ürünü", channel: "trendyol",
  account: "TY Mağaza", currency: "TRY", sale: 100_000, purchase: 60_000, shipping: 6_000, extra: 4_000, commissionBp: 1_000, units: 10, ...extra});
const change = (patch: Partial<SimulationChange>): SimulationChange => ({...noSimulationChange, ...patch});

test("#59 %5 indirim: ₺1.000 → ₺950, komisyon ₺95, birim kâr ₺200 → ₺155, aynı toplam için 13 adet, başabaş ₺777,78", () => {
  const base = record();
  const same = simulate(base, noSimulationChange);
  assert.deepEqual([same.before.profit, same.before.total, same.after!.profit, same.units], [20_000, 200_000, 20_000, 10]);
  const r = simulate(base, change({price: {kind: "percent", value: -500}}));
  assert.deepEqual([r.after!.sale, r.after!.commission, r.after!.profit, r.after!.total], [95_000, 9_500, 15_500, 155_000]);
  assert.equal(r.units, 13, "200.000 / 15.500 = 12,9 → 13");
  assert.equal(r.breakEven, 77_778);
  assert.equal(r.after!.margin!.toFixed(2), "16.32");
  assert.equal(r.note, null);
  assert.deepEqual(base, record(), "kayıt değişmez");
  // Kargo +₺10 → birim kâr ₺190; başabaş ₺788,89.
  const ship = simulate(base, change({shipping: 1_000}));
  assert.deepEqual([ship.after!.profit, ship.units, ship.breakEven], [19_000, 11, 78_889]);
  // ₺ ile fiyat ve alış değişimi, komisyon puanı.
  const mixed = simulate(base, change({price: {kind: "amount", value: -5_000}, purchase: {kind: "percent", value: 1_000}, commissionPoints: 200}));
  assert.deepEqual([mixed.after!.sale, mixed.after!.purchase, mixed.after!.commissionBp, mixed.after!.commission, mixed.after!.profit], [95_000, 66_000, 1_200, 11_400, 7_600]);
});

test("#59 kârla korunamaz, kayıtta kâr yok ve geçersiz sonuç hesap üretmez", () => {
  const loss = simulate(record(), change({price: {kind: "percent", value: -3_000}}));
  assert.deepEqual([loss.after!.profit < 0, loss.units, loss.note], [true, null, "Kârla korunamaz"]);
  const even = simulate(record({sale: 77_778}), change({}));
  assert.deepEqual([even.after!.profit, even.units, even.note], [0, null, "Kârla korunamaz"]);
  const noProfit = simulate(record({sale: 70_000}), change({price: {kind: "percent", value: 2_000}}));
  assert.deepEqual([noProfit.before.total < 0, noProfit.after!.profit > 0, noProfit.units, noProfit.note], [true, true, null, "Kayıtta toplam kâr yok"]);
  for (const [c, note] of [
    [change({price: {kind: "percent", value: -10_000}}), "Yeni satış fiyatı sıfır veya altında"],
    [change({purchase: {kind: "amount", value: -70_000}}), "Yeni alış fiyatı sıfırın altında"],
    [change({shipping: -7_000}), "Yeni kargo sıfırın altında"],
    [change({commissionPoints: -1_100}), "Yeni komisyon oranı %0–%100 dışında"],
    [change({commissionPoints: 9_100}), "Yeni komisyon oranı %0–%100 dışında"],
    [change({price: {kind: "amount", value: 999_999_999}}), "Tutar sınırı aşıldı"],
  ] as const) {
    const r = simulate(record(), c);
    assert.deepEqual([r.after, r.breakEven, r.units, r.note], [null, null, null, note]);
  }
  // %100 komisyonda başabaş yok.
  assert.equal(simulate(record(), change({commissionPoints: 9_000})).breakEven, null);
  // Girdi ayrıştırma: boş = değişiklik yok; eksi işaretleri; geçersiz girdi null.
  assert.deepEqual(["", "5", "-5", "−5", "+2,5", "0,5", "1.250,75"].map(parseSigned), [0, 500, -500, -500, 250, 50, 125_075]);
  assert.deepEqual(["abc", "-", "5%", "1,234", "--5"].map(parseSigned), [null, null, null, null, null]);
});

test("#59 aynı SKU'nun farklı kanal ve adetleri ayrı satır; para birimleri ayrı seçenek", () => {
  const records = [
    record(),
    record({id: "r-hb", channel: "hepsiburada", account: "HB Mağaza", sale: 105_000, commissionBp: 1_500, shipping: 4_900, units: 4}),
    record({id: "r-man", channel: "manual", account: undefined, commissionBp: 0, shipping: 0, units: 34}),
    record({id: "r-usd", channel: "shopify", account: "Shop", currency: "USD", sale: 3_000, purchase: 1_500, shipping: 300, extra: 0, commissionBp: 300, units: 5}),
    record({id: "r-other", sku: "SM-2", name: "Başka ürün"}),
  ];
  const skus = simulationSkus(records);
  assert.deepEqual(skus.map(s => [s.sku, s.currency, s.count]), [["SM-1", "TRY", 3], ["SM-1", "USD", 1], ["SM-2", "TRY", 1]]);
  const r = simulateSku(records, skus[0].key, change({price: {kind: "percent", value: -500}}));
  assert.deepEqual(r.rows.map(x => [x.record.channel, x.record.units, x.after!.sale]), [["hepsiburada", 4, 99_750], ["manual", 34, 95_000], ["trendyol", 10, 95_000]]);
  const hb = r.rows[0];
  // Hepsiburada: ₺1.050 − ₺600 − ₺49 − ₺40 − ₺157,50 = ₺203,50 → ₺997,50 − ... − ₺149,63 = ₺158,87; 4 adet toplamı için 6 adet.
  assert.deepEqual([hb.before.profit, hb.after!.commission, hb.after!.profit, hb.units], [20_350, 14_963, 15_887, 6]);
  // Doğrudan satış: komisyon ve kargo yok; ₺1.000 − ₺600 − ₺40 = ₺360 → ₺310; 34 adetlik toplam için 40 adet (39,5 yukarı).
  assert.deepEqual([r.rows[1].before.profit, r.rows[1].after!.profit, r.rows[1].units], [36_000, 31_000, 40]);
  assert.equal(r.before, 20_350 * 4 + 36_000 * 34 + 20_000 * 10);
  assert.equal(r.after, 15_887 * 4 + 31_000 * 34 + 15_500 * 10);
  assert.ok(!r.rows.some(x => x.record.currency === "USD"), "USD satırı TRY simülasyonuna girmez");
  const usd = simulateSku(records, skus[1].key, change({price: {kind: "percent", value: -500}}));
  assert.deepEqual(usd.rows.map(x => [x.record.channel, x.after!.sale, x.after!.profit]), [["shopify", 2_850, 2_850 - 1_500 - 300 - 86]]);
  // Bir satır geçersizse toplam yok.
  assert.equal(simulateSku(records, skus[0].key, change({shipping: -5_000})).after, null);
});
