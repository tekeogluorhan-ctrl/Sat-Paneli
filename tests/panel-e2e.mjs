// Yerel üretim tarayıcı denetimi (#50, PR #51): derlenmiş Worker (`dist/server`) ve istemci (`dist/client`) Miniflare ile,
// sentetik iki Trendyol mağazası (4101, 4102) ve boş D1 üzerinde çalışır; Playwright 1280 ve 360 px'te Yönetim Raporu →
// Hakediş akışını dener. Sağlayıcıya ve dış adreslere istek gitmez. Önce `npm run build` gerekir.
// Denetimler:
// - Hakediş açılışı, dosya seçimi, karşılaştırma, banka girdisi ve mağaza değişimi `/api` isteği, komisyon sabitlemesi
//   veya D1 değişikliği üretmez; satıcı kimliği = Connected.label; ₺800 / ₺800 / ₺790 → −₺10,00 Tutar farklı.
// - PR #51 4808122929: Ürünler ve stok'un 30 sn'lik `GET /api/channels` yenilemesi Hakediş açıkken dönerse rapor/pin isteği
//   başlamaz; Kârlılık'a dönülünce mevcut yükleme bir kez çalışır, aynı aktarımla görünüm değişimi yeniden yüklemez.
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, Response } from "miniflare";
import { textInvoicePdf } from "./pdf-fixtures.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const { chromium } = createRequire(import.meta.url)("playwright");
const server = path.join(root, "dist/server");
const modules = (await readdir(server, {recursive: true})).filter(p => p.endsWith(".js") && p !== "index.js" && !p.startsWith("."));
const outbound = [];
// #114: PDF okuma için sahte model yanıtı (gerçek anahtar ve ağ yok); çağrılar ayrıca sayılır.
const readerCalls = [];
let readerReply = null;
// #120: sahte Shopify mağazası (gerçek istek yok). 5'li maket bıçağı tek varyantlı mevcut ürün; diğer SKU'lar yok (taslak).
const qaShop = {products: new Map([["gid://shopify/Product/7001", {id: "gid://shopify/Product/7001", title: "Maket bıçağı 18mm 5 li", status: "ACTIVE", handle: "maket-18",
  variants: [{id: "gid://shopify/ProductVariant/7101", sku: "0105-0001-18-PAK5"}]}]]), mutations: [], seq: 7200};
const qaNode = p => ({id: p.id, title: p.title, status: p.status, variantsCount: {count: p.variants.length}, variants: {nodes: p.variants}});
// #120 inceleme 7864932475: ikinci sahte mağaza (B) boş; A'dan B'ye geçiş testi için.
const qaShopB = {products: new Map(), mutations: [], seq: 7300};
async function qaShopify(request, shop = qaShop) {
  const u = new URL(request.url);
  if (u.pathname === "/admin/oauth/access_token") return Response.json({access_token: "qa-token"});
  const {query, variables} = await request.json();
  if (query.startsWith("query Orders")) return Response.json({data: {orders: {nodes: [], pageInfo: {hasNextPage: false, endCursor: null}}}});
  if (query.startsWith("query Products")) return Response.json({data: {shop: {currencyCode: "TRY"}, productVariants: {nodes: [], pageInfo: {hasNextPage: false, endCursor: null}}}});
  const all = [...shop.products.values()];
  if (query.startsWith("query PanelListingBySku")) { const sku = JSON.parse(variables.q.slice(4));
    return Response.json({data: {productVariants: {nodes: all.flatMap(p => p.variants.filter(v => v.sku === sku).map(v => ({...v, product: qaNode(p)}))),
      pageInfo: {hasNextPage: false, endCursor: null}}}}); }
  if (query.startsWith("query PanelListingProduct")) { const p = shop.products.get(variables.id); return Response.json({data: {product: p ? qaNode(p) : null}}); }
  if (query.startsWith("query PanelListingHandle")) { const p = all.find(x => x.handle === variables.handle); return Response.json({data: {productByIdentifier: p ? qaNode(p) : null}}); }
  shop.mutations.push(query.split("(")[0]);
  if (query.startsWith("mutation PanelListingTitle")) { const p = shop.products.get(variables.product.id); p.title = variables.product.title;
    return Response.json({data: {productUpdate: {product: qaNode(p), userErrors: []}}}); }
  if (query.startsWith("mutation PanelListingDraft")) { const n = ++shop.seq, p = {id: "gid://shopify/Product/" + n, title: variables.product.title, status: variables.product.status,
    handle: variables.product.handle, variants: [{id: "gid://shopify/ProductVariant/" + n, sku: ""}]}; shop.products.set(p.id, p);
    return Response.json({data: {productCreate: {product: qaNode(p), userErrors: []}}}); }
  if (query.startsWith("mutation PanelListingSku")) { const p = shop.products.get(variables.productId); p.variants[0].sku = variables.variants[0].inventoryItem.sku;
    return Response.json({data: {productVariantsBulkUpdate: {productVariants: p.variants, userErrors: []}}}); }
  return new Response("unexpected", {status: 502});
}
const mf = new Miniflare({
  modules: ["index.js", ...modules].map(file => ({type: "ESModule", path: path.join(server, file)})),
  modulesRoot: server, compatibilityDate: "2026-05-15", compatibilityFlags: ["nodejs_compat"],
  assets: {directory: path.join(root, "dist/client"), routerConfig: {has_user_worker: true}},
  bindings: {PANEL_OWNER_EMAIL: "panel-owner@example.test", PANEL_OWNER_ACCOUNT_ID: "qa-owner", CHANNEL_VAULT_KEY: Buffer.alloc(32, 7).toString("base64"),
    ANTHROPIC_API_KEY: "test-reader-key"},
  outboundService: async request => {
    const u = new URL(request.url);
    if (u.hostname === "qa-shop.myshopify.com") return qaShopify(request);
    if (u.hostname === "qa-shop-b.myshopify.com") return qaShopify(request, qaShopB);
    if (u.hostname === "api.anthropic.com" && u.pathname === "/v1/messages" && readerReply) {
      const body = await request.json();
      readerCalls.push(body.model);
      return Response.json({id: "msg_test", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn", stop_details: null,
        content: [{type: "text", text: JSON.stringify(readerReply)}], usage: {input_tokens: 1, output_tokens: 1}});
    }
    outbound.push(request.method + " " + request.url); return new Response("blocked", {status: 502});
  },
  d1Databases: ["DB"], r2Buckets: ["BUCKET"], cf: false, port: 0,
});
/** #146: satış satırında aramalı ürün seçimi. */
const pickSaleProduct = async (line, sku) => { await line.getByRole("combobox", {name: "Ürün"}).fill(sku); await line.getByRole("option").filter({hasText: sku}).first().click(); };
const results = [];
const log = (ok, message) => { results.push(ok); console.log((ok ? "PASS " : "FAIL ") + message); };
const squash = s => (s ?? "").replace(/\s+/g, " ").trim();
// #125 ekran görüntüleri (incelemede bakmak için; depoya girmez).
const shots = await mkdtemp(path.join(tmpdir(), "panel-e2e-shots-"));
/** Giriş değeri beklenen değere gelene kadar bekler (en çok ms); son değeri döner. */
const waitValue = async (input, want, ms = 10_000) => {
  const end = Date.now() + ms;
  let value = await input.inputValue().catch(() => "");
  while (value !== want && Date.now() < end) { await new Promise(r => setTimeout(r, 50)); value = await input.inputValue().catch(() => ""); }
  return value;
};

