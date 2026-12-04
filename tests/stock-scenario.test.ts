// Stok satış senaryosu (#38): fiziki adet × ilan fiyatı, KDV hariç kâr, mağaza bazlı özet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { exampleScenarioData, exampleWorkspace } from "../lib/commerce/demo";
import { physicalValue } from "../lib/commerce/inventory";
import type { CommissionRule } from "../lib/commerce/commission";
import type { Product } from "../lib/commerce/model";
import { scenarioOptions } from "../app/stock-scenario";
import { stockScenario, storeListingsFor, storeScenarioSummaries, type ProfitCommissionBasis, type ProfitRecord, type ScenarioOverride, type ScenarioProduct } from "../lib/commerce/profit";

const at = Date.UTC(2026, 11, 4);
const big = (n: number | string) => BigInt(n);

// ── Örnek hesap: kabul örneği ─────────────────────────────────────────────────────────────────────
const workspace = exampleWorkspace(at);
const catalog = [...workspace.listings, ...workspace.physical];
const exampleRecords = exampleScenarioData(catalog).records;
const pick = (channel: string, sku: string) => catalog.find(p => p.channel === channel && p.sku === sku)!;
const exampleRun = (listing: Product) => stockScenario({listing, physical: workspace.physical, storeCatalog: catalog,
  records: exampleRecords, rules: [], mappings: [], at});

test("EV-405 kabul örneği: Trendyol 4.233,00, Shopify 5.679,70; iki senaryo da fiziki 34 adet", () => {
  const card = pick("manual", "EV-405");
  const value = physicalValue([card]);
  assert.equal(value.status, "valued");
  assert.equal(value.value, big(748000), "34 × 220,00 = 7.480,00 fiziki değer");

  const trendyol = exampleRun(pick("trendyol", "EV-405"));
  assert.equal(pick("trendyol", "EV-405").quantity, 32, "ilan adedi fiziki adetten farklı");
  assert.deepEqual(trendyol.gaps, []);
  assert.equal(trendyol.quantity, 34);
  assert.equal(trendyol.sales, big(1581000), "34 × 465,00 = 15.810,00");
  assert.equal(trendyol.priceBasis, "net");
  assert.equal(trendyol.purchase, big(748000));
  assert.deepEqual([trendyol.commission!.rateBp, trendyol.commission!.unit, trendyol.commission!.total], [1000, 4650, big(158100)]);
  assert.deepEqual([trendyol.shipping!.unit, trendyol.shipping!.total, trendyol.shipping!.source], [5900, big(200600), "Kârlılık kaydı · KDV hariç (doğrulanmış örnek)"]);
  assert.deepEqual([trendyol.extra!.unit, trendyol.extra!.total], [1500, big(51000)]);
  assert.equal(trendyol.unitProfit, 12450);
  assert.equal(trendyol.profit, big(423300), "4.233,00");

  const shopify = exampleRun(pick("shopify", "EV-405"));
  assert.equal(shopify.quantity, 34);
  assert.deepEqual([shopify.commission!.rateBp, shopify.commission!.unit, shopify.commission!.total], [300, 1395, big(47430)]);
  assert.equal(shopify.profit, big(567970), "5.679,70");

  // Doğrudan satış ayrı seçenek: komisyon yok, giderler doğrudan satış kaydından.
  const direct = exampleRun(card);
  assert.equal(direct.quantity, 34);
  assert.equal(direct.commission!.total, big(0));
  assert.equal(direct.profit, big((46500 - 22000 - 6000 - 1900) * 34));
});

test("kayıtlı analizin fiyatı, alış maliyeti ve analiz adedi senaryoya taşınmaz", () => {
  const listing = pick("trendyol", "EV-405");
  const records = exampleRecords.map(r => r.sku === "EV-405" && r.channel === "trendyol" ? {...r, sale: 99900, purchase: 1, units: 999} : r);
  const s = stockScenario({listing, physical: workspace.physical, storeCatalog: catalog, records, rules: [], mappings: [], at});
  assert.equal(s.quantity, 34);
  assert.equal(s.unitPrice, 46500);
  assert.equal(s.unitCost, 22000);
  assert.equal(s.profit, big(423300));
  assert.ok(s.reasons.some(r => r.includes("kullanılmadı")));
});

