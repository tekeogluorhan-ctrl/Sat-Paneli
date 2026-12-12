// Yönetim Raporu → Satış Satırları (#44). Her satır, içe aktarılan bir sipariş/paketin bir ürün satırıdır.
// Hesap mevcut rapor kurallarını yeniden kullanır: kargo paylaştırması, maliyet seçimi ve net satış `reportRows`'tan,
// komisyon `commissionReview`/doğrulanmış kesintiden, iptal/iade/bekleyen ayrımı sipariş kârı politikasından gelir.
// Tutarlar siparişin para biriminde, KDV hariç, iki ondalık ölçekte tam sayıdır (kuruş). Bilinmeyen tutar null kalır;
// doğrulanmış sıfır 0'dır. Para birimleri hiçbir toplamda birleştirilmez.
import { commissionKey, commissionReview, commissionSnapshot, sampleCommissionRules, selectCommissionRule, type CommissionResult } from "./commission";
import { dateFloor, lineKey, managementDemo, reportRows, type ReportEntry, type SalesLine, type Shipment } from "./management";
import { day, startOfDay, storeKey, type Connected, type Product, type SalesChannel, type Status } from "./model";
import type { DirectPanel } from "./direct-sale";
import { stockReportEntries } from "./stock-view";
import { initialOrderProfit } from "./order-profit";

export type LineState = "sale" | "partial" | "returned" | "cancelled" | "pending";
export type LineCommission = "verified" | "rule" | "direct" | "missing" | "zero";
export type SalesLineRow = {
  /** Kanal + mağaza + para birimi + sipariş/paket + satır. SKU veya sipariş numarası tek başına anahtar değildir. */
  key: string;
  shipment: Shipment; line: SalesLine;
  state: LineState;
  invoice: string | null; tracking: string | null;
  units: number | null; unitSale: number | null; sales: number | null;
  unitCost: number | null; cost: number | null;
  commission: number | null; commissionSource: LineCommission; commissionNote?: string;
  shipping: number | null;
  profit: number | null;
  /** Komisyon orandan hesaplandı; kâr da tahminidir. */
  estimated: boolean;
  profitNote?: string;
  /**
   * Doğrulama sorunu (#46): "currency" satır para birimi siparişten farklı; "mixed-package" pakette farklı para birimli
   * satır olduğu için ortak kargo payı doğrulanamadı; "shipping-conflict" kargo kaydı var ama paket ve satır tutarları
   * çelişiyor (`reportRows` doğrulaması kargoyu düşürdü); "revision" komisyon sonucu farklı bir satış sürümüne ait.
   * Bu satırlar sırf tutarları boş diye gider kuyruğuna girmez; kâr kapsamında hesaplanamayan satır olarak kalır.
   */
  issue?: "currency" | "mixed-package" | "shipping-conflict" | "revision";
};
export type SalesLineInput = {
  shipments: Shipment[]; products: Product[]; entries: ReportEntry[];
  /** Satırın komisyon sonucu (doğrulanmış kesinti veya kural). Elden satışta kullanılmaz. */
  commission: (shipment: Shipment, line: SalesLine) => CommissionResult | undefined;
};
export type SalesLineReport = {
  rows: SalesLineRow[];
  /** Ürün satırı olmayan eski veya eksik aktarım kayıtları: tabloda satırları yoktur, kapsam uyarısı gösterilir. */
  withoutLines: Shipment[];
};

export const perUnit = (amount: number | null, units: number | null) =>
  amount === null || units === null || units <= 0 ? null : Math.sign(amount) * Math.round(Math.abs(amount) / units);

/**
 * Takip numarası yalnızca adaptörün doğrulanmış alanından (`Order.trackingNumber`) gelir; `parcel` (n11 kampanya kodu,
 * Hepsiburada barkodu) kullanılmaz. Aynı mağazada birden çok pakete ait görünen numara belirsizdir ve gösterilmez.
 */
