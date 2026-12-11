// Statik demo paketi ve yayın kapısı (#35): ağsız, sahte paketlerle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  archiveSourceProblems, checkDemoArchive, checkProductionPackage, demoEntries, hostingJson, hostingName, manifestName, readTar, requiredFiles, sha256,
  sourceTreeProblems, textProblems, writeTar,
} from "../scripts/demo-package.mjs";

const demoId = "appgprj_0123456789abcdef0123456789abcdef";
const prodId = "appgprj_6b05408e535481918d9fa2ebb744d118";
const otherId = "appgprj_ffffffffffffffffffffffffffffffff";
const commit = "a".repeat(40);
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";
const html = (policy = csp, extra = "") => `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}" />
<meta name="robots" content="noindex, nofollow" /><script type="module" crossorigin src="./assets/index-abc.js"></script>
<link rel="stylesheet" crossorigin href="./assets/index-abc.css">${extra}</head><body><div id="root"></div></body></html>`;
const js = "const ns='http://www.w3.org/2000/svg';const e=`https://react.dev/errors/`+1;console.log(ns,e);";
type File = {name: string; data: Buffer};
const dist = (over: Partial<Record<string, string>> = {}): File[] => Object.entries({"index.html": html(), "assets/index-abc.js": js, "assets/index-abc.css": "body{color:red}", ...over})
  .filter((e): e is [string, string] => typeof e[1] === "string").map(([name, text]) => ({name, data: Buffer.from(text)}));

function pack({files = dist(), projectId = demoId, sourceCommit = commit, edit}: {files?: File[]; projectId?: string; sourceCommit?: string; edit?: (entries: File[]) => File[]} = {}) {
  let entries: File[] = demoEntries({dist: files, projectId, commit: sourceCommit});
  if (edit) entries = edit(entries);
  const archive: Buffer = writeTar(entries);
  return {archive, hash: sha256(archive)};
}
const check = (archive: Buffer, over: Partial<{target: string; commit: string; expectedSha256: string; approvedDemoId: string; productionId: string}> = {}) =>
  checkDemoArchive(archive, {target: demoId, commit, expectedSha256: sha256(archive), approvedDemoId: demoId, productionId: prodId, ...over});
const rejects = (result: {ok: boolean; errors: string[]}, pattern: RegExp) => {
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(e => pattern.test(e)), "beklenen hata yok: " + pattern + "\n" + result.errors.join("\n"));
};

test("geçerli demo arşivi kabul edilir; arşiv belirlenimcidir ve Sites manifesti yalnızca kimlik ve onaylı statik ayarı taşır", () => {
  const {archive, hash} = pack();
  const result = check(archive);
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.equal(result.summary.sha256, hash);
  assert.equal(pack().hash, hash, "aynı girdiler aynı SHA-256");
  assert.equal(result.summary.format, "tar");
  assert.equal(archive.length % 10240, 0, "tar kayıt sınırına tamamlanır");
  const {files, dirs} = readTar(archive);
  assert.deepEqual(files.map(e => e.name), [hostingName, manifestName, "dist/assets/index-abc.css", "dist/assets/index-abc.js", "dist/index.html"]);
  assert.deepEqual(dirs, [".openai/", "dist/", "dist/assets/"]);
  const hosting = JSON.parse(files.find(e => e.name === hostingName)!.data.toString());
  assert.deepEqual(hosting, {project_id: demoId, static: {directory: "dist", not_found_handling: "none"}});
  assert.equal(result.summary.notFoundHandling, "none");
  assert.equal(result.summary.hostingSha256, sha256(files.find(e => e.name === hostingName)!.data));
});

