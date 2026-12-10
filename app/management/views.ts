// Yönetim Raporu gezinmesi (#68): görünümler üç başlıkta toplanır; seçili görünüm adreste `#yonetim/<görünüm>` olarak tutulur.
// Sunucu kodu içermez; ayrıştırma saf işlevdir ve testlerde doğrudan çağrılır.
import type { ManagementView } from "./report-data";
import { monthOf, monthPeriod, periodOf, periodText, presetPeriods, shiftMonth, type Period, type PeriodPreset } from "@/lib/commerce/insights";
import { istanbulDate } from "@/lib/commerce/management";
import { day } from "@/lib/commerce/model";

export const viewGroups: readonly {id: string; label: string; views: readonly (readonly [ManagementView, string])[]}[] = [
  {id: "kar", label: "Kâr", views: [["karlilik", "Gerçekleşen kâr"], ["satirlar", "Satış satırları"], ["donemler", "Dönemler"]]},
  {id: "urun", label: "Ürün ve kanal", views: [["kanallar", "Kanallar"], ["iadeler", "İadeler"]]},
  {id: "para", label: "Para", views: [["isletme", "İşletme"], ["nakit", "Nakit"], ["hakedis", "Hakediş"]]},
];
export const managementViews: readonly ManagementView[] = viewGroups.flatMap(g => g.views.map(([id]) => id));
export const viewLabel = (view: ManagementView) => viewGroups.flatMap(g => g.views).find(([id]) => id === view)?.[1] ?? view;

/**
 * Adresteki Yönetim Raporu görünümü. `#yonetim` ve bilinmeyen görünüm Gerçekleşen kâr’dır; adres Yönetim Raporu'na ait değilse null
 * (ör. `#ozet`). Sorgu kısmı (`?…`) yok sayılır.
 */
export function viewFromHash(hash: string): ManagementView | null {
  const [page, view] = hash.replace(/^#/, "").split("?")[0].split("/");
  if (page !== "yonetim") return null;
  return managementViews.find(v => v === view) ?? "karlilik";
}
/** Görünümün adresi (başında `#` yok): `yonetim/nakit`. */
export const viewHash = (view: ManagementView) => "yonetim/" + view;

// ── Ortak dönem ve para birimi (#69) ─────────────────────────────────────────────────────────────────────────────
// Dönemler, Kanallar, İadeler, İşletme ve Nakit aynı seçimi kullanır; seçim adreste `?donem=…&para=…` olarak tutulur.
// Varsayılan (Son 30 gün, TRY) adrese yazılmaz. Geçersiz değer sessizce varsayılana düşer.

/** Dönemin hazır seçimi (Dönemler'in A dönemi) veya özel tarih; `start`/`end` özel tarihin `YYYY-MM-DD` günleridir. */
export type ReportScope = {preset: PeriodPreset | "custom"; start: string; end: string; currency: string};
const slugs: Record<PeriodPreset, string> = {"last-30": "son-30-gun", "month-to-date": "bu-ay", "last-month": "gecen-ay", "year-over-year": "gecen-yil"};
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export const defaultScope = (now: number): ReportScope => ({preset: "last-30", ...periodText(presetPeriods("last-30", now).a), currency: "TRY"});
/** Özel tarih aralığı; geçersiz gün, ters sıra veya 400 günden uzun aralık null. */
export function customPeriod(start: string, end: string): Period | null {
  if (!datePattern.test(start) || !datePattern.test(end)) return null;
  const p = periodOf(start, end);
  return Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > p.start && p.end - p.start <= 400 * day ? p : null;
}
/** Seçili (A) dönem; özel tarih geçersizse null. */
export const scopePeriod = (s: ReportScope, now: number): Period | null => s.preset === "custom" ? customPeriod(s.start, s.end) : presetPeriods(s.preset, now).a;
/** Tek dönemli görünümlerin (Kanallar, İadeler) seçeneği: "Bu ay / Geçen yılın aynı günleri"nin A dönemi "Bu ay"dır. */
export const singlePreset = (s: ReportScope): Exclude<PeriodPreset, "year-over-year"> | "custom" => s.preset === "year-over-year" ? "month-to-date" : s.preset;
/** Seçenek değişimi: özel tarih seçilince alanlar mevcut dönemle dolar. */
export function presetPatch(value: string, s: ReportScope, now: number): Partial<ReportScope> {
  if (value === "custom") { const p = scopePeriod(s, now); return {preset: "custom", ...(p ? periodText(p) : {})}; }
  return value in slugs ? {preset: value as PeriodPreset} : {};
}

export function scopeFromHash(hash: string, now: number): ReportScope {
  const base = defaultScope(now);
  const query = new URLSearchParams(hash.split("?")[1] ?? "");
  const d = query.get("donem") ?? "", c = (query.get("para") ?? "").toUpperCase();
  const currency = /^[A-Z]{3}$/.test(c) ? c : base.currency;
  const preset = (Object.keys(slugs) as PeriodPreset[]).find(p => slugs[p] === d);
  if (preset) return {...base, preset, currency};
  const [start = "", end = ""] = d.split("_");
  return customPeriod(start, end) ? {preset: "custom", start, end, currency} : {...base, currency};
}
/** Adresin sorgu kısmı (`?donem=bu-ay&para=USD`); varsayılanlar yazılmaz, hepsi varsayılansa boş. */
export function scopeQuery(s: ReportScope): string {
  const params = new URLSearchParams();
  if (s.preset !== "last-30") params.set("donem", s.preset === "custom" ? s.start + "_" + s.end : slugs[s.preset]);
  if (s.currency !== "TRY") params.set("para", s.currency);
  const q = params.toString();
  return q ? "?" + q : "";
}
/** İşletme'nin ayı: seçili dönemin bitiş gününün ayı; dönem geçersizse bu ay. */
export function scopeMonth(s: ReportScope, now: number): string {
  const p = scopePeriod(s, now);
  return p ? istanbulDate(p.end - day).slice(0, 7) : monthOf(now);
}
/** İşletme'de seçilen ayın ortak dönemi: bu ay → Bu ay, geçen ay → Geçen ay, diğerleri → o ayın özel tarihi. */
export function monthScope(month: string, now: number): Pick<ReportScope, "preset" | "start" | "end"> {
  const current = monthOf(now);
  if (month === current) return {preset: "month-to-date", ...periodText(presetPeriods("month-to-date", now).a)};
  return {preset: month === shiftMonth(current, -1) ? "last-month" : "custom", ...periodText(monthPeriod(month))};
}

// ── Bağlantıyla açılan İadeler kapsamı (#72) ──
const returnKinds = {yuksek: "high", "iade-alanlar": "returned", tum: "all"} as const;
/** `#yonetim/iadeler?kapsam=yuksek` → "high"; bilinmeyen veya yoksa null. */
export function returnKindFromHash(hash: string): "high" | "returned" | "all" | null {
  const kind = new URLSearchParams(hash.split("?")[1] ?? "").get("kapsam") ?? "";
  return Object.hasOwn(returnKinds, kind) ? returnKinds[kind as keyof typeof returnKinds] : null;
}

/**
 * Görünümün para birimi seçenekleri (#69 inceleme 7579082598). Seçili birim verilerde olmasa da korunur ve seçeneklere
 * eklenir; adres ile ekrandaki birim hep aynıdır, o birimde satır yoksa boş sonuç gösterilir (`empty`). Birimler birleştirilmez.
 */
export function scopeCurrencies(found: Iterable<string>, chosen: string) {
  const present = new Set(found);
  return {codes: [...new Set([...present, chosen])].sort(), currency: chosen, empty: !present.has(chosen)};
}