// ── Gerçek hesap benzeri yalın kurgular ───────────────────────────────────────────────────────────
const card = (over: Partial<Product> & Record<string, unknown> = {}) => ({id: "p1", channel: "manual" as const, account: "İşletme", name: "Kupa", sku: "K-1",
  quantity: 10, price: 500, currency: "TRY", revision: "r1", unitCost: 20000, countedAt: at - 1000, shortage: 0, ...over});
const listing = (over: Partial<ScenarioProduct> = {}): ScenarioProduct => ({id: "t1", channel: "trendyol", account: "Mağaza A", name: "Kupa", sku: "K-1",
  quantity: 3, price: 400, currency: "TRY", physicalLinked: true, category: {id: "cups", name: "Kupa"}, ...over});
const record = (over: Partial<ProfitRecord> = {}): ProfitRecord => ({id: "r", revision: "x", sku: "K-1", name: "Kupa", channel: "trendyol", account: "Mağaza A",
  currency: "TRY", sale: 1, purchase: 1, shipping: 5000, extra: 1000, commissionBp: 1000, units: 1, ...over});
const rule = (over: Partial<CommissionRule> = {}): CommissionRule => ({id: "c", revision: "x", channel: "trendyol", account: "Mağaza A", categoryId: "cups",
  categoryName: "Kupa", currency: "TRY", from: 0, until: null, minimum: 0, maximum: null, basis: "net", rateBp: 1500, includedVatBp: 0, note: "", ...over});
// Gerçek kayıtların gider esası bilinmez; yalın kurgular kayıttaki giderin KDV hariç olduğunu onaylanmış varsayar
// (legacy: true ile onaysız eski kayıt davranışı denenir).
const run = (o: {l?: ScenarioProduct; cards?: Product[]; catalog?: Product[]; records?: (ProfitRecord & ProfitCommissionBasis)[]; rules?: CommissionRule[]; override?: ScenarioOverride; legacy?: boolean} = {}) => {
  const l = o.l ?? listing();
  return stockScenario({listing: l, physical: o.cards ?? [card()], storeCatalog: o.catalog ?? [l], records: o.records ?? [record()],
    rules: o.rules ?? [], mappings: [], at, override: o.legacy ? o.override : {confirmRecordNet: true, ...o.override}});
};

test("KDV esası belirsiz ilan: kâr boş; KDV oranı veya KDV hariç fiyat geçici girilince hesaplanır", () => {
  const unknown = run({rules: [rule()]});
  assert.equal(unknown.priceBasis, null);
  assert.equal(unknown.sales, big(400000), "ilan fiyatı × fiziki adet, kendi (belirsiz) esasıyla");
  assert.ok(unknown.gaps.includes("vat"));
  assert.equal(unknown.profit, null);
  assert.equal(unknown.needs.price, true);

  const withVat = run({rules: [rule()], override: {vatBp: 2000}});
  assert.equal(withVat.priceBasis, "gross");
  assert.equal(withVat.netUnit, 33333, "400,00 / 1,20 = 333,33");
  // 33333 − 20000 − komisyon round(33333×%15)=5000 − 5000 − 1000 = 2333
  assert.equal(withVat.commission!.unit, 5000);
  assert.equal(withVat.profit, big(2333 * 10));

  const withNet = run({rules: [rule()], override: {net: 35000}});
  assert.equal(withNet.netUnit, 35000);
  assert.equal(withNet.profit, big((35000 - 20000 - 5250 - 5000 - 1000) * 10));
});

test("eksik gider: kayıt yoksa kâr boş ve geçici giriş istenir; açıkça girilen sıfır kabul edilir", () => {
  const l = listing({priceBasis: "net"});
  const missing = run({l, records: [], rules: [rule()]});
  assert.ok(missing.gaps.includes("expense"));
  assert.equal(missing.profit, null);
  assert.deepEqual([missing.needs.shipping, missing.needs.extra], [true, true]);
  const onlyShipping = run({l, records: [], rules: [rule()], override: {shipping: 4000}});
  assert.ok(onlyShipping.gaps.includes("expense"), "diğer gider hâlâ eksik");
  const zero = run({l, records: [], rules: [rule()], override: {shipping: 0, extra: 0}});
  assert.deepEqual(zero.gaps, []);
  assert.deepEqual([zero.shipping!.source, zero.shipping!.unit, zero.extra!.unit], ["Geçici giriş · KDV hariç", 0, 0]);
  assert.equal(zero.profit, big((40000 - 20000 - 6000) * 10));
  // Kayıttaki sıfır, KDV hariç ve gerçek sıfır olduğu onaylanınca kabul edilir.
  const recordZero = run({l, records: [record({shipping: 0, extra: 0})], rules: [rule()]});
  assert.equal(recordZero.profit, big((40000 - 20000 - 6000) * 10));
  assert.equal(recordZero.shipping!.source, "Kârlılık kaydı · KDV hariç onaylandı (geçici)");
});

