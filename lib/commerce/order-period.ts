/**
 * Siparişler dönem seçimi (#140): Son 7/14 gün (panelin mağaza kayıtları), Yıl (1 Ocak–31 Aralık) ve Özel tarih aralığı (iki
 * tarih dahil). Günler Türkiye saatiyle; yıl ve özel aralık kalıcı sipariş geçmişinden (#52) okunur. Liste, sayaç ve CSV
 * aynı kayıt kümesinden türediği için kapsam tek yerde belirlenir. Satış özetinin dönemi bundan bağımsızdır.
 */
import type { Period } from "./insights";
import { dateFloor, istanbulDate } from "./management";
import { day, since } from "./model";

export type OrderPeriod = {kind: "days"; days: 7 | 14} | {kind: "year"; year: number} | {kind: "range"; start: string; end: string};
export const defaultOrderPeriod: OrderPeriod = {kind: "days", days: 7};
/** Geçmiş ucunun en uzun aralığı ile aynı (`historyMaxDays`). */
export const maxOrderRangeDays = 400;

const pattern = /^(\d{4})-(\d{2})-(\d{2})$/;
export function calendarDate(value: string): boolean {
  const m = pattern.exec(value);
  if (!m) return false;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toISOString().slice(0, 10) === value;
}
const text = (d: string) => d.split("-").reverse().join(".");

export type ResolvedPeriod = {
  /** [start, end) Türkiye saatiyle; geçersiz seçimde null. */
  period: Period | null;
  /** Geçmiş okuması: `YYYY-MM-DD` başlangıç ve bitiş (dahil); son günler seçiminde null (panel kayıtları). */
  history: {start: string; end: string} | null;
  label: string;
  error?: string;
};

export function resolveOrderPeriod(p: OrderPeriod, now: number): ResolvedPeriod {
  if (p.kind === "days") {
    const start = since(now, p.days);
    return {period: {start, end: now + 1}, history: null, label: "Son " + p.days + " gün"};
  }
  if (p.kind === "year") {
    const start = p.year + "-01-01", end = p.year + "-12-31";
    return {period: {start: dateFloor(start), end: dateFloor(end) + day}, history: {start, end}, label: String(p.year)};
  }
  if (!p.start || !p.end) return {period: null, history: null, label: "Özel tarih aralığı", error: "Başlangıç ve bitiş tarihini seçin."};
  if (!calendarDate(p.start) || !calendarDate(p.end)) return {period: null, history: null, label: "Özel tarih aralığı", error: "Tarihleri GG.AA.YYYY biçiminde seçin."};
  if (p.start > p.end) return {period: null, history: null, label: "Özel tarih aralığı", error: "Başlangıç tarihi bitiş tarihinden sonra olamaz."};
  const days = Math.round((dateFloor(p.end) - dateFloor(p.start)) / day) + 1;
  if (days > maxOrderRangeDays) return {period: null, history: null, label: "Özel tarih aralığı", error: `Aralık en çok ${maxOrderRangeDays} gün olabilir.`};
  return {period: {start: dateFloor(p.start), end: dateFloor(p.end) + day}, history: {start: p.start, end: p.end}, label: text(p.start) + " – " + text(p.end)};
}

/** Yıl seçenekleri: içinde bulunulan yıldan geriye (en eski kaydın yılına kadar, en az 5 yıl). */
export function orderYears(now: number, oldest: number | null): number[] {
  const current = Number(istanbulDate(now).slice(0, 4)), first = Math.min(current - 4, oldest === null ? current : Number(istanbulDate(oldest).slice(0, 4)));
  return Array.from({length: current - first + 1}, (_, i) => current - i);
}

/** Dönemdeki kayıtlar (seçili para birimi), yeniden eskiye. Doğrudan satışlar panelden, mağaza kayıtları dönem kaynağından. */
export function periodOrders<T extends {at: number; currency: string}>(orders: T[], period: Period, currency: string): T[] {
  return orders.filter(o => o.at >= period.start && o.at < period.end && o.currency === currency).sort((a, b) => b.at - a.at);
}
