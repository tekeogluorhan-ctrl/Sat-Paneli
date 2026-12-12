// #112 Hareketli ağırlıklı ortalama: saf hesap kuralları (kabul örneği, son adet, bölme, iade payı, geç sipariş simülasyonu).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyExit, applyReceipt, applyRevalue, averageCost, divideRound, emptyPool, exitCost, moneyText, parseMoney,
  returnShare, safeNumber, simulate, splitAmount, type Pool,
} from "../lib/commerce/stock-ledger";

test("kabul örneği: 10/6.000 alım, 4 satış, 5/4.000 alım, 2 satış → 1.381,82 çıkış, 6.218,18 kalan", () => {
  let pool: Pool = emptyPool();
  pool = applyReceipt(pool, 10n, 600_000n);
  assert.deepEqual(pool, {units: 10n, value: 600_000n, state: "known"});
  assert.equal(averageCost(pool), 60_000n);
  const first = applyExit(pool, 4n);
  assert.equal(first.cost, 240_000n);
  assert.equal(first.state, "final");
  pool = first.pool;
  assert.deepEqual(pool, {units: 6n, value: 360_000n, state: "known"});
  pool = applyReceipt(pool, 5n, 400_000n);
  assert.deepEqual(pool, {units: 11n, value: 760_000n, state: "known"});
  assert.equal(averageCost(pool), 69_091n, "690,91 TL görünür ortalama");
  const second = applyExit(pool, 2n);
  assert.equal(second.cost, 138_182n, "1.381,82 TL");
  assert.deepEqual(second.pool, {units: 9n, value: 621_818n, state: "known"}, "6.218,18 TL kalan");
  assert.equal(averageCost(second.pool), 69_091n);
  // Net kâr: 2.000 − 1.381,82 − 200 − 100 = 318,18 TL; ilk satışın 2.400 TL'si sonraki alımla değişmez.
  assert.equal(200_000n - second.cost! - 20_000n - 10_000n, 31_818n);
  assert.equal(first.cost, 240_000n);
});

test("yedi adet / 100 TL parça parça: çıkışların toplamı 100 TL, son adetle bakiye 0", () => {
  let pool = applyReceipt(emptyPool(), 7n, 10_000n), total = 0n;
  for (const n of [1n, 2n, 1n, 3n]) {
    const r = applyExit(pool, n);
    assert.equal(r.state, "final");
    total += r.cost!; pool = r.pool;
  }
  assert.equal(total, 10_000n);
  assert.deepEqual(pool, emptyPool());
  // 1 adet: 10000/7 = 1428,57 → 1429 (yukarı yuvarlama), kalan doğru taşınır.
  assert.equal(exitCost(applyReceipt(emptyPool(), 7n, 10_000n), 1n), 1_429n);
});

test("yuvarlama: en yakın kuruş, eşitlikte yukarı; büyük değerler BigInt", () => {
  assert.equal(divideRound(5n, 2n), 3n);
  assert.equal(divideRound(4n, 3n), 1n);
  assert.equal(divideRound(5n, 3n), 2n);
  const huge = 10n ** 25n;
  assert.equal(exitCost({units: 3n, value: huge, state: "known"}, 1n), divideRound(huge, 3n));
  assert.equal(safeNumber(huge), null, "güvenli sınır dışı Number'a çevrilmez");
  assert.equal(safeNumber(138_182n), 138_182);
  assert.equal(moneyText(-12n), "-12");
  assert.equal(parseMoney("600000"), 600_000n);
  assert.throws(() => parseMoney("01"));
  assert.throws(() => parseMoney("1.5"));
  assert.equal(parseMoney(null), null);
});

test("açıkça girilen 0,00 TL geçerli; eksik maliyet ondan ayrıdır", () => {
  const free = applyReceipt(emptyPool(), 3n, 0n);
  assert.deepEqual(free, {units: 3n, value: 0n, state: "known"});
  assert.equal(applyExit(free, 1n).cost, 0n);
  const missing = applyReceipt(emptyPool(), 3n, null);
  assert.deepEqual(missing, {units: 3n, value: null, state: "unknown"});
  const r = applyExit(missing, 1n);
  assert.equal(r.cost, null);
  assert.equal(r.state, "pending");
  assert.equal(r.reason, "unknown-cost");
  // Bilinmeyen birimli havuza yeni alım ortalama üretmez.
  assert.equal(applyReceipt(r.pool, 5n, 4_000n).state, "unknown");
  // Stok sıfırlanınca temiz alımla yeni değerleme başlar.
  const zero = applyExit(r.pool, 2n);
  assert.deepEqual(zero.pool, emptyPool());
  assert.deepEqual(applyReceipt(zero.pool, 2n, 1_000n), {units: 2n, value: 1_000n, state: "known"});
  // Belgeli değer mutabakatı.
  assert.deepEqual(applyRevalue({units: 4n, value: null, state: "unknown"}, 8_000n), {units: 4n, value: 8_000n, state: "known"});
  assert.throws(() => applyRevalue(emptyPool(), 1n));
});

