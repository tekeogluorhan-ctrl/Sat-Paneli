// Statik demo uçtan uca denetimi (#35): npm run test:demo-e2e
// 1. Demo derlenir ve Sites'a yüklenecek son TAR arşivi belgelerdeki komutla (scripts/pack-demo.mjs) yerel deneme
//    kimliğiyle üretilir. Arşiv dosyası yayın kapısının denetiminden geçirilir; gerçek demo/site.json boşken aynı
//    dosya kapı komutunda (scripts/publish-guard.mjs) reddedilmelidir. Çalışma ağacı temiz olmalıdır (kaynak commit).
// 2. Aynı arşiv sistemin tar aracıyla açılır; açılan dist/ yalnızca dosya sunan yerel bir sunucudan sunulur. Sunucu bulunmayan
//    yolları arşivdeki `.openai/hosting.json` `static.not_found_handling` ayarına göre yanıtlar ("none": 404; başka değer:
//    Sites'ın eski davranışı gibi ana sayfaya düşme). /, /api/market, /api/profits, /mcp ve eksik varlık yanıtları denetlenir (#40).
// 3. Playwright, çerez ve kimlik başlığı olmadan 1280 px masaüstü ve 360 px mobilde üç ekranı dolaşır. Tüm istekler
//    kaydedilir: yalnızca aynı kaynaktan, arşivde bulunan dosyalara GET izinlidir; CSP ihlali sayılır.
// 4. Sonda arşiv dosyasının SHA-256'sı yeniden ölçülür: denetlenen dosya değişmemiş olmalıdır.
// 5. Ayrı Sites kaynağı (#40): geçici bir git deposu demo Sites kaynak dalını taklit eder. prepare:demo-source incelenen
//    derlemeyi ve Sites manifestini yazar, commit Sites SHA'sını üretir; pack:demo --source-dir bu SHA'yla son TAR'ı
//    üretir; kapı --commit Sites SHA, --reviewed GitHub SHA ve --source-dir ile geçer. Yanlış SHA, kaynak ağacı vermeden
//    farklı SHA, kirli ağaç, sonradan değişen Sites commit'i ve yayımlanmayacak dosya reddedilir. Arşiv ve kapı çalışma
//    dizinini değil Sites HEAD commit'inin blob'larını kullanır: çalışma dizininde olup commit'te olmayan (yok sayılan)
//    dist/ ve sembolik bağ reddedilir.
// Ağ dışına çıkmaz. Playwright ortamda kurulu olmalıdır (require("playwright")).
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkDemoArchive, demoEntries, hostingName, manifestName, readTar, sha256, writeTar } from "../scripts/demo-package.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const testId = "appgprj_0123456789abcdef0123456789abcdef";
const productionId = JSON.parse(readFileSync(path.join(root, ".openai/hosting.json"), "utf8")).project_id;
const approvedDemoId = JSON.parse(readFileSync(path.join(root, "demo/site.json"), "utf8")).projectId || "";
const results = [];
const log = (ok, message) => results.push((ok ? "PASS " : "FAIL ") + message);
const shotDir = process.env.DEMO_E2E_SHOTS || mkdtempSync(path.join(tmpdir(), "demo-e2e-shots-"));

// ── 1. Derleme ve son arşiv (belgelerdeki paketleme komutu) ───────────────────────────────────────────────────
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--config", "vite.demo.config.ts", "--logLevel", "warn"], {cwd: root, stdio: "inherit"});
const commit = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
const workDir = mkdtempSync(path.join(tmpdir(), "demo-arsiv-"));
const packed = spawnSync(process.execPath, [path.join(root, "scripts/pack-demo.mjs"), "--project-id", testId, "--out-dir", workDir], {cwd: root, encoding: "utf8"});
if (packed.status !== 0) { console.error(packed.stderr || packed.stdout); console.error("Arşiv üretilemedi (çalışma ağacı temiz olmalı)."); process.exit(1); }
const info = JSON.parse(packed.stdout);
const archivePath = path.resolve(root, info.archive);
const archive = readFileSync(archivePath);
const hash = sha256(archive);
log(archivePath.endsWith(".tar") && hash === info.sha256 && info.sourceCommit === commit, "pack-demo TAR üretti; özet ve kaynak commit çıktıyla aynı: " + path.basename(archivePath));
const gate = checkDemoArchive(archive, {target: testId, commit, expectedSha256: hash, approvedDemoId: testId, productionId});
log(gate.ok && gate.summary.format === "tar", "son TAR arşivi kapı denetimi (deneme kimliğiyle): " + (gate.ok ? hash : gate.errors.join(" | ")));
log(gate.summary.notFoundHandling === "none", "son TAR'da static.not_found_handling \"none\" (bulunmayan yollar 404)");
const hostingCopy = readFileSync(path.resolve(root, info.hosting));
log(sha256(hostingCopy) === gate.summary.hostingSha256 && info.hostingSha256 === gate.summary.hostingSha256,
  "Sites kaynak hazırlığı için yazılan Sites manifesti arşivdekiyle bayt bayt aynı: " + path.basename(info.hosting));
if (!approvedDemoId) {
  const cli = spawnSync(process.execPath, [path.join(root, "scripts/publish-guard.mjs"), "demo", "--archive", archivePath, "--target", testId, "--commit", commit, "--sha256", hash], {cwd: root, encoding: "utf8"});
  log(cli.status === 1 && /Onaylı demo kimliği yok/.test(cli.stdout) && /YAYINLAMA: kapı geçmedi/.test(cli.stdout), "demo/site.json boşken aynı dosya kapı komutunda reddedilir");
}

