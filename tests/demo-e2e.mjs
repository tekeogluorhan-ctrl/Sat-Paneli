// Statik demo uçtan uca denetimi (#35): npm run test:demo-e2e
// 1. Demo derlenir ve Sites'a yüklenecek son TAR arşivi belgelerdeki komutla (scripts/pack-demo.mjs) yerel deneme
//    kimliğiyle üretilir. Arşiv dosyası yayın kapısının denetiminden geçirilir; gerçek demo/site.json boşken aynı
//    dosya kapı komutunda (scripts/publish-guard.mjs) reddedilmelidir. Çalışma ağacı temiz olmalıdır (kaynak commit).
// 2. Aynı arşiv sistemin tar aracıyla açılır; açılan dist/ yalnızca dosya sunan yerel bir sunucudan sunulur. Sunucu bulunmayan
//    yolları arşivdeki `.openai/hosting.json` `static.not_found_handling` ayarına göre yanıtlar ("none": 404; başka değer:
//    Sites'ın eski davranışı gibi ana sayfaya düşme). /, /api/market, /api/profits, /mcp ve eksik varlık yanıtları denetlenir (#40).
// 3. Playwright, çerez ve kimlik başlığı olmadan 1280 px masaüstü ve 360 px mobilde üretimdeki dokuz sekmeyi açar (#48):
//    EV-405 örnek doğrudan satışı (34 → 32, sipariş, rapor satırı, sekmeler arası durum, yenilemede sıfırlanma), yetersiz
//    stok, sipariş filtresi ve ayrıntısı, iki Yönetim raporu görünümü, yalnız bir mağazayı etkileyen komisyon değişikliği,
//    TRY/USD ayrımı, örnek mağaza bağlama/yenileme/kaldırma, stok eşitleme, Piyasa araması ve eski demo bağlantıları.
//    Tüm istekler kaydedilir: yalnızca aynı kaynaktan, arşivde bulunan dosyalara GET izinlidir; CSP ihlali sayılır.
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
import { textInvoicePdf } from "./pdf-fixtures.mjs";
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
/** #146: satış satırında aramalı ürün seçimi. */
const pickSaleProduct = async (line, sku) => { await line.getByRole("combobox", {name: "Ürün"}).fill(sku); await line.getByRole("option").filter({hasText: sku}).first().click(); };
const shotDir = process.env.DEMO_E2E_SHOTS || mkdtempSync(path.join(tmpdir(), "demo-e2e-shots-"));

