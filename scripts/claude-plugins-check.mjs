// Claude Code eklenti doğrulaması (#96 inceleme 7580734582): `claude plugin list --json` çıktısında her eklentinin aynı
// kayıtta proje kapsamında, bu proje için ve etkin olduğu denetlenir. Ad listede geçse de kullanıcı kapsamında veya devre
// dışıysa başarı verilmez.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const plugins = ["pr-review-toolkit", "typescript-lsp", "frontend-design", "security-guidance", "cloudflare"]
  .map(name => name + "@anthropic-plugin-directory");

/** Sorun listesi; boşsa beşi de proje kapsamında etkin. `list`: JSON dizisi, `project`: depo kökünün mutlak yolu. */
export function pluginProblems(list, project) {
  if (!Array.isArray(list)) return ["Eklenti listesi okunamadı (JSON dizisi bekleniyordu)."];
  return plugins.flatMap(id => {
    const records = list.filter(p => p && p.id === id);
    if (!records.length) return [id + ": kurulu değil"];
    if (records.some(p => p.scope === "project" && p.enabled === true && (p.projectPath === undefined || p.projectPath === project))) return [];
    const seen = records.map(p => (p.scope ?? "?") + " kapsamı, " + (p.enabled === true ? "etkin" : "devre dışı")
      + (p.projectPath && p.projectPath !== project ? ", başka proje" : "")).join("; ");
    return [id + ": proje kapsamında etkin değil (" + seen + ")"];
  });
}

// Doğrudan çalıştırma: yol boşluk, Türkçe karakter veya sembolik bağ içerse de tanınır (ham `file://` karşılaştırması
// böyle yollarda denetimi atlayıp 0 ile çıkıyordu).
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let list;
  try { list = JSON.parse(await new Response(process.stdin).text()); } catch { list = null; }
  const problems = pluginProblems(list, process.argv[2]);
  if (problems.length) { for (const p of problems) console.error(p); process.exit(1); }
  console.log("Beş eklenti proje kapsamında kurulu ve etkin.");
}
