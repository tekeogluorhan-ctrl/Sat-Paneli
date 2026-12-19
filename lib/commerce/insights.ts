// Karar analizleri. Bütün hesaplar Satış Satırları (#44) satırlarından yapılır; yeni para veya kâr kuralı eklenmez.
// Tutarlar siparişin para biriminde, KDV hariç, kuruş ölçeğinde tam sayıdır. Para birimleri birleştirilmez; bilinmeyen
// tutar sıfır sayılmaz, kapsam (bilinen satır sayısı) ayrıca verilir.
import { expenseCategoryIds, type BusinessExpense, type ExpenseCategory, type ExpenseEntry } from "./expenses";
import type { PayoutTerm } from "./payout";
import { dateFloor, istanbulDate } from "./management";
import { day, startOfDay, storeKey, type Channel, type SalesChannel } from "./model";
import { focusSalesLines, salesLineTotals, uniqueOrders, type SalesLineRow } from "./sales-lines";

// ── Dönem karşılaştırması (#52) ────────────────────────────────────────────────────────────────────────────────

/** Türkiye saatiyle [start, end) aralığı; `end` son günün ertesi gece yarısıdır. */
export type Period = {start: number; end: number};
export const periodOf = (start: string, end: string): Period => ({start: dateFloor(start), end: dateFloor(end) + day});
export const periodDays = (p: Period) => Math.round((p.end - p.start) / day);
export const periodText = (p: Period) => ({start: istanbulDate(p.start), end: istanbulDate(p.end - day)});

/** `YYYY-MM-DD` tarihine ay ekler; gün ayın son gününe kırpılır (31 Mart − 1 ay = 28/29 Şubat). */
export function addMonths(date: string, months: number) {
  const [y, m, d] = date.split("-").map(Number);
  const index = y * 12 + (m - 1) + months, year = Math.floor(index / 12), month = index % 12 + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}
const monthStart = (date: string) => date.slice(0, 8) + "01";
const shiftDays = (date: string, days: number) => istanbulDate(dateFloor(date) + days * day + 12 * 3_600_000);

export const periodPresets = {
  "month-to-date": "Bu ay / Geçen ayın aynı günleri",
  "last-30": "Son 30 gün / Önceki 30 gün",
  "last-month": "Geçen ay / Önceki ay",
  "year-over-year": "Bu ay / Geçen yılın aynı günleri",
} as const;
export type PeriodPreset = keyof typeof periodPresets;
/** Hazır seçimin ana (A) ve karşılaştırma (B) dönemleri; `now` Türkiye saatine göre bugündür. */
export function presetPeriods(preset: PeriodPreset, now: number): {a: Period; b: Period} {
  const today = istanbulDate(now);
  switch (preset) {
    case "last-30": {
      const a = periodOf(shiftDays(today, -29), today);
      return {a, b: {start: a.start - 30 * day, end: a.start}};
    }
    case "last-month": {
      const start = addMonths(monthStart(today), -1), prior = addMonths(start, -1);
      return {a: periodOf(start, shiftDays(monthStart(today), -1)), b: periodOf(prior, shiftDays(start, -1))};
    }
    case "year-over-year":
      return {a: periodOf(monthStart(today), today), b: periodOf(addMonths(monthStart(today), -12), addMonths(today, -12))};
    default:
      return {a: periodOf(monthStart(today), today), b: periodOf(addMonths(monthStart(today), -1), addMonths(today, -1))};
  }
}

/** Geçmişin kapsadığı bir aktarım penceresi: [from, syncedAt). */
export type CoverageWindow = {channel: Channel; account: string; from: number; syncedAt: number; partial: boolean};
export type PeriodCoverage = {
  /** full: bütün mağazalar dönemin bütün günlerini kapsıyor; none: hiçbir mağaza hiçbir günü kapsamıyor. */
  status: "full" | "partial" | "none";
  /** Mağaza başına kapsanmayan gün sayılarının toplamı. */
  missingDays: number;
  /** Dönemde aktarım sınırına ulaşmış bir aktarım var. */
  limited: boolean;
  stores: {key: string; channel: Channel; account: string; missingDays: number}[];
};
/**
 * Dönemin geçmiş kapsamı. Bir gün, mağazanın bir aktarım penceresinin içindeyse kapsanır; son aktarımdan sonraki günler
 * kapsanmaz (o günlerin siparişleri henüz aktarılmadı). Doğrudan satış kalıcı kayıt olduğu için her zaman tamdır.
 */
export function periodCoverage(period: Period, stores: {channel: Channel; label: string}[], windows: CoverageWindow[], now: number): PeriodCoverage {
  const last = Math.min(period.end, startOfDay(now) + day);
  const days: number[] = [];
  for (let d = period.start; d < last; d += day) days.push(d);
  let limited = false;
  const result = stores.map(store => {
    const own = windows.filter(w => w.channel === store.channel && w.account === store.label);
    let missing = 0;
    for (const d of days) {
      const hit = own.filter(w => d >= startOfDay(w.from) && d < w.syncedAt);
      if (!hit.length) missing++;
      else if (hit.every(w => w.partial)) limited = true;
    }
    return {key: storeKey(store.channel, store.label), channel: store.channel, account: store.label, missingDays: missing};
  });
  const missingDays = result.reduce((n, s) => n + s.missingDays, 0);
  const none = stores.length > 0 && days.length > 0 && result.every(s => s.missingDays === days.length);
  return {status: none ? "none" : missingDays ? "partial" : "full", missingDays, limited, stores: result};
}

export type Amount = {amount: number; known: number};
export type PeriodSummary = {
  orders: number; lines: number; units: Amount; sales: Amount; cost: Amount; shipping: Amount; commission: Amount;
  /** Komisyon sonrası kâr; yalnız kârı hesaplanabilen satırlar. */
  profit: Amount; estimated: number;
  /** Kâr ÷ kârı hesaplanan satırların net satışı × 100. */
  margin: number | null;
};
/** Seçili para biriminde dönemin kâr kapsamındaki (bekleyen ve iptal hariç) satır toplamları. */
export function periodSummary(rows: SalesLineRow[], period: Period, currency: string): PeriodSummary {
  const scoped = focusSalesLines(rows.filter(r => r.shipment.currency === currency && r.shipment.at >= period.start && r.shipment.at < period.end), "coverage");
  const t = salesLineTotals(scoped);
  const profitSales = scoped.reduce((n, r) => r.profit !== null && r.sales !== null ? n + r.sales : n, 0);
  return {orders: uniqueOrders(scoped), lines: t.count, units: t.units, sales: t.sales, cost: t.cost, shipping: t.shipping,
    commission: t.commission, profit: t.profit, estimated: t.estimated,
    margin: t.profit.known && profitSales > 0 ? 100 * t.profit.amount / profitSales : null};
}

export type Change = {a: number | null; b: number | null; delta: number | null; percent: number | null};
/** A − B ve B'ye göre yüzde değişim. Bir taraf bilinmiyorsa fark yok; B sıfırsa yüzde yok. */
export function change(a: number | null, b: number | null): Change {
  const delta = a === null || b === null ? null : a - b;
  return {a, b, delta, percent: delta === null || b === null || b === 0 ? null : 100 * delta / Math.abs(b)};
}
const knownAmount = (v: Amount) => v.known ? v.amount : null;