test("sıfır stok: tutarlar sıfır; zarar: negatif kâr", () => {
  const l = listing({priceBasis: "net"});
  const override = {commissionBasis: "net" as const};
  const empty = run({l, cards: [card({quantity: 0})], override});
  assert.deepEqual(empty.gaps, []);
  assert.deepEqual([empty.quantity, empty.sales, empty.profit], [0, big(0), big(0)]);
  assert.ok(empty.reasons.some(r => r.includes("0 adet")));
  const loss = run({l, cards: [card({unitCost: 39000})], override});
  // 40000 − 39000 − 4000 − 5000 − 1000 = −9000
  assert.equal(loss.unitProfit, -9000);
  assert.equal(loss.profit, big(-90000));
  const uncounted = run({l, cards: [card({countedAt: null})], override});
  assert.ok(uncounted.gaps.includes("count"));
  assert.equal(uncounted.quantity, null);
});

test("farklı mağaza ve para birimi: kayıt başka mağazanınsa kullanılmaz; farklı para biriminde kâr yok", () => {
  const l = listing({priceBasis: "net"});
  const otherStore = run({l, records: [record({account: "Mağaza B"})]});
  assert.ok(otherStore.gaps.includes("expense"));
  assert.ok(otherStore.gaps.includes("commission"), "kural yok, kayıt başka mağazanın");
  const eur = listing({priceBasis: "net", currency: "EUR"});
  const s = run({l: eur, records: [record({currency: "EUR"})]});
  assert.ok(s.gaps.includes("currency"));
  assert.equal(s.profit, null);
  assert.equal(s.sales, big(400000), "satış tutarı kendi para biriminde gösterilir");
  assert.equal(s.currency, "EUR");
});

test("belirsiz varyant ve doğrulanmamış fiziki bağ: kâr boş, gerekçe yazılı", () => {
  const l = listing({priceBasis: "net"});
  const variant = run({l, catalog: [l, {...l, id: "t2", barcode: "222"}]});
  assert.ok(variant.gaps.includes("variant"));
  assert.equal(variant.profit, null);
  assert.ok(variant.reasons.some(r => r.includes("aynı SKU")));
  const unlinked = run({l: listing({priceBasis: "net", physicalLinked: false})});
  assert.ok(unlinked.gaps.includes("link"));
  assert.equal(unlinked.profit, null);
  const twoCards = run({l, cards: [card(), card({id: "p2"})]});
  assert.ok(twoCards.gaps.includes("link"), "aynı SKU'lu iki fiziki kart");
});

test("komisyon: kural (kategori, tarih, kademe, matrah) önce; kural yoksa kayıtlı oran yalnızca matrah belirliyse", () => {
  const l = listing({priceBasis: "net"});
  const tiers = [rule({id: "a", maximum: 30000, rateBp: 2000}), rule({id: "b", minimum: 30000, rateBp: 1200})];
  assert.equal(run({l, rules: tiers}).commission!.rateBp, 1200, "400,00 ≥ 300,00 kademesi");
  assert.equal(run({l, rules: [rule({from: at + 1, rateBp: 900})], records: [record()], override: {commissionBasis: "net"}}).commission!.rateBp, 1000, "gelecekteki kural uygulanmaz");
  // KDV dahil matrahlı kural: KDV hariç ilanda brüt tutar bilinmiyor → kayıtlı orana düşmeden eksik.
  const gross = run({l, rules: [rule({basis: "gross"})]});
  assert.ok(gross.gaps.includes("commission"));
  assert.equal(gross.recordRateBp, null);
  const grossKnown = run({l, rules: [rule({basis: "gross", includedVatBp: 2000})], override: {vatBp: 2000}});
  // brüt 480,00; komisyon 480,00 × %15 / 1,20 = 60,00
  assert.equal(grossKnown.commission!.unit, 6000);
  // Kayıtlı oran: matrah yok → eksik; matrah seçilince hesap.
  const noBasis = run({l});
  assert.ok(noBasis.gaps.includes("commission"));
  assert.equal(noBasis.needs.commissionBasis, true);
  const chosen = run({l, override: {commissionBasis: "net"}});
  assert.equal(chosen.commission!.unit, 4000);
  assert.equal(chosen.profit, big((40000 - 20000 - 4000 - 5000 - 1000) * 10));
  // Birim komisyon kuruşa yuvarlanır, sonra adetle çarpılır: 333,33 × %10 = 33,33 → 3 adet 99,99.
  const rounded = run({l: listing({priceBasis: "net", price: 333.33}), cards: [card({quantity: 3})], override: {commissionBasis: "net"}});
  assert.deepEqual([rounded.commission!.unit, rounded.commission!.total], [3333, big(9999)]);
});