test("Sites manifesti: not_found_handling eksik, yanlış veya bilinmeyen ek yapılandırma varsa son TAR reddedilir (#40)", () => {
  const withHosting = (value: unknown) => pack({edit: e => e.map(f => f.name === hostingName ? {...f, data: Buffer.from(JSON.stringify(value))} : f)}).archive;
  // Eksik: eski (#35) manifest → ana sayfaya düşme açık kalırdı.
  rejects(check(withHosting({project_id: demoId, static: {directory: "dist"}})), /not_found_handling "none" olmalı/);
  rejects(check(withHosting({project_id: demoId, static: {directory: "dist"}})), /static yalnızca directory ve not_found_handling/);
  // Yanlış değerler.
  for (const value of ["single-page-application", "404-page", "", null, false, "NONE"]) {
    rejects(check(withHosting({project_id: demoId, static: {directory: "dist", not_found_handling: value}})), /not_found_handling "none" olmalı/);
  }
  // Bilinmeyen ek yapılandırma: static altında veya üst düzeyde.
  rejects(check(withHosting({project_id: demoId, static: {directory: "dist", not_found_handling: "none", html_handling: "auto-trailing-slash"}})), /static yalnızca directory ve not_found_handling/);
  rejects(check(withHosting({project_id: demoId, static: {directory: "dist", not_found_handling: "none"}, mcp: true})), /yalnızca project_id ve static içermeli/);
  rejects(check(withHosting({project_id: demoId, static: "dist"})), /static yalnızca directory ve not_found_handling/);
  // Anahtar sırası farklı ama içerik aynı: biçim değil içerik denetlenir.
  // (Düzenleme manifest özetinden sonra yapıldığı için yalnızca özet hatası beklenir; Sites manifesti hatası yok.)
  const reordered = check(withHosting({static: {not_found_handling: "none", directory: "dist"}, project_id: demoId}));
  assert.deepEqual(reordered.errors, ["demo-manifest.json: .openai/hosting.json özeti tutmuyor"]);
});

test("demo kimliği boşken demo yayını reddedilir; geçerli üretim paketi kendi hedefiyle doğrulanır", () => {
  const {archive} = pack();
  rejects(check(archive, {approvedDemoId: ""}), /Onaylı demo kimliği yok/);
  const prodFiles = ["client/index.html", "server/index.js", "server/wrangler.json"];
  assert.deepEqual(checkProductionPackage({target: prodId, productionId: prodId, approvedDemoId: "", files: prodFiles}), {ok: true, errors: []});
  assert.deepEqual(checkProductionPackage({target: prodId, productionId: prodId, approvedDemoId: demoId, files: prodFiles}), {ok: true, errors: []});
});

test("demo↔üretim karışması ve bilinmeyen hedef reddedilir", () => {
  const {archive} = pack();
  rejects(check(archive, {target: prodId}), /üretime yayımlanamaz/);
  rejects(check(archive, {target: otherId}), /bilinmeyen hedef/);
  rejects(check(archive, {target: "uretim"}), /Hedef proje kimliği geçersiz/);
  rejects(check(archive, {approvedDemoId: prodId, target: prodId}), /üretim kimliğini gösteriyor/);
  // Arşiv başka bir projeye paketlenmiş: hedef onaylı demo olsa da içerik eşleşmez.
  rejects(check(pack({projectId: otherId}).archive), /proje kimliği hedefle aynı değil/);
  // Üretim paketi demo hedefine veya bilinmeyen hedefe; demo manifesti taşıyan "üretim" paketi.
  const prodFiles = ["client/index.html", "server/wrangler.json"];
  rejects(checkProductionPackage({target: demoId, productionId: prodId, approvedDemoId: demoId, files: prodFiles}), /üretim paketi demoya yayımlanamaz/);
  rejects(checkProductionPackage({target: otherId, productionId: prodId, approvedDemoId: demoId, files: prodFiles}), /bilinmeyen hedef/);
  rejects(checkProductionPackage({target: prodId, productionId: prodId, approvedDemoId: "", files: [...prodFiles, "client/demo-manifest.json"]}), /demo manifesti var/);
  rejects(checkProductionPackage({target: prodId, productionId: prodId, approvedDemoId: "", files: []}), /derleme çıktısı yok/);
});

test("eksik veya geçersiz manifest, yanlış commit ve değişen arşiv reddedilir", () => {
  rejects(check(pack({edit: e => e.filter(f => f.name !== manifestName)}).archive), /Eksik dosya: demo-manifest.json/);
  rejects(check(pack({edit: e => e.filter(f => f.name !== hostingName)}).archive), /Eksik dosya: \.openai\/hosting\.json/);
  const wrongKind = pack({edit: e => e.map(f => f.name === manifestName ? {...f, data: Buffer.from(f.data.toString().replace("sat-paneli-static-demo", "production"))} : f)});
  rejects(check(wrongKind.archive), /geçersiz manifest/);
  rejects(check(pack({edit: e => e.map(f => f.name === manifestName ? {...f, data: Buffer.from("{bozuk")} : f)}).archive), /geçersiz manifest/);
  // Yanlış veya eski kaynak commit.
  rejects(check(pack().archive, {commit: "b".repeat(40)}), /kaynak commit farklı/);
  rejects(check(pack({sourceCommit: commit + "-kirli"}).archive), /kaynak commit farklı/);
  rejects(check(pack().archive, {commit: "abc"}), /40 haneli/);
  // Arşiv değişti: beklenen özet tutmuyor.
  const {archive, hash} = pack();
  const changed = Buffer.from(archive); changed[archive.indexOf("<div id=\"root\">")] ^= 1;
  rejects(check(changed, {expectedSha256: hash}), /Arşiv değişmiş/);
  rejects(check(changed, {expectedSha256: hash}), /index\.html özeti tutmuyor/);
  rejects(check(archive, {expectedSha256: ""}), /SHA-256 özeti eksik/);
  // İçerik değiştirilip arşiv yeniden kurulmuş: manifestteki dosya özeti tutmaz.
  const tampered = pack({edit: e => e.map(f => f.name === "dist/assets/index-abc.js" ? {...f, data: Buffer.from(js + "/*x*/")} : f)});
  rejects(check(tampered.archive), /index-abc\.js özeti tutmuyor/);
  // Manifestte olmayan ek dosya.
  rejects(check(pack({edit: e => [...e, {name: "dist/assets/ek.css", data: Buffer.from("a{}")}]}).archive), /dosya listesi arşivle aynı değil/);
});