// ── 1b. Ayrı Sites kaynağı: GitHub SHA ≠ Sites SHA ───────────────────────────────────────────────────────────
if (approvedDemoId) {
  const sitesDir = mkdtempSync(path.join(tmpdir(), "demo-sites-kaynak-"));
  const sgit = (...a) => execFileSync("git", ["-C", sitesDir, "-c", "user.name=demo", "-c", "user.email=demo@example.test", "-c", "commit.gpgsign=false", ...a], {encoding: "utf8"}).trim();
  const node = (script, ...a) => spawnSync(process.execPath, [path.join(root, "scripts", script), ...a], {cwd: root, encoding: "utf8"});
  sgit("init", "-q");
  // Mevcut demo kaynağı gibi: kök manifest demo kimliğinde ama eski ayar, eski derleme.
  mkdirSync(path.join(sitesDir, ".openai")); mkdirSync(path.join(sitesDir, "dist"));
  writeFileSync(path.join(sitesDir, ".openai/hosting.json"), JSON.stringify({project_id: approvedDemoId, static: {directory: "dist"}}));
  writeFileSync(path.join(sitesDir, "dist/index.html"), "eski");
  writeFileSync(path.join(sitesDir, "NOT.md"), "x");
  sgit("add", "-A"); sgit("commit", "-q", "-m", "eski demo");
  const blocked = node("prepare-demo-source.mjs", "--source-dir", sitesDir);
  log(blocked.status === 1 && /yayımlanmayacak dosya var.*NOT\.md/.test(blocked.stderr), "Sites hazırlığı: yayımlanmayacak dosya varken hiçbir şey yazılmaz");
  sgit("rm", "-q", "NOT.md"); sgit("commit", "-q", "-m", "not kaldır");
  const prepared = node("prepare-demo-source.mjs", "--source-dir", sitesDir);
  log(prepared.status === 0 && JSON.parse(prepared.stdout.split("\nSonraki adım")[0]).reviewedCommit === commit, "Sites kaynağı incelenen derlemeden hazırlandı " + (prepared.stderr || ""));
  sgit("add", "-A"); sgit("commit", "-q", "-m", "demo yayını");
  const sitesSha = sgit("rev-parse", "HEAD");
  const outDir = path.join(workDir, "sites");
  const sitePack = node("pack-demo.mjs", "--source-dir", sitesDir, "--reviewed", commit, "--out-dir", outDir);
  const siteInfo = sitePack.status === 0 ? JSON.parse(sitePack.stdout) : {};
  log(sitePack.status === 0 && siteInfo.sourceCommit === sitesSha && siteInfo.reviewedCommit === commit && sitesSha !== commit,
    "pack:demo --source-dir: son TAR Sites SHA'sını taşır, incelenen GitHub SHA ayrı " + (sitePack.stderr || ""));
  if (sitePack.status === 0) {
    const siteTar = path.resolve(root, siteInfo.archive), siteHash = sha256(readFileSync(siteTar));
    const guard = (...extra) => node("publish-guard.mjs", "demo", "--archive", siteTar, "--target", approvedDemoId, "--sha256", siteHash, ...extra);
    const ok = guard("--commit", sitesSha, "--reviewed", commit, "--source-dir", sitesDir);
    log(ok.status === 0 && /GEÇTİ/.test(ok.stdout) && /bayt bayt aynı/.test(ok.stdout) && /not_found_handling\): none/.test(ok.stdout),
      "kapı: --commit Sites SHA, --reviewed GitHub SHA, --source-dir ile GEÇTİ " + (ok.status ? ok.stdout : ""));
    log(guard("--commit", commit, "--reviewed", commit, "--source-dir", sitesDir).status === 1, "kapı: Sites arşivi GitHub SHA'sıyla verilirse reddedilir");
    log(/--source-dir ile Sites kaynak ağacı|Sites kaynak ağacı --source-dir/.test(guard("--commit", sitesSha, "--reviewed", commit).stdout), "kapı: SHA'lar farklıyken Sites kaynağı verilmezse reddedilir");
    writeFileSync(path.join(sitesDir, "dist/index.html"), "değişti");
    const dirtyRun = guard("--commit", sitesSha, "--reviewed", commit, "--source-dir", sitesDir);
    // Karşılaştırma commit blob'larıyladır (çalışma dizini değil); commit'lenmemiş değişiklik ayrıca reddedilir.
    log(dirtyRun.status === 1 && /commit edilmemiş/.test(dirtyRun.stdout) && /blob'ları arşivle bayt bayt aynı/.test(dirtyRun.stdout),
      "kapı: Sites ağacı arşivden sonra değişirse (commit'lenmemiş) reddedilir; commit blob'ları arşivle aynı");
    sgit("commit", "-q", "-am", "sonradan değişiklik");
    log(/HEAD'i .* --commit ile aynı değil/.test(guard("--commit", sitesSha, "--reviewed", commit, "--source-dir", sitesDir).stdout), "kapı: Sites HEAD'i arşivin SHA'sından farklıysa reddedilir");
    log(sha256(readFileSync(siteTar)) === siteHash, "Sites SHA'lı son TAR denetimlerden sonra değişmedi");
  }
  rmSync(sitesDir, {recursive: true, force: true});

  // Çalışma dizininde var, HEAD'de yok: HEAD yalnız Sites manifestini içerir; dist/ Git'çe yok sayılır (info/exclude).
  const ignoredDir = mkdtempSync(path.join(tmpdir(), "demo-sites-yoksayilan-"));
  const igit = (...a) => execFileSync("git", ["-C", ignoredDir, "-c", "user.name=demo", "-c", "user.email=demo@example.test", "-c", "commit.gpgsign=false", ...a], {encoding: "utf8"}).trim();
  igit("init", "-q"); igit("commit", "-q", "--allow-empty", "-m", "başlangıç");
  writeFileSync(path.join(ignoredDir, ".git/info/exclude"), "dist/\n");
  log(/yok sayıyor/.test(node("prepare-demo-source.mjs", "--source-dir", ignoredDir).stderr), "Sites hazırlığı: Git'in yok saydığı dist/ baştan reddedilir");
  // Operatör dosyaları elle koymuş: manifest commit'te, dist/ yalnız çalışma dizininde; git status temiz görünür.
  const built = readFileSync(path.join(root, "dist-demo/index.html"));
  rmSync(path.join(ignoredDir, "dist"), {recursive: true, force: true}); mkdirSync(path.join(ignoredDir, ".openai"), {recursive: true});
  writeFileSync(path.join(ignoredDir, hostingName), readFileSync(path.resolve(root, info.hosting)).toString().replace(testId, approvedDemoId));
  cpSync(path.join(root, "dist-demo"), path.join(ignoredDir, "dist"), {recursive: true});
  igit("add", "-A"); igit("commit", "-q", "-m", "yalnız manifest");
  const headOnly = igit("rev-parse", "HEAD");
  log(igit("ls-tree", "-r", "--name-only", "HEAD") === hostingName && igit("status", "--porcelain") === "" && readFileSync(path.join(ignoredDir, "dist/index.html")).equals(built),
    "kurgu: HEAD yalnız Sites manifesti, dist/ çalışma dizininde ve git status temiz");
  const ignoredPack = node("pack-demo.mjs", "--source-dir", ignoredDir, "--reviewed", commit, "--out-dir", path.join(workDir, "yoksayilan"));
  log(ignoredPack.status === 1 && /eksik derleme dosyası: dist\/index\.html/.test(ignoredPack.stderr), "pack:demo --source-dir: çalışma dizininde olup HEAD'de olmayan dist/ ile TAR üretilmez");
  // Çalışma dizininden (eski davranış) üretilmiş TAR: kapı HEAD blob'larıyla karşılaştırır ve reddeder.
  const fromWorkdir = writeTar(demoEntries({dist: execFileSync("find", [path.join(ignoredDir, "dist"), "-type", "f"], {encoding: "utf8"}).trim().split("\n")
    .map(p => ({name: path.relative(path.join(ignoredDir, "dist"), p), data: readFileSync(p)})), projectId: approvedDemoId, commit: headOnly}));
  const workTar = path.join(workDir, "calisma-dizini.tar");
  writeFileSync(workTar, fromWorkdir);
  const workGate = node("publish-guard.mjs", "demo", "--archive", workTar, "--target", approvedDemoId, "--commit", headOnly, "--sha256", sha256(fromWorkdir), "--reviewed", commit, "--source-dir", ignoredDir);
  log(workGate.status === 1 && /dist\/index\.html Sites kaynağında yok/.test(workGate.stdout) && !/GEÇTİ/.test(workGate.stdout),
    "kapı: çalışma dizinindeki dist/ ile üretilmiş TAR, HEAD commit'inde olmadığı için reddedilir");
  rmSync(ignoredDir, {recursive: true, force: true});

  // Desteklenmeyen Git dosya türü: dist/ içinde sembolik bağ commit'lenmiş.
  const linkDir = mkdtempSync(path.join(tmpdir(), "demo-sites-bag-"));
  const lgit = (...a) => execFileSync("git", ["-C", linkDir, "-c", "user.name=demo", "-c", "user.email=demo@example.test", "-c", "commit.gpgsign=false", ...a], {encoding: "utf8"}).trim();
  lgit("init", "-q"); lgit("commit", "-q", "--allow-empty", "-m", "başlangıç");
  const linkPrep = node("prepare-demo-source.mjs", "--source-dir", linkDir);
  log(linkPrep.status === 0, "Sites hazırlığı (bağ kurgusu) " + linkPrep.stderr);
  execFileSync("ln", ["-s", "index.html", path.join(linkDir, "dist/assets/bag.js")]);
  lgit("add", "-A"); lgit("commit", "-q", "-m", "bağ");
  const linkPack = node("pack-demo.mjs", "--source-dir", linkDir, "--reviewed", commit, "--out-dir", path.join(workDir, "bag"));
  log(linkPack.status === 1 && /desteklenmeyen Git dosya türü: dist\/assets\/bag\.js \(blob 120000\)/.test(linkPack.stderr), "pack:demo --source-dir: commit'teki sembolik bağ reddedilir");
  rmSync(linkDir, {recursive: true, force: true});
}