export type ProductChange = {key: string; sku: string; name: string; a: PeriodSummary; b: PeriodSummary; profit: Change};
export type StoreChange = {key: string; channel: SalesChannel; account: string; a: PeriodSummary; b: PeriodSummary};
export type PeriodComparison = {
  a: PeriodSummary; b: PeriodSummary;
  changes: Record<"orders" | "units" | "sales" | "cost" | "shipping" | "commission" | "profit", Change> & {margin: Change};
  stores: StoreChange[];
  /** Net kâr değişimi (mutlak) en büyük ürünler; iki dönemde de kârı hesaplanamayan ürün listeye girmez. */
  products: ProductChange[];
};
const productKey = (r: SalesLineRow) => r.line.sku ? "sku:" + r.line.sku : "name:" + r.line.name;

/** Dönem A (ana) ile Dönem B'yi aynı para biriminde karşılaştırır. Değişim A − B'dir. */
export function comparePeriods(rows: SalesLineRow[], a: Period, b: Period, currency: string, limit = 10): PeriodComparison {
  const sa = periodSummary(rows, a, currency), sb = periodSummary(rows, b, currency);
  const pick = (k: "units" | "sales" | "cost" | "shipping" | "commission" | "profit") => change(knownAmount(sa[k]), knownAmount(sb[k]));
  const inScope = rows.filter(r => r.shipment.currency === currency &&
    ((r.shipment.at >= a.start && r.shipment.at < a.end) || (r.shipment.at >= b.start && r.shipment.at < b.end)));
  const group = <K extends string>(of: (r: SalesLineRow) => K) => {
    const map = new Map<K, SalesLineRow[]>();
    for (const r of inScope) { const k = of(r); map.set(k, [...(map.get(k) ?? []), r]); }
    return map;
  };
  const stores = [...group(r => storeKey(r.shipment.channel, r.shipment.account))].map(([key, list]) => ({
    key, channel: list[0].shipment.channel, account: list[0].shipment.account,
    a: periodSummary(list, a, currency), b: periodSummary(list, b, currency),
  })).sort((x, y) => (knownAmount(y.a.sales) ?? 0) - (knownAmount(x.a.sales) ?? 0) || x.key.localeCompare(y.key, "tr"));
  const products = [...group(productKey)].map(([key, list]) => {
    const pa = periodSummary(list, a, currency), pb = periodSummary(list, b, currency);
    // Ürün kârı yalnız dönemdeki bütün satırları hesaplanabiliyorsa bilinir; satırı olmayan dönem 0'dır.
    const whole = (v: PeriodSummary) => !v.lines ? 0 : v.profit.known === v.lines ? v.profit.amount : null;
    const profit = change(whole(pa), whole(pb));
    return {key, sku: list[0].line.sku, name: list[0].line.name, a: pa, b: pb, profit};
  }).filter(p => p.profit.delta !== null && p.profit.delta !== 0)
    .sort((x, y) => Math.abs(y.profit.delta!) - Math.abs(x.profit.delta!) || x.key.localeCompare(y.key, "tr")).slice(0, limit);
  return {
    a: sa, b: sb,
    changes: {orders: change(sa.orders, sb.orders), units: pick("units"), sales: pick("sales"), cost: pick("cost"),
      shipping: pick("shipping"), commission: pick("commission"), profit: pick("profit"), margin: change(sa.margin, sb.margin)},
    stores, products,
  };
}

// ── Stok yeterliliği ve atıl stok (#53) ────────────────────────────────────────────────────────────────────────

/** "Sipariş zamanı" (#84): stoku 14 günden fazla yetse de tedarik süresine göre sipariş önerisi olan ürün; "Yeterli" denmez. */
export const coverageStates = {out: "Tükendi", critical: "Kritik", low: "Az", order: "Sipariş zamanı", idle: "Atıl", ok: "Yeterli", unknown: "Veri yetersiz", pending: "Doğrulanmayı bekliyor"} as const;
export type CoverageState = keyof typeof coverageStates;
/** Liste sırası (#86): acil iş önce — Sipariş zamanı, Tükendi, Kritik, Az, Yeterli, Veri yetersiz, Atıl; grupta kaç gün yeter artan. */
const stateOrder: CoverageState[] = ["order", "out", "critical", "low", "ok", "unknown", "pending", "idle"];
/**
 * Stok yeterliliği süzgeçleri (#86): "Sipariş ver" önerisi olan ürünler (#71), "Azalıyor" Tükendi + Kritik + Az, "Atıl",
 * "Tümü". Sayısı 0 olan süzgeç gösterilmez (Tümü ve seçili süzgeç hariç).
 */
export const coverageFilters = ["reorder", "declining", "idle", "all"] as const;
export type CoverageFilter = (typeof coverageFilters)[number];
export const coverageFilterLabels: Record<CoverageFilter, string> = {reorder: "Sipariş ver", declining: "Azalıyor", idle: "Atıl", all: "Tümü"};
const declining: CoverageState[] = ["out", "critical", "low"];
export function coverageMatches(item: Pick<CoverageItem, "state" | "level" | "reorder">, filter: CoverageFilter) {
  // "Azalıyor" aciliyete göre (#84 inceleme): önerisi olan Kritik ürün hem Sipariş ver hem Azalıyor süzgecindedir.
  return filter === "all" || (filter === "reorder" ? item.reorder !== null : filter === "idle" ? item.state === "idle" : declining.includes(item.level));
}
export function coverageFilterCounts(items: Pick<CoverageItem, "state" | "level" | "reorder">[]): Record<CoverageFilter, number> {
  return Object.fromEntries(coverageFilters.map(f => [f, items.filter(i => coverageMatches(i, f)).length])) as Record<CoverageFilter, number>;
}
/** Süzgeç verilmeden açılışta: öneri varsa "Sipariş ver", yoksa "Tümü". */
export const defaultCoverageFilter = (counts: Record<CoverageFilter, number>): CoverageFilter => counts.reorder > 0 ? "reorder" : "all";
export const visibleCoverageFilters = (counts: Record<CoverageFilter, number>, current: CoverageFilter) =>
  coverageFilters.filter(f => f === "all" || f === current || counts[f] > 0);
/** Sıralama (#86): önce durum grubu (Sipariş zamanı başta), grupta kaç gün yeter artan; aciliyet `level` rozetinde görünür. */
const rank = (i: {state: CoverageState}) => stateOrder.indexOf(i.state);
/** Satış hızının hesaplanabilmesi için gereken en az gözlem günü. */
export const minCoverageDays = 7;
export type CoverageCard = {id: string; sku: string; name: string; quantity: number; unitCost: number | null;
  /** #112: kalan stokun kesin toplam değeri (kanonik kuruş metni, yalnız değer biliniyorsa); atıl sermaye bununla hesaplanır. */
  stock?: {value: string | null; costState: string} | null;
  /** Kartın revizyonu; tedarik penceresi açılış revizyonu olarak taşır (#86 inceleme). */
  revision?: string;
  /** Sipariş önerisi (#71): tedarik süresi (gün) ve güncel tedarik fiyatı (kuruş, KDV hariç TRY). */
  leadDays?: number | null; replacementCost?: number | null;
  /** #127: "pending" kartın adedi doğrulanmayı bekliyor; kalan gün, durum uyarısı ve sipariş önerisi üretilmez. */
  ledger?: "opening" | "pending"};
/** Sipariş önerisinin güvenlik payı (gün, #71). */
export const reorderSafetyDays = 7;
/**
 * Sipariş önerisi (#71): adet, en geç sipariş günü (null = hemen) ve tutar. Tutar tedarik fiyatıyla; yoksa birim alış
 * maliyetiyle (`basis`); ikisi de yoksa null.
 */
