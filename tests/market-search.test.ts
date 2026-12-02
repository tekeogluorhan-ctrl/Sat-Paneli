import assert from "node:assert/strict";
import { test } from "node:test";
import { MarketError, searchMarket } from "../lib/commerce/market-search";

const apiKey = "serpapi-test-key-not-real";
type Reply = (url: URL, init: RequestInit) => Promise<Response> | Response;
function fake(reply: Reply) {
  const calls: URL[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(url);
    return reply(url, init ?? {});
  }) as typeof globalThis.fetch;
  return {fetch, calls};
}
async function rejects(promise: Promise<unknown>, code: string, status: number) {
  const error = await promise.then(() => assert.fail("hata bekleniyordu"), e => e);
  assert.ok(error instanceof MarketError, String(error));
  assert.deepEqual([error.code, error.status], [code, status]);
  assert.ok(!error.message.includes(apiKey), "anahtar hata mesajında olmamalı");
  return error as MarketError;
}

test("Türkiye ve Türkçe parametreleriyle Google Shopping araması yapar; anahtar sonuçta yer almaz",async ()=>{
  const {fetch, calls} = fake(() => Response.json({
    search_metadata:{status:"Success",processed_at:"2026-12-02 04:30:00 UTC"},
    shopping_results:[
      {position:1,title:"Apple iPhone 15 128GB",product_id:"a",source:"Trendyol",price:"₺1.000,00",extracted_price:1000,delivery:"+₺90,00 kargo",product_link:"https://www.google.com.tr/shopping/product/a"},
      {position:2,title:"Apple iPhone 15 128GB",product_id:"b",source:"Hepsiburada",price:"₺1.050,00",extracted_price:1050,delivery:"Ücretsiz kargo",product_link:"https://www.google.com.tr/shopping/product/b"},
      {position:3,title:"Apple iPhone 15 128GB",product_id:"c",source:"n11.com",price:"₺980,00",extracted_price:980,product_link:"https://www.google.com.tr/shopping/product/c"},
    ]}));
  const result = await searchMarket("iphone 15 128gb", "text", {apiKey, fetch});
  assert.equal(calls.length, 1);
  const params = Object.fromEntries(calls[0].searchParams);
  assert.equal(calls[0].origin + calls[0].pathname, "https://serpapi.com/search.json");
  assert.deepEqual({...params, api_key: params.api_key === apiKey}, {engine:"google_shopping",q:"iphone 15 128gb",gl:"tr",hl:"tr",google_domain:"google.com.tr",api_key:true});
  assert.equal(result.checkedAt, Date.parse("2026-12-02T04:30:00Z"));
  assert.deepEqual(result.offers.map(o => [o.store, o.total, o.group]), [
    ["Hepsiburada",105000,"verified"],["Trendyol",109000,"verified"],["n11.com",null,"missing-shipping"]]);
  assert.equal(result.winnerId, result.offers[0].id);
  assert.ok(!JSON.stringify(result).includes(apiKey));
});

test("anahtar yapılandırılmamışsa sağlayıcıya istek gitmez",async ()=>{
  const {fetch, calls} = fake(() => assert.fail("istek gitmemeli"));
  await rejects(searchMarket("iphone", "text", {apiKey: undefined, fetch}), "not_configured", 503);
  await rejects(searchMarket("iphone", "text", {apiKey: "  ", fetch}), "not_configured", 503);
  assert.equal(calls.length, 0);
});

test("geçersiz anahtar, kota ve servis kesintisi ayrı açıklanır",async ()=>{
  await rejects(searchMarket("iphone","text",{apiKey,fetch:fake(()=>Response.json({error:"Invalid API key. Your API key should be here: https://serpapi.com/manage-api-key"},{status:401})).fetch}),"provider_auth",502);
  const quota = await rejects(searchMarket("iphone","text",{apiKey,fetch:fake(()=>Response.json({error:"Your account has run out of searches."},{status:429})).fetch}),"quota",429);
  assert.match(quota.message, /kota/);
  await rejects(searchMarket("iphone","text",{apiKey,fetch:fake(()=>Response.json({error:"Your account has run out of searches."})).fetch}),"quota",429);
  await rejects(searchMarket("iphone","text",{apiKey,fetch:fake(()=>new Response("Internal Server Error",{status:500})).fetch}),"unavailable",503);
  await rejects(searchMarket("iphone","text",{apiKey,fetch:fake(()=>Response.json({error:"Something went wrong."})).fetch}),"unavailable",503);
  await rejects(searchMarket("iphone","text",{apiKey,fetch:fake(()=>new Response("<html>",{status:200})).fetch}),"unavailable",503);
});

test("boş sonuç hata değildir; teklif ve fiyat üretilmez",async ()=>{
  const {fetch} = fake(() => Response.json({search_metadata:{status:"Success"},error:"Google hasn't returned any results for this query."}));
  const result = await searchMarket("olmayan ürün xyz", "text", {apiKey, fetch, now: () => 1_800_000_000_000});
  assert.deepEqual([result.offers, result.winnerId, result.checkedAt], [[], null, 1_800_000_000_000]);
  const none = await searchMarket("iphone", "text", {apiKey, fetch: fake(() => Response.json({search_metadata:{status:"Success"},shopping_results:[]})).fetch});
  assert.deepEqual(none.offers, []);
});

test("süre aşımı ve ağ hatası anlaşılır hata döner",async ()=>{
  const slow = fake((_url, init) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  }));
  // Node'da AbortSignal.timeout olay döngüsünü canlı tutmaz; test süresince döngüyü açık tut.
  const keepAlive = setTimeout(() => {}, 1000);
  try { await rejects(searchMarket("iphone", "text", {apiKey, fetch: slow.fetch, timeoutMs: 20}), "timeout", 504); }
  finally { clearTimeout(keepAlive); }
  await rejects(searchMarket("iphone", "text", {apiKey, fetch: fake(() => { throw new TypeError("fetch failed"); }).fetch}), "unavailable", 503);
});
