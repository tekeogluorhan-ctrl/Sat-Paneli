// Statik demo paketi (#35): Sites'a yüklenecek arşivin üretimi ve yayın öncesi denetimi.
// Bağımlılıksızdır (yalnızca Node yerleşikleri) ve ağ kullanmaz. Arşiv belirlenimci ZIP'tir: dosya sırası, zaman
// damgası ve izinler sabit olduğundan aynı girdiler aynı SHA-256 özetini verir.
import { createHash } from "node:crypto";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

export const demoKind = "sat-paneli-static-demo";
export const manifestName = "demo-manifest.json";
export const hostingName = ".openai/hosting.json";
export const projectIdPattern = /^appgprj_[0-9a-f]{32}$/;
export const commitPattern = /^[0-9a-f]{40}$/;
export const sha256Pattern = /^[0-9a-f]{64}$/;

/** Arşivde bulunabilecek dosyalar: Sites manifesti, demo manifesti, dist/index.html ve dist/assets altındaki statik varlıklar. */
const assetPattern = /^dist\/assets\/[A-Za-z0-9._-]+\.(js|css|woff2?|svg|png|webp|ico)$/;
export const isAllowedEntry = (name) => name === hostingName || name === manifestName || name === "dist/index.html" || assetPattern.test(name);
const textPattern = /\.(html|js|css|svg|json)$/;

/** Demo paketinde geçmemesi gereken ifadeler: üretim uçları, giriş yolu, kimlik başlıkları, sunucu modülleri, sır adları, üretim adresi. */
export const forbiddenText = [
  "/api/", "/mcp", "signin-with-chatgpt", "signout-with-chatgpt", "oai-authenticated", "cloudflare:", "env.DB",
  "SERPAPI", "CHANNEL_VAULT", "PANEL_OWNER", "chatgpt.site", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon",
];
/** Pakette kalabilecek tek mutlak adresler: istek yapılmayan XML ad alanları ve React hata iletisi öneki. */
export const allowedUrls = new Set([
  "http://www.w3.org/1998/Math/MathML", "http://www.w3.org/1999/xlink", "http://www.w3.org/2000/svg",
  "http://www.w3.org/XML/1998/namespace", "https://react.dev/errors/",
]);

export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

// ── ZIP (yalnızca "stored" ve "deflate", ZIP64 yok) ─────────────────────────────────────────────────────────
const dosDate = (1 << 5) | 1; // 1980-01-01, saat 00:00
const maxEntries = 200, maxTotal = 20 * 1024 * 1024;

/** entries: [{name, data: Buffer}] — ada göre sıralanır, sabit zaman ve 0644 izinle yazılır. */
export function writeZip(entries) {
  const sorted = [...entries].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const locals = [], centrals = [];
  let offset = 0;
  for (const {name, data} of sorted) {
    const nameBuf = Buffer.from(name, "utf8"), packed = deflateRawSync(data, {level: 9}), crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE((3 << 8) | 20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10); central.writeUInt16LE(0, 12); central.writeUInt16LE(dosDate, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const dir = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(sorted.length, 8); end.writeUInt16LE(sorted.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

/** ZIP okur; şifreli, ZIP64, çok parçalı, bağlantı (symlink), yinelenen veya güvensiz adlı girdide hata fırlatır. */
export function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("ZIP dizin sonu bulunamadı");
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0) throw new Error("Çok parçalı ZIP desteklenmez");
  const count = buf.readUInt16LE(eocd + 10), size = buf.readUInt32LE(eocd + 12), start = buf.readUInt32LE(eocd + 16);
  if (count > maxEntries) throw new Error("Arşivde çok fazla girdi var");
  if (start + size > eocd) throw new Error("ZIP merkezi dizini geçersiz");
  const entries = [], seen = new Set();
  let pos = start, total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error("ZIP merkezi dizin kaydı geçersiz");
    const madeBy = buf.readUInt16LE(pos + 4), flags = buf.readUInt16LE(pos + 8), method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16), csize = buf.readUInt32LE(pos + 20), usize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28), extraLen = buf.readUInt16LE(pos + 30), commentLen = buf.readUInt16LE(pos + 32);
    const external = buf.readUInt32LE(pos + 38), localAt = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    if (flags & 0x1) throw new Error(name + ": şifreli girdi");
    if (csize === 0xffffffff || usize === 0xffffffff || localAt === 0xffffffff) throw new Error(name + ": ZIP64 desteklenmez");
    if (method !== 0 && method !== 8) throw new Error(name + ": desteklenmeyen sıkıştırma");
    if (madeBy >> 8 === 3 && ((external >>> 16) & 0o170000) === 0o120000) throw new Error(name + ": sembolik bağlantı");
    if (!name || name.startsWith("/") || name.includes("\\") || name.split("/").some(p => p === ".." || p === "." || p === "")) throw new Error(name + ": güvensiz yol");
    if (seen.has(name)) throw new Error(name + ": yinelenen girdi");
    seen.add(name);
    if (buf.readUInt32LE(localAt) !== 0x04034b50) throw new Error(name + ": yerel başlık geçersiz");
    const dataAt = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
    total += usize;
    if (total > maxTotal) throw new Error("Arşiv açılmış boyutu sınırı aşıyor");
    const raw = buf.subarray(dataAt, dataAt + csize);
    const data = method === 0 ? Buffer.from(raw) : inflateRawSync(raw, {maxOutputLength: usize + 1});
    if (data.length !== usize || crc32(data) !== crc) throw new Error(name + ": boyut veya CRC tutmuyor");
    entries.push({name, data});
  }
  return entries;
}

// ── Manifestler ──────────────────────────────────────────────────────────────────────────────────────────────
export const hostingJson = (projectId) => JSON.stringify({project_id: projectId, static: {directory: "dist"}}, null, 2) + "\n";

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
 * listesinde; Sites manifesti yalnızca proje kimliği ve `static.directory: "dist"`; demo manifesti, kaynak commit'i ve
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

  let entries = [];
  try { entries = readZip(archive); } catch (e) { fail("Arşiv okunamadı: " + e.message); }
  const byName = new Map(entries.map(e => [e.name, e.data]));
  for (const {name} of entries) if (!isAllowedEntry(name)) fail("İzin verilmeyen dosya: " + name);
  for (const required of [hostingName, manifestName, "dist/index.html"]) if (entries.length && !byName.has(required)) fail("Eksik dosya: " + required);
  if (entries.length && !entries.some(e => /^dist\/assets\/.+\.js$/.test(e.name))) fail("Eksik dosya: dist/assets/*.js");

  const hosting = byName.has(hostingName) ? parseJson(byName.get(hostingName)) : undefined;
  if (byName.has(hostingName)) {
    if (!sameKeys(hosting, ["project_id", "static"]) || !sameKeys(hosting.static, ["directory"]) || hosting.static.directory !== "dist")
      fail(hostingName + ": yalnızca project_id ve static.directory \"dist\" içermeli");
    else if (hosting.project_id !== target) fail(hostingName + ": proje kimliği hedefle aynı değil");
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
    sha256: actual, files: entries.length}};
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
