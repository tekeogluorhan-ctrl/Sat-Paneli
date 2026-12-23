// Cari İşlemler ekran testleri (#147 ve devamı): derlenmiş Worker ve istemci Miniflare ile, sentetik veri ve boş D1;
// Playwright 360, 390 (dokunma) ve 1280 px. Dış adrese istek gitmez. Önce `npm run build`.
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
    const rows = async () => tl.locator("tbody tr[data-kind]").evaluateAll(trs => trs.map(tr => [...tr.cells].map(c => c.textContent.replace(/\s+/g, " ").trim())));
    const head = await tl.locator("thead th").allTextContents(), first = await rows();
    log(JSON.stringify(methods.slice(1).sort()) === JSON.stringify(["Havale/EFT", "Kart", "Nakit"]) && JSON.stringify(head) === JSON.stringify(["Belge tarihi", "Fatura No", "Belge / Referans", "İşlem", "Açıklama", "Borç", "Alacak", "Bakiye"])
      && JSON.stringify(first[0].slice(1)) === JSON.stringify(["F-147", "—", "Satın alma faturası", first[0][4], "—", "₺10.000,00", "₺10.000,00 Alacak"])
      && /Satın alma kaydı/.test(first[0][4])
      && JSON.stringify(first[1].slice(1)) === JSON.stringify(["F-147", "—", "Giden ödeme", "Havale/EFT", "₺3.000,00", "—", "₺7.000,00 Alacak"]),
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
    log(noMethod === 0 && /₺500,00 Borç/.test((await rows()).at(-1)[7]), tag + "#147 mal iadesi yöntemsiz; fazla iade bakiyeyi Borç yapar " + JSON.stringify((await rows()).at(-1)));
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
    log(/yöntemini/.test(needMethod) && /alacağınızı aşıyor/.test(tooMuch) && last[3] === "Para iadesi" && last[4] === "Kart" && last[6] === "₺500,00" && last[7] === "₺0,00 Kapalı",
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
    log(/Devir bakiyesi/.test(opening) && /₺10\.000,00 Alacak/.test(opening) && (await rows()).length === 4 && /₺0,00 Kapalı/.test(squash(await tl.locator("tfoot").textContent())),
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
    // ══ #148 Satın alma'da faturayla birlikte ödeme ═══════════════════════════════════════════════
    const card = uuid(), draft = uuid(), day = "2026-12-01";
    await s.post("direct-sales", {action: "add-product", id: card, sku: "OD-1", name: "Ödemeli ürün", barcode: "", quantity: 0, price: 1000, totalCost: null});
    const saved = await s.post("purchases", {action: "save-draft", draft: {id: draft, revision: null, source: "offline", platform: null, supplierId: supplier, invoiceNo: "F-148", invoiceDate: day,
      purchaseDate: day, deliveredDate: day, currency: "TRY", stockTotal: "800000", waybillNo: null, waybillDate: null, review: [], payableTotal: "1000000",
      lines: [{id: uuid(), docName: "Kalem", docCode: "", docUnit: "ADET", units: 10, total: "800000", match: {product: card}, link: null, review: []}]}});
    await pg.goto(url.href + "#satin-alma");
    await pg.reload();
    const openDraft = async p => { await p.getByRole("tab", {name: "Faturalar"}).click(); await p.locator(".purchase-table").getByRole("button", {name: "F-148"}).click(); };
    await openDraft(pg);
    const pp = pg.locator(".purchase-panel"), pay = pp.getByRole("group", {name: "Faturayla birlikte ödeme (isteğe bağlı)"});
    await pp.locator(".doc-slot input[type=file]").first().setInputFiles({name: "f148.pdf", mimeType: "application/pdf", buffer: textInvoicePdf([["Fatura F-148"]])});
    await pp.getByText("f148.pdf").waitFor();
    await pay.getByRole("textbox", {name: /Ödenen tutar/}).fill("3.000,00");
    await pp.getByRole("button", {name: "Kontrol et"}).click();
    await pp.getByText("Faturayla ödeme: yöntemi seçin.").first().waitFor();
    await pay.getByRole("combobox", {name: "Ödeme yöntemi"}).selectOption("transfer");
    await pp.getByRole("button", {name: "Kontrol et"}).click();
    await pp.locator("[data-payment-preview]").waitFor();
    const preview = squash(await pp.locator("[data-payment-preview]").textContent());
    const beforePost = (await db.prepare("SELECT COUNT(*) AS n FROM supplier_payments WHERE owner=? AND id=?").bind(user, draft).first()).n;
    await pg.screenshot({path: path.join(shots, "faturayla-odeme-" + width + ".png"), fullPage: true});
    log(saved.status === 200 && /₺3\.000,00 Havale\/EFT/.test(preview) && beforePost === 0, tag + "#148 yöntem zorunlu; onay öncesi ödeme yok " + preview);
    // Cari yetkisi olmayan üye: ödeme alanı yok, uyarı ve kaldırma düğmesi var.
    await db.prepare("INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at) VALUES (?,?,?,?,'active',?,?,?,?,?,?,?)")
      .bind(user, uuid(), user + "-alici@example.test", user + "-alici", JSON.stringify({"satin-alma": "write"}), uuid(), now, user, now, user, now).run();
    const m = await open(user + "-alici", width, "#satin-alma");
    await openDraft(m.pg);
    const blockedPay = m.pg.getByRole("group", {name: "Faturayla birlikte ödeme"});
    await blockedPay.getByRole("button", {name: "Ödeme bilgisini kaldır"}).waitFor();
    log(await blockedPay.locator("input,select").count() === 0 && /yetkisi gerekir/.test(await blockedPay.textContent()) && await m.overflow() <= 0 && m.errs.length === 0,
      tag + "#148 cari yetkisi olmayan üye ödeme giremez");
    await m.ctx.close();
    await pp.getByRole("button", {name: "Onayla ve stoğa dahil et"}).click();
    await pp.getByText(/ödeme cari ekstreye işlendi/).waitFor();
    log(await s.overflow() <= 0 && await pay.count() === 0, tag + "#148 kesinleşti; taşma yok");
    await pg.goto(url.href + "#cari");
    await page.locator(".cari-row", {hasText: "Örnek Cari Ltd."}).click();
    await box.getByRole("tab", {name: "Ekstre"}).click();
    const pair = (await rows()).filter(r => r[1] === "F-148");
    const file = tl.locator("tr[data-kind=invoice]").getByRole("link", {name: /F-148 fatura PDF/});
    const href = await file.getAttribute("href");
    log(pair.length === 2 && pair[0][3] === "Satın alma faturası" && pair[0][6] === "₺10.000,00"
      && pair[1][3] === "Giden ödeme" && /Havale\/EFT/.test(pair[1][4]) && pair[1][5] === "₺3.000,00"
      && href?.startsWith("/api/purchases/file?") && await file.getAttribute("target") === "_blank",
      tag + "#148 ekstrede iki ayrı hareket ve #158 doğrudan PDF " + JSON.stringify(pair));
    await box.getByRole("tab", {name: "Cari kart ve ödemeler"}).click();
    const inv = squash(await box.locator(".cari-invoices li", {hasText: "F-148"}).textContent());
    log(/Kısmi ödendi/.test(inv) && /Açık ₺7\.000,00/.test(inv) && s.errs.length === 0, tag + "#148 kısmi ödeme açığı düşürür " + inv);
    await s.ctx.close();
    // ══ #138 Alış ve ödeme geçmişi ══════════════════════════════════════════════════════════════════════
    const keeper = "gecmis-" + width, [one, two, three] = [uuid(), uuid(), uuid()], knife = uuid(), ruler = uuid(), bucket = await mf.getR2Bucket("BUCKET");
    const run = (sql, ...v) => db.prepare(sql).bind(...v).run();
    for (const [id, name] of [[one, "Birinci Tedarik"], [two, "İkinci Tedarik"]]) await run("INSERT INTO suppliers (owner,id,name,name_key,created_at) VALUES (?,?,?,?,?)", keeper, id, name, name.toLowerCase(), now);
    for (const [id, sku, name] of [[knife, "MB-18", "Maket bıçağı"], [ruler, "CTV-30", "Çelik cetvel"]])
      await run("INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor) VALUES (?,?,?,?,?,'',0,?,1,1)", keeper, id, uuid(), sku, name, now);
    const bill = async (sup, no, date, total, lines) => { const id = uuid(), key = "purchases/qa/" + id, body = "%PDF-1.4 " + sup + no; await bucket.put(key, body);
      await run(`INSERT INTO purchase_invoices (owner,id,revision,status,source,supplier_id,invoice_no,invoice_key,invoice_date,purchase_date,currency,stock_total,review,created_at,updated_at,posted_at,payable_total,due_days,due_date,
        file_key,file_name,file_size,file_sha) VALUES (?,?,?,'posted','offline',?,?,?,?,?,'TRY','1','[]',?,?,?,?,10,'2026-11-11',?,'f.pdf',?,'x')`, keeper, id, uuid(), sup, no, no, date, date, now, now, now, total, key, body.length);
      for (const [n, [p, units]] of lines.entries()) await run("INSERT INTO purchase_lines (owner,invoice_id,id,position,doc_name,doc_code,doc_unit,units,total_minor,product_id,review) VALUES (?,?,?,?,'Kalem','','ADET',?,'1',?,'[]')", keeper, id, uuid(), n, units, p);
      return id; };
    const paid = async (sup, amount, method, day, parts) => { const id = uuid();
      await run("INSERT INTO supplier_payments (owner,id,request_hash,supplier_id,currency,amount,method,paid_on,note,reference,created_at,actor) VALUES (?,?,'h',?,'TRY',?,?,?,'','',?,'qa')", keeper, id, sup, amount, method, day, now);
      for (const [inv, part] of parts) await run("INSERT INTO payment_allocations (owner,payment_id,invoice_id,amount) VALUES (?,?,?,?)", keeper, id, inv, part); };
    const big = await bill(one, "F-1", "2026-11-01", "1000000", [[knife, 10], [ruler, 3]]), same = await bill(one, "F-2", "2026-12-02", "200000", [[knife, 4]]), twin = await bill(two, "F-1", "2026-11-01", "90000", [[knife, 7]]);
    await paid(one, "300000", "transfer", "2026-11-05", [[big, "300000"]]); await paid(one, "250000", "card", "2026-11-20", [[big, "200000"]]);
    await run("INSERT INTO suppliers (owner,id,name,name_key,created_at) VALUES (?,?,?,?,?)", keeper, three, "Üçüncü Tedarik", "üçüncü tedarik", now);
    for (let n = 1; n <= 22; n++) await bill(three, "S-" + n, "2026-10-" + String(n).padStart(2, "0"), "10000", [[n === 5 ? ruler : knife, 1]]);
    const g = await open(keeper, width, "#cari"), acc = g.pg.locator(".cari-account"), item = id => acc.locator(`[data-invoice="${id}"]`), pick = name => g.pg.locator(".cari-row", {hasText: name}).click();
    const show = () => acc.getByRole("tab", {name: "Alış ve ödeme geçmişi"}).click(), full = async l => squash(await l.innerText());
    await pick("Birinci Tedarik"); await show(); await item(big).waitFor();
    const tabs = (await acc.getByRole("tab").allInnerTexts()).join("|"), b = await full(item(big)), sums = await full(acc.locator(".cari-totals"));
    log(tabs === "Cari kart ve ödemeler|Alış ve ödeme geçmişi|Ekstre" && /Maket bıçağı MB-18 10 adet Çelik cetvel CTV-30 3 adet/.test(b) && /05\.11\.2026 · Havale\/EFT ₺3\.000,00 20\.11\.2026 · Kart ₺2\.000,00/.test(b)
      && /Ödenecek ₺10\.000,00 Ödenen ₺5\.000,00 Kalan ₺5\.000,00/.test(b) && /Vadesi geçti/.test(b) && /₺12\.000,00.*₺5\.000,00.*₺7\.000,00/.test(sums), tag + "#138 fatura başına ürünler, iki kısmi ödeme ve tekil toplam " + JSON.stringify({tabs, b, sums}));
    log(/20\.11\.2026 · Kart ₺500,00/.test(await full(acc.locator(".cari-advances"))), tag + "#138 faturaya dağıtılmamış avans ayrı");
    const pdfOf = async id => g.pg.evaluate(async u => (await fetch(u)).text(), await item(id).getByRole("link", {name: /PDF$/}).getAttribute("href"));
    log(await pdfOf(big) === "%PDF-1.4 " + one + "F-1", tag + "#138 doğru PDF");
    await g.pg.screenshot({path: path.join(shots, "gecmis-" + width + ".png"), fullPage: true});
    // Filtre ve CSV
    await acc.getByRole("textbox", {name: "Ürün veya SKU"}).fill("ctv-30");
    await item(same).waitFor({state: "detached"});
    const part = await full(item(big)), waiting = g.pg.waitForEvent("download");
    await acc.getByRole("button", {name: "CSV indir"}).click();
    const csv = (await readFile(await (await waiting).path(), "utf8")).split("\r\n").slice(1).map(r => r.split(";").map(c => c.replace(/^"|"$/g, "")));
    log(/Faturada 1 ürün daha var/.test(part) && /Ödenecek ₺10\.000,00/.test(part) && csv.map(r => r[0]).join() === "Fatura,Ürün,Ödeme,Ödeme,Avans" && csv.filter(r => r[9]).length === 1 && csv[0][9] === "10000,00" && csv[1][15] === "CTV-30",
      tag + "#138 SKU filtresi ve aynı kümenin CSV'si; tutar tek satırda " + JSON.stringify(csv.map(r => r.filter(Boolean).join(" "))));
    await acc.getByRole("button", {name: "Filtreleri temizle"}).click();
    await acc.getByRole("combobox", {name: "Durum"}).selectOption("unpaid"); await item(same).waitFor();
    const open1 = await item(big).count() === 0 ? 1 : 0;
    await acc.getByRole("combobox", {name: "Durum"}).selectOption(""); await acc.getByRole("combobox", {name: "Ödeme yöntemi"}).selectOption("card"); await item(big).waitFor(); await item(same).waitFor({state: "detached"});
    log(open1 === 1, tag + "#138 durum ve ödeme yöntemi filtresi");
    // Liste, sayfalama ve CSV aynı sorguya bağlı (inceleme 5017316339): yanıtlar kapıda bekletilir.
    await pick("Üçüncü Tedarik"); await show(); await acc.getByText(/^22 fatura/).waitFor();
    const cards = acc.locator("[data-invoice]"), csvBtn = acc.getByRole("button", {name: "CSV indir"}), older = acc.getByRole("button", {name: "Daha eski faturalar"}), sku = acc.getByRole("textbox", {name: "Ürün veya SKU"});
    const isHistory = u => u.searchParams.has("history"), files = [];
    g.pg.on("download", d => files.push(d));
    // `match` isteğini yakalar; `open` gerçek yanıtı gönderir (istek iptal edildiyse sessizce biter).
    const gate = async match => { let open, seen; const opened = new Promise(r => { open = r; }), arrived = new Promise(r => { seen = r; });
      const handler = async r => { if (!match(new URL(r.request().url()).searchParams)) return r.fallback(); seen(); await opened; await r.continue().catch(() => {}); };
      await g.ctx.route(isHistory, handler);
      return {arrived, open: async () => { open(); await g.pg.waitForTimeout(700); await g.ctx.unroute(isHistory, handler); }}; };
    const idle = async () => [await cards.count(), await csvBtn.count(), await older.count()].join();
    const start = [await cards.count(), await csvBtn.isEnabled(), await older.isEnabled()].join();
    let hold = await gate(q => q.get("product") === "ctv-30");
    await sku.fill("ctv-30");
    const typed = await idle(); await hold.arrived; const pending = await idle(); await hold.open();
    log(start === "20,true,true" && typed === "0,0,0" && pending === "0,0,0" && await cards.count() === 1, tag + "#138 yeni filtre yüklenirken eski liste, CSV ve sayfalama yok " + JSON.stringify({start, typed, pending}));
    const broken = r => r.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: "Deneme hatası"})});
    await g.ctx.route(isHistory, broken); await sku.fill("mb-18");
    await acc.getByRole("alert").getByText("Deneme hatası").waitFor();
    const failed = await idle(); await g.ctx.unroute(isHistory, broken);
    await sku.fill(""); await older.waitFor();
    log(failed === "0,0,0" && await acc.getByRole("alert").count() === 0, tag + "#138 yeni filtre hata verince eski liste, CSV ve sayfalama yok " + failed);
    hold = await gate(q => q.has("offset"));
    await older.click(); await hold.arrived; await sku.fill("ctv-30"); await acc.getByText(/^1 fatura/).waitFor(); await hold.open();
    const afterPage = await cards.count();
    await sku.fill(""); await older.click(); await cards.nth(21).waitFor();
    log(afterPage === 1 && await cards.count() === 22 && await older.count() === 0, tag + "#138 beklerken filtre değişirse eski sayfa eklenmez; sayfalama sürer");
    hold = await gate(q => q.has("all"));
    await csvBtn.click(); await hold.arrived; const locked = await csvBtn.isDisabled();
    await sku.fill("ctv-30"); await acc.getByText(/^1 fatura/).waitFor(); await hold.open();
    const none = files.length, ready = await csvBtn.isEnabled(), next = g.pg.waitForEvent("download");
    await csvBtn.click();
    const same1 = (await readFile(await (await next).path(), "utf8")).split("\r\n").filter(r => /^"?Fatura"?;/.test(r)).length;
    log(locked && none === 0 && ready && same1 === await cards.count(), tag + "#138 CSV beklerken filtre değişirse eski dosya inmez; yeni CSV tabloyla aynı " + JSON.stringify({locked, none, ready, same1}));
    files.length = 0; hold = await gate(q => q.has("all"));
    await csvBtn.click(); await hold.arrived; await pick("Birinci Tedarik"); await show(); await item(big).waitFor(); await hold.open();
    log(files.length === 0 && await csvBtn.isEnabled(), tag + "#138 CSV beklerken cari değişirse eski dosya inmez");
    await sku.fill("mb-18"); await item(big).waitFor();
    // Önceki carinin geç gelen yanıtı seçili cariyi değiştirmez.
    let late = 0;
    await g.ctx.route(u => u.searchParams.get("history") === one, async r => { late++; await new Promise(x => setTimeout(x, 1500)); await r.continue().catch(() => {}); });
    const asked = g.pg.waitForRequest(r => r.url().includes("history=" + one));
    await acc.getByRole("button", {name: "Filtreleri temizle"}).click(); await asked;
    await pick("İkinci Tedarik"); await show(); await item(twin).waitFor();
    await g.pg.waitForTimeout(1800);
    log(late === 1 && await acc.locator("[data-invoice]").count() === 1 && await pdfOf(twin) === "%PDF-1.4 " + two + "F-1", tag + "#138 geç yanıt seçili cariyi değiştirmez; aynı numaralı fatura kendi PDF'iyle");
    const low = width < 700 ? await acc.locator(".cari-history button,.cari-history a,.cari-history input,.cari-history select").evaluateAll(l => l.filter(x => x.getBoundingClientRect().height < 44).map(x => x.textContent)) : [];
    log(low.length === 0 && await g.overflow() <= 0 && g.errs.length === 0 && g.writes.length === 0, tag + "#138 taşma, hata ve yazma isteği yok; dokunma alanı " + JSON.stringify({low, o: await g.overflow(), e: g.errs.slice(0, 2)}));
    await item(twin).getByRole("button", {name: "F-1 faturasını aç"}).click();
    const seller = g.pg.locator("#purchase-supplier"), number = g.pg.getByRole("textbox", {name: /^Fatura no/});
    await seller.waitFor();
    log(await seller.inputValue() === two && await number.inputValue() === "F-1", tag + "#138 fatura mevcut Satın alma ayrıntısında açılır");
    // Satın alma yetkisi olmayan üye: geçmiş görünür, fatura ve PDF açılmaz.
    await run("INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at) VALUES (?,?,?,?,'active',?,?,?,?,?,?,?)",
      keeper, uuid(), keeper + "-okur@example.test", keeper + "-okur", JSON.stringify({cari: "view"}), uuid(), now, keeper, now, keeper, now);
    const v = await open(keeper + "-okur", width, "#cari");
    await v.pg.locator(".cari-row", {hasText: "Birinci Tedarik"}).click(); await v.pg.getByRole("tab", {name: "Alış ve ödeme geçmişi"}).click();
    const seen = v.pg.locator(".cari-history-list > li"); await seen.nth(1).waitFor();
    log(await seen.locator("a,button").count() === 0 && v.errs.length === 0, tag + "#138 Satın alma yetkisi olmayan üyede fatura ve PDF bağlantısı yok");
    await v.ctx.close(); await g.ctx.close();
  }
} catch (e) { log(false, "beklenmeyen hata: " + (e?.stack ?? e)); } finally {
  await browser?.close();
  await mf.dispose();
}
const failed = results.filter(ok => !ok).length;
console.log(`${results.length - failed}/${results.length} denetim geçti. Ekran görüntüleri: ${shots}`);
process.exit(failed ? 1 : 0);
