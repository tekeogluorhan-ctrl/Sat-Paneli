// Trendyol hakediş mutabakatı (#50): CSV sözleşmesi, ödeme emri neti, durumlar, tekrar/çelişki, mağaza/para birimi ve sipariş eşleşmesi.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeSettlement, matchOrder, parseAmount, parseDate, parseSettlement, reconcile, settlementColumns, settlementSample,
  settlementTemplate, type BankEntry } from "../lib/commerce/settlement";
import type { Order } from "../lib/commerce/model";

const seller = "123456";
const now = Date.UTC(2026, 11, 4, 9, 0);
const head = settlementColumns.map(c => c.title).join(";");
type R = Partial<{id: string; date: string; type: string; cur: string; amount: string; basis: string; order: string; pkg: string; po: string; status: string; related: string; seller: string}>;
const csv = (rows: R[]) => [head, ...rows.map(r => ["1", r.seller ?? seller, r.id ?? "", r.date ?? "01.12.2026", r.type ?? "", r.cur ?? "TRY", r.amount ?? "",
  r.basis ?? "", r.order ?? "", r.pkg ?? "", r.po ?? "PO-1", r.status ?? "Ödendi", r.related ?? ""].join(";"))].join("\r\n");
const order = (id: string, number: string, extra: Partial<Order> = {}): Order => ({id, number, channel: "trendyol", account: seller, at: now - 86_400_000,
  status: "delivered", amount: 1200, currency: "TRY", raw: "", title: "Ürün", sku: "SKU", ...extra});
const store = (orders: Order[] = []) => ({seller, orders, syncedAt: now});
const base: R[] = [
  {id: "S1", type: "Satış", amount: "1.200,00", basis: "Brüt", order: "100", pkg: "P1"},
  {id: "R1", type: "İade", amount: "-200,00", basis: "Brüt", order: "100", pkg: "P1"},
  {id: "C1", type: "Komisyon", amount: "-120,00", order: "100", pkg: "P1"},
  {id: "K1", type: "Kargo", amount: "-50,00", order: "100", pkg: "P1"},
  {id: "D1", type: "Diğer kesinti", amount: "-30,00"},
  {id: "PAY", type: "Ödeme", amount: "800,00", related: "05.12.2026"},
];
function view(rows: R[], bank: Record<string, BankEntry> = {}, orders: Order[] = [order("P1", "100")]) {
  const parsed = parseSettlement(csv(rows));
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  return reconcile(parsed as Extract<typeof parsed, {ok: true}>, store(orders), bank);
}
const po = (v: ReturnType<typeof view>, id = "PO-1") => v.orders.find(o => o.id === id)!;

test("₺1.200 − ₺200 − ₺120 − ₺50 − ₺30 = ₺800; Trendyol ₺800, banka ₺790 → −₺10,00 Tutar farklı; boş → Tahsilat teyidi; ₺800 → Mutabık; 0 boş değil", () => {
  const cases: [BankEntry | undefined, string, number | null][] = [
    [{amount: "790,00", date: "2026-12-05"}, "different", -1000],
    [undefined, "confirm", null],
    [{amount: "", date: ""}, "confirm", null],
    [{amount: "800", date: "2026-12-05"}, "reconciled", 0],
    [{amount: "0", date: ""}, "different", -80000],
  ];
  for (const [entry, status, diff] of cases) {
    const p = po(view(base, entry ? {"PO-1": entry} : {}));
    assert.deepEqual(p.breakdown, {sale: 120000, return: -20000, commission: -12000, shipping: -5000, other: -3000});
    assert.equal(p.net, 80000);
    assert.equal(p.notice, 80000);
    assert.equal(p.statementDiff, 0);
    assert.equal(p.paymentDiff, diff, JSON.stringify(entry));
    assert.equal(p.status, status, JSON.stringify(entry));
    assert.equal(p.complete, true);
  }
  assert.equal(po(view(base, {"PO-1": {amount: "0", date: ""}})).bank, 0, "fiilî sıfır boş sayılmaz");
});

