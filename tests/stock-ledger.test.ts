// #112 Hareketli ağırlıklı ortalama: saf hesap kuralları (kabul örneği, son adet, bölme, iade payı, geç sipariş simülasyonu).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyExit, applyReceipt, applyRevalue, averageCost, divideRound, emptyPool, exitCost, moneyText, parseMoney,
  returnShare, safeNumber, simulate, splitAmount, type Pool,
} from "../lib/commerce/stock-ledger";

test("kabul örneği: 10/6.000 alım, 4 satış, 5/4.000 alım, 2 satış → 1.381,82 çıkış, 6.218,18 kalan", () => {
  let pool: Pool = emptyPool();
  pool = applyReceipt(pool, BigInt(10), BigInt(600000));
  assert.deepEqual(pool, {units: BigInt(10), value: BigInt(600000), state: "known"});
  assert.equal(averageCost(pool), BigInt(60000));
  const first = applyExit(pool, BigInt(4));
  assert.equal(first.cost, BigInt(240000));
  assert.equal(first.state, "final");
  pool = first.pool;
  assert.deepEqual(pool, {units: BigInt(6), value: BigInt(360000), state: "known"});
  pool = applyReceipt(pool, BigInt(5), BigInt(400000));
  assert.deepEqual(pool, {units: BigInt(11), value: BigInt(760000), state: "known"});
  assert.equal(averageCost(pool), BigInt(69091), "690,91 TL görünür ortalama");
  const second = applyExit(pool, BigInt(2));
  assert.equal(second.cost, BigInt(138182), "1.381,82 TL");
  assert.deepEqual(second.pool, {units: BigInt(9), value: BigInt(621818), state: "known"}, "6.218,18 TL kalan");
  assert.equal(averageCost(second.pool), BigInt(69091));
  // Net kâr: 2.000 − 1.381,82 − 200 − 100 = 318,18 TL; ilk satışın 2.400 TL'si sonraki alımla değişmez.
  assert.equal(BigInt(200000) - second.cost! - BigInt(20000) - BigInt(10000), BigInt(31818));
  assert.equal(first.cost, BigInt(240000));
});

test("yedi adet / 100 TL parça parça: çıkışların toplamı 100 TL, son adetle bakiye 0", () => {
  let pool = applyReceipt(emptyPool(), BigInt(7), BigInt(10000)), total = BigInt(0);
  for (const n of [BigInt(1), BigInt(2), BigInt(1), BigInt(3)]) {
    const r = applyExit(pool, n);
    assert.equal(r.state, "final");
    total += r.cost!; pool = r.pool;
  }
  assert.equal(total, BigInt(10000));
  assert.deepEqual(pool, emptyPool());
  // 1 adet: 10000/7 = 1428,57 → 1429 (yukarı yuvarlama), kalan doğru taşınır.
  assert.equal(exitCost(applyReceipt(emptyPool(), BigInt(7), BigInt(10000)), BigInt(1)), BigInt(1429));
});

test("yuvarlama: en yakın kuruş, eşitlikte yukarı; büyük değerler BigInt", () => {
  assert.equal(divideRound(BigInt(5), BigInt(2)), BigInt(3));
  assert.equal(divideRound(BigInt(4), BigInt(3)), BigInt(1));
  assert.equal(divideRound(BigInt(5), BigInt(3)), BigInt(2));
  const huge = BigInt(10) ** BigInt(25);
  assert.equal(exitCost({units: BigInt(3), value: huge, state: "known"}, BigInt(1)), divideRound(huge, BigInt(3)));
  assert.equal(safeNumber(huge), null, "güvenli sınır dışı Number'a çevrilmez");
  assert.equal(safeNumber(BigInt(138182)), 138_182);
  assert.equal(moneyText(-BigInt(12)), "-12");
  assert.equal(parseMoney("600000"), BigInt(600000));
  assert.throws(() => parseMoney("01"));
  assert.throws(() => parseMoney("1.5"));
  assert.equal(parseMoney(null), null);
});

test("açıkça girilen 0,00 TL geçerli; eksik maliyet ondan ayrıdır", () => {
  const free = applyReceipt(emptyPool(), BigInt(3), BigInt(0));
  assert.deepEqual(free, {units: BigInt(3), value: BigInt(0), state: "known"});
  assert.equal(applyExit(free, BigInt(1)).cost, BigInt(0));
  const missing = applyReceipt(emptyPool(), BigInt(3), null);
  assert.deepEqual(missing, {units: BigInt(3), value: null, state: "unknown"});
  const r = applyExit(missing, BigInt(1));
  assert.equal(r.cost, null);
  assert.equal(r.state, "pending");
  assert.equal(r.reason, "unknown-cost");
  // Bilinmeyen birimli havuza yeni alım ortalama üretmez.
  assert.equal(applyReceipt(r.pool, BigInt(5), BigInt(4000)).state, "unknown");
  // Stok sıfırlanınca temiz alımla yeni değerleme başlar.
  const zero = applyExit(r.pool, BigInt(2));
  assert.deepEqual(zero.pool, emptyPool());
  assert.deepEqual(applyReceipt(zero.pool, BigInt(2), BigInt(1000)), {units: BigInt(2), value: BigInt(1000), state: "known"});
  // Belgeli değer mutabakatı.
  assert.deepEqual(applyRevalue({units: BigInt(4), value: null, state: "unknown"}, BigInt(8000)), {units: BigInt(4), value: BigInt(8000), state: "known"});
  assert.throws(() => applyRevalue(emptyPool(), BigInt(1)));
});

