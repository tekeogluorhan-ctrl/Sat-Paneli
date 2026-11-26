import assert from "node:assert/strict";
import { test } from "node:test";
import { csvText } from "../lib/commerce/csv";
import { filteredGroups, groupedCosts, groupMargin, measure, parseMinor, summarize, profitStatus, type ProfitRecord } from "../lib/commerce/profit";

const trendyol: ProfitRecord = {
  id: "trendyol-cup", revision: "test", sku: "EV-207", name: "Kupa", currency: "TRY", channel: "trendyol",
  sale: 100000, purchase: 60000, shipping: 6000, extra: 4000, commissionBp: 1000, units: 10,
};

test("matches the unit-cost example and rounds commission to two decimals", () => {
  assert.deepEqual(measure(trendyol), { commission: 10000, cost: 80000, profit: 20000, margin: 20 });
  assert.equal(measure({ ...trendyol, sale: 105 }).commission, 11);
  assert.equal(profitStatus(measure({ ...trendyol, sale: 70000, commissionBp: 0 }).profit), "even");
  assert.equal(measure({ ...trendyol, sale: 0 }).margin, null);
  assert.equal(profitStatus(measure({ ...trendyol, sale: 0 }).profit), "loss");
});

test("weights the same SKU by channel quantity and keeps currencies independent", () => {
  const shopify = { ...trendyol, id: "shopify-cup", channel: "shopify" as const, sale: 80000, commissionBp: 0, units: 2 };
  const groups = groupedCosts([trendyol, shopify, { ...shopify, id: "eur-cup", currency: "EUR" }]);
  assert.equal(groups.length, 2);
  const lira = groups.find(group => group.currency === "TRY")!;
  assert.deepEqual(summarize([lira]), { units: 12, sales: 1160000, cost: 940000, profit: 220000 });
  assert.equal(groupMargin(lira), 100 * 220000 / 1160000);
});

test("parses Turkish decimals and preserves an explicitly entered zero", () => {
  assert.equal(parseMinor("1.250,50"), 125050);
  assert.equal(parseMinor("1250.50"), 125050);
  assert.equal(parseMinor("0"), 0);
  assert.equal(parseMinor(""), null);
  assert.equal(parseMinor("", true), 0);
  assert.equal(parseMinor("1,2,3"), null);
  assert.equal(parseMinor("-20"), null);
});

test("exports only the selected currency, channel and profit status with Turkish decimals", () => {
  const loss: ProfitRecord = { ...trendyol, id: "loss", name: "Çay fincanı", sku: "Ç-001", sale: 40001, units: 1 };
  const groups = filteredGroups([
    trendyol, loss, { ...loss, id: "other-currency", currency: "EUR" },
    { ...loss, id: "other-channel", channel: "shopify" },
  ], "TRY", "trendyol", "loss", "çay");
  assert.equal(groups.length,1);
  assert.equal(groups[0].entries[0].id,"loss");
  const csv=csvText([["Ürün","Satış"],[groups[0].name,groups[0].sales/100],["=1+1",null]]);
  assert.equal(csv,'\uFEFF"Ürün";"Satış"\r\n"Çay fincanı";400,01\r\n"\'=1+1";""');
});