// ── 2. Aynı arşivi sistemin tar aracıyla aç ve yalnızca açılan dosyaları sun ─────────────────────────────────
const listing = execFileSync("tar", ["-tf", archivePath], {encoding: "utf8"}).trim().split("\n").sort();
const ours = readTar(archive);
log(listing.join("\n") === [...ours.dirs, ...ours.files.map(f => f.name)].sort().join("\n"), "sistem tar listesi kapının okuduğu girdilerle aynı (" + listing.length + " girdi)");
const extractDir = path.join(workDir, "acilan");
execFileSync("mkdir", ["-p", extractDir]);
execFileSync("tar", ["-xf", archivePath, "-C", extractDir]);
const manifest = JSON.parse(readFileSync(path.join(extractDir, manifestName), "utf8"));
const extracted = execFileSync("find", [extractDir, "-type", "f"], {encoding: "utf8"}).trim().split("\n")
  .map(p => path.relative(extractDir, p).split(path.sep).join("/")).filter(n => n !== manifestName).sort();
log(extracted.join("\n") === Object.keys(manifest.files).sort().join("\n") && extracted.every(n => sha256(readFileSync(path.join(extractDir, n))) === manifest.files[n]),
  "tar ile açılan dosyalar demo manifestindeki özetlerle aynı");