test("ödeme bildirimi ve ekstre neti ayrışırsa Tutar farklı; bildirim yoksa kesin mutabakat yok; bekleyen ödeme", () => {
  const p = po(view(base.map(r => r.id === "PAY" ? {...r, amount: "810,00"} : r), {"PO-1": {amount: "810", date: ""}}));
  assert.deepEqual([p.statementDiff, p.paymentDiff, p.status], [1000, 0, "different"]);
  const none = po(view(base.filter(r => r.id !== "PAY"), {"PO-1": {amount: "800", date: ""}}));
  assert.deepEqual([none.notice, none.net, none.status], [null, null, "review"]);
  assert.match(none.reasons.join(" "), /ödeme bildirimi/);
  const waiting = po(view(base.filter(r => r.id !== "PAY").map(r => ({...r, status: "Bekliyor"}))));
  assert.equal(waiting.status, "waiting");
  assert.equal(waiting.net, 80000);
  assert.equal(waiting.paymentStatus, "waiting");
});

test("birebir tekrar toplamı değiştirmez; aynı kimlikte farklı tutar çelişki ve kısmi kapsam; bilinmeyen tür geçersiz ve kısmi", () => {
  const dup = view([...base, base[3]], {"PO-1": {amount: "800", date: ""}});
  assert.deepEqual([po(dup).net, po(dup).status, dup.counts.duplicates], [80000, "reconciled", 1]);
  assert.match(po(dup).lines.find(l => l.id === "K1")!.note, /bir kez/);
  const conflict = view([...base, {...base[3], amount: "-55,00"}], {"PO-1": {amount: "800", date: ""}});
  assert.deepEqual([po(conflict).net, po(conflict).status, po(conflict).complete, conflict.conflicts], [null, "review", false, ["K1"]]);
  assert.equal(po(conflict).known, 85000, "çelişen K1 satırları hesaba girmez");
  assert.equal(conflict.excluded.filter(e => e.id === "K1").length, 2);
  const unknown = view([...base, {id: "X1", type: "Reklam", amount: "-10,00"}]);
  assert.equal(unknown.invalid.length, 1);
  assert.match(unknown.invalid[0].reason, /Bilinmeyen işlem türü/);
  assert.deepEqual([po(unknown).net, po(unknown).status], [null, "review"]);
});

test("ödeme bildirimi ve daha önce netleştirilmiş komisyon bir kez; esası belirsiz satışta kesin net yok", () => {
  const rows: R[] = [
    {id: "S1", type: "Satış", amount: "1.080,00", basis: "Komisyon düşülmüş", order: "100", pkg: "P1"},
    {id: "C1", type: "Komisyon", amount: "-120,00", order: "100", pkg: "P1"},
    {id: "K1", type: "Kargo", amount: "-50,00", order: "100", pkg: "P1"},
    {id: "PAY", type: "Ödeme", amount: "1.030,00"},
  ];
  const p = po(view(rows, {"PO-1": {amount: "1030", date: ""}}));
  assert.deepEqual([p.net, p.breakdown.commission, p.status], [103000, 0, "reconciled"]);
  assert.equal(p.lines.find(l => l.id === "C1")!.counted, null);
  assert.equal(p.lines.find(l => l.id === "PAY")!.counted, null, "ödeme bildirimi nete eklenmez");
  const unclear = po(view(rows.map(r => r.id === "S1" ? {...r, basis: "Belirsiz"} : r)));
  assert.deepEqual([unclear.net, unclear.status], [null, "review"]);
  assert.match(unclear.reasons.join(" "), /esası belirsiz/);
  // Komisyon satırı hem net hem brüt satışla ilişkiliyse belirsiz.
  const mixed = po(view([...rows, {id: "S2", type: "Satış", amount: "100", basis: "Brüt", order: "100", pkg: "P1"}]));
  assert.equal(mixed.net, null);
});