export type Reorder = {quantity: number; by: number | null; cost: bigint | null; basis: "replacement" | "purchase" | null};
export type CoverageItem = CoverageCard & {
  /** Penceredeki net satış adedi (iade düşülmüş, bütün kanallar); net adedi bilinmeyen satırlar `unknown`. */
  units: number; unknown: number;
  /** Günlük ortalama satış; pencere yetersizse null. */
  daily: number | null;
  /** Mevcut adedin yeteceği gün (aşağı yuvarlanmaz; ekranda tam güne indirilir). Satış yoksa null. */
  remaining: number | null;
  /**
   * Durum (#84 inceleme 7579081169): sipariş önerisi olan her ürün "order" (Sipariş zamanı); "Sipariş ver" süzgeci ile aynı
   * kural (`reorder !== null`). Aciliyet `level` alanında korunur.
   */
  state: CoverageState;
  /** Stok aciliyeti: kalan güne göre Tükendi / Kritik / Az / Yeterli (veya Atıl, Veri yetersiz); hiçbir zaman "order" değil. */
  level: Exclude<CoverageState, "order">;
  /** Atıl stokta bağlı sermaye (kuruş, KDV hariç TRY); maliyet yoksa null. */
  idleValue: bigint | null;
  /** Sipariş önerisi (#71); öneri yoksa (yeterli stok, satış yok, hız veya tedarik süresi bilinmiyor) null. */
  reorder: Reorder | null;
};
export type StockCoverage = {
  /** Gözlem penceresi [start, end) ve gün sayısı; mağaza geçmişi kısa ise başlangıç geçmişin başladığı gündür. */
  start: number; end: number; days: number;
  /** Pencerede kapsanmayan mağaza-gün var (yenileme boşluğu). */
  gaps: boolean;
  /**
   * Pencerede yalnız kısmi aktarımla kapsanan gün var (`limited`) veya geçmiş okuması 5.000 paket sınırında kesildi
   * (`partial`). Boşluk, kısmi aktarım veya kesik okuma varken satış yokluğu doğrulanamaz; ürün Atıl sayılmaz (#53 inceleme).
   */
  limited: boolean; partial: boolean;
  items: CoverageItem[];
  counts: Record<CoverageState, number>;
  idle: {amount: bigint; missingCost: number};
  /** Pencerede ürün kodu olmayan (hiçbir fiziki karta bağlanamayan) satış satırı sayısı. */
  unmatched: number;
  /** Sipariş önerisi özeti (#71): öneri sayısı, bilinen tutarların toplamı, tutarı olmayan öneri ve tedarik süresi eksik satan ürün. */
  /** #71: tutarlar kuruş, bigint. `unknownRate`: net adedi belirsiz satışı olduğu için kesin öneri verilmeyen ürün. */
  reorder: {count: number; cost: bigint; missingCost: number; missingLead: number; unknownRate: number};
};
/**
 * Fiziki kartların son `days` gündeki satış hızına göre stok yeterliliği. Satış adedi Satış Satırları'ndan (bekleyen ve
 * iptal hariç, net adet) SKU ile bütün kanallardan toplanır. Pencere, bütün bağlı mağazaların geçmişinin başladığı güne
 * kırpılır; böylece bir mağazanın bilinmeyen günleri hızı düşük göstermez. Pencere 7 günden kısaysa durum "Veri yetersiz".
 */
export function stockCoverage({rows, cards, stores, windows, now, days = 30, partial = false}: {
  rows: SalesLineRow[]; cards: CoverageCard[]; stores: {channel: Channel; label: string}[]; windows: CoverageWindow[]; now: number; days?: number;
  /** Geçmiş okuması sınırda kesildi (`readHistory().partial`). */
  partial?: boolean;
}): StockCoverage {
  const end = startOfDay(now) + day;
  let start = end - days * day;
  for (const store of stores) {
    const own = windows.filter(w => w.channel === store.channel && w.account === store.label);
    const first = own.length ? startOfDay(Math.min(...own.map(w => w.from))) : end;
    start = Math.max(start, first);
  }
  const span = Math.max(0, Math.round((end - start) / day));
  const scope = span > 0 ? periodCoverage({start, end}, stores, windows, now) : null;
  const gaps = !!scope && scope.missingDays > 0, limited = !!scope?.limited;
  // Satış yokluğu yalnız tam kapsamlı pencerede doğrulanır; aksi hâlde satışsız ürün "Bilinmiyor"dur, Atıl değil.
  const verified = !gaps && !limited && !partial;
  const sold = new Map<string, {units: number; unknown: number}>();
  let unmatched = 0;
  for (const r of focusSalesLines(rows, "coverage")) {
    if (r.shipment.at < start || r.shipment.at >= end) continue;
    // Ürün kodu olmayan satır hiçbir fiziki karta bağlanamaz; sessizce düşmez, ekranda ayrıca sayılır.
    if (!r.line.sku) { unmatched++; continue; }
    const s = sold.get(r.line.sku) ?? {units: 0, unknown: 0};
    if (r.units === null) s.unknown++; else s.units += r.units;
    sold.set(r.line.sku, s);
  }
  const counts = Object.fromEntries(stateOrder.map(s => [s, 0])) as Record<CoverageState, number>;
  const idle = {amount: BigInt(0), missingCost: 0};
  const reorderSummary = {count: 0, cost: BigInt(0), missingCost: 0, missingLead: 0, unknownRate: 0};
  const items = cards.map((card): CoverageItem => {
    const s = sold.get(card.sku) ?? {units: 0, unknown: 0};
    const enough = span >= minCoverageDays;
    const daily = enough ? s.units / span : null;
    const pending = card.ledger === "pending";
    const remaining = !pending && daily && daily > 0 ? Math.max(0, card.quantity) / daily : null;
    const level: Exclude<CoverageState, "order"> = pending ? "pending" : card.quantity <= 0 ? "out" : !enough ? "unknown" : s.units <= 0 ? (s.unknown || !verified ? "unknown" : "idle")
      : remaining! <= 7 ? "critical" : remaining! <= 14 ? "low" : "ok";
    const exact = card.stock ? (card.stock.costState === "known" && card.stock.value !== null ? BigInt(card.stock.value) : null) : undefined;
    const idleValue = level !== "idle" ? null : exact !== undefined ? exact : card.unitCost !== null ? BigInt(card.quantity) * BigInt(card.unitCost) : null;
    if (level === "idle") { if (idleValue === null) idle.missingCost++; else idle.amount += idleValue; }
    // Sipariş önerisi (#71): hedef = ⌈satış × (tedarik + güvenlik) ÷ gün⌉ tam sayı aritmetiğiyle; öneri = hedef − stok.
    let reorder: Reorder | null = null;
    const lead = card.leadDays ?? null, stock = Math.max(0, card.quantity);
    // Net adedi belirsiz satır varsa hız kesin değildir: kesin öneri verilmez, ayrıca sayılır (#71 inceleme 7579082038).
    const known = !pending && enough && s.units > 0 && s.unknown === 0;
    if (!pending && enough && s.units > 0 && s.unknown > 0) reorderSummary.unknownRate++;
    if (known && lead === null) reorderSummary.missingLead++;
    if (known && lead !== null) {
      const target = Math.floor((s.units * (lead + reorderSafetyDays) + span - 1) / span), quantity = target - stock;
      if (quantity > 0) {
        // Kalan gün tedarik süresinden az veya eşitse hemen; değilse bugün + ⌊kalan gün⌋ − tedarik süresi.
        const by = stock * span <= lead * s.units ? null : startOfDay(now) + (Math.floor(stock * span / s.units) - lead) * day;
        const unit = card.replacementCost ?? card.unitCost ?? null;
        reorder = {quantity, by, cost: unit === null ? null : BigInt(quantity) * BigInt(unit),
          basis: card.replacementCost != null ? "replacement" : card.unitCost != null ? "purchase" : null};
        reorderSummary.count++;
        if (reorder.cost === null) reorderSummary.missingCost++; else reorderSummary.cost += reorder.cost;
      }
    }
    // Ortak kural: önerisi olan ürün Sipariş zamanıdır. Tükendi / Kritik / Az sayıları aciliyete göre bu ürünleri de içerir.
    const state: CoverageState = reorder ? "order" : level;
    counts[state]++;
    if (state === "order" && level !== "ok") counts[level]++;
    return {...card, units: s.units, unknown: s.unknown, daily, remaining, state, level, idleValue, reorder};
  }).sort((x, y) => rank(x) - rank(y) || (x.remaining ?? Infinity) - (y.remaining ?? Infinity)
    || x.name.localeCompare(y.name, "tr"));
  return {start, end, days: span, gaps, limited, partial, items, counts, idle, unmatched, reorder: reorderSummary};
}

