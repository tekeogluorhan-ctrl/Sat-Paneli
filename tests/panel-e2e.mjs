// Yerel üretim tarayıcı denetimi (#50, PR #51): derlenmiş Worker (`dist/server`) ve istemci (`dist/client`) Miniflare ile,
// sentetik iki Trendyol mağazası (4101, 4102) ve boş D1 üzerinde çalışır; Playwright 1280 ve 360 px'te Yönetim Raporu →
// Hakediş akışını dener. Sağlayıcıya ve dış adreslere istek gitmez. Önce `npm run build` gerekir.
// Denetimler:
// - Hakediş açılışı, dosya seçimi, karşılaştırma, banka girdisi ve mağaza değişimi `/api` isteği, komisyon sabitlemesi
//   veya D1 değişikliği üretmez; satıcı kimliği = Connected.label; ₺800 / ₺800 / ₺790 → −₺10,00 Tutar farklı.
// - PR #51 4808122929: Ürünler ve stok'un 30 sn'lik `GET /api/channels` yenilemesi Hakediş açıkken dönerse rapor/pin isteği
//   başlamaz; Kârlılık'a dönülünce mevcut yükleme bir kez çalışır, aynı aktarımla görünüm değişimi yeniden yüklemez.
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, Response } from "miniflare";

const root = fileURLToPath(new URL("../", import.meta.url));
const { chromium } = createRequire(import.meta.url)("playwright");
const server = path.join(root, "dist/server");
const modules = (await readdir(server, {recursive: true})).filter(p => p.endsWith(".js") && p !== "index.js" && !p.startsWith("."));
const outbound = [];
const mf = new Miniflare({
  modules: ["index.js", ...modules].map(file => ({type: "ESModule", path: path.join(server, file)})),
  modulesRoot: server, compatibilityDate: "2026-05-15", compatibilityFlags: ["nodejs_compat"],
  assets: {directory: path.join(root, "dist/client"), routerConfig: {has_user_worker: true}},
  bindings: {PANEL_OWNER_EMAIL: "panel-owner@example.test", PANEL_OWNER_ACCOUNT_ID: "qa-owner", CHANNEL_VAULT_KEY: Buffer.alloc(32, 7).toString("base64")},
  outboundService: async request => { outbound.push(request.method + " " + request.url); return new Response("blocked", {status: 502}); },
  d1Databases: ["DB"], cf: false, port: 0,
});
const results = [];
const log = (ok, message) => { results.push(ok); console.log((ok ? "PASS " : "FAIL ") + message); };
const squash = s => (s ?? "").replace(/\s+/g, " ").trim();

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
  await db.prepare("INSERT INTO market_checks (owner,physical_product_id,status,started_at,checked_at,query,total_minor,price_minor,shipping_minor,seller,link,note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind("qa-owner", cardId, "found", now - 3_600_000, now - 3_600_000, "8690000000207", 74900, 71900, 3000, "Mağaza A", "https://magaza.example/ev-207", null).run();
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
    const overflow98 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    log(overflow98 <= 0, tag + "#98 Satış fiyatları yatay taşma yok (" + overflow98 + ")");
    log(errors.length === 0, tag + "konsol ve sayfa hatası yok " + JSON.stringify(errors.slice(0, 3)));
    await context.close();
  }
  await browser.close();
  log(outbound.length === 0, "sağlayıcıya dış istek yok " + JSON.stringify(outbound.slice(0, 3)));
} finally {
  await mf.dispose();
}
const failed = results.filter(ok => !ok).length;
console.log(`${results.length - failed}/${results.length} denetim geçti.`);
process.exit(failed ? 1 : 0);