const served = new Map(extracted.filter(n => n.startsWith("dist/")).map(n => ["/" + n.slice(5), readFileSync(path.join(extractDir, n))]));
served.set("/", served.get("/index.html"));
const notFoundHandling = JSON.parse(readFileSync(path.join(extractDir, hostingName), "utf8")).static?.not_found_handling;
const types = {html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", svg: "image/svg+xml"};
const serverLog = [];
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const get = req.method === "GET" || req.method === "HEAD";
  // Arşivdeki ayar "none" değilse bulunmayan yol ana sayfaya düşer (canlıda #35 sonrası görülen davranış).
  const body = get ? served.get(url.pathname) ?? (notFoundHandling === "none" ? undefined : served.get("/index.html")) : undefined;
  serverLog.push({method: req.method, path: url.pathname, status: body ? 200 : 404, missing: !served.has(url.pathname)});
  if (!body) { res.writeHead(404, {"content-type": "text/plain"}); res.end("Not found"); return; }
  res.writeHead(200, {"content-type": types[url.pathname.split(".").pop()] ?? types.html});
  res.end(req.method === "HEAD" ? undefined : body);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port;

// ── 3. Tarayıcı ──────────────────────────────────────────────────────────────────────────────────────────────
const require = createRequire(import.meta.url);
let chromium;
try { ({chromium} = require("playwright")); } catch { console.error("Playwright bulunamadı; bu test kurulu Playwright ister."); process.exit(2); }
const browser = await chromium.launch();
const physicalTotal = "89.590,00"; // 12 örnek SKU: Σ fiziki adet × birim alış maliyeti (examplePhysicalSpec)
const forbiddenButtons = /^(Mağaza bağla|Doğrudan satış|Ürün ekle|Stok ekle|Sayım gir|Maliyeti düzenle|Düzenle|Ürün analizi ekle|Kaydet|Stokları eşitle|Senkronize et|ChatGPT ile giriş yap|Bağlantıları yönet)$/;

async function run(label, options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const requests = [];
  page.on("request", r => requests.push({method: r.method(), url: r.url()}));
  await page.addInitScript(() => { window.__csp = []; document.addEventListener("securitypolicyviolation", e => window.__csp.push(e.violatedDirective + " " + e.blockedURI)); });
  const consoleCsp = [];
  page.on("console", m => { if (/Content Security Policy/i.test(m.text())) consoleCsp.push(m.text()); });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const buttons = async () => (await page.$$eval("button, a", els => els.filter(e => e.offsetParent !== null).map(e => (e.textContent || "").trim()))).filter(t => forbiddenButtons.test(t));
  const text = async (sel) => (await page.locator(sel).first().textContent()) ?? "";
  const tag = label + ": ";

  // Ürünler ve stok
  await page.goto(origin + "/");
  await page.getByRole("heading", {level: 1, name: "Ürünler ve stok"}).waitFor();
  log(/Demo · örnek veriler · kayıt yapılmaz/.test(await text(".demo-badge")), tag + "demo işareti görünür");
  log(await page.locator(".inventory-example").count() === 1, tag + "örnek veri notu görünür");
  log((await text("tfoot")).includes(physicalTotal), tag + "Tüm envanter fiziki dip toplam ₺" + physicalTotal + " (aynı SKU'lu ilanlar çoğaltmaz)");
  await page.getByRole("button", {name: /Fiziki envanter/}).first().click();
  log((await text("tfoot")).includes(physicalTotal), tag + "Fiziki envanter dip toplam ₺" + physicalTotal);
  // Stok elden çıkarma senaryosu (#42): dip toplam, oran girişi, filtre/görünüm değişiminde korunan oran, yenilemede boş giriş.
  const liq = page.locator(".liquidation");
  const rateBox = page.getByLabel("Maliyetten zarar oranı (%)");
  const liqText = async () => ((await liq.textContent()) ?? "").replace(/\s+/g, " ");
  const amount = async (name) => ((await liq.locator(".liquidation-values > div").filter({has: page.locator("dt", {hasText: name})}).locator("dd b").textContent()) ?? "").trim();
  const amounts = async () => [await amount("Tahmini tahsilat"), await amount("Tahmini zarar")];
  log(await liq.count() === 1 && (await rateBox.inputValue()) === "" && JSON.stringify(await amounts()) === JSON.stringify(["—", "—"]) && /Dip toplam/.test(await liqText())
    && /KDV, komisyon, kargo ve diğer satış giderleri hariç/.test(await liqText()), tag + "elden çıkarma: başlangıçta oran boş, tutarlar —, gider uyarısı yazılı");
  await rateBox.fill("20");
  log(JSON.stringify(await amounts()) === JSON.stringify(["₺71.672,00", "₺17.918,00"]), tag + "elden çıkarma: tüm fiziki stok ₺89.590,00 × %20 → tahsilat ₺71.672,00, zarar ₺17.918,00 " + JSON.stringify(await amounts()));
  const search = page.getByPlaceholder("Ürün adı, SKU veya barkod ara");
  await search.fill("EV-405");
  log((await rateBox.inputValue()) === "20" && /Filtre toplamı/.test(await liqText()) && JSON.stringify(await amounts()) === JSON.stringify(["₺5.984,00", "₺1.496,00"]),
    tag + "elden çıkarma: EV-405 filtresinde oran korunur; ₺7.480,00 → tahsilat ₺5.984,00, zarar ₺1.496,00 " + JSON.stringify(await amounts()));
  await page.screenshot({path: path.join(shotDir, label + "-elden-cikarma.png"), fullPage: true});
  const liqBox = await liq.boundingBox(), viewport = page.viewportSize();
  log(!!liqBox && liqBox.x >= 0 && liqBox.x + liqBox.width <= viewport.width + 1 && await overflow() <= 0
    && await liq.locator("dd, dt").evaluateAll(els => els.every(e => e.scrollWidth <= e.clientWidth + 1)), tag + "elden çıkarma bölümü yana kaydırmadan okunur");
  await rateBox.fill("12.50");
  const dot = await amounts();
  await rateBox.fill("12,50");
  log(JSON.stringify(dot) === JSON.stringify(await amounts()) && dot[0] === "₺6.545,00", tag + "elden çıkarma: 12.50 = 12,50 → ₺6.545,00");
  for (const bad of ["101", "-5", "12,505", "abc"]) {
    await rateBox.fill(bad);
    log(JSON.stringify(await amounts()) === JSON.stringify(["—", "—"]) && await liq.getByRole("alert").count() === 1 && (await rateBox.getAttribute("aria-invalid")) === "true",
      tag + "elden çıkarma: geçersiz oran " + bad + " → —, alan açıklaması");
  }
  await rateBox.fill("0");
  log(JSON.stringify(await amounts()) === JSON.stringify(["₺7.480,00", "₺0,00"]), tag + "elden çıkarma: %0 → ₺7.480,00 / ₺0,00");
  await rateBox.fill("100");
  log(JSON.stringify(await amounts()) === JSON.stringify(["₺0,00", "₺7.480,00"]), tag + "elden çıkarma: %100 → ₺0,00 / ₺7.480,00");
  await rateBox.fill("20");
  // Görünüm değişimi: Tüm envanterde oran korunur (görünüm aramayı temizler); tek mağaza görünümünde senaryo yok.
  await page.getByRole("button", {name: /Tüm envanter/}).click();
  log((await rateBox.inputValue()) === "20" && JSON.stringify(await amounts()) === JSON.stringify(["₺71.672,00", "₺17.918,00"]), tag + "elden çıkarma: Tüm envanterde oran korunur, tutar yeni kapsamla");
  await page.getByRole("button", {name: /Trendyol/}).first().click();
  log(await liq.count() === 0, tag + "elden çıkarma: tek mağaza görünümünde gösterilmez");
  await page.getByRole("button", {name: /Fiziki envanter/}).first().click();
  log((await rateBox.inputValue()) === "20", tag + "elden çıkarma: mağaza görünümünden dönünce oran korunur");
  // Yenileme: giriş boşalır.
  await page.reload();
  await page.getByRole("heading", {level: 1, name: "Ürünler ve stok"}).waitFor();
  await page.getByRole("button", {name: /Fiziki envanter/}).first().click();
  log((await rateBox.inputValue()) === "" && JSON.stringify(await amounts()) === JSON.stringify(["—", "—"]), tag + "elden çıkarma: sayfa yenilenince giriş boş");
  const forbiddenStock = await buttons();
  log(forbiddenStock.length === 0, tag + "Ürünler ve stok'ta kayıt/bağlantı/senkron eylemi yok " + JSON.stringify(forbiddenStock));
  log(await overflow() <= 0, tag + "Ürünler ve stok yatay taşma " + await overflow());
  // Stok satış senaryosu (#38): filtreye uyan bütün fiziki ürünler, mağaza başına ayrı özet.
  const summary = page.locator(".scenario-summary");
  const summaryCards = summary.locator(".scenario-card");
  const summaryText = (await summary.textContent()) ?? "";
  // Her kartta iki kez: bilinen satış satırı ve kâr kapsamı.
  log(await summaryCards.count() === 3 && (summaryText.match(/12 SKU · 235 adet/g) ?? []).length === 6
    && (summaryText.match(/Bilinen satış · TRY/g) ?? []).length === 3 && (summaryText.match(/Kâr kapsamı/g) ?? []).length >= 3,
    tag + "mağaza özeti: Trendyol, Shopify ve Doğrudan satış ayrı; her birinde bilinen satış ve kâr kapsamı 12 SKU · 235 adet");
  log(await summary.locator(".scenario-best").count() === 1, tag + "mağaza özetinde tek “En yüksek tahmini kâr” işareti");
  await page.screenshot({path: path.join(shotDir, label + "-urunler.png"), fullPage: true});
  await page.getByRole("button", {name: "Amber kokulu mum"}).first().click();
  const dialog = page.getByRole("dialog");
  const detail = (await dialog.textContent()) ?? "";
  log(/Birim alış maliyeti/.test(detail) && /220,00/.test(detail) && /34/.test(detail), tag + "ürün detayı fiziki adet 34 ve birim maliyet 220,00");
  const card = (name) => dialog.locator(".scenario-card").filter({has: page.locator(".scenario-card-head", {hasText: name})});
  const ty = (await card("Trendyol").textContent()) ?? "", sh = (await card("Shopify").textContent()) ?? "";
  log(/34 adet/.test(ty) && /₺15\.810,00/.test(ty) && /%10 · ₺1\.581,00/.test(ty) && /₺2\.006,00/.test(ty) && /₺510,00/.test(ty) && /Toplam tahmini kâr₺4\.233,00/.test(ty),
    tag + "EV-405 Trendyol senaryosu: 34 adet, ₺15.810,00 satış, ₺4.233,00 kâr");
  log(/34 adet/.test(sh) && /%3 · ₺474,30/.test(sh) && /Toplam tahmini kâr₺5\.679,70/.test(sh), tag + "EV-405 Shopify senaryosu: 34 adet, ₺5.679,70 kâr");
  const direct = (await card("Doğrudan satış").textContent()) ?? "";
  log(await card("Doğrudan satış").count() === 1 && /34 adet/.test(direct) && /Toplam tahmini kâr₺5\.644,00/.test(direct) && /bir adet için bir birim satıcı kargosu/i.test(detail),
    tag + "EV-405 Doğrudan satış ayrı kart: 34 adet, ₺5.644,00 kâr; kargo varsayımı yazılı");
  const clipped = await dialog.locator(".scenario-card dd, .scenario-card dt, .scenario-reasons li").evaluateAll(els =>
    els.filter(e => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > window.innerWidth + 1).map(e => e.textContent));
  log(clipped.length === 0, tag + "senaryo tutarları ve gerekçeleri taşmadan okunur " + JSON.stringify(clipped.slice(0, 3)));
  await dialog.locator(".scenario").screenshot({path: path.join(shotDir, label + "-senaryo.png")});
  await dialog.getByRole("button", {name: "Piyasada ara"}).first().click();

  // Piyasa Analizi
  await page.waitForSelector("#market-product");
  const option = await page.$eval("#market-product", s => ({text: s.options[s.selectedIndex].textContent, group: s.options[s.selectedIndex].parentElement.label}));
  log(/^EV-405 · Amber kokulu mum/.test(option.text) && option.group === "Doğrudan satış", tag + "fiziki kayıttan Piyasada ara doğru SKU: " + option.text + " / " + option.group);
  await page.getByRole("button", {name: "Ara", exact: true}).click();
  await page.waitForSelector(".market-sample");
  const advice = await text(".market-advice:not(.market-rebuy)");
  log(/Mevcut birim kâr₺166,00/.test(advice), tag + "fiyat ve kâr önerisi: mevcut birim kâr ₺166,00");
  await page.fill("#market-rebuy-cost", "250,00");
  const rebuy = await text(".market-rebuy");
  log(/Senaryoda birim kâr₺136,00/.test(rebuy) && /Kayıtlı maliyete göre fark\+₺30,00/.test(rebuy), tag + "250,00 TL senaryosu: birim kâr ₺136,00, fark +₺30,00");
  log(await page.locator(".market-stats").count() === 1, tag + "piyasa özeti görünür");
  log(await overflow() <= 0, tag + "Piyasa Analizi yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-piyasa.png"), fullPage: true});
  await page.selectOption("#market-product", "");
  await page.fill("#market-query", "  taş SERAMİK kupa   adaçayı ");
  await page.getByRole("button", {name: "Ara", exact: true}).click();
  await page.waitForSelector(".market-sample");
  const cup = await page.$eval("#market-product", s => s.options[s.selectedIndex].textContent);
  log(/^EV-207/.test(cup), tag + "yazım farkıyla ad araması yerel örnek: " + cup);
  const barcode = (await page.$eval("#market-product", s => s.options[s.selectedIndex].parentElement.label)) && (await text(".market-catalog .market-hint")).match(/barkod (\d+)/)?.[1];
  await page.fill("#market-query", barcode ?? "");
  await page.getByRole("button", {name: "Ara", exact: true}).click();
  await page.waitForFunction(b => document.querySelector(".market-summary")?.textContent?.includes(b), barcode);
  log(!!barcode && await page.locator(".market-sample").count() === 1, tag + "barkodla arama yerel örnek: " + barcode);
  await page.fill("#market-query", "Apple iPhone 15");
  await page.getByRole("button", {name: "Ara", exact: true}).click();
  await page.waitForSelector(".market-offline");
  log(/Canlı arama bu demoda kapalı/.test(await text(".market-offline")) && await page.locator(".market-advice").count() === 0, tag + "bağımsız arama: canlı arama kapalı uyarısı, kart yok");
  const forbiddenMarket = await buttons();
  log(forbiddenMarket.length === 0, tag + "Piyasa Analizi'nde giriş/kayıt eylemi yok " + JSON.stringify(forbiddenMarket));

  // Ürün kârlılığı
  await page.getByRole("link", {name: "Ürün kârlılığı"}).click();
  await page.getByRole("heading", {level: 1, name: "Ürün kârlılığı"}).waitFor();
  await page.locator(".profit-table tbody tr button, tbody tr button").first().click().catch(() => {});
  const forbiddenProfit = await buttons();
  log(await page.locator("table tbody tr").count() > 0, tag + "örnek kârlılık raporu görünür");
  log(forbiddenProfit.length === 0, tag + "kârlılık raporu salt okunur " + JSON.stringify(forbiddenProfit));
  log(await overflow() <= 0, tag + "Ürün kârlılığı yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-karlilik.png"), fullPage: true});
  // Yenileme: adres #karlilik ile doğrudan açılır.
  await page.reload();
  await page.getByRole("heading", {level: 1, name: "Ürün kârlılığı"}).waitFor();

  // Yönetim Raporu → Satış Satırları (#44): ortak tablo, örnek iki ürünlü paket; ürün filtresi kargo payını ve kârı değiştirmez.
  await page.getByRole("link", {name: "Yönetim Raporu"}).click();
  await page.getByRole("heading", {level: 1, name: /Yönetim Raporu/}).waitFor();
  const mobile = (options.viewport?.width ?? 1280) < 700;
  const lines = page.locator(mobile ? ".sales-line-cards > li" : "tr.sales-line-row");
  const lineOf = (product, order) => lines.filter({hasText: product}).filter({hasText: order}).first();
  const field = async (row, label) => ((mobile
    ? await row.locator("dl > div").filter({has: page.locator("dt", {hasText: new RegExp("^" + label + "$")})}).locator("dd").textContent()
    : await row.locator("td[data-label='" + label + "']").textContent()) ?? "").replace(/\s+/g, " ").trim();
  const kupa = () => lineOf("Taş seramik kupa", "ÖRN-2044");
  const before = [await field(kupa(), "Satıcı kargo gideri"), await field(kupa(), "Net kâr/zarar"), await field(kupa(), "Komisyon"), await field(kupa(), "Toplam alış maliyeti")];
  log(before[0] === "₺48,00" && before[1].startsWith("₺216,00") && before[2].startsWith("₺96,00") && before[3] === "₺440,00",
    tag + "satış satırları: ₺800 + ₺400 paketinde kupa satırı kargo ₺48,00, maliyet ₺440,00, komisyon ₺96,00, kâr ₺216,00 " + JSON.stringify(before));
  const tahta = lineOf("Meşe servis tahtası", "ÖRN-2044");
  log(await field(tahta, "Satıcı kargo gideri") === "₺24,00" && /Tahmini/.test(await field(tahta, "Net kâr/zarar")), tag + "satış satırları: ikinci ürün kargo ₺24,00, orandan komisyonlu kâr “Tahmini”");
  log(/ÖRN-FTR-000044/.test(await field(kupa(), "Fatura no")) && await field(lineOf("Amber kokulu mum", "ÖRN-2046"), "Fatura no") === "—"
    && await field(lineOf("Amber kokulu mum", "ÖRN-2046"), "Kargo takip no") === "—", tag + "satış satırları: paylaşılmayan fatura ve takip no “—”");
  log(await lines.filter({hasText: "Doğrudan satış"}).count() === 1, tag + "satış satırları: elden satış “Doğrudan satış” olarak görünür");
  log(await page.locator(".sales-lines-coverage").filter({hasText: "1 kayıtta ürün satırı yok"}).count() === 1, tag + "satış satırları: ürün satırı olmayan kayıt için kapsam uyarısı");
  if (!mobile) log(await page.locator(".sales-lines-table thead th").count() === 15, tag + "satış satırları: masaüstünde 15 sütun");
  await page.getByPlaceholder("Ürün adı, SKU veya sipariş no ara").fill("seramik");
  const after = [await field(kupa(), "Satıcı kargo gideri"), await field(kupa(), "Net kâr/zarar")];
  log(JSON.stringify(after) === JSON.stringify(before.slice(0, 2)) && await lines.filter({hasText: "Meşe servis tahtası"}).count() === 0,
    tag + "satış satırları: ürün filtresinde kargo payı ve kâr değişmez " + JSON.stringify(after));
  log(/Filtre toplamı · 3 satır/.test((await page.locator(mobile ? ".sales-line-card-total" : ".sales-lines-table tfoot").textContent()) ?? ""), tag + "satış satırları: filtre toplamı filtrelenmiş satırları sayar");
  await page.getByPlaceholder("Ürün adı, SKU veya sipariş no ara").fill("");
  if (mobile) { await kupa().locator("summary").click(); await kupa().locator("details[open]").waitFor(); }
  await page.screenshot({path: path.join(shotDir, label + "-satis-satirlari.png"), fullPage: true});
  const dd = await page.locator(mobile ? ".sales-line-cards details[open] dd" : ".sales-lines").evaluateAll(els => els.filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).length);
  log(await overflow() <= 0 && dd === 0, tag + "Satış satırları yatay taşma " + await overflow());
  if (mobile) await kupa().getByRole("button", {name: "Sipariş detayını aç"}).click();
  else await kupa().click();
  const order = page.getByRole("dialog");
  await order.getByRole("heading", {name: "Sipariş detayı · ÖRN-2044"}).waitFor();
  log(/Taş seramik kupa/.test((await order.textContent()) ?? ""), tag + "satış satırları: satır tıklaması doğru sipariş detayını açar");
  await order.getByRole("button", {name: "Kapat", exact: true}).last().click();
  const forbiddenSales = await buttons();
  log(forbiddenSales.length === 0, tag + "Satış satırları salt okunur " + JSON.stringify(forbiddenSales));

  // Genel Bakış kokpiti (#46): panelle aynı bileşen ve hesap; her sayı örnek filtreli listeyi açar, kart = dip toplam.
  const openOverview = async () => {
    await page.getByRole("link", {name: "Genel bakış"}).click();
    await page.getByRole("heading", {level: 1, name: "Genel bakış"}).waitFor();
  };
  await openOverview();
  const areas = page.locator(".cockpit-area");
  const titles = await areas.locator("h2").allTextContents();
  const boxes = await areas.evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width}; }));
  const stacked = boxes.length === 3 && boxes[0].y < boxes[1].y && boxes[1].y < boxes[2].y && boxes.every(b => Math.abs(b.x - boxes[0].x) < 1);
  const row = boxes.length === 3 && boxes.every(b => Math.abs(b.y - boxes[0].y) < 1) && boxes[0].x < boxes[1].x && boxes[1].x < boxes[2].x;
  log(JSON.stringify(titles) === JSON.stringify(["Net kâr", "Bugün yapılacaklar", "Eksik giderler"]) && (mobile ? stacked : row),
    tag + "kokpit: " + (mobile ? "360 px'te alt alta Net kâr → Bugün yapılacaklar → Eksik giderler" : "masaüstünde üç alan yan yana") + " " + JSON.stringify(titles));
  const cardProfit = (await text("[data-cockpit=profit]")).trim();
  const cardCoverage = (await text("[data-cockpit=coverage]")).replace(/\s+/g, " ").trim();
  log(cardProfit === "₺523,40" && cardCoverage === "7 / 9 satır hesaplandı · 3 tahmini", tag + "kokpit: net kâr ₺523,40 · 7 / 9 satır · 3 tahmini " + JSON.stringify([cardProfit, cardCoverage]));
  const item = (name) => page.locator(".cockpit-item").filter({hasText: name});
  const itemValue = async (name) => ((await item(name).locator(".cockpit-item-value").textContent()) ?? "").trim();
  const counts = {open: await itemValue("Hazırlanacak sipariş"), stock: await itemValue("Stok farkı"), loss: await itemValue("Zarar eden"),
    cost: await itemValue("Alış maliyeti"), shipping: await itemValue("Satıcı kargosu"), commission: await itemValue("Komisyon")};
  log(JSON.stringify(counts) === JSON.stringify({open: "1", stock: counts.stock, loss: "1", cost: "2", shipping: "0", commission: "0"})
    && /2 satırda gider eksik/.test(await text(".cockpit-missing")), tag + "kokpit: 1 hazırlanacak, 1 zarar, 2 eksik maliyet, kargo/komisyon eksiği 0 " + JSON.stringify(counts));
  log(await overflow() <= 0, tag + "kokpit yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-kokpit.png"), fullPage: true});
  const footer = async () => ((await page.locator(mobile ? ".sales-line-card-total" : ".sales-lines-table tfoot").textContent()) ?? "").replace(/\s+/g, " ");
  const focus = async () => page.getByLabel("Satır kapsamı").inputValue();
  // Net kâr kartı → Satış satırları, aynı dönem ve para birimi; dip toplam kartla aynı.
  await page.locator(".cockpit-profit-card").click();
  await page.getByRole("heading", {level: 1, name: /Yönetim Raporu/}).waitFor();
  const coverageFooter = await footer();
  log(await focus() === "coverage" && coverageFooter.includes("₺523,40") && /7 \/ 9 satırda kâr hesaplandı · 3 tahmini/.test(coverageFooter) && /9 satır/.test(coverageFooter),
    tag + "kokpit → Satış satırları: kapsam filtresi, dip toplam ₺523,40 · 7 / 9 · 3 tahmini");
  log(await page.getByLabel("Satır para birimi").inputValue() === "TRY", tag + "kokpit → Satış satırları: para birimi TRY taşınır");
  // PR #47 4800304392: karttan geçişte tarih, kapsam ve para birimi korunur; kullanıcı para birimini elle değiştirebilir.
  const dates = await page.locator(".sales-lines-grid input[type=date]").evaluateAll(els => els.map(e => e.value));
  const expectedDates = await page.evaluate(() => {
    const day = (t) => new Intl.DateTimeFormat("en-CA", {timeZone: "Europe/Istanbul"}).format(t);
    return [day(Date.now() - 6 * 86400000), day(Date.now())];
  });
  log(JSON.stringify(dates) === JSON.stringify(expectedDates), tag + "kokpit → Satış satırları: tarih aralığı taşınır " + JSON.stringify(dates));
  await page.getByLabel("Satır para birimi").selectOption("USD");
  const usdFooter = await footer();
  log(await focus() === "coverage" && await lines.filter({hasText: "#1901"}).count() === 1 && /\$/.test(usdFooter) && !usdFooter.includes("₺"),
    tag + "Satış satırları: para birimi elle USD'ye geçer, kapsam korunur");
  await page.getByLabel("Satır para birimi").selectOption("TRY");
  log((await footer()).includes("₺523,40"), tag + "Satış satırları: TRY'ye dönünce dip toplam kartla aynı");
  await page.screenshot({path: path.join(shotDir, label + "-kokpit-net-kar-listesi.png"), fullPage: true});
  // Eksik alış maliyeti → yalnızca maliyeti boş satırlar.
  await openOverview();
  await item("Alış maliyeti").click();
  await page.getByRole("heading", {level: 1, name: /Yönetim Raporu/}).waitFor();
  const costRows = await lines.count();
  const costCells = [];
  for (let i = 0; i < costRows; i++) costCells.push(await field(lines.nth(i), "Toplam alış maliyeti"));
  log(await focus() === "missing-cost" && costRows === 2 && costCells.every(c => c === "—") && await lines.filter({hasText: "Keten peçete"}).count() === 2
    && /Filtre toplamı · 2 satır/.test(await footer()), tag + "kokpit → eksik alış maliyeti: 2 satır, ikisi de maliyetsiz " + JSON.stringify(costCells));
  // Zarar eden satırlar → kârı hesaplanabilen negatif satır.
  await openOverview();
  await item("Zarar eden").click();
  await page.getByRole("heading", {level: 1, name: /Yönetim Raporu/}).waitFor();
  log(await focus() === "loss" && await lines.count() === 1 && (await field(lines.first(), "Net kâr/zarar")).startsWith("-₺55,00"),
    tag + "kokpit → zarar eden satırlar: tam iade, kâr -₺55,00 " + JSON.stringify(await field(lines.first(), "Net kâr/zarar")));
  // Hazırlanacak sipariş → örnek hazırlanıyor siparişi.
  await openOverview();
  await item("Hazırlanacak sipariş").click();
  await page.getByRole("heading", {level: 1, name: /Yönetim Raporu/}).waitFor();
  log(await focus() === "open" && await lines.count() === 1 && await lines.filter({hasText: "ÖRN-2051"}).count() === 1, tag + "kokpit → hazırlanacak: ÖRN-2051");
  log(await overflow() <= 0, tag + "kokpit hedef listesi yatay taşma " + await overflow());
  // Menüden Yönetim Raporu açılışı hedef filtreyi taşımaz.
  await page.getByRole("link", {name: "Yönetim Raporu"}).click();
  log(await focus() === "all", tag + "menüden açılan Satış satırları varsayılan kapsamda");
  // Stok farkı → Ürünler ve stok, aynı filtre ve aynı sayı.
  await openOverview();
  await item("Stok farkı").click();
  await page.getByRole("heading", {level: 1, name: "Ürünler ve stok"}).waitFor();
  const diffButton = page.locator(".inventory-filter-diff");
  log((await diffButton.getAttribute("aria-pressed")) === "true" && ((await diffButton.locator("b").textContent()) ?? "").trim() === counts.stock,
    tag + "kokpit → stok farkı: Ürünler ve stok “Stok farkı” filtresi, sayı " + counts.stock);
  await openOverview();
  const forbiddenCockpit = await buttons();
  log(forbiddenCockpit.length === 0, tag + "kokpit salt okunur " + JSON.stringify(forbiddenCockpit));

  // Ağ ve CSP
  const csp = [...await page.evaluate(() => window.__csp), ...consoleCsp];
  const bad = requests.filter(r => { const u = new URL(r.url); return u.origin !== origin || r.method !== "GET" || !served.has(u.pathname); });
  log(bad.length === 0, tag + "istekler yalnızca aynı kaynaktan arşivdeki statik dosyalara GET (" + requests.length + " istek) " + JSON.stringify(bad));
  log(!requests.some(r => /\/api\/|\/mcp|signin-with-chatgpt|chatgpt\.site/.test(r.url)), tag + "/api/*, /mcp, giriş yolu ve üretim alan adı isteği 0");
  log(csp.length === 0, tag + "CSP ihlali 0 " + JSON.stringify(csp));
  const cookies = await context.cookies();
  log(cookies.length === 0, tag + "çerez yok");
  await context.close();
}

