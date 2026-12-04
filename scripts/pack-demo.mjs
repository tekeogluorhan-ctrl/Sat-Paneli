// Statik demo arşivini üretir (#35, #40). İki kip:
//   Aynı commit:    npm run pack:demo [-- --project-id <id>] [--out-dir <klasör>] [--allow-dirty]
//     Sites'a gönderilen kaynak commit, bu deponun (GitHub) HEAD'idir. dist-demo/ + Sites manifesti + demo manifesti → TAR.
//   Ayrı Sites kaynağı: npm run pack:demo -- --source-dir <demo Sites kaynak deposu> [--reviewed <GitHub SHA>] [--out-dir <klasör>]
//     Sites kaynak dalı ayrı bir commit taşır (önce npm run prepare:demo-source). Arşiv, Sites HEAD commit'inin Git
//     ağacındaki blob'lardan (çalışma dizininden değil) üretilir ve kaynak commit olarak bu SHA'yı taşır. Sites ağacı,
//     incelenen derlemeyle (bu deponun dist-demo/'su) ve üretilen Sites manifestiyle bayt bayt aynı olmalıdır.
// Çıktı, Sites'a olduğu gibi yüklenecek son TAR arşividir; kapı bu dosyayı denetler, sonradan biçimi değiştirilmez.
// Yanına arşivdeki `.openai/hosting.json` ile bayt bayt aynı `<ad>.hosting.json` yazılır.
// Proje kimliği verilmezse demo/site.json okunur; üretim kimliği her zaman bu deponun .openai/hosting.json dosyasından
// okunur (Sites ağacındaki manifest demo kimliğini taşır). Yayın kapısı: node scripts/publish-guard.mjs demo …
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { commitPattern, demoEntries, hostingName, isSourceEntry, projectIdPattern, sha256, sourceTreeProblems, writeTar } from "./demo-package.mjs";
import { gitState, readCommitTree, readTree } from "./demo-source.mjs";

const root = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const die = (message) => { console.error("PAKETLENMEDİ: " + message); process.exit(1); };

const projectId = option("--project-id") ?? JSON.parse(readFileSync(path.join(root, "demo/site.json"), "utf8")).projectId;
if (!projectId) die("demo proje kimliği yok. demo/site.json onaylı kimlikle doldurulmalı (yerel deneme için --project-id).");
if (!projectIdPattern.test(projectId)) die("proje kimliği appgprj_ + 32 onaltılık hane biçiminde olmalı.");
const production = JSON.parse(readFileSync(path.join(root, ".openai/hosting.json"), "utf8")).project_id;
if (projectId === production) die("üretim proje kimliğiyle demo arşivi üretilemez.");

const github = gitState(root);
let dist;
try { dist = readTree(path.join(root, "dist-demo")); } catch { die("dist-demo/ yok; önce npm run build:demo."); }
if (!dist.length) die("dist-demo/ boş; önce npm run build:demo.");

const sourceArg = option("--source-dir");
let commit, reviewed = github.head, dirty = "", sourceDir = null, files, sourceHosting = null;
if (sourceArg) {
  // Ayrı Sites kaynağı: iki depo da temiz; arşiv Sites ağacının commit'lenmiş dosyalarından ve Sites SHA'sıyla.
  sourceDir = path.resolve(sourceArg);
  const source = gitState(sourceDir);
  if (!source || source.top !== sourceDir) die(sourceDir + " demo Sites kaynak deposunun kökü değil.");
  if (source.top === root) die("--source-dir bu GitHub deposu olamaz.");
  if (github.dirty) die("GitHub çalışma ağacında commit edilmemiş değişiklik var; incelenen derleme doğrulanamaz.");
  const want = option("--reviewed");
  if (want !== undefined && !commitPattern.test(want)) die("--reviewed 40 haneli SHA olmalı.");
  if (want !== undefined && want !== github.head) die("GitHub HEAD (" + github.head + ") incelenen commit (" + want + ") değil.");
  if (source.dirty) die("Sites kaynak ağacında commit edilmemiş değişiklik var; önce commit edip Sites kaynak dalına gönderin.");
  // Çalışma dizini değil, Sites HEAD commit'inin ağacı: commit'te olmayan (ör. yok sayılan) dist/ arşive giremez.
  const {files: tree, problems: kinds} = readCommitTree(sourceDir, source.head);
  const problems = [...kinds, ...sourceTreeProblems({files: tree, dist, projectId})];
  if (problems.length) die("Sites HEAD commit'i (" + source.head + ") incelenen derlemeyle aynı değil (npm run prepare:demo-source; dosyalar commit'e eklendi mi, .gitignore dışlıyor mu?):\n  - " + problems.join("\n  - "));
  commit = source.head;
  sourceHosting = tree.find(f => f.name === hostingName).data;
  files = tree.filter(f => isSourceEntry(f.name) && f.name.startsWith("dist/")).map(f => ({name: f.name.slice(5), data: f.data}));
} else {
  dirty = github.dirty.split("\n").filter(l => l && !l.startsWith("??")).join("\n");
  if (dirty && !args.includes("--allow-dirty")) die("çalışma ağacında commit edilmemiş değişiklik var; arşiv kaynak commit'iyle eşleşmez.");
  // Kirli ağaçtan üretilen arşiv kaynak commit'i olarak işaretli bir değer taşır; yayın kapısı bunu hiçbir commit'le eşleştirmez.
  commit = dirty ? github.head + "-kirli" : github.head;
  files = dist;
}

const entries = demoEntries({dist: files, projectId, commit});
const archive = writeTar(entries);
const hosting = entries.find(e => e.name === hostingName).data;
if (sourceHosting && !hosting.equals(sourceHosting)) die("arşivdeki Sites manifesti Sites commit'indekiyle aynı değil.");
const outDir = path.resolve(root, option("--out-dir") ?? "demo-paketi");
mkdirSync(outDir, {recursive: true});
const file = path.join(outDir, `ticaret-paneli-demo-${commit.slice(0, 12)}${dirty ? "-kirli" : ""}.tar`);
writeFileSync(file, archive);
const hostingFile = file.replace(/\.tar$/, ".hosting.json");
writeFileSync(hostingFile, hosting);
console.log(JSON.stringify({archive: path.relative(root, file), format: "tar (ustar, sıkıştırmasız)", sha256: sha256(archive), projectId,
  sourceCommit: commit, reviewedCommit: reviewed, ...(sourceDir ? {sourceDir} : {}),
  hosting: path.relative(root, hostingFile), hostingSha256: sha256(hosting), static: JSON.parse(hosting.toString("utf8")).static, dirty: !!dirty,
  files: files.length + 2}, null, 2));
if (dirty) console.error("UYARI: --allow-dirty ile üretildi; yayın kapısı bu arşivi kabul etmemelidir.");
