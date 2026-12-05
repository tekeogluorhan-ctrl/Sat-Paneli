// Yerine koyma maliyeti (#56): kayıtlı maliyet ve güncel tedarik fiyatıyla birim kâr ve stok değeri.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Product } from "../lib/commerce/model";
import { replacementProfit, replacementTotals, type ProfitInputs } from "../lib/commerce/profit";
import { directCommand } from "../lib/commerce/panel-commands";

const listing = (channel: Product["channel"], account: string, price: number | null, extra: Partial<Product> = {}): Product =>
  ({id: channel + "-EV-405", channel, account, name: "Amber kokulu mum", sku: "EV-405", quantity: 10, price, currency: "TRY", physicalLinked: true, ...extra});
const record = (channel: ProfitInputs["channel"], account: string | undefined, extra: Partial<ProfitInputs> = {}): ProfitInputs =>
  ({sku: "EV-405", name: "Amber kokulu mum", channel, account, currency: "TRY", sale: 54900, purchase: 25000, shipping: 4500, extra: 1500, commissionBp: 1500, units: 1, ...extra});
const card = {id: "c1", sku: "EV-405", name: "Amber kokulu mum", quantity: 34, price: 480, unitCost: 25000, replacementCost: 32000};

test("#56 EV-405: kayıtlı ₺250, tedarik ₺320 (+%28): Trendyol ₺549 fiyatta ₺156,65 → ₺86,65; 34 adet farkı ₺2.380", () => {
  const r = replacementProfit({card, catalog: [listing("trendyol", "TY", 549)], records: [record("trendyol", "TY")]});
  assert.equal(r.diff, 7000);
  assert.equal(r.percent!.toFixed(2), "28.00");
  assert.deepEqual(r.value, {recorded: BigInt(850000), replacement: BigInt(1088000), diff: BigInt(238000)});
  const ty = r.listings.find(l => l.channel === "trendyol")!;
  assert.deepEqual([ty.price, ty.recorded, ty.replacement, ty.loss], [54900, 15665, 8665, false]);
  // Kartın kendisi doğrudan satış ilanıdır; kaydı yoksa kâr yok ve gerekçe yazılır.
  const own = r.listings.find(l => l.channel === "manual")!;
  assert.deepEqual([own.price, own.recorded, own.replacement], [48000, null, null]);
  assert.match(own.reasons.join(" "), /Satış gideri kaydı yok/);
});

test("#56 tedarik ₺480: Trendyol −₺73,35 zarar listesinde; kayıtlı esas kârlı kalır", () => {
  const expensive = {...card, replacementCost: 48000};
  const r = replacementProfit({card: expensive, catalog: [listing("trendyol", "TY", 549)], records: [record("trendyol", "TY"), record("manual", undefined, {sale: 48000, shipping: 0, extra: 0, commissionBp: 0})]});
  const ty = r.listings.find(l => l.channel === "trendyol")!;
  assert.deepEqual([ty.recorded, ty.replacement, ty.loss], [15665, -7335, true]);
  const own = r.listings.find(l => l.channel === "manual")!;
  assert.deepEqual([own.recorded, own.replacement, own.loss], [23000, 0, false], "başabaş zarar sayılmaz");
  const totals = replacementTotals([r]);
  assert.deepEqual(totals.losses.map(l => l.listing.channel), ["trendyol"]);
  assert.equal(totals.diff, BigInt(34 * 23000));
});

test("#56 eksik veri: USD ilan, okunamayan fiyat, aynı SKU'lu varyant, bağlı olmayan ilan, girilmemiş maliyetler", () => {
  const catalog = [
    listing("shopify", "Shop", 30, {currency: "USD"}),
    listing("hepsiburada", "HB", null),
    listing("trendyol", "TY", 549), listing("trendyol", "TY", 559, {id: "ty-variant"}),
    listing("trendyol", "TY2", 549, {physicalLinked: false}),
  ];
  const records = [record("shopify", "Shop", {currency: "USD"}), record("hepsiburada", "HB"), record("trendyol", "TY")];
  const r = replacementProfit({card, catalog, records});
  assert.ok(!r.listings.some(l => l.account === "TY2"), "fiziki karta bağlı olmayan ilan kullanılmaz");
  const by = (account: string | undefined) => r.listings.filter(l => l.account === account);
  assert.match(by("Shop")[0].reasons.join(" "), /USD; tedarik fiyatı TRY/);
  assert.equal(by("Shop")[0].replacement, null);
  assert.match(by("HB")[0].reasons.join(" "), /satış fiyatı okunamadı/);
  assert.ok(by("TY").every(l => l.replacement === null && /aynı SKU'yu taşıyan/.test(l.reasons.join(" "))));
  const noCost = replacementProfit({card: {...card, unitCost: null}, catalog: [listing("trendyol", "TY", 549)], records});
  const ty = noCost.listings.find(l => l.channel === "trendyol")!;
  assert.deepEqual([ty.recorded, ty.replacement, noCost.diff, noCost.value.diff], [null, 8665, null, null]);
  assert.match(ty.reasons.join(" "), /Kayıtlı birim alış maliyeti girilmedi/);
  assert.equal(replacementTotals([noCost]).missingCost, 1);
  const noReplacement = replacementProfit({card: {...card, replacementCost: null}, catalog: [listing("trendyol", "TY", 549)], records});
  assert.deepEqual([noReplacement.listings[0].recorded, noReplacement.listings[0].replacement, noReplacement.diff], [15665, null, null]);
});

test("#56 set-replacement komutu revizyonlu, KDV hariç kuruş tam sayı veya temizleme (null)", () => {
  const base = {action: "set-replacement", id: "6f1c2e8a-1b2c-4d5e-8f90-123456789abc", revision: "7f1c2e8a-1b2c-4d5e-8f90-123456789abc", replacementCost: 32000};
  assert.ok(directCommand.safeParse(base).success);
  assert.ok(directCommand.safeParse({...base, replacementCost: null}).success);
  assert.ok(!directCommand.safeParse({...base, replacementCost: -1}).success);
  assert.ok(!directCommand.safeParse({...base, replacementCost: 1.5}).success);
  assert.ok(!directCommand.safeParse({...base, revision: undefined}).success, "revizyon zorunlu");
});