function trackingNumbers(shipments: Shipment[]) {
  const owners = new Map<string, Set<string>>();
  const keyOf = (s: Shipment) => JSON.stringify([s.channel, s.account, s.trackingNumber?.trim()]);
  for (const s of shipments) {
    if (!s.trackingNumber?.trim()) continue;
    const set = owners.get(keyOf(s)) ?? new Set<string>();
    set.add(s.id); owners.set(keyOf(s), set);
  }
  return (s: Shipment) => !s.trackingNumber?.trim() ? null : owners.get(keyOf(s))!.size === 1 ? s.trackingNumber.trim() : null;
}

function base(s: Shipment, l: SalesLine, tracking: (s: Shipment) => string | null): Omit<SalesLineRow, "state" | "unitCost" | "cost" | "commission" | "commissionSource" | "shipping" | "profit" | "estimated"> {
  const units = l.units, sales = l.sales;
  return {key: commissionKey(s, l), shipment: s, line: l, invoice: s.invoiceNumber?.trim() || null, tracking: tracking(s),
    units, sales, unitSale: perUnit(sales, units)};
}

/**
 * Satış satırlarını bir kez, filtreleme ve sayfalamadan önce üretir. Kargo paylaştırması paket genelinde yapıldığı için
 * ürün, arama veya sayfa filtresi satırın kargo payını ve kârını değiştirmez.
 */
