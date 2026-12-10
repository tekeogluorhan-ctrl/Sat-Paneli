// #96 inceleme 7580734582: kurulum betiği proje kapsamını ve etkin durumu aynı kayıtta doğrular.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pluginProblems, plugins } from "../scripts/claude-plugins-check.mjs";

const root = path.resolve(import.meta.dirname, "..");
const record = (id: string, patch: Record<string, unknown> = {}) => ({id, version: "1", scope: "project", enabled: true, projectPath: root, ...patch});
const all = () => (plugins as string[]).map(id => record(id));

test("beşi de proje kapsamında etkin → sorun yok", () => {
  assert.deepEqual(pluginProblems(all(), root), []);
});
test("eksik, devre dışı, kullanıcı kapsamı ve başka proje → hata", () => {
  const [a, b, c, d] = plugins as string[];
  const list = all().filter(p => p.id !== a).map(p => p.id === b ? {...p, enabled: false} : p.id === c ? {...p, scope: "user", projectPath: undefined}
    : p.id === d ? {...p, projectPath: "/baska/proje"} : p);
  const problems = pluginProblems(list, root);
  assert.equal(problems.length, 4);
  assert.match(problems[0], /kurulu değil/);
  assert.match(problems.find((p: string) => p.startsWith(b))!, /devre dışı/);
  assert.match(problems.find((p: string) => p.startsWith(c))!, /user kapsamı/);
  assert.match(problems.find((p: string) => p.startsWith(d))!, /başka proje/);
  // Aynı ad kullanıcı kapsamında da varsa proje kaydı etkinse yeterli; ad tek başına yeterli değil.
  assert.deepEqual(pluginProblems([...all(), record(a, {scope: "user"})], root), []);
  assert.equal(pluginProblems("Installed plugins: …", root).length, 1, "JSON olmayan çıktı");
});

// Betiğin tamamı sahte CLI ile: install çağrıları kaydedilir, `plugin list --json` ortamdaki listeyi döner.
function runScript(list: unknown) {
  const dir = mkdtempSync(path.join(tmpdir(), "claude-cli-"));
  const bin = path.join(dir, "claude"), data = path.join(dir, "list.json");
  writeFileSync(data, JSON.stringify(list));
  writeFileSync(bin, `#!/usr/bin/env bash\nif [ "$1 $2" = "plugin list" ]; then cat ${JSON.stringify(data)}; fi\n`);
  chmodSync(bin, 0o755);
  return spawnSync("bash", [path.join(root, "scripts/claude-plugins.sh")], {env: {...process.env, CLAUDE_BIN: bin}, encoding: "utf8"});
}
test("betik: beşi etkin → 0; kullanıcı kapsamında ve devre dışı → 1 ve başarı yazmaz", () => {
  const ok = runScript(all());
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Beş eklenti proje kapsamında kurulu ve etkin/);
  const bad = runScript(all().map(p => ({...p, scope: "user", enabled: false, projectPath: undefined})));
  assert.equal(bad.status, 1);
  assert.doesNotMatch(bad.stdout, /kurulu ve etkin/);
  assert.match(bad.stderr, /proje kapsamında etkin değil \(user kapsamı, devre dışı\)/);
  const missing = runScript(all().slice(1));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /kurulu değil/);
});

test("denetim boşluklu, Türkçe karakterli ve sembolik bağlı yolda da çalışır (boş liste → 1)", () => {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "claude-check-")), "a ü klasör");
  mkdirSync(dir);
  const script = path.join(dir, "check.mjs");
  copyFileSync(path.join(root, "scripts/claude-plugins-check.mjs"), script);
  symlinkSync(script, path.join(dir, "bag.mjs"));
  for (const file of [script, path.join(dir, "bag.mjs")]) {
    const empty = spawnSync("node", [file, root], {input: "[]", encoding: "utf8"});
    assert.equal(empty.status, 1, file);
    assert.match(empty.stderr, /kurulu değil/);
    const ok = spawnSync("node", [file, root], {input: JSON.stringify(all()), encoding: "utf8"});
    assert.equal(ok.status, 0, ok.stderr);
  }
});