try {
  await run("masaustu-1280", {viewport: {width: 1280, height: 900}});
  await run("mobil-360", {viewport: {width: 360, height: 780}, isMobile: true, hasTouch: true, deviceScaleFactor: 2});
  const notFound = serverLog.filter(r => r.status !== 200 || r.missing);
  log(notFound.length === 0, "sunucu: yalnızca var olan statik dosyalar istendi " + JSON.stringify(notFound));
  // Bulunmayan yollar: çerezsiz istekle ana sayfa 200, diğerleri 404 ve ana sayfa HTML'i veya API verisi yok.
  const index = served.get("/index.html").toString("utf8");
  const home = await fetch(origin + "/");
  log(home.status === 200 && (await home.text()) === index, "çerezsiz ana sayfa 200");
  for (const probe of ["/api/market", "/api/profits", "/mcp", "/assets/bulunmayan-varlik.js", "/urunler"]) {
    const res = await fetch(origin + probe, {redirect: "manual"});
    const text = await res.text();
    log(res.status === 404 && !text.includes("<html") && !text.includes('id="root"') && !/^\s*[{[]/.test(text), probe + " → " + res.status + " (ana sayfa veya API verisi yok)");
  }
} catch (e) {
  log(false, "beklenmeyen hata: " + (e instanceof Error ? e.message : String(e)));
} finally {
  await browser.close();
  server.close();
}
log(sha256(readFileSync(archivePath)) === hash, "test sonunda arşiv dosyası değişmemiş (SHA-256 aynı)");
console.log(results.join("\n"));
console.log("Arşiv: " + archivePath + " · SHA-256 (deneme kimliği): " + hash + " · ekran görüntüleri: " + shotDir);
const failed = results.filter(r => r.startsWith("FAIL")).length;
console.log(failed ? failed + " denetim başarısız." : results.length + "/" + results.length + " denetim geçti.");
process.exit(failed ? 1 : 0);
