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

    // ══ #146 Doğrudan satışta aramalı ürün alanı ═════════════════════════════════════════════════════════════════
    const seller = "satis-" + width, touch = width < 700;
    const cup = await product(seller, "KUPA", "Seramik kupa", 10, "8690000000011"), big = await product(seller, "KUPA-XL", "Büyük İnce Kupa", 5, "8690000000028");
    await product(seller, "KUTU", "Kutu KUPA uyumlu", 4); await product(seller, "BITTI", "Stoğu biten ürün", 0, "8690000000035");
    const hidden = await product(seller, "GIZLI", "Arşivli kupa", 3);
    await db.prepare("UPDATE direct_products SET archived_at=? WHERE id=?").bind(now, hidden).run();
    const w = await open(seller, width, "#dogrudan-satis"), sale = w.pg;
    const line = n => sale.getByRole("group", {name: "Satış satırı " + n}), field = n => line(n).getByRole("combobox", {name: "Ürün"}), opts = n => line(n).getByRole("option");
    const texts = async n => (await opts(n).allInnerTexts()).map(squash);
    await field(1).waitFor();
    log(await sale.locator(".direct-panel select").count() === 0 && await sale.locator(".direct-panel .search-box").count() === 0, tag + "#146 ayrı arama kutusu ve açılır liste yok");
    w.writes.length = 0;
    await field(1).fill("kupa");
    const found = await texts(1);
    log(/^Seramik kupa Tam eşleşme/.test(found[0]) && found.length === 3 && !found.some(t => /Arşivli|biten/.test(t)), tag + "#146 tam SKU üstte; arşivdeki ve stoksuz kart yok " + JSON.stringify(found));
    await sale.screenshot({path: path.join(shots, "satis-arama-" + width + ".png")});
    await field(1).fill("BUYUK ince");
    log((await texts(1)).length === 1, tag + "#146 ad araması Türkçe harf katlamasıyla " + JSON.stringify(await texts(1)));
    await field(1).fill("8690000000035");
    await line(1).getByText("Stoğu biten ürün için fiziki stok yok.").waitFor();
    // Barkod + Enter: tam eşleşme seçilir, satış gönderilmez.
    await field(1).fill("8690000000011");
    await opts(1).first().waitFor();
    await field(1).press("Enter");
    log(await field(1).inputValue() === "Seramik kupa · KUPA" && await line(1).getByLabel(/Birim satış/).inputValue() !== "" && w.writes.length === 0, tag + "#146 barkod ve Enter doğrudan satıra yerleşir; istek yok");
    await line(1).getByRole("spinbutton", {name: "Adet"}).fill("2");
    await line(1).getByLabel(/Birim satış/).fill("120");
    // İnceleme 5016483569: dolu ve geçerli formda ürün alanındaki Enter satışı göndermez.
    const saleStock = async () => JSON.stringify((await w.read("direct-sales")).panel.products.map(p => [p.sku, p.quantity]).sort());
    const valid = [], stockBefore = await saleStock();
    const list = () => field(1).getAttribute("aria-expanded"), states = [];
    const enter = async () => { states.push(await list()); valid.push(await sale.locator(".direct-panel form").evaluate(f => f.checkValidity())); await field(1).press("Enter"); await sale.waitForTimeout(300); };
    // Seçimden hemen sonra: liste kapalı, odak alanda.
    await field(1).press("ArrowDown"); await field(1).press("ArrowDown");
    const marked = squash(await line(1).locator('[role="option"][aria-selected="true"]').innerText());
    await enter();
    const repicked = await field(1).inputValue();
    await line(1).getByRole("spinbutton", {name: "Adet"}).fill("2");
    await line(1).getByLabel(/Birim satış/).fill("120");
    await field(1).focus(); await field(1).press("ArrowDown"); await field(1).press("Enter"); await enter();
    // Escape sonrası: liste kapalı, ürün seçili. Sonra açık ama işaretsiz liste.
    await field(1).press("ArrowDown"); await field(1).press("Escape"); await enter();
    await field(1).press("ArrowDown"); await enter();
    await field(1).press("Escape");
    const idle = (await w.read("direct-sales")).panel, moves = (await w.read("direct-sales?movements=" + cup)).items;
    log(valid.every(Boolean) && marked.startsWith(repicked.split(" · ")[0]) && JSON.stringify(states) === '["true","false","false","true"]'
      && w.writes.length === 0 && idle.orders.length === 0 && await saleStock() === stockBefore && !moves.some(m => m.kind === "sale")
      && await sale.locator(".direct-success").count() === 0 && await sale.locator(".direct-panel .inline-error").count() === 0,
      tag + "#146 dolu formda seçimden ve Escape'ten sonra Enter satış isteği veya stok hareketi oluşturmaz " + JSON.stringify({valid, states, marked, repicked, writes: w.writes, moves: moves.length}));
    await field(1).fill("8690000000011"); await opts(1).first().waitFor(); await field(1).press("Enter");
    await line(1).getByRole("spinbutton", {name: "Adet"}).fill("2");
    await line(1).getByLabel(/Birim satış/).fill("120");
    await sale.getByRole("button", {name: "Ürün satırı ekle"}).click();
    await field(2).fill("KUPA");
    await line(2).getByText("Seramik kupa başka satırda seçili.").waitFor();
    if (touch) await opts(2).filter({hasText: "KUPA-XL"}).tap();
    else { await field(2).press("ArrowDown"); await field(2).press("Enter"); }
    const picked2 = await field(2).inputValue();
    log(picked2 === "Büyük İnce Kupa · KUPA-XL" && await field(1).inputValue() === "Seramik kupa · KUPA" && await line(1).getByRole("spinbutton", {name: "Adet"}).inputValue() === "2"
      && await line(1).getByLabel(/Birim satış/).inputValue() === "120", tag + "#146 ikinci satır " + (touch ? "dokunma" : "klavye") + " ile seçilir; birinci satır değişmez " + JSON.stringify(picked2));
    await field(2).press("Escape");
    // Yazılan metin seçim değildir: ürünsüz satır kaydedilmez.
    await field(2).fill("olmayan ürün");
    await line(2).getByText("Eşleşen satılabilir ürün yok").waitFor();
    await field(2).press("Enter");
    await sale.getByRole("button", {name: "Kaydet ve stoktan düş"}).click();
    await sale.getByText("Ürün ve satış tarihini seçin.").waitFor();
    const mid = (await w.read("direct-sales")).panel;
    log(w.writes.length === 0 && mid.orders.length === 0 && mid.products.find(p => p.id === cup).quantity === 10, tag + "#146 arama ve seçim satış veya stok hareketi oluşturmaz");
    await field(2).fill("KUPA-XL");
    await opts(2).first().click();
    const clearBox = await line(2).getByRole("button", {name: "Ürün seçimini temizle"}).boundingBox();
    await sale.getByRole("button", {name: "Kaydet ve stoktan düş"}).click();
    await sale.locator(".direct-success").waitFor();
    const done = (await w.read("direct-sales")).panel, left = id => done.products.find(p => p.id === id).quantity;
    log(done.orders.length === 1 && left(cup) === 8 && left(big) === 4 && w.writes.filter(x => /direct-sales/.test(x)).length === 1, tag + "#146 kesinleşen satış stoktan bir kez düşer (10→8, 5→4)");
    log((!touch || clearBox.height >= 44) && await w.overflow() <= 0 && w.errs.length === 0, tag + "#146 dokunma alanı, taşma ve hata denetimi " + JSON.stringify({h: clearBox.height, errs: w.errs.slice(0, 2)}));
    await w.ctx.close();
  }
  log(outbound.length === 0, "dış istek yok " + JSON.stringify(outbound.slice(0, 3)));
} catch (e) { log(false, "beklenmeyen hata: " + (e?.stack ?? e)); } finally {
  await browser?.close();
  await mf.dispose();
}
const failed = results.filter(ok => !ok).length;
console.log(`${results.length - failed}/${results.length} denetim geçti. Ekran görüntüleri: ${shots}`);
process.exit(failed ? 1 : 0);
