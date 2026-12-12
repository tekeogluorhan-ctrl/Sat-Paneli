// Statik demo paketi (#35): Sites'a yüklenecek arşivin üretimi ve yayın öncesi denetimi.
// Bağımlılıksızdır (yalnızca Node yerleşikleri) ve ağ kullanmaz. Arşiv, Sites'ın kabul ettiği sıkıştırmasız TAR'dır (ustar)
// ve belirlenimcidir: dosya sırası, zaman damgası, sahip ve izinler sabit olduğundan aynı girdiler aynı SHA-256 özetini verir.
import { createHash } from "node:crypto";

export const demoKind = "sat-paneli-static-demo";
export const manifestName = "demo-manifest.json";
export const hostingName = ".openai/hosting.json";
export const projectIdPattern = /^appgprj_[0-9a-f]{32}$/;
export const commitPattern = /^[0-9a-f]{40}$/;
export const sha256Pattern = /^[0-9a-f]{64}$/;

/** Arşivde bulunabilecek dosyalar: Sites manifesti, demo manifesti, dist/index.html ve dist/assets altındaki statik varlıklar. */
const assetPattern = /^dist\/assets\/[A-Za-z0-9._-]+\.(js|css|woff2?|svg|png|webp|ico)$/;
export const requiredFiles = [hostingName, manifestName, "dist/index.html"];
export const isAllowedEntry = (name) => name === hostingName || name === manifestName || name === "dist/index.html" || assetPattern.test(name);
const textPattern = /\.(html|js|css|svg|json)$/;

/** Demo paketinde geçmemesi gereken ifadeler: üretim uçları, giriş yolu, kimlik başlıkları, sunucu modülleri, sır adları, üretim adresi. */
export const forbiddenText = [
  "/api/", "/mcp", "signin-with-chatgpt", "signout-with-chatgpt", "oai-authenticated", "cloudflare:", "env.DB", "env.BUCKET",
  "SERPAPI", "CHANNEL_VAULT", "PANEL_OWNER", "chatgpt.site", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon",
];
/**
 * Pakette kalabilecek tek mutlak adresler: istek yapılmayan XML ad alanları ve React hata iletisi öneki. Office Open XML
 * ad alanları (#100) tarayıcıda üretilen .xlsx stok şablonunun içindeki tanımlardır; bu adreslere istek gönderilmez.
 */
export const allowedUrls = new Set([
  "http://www.w3.org/1998/Math/MathML", "http://www.w3.org/1999/xlink", "http://www.w3.org/2000/svg",
  "http://www.w3.org/XML/1998/namespace", "https://react.dev/errors/",
  "http://schemas.openxmlformats.org/package/2006/content-types", "http://schemas.openxmlformats.org/package/2006/relationships",
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships", "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
]);

export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

// ── TAR (POSIX ustar, sıkıştırmasız) ────────────────────────────────────────────────────────────────────────
// Sites'a doğrudan yüklenen biçim budur; kapı da aynı baytları denetler. Girdiler ada göre sıralı, mtime 0, uid/gid 0,
// dosyalar 0644, klasörler 0755; arşiv 10240 baytlık kayıt sınırına sıfırla tamamlanır.
const block = 512, record = 10240;
const maxEntries = 200, maxTotal = 20 * 1024 * 1024;
/** Arşivde bulunabilecek klasör girdileri (dosyaların üst klasörleri). */
export const allowedDirs = new Set([".openai/", "dist/", "dist/assets/"]);

