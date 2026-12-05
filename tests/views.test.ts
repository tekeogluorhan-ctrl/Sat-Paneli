// Yönetim Raporu gezinmesi (#68): görünüm grupları ve adres ayrıştırması.
import assert from "node:assert/strict";
import test from "node:test";
import { managementViews, viewFromHash, viewGroups, viewHash, viewLabel } from "../app/management/views";
import { viewFromLocation } from "../lib/site-name";

test("görünümler üç başlıkta, sırası ve adları sabit (#68)", () => {
  assert.deepEqual(viewGroups.map(g => [g.label, g.views.map(([, label]) => label)]), [
    ["Kâr", ["Kârlılık", "Satış satırları", "Dönemler"]],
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
