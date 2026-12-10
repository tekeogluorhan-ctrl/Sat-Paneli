import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Completeness } from "../app/management/insight-ui";
import { lineReach, periodOf, periodSummary } from "../lib/commerce/insights";
import type { SalesLine, Shipment } from "../lib/commerce/management";
import { focusSalesLines, salesLineReport } from "../lib/commerce/sales-lines";

// #74 inceleme 7579082321: "Tamamla" Satış satırlarını açar; o tablo yalnız son mağaza aktarımını (son 14 gün) içerir.
const line = (id: string, sku: string): SalesLine => ({id, sku, name: "Ürün " + sku, variant: "v", ordered: 1, units: 1, sales: 10_000, shippedValue: 10_000});
const pkg = (id: string, at: string, lines: SalesLine[]): Shipment => ({id, number: "S-" + id, channel: "trendyol", account: "4201",
  at: Date.parse(at + "T12:00:00+03:00"), status: "delivered", currency: "TRY", raw: "", amount: null, title: "", sku: "", lines});
const report = (shipments: Shipment[]) => salesLineReport({shipments, products: [], entries: [], commission: () => undefined}).rows;
const render = (props: Parameters<typeof Completeness>[0]) => renderToStaticMarkup(createElement(Completeness, props));

test("#74 inceleme: eksik satırları yalnız arşivde olan dönem → Tamamla yok, eski satırlar açıklanır", () => {
  // Ekim: yalnız arşivde (Satış satırlarında yok); Aralık başı: son aktarımda.
  const archive = [pkg("a1", "2026-10-03", [line("1", "EV-1")]), pkg("a2", "2026-10-20", [line("2", "EV-2")])];
  const recent = [pkg("r1", "2026-12-02", [line("3", "EV-1")])];
  const history = report([...archive, ...recent]);
  const keys = new Set(report(recent).map(r => r.key));
  assert.equal(keys.size, 1, "Satış satırlarında yalnız son aktarımın satırı");
  assert.equal(focusSalesLines(report(recent), "missing").length, 1);

  const october = periodOf("2026-10-01", "2026-10-31");
  const summary = periodSummary(history, october, "TRY");
  assert.equal(summary.lines - summary.profit.known, 2, "rozet 2 eksik satır gösterir");
  const reach = lineReach(history, october, "TRY", keys);
  assert.deepEqual(reach, {reachable: 0, older: 2});
  const html = render({known: summary.profit.known, total: summary.lines, onComplete: () => {}, reach});
  assert.doesNotMatch(html, /Tamamla/, "boş liste açan bağlantı yok");
  assert.match(html, /2 satır son mağaza aktarımından \(14 gün\) eski; Satış satırlarında listelenmediği için buradan tamamlanamaz/);

  // Karma dönem: tamamlanabilir satır için bağlantı ve sayısı, eskiler ayrıca belirtilir.
  const autumn = periodOf("2026-10-01", "2026-12-04");
  const mixed = lineReach(history, autumn, "TRY", keys);
  assert.deepEqual(mixed, {reachable: 1, older: 2});
  const both = render({known: 0, total: 3, onComplete: () => {}, reach: mixed});
  assert.match(both, /Tamamla \(1 satır\)/);
  assert.match(both, /data-older="2"/);

  // Hepsi son aktarımda: eski davranış, sade "Tamamla".
  const december = periodOf("2026-12-01", "2026-12-04");
  assert.deepEqual(lineReach(history, december, "TRY", keys), {reachable: 1, older: 0});
  const plain = render({known: 0, total: 1, onComplete: () => {}, reach: {reachable: 1, older: 0}});
  assert.match(plain, />Tamamla</);
  assert.doesNotMatch(plain, /completeness-older/);
  // Tabloda olan ama tabloda gideri tamamlanmış görünen satır (geçmiş farklı kayıtla yüklenmiş) "eski" sayılmaz.
  assert.deepEqual(lineReach(history, december, "TRY", new Set(report(recent).map(r => r.key))), {reachable: 1, older: 0});
  // Başka para birimi kapsam dışı.
  assert.deepEqual(lineReach(history, autumn, "USD", keys), {reachable: 0, older: 0});
});