export function salesLineReport({shipments, products, entries, commission}: SalesLineInput): SalesLineReport {
  const tracking = trackingNumbers(shipments);
  const rows: SalesLineRow[] = [], withoutLines: Shipment[] = [];
  const priced = new Map(reportRows(shipments.filter(s => s.status !== "cancelled" && s.status !== "pending"), products, entries)
    .map(r => [commissionKey(r.shipment, r.line), r]));
  for (const s of shipments) {
    const lines = s.lines ?? [];
    if (!lines.length) { withoutLines.push(s); continue; }
    const policy = initialOrderProfit(s).source;
    for (const l of lines) {
      const common = base(s, l, tracking);
      if (policy === "cancelled") {
        rows.push({...common, state: "cancelled", unitCost: null, cost: 0, commission: 0, commissionSource: "zero",
          shipping: 0, profit: 0, estimated: false, profitNote: "İptal: kâr/zarar etkisi yok"});
        continue;
      }
      if (policy === "pending") {
        // Onay bekleyen kalem kimliğiyle tabloda kalır; gerçekleşmiş adet ve satış değildir, toplama girmez.
        rows.push({...common, units: null, sales: null, unitSale: null, state: "pending", unitCost: null, cost: null, commission: null,
          commissionSource: "missing", commissionNote: "Sipariş onay bekliyor", shipping: null, profit: null, estimated: false,
          profitNote: "Onay bekliyor: gerçekleşmiş satış yok"});
        continue;
      }
      const r = priced.get(common.key);
      if (l.currency && l.currency !== s.currency) {
        // Para birimi siparişinkiyle aynı olmayan satırın tutarları doğrulanamaz: hücrede ve dip toplamda yer almaz.
        rows.push({...common, sales: null, unitSale: null, state: policy === "returned" ? "returned" : l.units !== null && l.units < l.ordered ? "partial" : "sale",
          unitCost: null, cost: null, commission: null, commissionSource: "missing", commissionNote: "Para birimi doğrulanamadı",
          shipping: null, profit: null, estimated: false, profitNote: "Satır para birimi (" + l.currency + ") siparişten farklı", issue: "currency"});
        continue;
      }
      // Pakette para birimi farklı bir satır varsa ortak kargo paylaştırması karışık tutarlarla yapılmıştır; ortak pay
      // kullanılmaz. Satıra doğrudan girilen kargo ise yalnızca `reportRows` gider doğrulamasından geçtiyse kullanılır:
      // satır giderleri paket kargosunu aşıyorsa (veya paket tamamen satırlara dağıtılamıyorsa) `reportRows` doğrudan
      // tutarı düşürür ve satırın kargosu null olur. Doğrudan kaydı olan satırda `reportRows` kargosu ya doğrulanmış
      // doğrudan tutardır ya da null'dır; ortak paydan gelmez.
      const mixed = lines.some(x => x.currency && x.currency !== s.currency);
      const hasLineFreight = mixed && entries.some(e => e.kind === "freight-line" && e.channel === s.channel && e.account === s.account &&
        e.currency === s.currency && e.key === lineKey(s.id, l.id));
      const shipping = mixed ? (hasLineFreight ? r?.shipping ?? null : null) : r?.shipping ?? null;
      // Kargo kaydı (paket veya bu satır) olduğu hâlde kargo null ise tutarlar çelişiyordur: gider eksiği değil, doğrulama sorunu.
      const recorded = (kind: "freight" | "freight-line", key: string) => entries.some(e => e.kind === kind && e.key === key &&
        e.channel === s.channel && e.account === s.account && e.currency === s.currency);
      const conflict = !mixed && s.channel !== "manual" && shipping === null &&
        (recorded("freight", s.id) || recorded("freight-line", lineKey(s.id, l.id)));
      const sales = r?.line.sales ?? l.sales;
      const shared = {...common, sales, unitSale: perUnit(sales, l.units), unitCost: r?.unitCost ?? null, cost: r?.cost ?? null, shipping,
        ...(mixed ? {issue: "mixed-package" as const} : conflict ? {issue: "shipping-conflict" as const} : {})};
      const conflictNote = "Kargo kaydı doğrulanamadı: paket ve satır kargo tutarları çelişiyor";
      // Komisyon sonucu başka bir satış sürümü için hesaplandıysa (mağaza aktarımı değişti) uygulanmaz; kâr boş kalır.
      const raw = s.channel === "manual" ? undefined : commission(s, l);
      const outdated = !!raw?.snapshot && raw.snapshot !== commissionSnapshot(s, l);
      if (outdated) {
        rows.push({...shared, ...(policy === "returned" ? {units: 0, sales: 0, unitSale: null, cost: 0, state: "returned" as const}
          : {state: l.units !== null && l.units < l.ordered ? "partial" as const : "sale" as const}),
          commission: null, commissionSource: "missing", commissionNote: "Komisyon farklı bir aktarım sürümüne ait", profit: null, estimated: false,
          profitNote: "Mağaza verisi değişti; kâr güncel aktarımla yeniden okunmalı", issue: "revision"});
        continue;
      }
      if (policy === "returned") {
        // Mevcut politika: tam iadede net adet, net satış ve maliyet sıfırdır; zarar yalnızca doğrulanmış satıcı kargo
        // payıdır. Kanal kalemi pozitif adet taşısa da (ör. Shopify currentQuantity) iade satırı satış sayılmaz.
        const result = raw;
        rows.push({...shared, units: 0, sales: 0, unitSale: null, cost: 0, state: "returned",
          commission: s.channel === "manual" ? 0 : result?.amount ?? null,
          commissionSource: s.channel === "manual" ? "direct" : result?.amount == null ? "missing" : result.source === "verified" ? "verified" : "rule",
          commissionNote: result?.amount == null ? result?.reason : undefined,
          profit: shipping === null ? null : shipping === 0 ? 0 : -shipping, estimated: false,
          profitNote: shipping === null ? (conflict ? conflictNote : "İade: satıcı kargo payı doğrulanmadı") : "İade: satıcı kargo payı"});
        continue;
      }
      let amount: number | null, source: LineCommission, note: string | undefined;
      if (s.channel === "manual") { amount = 0; source = "direct"; }
      else {
        const result = raw;
        const cancelledLine = l.ordered === 0 && l.units === 0 && l.sales === 0 && !l.commissionAdjusted;
        amount = result?.amount ?? (cancelledLine ? 0 : null);
        source = result?.amount != null ? (result.source === "verified" ? "verified" : result.source === "direct" ? "direct" : "rule")
          : cancelledLine ? "zero" : "missing";
        note = result?.amount == null && !cancelledLine ? result?.reason ?? "Komisyon eksik" : undefined;
      }
      const state: LineState = l.units !== null && l.units < l.ordered ? "partial" : "sale";
      const profit = !r || r.profit === null || amount === null || shipping === null ? null
        : (mixed ? (sales ?? 0) - (r.cost ?? 0) - shipping : r.profit) - amount;
      rows.push({...shared, state, commission: amount, commissionSource: source, commissionNote: note,
        profit: profit !== null && Number.isSafeInteger(profit) ? profit : null, estimated: profit !== null && source === "rule",
        profitNote: profit === null ? (mixed && shipping === null ? "Pakette farklı para birimli satır var; kargo payı doğrulanamadı"
          : conflict ? conflictNote : "Eksik veri") : undefined});
    }
  }
  rows.sort((a, b) => b.shipment.at - a.shipment.at || a.shipment.number.localeCompare(b.shipment.number, "tr")
    || a.key.localeCompare(b.key));
  return {rows, withoutLines};
}