test("büyük toplamlar BigInt ile kayıpsız", () => {
  const s = run({l: listing({priceBasis: "net", price: 9_999_999_999.99}), cards: [card({quantity: 100_000, unitCost: 1})], override: {commissionBasis: "net"}});
  assert.equal(s.sales, big(999_999_999_999) * big(100_000));
  assert.equal(s.sales! > big(Number.MAX_SAFE_INTEGER), true);
  assert.equal(s.commission!.unit, 100_000_000_000);
  assert.equal(s.profit, big(999_999_999_999 - 1 - 100_000_000_000 - 5000 - 1000) * big(100_000));
});

test("mağaza özeti: tüm sayfalar, aynı fiziki kayıt bir kez, mağazalar toplanmaz, en yüksek işaret yalnız aynı kümede", () => {
  // 14 fiziki kart (12'lik sayfadan fazla); her kart iki kez verilir (aynı kayıt bir kez sayılmalı).
  const cards = Array.from({length: 14}, (_, i) => card({id: "p" + i, sku: "S-" + i, quantity: i + 1}));
  const ty = cards.map((c, i) => listing({id: "t" + i, sku: c.sku, priceBasis: "net"}));
  const sh = cards.map((c, i) => listing({id: "s" + i, channel: "shopify", account: "Mağaza S", sku: c.sku, priceBasis: "net"}));
  const records = cards.flatMap(c => [record({sku: c.sku, commissionBp: 1000}), record({sku: c.sku, channel: "shopify", account: "Mağaza S", commissionBp: 300})]);
  const stores = [
    {key: JSON.stringify(["trendyol", "Mağaza A"]), channel: "trendyol" as const, account: "Mağaza A", label: "Trendyol"},
    {key: JSON.stringify(["shopify", "Mağaza S"]), channel: "shopify" as const, account: "Mağaza S", label: "Shopify"},
  ];
  const overrides = Object.fromEntries([...ty, ...sh].map(l => ["[" + JSON.stringify(l.channel) + "," + JSON.stringify(l.account) + "," + JSON.stringify(l.id) + "]", {commissionBasis: "net" as const, confirmRecordNet: true}]));
  const summary = storeScenarioSummaries({cards: [...cards, ...cards], stores, catalog: [...ty, ...sh], physical: cards, records, rules: [], mappings: [], at, overrides});
  const units = cards.reduce((n, c) => n + (c.quantity ?? 0), 0);
  const [a, b] = summary;
  assert.deepEqual([a.skus, a.units, b.skus, b.units], [14, units, 14, units]);
  assert.equal(a.profit, big((40000 - 20000 - 4000 - 5000 - 1000) * units));
  assert.equal(b.profit, big((40000 - 20000 - 1200 - 5000 - 1000) * units));
  assert.deepEqual([a.best, b.best], [false, true], "aynı stok kümesi, para birimi ve KDV hariç esas");

  // Bir mağazada bir ilan eksik: kapsam eksik görünür, işaret verilmez (farklı küme).
  const partial = storeScenarioSummaries({cards, stores, catalog: [...ty.slice(1), ...sh], physical: cards, records, rules: [], mappings: [], at, overrides});
  assert.deepEqual(partial[0].gaps.listing, {skus: 1, units: 1});
  assert.equal(partial[0].skus, 13);
  assert.deepEqual([partial[0].best, partial[1].best], [false, false]);
  // Gider eksik kapsam: kaydı olmayan SKU.
  const noRecord = storeScenarioSummaries({cards, stores, catalog: [...ty, ...sh], physical: cards, records: records.filter(r => r.sku !== "S-13"), rules: [], mappings: [], at, overrides});
  assert.deepEqual(noRecord[0].gaps.expense, {skus: 1, units: 14});
});

