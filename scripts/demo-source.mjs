// Ayrı demo Sites kaynak ağacı için dosya ve git yardımcıları (#40). Ağ kullanmaz.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** dir altındaki bütün dosyalar (.git hariç), göreli ve "/" ayraçlı: [{name, data}]. */
export function readTree(dir) {
  const walk = (d) => readdirSync(d).flatMap(n => {
    if (d === dir && n === ".git") return [];
    const p = path.join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  return walk(dir).map(p => ({name: path.relative(dir, p).split(path.sep).join("/"), data: readFileSync(p)})).sort((a, b) => a.name < b.name ? -1 : 1);
}

/** Git deposunun HEAD'i ve izlenmeyenler dahil temizliği. Depo değilse null. */
export function gitState(dir) {
  if (!existsSync(dir)) return null;
  try {
    const git = (...a) => execFileSync("git", ["-C", dir, ...a], {encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]}).trim();
    const top = git("rev-parse", "--show-toplevel");
    return {top: path.resolve(top), head: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain", "--untracked-files=all")};
  } catch { return null; }
}

/**
 * Bir commit'in Git ağacındaki dosyalar: [{name, data}] blob baytlarıyla (çalışma dizini okunmaz). Yalnızca normal dosya
 * blob'ları (mod 100644) kabul edilir; çalıştırılabilir dosya, sembolik bağ, alt modül veya başka tür `problems` içinde
 * döner ve dosya listesine alınmaz.
 */
export function readCommitTree(dir, commit) {
  const git = (args, encoding = "utf8") => execFileSync("git", ["-C", dir, ...args], {encoding, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024});
  const files = [], problems = [];
  const listing = git(["ls-tree", "-r", "-z", "--full-tree", commit]);
  for (const line of listing.split("\0").filter(Boolean)) {
    const tab = line.indexOf("\t");
    const [mode, type, oid] = line.slice(0, tab).split(" "), name = line.slice(tab + 1);
    if (type !== "blob" || mode !== "100644") { problems.push(`Sites commit'inde desteklenmeyen Git dosya türü: ${name} (${type} ${mode})`); continue; }
    files.push({name, data: git(["cat-file", "blob", oid], "buffer")});
  }
  return {files: files.sort((a, b) => a.name < b.name ? -1 : 1), problems};
}