const octal = (value, width) => value.toString(8).padStart(width - 1, "0") + "\0";
function tarHeader(name, size, dir) {
  const nameBuf = Buffer.from(name, "utf8");
  if (nameBuf.length > 100) throw new Error(name + ": ad 100 baytı aşıyor");
  const h = Buffer.alloc(block);
  nameBuf.copy(h, 0);
  h.write(octal(dir ? 0o755 : 0o644, 8), 100, "latin1");
  h.write(octal(0, 8), 108, "latin1"); h.write(octal(0, 8), 116, "latin1");
  h.write(octal(size, 12), 124, "latin1"); h.write(octal(0, 12), 136, "latin1");
  h.fill(0x20, 148, 156);
  h.write(dir ? "5" : "0", 156, "latin1");
  h.write("ustar\0", 257, "latin1"); h.write("00", 263, "latin1");
  h.write("root", 265, "latin1"); h.write("root", 297, "latin1");
  let sum = 0; for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
  return h;
}

/** entries: [{name, data: Buffer}] → belirlenimci tar; dosyaların üst klasörleri klasör girdisi olarak eklenir. */
export function writeTar(entries) {
  const dirs = new Set();
  for (const {name} of entries) { const parts = name.split("/"); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/") + "/"); }
  const all = [...[...dirs].map(name => ({name, data: null})), ...entries].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const parts = [];
  for (const {name, data} of all) {
    parts.push(tarHeader(name, data ? data.length : 0, !data));
    if (data) { parts.push(data); const pad = (block - (data.length % block)) % block; if (pad) parts.push(Buffer.alloc(pad)); }
  }
  parts.push(Buffer.alloc(2 * block));
  const size = parts.reduce((n, b) => n + b.length, 0);
  if (size % record) parts.push(Buffer.alloc(record - (size % record)));
  return Buffer.concat(parts);
}

const cstr = (buf, from, len) => { const s = buf.subarray(from, from + len); const z = s.indexOf(0); return (z < 0 ? s : s.subarray(0, z)).toString("utf8"); };
function readOctal(buf, from, len, label) {
  const text = cstr(buf, from, len).trim();
  if (!/^[0-7]+$/.test(text)) throw new Error(label + " geçersiz");
  return parseInt(text, 8);
}

/**
 * ustar okur ve {files: [{name, data}], dirs: [ad/]} döndürür. Bağlantı, aygıt, pax/GNU uzantısı, güvensiz veya yinelenen ad,
 * bozuk sağlama toplamı, eksik arşiv sonu ve sondaki sıfır olmayan veri hata fırlatır.
 */
export function readTar(buf) {
  if (!buf.length) throw new Error("arşiv boş (0 bayt)");
  if (buf.length % block) throw new Error("tar boyutu 512 baytın katı değil");
  const files = [], dirs = [], seen = new Set();
  let pos = 0, total = 0, ended = false;
  while (pos + block <= buf.length) {
    const h = buf.subarray(pos, pos + block);
    if (h.every(b => b === 0)) {
      if (pos + 2 * block > buf.length || !buf.subarray(pos + block, pos + 2 * block).every(b => b === 0)) throw new Error("tar sonu eksik");
      if (!buf.subarray(pos + 2 * block).every(b => b === 0)) throw new Error("tar sonundan sonra veri var");
      ended = true; break;
    }
    if (cstr(h, 257, 6) !== "ustar" || h.subarray(263, 265).toString("latin1") !== "00") throw new Error("ustar başlığı değil");
    let sum = 0; for (let i = 0; i < block; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i];
    if (readOctal(h, 148, 8, "sağlama toplamı") !== sum) throw new Error("tar başlığı sağlama toplamı tutmuyor");
    const type = String.fromCharCode(h[156] || 0x30);
    const prefix = cstr(h, 345, 155), name = (prefix ? prefix + "/" : "") + cstr(h, 0, 100);
    const size = readOctal(h, 124, 12, name + ": boyut");
    if (type !== "0" && type !== "5") throw new Error(name + ": desteklenmeyen girdi türü " + JSON.stringify(type) + " (bağlantı veya uzantı)");
    const bare = type === "5" ? name.replace(/\/$/, "") : name;
    if (!bare || name.startsWith("/") || name.includes("\\") || bare.split("/").some(p => p === ".." || p === "." || p === "")) throw new Error(name + ": güvensiz yol");
    const key = type === "5" ? bare + "/" : bare;
    if (seen.has(key)) throw new Error(key + ": yinelenen girdi");
    seen.add(key);
    if (seen.size > maxEntries) throw new Error("Arşivde çok fazla girdi var");
    pos += block;
    if (type === "5") { if (size) throw new Error(key + ": klasör girdisinde veri var"); dirs.push(key); continue; }
    total += size;
    if (total > maxTotal) throw new Error("Arşiv açılmış boyutu sınırı aşıyor");
    if (pos + size > buf.length) throw new Error(name + ": veri kesik");
    files.push({name, data: Buffer.from(buf.subarray(pos, pos + size))});
    pos += Math.ceil(size / block) * block;
  }
  if (!ended) throw new Error("tar sonu eksik");
  return {files, dirs};
}

// ── Manifestler ──────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Demo Sites manifesti: yalnızca proje kimliği ve onaylı statik yapılandırma. `not_found_handling: "none"` bulunmayan
 * yolların (ör. /api/…, /mcp, eksik varlık) ana sayfaya düşmeden 404 dönmesini sağlar (#40). Demo Sites kaynak hazırlığı ve
 * yükleme arşivi bu tek tanımı kullanır; elle yazılmaz.
 */
export const demoStatic = Object.freeze({directory: "dist", not_found_handling: "none"});
export const hostingJson = (projectId) => JSON.stringify({project_id: projectId, static: {...demoStatic}}, null, 2) + "\n";
/** Sites manifestindeki sorunlar (proje kimliği hariç): anahtarlar tam olarak project_id + static, static tam olarak demoStatic. */
export function hostingProblems(hosting) {
  if (!sameKeys(hosting, ["project_id", "static"])) return [hostingName + ": yalnızca project_id ve static içermeli (bilinmeyen veya eksik yapılandırma)"];
  const st = hosting.static, problems = [];
  if (!sameKeys(st, Object.keys(demoStatic))) problems.push(hostingName + ": static yalnızca directory ve not_found_handling içermeli (bilinmeyen veya eksik ayar)");
  if (st?.directory !== demoStatic.directory) problems.push(hostingName + ": static.directory \"dist\" olmalı");
  if (st?.not_found_handling !== demoStatic.not_found_handling) problems.push(hostingName + ": static.not_found_handling \"none\" olmalı (bulunmayan yollar 404 dönmeli; ana sayfaya düşme kapalı)");
  return problems;
}

/** dist: [{name: "index.html" | "assets/…", data}] → arşiv girdileri (Sites manifesti ve demo manifesti dahil). */
export function demoEntries({dist, projectId, commit}) {
  const files = dist.map(f => ({name: "dist/" + f.name, data: f.data}));
  const hosting = {name: hostingName, data: Buffer.from(hostingJson(projectId))};
  const hashes = Object.fromEntries([...files, hosting].map(f => [f.name, sha256(f.data)]).sort(([a], [b]) => a < b ? -1 : 1));
  const manifest = {kind: demoKind, version: 1, projectId, sourceCommit: commit, files: hashes};
  return [...files, hosting, {name: manifestName, data: Buffer.from(JSON.stringify(manifest, null, 2) + "\n")}];
}

// ── Denetimler ───────────────────────────────────────────────────────────────────────────────────────────────
const parseJson = (data) => { try { return JSON.parse(data.toString("utf8")); } catch { return undefined; } };
const sameKeys = (o, keys) => !!o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).sort().join(",") === [...keys].sort().join(",");

/** index.html: meta CSP (connect-src 'none', form-action 'none', frame-ancestors yok), noindex, yalnızca yerel varlıklar. */
export function htmlProblems(html) {
  const problems = [];
  const csp = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i.exec(html)?.[1];
  if (!csp) problems.push("index.html: meta CSP yok");
  else {
    const directives = new Map(csp.split(";").map(d => d.trim()).filter(Boolean).map(d => { const [k, ...v] = d.split(/\s+/); return [k.toLowerCase(), v.join(" ")]; }));
    if (directives.get("connect-src") !== "'none'") problems.push("index.html: CSP connect-src 'none' değil");
    if (directives.get("form-action") !== "'none'") problems.push("index.html: CSP form-action 'none' değil");
    if (directives.has("frame-ancestors")) problems.push("index.html: meta CSP'de frame-ancestors olmamalı");
    if (directives.get("default-src") !== "'self'") problems.push("index.html: CSP default-src 'self' değil");
  }
  if (!/<meta\s+name="robots"\s+content="[^"]*noindex/i.test(html)) problems.push("index.html: noindex yok");
  for (const m of html.matchAll(/\s(?:src|href)="([^"]*)"/gi)) if (!m[1].startsWith("./assets/")) problems.push("index.html: yerel olmayan bağlantı " + m[1]);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) if (m[1].trim()) problems.push("index.html: satır içi betik");
  return problems;
}