test("başka mağaza ve başka para birimi kapsam dışı; ödeme emri kısmi; hiç eşleşmeyen dosya ayrı listelenir", () => {
  const v = view([...base, {id: "U1", type: "Satış", amount: "10", basis: "Brüt", cur: "USD"}, {id: "O1", type: "Satış", amount: "10", basis: "Brüt", seller: "999"}],
    {"PO-1": {amount: "800", date: ""}});
  assert.deepEqual(v.excluded.map(e => e.id).sort(), ["O1", "U1"]);
  assert.match(v.excluded.find(e => e.id === "U1")!.reason, /USD/);
  assert.match(v.excluded.find(e => e.id === "O1")!.reason, /Başka mağaza/);
  assert.equal(po(v).known, 80000);
  assert.equal(po(v).net, null);
  assert.notEqual(po(v).status, "reconciled");
});

test("sipariş eşleşmesi: paket önce; çelişen paket ve çok paketli sipariş atanmaz; başka mağaza/para birimi aday değil; eski sipariş", () => {
  const orders = [order("P1", "100"), order("P2", "200"), order("P3", "200"), order("P9", "300", {currency: "USD"}), order("P8", "400", {channel: "hepsiburada"})];
  const cov = now - 14 * 86_400_000, at = now;
  assert.equal(matchOrder({order: "100", package: "P1", at}, orders, cov).state, "matched");
  assert.equal(matchOrder({order: "", package: "P2", at}, orders, cov).state, "matched");
  assert.equal(matchOrder({order: "100", package: "", at}, orders, cov).state, "matched");
  const c = matchOrder({order: "999", package: "P1", at}, orders, cov);
  assert.equal(c.state, "conflict");
  assert.equal(matchOrder({order: "200", package: "", at}, orders, cov).state, "conflict", "iki paketli sipariş");
  // reconcile aday listesi yalnız Trendyol + TRY.
  const v = view([...base, {id: "S9", type: "Satış", amount: "1", basis: "Brüt", order: "300"}, {id: "S8", type: "Satış", amount: "1", basis: "Brüt", order: "400"},
    {id: "S7", type: "Satış", amount: "1", basis: "Brüt", order: "500", date: "01.10.2026"}], {}, orders);
  const line = (id: string) => po(v).lines.find(l => l.id === id)!;
  assert.equal(line("S9").match.state, "missing", "USD kayıt aday değil");
  assert.equal(line("S8").match.state, "missing", "başka mağaza aday değil");
  assert.deepEqual(line("S7").match, {state: "missing", old: true});
  assert.equal(line("D1").match.state, "none");
  // Panelde bulunamayan sipariş ödeme emri toplamını silmez.
  const lost = po(view(base, {"PO-1": {amount: "800", date: ""}}, []));
  assert.deepEqual([lost.net, lost.status], [80000, "reconciled"]);
  assert.equal(lost.lines.filter(l => l.match.state === "missing").length, 4);
});