export type SalesLineFilter = {
  start: number; end: number; channel: SalesChannel | "all"; store: string; currency: string; status: Status | "all"; query: string;
};
const fold = (s: string) => s.trim().toLocaleLowerCase("tr");
/** Tarih aralığı Türkiye saatine göre [start, end) — `end` bitiş gününün ertesi gece yarısıdır. */
export function filterSalesLines(rows: SalesLineRow[], f: SalesLineFilter) {
  const q = fold(f.query);
  return rows.filter(r => {
    const s = r.shipment;
    return s.at >= f.start && s.at < f.end && s.currency === f.currency &&
      (f.channel === "all" || s.channel === f.channel) && (f.store === "all" || storeKey(s.channel, s.account) === f.store) &&
      (f.status === "all" || s.status === f.status) &&
      (!q || [r.line.name, r.line.sku, s.number].some(v => fold(v ?? "").includes(q)));
  });
}
export const salesLineRange = (start: string, end: string) => ({start: dateFloor(start), end: dateFloor(end) + day});

type Known = {amount: number; known: number};
export type SalesLineTotals = {
  count: number; units: Known; sales: Known; cost: Known; commission: Known; shipping: Known; profit: Known; estimated: number;
};
/** Filtrelenmiş bütün satırların (tüm sayfaların) bilinen tutar toplamı. Tek para birimindeki satırlar verilmelidir. */
export function salesLineTotals(rows: SalesLineRow[]): SalesLineTotals {
  const known = (): Known => ({amount: 0, known: 0});
  const t = {count: rows.length, units: known(), sales: known(), cost: known(), commission: known(), shipping: known(), profit: known(), estimated: 0};
  const add = (k: Known, v: number | null) => { if (v !== null) { k.amount += v; k.known++; } };
  if (new Set(rows.map(r => r.shipment.currency)).size > 1) throw new Error("Farklı para birimleri birleştirilemez.");
  for (const r of rows) {
    add(t.units, r.units); add(t.sales, r.sales); add(t.cost, r.cost); add(t.commission, r.commission);
    add(t.shipping, r.shipping); add(t.profit, r.profit);
    if (r.profit !== null && r.estimated) t.estimated++;
  }
  return t;
}

/**
 * Kârlılık özeti (#84): kokpitle aynı kâr kapsamındaki satırlardan (`focusSalesLines(…, "coverage")`) tek "Net kâr".
 * Döküm yalnız kârı hesaplanan satırları toplar, böylece Net satış − ürün maliyeti − satıcı kargosu − komisyon = Net kâr
 * tam tutar. Tam iadede komisyon kâra girmez (satır kuralı), dökümde de düşülmez. Tek para birimindeki satırlar verilmelidir.
 */
export function profitSummary(rows: SalesLineRow[]) {
  const scoped = focusSalesLines(rows, "coverage"), totals = salesLineTotals(scoped);
  const breakdown = {sales: 0, cost: 0, shipping: 0, commission: 0, profit: 0};
  for (const r of scoped) {
    if (r.profit === null) continue;
    const returned = r.state === "returned";
    breakdown.sales += r.sales ?? 0; breakdown.cost += r.cost ?? 0; breakdown.shipping += r.shipping ?? 0;
    breakdown.commission += returned ? 0 : r.commission ?? 0; breakdown.profit += r.profit;
  }
  const computed = totals.profit.known;
  return {totals, computed, total: totals.count, estimated: totals.estimated, net: computed ? breakdown.profit : null,
    margin: computed && breakdown.sales > 0 ? 100 * breakdown.profit / breakdown.sales : null, breakdown};
}