// ── İşletme net kârı ve reklam (#54) ───────────────────────────────────────────────────────────────────────────

/** `YYYY-MM` ayının Türkiye saatiyle [start, end) aralığı. */
export function monthPeriod(month: string): Period {
  const first = month + "-01";
  return {start: dateFloor(first), end: dateFloor(addMonths(first, 1))};
}
export const monthOf = (now: number) => istanbulDate(now).slice(0, 7);
export const shiftMonth = (month: string, months: number) => addMonths(month + "-01", months).slice(0, 7);

export type AdTarget = {
  key: string; channel: Channel; account: string; sku: string | null; name: string | null;
  /** Bu hedefe yazılan reklam gideri. */
  ads: number;
  /** Hedefin (mağaza veya mağazadaki SKU) aydaki net satışı ve kârı; kâr yalnız hesaplanabilen satırlardan. */
  sales: Amount; profit: Amount; lines: number;
  /** Reklam ÷ net satış × 100 (ACoS); net satış yoksa yok. */
  acos: number | null;
  /** Kâr − reklam; hedefte kârı hesaplanabilen satır yoksa yok. */
  afterAds: number | null;
};
export type BusinessMonth = {
  month: string; currency: string; period: Period;
  /** Komisyon sonrası ürün kârı ve satış toplamları (Satış Satırları kuralları). */
  summary: PeriodSummary;
  categories: {category: ExpenseCategory; amount: number; count: number}[];
  /** `expenses` planlı giderleri (#70) içerir; `planned` bunların toplamıdır. */
  ads: number; other: number; expenses: number; planned: number;
  /**
   * Ürün kârı − işletme giderleri. Satırlar var ama hiçbirinin kârı hesaplanamıyorsa yok (tahmin üretilmez). Ayın hiçbir
   * mağaza-günü kapsanmıyorsa da yok: satışsız ay ile geçmişi olmayan ay ayrıdır (#54 inceleme).
   */
  net: number | null;
  /** Ayın mağaza-gün kapsamı ve geçmiş okumasının 5.000 paket sınırında kesilip kesilmediği; verilmezse tam kabul edilir. */
  coverage: PeriodCoverage | null; partial: boolean;
  /** Reklam: mağazaya bağlı (SKU'suz), SKU'ya bağlı ve mağazaya bağlanmamış (genel) toplam. */
  stores: AdTarget[]; skus: AdTarget[]; general: number;
  /** Toplam reklam ÷ ayın net satışı × 100. */
  acos: number | null;
};

