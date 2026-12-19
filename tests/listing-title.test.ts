import assert from "node:assert/strict";
import { test } from "node:test";
import { cardContext, draftHandle, ListingError, listingPreview, previewToken, type ListingMatch } from "../lib/commerce/listing-title";
import { createMemoryListing, sampleShopProducts } from "../lib/commerce/listing-title-memory";

const example = "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)";
const card = {id: "kart-5", sku: "0105-0001-18-PAK5", standardName: example};
const product = (id: string, title: string, skus: string[]) => ({id, title, status: "ACTIVE", variantsCount: skus.length,
  variants: skus.map((sku, i) => ({id: id + "-v" + i, sku}))});
const match = (p: ReturnType<typeof product>, i = 0): ListingMatch => ({variant: p.variants[i], product: p});

test("#120 önizleme: tek varyantlı mevcut üründe yalnız başlık; SKU birebir; yoksa taslak", () => {
  const single = product("gid://shopify/Product/1", "Maket bıçağı 18mm 5 li", ["0105-0001-18-PAK5"]);
  const loose = product("gid://shopify/Product/2", "50'li koli", ["0105-0001-18-PAK50"]);
  const p = listingPreview("test-shop.myshopify.com", card, [match(single), match(loose)]);
  assert.equal(p.kind, "update");
  if (p.kind !== "update") return;
  assert.deepEqual([p.account, p.productId, p.variantSku, p.oldTitle, p.newTitle, p.unchanged],
    ["test-shop.myshopify.com", "gid://shopify/Product/1", "0105-0001-18-PAK5", "Maket bıçağı 18mm 5 li", example, false]);
  const draft = listingPreview("test-shop.myshopify.com", card, [match(loose)]);
  assert.deepEqual([draft.kind, draft.status, draft.newTitle], ["create", "DRAFT", example], "gevşek SKU eşleşmesi sayılmaz; taslak önerilir");
  assert.equal(listingPreview("s", card, [match({...single, title: example})]).kind === "update" &&
    (listingPreview("s", card, [match({...single, title: example})]) as {unchanged: boolean}).unchanged, true);
});

test("#120 önizleme kimliği mağaza, ürün, SKU ve eski/yeni başlığa bağlı", () => {
  const single = product("gid://shopify/Product/1", "Eski", ["0105-0001-18-PAK5"]);
  const base = listingPreview("a.myshopify.com", card, [match(single)]);
  const again = listingPreview("a.myshopify.com", card, [match(single)]);
  assert.equal(base.token, again.token, "kararlı");
  assert.equal(previewToken(Object.fromEntries(Object.entries(base).filter(([k]) => k !== "token")) as Parameters<typeof previewToken>[0]), base.token);
  for (const changed of [
    listingPreview("b.myshopify.com", card, [match(single)]),
    listingPreview("a.myshopify.com", card, [match({...single, title: "Elle değişti"})]),
    listingPreview("a.myshopify.com", card, [match({...single, id: "gid://shopify/Product/9"})]),
    listingPreview("a.myshopify.com", {...card, standardName: example + " Yeni"}, [match(single)]),
    listingPreview("a.myshopify.com", card, []),
  ]) assert.notEqual(changed.token, base.token);
});

test("#120 engeller: çok varyant, belirsiz SKU, SKU'suz kart; kart bağlamı", () => {
  const multi = product("gid://shopify/Product/3", "Cıvata", ["0105-0001-18-PAK5", "0105-0001-18-PAK10"]);
  assert.throws(() => listingPreview("s", card, [match(multi)]), (e: unknown) => e instanceof ListingError && /2 varyant/.test(e.message) && e.status === 422);
  const a = product("gid://shopify/Product/4", "A", ["0105-0001-18-PAK5"]), b = product("gid://shopify/Product/5", "B", ["0105-0001-18-PAK5"]);
  assert.throws(() => listingPreview("s", card, [match(a), match(b)]), (e: unknown) => e instanceof ListingError && e.status === 409);
  assert.throws(() => listingPreview("s", {...card, sku: " "}, []), ListingError);
  const v = {cards: [{id: "k1", sku: "S1", name: "Kart"}, {id: "k2", sku: "S2", name: "Elle"}, {id: "k3", sku: "S3", name: "İnceleme"}],
    skus: [{productId: "k1", status: "ok"}, {productId: "k3", status: "review"}], names: {k1: example, k3: "X"}, problems: {}};
  assert.deepEqual(cardContext(v, "k1")?.card, {id: "k1", sku: "S1", standardName: example});
  assert.match(cardContext(v, "k2")!.problem!, /sınıflandırılmamış/);
  assert.match(cardContext(v, "k3")!.problem!, /incelemede/);
  assert.equal(cardContext(v, "yok"), null);
  assert.equal(draftHandle("0c6f6f59-1d55-4f39-9b35-2d6a3cd8a111"), "panel-0c6f6f591d554f399b352d6a3cd8a111");
});

