// Statik demo paketi ve yayın kapısı (#35): ağsız, sahte paketlerle.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkDemoArchive, checkProductionPackage, demoEntries, hostingName, manifestName, readZip, sha256, writeZip,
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
  const archive: Buffer = writeZip(entries);
  return {archive, hash: sha256(archive)};
}
const check = (archive: Buffer, over: Partial<{target: string; commit: string; expectedSha256: string; approvedDemoId: string; productionId: string}> = {}) =>
  checkDemoArchive(archive, {target: demoId, commit, expectedSha256: sha256(archive), approvedDemoId: demoId, productionId: prodId, ...over});
const rejects = (result: {ok: boolean; errors: string[]}, pattern: RegExp) => {
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(e => pattern.test(e)), "beklenen hata yok: " + pattern + "\n" + result.errors.join("\n"));
};

test("geçerli demo arşivi kabul edilir; arşiv belirlenimcidir ve Sites manifesti yalnızca kimlik ve static.directory taşır", () => {
  const {archive, hash} = pack();
  const result = check(archive);
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.equal(result.summary.sha256, hash);
  assert.equal(pack().hash, hash, "aynı girdiler aynı SHA-256");
  const names = readZip(archive).map(e => e.name);
  assert.deepEqual(names, [hostingName, manifestName, "dist/assets/index-abc.css", "dist/assets/index-abc.js", "dist/index.html"]);
  const hosting = JSON.parse(readZip(archive).find(e => e.name === hostingName)!.data.toString());
  assert.deepEqual(hosting, {project_id: demoId, static: {directory: "dist"}});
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
  const changed = Buffer.from(archive); changed[changed.length - 30] ^= 1;
  rejects(check(changed, {expectedSha256: hash}), /Arşiv değişmiş|Arşiv okunamadı/);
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
  const withD1 = pack({edit: e => e.map(f => f.name === hostingName ? {...f, data: Buffer.from(JSON.stringify({project_id: demoId, static: {directory: "dist"}, d1: "DB"}))} : f)});
  rejects(check(withD1.archive), /yalnızca project_id ve static.directory/);
  const wrongDir = pack({edit: e => e.map(f => f.name === hostingName ? {...f, data: Buffer.from(JSON.stringify({project_id: demoId, static: {directory: "public"}}))} : f)});
  rejects(check(wrongDir.archive), /yalnızca project_id ve static.directory/);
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

test("güvensiz ZIP girdileri reddedilir: yol aşımı, yinelenen ad", () => {
  const traversal = writeZip([{name: "dist/../../etc/passwd", data: Buffer.from("x")}]);
  rejects(check(traversal), /güvensiz yol/);
  const dup = writeZip([{name: "dist/index.html", data: Buffer.from("a")}, {name: "dist/index.html", data: Buffer.from("b")}]);
  rejects(check(dup), /yinelenen girdi/);
  rejects(check(Buffer.from("zip değil")), /Arşiv okunamadı/);
});