/** Seçili ay ve para biriminde işletme net kârı, kategori dökümü ve reklam/satış oranları. Para birimleri birleştirilmez. */
// ── Tekrar eden giderler (#70) ──────────────────────────────────────────────────────────────────────────────────
/** Tekrarın anahtarı: kategori, kanal, mağaza, SKU, para birimi ve açıklama (boşluk ve büyük/küçük harf yok sayılır). */
export const expenseKey = (e: ExpenseEntry) =>
  JSON.stringify([e.category, e.channel, e.account, e.sku, e.currency, e.note.trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR")]);
export type PlannedExpense = BusinessExpense & {planned: true; source: string};
/**
 * Ayın planlı giderleri. Her anahtar için o aydan önceki en son kayda bakılır: tekrar ediyorsa ve ayda aynı anahtarda kayıt
 * yoksa aynı tutarla planlanır. İşaretin kaldırılması tekrarı durdurur; yeni tutarla girilen kayıt eskisinin yerine geçer.
 * D1'e yazılmaz; kimlik `plan:<kaynak>:<ay>`.
 */
export function plannedExpenses(expenses: BusinessExpense[], month: string): PlannedExpense[] {
  const groups = new Map<string, BusinessExpense[]>();
  for (const e of expenses) groups.set(expenseKey(e), [...(groups.get(expenseKey(e)) ?? []), e]);
  const out: PlannedExpense[] = [];
  for (const list of groups.values()) {
    if (list.some(e => e.month === month)) continue;
    const before = list.filter(e => e.month < month);
    const latest = before.reduce((m, e) => e.month > m ? e.month : m, "");
    for (const e of before.filter(x => x.month === latest && x.recurring))
      out.push({...e, id: "plan:" + e.id + ":" + month, month, planned: true, source: e.id});
  }
  return out.sort((a, b) => expenseCategoryIds.indexOf(a.category) - expenseCategoryIds.indexOf(b.category) ||
    a.note.localeCompare(b.note, "tr") || a.source.localeCompare(b.source));
}
/**
 * Planlı giderin gerçek kaydının kimliği (#70): kaynak ve ay için her zaman aynı UUID. Kullanıcı ayrımı sunucuda
 * (owner, id) anahtarıyla yapılır; iki sekmeden veya yeniden gönderimle gelen gerçekleşme aynı kayda düşer.
 */
export async function realizedExpenseId(source: string, month: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("realized:" + source + ":" + month))).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
/** Ayın gerçek ve planlı giderleri. */
export const monthExpenses = (expenses: BusinessExpense[], month: string): (BusinessExpense | PlannedExpense)[] =>
  [...expenses.filter(e => e.month === month), ...plannedExpenses(expenses, month)];
const isPlanned = (e: BusinessExpense | PlannedExpense): e is PlannedExpense => "planned" in e;

export function businessMonth({rows, expenses, month, currency, coverage = null, partial = false}: {
  rows: SalesLineRow[]; expenses: BusinessExpense[]; month: string; currency: string; coverage?: PeriodCoverage | null; partial?: boolean;
}): BusinessMonth {
  const period = monthPeriod(month);
  const summary = periodSummary(rows, period, currency);
  const own = monthExpenses(expenses, month).filter(e => e.currency === currency);
  const planned = own.filter(isPlanned).reduce((n, e) => n + e.amount, 0);
  const categories = expenseCategoryIds.map(category => {
    const items = own.filter(e => e.category === category);
    return {category, amount: items.reduce((n, e) => n + e.amount, 0), count: items.length};
  }).filter(c => c.count > 0);
  const total = own.reduce((n, e) => n + e.amount, 0), ads = own.filter(e => e.category === "ads").reduce((n, e) => n + e.amount, 0);
  const scoped = focusSalesLines(rows.filter(r => r.shipment.currency === currency && r.shipment.at >= period.start && r.shipment.at < period.end), "coverage");
  const targets = new Map<string, AdTarget>();
  let general = 0;
  for (const e of own) {
    if (e.category !== "ads") continue;
    if (!e.channel || !e.account) { general += e.amount; continue; }
    const key = JSON.stringify([e.channel, e.account, e.sku]);
    const target = targets.get(key) ?? (() => {
      const lines = scoped.filter(r => r.shipment.channel === e.channel && r.shipment.account === e.account && (e.sku === null || r.line.sku === e.sku));
      const t = salesLineTotals(lines);
      const created: AdTarget = {key, channel: e.channel, account: e.account, sku: e.sku, name: lines.find(r => r.line.name)?.line.name ?? null,
        ads: 0, sales: t.sales, profit: t.profit, lines: t.count, acos: null, afterAds: null};
      targets.set(key, created);
      return created;
    })();
    target.ads += e.amount;
  }
  for (const t of targets.values()) {
    t.acos = t.sales.known && t.sales.amount > 0 ? 100 * t.ads / t.sales.amount : null;
    t.afterAds = t.profit.known ? t.profit.amount - t.ads : null;
  }
  const order = (x: AdTarget, y: AdTarget) => y.ads - x.ads || x.key.localeCompare(y.key);
  const all = [...targets.values()];
  return {
    month, currency, period, summary, categories, ads, other: total - ads, expenses: total, planned,
    net: coverage?.status === "none" || (summary.lines > 0 && !summary.profit.known) ? null : summary.profit.amount - total,
    coverage, partial,
    stores: all.filter(t => t.sku === null).sort(order), skus: all.filter(t => t.sku !== null).sort(order), general,
    acos: summary.sales.known && summary.sales.amount > 0 ? 100 * ads / summary.sales.amount : null,
  };
}

// ── Kanal karşılaştırması (#55) ────────────────────────────────────────────────────────────────────────────────

/**
 * Satırın iade sonucu (#57): tam iade paketinde sipariş edilen adedin tamamı iadedir (kanal kalemi pozitif adet taşısa
 * da); diğer satırlarda sipariş − net adet kısmi iade veya iptaldir. Net adedi bilinmeyen satırın sonucu yoktur (null).
 */
export function lineReturn(r: SalesLineRow): {ordered: number; full: number; partial: number} | null {
  if (r.state === "returned") return {ordered: r.line.ordered, full: r.line.ordered, partial: 0};
  if (r.units === null) return null;
  return {ordered: r.line.ordered, full: 0, partial: Math.max(0, r.line.ordered - r.units)};
}

/** Sonucu bilinen satırların sipariş edilen ve iade/iptal sonrası düşen adedi; oran = düşen ÷ sipariş × 100. */
export function returnStats(lines: SalesLineRow[]) {
  let ordered = 0, returned = 0, unknown = 0;
  for (const r of lines) {
    const x = lineReturn(r);
    if (!x) { unknown++; continue; }
    ordered += x.ordered;
    returned += x.full + x.partial;
  }
  return {ordered, returned, unknown, rate: ordered > 0 ? 100 * returned / ordered : null};
}

export type ChannelStats = {
  key: string; channel: SalesChannel; account: string;
  lines: number; orders: number; units: Amount; sales: Amount; profit: Amount; estimated: number;
  /** Kârı ve net adedi bilinen satırların kârı ÷ adedi. */
  unitProfit: number | null;
  /** Kâr ÷ kârı bilinen satırların net satışı × 100. */
  margin: number | null;
  returns: ReturnType<typeof returnStats>;
  /** Net adet ÷ dönemin bugüne kadarki gün sayısı. */
  daily: number | null;
  best: boolean;
};
export type SkuChannels = {key: string; sku: string; name: string; stores: ChannelStats[]; comparable: boolean};
export type ChannelComparison = {period: Period; days: number; totals: ChannelStats[]; skus: SkuChannels[]};

function channelStats(lines: SalesLineRow[], days: number): ChannelStats {
  const s = lines[0].shipment, t = salesLineTotals(lines);
  const priced = lines.filter(r => r.profit !== null && r.units !== null);
  const profitUnits = priced.reduce((n, r) => n + r.units!, 0), profitAmount = priced.reduce((n, r) => n + r.profit!, 0);
  const profitSales = lines.reduce((n, r) => r.profit !== null && r.sales !== null ? n + r.sales : n, 0);
  return {
    key: storeKey(s.channel, s.account), channel: s.channel, account: s.account,
    lines: t.count, orders: uniqueOrders(lines), units: t.units, sales: t.sales, profit: t.profit, estimated: t.estimated,
    unitProfit: profitUnits > 0 ? profitAmount / profitUnits : null,
    margin: t.profit.known && profitSales > 0 ? 100 * t.profit.amount / profitSales : null,
    returns: returnStats(lines), daily: days > 0 && t.units.known ? t.units.amount / days : null, best: false,
  };
}
const byStore = (rows: SalesLineRow[]) => {
  const groups = new Map<string, SalesLineRow[]>();
  for (const r of rows) {
    const key = storeKey(r.shipment.channel, r.shipment.account);
    groups.set(key, [...groups.get(key) ?? [], r]);
  }
  return [...groups.values()];
};

/**
 * Seçili dönem ve para biriminde SKU başına kanal/mağaza karşılaştırması (bekleyen ve iptal hariç). En yüksek birim net
 * kârlı mağaza yalnız en az iki mağazada birim kâr hesaplanabiliyorsa ve en yüksek değer tekse işaretlenir.
 */
export function channelComparison(rows: SalesLineRow[], period: Period, currency: string, now: number): ChannelComparison {
  const scoped = focusSalesLines(rows.filter(r => r.shipment.currency === currency && r.shipment.at >= period.start && r.shipment.at < period.end), "coverage");
  const days = Math.max(0, Math.round((Math.min(period.end, startOfDay(now) + day) - period.start) / day));
  const order = (a: ChannelStats, b: ChannelStats) => (b.sales.amount - a.sales.amount) || a.key.localeCompare(b.key);
  const totals = byStore(scoped).map(lines => channelStats(lines, days)).sort(order);
  const skuGroups = new Map<string, SalesLineRow[]>();
  for (const r of scoped) {
    const key = r.line.sku ? "sku:" + r.line.sku : "name:" + r.line.name;
    skuGroups.set(key, [...skuGroups.get(key) ?? [], r]);
  }
  const skus = [...skuGroups].map(([key, lines]): SkuChannels => {
    const stores = byStore(lines).map(l => channelStats(l, days)).sort(order);
    const priced = stores.filter(s => s.unitProfit !== null);
    const top = Math.max(...priced.map(s => s.unitProfit!));
    const comparable = priced.length >= 2;
    if (comparable && priced.filter(s => s.unitProfit === top).length === 1) priced.find(s => s.unitProfit === top)!.best = true;
    return {key, sku: lines[0].line.sku, name: lines.find(r => r.line.name)?.line.name ?? lines[0].line.sku, stores, comparable};
  }).sort((a, b) => b.stores.length - a.stores.length || b.stores.reduce((n, s) => n + s.sales.amount, 0) - a.stores.reduce((n, s) => n + s.sales.amount, 0)
    || a.name.localeCompare(b.name, "tr"));
  return {period, days, totals, skus};
}

// ── İade analizi (#57) ─────────────────────────────────────────────────────────────────────────────────────────

/** Bilinen tutar toplamı: `known` tutarı bilinen, `of` tutarın gerektiği satır sayısı. */
export type PartialAmount = {amount: number; known: number; of: number};
export type ReturnFigures = {
  lines: number; orders: number;
  /** Sonucu bilinen satırların sipariş edilen adedi (oranın paydası). */
  ordered: number;
  /** Tam iade paketlerindeki ve kısmi iade/iptalle düşen adet; returned = full + partial. */
  returned: number; full: number; partial: number;
  rate: number | null;
  /** Net adedi bilinmeyen satır: iade sayılmaz, oranın paydasına girmez ("Sonuç bekliyor"). */
  pending: number;
  /** İade/iptalle düşen satış = sevk değeri − net satış (KDV hariç); iadeli ve iki tutarı bilinen satırlardan. */
  refunded: PartialAmount;
  /** İade kargo zararı: tam iade paketlerinde doğrulanmış satıcı kargo payı. */
  shipping: PartialAmount;
  /** Tam iade paketi sayısı. */
  packages: number;
};
export type ReturnGroup = ReturnFigures & {
  key: string; channel: SalesChannel; account: string; sku: string; name: string;
  /** En az 2 iade, oran ≥ %10 ve oran ≥ mağaza ortalamasının 1,5 katı. Mağaza satırlarında hep false. */
  high: boolean;
};
export type ReturnAnalysis = {period: Period; currency: string; total: ReturnFigures; stores: ReturnGroup[]; skus: ReturnGroup[]};

function returnFigures(lines: SalesLineRow[]): ReturnFigures {
  const f: ReturnFigures = {lines: lines.length, orders: uniqueOrders(lines), ordered: 0, returned: 0, full: 0, partial: 0, rate: null, pending: 0,
    refunded: {amount: 0, known: 0, of: 0}, shipping: {amount: 0, known: 0, of: 0}, packages: 0};
  const packages = new Set<string>();
  for (const r of lines) {
    const x = lineReturn(r);
    if (!x) { f.pending++; continue; }
    f.ordered += x.ordered; f.full += x.full; f.partial += x.partial;
    if (x.full + x.partial > 0) {
      f.refunded.of++;
      if (r.line.shippedValue !== null && r.sales !== null) { f.refunded.amount += Math.max(0, r.line.shippedValue - r.sales); f.refunded.known++; }
    }
    if (r.state === "returned") {
      packages.add(JSON.stringify([r.shipment.channel, r.shipment.account, r.shipment.id]));
      f.shipping.of++;
      if (r.shipping !== null) { f.shipping.amount += r.shipping; f.shipping.known++; }
    }
  }
  f.returned = f.full + f.partial;
  f.rate = f.ordered > 0 ? 100 * f.returned / f.ordered : null;
  f.packages = packages.size;
  return f;
}

/** Yüksek iade kuralı tam sayılarla: r/o ≥ 0,10 ve r/o ≥ 1,5 × R/O (kayan nokta sınır hatası olmadan). */
export const highReturn = (g: Pick<ReturnFigures, "returned" | "ordered">, store: Pick<ReturnFigures, "returned" | "ordered">) =>
  g.returned >= 2 && g.ordered > 0 && g.returned * 10 >= g.ordered && 2 * g.returned * store.ordered >= 3 * store.returned * g.ordered;

/**
 * Seçili dönem ve para biriminde mağaza ve SKU × mağaza iade dökümü (bekleyen ve iptal edilen paketler hariç). Kanal
 * ortalaması, aynı mağazanın (kanal + hesap) dönemdeki iade oranıdır. Para birimleri birleştirilmez.
 */
export function returnAnalysis(rows: SalesLineRow[], period: Period, currency: string): ReturnAnalysis {
  const scoped = focusSalesLines(rows.filter(r => r.shipment.currency === currency && r.shipment.at >= period.start && r.shipment.at < period.end), "coverage");
  const group = (lines: SalesLineRow[], key: string): ReturnGroup => {
    const s = lines[0].shipment;
    return {...returnFigures(lines), key, channel: s.channel, account: s.account, sku: lines[0].line.sku,
      name: lines.find(r => r.line.name)?.line.name ?? lines[0].line.sku, high: false};
  };
  const stores = byStore(scoped).map(lines => group(lines, storeKey(lines[0].shipment.channel, lines[0].shipment.account)))
    .sort((a, b) => b.returned - a.returned || b.ordered - a.ordered || a.key.localeCompare(b.key));
  const byKey = new Map<string, SalesLineRow[]>();
  for (const r of scoped) {
    const key = JSON.stringify([r.line.sku ? "sku:" + r.line.sku : "name:" + r.line.name, r.shipment.channel, r.shipment.account]);
    byKey.set(key, [...byKey.get(key) ?? [], r]);
  }
  const skus = [...byKey].map(([key, lines]) => {
    const g = group(lines, key);
    const store = stores.find(s => s.channel === g.channel && s.account === g.account)!;
    g.high = highReturn(g, store);
    return g;
  }).sort((a, b) => Number(b.high) - Number(a.high) || b.returned - a.returned || (b.rate ?? -1) - (a.rate ?? -1) || a.name.localeCompare(b.name, "tr")
    || a.key.localeCompare(b.key));
  return {period, currency, total: returnFigures(scoped), stores, skus};
}

// ── Nakit akışı takvimi (#58) ──────────────────────────────────────────────────────────────────────────────────

export const cashWeeks = 8;
export type CashStore = {
  key: string; channel: Channel; account: string;
  /** Mağazanın ödeme vadesi (gün); girilmemişse null ve mağaza tahmine girmez. */
  days: number | null;
  /** Pencereye düşen tahmini tahsilat ve satır sayısı. */
  amount: number; lines: number;
  /** Ödeme günü pencerede olduğu hâlde net satış, komisyon veya satıcı kargosu bilinmeyen satırlar. */
  unknown: {lines: number; sales: number};
};
export type CashWeek = {
  start: number; end: number;
  collections: number; expenses: number; net: number; cumulative: number;
  stores: {key: string; channel: Channel; account: string; amount: number}[];
  /** `planned`: kalemin tekrar eden giderden planlanan kısmı (#70). */
  items: {category: ExpenseCategory; month: string; amount: number; planned: number}[];
  /**
   * Vadesi girilmiş mağazalardan, bu haftaya ödemesi düşecek sipariş günlerinin (bugüne kadar) geçmişi eksik olanlar
   * (#58 inceleme): `days` kapsanmayan sipariş günü, `limited` yalnız kısmi aktarımla kapsanan gün. Boşsa hafta tam kapsamlıdır.
   */
  missing: {key: string; channel: Channel; account: string; days: number; limited: boolean}[];
};
export type CashForecast = {
  currency: string; start: number; end: number;
  /** Vadesi girilmiş en uzun süre: geçmiş bu kadar gün geriden okunmalıdır. */
  lookback: number;
  weeks: CashWeek[]; stores: CashStore[];
  /**
   * Ödeme günü pencereye düşen ve tahsilatı hesaplanamayan satırlar; `keys` bu satırların kimlikleri (#74 inceleme 7580735314).
   * Rozet ve "Tamamla" bu kümeyi esas alır; yalnız alış maliyeti eksik veya ödemesi geçmiş satır bu kümede değildir.
   */
  unknown: {lines: number; sales: number; keys: string[]};
  /** Başlangıcı bugünden önce olan bu ayın giderleri: gerçekleşmiş sayılır, tahmine girmez. */
  pastExpenses: number;
  collections: number; expenses: number; net: number;
  /** Tahsilatı eksik olabilecek hafta sayısı (sipariş geçmişi kapsamı yetersiz). */
  incomplete: number;
};

/**
 * Haftalık nakit satırları (#88): tahsilatı ve gideri olmayan art arda iki veya daha çok hafta tek satırda toplanır; tek boş
 * hafta kendi satırında kalır. `index` haftanın penceredeki sırasıdır (0 = bu hafta). Kümülatif son haftanınkidir.
 */
export type CashRow = {kind: "week"; week: CashWeek; index: number} | {kind: "empty"; start: number; end: number; weeks: number; cumulative: number};
export function groupCashWeeks(weeks: CashWeek[]): CashRow[] {
  const out: CashRow[] = [];
  let run: {week: CashWeek; index: number}[] = [];
  const flush = () => {
    if (run.length >= 2) out.push({kind: "empty", start: run[0].week.start, end: run[run.length - 1].week.end, weeks: run.length, cumulative: run[run.length - 1].week.cumulative});
    else out.push(...run.map(r => ({kind: "week" as const, ...r})));
    run = [];
  };
  weeks.forEach((week, index) => {
    // Geçmişi eksik hafta (#58 inceleme) boş sayılmaz: "beklenen tahsilat yok" diye birleştirilmez.
    if (!week.collections && !week.expenses && !week.missing.length) { run.push({week, index}); return; }
    flush();
    out.push({kind: "week", week, index});
  });
  flush();
  return out;
}

/** Pencerenin hafta sınırları: ilk hafta bugünden pazar sonuna, sonrakiler pazartesi–pazar (Türkiye saati). */
export function cashWindow(now: number, weeks = cashWeeks) {
  const today = startOfDay(now);
  const weekday = new Date(istanbulDate(now) + "T00:00:00Z").getUTCDay();
  const monday = today + ((8 - weekday) % 7 || 7) * day;
  const bounds = [today, ...Array.from({length: weeks}, (_, i) => monday + i * 7 * day)];
  return bounds.slice(0, -1).map((start, i) => ({start, end: bounds[i + 1]}));
}

/** Vadeli mağazaların okunması gereken geçmiş aralığı: en uzun vade kadar geriden bugüne. */
export function cashLookback(terms: Pick<PayoutTerm, "days">[], now: number): Period {
  const longest = Math.max(0, ...terms.map(t => t.days));
  return {start: startOfDay(now) - longest * day, end: startOfDay(now) + day};
}

/**
 * Önümüzdeki 8 haftanın tahmini nakit akışı (seçili para birimi). Tahsilat = net satış − komisyon − satıcı kargosu,
 * sipariş günü + mağaza vadesine; iptal, iade ve bekleyen satır ve doğrudan satış tahsilata girmez. İşletme giderleri
 * ayın ilk gününün haftasına yazılır. Bugünden önceki ödeme ve gider günleri gerçekleşmiş sayılır. Para birimleri birleştirilmez.
 */
export function cashForecast({rows, terms, expenses, stores, currency, now, windows = null}: {
  rows: SalesLineRow[]; terms: PayoutTerm[]; expenses: BusinessExpense[]; stores: {channel: Channel; account: string}[]; currency: string; now: number;
  /** Sipariş geçmişinin aktarım pencereleri; verilmezse kapsam denetlenmez (tam kabul edilir). */
  windows?: CoverageWindow[] | null;
}): CashForecast {
  const weeks: CashWeek[] = cashWindow(now).map(w => ({...w, collections: 0, expenses: 0, net: 0, cumulative: 0, stores: [], items: [], missing: []}));
  const start = weeks[0].start, end = weeks[weeks.length - 1].end;
  const weekOf = (time: number) => weeks.find(w => time >= w.start && time < w.end);
  const termOf = new Map(terms.map(t => [storeKey(t.channel, t.account), t.days]));
  const cash: CashStore[] = stores.map(s => ({key: storeKey(s.channel, s.account), channel: s.channel, account: s.account,
    days: termOf.get(storeKey(s.channel, s.account)) ?? null, amount: 0, lines: 0, unknown: {lines: 0, sales: 0}}))
    .sort((a, b) => a.channel.localeCompare(b.channel) || a.account.localeCompare(b.account, "tr"));
  const byKey = new Map(cash.map(s => [s.key, s]));
  const unknown = {lines: 0, sales: 0, keys: [] as string[]};
  for (const r of focusSalesLines(rows.filter(x => x.shipment.currency === currency), "coverage")) {
    if (r.state === "returned" || r.shipment.channel === "manual") continue;
    const store = byKey.get(storeKey(r.shipment.channel, r.shipment.account));
    if (!store || store.days === null) continue;
    const week = weekOf(startOfDay(r.shipment.at) + store.days * day);
    if (!week) continue;
    if (r.sales === null || r.commission === null || r.shipping === null) {
      store.unknown.lines++; unknown.lines++; unknown.keys.push(r.key);
      if (r.sales !== null) { store.unknown.sales += r.sales; unknown.sales += r.sales; }
      continue;
    }
    const amount = r.sales - r.commission - r.shipping;
    store.amount += amount; store.lines++; week.collections += amount;
    const part = week.stores.find(x => x.key === store.key);
    if (part) part.amount += amount;
    else week.stores.push({key: store.key, channel: store.channel, account: store.account, amount});
  }
  let pastExpenses = 0;
  const current = monthOf(now), last = istanbulDate(end - day).slice(0, 7);
  // Planlı giderler (#70): penceredeki her ayın tekrar eden giderleri ayın ilk gününe yerleşir.
  const months: string[] = [];
  for (let m = current; m <= last; m = shiftMonth(m, 1)) months.push(m);
  const planned = months.flatMap(m => plannedExpenses(expenses, m));
  for (const e of [...expenses, ...planned]) {
    if (e.currency !== currency) continue;
    const first = monthPeriod(e.month).start, week = first >= start ? weekOf(first) : undefined;
    if (week) {
      week.expenses += e.amount;
      const item = week.items.find(x => x.category === e.category && x.month === e.month), plan = isPlanned(e) ? e.amount : 0;
      if (item) { item.amount += e.amount; item.planned += plan; } else week.items.push({category: e.category, month: e.month, amount: e.amount, planned: plan});
    } else if (e.month === current && first < start) pastExpenses += e.amount;
  }
  // Kapsam (#58 inceleme): haftaya ödemesi düşecek sipariş günleri [hafta − vade), bugüne kadar, aktarım pencereleriyle karşılaştırılır.
  if (windows) for (const store of cash) {
    if (store.days === null) continue;
    for (const w of weeks) {
      const orders = {start: w.start - store.days * day, end: w.end - store.days * day};
      if (orders.start > startOfDay(now)) continue;
      const c = periodCoverage(orders, [{channel: store.channel, label: store.account}], windows, now);
      if (c.missingDays || c.limited) w.missing.push({key: store.key, channel: store.channel, account: store.account, days: c.missingDays, limited: c.limited});
    }
  }
  let running = 0;
  for (const w of weeks) {
    w.net = w.collections - w.expenses; running += w.net; w.cumulative = running;
    w.stores.sort((a, b) => b.amount - a.amount || a.key.localeCompare(b.key));
    w.items.sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category));
  }
  const collections = weeks.reduce((n, w) => n + w.collections, 0), spent = weeks.reduce((n, w) => n + w.expenses, 0);
  return {currency, start, end, lookback: Math.max(0, ...terms.map(t => t.days)), weeks, stores: cash, unknown, pastExpenses,
    collections, expenses: spent, net: collections - spent, incomplete: weeks.filter(w => w.missing.length).length};
}