test("stok açığı: maliyet bekler, adet eksiye iner, havuz bilinmez", () => {
  const pool = applyReceipt(emptyPool(), BigInt(2), BigInt(2000));
  const r = applyExit(pool, BigInt(3));
  assert.equal(r.cost, null);
  assert.equal(r.reason, "shortage");
  assert.deepEqual(r.pool, {units: -BigInt(1), value: null, state: "unknown"});
  // Açığı kapatan alım sıfıra getirirse temiz başlangıç.
  assert.deepEqual(applyReceipt(r.pool, BigInt(1), BigInt(500)), emptyPool());
});

test("aynı çıkış birden çok satıra: toplam bir kez, kuruş farkı en büyük kalanla sabit sırada", () => {
  assert.deepEqual(splitAmount(BigInt(100), [BigInt(1), BigInt(1), BigInt(1)]), [BigInt(34), BigInt(33), BigInt(33)]);
  assert.deepEqual(splitAmount(BigInt(138182), [BigInt(1), BigInt(1)]), [BigInt(69091), BigInt(69091)]);
  assert.deepEqual(splitAmount(BigInt(5), [BigInt(2), BigInt(1)]), [BigInt(3), BigInt(2)]);
  assert.deepEqual(splitAmount(BigInt(0), [BigInt(0), BigInt(0)]), [BigInt(0), BigInt(0)]);
  for (const [amount, weights] of [[BigInt(99999), [BigInt(3), BigInt(5), BigInt(7)]], [BigInt(1), [BigInt(1), BigInt(1)]]] as const)
    assert.equal(splitAmount(amount, [...weights]).reduce((a, b) => a + b, BigInt(0)), amount);
});

test("kısmi iade payı birikimli; toplam orijinal tahsisi aşmaz", () => {
  const cost = BigInt(138182);
  const a = returnShare(cost, BigInt(2), BigInt(0), BigInt(1)), b = returnShare(cost, BigInt(2), BigInt(1), BigInt(2));
  assert.equal(a, BigInt(69091));
  assert.equal(a + b, cost);
  const parts = [returnShare(BigInt(10000), BigInt(7), BigInt(0), BigInt(3)), returnShare(BigInt(10000), BigInt(7), BigInt(3), BigInt(4)), returnShare(BigInt(10000), BigInt(7), BigInt(4), BigInt(7))];
  assert.equal(parts.reduce((x, y) => x + y, BigInt(0)), BigInt(10000));
  assert.throws(() => returnShare(cost, BigInt(2), BigInt(2), BigInt(3)));
});

test("geç gelen sipariş: bugünkü ortalama atanmaz; kronolojik simülasyon bekleyeni çözer, kesinleşmiş değişmez", () => {
  // Gerçek sıra: 10/6000 alım (t1), 4 satış (t2), 5/4000 alım (t4). Geç aktarılan 2 adetlik satış t3'te gerçekleşmiş.
  let pool = applyReceipt(emptyPool(), BigInt(10), BigInt(600000));
  const s1 = applyExit(pool, BigInt(4)); pool = s1.pool;
  pool = applyReceipt(pool, BigInt(5), BigInt(400000));
  const late = applyExit(pool, BigInt(2), true);
  assert.equal(late.cost, null);
  assert.equal(late.state, "review");
  assert.equal(late.reason, "late");
  assert.deepEqual(late.pool, {units: BigInt(9), value: null, state: "review"}, "adet bir kez düşer, değer doğrulama bekler");
  // İnceleme bekleyen havuza giren alım da doğrulama bekler.
  assert.equal(applyReceipt(late.pool, BigInt(1), BigInt(100)).state, "review");
  const sim = simulate([
    {id: "r1", seq: 1, occurredAt: 1, kind: "in", units: BigInt(10), value: BigInt(600000)},
    {id: "s1", seq: 2, occurredAt: 2, kind: "out", units: BigInt(4), value: null, recorded: {cost: s1.cost, state: "final"}},
    {id: "r2", seq: 3, occurredAt: 4, kind: "in", units: BigInt(5), value: BigInt(400000)},
    {id: "late", seq: 4, occurredAt: 3, kind: "out", units: BigInt(2), value: null, recorded: {cost: null, state: "review"}},
  ]);
  assert.equal(sim.resolvable, true);
  // t3'te havuz 6/3.600 → 2 adet 1.200 TL; sonra 4/2.400 + 5/4.000 = 9/6.400.
  assert.deepEqual(sim.exits.map(x => [x.id, x.simulated, x.difference]), [["s1", BigInt(240000), BigInt(0)], ["late", BigInt(120000), null]]);
  assert.deepEqual(sim.pool, {units: BigInt(9), value: BigInt(640000), state: "known"});
  // Maliyetsiz açılış varsa çözülemez.
  const blocked = simulate([
    {id: "o", seq: 1, occurredAt: 1, kind: "in", units: BigInt(3), value: null},
    {id: "x", seq: 2, occurredAt: 2, kind: "out", units: BigInt(1), value: null, recorded: {cost: null, state: "pending"}},
  ]);
  assert.equal(blocked.resolvable, false);
});