test("örnek hesap özeti: EV-405 dahil, Trendyol ve Shopify ayrı toplam", () => {
  const stores = [
    {key: JSON.stringify(["trendyol", ""]), channel: "trendyol" as const, label: "Trendyol"},
    {key: JSON.stringify(["shopify", ""]), channel: "shopify" as const, label: "Shopify"},
    {key: JSON.stringify(["manual", ""]), channel: "manual" as const, label: "Doğrudan satış"},
  ];
  const summary = storeScenarioSummaries({cards: workspace.physical, stores, catalog, physical: workspace.physical, records: exampleRecords, rules: [], mappings: [], at, overrides: {}});
  for (const s of summary) {
    assert.equal(s.skus, 12, s.label);
    assert.equal(s.units, workspace.physical.reduce((n, c) => n + (c.quantity ?? 0), 0));
    assert.equal(s.purchase, big(8959000), "fiziki değer toplamı ₺89.590,00");
  }
  assert.equal(summary.filter(s => s.best).length, 1);
});

// ── İnceleme düzeltmeleri (PR #39) ────────────────────────────────────────────────────────────────

test("eski kayıt giderleri: KDV esası doğrulanmadan kullanılmaz; açık sıfır ile belirsiz eski sıfır ayrılır", () => {
  const l = listing({priceBasis: "net"}), rules = [rule()];
  // Eski kayıt (gider esası yok): tutar kaynak olarak gösterilir, senaryoda kullanılmaz, kayıt değişmez.
  const legacyRecord = record({shipping: 0, extra: 1000});
  const legacy = run({l, rules, records: [legacyRecord], legacy: true});
  assert.ok(legacy.gaps.includes("expense"));
  assert.equal(legacy.profit, null);
  assert.deepEqual(legacy.recordExpenses, {shipping: 0, extra: 1000});
  assert.deepEqual([legacy.needs.shipping, legacy.needs.extra], [true, true]);
  assert.ok(legacy.reasons.some(r => r.includes("₺0,00 (boş bırakılmış olabilir)")), "belirsiz sıfır açıkça yazılır");
  assert.ok(legacy.reasons.some(r => r.includes("₺10,00") && r.includes("KDV esasını tutmuyor")));
  assert.deepEqual([legacyRecord.shipping, legacyRecord.extra], [0, 1000], "kayıt değişmez");
  // Geçici onay: aynı tutarlar KDV hariç kabul edilir.
  const confirmed = run({l, rules, records: [legacyRecord], legacy: true, override: {confirmRecordNet: true}});
  assert.deepEqual(confirmed.gaps, []);
  assert.equal(confirmed.profit, big((40000 - 20000 - 6000 - 0 - 1000) * 10));
  // Geçici KDV hariç giriş kaydın yerine geçer; yalnızca biri girilirse diğeri hâlâ eksik.
  const typed = run({l, rules, records: [legacyRecord], legacy: true, override: {shipping: 2500, extra: 0}});
  assert.deepEqual(typed.gaps, []);
  assert.deepEqual([typed.shipping!.unit, typed.extra!.unit, typed.shipping!.source], [2500, 0, "Geçici giriş · KDV hariç"]);
  assert.equal(typed.profit, big((40000 - 20000 - 6000 - 2500) * 10));
  const half = run({l, rules, records: [legacyRecord], legacy: true, override: {shipping: 0}});
  assert.ok(half.gaps.includes("expense"), "açık sıfır kargo, diğer gider hâlâ doğrulanmadı");
  assert.equal(half.shipping!.unit, 0);
  assert.equal(half.extra, null);
  // Doğrulanmış (örnek) kayıt: KDV hariç giderler otomatik; açık sıfır kabul edilir.
  const verified = run({l, rules, records: [{...record({shipping: 0, extra: 0}), expenseBasis: "net"}], legacy: true});
  assert.deepEqual(verified.gaps, []);
  assert.equal(verified.recordExpenses, null);
  assert.deepEqual([verified.needs.shipping, verified.needs.extra], [false, false]);
  assert.equal(verified.profit, big((40000 - 20000 - 6000) * 10));
});