// ── Bugün yapılacaklar kuralları (#72) ──────────────────────────────────────────────────────────────────────────
/** Genel bakışta gösterilen en çok kural maddesi. */
export const todoLimit = 3;
export type TodoRule =
  | {kind: "cash"; amount: number; week: number; currency: string}
  | {kind: "reorder"; count: number; amount: bigint; missingCost: number}
  | {kind: "returns"; count: number; currency: string}
  /** Tutarlar Stok yeterliliğindeki kesin kuruş değeri (bigint); ekranda aynı `minorText` ile yazılır (#72 inceleme 7579083286). */
  | {kind: "idle"; count: number; amount: bigint; missingCost: number};
/**
 * Sabit kurallar, öncelik sırasıyla: 8 haftalık tahminde en düşük kümülatif nakit sıfırın altında; sipariş önerisi olan
 * ürün; yüksek iadeli ürün; atıl stok. Sayısı sıfır olan veya kaynağı okunamayan (null) madde yoktur; en çok `todoLimit`.
 * Her madde hesaplandığı görünümün sonucunu aynen kullanır (yeni eşik yoktur).
 */
export function todoRules({cash, coverage, returns}: {cash: CashForecast | null; coverage: StockCoverage | null; returns: ReturnAnalysis | null}): TodoRule[] {
  const out: TodoRule[] = [];
  if (cash && cash.weeks.length) {
    const low = cash.weeks.reduce((m, w) => w.cumulative < m.cumulative ? w : m);
    if (low.cumulative < 0) out.push({kind: "cash", amount: low.cumulative, week: low.start, currency: cash.currency});
  }
  if (coverage && coverage.reorder.count > 0)
    out.push({kind: "reorder", count: coverage.reorder.count, amount: coverage.reorder.cost, missingCost: coverage.reorder.missingCost});
  const high = returns ? returns.skus.filter(s => s.high).length : 0;
  if (returns && high > 0) out.push({kind: "returns", count: high, currency: returns.currency});
  if (coverage && coverage.counts.idle > 0)
    out.push({kind: "idle", count: coverage.counts.idle, amount: coverage.idle.amount, missingCost: coverage.idle.missingCost});
  return out.slice(0, todoLimit);
}