// ── Genel Bakış kokpiti (#46) ──────────────────────────────────────────────────────────────────────────────────
// Kokpit kartları ve kartın açtığı Satış Satırları listesi aynı satır kümesinden hesaplanır: `salesLineReport` (kargo
// payı filtreden önce) → `filterSalesLines` (dönem, para birimi, mağaza) → `focusSalesLines` (kapsam) → `salesLineTotals`.

export type ExpenseKind = "cost" | "shipping" | "commission";
export const expenseNames: Record<ExpenseKind, string> = {cost: "Alış maliyeti", shipping: "Satıcı kargosu", commission: "Komisyon"};
/**
 * Satırın tamamlanabilir eksik giderleri. Bekleyen ve iptal kalemler, para birimi doğrulanamayan satırlar ve elden
 * satışın kargo/komisyonu kuyruğa girmez. Tam iadede yalnızca doğrulanmış kargo payı izlenir. Karışık para birimli
 * paketteki ortak kargo payı doğrulama sorunudur, eksik gider sayılmaz.
 */
export function missingExpenses(row: SalesLineRow): ExpenseKind[] {
  if (row.state === "pending" || row.state === "cancelled" || row.issue === "currency" || row.issue === "revision") return [];
  const marketplace = row.shipment.channel !== "manual";
  // Yalnızca kargo kaydı hiç yoksa eksik gider; çelişkili kayıt ve karışık paket doğrulama sorunudur.
  const shipping = marketplace && row.shipping === null && row.issue === undefined;
  if (row.state === "returned") return shipping ? ["shipping"] : [];
  const missing: ExpenseKind[] = [];
  if (row.cost === null) missing.push("cost");
  if (shipping) missing.push("shipping");
  if (marketplace && row.commission === null && row.sales !== null) missing.push("commission");
  return missing;
}

export const salesLineFocuses = {
  all: "Tüm satırlar",
  coverage: "Kâr kapsamı",
  loss: "Zarar eden satırlar",
  missing: "Eksik gideri olanlar",
  "missing-cost": "Eksik alış maliyeti",
  "missing-shipping": "Eksik satıcı kargosu",
  "missing-commission": "Eksik komisyon",
  open: "Hazırlanacak siparişler",
} as const;
export type SalesLineFocus = keyof typeof salesLineFocuses;
/** Kâr kapsamı: bekleyen ve iptal edilen kalemler hariç bütün satırlar (kârı hesaplanamayanlar dahil). */
const inCoverage = (r: SalesLineRow) => r.state !== "pending" && r.state !== "cancelled";
export function focusSalesLines(rows: SalesLineRow[], focus: SalesLineFocus) {
  switch (focus) {
    case "all": return rows;
    case "coverage": return rows.filter(inCoverage);
    case "loss": return rows.filter(r => inCoverage(r) && r.profit !== null && r.profit < 0);
    case "missing": return rows.filter(r => missingExpenses(r).length > 0);
    case "open": return rows.filter(r => r.shipment.status === "new" || r.shipment.status === "preparing");
    default: {
      const kind = focus.slice("missing-".length) as ExpenseKind;
      return rows.filter(r => missingExpenses(r).includes(kind));
    }
  }
}
/** Kanal + mağaza + sipariş numarasıyla tekil sipariş sayısı (paketler tek sipariş sayılır). */
export const uniqueOrders = (rows: SalesLineRow[]) =>
  new Set(rows.map(r => JSON.stringify([r.shipment.channel, r.shipment.account, r.shipment.number]))).size;

export type CockpitScope = {start: number; end: number; currency: string; store?: string};
export type CockpitSummary = {
  scope: CockpitScope;
  profit: {amount: number | null; computed: number; total: number; estimated: number};
  loss: {rows: number; amount: number; estimated: number};
  missing: Record<ExpenseKind, number> & {rows: number};
  open: {orders: number};
};
export function cockpitSummary(report: SalesLineReport, scope: CockpitScope): CockpitSummary {
  const rows = filterSalesLines(report.rows, {start: scope.start, end: scope.end, currency: scope.currency, channel: "all",
    store: scope.store ?? "all", status: "all", query: ""});
  const coverage = salesLineTotals(focusSalesLines(rows, "coverage"));
  const loss = salesLineTotals(focusSalesLines(rows, "loss"));
  const count = (focus: SalesLineFocus) => focusSalesLines(rows, focus).length;
  return {
    scope,
    profit: {amount: coverage.profit.known ? coverage.profit.amount : null, computed: coverage.profit.known, total: coverage.count, estimated: coverage.estimated},
    loss: {rows: loss.count, amount: loss.profit.amount, estimated: loss.estimated},
    missing: {cost: count("missing-cost"), shipping: count("missing-shipping"), commission: count("missing-commission"), rows: count("missing")},
    open: {orders: uniqueOrders(focusSalesLines(rows, "open"))},
  };
}

