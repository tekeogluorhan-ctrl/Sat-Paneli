// #139 Piyasa Analizi: yazdıkça kendi ürün önerisi (katalogdan, ağ isteği yok) ve Kendi ürünüm bağının geçerliliği.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ownQuery, packLabel, suggestProducts } from "../lib/commerce/market-suggest";
import type { Product } from "../lib/commerce/model";

const card = (id: string, name: string, sku: string, barcode: string, pack: {unit: string; content: number} | null): Product =>
  ({id, channel: "manual", account: "", name, sku, barcode, quantity: 3, price: 100, currency: "TRY", pack} as Product);
const five = card("k5", "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)", "0105-0001-18-PAK5", "8690000000501", {unit: "PAK", content: 5});
const ten = card("k10", "Metal Gövdeli Maket Bıçağı 18 mm (10'lu Paket)", "0105-0001-18-PAK10", "8690000000510", {unit: "PAK", content: 10});
const single = card("k1", "Metal Gövdeli Maket Bıçağı 9,5 mm", "0105-0001-9.5", "8690000000095", {unit: "ADT", content: 0});
const listing = {id: "L1", channel: "trendyol", account: "Mağaza", name: "Maket bıçağı 18mm 5 li", sku: "0105-0001-18-PAK5", barcode: "8690000000501",
  quantity: 3, price: 120, currency: "TRY"} as Product;
const mug = card("m", "Taş seramik kupa", "EV-207", "8690000000207", null);
const catalog = [mug, listing, single, ten, five];

test("“maket” yazınca 18 mm 5'li paket kart önerilir; varyant ve paket içeriği görünür; yazarken yalnız katalog kullanılır", () => {
  const found = suggestProducts(catalog, "maket");
  assert.deepEqual(found.map(p => p.id).slice(0, 3).sort(), ["k1", "k10", "k5"], "fiziki kartlar önce");
  assert.ok(found.some(p => p.id === "L1"), "mağaza ilanı da önerilir");
  assert.equal(packLabel(five), "5'li paket");
  assert.equal(packLabel(ten), "10'lu paket");
  assert.equal(packLabel(single), "", "ADT paket değil");
  assert.deepEqual(suggestProducts(catalog, "MAKET bıçağı 5'li").map(p => p.id), ["k5"], "Türkçe harf ve büyük/küçük harf katlanır");
  assert.deepEqual(suggestProducts(catalog, "m"), [], "tek harf öneri açmaz");
  assert.deepEqual(suggestProducts(catalog, "zzz"), [], "eşleşme yok: serbest arama");
});

test("tam barkod veya SKU doğru varyantı en üstte bulur", () => {
  assert.equal(suggestProducts(catalog, "8690000000510")[0].id, "k10");
  assert.equal(suggestProducts(catalog, "0105-0001-18-pak5")[0].id, "k5", "SKU büyük/küçük harf duyarsız");
  assert.equal(suggestProducts(catalog, "0105-0001-18-PAK5")[1].id, "L1", "aynı SKU'lu ilan ardından");
  assert.deepEqual(suggestProducts(catalog, "0105-0001-18").map(p => p.id).slice(0, 2).sort(), ["k10", "k5"], "SKU başı");
});

test("Kendi ürünüm bağı: ad, SKU veya barkod metninde geçerli; metin değişince geçersiz", () => {
  assert.equal(ownQuery(five, "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)"), true);
  assert.equal(ownQuery(five, "8690000000501"), true);
  assert.equal(ownQuery(five, "0105-0001-18-pak5"), true);
  assert.equal(ownQuery(five, "Metal Gövdeli Maket Bıçağı 18 mm (10'lu Paket)"), false);
  assert.equal(ownQuery(five, "maket"), false);
  assert.equal(ownQuery(five, ""), false);
});
