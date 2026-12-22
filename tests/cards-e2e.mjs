// Ürün kartı, satış ve cari ekran testleri (#145 ve devamı): derlenmiş Worker ve istemci Miniflare ile, sentetik veri ve boş D1;
// Playwright 360, 390 (dokunma) ve 1280 px. Dış adrese istek gitmez. Önce `npm run build`.
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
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
  outboundService: async r => { outbound.push(r.method + " " + r.url); return new Response("blocked", {status: 502}); },
  d1Databases: ["DB"], r2Buckets: ["BUCKET"], cf: false, port: 0,
});
const results = [];
const log = (ok, message) => { results.push(ok); console.log((ok ? "PASS " : "FAIL ") + message); };
const squash = s => (s ?? "").replace(/\s+/g, " ").trim();
const shots = await mkdtemp(path.join(tmpdir(), "cards-e2e-shots-"));
let browser;
try {
  const url = await mf.ready, db = await mf.getD1Database("DB"), now = Date.now(), uuid = () => crypto.randomUUID();
  for (const name of (await readdir(path.join(root, "drizzle"))).filter(n => n.endsWith(".sql")).sort()) {
    const commands = (await readFile(path.join(root, "drizzle", name), "utf8")).split("--> statement-breakpoint").map(s => s.trim()).filter(Boolean);
    await db.batch(commands.map(sql => db.prepare(sql)));
  }
  browser = await chromium.launch();
  /** Oturumlu sayfa; `calls` yalnız yazma isteklerini tutar. */
  const open = async (user, width, hash) => {
    const ctx = await browser.newContext({viewport: {width, height: 900}, hasTouch: width < 700,
      extraHTTPHeaders: {"oai-authenticated-user-email": user + "@example.test", "oai-authenticated-user-id": user}});
    await ctx.route(u => u.hostname !== url.hostname, route => route.fulfill({status: 204, body: ""}));
    const pg = await ctx.newPage(), errs = [], writes = [];
    pg.on("pageerror", e => errs.push(String(e)));
    pg.on("request", r => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/") && r.method() !== "GET") writes.push(u.pathname + " " + (r.postData() ?? "").slice(0, 60)); });
    await pg.goto(url.href + hash);
    const read = route => pg.evaluate(async r => (await fetch("/api/" + r)).json(), route);
    const post = (route, body) => pg.evaluate(async ([r, b]) => { const x = await fetch("/api/" + r, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(b)});
      return {status: x.status, body: await x.json()}; }, [route, body]);
    const overflow = () => pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    return {ctx, pg, errs, writes, read, post, overflow};
  };
  const product = (user, sku, name, units, barcode = "") => { const id = uuid();
    return db.prepare("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(user, id, uuid(), sku, name, barcode, units, now, 15000, 5000).run().then(() => id); };

  for (const width of [360, 390, 1280]) {
    const tag = `[${width}] `, user = "kart-" + width;
    // ══ #145 Silme ve arşivleme ══════════════════════════════════════════════════════════════════════════════════
    const wrong = await product(user, "YANLIS", "Yanlış açılan kart", 0), used = await product(user, "KULLANILAN", "Kullanılan kart", 10);
    await db.prepare("INSERT INTO channels (owner,channel,label,secret,snapshot,synced_at,revision) VALUES (?,?,?,?,?,?,?)").bind(user, "trendyol", "4101", "opaque-fixture",
      JSON.stringify({partial: false, orders: [], products: [{id: "L1", title: "İlan", sku: "KULLANILAN", channel: "trendyol", quantity: 10, price: 100, currency: "TRY", category: "", active: true}]}), now, uuid()).run();
    const s = await open(user, width, "#urunler"), {pg} = s;
    const stock = pg.locator(".direct-stock"), row = name => stock.locator(".direct-stock-list li", {hasText: name});
    const menu = async (name, action) => { await row(name).locator("summary").click(); await row(name).getByRole("button", {name: action}).click(); };
    const dialog = pg.locator("dialog.card-removal-dialog");
    await row("Yanlış açılan kart").waitFor();
    s.writes.length = 0;
    await menu("Yanlış açılan kart", "Yanlış açılan kart kartını sil");
    await dialog.getByText("geri alınamaz").waitFor();
    log(s.writes.length === 0, tag + "#145 Sil onay penceresi açar; onaysız istek yok");
    await dialog.getByRole("button", {name: "Vazgeç"}).click();
    log(await row("Yanlış açılan kart").count() === 1, tag + "#145 Vazgeç kartı bırakır");
    await menu("Yanlış açılan kart", "Yanlış açılan kart kartını sil");
    await dialog.getByRole("button", {name: "Kalıcı sil"}).click();
    await stock.getByText("Yanlış açılan kart kartı silindi.").waitFor();
    log(await row("Yanlış açılan kart").count() === 0 && !(await s.read("direct-sales")).panel.products.some(p => p.id === wrong), tag + "#145 yanlış açılan kart onayla kalıcı silinir");
    await menu("Kullanılan kart", "Kullanılan kart kartını sil");
    await dialog.getByRole("button", {name: "Kalıcı sil"}).click();
    await dialog.getByText("Bu kart silinemez.").waitFor();
    const reasons = (await dialog.locator("li").allInnerTexts()).map(squash);
    await pg.screenshot({path: path.join(shots, "silinemez-" + width + ".png")});
    log(reasons.some(r => /Fiziki stok sıfır değil \(10\)/.test(r)) && reasons.some(r => /Mağaza ilanına bağlı/.test(r)) && await s.overflow() <= 0, tag + "#145 silinemeyen kartın nedenleri görünür " + JSON.stringify(reasons));
    await dialog.getByRole("button", {name: "Arşivle"}).click();
    await stock.getByText("Kullanılan kart arşivlendi.").waitFor();
    const archived = (await s.read("direct-sales")).panel.products.find(p => p.id === used);
    log(archived.archivedAt > 0 && archived.quantity === 10 && await row("Kullanılan kart").count() === 0, tag + "#145 aynı pencereden arşivlenir; stok 10 kalır, aktif listeden çıkar");
    const matrix = pg.locator(".inventory-product-meta", {hasText: "Arşivde"});
    log(await matrix.count() >= 1, tag + "#145 stoklu/ilanlı arşiv kartı envanterde Arşivde etiketiyle görünür");
    await stock.getByRole("button", {name: "Arşiv (1)"}).click();
    await row("Kullanılan kart").waitFor();
    const box = await stock.getByRole("button", {name: "Arşiv (1)"}).boundingBox();
    await stock.scrollIntoViewIfNeeded();
    await pg.screenshot({path: path.join(shots, "arsiv-" + width + ".png")});
    log(await row("Kullanılan kart").locator(".status-tag", {hasText: "Arşivde"}).count() === 1 && await row("Kullanılan kart").getByRole("button", {name: /stok ekle/}).count() === 0 && (width > 700 || box.height >= 44),
      tag + "#145 Arşiv görünümü; stok ekleme yok; dokunma yüksekliği " + Math.round(box.height));
    await menu("Kullanılan kart", "Kullanılan kart kartını arşivden çıkar");
    await dialog.getByRole("button", {name: "Arşivden çıkar"}).click();
    await row("Kullanılan kart").waitFor();
    log((await s.read("direct-sales")).panel.products.find(p => p.id === used).archivedAt === null, tag + "#145 arşivden çıkan kart yeniden aktif");
    log(!s.writes.some(w => /stock-sync|channels/.test(w)) && await s.overflow() <= 0 && s.errs.length === 0, tag + "#145 mağaza eşitleme isteği, taşma ve hata yok " + JSON.stringify(s.errs.slice(0, 2)));
    await s.ctx.close();
  }
  log(outbound.length === 0, "dış istek yok " + JSON.stringify(outbound.slice(0, 3)));
} catch (e) { log(false, "beklenmeyen hata: " + (e?.stack ?? e)); } finally {
  await browser?.close();
  await mf.dispose();
}
const failed = results.filter(ok => !ok).length;
console.log(`${results.length - failed}/${results.length} denetim geçti. Ekran görüntüleri: ${shots}`);
process.exit(failed ? 1 : 0);