test("CSV sözleşmesi: başlık, tarih, tutar, para birimi, kimlik, UTF-8 ve şablon/örnek gidiş-dönüşü", () => {
  assert.deepEqual(["1.200,00", "1200,00", "1200.00", "-200", "−200,00", "₺1.200", "1 200,50", "0", "1.234.567,89", "12,5"].map(parseAmount),
    [120000, 120000, 120000, -20000, -20000, 120000, 120050, 0, 123456789, 1250]);
  assert.deepEqual(["1,234", "12,345,67", "abc", "", "1.2.3", "1,999", "--5"].map(parseAmount), [null, null, null, null, null, null, null]);
  assert.equal(parseDate("31.12.2026 23:59"), Date.UTC(2026, 11, 31, 20, 59));
  assert.equal(parseDate("2026-12-01"), Date.UTC(2026, 10, 30, 21, 0));
  assert.equal(parseDate("31.02.2026"), null);
  const missing = parseSettlement("Satıcı kimliği;İşlem kimliği\r\n1;2");
  assert.equal(missing.ok, false);
  assert.match((missing as {error: string}).error, /Geçersiz başlık/);
  const bad = parseSettlement(csv([{id: "A", type: "Satış", amount: "x"}, {id: "B", type: "Satış", amount: "1", date: "32.01.2026"},
    {id: "C", type: "Satış", amount: "1", cur: "TL"}, {id: "1,23457E+11", type: "Satış", amount: "1"}, {id: "D", type: "İade", amount: "5"}]));
  assert.equal(bad.ok, true);
  const reasons = (bad as Extract<typeof bad, {ok: true}>).invalid.map(i => i.reason).join(" | ");
  for (const p of [/Tutar geçersiz/, /tarihi geçersiz/, /Para birimi geçersiz/, /Excel tarafından sayıya/, /İade tutarı eksi/]) assert.match(reasons, p);
  // Bilinmeyen sütunlar (ör. müşteri alanları) yok sayılır; isteğe bağlı sütunlar eksik olabilir; virgül ayırıcı.
  const minimal = parseSettlement("Şablon sürümü,Satıcı kimliği,İşlem kimliği,İşlem tarihi,İşlem türü,Para birimi,Tutar,Müşteri adı\n1,123456,T1,01.12.2026,Ödeme,TRY,\"1.000,00\",Ad Soyad");
  assert.equal(minimal.ok, true);
  const m = minimal as Extract<typeof minimal, {ok: true}>;
  assert.equal(m.rows[0].amount, 100000);
  assert.equal(JSON.stringify(m).includes("Ad Soyad"), false);
  assert.equal(decodeSettlement(new Uint8Array([0x49, 0xfe, 0x6c])).ok, false, "Windows-1254 ‘ş’ geçersiz UTF-8");
  assert.equal(decodeSettlement(new TextEncoder().encode("ş")).ok, true);
  // Şablon ve örnek: csvText (BOM, ;, Excel kesme işareti) ile yazılan dosya aynı ayrıştırıcıdan geçer.
  const template = parseSettlement(settlementTemplate());
  assert.deepEqual(template.ok && template.total, 0);
  const sample = parseSettlement(settlementSample(seller));
  assert.equal(sample.ok, true);
  const s = sample as Extract<typeof sample, {ok: true}>;
  assert.deepEqual([s.total, s.rows.length, s.invalid.length], [15, 15, 0]);
  const v = reconcile(s, store([]), {"HK-1001": {amount: "790,00", date: ""}});
  const by = (id: string) => v.orders.find(o => o.id === id)!;
  assert.deepEqual([by("HK-1001").net, by("HK-1001").notice, by("HK-1001").paymentDiff, by("HK-1001").status], [80000, 80000, -1000, "different"]);
  assert.equal(by("HK-1002").status, "waiting");
  assert.deepEqual([by("HK-1003").net, by("HK-1003").notice, by("HK-1003").status, v.counts.duplicates], [83500, 83500, "confirm", 1]);
});

// ── PR #51 inceleme regresyonları ───────────────────────────────────────────────────────────────────────────────
test("4808122899: boş tutar esası hücresi ve dosyada olmayan esas sütunu belirsizdir; kesin net ve Mutabık yok", () => {
  const rows: R[] = [
    {id: "S1", type: "Satış", amount: "1.080,00", basis: "", order: "100", pkg: "P1"},
    {id: "C1", type: "Komisyon", amount: "-120,00", order: "100", pkg: "P1"},
    {id: "PAY", type: "Ödeme", amount: "960,00"},
  ];
  const empty = po(view(rows, {"PO-1": {amount: "960", date: ""}}));
  assert.deepEqual([empty.net, empty.status], [null, "review"]);
  assert.match(empty.reasons.join(" "), /S1: tutar esası belirsiz \(hücre boş\)/);
  // Başlıkta Tutar esası sütunu hiç yok.
  const cols = settlementColumns.filter(c => c.key !== "basis").map(c => c.title).join(";");
  const text = [cols, `1;${seller};S1;01.12.2026;Satış;TRY;1.080,00;100;P1;PO-1;Ödendi;`, `1;${seller};C1;01.12.2026;Komisyon;TRY;-120,00;100;P1;PO-1;Ödendi;`,
    `1;${seller};PAY;01.12.2026;Ödeme;TRY;960,00;;;PO-1;Ödendi;`].join("\r\n");
  const parsed = parseSettlement(text);
  assert.equal(parsed.ok, true);
  const absent = po(reconcile(parsed as Extract<typeof parsed, {ok: true}>, store([order("P1", "100")]), {"PO-1": {amount: "960", date: ""}}));
  assert.deepEqual([absent.net, absent.status], [null, "review"]);
  assert.match(absent.reasons.join(" "), /Tutar esası sütunu dosyada yok/);
  // Açık esasla aynı dosya kesin sonuç verir.
  const explicit = po(view(rows.map(r => r.id === "S1" ? {...r, basis: "Brüt"} : r), {"PO-1": {amount: "960", date: ""}}));
  assert.deepEqual([explicit.net, explicit.status], [96000, "reconciled"]);
});