test("çelişkili KDV girişi: KDV hariç fiyat ile KDV oranı birlikte kâr üretmez; girişler değişince yeniden hesaplanır", () => {
  const rules = [rule()];
  // Esası belirsiz ilan 400, geçici KDV hariç 450 ve KDV %20: çelişki, kâr boş.
  const both = run({rules, override: {net: 45000, vatBp: 2000}});
  assert.ok(both.gaps.includes("vat"));
  assert.deepEqual([both.netUnit, both.profit, both.priceBasis], [null, null, null]);
  assert.ok(both.reasons.some(r => r.includes("birlikte kullanılamaz")));
  assert.equal(both.sales, big(400000), "satış tutarı kendi (belirsiz) esasıyla görünür");
  // Biri kaldırılınca tutarlı hesap.
  assert.equal(run({rules, override: {net: 38000}}).profit, big((38000 - 20000 - 5700 - 5000 - 1000) * 10));
  // Esası belirsiz ilanda tek başına girilen KDV hariç fiyat ilan fiyatını aşamaz (ilan fiyatı ya KDV hariç ya KDV dahildir).
  const above = run({rules, override: {net: 45000}});
  assert.ok(above.gaps.includes("vat"));
  assert.equal(above.profit, null);
  assert.equal(run({rules, override: {vatBp: 2000}}).netUnit, 33333);
  // KDV hariç ilan: farklı KDV hariç giriş çelişir; aynısı sorun değil.
  const net = listing({priceBasis: "net"});
  const netConflict = run({l: net, rules, override: {net: 45000}});
  assert.ok(netConflict.gaps.includes("vat"));
  assert.equal(netConflict.profit, null);
  assert.equal(run({l: net, rules, override: {net: 40000}}).profit, big((40000 - 20000 - 6000 - 5000 - 1000) * 10));
  // KDV dahil ilan: KDV hariç giriş KDV oranıyla tutarlı olmalı.
  const gross = listing({priceBasis: "gross"});
  const grossConflict = run({l: gross, rules, override: {net: 45000, vatBp: 2000}});
  assert.ok(grossConflict.gaps.includes("vat"));
  assert.equal(grossConflict.profit, null);
  const grossOk = run({l: gross, rules, override: {net: 33333, vatBp: 2000}});
  assert.deepEqual(grossOk.gaps, []);
  assert.equal(grossOk.netUnit, 33333);
  assert.equal(run({l: gross, rules}).profit, null, "KDV dahil ilanda oran veya KDV hariç fiyat gerekir");
});

const stores = [
  {key: JSON.stringify(["trendyol", "Mağaza A"]), channel: "trendyol" as const, account: "Mağaza A", label: "Trendyol"},
  {key: JSON.stringify(["manual", ""]), channel: "manual" as const, label: "Doğrudan satış"},
];
const summarize = (o: {cards?: Product[]; catalog?: Product[]; records?: ProfitRecord[]; overrides?: Record<string, ScenarioOverride>; rules?: CommissionRule[]}) => {
  const cards = o.cards ?? [card()];
  return storeScenarioSummaries({cards, stores, catalog: o.catalog ?? [listing({priceBasis: "net"})], physical: cards, records: o.records ?? [record()],
    rules: o.rules ?? [rule()], mappings: [], at, overrides: o.overrides ?? {}});
};

test("mağaza özeti: bilinen satış kâr kapsamından bağımsız, kendi para birimi ve KDV esasıyla", () => {
  // 10 × 400,00 KDV hariç; gider doğrulanmadı (eski kayıt) → kâr yok ama bilinen satış 4.000,00.
  const [ty] = summarize({});
  assert.deepEqual(ty.sales, [{currency: "TRY", basis: "net", amount: big(400000), skus: 1, units: 10}]);
  assert.deepEqual([ty.skus, ty.units, ty.profit], [0, 0, big(0)], "kâr kapsamı boş");
  assert.deepEqual(ty.gaps.expense, {skus: 1, units: 10}, "eksik kapsam gerekçesi görünür");
  // Kayıt yok (gider eksik) ve KDV esası belirsiz ilan: satış yine sayılır, esası belirsiz olarak ayrı.
  const [noRecord] = summarize({catalog: [listing()], records: []});
  assert.deepEqual(noRecord.sales, [{currency: "TRY", basis: null, amount: big(400000), skus: 1, units: 10}]);
  assert.equal(noRecord.skus, 0);
  assert.ok(noRecord.gaps.vat, "ilk eksik: KDV");
  // Farklı KDV esasları ve para birimleri toplanmaz.
  const cards = [card(), card({id: "p2", sku: "K-2", quantity: 5}), card({id: "p3", sku: "K-3", quantity: 2})];
  const [mixed] = summarize({cards, catalog: [listing({priceBasis: "net"}), listing({id: "t2", sku: "K-2"}), listing({id: "t3", sku: "K-3", currency: "USD", priceBasis: "net"})]});
  assert.deepEqual(mixed.sales.map(t => [t.currency, t.basis, t.amount, t.units]),
    [["TRY", "net", big(400000), 10], ["TRY", null, big(200000), 5], ["USD", "net", big(80000), 2]]);
  // Satış bilinmiyorsa (sayım yok, fiyat yok) toplam boş; gerekçeler görünür.
  const [none] = summarize({cards: [card({countedAt: null})], catalog: [listing({priceBasis: "net", price: null})]});
  assert.deepEqual(none.sales, []);
  assert.ok(none.gaps.count || none.gaps.price);
  // Kâr hesaplanınca kâr kapsamı ve satış birlikte.
  const [ok] = summarize({overrides: {[JSON.stringify(["trendyol", "Mağaza A", "t1"])]: {confirmRecordNet: true}}});
  assert.equal(ok.sales[0].amount, big(400000));
  assert.deepEqual([ok.skus, ok.units, ok.netSales], [1, 10, big(400000)]);
});