// #100: Excel'den stok yükleme için küçük .xlsx (sıkıştırmasız ZIP, satır içi metin; SKU ve barkod metin hücresi).
const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function stockXlsx(rows) {
  const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const cell = (v, c, r) => { const ref = "ABCD"[c] + (r + 1); return v === null ? "" : typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`; };
  const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, c, r)).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const files = [["[Content_Types].xml", "<Types/>"], ["xl/workbook.xml", `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Stok" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`], ["xl/worksheets/sheet1.xml", sheet]];
  const parts = [], dir = [];
  let offset = 0;
  for (const [name, xml] of files) {
    const data = Buffer.from(xml), n = Buffer.from(name), sum = crc(data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(sum, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    const head = Buffer.alloc(46); head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt32LE(sum, 16); head.writeUInt32LE(data.length, 20); head.writeUInt32LE(data.length, 24); head.writeUInt16LE(n.length, 28); head.writeUInt32LE(offset, 42);
    parts.push(local, n, data); dir.push(head, n); offset += 30 + n.length + data.length;
  }
  const central = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}
const stockFile = stockXlsx([["SKU", "Ürün adı", "Barkod", "Fiziki stok adedi"], ["EV-405", null, null, 30], ["YN-100", "Yeni bardak", "0012345678905", 0],
  ["MT-132", null, null, 5], ["MT-132", null, null, 6], ["EV-207", null, null, -1]]);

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
// Dokuz sekme (#48): üretimdeki menü sırası ve sayfa başlıkları.
const tabs = [["ozet", "Genel bakış", "Satış özeti"], ["siparisler", "Siparişler", "Siparişler"], ["dogrudan-satis", "Doğrudan satış", "Doğrudan satış"],
  ["satin-alma", "Satın alma", "Satın alma"], ["cari", "Cari İşlemler", "Cari İşlemler"],
  ["urunler", "Ürünler ve stok", "Ürünler ve stok"], ["karlilik", "Fiyat ve maliyet planı", "Fiyat ve maliyet planı"], ["piyasa", "Piyasa Analizi", "Piyasa Analizi"],
  ["yonetim", "Yönetim raporu", "Yönetim raporu"], ["komisyonlar", "Komisyon oranları", "Komisyon oranları"], ["kanallar", "Bağlantılar", "Mağaza bağlantıları"]];
const heading = Object.fromEntries(tabs.map(([id, , h1]) => [id, h1]));
const demoNotice = "Demo: işlemler yalnızca bu sekmede, örnek verilerle yapılır. Sayfayı yenileyince örnek çalışma alanı başa döner; gerçek mağazaya bağlanılmaz ve sunucuya kayıt yapılmaz.";

async function run(label, options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const requests = [], errors = [];
  page.on("request", r => requests.push({method: r.method(), url: r.url()}));
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.addInitScript(() => { window.__csp = []; document.addEventListener("securitypolicyviolation", e => window.__csp.push(e.violatedDirective + " " + e.blockedURI)); });
  const consoleCsp = [];
  page.on("console", m => { if (/Content Security Policy/i.test(m.text())) consoleCsp.push(m.text()); });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const squash = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  const text = async (target) => squash(await (typeof target === "string" ? page.locator(target) : target).first().textContent());
  const h1 = (id) => page.getByRole("heading", {level: 1, name: heading[id], exact: true});
  const nav = page.locator("nav[aria-label='Ana menü'] a");
  // #89: 640 px altında yan menü gizlidir; gezinme alt çubuktan (Özet · Siparişler · Ürünler · Rapor · Diğer) yapılır.
  const phoneNav = page.getByRole("navigation", {name: "Telefon menüsü"});
  const phoneMoreIds = ["dogrudan-satis", "satin-alma", "cari", "karlilik", "piyasa", "komisyonlar", "kanallar"];
  const open = async (id) => {
    if (await nav.first().isVisible()) await nav.and(page.locator(`[href='#${id}']`)).click();
    else {
      if (phoneMoreIds.includes(id) && await phoneNav.getByRole("button", {name: "Diğer"}).getAttribute("aria-expanded") !== "true") await phoneNav.getByRole("button", {name: "Diğer"}).click();
      await phoneNav.locator(`a[href='#${id}']`).click();
    }
    await h1(id).waitFor();
  };
  // #86: Ürünler ve stok sayfa içi sekmeleri (Envanter · Stok planı · Tedarik maliyeti), adreste tutulur.
  const productTab = async (name, hash) => { await open("urunler"); await page.locator(".product-tabs").getByRole("link", {name}).click();
    await page.waitForFunction(h => location.hash === h, hash); };
  const mobile = (options.viewport?.width ?? 1280) < 700;
  const tag = label + ": ";
  // Yönetim raporu görünümü (#68): masaüstünde üç başlıklı düğme grupları, 640 px altında gruplu açılır liste.
  const viewButtons = page.getByRole("group", {name: "Yönetim raporu görünümü"});
  const viewSelect = page.getByRole("combobox", {name: "Görünüm", exact: true});
  const pickView = async (name) => (await viewSelect.isVisible()) ? viewSelect.selectOption({label: name}) : viewButtons.getByRole("button", {name, exact: true}).click();

  // Menü, demo işareti ve dokuz sekme
  await page.goto(origin + "/");
  await h1("ozet").waitFor();
  log(/Demo · örnek veriler · kayıt yapılmaz/.test(await text(".demo-badge")), tag + "demo işareti görünür");
  log(await text(".demo-notice") === demoNotice && await page.locator(".demo-notice[role=note]").count() === 1, tag + "ortak demo bildirimi: işlemler geçici, yenilemede başa döner");
  const labels = (await nav.allTextContents()).map(squash);
  log(JSON.stringify(labels) === JSON.stringify(tabs.map(([, name]) => name)), tag + "menü üretimdeki dokuz sekme ve sırayla aynı " + JSON.stringify(labels));
  // #89: telefonda alt çubuk aynı listeden; yan menü sekmeleri ve sayfa açıklaması gizli. Masaüstünde alt çubuk yok.
  if (mobile) {
    const bar = (await phoneNav.locator(":scope > a, :scope > button").allTextContents()).map(squash).join("|");
    const more = phoneNav.locator("#phone-more");
    log(bar === "Özet|Siparişler|Ürünler|Rapor|Diğer" && !(await nav.first().isVisible()) && !(await page.locator(".heading p").isVisible()) && !(await more.isVisible()),
      tag + "#89 alt çubuk Özet · Siparişler · Ürünler · Rapor · Diğer; yan menü ve açıklama gizli " + bar);
    const box = await phoneNav.boundingBox();
    log(box && Math.abs(box.y + box.height - page.viewportSize().height) <= 1 && box.width >= 359, tag + "#89 alt çubuk ekranın altına sabit " + JSON.stringify(box));
    await phoneNav.getByRole("button", {name: "Diğer"}).click();
    const moreLabels = (await more.locator("a").allTextContents()).map(squash);
    log(await more.isVisible() && JSON.stringify(moreLabels) === JSON.stringify(["Doğrudan satış", "Satın alma", "Cari İşlemler", "Fiyat ve maliyet planı", "Piyasa Analizi", "Komisyon oranları", "Bağlantılar"]),
      tag + "#89 Diğer menüsü kalan altı sekme " + JSON.stringify(moreLabels));
    await page.keyboard.press("Escape");
    log(!(await more.isVisible()) && await phoneNav.getByRole("button", {name: "Diğer"}).getAttribute("aria-expanded") === "false", tag + "#89 Escape Diğer menüsünü kapatır");
    await phoneNav.getByRole("link", {name: "Rapor"}).click();
    await h1("yonetim").waitFor();
    log(await phoneNav.getByRole("link", {name: "Rapor"}).getAttribute("aria-current") === "page", tag + "#89 Rapor sekmesi Yönetim raporunu açar, etkin işaretli");
    await open("kanallar");
    log(!(await more.isVisible()) && /active/.test(await phoneNav.getByRole("button", {name: "Diğer"}).getAttribute("class")), tag + "#89 Diğer → Bağlantılar açılır, menü kapanır, Diğer etkin");
    await open("ozet");
  } else {
    log(!(await page.getByRole("navigation", {name: "Telefon menüsü"}).isVisible()) && await page.locator(".heading p").isVisible(), tag + "#89 masaüstünde alt çubuk yok, sayfa açıklaması görünür");
  }
  for (const [id] of tabs) {
    await open(id);
    await page.waitForLoadState("networkidle");
    log(await overflow() <= 0 && await page.locator(".demo-notice").count() === 1, tag + id + " açılır, demo bildirimi görünür, yatay taşma " + await overflow());
    await page.screenshot({path: path.join(shotDir, label + "-" + id + ".png"), fullPage: true});
  }
  // Eski demo bağlantıları
  for (const [hash, id] of [["genel", "ozet"], ["urunler", "urunler"], ["piyasa", "piyasa"], ["karlilik", "karlilik"], ["yonetim", "yonetim"]]) {
    await page.goto(origin + "/#" + hash);
    await h1(id).waitFor();
    log(true, tag + "eski bağlantı #" + hash + " → " + heading[id]);
  }

  // EV-405 örnek doğrudan satış: 34 → 32, sipariş ve rapor satırı, sekmeler arası korunur, yenilemede sıfırlanır.
  const stockLine = () => page.locator(".direct-stock-list > li").filter({hasText: "EV-405"});
  const physical = async () => squash(await stockLine().locator(".direct-stock-actions b").textContent());
  await open("urunler");
  log(await physical() === "34 adet", tag + "EV-405 fiziki stok 34 adet (Ürünler ve stok › Envanter)");
  // #86: Doğrudan satış'ta fiziki envanter listesi yok; bağlantı Ürünler ve stok › Envanter'i açar. Satış formu çalışır.
  await open("dogrudan-satis");
  log(await page.locator(".direct-stock-list").count() === 0, tag + "Doğrudan satış: fiziki envanter listesi yok");
  await page.getByRole("button", {name: "Fiziki envanteri Ürünler ve stok'ta yönetin"}).click();
  await h1("urunler").waitFor();
  log(await page.evaluate(() => location.hash) === "#urunler" && await stockLine().count() === 1, tag + "Doğrudan satış → Ürünler ve stok › Envanter");
  await open("dogrudan-satis");
  // #136: yeni satışta stok kaynağı sabit "Fiziki envanter"; mağaza ilanı seçilemez, ürünler fiziki katalogdan gelir.
  const source136 = page.locator(".direct-source-value");
  await page.locator(".direct-line").first().getByRole("combobox", {name: "Ürün"}).click();
  const options136 = (await page.locator(".direct-line").first().getByRole("option").allInnerTexts()).map(squash);
  log(await page.getByRole("combobox", {name: "Stok kaynağı"}).count() === 0 && squash(await source136.textContent()) === "Fiziki envanter"
    && options136.some(o => /EV-405 · .*34 adet$/.test(o)) && !options136.some(o => /Örnek mağaza|Trendyol/.test(o)),
    tag + "#136 stok kaynağı sabit Fiziki envanter; ürünler fiziki katalogdan " + JSON.stringify(options136.slice(0, 3)));
  await pickSaleProduct(page.locator(".direct-line").first(), "EV-405");
  const units = page.getByRole("spinbutton", {name: "Adet"});
  await units.fill("35");
  await page.getByRole("button", {name: "Kaydet ve stoktan düş"}).click();
  log(/mevcut fiziki stoğu kontrol edin/.test(await text(page.getByRole("alert"))), tag + "35 adet (stoktan fazla) reddedilir");
  await units.fill("2");
  await page.getByRole("textbox", {name: /Birim satış/}).fill("465");
  await page.getByRole("textbox", {name: /KDV oranı/}).fill("20");
  // #146 inceleme 5016483569: dolu formda ürün alanındaki Enter (Escape sonrası, liste kapalı) satışı göndermez.
  const receipt = page.locator(".direct-success"), field146 = page.locator(".direct-line").first().getByRole("combobox", {name: "Ürün"});
  await field146.focus(); await field146.press("Escape"); await field146.press("Enter");
  await page.waitForTimeout(500);
  log(await field146.getAttribute("aria-expanded") === "false" && await receipt.count() === 0 && await units.inputValue() === "2",
    tag + "#146 dolu formda Escape ve Enter satış oluşturmaz");
  await page.getByRole("button", {name: "Kaydet ve stoktan düş"}).click();
  await receipt.waitFor();
  const saleNo = (await text(receipt)).match(/DS-[0-9A-F]+/)?.[0] ?? "";
  log(!!saleNo && /kaydedildi\. Fiziki stoktan düşüldü\./.test(await text(receipt)), tag + "2 adet satış " + saleNo + " kaydedildi");
  // #136: satıştan sonra EV-405'e bağlı her mağaza ilanı ayrı izlenir; demo eşitlemesi güncel adetle doğrulanınca "Eşitlendi".
  const sync136 = page.locator('.direct-sync[data-sale-sync="done"]');
  await sync136.waitFor({timeout: 15_000});
  const stores136 = (await sync136.locator(".cancel-sync-list li").allInnerTexts()).map(squash);
  log(stores136.length === 3 && stores136.every(t => /Eşitlendi/.test(t)) && (await sync136.locator('li[data-state="done"]').count()) === 3,
    tag + "#136 satış sonrası üç bağlı mağaza ayrı ayrı Eşitlendi " + JSON.stringify(stores136));
  log(await overflow() <= 0, tag + "#136 satış ve eşitleme durumu taşma yok");
  await page.screenshot({path: path.join(shotDir, label + "-136-satis-esitleme.png"), fullPage: true});
  // Ürünler ve stok
  await open("urunler");
  log(await physical() === "32 adet", tag + "fiziki stok 34 → 32");
  const evRow = page.locator(".inventory-table tbody tr").filter({hasText: "EV-405"}).first();
  const evCells = (await evRow.locator("td").allTextContents()).map(squash);
  log(evCells[0] === "32" && evCells.some(c => c.startsWith("₺7.040,00")), tag + "Ürünler ve stok: EV-405 fiziki 32, değer ₺7.040,00 " + JSON.stringify(evCells));
  // Stok yeterliliği (#53): 30 günlük örnek geçmişten satış hızı, durum süzgeci ve atıl stok sermayesi; kokpitten geçiş.
  const coverage = page.locator("#stok-yeterliligi");
  log(await coverage.count() === 0 && await page.locator("#yerine-koyma").count() === 0, tag + "Envanter sekmesinde stok planı ve tedarik maliyeti yok");
  await productTab("Stok planı", "#urunler/stok-plani");
  // Satış sonrası demo eşitlemesi mağaza aktarımını yeniler; panel yeni aktarımı 30 sn’lik yenilemede okur ve plan o zaman açılır.
  await coverage.locator("tbody tr").first().waitFor({timeout: 45_000});
  const coverageLine = await text(coverage.locator(".insight-coverage"));
  log(/Pencere: 30 gün/.test(coverageLine) && /Atıl stok sermayesi: ₺[\d.,]+,\d\d/.test(coverageLine),
    tag + "Stok yeterliliği: kullanılan pencere ve atıl stok sermayesi yazar " + coverageLine);
  const coverageChips = coverage.getByRole("group", {name: "Stok yeterliliği durumu"});
  const chipCount = async (name) => Number((await text(coverageChips.getByRole("button", {name: new RegExp("^" + name)}))).match(/(\d+)$/)?.[1]);
  // #86: varsayılan süzgeç "Sipariş ver" (öneri var) ve ilk satır sipariş zamanı gelen ürün; çipler Sipariş ver · Azalıyor · Atıl · Tümü,
  // 0 olan çip gizli; Tümü'de sıra Sipariş zamanı → Tükendi → Kritik → Az → Yeterli → Veri yetersiz → Atıl; atılda tedarik düğmesi yok.
  const chipNames = (await coverageChips.getByRole("button").allTextContents()).map(t => squash(t).replace(/\s*\d+$/, ""));
  log(await coverageChips.getByRole("button", {name: /^Sipariş ver/}).getAttribute("aria-pressed") === "true"
    && squash(await text(coverage.locator("tbody tr").first().locator("td[data-label='Durum']"))) === "Sipariş zamanı"
    && chipNames.every(n => ["Sipariş ver", "Azalıyor", "Atıl", "Tümü"].includes(n)) && chipNames.at(-1) === "Tümü",
    tag + "Stok planı: varsayılan Sipariş ver, ilk satır Sipariş zamanı; çipler " + JSON.stringify(chipNames));
  await coverageChips.getByRole("button", {name: /^Tümü/}).click();
  const rowStates = await coverage.locator("tbody tr").evaluateAll(rows => rows.map(r => r.dataset.state));
  const rank = ["order", "out", "critical", "low", "ok", "unknown", "idle"];
  const declining = rowStates.filter(st => ["out", "critical", "low"].includes(st)).length;
  log(rowStates.every((st, i) => i === 0 || rank.indexOf(rowStates[i - 1]) <= rank.indexOf(st))
    && (declining ? await chipCount("Azalıyor") === declining : await coverageChips.getByRole("button", {name: /^Azalıyor/}).count() === 0)
    && await coverage.locator("tbody tr[data-state='idle'] .coverage-lead").count() === 0,
    tag + "Stok planı: sıra " + JSON.stringify([...new Set(rowStates)]) + ", Azalıyor " + declining + ", atılda tedarik düğmesi yok");
  const coverageTotal = await chipCount("Tümü"), idleCount = await chipCount("Atıl");
  const lowCount = rowStates.filter(st => st === "out" || st === "critical").length;
  await coverageChips.getByRole("button", {name: /^Atıl/}).click();
  const idleStates = (await coverage.locator("tbody td[data-label='Durum']").allTextContents()).map(squash);
  log(coverageTotal >= idleCount && idleCount > 0 && idleStates.length === idleCount && idleStates.every(t => t === "Atıl")
    && (await coverage.locator("tbody td[data-label='Bağlı sermaye']").allTextContents()).every(t => /^₺[\d.,]+/.test(squash(t))),
    tag + "Stok yeterliliği: Atıl süzgeci " + idleCount + " / " + coverageTotal + " ürün, bağlı sermaye tutarlı");
  await coverageChips.getByRole("button", {name: /^Tümü/}).click();
  log(await coverage.locator("tbody tr").count() === coverageTotal && await overflow() <= 0, tag + "Stok yeterliliği: tüm ürünler, yatay taşma " + await overflow());
  // Sipariş önerisi (#71): öneri satırdaki stok ve 30 günlük satıştan ⌈satış × (tedarik + 7) ÷ 30⌉ − stok; tutar tedarik fiyatıyla
  // (EV-207 ₺360, MT-132 ₺410, EV-405 ₺265). Önceki adımlardaki doğrudan satışlar hızı değiştirebildiği için beklenen değer satırdan hesaplanır.
  const reorderRow = (sku) => coverage.locator("tbody tr").filter({has: page.locator("small.mono", {hasText: new RegExp("^" + sku + "$")})});
  const reorderCell = async (sku) => text(reorderRow(sku).locator("td[data-label='Sipariş önerisi']"));
  const tl = (kurus) => "₺" + (kurus / 100).toLocaleString("tr-TR", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const expectedReorder = async (sku, lead, price) => {
    const stock = Number((await text(reorderRow(sku).locator("td[data-label='Stok']"))).match(/^(\d+)/)[1]);
    const units = Number((await text(reorderRow(sku).locator("td[data-label^='Satış']"))).match(/^(\d+)/)[1]);
    const qty = Math.ceil(units * (lead + 7) / 30) - stock;
    return qty > 0 ? {qty, now: stock * 30 <= lead * units, cost: qty * price} : null;
  };
  const matches = (cell, e) => e === null ? !/adet/.test(cell) : new RegExp("^" + e.qty + " adet" + (e.now ? "Hemen" : "en geç \\d+ \\S+") + tl(e.cost).replace(/\./g, "\\.")).test(cell);
  const missingLead = (await coverage.locator("td[data-label='Sipariş önerisi']").allTextContents()).filter(t => /Tedarik süresi girilmedi/.test(t)).length;
  const e207 = await expectedReorder("EV-207", 14, 36_000), e132 = await expectedReorder("MT-132", 45, 41_000);
  const expected = [e207, e132].filter(Boolean);
  const reorderTotal = expected.reduce((n, e) => n + e.cost, 0);
  log(await chipCount("Sipariş ver") === expected.length && expected.length === 2 && missingLead >= 1 &&
    new RegExp("Sipariş önerisi: 2 ürün · " + tl(reorderTotal).replace(/\./g, "\\.") + " · " + missingLead + " satan üründe tedarik süresi girilmedi").test(await text(coverage.locator(".insight-coverage"))),
    tag + "Sipariş önerisi: 2 ürün " + tl(reorderTotal) + "; " + missingLead + " satan üründe tedarik süresi yok");
  await coverageChips.getByRole("button", {name: /^Sipariş ver/}).click();
  const reorderSkus = (await coverage.locator("tbody th small.mono").allTextContents()).map(squash).sort();
  const ev207 = await reorderCell("EV-207"), mt132 = await reorderCell("MT-132");
  log(JSON.stringify(reorderSkus) === JSON.stringify(["EV-207", "MT-132"]) && matches(ev207, e207) && matches(mt132, e132),
    tag + "Sipariş ver süzgeci: EV-207 " + ev207 + " · MT-132 " + mt132);
  // Sipariş zamanı (#84): stoku 14 günden fazla yetse de önerisi olan ürün "Yeterli" değildir; süzgeç sayısı durumla aynı.
  const stateOf = async (sku) => squash(await text(reorderRow(sku).locator("td[data-label='Durum']")));
  const orderStates = await coverage.locator("tbody tr td[data-label='Durum']").allTextContents();
  log(await stateOf("EV-207") === "Sipariş zamanı" && await stateOf("MT-132") === "Sipariş zamanı" && orderStates.every(t => squash(t) === "Sipariş zamanı")
    && orderStates.length === await chipCount("Sipariş ver"), tag + "Sipariş zamanı: EV-207 ve MT-132 'Yeterli' değil; Sipariş ver " + orderStates.length);
  await coverageChips.getByRole("button", {name: /^Tümü/}).click();
  log(/Tedarik süresi girilmedi/.test(await reorderCell("EV-405")), tag + "EV-405: Tedarik süresi girilmedi");
  await reorderRow("EV-405").getByRole("button", {name: /tedarik bilgisini gir$/}).click();
  // #86: tek Tedarik bilgisi penceresi; fiyat ve süre birlikte kaydedilir.
  const leadDialog = page.getByRole("dialog", {name: "Tedarik bilgisi"});
  const supplyPrice = leadDialog.getByLabel(/Güncel tedarik fiyatı/);
  log(await supplyPrice.inputValue() === "265,00", tag + "Tedarik bilgisi: EV-405 kayıtlı tedarik fiyatı 265,00 dolu gelir");
  await leadDialog.getByLabel("Tedarik süresi (gün)").fill("0");
  await leadDialog.getByRole("button", {name: "Kaydet"}).click();
  log(/1 ile 180 gün/.test(await text(leadDialog.getByRole("alert"))), tag + "Tedarik süresi 0 reddedilir");
  await leadDialog.getByLabel("Tedarik süresi (gün)").fill("45");
  await supplyPrice.fill("270,00");
  await leadDialog.getByRole("button", {name: "Kaydet"}).click();
  await leadDialog.waitFor({state: "hidden"});
  await reorderRow("EV-405").getByRole("button", {name: /tedarik bilgisini düzenle$/}).waitFor();
  const e405 = await expectedReorder("EV-405", 45, 27_000), ev405 = await reorderCell("EV-405");
  log(e405 !== null && matches(ev405, e405) && await chipCount("Sipariş ver") === 3 && (await text(coverage.locator(".insight-coverage"))).includes(tl(reorderTotal + e405.cost)),
    tag + "EV-405 tedarik 45 gün ve ₺270,00 birlikte → " + ev405 + "; toplam 3 ürün " + tl(reorderTotal + (e405?.cost ?? 0)));
  log(await overflow() <= 0, tag + "Sipariş önerisi yatay taşma " + await overflow());
  await reorderRow("EV-405").getByRole("button", {name: /tedarik bilgisini düzenle$/}).click();
  await leadDialog.getByLabel("Tedarik süresi (gün)").fill("");
  await supplyPrice.fill("265,00");
  await leadDialog.getByRole("button", {name: "Kaydet"}).click();
  await leadDialog.waitFor({state: "hidden"});
  await reorderRow("EV-405").getByText("Tedarik süresi girilmedi").waitFor();
  log(await chipCount("Sipariş ver") === 2, tag + "tedarik süresi kaldırılınca öneri kalkar");
  await coverage.screenshot({path: path.join(shotDir, label + "-stok-yeterliligi.png")});
  await open("ozet");
  // #85: Bugün yapılacaklar'da sayısı 0 olan madde gizli; tekrar eden metrik kartları ("Hazırlanacak sipariş", "Stok farkı") yok.
  const lowItem = page.locator(".cockpit-item").filter({hasText: "Tükenmek üzere"});
  await page.locator(".cockpit-todo .cockpit-item").first().waitFor();
  const metricTitles = (await page.locator(".metrics .metric-top > span:first-child").allTextContents()).map(squash);
  log(JSON.stringify(metricTitles) === JSON.stringify(["Sipariş tutarı", "Sipariş sayısı"]), tag + "Genel bakış metrikleri: " + JSON.stringify(metricTitles));
  const todoValues = await page.locator(".cockpit-todo .cockpit-item-value").allTextContents();
  log(todoValues.every(v => squash(v) !== "0"), tag + "Bugün yapılacaklar: 0 olan madde yok " + JSON.stringify(todoValues.map(squash)));
  if (lowCount === 0) {
    log(await lowItem.count() === 0, tag + "Genel bakış: Tükenmek üzere 0 iken gizli");
  } else {
    await lowItem.locator(".cockpit-item-value").filter({hasText: /^\d+$/}).waitFor();
    log(Number(await text(lowItem.locator(".cockpit-item-value"))) === lowCount, tag + "Genel bakış: Tükenmek üzere = Tükendi + Kritik (" + lowCount + ")");
    await lowItem.click();
    await h1("urunler").waitFor();
    await coverage.waitFor();
    log(await coverage.isVisible(), tag + "Tükenmek üzere → Ürünler ve stok · Stok yeterliliği");
  }
  // Bugün yapılacaklar kuralları (#72): Stok yeterliliği ve İadeler sonuçları, öncelik sırasıyla en çok üç madde. Örnek nakit
  // tahmini eksiye düşmediği için nakit maddesi yoktur; her madde ilgili süzgeçle açılır.
  await open("ozet");
  const todo = page.locator(".cockpit-todo");
  const ruleItem = (name) => todo.locator(".cockpit-item").filter({has: page.locator("b", {hasText: new RegExp("^" + name + "$")})});
  await ruleItem("Atıl stok").waitFor();
  const ruleNames = ["Nakit eksiye düşüyor", "Sipariş verilecek ürün", "Yüksek iadeli ürün", "Atıl stok"];
  const shownRules = (await todo.locator(".cockpit-item b").allTextContents()).map(squash).filter(n => ruleNames.includes(n));
  const idleCapital = coverageLine.match(/Atıl stok sermayesi: (₺[\d.,]+,\d\d)/)?.[1];
  log(JSON.stringify(shownRules) === JSON.stringify(ruleNames.slice(1)) && Number(await text(ruleItem("Sipariş verilecek ürün").locator(".cockpit-item-value"))) === 2
    && (await text(ruleItem("Sipariş verilecek ürün"))).includes("Önerilen alım " + tl(reorderTotal))
    && Number(await text(ruleItem("Atıl stok").locator(".cockpit-item-value"))) === idleCount && (await text(ruleItem("Atıl stok"))).includes(idleCapital + " sermaye bağlı"),
    tag + "Bugün yapılacaklar: " + JSON.stringify(shownRules) + "; sipariş 2 ürün " + tl(reorderTotal) + ", atıl " + idleCount + " ürün " + idleCapital);
  await ruleItem("Sipariş verilecek ürün").click();
  await h1("urunler").waitFor();
  await coverage.locator("tbody tr").first().waitFor({timeout: 45_000});
  log(await coverageChips.getByRole("button", {name: /^Sipariş ver/}).getAttribute("aria-pressed") === "true" && await coverage.locator("tbody tr").count() === 2
    && await page.evaluate(() => location.hash) === "#urunler/stok-plani",
    tag + "Sipariş verilecek ürün → Stok planı · Sipariş ver süzgeci (2 ürün)");
  await open("ozet");
  await ruleItem("Atıl stok").click();
  await h1("urunler").waitFor();
  await coverage.locator("tbody tr").first().waitFor({timeout: 45_000});
  log(await coverageChips.getByRole("button", {name: /^Atıl/}).getAttribute("aria-pressed") === "true" && await coverage.locator("tbody tr").count() === idleCount,
    tag + "Atıl stok → Stok yeterliliği · Atıl süzgeci (" + idleCount + " ürün)");
  await open("ozet");
  const highRule = Number(await text(ruleItem("Yüksek iadeli ürün").locator(".cockpit-item-value")));
  await ruleItem("Yüksek iadeli ürün").click();
  await h1("yonetim").waitFor();
  const highRows = page.locator("section[aria-labelledby='iadeler-urun'] tbody tr");
  await highRows.first().waitFor();
  const highChip = page.getByRole("group", {name: "İade kapsamı"}).getByRole("button", {name: /^Yüksek iade/});
  log(await page.evaluate(() => location.hash) === "#yonetim/iadeler?kapsam=yuksek" && await highChip.getAttribute("aria-pressed") === "true"
    && Number((await text(highChip)).match(/(\d+)$/)?.[1]) === highRule && await highRows.count() === highRule && highRule > 0,
    tag + "Yüksek iadeli ürün (" + highRule + ") → İadeler · Yüksek iade süzgeci, son 30 gün");
  // #84: kurulumun tedarik adımı atıl ürünleri saymaz; sayı satan stoklu ürünlerden fazla olamaz.
  await productTab("Stok planı", "#urunler/stok-plani");
  await coverage.locator("tbody tr").first().waitFor({timeout: 45_000});
  await coverageChips.getByRole("button", {name: /^Tümü/}).click();
  const sellingCount = (await coverage.locator("tbody tr").evaluateAll(rows => rows.map(r => r.dataset.state))).filter(st => st !== "idle" && st !== "out").length;
  // Panel kurulumu (#73, #85): dört kalıcı adım; varsayılan tek satır "Kurulum %N · Sıradaki: …"; yüzde = tamam / hesaplanabilen.
  // Hepsiburada'nın vadesi yok: sıradaki adım "Ödeme vadesi gir" ve Nakit'i açar. Alış/kargo/komisyon eksikleri kokpitte kalır.
  await open("ozet");
  const setup = page.locator("section.setup");
  await setup.locator(".setup-line").waitFor();
  const setupNext = setup.locator(".setup-next");
  log(await setup.locator(".setup-item").count() === 0 && squash(await text(setupNext)) === "Sıradaki: Ödeme vadesi gir (1 mağazada vade yok)",
    tag + "Panel kurulumu kapalı satır: " + squash(await text(setup.locator(".setup-line"))));
  await setupNext.click();
  await h1("yonetim").waitFor();
  await page.locator("#nakit-vadeler").waitFor();
  log(await page.evaluate(() => location.hash) === "#yonetim/nakit", tag + "Kurulum · Sıradaki → Nakit · Mağaza ödeme vadeleri");
  await open("ozet");
  const setupToggle = setup.getByRole("button", {name: "Adımları göster"});
  const showSteps = async () => { await setup.locator(".setup-line").waitFor(); if (await setupToggle.count()) await setupToggle.click(); await setup.locator(".setup-item").first().waitFor(); };
  await showSteps();
  const setupSteps = await setup.locator(".setup-item").evaluateAll(items => items.map(i => [i.querySelector("b").textContent, i.querySelector(".setup-item-status").textContent]));
  const setupStatus = Object.fromEntries(setupSteps);
  const doneSteps = setupSteps.filter(([, st]) => st === "Tamam").length;
  log(JSON.stringify(setupSteps.map(([n]) => n)) === JSON.stringify(["Mağaza bağlandı", "Ödeme vadeleri", "İşletme giderleri", "Tedarik bilgileri"])
    && squash(await text(setup.locator("h2"))) === "Kurulum %" + Math.floor(100 * doneSteps / 4)
    && (await text(setup.locator(".setup-summary"))).startsWith(doneSteps + " / 4 adım tamam")
    && await setup.getByRole("button", {name: "Adımları gizle"}).getAttribute("aria-expanded") === "true"
    && setupStatus["Mağaza bağlandı"] === "Tamam" && setupStatus["Ödeme vadeleri"] === "1 mağazada vade yok" && setupStatus["İşletme giderleri"] === "Tamam"
    && Number(setupStatus["Tedarik bilgileri"].match(/^(\d+) üründe eksik$/)?.[1]) <= sellingCount,
    tag + "Panel kurulumu: " + await text(setup.locator("h2")) + " " + JSON.stringify(setupStatus));
  log(await overflow() <= 0, tag + "Panel kurulumu yatay taşma " + await overflow());
  await setup.screenshot({path: path.join(shotDir, label + "-kurulum.png")});
  await setup.getByRole("button", {name: /^Ödeme vadeleri/}).click();
  await h1("yonetim").waitFor();
  await page.locator("#nakit-vadeler").waitFor();
  log(await page.evaluate(() => location.hash) === "#yonetim/nakit", tag + "Ödeme vadeleri → Nakit · Mağaza ödeme vadeleri");
  await open("ozet");
  await showSteps();
  await setup.getByRole("button", {name: /^İşletme giderleri/}).click();
  await page.locator("#isletme-title").waitFor();
  log(await page.evaluate(() => location.hash) === "#yonetim/isletme", tag + "İşletme giderleri → İşletme");
  await open("ozet");
  await showSteps();
  await setup.getByRole("button", {name: /^Tedarik bilgileri/}).click();
  await h1("urunler").waitFor();
  await coverage.waitFor();
  log(await coverage.isVisible(), tag + "Tedarik bilgileri → Ürünler ve stok · Stok yeterliliği");
  await productTab("Tedarik maliyeti", "#urunler/tedarik");
  // Yerine koyma maliyeti (#56): kayıtlı maliyet ve tedarik fiyatıyla stok değeri; tedarik fiyatı girişi ilanı zarara çevirir.
  const replacement = page.locator("#yerine-koyma");
  await replacement.locator("tbody tr").first().waitFor();
  const evReplacement = (await replacement.locator("table").first().locator("tbody tr").filter({hasText: "EV-405"}).locator("td").allTextContents()).map(squash);
  log(evReplacement[0] === "32 adet" && evReplacement[1] === "₺220,00" && evReplacement[2].startsWith("₺265,00") && /\+%20,45/.test(evReplacement[3])
    && /₺7\.040,00 → ₺8\.480,00\+₺1\.440,00/.test(evReplacement[4]), tag + "Yerine koyma: EV-405 ₺220,00 → ₺265,00 (+%20,45), stok değeri iki esasla " + JSON.stringify(evReplacement));
  const replacementChips = page.getByRole("group", {name: "Yerine koyma ilan kapsamı"});
  const lossCount = async () => Number((await text(replacementChips.getByRole("button", {name: /^Tedarik fiyatıyla zarar/}))).match(/(\d+)$/)?.[1]);
  const lossesBefore = await lossCount();
  // #86: tedarik fiyatı fiziki kartın "Diğer › Tedarik bilgisi" penceresinden (Envanter sekmesi).
  await open("urunler");
  await stockLine().getByLabel("Amber kokulu mum için diğer işlemler").click();
  await page.getByRole("button", {name: "Amber kokulu mum için tedarik bilgisini düzenle"}).click();
  const replacementDialog = page.getByRole("dialog", {name: "Tedarik bilgisi"});
  await replacementDialog.getByLabel(/Güncel tedarik fiyatı/).fill("480,00");
  await replacementDialog.getByRole("button", {name: "Kaydet"}).click();
  await replacementDialog.waitFor({state: "detached"});
  const cardText = await text(stockLine());
  await productTab("Tedarik maliyeti", "#urunler/tedarik");
  await page.waitForFunction((n) => {
    const b = [...document.querySelectorAll("[aria-label='Yerine koyma ilan kapsamı'] button")].find(x => x.textContent.startsWith("Tedarik fiyatıyla zarar"));
    return !!b && Number(b.textContent.match(/(\d+)$/)?.[1]) > n;
  }, lossesBefore);
  const tyLoss = (await replacement.locator("table").nth(1).locator("tbody tr").filter({hasText: "Amber kokulu mum"}).filter({hasText: "Trendyol"}).locator("td").allTextContents()).map(squash);
  log(tyLoss[0] === "₺465,00" && tyLoss[1] === "₺129,20" && tyLoss[2] === "−₺130,80" && /Tedarik fiyatıyla zarar/.test(tyLoss[3]),
    tag + "Yerine koyma: EV-405 tedarik ₺480,00 → Trendyol ₺129,20 yerine −₺130,80, zarar listesinde " + JSON.stringify(tyLoss));
  log(/Güncel tedarik fiyatı ₺480,00/.test(cardText) && await overflow() <= 0,
    tag + "Yerine koyma: fiziki kartta güncel tedarik fiyatı, yatay taşma " + await overflow());
  // #86: sekmenin başında "N ilan tedarik fiyatıyla zarar ediyor → Gör".
  const lossAlert = page.locator("[data-replacement='losses']");
  log(squash(await text(lossAlert)) === (await lossCount()) + " ilan tedarik fiyatıyla zarar ediyorGör", tag + "Tedarik maliyeti özeti: " + squash(await text(lossAlert)));
  await replacementChips.getByRole("button", {name: /^Tüm ilanlar/}).click();
  await lossAlert.getByRole("button", {name: "Gör"}).click();
  log(await replacementChips.getByRole("button", {name: /^Tedarik fiyatıyla zarar/}).getAttribute("aria-pressed") === "true", tag + "Gör → zarar eden ilanlar süzgeci");
  await replacement.screenshot({path: path.join(shotDir, label + "-yerine-koyma.png")});
  // Siparişler: kanal filtresi, arama ve ayrıntı
  await open("siparisler");
  await page.getByRole("group", {name: "Satış kanalı"}).getByRole("button", {name: /Doğrudan satış/}).click();
  const orderRows = page.locator("tr.order-row");
  log(await orderRows.count() === 2 && await orderRows.filter({hasText: saleNo}).count() === 1, tag + "Siparişler: Doğrudan satış filtresinde örnek satış ve yeni satış");
  await page.getByPlaceholder("Sipariş no, ilk ürün veya ürün kodu ara").fill(saleNo);
  log(await orderRows.count() === 1 && (await text(orderRows.first())).includes("₺930,00"), tag + "Siparişler: arama yeni satışı bulur, tutar ₺930,00");
  await orderRows.first().getByRole("button", {name: saleNo}).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  log(/Amber kokulu mum/.test(await text(dialog)) && (await text(dialog)).includes(saleNo), tag + "Siparişler: ayrıntı penceresi yeni satışı açar");
  await page.screenshot({path: path.join(shotDir, label + "-siparis-detayi.png"), fullPage: true});
  await dialog.getByRole("button", {name: "Kapat", exact: true}).last().click();
  await page.getByPlaceholder("Sipariş no, ilk ürün veya ürün kodu ara").fill("");
  await page.getByRole("group", {name: "Satış kanalı"}).getByRole("button", {name: /Tüm kanallar/}).click();
  log(await orderRows.count() > 2, tag + "Siparişler: arama ve kanal filtresi geri alınır");
  // #104 Fatura ve kargo: iki paketli ÖRN-2045, örnek PDF, başarısız değiştirme, paket bazlı takip, elden teslim, doğrudan satışta
  // kargolu paket ve yinelenen gönderim talebi. Kayıtlar bellekte; ağ isteği ve dosya yüklemesi yoktur.
  {
    const search = page.getByPlaceholder("Sipariş no, ilk ürün veya ürün kodu ara");
    const marks = async (row) => (await row.locator(".fulfill-tag").allTextContents()).map(squash);
    await search.fill("ÖRN-2045");
    const two = orderRows.filter({hasText: "ÖRN-2045"});
    log(await two.count() === 2 && JSON.stringify(await marks(two.nth(0))) === '["Fatura eksik"]' && JSON.stringify(await marks(two.nth(1))) === '["Fatura eksik"]',
      tag + "#104 iki paketli ÖRN-2045: her satırda Fatura eksik, kanal takibi olan paketlerde Takip eksik yok " + JSON.stringify([await marks(two.nth(0)), await marks(two.nth(1))]));
    await two.nth(0).getByRole("button", {name: "ÖRN-2045"}).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    const invoice = dialog.locator("[data-fulfillment='invoice']");
    log(/Fatura eksik/.test(await text(invoice.locator("h3"))) && /Kanal gönderimi henüz etkin değil/.test(await text(invoice.locator(".dispatch-box")))
      && /Kanalın fatura bilgileri/.test(await text(dialog)), tag + "#104 Fatura bölümü: eksik durumu, kanal gönderimi etkin değil, kanalın fatura bilgileri ayrı");
    await invoice.getByLabel("Fatura numarası").fill("ÖRN-F-2045");
    await invoice.getByRole("button", {name: "Numarayı kaydet"}).click();
    await invoice.getByRole("status").filter({hasText: "Fatura numarası kaydedildi."}).waitFor();
    log(/Fatura PDF eksik/.test(await text(invoice.locator("h3"))), tag + "#104 numara PDF'siz kaydedildi: Fatura PDF eksik");
    // Gerçek, açılabilir PDF (nesne konumları ve startxref hesaplanır); kesik hâli tam dosya denetiminde reddedilir.
    const realPdf = (title) => {
      const stream = "BT /F1 18 Tf 72 770 Td (" + title + ") Tj ET";
      const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
      let out = "%PDF-1.4\n"; const offsets = [];
      objs.forEach((o, i) => { offsets.push(out.length); out += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
      const xref = out.length;
      out += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + offsets.map(n => String(n).padStart(10, "0") + " 00000 n \n").join("");
      return Buffer.from(out + "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n", "latin1");
    };
    const pdf = realPdf("Ornek fatura 2045");
    await invoice.getByLabel("PDF yükle").setInputFiles({name: "örnek fatura.pdf", mimeType: "application/pdf", buffer: pdf});
    await invoice.getByRole("status").filter({hasText: "PDF yüklendi."}).waitFor();
    const link = invoice.getByRole("link", {name: /PDF'yi aç/});
    const href = await link.getAttribute("href");
    log(/^blob:/.test(href ?? "") && /Fatura tamam/.test(await text(invoice.locator("h3"))) && /örnek fatura\.pdf/.test(await text(invoice.locator(".fulfill-file"))),
      tag + "#104 örnek PDF bellekte (blob), numara korunur: Fatura tamam");
    // Başsız Chromium PDF'i görüntülemek yerine indirir: bağlantının açtığı belge indirme olarak okunur ve yüklenenle karşılaştırılır.
    const openedPdf = async (url) => {
      const viewer = await page.context().newPage();
      const [download] = await Promise.all([viewer.waitForEvent("download", {timeout: 10_000}).catch(() => null), viewer.goto(url).catch(() => undefined)]);
      let body = "";
      if (download) for await (const chunk of await download.createReadStream()) body += chunk;
      await viewer.close();
      return body;
    };
    log(await link.getAttribute("target") === "_blank" && await openedPdf(href) === pdf.toString(), tag + "#104 PDF'yi aç yeni sekmede bellekteki belgeyi açar");
    const savedAt = await text(invoice.locator(".fulfill-file p"));
    await invoice.getByLabel("PDF'yi değiştir").setInputFiles({name: "kesik.pdf", mimeType: "application/pdf", buffer: pdf.subarray(0, Math.floor(pdf.length / 2))});
    const cutRefused = await text(invoice.getByRole("alert"));
    log(/Belge kaydedilmedi: PDF eksik veya bozuk/.test(cutRefused) && /Önceki belge korunuyor/.test(cutRefused) && await link.getAttribute("href") === href
      && await text(invoice.locator(".fulfill-file p")) === savedAt && await openedPdf(href) === pdf.toString(),
      tag + "#104 inceleme: kesik PDF ile değiştirme reddedilir; önceki belge ve kayıt aynı — " + cutRefused);
    await invoice.getByLabel("PDF'yi değiştir").setInputFiles({name: "sahte.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html>sahte</html>")});
    await invoice.getByRole("alert").filter({hasText: "Dosya PDF değil"}).waitFor();
    const refused = await text(invoice.getByRole("alert"));
    log(/Belge kaydedilmedi/.test(refused) && /Önceki belge korunuyor ve açılabilir/.test(refused) && await link.getAttribute("href") === href
      && await openedPdf(href) === pdf.toString(),
      tag + "#104 başarısız değiştirme: önceki PDF açılabilir kalır — " + refused);
    // Paketler: iki kanal paketi ayrı kayıt; ikinci pakete ayrı firma ve takip numarası.
    const shipping = dialog.locator("[data-fulfillment='shipping']");
    const cards = shipping.locator("li.fulfill-package");
    log(await cards.count() === 2 && /ÖRN-TAKİP-7002/.test(await text(cards.nth(0))) && /ÖRN-TAKİP-7003/.test(await text(cards.nth(1))),
      tag + "#104 iki kanal paketi ayrı kartta, kanal takip numaralarıyla");
    await cards.nth(1).getByLabel("Kargo firması").fill("Aras Kargo");
    await cards.nth(1).getByLabel("Takip numarası").fill("DEMO-2045-2");
    await cards.nth(1).getByRole("button", {name: "Kargo bilgisini kaydet"}).click();
    await cards.nth(1).getByRole("status").filter({hasText: "Kargo bilgisi kaydedildi."}).waitFor();
    const fields = async (i) => [await cards.nth(i).getByLabel("Kargo firması").inputValue(), await cards.nth(i).getByLabel("Takip numarası").inputValue()];
    log(JSON.stringify(await fields(0)) === '["",""]' && JSON.stringify(await fields(1)) === '["Aras Kargo","DEMO-2045-2"]',
      tag + "#104 ikinci paketin takip numarası birinci pakete yazılmaz");
    // Gönderim talebi: aynı revizyon için ikinci istek ikinci iş açmaz; hiçbir yerde "Mağazaya gönderildi" yok.
    const ask = invoice.getByRole("button", {name: "Mağazaya gönderim talebi oluştur: fatura"});
    await ask.click();
    await invoice.getByRole("status").filter({hasText: "Talep sıraya alındı. Mağazaya gönderilmedi."}).waitFor();
    await ask.click();
    await invoice.getByRole("status").filter({hasText: "ikinci iş açılmadı"}).waitFor();
    log(/Gönderim talebi sırada/.test(await text(invoice.locator(".dispatch-box"))) && !/Mağazaya gönderildi|Mağazada doğrulandı/.test(await text(dialog)),
      tag + "#104 yinelenen gönderim talebi tek iş; ekran kanal gönderiminin etkin olmadığını yazar");
    log(await page.evaluate(() => { const d = document.querySelector("dialog[open]"); return d ? d.scrollWidth - d.clientWidth : 0; }) <= 0,
      tag + "#104 sipariş detayı yatay taşmadan okunur");
    await page.screenshot({path: path.join(shotDir, label + "-fatura-kargo.png"), fullPage: true});
    await dialog.getByRole("button", {name: "Kapat", exact: true}).last().click();
    log(JSON.stringify(await marks(two.nth(0))) === "[]" && JSON.stringify(await marks(two.nth(1))) === "[]",
      tag + "#104 kayıttan sonra listede ÖRN-2045 eksikleri kalktı");
    // Elden teslim: takip eksik uyarısı üretmez.
    await search.fill("HB-3002");
    const hb = orderRows.filter({hasText: "HB-3002"});
    const hbBefore = await marks(hb);
    await hb.getByRole("button", {name: "HB-3002"}).click();
    await dialog.waitFor();
    const hbCard = dialog.locator("[data-fulfillment='shipping'] li.fulfill-package").first();
    await hbCard.getByRole("radio", {name: "Elden teslim"}).check();
    await hbCard.getByRole("button", {name: "Kargo bilgisini kaydet"}).click();
    await hbCard.getByRole("status").filter({hasText: "Kargo bilgisi kaydedildi."}).waitFor();
    await dialog.getByRole("button", {name: "Kapat", exact: true}).last().click();
    const hbAfter = await marks(hb);
    log(hbBefore.includes("Takip eksik") && !hbAfter.includes("Takip eksik") && hbAfter.includes("Elden teslim") && hbAfter.includes("Fatura eksik"),
      tag + "#104 elden teslim: Takip eksik kalkar " + JSON.stringify([hbBefore, hbAfter]));
    // Doğrudan satış: varsayılan elden teslim; kargolu gönderim eklenince takip beklenir; mağazaya gönderim yok.
    await search.fill(saleNo);
    const ds = orderRows.filter({hasText: saleNo});
    const dsBefore = await marks(ds);
    await ds.getByRole("button", {name: saleNo}).click();
    await dialog.waitFor();
    await dialog.getByRole("button", {name: "Kargolu gönderim ekle"}).click();
    const newCard = dialog.locator("[data-fulfillment='shipping'] li.fulfill-package");
    await newCard.getByLabel("Kargo firması").fill("PTT Kargo");
    await newCard.getByRole("button", {name: "Paketi ekle"}).click();
    await dialog.locator("[data-fulfillment='shipping'] li.fulfill-package[aria-label='Paket']").waitFor();
    const noDispatch = await dialog.getByRole("button", {name: /Mağazaya gönderim talebi/}).count() === 0;
    await dialog.getByRole("button", {name: "Kapat", exact: true}).last().click();
    const dsAfter = await marks(ds);
    log(dsBefore.includes("Elden teslim") && !dsBefore.includes("Takip eksik") && dsAfter.includes("Takip eksik") && noDispatch,
      tag + "#104 doğrudan satış: elden teslim → kargolu paket eklenince Takip eksik; mağaza gönderimi yok " + JSON.stringify([dsBefore, dsAfter]));
    await search.fill("");
    // Kayıtlar geçicidir: yeni sekmede örnek çalışma alanı başa döner.
    const fresh = await page.context().newPage();
    await fresh.goto(origin + "/#siparisler");
    await fresh.getByPlaceholder("Sipariş no, ilk ürün veya ürün kodu ara").fill("ÖRN-2045");
    await fresh.locator("tr.order-row .fulfill-tag").nth(1).waitFor();
    const freshTags = (await fresh.locator("tr.order-row .fulfill-tag").allTextContents()).map(squash);
    log(JSON.stringify(freshTags) === '["Fatura eksik","Fatura eksik"]', tag + "#104 yeni sekmede kayıtlar yok (geçici) " + JSON.stringify(freshTags));
    await fresh.close();
  }
  // #106 Doğrudan satış iptali (ayrı sekmede, ana akışın EV-405 satışı korunur): örnek MT-132 satışı stoğa geri eklenerek iptal
  // edilir. Neden ve stok kararı olmadan onaylanmaz; çift tıklama tek iptal; liste, detay ve envanter aynı oturumda güncellenir;
  // fatura/kargo düzenlemesi kapanır; pazaryeri siparişinde işlem yok; ağ isteği yalnız aynı kaynaktaki dosyalara.
  {
    const fp = await page.context().newPage();
    const fpRequests = [];
    fp.on("request", r => fpRequests.push(r.url()));
    await fp.goto(origin + "/#urunler");
    const fpNav = fp.locator("nav[aria-label='Ana menü'] a"), fpPhone = fp.getByRole("navigation", {name: "Telefon menüsü"});
    const openIn = async (id) => {
      if (await fpNav.first().isVisible()) await fpNav.and(fp.locator(`[href='#${id}']`)).click();
      else await fpPhone.locator(`a[href='#${id}']`).click();
      await fp.getByRole("heading", {level: 1, name: heading[id], exact: true}).waitFor();
    };
    await fp.getByRole("heading", {level: 1, name: heading.urunler, exact: true}).waitFor();
    const mt132 = async () => squash(await fp.locator(".inventory-table tbody tr").filter({hasText: "MT-132"}).first().locator("td").first().textContent());
    const before = Number((await mt132()).replace(/\D/g, ""));
    await openIn("siparisler");
    const fpSearch = fp.getByPlaceholder("Sipariş no, ilk ürün veya ürün kodu ara");
    await fpSearch.fill("ÖRN-2045");
    await fp.locator("tr.order-row").first().getByRole("button", {name: "ÖRN-2045"}).click();
    const fpDialog = fp.getByRole("dialog");
    await fpDialog.waitFor();
    log(await fpDialog.getByRole("button", {name: "Satışı iptal et"}).count() === 0, tag + "#106 pazaryeri siparişinde Satışı iptal et yok");
    await fpDialog.getByRole("button", {name: "Kapat", exact: true}).last().click();
    await fpSearch.fill("MT-132");
    const saleRow = fp.locator("tr.order-row").filter({hasText: /DS-[0-9A-F]+/}).first();
    const dsNo = (await text(saleRow)).match(/DS-[0-9A-F]+/)?.[0] ?? "";
    await saleRow.getByRole("button", {name: dsNo}).click();
    await fpDialog.waitFor();
    await fpDialog.getByRole("button", {name: "Satışı iptal et"}).click();
    const form = fpDialog.locator("[data-sale-cancel]");
    const confirm = form.getByRole("button", {name: "İptali onayla"});
    const formText = await text(form);
    const disabledEmpty = await confirm.isDisabled();
    await form.getByLabel(/İptal nedeni/).fill("Müşteri teslim almadı");
    const disabledNoChoice = await confirm.isDisabled();
    const radios = form.getByRole("radio");
    const unchecked = (await radios.count()) === 2 && !(await radios.nth(0).isChecked()) && !(await radios.nth(1).isChecked());
    log(disabledEmpty && disabledNoChoice && unchecked && formText.includes(dsNo) && /₺624,00/.test(formText) && /1 adet/.test(formText)
      && /sonraki bir sayımda zaten sayıldıysa/.test(formText),
      tag + "#106 iptal formu: numara, ₺624,00, 1 adet; neden ve stok kararı seçilmeden onay kapalı; iki seçenek boş başlar");
    await form.getByRole("radio", {name: /Ürünler depoda/}).check();
    await confirm.dblclick();
    const done = fpDialog.locator("[data-sale-cancelled]");
    await done.waitFor();
    const doneText = await text(done);
    const dialogText = await text(fpDialog);
    log(/Müşteri teslim almadı/.test(doneText) && /Ürünler stoğa geri eklendi/.test(doneText) && /₺624,00/.test(doneText)
      && /İptal edildi/.test(await text(fpDialog.locator(".detail-banner"))) && !/Teslim edildi/.test(dialogText)
      && await fpDialog.getByRole("button", {name: "Satışı iptal et"}).count() === 0
      && await fpDialog.getByRole("button", {name: /Kargolu gönderim ekle|Paketi ekle|Numarayı kaydet/}).count() === 0
      && await fpDialog.getByText("PDF yükle", {exact: true}).count() === 0,
      tag + "#106 detay: İptal edildi, neden ve stok kararı; Teslim edildi ve aktif gönderim/fatura denetimleri yok");
    log(squash(await fpDialog.locator(".detail-lines td[data-head='Adet']").first().textContent()) === "1"
      && /₺624,00/.test(await text(fpDialog.locator(".detail-lines"))),
      tag + "#106 detay: orijinal kalem ve tutar tarihçede");
    const sync = fpDialog.locator("[data-cancel-sync]");
    await sync.locator("li").first().waitFor();
    const syncText = await text(sync);
    const syncStates = await sync.locator("li").evaluateAll(items => items.map(i => i.getAttribute("data-state")));
    log(/Yerel iptal kaydedildi ve kalıcıdır/.test(syncText) && syncStates.length > 0 && syncStates.every(st => st === "done" || st === "waiting")
      && await sync.getByRole("link", {name: "Bağlantılar'da eşitleme durumu"}).count() === 1,
      tag + "#106 mağaza eşitlemesi yerel iptalden ayrı ve bu iptalden sonraki durumla: " + JSON.stringify(syncStates));
    log(await fp.evaluate(() => { const d = document.querySelector("dialog[open]"); return d ? d.scrollWidth - d.clientWidth : 0; }) <= 0,
      tag + "#106 detay yatay taşmadan okunur");
    await fp.screenshot({path: path.join(shotDir, label + "-satis-iptali.png")});
    await fpDialog.getByRole("button", {name: "Kapat", exact: true}).last().click();
    const status = squash(await saleRow.locator("td[data-head='Durum'] .status-tag").textContent());
    log(status === "İptal edildi" && await saleRow.locator(".fulfill-tag").count() === 0, tag + "#106 listede İptal edildi, eksik işareti yok: " + status);
    await openIn("urunler");
    const after = Number((await mt132()).replace(/\D/g, ""));
    log(after === before + 1, tag + "#106 stoğa dönüş: MT-132 " + before + " → " + after + " (çift tıklama tek kez ekler)");
    const foreign = fpRequests.filter(u => !u.startsWith(origin + "/") || u.includes("/api/") || u.includes("/mcp"));
    log(foreign.length === 0, tag + "#106 demo iptali ağ isteği göndermez " + JSON.stringify(foreign.slice(0, 3)));
    await fp.close();
  }
  // Yönetim raporu: Kârlılık ve Satış satırları. #84: Kârlılık Net kârı ve satır sayısı kokpitle aynı (aynı son 7 gün, TRY).
  // #84: Birleşik envanter süzgeçleri mağaza ilanını sayar ve fiziki stok durumlarından farklı adlıdır.
  await open("urunler");
  const invFilters = (await page.locator(".inventory-controls button").allTextContents()).map(squash);
  log(invFilters.some(t => t.startsWith("İlan stoğu düşük")) && invFilters.some(t => t.startsWith("İlanı tükenen")) && !invFilters.some(t => /^(Düşük stok|Tükenen)/.test(t)),
    tag + "Birleşik envanter süzgeçleri: " + JSON.stringify(invFilters));
  // #84: TRY kanal dağılımında yalnız USD satan Shopify ₺0 satırıyla görünmez; not USD tutarlarına geçirir.
  await open("ozet");
  const shares = page.locator("section.channel-share");
  const shareNames = async () => (await shares.locator(".share-row b").allTextContents()).map(squash);
  const elsewhere = shares.locator(".share-elsewhere").filter({hasText: "Shopify"});
  log(!(await shareNames()).includes("Shopify") && /Shopify satışları USD para biriminde/.test(await text(elsewhere)), tag + "Kanal dağılımı TRY: " + JSON.stringify(await shareNames()) + " · " + squash(await text(elsewhere)));
  await elsewhere.getByRole("button", {name: "USD tutarlarını göster"}).click();
  await shares.locator(".share-row", {hasText: "Shopify"}).waitFor();
  log((await shareNames())[0] === "Shopify" && /\$/.test(await text(shares.locator(".share-summary strong"))), tag + "Kanal dağılımı USD: " + JSON.stringify(await shareNames()));
  await page.getByRole("combobox", {name: "Para birimi"}).selectOption("TRY");
  await shares.locator(".share-row", {hasText: "Trendyol"}).waitFor();
  await open("ozet");
  const cockpitNet = squash(await text(page.locator("[data-cockpit='profit']")));
  const cockpitLines = squash(await text(page.locator("[data-cockpit='coverage']"))).match(/^(\d+) \/ (\d+) satır/)?.slice(1).join("/");
  await open("yonetim");
  log(await page.getByRole("region", {name: "Gerçekleşen kâr özeti"}).count() + await page.locator("[aria-label='Gerçekleşen kâr özeti']").count() > 0, tag + "Yönetim raporu: Kârlılık görünümü açılır");
  const summaryBox = page.locator("section.management-summary");
  const reportNet = squash(await text(summaryBox.locator("[data-summary='net']")));
  const reportLines = await summaryBox.locator("[data-summary='coverage']").getAttribute("data-lines");
  const [doneLines, allLines] = cockpitLines.split("/").map(Number);
  const badge = squash(await text(summaryBox.locator("[data-summary='coverage'] .completeness")));
  log(badge === (doneLines === allLines ? "Kâr verisi tam" : "Kâr verisi %" + Math.floor(100 * doneLines / allLines) + " tam · " + (allLines - doneLines) + " satır eksik · Tamamla"),
    tag + "Kârlılık tamlık rozeti: " + badge);
  const profitText = await text(summaryBox);
  log(reportNet === cockpitNet && reportLines === cockpitLines && /^-?−?₺/.test(reportNet) && !/Bilinen|Kargo sonrası kâr₺/.test(profitText.replace(/\s/g, "")),
    tag + "Kârlılık Net kâr " + reportNet + " (" + reportLines + ") = kokpit " + cockpitNet + " (" + cockpitLines + "); 'Bilinen' yok");
  await summaryBox.locator("details.management-breakdown summary").click();
  const breakdown = (await summaryBox.locator(".management-breakdown dd").allTextContents()).map(v => Number(squash(v).replace(/[₺.]/g, "").replace("−", "-").replace(",", ".")));
  log(breakdown.length === 6 && Math.abs(breakdown[0] - breakdown[1] - breakdown[2] - breakdown[4] - breakdown[5]) < 0.005
    && Math.abs(breakdown[0] - breakdown[1] - breakdown[2] - breakdown[3]) < 0.005, tag + "Hesap dökümü: satış − maliyet − kargo − komisyon = Net kâr " + JSON.stringify(breakdown));
  log(await overflow() <= 0, tag + "Kârlılık özeti yatay taşma " + await overflow());
  // #89: telefonda sipariş kartları kapalı (sipariş no · tutar · net kâr); dokununca ürün satırları açılır. Masaüstünde satırlar açık.
  const orderGroup = page.locator(".management-order-group").first();
  await orderGroup.waitFor();
  const orderToggle = orderGroup.locator(".management-order-toggle");
  if (mobile) {
    const toggleName = squash(await orderToggle.getAttribute("aria-label"));
    log(await orderToggle.getAttribute("aria-expanded") === "false" && !(await orderGroup.locator(".management-line").first().isVisible())
      && /siparişi · tutar .*₺.* · net kâr .*(₺|—)/.test(toggleName), tag + "#89 telefonda sipariş kartı kapalı: " + toggleName);
    await orderToggle.click();
    log(await orderToggle.getAttribute("aria-expanded") === "true" && await orderGroup.locator(".management-line").first().isVisible(), tag + "#89 dokununca sipariş satırları açılır");
    log(await overflow() <= 0, tag + "#89 açık sipariş kartı yatay taşma " + await overflow());
    await orderToggle.click();
  } else {
    log(!(await orderToggle.isVisible()) && await orderGroup.locator(".management-line").first().isVisible(), tag + "#89 masaüstünde sipariş satırları açık, kart düğmesi yok");
  }
  await pickView("Satış satırları");
  const lines = page.locator(mobile ? ".sales-line-cards > li" : "tr.sales-line-row");
  const lineOf = (product, order) => lines.filter({hasText: product}).filter({hasText: order}).first();
  const field = async (row, name) => squash(mobile
    ? await row.locator("dl > div").filter({has: page.locator("dt", {hasText: new RegExp("^" + name + "$")})}).locator("dd").textContent()
    : await row.locator("td[data-label='" + name + "']").textContent());
  await lineOf("Amber kokulu mum", saleNo).waitFor();
  const sold = [await field(lineOf("Amber kokulu mum", saleNo), "Net adet"), await field(lineOf("Amber kokulu mum", saleNo), "Net satış tutarı"),
    await field(lineOf("Amber kokulu mum", saleNo), "Net kâr/zarar")];
  log(sold[0] === "2" && sold[1] === "₺775,00" && sold[2].startsWith("₺335,00"), tag + "Satış satırları: yeni satış 2 adet, net ₺775,00, kâr ₺335,00 " + JSON.stringify(sold));
  // #88: kapsam uyarıları tek uyarı; teknik açıklama "Nasıl hesaplanır?" içinde; telefonda kapalı kartta eksik gider ve Tamamla.
  const linesPanel = page.locator("section.sales-lines");
  log(await linesPanel.locator(".sales-lines-coverage").count() <= 1 && await linesPanel.locator("details.insight-how .sales-lines-legend").count() === 1
    && !(await linesPanel.locator(".sales-lines-legend").isVisible()), tag + "Satış satırları: en çok bir kapsam uyarısı, açıklama Nasıl hesaplanır? içinde");
  await page.screenshot({path: path.join(shotDir, label + "-satis-satirlari.png"), fullPage: true});
  log(await overflow() <= 0, tag + "Satış satırları yatay taşma " + await overflow());
  if (mobile) {
    await page.getByRole("combobox", {name: "Satır kapsamı"}).selectOption("missing");
    const missingCard = page.locator(".sales-line-cards > li").filter({has: page.locator(".sales-line-card-missing")}).first();
    await missingCard.waitFor();
    const missingText = squash(await text(missingCard.locator(".sales-line-card-missing")));
    const closed = !(await missingCard.locator("details").evaluate(d => d.open));
    await missingCard.locator(".sales-line-card-missing").getByRole("button", {name: /gideri tamamla$/}).click();
    const editDialog = page.getByRole("dialog");
    await editDialog.waitFor();
    log(closed && /^(Alış maliyeti|Satıcı kargosu|Komisyon)(, (Alış maliyeti|Satıcı kargosu|Komisyon))* eksik · Tamamla$/.test(missingText),
      tag + "Satış satırları kartı kapalıyken: " + missingText + " → gider penceresi açılır");
    await editDialog.getByRole("button", {name: "Kapat", exact: true}).last().click();
    await editDialog.waitFor({state: "detached"});
    await page.getByRole("combobox", {name: "Satır kapsamı"}).selectOption("all");
  }
  // Yenileme: örnek çalışma alanı başa döner.
  await open("urunler");
  log(await physical() === "32 adet", tag + "sekmeler arasında gezinince stok 32 kalır");
  await page.reload();
  await h1("urunler").waitFor();
  log(await physical() === "34 adet", tag + "yenileme: EV-405 stoku yeniden 34");

  // Komisyon: Hepsiburada ev tekstili oranı %13 → %20; yalnızca HB satırı değişir. Siparişler ve Yönetim raporu sipariş kârını
  // hesaplarken orandan bulunan komisyonu siparişe sabitler (üretimdeki gibi); bu yüzden oran, yenilemeden sonra bu ekranlardan önce değişir.
  await open("komisyonlar");
  await page.getByRole("combobox", {name: "Komisyon mağazası"}).selectOption({label: "Hepsiburada · Örnek HB mağazası"});
  const homeRule = () => page.locator(".commission-table tbody tr").filter({hasText: "Ev tekstili ve dekor"}).first();
  await homeRule().getByRole("button", {name: "Bitiş ata"}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Kaydet"}).click();
  await page.getByRole("dialog").waitFor({state: "detached"});
  await homeRule().getByRole("button", {name: "Yeni dönem"}).click();
  await page.getByRole("dialog").getByRole("textbox", {name: "Komisyon oranı (%)"}).fill("20");
  await page.getByRole("dialog").getByRole("button", {name: "Kaydet"}).click();
  await page.getByRole("dialog").waitFor({state: "detached"});
  const homeRates = (await page.locator(".commission-table tbody tr").filter({hasText: "Ev tekstili ve dekor"}).allTextContents()).map(squash);
  log(homeRates.some(r => /%20/.test(r)) && homeRates.some(r => /%13/.test(r)), tag + "Komisyon: HB ev tekstili eski dönem kapandı, %20 yeni dönem eklendi " + JSON.stringify(homeRates));
  await open("yonetim");
  await pickView("Satış satırları");
  await lineOf("Keten masa örtüsü", "HB-3003").waitFor();
  const commissions = [await field(lineOf("Keten masa örtüsü", "HB-3003"), "Komisyon"), await field(lineOf("Keten peçete", "ÖRN-2051"), "Komisyon")];
  log(commissions[0].startsWith("₺144,00") && commissions[1].startsWith("₺65,76"), tag + "Komisyon: HB-3003 ₺93,60 → ₺144,00, Trendyol ÖRN-2051 ₺65,76 değişmez " + JSON.stringify(commissions));
  const total = () => text(page.locator(mobile ? ".sales-line-card-total" : ".sales-lines-table tfoot"));
  const try_ = await total();
  log(await lines.filter({hasText: saleNo}).count() === 0, tag + "yenileme: satış rapordan kalkar");
  await open("siparisler");
  log(await orderRows.filter({hasText: saleNo}).count() === 0, tag + "yenileme: satış siparişlerden kalkar");
  await open("yonetim");
  await pickView("Satış satırları");
  await page.getByRole("combobox", {name: "Satır para birimi"}).selectOption("USD");
  const usd = await total();
  log(try_.includes("₺") && !try_.includes("$") && await lines.filter({hasText: "#1901"}).count() === 1 && /\$/.test(usd) && !usd.includes("₺"),
    tag + "TRY ve USD dip toplamları ayrı: " + JSON.stringify([try_.slice(0, 60), usd.slice(0, 60)]));

  // Bağlantılar: örnek n11 mağazası, hata örneği, yenileme, kaldırma, stok eşitleme.
  await open("kanallar");
  await page.getByRole("button", {name: "n11 bağlantısı ekle"}).click();
  const connect = page.getByRole("dialog");
  log(await connect.locator("input[type=password], input[name*=key i], input[name*=secret i]").count() === 0, tag + "örnek mağaza bağlama anahtar istemez");
  await connect.getByRole("combobox", {name: "Örnek mağaza"}).selectOption({label: "Örnek: hatalı anahtar (hata örneği)"});
  await connect.getByRole("button", {name: "Örnek mağazayı bağla"}).click();
  await page.waitForTimeout(300);
  const failure = await text(connect.locator(".inline-error, [role=alert], [role=status]"));
  log(failure.length > 0, tag + "hata örneği bağlanmaz: " + failure);
  await connect.getByRole("combobox", {name: "Örnek mağaza"}).selectOption({index: 0});
  await connect.getByRole("button", {name: "Örnek mağazayı bağla"}).click();
  await connect.waitFor({state: "detached"});
  const n11Sync = page.getByRole("button", {name: "n11 Örnek n11 mağazası verilerini yenile"});
  log(await n11Sync.count() === 1, tag + "n11 örnek mağazası bağlandı");
  await n11Sync.click();
  await page.waitForTimeout(300);
  await page.getByRole("button", {name: "n11 Örnek n11 mağazası bağlantısını kaldır"}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Bağlantıyı kaldır"}).click();
  await page.getByRole("dialog").waitFor({state: "detached"});
  log(await n11Sync.count() === 0, tag + "n11 örnek bağlantısı kaldırıldı");
  await page.getByRole("button", {name: "Stokları eşitle"}).click();
  await page.waitForTimeout(500);
  log(/ilan gönderildi/.test(await text("main")), tag + "Stokları eşitle örnek mağazalara sonuç yazar");
  await page.screenshot({path: path.join(shotDir, label + "-baglantilar.png"), fullPage: true});

  // Piyasa Analizi: örnek ürün araması ve eşleşmeyen arama.
  await open("piyasa");
  await page.locator("#market-query").fill("Amber kokulu mum");
  await page.getByRole("button", {name: "Ara", exact: true}).click();
  await page.waitForTimeout(500);
  const market = await text("main");
  log(!/Bu arama için örnek teklif yok/.test(market) && /Amber/.test(market), tag + "Piyasa: örnek ürün araması teklif gösterir");
  await page.locator("#market-query").fill("Apple iPhone 15");
  await page.getByRole("button", {name: "Ara", exact: true}).click();
  log(/Bu arama için örnek teklif yok/.test(await text(page.getByRole("alert"))), tag + "Piyasa: eşleşmeyen arama örnek teklif yok der");
  log(await overflow() <= 0, tag + "Piyasa yatay taşma " + await overflow());
  // Stok satış senaryosu (PR #49 inceleme 4804161946): örnek ilan ve fiziki kart fiyatı KDV hariç, örnek giderler doğrulanmış;
  // EV-405 TRY kanalları giriş gerektirmeden sayısal kâr gösterir, Shopify USD ayrı kalır. Yenileme örnek çalışma alanını sıfırlar.
  await page.reload();
  await h1("piyasa").waitFor();
  await open("urunler");
  await page.getByRole("group", {name: "Envanter görünümü"}).getByRole("button", {name: /Fiziki envanter/}).click();
  const summary = page.locator(".scenario-summary");
  await summary.locator(".scenario-card").first().waitFor();
  const storeCard = (name) => summary.locator(".scenario-card").filter({has: page.locator(".scenario-card-head", {hasText: name})});
  // Filtresiz özet (PR #49 inceleme 4804604728): bütün örnek TRY ilanlar ve fiziki kartlar doğrulanmış örnek giderle kâr kapsamında.
  const full = {};
  for (const name of ["Trendyol", "Hepsiburada", "Doğrudan satış", "Shopify"]) full[name] = squash(await storeCard(name).textContent());
  const profitOf = (t) => t.match(/Tahmini kâr(—|[−-]?₺[\d.,]+)/)?.[1] ?? "";
  const scope = (t) => t.match(/Kâr kapsamı(\d+ SKU · \d+ adet)/)?.[1] ?? "";
  log(scope(full.Trendyol) === "12 SKU · 235 adet" && /Kapsam tam/.test(full.Trendyol) && profitOf(full.Trendyol) === "₺40.412,14"
    && scope(full["Doğrudan satış"]) === "12 SKU · 235 adet" && /Kapsam tam/.test(full["Doğrudan satış"]) && profitOf(full["Doğrudan satış"]) === "₺53.659,00"
    && /Bilinen satış · TRY₺161\.814,00/.test(full.Trendyol) && /Bilinen satış · TRY₺161\.814,00/.test(full["Doğrudan satış"]),
    tag + "filtresiz özet: Trendyol 12 SKU · 235 adet ₺40.412,14, Doğrudan satış 12 SKU · 235 adet ₺53.659,00 (₺161.814,00 satış) "
      + JSON.stringify([scope(full.Trendyol), profitOf(full.Trendyol), scope(full["Doğrudan satış"]), profitOf(full["Doğrudan satış"])]));
  log(scope(full.Hepsiburada) === "4 SKU · 100 adet" && profitOf(full.Hepsiburada) === "₺15.250,40" && /İlan yok/.test(full.Hepsiburada) && /8 SKU · 135 adet/.test(full.Hepsiburada),
    tag + "filtresiz özet: Hepsiburada 4 TRY ilan (4 SKU · 100 adet) ₺15.250,40; ilanı olmayan 8 SKU · 135 adet ayrı " + JSON.stringify([scope(full.Hepsiburada), profitOf(full.Hepsiburada)]));
  log(/Bilinen satış · USD\$1\.068,00/.test(full.Shopify) && profitOf(full.Shopify) === "—" && /Farklı para birimi/.test(full.Shopify) && !/Bilinen satış · TRY/.test(full.Shopify),
    tag + "filtresiz özet: Shopify yalnız USD $1.068,00, kâr —, Farklı para birimi");
  log(await summary.locator(".scenario-best").count() === 1 && (await storeCard("Doğrudan satış").getAttribute("class")).includes("scenario-best"),
    tag + "filtresiz özette tek “En yüksek tahmini kâr”: Doğrudan satış");
  await page.screenshot({path: path.join(shotDir, label + "-urunler-ozet.png"), fullPage: true});
  await page.getByPlaceholder("Ürün adı, SKU veya barkod ara").fill("EV-405");
  await page.waitForFunction(() => /1 SKU · 34 adet/.test(document.querySelector(".scenario-summary")?.textContent ?? ""));
  const sums = {};
  for (const name of ["Trendyol", "Hepsiburada", "Doğrudan satış", "Shopify"]) sums[name] = squash(await storeCard(name).textContent());
  log(/Tahmini kâr₺4\.392,80/.test(sums.Trendyol) && /Tahmini kâr₺4\.187,10/.test(sums.Hepsiburada) && /Tahmini kâr₺5\.644,00/.test(sums["Doğrudan satış"])
    && /Bilinen satış · TRY.*₺15\.810,00/.test(sums.Trendyol) && /1 SKU · 34 adet/.test(sums.Trendyol),
    tag + "mağaza özeti EV-405: Trendyol ₺4.392,80, Hepsiburada ₺4.187,10, Doğrudan satış ₺5.644,00 (34 adet, ₺15.810,00 satış) " + JSON.stringify(sums).slice(0, 400));
  log(/Bilinen satış · USD.*\$408,00/.test(sums.Shopify) && !/₺/.test(sums.Shopify.match(/Bilinen satış · USD[^A-Za-zÇ]*/)?.[0] ?? "₺") && /Tahmini kâr—/.test(sums.Shopify)
    && /Farklı para birimi/.test(sums.Shopify), tag + "Shopify USD ayrı: $408,00 satış, kâr —, Farklı para birimi");
  log(await summary.locator(".scenario-best").count() === 1 && (await storeCard("Doğrudan satış").getAttribute("class")).includes("scenario-best"),
    tag + "EV-405 mağaza özetinde tek “En yüksek tahmini kâr”: Doğrudan satış");
  await page.locator(".inventory-panel").getByRole("button", {name: "Amber kokulu mum"}).first().click();
  const stockDialog = page.getByRole("dialog");
  await stockDialog.locator(".scenario-card").first().waitFor();
  const scenarioCard = (name) => stockDialog.locator(".scenario-card").filter({has: page.locator(".scenario-card-head", {hasText: name})});
  const ty = squash(await scenarioCard("Trendyol").textContent()), hb = squash(await scenarioCard("Hepsiburada").textContent()),
    ds = squash(await scenarioCard("Doğrudan satış").textContent()), sh = squash(await scenarioCard("Shopify").textContent());
  log(/34 adet/.test(ty) && /₺15\.810,00/.test(ty) && /Toplam tahmini kâr₺4\.392,80/.test(ty) && /Toplam tahmini kâr₺4\.187,10/.test(hb)
    && /Toplam tahmini kâr₺5\.644,00/.test(ds)
    && (await Promise.all(["Trendyol", "Hepsiburada", "Doğrudan satış"].map(n => scenarioCard(n).locator(".scenario-inputs input, .scenario-inputs select").count()))).every(n => n === 0),
    tag + "EV-405 senaryo kartları girişsiz: Trendyol ₺4.392,80, Hepsiburada ₺4.187,10, Doğrudan satış ₺5.644,00 " + JSON.stringify([ty, hb, ds].map(t => t.slice(-160))));
  log(/Farklı para birimi|Kur varsayılmaz/.test(sh) && !/Toplam tahmini kâr₺/.test(sh), tag + "EV-405 Shopify USD kartı TRY maliyetiyle hesaplanmaz");
  const clippedScenario = await stockDialog.locator(".scenario-card dd, .scenario-card dt, .scenario-reasons li").evaluateAll(els =>
    els.filter(e => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > window.innerWidth + 1).map(e => e.textContent));
  log(clippedScenario.length === 0, tag + "senaryo tutarları taşmadan okunur " + JSON.stringify(clippedScenario.slice(0, 3)));
  await stockDialog.locator(".scenario").screenshot({path: path.join(shotDir, label + "-senaryo.png")});

  // Fiziki EV-405 → Piyasada ara (PR #49 inceleme 4804161954): fiziki kartın doğrudan satış kaydıyla birim kâr ve yeniden alım.
  await stockDialog.locator(".inventory-detail-list > li").filter({has: page.locator(".inventory-detail-heading", {hasText: "Fiziki envanter"})})
    .getByRole("button", {name: "Piyasada ara"}).click();
  await h1("piyasa").waitFor();
  const option = await page.$eval("#market-product", s => ({text: s.options[s.selectedIndex].textContent, group: s.options[s.selectedIndex].parentElement.label}));
  log(/EV-405/.test(option.text) && /Amber kokulu mum/.test(option.text) && /Doğrudan satış|Fiziki/.test(option.group ?? ""),
    tag + "fiziki kayıttan Piyasada ara doğru kayıt: " + option.text + " / " + option.group);
  await page.getByRole("button", {name: "Ara", exact: true}).click();
  await page.waitForSelector(".market-rebuy");
  const advice = await text(".market-advice:not(.market-rebuy)");
  log(/Mevcut birim kâr₺166,00/.test(advice), tag + "fiyat ve kâr önerisi: mevcut birim kâr ₺166,00 " + advice.slice(0, 160));
  await page.fill("#market-rebuy-cost", "250,00");
  const rebuy = await text(".market-rebuy");
  log(/Mevcut birim kâr₺166,00/.test(rebuy) && /Senaryoda birim kâr₺136,00/.test(rebuy) && /Kayıtlı maliyete göre fark\+₺30,00/.test(rebuy),
    tag + "₺250,00 yeniden alım: birim kâr ₺136,00, fark +₺30,00");
  // #56: senaryo tutarı kullanıcı onayıyla fiziki kartın güncel tedarik fiyatı olur; kayıtlı maliyet değişmez.
  await page.getByRole("button", {name: "Tedarik fiyatı olarak kaydet"}).click();
  const confirmReplacement = page.getByRole("group", {name: "Tedarik fiyatı onayı"});
  log(/₺250,00, Amber kokulu mum fiziki kartına güncel tedarik fiyatı/.test(await text(confirmReplacement)), tag + "Piyasa: tedarik fiyatı kaydı onay ister");
  await confirmReplacement.getByRole("button", {name: "Evet, kaydet"}).click();
  await page.getByRole("status").filter({hasText: "güncel tedarik fiyatı olarak kaydedildi"}).waitFor();
  await productTab("Tedarik maliyeti", "#urunler/tedarik");
  await page.locator("#yerine-koyma table tbody tr").first().waitFor();
  const savedReplacement = (await page.locator("#yerine-koyma table").first().locator("tbody tr").filter({hasText: "EV-405"}).locator("td").allTextContents()).map(squash);
  log(savedReplacement[1] === "₺220,00" && savedReplacement[2].startsWith("₺250,00"), tag + "Piyasa → Yerine koyma: EV-405 tedarik fiyatı ₺250,00, kayıtlı maliyet ₺220,00 " + JSON.stringify(savedReplacement.slice(0, 3)));
  await open("piyasa");
  log(await overflow() <= 0, tag + "Piyasa (fiziki kısayol) yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-piyasa-fiziki.png"), fullPage: true});
  log(errors.length === 0, tag + "konsol ve sayfa hatası yok " + JSON.stringify(errors.slice(0, 3)));

  // Hakediş mutabakatı (#50): örnek dosya, ödeme emri özeti, banka teyidi, açılır detay, hata dosyası ve yenilemede temizlenme.
  await page.reload();
  await h1("piyasa").waitFor();
  await open("yonetim");
  const viewNames = (mobile ? await viewSelect.locator("option").allTextContents() : await viewButtons.getByRole("button").allTextContents()).map(squash);
  const groupNames = mobile ? await viewSelect.locator("optgroup").evaluateAll(g => g.map(x => x.label))
    : await viewButtons.getByRole("group").evaluateAll(g => g.map(x => x.getAttribute("aria-label")));
  log(await viewSelect.isVisible() === mobile && await viewButtons.isVisible() === !mobile, tag + "Yönetim raporu gezinmesi (#68): " + (mobile ? "dar ekranda açılır liste" : "masaüstünde düğme grupları"));
  log(JSON.stringify(viewNames) === JSON.stringify(["Gerçekleşen kâr", "Satış satırları", "Dönemler", "Kanallar", "İadeler", "İşletme", "Nakit", "Hakediş"]) &&
    JSON.stringify(groupNames) === JSON.stringify(["Kâr", "Ürün ve kanal", "Para"]),
    tag + "Yönetim raporu görünümleri üç başlıkta: Kâr (Kârlılık, Satış satırları, Dönemler), Ürün ve kanal (Kanallar, İadeler), Para (İşletme, Nakit, Hakediş)");
  const beforeHakedis = requests.length;
  await pickView("Hakediş");
  await page.getByRole("heading", {name: "Hakediş mutabakatı"}).waitFor();
  const hkTemplate = page.waitForEvent("download");
  await page.getByRole("button", {name: "Şablon"}).click();
  const templateFile = await hkTemplate;
  const templateText = readFileSync(await templateFile.path(), "utf8");
  log(templateFile.suggestedFilename() === "hakedis-sablonu.csv" && /^\uFEFF"Şablon sürümü";"Satıcı kimliği";"İşlem kimliği"/.test(templateText),
    tag + "Hakediş şablonu yerelde indirilir (UTF-8 BOM, ; ayırıcı)");
  await page.getByRole("button", {name: "Örnek dosyayı yükle"}).click();
  const hkOrder = (id) => page.locator(".settlement-order").filter({has: page.locator("h3", {hasText: id})});
  const hkField = async (id, name) => squash(await hkOrder(id).locator(".settlement-money > div").filter({has: page.locator("dt", {hasText: name})}).locator("dd").first().textContent());
  const hkStatus = async (id) => squash(await hkOrder(id).locator(".settlement-status").textContent());
  const hkBank = (id) => hkOrder(id).getByRole("textbox", {name: "Bankaya geçen tutar"});
  await hkOrder("HK-1001").waitFor();
  const summaryText = squash(await page.locator(".settlement-summary").textContent());
  log(/Satır15/.test(summaryText) && /Birebir tekrar1/.test(summaryText) && /Ödeme emri3/.test(summaryText) && /Geçersiz0/.test(summaryText),
    tag + "Hakediş örnek dosya özeti: 15 satır, 3 ödeme emri, 1 birebir tekrar " + summaryText.slice(0, 160));
  log(await hkField("HK-1001", "Ekstre neti") === "₺800,00" && await hkField("HK-1001", "Trendyol ödeme bildirimi") === "₺800,00"
    && await hkStatus("HK-1001") === "Tahsilat teyidi bekliyor" && (await hkField("HK-1001", "Ödeme farkı")).startsWith("—"),
    tag + "HK-1001: ekstre neti ₺800,00, Trendyol ₺800,00, banka boş → Tahsilat teyidi bekliyor");
  await hkBank("HK-1001").fill("790,00");
  log((await hkField("HK-1001", "Ödeme farkı")).startsWith("−₺10,00") && await hkStatus("HK-1001") === "Tutar farklı" && (await hkField("HK-1001", "Ekstre farkı")).startsWith("₺0,00"),
    tag + "banka ₺790,00 → ödeme farkı −₺10,00, Tutar farklı; ekstre farkı ₺0,00");
  await hkBank("HK-1001").fill("800,00");
  log((await hkField("HK-1001", "Ödeme farkı")).startsWith("₺0,00") && await hkStatus("HK-1001") === "Mutabık", tag + "banka ₺800,00 → Mutabık");
  await hkBank("HK-1001").fill("0");
  log((await hkField("HK-1001", "Ödeme farkı")).startsWith("−₺800,00") && await hkStatus("HK-1001") === "Tutar farklı", tag + "banka 0 boş sayılmaz → −₺800,00, Tutar farklı");
  await hkBank("HK-1001").fill("");
  log(await hkStatus("HK-1001") === "Tahsilat teyidi bekliyor", tag + "banka temizlenince Tahsilat teyidi bekliyor");
  log(await hkStatus("HK-1002") === "Ödeme bekliyor" && await hkField("HK-1002", "Trendyol ödeme bildirimi") === "—", tag + "HK-1002: Ödeme bekliyor, bildirim —");
  log(await hkField("HK-1003", "Ekstre neti") === "₺835,00" && await hkStatus("HK-1003") === "Tahsilat teyidi bekliyor",
    tag + "HK-1003: komisyonu düşülmüş satış ve tekrar bir kez → ekstre neti ₺835,00");
  // Açılır detay: hareket dökümü, eşleşen sipariş, panelde bulunmayan eski sipariş, sipariş ayrıntısı.
  await hkOrder("HK-1003").locator("summary").click();
  const detail3 = squash(await hkOrder("HK-1003").locator(".settlement-details").textContent());
  log(/Panelde bulunamadı · son 14 gün dışında/.test(detail3) && /1 birebir tekrar bir kez sayıldı/.test(detail3) && /ikinci kez düşülmedi/.test(detail3),
    tag + "HK-1003 detayı: eski sipariş panelde yok, tekrar ve netleştirilmiş komisyon açıklaması");
  await hkOrder("HK-1001").locator("summary").click();
  const detail1 = squash(await hkOrder("HK-1001").locator(".settlement-details").textContent());
  log(/Satış₺1\.200,00/.test(detail1) && /İade−₺200,00/.test(detail1) && /Komisyon−₺120,00/.test(detail1) && /Kargo−₺50,00/.test(detail1) && /Diğer kesinti−₺30,00/.test(detail1)
    && /Panelde eşleşti/.test(detail1) && /Sipariş durumu/.test(detail1) && /Ödeme durumuÖdendi/.test(detail1),
    tag + "HK-1001 detayı: ₺1.200 − ₺200 − ₺120 − ₺50 − ₺30; sipariş ve ödeme durumu ayrı");
  const clippedSettlement = await page.locator(".settlement dd, .settlement dt, .settlement-line, .settlement-reasons li").evaluateAll(els =>
    els.filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).map(e => e.textContent));
  log(clippedSettlement.length === 0 && await overflow() <= 0, tag + "Hakediş özet ve detay taşmadan okunur, yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-hakedis.png"), fullPage: true});
  await hkOrder("HK-1001").getByRole("button", {name: /^Sipariş ayrıntısı/}).first().click();
  const settlementDialog = page.getByRole("dialog");
  await settlementDialog.waitFor();
  log(/ÖRN-|Sipariş/.test(await text(settlementDialog)), tag + "Hakediş: eşleşen kayıt sipariş ayrıntısını açar");
  await settlementDialog.getByRole("button", {name: "Kapat", exact: true}).last().click();
  // Görünüm değişiminde oturum içi girdi korunur; mevcut rapor görünümleri çalışır.
  await hkBank("HK-1001").fill("790,00");
  await pickView("Gerçekleşen kâr");
  log(await page.locator("[aria-label='Gerçekleşen kâr özeti']").count() === 1, tag + "Hakediş'ten sonra Kârlılık görünümü açılır");
  await pickView("Satış satırları");
  await page.locator(mobile ? ".sales-line-cards > li" : "tr.sales-line-row").first().waitFor();
  await pickView("Hakediş");
  log(await hkBank("HK-1001").inputValue() === "790,00" && await hkStatus("HK-1001") === "Tutar farklı", tag + "görünüm değişiminde dosya ve banka girdisi korunur");
  // Hata dosyası: çelişen tekrar, bilinmeyen tür, USD ve başka mağaza; kesin mutabakat yok.
  const hkHead = "Şablon sürümü;Satıcı kimliği;İşlem kimliği;İşlem tarihi;İşlem türü;Para birimi;Tutar;Tutar esası;Sipariş no;Paket kimliği;Ödeme emri kimliği;Ödeme durumu;İlgili tarih";
  const hkBad = [hkHead,
    "1;Örnek mağaza;E1;01.12.2026;Satış;TRY;1.000,00;Brüt;;;HK-9;Ödendi;",
    "1;Örnek mağaza;E2;01.12.2026;Kargo;TRY;-50,00;;;;HK-9;Ödendi;",
    "1;Örnek mağaza;E2;01.12.2026;Kargo;TRY;-55,00;;;;HK-9;Ödendi;",
    "1;Örnek mağaza;E3;01.12.2026;Reklam;TRY;-10,00;;;;HK-9;Ödendi;",
    "1;Örnek mağaza;E4;01.12.2026;Satış;USD;10,00;Brüt;;;HK-9;Ödendi;",
    "1;999999;E5;01.12.2026;Satış;TRY;10,00;Brüt;;;HK-9;Ödendi;",
    "1;Örnek mağaza;E6;02.12.2026;Ödeme;TRY;950,00;;;;HK-9;Ödendi;02.12.2026"].join("\r\n");
  await page.locator(".settlement-file input[type=file]").setInputFiles({name: "hatali.csv", mimeType: "text/csv", buffer: Buffer.from(hkBad, "utf8")});
  await hkOrder("HK-9").waitFor();
  const badSummary = squash(await page.locator(".settlement-summary").textContent());
  await page.locator(".settlement-summary summary").click();
  const badReasons = squash(await page.locator(".settlement-summary .settlement-reasons").textContent());
  log(/Geçersiz1/.test(badSummary) && /Çelişen kimlik1/.test(badSummary) && /Kapsam dışı2/.test(badSummary)
    && /Bilinmeyen işlem türü/.test(badReasons) && /USD/.test(badReasons) && /Başka mağaza/.test(badReasons) && /farklı içerikle tekrar/.test(badReasons),
    tag + "hata dosyası: geçersiz tür, çelişen tekrar, USD ve başka mağaza gerekçeleriyle ayrılır");
  const hkNine = squash(await hkOrder("HK-9").textContent());
  log(await hkStatus("HK-9") !== "Mutabık" && (await hkField("HK-9", "Ekstre neti")).startsWith("—") && /kısmi/.test(hkNine) && /Kesin|çelişen|geçersiz/i.test(hkNine),
    tag + "hata dosyası: ekstre neti — (kısmi), durum " + await hkStatus("HK-9"));
  log(await hkBank("HK-1001").count() === 0, tag + "yeni dosya önceki banka girdisini taşımaz");
  await page.locator(".settlement-file input[type=file]").setInputFiles({name: "ansi.csv", mimeType: "text/csv", buffer: Buffer.from([0x49, 0xfe, 0x6c, 0x65, 0x6d])});
  log(/UTF-8 değil/.test(await text(page.locator(".settlement-source [role=alert]"))), tag + "UTF-8 olmayan dosya açıklamayla reddedilir");
  // Geciken dosya okuması (PR #51 4808122923): kaldırma, örnek dosya ve görünüm kapanışından sonra eski okuma uygulanmaz.
  await page.evaluate(() => {
    const original = File.prototype.arrayBuffer;
    window.__hkGate = [];
    File.prototype.arrayBuffer = function () {
      if (!this.name.startsWith("geciken")) return original.call(this);
      return new Promise(done => window.__hkGate.push(() => done(original.call(this))));
    };
  });
  const hkLate = Buffer.from([hkHead, "1;Örnek mağaza;L1;01.12.2026;Kargo;TRY;-5,00;;;;HK-LATE;Ödendi;", "1;Örnek mağaza;L2;02.12.2026;Ödeme;TRY;0;;;;HK-LATE;Ödendi;"].join("\r\n"), "utf8");
  const hkChooseLate = async (name) => {
    await page.locator(".settlement-file input[type=file]").setInputFiles({name, mimeType: "text/csv", buffer: hkLate});
    await page.waitForFunction(() => window.__hkGate.length === 1);
  };
  const hkRelease = async () => { await page.evaluate(() => window.__hkGate.splice(0).forEach(f => f())); await page.waitForTimeout(300); };
  const hkFileName = async () => await page.locator(".settlement-summary h3").count() ? squash(await page.locator(".settlement-summary h3").textContent()) : "";
  await page.getByRole("button", {name: "Örnek dosyayı yükle"}).click();
  await hkChooseLate("geciken-1.csv");
  await page.getByRole("button", {name: "Dosyayı kaldır"}).click();
  await hkRelease();
  log(await page.locator(".settlement-summary").count() === 0 && await hkOrder("HK-LATE").count() === 0, tag + "geciken okuma: Dosyayı kaldır sonrası eski dosya geri gelmez");
  await hkChooseLate("geciken-2.csv");
  await page.getByRole("button", {name: "Örnek dosyayı yükle"}).click();
  await hkRelease();
  log((await hkFileName()).startsWith("ornek-hakedis.csv") && await hkOrder("HK-LATE").count() === 0, tag + "geciken okuma: örnek dosya seçimi sonrası eski okuma uygulanmaz");
  await hkChooseLate("geciken-3.csv");
  await page.locator(".settlement-file input[type=file]").setInputFiles({name: "yeni.csv", mimeType: "text/csv", buffer: Buffer.from(hkBad, "utf8")});
  await hkOrder("HK-9").waitFor();
  await hkRelease();
  log((await hkFileName()).startsWith("yeni.csv") && await hkOrder("HK-LATE").count() === 0, tag + "geciken okuma: yeni dosya seçimi sonrası eski okuma uygulanmaz");
  await hkChooseLate("geciken-4.csv");
  await pickView("Gerçekleşen kâr");
  await hkRelease();
  await pickView("Hakediş");
  log((await hkFileName()).startsWith("yeni.csv") && await hkOrder("HK-LATE").count() === 0, tag + "geciken okuma: görünüm kapandıktan sonra eski okuma uygulanmaz");
  // Yenileme: dosya ve banka girdisi silinir.
  await page.getByRole("button", {name: "Örnek dosyayı yükle"}).click();
  await hkBank("HK-1001").fill("790,00");
  await page.reload();
  await h1("yonetim").waitFor();
  await pickView("Hakediş");
  log(await page.locator(".settlement-order").count() === 0 && await page.locator(".settlement-empty").count() === 1, tag + "yenileme: hakediş dosyası ve banka girdisi temizlenir");
  const hakedisRequests = requests.slice(beforeHakedis).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname) && !r.url.startsWith("blob:"));
  log(hakedisRequests.length === 0, tag + "Hakediş akışında veri isteği yok " + JSON.stringify(hakedisRequests.slice(0, 3)));
  log(errors.length === 0, tag + "Hakediş sonrası konsol ve sayfa hatası yok " + JSON.stringify(errors.slice(0, 3)));

  // Dönemler (#52): bellekteki 120 günlük örnek geçmiş; hazır ve özel dönem, kapsam, kanal ve ürün tabloları.
  const beforePeriods = requests.length;
  await pickView("Dönemler");
  await page.getByRole("heading", {name: "Dönem karşılaştırması"}).waitFor();
  const periodSummary = page.locator("section[aria-labelledby='donemler-ozet']");
  await periodSummary.waitFor();
  // #87: "Bu dönem / Önceki dönem"; varsayılan dört ölçü, sipariş ve maliyet kalemleri "Maliyet dökümü" açılırında; hücre notu yok.
  const summaryRows = (await periodSummary.locator(".insight-scroll").first().locator("tbody th").allTextContents()).map(squash);
  const breakdownBox = periodSummary.locator("details.insight-breakdown");
  const breakdownClosed = !(await breakdownBox.evaluate(d => d.open));
  await breakdownBox.locator("summary").click();
  const breakdownRows = (await breakdownBox.locator("tbody th").allTextContents()).map(squash);
  log(JSON.stringify(summaryRows) === JSON.stringify(["Net satış", "Net kâr", "Marj", "Net adet"]) && breakdownClosed
    && JSON.stringify(breakdownRows) === JSON.stringify(["Sipariş", "Ürün maliyeti", "Satıcı kargosu", "Komisyon"]),
    tag + "Dönemler: 4 ölçü " + JSON.stringify(summaryRows) + ", Maliyet dökümü kapalı başlar " + JSON.stringify(breakdownRows));
  const periodHeads = (await periodSummary.locator("thead th").allTextContents()).map(squash);
  log(!/Dönem A|Dönem B/.test(await text(".insight")) && periodHeads.includes("Bu dönem") && periodHeads.includes("Önceki dönem")
    && await periodSummary.locator("td small").count() === 0, tag + "Dönemler: 'Dönem A' yok, başlıklar Bu dönem / Önceki dönem, hücre notu yok");
  log(/Geçmiş başlangıcı:/.test(await text(".insight-controls")), tag + "Dönemler: geçmiş başlangıcı ve 14 gün notu");
  const badgeFor = (label, known, total) => known === total ? label + " tam" : label + " %" + Math.floor(100 * known / total) + " tam · " + (total - known) + " satır eksik · Tamamla";
  // Veri tamlığı rozeti (#74, #87): tabloda tek rozet; biçim her görünümde aynı. Tam geçmişte kapsam satırı yazılmaz.
  const periodBadges = (await periodSummary.locator(".completeness").allTextContents()).map(squash);
  log(periodBadges.length === 1 && /^Kâr verisi (tam|%\d+ tam · \d+ satır eksik · Tamamla)$/.test(periodBadges[0])
    && (await periodSummary.locator(".insight-coverage").count() === 0 || !/Tam geçmiş/.test(await text(periodSummary.locator(".insight-coverage")))),
    tag + "Dönemler: tek veri tamlığı rozeti " + JSON.stringify(periodBadges));
  log(await page.locator("section[aria-labelledby='donemler-magaza'] tbody tr").count() >= 2, tag + "Dönemler: kanal ve mağaza kırılımı");
  await page.getByRole("combobox", {name: "Dönem seçimi"}).selectOption("last-month");
  await page.locator("section[aria-labelledby='donemler-urun'] tbody tr").first().waitFor();
  log(await page.locator("section[aria-labelledby='donemler-urun'] tbody tr").count() >= 1, tag + "Dönemler: Geçen ay / Önceki ay, kârı değişen ürünler");
  await page.getByRole("combobox", {name: "Dönem seçimi"}).selectOption("custom");
  const dateInputs = page.locator(".insight-dates input[type=date]");
  await dateInputs.nth(2).fill("2025-01-01");
  await dateInputs.nth(3).fill("2025-01-31");
  await dateInputs.nth(0).fill("2025-02-01");
  await dateInputs.nth(1).fill("2025-02-28");
  await periodSummary.locator(".insight-coverage").getByText("Geçmiş yok").first().waitFor();
  log(/Kanal ve ürün karşılaştırması için iki dönemde de sipariş geçmişi gerekir/.test(await text(".insight")), tag + "Dönemler: geçmiş başlangıcından önceki dönem Geçmiş yok");
  await page.getByRole("combobox", {name: "Dönem seçimi"}).selectOption("last-30");
  await periodSummary.locator("tbody tr").first().waitFor();
  log(await overflow() <= 0, tag + "Dönemler yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-donemler.png"), fullPage: true});
  const periodRequests = requests.slice(beforePeriods).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname));
  log(periodRequests.length === 0, tag + "Dönemler akışında veri isteği yok " + JSON.stringify(periodRequests.slice(0, 3)));
  log(errors.length === 0, tag + "Dönemler sonrası konsol ve sayfa hatası yok " + JSON.stringify(errors.slice(0, 3)));

  const lira = (t) => { const m = (t ?? "").match(/(−?)₺([\d.]+),(\d\d)/); return m ? (m[1] ? -1 : 1) * (Number(m[2].replace(/\./g, "")) * 100 + Number(m[3])) : NaN; };
  // Kanallar (#55): ürün bazında mağaza karşılaştırması; en yüksek birim kâr işareti tek ve tutarlı; USD ayrı.
  const beforeChannels = requests.length;
  await pickView("Kanallar");
  const channelTotals = page.locator("section[aria-labelledby='kanallar-toplam']");
  await channelTotals.locator("tbody tr").first().waitFor();
  const totalNames = (await channelTotals.locator("tbody th").allTextContents()).map(squash);
  log(totalNames.some(n => /Trendyol/.test(n)) && totalNames.some(n => /Hepsiburada/.test(n)), tag + "Kanallar: kanal toplamları " + JSON.stringify(totalNames));
  // #87: hücre notu yok; telefonda kanal kartı 5 alan, ürün kartı 2 alan; masaüstünde bütün sütunlar.
  const visibleLabels = (row) => row.locator("td").evaluateAll(tds => tds.filter(td => td.offsetParent !== null).map(td => td.dataset.label));
  const totalLabels = await visibleLabels(channelTotals.locator("tbody tr").first());
  const skuLabels = await visibleLabels(page.locator("section[aria-labelledby='kanallar-urun'] article.insight-sku tbody tr").first());
  log(await channelTotals.locator("td small").count() === 0 && (mobile
    ? JSON.stringify(totalLabels) === JSON.stringify(["Net adet", "Net satış", "Kâr", "Marj", "İade"]) && JSON.stringify(skuLabels) === JSON.stringify(["Birim net kâr", "Marj"])
    : totalLabels.length === 7 && skuLabels.length === 7), tag + "Kanallar kartları: kanal " + JSON.stringify(totalLabels) + " · ürün " + JSON.stringify(skuLabels));
  const skuCards = page.locator("section[aria-labelledby='kanallar-urun'] article.insight-sku");
  const scopeChips = page.getByRole("group", {name: "Ürün kapsamı"});
  const multiCount = Number((await text(scopeChips.getByRole("button", {name: /^Birden çok/}))).match(/(\d+)$/)?.[1]);
  let consistent = multiCount > 0 && await skuCards.count() === Math.min(multiCount, 20);
  for (let i = 0; i < await skuCards.count(); i++) {
    const card = skuCards.nth(i), rowsInCard = card.locator("tbody tr");
    const units = (await card.locator("td[data-label='Birim net kâr']").allTextContents()).map(t => lira(squash(t)));
    const best = await card.locator("tr[data-best]").count();
    if (await rowsInCard.count() < 2 || best > 1) consistent = false;
    if (best === 1) {
      const bestUnit = lira(squash(await card.locator("tr[data-best] td[data-label='Birim net kâr']").textContent()));
      if (units.some(u => Number.isFinite(u) && u > bestUnit)) consistent = false;
    }
  }
  log(consistent && await page.locator("section[aria-labelledby='kanallar-urun'] .insight-badge[data-tone='ok']").count() >= 1,
    tag + "Kanallar: " + multiCount + " çok mağazalı ürün; her üründe en çok bir işaret ve işaretli mağazanın birim kârı en yüksek");
  await scopeChips.getByRole("button", {name: /^Tüm ürünler/}).click();
  const allCount = Number((await text(scopeChips.getByRole("button", {name: /^Tüm ürünler/}))).match(/(\d+)$/)?.[1]);
  log(allCount >= multiCount && await skuCards.count() === Math.min(allCount, 20), tag + "Kanallar: Tüm ürünler " + allCount);
  await page.getByRole("combobox", {name: "Para birimi"}).selectOption("USD");
  await channelTotals.getByText(/· USD$/).waitFor();
  log(JSON.stringify((await channelTotals.locator("tbody th").allTextContents()).map(squash).map(n => /Shopify/.test(n))) === "[true]", tag + "Kanallar: USD tablosunda yalnız Shopify");
  await page.getByRole("combobox", {name: "Para birimi"}).selectOption("TRY");
  log(await overflow() <= 0, tag + "Kanallar yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-kanallar.png"), fullPage: true});
  const channelRequests = requests.slice(beforeChannels).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname));
  log(channelRequests.length === 0 && errors.length === 0, tag + "Kanallar akışında veri isteği ve hata yok " + JSON.stringify([channelRequests.slice(0, 3), errors.slice(0, 3)]));
  // Katlanır açıklama (#74): varsayılan kapalı; tıklama ve klavyeyle açılıp kapanır, metin aynen görünür.
  const how = page.locator("section[aria-labelledby='kanallar-urun'] details.insight-how");
  const howText = how.locator(".insight-hint");
  const startsClosed = !(await howText.isVisible()) && !(await how.evaluate(d => d.open));
  await how.getByText("Nasıl hesaplanır?").click();
  const opened = await howText.isVisible() && /^Bekleyen ve iptal kalemler hariçtir\. Birim net kâr, kârı ve net adedi bilinen satırlardan hesaplanır/.test(squash(await text(howText)));
  await how.locator("summary").focus();
  await page.keyboard.press("Enter");
  log(startsClosed && opened && !(await how.evaluate(d => d.open)), tag + "Kanallar: Nasıl hesaplanır? kapalı başlar, tıklamayla açılır, klavyeyle kapanır");
  // Rozet kanal toplamlarının kâr satırlarından; Tamamla Satış satırlarını Kanallar'ın dönemi (Son 30 gün) ve eksik gider süzgeciyle açar.
  const channelBadge = squash(await text(channelTotals.locator(".completeness")));
  const istanbulDay = (offset) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  log(/^Kâr verisi %\d+ tam · \d+ satır eksik · Tamamla$/.test(channelBadge), tag + "Kanallar: veri tamlığı rozeti " + channelBadge);
  await channelTotals.getByRole("button", {name: "Tamamla"}).click();
  const linesScope = page.getByRole("combobox", {name: "Satır kapsamı"});
  await linesScope.waitFor();
  log(await page.evaluate(() => location.hash) === "#yonetim/satirlar" && await linesScope.inputValue() === "missing"
    && await page.getByLabel("Başlangıç", {exact: true}).inputValue() === istanbulDay(-29) && await page.getByLabel("Bitiş", {exact: true}).inputValue() === istanbulDay(0),
    tag + "Kanallar → Tamamla: Satış satırları · Eksik gideri olanlar · " + istanbulDay(-29) + " – " + istanbulDay(0));
  await pickView("Kanallar");
  await channelTotals.locator("tbody tr").first().waitFor();

  // İadeler (#57): mağaza ortalamaları, ürün × mağaza iadeleri; Yüksek iade işareti kurala uygun, toplamlar tutarlı, USD ayrı.
  const beforeReturns = requests.length;
  // Kanallar'dan İadeler'e bağlantı (#68): aynı başlıkta, adres #yonetim/iadeler.
  await page.getByRole("link", {name: /İadeler görünümü/}).click();
  log(await page.evaluate(() => location.hash) === "#yonetim/iadeler", tag + "Kanallar → İade ayrıntısı bağlantısı İadeler'i açar (#yonetim/iadeler)");
  const returnStores = page.locator("section[aria-labelledby='iadeler-kanal']");
  await returnStores.locator("tbody tr").first().waitFor();
  const pct = (t) => { const m = (t ?? "").match(/%(\d+)(?:,(\d+))?/); return m ? Number(m[1] + "." + (m[2] ?? "0")) : NaN; };
  const storeRows = returnStores.locator("tbody tr:not(.insight-total)");
  // Hücrenin ilk metin düğümü iade adedidir; altındaki "N tam · M kısmi" ayrı satırdır.
  const firstCount = async (row) => Number(await row.locator("td[data-label='İade adedi']").evaluate(td => td.childNodes[0]?.textContent ?? "0"));
  const storeRates = {};
  let storeShipping = 0, storeReturned = 0;
  for (let i = 0; i < await storeRows.count(); i++) {
    const row = storeRows.nth(i), name = squash(await row.locator("th").textContent());
    storeRates[/Trendyol/.test(name) ? "Trendyol" : /Hepsiburada/.test(name) ? "Hepsiburada" : name] = pct(await text(row.locator("td[data-label='İade oranı']")));
    const ship = lira(squash(await row.locator("td[data-label='İade kargo zararı']").textContent()));
    if (Number.isFinite(ship)) storeShipping += ship;
    storeReturned += await firstCount(row);
  }
  const returnLine = squash(await returnStores.locator(".insight-coverage").textContent());
  const totalShipping = lira(returnLine.match(/İade kargo zararı:\s*(−?₺[\d.,]+)/)?.[1]);
  const totalReturned = Number(returnLine.match(/İade:\s*(\d+) \//)?.[1]);
  log("Trendyol" in storeRates && "Hepsiburada" in storeRates && /Genel iade oranı: %/.test(returnLine) && totalShipping === storeShipping && totalShipping < 0
    && totalReturned === storeReturned && totalReturned > 0, tag + "İadeler: mağaza ortalamaları ve genel oran; kargo zararı ve iade adedi toplamları tutarlı " + JSON.stringify([storeRates, totalShipping, totalReturned]));
  const returnLabels = await visibleLabels(storeRows.first());
  log(mobile ? JSON.stringify(returnLabels) === JSON.stringify(["İade adedi", "İade oranı", "İade kargo zararı"]) : returnLabels.length === 6,
    tag + "İadeler kartı: " + JSON.stringify(returnLabels));
  const returnScope = page.getByRole("group", {name: "İade kapsamı"});
  const returnRows = page.locator("section[aria-labelledby='iadeler-urun'] tbody tr");
  const returnChip = async (name) => Number((await text(returnScope.getByRole("button", {name: new RegExp("^" + name)}))).match(/(\d+)$/)?.[1]);
  const highCount = await returnChip("Yüksek iade"), returnedCount = await returnChip("İade alanlar");
  let ruleOk = await returnRows.count() === Math.min(returnedCount, 20) && highCount >= 1, badges = 0, rowsReturned = 0;
  for (let i = 0; i < await returnRows.count(); i++) {
    const row = returnRows.nth(i), head = squash(await row.locator("th").textContent());
    const returned = await firstCount(row), rate = pct(await text(row.locator("td[data-label='İade oranı']")));
    const avg = storeRates[/Trendyol/.test(head) ? "Trendyol" : "Hepsiburada"], high = await row.locator(".insight-badge[data-tone='warn']").count() === 1;
    const expected = returned >= 2 && rate >= 10 && rate >= 1.5 * avg - 0.01;
    if (high !== expected || returned < 1) ruleOk = false;
    badges += high ? 1 : 0; rowsReturned += returned;
  }
  log(ruleOk && badges === highCount && rowsReturned === totalReturned, tag + "İadeler: " + returnedCount + " iade alan satır, " + highCount + " Yüksek iade; işaret kurala uygun (≥2 iade, ≥%10, ≥1,5 × mağaza ortalaması)");
  await returnScope.getByRole("button", {name: /^Yüksek iade/}).click();
  log(await returnRows.count() === highCount && await page.locator("section[aria-labelledby='iadeler-urun'] tbody tr:not([data-high])").count() === 0, tag + "İadeler: Yüksek iade süzgeci");
  await returnScope.getByRole("button", {name: /^Tüm ürünler/}).click();
  log(await returnRows.count() === Math.min(await returnChip("Tüm ürünler"), 20) && await returnChip("Tüm ürünler") > returnedCount, tag + "İadeler: Tüm ürünler " + await returnChip("Tüm ürünler"));
  log(await overflow() <= 0, tag + "İadeler yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-iadeler.png"), fullPage: true});
  await page.getByRole("combobox", {name: "Para birimi"}).selectOption("USD");
  await returnStores.getByText(/· USD$/).waitFor();
  log(JSON.stringify((await storeRows.locator("th").allTextContents()).map(squash).map(n => /Shopify/.test(n))) === "[true]", tag + "İadeler: USD tablosunda yalnız Shopify");
  await page.getByRole("combobox", {name: "Para birimi"}).selectOption("TRY");
  const returnRequests = requests.slice(beforeReturns).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname));
  log(returnRequests.length === 0 && errors.length === 0, tag + "İadeler akışında veri isteği ve hata yok " + JSON.stringify([returnRequests.slice(0, 3), errors.slice(0, 3)]));

  // İşletme (#54): bellekteki örnek giderler; ekleme, düzenleme ve silme net kârı değiştirir; reklam/satış oranı; USD ayrı; önceki ay.
  const beforeBusiness = requests.length;
  await pickView("İşletme");
  const business = page.locator("section[aria-labelledby='isletme-ozet']");
  await business.locator("tr.insight-total").waitFor();
  const businessRows = async () => (await business.locator("tbody tr").allTextContents()).map(squash);
  const netNow = async () => lira(await text(business.locator("tr.insight-total td")));
  const firstRows = await businessRows(), net0 = await netNow();
  const productProfit = lira(firstRows.find(r => r.startsWith("Komisyon sonrası ürün kârı")));
  // #88: kâr satırında kapsam notu yok; rozet tablodaki satır sayısıyla (data-lines) aynı.
  const profitCell = business.locator("tbody tr").filter({hasText: "Komisyon sonrası ürün kârı"}).locator("td");
  const businessRatio = await profitCell.locator("small").count() === 0 ? (await profitCell.getAttribute("data-lines")).split("/").map(Number) : null;
  const businessBadge = squash(await text(business.locator(".completeness")));
  log(!!businessRatio && businessBadge === badgeFor("Kâr verisi", ...businessRatio), tag + "İşletme: veri tamlığı rozeti " + businessBadge);
  log(firstRows.some(r => /^Kira−₺4\.000,00/.test(r)) && firstRows.some(r => /^Reklam−₺2\.100,00/.test(r)) && firstRows.some(r => /^Yazılım−₺350,00/.test(r))
    && net0 === productProfit - 695000, tag + "İşletme: işletme net kârı = ürün kârı − ₺6.950,00 bu ay giderleri " + JSON.stringify([productProfit, net0]));
  const adRows = page.locator("section[aria-labelledby='isletme-reklam'] tbody tr");
  const tyAd = (await adRows.filter({hasText: "Trendyol"}).first().locator("td").allTextContents()).map(squash);
  const acos = Number((tyAd[2].match(/%([\d,]+)/)?.[1] ?? "").replace(",", "."));
  log(tyAd[0] === "₺1.500,00" && Math.abs(acos - 100 * 150000 / lira(tyAd[1])) < 0.01 && await adRows.filter({hasText: "EV-405"}).count() === 1
    && !/ACoS/.test(await text("section[aria-labelledby='isletme-reklam']")) && (await page.locator("section[aria-labelledby='isletme-reklam'] thead th").allTextContents()).map(squash).includes("Reklam / satış"),
    tag + "İşletme: Trendyol reklamı Reklam / satış = reklam ÷ net satış " + JSON.stringify(tyAd.slice(0, 3)) + ", SKU'ya bağlı Hepsiburada reklamı ayrı satırda; ACoS yok");
  const expenseDialog = page.getByRole("dialog");
  await page.getByRole("button", {name: "Gider ekle"}).click();
  await expenseDialog.getByLabel("Kategori").selectOption("staff");
  await expenseDialog.getByLabel("KDV hariç tutar").fill("2.500,00");
  await expenseDialog.getByLabel("Not").fill("Yarı zamanlı");
  await expenseDialog.getByRole("button", {name: "Kaydet"}).click();
  await expenseDialog.waitFor({state: "detached"});
  log(await netNow() === net0 - 250000 && (await businessRows()).some(r => /^Personel−₺2\.500,00/.test(r)), tag + "İşletme: ₺2.500,00 personel gideri eklendi, net kâr ₺2.500,00 azaldı");
  // #88: gider satırı tek satır (Tür · Hedef · Tutar); satıra dokunmak düzenlemeyi açar; Sil düzenleme penceresinde, onaylı.
  const personelRow = page.locator("section[aria-labelledby='isletme-giderler'] tbody tr").filter({hasText: "Personel"});
  log(JSON.stringify((await page.locator("section[aria-labelledby='isletme-giderler'] thead th").allTextContents()).map(squash)) === JSON.stringify(["Tür", "Hedef", "Tutar"])
    && await page.locator("section[aria-labelledby='isletme-giderler'] tbody button", {hasText: /^Sil$/}).count() === 0, tag + "İşletme gider satırı: Tür · Hedef · Tutar, satırda Sil yok");
  await personelRow.locator("td[data-label='Tutar']").click();
  await expenseDialog.getByRole("heading", {name: "Gideri düzenle"}).waitFor();
  await expenseDialog.getByLabel("KDV hariç tutar").fill("3000");
  await expenseDialog.getByRole("button", {name: "Kaydet"}).click();
  await expenseDialog.waitFor({state: "detached"});
  log(await netNow() === net0 - 300000, tag + "İşletme: gider ₺3.000,00 olarak düzenlendi");
  await page.getByRole("button", {name: /^Düzenle: Personel/}).click();
  await expenseDialog.getByRole("button", {name: "Sil"}).click();
  await expenseDialog.getByRole("group", {name: "Silme onayı"}).getByText("Bu gider silinsin mi?").waitFor();
  await expenseDialog.getByRole("button", {name: "Evet, sil"}).click();
  await expenseDialog.waitFor({state: "detached"});
  await page.waitForFunction(() => !/Personel/.test(document.querySelector("section[aria-labelledby='isletme-ozet']")?.textContent ?? ""));
  log(await netNow() === net0, tag + "İşletme: gider silindi, net kâr eski değerinde");
  await page.getByRole("combobox", {name: "Para birimi"}).selectOption("USD");
  await business.getByText(/· USD$/).waitFor();
  log(/\$20,00/.test(await text("section[aria-labelledby='isletme-reklam']")) && !(await businessRows()).some(r => /Kira/.test(r)),
    tag + "İşletme: USD görünümünde yalnız USD reklamı; TRY giderleri girmez");
  await page.getByRole("combobox", {name: "Para birimi"}).selectOption("TRY");
  const thisMonth = await text(business.locator("h3"));
  await page.getByRole("button", {name: "Önceki ay"}).click();
  await page.waitForFunction((prior) => { const h = document.querySelector("section[aria-labelledby='isletme-ozet'] h3"); return !!h && h.textContent !== prior; }, thisMonth);
  await business.locator("tr.insight-total").waitFor();
  log((await businessRows()).some(r => /^Muhasebe−₺750,00/.test(r)) && Number.isFinite(await netNow()), tag + "İşletme: önceki ay " + await text(business.locator("h3")));
  log(await overflow() <= 0, tag + "İşletme yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-isletme.png"), fullPage: true});
  const businessRequests = requests.slice(beforeBusiness).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname));
  log(businessRequests.length === 0, tag + "İşletme akışında veri isteği yok " + JSON.stringify(businessRequests.slice(0, 3)));
  log(errors.length === 0, tag + "İşletme sonrası konsol ve sayfa hatası yok " + JSON.stringify(errors.slice(0, 3)));

  // Tekrar eden giderler (#70): kira ve yazılım "Her ay tekrarla" işaretli; gelecek ay Planlı görünür, net kâra girer;
  // "Gerçekleşti olarak kaydet" gerçek kayıt üretir (#88: not satırda değil, düzenleme penceresinde), net değişmez; gider penceresinde işaret.
  const beforeRecurring = requests.length;
  const expenseList = page.locator("section[aria-labelledby='isletme-giderler']");
  const expenseRow = (name) => expenseList.locator("tbody tr").filter({has: page.locator("th", {hasText: name})});
  await page.getByRole("button", {name: "Sonraki ay"}).click();
  await page.getByRole("button", {name: "Sonraki ay"}).click();
  await expenseList.locator("tr[data-planned]").first().waitFor();
  const planned = (await expenseList.locator("tr[data-planned]").allTextContents()).map(squash);
  log(planned.some(r => /^KiraPlanlı.*₺4\.000,00/.test(r)) && planned.some(r => /^YazılımPlanlı.*₺350,00/.test(r)) && planned.length === 2,
    tag + "Tekrar eden giderler: gelecek ay Kira ₺4.000 ve Yazılım ₺350 Planlı " + JSON.stringify(planned));
  log((await businessRows()).some(r => /^Kira−₺4\.000,00/.test(r)) && /₺4\.350,00 planlı gider dahil/.test(await text(business.locator("tr.insight-total td"))),
    tag + "Planlı giderler net kâra dahil (₺4.350,00 planlı)");
  log(await expenseRow("Paketleme").locator(".insight-badge").count() === 0, tag + "girilmiş, tekrar etmeyen Paketleme işaretsiz");
  const netPlanned = await netNow();
  await expenseRow("Yazılım").getByRole("button", {name: /Gerçekleşti olarak kaydet/}).click();
  await expenseRow("Yazılım").locator(".insight-badge", {hasText: "Her ay"}).waitFor();
  log(await expenseList.locator("tr[data-planned]").count() === 1 && await netNow() === netPlanned && /₺4\.000,00 planlı gider dahil/.test(await text(business.locator("tr.insight-total td"))),
    tag + "Gerçekleşti olarak kaydet: Yazılım gerçek kayıt (Her ay), net değişmedi, yalnız Kira planlı");
  await expenseRow("Yazılım").getByRole("button", {name: /^Düzenle/}).click();
  const recurringBox = page.getByRole("dialog").getByRole("checkbox", {name: /Her ay tekrarla/});
  log(await recurringBox.isChecked(), tag + "gider penceresinde Her ay tekrarla işaretli");
  await page.getByRole("dialog").getByRole("button", {name: "Vazgeç"}).click();
  log(await overflow() <= 0 && errors.length === 0, tag + "Tekrar eden giderler yatay taşma ve hata yok " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-tekrar-eden-gider.png"), fullPage: true});
  const recurringRequests = requests.slice(beforeRecurring).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname));
  log(recurringRequests.length === 0, tag + "Tekrar eden gider akışında ağ isteği yok " + JSON.stringify(recurringRequests.slice(0, 3)));

  // Nakit (#58): 8 haftalık tahmini tahsilat ve gider; kümülatif tutarlı; vadesiz Hepsiburada uyarısı; vade gir/kaldır; USD ayrı.
  const beforeCash = requests.length;
  await pickView("Nakit");
  // İşletme'de önceki ay seçildiği için ortak dönem (#69) adreste `?donem=gecen-ay` olarak durur.
  const viewInHash = async () => (await page.evaluate(() => location.hash)).split("?")[0];
  log(await viewInHash() === "#yonetim/nakit", tag + "seçili görünüm adreste: #yonetim/nakit (#68)");
  await page.goBack();
  await page.getByRole("heading", {name: "İşletme net kârı"}).waitFor();
  log(await viewInHash() === "#yonetim/isletme", tag + "geri düğmesi önceki görünüme (İşletme) döner");
  await page.goForward();
  const cashWeeks = page.locator("section[aria-labelledby='nakit-haftalar']");
  const cashTerms = page.locator("section[aria-labelledby='nakit-vadeler']");
  await cashWeeks.locator("tr.insight-total").waitFor();
  const cashTotal = async () => lira(squash(await cashWeeks.locator("tr.insight-total td[data-label='Tahmini tahsilat']").textContent()));
  const weekRows = cashWeeks.locator("tbody tr:not(.insight-total)");
  // #88: art arda boş haftalar tek satır (data-empty = hafta sayısı); satırlar toplam 8 haftayı kapsar.
  const cumulativeOk = async () => {
    let running = 0, ok = (await weekRows.evaluateAll(rows => rows.reduce((n, r) => n + Number(r.dataset.empty || 1), 0))) === 8;
    for (let i = 0; i < await weekRows.count(); i++) {
      const cell = async (name) => { const v = lira(squash(await weekRows.nth(i).locator("td[data-label='" + name + "']").evaluate(td => td.childNodes[0]?.textContent ?? ""))); return Number.isFinite(v) ? v : 0; };
      const net = await cell("Net"), collected = await cell("Tahmini tahsilat"), spent = await cell("İşletme gideri");
      running += net;
      if (net !== collected + spent || await cell("Kümülatif") !== running) ok = false;
    }
    return ok && lira(squash(await cashWeeks.locator("tr.insight-total td[data-label='Kümülatif']").textContent())) === running;
  };
  const termRow = (name) => cashTerms.locator("tbody tr").filter({hasText: name});
  const total0 = await cashTotal();
  log(await cumulativeOk() && total0 > 0 && /Bu hafta/.test(await text(weekRows.first())), tag + "Nakit: 8 hafta, net = tahsilat − gider, kümülatif tutarlı; tahmini tahsilat " + total0);
  // #88: tahmin vadelerden önce; eksik vade tahminin üstünde tek satır uyarı; vade tablosu kapalı açılırda.
  const cashMissing = page.locator(".cash-missing");
  log(await cashWeeks.evaluate((w, t) => !!(w.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING), await cashTerms.elementHandle())
    && await cashMissing.evaluate((m, w) => !!(m.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING), await cashWeeks.elementHandle())
    && !(await cashTerms.locator("details").evaluate(d => d.open)), tag + "Nakit: uyarı → haftalık tahmin → kapalı Mağaza ödeme vadeleri");
  const breakdownOk = (await cashWeeks.locator("tbody tr:not(.insight-total) td[data-label='Tahmini tahsilat']").evaluateAll(tds => tds.map(td => td.querySelectorAll("small").length))).every(n => n === 0 || n >= 2);
  const emptyRows = (await cashWeeks.locator("tbody tr[data-empty] th").allTextContents()).map(squash);
  log(breakdownOk && emptyRows.every(t => /: beklenen tahsilat ve gider yok$/.test(t)), tag + "Nakit: tek mağazalı haftada kırılım yok; boş hafta grupları " + JSON.stringify(emptyRows));
  log(/Vade girilmedi: Hepsiburada · Örnek HB mağazası/.test(await text(cashMissing)) && /28 gün/.test(await text(termRow("Trendyol")))
    && /Vade girilmedi/.test(await text(termRow("Hepsiburada"))), tag + "Nakit: Trendyol 28 gün; vadesiz Hepsiburada uyarısı ve tahmine girmez");
  log(/Kira: ₺4\.000,00 · planlı/.test(await text(cashWeeks)), tag + "Nakit: gelecek ayın kirası ayın ilk haftasında, tekrar eden giderden planlı (#70)");
  const unknownLines = (await cashTerms.locator("td[data-label='Hesaplanamayan']").allTextContents()).reduce((n, t) => n + Number(squash(t).match(/^(\d+) satır/)?.[1] ?? 0), 0);
  const cashBadge = squash(await text(cashWeeks.locator(".completeness")));
  const cashBadgeMatch = cashBadge.match(/^Tahsilat verisi %(\d+) tam · (\d+) satır eksik · Tamamla$/);
  log(unknownLines === 0 ? cashBadge === "Tahsilat verisi tam" : !!cashBadgeMatch && Number(cashBadgeMatch[2]) === unknownLines,
    tag + "Nakit: veri tamlığı rozeti mağaza tablosundaki hesaplanamayan satırlarla aynı (" + unknownLines + ") " + cashBadge);
  await page.getByRole("button", {name: "Hepsiburada · Örnek HB mağazası ödeme vadesini gir"}).click();
  const termDialog = page.getByRole("dialog", {name: "Ödeme vadesi"});
  await termDialog.getByLabel("Ödeme vadesi (gün)").fill("121");
  await termDialog.getByRole("button", {name: "Kaydet"}).click();
  log(/0 ile 120 gün/.test(await text(termDialog.getByRole("alert"))), tag + "Nakit: 121 gün reddedildi");
  await termDialog.getByLabel("Ödeme vadesi (gün)").fill("14");
  await termDialog.getByRole("button", {name: "Kaydet"}).click();
  await termDialog.waitFor({state: "detached"});
  await page.waitForFunction(() => !document.querySelector(".cash-missing"));
  const total1 = await cashTotal(), hbCash = lira(squash(await termRow("Hepsiburada").locator("td[data-label='8 haftalık tahsilat']").evaluate(td => td.childNodes[0]?.textContent ?? "")));
  log(/14 gün/.test(await text(termRow("Hepsiburada"))) && hbCash > 0 && total1 === total0 + hbCash && await cumulativeOk(),
    tag + "Nakit: Hepsiburada 14 gün; tahsilat " + hbCash + " eklendi, kümülatif tutarlı");
  await cashTerms.locator("summary").click();
  await page.getByRole("button", {name: "Hepsiburada · Örnek HB mağazası ödeme vadesini düzenle"}).click();
  await termDialog.getByRole("button", {name: "Vadeyi kaldır"}).click();
  await termDialog.waitFor({state: "detached"});
  await cashMissing.waitFor();
  log(await cashTotal() === total0, tag + "Nakit: vade kaldırıldı, tahmin eski değerinde");
  log(await overflow() <= 0, tag + "Nakit yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-nakit.png"), fullPage: true});
  await page.getByRole("combobox", {name: "Para birimi"}).selectOption("USD");
  await cashWeeks.getByText(/· USD/).first().waitFor();
  // Tutar okuyucu (lira) yalnız ₺ biçimini okur; USD'de satır dökümü denetlenir.
  log(/\$[\d.,]+/.test(await text(cashWeeks)) && !/Trendyol ·|₺/.test(await text(cashWeeks)), tag + "Nakit: USD takviminde yalnız USD tutarı, TRY tutarı ve Trendyol kırılımı yok");
  await page.getByRole("combobox", {name: "Para birimi"}).selectOption("TRY");
  const cashRequests = requests.slice(beforeCash).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname));
  log(cashRequests.length === 0 && errors.length === 0, tag + "Nakit akışında veri isteği ve hata yok " + JSON.stringify([cashRequests.slice(0, 3), errors.slice(0, 3)]));

  // Ortak dönem ve para birimi (#69): Kanallar'da USD → İadeler'de USD; İadeler'de Geçen ay → Kanallar, Dönemler ve
  // İşletme aynı dönem; İşletme'de ay değişince Kanallar "Bu ay"; adres `?donem=…&para=…`; varsayılan adrese yazılmaz.
  const beforeScope = requests.length;
  const hashNow = () => page.evaluate(() => location.hash);
  const periodSelect = page.getByRole("combobox", {name: "Dönem", exact: true});
  const currencySelect = page.getByRole("combobox", {name: "Para birimi"});
  await pickView("Kanallar");
  await page.locator("section[aria-labelledby='kanallar-toplam']").waitFor();
  await periodSelect.selectOption("last-30");
  await currencySelect.selectOption("USD");
  log(await hashNow() === "#yonetim/kanallar?para=USD", tag + "ortak seçim adreste: Son 30 gün varsayılan yazılmaz, para=USD " + await hashNow());
  await pickView("İadeler");
  await page.locator("section[aria-labelledby='iadeler-kanal']").waitFor();
  log(await currencySelect.inputValue() === "USD" && await periodSelect.inputValue() === "last-30" && await hashNow() === "#yonetim/iadeler?para=USD",
    tag + "Kanallar'da seçilen USD İadeler'de korunur");
  await periodSelect.selectOption("last-month");
  log(await hashNow() === "#yonetim/iadeler?donem=gecen-ay&para=USD", tag + "İadeler'de Geçen ay → adres donem=gecen-ay&para=USD");
  // #69 inceleme 7579082598: dönemde USD satırı olmasa da ekran USD kalır (TRY'ye düşmez); boşsa bunu yazar.
  const usdEmpty = await page.locator("[data-currency-empty]").count();
  log(await currencySelect.inputValue() === "USD" && (await page.locator("[data-currency-empty]").first().textContent().then(t => t ?? "", () => "")).includes("USD") === (usdEmpty > 0),
    tag + "#69 İadeler Geçen ay: para birimi USD kalır" + (usdEmpty ? " (USD satırı yok uyarısı)" : ""));
  await pickView("Kanallar");
  log(await periodSelect.inputValue() === "last-month", tag + "Kanallar aynı dönemi (Geçen ay) gösterir");
  await pickView("Dönemler");
  log(await page.getByRole("combobox", {name: "Dönem seçimi"}).inputValue() === "last-month", tag + "Dönemler A dönemi Geçen ay / Önceki ay");
  await pickView("İşletme");
  const monthInput = page.locator(".insight-month input");
  await monthInput.waitFor();
  const lastMonth = await monthInput.inputValue();
  await page.getByRole("button", {name: "Sonraki ay"}).click();
  const currentMonth = await monthInput.inputValue();
  const [ly, lm] = lastMonth.split("-").map(Number);
  log(currentMonth === (lm === 12 ? `${ly + 1}-01` : `${ly}-${String(lm + 1).padStart(2, "0")}`), tag + "İşletme geçen ayı (" + lastMonth + ") gösterir; Sonraki ay → " + currentMonth);
  await pickView("Kanallar");
  log(await periodSelect.inputValue() === "month-to-date" && /donem=bu-ay/.test(await hashNow()), tag + "İşletme'de bu ay seçilince Kanallar Bu ay (donem=bu-ay)");
  await pickView("İşletme");
  await page.getByRole("button", {name: "Önceki ay"}).click();
  await page.getByRole("button", {name: "Önceki ay"}).click();
  const olderMonth = await monthInput.inputValue();
  await pickView("Kanallar");
  log(await periodSelect.inputValue() === "custom" && (await hashNow()).includes("donem=" + olderMonth + "-01_"), tag + "İki ay önce → Kanallar Özel tarih (" + olderMonth + ")");
  await page.reload();
  await page.locator("section[aria-labelledby='kanallar-toplam']").waitFor();
  log(await periodSelect.inputValue() === "custom" && await page.locator(".insight-dates input[type=date]").first().inputValue() === olderMonth + "-01",
    tag + "yenilemede ortak seçim adresten geri gelir");
  await periodSelect.selectOption("last-30");
  await currencySelect.selectOption("TRY");
  log(await hashNow() === "#yonetim/kanallar", tag + "varsayılana dönünce adres sorgusuz: #yonetim/kanallar");
  log(await overflow() <= 0 && errors.length === 0, tag + "ortak seçim akışında taşma ve hata yok " + JSON.stringify(errors.slice(0, 3)));
  const scopeRequests = requests.slice(beforeScope).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname));
  log(scopeRequests.length === 0, tag + "ortak seçim akışında veri isteği yok " + JSON.stringify(scopeRequests.slice(0, 3)));

  // Simülasyon (#59): EV-405'in üç kaydına (Trendyol 10, Hepsiburada 10, doğrudan satış 34 adet) %5 indirim ve kargo +₺10;
  // kayıtlar ve rapor değişmez; geçersiz girdi hesap üretmez.
  const beforeSimulation = requests.length;
  await open("karlilik");
  const simulation = page.locator("section[aria-labelledby='simulasyon-title']");
  await simulation.waitFor();
  // Rapor toplamları (Toplam kâr, satış, maliyet, marj) simülasyondan sonra aynı kalmalı.
  const reportTotals = page.locator(".profit-totals");
  const reportBefore = squash(await reportTotals.textContent());
  await page.getByRole("combobox", {name: "Simülasyon ürünü"}).selectOption(JSON.stringify(["TRY", "EV-405"]));
  const simRows = simulation.locator("tbody tr");
  const simRow = (name) => simRows.filter({hasText: name});
  const simCell = async (name, label) => squash(await simRow(name).locator("td[data-label='" + label + "']").textContent());
  log(await simRows.count() === 3 && /10 adet/.test(await text(simRow("Trendyol"))) && /10 adet/.test(await text(simRow("Hepsiburada"))) && /34 adet/.test(await text(simRow("Doğrudan satış"))),
    tag + "Simülasyon: EV-405 üç kanal kaydı ayrı satır (10, 10, 34 adet)");
  await simulation.getByLabel("Fiyat değişimi", {exact: true}).fill("-5");
  await simulation.getByText("önce ₺465,00").first().waitFor();
  log(await simCell("Trendyol", "Satış fiyatı") === "₺441,75önce ₺465,00" && await simCell("Trendyol", "Birim kâr") === "₺108,74önce ₺129,20"
    && await simCell("Trendyol", "Başabaş fiyatı") === "₺318,18" && await simCell("Trendyol", "Aynı toplam kâr için") === "12 adet",
    tag + "Simülasyon: Trendyol %5 indirim → ₺441,75, birim kâr ₺129,20 → ₺108,74, başabaş ₺318,18, 12 adet");
  log(await simCell("Hepsiburada", "Birim kâr") === "₺102,79önce ₺123,15" && await simCell("Hepsiburada", "Aynı toplam kâr için") === "12 adet"
    && await simCell("Doğrudan satış", "Birim kâr") === "₺142,75önce ₺166,00" && await simCell("Doğrudan satış", "Aynı toplam kâr için") === "40 adet",
    tag + "Simülasyon: Hepsiburada ₺102,79 (12 adet), doğrudan satış ₺142,75 (40 adet)");
  await simulation.getByLabel("Fiyat değişimi", {exact: true}).fill("");
  await simulation.getByLabel("Kargo değişimi (TRY)").fill("10");
  await simulation.getByText("önce ₺129,20").first().waitFor();
  log(await simCell("Trendyol", "Birim kâr") === "₺119,20önce ₺129,20" && await simCell("Trendyol", "Satış fiyatı") === "₺465,00", tag + "Simülasyon: kargo +₺10 → Trendyol birim kâr ₺119,20");
  await simulation.getByLabel("Fiyat değişimi", {exact: true}).fill("-30");
  await simRow("Trendyol").getByText("Kârla korunamaz").waitFor();
  log(await simCell("Trendyol", "Aynı toplam kâr için") === "—Kârla korunamaz", tag + "Simülasyon: %30 indirimde Trendyol Kârla korunamaz");
  await simulation.getByLabel("Fiyat değişimi", {exact: true}).fill("abc");
  await simulation.getByRole("alert").waitFor();
  log(await simRows.count() === 0 && /sayı olarak girin/.test(await text(simulation.getByRole("alert"))), tag + "Simülasyon: geçersiz girdi hesap üretmez");
  await simulation.getByLabel("Fiyat değişimi", {exact: true}).fill("-5");
  await simRows.first().waitFor();
  log(await overflow() <= 0, tag + "Simülasyon yatay taşma " + await overflow());
  await page.screenshot({path: path.join(shotDir, label + "-simulasyon.png"), fullPage: true});
  await simulation.getByRole("button", {name: "Sıfırla"}).click();
  // #89: alanlarda örnek değer yok; hazır düğmeler alanı doldurur, birlikte basılınca etkiler birleşir.
  const presetGroup = simulation.getByRole("group", {name: "Hazır değişiklikler"});
  log(await simulation.locator(".simulation-fields input[placeholder]").count() === 0 && (await presetGroup.getByRole("button").allTextContents()).map(squash).join("|") === "%5 indirim|Kargo +₺10,00|Komisyon +1 puan|Sıfırla",
    tag + "#89 simülasyon: yer tutucu yok; hazır düğmeler %5 indirim · Kargo +₺10,00 · Komisyon +1 puan · Sıfırla");
  await presetGroup.getByRole("button", {name: "%5 indirim"}).click();
  await simulation.getByText("önce ₺465,00").first().waitFor();
  log(await simulation.getByLabel("Fiyat değişimi", {exact: true}).inputValue() === "-5" && await simCell("Trendyol", "Birim kâr") === "₺108,74önce ₺129,20"
    && await presetGroup.getByRole("button", {name: "%5 indirim"}).getAttribute("aria-pressed") === "true", tag + "#89 %5 indirim düğmesi = elle −5 (Trendyol ₺108,74)");
  await presetGroup.getByRole("button", {name: "Kargo +₺10,00"}).click();
  await simulation.getByText("₺98,74").first().waitFor();
  log(await simulation.getByLabel("Kargo değişimi (TRY)").inputValue() === "10" && await simCell("Trendyol", "Birim kâr") === "₺98,74önce ₺129,20", tag + "#89 Kargo +₺10 indirimle birleşir (Trendyol ₺98,74)");
  await presetGroup.getByRole("button", {name: "Komisyon +1 puan"}).click();
  log(await simulation.getByLabel("Komisyon değişimi (puan)").inputValue() === "1", tag + "#89 Komisyon +1 puan alanı doldurur");
  await simulation.getByRole("button", {name: "Sıfırla"}).click();
  log(await simulation.getByLabel("Fiyat değişimi", {exact: true}).inputValue() === "" && squash(await reportTotals.textContent()) === reportBefore,
    tag + "Simülasyon: Sıfırla; kârlılık raporu ve kayıtlar değişmedi");
  const simulationRequests = requests.slice(beforeSimulation).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname));
  log(simulationRequests.length === 0 && errors.length === 0, tag + "Simülasyon akışında veri isteği ve hata yok " + JSON.stringify([simulationRequests.slice(0, 3), errors.slice(0, 3)]));

  // Doğrudan bağlantı (#68): başka sekmeden #yonetim/iadeler İadeler'i açar; yenilemede aynı görünüm kalır.
  await page.evaluate(() => { location.hash = "yonetim/iadeler"; });
  await page.getByRole("heading", {name: "İade analizi"}).waitFor();
  log(await h1("yonetim").isVisible() && (mobile ? await viewSelect.inputValue() === "iadeler" : await viewButtons.getByRole("button", {name: "İadeler"}).getAttribute("aria-pressed") === "true"),
    tag + "#yonetim/iadeler bağlantısı Yönetim raporu → İadeler'i açar");
  await page.reload();
  await page.getByRole("heading", {name: "İade analizi"}).waitFor();
  await page.evaluate(() => { location.hash = "yonetim/bilinmeyen"; });
  await page.locator(".management-summary, section[aria-label='Yönetim raporu filtreleri']").first().waitFor();
  log(mobile ? await viewSelect.inputValue() === "karlilik" : await viewButtons.getByRole("button", {name: "Gerçekleşen kâr"}).getAttribute("aria-pressed") === "true",
    tag + "yenilemede aynı görünüm; bilinmeyen görünüm Kârlılık'a düşer");
  log(await overflow() <= 0 && errors.length === 0, tag + "adres akışında taşma ve hata yok " + JSON.stringify(errors.slice(0, 3)));

  // #98 Satış fiyatları: doğrudan adres, fiziki kart satırları, arama, fiyat düzenleme, örnek piyasa yenilemesi ve yeni satışta varsayılan fiyat.
  await page.goto(origin + "/#urunler/satis-fiyatlari");
  const prices = page.locator("section.sale-prices");
  await prices.locator("tbody tr").first().waitFor();
  log(await page.locator(".product-tabs a[aria-current='page']").textContent() === "Satış fiyatları" && await prices.locator("tbody tr").count() === 12,
    tag + "Satış fiyatları doğrudan adresle açılır; 12 fiziki kart, kart başına bir satır");
  const priceHeads = (await prices.locator("thead th").allTextContents()).map(squash);
  const priceRow = (sku) => prices.locator(`tr[data-sku='${sku}']`);
  const cupRow = priceRow("EV-207");
  log(JSON.stringify(priceHeads) === JSON.stringify(["Ürün / SKU", "Fiziki stok", "Satış fiyatım", "En düşük piyasa fiyatı"])
    && /\d+ adet/.test(await text(cupRow.locator("td").first())) && await cupRow.locator("input").isVisible()
    && /₺[\d.,]+,\d\d.*Örnek Mağaza A.*Son kontrol/.test(await text(cupRow.locator(".price-market"))),
    tag + "dört alan tek satırda: ürün/SKU, fiziki adet, düzenlenebilir fiyat, piyasa toplamı " + await text(cupRow));
  const priceSearch = prices.getByRole("textbox", {name: /ara/});
  await priceSearch.fill("MT-411");
  log(await prices.locator("tbody tr").count() === 1 && /Doğrulanmış teklif yok/.test(await text(prices.locator("tbody tr"))), tag + "SKU ile arama; doğrulanmış teklif yok durumu");
  await priceSearch.fill("2000000003000");
  log(await prices.locator("tbody tr").count() === 1, tag + "barkodla arama");
  await priceSearch.fill("");
  log(/Henüz kontrol edilmedi/.test(await text(priceRow("EV-104").locator(".price-market"))), tag + "ilk kontrolden önce: Henüz kontrol edilmedi");
  await priceRow("EV-104").getByRole("button", {name: /yenile/}).click();
  await priceRow("EV-104").locator("[data-market='found']").waitFor();
  log(/₺[\d.,]+,\d\d/.test(await text(priceRow("EV-104").locator("[data-market='found']"))) && /Örnek Mağaza A/.test(await text(priceRow("MT-132").locator(".price-market"))),
    tag + "Yenile yalnız o ürünü örnek tekliflerle günceller");
  // Piyasa Analizi → Kendi ürünüm: fiziki karta kesin bağlı aramanın sonucu Satış fiyatları'ndaki aynı kayda yansır.
  log(/Henüz kontrol edilmedi/.test(await text(priceRow("EV-316").locator(".price-market"))), tag + "EV-316 henüz kontrol edilmedi");
  await open("piyasa");
  const own316 = await page.$eval("#market-product", s => [...s.options].find(o => /EV-316/.test(o.textContent) && /Fiziki|Doğrudan/.test(o.parentElement.label ?? ""))?.value);
  await page.locator("#market-product").selectOption(own316);
  // #143 inceleme: açılır listeden seçim yalnız bağı kurar; arama Ara ile başlar.
  log(await page.locator(".market-summary").count() === 0, tag + "#143 Kendi ürünüm seçimi arama başlatmaz");
  await page.getByRole("button", {name: "Ara", exact: true}).click();
  await page.locator(".market-table").first().waitFor();
  await productTab("Satış fiyatları", "#urunler/satis-fiyatlari");
  await priceRow("EV-316").locator("[data-market='found']").waitFor();
  log(/₺[\d.,]+,\d\d.*Örnek Mağaza A/.test(await text(priceRow("EV-316").locator(".price-market"))),
    tag + "Kendi ürünüm araması (fiziki kart) Satış fiyatları'ndaki son kontrole yansır " + await text(priceRow("EV-316").locator(".price-market")));
  const cupStock = await text(cupRow.locator("td").first());
  await cupRow.locator("input").fill("779,90");
  await cupRow.getByRole("button", {name: "Kaydet"}).click();
  await cupRow.locator(".price-saved").waitFor();
  log(await cupRow.locator("input").inputValue() === "779,90" && await text(cupRow.locator("td").first()) === cupStock,
    tag + "fiyat 779,90 kaydedildi; fiziki adet değişmedi (" + cupStock + ")");
  await cupRow.locator("input").fill("0");
  await cupRow.getByRole("button", {name: "Kaydet"}).click();
  log(/799,90 biçiminde/.test(await text(cupRow.locator(".price-error"))), tag + "geçersiz fiyat reddedilir");
  log(await overflow() <= 0, tag + "Satış fiyatları taşma yok");
  await open("dogrudan-satis");
  await pickSaleProduct(page.locator(".direct-line").first(), "EV-207");
  const defaultPrice = await page.getByRole("textbox", {name: /Birim satış/}).inputValue();
  log(/^779,90?$/.test(defaultPrice), tag + "yeni fiziki doğrudan satışta varsayılan birim fiyat ₺779,90 (" + defaultPrice + ")");
  log(errors.length === 0, tag + "Satış fiyatları akışında hata yok " + JSON.stringify(errors.slice(0, 3)));

  // #100: Excel'den stok yükleme, Tümünü yenile, Teklif detayları ve Piyasa fiyatına eşitle. Yenileme demoyu başa döndürür (EV-405 34).
  await page.reload();
  await h1("dogrudan-satis").waitFor();
  await productTab("Envanter", "#urunler");
  await page.getByRole("button", {name: "Excel’den stok yükle"}).click();
  const importDialog = page.locator("dialog.import-dialog");
  await importDialog.waitFor();
  const [template] = await Promise.all([page.waitForEvent("download"), importDialog.getByRole("button", {name: /Şablonu indir/}).click()]);
  const templateBytes = readFileSync(await template.path());
  log(template.suggestedFilename() === "fiziki-stok-sablonu.xlsx" && templateBytes.subarray(0, 2).toString() === "PK" && templateBytes.includes(Buffer.from("Fiziki stok adedi")),
    tag + "#100 .xlsx şablonu indirilir (" + template.suggestedFilename() + ", " + templateBytes.length + " bayt)");
  await importDialog.locator("input[type=file]").setInputFiles({name: "sayim.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: stockFile});
  await importDialog.locator(".import-preview").waitFor();
  const importCounts = await text(importDialog.locator(".import-preview .import-counts"));
  log(/1 yeni kart.*1 adedi değişecek.*0 değişmeyecek.*3 hatalı/.test(importCounts), tag + "#100 önizleme: eklenecek, değişecek, değişmeyen, hatalı " + importCounts);
  log(/EV-405.*34 → 30/.test(await text(importDialog.locator("[data-row='2']"))) && /0012345678905.*Yeni · 0 adet/.test(await text(importDialog.locator("[data-row='3']"))),
    tag + "#100 EV-405 34 → 30; yeni SKU, baştaki sıfırlı barkod ve 0 adet");
  log(/birden çok satırda \(4, 5\. satır\)/.test(await text(importDialog.locator("[data-row='4']"))) && /negatif/.test(await text(importDialog.locator("[data-row='6']"))),
    tag + "#100 tekrarlanan SKU ve negatif adet satır numarasıyla işaretlenir");
  log(await overflow() <= 0, tag + "#100 önizleme taşma yok");
  await importDialog.getByRole("button", {name: /Onayla ve 2 satırı kaydet/}).click();
  await importDialog.getByRole("heading", {name: "Yükleme tamamlandı"}).waitFor();
  log(/1 sayım kaydedildi.*1 kart eklendi.*0 işlenmedi/.test(await text(importDialog.locator(".import-result .import-counts"))), tag + "#100 onaydan sonra 1 sayım, 1 yeni kart");
  await importDialog.locator(".import-sync-list li").first().waitFor();
  log(/Trendyol · Örnek mağaza.*Eşitlendi/.test(await text(importDialog.locator(".import-sync"))), tag + "#100 bağlı ilanlar stok eşitleme akışında; durum görünür");
  await page.screenshot({path: path.join(shotDir, label + "-stok-yukleme.png")});
  await importDialog.getByRole("button", {name: "Kapat", exact: true}).last().click();
  await importDialog.waitFor({state: "detached"});
  log(/30 adet/.test(await text(page.locator(".direct-stock-list li", {hasText: "EV-405"}))) || /30 adet/.test(await text(page.locator(".direct-stock-list li").first())),
    tag + "#100 fiziki envanterde EV-405 30 adet");

  await productTab("Satış fiyatları", "#urunler/satis-fiyatlari");
  await prices.locator("tbody tr").first().waitFor();
  const inputs = () => prices.locator("tbody input").evaluateAll(els => els.map(e => e.value));
  await priceSearch.fill("EV-207");
  const shownPrices = await inputs();
  await prices.getByRole("button", {name: "Tümünü yenile"}).click();
  log(/13 fiziki ürünün tamamı/.test(await text(prices.locator(".bulk-refresh"))), tag + "#100 Tümünü yenile başlamadan 13 kartı (iki sayfa) kapsadığını gösterir");
  await prices.getByRole("button", {name: "Başlat"}).click();
  await prices.locator(".bulk-refresh[data-bulk='done']").waitFor({timeout: 30_000});
  const bulkText = await text(prices.locator(".bulk-refresh"));
  log(/13 \/ 13 ürün.*12 teklif bulundu.*1 başarısız.*Yeni bardak/.test(bulkText), tag + "#100 arama filtresi açıkken bütün kartlar sırayla; hata satır adıyla " + bulkText.slice(0, 160));
  log(JSON.stringify(await inputs()) === JSON.stringify(shownPrices), tag + "#100 toplu yenileme satış fiyatlarını değiştirmez");
  await priceSearch.fill("YN-100");
  const newRow = priceRow("YN-100");
  log(/Yenileme başarısız/.test(await text(newRow.locator(".price-market"))) && await newRow.getByRole("button", {name: /yenile/}).isEnabled(),
    tag + "#100 başarısız satır hatası ve satırdan yeniden deneme görünür");
  await priceSearch.fill("EV-207");
  log(await cupRow.locator(".offer-list").count() === 0 && await cupRow.locator(".price-market a").count() === 0, tag + "#100 Teklif detayları kapalıyken liste ve bağlantı yok");
  await cupRow.locator("details.offer-details > summary").click();
  await cupRow.locator(".offer-list li").first().waitFor();
  const offerTotals = await cupRow.locator(".offer-list li").evaluateAll(els => els.map(e => Number(e.getAttribute("data-total"))));
  const cupTotal = await text(cupRow.locator("[data-market='found'] strong"));
  log(offerTotals.length >= 2 && offerTotals.every((v, i) => !i || offerTotals[i - 1] <= v) && (await text(cupRow.locator(".offer-list li").first())).includes(cupTotal)
    && /Ürün bedeli.*Kargo.*Toplam/.test(await text(cupRow.locator(".offer-list li").first())) && await cupRow.locator(".offer-list a").count() === 0,
    tag + "#100 detaylar kargo dahil toplam artan; satıcı, ürün bedeli, kargo, toplam; örnek teklifte bağlantı yok " + offerTotals.join(","));
  await page.screenshot({path: path.join(shotDir, label + "-teklif-detaylari.png")});
  await cupRow.getByRole("button", {name: /piyasa fiyatına eşitle/}).click();
  const matchDialog = page.locator("dialog.match-dialog");
  await matchDialog.waitFor();
  const matchText = await text(matchDialog);
  log(matchText.includes("Mevcut satış fiyatı") && matchText.includes(cupTotal) && /ilan fiyatları.*geçmiş satışlar değişmez/.test(matchText), tag + "#100 eşitleme penceresi eski ve yeni fiyatı gösterir " + cupTotal);
  await matchDialog.getByRole("button", {name: /^Onayla/}).click();
  await matchDialog.waitFor({state: "detached"});
  await cupRow.locator(".price-saved").waitFor();
  const matched = await cupRow.locator("input").inputValue();
  log(cupTotal.replace(/[₺\s.]/g, "") === matched && await cupRow.getByRole("button", {name: /piyasa fiyatına eşitle/}).isDisabled(),
    tag + "#100 onayla satış fiyatı " + matched + "; eşit fiyatta eylem kapalı");
  log(await overflow() <= 0, tag + "#100 Satış fiyatları taşma yok");
  await open("dogrudan-satis");
  await pickSaleProduct(page.locator(".direct-line").first(), "EV-207");
  log(await page.getByRole("textbox", {name: /Birim satış/}).inputValue() === matched, tag + "#100 yeni fiziki doğrudan satışta varsayılan fiyat " + matched);
  await page.reload();
  await page.goto(origin + "/#urunler");
  await page.locator(".direct-stock-list li").first().waitFor();
  await page.getByRole("textbox", {name: "Fiziki envanterde ara"}).fill("EV-405");
  log(/34 adet/.test(await text(page.locator(".direct-stock-list li").first())) && !(await page.locator(".direct-stock-list").textContent()).includes("YN-100"),
    tag + "#100 sayfa yenilenince demo başa döner (EV-405 34, yeni kart yok)");
  log(errors.length === 0, tag + "#100 akışlarında hata yok " + JSON.stringify(errors.slice(0, 3)));

  // #102 Piyasa farkı ve tolerans: EV-405 ₺465 ↔ örnek ₺440,68 → ₺24,32 · %5,52 üstünde; özel aralık, filtre, varsayılana dön.
  await page.goto(origin + "/#urunler/satis-fiyatlari");
  await prices.locator("tbody tr").first().waitFor();
  const row405 = priceRow("EV-405");
  log(/Karşılaştırılabilir teklif yok/.test(await text(row405.locator(".price-gap"))) && await row405.locator(".price-review").count() === 0,
    tag + "#102 teklifi olmayan satırda fark ve uyarı yok");
  const outsideButton = prices.getByRole("button", {name: /Sadece tolerans dışındakiler/});
  const outsideCount = async () => Number(/\((\d+)\)/.exec(await text(outsideButton))?.[1]);
  const before102 = await outsideCount();
  await row405.getByRole("button", {name: /yenile/}).click();
  await row405.locator("[data-market='found']").waitFor();
  log(await text(row405.locator(".price-gap-value")) === "Satış fiyatım piyasa fiyatına göre: ₺24,32 · %5,52 üstünde" && await row405.locator(".offer-list").count() === 0
    && /Fiyatı gözden geçir: satış fiyatı piyasa fiyatının üst sınırının \(\+%5\) üstünde/.test(await text(row405.locator(".price-review"))),
    tag + "#102 ₺24,32 · %5,52 üstünde ve Fiyatı gözden geçir; detay açmadan " + await text(row405.locator(".price-gap")));
  log(await outsideCount() === before102 + 1, tag + "#102 tolerans dışı sayısı piyasa sonucu gelince güncellenir (" + before102 + " → " + await outsideCount() + ")");
  log(/Aralık −%3 \/ \+%10 \(özel\)/.test(await text(priceRow("EV-207").locator(".price-range"))), tag + "#102 EV-207 örnek özel aralığı satırda görünür");
  await outsideButton.click();
  const outsideRows = await prices.locator("tbody tr").count();
  log(await outsideButton.getAttribute("aria-pressed") === "true" && outsideRows === Math.min(12, await outsideCount()) && await prices.locator("tbody .price-review").count() === outsideRows,
    tag + "#102 filtre yalnız tolerans dışı satırları gösterir (" + outsideRows + ")");
  await outsideButton.click();
  // Klavyeyle düzenleme: düğmeye odaklan, Enter; üst toleransı 8 yap; Enter ile kaydet.
  await row405.getByRole("button", {name: /toleransı düzenle/}).focus();
  await page.keyboard.press("Enter");
  const tolDialog = page.locator("dialog.tolerance-dialog");
  await tolDialog.waitFor();
  log(/Düzenlenen aralık: −%5 \/ \+%5 \(varsayılan\)/.test(await text(tolDialog)), tag + "#102 pencerede düzenlenen aralık varsayılan");
  await tolDialog.getByRole("textbox", {name: "Üst tolerans (%)"}).focus();
  await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.type("8");
  log(/Yeni aralık ₺418,65–₺475,93/.test(await text(tolDialog)), tag + "#102 yeni aralık önizlemesi " + (await text(tolDialog.locator(".tolerance-current"))));
  await page.keyboard.press("Enter");
  await tolDialog.waitFor({state: "detached"});
  log(await row405.locator(".price-review").count() === 0 && /Aralık −%5 \/ \+%8 \(özel\)/.test(await text(row405.locator(".price-range")))
    && await outsideCount() === before102 && await row405.locator("input").inputValue() === "465,00",
    tag + "#102 üst %8 kaydedilince uyarı kalkar; satış fiyatı değişmez");
  await row405.getByRole("button", {name: /toleransı düzenle/}).click();
  await tolDialog.getByRole("button", {name: "Varsayılana dön"}).click();
  await tolDialog.waitFor({state: "detached"});
  log(await row405.locator(".price-review").count() === 1 && /\(varsayılan\)/.test(await text(row405.locator(".price-range")))
    && /−%3 \/ \+%10 \(özel\)/.test(await text(priceRow("EV-207").locator(".price-range"))), tag + "#102 varsayılana dön yalnız EV-405'i etkiler");
  await page.screenshot({path: path.join(shotDir, label + "-tolerans.png")});
  log(await overflow() <= 0, tag + "#102 taşma yok");
  await page.reload();
  await prices.locator("tbody tr").first().waitFor();
  log(/Karşılaştırılabilir teklif yok/.test(await text(priceRow("EV-405").locator(".price-gap"))) && await outsideCount() === before102, tag + "#102 yenilemede demo başa döner");
  log(errors.length === 0, tag + "#102 akışlarında hata yok " + JSON.stringify(errors.slice(0, 3)));

  // #112 Ağırlıklı ortalama maliyet: kart alanları, Stok ekle önizlemesi, hareketler, satış tahsisi ve sipariş detayı.
  await page.goto(origin + "/#urunler");
  await page.locator(".direct-stock-list li").first().waitFor();
  await page.getByRole("textbox", {name: "Fiziki envanterde ara"}).fill("EV-405");
  const figures = async () => Object.fromEntries((await stockLine().locator(".stock-figures > div").all()).length
    ? await Promise.all((await stockLine().locator(".stock-figures > div").all()).map(async d => [squash(await d.locator("dt").textContent()), squash(await d.locator("dd").textContent())])) : []);
  const f0 = await figures();
  log(f0["Fiziki adet"] === "34" && f0["Ortalama alış maliyeti"] === "₺220,00" && f0["Fiziki stok değeri"] === "₺7.480,00",
    tag + "#112 kart: fiziki adet, ortalama alış maliyeti, fiziki stok değeri " + JSON.stringify(f0));
  await stockLine().getByRole("button", {name: "Amber kokulu mum için stok ekle"}).click();
  const receiptDialog = page.locator("dialog").filter({has: page.getByRole("heading", {name: "Stok ekle"})});
  await receiptDialog.waitFor();
  await receiptDialog.getByRole("spinbutton", {name: "Gelen toplam adet"}).fill("6");
  await receiptDialog.getByRole("textbox", {name: /Bu girişin toplam alış maliyeti/}).fill("1.500,00");
  const previewRow = async name => (await receiptDialog.locator("table.stock-preview tr").filter({has: page.getByRole("rowheader", {name})}).locator("td").allTextContents()).map(squash);
  log(JSON.stringify(await previewRow("Güncel kalan")) === JSON.stringify(["34", "₺7.480,00", "₺220,00"])
    && JSON.stringify(await previewRow("Bu giriş")) === JSON.stringify(["6", "₺1.500,00", "₺250,00"])
    && JSON.stringify(await previewRow("İşlem sonrası")) === JSON.stringify(["40", "₺8.980,00", "₺224,50"]),
    tag + "#112 Stok ekle önizlemesi: güncel, giriş ve işlem sonrası adet/değer/ortalama " + JSON.stringify(await previewRow("İşlem sonrası")));
  await page.screenshot({path: path.join(shotDir, label + "-stok-ekle.png")});
  await receiptDialog.getByRole("button", {name: "Kaydet"}).click();
  await receiptDialog.waitFor({state: "detached"});
  const f1 = await figures();
  log(f1["Fiziki adet"] === "40" && f1["Ortalama alış maliyeti"] === "₺224,50" && f1["Fiziki stok değeri"] === "₺8.980,00", tag + "#112 alımdan sonra kart " + JSON.stringify(f1));
  // Elden satış: maliyet stoktan ayrılır (formda birim maliyet alanı yok); 4 adet × ₺224,50 = ₺898,00.
  await open("dogrudan-satis");
  log(await page.getByRole("textbox", {name: "Birim maliyet"}).count() === 0, tag + "#112 satış formunda birim maliyet alanı yok");
  await pickSaleProduct(page.locator(".direct-line").first(), "EV-405");
  await page.getByRole("spinbutton", {name: "Adet"}).fill("4");
  await page.getByRole("textbox", {name: /Birim satış/}).fill("465");
  await page.getByRole("textbox", {name: /KDV oranı/}).fill("20");
  await page.getByRole("button", {name: "Kaydet ve stoktan düş"}).click();
  const receipt112 = page.locator(".direct-success");
  await receipt112.waitFor();
  const sale112 = (await text(receipt112)).match(/DS-[0-9A-F]+/)?.[0] ?? "";
  await open("siparisler");
  await page.getByPlaceholder("Sipariş no, ilk ürün veya ürün kodu ara").fill(sale112);
  await page.locator("tr.order-row").first().getByRole("button", {name: sale112}).click();
  const detail112 = page.locator("dialog.order-detail-dialog");
  await detail112.waitFor();
  const money112 = await text(detail112.locator("#order-detail-money").locator(".."));
  log(/Satılan malın maliyeti\s*−?₺898,00/.test(money112) && /Maliyet kaynağı\s*Fiziki stok ortalaması/.test(money112) && /Net kâr\/zarar/.test(money112),
    tag + "#112 sipariş detayı: satılan malın maliyeti ₺898,00, kaynak fiziki stok ortalaması " + money112.slice(0, 260));
  log(/4 adet stoktan çıktı/.test(await text(detail112.locator("#order-detail-stock").locator(".."))), tag + "#112 sipariş detayında fiziki stok bölümü");
  await page.screenshot({path: path.join(shotDir, label + "-siparis-maliyet.png")});
  await detail112.getByRole("button", {name: "Stok hareketleri"}).click();
  const moves112 = page.locator("dialog.stock-movements-dialog");
  await moves112.waitFor();
  await moves112.locator(".stock-movements li").first().waitFor();
  const kinds112 = (await moves112.locator(".stock-movements li strong").allTextContents()).map(squash);
  log(kinds112[0] === "Satış çıkışı" && kinds112[1] === "Alım" && kinds112.includes("Açılış") && /Maliyet ₺898,00/.test(await text(moves112.locator(".stock-movements li").first())),
    tag + "#112 hareketler: satış çıkışı (₺898,00), alım, açılış " + JSON.stringify(kinds112));
  await page.screenshot({path: path.join(shotDir, label + "-stok-hareketleri.png")});
  await moves112.getByRole("button", {name: "Siparişi aç"}).first().click();
  await moves112.waitFor({state: "detached"});
  log(await page.locator("dialog.order-detail-dialog").filter({hasText: sale112}).count() === 1, tag + "#112 hareketten siparişe geçiş");
  await page.keyboard.press("Escape");
  log(await overflow() <= 0, tag + "#112 taşma yok");
  log(errors.length === 0, tag + "#112 akışlarında hata yok " + JSON.stringify(errors.slice(0, 3)));

  // #114 Satın alma: satıcı, klavyeyle ürün arama, yeni ürün, PDF, kontrol, tek onay, Faturalar ve ürün kartından alış geçmişi.
  await open("satin-alma");
  const pp = page.locator(".purchase-panel");
  await pp.first().waitFor();
  log(await page.getByRole("tab", {name: "Yeni satın alma"}).getAttribute("aria-selected") === "true" && /taslak · stok değişmez/i.test(await text(pp.locator(".status-tag"))),
    tag + "#114 Yeni satın alma açılır; taslak stok değiştirmez");
  log(await page.locator(".main-cta").count() === 0 && await page.locator(".purchase-panel .btn.primary").count() === 1, tag + "#114 görünümde tek ana düğme");
  await pp.getByRole("button", {name: "Yeni satıcı"}).click();
  await pp.getByRole("textbox", {name: "Satıcı adı"}).fill("Örnek Tedarik");
  await pp.getByRole("button", {name: "Satıcıyı ekle"}).click();
  await page.waitForFunction(() => document.querySelector("#purchase-supplier")?.selectedOptions[0]?.textContent === "Örnek Tedarik");
  await pp.getByRole("textbox", {name: /^Fatura no/}).fill("A-114");
  await pp.getByLabel(/^Fatura tarihi/).fill("2026-12-01");
  await pp.getByRole("textbox", {name: /Faturadaki stok ürünleri matrahı/}).fill("2.460,00");
  // #137: ödenecek toplam (KDV dahil) ve vade. 19.12.2026 + 30 gün = 18.01.2027; tarih girilince gün; fatura tarihi değişince kaynak korunur.
  await pp.getByRole("textbox", {name: /Ödenecek toplam/}).fill("12.000,00");
  const dueDays = pp.getByRole("spinbutton", {name: "Vade günü"}), dueDate = pp.getByLabel("Vade tarihi");
  await pp.getByLabel(/^Fatura tarihi/).fill("2026-12-19");
  await dueDays.fill("30");
  const due1 = await dueDate.inputValue();
  await dueDate.fill("2027-01-18");
  const due2 = await dueDays.inputValue();
  await dueDays.fill("0");
  const sameDay = squash(await pp.locator("[data-due-summary]").textContent());
  await dueDays.fill("30");
  await pp.getByLabel(/^Fatura tarihi/).fill("2026-12-01");
  const due3 = await dueDate.inputValue();
  log(due1 === "2027-01-18" && due2 === "30" && /Aynı gün · 19\.12\.2026/.test(sameDay) && due3 === "2026-12-31",
    tag + "#137 vade: 19.12.2026 + 30 = 18.01.2027, tarih → 30 gün, 0 gün aynı gün, fatura tarihi değişince yeniden " + JSON.stringify({due1, due2, sameDay, due3}));
  await pp.getByRole("button", {name: "Satır ekle"}).click();
  const line1 = pp.locator(".purchase-line").nth(0);
  await line1.getByRole("textbox", {name: "Faturadaki ürün adı"}).fill("Servis tahtası (faturadaki ad)");
  const search1 = line1.getByRole("combobox");
  await search1.fill("mt-306");
  await line1.getByRole("option").first().waitFor();
  const first114 = await text(line1.getByRole("option").first());
  await search1.press("ArrowDown");
  log(await search1.getAttribute("aria-activedescendant") !== null, tag + "#114 arama sonuçlarında ok tuşuyla gezinme");
  await search1.press("Enter");
  await line1.locator(".picked").waitFor();
  log(/MT-306/.test(first114) && /Tam eşleşme/.test(first114) && /MT-306/.test(await text(line1.locator(".picked"))), tag + "#114 tam SKU üstte; Enter ile seçildi " + first114);
  await line1.getByRole("textbox", {name: "Gelen adet"}).fill("5");
  await line1.getByRole("textbox", {name: /Toplam matrah/}).fill("1.500,00");
  log(squash(await line1.locator(".line-unit b").textContent()) === "₺300,00", tag + "#114 birim alış = toplam ÷ adet");
  await pp.getByRole("button", {name: "Satır ekle"}).click();
  const line2 = pp.locator(".purchase-line").nth(1);
  await line2.getByRole("textbox", {name: "Faturadaki ürün adı"}).fill("Silikon saklama kabı 750 ml");
  await line2.getByRole("combobox").fill("silikon");
  await line2.getByText("Eşleşen ürün yok.").waitFor();
  await line2.getByRole("button", {name: "Yeni ürün"}).click();
  log(await line2.getByRole("textbox", {name: "Ürün adı", exact: true}).inputValue() === "Silikon saklama kabı 750 ml", tag + "#114 + Yeni ürün: faturadaki ad forma taşınır");
  await line2.getByRole("textbox", {name: "SKU", exact: true}).fill("SSK-750");
  await line2.getByRole("textbox", {name: /Varyant/}).fill("750 ml");
  await line2.getByRole("button", {name: "Satıra ekle"}).click();
  await line2.getByRole("textbox", {name: "Gelen adet"}).fill("8");
  await line2.getByRole("textbox", {name: /Toplam matrah/}).fill("960,00");
  log(/Yeni ürün, onayda açılır/.test(await text(line2.locator(".picked"))), tag + "#114 yeni ürün kartı onaya kadar açılmaz");
  await pp.locator(".doc-slot input[type=file]").first().setInputFiles({name: "fatura-a114.pdf", mimeType: "application/pdf", buffer: textInvoicePdf([["Fatura A-114"]])});
  await pp.getByText("fatura-a114.pdf").waitFor();
  await pp.getByText(/Örnek çalışma alanında PDF okuma yok/).waitFor();
  log(true, tag + "#114 PDF yüklendi; demoda okuma kapalı, manuel taslak yolu çalışır");
  await pp.getByRole("button", {name: "Kontrol et"}).click();
  await pp.locator(".purchase-check").waitFor();
  const checkRows = await pp.locator(".purchase-preview tbody tr").all();
  const cells = async row => (await row.locator("td").allTextContents()).map(squash);
  const mt = await cells(checkRows[0]), ssk = await cells(checkRows[1]);
  const kurus = t => Math.round(Number(t.replace(/[₺.]/g, "").replace(",", ".")) * 100);
  log(/MT-306/.test(mt[0]) && Number(mt[6]) === Number(mt[3]) + 5 && kurus(mt[7]) === kurus(mt[4]) + 150000,
    tag + "#114 kontrol: mevcut ürün işlem öncesi/sonrası adet ve değer " + JSON.stringify(mt));
  log(/SSK-750 · yeni ürün/.test(ssk[0]) && ssk[6] === "8" && ssk[7] === "₺960,00" && ssk[8] === "₺120,00", tag + "#114 kontrol: yeni ürün 8 adet / ₺960,00 / ₺120,00 " + JSON.stringify(ssk));
  log(await line1.getByRole("textbox", {name: /Toplam matrah/}).inputValue() === "1.500,00" && squash(await line1.locator(".line-unit b").textContent()) === "₺300,00",
    tag + "#114 kayıttan sonra tutar alanı geri okunabilir biçimde; birim alış korunur");
  await page.screenshot({path: path.join(shotDir, label + "-satin-alma-kontrol.png"), fullPage: true});
  await pp.getByRole("button", {name: "Onayla ve stoğa dahil et"}).click();
  await pp.getByText("Fatura stoğa dahil edildi.", {exact: false}).waitFor();
  log(/İşlendi/.test(await text(pp.locator(".status-tag"))) && await pp.getByRole("button", {name: "Onayla ve stoğa dahil et"}).count() === 0, tag + "#114 tek onayla stoğa dahil edildi; işlenmiş faturada onay yok");
  // Yayın bulgusu: işlenmiş fatura girişi yeniden önizlemez; önce/sonra değerleri onaylanan önizlemeyle aynı (12 → 17, 17 → 22 değil).
  const postedMt = await cells(pp.locator(".purchase-preview tbody tr").first());
  log(JSON.stringify(postedMt.slice(3)) === JSON.stringify(mt.slice(3)) && /Stok etkisi \(işlendi\)/.test(await text(pp.locator(".purchase-check h3"))),
    tag + "#114 işlenmiş fatura: stok etkisi onaylanan önizlemeyle aynı " + JSON.stringify(postedMt));
  await page.getByRole("tab", {name: "Faturalar"}).click();
  const invRow = page.locator(".purchase-table tbody tr").filter({hasText: "A-114"});
  await invRow.waitFor();
  log(/Örnek Tedarik/.test(await text(invRow)) && /İşlendi/.test(await text(invRow)), tag + "#114 Faturalar listesinde işlendi");
  await invRow.getByRole("button", {name: "A-114"}).click();
  await pp.locator(".purchase-preview tbody tr").first().waitFor();
  const reopenedMt = await cells(pp.locator(".purchase-preview tbody tr").first());
  log(JSON.stringify(reopenedMt.slice(3)) === JSON.stringify(mt.slice(3)) && await pp.getByRole("button", {name: "Onayla ve stoğa dahil et"}).count() === 0,
    tag + "#114 listeden açılan işlenmiş fatura yeniden stok girişi önizlemesi göstermez " + JSON.stringify(reopenedMt));
  await page.getByRole("tab", {name: "Faturalar"}).click();
  await page.screenshot({path: path.join(shotDir, label + "-satin-alma-faturalar.png"), fullPage: true});
  await open("urunler");
  await page.getByRole("textbox", {name: "Fiziki envanterde ara"}).fill("SSK-750");
  const sskLine = page.locator(".direct-stock-list > li").filter({hasText: "SSK-750"});
  await sskLine.waitFor();
  log(squash(await sskLine.locator(".direct-stock-actions b").textContent()) === "8 adet", tag + "#114 yeni ürün kartı onayla açıldı: 8 adet");
  await sskLine.locator(".direct-more summary").click();
  await sskLine.getByRole("button", {name: /alış geçmişini göster/}).click();
  await page.getByRole("heading", {name: /Alış geçmişi · Silikon saklama kabı 750 ml/}).waitFor();
  const histRow = page.locator(".history-table tbody tr").filter({hasText: "A-114"}).first();
  await histRow.waitFor();
  const hist = await cells(histRow);
  log(/Örnek Tedarik/.test(hist[1]) && /A-114/.test(hist[1]) && hist[3] === "8" && hist[4] === "₺120,00" && hist[5] === "₺960,00",
    tag + "#114 ürün kartından alış geçmişi: satıcı, fatura, adet, birim ve toplam " + JSON.stringify(hist));
  log(await page.locator(".history-summary").count() === 1 && /Son alış fiyatı\s*₺120,00/.test(await text(".history-summary")), tag + "#114 son alış fiyatı ve güncel ortalama ayrı");
  await page.screenshot({path: path.join(shotDir, label + "-alis-gecmisi.png"), fullPage: true});
  log(await overflow() <= 0, tag + "#114 taşma yok " + await overflow());
  log(errors.length === 0, tag + "#114 akışlarında hata yok " + JSON.stringify(errors.slice(0, 3)));

  // #137 Cari İşlemler (demo): Satın alma'da eklenen satıcı cari listede; 12.000 TL fatura, kartla 5.000 → Kısmi ödendi (7.000 açık),
  // havale ile 7.000 → Kapandı. Varsayılan vade günü kartta. Ağ isteği yok; stok değişmez.
  {
    const before137 = requests.length;
    await open("cari");
    const row = page.locator(".cari-row").filter({hasText: "Örnek Tedarik"});
    await row.click();
    const accountBox = page.locator(".cari-account");
    await accountBox.getByRole("tab", {name: "Cari kart ve ödemeler"}).waitFor();
    const invoice = accountBox.locator(".cari-invoices li").filter({hasText: "A-114"});
    log(/Ödenmedi/.test(await text(invoice)) && /Toplam ₺12\.000,00/.test(await text(invoice)) && /31\.12\.2026/.test(await text(invoice)),
      tag + "#137 işlenmiş fatura cari listede: Ödenmedi, 12.000, vade 31.12.2026 " + await text(invoice));
    await accountBox.getByRole("spinbutton", {name: "Varsayılan vade günü"}).fill("45");
    await accountBox.getByRole("button", {name: "Kartı kaydet"}).click();
    await accountBox.getByText("Cari kart kaydedildi.").waitFor();
    await page.getByRole("button", {name: "Ödeme gir"}).click();
    const form = accountBox.locator(".cari-payment");
    await form.getByRole("textbox", {name: "Tutar"}).fill("5.000,00");
    await form.getByRole("combobox", {name: "Yöntem"}).selectOption("card");
    await form.getByRole("textbox", {name: /A-114/}).fill("5.000,00");
    await form.getByRole("button", {name: "Ödemeyi kaydet"}).click();
    await form.getByText(/ödeme kaydedildi/).waitFor();
    const partial = await text(invoice);
    await form.getByRole("textbox", {name: "Tutar"}).fill("7.000,00");
    await form.getByRole("combobox", {name: "Yöntem"}).selectOption("transfer");
    await form.getByRole("button", {name: "Açığı kapat"}).click();
    const filled = await form.getByRole("textbox", {name: /A-114/}).inputValue();
    await form.getByRole("button", {name: "Ödemeyi kaydet"}).click();
    await invoice.getByText("Kapandı").waitFor();
    const payments = (await accountBox.locator(".cari-payments li").allInnerTexts()).map(squash);
    log(/Kısmi ödendi/.test(partial) && /Açık ₺7\.000,00/.test(partial) && filled === "7.000,00" && /Açık ₺0,00/.test(await text(invoice))
      && payments.length === 2 && payments.some(p => /Kart/.test(p) && /₺5\.000,00/.test(p)) && payments.some(p => /Havale\/EFT/.test(p) && /₺7\.000,00/.test(p)),
      tag + "#137 kartla 5.000 → Kısmi ödendi (7.000 açık); havale ile 7.000 → Kapandı " + JSON.stringify({partial, filled, payments}));
    log(squash(await accountBox.locator("[data-currency=TRY] [data-open]").textContent()) === "₺0,00", tag + "#137 satıcı toplamı güncellendi (açık ₺0,00)");
    await page.screenshot({path: path.join(shotDir, label + "-137-cari.png"), fullPage: true});
    // #147: mal iadesi ve para iadesi ayrı hareket; ekstre kümülatif bakiye. Yeni cari Satın alma'da seçilir. Demo da aynı kurallarla.
    await page.getByRole("button", {name: "İade gir"}).click();
    const back = accountBox.locator(".cari-return");
    await back.getByRole("textbox", {name: "Tutar"}).fill("1.000,00");
    await back.getByRole("combobox", {name: /İlgili kayıt/}).selectOption({index: 1});
    await back.getByRole("button", {name: "İadeyi kaydet"}).click();
    await back.getByText(/mal iadesi kaydedildi/).waitFor();
    await back.getByRole("combobox", {name: "İade türü"}).selectOption("refund");
    await back.getByRole("textbox", {name: "Tutar"}).fill("1.000,00");
    await back.getByRole("combobox", {name: "Yöntem"}).selectOption("cash");
    await back.getByRole("button", {name: "İadeyi kaydet"}).click();
    await back.getByText(/para iadesi kaydedildi/).waitFor();
    await back.getByRole("textbox", {name: "Tutar"}).fill("1.000,00");
    await back.getByRole("combobox", {name: "Yöntem"}).selectOption("cash");
    await back.getByRole("button", {name: "İadeyi kaydet"}).click();
    const twice = await text(back.getByRole("alert"));
    await back.getByRole("button", {name: "Vazgeç"}).click();
    await accountBox.getByRole("tab", {name: "Ekstre"}).click();
    const ledger = (await accountBox.locator(".cari-statement tbody tr[data-kind]").allTextContents()).map(squash);
    log(/alacağınızı aşıyor/.test(twice) && ledger.length === 5 && ledger.some(r => /Mal iadesi/.test(r) && /₺1\.000,00/.test(r)) && ledger.some(r => /Para iadesi/.test(r) && /Nakit/.test(r))
      && /Kapalı/.test(await text(accountBox.locator(".cari-statement tfoot"))), tag + "#147 demo: mal + para iadesi ayrı satır, ikinci para iadesi reddi, kapanış Kapalı " + JSON.stringify({twice, ledger}));
    await page.getByRole("button", {name: "Yeni cari"}).click();
    await page.locator(".cari-new").getByRole("textbox", {name: "Ad / unvan"}).fill("Demo Yeni Cari");
    await page.locator(".cari-new").getByRole("button", {name: "Cariyi kaydet"}).click();
    await page.getByText("Demo Yeni Cari carisi eklendi.").waitFor();
    // Varsayılan vade sonraki faturaya önerilir.
    await open("satin-alma");
    await page.getByRole("tab", {name: "Yeni satın alma"}).click();
    await page.locator("#purchase-supplier option", {hasText: "Örnek Tedarik"}).waitFor({state: "attached"});
    log(await page.locator("#purchase-supplier option", {hasText: "Demo Yeni Cari"}).count() === 1, tag + "#147 yeni cari Satın alma'da seçilebilir");
    await page.locator("#purchase-supplier").selectOption({label: "Örnek Tedarik"});
    log(await page.getByRole("spinbutton", {name: "Vade günü"}).inputValue() === "45", tag + "#137 yeni faturada satıcının varsayılan vadesi (45 gün) önerilir");
    // #148: faturayla birlikte ödeme; onayda tek ödeme, taslakta yok. Ekstrede fatura Alacak, ödeme Borç.
    await pp.getByRole("textbox", {name: /^Fatura no/}).fill("A-148");
    await pp.getByLabel(/^Fatura tarihi/).fill("2026-12-02");
    await pp.getByRole("textbox", {name: /Faturadaki stok ürünleri matrahı/}).fill("800,00");
    await pp.getByRole("textbox", {name: /Ödenecek toplam/}).fill("960,00");
    await pp.getByRole("textbox", {name: /Ödenen tutar/}).fill("960,00");
    await pp.getByRole("combobox", {name: "Ödeme yöntemi"}).selectOption("card");
    await pp.getByRole("button", {name: "Satır ekle"}).click();
    const line148 = pp.locator(".purchase-line").first();
    await line148.getByRole("textbox", {name: "Faturadaki ürün adı"}).fill("Saklama kabı");
    await line148.getByRole("combobox").fill("SSK-750");
    await line148.getByRole("option").first().waitFor();
    await line148.getByRole("combobox").press("ArrowDown");
    await line148.getByRole("combobox").press("Enter");
    await line148.getByRole("textbox", {name: "Gelen adet"}).fill("8");
    await line148.getByRole("textbox", {name: /Toplam matrah/}).fill("800,00");
    await pp.locator(".doc-slot input[type=file]").first().setInputFiles({name: "fatura-a148.pdf", mimeType: "application/pdf", buffer: textInvoicePdf([["Fatura A-148"]])});
    await pp.getByText("fatura-a148.pdf").waitFor();
    await pp.getByRole("button", {name: "Kontrol et"}).click();
    await pp.locator("[data-payment-preview]").waitFor();
    await pp.getByRole("button", {name: "Onayla ve stoğa dahil et"}).click();
    await pp.getByText(/ödeme cari ekstreye işlendi/).waitFor();
    await open("cari");
    await row.click();
    const closed148 = await text(accountBox.locator(".cari-invoices li").filter({hasText: "A-148"}));
    await accountBox.getByRole("tab", {name: "Ekstre"}).click();
    const pair148 = (await accountBox.locator(".cari-statement tbody tr").allTextContents()).map(squash).filter(r => /A-148/.test(r));
    log(/Kapandı/.test(closed148) && pair148.length === 2 && pair148.some(r => /Satın alma faturası/.test(r)) && pair148.some(r => /Giden ödeme/.test(r) && /Kart/.test(r) && /₺960,00/.test(r)),
      tag + "#148 demo: tam ödeme faturayı kapatır, ekstrede iki hareket " + JSON.stringify({closed148, pair148}));
    // #138: aynı kayıtlardan fatura başına ürün ve ödemeler; filtre demoda da uygulanır.
    await accountBox.getByRole("tab", {name: "Alış ve ödeme geçmişi"}).click();
    const past = accountBox.locator(".cari-history-list > li");
    await past.nth(1).waitFor();
    const a114 = squash(await past.filter({hasText: "A-114"}).innerText());
    await accountBox.getByRole("textbox", {name: "Ürün veya SKU"}).fill("SSK-750");
    // Aynı SKU iki faturada: her belge ayrı kalır; fatura no ile daralır.
    await accountBox.getByText(/^2 fatura/).waitFor();
    await accountBox.getByRole("textbox", {name: "Fatura no"}).fill("a-148");
    await accountBox.getByText(/^1 fatura/).waitFor();
    const a148 = (await past.allInnerTexts()).map(squash);
    log(/Ödenecek ₺12\.000,00/.test(a114) && /Kart ₺5\.000,00/.test(a114) && /Havale\/EFT ₺7\.000,00/.test(a114) && a148.length === 1 && /A-148/.test(a148[0]) && /8 adet/.test(a148[0]) && /Kart ₺960,00/.test(a148[0]),
      tag + "#138 demo: faturada ürünler ve bağlı ödemeler, SKU ve fatura no filtresi " + JSON.stringify({a114, a148}));
    await page.screenshot({path: path.join(shotDir, label + "-138-cari-gecmis.png"), fullPage: true});
    const net137 = requests.slice(before137).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname) && !r.url.startsWith("blob:") && !r.url.startsWith("data:"));
    log(await overflow() <= 0 && errors.length === 0 && net137.length === 0, tag + "#137 taşma, hata ve ağ isteği yok " + JSON.stringify({o: await overflow(), e: errors.slice(0, 2), n: net137.slice(0, 2)}));
  }

  // #154: Yeni ve yenilenmiş demo oturumunda işlenmiş cari ve fatura örneği.
  const atlas = await context.newPage();
  for (let refresh = 0; refresh < 2; refresh++) {
    if (refresh) await atlas.reload();
    else await atlas.goto(origin + "/#cari");
    await atlas.getByRole("button", {name: /Demo Atlas Tedarik Açık/}).click();
    await atlas.getByRole("tab", {name: "Alış ve ödeme geçmişi", exact: true}).click();
    const history = atlas.getByRole("tabpanel", {name: "Alış ve ödeme geçmişi"});
    await history.getByRole("button", {name: "DEMO-ATLAS-02 faturasını aç"}).waitFor();
    const content = await history.innerText();
    log(["₺360,00", "₺210,00", "₺120,00", "EV-118", "3 adet", "15 gün", "Nakit", "Kart"].every(value => content.includes(value)),
      tag + `#154 ${refresh ? "yenileme" : "ilk açılış"}: fatura, vade, ürün, ödeme ve bakiye`);
    await atlas.getByRole("tab", {name: "Ekstre", exact: true}).click();
    const statement = atlas.getByRole("tabpanel", {name: "Ekstre"});
    await statement.getByRole("row", {name: /Mal iadesi.*₺30,00.*₺120,00/}).waitFor();
    log(await statement.getByRole("row").filter({hasText: "DEMO-ATLAS-02"}).count() === 4, tag + "#154 ekstrede fatura, iki ödeme ve iade");
    log(await statement.getByText("Devir bakiyesi", {exact: true}).isVisible()
      && await statement.getByText("Dönem toplamı", {exact: true}).isVisible()
      && await atlas.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), tag + "#156 ekstre başı, sonu ve genişlik");
    const invoiceRow = statement.locator("tr[data-kind=invoice]");
    const invoiceLink = invoiceRow.getByRole("link", {name: /DEMO-ATLAS-02 fatura PDF/});
    if (mobile) {
      await invoiceRow.locator("summary").click();
      log(await invoiceRow.locator("details[open]").getByText("Satın alma kaydı", {exact:true}).isVisible(), tag + "#156 telefonda açıklama açılıyor");
    }
    const pdfUrl = await invoiceLink.getAttribute("href");
    const pdf = await atlas.evaluate(async url => { const r = await fetch(url); return [r.headers.get("content-type"), await r.text()]; }, pdfUrl);
    log(await invoiceRow.locator('[data-label="Fatura No"]').innerText() === "DEMO-ATLAS-02"
      && await invoiceLink.getAttribute("target") === "_blank" && pdf[0] === "application/pdf" && pdf[1].includes("DEMO-ATLAS-02"),
      tag + "#158 fatura numarası ayrı sütunda ve doğrudan doğru PDF'e bağlı");
  }
  await atlas.close();

  // #118 Ürün Yapısı Bakımı: örnek ağaç (Nalburiye şablonu + iki model), yazdıkça önizlenen standart ad, önizleme/onay ile
  // bellek içi stoksuz kart; ağ isteği ve üretim verisi yok.
  await page.goto(origin + "/#urunler/urun-yapisi");
  const sp = page.locator(".structure-panel");
  await sp.getByRole("heading", {name: "Ürün Yapısı Bakımı"}).waitFor();
  await sp.getByRole("textbox", {name: "Kategori ara"}).fill("altıbaşlı");
  await sp.locator(".structure-tree").getByRole("button", {name: /040101/}).click();
  await sp.getByRole("heading", {name: /Altıbaşlı Cıvata/}).first().waitFor();
  const sform = sp.getByRole("form", {name: /Altıbaşlı Cıvata DIN 933 8.8 Galvaniz için SKU kombinasyonu/});
  await sform.getByLabel(/Diş ölçüsü/).selectOption({label: "M10"});
  await sform.getByLabel(/Boy \(mm\)/).fill("30");
  await sform.getByLabel("Satış birimi").selectOption("PAK");
  await sform.getByLabel("Birim içeriği (adet)").fill("10");
  log(squash(await sform.locator(".structure-name").textContent()) === "Ürün adı: Altıbaşlı Cıvata DIN 933 8.8 Galvaniz M10 30 mm (10'lu Paket)", tag + "#118 standart ad önizlemesi");
  await sform.getByRole("button", {name: "Önizle"}).click();
  const sconfirm = sp.locator(".structure-confirm");
  await sconfirm.waitFor();
  log(/Açılacak kart: .*SKU 0401-0001-M10X30-PAK10/.test(squash(await sconfirm.textContent())), tag + "#118 sunucu kuralıyla SKU önizlemesi");
  await sconfirm.getByRole("button", {name: "Uygula"}).click();
  await sconfirm.waitFor({state: "detached"});
  log(await sp.locator(".structure-skus tbody tr").filter({hasText: "0401-0001-M10X30-PAK10"}).count() === 1, tag + "#118 kombinasyon listede; demo kartı bellekte");
  await page.screenshot({path: path.join(shotDir, label + "-urun-yapisi.png"), fullPage: true});
  log(await overflow() <= 0, tag + "#118 taşma yok " + await overflow());
  log(errors.length === 0, tag + "#118 hata yok " + JSON.stringify(errors.slice(0, 3)));


  // #119 Ortak ürün seçici (demo, bellek içi): #118'de açılan 0401-0001-M10X30-PAK10 kartına kategori adımlarıyla inilir;
  // tam SKU ile doğrudan seçimde alanlar dolar; Stok ekle miktarı PAK cinsinden, paket içeriği ayrı. Ağ isteği yok.
  await page.goto(origin + "/#urunler");
  await page.getByRole("button", {name: "Mevcut ürüne stok gir", exact: true}).click();
  const pdlg = page.getByRole("dialog", {name: "Mevcut ürüne stok gir"});
  await pdlg.locator("summary", {hasText: "Kategoriden bul"}).click();
  const step = async (name, text, option) => {
    const box = pdlg.getByRole("combobox", {name, exact: true});
    await box.click(); await box.fill(text);
    await pdlg.getByRole("option", {name: option}).first().click();
  };
  await step("Ana grup", "bağlantı", /Bağlantı Elemanları/);
  await step("Mal grubu", "cıva", /Cıvata/);
  await step("Harici mal grubu", "altı", /Altıbaşlı Cıvata/);
  await step("Model", "galvaniz", /Altıbaşlı Cıvata DIN 933/);
  await step("Diş ölçüsü", "m10", /^M10/);
  await step("Boy (mm)", "30", /30 mm/);
  await step("Satış birimi", "pak", /PAK/);
  await step("Birim içeriği (adet)", "10", /^10 ADT/);
  await pdlg.locator(".picked").filter({hasText: "0401-0001-M10X30-PAK10"}).waitFor();
  log(true, tag + "#119 demo: kategori adımlarıyla tek karta inildi");
  await pdlg.getByRole("button", {name: "Devam"}).click();
  const rdlg = page.getByRole("dialog", {name: "Stok ekle"});
  log(await rdlg.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).count() === 1 && /Paket içeriği 10 ADT/.test(squash(await rdlg.textContent())),
    tag + "#119 demo: miktar PAK cinsinden, paket içeriği ayrı");
  await rdlg.getByRole("button", {name: "Vazgeç"}).click();
  await page.getByRole("button", {name: "Mevcut ürüne stok gir", exact: true}).click();
  const sbox = pdlg.getByRole("combobox", {name: "Stok eklenecek ürünü ara"});
  await sbox.fill("0401-0001-M10X30-PAK10");
  await pdlg.locator(".search-results li").first().waitFor();
  await sbox.press("ArrowDown"); await sbox.press("Enter");
  await pdlg.locator(".picked").filter({hasText: "0401-0001-M10X30-PAK10"}).waitFor();
  log(await pdlg.getByRole("combobox", {name: "Diş ölçüsü", exact: true}).inputValue() === "M10" && await pdlg.getByRole("combobox", {name: "Ana grup", exact: true}).inputValue() === "Bağlantı Elemanları",
    tag + "#119 demo: tam SKU ile seçimde kategori ve varyant doldu");
  // İnceleme regresyonları (demo): üst seçim temizlenince önceki kartla devam kapalı; arama sonucu birim ve paket içeriği;
  // kart satırından açılan Stok ekle de PAK cinsinden.
  const devam119 = pdlg.getByRole("button", {name: "Devam"});
  const enabled119 = await devam119.isEnabled();
  await pdlg.getByRole("button", {name: "Ana grup seçimini temizle"}).click();
  log(enabled119 && await devam119.isDisabled() && await pdlg.locator(".picked").count() === 0, tag + "#119 demo: üst seçim temizlenince önceki kartla devam kapalı");
  await sbox.fill("0401-0001-M10X30-PAK10");
  const hit119 = pdlg.locator(".search-results li").filter({hasText: "0401-0001-M10X30-PAK10"}).first();
  await hit119.waitFor();
  log(/0 PAK · 10 ADT\/PAK/.test(squash(await hit119.textContent())), tag + "#119 demo: arama sonucu birim ve paket içeriği " + squash(await hit119.textContent()));
  await pdlg.getByRole("button", {name: "Vazgeç"}).click();
  await page.getByPlaceholder("Fiziki envanterde ara").fill("0401-0001-M10X30-PAK10");
  await page.getByRole("button", {name: "Altıbaşlı Cıvata DIN 933 8.8 Galvaniz M10 30 mm (10'lu Paket) için stok ekle"}).click();
  const row119 = page.getByRole("dialog", {name: "Stok ekle"});
  await row119.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).waitFor();
  log(/Paket içeriği 10 ADT/.test(squash(await row119.textContent())), tag + "#119 demo: kart satırındaki Stok ekle PAK cinsinden");
  await row119.getByRole("button", {name: "Vazgeç"}).click();
  // Sınıflandırılmamış kart (EV-405): başarılı yanıtla adet cinsinden, uyarı yok.
  await page.getByPlaceholder("Fiziki envanterde ara").fill("EV-405");
  await page.getByRole("button", {name: /için stok ekle$/}).first().click();
  const ev119 = page.getByRole("dialog", {name: "Stok ekle"});
  await ev119.getByRole("spinbutton", {name: "Gelen toplam adet"}).waitFor();
  log(await ev119.getByRole("spinbutton", {name: "Gelen toplam adet"}).isEnabled() && await ev119.getByRole("alert").count() === 0, tag + "#119 demo: sınıflandırılmamış kart adet");
  await ev119.getByRole("button", {name: "Vazgeç"}).click();
  await page.getByPlaceholder("Fiziki envanterde ara").fill("");
  log(await overflow() <= 0, tag + "#119 taşma yok " + await overflow());
  log(errors.length === 0, tag + "#119 hata yok " + JSON.stringify(errors.slice(0, 3)));

  // #123 Ürün Yapısı'nda arayüzden açılan 5'li PAK kart aynı oturumda envanterde ve Stok ekle'de: 10 PAK / 1.200 + 20 PAK / 3.000
  // → 30 PAK / 4.200 / 140, son alış 150. Sayfa yenilenmez; ağ isteği yok.
  await page.goto(origin + "/#urunler/urun-yapisi");
  const sp123 = page.locator(".structure-panel");
  await sp123.getByRole("textbox", {name: "Kategori ara"}).fill("maket");
  await sp123.locator(".structure-tree").getByRole("button", {name: /010501/}).click();
  const f123 = sp123.getByRole("form", {name: /Metal Gövdeli Maket Bıçağı için SKU kombinasyonu/});
  await f123.getByLabel(/Bıçak genişliği \/ Boy \(mm\)/).fill("18");
  await f123.getByLabel("Satış birimi").selectOption("PAK");
  await f123.getByLabel("Birim içeriği (adet)").fill("5");
  await f123.getByRole("button", {name: "Önizle"}).click();
  await sp123.locator(".structure-confirm").getByRole("button", {name: "Uygula"}).click();
  await sp123.locator(".structure-sync").filter({hasText: "Fiziki envanter güncellendi"}).waitFor();
  await page.locator(".product-tab", {hasText: "Envanter"}).click();
  await page.getByPlaceholder("Fiziki envanterde ara").fill("0105-0001-18-PAK5");
  const row123 = page.locator(".direct-stock-list li").filter({hasText: "0105-0001-18-PAK5"});
  await row123.waitFor();
  log(await row123.count() === 1, tag + "#123 demo: yeni 5'li PAK kart sayfa yenilenmeden envanterde");
  const add123 = async (qty, cost) => {
    await page.getByRole("button", {name: "Mevcut ürüne stok gir", exact: true}).click();
    const d = page.getByRole("dialog", {name: "Mevcut ürüne stok gir"});
    await d.getByRole("combobox", {name: "Stok eklenecek ürünü ara"}).fill("0105-0001-18-PAK5");
    await d.locator(".search-results li").filter({hasText: "0105-0001-18-PAK5"}).first().click();
    await d.locator(".picked").filter({hasText: "Güncel stok"}).waitFor();
    await d.getByRole("button", {name: "Devam"}).click();
    const r = page.getByRole("dialog", {name: "Stok ekle"});
    await r.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).fill(qty);
    await r.getByRole("textbox", {name: /toplam alış maliyeti/}).fill(cost);
    const rows = (await r.locator(".stock-preview tbody tr").allInnerTexts()).map(squash);
    const text = squash(await r.textContent());
    await r.getByRole("button", {name: "Kaydet"}).click();
    await r.waitFor({state: "detached"});
    return {rows, text};
  };
  const a123 = await add123("10", "1.200,00");
  const b123 = await add123("20", "3.000,00");
  log(/Paket içeriği 5 ADT/.test(a123.text) && /alış fiyatı TL\/PAK\) 20 ₺3\.000,00 ₺150,00/.test(b123.rows[1]) && /30 ₺4\.200,00 ₺140,00/.test(b123.rows[2]),
    tag + "#123 demo: aynı oturumda Stok ekle 30 PAK / 4.200 / 140, son alış 150 " + JSON.stringify(b123.rows));
  await page.getByPlaceholder("Fiziki envanterde ara").fill("");
  log(await overflow() <= 0 && errors.length === 0, tag + "#123 demo: taşma ve hata yok " + JSON.stringify(errors.slice(0, 3)));
  // #145 demo: stoklu ve ilanlı kartın silinmesi nedenle reddedilir; aynı pencereden arşivlenir, arşivden çıkarılır.
  await page.getByPlaceholder("Fiziki envanterde ara").fill("EV-405");
  const row145 = page.locator(".direct-stock-list li").filter({hasText: "EV-405"}), dialog145 = page.locator("dialog.card-removal-dialog");
  await row145.locator("summary").click();
  await row145.getByRole("button", {name: /kartını sil$/}).click();
  await dialog145.getByRole("button", {name: "Kalıcı sil"}).click();
  await dialog145.getByText("Bu kart silinemez.").waitFor();
  const why145 = (await dialog145.locator("li").allInnerTexts()).map(squash);
  await dialog145.getByRole("button", {name: "Arşivle"}).click();
  await dialog145.waitFor({state: "detached"});
  const hidden145 = await row145.count();
  await page.locator(".direct-stock").getByRole("button", {name: /^Arşiv \(/}).click();
  await page.locator(".direct-stock-list li").filter({hasText: "EV-405"}).waitFor();
  await row145.locator("summary").click();
  await row145.getByRole("button", {name: /arşivden çıkar$/}).click();
  await dialog145.getByRole("button", {name: "Arşivden çıkar"}).click();
  await dialog145.waitFor({state: "detached"});
  await row145.waitFor();
  log(why145.some(x => /Fiziki stok/.test(x)) && why145.some(x => /Mağaza ilanına bağlı/.test(x)) && hidden145 === 0 && await overflow() <= 0 && errors.length === 0,
    tag + "#145 demo: silme nedenle reddedilir, kart arşivlenir ve arşivden çıkar " + JSON.stringify(why145));
  await page.getByPlaceholder("Fiziki envanterde ara").fill("");
  // #125 Fiziki envanter: "Yeni ürün kartı aç" (Basit ürün / Kategorili-paketli ürün) ve "Mevcut ürüne stok gir" ayrı; #123'te 30 PAK
  // girilen kart satış biriminde (30 PAK), paket içeriği ayrı (5 ADT/PAK); sınıflandırılmamış kart adet.
  const head125 = page.locator(".direct-stock-heading");
  const new125 = head125.getByRole("button", {name: "Yeni ürün kartı aç"}), in125 = head125.getByRole("button", {name: "Mevcut ürüne stok gir"});
  log(await new125.isVisible() && await in125.isVisible() && await head125.getByRole("button", {name: /^(Ürün ekle|Stok ekle)$/}).count() === 0,
    tag + "#125 demo: başlıkta Yeni ürün kartı aç ve Mevcut ürüne stok gir");
  const choice125 = page.getByRole("dialog", {name: "Yeni ürün kartı aç"});
  await new125.click();
  await choice125.getByRole("button", {name: "Vazgeç"}).click();
  await choice125.waitFor({state: "detached"});
  await page.getByPlaceholder("Fiziki envanterde ara").fill("QA-125");
  const none125 = await page.locator(".direct-stock-list li").count();
  await new125.click();
  await choice125.getByRole("button", {name: /Basit ürün/}).click();
  const form125 = page.getByRole("dialog", {name: "Yeni ürün kartı: basit ürün"});
  await form125.getByRole("textbox", {name: "Ürün adı"}).fill("QA basit kart");
  await form125.getByRole("textbox", {name: "Ürün kodu (SKU)"}).fill("QA-125");
  await form125.getByRole("textbox", {name: "Birim satış fiyatı (TRY)"}).fill("100");
  // İnceleme 7745266691: başlangıç miktarı temizlenir; boş alan 0 sayılır, kayıt engellenmez.
  await form125.getByRole("spinbutton", {name: /Başlangıçtaki fiziki adet/}).fill("");
  await form125.getByRole("button", {name: "Kaydet"}).click();
  await form125.waitFor({state: "detached"});
  const simple125 = page.locator(".direct-stock-list li").filter({hasText: "QA-125"});
  await simple125.waitFor();
  log(none125 === 0 && await simple125.count() === 1 && /0 adet/.test(squash(await simple125.innerText())) && !/PAK/.test(squash(await simple125.innerText())),
    tag + "#125 demo: Vazgeç kayıt açmadı; Basit ürün boş başlangıç miktarıyla 0 adet tek kart");
  await page.getByPlaceholder("Fiziki envanterde ara").fill("0105-0001-18-PAK5");
  const pak125 = page.locator(".direct-stock-list li").filter({hasText: "0105-0001-18-PAK5"});
  await pak125.waitFor();
  const pakText = squash(await pak125.innerText());
  await pak125.getByRole("button", {name: /için stok ekle$/}).click();
  const rec125 = page.getByRole("dialog", {name: "Stok ekle"});
  await rec125.getByRole("spinbutton", {name: "Gelen miktar (PAK)"}).waitFor();
  const recHead = squash(await rec125.locator(".stock-preview thead").innerText());
  await rec125.getByRole("button", {name: "Vazgeç"}).click();
  log(/Fiziki miktar 30 PAK/.test(pakText) && /5 ADT\/PAK/.test(pakText) && !/150/.test(pakText) && !/30 adet/.test(pakText) && /Miktar \(PAK\)/.test(recHead),
    tag + "#125 demo: kart 30 PAK, 5 ADT/PAK ayrı; satırdan stok girişi PAK " + pakText.slice(0, 160));
  await page.getByPlaceholder("Fiziki envanterde ara").fill("");
  const all125 = page.getByPlaceholder("Ürün adı, SKU veya barkod ara");
  await all125.fill("0105-0001-18-PAK5");
  const crow125 = page.locator(".inventory-table tbody tr").filter({hasText: "0105-0001-18-PAK5"});
  await crow125.waitFor();
  const cell125 = squash(await crow125.locator("td[data-physical]").first().innerText());
  await all125.fill("");
  log(/^30 PAK/.test(cell125) && /5 ADT\/PAK/.test(cell125), tag + "#125 demo: birleşik envanter " + cell125);
  await new125.click();
  await choice125.getByRole("link", {name: /Kategorili \/ paketli ürün/}).click();
  await page.locator(".structure-panel").waitFor();
  log(/#urunler\/urun-yapisi$/.test(page.url()) && await choice125.count() === 0, tag + "#125 demo: Kategorili / paketli ürün → Ürün Yapısı Bakımı");
  await page.screenshot({path: path.join(shotDir, label + "-125-urun-yapisi.png")});
  await page.locator(".product-tab", {hasText: "Envanter"}).click();
  await new125.waitFor();
  log(await overflow() <= 0 && errors.length === 0, tag + "#125 demo: taşma ve hata yok " + JSON.stringify(errors.slice(0, 3)));

  // #136: PAK kartında satış miktarı kartın satış birimidir (2 PAK, 10 ADT değil).
  await open("dogrudan-satis");
  const line136 = page.getByRole("group", {name: "Satış satırı 1"});
  await pickSaleProduct(line136, "0105-0001-18-PAK5");
  const pakUnits = line136.getByRole("spinbutton", {name: "Miktar (PAK)"});
  log(await pakUnits.count() === 1 && /Fiziki stok 30 PAK · paket içeriği 5 ADT\/PAK/.test(squash(await line136.textContent())),
    tag + "#136 PAK kartında miktar PAK cinsinden, paket içeriği ayrı");
  await pakUnits.fill("2");
  await line136.getByRole("textbox", {name: /Birim satış/}).fill("300");
  await page.getByRole("button", {name: "Kaydet ve stoktan düş"}).click();
  // Kartın SKU'suna bağlı ilan varsa her mağaza ayrı doğrulanır; yoksa yalnız fiziki stok düşer.
  const pakSync = page.locator('.direct-sync[data-sale-sync="no-stores"], .direct-sync[data-sale-sync="done"]');
  await pakSync.waitFor({timeout: 15_000});
  const pakSyncText = squash(await pakSync.textContent());
  log(/bağlı mağaza ilanı yok|Eşitlendi/.test(pakSyncText) && !/başarısız/.test(pakSyncText), tag + "#136 PAK satışı sonrası eşitleme durumu " + pakSyncText.slice(0, 160));
  await open("urunler");
  await page.getByPlaceholder("Fiziki envanterde ara").fill("0105-0001-18-PAK5");
  log(/28 PAK/.test(squash(await page.locator(".direct-stock-list li").filter({hasText: "0105-0001-18-PAK5"}).textContent())),
    tag + "#136 PAK kartı 30 → 28 PAK (hareket satış biriminde)");
  await page.getByPlaceholder("Fiziki envanterde ara").fill("");


  // #139 Piyasa Analizi (demo): yazdıkça örnek katalogdan öneri; #123'te açılan 5'li maket kartı seçilir, Kendi ürünüm bağı kurulur.
  // Yazarken ve seçimde ağ isteği ya da piyasa sorgusu yok.
  {
    const before139 = requests.length;
    await open("piyasa");
    const input = page.locator("#market-query");
    await input.click();
    await input.pressSequentially("maket", {delay: 20});
    const option = page.getByRole("listbox", {name: "Kendi ürünlerim"}).getByRole("option").filter({hasText: "5'li paket"}).first();
    await option.waitFor();
    const label = squash(await option.innerText());
    if (mobile) await option.tap(); else await option.click();
    const linked = await page.$eval("#market-product", s => s.selectedIndex > 0 ? s.options[s.selectedIndex].textContent : "");
    const net = requests.slice(before139).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname) && !r.url.startsWith("blob:") && !r.url.startsWith("data:"));
    log(/18 mm \(5'li Paket\) · 5'li paket/.test(label) && /0105-0001-18-PAK5/.test(linked) && await page.locator(".market-summary").count() === 0 && net.length === 0
      && await overflow() <= 0, tag + "#139 demo: “maket” → 5'li paket önerisi seçildi, bağ kuruldu, arama Ara'ya kadar başlamadı " + JSON.stringify({label, linked}));
  }

  // #120 Shopify ilan başlığı (demo): aynı önizleme ve onay akışı örnek Shopify mağazasında; Shopify'a ve başka adrese istek yok.
  {
    await page.goto(origin + "/#urunler/urun-yapisi");
    const sp = page.locator(".structure-panel");
    await sp.getByRole("heading", {name: "Ürün Yapısı Bakımı"}).waitFor();
    await sp.getByRole("textbox", {name: "Kategori ara"}).fill("altıbaşlı");
    await sp.locator(".structure-tree").getByRole("button", {name: /040101/}).click();
    await sp.getByRole("heading", {name: /Altıbaşlı Cıvata/}).first().waitFor();
    const beforeListing = requests.length;
    const openListing = async sku => {
      await sp.locator(".structure-skus tbody tr").filter({hasText: sku}).first().getByRole("button", {name: /Shopify başlığı/}).click();
      const dialog = page.getByRole("dialog", {name: "Shopify ilan başlığı"});
      await dialog.getByRole("button", {name: "Önizle"}).click();
      return dialog;
    };
    // Çok varyantlı örnek ürün (M10 30/40 mm aynı Shopify ürününde): başlık uygulanmaz, neden yazılır.
    let dialog = await openListing("0401-0001-M10X30-PAK10");
    await dialog.getByRole("alert").first().waitFor();
    log(/2 varyant/.test(squash(await dialog.getByRole("alert").first().textContent())) && await dialog.getByRole("button", {name: "Başlığı güncelle"}).count() === 0,
      tag + "#120 demo çok varyant engeli");
    await dialog.getByRole("button", {name: "Kapat"}).click();
    // 18 mm 5'li maket bıçağı (#123'te açılan kart): örnek mağazadaki tek varyantlı ürünün başlığı standart adla güncellenir.
    await sp.getByRole("textbox", {name: "Kategori ara"}).fill("maket");
    await sp.locator(".structure-tree").getByRole("button", {name: /010501/}).click();
    await sp.getByRole("heading", {name: /Maket Bıçağı ve Yedek Uç/}).first().waitFor();
    dialog = await openListing("0105-0001-18-PAK5");
    const preview = dialog.getByRole("region", {name: "Önizleme"});
    await preview.waitFor();
    const text = squash(await preview.textContent());
    log(/Örnek Shopify/.test(text) && /gid:\/\/shopify\/Product\/9120001/.test(text) && /Maket bıçağı 18mm 5 li/.test(text)
      && text.includes("Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)") && /Shopify'a istek gönderilmez/.test(squash(await dialog.textContent())),
      tag + "#120 demo önizleme: mağaza, ürün kimliği, eski/yeni başlık " + text.slice(0, 200));
    await dialog.getByRole("button", {name: "Başlığı güncelle"}).click();
    const done = dialog.locator("dl[aria-label='Shopify sonucu']");
    await done.waitFor();
    log(squash(await done.textContent()).includes("Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)"), tag + "#120 demo onay sonrası standart başlık");
    await page.screenshot({path: path.join(shotDir, label + "-shopify-baslik.png"), fullPage: true});
    await dialog.getByRole("button", {name: "Kapat"}).first().click();
    const listingRequests = requests.slice(beforeListing).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname) && !r.url.startsWith("blob:") && !r.url.startsWith("data:"));
    log(listingRequests.length === 0, tag + "#120 demo ağ isteği yok " + JSON.stringify(listingRequests.slice(0, 3)));
    log(await overflow() <= 0 && errors.length === 0, tag + "#120 demo taşma ve hata yok " + await overflow() + " " + JSON.stringify(errors.slice(0, 3)));
  }

  // #132 Bugün yapılacaklar (demo): mağaza seçimi, bekleyen fatura/takip işi doğru siparişi ve paketi açar; ağ isteği yok.
  {
    await open("ozet");
    const before132 = requests.length;
    const todo = page.locator(".cockpit-todo");
    const select = todo.locator(".today-store select");
    await select.waitFor();
    const options = await select.locator("option").allInnerTexts();
    const ty = await select.locator("option").filter({hasText: "Trendyol"}).first().getAttribute("value");
    await select.selectOption(ty);
    const health = todo.getByRole("list", {name: "Mağaza durumu"});
    const healthRows = await health.locator("li").allInnerTexts();
    log(options[0] === "Tüm mağazalar" && options.some(o => /^Trendyol · /.test(o)) && options.some(o => /^Shopify · /.test(o)) && healthRows.length === 1
      && /Son başarılı aktarım/.test(healthRows[0]), tag + "#132 demo mağaza seçimi ve mağaza durumu " + JSON.stringify({options, health: healthRows.map(squash)}));
    const item = label => todo.locator(".cockpit-item").filter({hasText: label});
    const detail = page.locator(".order-detail-dialog");
    const openWork = async (label, dialogName) => {
      await item(label).first().click();
      const list = page.getByRole("dialog", {name: dialogName});
      if (await list.isVisible().catch(() => false) || await list.waitFor({timeout: 1500}).then(() => true, () => false)) await list.locator(".today-work-row").first().click();
    };
    if (await item("Takip eksiği").count()) {
      await openWork("Takip eksiği", "Takip eksiği");
      await detail.locator("li[data-package][data-focus-target]").waitFor({timeout: 10_000});
      log(await detail.locator("li[data-package][data-focus-target]").count() === 1, tag + "#132 demo takip işi ilgili paketi açar");
      await detail.getByRole("button", {name: "Kapat"}).first().click();
      await open("ozet");
      await select.selectOption(ty);
    }
    await openWork("Fatura eksiği", "Fatura eksiği");
    await detail.locator('[data-fulfillment="invoice"][data-focus-target]').waitFor({timeout: 10_000});
    const storeChip = squash(await page.getByRole("group", {name: "Mağaza", exact: true}).locator("[aria-pressed=true]").textContent().catch(() => ""));
    log(/Trendyol/.test(storeChip), tag + "#132 demo fatura işi Siparişler'i seçili mağazayla ve Fatura alanını açar " + storeChip);
    await page.screenshot({path: path.join(shotDir, label + "-bugun-fatura.png"), fullPage: true});
    await detail.getByRole("button", {name: "Kapat"}).first().click();
    const req132 = requests.slice(before132).filter(r => !/\.(js|css|svg|png|ico|woff2?)$|\/$|\/index\.html$/.test(new URL(r.url).pathname) && !r.url.startsWith("blob:") && !r.url.startsWith("data:"));
    log(req132.length === 0 && await overflow() <= 0 && errors.length === 0, tag + "#132 demo ağ isteği, taşma ve hata yok " + JSON.stringify({req: req132.slice(0, 2), errors: errors.slice(0, 2)}));
  }

  // #134 Bugün yapılacaklar mağaza seçicisi (demo, canlıyla aynı CSS): tek çerçeve, ok hizası, Yenile ≥ 44 × 44,
  // yatay taşma yok ve mobilde alt menü son öğeyi örtmüyor. Mobil koşuda 390 px de ölçülür.
  {
    const widths = mobile ? [360, 390] : [1280];
    for (const w of widths) {
      if (mobile) await page.setViewportSize({width: w, height: 780});
      await open("ozet");
      const todo = page.locator(".cockpit-todo");
      const select = todo.locator(".today-store select");
      await select.waitFor();
      await select.selectOption(await select.locator("option").first().getAttribute("value"));
      const m = await todo.evaluate(card => {
        const wrap = card.querySelector(".today-store .select"), sel = wrap.querySelector("select"), arrow = wrap.querySelector(":scope > svg");
        const ws = getComputedStyle(wrap), ss = getComputedStyle(sel), sr = sel.getBoundingClientRect(), ar = arrow.getBoundingClientRect();
        const refresh = [...card.querySelectorAll(".today-refresh")].map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
        return {wrapBorder: ws.borderTopWidth, wrapPad: ws.paddingLeft, selBorder: ss.borderTopWidth + " " + ss.borderTopStyle,
          arrowIn: ar.right <= sr.right && ar.left >= sr.right - parseFloat(ss.paddingRight), arrowMid: Math.abs((ar.top + ar.bottom) / 2 - (sr.top + sr.bottom) / 2) <= 1, refresh};
      });
      log(m.wrapBorder === "0px" && m.wrapPad === "0px" && m.selBorder === "1px solid" && m.arrowIn && m.arrowMid
        && m.refresh.every(([rw, rh]) => rw >= 44 && rh >= 44), tag + "#134 demo " + w + " tek çerçeve, ok hizası, Yenile ≥ 44 " + JSON.stringify(m));
      await select.focus();
      const ring = await select.evaluate(sel => {
        const a = getComputedStyle(sel), sr = sel.getBoundingClientRect(), off = parseFloat(a.outlineOffset) + parseFloat(a.outlineWidth);
        const box = {l: sr.left - off, r: sr.right + off, t: sr.top - off, b: sr.bottom + off};
        const within = r => box.l >= r.left && box.r <= r.right && box.t >= r.top && box.b <= r.bottom;
        const clipped = [];
        for (let el = sel.parentElement; el && el !== document.documentElement; el = el.parentElement) {
          const cs = getComputedStyle(el);
          if ((cs.overflowX !== "visible" || cs.overflowY !== "visible" || cs.clipPath !== "none") && !within(el.getBoundingClientRect())) clipped.push(el.className);
        }
        return {sel: a.outlineStyle + " " + a.outlineWidth, offset: a.outlineOffset, wrap: getComputedStyle(sel.parentElement).outlineStyle,
          card: within(sel.closest(".cockpit-area").getBoundingClientRect()), viewport: box.l >= 0 && box.r <= innerWidth, clipped};
      });
      log(ring.sel === "solid 3px" && ring.offset === "3px" && ring.wrap === "none" && ring.card && ring.viewport && ring.clipped.length === 0,
        tag + "#134 demo " + w + " odak halkası yalnız seçicide: 3 px kalınlık, 3 px boşluk, kırpılmadan " + JSON.stringify(ring));
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const cover = await page.evaluate(() => {
        const nav = document.querySelector(".phone-nav");
        if (!nav || getComputedStyle(nav).display === "none") return {ok: true};
        const leaves = [...document.querySelectorAll("main *")].filter(e => e.children.length === 0 && e.getBoundingClientRect().height > 0);
        const last = Math.max(...leaves.map(e => e.getBoundingClientRect().bottom)), top = nav.getBoundingClientRect().top;
        return {ok: last <= top, last: Math.round(last), top: Math.round(top)};
      });
      log(await overflow() <= 0 && cover.ok, tag + "#134 demo " + w + " yatay taşma yok, alt menü son öğeyi örtmüyor " + JSON.stringify(cover));
      await page.screenshot({path: path.join(shotDir, label + "-magaza-secici-" + w + ".png")});
    }
    if (mobile) await page.setViewportSize({width: 360, height: 780});
  }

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