test("4808122907: paket ve sipariş no ayrı alanlar; sipariş düzeyindeki komisyon tek paketli net satışta ikinci kez düşülmez, çok paket/karışık esasta net yok", () => {
  const rows: R[] = [
    {id: "S1", type: "Satış", amount: "1.080,00", basis: "Komisyon düşülmüş", order: "100", pkg: "P1"},
    {id: "C1", type: "Komisyon", amount: "-120,00", order: "100"},
    {id: "PAY", type: "Ödeme", amount: "1.080,00"},
  ];
  const single = po(view(rows, {"PO-1": {amount: "1080", date: ""}}));
  assert.deepEqual([single.net, single.statementDiff, single.status], [108000, 0, "reconciled"]);
  assert.equal(single.lines.find(l => l.id === "C1")!.counted, null);
  // Aynı sipariş, iki paket: komisyon hangi pakete ait belli değil.
  const multi = po(view([...rows, {id: "S2", type: "Satış", amount: "500,00", basis: "Komisyon düşülmüş", order: "100", pkg: "P2"}],
    {"PO-1": {amount: "1080", date: ""}}, [order("P1", "100"), order("P2", "100")]));
  assert.deepEqual([multi.net, multi.status], [null, "review"]);
  assert.match(multi.reasons.join(" "), /birden çok paket/);
  // Aynı siparişte karışık esas.
  const mixed = po(view([...rows, {id: "S3", type: "Satış", amount: "500,00", basis: "Brüt", order: "100", pkg: "P1"}], {"PO-1": {amount: "1080", date: ""}}));
  assert.deepEqual([mixed.net, mixed.status], [null, "review"]);
  // Paket kimliği olan komisyon başka paketin net satışını etkilemez; brüt satışın komisyonu sayılır.
  const other = po(view([
    {id: "S1", type: "Satış", amount: "1.200,00", basis: "Brüt", order: "100", pkg: "P1"},
    {id: "C1", type: "Komisyon", amount: "-120,00", order: "100", pkg: "P1"},
    {id: "S2", type: "Satış", amount: "450,00", basis: "Komisyon düşülmüş", order: "200", pkg: "P9"},
    {id: "PAY", type: "Ödeme", amount: "1.530,00"},
  ], {"PO-1": {amount: "1530", date: ""}}));
  assert.deepEqual([other.net, other.status], [153000, "reconciled"]);
});

test("4808122913: yalnız ödeme bildirimi olan grupta ekstre neti ve farkı —; açık ₺0,00 hareket doğrulanmış sıfırdır", () => {
  const only = po(view([{id: "PAY", type: "Ödeme", amount: "800,00"}], {"PO-1": {amount: "800", date: ""}}));
  assert.deepEqual([only.net, only.statementDiff, only.status], [null, null, "review"]);
  assert.match(only.reasons.join(" "), /geçerli ekstre hareketi yok/);
  const zero = po(view([{id: "PAY", type: "Ödeme", amount: "0"}], {"PO-1": {amount: "0", date: ""}}));
  assert.deepEqual([zero.net, zero.status], [null, "review"], "sıfır bildirim ve sıfır banka hareketsiz Mutabık olmaz");
  const explicit = po(view([{id: "K0", type: "Kargo", amount: "0,00"}, {id: "PAY", type: "Ödeme", amount: "0"}], {"PO-1": {amount: "0", date: ""}}));
  assert.deepEqual([explicit.net, explicit.statementDiff, explicit.status], [0, 0, "reconciled"]);
});