/** Metin dosyasında yasak ifade ve izin listesi dışında mutlak adres. */
export function textProblems(name, text) {
  const problems = [];
  for (const word of forbiddenText) if (text.includes(word)) problems.push(name + ": yasak ifade " + JSON.stringify(word));
  const urls = [...text.matchAll(/https?:\/\/[^\s"'`<>()\\]+/gi)].map(m => m[0]);
  // Protokolsüz adres ("//cdn.example.com/…") yalnızca tırnak veya parantezden sonra geçtiğinde adres sayılır.
  for (const m of text.matchAll(/["'`(]\s*(\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/:][^\s"'`<>()\\]*)?)/gi)) urls.push(m[1]);
  for (const url of urls) if (![...allowedUrls].some(a => url === a || url.startsWith(a))) problems.push(name + ": izin verilmeyen adres " + url.slice(0, 120));
  return problems;
}

/**
 * Sites'a yüklenecek demo arşivinin yayın kapısı. Kabul için hepsi gerekir: arşiv özeti beklenenle aynı; girdiler izin
 * listesinde; Sites manifesti yalnızca proje kimliği ve onaylı statik yapılandırma (`directory: "dist"`, `not_found_handling: "none"`); demo manifesti, kaynak commit'i ve
 * dosya özetleri tutarlı; hedef = onaylı demo kimliği = arşivdeki kimlikler ≠ üretim kimliği; HTML ve metin denetimleri temiz.
 */
export function checkDemoArchive(archive, {target, commit, expectedSha256, approvedDemoId, productionId}) {
  const errors = [], actual = sha256(archive);
  const fail = (message) => { errors.push(message); };
  if (!approvedDemoId) fail("Onaylı demo kimliği yok (demo/site.json boş): demo yayını reddedildi");
  else if (!projectIdPattern.test(approvedDemoId)) fail("demo/site.json kimliği geçersiz biçimde");
  if (!projectIdPattern.test(target ?? "")) fail("Hedef proje kimliği geçersiz veya eksik");
  if (target && productionId && target === productionId) fail("Hedef üretim projesi: demo arşivi üretime yayımlanamaz");
  if (approvedDemoId && productionId && approvedDemoId === productionId) fail("demo/site.json üretim kimliğini gösteriyor");
  if (target && approvedDemoId && target !== approvedDemoId) fail("Hedef, onaylı demo projesi değil (bilinmeyen hedef)");
  if (!commitPattern.test(commit ?? "")) fail("Kaynak commit 40 haneli SHA olmalı");
  if (!sha256Pattern.test(expectedSha256 ?? "")) fail("Beklenen arşiv SHA-256 özeti eksik veya geçersiz");
  else if (actual !== expectedSha256) fail("Arşiv değişmiş: SHA-256 beklenen özetle aynı değil");

  let entries = [], dirs = [], readOk = false;
  try { ({files: entries, dirs} = readTar(archive)); readOk = true; } catch (e) { fail("Arşiv okunamadı: " + e.message); }
  const byName = new Map(entries.map(e => [e.name, e.data]));
  for (const dir of dirs) if (!allowedDirs.has(dir)) fail("İzin verilmeyen klasör: " + dir);
  for (const {name} of entries) if (!isAllowedEntry(name)) fail("İzin verilmeyen dosya: " + name);
  // Okunabilen her arşivde (boş olsa da) zorunlu dosyalar koşulsuz aranır.
  if (readOk) {
    if (!entries.length) fail("Arşiv boş: hiç dosya yok");
    for (const required of requiredFiles) if (!byName.has(required)) fail("Eksik dosya: " + required);
    if (!entries.some(e => /^dist\/assets\/.+\.js$/.test(e.name))) fail("Eksik dosya: dist/assets/*.js");
  }

  const hosting = byName.has(hostingName) ? parseJson(byName.get(hostingName)) : undefined;
  if (byName.has(hostingName)) {
    const problems = hostingProblems(hosting);
    for (const p of problems) fail(p);
    if (!problems.length && hosting.project_id !== target) fail(hostingName + ": proje kimliği hedefle aynı değil");
  }
  const manifest = byName.has(manifestName) ? parseJson(byName.get(manifestName)) : undefined;
  if (byName.has(manifestName)) {
    if (!sameKeys(manifest, ["kind", "version", "projectId", "sourceCommit", "files"]) || manifest.kind !== demoKind || manifest.version !== 1) fail(manifestName + ": geçersiz manifest (paket türü)");
    else {
      if (manifest.projectId !== target || (hosting && manifest.projectId !== hosting.project_id)) fail(manifestName + ": proje kimliği hedefle veya Sites manifestiyle aynı değil");
      if (manifest.sourceCommit !== commit) fail(manifestName + ": kaynak commit farklı (eski veya yanlış paket)");
      const listed = Object.keys(manifest.files ?? {}).sort();
      const present = entries.map(e => e.name).filter(n => n !== manifestName).sort();
      if (listed.join("\n") !== present.join("\n")) fail(manifestName + ": dosya listesi arşivle aynı değil");
      for (const [name, hash] of Object.entries(manifest.files ?? {})) if (byName.has(name) && sha256(byName.get(name)) !== hash) fail(manifestName + ": " + name + " özeti tutmuyor");
    }
  }
  if (byName.has("dist/index.html")) for (const p of htmlProblems(byName.get("dist/index.html").toString("utf8"))) fail(p);
  for (const {name, data} of entries) if (textPattern.test(name) && name !== manifestName && name !== hostingName) for (const p of textProblems(name, data.toString("utf8"))) fail(p);

  return {ok: errors.length === 0, errors, summary: {kind: manifest?.kind ?? null, projectId: hosting?.project_id ?? null, sourceCommit: manifest?.sourceCommit ?? null,
    notFoundHandling: hosting?.static?.not_found_handling ?? null, hostingSha256: byName.has(hostingName) ? sha256(byName.get(hostingName)) : null, sha256: actual, files: entries.length, format: readOk ? "tar" : null}};
}

// ── Ayrı Sites kaynak ağacı (#40) ─────────────────────────────────────────────────────────────────────────────
// Demo Sites projesinin kaynak dalı, GitHub'da incelenen commit'ten ayrı bir commit taşıyabilir. Bu ağaçta yalnızca
// yayımlanan dosyalar bulunur: `.openai/hosting.json` (demo kimliği + onaylı statik ayar) ve `dist/` (incelenen demo
// derlemesi). `demo-manifest.json` kaynak ağaçta tutulmaz; kendi commit'ini taşıyamayacağı için yalnızca son TAR'da üretilir.

/** Kaynak ağaçtaki göreli yol yayımlanan bir dosya mı? (.git dışındaki her şey denetlenir.) */
export const isSourceEntry = (name) => name === hostingName || name === "dist/index.html" || assetPattern.test(name);

/**
 * Sites kaynak ağacını (files: [{name, data}], .git hariç) incelenen demo derlemesiyle (dist: [{name, data}], dist-demo
 * göreli) ve beklenen Sites manifestiyle karşılaştırır. Ağaçta yalnızca `.openai/hosting.json` ve `dist/` olmalı; dist
 * dosyaları derlemeyle bayt bayt aynı, Sites manifesti `hostingJson(projectId)` ile bayt bayt aynı olmalıdır.
 */
export function sourceTreeProblems({files, dist, projectId}) {
  const problems = [], byName = new Map(files.map(f => [f.name, f.data]));
  for (const {name} of files) if (!isSourceEntry(name)) problems.push("Sites kaynağında yayımlanmayacak dosya: " + name);
  const hosting = byName.get(hostingName);
  if (!hosting) problems.push("Sites kaynağında " + hostingName + " yok");
  else if (!hosting.equals(Buffer.from(hostingJson(projectId)))) problems.push("Sites kaynağındaki " + hostingName + " üretilen demo manifestiyle bayt bayt aynı değil");
  const built = new Map(dist.map(f => ["dist/" + f.name, f.data]));
  for (const [name, data] of built) if (!byName.has(name)) problems.push("Sites kaynağında eksik derleme dosyası: " + name);
    else if (!byName.get(name).equals(data)) problems.push("Sites kaynağındaki " + name + " incelenen derlemeden farklı");
  for (const {name} of files) if (name.startsWith("dist/") && !built.has(name)) problems.push("Sites kaynağında derlemede olmayan dosya: " + name);
  return problems;
}

/** Son TAR'ın dosyaları (demo manifesti hariç) Sites kaynak ağacındaki yayımlanan dosyalarla bayt bayt aynı mı? */
export function archiveSourceProblems({archiveFiles, sourceFiles}) {
  const problems = [];
  const a = new Map(archiveFiles.filter(f => f.name !== manifestName).map(f => [f.name, f.data]));
  const s = new Map(sourceFiles.filter(f => isSourceEntry(f.name)).map(f => [f.name, f.data]));
  for (const [name, data] of a) if (!s.has(name)) problems.push("Arşivdeki " + name + " Sites kaynağında yok");
    else if (!s.get(name).equals(data)) problems.push("Arşivdeki " + name + " Sites kaynağındakinden farklı");
  for (const name of s.keys()) if (!a.has(name)) problems.push("Sites kaynağındaki " + name + " arşivde yok");
  for (const f of sourceFiles) if (!isSourceEntry(f.name)) problems.push("Sites kaynağında yayımlanmayacak dosya: " + f.name);
  return problems;
}

/**
 * Üretim paketinin yayın kapısı: hedef = depodaki üretim `.openai/hosting.json` kimliği ≠ demo kimliği ve derleme çıktısında
 * demo manifesti yok. Demo kimliği boş olsa da çalışır. files: dist altındaki göreli yollar.
 */
export function checkProductionPackage({target, productionId, approvedDemoId, files}) {
  const errors = [];
  if (!projectIdPattern.test(productionId ?? "")) errors.push("Depodaki üretim .openai/hosting.json kimliği geçersiz");
  if (!projectIdPattern.test(target ?? "")) errors.push("Hedef proje kimliği geçersiz veya eksik");
  else if (target !== productionId) errors.push(approvedDemoId && target === approvedDemoId ? "Hedef demo projesi: üretim paketi demoya yayımlanamaz" : "Hedef, üretim projesi değil (bilinmeyen hedef)");
  if (!files.length) errors.push("Üretim derleme çıktısı yok (önce npm run build)");
  if (!files.includes("server/wrangler.json")) errors.push("Üretim derleme çıktısı eksik: server/wrangler.json");
  for (const f of files) if (f.split("/").pop() === manifestName) errors.push("Üretim paketinde demo manifesti var: " + f);
  return {ok: errors.length === 0, errors};
}
