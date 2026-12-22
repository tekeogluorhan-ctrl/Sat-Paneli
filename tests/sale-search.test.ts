// #146 satış satırı araması: sıralama, Türkçe katlama ve tam eşleşme.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { DirectProduct } from "../lib/commerce/direct-sale";
import { exactCard, searchCards } from "../lib/commerce/sale-search";

const card = (sku: string, name: string, barcode = "") => ({id: sku, sku, name, barcode}) as DirectProduct;
const cards = [card("ABC-10", "Çelik vida"), card("ABC-1", "Uzun şerit"), card("X-9", "ABC-1 için yedek uç", "8690000000011"), card("ISI-1", "Isı bandı")];
const skus = (q: string) => searchCards(cards, q).map(p => p.sku);

test("tam SKU ve tam barkod ilk sırada, sonra SKU başı, sonra ad", () => {
  assert.deepEqual(skus("abc-1"), ["ABC-1", "ABC-10", "X-9"]);
  assert.deepEqual(skus(" 8690000000011 "), ["X-9"]);
  assert.equal(exactCard(cards[2], "8690000000011"), true);
  assert.equal(exactCard(cards[2], "869000000001"), false);
});
test("ad aramasında bütün kelimeler, Türkçe harf katlaması", () => {
  assert.deepEqual(skus("VIDA celik"), ["ABC-10"]);
  assert.deepEqual(skus("isi"), ["ISI-1"]);
  assert.deepEqual(skus("yok"), []);
});
test("boş sorgu bütün kartları ada göre listeler; boş metin tam eşleşme sayılmaz", () => {
  assert.equal(skus("").length, 4);
  assert.equal(exactCard(card("", "Kodsuz"), " "), false);
});