test("mağaza ilanı seçimi katalog sırasından bağımsız: TRY ilan USD ilandan etkilenmez; aynı para biriminde iki aday belirsiz", () => {
  const tryL = listing({priceBasis: "net"}), usd = listing({id: "u1", currency: "USD", priceBasis: "net", price: 12});
  const overrides = {[JSON.stringify(["trendyol", "Mağaza A", "t1"])]: {confirmRecordNet: true}};
  const expected = big((40000 - 20000 - 6000 - 5000 - 1000) * 10);
  for (const order of [[tryL, usd], [usd, tryL]]) {
    const [ty] = summarize({catalog: order, overrides});
    assert.equal(ty.profit, expected, "TRY ilan, sıra ne olursa olsun");
    assert.equal(ty.gaps.currency, undefined);
    // 10 × 400 TRY ve 10 × 12 USD ayrı satış alternatifleri; para birimleri toplanmaz.
    assert.deepEqual(ty.sales.map(t => [t.currency, t.basis, t.amount, t.skus, t.units]),
      [["TRY", "net", big(400000), 1, 10], ["USD", "net", big(12000), 1, 10]]);
    assert.deepEqual([ty.skus, ty.units, ty.netSales], [1, 10, big(400000)], "fiziki stok kâr kapsamına bir kez, yalnız TRY ilandan");
    assert.equal(storeListingsFor(card(), order).primary, tryL);
    assert.deepEqual(storeListingsFor(card(), order).others, [usd]);
    // Ürün detayı: TRY ilan ve USD ilan ayrı kartlar; sıra bağımsız.
    const options = scenarioOptions([card()], order, [card()]);
    assert.deepEqual(options.listings.map(p => p.id), ["t1", "u1"]);
    const usdScenario = run({l: usd, catalog: order});
    assert.ok(usdScenario.gaps.includes("currency"));
    assert.ok(!usdScenario.gaps.includes("variant"), "farklı para birimi varyant sayılmaz");
    assert.equal(run({l: tryL, catalog: order, rules: [rule()]}).profit, expected);
  }
  // Aynı mağaza ve para biriminde iki aday: her iki sırada belirsiz varyant, kâr ve satış toplamı yok.
  const t2 = listing({id: "t2", price: 410, priceBasis: "net"});
  for (const order of [[tryL, t2], [t2, tryL]]) {
    const [ty] = summarize({catalog: order, overrides});
    assert.deepEqual(ty.gaps.variant, {skus: 1, units: 10});
    assert.deepEqual([ty.skus, ty.sales], [0, []]);
    assert.equal(storeListingsFor(card(), order).primary, tryL, "belirlenimci birincil aday");
    assert.deepEqual(scenarioOptions([card()], order, [card()]).listings.map(p => p.id), ["t1"]);
  }
  // Yalnız farklı para birimlerinde iki ilan (TRY yok): para birimi eksik, kur varsayılmaz.
  const eur = listing({id: "e1", currency: "EUR", priceBasis: "net"});
  const [onlyForeign] = summarize({catalog: [eur, usd]});
  assert.deepEqual(onlyForeign.gaps.currency, {skus: 1, units: 10});
  assert.equal(onlyForeign.skus, 0);
});