test("4808122917: kapanmayan veya bozuk tırnak dosya hatasıdır; geçerli çok satırlı ve çift tırnaklı hücre korunur", () => {
  const lines = csv(base).split("\r\n");
  // Ödeme satırının ek sütununda açık tırnak; sonraki kargo satırı yutulmamalı.
  const broken = [lines[0], lines[1], lines[6] + ';"not', `1;${seller};K9;01.12.2026;Kargo;TRY;-50,00;;;;PO-1;Ödendi;`].join("\r\n");
  const r = parseSettlement(broken);
  assert.equal(r.ok, false);
  assert.match((r as {error: string}).error, /Satır 3: kapanmayan tırnak/);
  const junk = parseSettlement([lines[0], `1;${seller};"T1"x;01.12.2026;Ödeme;TRY;1;;;;PO-1;Ödendi;`].join("\r\n"));
  assert.equal(junk.ok, false);
  assert.match((junk as {error: string}).error, /Satır 2: kapanış tırnağından sonra/);
  const valid = parseSettlement([head + ";Açıklama", `1;${seller};T1;01.12.2026;Ödeme;TRY;"1.000,00";;;;PO-1;Ödendi;;"çok\r\nsatırlı ""not"""`,
    `1;${seller};K1;01.12.2026;Kargo;TRY;-50,00;;;;PO-1;Ödendi;;`].join("\r\n"));
  assert.equal(valid.ok, true);
  assert.deepEqual((valid as Extract<typeof valid, {ok: true}>).rows.map(x => [x.id, x.amount]), [["T1", 100000], ["K1", -5000]]);
});

test("4808122929: Hakediş açıkken mağaza aktarımı yenilense de rapor (pin) yüklemesi yok; Kârlılık/Satış satırları ve kokpit girişi korunur", async () => {
  const {reportLoadDue} = await import("../app/management/report-data");
  const a = [{}], b = [{}];
  // Menüden açılış: Kârlılık ilk yüklemede pin.
  assert.equal(reportLoadDue("karlilik", null, {attempt: 0, connections: a, mode: "pin"}), true);
  const loaded = {attempt: 0, connections: a, mode: "pin" as const};
  // Aynı girdilerle Hakediş'e geçiş ve geri dönüş yeniden yüklemez.
  assert.equal(reportLoadDue("hakedis", loaded, loaded), false);
  assert.equal(reportLoadDue("karlilik", loaded, {...loaded}), false);
  // Hakediş açıkken bağlantılar yenilendi (yeni dizi): yükleme yok.
  assert.equal(reportLoadDue("hakedis", loaded, {attempt: 0, connections: b, mode: "pin"}), false);
  // Kârlılık veya Satış satırlarına dönülünce bir kez yüklenir (mevcut davranış).
  assert.equal(reportLoadDue("karlilik", loaded, {attempt: 0, connections: b, mode: "pin"}), true);
  assert.equal(reportLoadDue("satirlar", loaded, {attempt: 0, connections: b, mode: "pin"}), true);
  // Kârlılık'ta bağlantı yenilemesi ve "Yenile" (attempt) yine yükler.
  assert.equal(reportLoadDue("karlilik", loaded, {attempt: 1, connections: a, mode: "pin"}), true);
  // Kokpitten açılış: Satış satırları salt okunur yol; mod değişimi yükler.
  assert.equal(reportLoadDue("satirlar", null, {attempt: 0, connections: a, mode: "read"}), true);
  assert.equal(reportLoadDue("satirlar", loaded, {attempt: 0, connections: a, mode: "read"}), true);
  assert.equal(reportLoadDue("hakedis", {attempt: 0, connections: a, mode: "read"}, {attempt: 0, connections: b, mode: "read"}), false);
});