import { SalesLines } from "../app/management/sales-lines";

test("#74 inceleme 7580735314: Tamamla'nın açtığı Satış satırları yalnız rozetteki kimlikleri gösterir", () => {
  const shipments = [pkg("k1", "2026-12-01", [line("1", "EV-1")]), pkg("k2", "2026-12-02", [line("2", "EV-2")]), pkg("k3", "2026-12-03", [line("3", "EV-3")])];
  const input = {shipments, products: [], entries: [], commission: () => undefined};
  const keys = report(shipments).map(r => r.key);
  const html = (only?: string[]) => renderToStaticMarkup(createElement(SalesLines, {input, now: Date.parse("2026-12-05T12:00:00+03:00"), warnings: [],
    onOpen: () => {}, initial: {start: "2026-11-01", end: "2026-12-05", currency: "TRY", focus: "all", keys: only, keysLabel: "Nakit tahmininde tahsilatı hesaplanamayan satırlar"}}));
  const shown = (h: string) => ["EV-1", "EV-2", "EV-3"].filter(s => h.includes(">" + s + "<"));
  const some = html([keys[1]]);
  assert.match(some, /Nakit tahmininde tahsilatı hesaplanamayan satırlar: 1 satır gösteriliyor/);
  assert.deepEqual(shown(some), ["EV-2"]);
  assert.deepEqual(shown(html()), ["EV-1", "EV-2", "EV-3"], "kimlik verilmezse süzgeç yok");
});

import { keyReach, unionCompleteness } from "../lib/commerce/insights";

test("#87 inceleme 7580736172: Dönemler rozeti ve Tamamla iki dönemin birleşimindeki benzersiz satırlar", () => {
  const rows = report([pkg("n02", "2026-11-02", [line("1", "EV-1")]), pkg("n15", "2026-11-15", [line("2", "EV-2")]),
    pkg("n25", "2026-11-25", [line("3", "EV-3")]), pkg("d02", "2026-12-02", [line("4", "EV-4")])]);
  const key = (sku: string) => rows.find(r => r.line.sku === sku)!.key;
  const table = new Set(rows.map(r => r.key)), fixable = new Set(rows.map(r => r.key));
  // Ayrık özel tarihler: Bu dönem 1–4 Aralık, önceki dönem 1–4 Kasım. Aradaki 15 ve 25 Kasım satırları alınmaz.
  const apart = unionCompleteness(rows, [periodOf("2026-12-01", "2026-12-04"), periodOf("2026-11-01", "2026-11-04")], "TRY");
  assert.deepEqual([apart.total, apart.known], [2, 0]);
  assert.deepEqual(new Set(apart.missing), new Set([key("EV-4"), key("EV-1")]));
  assert.deepEqual(keyReach(apart.missing, table, fixable).reachable, 2);
  // Örtüşen özel tarihler: Bu dönem 20 Kasım – 4 Aralık, önceki dönem 10–30 Kasım. 25 Kasım iki dönemde; bir kez sayılır.
  const overlap = unionCompleteness(rows, [periodOf("2026-11-20", "2026-12-04"), periodOf("2026-11-10", "2026-11-30")], "TRY");
  assert.deepEqual([overlap.total, overlap.missing.length], [3, 3]);
  assert.deepEqual(new Set(overlap.missing), new Set([key("EV-2"), key("EV-3"), key("EV-4")]));
  assert.equal(keyReach([...overlap.missing, key("EV-3")], table, fixable).reachable, 3, "tekrar eden kimlik bir kez");
  // Rozet metni birleşimden: "3 satır eksik · Tamamla (…)" yerine eski satır yoksa sade Tamamla, 3 satır.
  const html = render({known: overlap.known, total: overlap.total, onComplete: () => {}, reach: keyReach(overlap.missing, table, fixable)});
  assert.match(html, /3 satır eksik/);
});