test("#120 demo: aynı önizleme ve onay akışı örnek mağazada; ağ isteği yok", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error("demo ağ isteği yapmamalı"); }) as typeof fetch;
  try {
    let n = 0;
    const cards: Record<string, {sku: string; name: string; standardName: string | null}> = {
      five: {sku: "0105-0001-18-PAK5", name: "Kart 5'li", standardName: example},
      bolt: {sku: "0401-0001-M10X30-PAK10", name: "Cıvata", standardName: "Altıbaşlı Cıvata DIN 933 8.8 Galvaniz M10 30 mm (10'lu Paket)"},
      fresh: {sku: "0105-0001-25", name: "Yeni", standardName: "Metal Gövdeli Maket Bıçağı 25 mm"},
    };
    const demo = createMemoryListing({newId: () => "demo-" + (++n), seed: sampleShopProducts, stores: () => ["Örnek Shopify"],
      card: async id => cards[id] ? {card: {id, sku: cards[id].sku, standardName: cards[id].standardName!}, name: cards[id].name, sku: cards[id].sku, problem: null} : null});
    const account = "Örnek Shopify";
    let r = await demo.act({action: "preview", product: "five", account});
    const p = r.body.preview!;
    assert.equal(p.kind, "update");
    assert.equal(demo.peek(account)[0].title, "Maket bıçağı 18mm 5 li", "önizleme yazmaz");
    // Eski önizleme: başlık dışarıdan değişti.
    demo.rename(account, "gid://shopify/Product/9120001", "Elle değişti");
    r = await demo.act({action: "apply", product: "five", account, token: p.token, requestId: "11111111-1111-4111-8111-111111111111"});
    assert.deepEqual([r.status, r.body.stale, r.body.preview?.kind === "update" && r.body.preview.oldTitle], [409, true, "Elle değişti"]);
    const p2 = r.body.preview!;
    r = await demo.act({action: "apply", product: "five", account, token: p2.token, requestId: "22222222-2222-4222-8222-222222222222"});
    assert.deepEqual([r.status, r.body.result?.title, demo.peek(account)[0].title], [200, example, example]);
    r = await demo.act({action: "apply", product: "five", account, token: p2.token, requestId: "22222222-2222-4222-8222-222222222222"});
    assert.equal(r.body.repeated, true, "aynı işlem tekrar uygulanmaz");
    r = await demo.act({action: "preview", product: "bolt", account});
    assert.deepEqual([r.status, /2 varyant/.test(r.body.error ?? "")], [422, true], "çok varyant engeli");
    r = await demo.act({action: "preview", product: "fresh", account});
    const c = r.body.preview!;
    assert.equal(c.kind, "create");
    const before = demo.peek(account).length;
    r = await demo.act({action: "apply", product: "fresh", account, token: c.token, requestId: "33333333-3333-4333-8333-333333333333"});
    r = await demo.act({action: "apply", product: "fresh", account, token: c.token, requestId: "33333333-3333-4333-8333-333333333333"});
    assert.deepEqual([r.body.repeated, r.body.result?.status, demo.peek(account).length], [true, "DRAFT", before + 1], "tekrar ikinci taslak açmaz");
    r = await demo.act({action: "preview", product: "fresh", account: "Başka mağaza"});
    assert.equal(r.status, 404, "bağlı olmayan mağaza");
  } finally { globalThis.fetch = realFetch; }
});
