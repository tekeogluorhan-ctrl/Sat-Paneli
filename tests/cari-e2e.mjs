// Cari İşlemler ekran testleri (#147 ve devamı): derlenmiş Worker ve istemci Miniflare ile, sentetik veri ve boş D1;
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
const shots = await mkdtemp(path.join(tmpdir(), "cari-e2e-shots-"));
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
  for (const width of [360, 390, 1280]) {
    const tag = `[${width}] `, user = "cari-" + width;
    const invoice = (supplier, no, total, currency = "TRY") => db.prepare(`INSERT INTO purchase_invoices (owner,id,revision,status,source,supplier_id,invoice_no,invoice_key,invoice_date,currency,
      stock_total,review,created_at,updated_at,posted_at,payable_total) VALUES (?,?,?,'posted','offline',?,?,?,'2026-12-01',?,'1','[]',?,?,?,?)`)
      .bind(user, uuid(), uuid(), supplier, no, no.replace(/\W/g, ""), currency, now, now, now, total).run();
    const s = await open(user, width, "#cari"), {pg} = s, page = pg.locator(".cari-page"), box = pg.locator(".cari-account");
    // Yeni cari
    await page.getByText("Henüz cari yok").waitFor();
    log(await page.getByRole("button", {name: "Ödeme gir"}).isDisabled() && await page.getByRole("button", {name: "İade gir"}).isDisabled(), tag + "#147 cari yokken ödeme ve iade kapalı");
    await page.getByRole("button", {name: "Yeni cari"}).click();
    const form = page.locator(".cari-new");
    await form.getByRole("button", {name: "Cariyi kaydet"}).click();
    log(/Ad veya unvan/.test(await form.getByRole("alert").textContent()) && s.writes.length === 0, tag + "#147 boş ad kaydedilmez");
    await form.getByRole("textbox", {name: "Ad / unvan"}).fill("Örnek Cari Ltd.");
    await form.getByRole("button", {name: "Cariyi kaydet"}).click();
    await page.getByText("Örnek Cari Ltd. carisi eklendi.").waitFor();
    await box.getByRole("heading", {name: "Örnek Cari Ltd."}).waitFor();
    const supplier = (await db.prepare("SELECT id FROM suppliers WHERE owner=?").bind(user).first()).id;
    await pg.goto(url.href + "#satin-alma");
    await pg.locator("#purchase-supplier option", {hasText: "Örnek Cari Ltd."}).waitFor({state: "attached"});
    log(true, tag + "#147 yeni cari Satın alma'da seçilebilir");
    // Kabul örneği: 10.000 fatura, 3.000 havale → 7.000 Alacak. Cari seçilmeden Ödeme gir cariyi sorar.
    await invoice(supplier, "F-147", "1000000");
    await invoice(supplier, "U-147", "20000", "USD");
    await pg.goto(url.href + "#cari");
    await pg.reload();
    await page.getByRole("button", {name: "Ödeme gir"}).click();
    await page.getByRole("combobox", {name: "Ödeme yapılan cari"}).selectOption(supplier);
    const payment = box.locator(".cari-payment");
    await payment.getByRole("textbox", {name: "Tutar"}).fill("3.000,00");
    const methods = await payment.getByRole("combobox", {name: "Yöntem"}).locator("option").allTextContents();
    await payment.getByRole("combobox", {name: "Yöntem"}).selectOption("transfer");
    await payment.getByRole("textbox", {name: /F-147/}).fill("3.000,00");
    await payment.getByRole("button", {name: "Ödemeyi kaydet"}).click();
    await payment.getByText(/ödeme kaydedildi/).waitFor();
    await payment.getByRole("button", {name: "Vazgeç"}).click();
    await box.getByRole("tab", {name: "Ekstre"}).click();
    const tl = box.locator(".cari-statement[data-currency=TRY]"), usd = box.locator(".cari-statement[data-currency=USD]");
    const rows = async () => tl.locator("tbody tr").evaluateAll(trs => trs.map(tr => [...tr.cells].map(c => c.textContent.replace(/\s+/g, " ").trim())));
    const head = await tl.locator("thead th").allTextContents(), first = await rows();
    log(JSON.stringify(methods.slice(1).sort()) === JSON.stringify(["Havale/EFT", "Kart", "Nakit"]) && JSON.stringify(head) === JSON.stringify(["Tarih", "İşlem", "Belge/Açıklama", "Ödeme yöntemi", "Borç", "Alacak", "Bakiye"])
      && JSON.stringify(first[0].slice(1)) === JSON.stringify(["Alış faturası", "F-147", "—", "—", "₺10.000,00", "₺10.000,00 Alacak"])
      && JSON.stringify(first[1].slice(1)) === JSON.stringify(["Ödeme", "F-147", "Havale/EFT", "₺3.000,00", "—", "₺7.000,00 Alacak"]),
      tag + "#147 ekstre: 10.000 Alacak, 3.000 havale Borç, kalan 7.000 Alacak " + JSON.stringify(first));
    log(/200,00/.test(await usd.locator("tfoot").textContent()) && !/7\.000/.test(await usd.textContent()), tag + "#147 USD ayrı tablo ve toplam");
    // Mal iadesi (yöntemsiz), para iadesi (yöntemli)
    await page.getByRole("button", {name: "İade gir"}).click();
    const back = box.locator(".cari-return");
    const noMethod = await back.getByRole("combobox", {name: "Yöntem"}).count();
    await back.getByRole("textbox", {name: "Tutar"}).fill("7.500,00");
    await back.getByRole("combobox", {name: /İlgili kayıt/}).selectOption({index: 1});
    await back.getByRole("button", {name: "İadeyi kaydet"}).click();
    await back.getByText(/mal iadesi kaydedildi/).waitFor();
    log(noMethod === 0 && /₺500,00 Borç/.test((await rows()).at(-1)[6]), tag + "#147 mal iadesi yöntemsiz; fazla iade bakiyeyi Borç yapar " + JSON.stringify((await rows()).at(-1)));
    await back.getByRole("combobox", {name: "İade türü"}).selectOption("refund");
    await back.getByRole("textbox", {name: "Tutar"}).fill("600,00");
    await back.getByRole("button", {name: "İadeyi kaydet"}).click();
    const needMethod = await back.getByRole("alert").textContent();
    await back.getByRole("combobox", {name: "Yöntem"}).selectOption("card");
    await back.getByRole("button", {name: "İadeyi kaydet"}).click();
    const tooMuch = await back.getByRole("alert").textContent();
    await back.getByRole("textbox", {name: "Tutar"}).fill("500,00");
    await back.getByRole("button", {name: "İadeyi kaydet"}).click();
    await back.getByText(/para iadesi kaydedildi/).waitFor();
    const last = (await rows()).at(-1);
    log(/yöntemini/.test(needMethod) && /alacağınızı aşıyor/.test(tooMuch) && last[1] === "Para iadesi" && last[3] === "Kart" && last[5] === "₺500,00" && last[6] === "₺0,00 Kapalı",
      tag + "#147 para iadesi: yöntem zorunlu, alacağı aşamaz, hesap Kapalı " + JSON.stringify({needMethod, tooMuch, last}));
    await back.getByRole("button", {name: "Vazgeç"}).click();
    if (width < 700) {
      const cells = await tl.locator("tbody tr").first().locator("td").evaluateAll(t => t.map(c => { const r = c.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width), Math.round(r.top)]; }));
      log(cells.every((c, i) => c[0] === cells[0][0] && c[1] === cells[0][1] && (i === 0 || c[2] > cells[i - 1][2])), tag + "#147 telefonda her değer kendi satırında ve etiketiyle " + JSON.stringify(cells));
    }
    await pg.screenshot({path: path.join(shots, "ekstre-" + width + ".png"), fullPage: true});
    // Tarih filtresi: önceki bakiye devreder.
    await box.getByLabel("Başlangıç").fill("2026-12-02");
    const opening = squash(await tl.locator("tr[data-opening]").textContent());
    log(/Önceki bakiye/.test(opening) && /₺10\.000,00 Alacak/.test(opening) && (await rows()).length === 4 && /₺0,00 Kapalı/.test(squash(await tl.locator("tfoot").textContent())),
      tag + "#147 tarih filtresi önceki bakiyeyi devreder " + opening);
    await box.getByLabel("Bitiş").fill("2026-12-01");
    log(/sonra olamaz/.test(await box.getByRole("alert").textContent()), tag + "#147 ters tarih aralığı uyarısı");
    await box.getByRole("button", {name: "Tüm tarihler"}).click();
    // İade ters kaydı
    await box.getByRole("tab", {name: "Cari kart ve ödemeler"}).click();
    const refundRow = box.locator(".cari-returns li", {hasText: "Para iadesi"}).first();
    await refundRow.getByRole("button", {name: "Ters kayıt"}).click();
    await refundRow.getByRole("textbox", {name: "Ters kayıt nedeni"}).fill("Yanlış tutar");
    await refundRow.getByRole("button", {name: "Ters kaydı kaydet"}).click();
    await box.locator(".cari-returns li[data-reversed]").waitFor();
    log(squash(await box.locator("[data-currency=TRY] [data-advance]").textContent()) === "₺500,00", tag + "#147 ters kayıt alacağı geri açar; kayıt silinmez");
    await pg.screenshot({path: path.join(shots, "cari-" + width + ".png"), fullPage: true});
    const small = await page.locator(".cari-actions .btn").evaluateAll(b => b.every(x => x.getBoundingClientRect().height >= 44));
    log(small && await s.overflow() <= 0 && s.errs.length === 0, tag + "#147 taşma ve hata yok, düğmeler ≥ 44 px " + JSON.stringify({o: await s.overflow(), e: s.errs.slice(0, 2)}));
    await s.ctx.close();
  }
} catch (e) { log(false, "beklenmeyen hata: " + (e?.stack ?? e)); } finally {
  await browser?.close();
  await mf.dispose();
}
const failed = results.filter(ok => !ok).length;
console.log(`${results.length - failed}/${results.length} denetim geçti. Ekran görüntüleri: ${shots}`);
process.exit(failed ? 1 : 0);