/**
 * Paneldeki Yönetim Raporu ve Genel Bakış kokpiti (#46) için ortak rapor girdisi. Gerçek hesapta bağlı mağaza
 * siparişleri, elden satışlar ve sunucudan okunan rapor kayıtları; örnek hesapta yerel örnek veri. Komisyon gerçek
 * hesapta sunucunun satır sonuçlarından, örnek hesapta örnek kurallardan gelir. İki ekran da bu girdiyi kullanır.
 */
export function panelReportInput({demo, now, connections, direct, entries, commissions}: {
  demo: boolean; now: number; connections: Connected[]; direct: Pick<DirectPanel, "orders" | "products" | "stock">;
  entries: ReportEntry[]; commissions: CommissionResult[];
}): SalesLineInput & {byLine: Map<string, CommissionResult>} {
  const data = demo ? managementDemo(now) : {
    shipments: [...connections.flatMap(c => c.orders.map(o => ({...o, account: c.label}))), ...direct.orders],
    products: [...connections.flatMap(c => c.products), ...direct.products],
    // #112: fiziki stok tahsisleri satır maliyetinin kaynağıdır (Siparişler ve Satış satırlarıyla aynı tutar).
    entries: direct.stock ? [...entries, ...stockReportEntries(direct.stock, new Map(direct.products.map(p => [p.id, p.sku])))] : entries,
  };
  const byLine = demo ? sampleCommissionMap(data.shipments) : new Map(commissions.map(r => [r.key, r]));
  return {...data, byLine, commission: (s, l) => byLine.get(commissionKey(s, l))};
}
/** Mağaza anahtarı → aktarım revizyonu. Sunucu, rapor/komisyon yanıtıyla hangi aktarımı kullandığını bildirir. */
export const storeRevisions = (stores: {channel: SalesChannel; label: string; revision: string}[]) =>
  Object.fromEntries(stores.map(s => [storeKey(s.channel, s.label), s.revision])) as Record<string, string>;
/** Panelin elindeki mağaza aktarımları ile rapor/komisyon yanıtının aktarımları aynı mı? */
export function revisionsMatch(connections: {channel: SalesChannel; label: string; revision: string}[], revisions: Record<string, string> | null) {
  if (!revisions) return false;
  return Object.keys(revisions).length === connections.length &&
    connections.every(c => revisions[storeKey(c.channel, c.label)] === c.revision);
}
export type ReportReadiness = {state: "ready"} | {state: "loading"} | {state: "error"; message: string} | {state: "stale"};
/**
 * Finansal tutarların gösterilip gösterilemeyeceği (#46). Rapor gerekmiyorsa (örnek hesap, mağazasız hesap) hazırdır.
 * Yükleniyor, okunamadı veya mağaza aktarımı yanıttakinden farklıysa tutar ve gider düzenleme gösterilmez.
 */
export function reportReadiness({needed, status, problem, revisions, connections}: {
  needed: boolean; status: "idle" | "loading" | "ready" | "error"; problem: string; revisions: Record<string, string> | null;
  connections: {channel: SalesChannel; label: string; revision: string}[];
}): ReportReadiness {
  if (!needed) return {state: "ready"};
  if (status === "error") return {state: "error", message: problem || "Rapor kayıtları okunamadı."};
  if (status !== "ready") return {state: "loading"};
  return revisionsMatch(connections, revisions) ? {state: "ready"} : {state: "stale"};
}

