// Yayın kapısı (#35). Sites'a yüklemeden ve yayımlamadan önce çalıştırılır; "GEÇTİ" yazmazsa yayın yapılmaz.
//   Demo:    node scripts/publish-guard.mjs demo --archive <tar> --target <proje> --commit <kaynak sha> --sha256 <özet> [--reviewed <incelenen sha>]
//            [--source-dir <demo Sites kaynak deposu>]  (ayrı Sites kaynağında: HEAD = --commit, ağaç temiz; arşiv, --commit
//            commit'inin Git ağacındaki blob'larla bayt bayt aynı — çalışma dizini karşılaştırılmaz)
//   Üretim:  node scripts/publish-guard.mjs production --target <proje> [--dir dist]
// Onaylı demo kimliği demo/site.json'dan, üretim kimliği depodaki .openai/hosting.json'dan okunur. Ağ kullanılmaz.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { archiveSourceProblems, checkDemoArchive, checkProductionPackage, commitPattern, readTar } from "./demo-package.mjs";
import { gitState, readCommitTree } from "./demo-source.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const [mode, ...args] = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const readJson = (p) => JSON.parse(readFileSync(path.join(root, p), "utf8"));
const productionId = readJson(".openai/hosting.json").project_id;
const approvedDemoId = readJson("demo/site.json").projectId || "";

function finish(ok, errors, lines) {
  for (const line of lines) console.log(line);
  if (ok) { console.log("GEÇTİ"); return; }
  for (const e of errors) console.log("- " + e);
  console.log("YAYINLAMA: kapı geçmedi.");
  process.exit(1);
}

if (mode === "demo") {
  const archivePath = option("--archive"), target = option("--target"), commit = option("--commit"), reviewed = option("--reviewed");
  let archive = Buffer.alloc(0);
  const pre = [];
  if (!archivePath) pre.push("--archive eksik");
  else try { archive = readFileSync(path.resolve(archivePath)); } catch { pre.push("Arşiv okunamadı: " + archivePath); }
  const result = checkDemoArchive(archive, {target, commit, expectedSha256: option("--sha256"), approvedDemoId, productionId});
  const errors = [...pre, ...result.errors];
  if (reviewed !== undefined && !commitPattern.test(reviewed)) errors.push("--reviewed 40 haneli SHA olmalı");
  // Ayrı Sites kaynağı: kaynak commit Sites HEAD'i, ağaç temiz, arşivdeki dosyalar (Sites manifesti dahil) kaynakla aynı.
  const sourceArg = option("--source-dir");
  if (reviewed && commitPattern.test(reviewed) && reviewed !== commit && !sourceArg)
    errors.push("Kaynak commit incelenen commit'ten farklı: Sites kaynak ağacı --source-dir ile arşivle karşılaştırılmalı");
  let sourceLine = "Sites kaynak ağacı: verilmedi (kaynak commit = incelenen GitHub commit'i olmalı)";
  if (sourceArg) {
    const sourceDir = path.resolve(sourceArg), source = gitState(sourceDir);
    if (!source || source.top !== sourceDir) errors.push("--source-dir demo Sites kaynak deposunun kökü değil");
    else {
      if (source.head !== commit) errors.push("Sites kaynak HEAD'i (" + source.head + ") --commit ile aynı değil");
      if (source.dirty) errors.push("Sites kaynak ağacında commit edilmemiş değişiklik var");
      let archiveFiles = [];
      try { archiveFiles = readTar(archive).files; } catch { /* biçim hatası yukarıda raporlandı */ }
      let problems;
      if (!archiveFiles.length) problems = ["Arşiv okunamadığı için Sites kaynağıyla karşılaştırılamadı"];
      else if (!commitPattern.test(commit ?? "")) problems = ["--commit geçersiz olduğu için Sites commit'i okunamadı"];
      else {
        let tree;
        try { tree = readCommitTree(sourceDir, commit); } catch { tree = {files: [], problems: ["Sites deposunda --commit commit'i bulunamadı: " + commit]}; }
        problems = [...tree.problems, ...archiveSourceProblems({archiveFiles, sourceFiles: tree.files})];
      }
      errors.push(...problems);
      sourceLine = "Sites kaynak ağacı: HEAD " + source.head + (problems.length ? " · arşivle FARKLI" : " · commit ağacındaki Sites manifesti ve dist/ blob'ları arşivle bayt bayt aynı");
    }
  }
  const s = result.summary;
  finish(errors.length === 0, errors, [
    "Paket: demo · " + (s.kind ?? "—"), "Hedef proje: " + (target ?? "—"), "Arşivdeki proje: " + (s.projectId ?? "—"),
    "Kaynak commit (Sites'a gönderilen): " + (s.sourceCommit ?? "—"),
    "Bulunmayan yollar (static.not_found_handling): " + (s.notFoundHandling ?? "—") + " · Sites manifesti SHA-256: " + (s.hostingSha256 ?? "—"),
    "İncelenen commit (GitHub): " + (reviewed ?? "verilmedi") + (reviewed && reviewed !== commit ? " (kaynak commit'ten farklı; ikisi ayrı kaydedildi)" : ""),
    sourceLine,
    "Arşiv: " + (archivePath ?? "—") + " · biçim: " + (s.format ?? "okunamadı"), "Arşiv SHA-256: " + s.sha256, "Dosya sayısı: " + s.files,
  ]);
} else if (mode === "production") {
  const dir = path.resolve(root, option("--dir") ?? "dist"), target = option("--target");
  const walk = (d) => readdirSync(d).flatMap(n => { const p = path.join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  let files = [];
  try { files = walk(dir).map(p => path.relative(dir, p).split(path.sep).join("/")); } catch { /* boş çıktı aşağıda raporlanır */ }
  const result = checkProductionPackage({target, productionId, approvedDemoId, files});
  finish(result.ok, result.errors, ["Paket: üretim · " + path.relative(root, dir), "Hedef proje: " + (target ?? "—"), "Depodaki üretim projesi: " + productionId]);
} else {
  console.log("Kullanım: node scripts/publish-guard.mjs demo|production …");
  process.exit(2);
}
