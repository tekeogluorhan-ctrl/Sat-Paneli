// Demo Sites kaynak ağacını incelenen GitHub derlemesinden hazırlar (#40):
//   npm run prepare:demo-source -- --source-dir <demo Sites kaynak deposu>
// Bu depo (GitHub) temiz olmalı; HEAD incelenen commit'tir. dist-demo/ (npm run build:demo) Sites ağacına `dist/` olarak
// bayt bayt kopyalanır, `.openai/hosting.json` scripts/demo-package.mjs içindeki tek tanımdan (demo kimliği +
// not_found_handling "none") yazılır. Sites ağacında `.git`, `.openai/hosting.json` ve `dist/` dışında dosya varsa hiçbir
// şey yazılmaz. Commit ve push operatöre bırakılır; ardından: npm run pack:demo -- --source-dir <aynı klasör>.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hostingJson, hostingName, isSourceEntry, projectIdPattern, sha256 } from "./demo-package.mjs";
import { gitState, readTree } from "./demo-source.mjs";

const root = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const die = (message) => { console.error("HAZIRLANMADI: " + message); process.exit(1); };

const sourceArg = option("--source-dir");
if (!sourceArg) die("--source-dir <demo Sites kaynak deposu> gerekli.");
const sourceDir = path.resolve(sourceArg);
const source = gitState(sourceDir);
if (!source) die(sourceDir + " bir git deposu değil (demo Sites kaynak dalının çalışma kopyası olmalı).");
if (source.top !== sourceDir) die("--source-dir deponun kökü olmalı: " + source.top);
if (source.top === root) die("--source-dir bu GitHub deposu olamaz; demo Sites kaynak deposunu verin.");
const github = gitState(root);
if (github.dirty) die("GitHub çalışma ağacında commit edilmemiş değişiklik var; incelenen commit'ten hazırlanmalı.");

const projectId = JSON.parse(readFileSync(path.join(root, "demo/site.json"), "utf8")).projectId;
const production = JSON.parse(readFileSync(path.join(root, ".openai/hosting.json"), "utf8")).project_id;
if (!projectIdPattern.test(projectId ?? "")) die("demo/site.json onaylı demo kimliği yok veya geçersiz.");
if (projectId === production) die("demo/site.json üretim kimliğini gösteriyor.");

let dist;
try { dist = readTree(path.join(root, "dist-demo")); } catch { die("dist-demo/ yok; önce npm run build:demo."); }
if (!dist.length) die("dist-demo/ boş.");
const foreign = readTree(sourceDir).filter(f => !isSourceEntry(f.name) && !f.name.startsWith("dist/"));
if (foreign.length) die("Sites ağacında yayımlanmayacak dosya var; Sites kaynak dalından kaldırın: " + foreign.map(f => f.name).join(", "));

rmSync(path.join(sourceDir, "dist"), {recursive: true, force: true});
for (const f of dist) { const p = path.join(sourceDir, "dist", f.name); mkdirSync(path.dirname(p), {recursive: true}); writeFileSync(p, f.data); }
const hosting = Buffer.from(hostingJson(projectId));
mkdirSync(path.join(sourceDir, ".openai"), {recursive: true});
writeFileSync(path.join(sourceDir, hostingName), hosting);
// Git'in yok saydığı dosya commit'e girmez; arşiv yalnızca commit ağacından üretildiği için burada durdurulur.
const ignored = spawnSync("git", ["-C", sourceDir, "ls-files", "--others", "--ignored", "--exclude-standard", "--", "dist", ".openai"], {encoding: "utf8"}).stdout.trim();
if (ignored) die("Sites deposu yayımlanacak dosyaları yok sayıyor (.gitignore / info/exclude); bunlar commit'e girmeli: " + ignored.split("\n").slice(0, 5).join(", "));

console.log(JSON.stringify({sourceDir, reviewedCommit: github.head, sitesHeadBefore: source.head, projectId, hostingSha256: sha256(hosting),
  files: [hostingName, ...dist.map(f => "dist/" + f.name)].length, changed: !!gitState(sourceDir).dirty}, null, 2));
console.log("Sonraki adım: Sites kaynak deposunda değişiklikleri commit edip Sites kaynak dalına gönderin; ardından bu depoda\n  npm run pack:demo -- --source-dir " + sourceArg + " --reviewed " + github.head);