// ── Panel kurulumu (#73) ───────────────────────────────────────────────────────────────────────────────────────

/** #85: yalnız bir kez yapılan adımlar; satır bazlı gider eksikleri kokpitin "Eksik giderler" kartında kalır. */
export const setupStepIds = ["store", "terms", "expenses", "supply"] as const;
export type SetupStepId = typeof setupStepIds[number];
/** `done` tamam; `missing` `count` eksik; `waiting` mağaza bekleniyor; `unknown` kaynak okunamadı. Yalnız tamam ve eksik yüzdeye katılır. */
export type SetupStep = {id: SetupStepId; state: "done" | "missing" | "waiting" | "unknown"; count: number};
export type SetupChecklist = {steps: SetupStep[]; done: number; counted: number; percent: number | null; complete: boolean; next: SetupStep | null};
/**
 * Panel kurulumu adımları (#73, #85): mağaza; vadesi girilmemiş bağlı mağaza; bu ayın gerçek veya planlı gideri; son 30 günde
 * satışı olan stoklu fiziki üründe tedarik fiyatı ve süresi (#84: atıl ürün sayılmaz; stok yeterliliği okunamadıysa `cards`
 * null ve adım "unknown"). Mağaza yoksa diğer adımlar bekler. Okunamayan kaynak (null) `unknown` olur. Yüzde aşağı yuvarlanır
 * (eksik varken %100 olmaz). `next` sıradaki eksik adımdır; yoksa null.
 */
