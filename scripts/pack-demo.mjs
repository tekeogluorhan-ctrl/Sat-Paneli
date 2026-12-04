// Statik demo arşivini üretir (#35): npm run pack:demo [-- --project-id <id>] [--out-dir <klasör>] [--allow-dirty]
// dist-demo/ (npm run build:demo çıktısı) + demo Sites manifesti + demo manifesti → demo-paketi/<ad>.tar
// Çıktı, Sites'a olduğu gibi yüklenecek son TAR arşividir; kapı bu dosyayı denetler, sonradan biçimi değiştirilmez.
// Yanına arşivdeki `.openai/hosting.json` ile bayt bayt aynı `<ad>.hosting.json` yazılır (demo Sites kaynak hazırlığı için).
// Proje kimliği verilmezse demo/site.json okunur; kimlik yoksa arşiv üretilmez. Çalışma ağacı temiz olmalıdır, çünkü
// manifest kaynak commit'i taşır. Yayın kapısı: node scripts/publish-guard.mjs demo …
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { demoEntries, hostingName, projectIdPattern, sha256, writeTar } from "./demo-package.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const die = (message) => { console.error("PAKETLENMEDİ: " + message); process.exit(1); };

const projectId = option("--project-id") ?? JSON.parse(readFileSync(path.join(root, "demo/site.json"), "utf8")).projectId;
if (!projectId) die("demo proje kimliği yok. demo/site.json onaylı kimlikle doldurulmalı (yerel deneme için --project-id).");
if (!projectIdPattern.test(projectId)) die("proje kimliği appgprj_ + 32 onaltılık hane biçiminde olmalı.");
const production = JSON.parse(readFileSync(path.join(root, ".openai/hosting.json"), "utf8")).project_id;
if (projectId === production) die("üretim proje kimliğiyle demo arşivi üretilemez.");

const git = (...a) => execFileSync("git", a, {cwd: root, encoding: "utf8"}).trim();
const commit = git("rev-parse", "HEAD");
const dirty = git("status", "--porcelain", "--untracked-files=no");
if (dirty && !args.includes("--allow-dirty")) die("çalışma ağacında commit edilmemiş değişiklik var; arşiv kaynak commit'iyle eşleşmez.");

const distDir = path.join(root, "dist-demo");
const walk = (dir) => readdirSync(dir).flatMap(n => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
let files;
try { files = walk(distDir); } catch { die("dist-demo/ yok; önce npm run build:demo."); }
const dist = files.map(p => ({name: path.relative(distDir, p).split(path.sep).join("/"), data: readFileSync(p)}));
// Kirli ağaçtan üretilen arşiv kaynak commit'i olarak işaretli bir değer taşır; yayın kapısı bunu hiçbir commit'le eşleştirmez.
const entries = demoEntries({dist, projectId, commit: dirty ? commit + "-kirli" : commit});
const archive = writeTar(entries);
// Demo Sites kaynak hazırlığı için Sites manifesti: arşivdekiyle bayt bayt aynı kopya (elle yazılmaz).
const hosting = entries.find(e => e.name === hostingName).data;
const outDir = path.resolve(root, option("--out-dir") ?? "demo-paketi");
mkdirSync(outDir, {recursive: true});
const file = path.join(outDir, `ticaret-paneli-demo-${commit.slice(0, 12)}${dirty ? "-kirli" : ""}.tar`);
writeFileSync(file, archive);
const hostingFile = file.replace(/\.tar$/, ".hosting.json");
writeFileSync(hostingFile, hosting);
console.log(JSON.stringify({archive: path.relative(root, file), format: "tar (ustar, sıkıştırmasız)", sha256: sha256(archive), projectId, sourceCommit: dirty ? commit + "-kirli" : commit,
  hosting: path.relative(root, hostingFile), hostingSha256: sha256(hosting), static: JSON.parse(hosting.toString("utf8")).static, dirty: !!dirty, files: dist.length + 2}, null, 2));
if (dirty) console.error("UYARI: --allow-dirty ile üretildi; yayın kapısı bu arşivi kabul etmemelidir.");