test("KDV dahil ilan: yalnız KDV hariç fiyat girilip brütü aşarsa kâr boş; uyumlu net veya KDV oranı hesaplanır", () => {
  const rules = [rule()], gross = listing({priceBasis: "gross"});
  // 400 TL KDV dahil, KDV oranı boş, KDV hariç 450 TL: net > brüt → çelişki.
  const above = run({l: gross, rules, override: {net: 45000}});
  assert.ok(above.gaps.includes("vat"));
  assert.deepEqual([above.netUnit, above.profit, above.unitProfit], [null, null, null]);
  assert.ok(above.reasons.some(r => r.includes("₺450,00") && r.includes("aşıyor")));
  assert.equal(above.sales, big(400000), "satış tutarı KDV dahil olarak görünür");
  // Eşit net (KDV %0) ve brütün altındaki net kabul edilir; KDV oranıyla hesap sürer.
  assert.equal(run({l: gross, rules, override: {net: 40000}}).netUnit, 40000);
  const below = run({l: gross, rules, override: {net: 33333}});
  assert.deepEqual(below.gaps, []);
  assert.equal(below.profit, big((33333 - 20000 - 5000 - 5000 - 1000) * 10));
  assert.equal(run({l: gross, rules, override: {vatBp: 2000}}).profit, big((33333 - 20000 - 5000 - 5000 - 1000) * 10));
  // Oranla birlikte de net > brüt reddedilir.
  assert.equal(run({l: gross, rules, override: {net: 45000, vatBp: 2000}}).profit, null);
});

test("mağaza özeti: farklı para birimli ilanlar ayrı satış satırı; yalnız EUR+USD'de kâr boş; aynı para biriminde varyant", () => {
  const tryL = listing({priceBasis: "net"}), usd = listing({id: "u1", currency: "USD", priceBasis: "net", price: 12}),
    eur = listing({id: "e1", currency: "EUR", priceBasis: "net", price: 11});
  const overrides = {[JSON.stringify(["trendyol", "Mağaza A", "t1"])]: {confirmRecordNet: true}};
  const rows = (t: {sales: {currency: string; amount: bigint; units: number}[]}) => t.sales.map(x => [x.currency, x.amount, x.units]);
  // TRY + USD, iki sıra: 4.000 TRY ve 120 USD ayrı; kâr yalnız TRY'den, stok bir kez.
  for (const order of [[tryL, usd], [usd, tryL]]) {
    const [ty] = summarize({catalog: order, overrides});
    assert.deepEqual(rows(ty), [["TRY", big(400000), 10], ["USD", big(12000), 10]]);
    assert.deepEqual([ty.skus, ty.units, ty.profit], [1, 10, big((40000 - 20000 - 6000 - 5000 - 1000) * 10)]);
    assert.deepEqual(ty.gaps, {});
  }
  // Yalnız EUR + USD, iki sıra: iki satış ayrı, kâr boş, eksik kapsam bir kez (para birimi).
  for (const order of [[eur, usd], [usd, eur]]) {
    const [ty] = summarize({catalog: order, overrides});
    assert.deepEqual(rows(ty), [["EUR", big(11000), 10], ["USD", big(12000), 10]]);
    assert.deepEqual([ty.skus, ty.units, ty.profit], [0, 0, big(0)]);
    assert.deepEqual(ty.gaps, {currency: {skus: 1, units: 10}});
  }
  // Aynı para biriminde iki USD aday: USD satışı belirsiz varyant olarak dışarıda; TRY satış ve kârı etkilenmez.
  const usd2 = listing({id: "u2", currency: "USD", priceBasis: "net", price: 13});
  for (const order of [[tryL, usd, usd2], [usd2, usd, tryL]]) {
    const [ty] = summarize({catalog: order, overrides});
    assert.deepEqual(rows(ty), [["TRY", big(400000), 10]]);
    assert.equal(ty.skus, 1);
  }
  // İki TRY aday + bir USD: TRY belirsiz varyant (kâr ve TRY satışı yok), USD satışı ayrı görünür.
  const t2 = listing({id: "t2", price: 410, priceBasis: "net"});
  for (const order of [[tryL, t2, usd], [usd, t2, tryL]]) {
    const [ty] = summarize({catalog: order, overrides});
    assert.deepEqual(rows(ty), [["USD", big(12000), 10]]);
    assert.deepEqual([ty.skus, ty.gaps], [0, {variant: {skus: 1, units: 10}}]);
  }
});