try {
  const url = await mf.ready;
  const db = await mf.getD1Database("DB");
  for (const name of (await readdir(path.join(root, "drizzle"))).filter(n => n.endsWith(".sql")).sort()) {
    const commands = (await readFile(path.join(root, "drizzle", name), "utf8")).split("--> statement-breakpoint").map(s => s.trim()).filter(Boolean);
    await db.batch(commands.map(sql => db.prepare(sql)));
  }
  const now = Date.now();
  const order = (id, number) => ({id, number, channel: "trendyol", at: now - 2 * 86_400_000, status: "delivered", amount: 1200, currency: "TRY",
    raw: "Delivered", title: "Ürün", sku: "SKU-1", lines: [{id: id + "-l", name: "Ürün", sku: "SKU-1", currency: "TRY", ordered: 1, units: 1, sales: 1200, shippedValue: 1200}]});
  for (const [label, o] of [["4101", order("pkg-4101", "9001")], ["4102", order("pkg-4102", "9002")]])
    await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)")
      .bind("qa-owner", "trendyol", label, "opaque-fixture", JSON.stringify({orders: [o], products: [], partial: false}), now, crypto.randomUUID()).run();
  const dbState = async () => JSON.stringify({
    facts: (await db.prepare("SELECT count(*) AS c FROM commission_facts").first()).c,
    stores: (await db.prepare("SELECT group_concat(revision || ':' || synced_at) AS r FROM channels").first()).r,
    analyses: (await db.prepare("SELECT count(*) AS c FROM product_analyses").first()).c,
  });
  const csv = "﻿" + [
    "Şablon sürümü;Satıcı kimliği;İşlem kimliği;İşlem tarihi;İşlem türü;Para birimi;Tutar;Tutar esası;Sipariş no;Paket kimliği;Ödeme emri kimliği;Ödeme durumu;İlgili tarih",
    "1;4101;T1;01.12.2026;Satış;TRY;1.200,00;Brüt;9001;pkg-4101;PO-1;Ödendi;",
    "1;4101;T2;01.12.2026;İade;TRY;-200,00;Brüt;9001;pkg-4101;PO-1;Ödendi;",
    "1;4101;T3;01.12.2026;Komisyon;TRY;-120,00;;9001;pkg-4101;PO-1;Ödendi;",
    "1;4101;T4;01.12.2026;Kargo;TRY;-50,00;;9001;pkg-4101;PO-1;Ödendi;",
    "1;4101;T5;01.12.2026;Diğer kesinti;TRY;-30,00;;;;PO-1;Ödendi;",
    "1;4101;T6;03.12.2026;Ödeme;TRY;800,00;;;;PO-1;Ödendi;03.12.2026",
  ].join("\r\n");
  // #98 Satış fiyatları: oturum sahibinin fiziki kartı ve saklanan son piyasa kontrolü (sentetik; sağlayıcı anahtarı yok).
  const cardId = crypto.randomUUID();
  await db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind("qa-owner", cardId, crypto.randomUUID(), "EV-207", "Taş seramik kupa EV-207", "8690000000207", 24, now, 79990, 21000).run();
  await db.prepare("INSERT INTO market_checks (owner,physical_product_id,status,started_at,checked_at,total_minor,price_minor,shipping_minor,seller,link,note) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    .bind("qa-owner", cardId, "found", now - 3_600_000, now - 3_600_000, 74900, 71900, 3000, "Mağaza A", "https://magaza.example/ev-207", null).run();
  // İnceleme 4873690788: ikinci kartın özeti, geciken toplu okumanın diğer kartları yine yüklediğini göstermek için.
  const otherId = crypto.randomUUID();
  await db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind("qa-owner", otherId, crypto.randomUUID(), "MT-132", "Bambu kesme tahtası MT-132", "8690000000132", 9, now, 45000, 15000).run();
  await db.prepare("INSERT INTO market_checks (owner,physical_product_id,status,started_at,checked_at,total_minor,price_minor,shipping_minor,seller,link,note) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    .bind("qa-owner", otherId, "found", now - 7_200_000, now - 7_200_000, 33000, 33000, 0, "Mağaza M", null, null).run();
  // Başka oturumun fiyat değişikliği: fiyat ve revizyon birlikte değişir (set-price ile aynı etki).
  const setPrice = minor => db.prepare("UPDATE direct_products SET sale_minor=?, revision=? WHERE id=?").bind(minor, crypto.randomUUID(), cardId).run();
  const salePrice = async () => (await db.prepare("SELECT sale_minor AS p FROM direct_products WHERE id=?").bind(cardId).first()).p;
  // #114: satın alma uçtan uca için mevcut fiziki kart (eski kayıttan açılış: 10 adet / 6.000 TL).
  const ckId = crypto.randomUUID();
  await db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind("qa-owner", ckId, crypto.randomUUID(), "CK-100", "Cam kavanoz 1 L", "8680000000100", 10, now, 50000, 60000).run();
  const browser = await chromium.launch();
  for (const width of [1280, 360]) {
    const tag = `[${width}] `;
    const context = await browser.newContext({viewport: {width, height: 900},
      extraHTTPHeaders: {"oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}});
    // Dış adresler (ör. kanal logoları) ağa çıkmadan boş yanıtlanır.
    await context.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const page = await context.newPage();
    const errors = [];
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", e => errors.push(String(e)));
    let api = [];
    page.on("request", r => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) api.push(r.method() + " " + u.pathname + u.search); });
    const views = page.getByRole("group", {name: "Yönetim raporu görünümü"});
    // Yönetim raporu görünümü (#68): masaüstünde düğme grupları, 640 px altında gruplu açılır liste.
    const viewSelect = page.getByRole("combobox", {name: "Görünüm", exact: true});
    const pickView = async (name) => (await viewSelect.isVisible()) ? viewSelect.selectOption({label: name}) : views.getByRole("button", {name, exact: true}).click();

    // 1. Hakediş yan etkisizliği, iki mağaza, satıcı kimliği ve ₺790 akışı.
    await page.goto(url.href + "#yonetim");
    await page.locator(".management-nav").waitFor({timeout: 30_000});
    await page.waitForLoadState("networkidle");
    const opening = [...api];
    const before = await dbState();
    api = [];
    await pickView("Hakediş");
    await page.getByRole("heading", {name: "Hakediş mutabakatı"}).waitFor();
    const select = page.getByLabel("Hakediş mağazası");
    log(await select.count() === 1, tag + "iki Trendyol mağazası → Hakediş mağazası seçimi");
    await select.selectOption({label: "Trendyol · 4101"});
    await page.getByLabel("Ekstre dosyası (CSV)").setInputFiles({name: "po.csv", mimeType: "text/csv", buffer: Buffer.from(csv)});
    const po = page.locator(".settlement-order").filter({has: page.locator("h3", {hasText: "PO-1"})});
    await po.waitFor();
    const field = async n => squash(await po.locator(".settlement-money > div").filter({has: page.locator("dt", {hasText: n})}).locator("dd").first().textContent());
    const status = async () => squash(await po.locator(".settlement-status").textContent());
    const counts = squash(await page.locator(".settlement-counts").textContent());
    log(/Bu mağaza · TRY ?6/.test(counts) && /Siparişle eşleşen ?4 hareket/.test(counts), tag + "satıcı kimliği 4101 = mağaza kimliği; paket kimliğiyle eşleşme " + counts);
    log(await field("Ekstre neti") === "₺800,00" && await field("Trendyol ödeme bildirimi") === "₺800,00" && await status() === "Tahsilat teyidi bekliyor",
      tag + "₺800 ekstre / ₺800 bildirim → Tahsilat teyidi bekliyor");
    await po.getByRole("textbox", {name: "Bankaya geçen tutar"}).fill("790,00");
    log((await field("Ödeme farkı")).startsWith("−₺10,00") && await status() === "Tutar farklı", tag + "banka ₺790 → −₺10,00 Tutar farklı");
    await page.waitForTimeout(500);
    log(api.length === 0, tag + "Hakediş açılışı, dosya, karşılaştırma ve banka girdisi /api isteği yok " + JSON.stringify(api));
    await pickView("Gerçekleşen kâr");
    await page.waitForTimeout(500);
    log(api.length === 0, tag + "aynı aktarımla Kârlılık'a dönüş yeniden yüklemez " + JSON.stringify(api) + " (menü açılışı: " + JSON.stringify(opening) + ")");
    await pickView("Hakediş");
    log(await po.getByRole("textbox", {name: "Bankaya geçen tutar"}).inputValue() === "790,00", tag + "görünüm değişiminde dosya ve banka girdisi korunur");
    await select.selectOption({label: "Trendyol · 4102"});
    log(await po.count() === 0 && await page.locator(".settlement-summary").count() === 0, tag + "mağaza değişimi dosyayı ve banka girdisini taşımaz");
    await select.selectOption({label: "Trendyol · 4101"});
    log(await po.count() === 0, tag + "önceki mağazaya dönüşte dosya geri gelmez");
    await page.waitForTimeout(500);
    log(api.length === 0, tag + "mağaza değişiminde /api isteği yok " + JSON.stringify(api));
    log(before === await dbState(), tag + "commission_facts, mağaza revizyonları ve kayıtlar değişmedi " + before);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    log(overflow <= 0, tag + "yatay taşma yok (" + overflow + ")");

    // 2. PR #51 4808122929: Hakediş açıkken dönen mağaza yenilemesi rapor/pin isteği başlatmaz.
    await page.clock.install();
    await page.goto(url.href + "#ozet");
    await page.waitForLoadState("networkidle");
    const held = [];
    let hold = true;
    await page.route("**/api/channels", route => { if (hold && route.request().method() === "GET") held.push(route); else void route.continue(); });
    await page.evaluate(() => { location.hash = "urunler"; });
    await page.waitForTimeout(800);
    await page.clock.runFor(31_000);
    await page.waitForTimeout(800);
    log(held.length === 1, tag + "Ürünler ve stok 30 sn yenilemesi (GET /api/channels) bekletildi");
    hold = false;
    api = [];
    await page.evaluate(() => { location.hash = "yonetim"; });
    await pickView("Hakediş");
    await page.getByRole("heading", {name: "Hakediş mutabakatı"}).waitFor();
    await page.waitForTimeout(1000);
    const menu = [...api];
    log(menu.includes("GET /api/management") && menu.includes("POST /api/commissions"), tag + "menüden Yönetim Raporu açılışı mevcut akış (pin) " + JSON.stringify(menu));
    api = [];
    for (const route of held.splice(0)) await route.continue();
    await page.waitForTimeout(1500);
    const late = api.filter(r => r !== "GET /api/channels");
    log(late.length === 0, tag + "Hakediş açıkken dönen mağaza yenilemesi rapor/pin isteği başlatmaz " + JSON.stringify(late));
    api = [];
    await pickView("Gerçekleşen kâr");
    await page.waitForTimeout(1500);
    log(api.filter(r => r === "GET /api/management").length === 1 && api.filter(r => r === "POST /api/commissions").length === 1 && api.length === 2,
      tag + "Kârlılık'a dönüşte güncel aktarımla rapor bir kez yüklenir (mevcut davranış) " + JSON.stringify(api));
    api = [];
    await pickView("Satış satırları");
    await pickView("Hakediş");
    await pickView("Gerçekleşen kâr");
    await page.waitForTimeout(800);
    log(api.length === 0, tag + "aynı aktarımla görünüm değişimleri yeniden yüklemez " + JSON.stringify(api));
    // 3. #89: 360 px'te alt çubuktan gezinme (Diğer → Bağlantılar, Rapor); 1280 px'te alt çubuk yok, yan menü aynı.
    const phoneNav = page.getByRole("navigation", {name: "Telefon menüsü"});
    if (width < 640) {
      log(!(await page.getByRole("navigation", {name: "Ana menü"}).isVisible()) && await phoneNav.isVisible(), tag + "#89 telefonda alt çubuk görünür, yan menü gizli");
      await phoneNav.getByRole("button", {name: "Diğer"}).click();
      await phoneNav.getByRole("link", {name: "Bağlantılar"}).click();
      await page.getByRole("heading", {level: 1, name: "Mağaza bağlantıları"}).waitFor();
      await phoneNav.getByRole("link", {name: "Rapor"}).click();
      await page.getByRole("heading", {level: 1, name: "Yönetim raporu"}).waitFor();
      log(await page.evaluate(() => location.hash) === "#yonetim", tag + "#89 Diğer → Bağlantılar, sonra Rapor → #yonetim");
    } else {
      log(!(await phoneNav.isVisible()) && await page.getByRole("navigation", {name: "Ana menü"}).getByRole("link", {name: "Fiyat ve maliyet planı"}).isVisible(),
        tag + "#89 masaüstünde alt çubuk yok; yan menüde Fiyat ve maliyet planı");
    }
    // 4. #98 Satış fiyatları: açılış yalnız saklanan özetleri okur; fiyat kaydı ve piyasa sonucu yenilemede korunur;
    // sağlayıcı hatasında (anahtar yok) önceki sonuç kalır ve hata yazılır.
    api = [];
    await page.goto(url.href + "#urunler/satis-fiyatlari");
    const row = page.locator("section.sale-prices tr[data-sku='EV-207']");
    await row.locator("[data-market='found']").waitFor({timeout: 30_000});
    await page.waitForLoadState("networkidle");
    const marketCalls = api.filter(r => r.includes("/api/market"));
    log(JSON.stringify(marketCalls) === JSON.stringify(["GET /api/market"]), tag + "#98 açılış canlı piyasa çağrısı yapmaz " + JSON.stringify(marketCalls));
    log(/24 adet/.test(squash(await row.locator("td").first().textContent())) && /₺749,00.*Mağaza A/.test(squash(await row.locator(".price-market").textContent())),
      tag + "#98 fiziki adet ve saklanan piyasa toplamı ₺749,00 görünür");
    const was = await row.locator("input").inputValue(), next = (Number(was.replace(",", ".")) - 10).toFixed(2).replace(".", ",");
    await row.locator("input").fill(next);
    await row.getByRole("button", {name: "Kaydet"}).click();
    await row.locator(".price-saved").waitFor();
    await page.reload();
    await row.locator("[data-market='found']").waitFor({timeout: 30_000});
    log(await row.locator("input").inputValue() === next && /24 adet/.test(squash(await row.locator("td").first().textContent())),
      tag + "#98 kayıtlı satış fiyatı (" + was + " → " + next + ") yenilemeden sonra görünür; adet değişmedi");
    log((await db.prepare("SELECT sale_minor AS p FROM direct_products WHERE id=?").bind(cardId).first()).p === Math.round(Number(next.replace(",", ".")) * 100),
      tag + "#98 D1'de sale_minor güncellendi");
    const errorsBefore = errors.length;
    await row.getByRole("button", {name: /yenile/}).click();
    await row.locator(".price-error").waitFor();
    // Bilinçli sağlayıcı hatası (anahtar yok → 503): tarayıcının yalnız bu kaynak satırı hata listesinden çıkarılır.
    const expected = errors.splice(errorsBefore).filter(e => !/status of 503/.test(e));
    errors.push(...expected);
    log(/Yenileme başarısız.*Önceki sonuç korunuyor/.test(squash(await row.locator(".price-error").textContent())) && /₺749,00/.test(squash(await row.locator(".price-market").textContent())),
      tag + "#98 sağlayıcı hatasında önceki sonuç korunur ve hata yazılır");

    // 5. İnceleme 4873690788: açılıştaki toplu okuma geciktiğinde satır yenilemesinin daha yeni sonucu (₺700,00) korunur.
    // Bekletilen GET'in eski yanıtı (₺749,00) yenilemeden önce sunucudan alınır, yenilemeden sonra teslim edilir. Yenileme
    // sonucunun kontrol zamanı (sağlayıcı işlem zamanı) kayıttakinden eskidir: sıra kontrol zamanına göre belirlenmez.
    const other = page.locator("section.sale-prices tr[data-sku='MT-132']");
    for (const late of ["eski", "boş"]) {
      const heldMarket = [];
      const fresh = {productId: cardId, status: "found", checkedAt: Date.now() - 3 * 3_600_000, total: 70000, price: 70000, shipping: 0, seller: "Yeni Mağaza", link: null, note: null};
      await page.route("**/api/market", route => route.request().method() === "GET" ? void heldMarket.push(route)
        : route.fulfill({json: {result: null, check: fresh}}));
      await page.reload(); // adres zaten #urunler/satis-fiyatlari; goto yalnız hash değiştirip yeniden yüklemezdi
      await row.locator("[data-market='loading']").waitFor({timeout: 30_000});
      while (!heldMarket.length) await page.waitForTimeout(20);
      const stale = await heldMarket[0].fetch();
      const body = late === "eski" ? await stale.json() : {checks: []};
      await row.getByRole("button", {name: /yenile/}).click();
      await row.locator("[data-market='found']", {hasText: "₺700,00"}).waitFor();
      for (const route of heldMarket.splice(0)) await route.fulfill({json: body});
      // Eşleme noktası: aynı toplu yanıt diğer kartı yükledi (eski yanıtta ₺330,00, boş yanıtta "Henüz kontrol edilmedi").
      await other.locator(late === "eski" ? "[data-market='found']" : "[data-market='unchecked']").waitFor();
      await page.waitForTimeout(300);
      const shown = squash(await row.locator(".price-market").textContent());
      log(/₺700,00.*Yeni Mağaza/.test(shown) && !/₺749,00/.test(shown)
        && (late === "boş" || /₺330,00/.test(squash(await other.locator(".price-market").textContent()))),
        tag + `#98 geciken ${late} toplu okuma yenilenen ₺700,00 sonucunu ezmez; diğer kart yüklendi (${shown})`);
      await page.unroute("**/api/market");
    }

    // 6. İnceleme 4873690793: başka oturum fiyatı ₺810,00 yaptı; eski revizyonla ₺900,00 kaydı 409 alır. Hücre güncel fiyatla
    // yeniden kurulsa da çakışma uyarısı görünür kalır.
    await page.reload(); // adres zaten #urunler/satis-fiyatlari; goto yalnız hash değiştirip yeniden yüklemezdi
    await row.locator("[data-market='found']").waitFor({timeout: 30_000});
    await setPrice(81000);
    await row.locator("input").fill("900,00");
    const conflict = page.waitForResponse(r => r.url().endsWith("/api/direct-sales") && r.request().method() === "POST");
    const errors409 = errors.length;
    await row.getByRole("button", {name: "Kaydet"}).click();
    const conflictStatus = (await conflict).status();
    await waitValue(row.locator("input"), "810,00");
    await page.waitForTimeout(300);
    errors.push(...errors.splice(errors409).filter(e => !/status of 409/.test(e)));
    const warning = squash(await row.locator(".price-edit .price-error").textContent().catch(() => ""));
    log(conflictStatus === 409 && await row.locator("input").inputValue() === "810,00" && /başka bir oturumda değişti/.test(warning) && await salePrice() === 81000,
      tag + `#98 409 sonrası güncel ₺810,00 ile çakışma uyarısı görünür (${conflictStatus}, "${warning}")`);

    // 7. İnceleme 4873690805: ₺799,90 taşıyan periyodik stok okuması bekletilir; ₺950,00 kaydedilir; eski yanıt sonra gelir.
    // Satış fiyatları ve yeni fiziki Doğrudan satış formu ₺950,00 gösterir; sonraki güncel okuma uygulanır.
    await setPrice(79990);
    await page.reload(); // adres zaten #urunler/satis-fiyatlari; goto yalnız hash değiştirip yeniden yüklemezdi
    await row.locator("[data-market='found']").waitFor({timeout: 30_000});
    await waitValue(row.locator("input"), "799,90");
    await page.waitForLoadState("networkidle");
    const heldStock = [];
    let holdStock = true;
    await page.route("**/api/direct-sales", route => holdStock && route.request().method() === "GET" ? void heldStock.push(route) : route.continue());
    await page.clock.runFor(31_000);
    while (!heldStock.length) await page.waitForTimeout(20);
    const staleStock = await heldStock[0].fetch();
    const staleBody = await staleStock.json();
    const stalePrice = staleBody.panel.products.find(p => p.id === cardId).price;
    await row.locator("input").fill("950,00");
    await row.getByRole("button", {name: "Kaydet"}).click();
    await row.locator(".price-saved").waitFor();
    const savedMinor = await salePrice();
    const released = page.waitForEvent("requestfinished", r => r.url().endsWith("/api/direct-sales") && r.method() === "GET");
    for (const route of heldStock.splice(0)) await route.fulfill({response: staleStock, json: staleBody});
    await released;
    await page.waitForTimeout(300);
    const afterStale = await row.locator("input").inputValue();
    await page.evaluate(() => { location.hash = "dogrudan-satis"; });
    const saleLine = page.getByRole("group", {name: "Satış satırı 1"});
    await pickSaleProduct(saleLine, "EV-207");
    const saleDefault = await saleLine.getByLabel(/Birim satış/).inputValue();
    log(stalePrice === 799.9 && savedMinor === 95000 && afterStale === "950,00" && /^950(,00?)?$/.test(saleDefault),
      tag + `#98 geciken ₺799,90 stok okuması kaydedilen ₺950,00'ı geri almaz (D1 ${savedMinor}, fiyat sekmesi ${afterStale}, yeni satış ${saleDefault})`);
    // Sonraki güncel okuma (başka oturumda ₺960,00) normal uygulanır.
    holdStock = false;
    await setPrice(96000);
    const nextRead = page.waitForEvent("requestfinished", r => r.url().endsWith("/api/direct-sales") && r.method() === "GET");
    await page.clock.runFor(31_000);
    await nextRead;
    await page.evaluate(() => { location.hash = "urunler/satis-fiyatlari"; });
    log(await waitValue(row.locator("input"), "960,00") === "960,00", tag + "#98 sonraki periyodik stok okuması güncel ₺960,00'ı uygular");
    await page.unroute("**/api/direct-sales");
    const overflow98 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    log(overflow98 <= 0, tag + "#98 Satış fiyatları yatay taşma yok (" + overflow98 + ")");
    log(errors.length === 0, tag + "konsol ve sayfa hatası yok " + JSON.stringify(errors.slice(0, 3)));
    await context.close();

    // #114 PDF yükle → otomatik doldurulmuş taslak ve stok önizlemesi → tek stok onayı (sahte model yanıtı; ayrı bağlam, gerçek saat).
    {
      const ctx = await browser.newContext({viewport: {width, height: 900},
        extraHTTPHeaders: {"oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage();
      const errs = [];
      pg.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
      pg.on("pageerror", e => errs.push(String(e)));
      const f = (value, sure = true, page = 1) => ({value, sure, page});
      const invoiceRead = no => ({supplierName: f("Panel Tedarik A.Ş."), supplierTaxNo: f("1234567890"), invoiceNo: f(no), invoiceDate: f("2026-12-01"),
        currency: f("TRY"), stockNetTotal: f("1800.00", true, 2), warnings: [], lines: [
          {kind: "stock", name: "BÜYÜK KAPAKLI CAM KAVANOZ 1L", code: "8680000000100", unit: "ADET", quantity: 5, netTotal: "1500.00", vatRate: 20, sure: true, page: 1, note: ""},
          {kind: "stock", name: "Bambu tahta", code: "8690000000132", unit: "ADET", quantity: 2, netTotal: "300.00", vatRate: 20, sure: true, page: 2, note: ""},
          {kind: "service", name: "Kargo", code: "", unit: "", quantity: 1, netTotal: "90.00", vatRate: 20, sure: true, page: 2, note: ""}]});
      const purchaseState = async no => db.prepare("SELECT i.status, (SELECT COUNT(*) FROM stock_movements m WHERE m.owner=i.owner AND m.source_type='purchase' AND m.source_ref=i.id) AS moves FROM purchase_invoices i WHERE i.owner='qa-owner' AND i.invoice_no=?").bind(no).first();
      const ckUnits = async () => (await db.prepare("SELECT units FROM stock_balances WHERE owner='qa-owner' AND product_id=?").bind(ckId).first())?.units ?? 0;
      const pdfFile = no => ({name: "fatura-" + no + ".pdf", mimeType: "application/pdf", buffer: textInvoicePdf([["Fatura " + no], ["Sayfa 2"]])});

      // a) Boş taslak: okuma alanları doldurur, önizleme hazırlanır; tek "Onayla ve stoğa dahil et".
      const no = "PE-" + width;
      readerReply = invoiceRead(no);
      await pg.goto(url.href + "#satin-alma");
      const pp = pg.locator(".purchase-panel");
      await pp.first().waitFor({timeout: 30_000});
      const before = await ckUnits(), calls = readerCalls.length;
      await pp.locator(".doc-slot input[type=file]").first().setInputFiles(pdfFile(no));
      await pp.getByText("Fatura kontrolden geçti.", {exact: false}).waitFor({timeout: 30_000});
      const picked = (await pp.locator(".picked").allTextContents()).map(squash);
      log(await pp.getByRole("textbox", {name: /^Fatura no/}).inputValue() === no && await pp.locator("#purchase-supplier option:checked").textContent() === "Panel Tedarik A.Ş. · 1234567890"
        && await pp.getByRole("textbox", {name: /Faturadaki stok ürünleri matrahı/}).inputValue() === "1.800,00" && readerCalls.length === calls + 1,
        tag + "#114 PDF okununca boş taslak dolar (satıcı, fatura no, stok matrahı)");
      log(/Cam kavanoz 1 L/.test(picked[0]) && /CK-100/.test(picked[0]) && /Faturadaki ad: BÜYÜK KAPAKLI CAM KAVANOZ 1L/.test(picked[0]) && /Bambu kesme tahtası MT-132/.test(picked[1]),
        tag + "#114 eşleşen ürünün gerçek kart adı/SKU'su; faturadaki ad ayrıca " + JSON.stringify(picked));
      const draftState = await purchaseState(no);
      log(draftState.status === "draft" && draftState.moves === 0 && await ckUnits() === before && await pp.locator(".purchase-preview tbody tr").count() === 2,
        tag + "#114 önizleme hazır; taslak ve okuma stok yazmaz " + JSON.stringify(draftState));
      log(await pp.getByRole("button", {name: "Onayla ve stoğa dahil et"}).count() === 1 && await pp.getByRole("button", {name: "Kontrol et"}).count() === 0
        && await pp.locator(".btn.primary").count() === 1, tag + "#114 tek ana eylem: Onayla ve stoğa dahil et");
      await pp.getByRole("button", {name: "Onayla ve stoğa dahil et"}).click();
      await pp.getByText("Fatura stoğa dahil edildi.", {exact: false}).waitFor();
      // Yayın bulgusu: işlenmiş görünüm onaylanan önizlemeyle aynı (girişi ikinci kez önizlemez); yeniden açılınca da.
      const previewCells = async () => (await pp.locator(".purchase-preview tbody tr").first().locator("td").allTextContents()).map(squash);
      const postedCells = await previewCells();
      log(Number(postedCells[3]) === before && Number(postedCells[6]) === before + 5, tag + "#114 işlenmiş fatura: CK-100 " + before + " → " + (before + 5) + " " + JSON.stringify(postedCells.slice(3)));
      await pg.getByRole("tab", {name: "Faturalar"}).click();
      await pg.locator(".purchase-table tbody tr").filter({hasText: no}).getByRole("button").first().click();
      await pp.locator(".purchase-preview tbody tr").first().waitFor();
      log(JSON.stringify(await previewCells()) === JSON.stringify(postedCells), tag + "#114 listeden açılan işlenmiş fatura aynı stok etkisini gösterir");
      const postedState = await purchaseState(no);
      log(postedState.status === "posted" && postedState.moves === 2 && await ckUnits() === before + 5, tag + "#114 tek onayla stoğa dahil edildi: 2 hareket, +5 adet " + JSON.stringify(postedState));

      // b) Elle girilmiş fatura no korunur; okunan farklı değer işaretlenir, kullanıcı seçer.
      const manual = "MANUEL-" + width, read2 = "PE2-" + width;
      readerReply = invoiceRead(read2);
      await pg.getByRole("tab", {name: "Faturalar"}).click();
      await pg.getByRole("tab", {name: "Yeni satın alma"}).click();
      const p2 = pg.locator(".purchase-panel");
      await p2.getByRole("textbox", {name: /^Fatura no/}).fill(manual);
      await p2.locator(".doc-slot input[type=file]").first().setInputFiles(pdfFile(read2));
      const conflict = p2.locator(".read-conflicts li").filter({hasText: "Fatura no"});
      await conflict.waitFor({timeout: 30_000});
      log(await p2.getByRole("textbox", {name: /^Fatura no/}).inputValue() === manual && /PE2-/.test(squash(await conflict.textContent()))
        && await p2.locator(".purchase-flag").filter({hasText: "Fatura no kontrol gerekli"}).count() === 1, tag + "#114 elle girilen fatura no sessizce değişmez; çakışma işaretli");
      await conflict.getByRole("button", {name: "Okunanı kullan"}).click();
      log(await p2.getByRole("textbox", {name: /^Fatura no/}).inputValue() === read2, tag + "#114 kullanıcı okunan değeri seçebilir");
      // c) İnceleme 4903060975: elle 6 adet / 1.500 TL girilmiş taslak, PDF 5 adet / 1.500 TL → onay kapalı; yenilemede de kapalı;
      //    "PDF'deki değeri uygula" ile fark kalkar ve tek onayla 5 adet girer.
      const diffNo = "DIFF-" + width;
      readerReply = {...invoiceRead(diffNo), stockNetTotal: f("1500.00"), lines: [invoiceRead(diffNo).lines[0]]};
      await pg.getByRole("tab", {name: "Faturalar"}).click();
      await pg.getByRole("tab", {name: "Yeni satın alma"}).click();
      const p3 = pg.locator(".purchase-panel");
      await p3.getByRole("button", {name: "Satır ekle"}).click();
      const ln = p3.locator(".purchase-line").first();
      await ln.getByRole("textbox", {name: "Faturadaki ürün adı"}).fill("Kavanoz (elle)");
      await ln.getByRole("combobox").fill("CK-100");
      await ln.getByRole("option").first().waitFor();
      await ln.getByRole("combobox").press("ArrowDown");
      await ln.getByRole("combobox").press("Enter");
      await ln.locator(".picked").waitFor();
      await ln.getByRole("textbox", {name: "Gelen adet"}).fill("6");
      await ln.getByRole("textbox", {name: /Toplam matrah/}).fill("1.500,00");
      const beforeDiff = await ckUnits();
      await p3.locator(".doc-slot input[type=file]").first().setInputFiles(pdfFile(diffNo));
      const diffs = p3.locator(".read-diffs");
      await diffs.waitFor({timeout: 30_000});
      const diffRow = squash(await diffs.locator("tbody tr").first().textContent());
      log(/Satır 1 · Adet/.test(diffRow) && /Taslak6PDF5|6.*5/.test(diffRow.replace(/\s/g, "")) && await diffs.locator("tbody tr").count() === 1
        && await p3.getByRole("button", {name: "Onayla ve stoğa dahil et"}).count() === 0 && await ln.getByRole("textbox", {name: "Gelen adet"}).inputValue() === "6",
        tag + "#114 PDF 5 / taslak 6 adet (aynı toplam): fark satırda, elle değer korunur, onay kapalı " + diffRow);
      // Sayfa yenilenir; fatura listeden açılır, kontrol farkı yine gösterir.
      await pg.reload();
      await pg.getByRole("tab", {name: "Faturalar"}).click();
      await pg.locator(".purchase-table tbody tr").filter({hasText: diffNo}).getByRole("button").first().click();
      const p4 = pg.locator(".purchase-panel");
      await p4.getByRole("button", {name: "Kontrol et"}).click();
      await p4.locator(".read-diffs").waitFor();
      log(await p4.getByRole("button", {name: "Onayla ve stoğa dahil et"}).count() === 0, tag + "#114 sayfa yenilemede fark ve onay kilidi korunur");
      await p4.locator(".read-diffs").getByRole("button", {name: "PDF'deki değeri uygula"}).first().click();
      await p4.getByText("Fatura kontrolden geçti.", {exact: false}).waitFor({timeout: 30_000});
      log(await p4.locator(".purchase-line").first().getByRole("textbox", {name: "Gelen adet"}).inputValue() === "5" && await p4.locator(".read-diffs").count() === 0,
        tag + "#114 PDF değeri uygulandı: fark kalmadı");
      await p4.getByRole("button", {name: "Onayla ve stoğa dahil et"}).click();
      await p4.getByText("Fatura stoğa dahil edildi.", {exact: false}).waitFor();
      log(await ckUnits() === beforeDiff + 5 && (await purchaseState(diffNo)).moves === 1, tag + "#114 tek onayla PDF'deki 5 adet girdi");
      const overflow114 = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      log(overflow114 <= 0, tag + "#114 yatay taşma yok (" + overflow114 + ")");
      log(errs.length === 0, tag + "#114 konsol ve sayfa hatası yok " + JSON.stringify(errs.slice(0, 3)));
      await ctx.close();
    }
    // #118 Ürün Yapısı Bakımı: şablon önizleme/onay, ağaç, yeni alan ve seçenek, model, 18 mm / 5'li PAK adı ve aynı SKU,
    // pasifleştirme, Excel sınıflandırma onayı (kart/bakiye aynı). 1280'de tam akış; 360'ta tekrar yükleme, dokunma ve 10'lu paket.
    {
      const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: width === 360,
        extraHTTPHeaders: {"oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage();
      const errs = [];
      pg.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
      pg.on("pageerror", e => errs.push(String(e)));
      const nodes = async () => (await db.prepare("SELECT level, COUNT(*) AS n FROM product_nodes WHERE owner='qa-owner' GROUP BY level ORDER BY level").all()).results.map(r => r.level + ":" + r.n).join(",");
      const panel = pg.locator(".structure-panel");
      const confirm = panel.locator(".structure-confirm");
      const applyChange = async () => { await confirm.getByRole("button", {name: "Uygula"}).click(); await confirm.waitFor({state: "detached"}); };
      await pg.goto(url.href + "#urunler/urun-yapisi");
      await panel.getByRole("heading", {name: "Ürün Yapısı Bakımı"}).waitFor();
      log(await pg.locator(".product-tab[aria-current=page]").innerText() === "Ürün Yapısı Bakımı", tag + "#118 Ürünler ve stok → Ürün Yapısı Bakımı sekmesi");
      const loadButton = panel.getByRole("button", {name: /şablonu(nu)? (yeniden )?yükle/i});
      await loadButton.click();
      await confirm.waitFor();
      const note = squash(await confirm.innerText());
      if (width === 1280) {
        log(/10 ana grup, 55 mal grubu, 163 harici mal grubu/.test(note) && await nodes() === "", tag + "#118 şablon önizlemesi yazmaz: " + note.slice(0, 120));
        await applyChange();
        log(await nodes() === "external:163,group:55,main:10", tag + "#118 şablon onayla yüklendi: " + await nodes());
      } else {
        log(/zaten yüklü/.test(note) && await confirm.getByRole("button", {name: "Uygula"}).count() === 1, tag + "#118 tekrar yükleme: yalnız yükleme zamanı " + note.slice(0, 100));
        await applyChange();
        log(await nodes() === "external:163,group:55,main:10", tag + "#118 tekrar yükleme ağacı çoğaltmaz");
      }
      // Ağaç: arama ve seçim (dokunma 360'ta).
      await panel.getByRole("textbox", {name: "Kategori ara"}).fill("maket");
      const node = panel.locator(".structure-tree").getByRole("button", {name: /010501\s*Maket Bıçağı ve Yedek Uç/});
      if (width === 360) await node.tap(); else await node.click();
      await panel.getByRole("heading", {name: /Maket Bıçağı ve Yedek Uç/}).waitFor();
      log(squash(await panel.locator(".structure-path").innerText()) === "El Aletleri › Kesici El Aletleri › Maket Bıçağı ve Yedek Uç", tag + "#118 ağaçta seçim ve yol");
      const fieldsTable = panel.locator(".structure-section").filter({hasText: "Varyant eksenleri"});
      if (width === 1280) {
        // Şablon ekseni sayısal ölçüye çevrilir (mm, zorunlu).
        await fieldsTable.locator("tr").filter({hasText: "Bıçak genişliği / Boy"}).getByRole("button", {name: "Düzenle"}).click();
        const form = panel.getByRole("form", {name: "Alanı düzenle"});
        await form.getByLabel("Tür").selectOption("number");
        await form.getByLabel("Ölçü birimi").fill("mm");
        await form.getByLabel("Zorunlu").check();
        await form.getByRole("button", {name: "Önizle"}).click();
        await applyChange();
        // Yeni seçenek alanı ve seçenek.
        await fieldsTable.getByRole("button", {name: "Varyant ekseni ekle"}).click();
        const add = panel.getByRole("form", {name: "Alan ekle"});
        await add.getByLabel("Alan adı").fill("Gövde");
        await add.getByLabel("Tür").selectOption("option");
        await add.getByRole("button", {name: "Önizle"}).click();
        await applyChange();
        await fieldsTable.locator("tr").filter({hasText: "Gövde"}).getByRole("button", {name: /0 seçenek/}).click();
        await panel.getByRole("textbox", {name: "Gövde için yeni seçenek"}).fill("Metal");
        await panel.getByRole("button", {name: "Seçenek ekle"}).click();
        await applyChange();
        log(await panel.locator(".option-chip").filter({hasText: "Metal"}).count() === 1, tag + "#118 yeni alan (İzinli seçenek) ve seçenek eklendi");
        const models = panel.locator(".structure-section").filter({hasText: "Modeller ve SKU"});
        await models.getByRole("button", {name: "Model ekle"}).click();
        const mf2 = panel.getByRole("form", {name: "Model ekle"});
        log(await mf2.getByLabel("Model kodu").inputValue() === "0105-0001", tag + "#118 model kodu önerisi mal grubu kodundan");
        await mf2.getByLabel("Model adı").fill("Metal Gövdeli Maket Bıçağı");
        await mf2.getByRole("button", {name: "Önizle"}).click();
        await applyChange();
      }
      const skuForm = panel.getByRole("form", {name: /Metal Gövdeli Maket Bıçağı için SKU kombinasyonu/});
      await skuForm.waitFor();
      const addSku = async content => {
        await skuForm.getByLabel(/Bıçak genişliği \/ Boy \(mm\)/).fill("18");
        await skuForm.getByLabel("Satış birimi").selectOption("PAK");
        await skuForm.getByLabel("Birim içeriği (adet)").fill(String(content));
        const shown = squash(await skuForm.locator(".structure-name").innerText());
        await skuForm.getByRole("button", {name: "Önizle"}).click();
        await confirm.waitFor();
        return {shown, note: squash(await confirm.innerText())};
      };
      if (width === 1280) {
        const first = await addSku(5);
        log(first.shown === "Ürün adı: Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)" && /Açılacak kart: Metal Gövdeli Maket Bıçağı 18 mm \(5'li Paket\) · SKU 0105-0001-18-PAK5/.test(first.note),
          tag + "#118 18 mm / 5 ADT PAK standart adı ve SKU önizlemesi " + first.note.slice(0, 120));
        await applyChange();
        const card = await db.prepare("SELECT name, received_units FROM direct_products WHERE owner='qa-owner' AND sku='0105-0001-18-PAK5'").first();
        log(card?.name === "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)" && card.received_units === 0, tag + "#118 stoksuz kart açıldı " + JSON.stringify(card));
        const again = await addSku(5);
        log(/zaten var/.test(again.note) && await confirm.getByRole("button", {name: "Uygula"}).count() === 0, tag + "#118 eşdeğer kombinasyon aynı SKU'yu bulur, uygulanacak değişiklik yok");
        await confirm.getByRole("button", {name: "Vazgeç"}).click();
        // Pasifleştirme: seçenek yeni seçimde çıkmaz, listede Pasif görünür.
        await panel.locator(".option-chip").filter({hasText: "Metal"}).getByRole("button", {name: "Pasife al"}).click();
        await applyChange();
        log(await panel.locator(".option-chip").filter({hasText: "Metal"}).getByText("Pasif").count() === 1
          && await skuForm.getByLabel("Gövde").locator("option", {hasText: "Metal"}).count() === 0, tag + "#118 pasif seçenek listede kalır, yeni seçimde çıkmaz");
        // Excel sınıflandırma: mevcut kart (stoklu) tam SKU ile; kart ve bakiye aynı kalır.
        const legacy = crypto.randomUUID();
        await db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .bind("qa-owner", legacy, crypto.randomUUID(), "0105-0001-18", "Maket 18 mm", "", 12, now, 9900, 5000).run();
        const {tsImport} = await import("tsx/esm/api");
        const {writeXlsx} = await tsImport("../lib/commerce/xlsx.ts", import.meta.url);
        const xlsx = writeXlsx({sheet: "Sınıflandırma", textColumns: [0, 1, 3, 4], widths: [20, 18, 30, 12, 24, 30, 12], rows: [
          ["SKU", "Barkod", "Ürün adı", "Model kodu", "Harici mal grubu", "Varyant değerleri", "Satış birimi"],
          ["0105-0001-18", null, "Maket 18 mm", "0105-0001", "010501 Maket Bıçağı ve Yedek Uç", "Bıçak genişliği / Boy = 18", "ADT"],
          ["YOK-404", null, "Bilinmeyen", "0105-0001", "010501", "Bıçak genişliği / Boy = 9", "ADT"]]});
        await panel.getByRole("button", {name: "Excel ile sınıflandır"}).click();
        const dialog = pg.getByRole("dialog", {name: "Mevcut kartları Excel ile sınıflandır"});
        await dialog.locator("input[type=file]").setInputFiles({name: "siniflandirma.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(xlsx)});
        await dialog.locator(".structure-table").waitFor();
        const statuses = await dialog.locator(".structure-table tbody tr .status-tag").allInnerTexts();
        log(JSON.stringify(statuses) === JSON.stringify(["Hazır", "Uygulanmaz"]) && await db.prepare("SELECT COUNT(*) AS n FROM product_skus WHERE product_id=?").bind(legacy).first().then(r => r.n) === 0,
          tag + "#118 Excel önizlemesi yazmaz: " + JSON.stringify(statuses));
        const beforeCard = await db.prepare("SELECT id, sku, name, received_units, cost_minor FROM direct_products WHERE id=?").bind(legacy).first();
        await dialog.getByRole("button", {name: "1 satırı uygula"}).click();
        await dialog.getByText("1 kart sınıflandırıldı.", {exact: false}).waitFor();
        const afterCard = await db.prepare("SELECT id, sku, name, received_units, cost_minor FROM direct_products WHERE id=?").bind(legacy).first();
        log(JSON.stringify(afterCard) === JSON.stringify(beforeCard) && (await db.prepare("SELECT COUNT(*) AS n FROM product_skus WHERE product_id=?").bind(legacy).first()).n === 1,
          tag + "#118 Excel onayı yalnız sınıflandırma yazar; kart aynı " + JSON.stringify(afterCard));
        await dialog.getByRole("button", {name: "Kapat"}).click();
        // İnceleme 4919322581: Uygula kullanıcının gördüğü önizlemeye bağlı. Önizleme sonrası başka oturum aynı modele SKU ekler;
        // Uygula yazmaz, yeni önizleme (yeni SKU dahil) gösterilir; yeniden onayda yazılır.
        const apiCall = async body => (await fetch(url.href + "api/product-structure", {method: "POST", body: JSON.stringify(body), headers: {"Content-Type": "application/json",
          Origin: url.origin, "oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}})).json();
        const cardName = async sku => (await db.prepare("SELECT name FROM direct_products WHERE owner='qa-owner' AND sku=?").bind(sku).first())?.name;
        const renameModel = async name => {
          const models = panel.locator(".structure-section").filter({hasText: "Modeller ve SKU"});
          await models.locator(".structure-models > li").filter({hasText: "0105-0001"}).locator(".structure-node-head").getByRole("button", {name: "Düzenle"}).click();
          const form = panel.getByRole("form", {name: "Modeli düzenle"});
          await form.getByLabel("Model adı").fill(name);
          await form.getByRole("button", {name: "Önizle"}).click();
          await confirm.waitFor();
        };
        await renameModel("Çelik Maket Bıçağı");
        const seenRenames = await confirm.locator(".structure-list li").count();
        const st = (await (await fetch(url.href + "api/product-structure", {headers: {"oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}})).json()).structure;
        const maketModel = st.models.find(m => m.code === "0105-0001"), widthField = st.fields.find(f => f.scopeId === maketModel.nodeId && f.kind === "number");
        const other = {action: "add-sku", productId: crypto.randomUUID(), combo: {modelId: maketModel.id, values: {[widthField.id]: "30"}, unit: "ADT", content: null}, sku: null, barcode: ""};
        const otherSeen = await apiCall({...other, preview: true});
        await apiCall({...other, preview: false, token: otherSeen.effects.token});
        await confirm.getByRole("button", {name: "Uygula"}).click();
        await confirm.getByRole("alert").filter({hasText: "Önizlemeden sonra"}).waitFor();
        const changedList = squash(await confirm.locator(".structure-list").innerText());
        log(seenRenames === 1 && await confirm.locator(".structure-list li").count() === 2 && /0105-0001-30/.test(changedList)
          && await cardName("0105-0001-18-PAK5") === "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)" && await cardName("0105-0001-30") === "Metal Gövdeli Maket Bıçağı 30 mm",
          tag + "#118 önizleme değişti: Uygula yazmadı, yeni önizleme yeni SKU'yu gösterir " + changedList.slice(0, 160));
        await applyChange();
        log(await cardName("0105-0001-18-PAK5") === "Çelik Maket Bıçağı 18 mm (5'li Paket)" && await cardName("0105-0001-30") === "Çelik Maket Bıçağı 30 mm",
          tag + "#118 yeniden onayla yazıldı; kimlik ve SKU aynı");
        await renameModel("Metal Gövdeli Maket Bıçağı");
        await applyChange();
      } else {
        const ten = await addSku(10);
        log(/Açılacak kart: Metal Gövdeli Maket Bıçağı 18 mm \(10'lu Paket\)/.test(ten.note), tag + "#118 10 ADT PAK ayrı SKU " + ten.note.slice(0, 100));
        await confirm.getByRole("button", {name: "Uygula"}).tap();
        await confirm.waitFor({state: "detached"});
        // (#119 testi 1280 turunda ayrıca Siyah kaplamalı bir 5'li kart açar; burada yalnız aynı varyantın 5'li ve 10'lu kartı sayılır.)
        log((await db.prepare("SELECT COUNT(*) AS n FROM product_skus AS s JOIN direct_products AS p ON p.owner=s.owner AND p.id=s.product_id WHERE s.owner='qa-owner' AND p.sku IN ('0105-0001-18-PAK5','0105-0001-18-PAK10')").first()).n === 2, tag + "#118 5'li ve 10'lu iki ayrı kart");
      }
      const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      log(overflow <= 0, tag + "#118 yatay taşma yok (" + overflow + ")");
      // Önizleme değişti senaryosundaki tek 409 beklenen yanıttır (tarayıcı ağ hatası olarak yazar); başka hata olmamalı.
      const unexpected = errs.filter(e => !(width === 1280 && /status of 409/.test(e)));
      log(unexpected.length === 0 && errs.length - unexpected.length === (width === 1280 ? 1 : 0), tag + "#118 konsol ve sayfa hatası yok (beklenen 409 dışında) " + JSON.stringify(unexpected.slice(0, 3)));
      await ctx.close();
    }
    // #120 Shopify ilan başlığı: Ürün Yapısı SKU satırından önizleme (mağaza, Shopify ürün kimliği, SKU eşleşmesi, eski/yeni başlık),
    // onay öncesi yazmama, onay sonrası Shopify'dan geri okunan başlık. 1280: mevcut 5'li ürünün başlığı; 360 (dokunma): 10'lu taslak.
    {
      const headers = {"oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"};
      if (width === 1280) {
        const r = await fetch(url.href + "api/channels", {method: "POST", headers: {...headers, Origin: url.origin, "Content-Type": "application/json"},
          body: JSON.stringify({action: "connect", channel: "shopify", values: {account: "qa-shop.myshopify.com", key: "qa-key", secret: "qa-secret"}})});
        log(r.status === 200, tag + "#120 sahte Shopify mağazası bağlandı " + r.status);
      }
      const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: width === 360, extraHTTPHeaders: headers});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage();
      const errs = [];
      pg.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
      pg.on("pageerror", e => errs.push(String(e)));
      const press = loc => width === 360 ? loc.tap() : loc.click();
      await pg.goto(url.href + "#urunler/urun-yapisi");
      const panel = pg.locator(".structure-panel");
      await panel.getByRole("heading", {name: "Ürün Yapısı Bakımı"}).waitFor();
      await panel.getByRole("textbox", {name: "Kategori ara"}).fill("maket");
      await press(panel.locator(".structure-tree").getByRole("button", {name: /010501\s*Maket Bıçağı ve Yedek Uç/}));
      await panel.getByRole("heading", {name: /Maket Bıçağı ve Yedek Uç/}).waitFor();
      const sku = width === 1280 ? "0105-0001-18-PAK5" : "0105-0001-18-PAK10";
      const title = width === 1280 ? "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)" : "Metal Gövdeli Maket Bıçağı 18 mm (10'lu Paket)";
      const row = panel.locator(".structure-skus tbody tr").filter({hasText: sku}).first();
      await row.waitFor();
      await press(row.getByRole("button", {name: /Shopify başlığı/}));
      const dialog = pg.getByRole("dialog", {name: "Shopify ilan başlığı"});
      await dialog.getByRole("button", {name: "Önizle"}).waitFor();
      // B mağazası bağlıyken (360 turu) hedef açıkça A seçilir.
      await dialog.getByLabel("Hedef Shopify mağazası").selectOption("qa-shop.myshopify.com");
      await press(dialog.getByRole("button", {name: "Önizle"}));
      const preview = dialog.getByRole("region", {name: "Önizleme"});
      await preview.waitFor();
      const text = squash(await preview.innerText());
      const before = qaShop.mutations.length;
      if (width === 1280) {
        log(/Hedef mağaza (S )?qa-shop\.myshopify\.com/.test(text) && /Shopify ürün kimliği gid:\/\/shopify\/Product\/7001/.test(text)
          && /Kart 0105-0001-18-PAK5 = Shopify varyantı 0105-0001-18-PAK5/.test(text) && /Mevcut başlık Maket bıçağı 18mm 5 li/.test(text)
          && text.includes("Yeni başlık " + title), tag + "#120 önizleme: mağaza, ürün kimliği, SKU eşleşmesi, eski/yeni başlık " + text.slice(0, 260));
        log(qaShop.products.get("gid://shopify/Product/7001").title === "Maket bıçağı 18mm 5 li" && before === 0, tag + "#120 onay öncesi Shopify'a yazılmadı");
        await pg.screenshot({path: path.join(shots, "listing-title-" + width + ".png"), fullPage: true});
        await press(dialog.getByRole("button", {name: "Başlığı güncelle"}));
      } else {
        log(/Yeni taslak ürün oluşturulur/.test(text) && text.includes("Yeni başlık " + title) && /taslak \(DRAFT\)/.test(text),
          tag + "#120 yeni ürün önizlemesi: taslak ve standart ad " + text.slice(0, 220));
        log(qaShop.mutations.length === before, tag + "#120 onay öncesi Shopify'a yazılmadı");
        await pg.screenshot({path: path.join(shots, "listing-title-" + width + ".png"), fullPage: true});
        await press(dialog.getByRole("button", {name: "Taslak ürün oluştur"}));
      }
      const result = dialog.getByRole("list", {name: "Shopify sonucu"}).or(dialog.locator("dl[aria-label='Shopify sonucu']"));
      await result.first().waitFor();
      const done = squash(await result.first().innerText());
      const stored = [...qaShop.products.values()].filter(p => p.variants.some(v => v.sku === sku));
      log(done.includes("Shopify'daki başlık " + title) && stored.length === 1 && stored[0].title === title
        && (width === 1280 ? stored[0].status === "ACTIVE" : stored[0].status === "DRAFT" && /Taslak \(yayımlanmadı\)/.test(done)),
        tag + "#120 onay sonrası doğru başlık (Shopify'dan geri okundu) " + done.slice(0, 200));
      const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      log(overflow <= 0 && errs.length === 0, tag + "#120 taşma ve konsol hatası yok " + overflow + " " + JSON.stringify(errs.slice(0, 3)));
      // #120 inceleme 7864932475: A mağazasında bekleyen taslak görünürken B'ye geçilince A'nın bekleyen işlemi, onay kutusu ve
      // bildirimi kalkar; B'de yeni önizleme yapılır (eski işlem numarası B'ye gönderilmez).
      if (width === 1280) {
        const rb = await fetch(url.href + "api/channels", {method: "POST", headers: {...headers, Origin: url.origin, "Content-Type": "application/json"},
          body: JSON.stringify({action: "connect", channel: "shopify", values: {account: "qa-shop-b.myshopify.com", key: "qa-key", secret: "qa-secret"}})});
        log(rb.status === 200, tag + "#120 ikinci sahte Shopify mağazası (B) bağlandı " + rb.status);
        const cardId = (await db.prepare("SELECT id FROM direct_products WHERE owner='qa-owner' AND sku='0105-0001-18-PAK5'").first()).id;
        const reqA = crypto.randomUUID(), now = Date.now();
        await db.prepare("INSERT INTO listing_title_ops (owner,request_id,kind,channel,account,product_id,sku,handle,new_title,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind("qa-owner", reqA, "create", "shopify", "qa-shop.myshopify.com", cardId, "0105-0001-18-PAK5", "panel-e2e-bekleyen", title, "uncertain", now, now).run();
        const shopRequests = [];
        pg.on("request", rq => { if (rq.url().includes("/api/listing-titles") && rq.method() === "POST") shopRequests.push(rq.postDataJSON()); });
        await dialog.getByRole("button", {name: "Kapat"}).first().click();
        await press(row.getByRole("button", {name: /Shopify başlığı/}));
        const select = dialog.getByLabel("Hedef Shopify mağazası");
        await select.waitFor();
        await select.selectOption("qa-shop.myshopify.com");
        await press(dialog.getByRole("button", {name: "Önizle"}));
        const pendingBox = dialog.getByRole("region", {name: "Bekleyen taslak"});
        await pendingBox.waitFor();
        const box = pendingBox.getByRole("checkbox");
        await box.check();
        await press(pendingBox.getByRole("button", {name: "Yeniden doğrula"}));
        await dialog.locator(".notice").first().waitFor();
        await box.check();
        const notices = await dialog.locator(".notice").count(), boxText = squash(await pendingBox.innerText()), checked = await box.isChecked();
        log(/panel-e2e-bekleyen/.test(boxText) && notices > 0 && checked, tag + "#120 A mağazasında bekleyen taslak, onay kutusu ve bildirim görünüyor " + JSON.stringify({notices, checked, boxText: boxText.slice(0, 160)}));
        await select.selectOption("qa-shop-b.myshopify.com");
        log(await dialog.getByRole("region", {name: "Bekleyen taslak"}).count() === 0 && await dialog.getByRole("checkbox").count() === 0
          && await dialog.locator(".notice.warning, .notice.success").count() === 0 && await dialog.locator("p.notice.info").filter({hasText: /taslak/}).count() === 0
          && await dialog.getByRole("button", {name: "Önizle"}).isEnabled(), tag + "#120 B'ye geçince A'nın bekleyen işlemi, onay kutusu ve bildirimi sıfırlandı");
        await press(dialog.getByRole("button", {name: "Önizle"}));
        const bPreview = dialog.getByRole("region", {name: "Önizleme"});
        await bPreview.waitFor();
        const bText = squash(await bPreview.innerText());
        const last = shopRequests.at(-1);
        log(/qa-shop-b\.myshopify\.com/.test(bText) && /Yeni taslak ürün oluşturulur/.test(bText) && last?.action === "preview" && last?.account === "qa-shop-b.myshopify.com"
          && !shopRequests.some(x => x.account === "qa-shop-b.myshopify.com" && x.requestId === reqA) && qaShopB.mutations.length === 0,
          tag + "#120 B'de yeni önizleme (A'nın işlem numarası gönderilmedi, B'ye yazılmadı) " + bText.slice(0, 120));
        await pg.screenshot({path: path.join(shots, "listing-title-store-switch.png"), fullPage: true});
        await db.prepare("DELETE FROM listing_title_ops WHERE owner='qa-owner' AND request_id=?").bind(reqA).run();
      }
      await ctx.close();
    }
    // #119 Ortak ürün seçici: Fiziki envanter → Stok ekle (masaüstü klavye / mobil dokunma), yazdıkça öneri, üst seçim değişince
    // alt seçim temizlenir ve gecikmiş eski yanıt yok sayılır, boş sonuç, tam SKU ile doğrudan seçim ve otomatik doldurma;
    // 10 PAK / 1.200 TL + 20 PAK / 3.000 TL → 30 PAK, 4.200 TL, 140 TL/PAK; alış 150 TL/PAK. Satın alma satırında paket içeriği ayrı.
    {
      const touch = width === 360;
      const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: touch,
        extraHTTPHeaders: {"oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage();
      const errs = [];
      pg.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
      pg.on("pageerror", e => errs.push(String(e)));
      const sku = touch ? "0105-0001-18-PAK10" : "0105-0001-18-PAK5", content = touch ? "10 ADT" : "5 ADT";
      const card = await db.prepare("SELECT id FROM direct_products WHERE owner='qa-owner' AND sku=?").bind(sku).first();
      const bal = async () => db.prepare("SELECT units, value_minor AS value FROM stock_balances WHERE owner='qa-owner' AND product_id=?").bind(card.id).first();
      const choose = async (dialog, name, text, option, viaTouch = touch) => {
        const box = dialog.getByRole("combobox", {name, exact: true});
        if (viaTouch) { await box.tap(); if (text) await box.fill(text); }
        else { await box.click(); if (text) { await box.press("ControlOrMeta+a"); await box.press("Backspace"); await box.pressSequentially(text); } else await box.press("F4"); }
        // Yalnız bu adımın listesi (ürün arama sonuçları hariç).
        const list = dialog.getByRole("listbox", {name: name + " seçenekleri"});
        const opt = list.getByRole("option", {name: option});
        await opt.first().waitFor();
        if (viaTouch) await opt.first().tap();
        else {
          // Liste yazma sonrası yenilenir (150 ms bekleme): oturduktan sonra okunur.
          await new Promise(r => setTimeout(r, 300));
          // Vurgulanan seçenek istenen olana kadar aşağı ok.
          for (let i = 0; i < 25; i++) {
            await box.press("ArrowDown");
            const active = await list.locator("[role=option][data-active=true]").first().innerText().catch(() => "");
            if (option.test(squash(active))) break;
          }
          await box.press("Enter");
        }
        return box;
      };
      // İnceleme: isteğe bağlı "Kaplama" ekseni; aynı 18 mm / 5'li pakette değeri olan (Siyah) ve olmayan iki kart.
      const api = async (method, body) => (await fetch(url.href + "api/product-structure" + (method === "GET" ? "" : ""), {method, ...(body ? {body: JSON.stringify(body)} : {}),
        headers: {"Content-Type": "application/json", Origin: url.origin, "oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}})).json();
      const applyApi = async command => { const seen = await api("POST", {...command, preview: true}); return api("POST", {...command, preview: false, token: seen.effects.token}); };
      const st = (await api("GET")).structure;
      const maketNode = st.nodes.find(n => n.code === "010501"), maketModel = st.models.find(m => m.code === "0105-0001");
      const widthField = st.fields.find(f => f.scopeId === maketNode.id && f.kind === "number");
      if (!touch) {
        const coat = crypto.randomUUID();
        await applyApi({action: "save-field", id: coat, revision: null, scopeId: maketNode.id, label: "Kaplama", kind: "text", unit: "", required: false, showWhen: null});
        await applyApi({action: "add-sku", productId: crypto.randomUUID(), combo: {modelId: maketModel.id, values: {[widthField.id]: "18", [coat]: "Siyah"}, unit: "PAK", content: 5}, sku: null, barcode: ""});
      }
      await pg.goto(url.href + "#urunler");
      await pg.getByRole("button", {name: "Mevcut ürüne stok gir", exact: true}).click();
      const dialog = pg.getByRole("dialog", {name: "Mevcut ürüne stok gir"});
      await dialog.locator("summary", {hasText: "Kategoriden bul"}).click();
      // Boş sonuç.
      const mainBox = dialog.getByRole("combobox", {name: "Ana grup", exact: true});
      await mainBox.fill("zzzz");
      await dialog.getByText("Sonuç bulunamadı").waitFor();
      log(await dialog.getByRole("option").count() === 0, tag + "#119 eşleşme yoksa Sonuç bulunamadı");
      await mainBox.fill("");
      await choose(dialog, "Ana grup", "el al", /^01\s*El Aletleri/);
      // Gecikmiş eski yanıt: El Aletleri altındaki mal grubu isteği bekletilir, bu sırada ana grup değişir.
      const elId = (await db.prepare("SELECT id FROM product_nodes WHERE owner='qa-owner' AND code='01'").first()).id;
      let held = 0;
      await pg.route(u => u.pathname === "/api/product-structure" && u.searchParams.get("pick")?.includes('"step":"group"') && u.searchParams.get("pick")?.includes(elId),
        async route => { held++; await new Promise(r => setTimeout(r, 900)); await route.continue(); });
      const groupBox = dialog.getByRole("combobox", {name: "Mal grubu", exact: true});
      if (touch) await groupBox.tap(); else await groupBox.click();
      await new Promise(r => setTimeout(r, 300));
      await choose(dialog, "Ana grup", "bağlantı", /Bağlantı Elemanları/);
      log(await groupBox.inputValue() === "", tag + "#119 üst seçim değişince alt seçim temizlendi");
      if (touch) await groupBox.tap(); else await groupBox.click();
      await dialog.getByRole("option", {name: /Cıvata/}).first().waitFor();
      await new Promise(r => setTimeout(r, 1000));
      const groups = await dialog.getByRole("option").allInnerTexts();
      log(held >= 1 && !groups.some(t => /Kesici/.test(t)) && groups.some(t => /Cıvata/.test(t)), tag + "#119 gecikmiş eski yanıt yok sayıldı " + JSON.stringify(groups.slice(0, 3)));
      await pg.unrouteAll({behavior: "ignoreErrors"});
      await groupBox.press("Escape").catch(() => undefined);
      // Yedi adım: El Aletleri → kesi → maket → model → 18 mm → PAK → içerik.
      await choose(dialog, "Ana grup", "el al", /^01\s*El Aletleri/);
      const kesi = dialog.getByRole("combobox", {name: "Mal grubu", exact: true});
      if (touch) await kesi.tap(); else await kesi.click();
      await kesi.fill("kesi");
      await dialog.getByRole("option", {name: /Kesici El Aletleri/}).waitFor();
      const kesiOptions = await dialog.getByRole("option").allInnerTexts();
      await choose(dialog, "Mal grubu", "kesi", /Kesici El Aletleri/);
      const maketOptions = [];
      const extBox = dialog.getByRole("combobox", {name: "Harici mal grubu", exact: true});
      if (touch) await extBox.tap(); else await extBox.click();
      await extBox.fill("maket");
      await dialog.getByRole("option", {name: /Maket Bıçağı ve Yedek Uç/}).waitFor();
      maketOptions.push(...await dialog.getByRole("option").allInnerTexts());
      await choose(dialog, "Harici mal grubu", "maket", /Maket Bıçağı ve Yedek Uç/);
      log(kesiOptions.length === 1 && /Kesici El Aletleri/.test(kesiOptions[0]) && maketOptions.length === 1, tag + "#119 kesi → Kesici El Aletleri, maket → Maket Bıçağı ve Yedek Uç");
      await choose(dialog, "Model", touch ? "metal" : "", /Metal Gövdeli Maket Bıçağı/);
      await choose(dialog, "Bıçak genişliği / Boy (mm)", "18", /18 mm/);
      // İsteğe bağlı eksende değeri olmayan kart "Boş (uygulanmaz)" ile seçilir; Siyah kartı ayrı kalır.
      const coatOptions = await (async () => { const box = dialog.getByRole("combobox", {name: "Kaplama", exact: true}); await box.click(); await dialog.getByRole("option").first().waitFor();
        const t = await dialog.getByRole("option").allInnerTexts(); await box.press("Escape"); return t.map(squash); })();
      log(coatOptions.some(t => /^Siyah/.test(t)) && coatOptions.some(t => /^Boş \(uygulanmaz\)/.test(t)), tag + "#119 isteğe bağlı eksen: boş değer seçilebilir " + JSON.stringify(coatOptions));
      await choose(dialog, "Kaplama", touch ? "boş" : "", /Boş \(uygulanmaz\)/);
      await choose(dialog, "Satış birimi", touch ? "pak" : "", /PAK · Paket/);
      await choose(dialog, "Birim içeriği (adet)", touch ? "10" : "5", new RegExp("^" + content));
      await dialog.locator(".picked").filter({hasText: sku}).waitFor();
      log(true, tag + "#119 yedi adımla tek karta inildi (" + (touch ? "dokunma" : "klavye, F4 isteğe bağlı") + "): " + sku);
      await dialog.getByRole("button", {name: "Devam"}).click();
      const receipt = pg.getByRole("dialog", {name: "Stok ekle"});
      const qty = receipt.getByRole("spinbutton", {name: "Gelen miktar (PAK)"});
      await qty.fill("10");
      await receipt.getByRole("textbox", {name: /toplam alış maliyeti/}).fill("1.200,00");
      log(/Paket içeriği (5|10) ADT/.test(squash(await receipt.innerText())), tag + "#119 paket içeriği alınan miktardan ayrı gösterilir");
      await receipt.getByRole("button", {name: "Kaydet"}).click();
      await receipt.waitFor({state: "detached"});
      // Tam SKU ile doğrudan seçim (F4 gerekmez): kategori alanları otomatik dolar.
      await pg.getByRole("button", {name: "Mevcut ürüne stok gir", exact: true}).click();
      const d2 = pg.getByRole("dialog", {name: "Mevcut ürüne stok gir"});
      const search = d2.getByRole("combobox", {name: "Stok eklenecek ürünü ara"});
      await search.fill(sku);
      const first = d2.locator(".search-results li").first();
      await first.waitFor();
      const firstText = squash(await first.innerText());
      if (touch) await first.tap(); else { await search.press("ArrowDown"); await search.press("Enter"); }
      await d2.locator(".picked").filter({hasText: sku}).waitFor();
      const filled = await Promise.all(["Ana grup", "Mal grubu", "Harici mal grubu", "Model", "Bıçak genişliği / Boy (mm)", "Kaplama", "Satış birimi", "Birim içeriği (adet)"]
        .map(n => d2.getByRole("combobox", {name: n, exact: true}).inputValue()));
      log(firstText.includes(sku) && /Tam eşleşme/.test(firstText) && JSON.stringify(filled) === JSON.stringify(["El Aletleri", "Kesici El Aletleri", "Maket Bıçağı ve Yedek Uç",
        "Metal Gövdeli Maket Bıçağı", "18 mm", "Boş (uygulanmaz)", "PAK · Paket", content]), tag + "#119 tam SKU ilk sırada; seçimle alanlar doldu " + JSON.stringify(filled));
      await d2.getByRole("button", {name: "Devam"}).click();
      const r2 = pg.getByRole("dialog", {name: "Stok ekle"});
      await r2.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).fill("20");
      await r2.getByRole("textbox", {name: /toplam alış maliyeti/}).fill("3.000,00");
      const rows = await r2.locator(".stock-preview tbody tr").allInnerTexts();
      log(/alış fiyatı TL\/PAK/.test(rows[1]) && /₺150,00/.test(rows[1]) && /30\s+₺4\.200,00\s+₺140,00/.test(squash(rows[2])),
        tag + "#119 önizleme: alış 150 TL/PAK; sonrası 30 PAK, ₺4.200,00, ₺140,00 " + JSON.stringify(rows.map(squash)));
      await r2.getByRole("button", {name: "Kaydet"}).click();
      await r2.waitFor({state: "detached"});
      const after = await bal();
      log(after.units === 30 && after.value === "420000", tag + "#119 defter: 30 PAK, 4.200 TL, 140 TL/PAK " + JSON.stringify(after));
      // ── İnceleme regresyonları ──
      // İkinci kart B: 360'ta 5'li paket, 1280'de Siyah kaplamalı 5'li paket (10'lu kart 360 turunda açılır).
      const otherSku = touch ? "0105-0001-18-PAK5" : (await db.prepare("SELECT sku FROM direct_products WHERE owner='qa-owner' AND variant LIKE '%Siyah%'").first()).sku;
      const otherId = (await db.prepare("SELECT id FROM direct_products WHERE owner='qa-owner' AND sku=?").bind(otherSku).first()).id;
      const cardName = (await db.prepare("SELECT name FROM direct_products WHERE id=?").bind(card.id).first()).name;
      await pg.getByRole("button", {name: "Mevcut ürüne stok gir", exact: true}).click();
      const d3 = pg.getByRole("dialog", {name: "Mevcut ürüne stok gir"});
      const s3 = d3.getByRole("combobox", {name: "Stok eklenecek ürünü ara"});
      const searchPick = async text => { await s3.fill(text); const li = d3.locator(".search-results li").filter({hasText: text}).first(); await li.waitFor(); await li.click(); };
      // Arama sonucu gerçek birimi ve paket içeriğini gösterir.
      await s3.fill(sku);
      await d3.locator(".search-results li").first().waitFor();
      const hitText = squash(await d3.locator(".search-results li").first().innerText());
      log(new RegExp("30 PAK · " + (touch ? "10" : "5") + " ADT/PAK").test(hitText), tag + "#119 arama sonucu birim ve paket içeriği: " + hitText);
      // Eski kart → üst seçimi temizle: Devam kapanır.
      await searchPick(sku);
      await d3.locator(".picked").filter({hasText: sku}).waitFor();
      const devam = d3.getByRole("button", {name: "Devam"});
      const enabledBefore = await devam.isEnabled();
      await d3.getByRole("button", {name: "Ana grup seçimini temizle"}).click();
      log(enabledBefore && await devam.isDisabled() && await d3.locator(".picked").count() === 0, tag + "#119 üst seçim temizlenince önceki kartla devam kapalı");
      // Geciken A yanıtı → hızlı B: son seçim B kalır.
      const delayOf = id => pg.route(u => u.pathname === "/api/product-structure" && (u.searchParams.get("pick") ?? "").includes('"kind":"of"') && (u.searchParams.get("pick") ?? "").includes(id),
        async route => { await new Promise(r => setTimeout(r, 900)); await route.continue(); });
      await delayOf(card.id);
      await searchPick(sku);
      log(await devam.isDisabled(), tag + "#119 arama seçimi beklerken onay kapalı");
      await searchPick(otherSku);
      await d3.locator(".picked").filter({hasText: otherSku}).waitFor();
      await new Promise(r => setTimeout(r, 1300));
      const contentNow = await d3.getByRole("combobox", {name: "Birim içeriği (adet)", exact: true}).inputValue();
      log(await d3.locator(".picked").filter({hasText: otherSku}).count() === 1 && await d3.locator(".picked").filter({hasText: sku}).count() === 0
        && contentNow === "5 ADT" && (touch || await d3.getByRole("combobox", {name: "Kaplama", exact: true}).inputValue() === "Siyah"),
        tag + "#119 geciken A yanıtı hızlı B seçimini ezmedi (" + otherSku + ", " + contentNow + ")");
      // Bekleyen arama → kategori seçimi: kategori seçimi korunur, kart seçilmez.
      await searchPick(sku);
      await d3.getByRole("button", {name: "Ana grup seçimini temizle"}).click();
      await choose(d3, "Ana grup", "bağlantı", /Bağlantı Elemanları/, false);
      await new Promise(r => setTimeout(r, 1300));
      log(await d3.getByRole("combobox", {name: "Ana grup", exact: true}).inputValue() === "Bağlantı Elemanları" && await devam.isDisabled() && await d3.locator(".picked").count() === 0,
        tag + "#119 bekleyen arama yanıtı sonraki kategori seçimini geri almadı");
      await pg.unrouteAll({behavior: "ignoreErrors"});
      // Eksen önerisi yalnız önceki eksenlere göre: Kaplama Siyah seçiliyken genişlik yine bütün değerleri önerir; değişince Kaplama temizlenir.
      await d3.getByRole("button", {name: "Ana grup seçimini temizle"}).click();
      await choose(d3, "Ana grup", "el al", /^01\s*El Aletleri/, false);
      await choose(d3, "Mal grubu", "kesi", /Kesici El Aletleri/, false);
      await choose(d3, "Harici mal grubu", "maket", /Maket Bıçağı ve Yedek Uç/, false);
      await choose(d3, "Model", "metal", /Metal Gövdeli Maket Bıçağı/, false);
      await choose(d3, "Bıçak genişliği / Boy (mm)", "18", /18 mm/, false);
      await choose(d3, "Kaplama", "siyah", /Siyah/, false);
      const wbox = d3.getByRole("combobox", {name: "Bıçak genişliği / Boy (mm)", exact: true});
      await wbox.click(); await wbox.press("F4");
      const wlist = d3.getByRole("listbox", {name: "Bıçak genişliği / Boy (mm) seçenekleri"});
      await wlist.getByRole("option").first().waitFor();
      const widths = (await wlist.getByRole("option").allInnerTexts()).map(squash);
      await wbox.press("Escape");
      await choose(d3, "Bıçak genişliği / Boy (mm)", "30", /30 mm/, false);
      log(widths.includes("30 mm") && widths.includes("18 mm") && await d3.getByRole("combobox", {name: "Kaplama", exact: true}).inputValue() === "",
        tag + "#119 sonraki eksen seçimi önceki ekseni daraltmadı; değişince Kaplama temizlendi " + JSON.stringify(widths));
      await d3.getByRole("button", {name: "Vazgeç"}).click();
      // Kart satırından Stok ekle: birim ve paket içeriği aynı (PAK/ADT ayrımı).
      await pg.getByPlaceholder("Fiziki envanterde ara").fill(sku);

      await pg.getByRole("button", {name: cardName + " için stok ekle"}).click();
      const rowDialog = pg.getByRole("dialog", {name: "Stok ekle"});
      await rowDialog.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).waitFor();
      log(new RegExp("Paket içeriği " + (touch ? "10" : "5") + " ADT").test(squash(await rowDialog.innerText())) && await rowDialog.getByRole("spinbutton", {name: "Gelen toplam adet"}).count() === 0,
        tag + "#119 kart satırındaki Stok ekle: miktar PAK, paket içeriği ayrı");
      await rowDialog.getByRole("button", {name: "Vazgeç"}).click();
      // ── İnceleme 7734588265 regresyonları ──
      const routeDelay = (match, ms) => pg.route(u => u.pathname.startsWith("/api/") && match(u), async route => { await new Promise(r => setTimeout(r, ms)); await route.continue().catch(() => undefined); });
      const pickParam = u => u.searchParams.get("pick") ?? "";
      // (1) Bekleyen kategori çözümü + arama seçimi: A'nın geciken resolve yanıtı B beklenirken A'yı seçmez; Devam kapalı kalır.
      await pg.getByRole("button", {name: "Mevcut ürüne stok gir", exact: true}).click();
      const d4 = pg.getByRole("dialog", {name: "Mevcut ürüne stok gir"});
      await d4.locator("summary", {hasText: "Kategoriden bul"}).click();
      await choose(d4, "Ana grup", "el al", /^01\s*El Aletleri/, false);
      await choose(d4, "Mal grubu", "kesi", /Kesici El Aletleri/, false);
      await choose(d4, "Harici mal grubu", "maket", /Maket Bıçağı ve Yedek Uç/, false);
      await choose(d4, "Model", "metal", /Metal Gövdeli Maket Bıçağı/, false);
      await choose(d4, "Bıçak genişliği / Boy (mm)", "18", /18 mm/, false);
      await choose(d4, "Kaplama", "boş", /Boş \(uygulanmaz\)/, false);
      await choose(d4, "Satış birimi", "pak", /PAK/, false);
      await routeDelay(u => pickParam(u).includes('"kind":"resolve"'), 900);
      await routeDelay(u => pickParam(u).includes('"kind":"of"') && pickParam(u).includes(otherId), 1800);
      await choose(d4, "Birim içeriği (adet)", touch ? "10" : "5", new RegExp("^" + content), false);
      const s4 = d4.getByRole("combobox", {name: "Stok eklenecek ürünü ara"});
      await s4.fill(otherSku);
      const bItem = d4.locator(".search-results li").filter({hasText: otherSku}).first();
      await bItem.waitFor();
      if (touch) await bItem.tap(); else await bItem.click();
      await new Promise(r => setTimeout(r, 1200));
      const midPicked = await d4.locator(".picked").count(), midDevam = await d4.getByRole("button", {name: "Devam"}).isDisabled();
      await d4.locator(".picked").filter({hasText: otherSku}).waitFor({timeout: 10_000});
      await new Promise(r => setTimeout(r, 1200));
      log(midPicked === 0 && midDevam && await d4.locator(".picked").filter({hasText: sku}).count() === 0 && await d4.locator(".picked").filter({hasText: otherSku}).count() === 1,
        tag + "#119 bekleyen kategori çözümü A arama seçimi B beklenirken seçilmedi; sonunda B");
      await pg.unrouteAll({behavior: "ignoreErrors"});
      // (4) Sorgu değişince eski sonuçlar ve sayfalama seçilemez: B yanıtı geciktirilir, eski A sonucu klavye/dokunmayla seçilemez.
      await s4.fill(sku);
      await d4.locator(".search-results li").filter({hasText: sku}).first().waitFor();
      await routeDelay(u => u.pathname === "/api/purchases" && u.searchParams.has("search"), 1200);
      await s4.fill(otherSku);
      const staleCount = await d4.locator(".search-results li").count(), staleMore = await d4.locator(".search-results").getByRole("button", {name: "Daha fazla sonuç"}).count();
      if (touch) await d4.locator(".search-results").first().tap().catch(() => undefined); else { await s4.press("ArrowDown"); await s4.press("Enter"); }
      await new Promise(r => setTimeout(r, 300));
      const stillB = await d4.locator(".picked").filter({hasText: otherSku}).count();
      await d4.locator(".search-results li").filter({hasText: otherSku}).first().waitFor();
      log(staleCount === 0 && staleMore === 0 && stillB === 1 && await d4.locator(".picked").filter({hasText: sku}).count() === 0,
        tag + "#119 ürün ara: sorgu değişince eski sonuçlar kalktı, eski kart seçilemedi (" + (touch ? "dokunma" : "klavye") + ")");
      await pg.unrouteAll({behavior: "ignoreErrors"});
      const mainBox4 = d4.getByRole("combobox", {name: "Ana grup", exact: true});
      await d4.getByRole("button", {name: "Ana grup seçimini temizle"}).click();
      await mainBox4.click(); await mainBox4.fill("el");
      await d4.getByRole("listbox", {name: "Ana grup seçenekleri"}).getByRole("option").first().waitFor();
      await routeDelay(u => pickParam(u).includes('"step":"main"'), 1200);
      await mainBox4.fill("bağ");
      const staleOptions = await d4.getByRole("listbox", {name: "Ana grup seçenekleri"}).count();
      if (touch) await d4.locator(".combo-results").first().tap().catch(() => undefined); else { await mainBox4.press("ArrowDown"); await mainBox4.press("Enter"); }
      log(staleOptions === 0 && await mainBox4.inputValue() === "bağ" && await d4.getByRole("button", {name: "Ana grup seçimini temizle"}).count() === 0,
        tag + "#119 kategori kutusu: sorgu değişince eski öneriler seçilemedi");
      await pg.unrouteAll({behavior: "ignoreErrors"});
      await d4.getByRole("button", {name: "Vazgeç"}).click();
      // (3) Paket birimi: 503'te miktar ve Kaydet kapalı, Tekrar dene; gecikmede okunuyor; gerçek sınıflandırılmamış kart adet.
      const openRow = async (cardSku, name) => { await pg.getByPlaceholder("Fiziki envanterde ara").fill(cardSku); await pg.getByRole("button", {name: name + " için stok ekle"}).click(); return pg.getByRole("dialog", {name: "Stok ekle"}); };
      await pg.route(u => u.pathname === "/api/product-structure" && pickParam(u).includes('"kind":"of"'), route => route.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: "Geçici hata"})}));
      const rd = await openRow(sku, cardName);
      await rd.getByRole("alert").filter({hasText: "satış birimi okunamadı"}).waitFor();
      const qty503 = rd.getByRole("spinbutton", {name: /Gelen miktar \(birim bekleniyor\)/});
      log(await qty503.isDisabled() && await rd.getByRole("button", {name: "Kaydet", exact: true}).isDisabled()
        && await rd.getByRole("spinbutton", {name: "Gelen toplam adet"}).count() === 0, tag + "#119 503: miktar ve Kaydet kapalı, adet varsayılmadı");
      await pg.unrouteAll({behavior: "ignoreErrors"});
      await routeDelay(u => pickParam(u).includes('"kind":"of"'), 1200);
      await rd.getByRole("button", {name: "Tekrar dene"}).click();
      const loadingSeen = await rd.getByText("Satış birimi okunuyor").count();
      await rd.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).waitFor();
      log(loadingSeen === 1 && await rd.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).isEnabled(), tag + "#119 Tekrar dene: okunurken kapalı, sonra miktar PAK cinsinden açık");
      await rd.getByRole("button", {name: "Vazgeç"}).click();
      await pg.unrouteAll({behavior: "ignoreErrors"});
      const rc = await openRow("CK-100", "Cam kavanoz 1 L");
      await rc.getByRole("spinbutton", {name: "Gelen toplam adet"}).waitFor();
      log(await rc.getByRole("spinbutton", {name: "Gelen toplam adet"}).isEnabled() && await rc.getByRole("alert").count() === 0, tag + "#119 sınıflandırılmamış kart: başarılı yanıtla adet");
      await rc.getByRole("button", {name: "Vazgeç"}).click();
      await pg.getByPlaceholder("Fiziki envanterde ara").fill("");
      // Satın alma satırı: ortak seçici; paket içeriği ve alınan miktar ayrı; birim alış TL/PAK.
      await pg.goto(url.href + "#satin-alma");
      const pp = pg.locator(".purchase-panel").first();
      await pp.getByRole("button", {name: "Satır ekle"}).click();
      const ln = pp.locator(".purchase-line").first();
      const lineSearch = ln.getByRole("combobox", {name: /Satır 1 için ürün ara/});
      await lineSearch.fill(sku);
      await ln.locator(".search-results li").first().waitFor();
      if (touch) await ln.locator(".search-results li").first().tap(); else { await lineSearch.press("ArrowDown"); await lineSearch.press("Enter"); }
      await ln.locator(".picked").filter({hasText: sku}).waitFor();
      const qtyLine = ln.getByRole("textbox", {name: "Alınan miktar (PAK)"});
      await qtyLine.fill("20");
      await ln.getByRole("textbox", {name: "Toplam matrah (KDV hariç)"}).fill("3.000,00");
      const lineText = squash(await ln.innerText());
      log(/Paket içeriği (5|10) ADT · toplam (100|200) ADT/.test(lineText) && /Birim alış \(TL\/PAK\)\s*₺150,00/.test(lineText) && /El Aletleri › Kesici El Aletleri/.test(lineText),
        tag + "#119 satın alma satırı: alınan miktar PAK, paket içeriği ayrı, 150 TL/PAK " + lineText.slice(0, 200));
      // (2) Satın almada SKU değişirken eski önizleme ve onay kapanır; B'nin yanıtı geciktirilir; açık Vazgeç mevcut ürünü korur.
      const purchaseMoves = async () => (await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner='qa-owner' AND source_type='purchase'").first()).n;
      const movesBefore = await purchaseMoves();
      await pp.getByRole("button", {name: "Kontrol et"}).click();
      await pp.locator(".purchase-check").waitFor();
      await ln.locator(".picked").getByRole("button", {name: "Değiştir"}).click();
      const afterChange = [await pp.locator(".purchase-check").count(), await pp.getByRole("button", {name: "Onayla ve stoğa dahil et"}).count(), await pp.getByRole("button", {name: "Kontrol et"}).isDisabled()];
      await routeDelay(u => pickParam(u).includes('"kind":"of"') && pickParam(u).includes(otherId), 1500);
      const lineSearch2 = ln.getByRole("combobox", {name: /Satır 1 için ürün ara/});
      await lineSearch2.fill(otherSku);
      const bl = ln.locator(".search-results li").filter({hasText: otherSku}).first();
      await bl.waitFor();
      if (touch) await bl.tap(); else await bl.click();
      await new Promise(r => setTimeout(r, 500));
      const during = [await pp.getByRole("button", {name: "Kontrol et"}).isDisabled(), await pp.getByRole("button", {name: "Onayla ve stoğa dahil et"}).count(), await ln.locator(".picked").count()];
      await ln.locator(".picked").filter({hasText: otherSku}).waitFor();
      await pg.unrouteAll({behavior: "ignoreErrors"});
      log(JSON.stringify(afterChange) === "[0,0,true]" && JSON.stringify(during) === "[true,0,0]" && await pp.locator(".purchase-check").count() === 0,
        tag + "#119 satın alma: Değiştir'de önizleme/onay kapandı, geciken B beklenirken eski A ile kontrol/onay yok " + JSON.stringify([afterChange, during]));
      await ln.locator(".picked").getByRole("button", {name: "Değiştir"}).click();
      await ln.getByRole("button", {name: "Vazgeç, " + otherSku + " kalsın"}).click();
      log(await ln.locator(".picked").filter({hasText: otherSku}).count() === 1 && await pp.getByRole("button", {name: "Kontrol et"}).isEnabled() && await purchaseMoves() === movesBefore,
        tag + "#119 satın alma: açık Vazgeç ürünü korudu; stok hareketi yazılmadı");
      // (3, satın alma satırı) Kayıtlı taslaktan açılan satırda birim 503 ile okunamazsa miktar ve kontrol kapalı; Tekrar dene ile açılır.
      const pickNo = "PICK-" + width;
      await pp.getByRole("textbox", {name: /^Fatura no/}).fill(pickNo);
      await pp.getByRole("button", {name: "Taslağı kaydet"}).click();
      await new Promise(r => setTimeout(r, 1000));
      await pg.route(u => u.pathname === "/api/product-structure" && pickParam(u).includes('"kind":"of"'), route => route.fulfill({status: 503, contentType: "application/json", body: "{}"}));
      await pg.reload();
      await pg.getByRole("tab", {name: "Faturalar"}).click();
      await pg.locator(".purchase-table tbody tr").filter({hasText: pickNo}).first().getByRole("button").first().click();
      const ln503 = pg.locator(".purchase-panel").first().locator(".purchase-line").first();
      await ln503.getByRole("alert").filter({hasText: "Satış birimi okunamadı"}).waitFor();
      const qtyLine503 = ln503.getByRole("textbox", {name: /Alınan miktar \(birim bekleniyor\)/});
      const checkBtn = pg.locator(".purchase-panel").first().getByRole("button", {name: "Kontrol et"});
      const blocked503 = [await qtyLine503.isDisabled(), await checkBtn.isDisabled()];
      await pg.unrouteAll({behavior: "ignoreErrors"});
      await ln503.getByRole("button", {name: "Tekrar dene"}).click();
      await ln503.getByRole("textbox", {name: "Alınan miktar (PAK)"}).waitFor();
      log(JSON.stringify(blocked503) === "[true,true]" && await ln503.getByRole("textbox", {name: "Alınan miktar (PAK)"}).isEnabled() && await checkBtn.isEnabled(),
        tag + "#119 satın alma satırı: 503'te miktar ve kontrol kapalı; Tekrar dene ile PAK cinsinden açık");
      // İnceleme 7736125695 (1): B'nin yanıtı beklerken Vazgeç → B gelse de satır A (otherSku) kalır; yeniden kontrol A için.
      const pp5 = pg.locator(".purchase-panel").first();
      const lineProduct = async () => (await db.prepare("SELECT l.product_id AS p FROM purchase_lines AS l JOIN purchase_invoices AS i ON i.owner=l.owner AND i.id=l.invoice_id WHERE i.owner='qa-owner' AND i.invoice_no=? ORDER BY l.position").bind(pickNo).all()).results.map(r => r.p);
      await ln503.locator(".picked").getByRole("button", {name: "Değiştir"}).click();
      await routeDelay(u => pickParam(u).includes('"kind":"of"') && pickParam(u).includes(card.id), 1500);
      const ls5 = ln503.getByRole("combobox", {name: /Satır 1 için ürün ara/});
      await ls5.fill(sku);
      const li5 = ln503.locator(".search-results li").filter({hasText: sku}).first();
      await li5.waitFor();
      if (touch) await li5.tap(); else await li5.click();
      await ln503.getByRole("button", {name: "Vazgeç, " + otherSku + " kalsın"}).click();
      const rightAfter = await ln503.locator(".picked").filter({hasText: otherSku}).count();
      await new Promise(r => setTimeout(r, 2200));
      await pg.unrouteAll({behavior: "ignoreErrors"});
      const keptA = await ln503.locator(".picked").filter({hasText: otherSku}).count() === 1 && await ln503.locator(".picked").filter({hasText: sku}).count() === 0;
      await pp5.getByRole("button", {name: "Kontrol et"}).click();
      await pp5.locator(".purchase-check").waitFor();
      log(rightAfter === 1 && keptA && JSON.stringify(await lineProduct()) === JSON.stringify([otherId]),
        tag + "#119 Vazgeç sonrası geciken B yanıtı satırı değiştirmedi; yeniden kontrol A (" + otherSku + ") için");
      // İnceleme 7736125695 (2): iki satırlı taslakta değiştirilen satır silinince kalan satır için Kontrol et yeniden açılır.
      await pp5.getByRole("button", {name: "Satır ekle"}).click();
      const ln2 = pp5.locator(".purchase-line").nth(1);
      const ls6 = ln2.getByRole("combobox", {name: /Satır 2 için ürün ara/});
      await ls6.fill(sku);
      const li6 = ln2.locator(".search-results li").filter({hasText: sku}).first();
      await li6.waitFor();
      if (touch) await li6.tap(); else await li6.click();
      await ln2.locator(".picked").filter({hasText: sku}).waitFor();
      await ln503.locator(".picked").getByRole("button", {name: "Değiştir"}).click();
      const lockedWhileChanging = await pp5.getByRole("button", {name: "Kontrol et"}).isDisabled();
      await ln503.getByRole("button", {name: /^Satırı kaldır/}).click();
      await new Promise(r => setTimeout(r, 300));
      const reopened = await pp5.getByRole("button", {name: "Kontrol et"}).isEnabled();
      await pp5.getByRole("button", {name: "Kontrol et"}).click();
      await pp5.locator(".purchase-check").waitFor();
      log(lockedWhileChanging && reopened && await pp5.locator(".purchase-line").count() === 1 && JSON.stringify(await lineProduct()) === JSON.stringify([card.id]),
        tag + "#119 değiştirilen satır silinince kalan satır için Kontrol et yeniden açıldı");
      const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      log(overflow <= 0, tag + "#119 yatay taşma yok (" + overflow + ")");
      // 503 senaryosundaki ağ hatası beklenen yanıttır (tarayıcı ağ hatası olarak yazar); başka hata olmamalı.
      const unexpected119 = errs.filter(e => !/status of 503/.test(e));
      log(unexpected119.length === 0 && errs.length - unexpected119.length >= 1, tag + "#119 konsol ve sayfa hatası yok (beklenen 503 dışında) " + JSON.stringify(unexpected119.slice(0, 3)));
      await ctx.close();
    }
    // #123 SKU kaydından sonra fiziki envanter aynı oturumda yenilenir: Ürün Yapısı'nda arayüzden yeni 5'li PAK kartı → sayfa
    // yenilenmeden envanter satırı ve Stok ekle (30 PAK / 4.200 TL / 140 TL/PAK, son alış 150 TL/PAK). Önizleme iptali ve başarısız
    // uygulama envanteri okumaz; gecikmede durum görünür; 503'te yeniden okuma yalnız listeyi yeniler (ikinci kart/hareket yok).
    {
      const touch = width === 360;
      const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: touch,
        extraHTTPHeaders: {"oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage();
      const errs = [];
      pg.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
      pg.on("pageerror", e => errs.push(String(e)));
      const directReads = [];
      pg.on("request", r => { const u = new URL(r.url()); if (r.method() === "GET" && u.pathname === "/api/direct-sales" && !u.search) directReads.push(u.href); });
      const W = touch ? ["45", "46", "47", "48"] : ["40", "41", "42", "43"];
      const skuOf = w => "0105-0001-" + w + "-PAK5";
      const cards = async w => (await db.prepare("SELECT COUNT(*) AS n FROM direct_products WHERE owner='qa-owner' AND sku=?").bind(skuOf(w)).first()).n;
      const cardId = async w => (await db.prepare("SELECT id FROM direct_products WHERE owner='qa-owner' AND sku=?").bind(skuOf(w)).first())?.id;
      // Stok girişleri (açılış hareketi hariç; stoksuz kartın 0 adetlik açılışı ensureBalances ile yazılır).
      const moves = async id => (await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner='qa-owner' AND product_id=? AND kind='receipt'").bind(id).first()).n;
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const tap = async loc => { if (touch) await loc.tap(); else await loc.click(); };
      await pg.goto(url.href + "#urunler/urun-yapisi");
      const sp = pg.locator(".structure-panel");
      const confirm = sp.locator(".structure-confirm");
      await sp.getByRole("textbox", {name: "Kategori ara"}).fill("maket");
      await tap(sp.locator(".structure-tree").getByRole("button", {name: /010501/}));
      const form = sp.getByRole("form", {name: /Metal Gövdeli Maket Bıçağı için SKU kombinasyonu/});
      const previewSku = async w => {
        await form.getByLabel(/Bıçak genişliği \/ Boy \(mm\)/).fill(w);
        await form.getByLabel("Satış birimi").selectOption("PAK");
        await form.getByLabel("Birim içeriği (adet)").fill("5");
        await tap(form.getByRole("button", {name: "Önizle"}));
        await confirm.waitFor();
      };
      const toTab = async name => { await tap(pg.locator(".product-tab", {hasText: name})); };
      // Önizleme iptali: envanter okunmaz, kart açılmaz.
      let reads = directReads.length;
      await previewSku(W[0]);
      await tap(confirm.getByRole("button", {name: "Vazgeç"}));
      await wait(500);
      const cancelOk = directReads.length === reads && await cards(W[0]) === 0;
      // Başarısız uygulama (503): envanter okunmaz, kart açılmaz.
      await pg.route(u => u.pathname === "/api/product-structure", async route => {
        const body = route.request().postData() ?? "";
        if (route.request().method() === "POST" && body.includes('"preview":false')) await route.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: "Geçici hata"})});
        else await route.continue();
      });
      await previewSku(W[0]);
      reads = directReads.length;
      await tap(confirm.getByRole("button", {name: "Uygula"}));
      await sp.getByRole("alert").filter({hasText: "Geçici hata"}).waitFor();
      await wait(500);
      log(cancelOk && directReads.length === reads && await cards(W[0]) === 0 && await sp.locator(".structure-sync").count() === 0,
        tag + "#123 önizleme iptali ve başarısız uygulama envanteri okumadı, kart açılmadı");
      await pg.unrouteAll({behavior: "ignoreErrors"});
      // Başarılı uygulama → envanter aynı oturumda güncellenir.
      await previewSku(W[0]);
      reads = directReads.length;
      await tap(confirm.getByRole("button", {name: "Uygula"}));
      await sp.locator(".structure-sync").filter({hasText: "Fiziki envanter güncellendi"}).waitFor();
      const okReads = directReads.length - reads;
      await toTab("Envanter");
      await pg.getByPlaceholder("Fiziki envanterde ara").fill(skuOf(W[0]));
      const row = pg.locator(".direct-stock-list li").filter({hasText: skuOf(W[0])});
      await row.waitFor();
      log(okReads === 1 && await row.count() === 1 && await cards(W[0]) === 1, tag + "#123 yeni 5'li PAK kart sayfa yenilenmeden envanter satırında (" + skuOf(W[0]) + ")");
      const stockAdd = async (w, qty, cost, check) => {
        await tap(pg.getByRole("button", {name: "Mevcut ürüne stok gir", exact: true}));
        const d = pg.getByRole("dialog", {name: "Mevcut ürüne stok gir"});
        const s = d.getByRole("combobox", {name: "Stok eklenecek ürünü ara"});
        await s.fill(skuOf(w));
        const li = d.locator(".search-results li").filter({hasText: skuOf(w)}).first();
        await li.waitFor();
        await tap(li);
        await d.locator(".picked").filter({hasText: skuOf(w)}).waitFor();
        const devam = d.getByRole("button", {name: "Devam"});
        if (!await devam.isEnabled()) return {devam: false};
        await tap(devam);
        const r = pg.getByRole("dialog", {name: "Stok ekle"});
        const q = r.getByRole("spinbutton", {name: "Gelen miktar (PAK)"});
        await q.waitFor();
        const text = squash(await r.innerText());
        await q.fill(qty);
        await r.getByRole("textbox", {name: /toplam alış maliyeti/}).fill(cost);
        const rows = (await r.locator(".stock-preview tbody tr").allInnerTexts()).map(squash);
        if (check) { await tap(r.getByRole("button", {name: "Vazgeç"})); return {devam: true, text, rows}; }
        await tap(r.getByRole("button", {name: "Kaydet"}));
        await r.waitFor({state: "detached"});
        return {devam: true, text, rows};
      };
      const first = await stockAdd(W[0], "10", "1.200,00");
      const second = await stockAdd(W[0], "20", "3.000,00");
      const id0 = await cardId(W[0]);
      const bal = await db.prepare("SELECT units, value_minor AS value FROM stock_balances WHERE owner='qa-owner' AND product_id=?").bind(id0).first();
      log(first.devam && /Paket içeriği 5 ADT/.test(first.text) && /alış fiyatı TL\/PAK\) 20 ₺3\.000,00 ₺150,00/.test(second.rows[1]) && /30 ₺4\.200,00 ₺140,00/.test(second.rows[2])
        && bal.units === 30 && bal.value === "420000" && await cards(W[0]) === 1 && await moves(id0) === 2,
        tag + "#123 aynı oturumda Stok ekle: Devam açık, PAK ve 5 ADT ayrı; 30 PAK / 4.200 / 140, son alış 150; tek kart, iki hareket " + JSON.stringify(second.rows));
      // Gecikme: ilk envanter okuması 1500 ms; durum görünür, sonra kart seçilebilir.
      await toTab("Ürün Yapısı Bakımı");
      await sp.getByRole("textbox", {name: "Kategori ara"}).fill("maket");
      await tap(sp.locator(".structure-tree").getByRole("button", {name: /010501/}));
      await pg.route(u => u.pathname === "/api/direct-sales" && !u.search, async route => { await wait(1500); await route.continue().catch(() => undefined); });
      await previewSku(W[1]);
      await tap(confirm.getByRole("button", {name: "Uygula"}));
      await sp.locator(".structure-sync").filter({hasText: "güncelleniyor"}).waitFor();
      await sp.locator(".structure-sync").filter({hasText: "güncellendi"}).waitFor();
      await pg.unrouteAll({behavior: "ignoreErrors"});
      // 503 → Ürün Yapısı'nda "Envanteri yeniden oku" yalnız listeyi yeniler.
      await pg.route(u => u.pathname === "/api/direct-sales" && !u.search, route => route.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: "Geçici hata"})}));
      await previewSku(W[2]);
      await tap(confirm.getByRole("button", {name: "Uygula"}));
      const syncAlert = sp.locator(".structure-sync").filter({hasText: "fiziki envanter yenilenemedi"});
      await syncAlert.waitFor();
      const structurePosts = [];
      pg.on("request", r => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/product-structure") structurePosts.push(1); });
      await tap(syncAlert.getByRole("button", {name: "Envanteri yeniden oku"}));
      await wait(500);
      const stillError = await sp.locator(".structure-sync").filter({hasText: "yenilenemedi"}).count();
      await pg.unrouteAll({behavior: "ignoreErrors"});
      await tap(sp.locator(".structure-sync").getByRole("button", {name: "Envanteri yeniden oku"}));
      await sp.locator(".structure-sync").filter({hasText: "güncellendi"}).waitFor();
      log(stillError === 1 && structurePosts.length === 0 && await cards(W[2]) === 1, tag + "#123 503: kayıt korunur, Envanteri yeniden oku yalnız listeyi yeniledi (kart tek, ürün yapısı yazılmadı)");
      // 503 → Stok ekle seçicisinde kart listede yok; "Envanteri yeniden oku" sonrası Devam açılır.
      await pg.route(u => u.pathname === "/api/direct-sales" && !u.search, route => route.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: "Geçici hata"})}));
      await previewSku(W[3]);
      await tap(confirm.getByRole("button", {name: "Uygula"}));
      await sp.locator(".structure-sync").filter({hasText: "yenilenemedi"}).waitFor();
      await toTab("Envanter");
      await tap(pg.getByRole("button", {name: "Mevcut ürüne stok gir", exact: true}));
      const d3 = pg.getByRole("dialog", {name: "Mevcut ürüne stok gir"});
      await d3.getByRole("combobox", {name: "Stok eklenecek ürünü ara"}).fill(skuOf(W[3]));
      const li3 = d3.locator(".search-results li").filter({hasText: skuOf(W[3])}).first();
      await li3.waitFor();
      await tap(li3);
      await d3.locator(".picked").filter({hasText: "henüz yok"}).waitFor();
      const devam3 = d3.getByRole("button", {name: "Devam"});
      const closedBefore = await devam3.isDisabled();
      await tap(d3.getByRole("button", {name: "Envanteri yeniden oku"}));
      await d3.getByRole("alert").filter({hasText: "Envanter okunamadı"}).waitFor();
      const closedOnError = await devam3.isDisabled();
      await pg.unrouteAll({behavior: "ignoreErrors"});
      await tap(d3.getByRole("button", {name: "Envanteri yeniden oku"}));
      await d3.locator(".picked").filter({hasText: "Güncel stok"}).waitFor();
      const id3 = await cardId(W[3]);
      log(closedBefore && closedOnError && await devam3.isEnabled() && await cards(W[3]) === 1 && await moves(id3) === 0,
        tag + "#123 Stok ekle: kart listede yokken Devam kapalı; yeniden okuma sonrası açık; kart tek, hareket yok");
      // Gecikmede açılan W[1] kartı da seçilebilir.
      await tap(d3.getByRole("button", {name: "Vazgeç"}));
      const delayed = await stockAdd(W[1], "1", "100,00", true);
      log(delayed.devam && await cards(W[1]) === 1, tag + "#123 gecikmeli okumadan sonra kart Stok ekle'de seçilebilir");
      const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      log(overflow <= 0, tag + "#123 yatay taşma yok (" + overflow + ")");
      const unexpected = errs.filter(e => !/status of 503/.test(e));
      log(unexpected.length === 0, tag + "#123 konsol ve sayfa hatası yok (beklenen 503 dışında) " + JSON.stringify(unexpected.slice(0, 3)));
      await ctx.close();
    }
  }
  // #125 diğer genişlik turlarından sonra: açtığı kartlar önceki bölümlerin (ör. #98 satış fiyatı sayfası) sırasını değiştirmez.
  // İnceleme 7745266691: bağlı ve eşleşmemiş ilan. 4125 mağazasında #123'ün 5'li PAK kartına (1280: 40) bağlı ilan ve SKU metninde
  // PAK5 geçen ama fiziki karta bağlanmamış, ham bildirimi 150 olan ilan.
  await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)")
    .bind("qa-owner", "trendyol", "4125", "opaque-fixture", JSON.stringify({orders: [], partial: false, products: [
      {id: "l-125-a", channel: "trendyol", name: "QA125 maket 40 mm", sku: "0105-0001-40-PAK5", quantity: 30, price: 120, currency: "TRY"},
      {id: "l-125-b", channel: "trendyol", name: "QA125 eşleşmeyen paket", sku: "QA-125-PAK5-ESLESMEZ", quantity: 150, price: 90, currency: "TRY"}]}),
      Date.now(), crypto.randomUUID()).run();
  for (const width of [1280, 360]) {
    const tag = `[${width}] `;
    // #125 Fiziki envanter: "Yeni ürün kartı aç" (Basit ürün / Kategorili-paketli ürün) ve "Mevcut ürüne stok gir" ayrı; paketli kart
    // satış biriminde (30 PAK) ve paket içeriği ayrı (5 ADT/PAK); 150 ADT miktara yazılmaz; sınıflandırılmamış kart adet.
    {
      const touch = width === 360;
      const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: touch,
        extraHTTPHeaders: {"oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage();
      const errs = [];
      pg.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
      pg.on("pageerror", e => errs.push(String(e)));
      const tap = async loc => { if (touch) await loc.tap(); else await loc.click(); };
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const all = async () => (await db.prepare("SELECT COUNT(*) AS n FROM direct_products WHERE owner='qa-owner'").first()).n;
      const bySku = async sku => (await db.prepare("SELECT id FROM direct_products WHERE owner='qa-owner' AND sku=?").bind(sku).first())?.id;
      const receipts = async id => (await db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE owner='qa-owner' AND product_id=? AND kind='receipt'").bind(id).first()).n;
      const pak = "0105-0001-" + (touch ? "45" : "40") + "-PAK5", fresh = touch ? "49" : "44", freshSku = "0105-0001-" + fresh + "-PAK5";
      const simple = "QA-125-" + width, barcode = "86901250" + (touch ? "0360" : "1280");
      await pg.goto(url.href + "#urunler");
      const heading = pg.locator(".direct-stock-heading");
      const newCard = heading.getByRole("button", {name: "Yeni ürün kartı aç"}), stockIn = heading.getByRole("button", {name: "Mevcut ürüne stok gir"});
      await newCard.waitFor();
      const boxes = [await newCard.boundingBox(), await stockIn.boundingBox()];
      log(await heading.getByRole("button", {name: /^(Ürün ekle|Stok ekle)$/}).count() === 0 && boxes.every(b => b && b.height >= 32)
        && await stockIn.evaluate(e => e.classList.contains("primary")) && !await newCard.evaluate(e => e.classList.contains("primary")),
        tag + "#125 başlıkta iki ayrı işlem: Yeni ürün kartı aç ve Mevcut ürüne stok gir");
      // Vazgeç: kayıt yok, envantere dönülür.
      const before = await all();
      await tap(newCard);
      const choice = pg.getByRole("dialog", {name: "Yeni ürün kartı aç"});
      await choice.waitFor();
      const options = [await choice.getByRole("button", {name: /Basit ürün/}).count(), await choice.getByRole("link", {name: /Kategorili \/ paketli ürün/}).count()];
      await pg.screenshot({path: path.join(shots, "panel-" + width + "-yeni-kart.png")});
      await tap(choice.getByRole("button", {name: "Vazgeç"}));
      await choice.waitFor({state: "detached"});
      log(options.join() === "1,1" && await all() === before && /#urunler$/.test(pg.url()), tag + "#125 yeni kart seçimi: iki seçenek; Vazgeç kayıt açmadı, envanterde kaldı");
      // Basit ürün: pozitif miktar maliyetsiz reddedilir; Vazgeç kayıt açmaz; 0 miktarla tek kart, stok hareketi yok.
      await tap(newCard);
      await tap(choice.getByRole("button", {name: /Basit ürün/}));
      const form = pg.getByRole("dialog", {name: "Yeni ürün kartı: basit ürün"});
      await form.getByRole("textbox", {name: "Ürün adı"}).fill("QA basit kart " + width);
      await form.getByRole("textbox", {name: "Ürün kodu (SKU)"}).fill(simple);
      await form.getByRole("textbox", {name: "Barkod"}).fill(barcode);
      await form.getByRole("textbox", {name: "Birim satış fiyatı (TRY)"}).fill("100");
      await form.getByRole("spinbutton", {name: /Başlangıçtaki fiziki adet/}).fill("5");
      await tap(form.getByRole("button", {name: "Kaydet"}));
      await form.getByRole("alert").filter({hasText: "toplam alış maliyetini"}).waitFor();
      const costRule = await all() === before;
      await tap(form.getByRole("button", {name: "Vazgeç"}));
      await form.waitFor({state: "detached"});
      const cancelled = await all() === before;
      await tap(newCard);
      await tap(choice.getByRole("button", {name: /Basit ürün/}));
      await form.getByRole("textbox", {name: "Ürün adı"}).fill("QA basit kart " + width);
      await form.getByRole("textbox", {name: "Ürün kodu (SKU)"}).fill(simple);
      await form.getByRole("textbox", {name: "Barkod"}).fill(barcode);
      await form.getByRole("textbox", {name: "Birim satış fiyatı (TRY)"}).fill("100");
      // İnceleme 7745266691: isteğe bağlı başlangıç miktarı gerçekten temizlenir; boş alan 0 sayılır ve tarayıcı kaydı engellemez.
      const qty = form.getByRole("spinbutton", {name: /Başlangıçtaki fiziki adet/});
      await qty.fill("");
      const emptyOk = await qty.inputValue() === "" && !await qty.evaluate(e => e.validity.valueMissing);
      await tap(form.getByRole("button", {name: "Kaydet"}));
      await form.waitFor({state: "detached"});
      const simpleId = await bySku(simple);
      const simpleUnits = (await db.prepare("SELECT received_units AS n FROM direct_products WHERE id=?").bind(simpleId ?? "").first())?.n;
      log(costRule && cancelled && emptyOk && await all() === before + 1 && simpleId && simpleUnits === 0 && await receipts(simpleId) === 0,
        tag + "#125 Basit ürün: miktar varsa maliyet istenir, Vazgeç kayıt açmaz, boş başlangıç miktarı 0 ile tek kart");
      // Fiziki sayımda miktar zorunlu kalır: boş alanla Kaydet sayım yazmaz.
      await pg.getByPlaceholder("Fiziki envanterde ara").fill(simple);
      const srowCard = pg.locator(".direct-stock-list li").filter({hasText: simple});
      await tap(srowCard.locator("summary"));
      await tap(srowCard.getByRole("button", {name: /için fiziki sayımı kaydet$/}));
      const count = pg.getByRole("dialog", {name: "Fiziki sayımı kaydet"});
      const countQty = count.getByRole("spinbutton", {name: "Sayılan fiziki adet"});
      await countQty.fill("");
      const countedBefore = (await db.prepare("SELECT counted_at AS c, revision AS r FROM direct_products WHERE id=?").bind(simpleId).first());
      await tap(count.getByRole("button", {name: "Kaydet"}));
      await wait(300);
      const countedAfter = (await db.prepare("SELECT counted_at AS c, revision AS r FROM direct_products WHERE id=?").bind(simpleId).first());
      const blocked = await count.isVisible() && await countQty.evaluate(e => e.validity.valueMissing) && JSON.stringify(countedBefore) === JSON.stringify(countedAfter);
      await tap(count.getByRole("button", {name: "Vazgeç"}));
      await pg.getByPlaceholder("Fiziki envanterde ara").fill("");
      log(blocked, tag + "#125 fiziki sayımda miktar zorunlu: boş alanla sayım yazılmadı");
      // Basit kart barkodla "Mevcut ürüne stok gir"de bulunur ve adet sorulur (sınıflandırılmamış kart).
      await tap(stockIn);
      const pick = pg.getByRole("dialog", {name: "Mevcut ürüne stok gir"});
      await pick.getByRole("combobox", {name: "Stok eklenecek ürünü ara"}).fill(barcode);
      const hitB = pick.locator(".search-results li").filter({hasText: simple}).first();
      await hitB.waitFor();
      await tap(hitB);
      await pick.locator(".picked").filter({hasText: "Güncel stok 0 adet"}).waitFor();
      const note = await pick.getByText("Burada yeni kart açılmaz").count();
      await tap(pick.locator("summary", {hasText: "Kategoriden bul"}));
      const stepsNote = await pick.getByText("yalnız kayıtlı kartları süzer").isVisible();
      await pg.screenshot({path: path.join(shots, "panel-" + width + "-stok-gir.png")});
      await tap(pick.getByRole("button", {name: "Devam"}));
      const rec = pg.getByRole("dialog", {name: "Stok ekle"});
      await rec.getByRole("spinbutton", {name: "Gelen toplam adet"}).waitFor();
      const adetHeader = await rec.locator(".stock-preview thead").innerText();
      await tap(rec.getByRole("button", {name: "Vazgeç"}));
      log(note === 1 && stepsNote && /Adet/.test(adetHeader) && await all() === before + 1 && await receipts(simpleId) === 0,
        tag + "#125 Mevcut ürüne stok gir: barkodla kayıtlı kart, adet; kategoriden bulun yalnız kayıtlı kartlar olduğu yazılı; yeni kart yok");
      // Paketli kart (#123'te 10 + 20 PAK girildi): kartta 30 PAK ve 5 ADT/PAK ayrı; 150 ADT yazılmaz.
      await pg.getByPlaceholder("Fiziki envanterde ara").fill(pak);
      const row = pg.locator(".direct-stock-list li").filter({hasText: pak});
      await row.waitFor();
      const rowText = squash(await row.innerText());
      log(/30 PAK/.test(rowText) && /5 ADT\/PAK/.test(rowText) && /Fiziki miktar 30 PAK/.test(rowText) && !/150/.test(rowText) && !/30 adet/.test(rowText)
        && /Ortalama alış maliyeti \(TL\/PAK\) ₺140,00/.test(rowText), tag + "#125 kart: 30 PAK, paket içeriği 5 ADT/PAK ayrı, ortalama ₺140,00/PAK " + rowText.slice(0, 200));
      // Kart satırındaki stok girişi seçiciyi atlar; birim PAK, önizleme başlığı PAK; kayıt yok.
      const cards0 = await all();
      await tap(row.getByRole("button", {name: /için stok ekle$/}));
      const rowRec = pg.getByRole("dialog", {name: "Stok ekle"});
      await rowRec.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).waitFor();
      const head = squash(await rowRec.locator(".stock-preview thead").innerText());
      const current = squash(await rowRec.locator(".stock-preview tbody tr").first().innerText());
      log(await pg.getByRole("dialog", {name: "Mevcut ürüne stok gir"}).count() === 0 && /Miktar \(PAK\)/.test(head) && /Güncel kalan 30 ₺4\.200,00 ₺140,00/.test(current),
        tag + "#125 kart satırından stok girişi seçicisiz, PAK cinsinden önizleme " + head + " | " + current);
      await tap(rowRec.getByRole("button", {name: "Vazgeç"}));
      log(await all() === cards0 && await receipts(await bySku(pak)) === 2, tag + "#125 satırdan ve üst düğmeden stok girişi yeni SKU açmadı; #123'ün iki alım hareketi korunur");
      await pg.getByPlaceholder("Fiziki envanterde ara").fill("");
      // Birleşik envanter: aynı fiziki SKU 30 PAK, 5 ADT/PAK; basit kart adet.
      const combined = pg.getByPlaceholder("Ürün adı, SKU veya barkod ara");
      await combined.fill(pak);
      const crow = pg.locator(".inventory-table tbody tr").filter({hasText: pak});
      await crow.waitFor();
      const crowText = squash(await crow.locator("td[data-physical]").first().innerText());
      await combined.fill(simple);
      const srow = pg.locator(".inventory-table tbody tr").filter({hasText: simple});
      await srow.waitFor();
      const srowText = squash(await srow.locator("td[data-physical]").first().innerText());
      log(/^30 PAK/.test(crowText) && /5 ADT\/PAK/.test(crowText) && !/150/.test(crowText) && !/PAK/.test(srowText),
        tag + "#125 birleşik envanter: " + crowText + " | basit kart: " + srowText);
      // İnceleme 7745266691: bağlı ilan kartın biriminde (30 PAK), eşleşmemiş ilan SKU metninden PAK almaz (150); dip toplam
      // birimleri ayrı; Tüm envanter → tek mağaza geçişinde bağlı ilan yine PAK, detay da aynı kural.
      const col = async (rowSku, store) => {
        const tr = pg.locator(".inventory-table tbody tr").filter({hasText: rowSku});
        await tr.waitFor();
        const idx = await pg.locator(".inventory-table thead th").evaluateAll((ths, label) => ths.findIndex(th => th.textContent.includes(label)), store);
        return squash(await tr.locator("th, td").nth(idx).innerText());
      };
      await combined.fill("QA125");
      const linkedCell = await col("0105-0001-40-PAK5", "4125"), unlinkedCell = await col("QA-125-PAK5-ESLESMEZ", "4125");
      const idxF = await pg.locator(".inventory-table thead th").evaluateAll(ths => ths.findIndex(th => th.textContent.includes("4125")));
      const footAll = squash(await pg.locator(".inventory-table tfoot tr th, .inventory-table tfoot tr td").nth(idxF).innerText());
      await combined.fill("");
      await tap(pg.getByRole("group", {name: "Envanter görünümü"}).getByRole("button", {name: /4125/}));
      await combined.fill("QA125");
      const one = pg.locator(".inventory-table tbody tr").filter({hasText: "0105-0001-40-PAK5"});
      await one.waitFor();
      const oneCell = squash(await one.locator("td").first().innerText());
      const oneUnlinked = squash(await pg.locator(".inventory-table tbody tr").filter({hasText: "QA-125-PAK5-ESLESMEZ"}).locator("td").first().innerText());
      const footOne = squash(await pg.locator(".inventory-table tfoot td").first().innerText());
      await tap(one.getByRole("button").first());
      const det = pg.locator("dialog.inventory-dialog");
      await det.waitFor();
      const detStock = squash(await det.locator(".inventory-detail-values").first().innerText());
      await tap(det.getByRole("button", {name: /Kapat/}).first());
      await combined.fill("");
      await tap(pg.getByRole("group", {name: "Envanter görünümü"}).getByRole("button", {name: /Tüm/}).first());
      log(/^30 PAK$/.test(linkedCell) && /^150$/.test(unlinkedCell) && footAll === "150 adet · 30 PAK" && /^30 PAK/.test(oneCell) && !/PAK/.test(oneUnlinked)
        && /^30 PAK/.test(footOne) && /Stok 30 PAK/.test(detStock),
        tag + "#125 bağlı ilan PAK, eşleşmeyen ilan SKU'dan PAK almaz; tek mağazada ve detayda aynı " + JSON.stringify([linkedCell, unlinkedCell, footAll, oneCell, oneUnlinked, footOne, detStock.slice(0, 40)]));
      // Kategorili / paketli ürün → Ürün Yapısı Bakımı; 5'li PAK kaydı aynı oturumda envanterde ve stok girişinde.
      const cardsBefore = await all();
      await tap(newCard);
      await tap(choice.getByRole("link", {name: /Kategorili \/ paketli ürün/}));
      const sp = pg.locator(".structure-panel");
      await sp.waitFor();
      const onStructure = /#urunler\/urun-yapisi$/.test(pg.url()) && await choice.count() === 0 && await all() === cardsBefore;
      await sp.getByRole("textbox", {name: "Kategori ara"}).fill("maket");
      await tap(sp.locator(".structure-tree").getByRole("button", {name: /010501/}));
      const sform = sp.getByRole("form", {name: /Metal Gövdeli Maket Bıçağı için SKU kombinasyonu/});
      await sform.getByLabel(/Bıçak genişliği \/ Boy \(mm\)/).fill(fresh);
      await sform.getByLabel("Satış birimi").selectOption("PAK");
      await sform.getByLabel("Birim içeriği (adet)").fill("5");
      await tap(sform.getByRole("button", {name: "Önizle"}));
      await tap(sp.locator(".structure-confirm").getByRole("button", {name: "Uygula"}));
      const synced = sp.locator(".structure-sync").filter({hasText: "Fiziki envanter güncellendi"});
      await synced.waitFor();
      await tap(synced.getByRole("link", {name: "Fiziki envantere dön"}));
      await pg.getByPlaceholder("Fiziki envanterde ara").fill(freshSku);
      const frow = pg.locator(".direct-stock-list li").filter({hasText: freshSku});
      await frow.waitFor();
      const frowText = squash(await frow.innerText());
      await pg.getByPlaceholder("Fiziki envanterde ara").fill("");
      await tap(stockIn);
      await pick.getByRole("combobox", {name: "Stok eklenecek ürünü ara"}).fill(freshSku);
      const hitF = pick.locator(".search-results li").filter({hasText: freshSku}).first();
      await hitF.waitFor();
      await tap(hitF);
      await pick.locator(".picked").filter({hasText: "Güncel stok 0 PAK"}).waitFor();
      await tap(pick.getByRole("button", {name: "Devam"}));
      await rec.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).waitFor();
      await tap(rec.getByRole("button", {name: "Vazgeç"}));
      const freshId = await bySku(freshSku);
      log(onStructure && /0 PAK/.test(frowText) && /5 ADT\/PAK/.test(frowText) && await all() === cardsBefore + 1 && await receipts(freshId) === 0,
        tag + "#125 Kategorili / paketli ürün: Ürün Yapısı'na gitti, 5'li PAK aynı oturumda envanterde (0 PAK, 5 ADT/PAK) ve stok girişinde; tek kart");
      await wait(100);
      const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      log(overflow <= 0, tag + "#125 yatay taşma yok (" + overflow + ")");
      log(errs.length === 0, tag + "#125 konsol ve sayfa hatası yok " + JSON.stringify(errs.slice(0, 3)));
      await ctx.close();
    }
  }
  // #127 Kullanıcılar ve yetkiler: sahip arayüzden üye ekler ve Envanter Yaz + Siparişler Görüntüle verir; üye ilk girişte
  // bağlanır, menüde yalnız açık bölümler, doğrudan #yonetim bağlantısı açılmaz, Siparişler'de salt okunur uyarısı, sahibin
  // kartına stok girer (sahibin çalışma alanına yazılır). Sahip erişimi kapatınca açık oturumdaki sonraki kayıt reddedilir.
  for (const width of [1280, 360]) {
    const tag = `[${width}] `, touch = width === 360;
    const ctxFor = (id, email) => browser.newContext({viewport: {width, height: 900}, hasTouch: touch,
      extraHTTPHeaders: {"oai-authenticated-user-email": email, "oai-authenticated-user-id": id}});
    const tap = async loc => { if (touch) await loc.tap(); else await loc.click(); };
    const email = "ekip-" + width + "@example.test", memberId = "uye-127-" + width;
    const ownerCtx = await ctxFor("qa", "panel-owner@example.test");
    await ownerCtx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const op = await ownerCtx.newPage();
    const errs = [];
    op.on("pageerror", e => errs.push(String(e)));
    await op.goto(url.href + "#kullanicilar");
    const panel = op.locator(".members-panel");
    await panel.getByRole("textbox", {name: "E-posta adresi"}).fill(email.toUpperCase());
    await tap(panel.getByRole("button", {name: "Üye ekle"}));
    const row = panel.locator(".members-row").filter({hasText: email});
    await row.waitFor();
    const invited = /Davet bekliyor/.test(squash(await row.innerText()));
    await tap(row.locator("summary", {hasText: "Yetkileri düzenle"}));
    await row.getByRole("combobox", {name: email + " · Ürünler ve stok"}).selectOption("write");
    await row.getByRole("combobox", {name: email + " · Siparişler"}).selectOption("view");
    await tap(row.getByRole("button", {name: "Yetkileri kaydet"}));
    await panel.getByRole("status").filter({hasText: "yetkiler kaydedildi"}).waitFor();
    const saved = await db.prepare("SELECT status, permissions FROM workspace_members WHERE owner='qa-owner' AND email=?").bind(email).first();
    await op.screenshot({path: path.join(shots, "panel-" + width + "-kullanicilar.png")});
    log(invited && saved.status === "invited" && JSON.parse(saved.permissions).urunler === "write" && JSON.parse(saved.permissions).siparisler === "view"
      && JSON.parse(saved.permissions).yonetim === "none", tag + "#127 sahip e-postayla üye ekledi, Envanter Yaz + Siparişler Görüntüle verdi");
    // Üye: ilk giriş, menü, doğrudan bağlantı.
    const memberCtx = await ctxFor(memberId, email);
    await memberCtx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const mp = await memberCtx.newPage();
    mp.on("pageerror", e => errs.push(String(e)));
    const denied = [];
    mp.on("response", r => { if (r.status() === 403) denied.push(new URL(r.url()).pathname); });
    await mp.goto(url.href + "#yonetim");
    await mp.getByRole("heading", {level: 1, name: "Siparişler"}).waitFor();
    const directBlocked = await mp.getByText("Bu bölüme erişim yetkiniz yok.").isVisible();
    const menu = touch ? mp.locator(".phone-nav") : mp.getByRole("navigation", {name: "Ana menü"});
    if (touch) await tap(menu.getByRole("button", {name: "Diğer"}));
    const links = (await menu.getByRole("link").allInnerTexts()).map(squash);
    if (touch) await tap(menu.getByRole("button", {name: "Diğer"}));
    const bound = await db.prepare("SELECT user_id AS u, status FROM workspace_members WHERE owner='qa-owner' AND email=?").bind(email).first();
    log(directBlocked && bound.u === memberId && bound.status === "active" && links.some(l => /Ürünler/.test(l)) && links.some(l => /Siparişler/.test(l))
      && !links.some(l => /Rapor|Yönetim|Bağlantılar|Kullanıcılar|Satın alma|Doğrudan satış/.test(l)),
      tag + "#127 üye ilk girişte bağlandı; menüde yalnız açık bölümler, doğrudan #yonetim açılmadı " + JSON.stringify(links));
    const readonly = await mp.locator(".access-readonly").filter({hasText: "yalnız görüntüleme"}).isVisible();
    log(readonly && await mp.getByRole("button", {name: "Doğrudan satış"}).count() === 0, tag + "#127 Siparişler salt okunur uyarısı; Doğrudan satış düğmesi yok");
    await mp.screenshot({path: path.join(shots, "panel-" + width + "-uye.png")});
    // Envanter Yaz: sahibin MT-132 kartına satırdan 2 adet / 300 TL.
    const balance = async () => (await db.prepare("SELECT b.units AS u FROM stock_balances b JOIN direct_products p ON p.owner=b.owner AND p.id=b.product_id WHERE b.owner='qa-owner' AND p.sku='MT-132'").first())?.u;
    const before = await balance();
    const goInventory = async () => {
      if (touch) await tap(mp.locator(".phone-nav").getByRole("link", {name: "Ürünler"}));
      else await tap(mp.getByRole("navigation", {name: "Ana menü"}).getByRole("link", {name: "Ürünler ve stok"}));
      await mp.getByPlaceholder("Fiziki envanterde ara").fill("MT-132");
    };
    await goInventory();
    const addRow = async () => {
      await tap(mp.locator(".direct-stock-list li").filter({hasText: "MT-132"}).getByRole("button", {name: /için stok ekle$/}));
      const d = mp.getByRole("dialog", {name: "Stok ekle"});
      await d.getByRole("spinbutton", {name: /Gelen/}).fill("2");
      await d.getByRole("textbox", {name: /toplam alış maliyeti/}).fill("300,00");
      await tap(d.getByRole("button", {name: "Kaydet"}));
      return d;
    };
    const d1 = await addRow();
    await d1.waitFor({state: "detached"});
    const after = await balance();
    log(after === before + 2 && await mp.locator(".access-readonly").count() === 0 && (await db.prepare("SELECT COUNT(*) AS n FROM stock_balances WHERE owner=?").bind(memberId).first()).n === 0,
      tag + "#127 üye stok girişi sahibin çalışma alanına yazıldı (" + before + " → " + after + ")");
    // Sahip erişimi kapatır; üyenin açık oturumdaki sonraki kaydı ve okuması reddedilir.
    await op.reload();
    const row2 = op.locator(".members-panel .members-row").filter({hasText: email});
    await tap(row2.getByRole("button", {name: "Erişimi kapat"}));
    await op.locator(".members-panel").getByRole("status").filter({hasText: "erişim kapatıldı"}).waitFor();
    // Açık oturum: pencerenin birim okuması reddedilir (miktar kapalı); doğrudan gönderilen stok girişi de 403.
    await tap(mp.locator(".direct-stock-list li").filter({hasText: "MT-132"}).getByRole("button", {name: /için stok ekle$/}));
    const d2 = mp.getByRole("dialog", {name: "Stok ekle"});
    await d2.getByRole("alert").filter({hasText: "satış birimi okunamadı"}).waitFor();
    const lockedQty = await d2.getByRole("spinbutton").isDisabled();
    const card = await db.prepare("SELECT p.id, b.revision FROM direct_products p JOIN stock_balances b ON b.owner=p.owner AND b.product_id=p.id WHERE p.owner='qa-owner' AND p.sku='MT-132'").first();
    const post = await mp.evaluate(async c => { const r = await fetch("/api/direct-sales", {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({action: "add-stock", id: c.id, revision: c.revision, requestId: crypto.randomUUID(), units: 1, totalCost: "15000"})});
      return {status: r.status, body: await r.json()}; }, card);
    const unchanged = lockedQty && post.status === 403 && /erişiminiz kapatıldı/.test(post.body.error) && await balance() === after;
    await tap(d2.getByRole("button", {name: "Vazgeç"}));
    await mp.reload();
    await mp.getByText("Bu panele erişiminiz kapatıldı").waitFor();
    const html = await mp.content();
    log(unchanged && !html.includes("MT-132") && (await db.prepare("SELECT status FROM workspace_members WHERE owner='qa-owner' AND email=?").bind(email).first()).status === "disabled",
      tag + "#127 erişimi kapatılan üyenin açık oturumdaki kaydı reddedildi; yeniden yüklemede veri yok");
    // Sahip mevcut işlevlerine erişir.
    await op.goto(url.href + "#yonetim");
    await op.getByRole("heading", {level: 1, name: "Yönetim raporu"}).waitFor();
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const opOverflow = await op.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const unexpected = errs.filter(e => !/403/.test(e));
    log(unexpected.length === 0 && overflow <= 0 && opOverflow <= 0, tag + "#127 sahip Yönetim raporunu açar; taşma ve sayfa hatası yok " + JSON.stringify(unexpected.slice(0, 3)) + " 403: " + JSON.stringify([...new Set(denied)]));
    await ownerCtx.close(); await memberCtx.close();
  }
  // #132 Genel Bakış → Bugün yapılacaklar: mağaza seçimi, bekleyen iş, doğru sipariş/paket, mağaza durumu ve geciken yanıt.
  // Ayrı çalışma alanı (qa-today): Trendyol 1001 (10001 yeni; 20002 iki paket, biri takipsiz), Shopify (aynı 10001 numarası),
  // Trendyol 2002 (son başarılı aktarım 10.00, son yenileme hatalı). Fatura kaydı yok: fatura eksiği iş olarak görünür.
  {
    const T = "qa-today", at = now - 3_600_000;
    const tyOrder = (id, number, status, extra = {}) => ({id, number, channel: "trendyol", at, status, amount: 1500, currency: "TRY", raw: status, title: "Kupa", sku: "EV-1",
      lines: [{id: id + "-l", name: "Kupa", sku: "EV-1", currency: "TRY", ordered: 1, units: 1, sales: 1500, shippedValue: 1500}], ...extra});
    const ten = Date.parse(new Date(now).toISOString().slice(0, 10) + "T07:00:00Z");
    const stores = [
      ["trendyol", "1001", ten, null, [tyOrder("TY-10001", "10001", "new"), tyOrder("TY-PKG-2A", "20002", "shipped", {trackingNumber: "TR123"}), tyOrder("TY-PKG-2B", "20002", "shipped")]],
      ["shopify", "qa-today.myshopify.com", ten + 900_000, null, [{...tyOrder("gid://shopify/Order/10001", "10001", "new"), channel: "shopify"}]],
      ["trendyol", "2002", ten, "Mağaza erişimi reddetti. Hesap bilgilerini kontrol edin.", [tyOrder("TY-30003", "30003", "preparing")]],
      // #134: satıra saran uzun mağaza adı (siparişsiz; #132 sayaçlarını değiştirmez).
      ["shopify", "nalburiye-cok-uzun-magaza-adi-ornek-hirdavat-ve-yapi-malzemeleri.myshopify.com", ten, null, []],
    ];
    for (const [channel, label, syncedAt, error, orders] of stores)
      await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision,error) VALUES (?,?,?,?,?,?,?,?)")
        .bind(T, channel, label, "opaque-fixture", JSON.stringify({orders, products: [], partial: false}), syncedAt, crypto.randomUUID(), error).run();
    const keyOf = (channel, label) => JSON.stringify([channel, label]);
    for (const width of [1280, 360]) {
      const tag = `[${width}] `, touch = width === 360;
      const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: touch,
        extraHTTPHeaders: {"oai-authenticated-user-email": "qa-today@example.test", "oai-authenticated-user-id": T}});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage();
      const errs = [];
      pg.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
      pg.on("pageerror", e => errs.push(String(e)));
      const tap = loc => touch ? loc.tap() : loc.click();
      const todo = pg.locator(".cockpit-todo");
      const select = todo.locator(".today-store select");
      const item = label => todo.locator(".cockpit-item").filter({hasText: label});
      const value = async label => (await item(label).locator(".cockpit-item-value").innerText()).trim();
      await pg.goto(url.href + "#ozet");
      await todo.getByRole("heading", {name: "Bugün yapılacaklar"}).waitFor();
      await item("Fatura eksiği").waitFor();
      const allOpen = await value("Hazırlanacak sipariş"), allInvoice = await value("Fatura eksiği");
      await select.selectOption(keyOf("trendyol", "1001"));
      const tyOpen = await value("Hazırlanacak sipariş"), tyInvoice = await value("Fatura eksiği"), tyTrack = await value("Takip eksiği");
      log(allOpen === "3" && allInvoice === "4" && tyOpen === "1" && tyInvoice === "2" && tyTrack === "2"
        && /Shopify · qa-today\.myshopify\.com/.test(await select.innerText()) && /Trendyol · 1001/.test(await select.innerText()),
        tag + "#132 Tüm mağazalar ve tek mağaza: aynı 10001 iki ayrı iş; sayaçlar mağazaya göre " + JSON.stringify({allOpen, allInvoice, tyOpen, tyInvoice, tyTrack}));
      // Tek hazırlanacak sipariş: doğrudan o kayıt açılır (Trendyol 10001, Shopify'ınki değil).
      await tap(item("Hazırlanacak sipariş"));
      const detail = pg.locator(".order-detail-dialog");
      await detail.getByRole("heading", {name: /Sipariş detayı · 10001/}).waitFor();
      const orderStore = await pg.getByRole("group", {name: "Mağaza", exact: true}).locator("[aria-pressed=true]").innerText().catch(() => "");
      log(/Trendyol · 1001/.test(orderStore) && await pg.getByRole("group", {name: "Sipariş durumu"}).locator("[aria-pressed=true]").innerText().then(t => /Hazırlanacak/.test(t)),
        tag + "#132 hazırlanacak sipariş Siparişler'i doğru mağaza ve durumla, tek kaydı doğrudan açar " + JSON.stringify(orderStore));
      await tap(detail.getByRole("button", {name: "Kapat"}).first());
      // Takip eksiği: liste paket başına; 20002'nin 2. paketi seçilince doğru paket açılır ve vurgulanır.
      await pg.goto(url.href + "#ozet");
      await item("Takip eksiği").waitFor();
      await tap(item("Takip eksiği"));
      const list = pg.getByRole("dialog", {name: "Takip eksiği"});
      const rows = list.locator(".today-work-row");
      await rows.first().waitFor();
      const texts = await rows.allInnerTexts();
      await tap(rows.filter({hasText: "20002"}));
      const pkg = detail.locator('li[data-package="TY-PKG-2B"][data-focus-target]');
      await pkg.waitFor({timeout: 10_000});
      log(texts.length === 2 && texts.some(t => /20002/.test(t) && /Paket 2 \/ 2/.test(t)) && await detail.getByRole("heading", {name: /Sipariş detayı · 20002/}).count() === 1,
        tag + "#132 takip işi siparişin Paketler ve kargo alanında 2. paketi açar (numara yeniden aranmaz) " + JSON.stringify(texts.map(t => t.replace(/\s+/g, " "))));
      await pg.screenshot({path: path.join(shots, "today-paket-" + width + ".png")});
      await tap(detail.getByRole("button", {name: "Kapat"}).first());
      // Fatura eksiği: 10001 (Trendyol) seçilince Fatura alanı açılır.
      await pg.goto(url.href + "#ozet");
      await tap(item("Fatura eksiği"));
      const inv = pg.getByRole("dialog", {name: "Fatura eksiği"});
      await tap(inv.locator(".today-work-row").filter({hasText: "10001"}));
      await detail.locator('[data-fulfillment="invoice"][data-focus-target]').waitFor({timeout: 10_000});
      log(await detail.getByRole("heading", {name: /Sipariş detayı · 10001/}).count() === 1, tag + "#132 fatura işi siparişin Fatura alanını açar");
      if (width === 1280) {
        // Panelde kaydetmek mağazada doğrulamak değildir: numara kaydedilir, PDF eksik kalır; iş "Panelde kaydedildi" aşamasıyla sürer.
        const invoice = detail.locator('[data-fulfillment="invoice"]');
        await invoice.getByLabel("Fatura numarası").fill("QA2026000000001");
        await invoice.getByRole("button", {name: "Numarayı kaydet"}).click();
        await invoice.getByText("Fatura numarası kaydedildi.").waitFor();
        await tap(detail.getByRole("button", {name: "Kapat"}).first());
        // Genel Bakış'a dönüşte fatura ve kargo kayıtları yeniden okunur; liste bu okumadan sonra açılır.
        const reread = pg.waitForResponse(r => r.url().includes("/api/fulfillment") && r.request().method() === "GET");
        await pg.goto(url.href + "#ozet");
        await reread;
        await select.selectOption(keyOf("trendyol", "1001"));
        await tap(item("Fatura eksiği"));
        const row = pg.getByRole("dialog", {name: "Fatura eksiği"}).locator(".today-work-row").filter({hasText: "10001"});
        const rowText = (await row.innerText()).replace(/\s+/g, " ");
        log(/Fatura PDF eksik/.test(rowText) && /Panelde kaydedildi/.test(rowText) && !/Mağazada doğrulandı/.test(rowText) && await value("Fatura eksiği") === "2",
          tag + "#132 panel kaydı ile mağaza teyidi ayrı; eksik iş tamamlandı gösterilmez " + rowText);
        await tap(pg.getByRole("dialog", {name: "Fatura eksiği"}).getByRole("button", {name: "Kapat"}));
      } else await tap(detail.getByRole("button", {name: "Kapat"}).first());
      // Mağaza durumu: hatalı mağazada son başarılı aktarım 10.00 ve hata; diğer mağaza kendi saatiyle.
      await pg.goto(url.href + "#ozet");
      await select.selectOption("all");
      const health = todo.getByRole("list", {name: "Mağaza durumu"});
      const failing = health.locator("li", {hasText: "Trendyol · 2002"}), shop = health.locator("li", {hasText: "Shopify · qa-today.myshopify.com"});
      const failingText = (await failing.innerText()).replace(/\s+/g, " "), shopText = (await shop.innerText()).replace(/\s+/g, " ");
      const hhmm = t => new Intl.DateTimeFormat("tr-TR", {timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit"}).format(t);
      log(failingText.includes(hhmm(ten)) && /Son yenileme başarısız: Mağaza erişimi reddetti/.test(failingText) && shopText.includes(hhmm(ten + 900_000)) && !/başarısız/.test(shopText),
        tag + "#132 hata mağaza bazında; diğer mağazanın güncel kaydı ayrı " + JSON.stringify({failingText: failingText.slice(0, 140), shopText: shopText.slice(0, 100)}));
      await pg.screenshot({path: path.join(shots, "today-durum-" + width + ".png"), fullPage: true});
      // Geciken yanıt: 1001'in Yenile isteği beklerken Shopify seçilir; yanıt gelince seçim değişmez.
      await select.selectOption(keyOf("trendyol", "1001"));
      let release; const gate = new Promise(r => { release = r; });
      await pg.route("**/api/channels", async route => { if (route.request().method() === "POST") await gate; await route.continue(); });
      await tap(health.locator("li", {hasText: "Trendyol · 1001"}).getByRole("button", {name: /yenile/i}));
      await select.selectOption(keyOf("shopify", "qa-today.myshopify.com"));
      release();
      await pg.waitForResponse(r => r.url().includes("/api/channels") && r.request().method() === "POST");
      await pg.waitForTimeout(300);
      log(await select.inputValue() === keyOf("shopify", "qa-today.myshopify.com") && await health.locator("li").count() === 1
        && /Shopify/.test(await health.locator("li").innerText()), tag + "#132 geciken yenileme yanıtı seçili mağazayı değiştirmez");
      await pg.unroute("**/api/channels");
      const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      // Yenile (şifresi çözülemeyen sentetik mağaza) beklenen 503 hatası tarayıcıda ağ hatası olarak yazılır.
      const unexpected = errs.filter(e => !/status of 503/.test(e));
      log(overflow <= 0 && unexpected.length === 0, tag + "#132 yatay taşma ve beklenmeyen konsol hatası yok " + overflow + " " + JSON.stringify(unexpected.slice(0, 3)));
      await ctx.close();
    }
    // Yetki ve okunamayan veri (1280): yalnız Genel bakış görüntüleme yetkili üye fatura/takip işi ve Yenile görmez, stok
    // eşitleme için yetki notu; sahipte fatura ve kargo kaydı okunamazsa iş sayılmaz ve hata yazılır.
    const now132 = Date.now();
    await db.prepare("INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(T, crypto.randomUUID(), "qa-today-uye@example.test", "qa-today-uye", "active", JSON.stringify({ozet: "view"}), crypto.randomUUID(), now132, T, now132, T, now132).run();
    const mctx = await browser.newContext({viewport: {width: 1280, height: 900}, extraHTTPHeaders: {"oai-authenticated-user-email": "qa-today-uye@example.test", "oai-authenticated-user-id": "qa-today-uye"}});
    await mctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const mp = await mctx.newPage();
    const fulfillmentCalls = [];
    mp.on("request", r => { if (r.url().includes("/api/fulfillment")) fulfillmentCalls.push(r.url()); });
    await mp.goto(url.href + "#ozet");
    const mtodo = mp.locator(".cockpit-todo");
    await mtodo.getByText("Fatura ve takip işleri Siparişler görüntüleme yetkisiyle görünür.").waitFor();
    log(await mtodo.getByRole("button", {name: /yenile/i}).count() === 0 && /Görüntüleme yetkisi yok/.test(await mtodo.getByRole("list", {name: "Mağaza durumu"}).innerText())
      && fulfillmentCalls.length === 0, "[1280] #132 yetkisi sınırlı üye: fatura/takip işi, Yenile ve stok eşitleme ayrıntısı yok; fatura kaydı istenmedi");
    await mctx.close();
    const octx = await browser.newContext({viewport: {width: 1280, height: 900}, extraHTTPHeaders: {"oai-authenticated-user-email": "qa-today@example.test", "oai-authenticated-user-id": T}});
    await octx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const op = await octx.newPage();
    await op.route("**/api/fulfillment**", route => route.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: "geçici"})}));
    await op.goto(url.href + "#ozet");
    const otodo = op.locator(".cockpit-todo");
    await otodo.getByText(/Fatura ve kargo kayıtları okunamadı; bu işler sayılmadı/).waitFor();
    log(await otodo.locator(".cockpit-item").filter({hasText: "Fatura eksiği"}).count() === 0 && await otodo.getByRole("button", {name: "Yeniden dene"}).count() === 1,
      "[1280] #132 fatura ve kargo kaydı okunamadı: iş sayılmadı, hata ve yeniden deneme gösterildi");
    await octx.close();

    // İnceleme 4988734617: ilk okuma başarılı → sekme değişimi → dönüşte 503. Eski kayıtlar güncelmiş gibi sayılmaz; hata ve
    // Yeniden dene görünür. Yeniden deneme başarılı olunca iş listesi toparlanır.
    {
      const rctx = await browser.newContext({viewport: {width: 1280, height: 900}, extraHTTPHeaders: {"oai-authenticated-user-email": "qa-today@example.test", "oai-authenticated-user-id": T}});
      await rctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const rp = await rctx.newPage();
      let failing = false;
      await rp.route("**/api/fulfillment**", route => failing && route.request().method() === "GET"
        ? route.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: "geçici"})}) : route.continue());
      await rp.goto(url.href + "#ozet");
      const rtodo = rp.locator(".cockpit-todo");
      const invoiceItem = rtodo.locator(".cockpit-item").filter({hasText: "Fatura eksiği"});
      await invoiceItem.waitFor();
      const first = (await invoiceItem.locator(".cockpit-item-value").innerText()).trim();
      failing = true;
      await rp.evaluate(() => { location.hash = "#siparisler"; });
      await rp.getByRole("heading", {level: 1, name: "Siparişler"}).waitFor();
      await rp.evaluate(() => { location.hash = "#ozet"; });
      // Eski davranışta hata hiç görünmez; bekleme düşerse denetim FAIL olarak raporlanır (süreç durmaz).
      const shown = await rtodo.getByText(/Fatura ve kargo kayıtları okunamadı; bu işler sayılmadı/).waitFor({timeout: 8_000}).then(() => true, () => false);
      const stale = await invoiceItem.count(), retry = rtodo.getByRole("button", {name: "Yeniden dene"});
      const retryShown = shown && await retry.count() === 1;
      failing = false;
      if (retryShown) await retry.click();
      await invoiceItem.waitFor();
      const recovered = (await invoiceItem.locator(".cockpit-item-value").innerText()).trim();
      log(shown && stale === 0 && retryShown && recovered === first && await rtodo.getByText(/okunamadı/).count() === 0,
        "[1280] #132 başarılı okumadan sonraki 503 gösterilir (eski iş sayılmaz); yeniden deneme başarılı olunca liste toparlanır " + JSON.stringify({first, stale, retryShown, recovered}));
      await rctx.close();
    }

    // İnceleme 4988734620: Genel Bakış'tan ayrılmadan stok eşitleme rozeti gecikmeli nihai sonuca güncellenir
    // (Gönderiliyor → Hata). Durum okuması salt okunur GET'tir; sonuç gecikmeli değişir.
    {
      const sctx = await browser.newContext({viewport: {width: 1280, height: 900}, extraHTTPHeaders: {"oai-authenticated-user-email": "qa-today@example.test", "oai-authenticated-user-id": T}});
      await sctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const sp = await sctx.newPage();
      let reads = 0;
      const status = state => ({running: state === "sending", finishedAt: state === "sending" ? null : Date.now(),
        stores: [{channel: "trendyol", account: "1001", state, detail: state === "error" ? "Mağaza stok güncellemesini reddetti." : "Fiziki adetler mağazaya gönderiliyor.", updatedAt: Date.now()}]});
      await sp.route("**/api/stock-sync", route => route.request().method() === "GET"
        ? route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify(status(++reads <= 1 ? "sending" : "error"))}) : route.continue());
      await sp.goto(url.href + "#ozet");
      const row = sp.locator(".cockpit-todo").getByRole("list", {name: "Mağaza durumu"}).locator("li", {hasText: "Trendyol · 1001"});
      await row.getByText("Gönderiliyor").waitFor();
      const hash0 = await sp.evaluate(() => location.hash);
      const final = await row.getByText("Hata", {exact: true}).waitFor({timeout: 15_000}).then(() => true, () => false);
      log(final && reads >= 2 && hash0 === "#ozet" && await sp.evaluate(() => location.hash) === "#ozet" && await row.getByText("Gönderiliyor").count() === 0,
        "[1280] #132 stok eşitleme rozeti Genel Bakış'tan ayrılmadan gecikmeli nihai sonuca güncellendi (Gönderiliyor → Hata) " + JSON.stringify({reads}));
      await sctx.close();
    }
  }
  // #134 Bugün yapılacaklar mağaza seçicisi ve mağaza kartları: tek kenarlık, hizalı ok/metin/kanal simgesi, tek odak halkası,
  // klavye ve dokunmayla seçim, uzun ad Yenile'ye taşmaz, Yenile ≥ 44 × 44, 360/390 px'te yatay taşma yok ve alt menü son içeriği örtmez.
  const keyOf = (channel, label) => JSON.stringify([channel, label]);
  for (const width of [360, 390, 1280]) {
    const tag = `[${width}] `, touch = width < 700;
    const ctx = await browser.newContext({viewport: {width, height: 800}, hasTouch: touch,
      extraHTTPHeaders: {"oai-authenticated-user-email": "qa-today@example.test", "oai-authenticated-user-id": "qa-today"}});
    await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const pg = await ctx.newPage();
    const errs = [];
    pg.on("pageerror", e => errs.push(String(e)));
    await pg.goto(url.href + "#ozet");
    const todo = pg.locator(".cockpit-todo"), select = todo.locator(".today-store select");
    await select.waitFor();
    const geometry = () => pg.evaluate(() => {
      const wrap = document.querySelector(".today-store .select"), sel = wrap.querySelector("select"), arrow = wrap.querySelector(":scope > svg"),
        mark = wrap.querySelector(":scope > .channel-mark"), cs = getComputedStyle(sel), ws = getComputedStyle(wrap);
      const r = e => e && e.getBoundingClientRect().toJSON();
      return {wrapBorder: ws.borderTopWidth + " " + ws.borderTopStyle, wrapPad: ws.paddingLeft, selBorder: cs.borderTopWidth + " " + cs.borderTopStyle,
        sel: r(sel), arrow: r(arrow), mark: r(mark), padL: parseFloat(cs.paddingLeft), padR: parseFloat(cs.paddingRight)};
    });
    const aligned = g => g.wrapBorder.startsWith("0px") && g.wrapPad === "0px" && g.selBorder === "1px solid"
      && g.arrow.left >= g.sel.right - g.padR && g.arrow.right <= g.sel.right && Math.abs((g.arrow.top + g.arrow.bottom) / 2 - (g.sel.top + g.sel.bottom) / 2) <= 2
      && (!g.mark || (g.mark.left >= g.sel.left && g.mark.right <= g.sel.left + g.padL && g.mark.top >= g.sel.top && g.mark.bottom <= g.sel.bottom));
    const gAll = await geometry();
    await select.selectOption(keyOf("trendyol", "1001"));
    const gOne = await geometry();
    log(aligned(gAll) && aligned(gOne) && !gAll.mark && !!gOne.mark, tag + "#134 seçici tek kenarlık; ok ve kanal simgesi select içinde, metinle çakışmıyor " + JSON.stringify({all: gAll.wrapBorder + "/" + gAll.selBorder, one: !!gOne.mark}));
    // Klavye: Tab ile seçiciye gelinir; tek görünür odak halkası (select'te; kapsayıcıda yok), ok tuşuyla mağaza değişir.
    await select.selectOption("all");
    await pg.locator("body").click({position: {x: 1, y: 1}}).catch(() => {});
    await pg.evaluate(() => document.activeElement && document.activeElement.blur());
    let reached = false;
    for (let i = 0; i < 80 && !reached; i++) { await pg.keyboard.press("Tab"); reached = await select.evaluate(e => document.activeElement === e); }
    const ring = await pg.evaluate(() => {
      const sel = document.querySelector(".today-store select"), wrap = sel.parentElement, a = getComputedStyle(sel), b = getComputedStyle(wrap);
      // Halkanın dış kutusu (öğe + boşluk + kalınlık) kart içinde, görünüm alanında ve taşmayı kesen her üst öğenin içinde kalmalı.
      const panel = sel.closest(".cockpit-area"), pr = panel.getBoundingClientRect(), sr = sel.getBoundingClientRect(), off = parseFloat(a.outlineOffset) + parseFloat(a.outlineWidth);
      const ringBox = {l: sr.left - off, r: sr.right + off, t: sr.top - off, b: sr.bottom + off};
      const within = r => ringBox.l >= r.left && ringBox.r <= r.right && ringBox.t >= r.top && ringBox.b <= r.bottom;
      const clippers = [];
      for (let el = sel.parentElement; el && el !== document.documentElement; el = el.parentElement) {
        const cs = getComputedStyle(el);
        if (cs.overflowX !== "visible" || cs.overflowY !== "visible" || cs.clipPath !== "none") clippers.push({cls: el.className, ok: within(el.getBoundingClientRect())});
      }
      return {sel: a.outlineStyle + " " + a.outlineWidth, offset: a.outlineOffset, wrap: b.outlineStyle, inside: within(pr),
        viewport: ringBox.l >= 0 && ringBox.r <= innerWidth, clippers};
    });
    await pg.keyboard.press("ArrowDown");
    const afterKey = await select.inputValue();
    const rows = await todo.getByRole("list", {name: "Mağaza durumu"}).locator("li").count();
    log(reached && ring.sel === "solid 3px" && ring.offset === "3px" && ring.wrap === "none" && ring.inside && ring.viewport && ring.clippers.every(c => c.ok) && afterKey !== "all" && rows === 1,
      tag + "#134 Tab odağında tek halka: 3 px kalınlık, 3 px boşluk, kırpılmadan; klavyeyle mağaza seçildi ve kart süzüldü " + JSON.stringify({reached, ring, afterKey, rows}));
    // Uzun mağaza adı: kart içinde sarılır, Yenile'ye taşmaz; Yenile'nin gerçek kutusu ≥ 44 × 44.
    await select.selectOption("all");
    const longRow = todo.getByRole("list", {name: "Mağaza durumu"}).locator("li", {hasText: "nalburiye-cok-uzun"});
    const box = await longRow.evaluate(li => {
      const name = li.querySelector(".today-health-name").getBoundingClientRect(), btn = li.querySelector(".today-refresh").getBoundingClientRect(), card = li.getBoundingClientRect();
      const text = li.querySelector(".today-health-name b").getBoundingClientRect();
      return {nameRight: name.right, textRight: text.right, btnLeft: btn.left, btnW: btn.width, btnH: btn.height, cardL: card.left, cardR: card.right, textL: text.left, lines: Math.round(text.height / 18)};
    });
    log(box.textRight <= box.btnLeft && box.nameRight <= box.btnLeft + 0.5 && box.textL >= box.cardL && box.textRight <= box.cardR && box.btnW >= 44 && box.btnH >= 44,
      tag + "#134 uzun mağaza adı Yenile'ye ve kart dışına taşmıyor; Yenile ≥ 44 × 44 " + JSON.stringify(box));
    const allBtns = await todo.locator(".today-refresh").evaluateAll(bs => bs.map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    let covered = null;
    if (touch) {
      await pg.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await pg.waitForTimeout(200);
      covered = await pg.evaluate(() => {
        const nav = document.querySelector(".phone-nav").getBoundingClientRect();
        const items = [...document.querySelectorAll("main *")].filter(e => e.children.length === 0 && e.getBoundingClientRect().height > 0);
        const last = items.reduce((m, e) => e.getBoundingClientRect().bottom > m.getBoundingClientRect().bottom ? e : m);
        return {lastBottom: Math.round(last.getBoundingClientRect().bottom), navTop: Math.round(nav.top), text: (last.textContent || "").trim().slice(0, 40)};
      });
    }
    await pg.screenshot({path: path.join(shots, "magaza-secici-" + width + ".png"), fullPage: false});
    await pg.evaluate(() => window.scrollTo(0, 0));
    await todo.scrollIntoViewIfNeeded();
    await pg.screenshot({path: path.join(shots, "magaza-kartlari-" + width + ".png")});
    log(overflow <= 0 && allBtns.every(([w, h]) => w >= 44 && h >= 44) && (!covered || covered.lastBottom <= covered.navTop) && errs.length === 0,
      tag + "#134 yatay taşma yok, bütün Yenile düğmeleri ≥ 44 × 44" + (touch ? ", alt menü son içeriği örtmüyor" : "") + " " + JSON.stringify({overflow, allBtns, covered}));
    await ctx.close();
  }
  // #137 Cari İşlemler (gerçek Worker + D1): Satın alma'da vade girişi; işlenmiş 12.000 TL fatura → kartla 5.000 Kısmi ödendi (7.000 açık),
  // havale ile 7.000 Kapandı; salt okunur üye aynı ekranı görür, kayıt düğmesi yok. 360/390/1280.
  for (const width of [360, 390, 1280]) {
    const tag = `[${width}] `, owner = "qa-137-" + width, viewer = owner + "-uye", t0 = Date.now(), sup = crypto.randomUUID(), inv = crypto.randomUUID();
    await db.prepare("INSERT INTO suppliers (owner,id,name,name_key,tax_no,created_at) VALUES (?,?,?,?,?,?)").bind(owner, sup, "Cari Tedarik", "cari tedarik", null, t0).run();
    await db.prepare(`INSERT INTO purchase_invoices (owner,id,revision,status,source,supplier_id,invoice_no,invoice_key,invoice_date,currency,stock_total,review,created_at,updated_at,
      posted_at,payable_total,due_basis,due_days,due_date) VALUES (?,?,?,'posted','offline',?,'F-137','F137','2026-12-19','TRY','1000000','[]',?,?,?,'1200000','days',30,'2027-01-18')`)
      .bind(owner, inv, crypto.randomUUID(), sup, t0, t0, t0).run();
    await db.prepare("INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(owner, crypto.randomUUID(), viewer + "@example.test", viewer, "active", JSON.stringify({cari: "view"}), crypto.randomUUID(), t0, owner, t0, owner, t0).run();
    const pageFor = async user => {
      const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: width < 700,
        extraHTTPHeaders: {"oai-authenticated-user-email": user + "@example.test", "oai-authenticated-user-id": user}});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage(), errs = [];
      pg.on("pageerror", e => errs.push(String(e)));
      return {ctx, pg, errs};
    };
    const {ctx, pg, errs} = await pageFor(owner);
    // Satın alma: 19.12.2026 + 30 gün = 18.01.2027; tarih girilince gün.
    await pg.goto(url.href + "#satin-alma");
    const pp = pg.locator(".purchase-panel");
    await pp.getByLabel(/^Fatura tarihi/).fill("2026-12-19");
    await pp.getByRole("spinbutton", {name: "Vade günü"}).fill("30");
    const d1 = await pp.getByLabel("Vade tarihi").inputValue();
    await pp.getByLabel("Vade tarihi").fill("2027-01-18");
    const d2 = await pp.getByRole("spinbutton", {name: "Vade günü"}).inputValue();
    log(d1 === "2027-01-18" && d2 === "30", tag + "#137 Satın alma vadesi gün ↔ tarih " + JSON.stringify({d1, d2}));
    await pg.goto(url.href + "#cari");
    await pg.locator(".cari-row", {hasText: "Cari Tedarik"}).click();
    const box = pg.locator(".cari-account"), row = box.locator(".cari-invoices li", {hasText: "F-137"});
    await row.waitFor();
    const unpaid = squash(await row.textContent());
    await pg.getByRole("button", {name: "Ödeme gir"}).click();
    const form = box.locator(".cari-payment");
    await form.getByRole("textbox", {name: "Tutar"}).fill("5.000,00");
    await form.getByRole("combobox", {name: "Yöntem"}).selectOption("card");
    await form.getByRole("textbox", {name: /F-137/}).fill("5.000,00");
    await form.getByRole("button", {name: "Ödemeyi kaydet"}).click();
    await row.getByText("Kısmi ödendi").waitFor();
    const partial = squash(await row.textContent());
    await form.getByRole("textbox", {name: "Tutar"}).fill("7.000,00");
    await form.getByRole("combobox", {name: "Yöntem"}).selectOption("transfer");
    await form.getByRole("button", {name: "Açığı kapat"}).click();
    await form.getByRole("button", {name: "Ödemeyi kaydet"}).click();
    await row.getByText("Kapandı").waitFor();
    const rows = await db.prepare("SELECT method, amount FROM supplier_payments WHERE owner=? ORDER BY created_at").bind(owner).all();
    log(/Ödenmedi/.test(unpaid) && /Vade 30 gün · 18\.01\.2027/.test(unpaid) && /Açık ₺7\.000,00/.test(partial) && /Açık ₺0,00/.test(squash(await row.textContent()))
      && JSON.stringify(rows.results) === JSON.stringify([{method: "card", amount: "500000"}, {method: "transfer", amount: "700000"}]),
      tag + "#137 12.000 TL: kart 5.000 → Kısmi ödendi (7.000 açık); havale 7.000 → Kapandı; D1 iki ödeme " + JSON.stringify(rows.results));
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await pg.screenshot({path: path.join(shots, "cari-137-" + width + ".png"), fullPage: true});
    log(overflow <= 0 && errs.length === 0, tag + "#137 yazma yetkili: taşma ve hata yok " + JSON.stringify({overflow, errs: errs.slice(0, 2)}));
    await ctx.close();
    // Salt okunur üye: aynı liste ve fatura durumu; kart alanları kapalı, ödeme ve ters kayıt düğmesi yok.
    const ro = await pageFor(viewer);
    await ro.pg.goto(url.href + "#cari");
    await ro.pg.locator(".cari-row", {hasText: "Cari Tedarik"}).click();
    const rbox = ro.pg.locator(".cari-account");
    await rbox.locator(".cari-invoices li", {hasText: "F-137"}).getByText("Kapandı").waitFor();
    const roState = {pay: await ro.pg.getByRole("button", {name: /Yeni cari|Ödeme gir|İade gir/}).count(), other: await rbox.getByRole("button", {name: /Ters kayıt|Kartı kaydet/}).count(),
      disabled: await rbox.locator(".cari-card").evaluate(f => f.disabled), history: await rbox.locator(".cari-payments li").count(),
      notice: await ro.pg.locator(".access-readonly").count(), overflow: await ro.pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      errs: ro.errs.slice(0, 2)};
    log(roState.pay === 0 && roState.other === 0 && roState.disabled && roState.history === 2 && roState.notice === 1 && roState.overflow <= 0 && roState.errs.length === 0,
      tag + "#137 salt okunur üye: aynı bakiye ve geçmiş, kayıt düğmesi yok " + JSON.stringify(roState));
    await ro.ctx.close();
  }
  // #142 inceleme 4990985201: satıcı varsayılan vadesi PDF'den tanınan satıcıda, elle seçimde ve satıcı değişiminde aynı kural; elle girilen vade korunur.
  {
    const t0 = Date.now();
    for (const [name, key, tax, due] of [["Vadeli Tedarik", "vadeli tedarik", "1112223334", 30], ["Kırkbeş Tedarik", "kirkbes tedarik", null, 45], ["Vadesiz Tedarik", "vadesiz tedarik", null, null]])
      await db.prepare("INSERT OR IGNORE INTO suppliers (owner,id,name,name_key,tax_no,created_at,due_days,note) VALUES (?,?,?,?,?,?,?,'')").bind("qa-owner", crypto.randomUUID(), name, key, tax, t0, due).run();
    for (const width of [360, 390, 1280]) {
      const tag = `[${width}] `;
      const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: width < 700,
        extraHTTPHeaders: {"oai-authenticated-user-email": "panel-owner@example.test", "oai-authenticated-user-id": "qa"}});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage(), errs = [];
      pg.on("pageerror", e => errs.push(String(e)));
      const f = value => ({value, sure: true, page: 1});
      readerReply = {supplierName: f("Vadeli Tedarik"), supplierTaxNo: f("1112223334"), invoiceNo: f("VADE-" + width), invoiceDate: f("2026-12-19"), currency: f("TRY"),
        stockNetTotal: f("100.00"), warnings: [], lines: [{kind: "stock", name: "Deneme ürünü", code: "", unit: "ADET", quantity: 1, netTotal: "100.00", vatRate: 20, sure: true, page: 1, note: ""}]};
      await pg.goto(url.href + "#satin-alma");
      const pp = pg.locator(".purchase-panel");
      await pp.first().waitFor({timeout: 30_000});
      await pp.locator(".doc-slot input[type=file]").first().setInputFiles({name: "vade.pdf", mimeType: "application/pdf", buffer: textInvoicePdf([["Fatura VADE"]])});
      await pp.locator("p.notice.success", {hasText: "PDF okundu"}).waitFor({timeout: 30_000});
      const days = pp.getByRole("spinbutton", {name: "Vade günü"}), date = pp.getByLabel("Vade tarihi"), supplier = pp.locator("#purchase-supplier");
      const state = async () => [await supplier.locator("option:checked").textContent(), await days.inputValue(), await date.inputValue()];
      const fromPdf = await state();
      // Kaydedilen taslak da PDF'den gelen satıcının varsayılan vadesini taşır.
      const stored = await db.prepare("SELECT due_days AS d, due_date AS t FROM purchase_invoices WHERE owner='qa-owner' AND invoice_no=?").bind("VADE-" + width).first();
      await supplier.selectOption({label: "Kırkbeş Tedarik"});
      const changed = await state();
      await supplier.selectOption({label: "Vadesiz Tedarik"});
      const none = await state();
      await supplier.selectOption({label: "Vadeli Tedarik · 1112223334"});
      const manualPick = await state();
      await days.fill("10");
      await supplier.selectOption({label: "Kırkbeş Tedarik"});
      const kept = await state();
      log(JSON.stringify(fromPdf) === JSON.stringify(["Vadeli Tedarik · 1112223334", "30", "2027-01-18"]) && JSON.stringify(changed.slice(1)) === JSON.stringify(["45", "2027-02-02"])
        && JSON.stringify(none.slice(1)) === JSON.stringify(["", ""]) && JSON.stringify(manualPick.slice(1)) === JSON.stringify(["30", "2027-01-18"])
        && JSON.stringify(kept.slice(1)) === JSON.stringify(["10", "2026-12-29"]) && stored.d === 30 && stored.t === "2027-01-18" && errs.length === 0,
        tag + "#142 varsayılan vade: PDF'den tanınan satıcı 30, satıcı değişince 45, varsayılansız satıcıda boş, elle seçimde 30, elle girilen 10 gün korunur "
          + JSON.stringify({fromPdf, changed, none, manualPick, kept, stored}));
      // #142 inceleme 4991516986: PDF'deki farklı fatura tarihi "Okunanı kullan" ile kabul edilince vade elle tarih değişikliğiyle aynı
      // yoldan yeniden hesaplanır: gün kaynağında tarih, tarih kaynağında gün güncellenir. Okunan tarih 20.12.2026, girilen 19.12.2026.
      for (const basis of ["days", "date"]) {
        readerReply = {supplierName: f("Vadeli Tedarik"), supplierTaxNo: f("1112223334"), invoiceNo: f("OKU-" + basis + "-" + width), invoiceDate: f("2026-12-20"), currency: f("TRY"),
          stockNetTotal: f("100.00"), warnings: [], lines: [{kind: "stock", name: "Deneme ürünü", code: "", unit: "ADET", quantity: 1, netTotal: "100.00", vatRate: 20, sure: true, page: 1, note: ""}]};
        await pg.goto(url.href + "#satin-alma");
        await pg.reload();
        const p2 = pg.locator(".purchase-panel");
        await p2.first().waitFor({timeout: 30_000});
        await p2.getByLabel(/^Fatura tarihi/).fill("2026-12-19");
        if (basis === "days") await p2.getByRole("spinbutton", {name: "Vade günü"}).fill("30");
        else await p2.getByLabel("Vade tarihi").fill("2027-01-18");
        const before2 = [await p2.getByRole("spinbutton", {name: "Vade günü"}).inputValue(), await p2.getByLabel("Vade tarihi").inputValue()];
        await p2.locator(".doc-slot input[type=file]").first().setInputFiles({name: "oku.pdf", mimeType: "application/pdf", buffer: textInvoicePdf([["Fatura OKU " + basis]])});
        const use = p2.locator(".read-conflicts li", {hasText: "Fatura tarihi"}).getByRole("button", {name: "Okunanı kullan"});
        await use.waitFor({timeout: 30_000});
        if (width < 700) await use.tap(); else await use.click();
        await pg.waitForFunction(() => document.querySelector("input[type=date]")?.value === "2026-12-20" || [...document.querySelectorAll("input[type=date]")].some(i => i.value === "2026-12-20"));
        const after2 = [await p2.getByLabel(/^Fatura tarihi/).inputValue(), await p2.getByRole("spinbutton", {name: "Vade günü"}).inputValue(), await p2.getByLabel("Vade tarihi").inputValue()];
        const want = basis === "days" ? ["2026-12-20", "30", "2027-01-19"] : ["2026-12-20", "29", "2027-01-18"];
        log(JSON.stringify(before2) === JSON.stringify(["30", "2027-01-18"]) && JSON.stringify(after2) === JSON.stringify(want) && errs.length === 0,
          tag + "#142 PDF tarihi “Okunanı kullan” ile kabul edildi; vade " + (basis === "days" ? "gün kaynağında tarih 19.01.2027" : "tarih kaynağında gün 29") + " oldu " + JSON.stringify({before2, after2}));
      }
      await ctx.close();
    }
    readerReply = null;
  }
  // #136 Doğrudan satış (gerçek Worker + D1): stok kaynağı sabit Fiziki envanter, ürün fiziki katalogdan; 10 → 8 bir kez düşer, iki bağlı
  // ilanın hedefi 8, bağsız ilan etkilenmez. Mağaza durumları ayrı: A eşitlendi (mağaza 8 bildirir), B hata verir.
  // #141 inceleme 4990985142: makbuz teyidi `?saleSync=` ile; sahip ve yalnız Doğrudan satış Yaz yetkili üye aynı teyidi görür,
  // üyede yeniden deneme düğmesi yok, genel mağaza/eşitleme uçları kapalı kalır.
  for (const width of [360, 390, 1280]) {
    const tag = `[${width}] `, user = "qa-136-" + width, member = user + "-satis", sku = "S136-" + width, t0 = Date.now();
    const listing = (id, q, s = sku) => ({id, sku: s, name: "Ürün 136", barcode: "", quantity: q, price: 100, currency: "TRY"});
    const shop = (label, products) => db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?) "
      + "ON CONFLICT(owner,channel,label) DO UPDATE SET snapshot=excluded.snapshot, revision=excluded.revision")
      .bind(user, "trendyol", label, "opaque-fixture", JSON.stringify({orders: [], products, partial: false}), t0, crypto.randomUUID()).run();
    const syncRow = (account, state, detail) => db.prepare("INSERT INTO stock_sync_stores (owner,channel,account,state,detail,updated_at,retry_at,batch) VALUES (?,?,?,?,?,?,0,NULL) "
      + "ON CONFLICT(owner,channel,account) DO UPDATE SET state=excluded.state, detail=excluded.detail, updated_at=excluded.updated_at")
      .bind(user, "trendyol", account, state, detail, Date.now()).run();
    await shop("A136", [listing("LA", 10), listing("LU", 5, "BAGSIZ-136")]);
    await shop("B136", [listing("LB", 10)]);
    const card = crypto.randomUUID();
    await db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(user, card, crypto.randomUUID(), sku, "Ürün 136", "", 10, t0, 15000, 5000).run();
    await db.prepare("INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(user, crypto.randomUUID(), member + "@example.test", member, "active", JSON.stringify({"dogrudan-satis": "write"}), crypto.randomUUID(), t0, user, t0, user, t0).run();
    const open = async who => {
      const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: width < 700,
        extraHTTPHeaders: {"oai-authenticated-user-email": who + "@example.test", "oai-authenticated-user-id": who}});
      await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
      const pg = await ctx.newPage(), errs = [], calls = [];
      pg.on("pageerror", e => errs.push(String(e)));
      pg.on("request", r => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) calls.push(r.method() + " " + u.pathname + u.search); });
      await pg.goto(url.href + "#dogrudan-satis");
      return {ctx, pg, errs, calls};
    };
    const sell = async (pg, units) => {
      const line = pg.getByRole("group", {name: "Satış satırı 1"});
      await line.waitFor();
      await pickSaleProduct(line, sku);
      await line.getByRole("spinbutton", {name: "Adet"}).fill(String(units));
      await pg.getByRole("button", {name: "Kaydet ve stoktan düş"}).click();
      await pg.locator(".direct-success").waitFor();
    };
    // Sahip: 10 → 8.
    const o = await open(user);
    const line1 = o.pg.getByRole("group", {name: "Satış satırı 1"});
    await line1.getByRole("combobox", {name: "Ürün"}).click();
    await line1.getByRole("option").filter({hasText: sku}).waitFor();
    const opts = (await line1.getByRole("option").allInnerTexts()).map(squash);
    log(await o.pg.getByRole("combobox", {name: "Stok kaynağı"}).count() === 0 && squash(await o.pg.locator(".direct-source-value").textContent()) === "Fiziki envanter"
      && opts.includes("Ürün 136 " + sku + " · 10 adet") && !opts.some(x => /BAGSIZ|A136|B136/.test(x)),
      tag + "#136 stok kaynağı sabit Fiziki envanter; seçenekler fiziki katalog " + JSON.stringify(opts));
    await sell(o.pg, 2);
    const read = pg => pg.evaluate(async () => (await (await fetch("/api/direct-sales")).json()).panel);
    const panel = await read(o.pg);
    const ss = (p, k) => p.storeStock[JSON.stringify(["trendyol", ...k])];
    log(panel.products.find(p => p.id === card).quantity === 8 && ss(panel, ["A136", "LA"]).quantity === 8 && ss(panel, ["B136", "LB"]).quantity === 8
      && ss(panel, ["A136", "LU"]).linked === false && ss(panel, ["A136", "LU"]).quantity === null && panel.orders.length === 1,
      tag + "#136 fiziki 10 → 8; iki bağlı ilan hedefi 8; bağsız ilan fiziki adet almaz");
    // Mağaza A yazımı tamamladı (8 bildiriyor), B reddetti; sonuç D1'deki eşitleme kaydından okunur.
    await shop("A136", [listing("LA", 8), listing("LU", 5, "BAGSIZ-136")]);
    await syncRow("A136", "matched", "1 ilanın stoğu fiziki adetle eşleşiyor.");
    await syncRow("B136", "error", "Mağaza bazı stok güncellemelerini reddetti.");
    const box = o.pg.locator(".direct-sync");
    const seen = await Promise.all([box.locator('li[data-state="done"]', {hasText: "A136"}).waitFor({timeout: 20_000}),
      box.locator('li[data-state="failed"]', {hasText: "B136"}).waitFor({timeout: 20_000})]).then(() => true, () => false);
    const items = (await box.locator("li").allInnerTexts()).map(squash);
    log(seen && items.length === 2 && /Eşitlendi/.test(items[0]) && /Eşitleme başarısız/.test(items[1]) && await box.getByRole("button", {name: "Eşitlemeyi yeniden dene"}).count() === 1,
      tag + "#136 sahip: mağaza bazında durum A eşitlendi, B hata; yeniden deneme var " + JSON.stringify(items));
    const overflow = await o.pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await box.scrollIntoViewIfNeeded();
    await o.pg.screenshot({path: path.join(shots, "dogrudan-satis-136-" + width + ".png")});
    log((await read(o.pg)).products.find(p => p.id === card).quantity === 8 && overflow <= 0 && o.errs.length === 0,
      tag + "#136 mağaza hatası satışı geri almaz; tek satış, taşma yok, hata yok " + JSON.stringify({overflow, errs: o.errs.slice(0, 2)}));
    await o.ctx.close();
    // Yalnız Doğrudan satış Yaz yetkili üye: 8 → 7; makbuzda iki bağlı mağaza teyidi (yeniden deneme yok); genel uçlar çağrılmaz.
    const m = await open(member);
    await sell(m.pg, 1);
    const mbox = m.pg.locator(".direct-sync");
    await mbox.locator("li", {hasText: "A136"}).waitFor({timeout: 20_000});
    const before = (await mbox.locator("li").allInnerTexts()).map(squash);
    await shop("A136", [listing("LA", 7), listing("LU", 5, "BAGSIZ-136")]);
    await shop("B136", [listing("LB", 7)]);
    await syncRow("A136", "matched", "1 ilanın stoğu fiziki adetle eşleşiyor.");
    await syncRow("B136", "matched", "1 ilanın stoğu fiziki adetle eşleşiyor.");
    const done = await mbox.locator('[data-sale-sync="done"]').or(m.pg.locator('.direct-sync[data-sale-sync="done"]')).first().waitFor({timeout: 20_000}).then(() => true, () => false);
    const after = (await mbox.locator("li").allInnerTexts()).map(squash);
    const forbidden = m.calls.filter(c => /\/api\/stock-sync|\/api\/channels/.test(c) && !c.startsWith("GET /api/channels"));
    const ownerView = (await db.prepare("SELECT received_units AS r FROM direct_products WHERE id=?").bind(card).first()).r;
    log(done && before.length === 2 && before.every(t => /henüz çalışmadı/.test(t)) && after.length === 2 && after.every(t => /Eşitlendi/.test(t))
      && await mbox.getByRole("button", {name: /yeniden dene|durumunu kontrol et/i}).count() === 0 && forbidden.length === 0 && m.calls.some(c => c.includes("saleSync=")) && m.errs.length === 0,
      tag + "#141 yalnız Doğrudan satış Yaz yetkili üye: makbuzda iki bağlı mağaza teyidi (önce çalışmadı → eşitlendi), yeniden deneme yok, eşitleme ucu çağrılmadı "
        + JSON.stringify({before, after, forbidden, received: ownerView}));
    const memberOverflow = await m.pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await m.pg.screenshot({path: path.join(shots, "dogrudan-satis-141-uye-" + width + ".png")});
    log(memberOverflow <= 0, tag + "#141 üye makbuzu taşma yok " + memberOverflow);
    await m.ctx.close();
  }
  // #139 Piyasa Analizi: yazdıkça kendi ürün önerisi (gerçek Worker + D1 kataloğu). Yazarken piyasa sorgusu yok; seçim Kendi ürünüm bağını
  // kurar (dokunma 360/390, klavye 1280); tam barkod doğru varyant; metin değişince bağ kalkar; eşleşmesiz sorgu Ara ile; geciken yanıt yeni seçime bağlanmaz.
  for (const width of [360, 390, 1280]) {
    const tag = `[${width}] `, user = "qa-139-" + width, t0 = Date.now(), ids = {};
    for (const [key, name, sku, barcode, content] of [["k5", "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)", "0105-0001-18-PAK5", "8690000000501", 5],
      ["k10", "Metal Gövdeli Maket Bıçağı 18 mm (10'lu Paket)", "0105-0001-18-PAK10", "8690000000510", 10]]) {
      ids[key] = crypto.randomUUID();
      await db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(user, ids[key], crypto.randomUUID(), sku, name, barcode, 4, t0, 9000, 5000).run();
      await db.prepare("INSERT INTO product_skus (owner,product_id,model_id,variant_key,axis_values,unit,content,status,revision,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(user, ids[key], crypto.randomUUID(), crypto.randomUUID(), "{}", "PAK", content, "ok", crypto.randomUUID(), t0).run();
    }
    const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: width < 700,
      extraHTTPHeaders: {"oai-authenticated-user-email": user + "@example.test", "oai-authenticated-user-id": user}});
    await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const pg = await ctx.newPage(), errs = [], posts = [];
    pg.on("pageerror", e => errs.push(String(e)));
    let delay = 0;
    const result = query => ({query, kind: /^\d+$/.test(query) ? "barcode" : "text", provider: "serpapi-google-shopping", checkedAt: Date.now(), currency: "TRY",
      reference: {storage: null, measures: [], pack: 1, condition: "new", productId: null}, modelCheck: "verified", alternatives: [], offers: [], winnerId: null});
    await pg.route("**/api/market", async route => {
      if (route.request().method() !== "POST") return route.continue();
      const body = JSON.parse(route.request().postData() || "{}");
      posts.push(body);
      if (delay) await new Promise(r => setTimeout(r, delay));
      await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({result: result(body.query)})}).catch(() => {});
    });
    await pg.goto(url.href + "#piyasa");
    const input = pg.locator("#market-query"), list = pg.getByRole("listbox", {name: "Kendi ürünlerim"});
    const linked = () => pg.$eval("#market-product", s => s.selectedIndex > 0 ? s.options[s.selectedIndex].textContent : "");
    const choose = async option => { if (width < 700) await option.tap(); else await option.click(); };
    await input.click();
    await input.pressSequentially("maket", {delay: 30});
    const five = list.getByRole("option").filter({hasText: "5'li paket"}).first();
    await five.waitFor();
    const labels = (await list.getByRole("option").allInnerTexts()).map(squash);
    if (width < 700) await choose(five);
    else { const idx = labels.findIndex(l => /5'li paket/.test(l)); for (let i = 0; i <= idx; i++) await input.press("ArrowDown"); await input.press("Enter"); }
    const linked5 = await linked(), text5 = await input.inputValue();
    log(labels.some(l => /Metal Gövdeli Maket Bıçağı 18 mm \(5'li Paket\) · 5'li paket/.test(l) && /0105-0001-18-PAK5/.test(l)) && /PAK5/.test(linked5)
      && text5 === "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)" && posts.length === 0,
      tag + "#139 “maket” → 18 mm 5'li paket önerisi; " + (width < 700 ? "dokunarak" : "klavyeyle") + " seçildi, Kendi ürünüm bağı kuruldu, piyasa sorgusu yok " + JSON.stringify({labels: labels.slice(0, 2), linked5, posts: posts.length}));
    await pg.getByRole("button", {name: "Ara", exact: true}).click();
    await pg.locator("#market-advice-title").waitFor();
    log(posts.length === 1 && posts[0].productId === ids.k5 && posts[0].query === text5, tag + "#139 Ara: bağlı kartla tek piyasa sorgusu " + JSON.stringify(posts[0]));
    // Tam barkod doğru varyantı en üstte bulur; seçimde barkod korunur.
    await input.fill("");
    await input.pressSequentially("8690000000510", {delay: 10});
    const top = squash(await list.getByRole("option").first().innerText());
    await choose(list.getByRole("option").first());
    log(/10'lu paket/.test(top) && /Tam eşleşme/.test(top) && /PAK10/.test(await linked()) && await input.inputValue() === "8690000000510" && posts.length === 1,
      tag + "#139 tam barkod 10'lu varyantı buldu; bağ kuruldu " + top);
    // Metin değişince bağ yeniden denetlenir ve kalkar; eşleşmesiz sorgu Ara ile serbest arama.
    await input.fill("Zzqx genel ürün");
    const unlinked = await linked(), none = await list.count();
    await pg.getByRole("button", {name: "Ara", exact: true}).click();
    await pg.waitForFunction(n => document.querySelector(".market-summary")?.textContent?.includes(n), "Zzqx genel ürün");
    log(unlinked === "" && none === 0 && posts.length === 2 && posts[1].productId === undefined && await pg.locator("#market-advice-title").count() === 0,
      tag + "#139 metin değişince bağ kalktı; eşleşmesiz sorgu Ara ile bağsız çalıştı " + JSON.stringify(posts[1]));
    // Geciken yanıt: 5'li için Ara, yanıt beklerken 10'lu seçilir; gelen sonuç 10'luya bağlanmaz (kart gösterilmez).
    delay = 1500;
    await input.fill("");
    await input.pressSequentially("maket", {delay: 10});
    await choose(list.getByRole("option").filter({hasText: "5'li paket"}).first());
    await pg.getByRole("button", {name: "Ara", exact: true}).click();
    await input.fill("");
    await input.pressSequentially("8690000000510", {delay: 10});
    await choose(list.getByRole("option").first());
    await pg.waitForFunction(() => document.querySelector(".market-summary")?.textContent?.includes("5'li Paket"), null, {timeout: 10_000});
    delay = 0;
    const stale = await pg.locator("#market-advice-title").count(), linkedAfter = await linked();
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await input.fill("");
    await input.pressSequentially("maket", {delay: 10});
    await list.getByRole("option").first().waitFor();
    await pg.screenshot({path: path.join(shots, "piyasa-oneri-139-" + width + ".png")});
    // #143 inceleme 4990985251: açılır listeden (Kendi ürünüm) seçim de yalnız bağı kurar: seçimde dış piyasa isteği 0, Ara ile 1.
    // Açık "Barkodla ara" eylemi korunur ve bağlı kartla tek istek gönderir.
    await input.press("Escape");
    const n0 = posts.length;
    const value5 = await pg.$eval("#market-product", (sel, code) => [...sel.options].find(o => o.textContent.includes(code))?.value, "0105-0001-18-PAK5");
    await pg.locator("#market-product").selectOption(value5);
    const dropLinked = await linked(), dropText = await input.inputValue(), dropCalls = posts.length - n0;
    await pg.getByRole("button", {name: "Ara", exact: true}).click();
    for (let i = 0; i < 100 && posts.length < n0 + 1; i++) await pg.waitForTimeout(50);
    const araCalls = posts.length - n0, araBody = posts.at(-1);
    await pg.getByRole("button", {name: "Barkodla ara (8690000000501)"}).click();
    for (let i = 0; i < 100 && posts.length < n0 + 2; i++) await pg.waitForTimeout(50);
    const barcodeBody = posts.at(-1);
    log(/PAK5/.test(dropLinked) && dropText === "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)" && dropCalls === 0 && araCalls === 1 && araBody.productId === ids.k5
      && posts.length === n0 + 2 && barcodeBody.query === "8690000000501" && barcodeBody.productId === ids.k5,
      tag + "#143 açılır listeden seçim: bağ kuruldu, seçimde dış istek 0, Ara ile 1; Barkodla ara bağlı kartla 1 istek " + JSON.stringify({dropCalls, araCalls, araBody, barcodeBody}));
    log(stale === 0 && /PAK10/.test(linkedAfter) && posts.at(-1).productId === ids.k5 && overflow <= 0 && errs.length === 0,
      tag + "#139 geciken 5'li yanıtı 10'lu seçime bağlanmadı; taşma ve hata yok " + JSON.stringify({stale, linkedAfter, overflow, errs: errs.slice(0, 2)}));
    await ctx.close();
  }
  // #140 Siparişler: Yıl seç ve Özel tarih aralığı (gerçek Worker + D1 sipariş geçmişi). 1–31 Mart 2026 + Trendyol, iki sınır, iki mağazada
  // aynı numara, ters aralık, yıl 2026, hiç arşivlenmemiş ve kısmi dönem; liste, sayaç ve CSV aynı kayıtlar. 360/390/1280.
  for (const width of [360, 390, 1280]) {
    const tag = `[${width}] `, user = "qa-140-" + width, t0 = Date.now(), ts = iso => Date.parse(iso + "+03:00");
    // Güncel mağaza kaydı yalnız TRY: son 14 günde iki sipariş (Genel Bakış bağlantısı için); arşivde Mart'ta ayrıca USD sipariş.
    const recent = (id, number, daysAgo) => ({id, number, channel: "trendyol", at: t0 - daysAgo * 86_400_000, status: "delivered", amount: 100, currency: "TRY",
      raw: "Delivered", title: "Kupa " + number, sku: "SKU-140", lines: [{id: id + "-l", name: "Kupa", sku: "SKU-140", currency: "TRY", ordered: 1, units: 1, sales: 100, shippedValue: 100}]});
    for (const label of ["A140", "B140"]) await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)")
      .bind(user, "trendyol", label, "opaque-fixture", JSON.stringify({orders: label === "A140" ? [recent("pkg-r10", "REC-10", 10), recent("pkg-r1", "REC-1", 1)] : [], products: [], partial: false}), t0, crypto.randomUUID()).run();
    const hist = [["A140", "pkg-dec", "DEC-31", "2025-12-31T23:59:00"], ["A140", "pkg-jan", "JAN-01", "2026-01-01T00:00:00"], ["A140", "pkg-feb", "FEB-28", "2026-02-28T23:59:00"],
      ["A140", "pkg-m1", "SAME-140", "2026-03-01T00:00:00"], ["B140", "pkg-m2", "SAME-140", "2026-03-15T12:00:00"], ["A140", "pkg-m3", "MAR-31", "2026-03-31T23:59:00"],
      ["A140", "pkg-apr", "APR-01", "2026-04-01T00:00:00"], ["A140", "pkg-usd", "USD-MAR", "2026-03-20T10:00:00", "USD"]];
    for (const [account, id, number, iso, currency = "TRY"] of hist) await db.prepare("INSERT INTO order_history (owner,channel,account,order_id,currency,ordered_at,status,payload,seen_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(user, "trendyol", account, id, currency, ts(iso), "delivered", JSON.stringify({id, number, channel: "trendyol", at: ts(iso), status: "delivered", amount: 100, currency,
        raw: "Delivered", title: "Kupa " + number, sku: "SKU-140", lines: [{id: id + "-l", name: "Kupa", sku: "SKU-140", currency: "TRY", ordered: 1, units: 1, sales: 100, shippedValue: 100}]}), t0).run();
    for (const [account, from] of [["A140", "2025-12-01T00:00:00"], ["B140", "2026-03-10T00:00:00"]]) await db.prepare("INSERT INTO order_history_windows (owner,channel,account,synced_at,window_start,partial) VALUES (?,?,?,?,?,?)")
      .bind(user, "trendyol", account, ts("2026-04-05T00:00:00"), ts(from), 0).run();
    const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: width < 700, acceptDownloads: true,
      extraHTTPHeaders: {"oai-authenticated-user-email": user + "@example.test", "oai-authenticated-user-id": user}});
    await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const pg = await ctx.newPage(), errs = [];
    pg.on("pageerror", e => errs.push(String(e)));
    await pg.goto(url.href + "#siparisler");
    const group = pg.getByRole("group", {name: "Sipariş dönemi"});
    await group.getByRole("button", {name: "Özel tarih aralığı"}).click();
    const startIn = group.getByLabel("Başlangıç"), endIn = group.getByLabel("Bitiş");
    await startIn.fill("2026-03-01");
    await endIn.fill("2026-03-31");
    const notice = pg.locator("[data-period-state]");
    await pg.locator('[data-period-state="partial"]').waitFor();
    await pg.getByRole("group", {name: "Satış kanalı"}).getByRole("button", {name: /Trendyol/}).click();
    const rowsNow = async () => (await pg.locator("tr.order-row").allInnerTexts()).map(squash);
    const march = await rowsNow();
    const counter = squash(await pg.locator(".order-filters [role=status]").textContent());
    const [download] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", {name: "CSV indir"}).click()]);
    const csv = (await readFile(await download.path(), "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/).slice(1);
    const numbers = rows => rows.map(r => (r.match(/(SAME-140|MAR-31|FEB-28|APR-01|JAN-01|DEC-31|USD-MAR|REC-10|REC-1)/) ?? [""])[0]).sort();
    log(JSON.stringify(numbers(march)) === JSON.stringify(["MAR-31", "SAME-140", "SAME-140"]) && counter === "3 kayıt" && csv.length === 3
      && JSON.stringify(numbers(csv)) === JSON.stringify(numbers(march)) && csv.some(l => l.includes("A140") && l.includes("SAME-140")) && csv.some(l => l.includes("B140") && l.includes("SAME-140"))
      && /B140 \(9 gün eksik\)/.test(squash(await notice.textContent())),
      tag + "#140 1–31 Mart + Trendyol: iki sınır dahil, iki mağazada aynı numara; liste = sayaç = CSV; kısmi arşiv (B 9 gün) " + JSON.stringify({march: numbers(march), counter, csv: csv.length}));
    await endIn.fill("2026-02-01");
    await pg.locator('[data-period-state="invalid"]').waitFor();
    log(/sonra olamaz/.test(squash(await notice.textContent())) && (await rowsNow()).length === 0, tag + "#140 ters tarih aralığı uyarılır, kayıt gösterilmez");
    await group.getByRole("button", {name: "Yıl seç"}).click();
    await group.getByLabel("Yıl").selectOption("2026");
    await pg.locator('[data-period-state="partial"]').waitFor();
    const year = numbers(await rowsNow());
    log(["APR-01", "FEB-28", "JAN-01", "MAR-31", "SAME-140"].every(n => year.includes(n)) && year.filter(n => n === "SAME-140").length === 2 && !year.includes("DEC-31") && !year.includes("USD-MAR"),
      tag + "#140 yıl 2026: 1 Ocak dahil, 31.12.2025 hariç; TRY kapsamı " + JSON.stringify(year));
    await group.getByRole("button", {name: "Özel tarih aralığı"}).click();
    await startIn.fill("2024-01-01");
    await endIn.fill("2024-01-31");
    await pg.locator('[data-period-state="none"]').waitFor();
    log(/hiç arşivlenmemiş/.test(squash(await notice.textContent())) && (await rowsNow()).length === 0, tag + "#140 hiç arşivlenmemiş dönem ayrı uyarılır");
    // #144 inceleme 4990985300: yalnız arşivde bulunan para birimi (USD) seçilebilir; liste, sayaç ve CSV aynı kapsam.
    await startIn.fill("2026-03-01");
    await endIn.fill("2026-03-31");
    await pg.locator('[data-period-state="partial"]').waitFor();
    const currency = pg.getByRole("combobox", {name: "Para birimi"});
    const options = await currency.locator("option").allTextContents();
    await currency.selectOption("USD");
    await pg.waitForFunction(() => /USD-MAR/.test(document.querySelector("tr.order-row")?.textContent ?? ""));
    const usdRows = numbers(await rowsNow()), usdCounter = squash(await pg.locator(".order-filters [role=status]").textContent());
    const [usdDownload] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", {name: "CSV indir"}).click()]);
    const usdCsv = (await readFile(await usdDownload.path(), "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/).slice(1);
    log(JSON.stringify(options) === JSON.stringify(["TRY", "USD"]) && JSON.stringify(usdRows) === JSON.stringify(["USD-MAR"]) && usdCounter === "1 kayıt"
      && usdCsv.length === 1 && /USD-MAR/.test(usdCsv[0]) && /USD/.test(usdCsv[0]),
      tag + "#144 yalnız arşivdeki USD seçilebilir; liste = sayaç = CSV " + JSON.stringify({options, usdRows, usdCounter, usdCsv: usdCsv.length}));
    await currency.selectOption("TRY");
    // #144 inceleme 4990985297: menüden Genel Bakış'a gidip menüden dönünce Siparişler'in bağımsız dönemi (Mart) korunur.
    const navTo = async id => { if (width < 700) { if (id !== "ozet" && id !== "siparisler") return; await pg.getByRole("navigation", {name: "Telefon menüsü"}).locator(`[href='#${id}']`).click(); }
      else await pg.locator(`nav[aria-label='Ana menü'] a[href='#${id}']`).click(); };
    await navTo("ozet");
    await pg.locator(".metric").first().waitFor();
    await navTo("siparisler");
    await pg.locator('[data-period-state="partial"]').waitFor();
    const keptMarch = numbers(await rowsNow());
    log(await group.getByRole("button", {name: "Özel tarih aralığı"}).getAttribute("aria-pressed") === "true" && await startIn.inputValue() === "2026-03-01"
      && JSON.stringify(keptMarch) === JSON.stringify(["MAR-31", "SAME-140", "SAME-140"]), tag + "#144 menüden dönüşte bağımsız dönem korunur " + JSON.stringify(keptMarch));
    // Genel Bakış'ta Son 14 gün seçiliyken Sipariş sayısı → Siparişler gösterilen dönemi (Son 14 gün) açar; Mart filtresi taşınmaz.
    await navTo("ozet");
    await pg.locator(".period").getByRole("button", {name: "Son 14 gün"}).click();
    const shownCount = squash(await pg.locator(".metric", {hasText: "Sipariş sayısı"}).locator("strong").first().textContent());
    await pg.locator(".metric", {hasText: "Sipariş sayısı"}).click();
    await pg.locator("tr.order-row").first().waitFor();
    const fromOverview = numbers(await rowsNow());
    log(await group.getByRole("button", {name: "Son 14 gün"}).getAttribute("aria-pressed") === "true" && JSON.stringify(fromOverview) === JSON.stringify(["REC-1", "REC-10"])
      && shownCount === "2", tag + "#144 Genel Bakış Sipariş sayısı (Son 14 gün: " + shownCount + ") aynı dönemin siparişlerini açar " + JSON.stringify(fromOverview));
    // Kanal payı bağlantısı da gösterilen dönemi taşır.
    await group.getByRole("button", {name: "Özel tarih aralığı"}).click();
    await pg.locator('[data-period-state]').first().waitFor();
    await navTo("ozet");
    await pg.locator(".share-row").first().click();
    await pg.locator("tr.order-row").first().waitFor();
    log(await group.getByRole("button", {name: "Son 14 gün"}).getAttribute("aria-pressed") === "true" && JSON.stringify(numbers(await rowsNow())) === JSON.stringify(["REC-1", "REC-10"]),
      tag + "#144 kanal payı bağlantısı gösterilen dönemi açar");
    await group.getByRole("button", {name: "Özel tarih aralığı"}).click();
    await startIn.fill("2024-01-01");
    await endIn.fill("2024-01-31");
    await pg.locator('[data-period-state="none"]').waitFor();
    const clear = group.getByRole("button", {name: "Dönemi temizle"});
    const box = await clear.boundingBox(), inputBox = await startIn.boundingBox();
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await pg.screenshot({path: path.join(shots, "siparis-donem-140-" + width + ".png")});
    if (width < 700) await clear.tap(); else await clear.click();
    log(await group.getByRole("button", {name: "Son 7 gün"}).getAttribute("aria-pressed") === "true" && await pg.locator("[data-period-state]").count() === 0
      && overflow <= 0 && (width > 700 || (box.height >= 44 && inputBox.height >= 44)) && errs.length === 0,
      tag + "#140 tarih girişleri ve Dönemi temizle erişilebilir; temizleyince Son 7 gün; taşma ve hata yok " + JSON.stringify({overflow, clear: box && Math.round(box.height), input: inputBox && Math.round(inputBox.height), errs: errs.slice(0, 2)}));
    await ctx.close();
    // #144 inceleme 6428499830: yalnız Siparişler Görüntüle yetkili üye. Son 7 günde gördüğü sipariş tutarını Özel aralıkta (Mart)
    // ve Yıl 2026'da arşiv listesinde ve CSV'de de görür; Genel Bakış/Yönetim verisi istenmez.
    const sipUser = user + "-sip", sipNow = Date.now();
    await db.prepare("INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(user, crypto.randomUUID(), sipUser + "@example.test", sipUser, "active", JSON.stringify({siparisler: "view"}), crypto.randomUUID(), sipNow, user, sipNow, user, sipNow).run();
    const sctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: width < 700, acceptDownloads: true,
      extraHTTPHeaders: {"oai-authenticated-user-email": sipUser + "@example.test", "oai-authenticated-user-id": sipUser}});
    await sctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const sp = await sctx.newPage(), serrs = [], mgmt = [];
    sp.on("pageerror", e => serrs.push(String(e)));
    sp.on("response", r => { if (r.url().includes("/api/management")) mgmt.push([new URL(r.url()).search, r.status()]); });
    await sp.goto(url.href + "#siparisler");
    const sgroup = sp.getByRole("group", {name: "Sipariş dönemi"});
    const amountOf = async number => squash(await sp.locator("tr.order-row", {hasText: number}).first().locator("td.amount").textContent());
    await sp.locator("tr.order-row", {hasText: "REC-1"}).first().waitFor();
    const liveAmount = await amountOf("REC-1");
    const csvOf = async () => {
      const [dl] = await Promise.all([sp.waitForEvent("download"), sp.getByRole("button", {name: "CSV indir"}).click()]);
      const [head, ...lines] = (await readFile(await dl.path(), "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
      const sep = head.includes(";") ? ";" : ",", col = head.split(sep).map(h => h.replace(/"/g, "")).indexOf("Tutar");
      return lines.map(l => [(l.match(/(SAME-140|MAR-31|FEB-28|APR-01|JAN-01)/) ?? [""])[0], l.split(sep)[col]]);
    };
    await sgroup.getByRole("button", {name: "Özel tarih aralığı"}).click();
    await sgroup.getByLabel("Başlangıç").fill("2026-03-01");
    await sgroup.getByLabel("Bitiş").fill("2026-03-31");
    await sp.locator('[data-period-state="partial"]').waitFor();
    await sp.locator("tr.order-row", {hasText: "MAR-31"}).first().waitFor();
    const marchAmounts = [await amountOf("MAR-31"), await amountOf("SAME-140")], marchCsv = await csvOf();
    await sgroup.getByRole("button", {name: "Yıl seç"}).click();
    await sgroup.getByLabel("Yıl").selectOption("2026");
    await sp.locator("tr.order-row", {hasText: "JAN-01"}).first().waitFor();
    const yearAmount = await amountOf("JAN-01"), yearCsv = await csvOf();
    const csvOk = rows => rows.length > 0 && rows.every(([, v]) => Number(String(v).replace(/"/g, "")) === 100);
    log(/100/.test(liveAmount) && marchAmounts.every(a => a === liveAmount) && yearAmount === liveAmount && csvOk(marchCsv) && marchCsv.length === 3 && csvOk(yearCsv)
      && mgmt.every(([q]) => !q.includes("view=history") || q.includes("scope=orders")) && mgmt.every(([q]) => !q.includes("view=cockpit"))
      && mgmt.some(([q, st]) => q.includes("scope=orders") && st === 200) && serrs.length === 0,
      tag + "#144 yalnız Siparişler Görüntüle üye: Son 7 gün tutarı (" + liveAmount + ") Özel aralık ve Yıl arşiv listesinde ve CSV'de aynı "
      + JSON.stringify({marchAmounts, yearAmount, marchCsv, yearCsv: yearCsv.length, mgmt}));
    await sctx.close();
  }
  await browser.close();
  log(outbound.length === 0, "sağlayıcıya dış istek yok " + JSON.stringify(outbound.slice(0, 3)));
} finally {
  await mf.dispose();
}
const failed = results.filter(ok => !ok).length;
console.log(`${results.length - failed}/${results.length} denetim geçti. Ekran görüntüleri: ${shots}`);
process.exit(failed ? 1 : 0);