export function setupChecklist({stores, terms, expenses, cards, month}: {
  stores: {channel: Channel; label: string}[];
  terms: Pick<PayoutTerm, "channel" | "account">[] | null;
  expenses: BusinessExpense[] | null;
  /** Stok yeterliliği kalemleri (`units` penceredeki net satış); okunamadıysa null. */
  cards: {quantity: number; units: number; replacementCost?: number | null; leadDays?: number | null}[] | null;
  /** Türkiye saatine göre bu ay (YYYY-MM). */
  month: string;
}): SetupChecklist {
  const step = (id: SetupStepId, count: number | null): SetupStep =>
    count === null ? {id, state: "unknown", count: 0} : {id, state: count > 0 ? "missing" : "done", count};
  const steps: SetupStep[] = !stores.length
    ? setupStepIds.map(id => id === "store" ? {id, state: "missing", count: 1} : {id, state: "waiting", count: 0})
    : [
      step("store", 0),
      step("terms", terms && stores.filter(s => !terms.some(t => t.channel === s.channel && t.account === s.label)).length),
      step("expenses", expenses && (monthExpenses(expenses, month).length ? 0 : 1)),
      step("supply", cards && cards.filter(c => c.quantity > 0 && c.units > 0 && (c.replacementCost == null || c.leadDays == null)).length),
    ];
  const done = steps.filter(s => s.state === "done").length;
  const counted = done + steps.filter(s => s.state === "missing").length;
  return {steps, done, counted, percent: counted ? Math.floor(100 * done / counted) : null, complete: done === steps.length,
    next: steps.find(s => s.state === "missing") ?? null};
}

// ── Veri tamlığı (#74) ─────────────────────────────────────────────────────────────────────────────────────────

/** Tutarı bilinen satır payı, aşağı yuvarlanmış yüzde (%99,6 → %99; %100 yalnız eksik yokken). Satır yoksa null. */
/**
 * Görünüm kapsamındaki eksik gider satırlarından Satış satırlarında açılabilenler (#74 inceleme 7579082321).
 * Satış satırları yalnız son mağaza aktarımını (son 14 gün) ve doğrudan satışları içerir; `keys` o tablodaki bütün satır
 * anahtarlarıdır. Tabloda hiç olmayan (yalnız arşivde kalan) eksik satırlar `older` sayılır; "Tamamla" onlara ulaşamaz.
 */
export function lineReach(rows: SalesLineRow[], period: Period, currency: string, keys: ReadonlySet<string>): {reachable: number; older: number} {
  const missing = focusSalesLines(rows.filter(r => r.shipment.currency === currency && r.shipment.at >= period.start && r.shipment.at < period.end), "missing");
  const reachable = missing.filter(r => keys.has(r.key)).length;
  return {reachable, older: missing.length - reachable};
}
/**
 * Belirli satır kimliklerinden Satış satırlarında düzeltilebilenler ve tabloda olmayanlar (#74 inceleme 7580735314, #87 inceleme).
 * `table`: tablodaki bütün satır anahtarları; `fixable`: tabloda eksik gider süzgecine giren satırlar. Kimlikler tekilleştirilir.
 */
export function keyReach(keys: Iterable<string>, table: ReadonlySet<string>, fixable: ReadonlySet<string>) {
  const unique = [...new Set(keys)];
  const reachable = unique.filter(k => fixable.has(k));
  return {keys: reachable, reachable: reachable.length, older: unique.filter(k => !table.has(k)).length};
}
/**
 * Birden çok dönemin birleşimindeki benzersiz satırların kâr tamlığı (#87 inceleme 7580736172). Dönemler ayrıksa aradaki
 * günlerin satırı alınmaz; örtüşüyorsa aynı satır bir kez sayılır. `missing`: eksik gider süzgecine giren satır kimlikleri.
 */
export function unionCompleteness(rows: SalesLineRow[], periods: Period[], currency: string) {
  const inAny = (at: number) => periods.some(p => at >= p.start && at < p.end);
  const byKey = new Map(focusSalesLines(rows.filter(r => r.shipment.currency === currency && inAny(r.shipment.at)), "coverage").map(r => [r.key, r]));
  const unique = [...byKey.values()];
  return {total: unique.length, known: unique.filter(r => r.profit !== null).length,
    missing: focusSalesLines(unique, "missing").map(r => r.key)};
}
export function completeness(known: number, total: number): {percent: number; missing: number} | null {
  if (total <= 0) return null;
  return {percent: Math.floor(100 * known / total), missing: total - known};
}