/** Örnek panel hesabının satır komisyonları: örnek kurallar ve `commissionReview`; istek yapılmaz. */
export function sampleCommissionMap(shipments: Shipment[]) {
  const rules = sampleCommissionRules();
  return new Map(shipments.flatMap(shipment => (shipment.lines ?? []).map(line => {
    const category = line.category, rule = category ? selectCommissionRule(rules, {...shipment, categoryId: category.id,
      units: line.units ?? 0, net: line.sales, gross: line.commissionGross ?? null}) : undefined;
    const result = commissionReview(shipment, line, rule, category);
    return [result.key, result] as const;
  })));
}

/** Örnek hesapta (panel ve statik demo) satır komisyonu: örnek kurallar, `commissionReview`; canlı istek yok. */
export function exampleCommission(account = "Örnek mağaza", verified = new Map<string, number>()) {
  const rules = sampleCommissionRules(account);
  return (s: Shipment, l: SalesLine): CommissionResult | undefined => {
    const key = commissionKey(s, l), amount = verified.get(key);
    if (amount !== undefined) return {key, amount, source: "verified", verifiedNote: "Örnek hakediş", snapshot: ""};
    if (s.channel !== "trendyol") return undefined;
    const rule = l.category ? selectCommissionRule(rules, {...s, categoryId: l.category.id, units: l.units ?? 0, net: l.sales, gross: l.commissionGross ?? null}) : undefined;
    return commissionReview(s, l, rule, l.category);
  };
}