test("izin verilmeyen dosya, Worker, sunucu çıktısı ve bağlantılı Sites manifesti reddedilir", () => {
  for (const name of ["index.js", "_worker.js", "wrangler.json", "dist/server/index.js", "dist/assets/app.wasm", "dist/api/market", ".openai/other.json", "dist/assets/a.map"]) {
    rejects(check(pack({edit: e => [...e, {name, data: Buffer.from("x")}]}).archive), new RegExp("İzin verilmeyen dosya: " + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  const withD1 = pack({edit: e => e.map(f => f.name === hostingName ? {...f, data: Buffer.from(JSON.stringify({project_id: demoId, static: {directory: "dist", not_found_handling: "none"}, d1: "DB"}))} : f)});
  rejects(check(withD1.archive), /yalnızca project_id ve static içermeli/);
  const wrongDir = pack({edit: e => e.map(f => f.name === hostingName ? {...f, data: Buffer.from(JSON.stringify({project_id: demoId, static: {directory: "public", not_found_handling: "none"}}))} : f)});
  rejects(check(wrongDir.archive), /static.directory "dist" olmalı/);
});

test("üretim alan adı, API/MCP, giriş yolu ve üçüncü taraf adresi pakette bulunamaz", () => {
  const cases: [string, RegExp][] = [
    ["fetch('/api/market')", /yasak ifade "\/api\/"/],
    ["location='/mcp'", /yasak ifade "\/mcp"/],
    ["a='/signin-with-chatgpt?return_to=%2F'", /signin-with-chatgpt/],
    ["h='oai-authenticated-user-id'", /oai-authenticated/],
    ["u='https://kanal-atlasi.seasonalpiano4.chatgpt.site/'", /chatgpt\.site/],
    ["i.src='https://play-lh.googleusercontent.com/logo.png'", /izin verilmeyen adres https:\/\/play-lh/],
    ["l.href=\"//cdn.example.com/x.js\"", /izin verilmeyen adres \/\/cdn\.example\.com/],
    ["new WebSocket(u)", /WebSocket/],
  ];
  for (const [code, pattern] of cases) rejects(check(pack({files: dist({"assets/index-abc.js": js + code})}).archive), pattern);
  rejects(check(pack({files: dist({"assets/index-abc.css": "@import url(https://fonts.example.com/a.css);"})}).archive), /izin verilmeyen adres https:\/\/fonts/);
  // İstek yapmayan XML ad alanları ve React hata öneki izinli.
  assert.equal(check(pack().archive).ok, true);
});

test("index.html: CSP connect-src ve form-action 'none', meta CSP'de frame-ancestors yok, noindex ve yalnızca yerel varlık", () => {
  rejects(check(pack({files: dist({"index.html": html().replace(/<meta http-equiv[^>]*>/, "")})}).archive), /meta CSP yok/);
  rejects(check(pack({files: dist({"index.html": html(csp.replace("connect-src 'none'", "connect-src 'self'"))})}).archive), /connect-src 'none' değil/);
  rejects(check(pack({files: dist({"index.html": html(csp.replace("form-action 'none'; ", ""))})}).archive), /form-action 'none' değil/);
  rejects(check(pack({files: dist({"index.html": html(csp + "; frame-ancestors 'none'")})}).archive), /frame-ancestors olmamalı/);
  rejects(check(pack({files: dist({"index.html": html().replace("noindex, ", "")})}).archive), /noindex yok/);
  rejects(check(pack({files: dist({"index.html": html(csp, '<script src="https://cdn.example.com/a.js"></script>')})}).archive), /yerel olmayan bağlantı/);
  rejects(check(pack({files: dist({"index.html": html(csp, "<script>fetch('x')</script>")})}).archive), /satır içi betik/);
});

test("boş veya zorunlu dosyaları eksik arşiv reddedilir", () => {
  // Geçerli ama girdisiz tar (yalnızca arşiv sonu): okunur, zorunlu dosyaların hepsi eksik raporlanır.
  const empty = writeTar([]);
  assert.deepEqual(readTar(empty), {files: [], dirs: []});
  const result = check(empty);
  rejects(result, /Arşiv boş: hiç dosya yok/);
  for (const name of requiredFiles) rejects(result, new RegExp("Eksik dosya: " + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  rejects(result, /Eksik dosya: dist\/assets\/\*\.js/);
  // Sıfır baytlık dosya.
  rejects(check(Buffer.alloc(0)), /Arşiv okunamadı: arşiv boş/);
  // Zorunlu dosyalar tek tek eksik (manifest de buna göre yeniden üretilmiş, yani tutarlı).
  for (const name of ["index.html", "assets/index-abc.js"]) {
    const files = dist().filter(f => f.name !== name);
    rejects(check(pack({files}).archive), name === "index.html" ? /Eksik dosya: dist\/index\.html/ : /Eksik dosya: dist\/assets\/\*\.js/);
  }
});

test("güvensiz veya desteklenmeyen TAR girdileri reddedilir", () => {
  rejects(check(writeTar([{name: "dist/../../etc/passwd", data: Buffer.from("x")}])), /güvensiz yol/);
  const one = writeTar([{name: "dist/index.html", data: Buffer.from("a")}]);
  const header = (buf: Buffer, at: number) => buf.subarray(at, at + 512);
  // İki aynı dosya girdisi: ikinci başlığı kopyala.
  const fileAt = one.indexOf("dist/index.html");
  const dup = Buffer.concat([one.subarray(0, fileAt + 1024), header(one, fileAt), one.subarray(fileAt + 512, fileAt + 1024), Buffer.alloc(10240)]);
  rejects(check(dup), /yinelenen girdi/);
  // Girdi türünü sembolik bağlantı, pax ve GNU uzun ad yap (sağlama toplamı yeniden hesaplanır).
  const retype = (type: string) => {
    const b = Buffer.from(one); const h = header(b, fileAt);
    h.write(type, 156, "latin1"); h.fill(0x20, 148, 156);
    let sum = 0; for (const x of h) sum += x;
    h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
    return b;
  };
  for (const type of ["2", "1", "x", "g", "L"]) rejects(check(retype(type)), /desteklenmeyen girdi türü/);
  // Bozuk sağlama toplamı, ustar olmayan başlık, kesik arşiv, sonda veri.
  const bad = Buffer.from(one); bad[fileAt] ^= 1;
  rejects(check(bad), /sağlama toplamı tutmuyor/);
  const notUstar = Buffer.from(one); notUstar.write("gnu  ", fileAt + 257, "latin1");
  rejects(check(notUstar), /ustar başlığı değil/);
  rejects(check(one.subarray(0, fileAt + 1024)), /tar sonu eksik/);
  const trailing = Buffer.from(one); trailing[trailing.length - 1] = 1;
  rejects(check(trailing), /tar sonundan sonra veri var/);
  rejects(check(Buffer.from("x".repeat(512))), /Arşiv okunamadı/);
  // İzin listesi dışında klasör.
  rejects(check(pack({edit: e => [...e, {name: "dist/server/x.css", data: Buffer.from("a{}")}]}).archive), /İzin verilmeyen klasör: dist\/server\//);
});

test("üretilen TAR sistemin tar aracıyla aynı girdilerle açılır", () => {
  const {archive} = pack();
  const dir = mkdtempSync(path.join(tmpdir(), "demo-tar-test-"));
  const file = path.join(dir, "demo.tar");
  writeFileSync(file, archive);
  const listing = execFileSync("tar", ["-tf", file], {encoding: "utf8"}).trim().split("\n").sort();
  const {files, dirs} = readTar(archive);
  assert.deepEqual(listing, [...dirs, ...files.map(f => f.name)].sort());
  execFileSync("tar", ["-xf", file, "-C", dir]);
  for (const f of files) assert.equal(sha256(readFileSync(path.join(dir, f.name))), sha256(f.data), f.name);
});

test("ayrı Sites kaynağı: ağaç incelenen derleme ve üretilen Sites manifestiyle aynı olmalı; arşiv kaynakla bayt bayt aynı olmalı (#40)", () => {
  const dist = [{name: "index.html", data: Buffer.from(html())}, {name: "assets/index-abc.js", data: Buffer.from(js)}];
  const hosting = {name: hostingName, data: Buffer.from(hostingJson(demoId))};
  const tree = [hosting, ...dist.map(f => ({name: "dist/" + f.name, data: f.data}))];
  assert.deepEqual(sourceTreeProblems({files: tree, dist, projectId: demoId}), []);
  // Eski manifest (not_found_handling yok), elle yazılmış farklı biçim, başka kimlik.
  for (const data of [JSON.stringify({project_id: demoId, static: {directory: "dist"}}), JSON.stringify({project_id: demoId, static: {directory: "dist", not_found_handling: "none"}}), hostingJson(otherId)]) {
    const problems = sourceTreeProblems({files: [{name: hostingName, data: Buffer.from(data)}, ...tree.slice(1)], dist, projectId: demoId});
    assert.ok(problems.some(p => /bayt bayt aynı değil/.test(p)), data);
  }
  // Derlemeden farklı, eksik veya fazla dosya; yayımlanmayacak dosya.
  assert.ok(sourceTreeProblems({files: [hosting, {name: "dist/index.html", data: Buffer.from(html() + " ")}, tree[2]], dist, projectId: demoId}).some(p => /incelenen derlemeden farklı/.test(p)));
  assert.ok(sourceTreeProblems({files: tree.slice(0, 2), dist, projectId: demoId}).some(p => /eksik derleme dosyası: dist\/assets\/index-abc\.js/.test(p)));
  assert.ok(sourceTreeProblems({files: [...tree, {name: "dist/assets/eski.js", data: Buffer.from("x")}], dist, projectId: demoId}).some(p => /derlemede olmayan dosya: dist\/assets\/eski\.js/.test(p)));
  assert.ok(sourceTreeProblems({files: [...tree, {name: "README.md", data: Buffer.from("x")}], dist, projectId: demoId}).some(p => /yayımlanmayacak dosya: README\.md/.test(p)));
  assert.ok(sourceTreeProblems({files: tree.slice(1), dist, projectId: demoId}).some(p => /hosting\.json yok/.test(p)));

  // Arşiv ↔ kaynak: Sites SHA'sıyla paketlenmiş arşiv kaynakla aynı; demo manifesti yalnız arşivde.
  const archiveFiles = demoEntries({dist, projectId: demoId, commit});
  assert.deepEqual(archiveSourceProblems({archiveFiles, sourceFiles: tree}), []);
  assert.ok(archiveSourceProblems({archiveFiles, sourceFiles: [{name: hostingName, data: Buffer.from(hostingJson(otherId))}, ...tree.slice(1)]}).some(p => /hosting\.json Sites kaynağındakinden farklı/.test(p)));
  assert.ok(archiveSourceProblems({archiveFiles, sourceFiles: [...tree, {name: "dist/assets/ek.css", data: Buffer.from("a{}")}]}).some(p => /ek\.css arşivde yok/.test(p)));
  assert.ok(archiveSourceProblems({archiveFiles, sourceFiles: tree.slice(0, 2)}).some(p => /index-abc\.js Sites kaynağında yok/.test(p)));
  assert.ok(archiveSourceProblems({archiveFiles, sourceFiles: [...tree, {name: "notlar.txt", data: Buffer.from("x")}]}).some(p => /yayımlanmayacak dosya: notlar\.txt/.test(p)));
});

// #100: tarayıcıda üretilen .xlsx şablonu Office Open XML ad alanlarını taşır; bunlara istek gönderilmez. Başka adres reddedilir.
test("Office Open XML ad alanları izinli; aynı alan adında başka yol ve başka adres reddedilir", () => {
  const ns = ["http://schemas.openxmlformats.org/package/2006/content-types", "http://schemas.openxmlformats.org/package/2006/relationships",
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet",
    "http://schemas.openxmlformats.org/spreadsheetml/2006/main"];
  assert.deepEqual(textProblems("assets/a.js", ns.map(u => `const x="${u}";`).join("")), []);
  assert.equal(textProblems("assets/a.js", `const x="http://schemas.openxmlformats.org/drawingml/2006/main";`).length, 1);
  assert.equal(textProblems("assets/a.js", `const x="https://schemas.openxmlformats.org/spreadsheetml/2006/main";`).length, 1);
});