test("stok açığı: maliyet bekler, adet eksiye iner, havuz bilinmez", () => {
  const pool = applyReceipt(emptyPool(), 2n, 2_000n);
  const r = applyExit(pool, 3n);
  assert.equal(r.cost, null);
  assert.equal(r.reason, "shortage");
  assert.deepEqual(r.pool, {units: -1n, value: null, state: "unknown"});
  // Açığı kapatan alım sıfıra getirirse temiz başlangıç.
  assert.deepEqual(applyReceipt(r.pool, 1n, 500n), emptyPool());
});

test("aynı çıkış birden çok satıra: toplam bir kez, kuruş farkı en büyük kalanla sabit sırada", () => {
  assert.deepEqual(splitAmount(100n, [1n, 1n, 1n]), [34n, 33n, 33n]);
  assert.deepEqual(splitAmount(138_182n, [1n, 1n]), [69_091n, 69_091n]);
  assert.deepEqual(splitAmount(5n, [2n, 1n]), [3n, 2n]);
  assert.deepEqual(splitAmount(0n, [0n, 0n]), [0n, 0n]);
  for (const [amount, weights] of [[99_999n, [3n, 5n, 7n]], [1n, [1n, 1n]]] as const)
    assert.equal(splitAmount(amount, [...weights]).reduce((a, b) => a + b, 0n), amount);
});

test("kısmi iade payı birikimli; toplam orijinal tahsisi aşmaz", () => {
  const cost = 138_182n;
  const a = returnShare(cost, 2n, 0n, 1n), b = returnShare(cost, 2n, 1n, 2n);
  assert.equal(a, 69_091n);
  assert.equal(a + b, cost);
  const parts = [returnShare(10_000n, 7n, 0n, 3n), returnShare(10_000n, 7n, 3n, 4n), returnShare(10_000n, 7n, 4n, 7n)];
  assert.equal(parts.reduce((x, y) => x + y, 0n), 10_000n);
  assert.throws(() => returnShare(cost, 2n, 2n, 3n));
});

test("geç gelen sipariş: bugünkü ortalama atanmaz; kronolojik simülasyon bekleyeni çözer, kesinleşmiş değişmez", () => {
  // Gerçek sıra: 10/6000 alım (t1), 4 satış (t2), 5/4000 alım (t4). Geç aktarılan 2 adetlik satış t3'te gerçekleşmiş.
  let pool = applyReceipt(emptyPool(), 10n, 600_000n);
  const s1 = applyExit(pool, 4n); pool = s1.pool;
  pool = applyReceipt(pool, 5n, 400_000n);
  const late = applyExit(pool, 2n, true);
  assert.equal(late.cost, null);
  assert.equal(late.state, "review");
  assert.equal(late.reason, "late");
  assert.deepEqual(late.pool, {units: 9n, value: null, state: "review"}, "adet bir kez düşer, değer doğrulama bekler");
  // İnceleme bekleyen havuza giren alım da doğrulama bekler.
  assert.equal(applyReceipt(late.pool, 1n, 100n).state, "review");
  const sim = simulate([
    {id: "r1", seq: 1, occurredAt: 1, kind: "in", units: 10n, value: 600_000n},
    {id: "s1", seq: 2, occurredAt: 2, kind: "out", units: 4n, value: null, recorded: {cost: s1.cost, state: "final"}},
    {id: "r2", seq: 3, occurredAt: 4, kind: "in", units: 5n, value: 400_000n},
    {id: "late", seq: 4, occurredAt: 3, kind: "out", units: 2n, value: null, recorded: {cost: null, state: "review"}},
  ]);
  assert.equal(sim.resolvable, true);
  // t3'te havuz 6/3.600 → 2 adet 1.200 TL; sonra 4/2.400 + 5/4.000 = 9/6.400.
  assert.deepEqual(sim.exits.map(x => [x.id, x.simulated, x.difference]), [["s1", 240_000n, 0n], ["late", 120_000n, null]]);
  assert.deepEqual(sim.pool, {units: 9n, value: 640_000n, state: "known"});
  // Maliyetsiz açılış varsa çözülemez.
  const blocked = simulate([
    {id: "o", seq: 1, occurredAt: 1, kind: "in", units: 3n, value: null},
    {id: "x", seq: 2, occurredAt: 2, kind: "out", units: 1n, value: null, recorded: {cost: null, state: "pending"}},
  ]);
  assert.equal(blocked.resolvable, false);
});