/** Statik demo ve örnek panel için örnek satış satırları: yerel veri, örnek komisyon kuralları; canlı istek yoktur. */
export function salesLinesDemo(now: number): SalesLineInput {
  const today = startOfDay(now), account = "Örnek mağaza", at = (days: number, hour: number) => today - days * day + hour * 3600000;
  const cup = {id: "demo-cups", name: "Kupa ve fincan"}, board = {id: "demo-boards", name: "Sunum ve servis"};
  const line = (id: string, sku: string, name: string, units: number, sales: number, category = cup, extra: Partial<SalesLine> = {}): SalesLine =>
    ({id, sku, name, variant: "v-" + sku, ordered: units, units, sales, shippedValue: sales, category, ...extra});
  const ty = (id: string, number: string, when: number, status: Status, lines: SalesLine[], extra: Partial<Shipment> = {}): Shipment =>
    ({id, number, channel: "trendyol", account, at: when, status, currency: "TRY", raw: "", amount: null, title: lines[0]?.name ?? "",
      sku: lines[0]?.sku ?? "", lines, ...extra});
  const shipments: Shipment[] = [
    // İki ürünlü örnek paket: ₺800 + ₺400 net satış, ₺72 paket kargosu → ₺48 + ₺24.
    ty("pkg-2044", "ÖRN-2044", at(1, 11), "delivered", [
      line("1", "EV-207", "Taş seramik kupa · Adaçayı", 2, 80000),
      line("2", "MT-132", "Meşe servis tahtası", 1, 40000, board),
    ], {invoiceNumber: "ÖRN-FTR-000044", parcel: "ÖRN-TAKİP-7001", trackingNumber: "ÖRN-TAKİP-7001"}),
    // Aynı sipariş iki pakette: paketler ayrı satır ve ayrı takip numarasıyla görünür.
    ty("pkg-2045-1", "ÖRN-2045", at(2, 15), "shipped", [line("1", "EV-405", "Amber kokulu mum", 1, 38000)], {parcel: "ÖRN-TAKİP-7002", trackingNumber: "ÖRN-TAKİP-7002"}),
    ty("pkg-2045-2", "ÖRN-2045", at(2, 15), "shipped", [line("2", "EV-207", "Taş seramik kupa · Adaçayı", 1, 30750)], {parcel: "ÖRN-TAKİP-7003", trackingNumber: "ÖRN-TAKİP-7003"}),
    // Kısmi iade: doğrulanmış net adet ve net satış; komisyon kesintisi doğrulanmış.
    ty("pkg-2046", "ÖRN-2046", at(3, 10), "delivered", [line("1", "EV-405", "Amber kokulu mum", 1, 38000, cup, {ordered: 2, shippedValue: 76000})]),
    ty("pkg-2047", "ÖRN-2047", at(4, 13), "returned", [line("1", "MT-132", "Meşe servis tahtası", 0, 0, board, {ordered: 1, shippedValue: 58000})]),
    ty("pkg-2048", "ÖRN-2048", at(4, 17), "cancelled", [line("1", "EV-207", "Taş seramik kupa · Adaçayı", 0, 0, cup, {ordered: 1, shippedValue: 0})]),
    ty("pkg-2049", "ÖRN-2049", at(0, 9), "pending", [line("1", "EV-405", "Amber kokulu mum", 1, 38000)]),
    // Maliyeti henüz girilmemiş satış: kâr “—”.
    ty("pkg-2050", "ÖRN-2050", at(5, 12), "delivered", [line("1", "EV-118", "Keten peçete · İkili set", 1, 27400)]),
    // Ürün satırı olmayan eski kayıt: tabloda yer almaz, kapsam uyarısı gösterilir.
    ty("pkg-2031", "ÖRN-2031", at(6, 12), "delivered", []),
    {id: "direct-1", number: "D-0012", channel: "manual", account: "Merkez depo", at: at(2, 18), status: "delivered", currency: "TRY",
      raw: "", amount: null, title: "Meşe servis tahtası", sku: "MT-132",
      lines: [line("1", "MT-132", "Meşe servis tahtası", 1, 52000, board, {unitCost: 38000})]},
    {id: "shop-901", number: "#1901", channel: "shopify", account: "Örnek Shopify", at: at(3, 20), status: "fulfilled", currency: "USD",
      raw: "", amount: null, title: "Amber kokulu mum", sku: "EV-405", lines: [line("1", "EV-405", "Amber kokulu mum", 2, 4800)]},
    // Hazırlanacak sipariş (#46): kokpitte “Bugün yapılacaklar”; maliyeti girilmemiş.
    ty("pkg-2051", "ÖRN-2051", at(0, 8), "preparing", [line("1", "EV-118", "Keten peçete · İkili set", 2, 54800)]),
  ];
  const products: Product[] = [
    {id: "v-EV-207", channel: "trendyol", account, name: "Taş seramik kupa · Adaçayı", sku: "EV-207", quantity: 12, price: 369, currency: "TRY", category: cup},
    {id: "v-MT-132", channel: "trendyol", account, name: "Meşe servis tahtası", sku: "MT-132", quantity: 18, price: 695, currency: "TRY", category: board},
    {id: "v-EV-405", channel: "trendyol", account, name: "Amber kokulu mum", sku: "EV-405", quantity: 32, price: 465, currency: "TRY", category: cup},
    {id: "v-EV-118", channel: "trendyol", account, name: "Keten peçete · İkili set", sku: "EV-118", quantity: 26, price: 329, currency: "TRY", category: cup},
  ];
  const e = {channel: "trendyol" as const, account, currency: "TRY", source: "Örnek kayıt", revision: "example"};
  const entries: ReportEntry[] = [
    {...e, kind: "cost", key: "EV-207", effective: 0, amount: 22000},
    {...e, kind: "cost", key: "MT-132", effective: 0, amount: 25000},
    {...e, kind: "cost", key: "EV-405", effective: 0, amount: 22000},
    {...e, kind: "freight", key: "pkg-2044", effective: 0, amount: 7200},
    {...e, kind: "freight", key: "pkg-2045-1", effective: 0, amount: 4500},
    {...e, kind: "freight", key: "pkg-2045-2", effective: 0, amount: 4500},
    {...e, kind: "freight", key: "pkg-2046", effective: 0, amount: 4500},
    {...e, kind: "freight", key: "pkg-2047", effective: 0, amount: 5500},
    {...e, kind: "freight", key: "pkg-2050", effective: 0, amount: 4500},
    {...e, kind: "freight", key: "pkg-2051", effective: 0, amount: 4500},
  ];
  // Örnek hakediş kesintileri: ilk paketin kupa satırı ve kısmi iade satırı doğrulanmış kabul edilir.
  const commission = exampleCommission(account, new Map<string, number>([
    [commissionKey(shipments[0], shipments[0].lines![0]), 9600],
    [commissionKey(shipments[3], shipments[3].lines![0]), 4560],
  ]));
  return {shipments, products, entries, commission};
}
