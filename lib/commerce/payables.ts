/**
 * Cari İşlemler (#137): satıcı kartı, alış faturası vadesi, ödeme ve dağıtım kuralları. Sunucu (D1) ve statik demo (bellek)
 * aynı saf fonksiyonları kullanır. Tutarlar kuruş metni (`"1200000"` = 12.000,00) ve BigInt ile hesaplanır; para birimleri
 * hiçbir toplamda karışmaz. Tarihler `YYYY-MM-DD` takvim günüdür (saat dilimi etkisi yok).
 *
 * Borç yalnız stoğa dahil edilmiş (işlenmiş) faturadan doğar ve faturanın doğrulanmış **ödenecek toplamından** (KDV dahil)
 * alınır; `stockTotal` (KDV hariç stok matrahı) borç değildir. Ödenecek toplamı olmayan eski fatura "Fatura toplamı eksik"
 * olarak ayrı gösterilir, açık borca ve vadesi geçen tutara katılmaz. Vade ve ödeme kayıtları stok adedine ve maliyetine yazmaz.
 */

export const paymentMethods = ["card", "cash", "transfer"] as const;
export type PaymentMethod = typeof paymentMethods[number];
export const methodNames: Record<PaymentMethod, string> = {card: "Kart", cash: "Nakit", transfer: "Havale/EFT"};
export const maxDueDays = 3650;
export const maxAllocations = 50;

export type DueBasis = "days" | "date";
/** Faturanın vade girişi: son düzenlenen alan (`basis`) kaynaktır; diğeri fatura tarihinden türetilir. */
export type DueInput = {basis: DueBasis | null; days: number | null; date: string | null};
export type Due = {dueBasis: DueBasis | null; dueDays: number | null; dueDate: string | null};

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const dayMs = 86_400_000;
/** Geçerli takvim tarihi mi (`2026-02-30` geçersiz). */
export function validDate(value: string | null | undefined): value is string {
  const m = value ? datePattern.exec(value) : null;
  if (!m) return false;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(t).toISOString().slice(0, 10) === value;
}
const utc = (date: string) => { const [y, m, d] = date.split("-").map(Number); return Date.UTC(y, m - 1, d); };
/** Takvim günü ekler: 2026-12-19 + 30 = 2027-01-18. */
export const addDays = (date: string, days: number) => new Date(utc(date) + days * dayMs).toISOString().slice(0, 10);
/** İki tarih arasındaki takvim günü (to − from). */
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / dayMs);

/**
 * Vadeyi çözer. `days` kaynağında tarih = fatura tarihi + gün; `date` kaynağında gün = tarih − fatura tarihi. Fatura tarihi
 * yoksa yalnız girilen alan saklanır. Boş giriş "Vade girilmedi" (üçü de null). Gün 0–3650 tam sayı; vade fatura tarihinden
 * önce olamaz. Sonuç her zaman çelişkisizdir.
 */
export function resolveDue(invoiceDate: string | null, input: DueInput): {due: Due; error?: string} {
  const none: Due = {dueBasis: null, dueDays: null, dueDate: null};
  if (input.basis === "days") {
    if (input.days === null) return {due: none};
    if (!Number.isSafeInteger(input.days) || input.days < 0 || input.days > maxDueDays)
      return {due: none, error: `Vade günü 0 ile ${maxDueDays} arasında tam sayı olmalı.`};
    return {due: {dueBasis: "days", dueDays: input.days, dueDate: invoiceDate && validDate(invoiceDate) ? addDays(invoiceDate, input.days) : null}};
  }
  if (input.basis === "date") {
    if (input.date === null) return {due: none};
    if (!validDate(input.date)) return {due: none, error: "Vade tarihini kontrol edin."};
    if (!invoiceDate || !validDate(invoiceDate)) return {due: {dueBasis: "date", dueDays: null, dueDate: input.date}};
    const days = daysBetween(invoiceDate, input.date);
    if (days < 0) return {due: none, error: "Vade tarihi fatura tarihinden önce olamaz."};
    if (days > maxDueDays) return {due: none, error: `Vade fatura tarihinden en çok ${maxDueDays} gün sonra olabilir.`};
    return {due: {dueBasis: "date", dueDays: days, dueDate: input.date}};
  }
  return {due: none};
}
/** Ekranda vade özeti: "30 gün · 18.01.2027", "Aynı gün", "Vade girilmedi". */
export function dueText(due: Pick<Due, "dueDays" | "dueDate">): string {
  const date = due.dueDate ? due.dueDate.split("-").reverse().join(".") : null;
  if (due.dueDays === null && !date) return "Vade girilmedi";
  const days = due.dueDays === null ? null : due.dueDays === 0 ? "Aynı gün" : due.dueDays + " gün";
  return [days, date].filter(Boolean).join(" · ");
}

/** Satıcı kartı: Satın alma'daki satıcı kimliği; iletişim, not ve varsayılan vade günü cari kartta düzenlenir. */
export type SupplierCard = {id: string; name: string; taxNo: string | null; phone: string | null; email: string | null; note: string;
  dueDays: number | null; revision: string | null};
/** Cariye giren fatura (işlenmiş). `payable`: KDV dahil ödenecek toplam (kuruş metni); bilinmiyorsa null. */
export type PayableSource = {id: string; supplierId: string; invoiceNo: string; invoiceDate: string | null; currency: string;
  payable: string | null; dueDays: number | null; dueDate: string | null; postedAt: number | null; revision: string};
export type PaymentRecord = {id: string; supplierId: string; currency: string; amount: string; method: PaymentMethod; paidOn: string;
  note: string; reference: string; reverses: string | null; createdAt: number; actor: string};
export type AllocationRecord = {paymentId: string; invoiceId: string; amount: string};

export type InvoiceState = "missing" | "unpaid" | "partial" | "closed";
export const invoiceStateNames: Record<InvoiceState, string> = {missing: "Fatura toplamı eksik", unpaid: "Ödenmedi", partial: "Kısmi ödendi", closed: "Kapandı"};
export type PayableInvoice = PayableSource & {paid: string; open: string | null; overdue: string; state: InvoiceState};
export type PaymentView = PaymentRecord & {allocations: {invoiceId: string; invoiceNo: string; amount: string}[]; advance: string;
  /** Bu ödemeyi düzelten ters kayıt (varsa); ters kaydın kendisinde `reverses`. */
  reversedBy: string | null};
export type CurrencyTotal = {currency: string; payable: string; paid: string; open: string; overdue: string; advance: string; missing: number};
export type SupplierAccount = {supplier: SupplierCard; totals: CurrencyTotal[]; invoices: PayableInvoice[]; payments: PaymentView[]};

const big = (v: string | null | undefined) => BigInt(v ?? "0");
const text = (v: bigint) => v.toString();
/** Ters kayıtla düzeltilmiş ödemeler (ve ters kayıtlar) bakiyeye girmez. */
export const voidPayments = (payments: Pick<PaymentRecord, "id" | "reverses">[]) => {
  const out = new Set<string>();
  for (const p of payments) if (p.reverses) { out.add(p.id); out.add(p.reverses); }
  return out;
};

/** Faturaya bağlanmış geçerli ödeme toplamları (fatura → kuruş). */
export function paidByInvoice(payments: Pick<PaymentRecord, "id" | "reverses">[], allocations: AllocationRecord[]): Map<string, bigint> {
  const voided = voidPayments(payments), out = new Map<string, bigint>();
  for (const a of allocations) if (!voided.has(a.paymentId)) out.set(a.invoiceId, (out.get(a.invoiceId) ?? BigInt(0)) + big(a.amount));
  return out;
}

/** Faturanın ödeme durumu bakiyeden türer; vadesi geçen yalnız açık tutar için (vade günü bugünden önceyse). */
export function invoiceState(source: PayableSource, paid: bigint, today: string): PayableInvoice {
  if (source.payable === null) return {...source, paid: text(paid), open: null, overdue: "0", state: "missing"};
  const open = big(source.payable) - paid;
  const state: InvoiceState = open <= BigInt(0) ? "closed" : paid > BigInt(0) ? "partial" : "unpaid";
  const overdue = open > BigInt(0) && source.dueDate !== null && source.dueDate < today ? open : BigInt(0);
  return {...source, paid: text(paid), open: text(open > BigInt(0) ? open : BigInt(0)), overdue: text(overdue), state};
}

/** Satıcı cari hesapları: kart, para birimi başına toplamlar, faturalar ve ödeme geçmişi (en yeni önce). */
export function supplierAccounts(cards: SupplierCard[], invoices: PayableSource[], payments: PaymentRecord[], allocations: AllocationRecord[],
  today: string): SupplierAccount[] {
  const paid = paidByInvoice(payments, allocations), voided = voidPayments(payments);
  const reversedBy = new Map(payments.filter(p => p.reverses).map(p => [p.reverses!, p.id]));
  const invoiceNo = new Map(invoices.map(i => [i.id, i.invoiceNo]));
  return cards.map(supplier => {
    const own = invoices.filter(i => i.supplierId === supplier.id).map(i => invoiceState(i, paid.get(i.id) ?? BigInt(0), today))
      .sort((a, b) => (b.invoiceDate ?? "").localeCompare(a.invoiceDate ?? "") || (b.postedAt ?? 0) - (a.postedAt ?? 0));
    const views: PaymentView[] = payments.filter(p => p.supplierId === supplier.id).map(p => {
      const mine = allocations.filter(a => a.paymentId === p.id);
      const used = mine.reduce((n, a) => n + big(a.amount), BigInt(0));
      return {...p, allocations: mine.map(a => ({invoiceId: a.invoiceId, invoiceNo: invoiceNo.get(a.invoiceId) ?? "", amount: a.amount})),
        advance: p.reverses ? "0" : text(big(p.amount) - used), reversedBy: reversedBy.get(p.id) ?? null};
    }).sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.createdAt - a.createdAt);
    const currencies = [...new Set([...own.map(i => i.currency), ...views.map(p => p.currency)])].sort();
    const totals = currencies.map((currency): CurrencyTotal => {
      const inv = own.filter(i => i.currency === currency), known = inv.filter(i => i.state !== "missing");
      const sum = (f: (i: PayableInvoice) => bigint) => text(known.reduce((n, i) => n + f(i), BigInt(0)));
      const advance = views.filter(p => p.currency === currency && !voided.has(p.id)).reduce((n, p) => n + big(p.advance), BigInt(0));
      return {currency, payable: sum(i => big(i.payable)), paid: sum(i => big(i.paid)), open: sum(i => big(i.open)), overdue: sum(i => big(i.overdue)),
        advance: text(advance), missing: inv.length - known.length};
    });
    return {supplier, totals, invoices: own, payments: views};
  });
}

export type PaymentInput = {id: string; supplierId: string; currency: string; amount: string; method: PaymentMethod; paidOn: string;
  note: string; reference: string; allocations: {invoiceId: string; amount: string}[]};

/**
 * Dağıtım kuralı (sunucu ve demo): tutar > 0; dağıtım toplamı ödeme tutarını aşamaz; her fatura aynı satıcının, aynı para
 * biriminde, işlenmiş ve ödenecek toplamı bilinen faturası olmalı; dağıtılan tutar faturanın güncel açık tutarını aşamaz.
 * Kalan kısım avanstır. Hata yoksa null döner.
 */
export function allocationProblem(input: Pick<PaymentInput, "supplierId" | "currency" | "amount" | "allocations">,
  invoices: Map<string, PayableSource>, paid: Map<string, bigint>): string | null {
  const amount = big(input.amount);
  if (amount <= BigInt(0)) return "Ödeme tutarı sıfırdan büyük olmalı.";
  if (new Set(input.allocations.map(a => a.invoiceId)).size !== input.allocations.length) return "Bir faturaya tek dağıtım satırı girin.";
  let total = BigInt(0);
  for (const a of input.allocations) {
    const value = big(a.amount), inv = invoices.get(a.invoiceId);
    if (value <= BigInt(0)) return "Dağıtım tutarı sıfırdan büyük olmalı.";
    if (!inv || inv.supplierId !== input.supplierId) return "Ödeme yalnız aynı satıcının faturasına dağıtılabilir.";
    if (inv.currency !== input.currency) return "Ödeme yalnız aynı para birimindeki faturaya dağıtılabilir.";
    if (inv.payable === null) return (inv.invoiceNo || "Fatura") + ": fatura toplamı eksik; önce ödenecek toplamı girin.";
    const open = big(inv.payable) - (paid.get(inv.id) ?? BigInt(0));
    if (value > open) return (inv.invoiceNo || "Fatura") + ": dağıtım faturanın açık tutarını aşıyor.";
    total += value;
  }
  if (total > amount) return "Dağıtım toplamı ödeme tutarını aşamaz.";
  return null;
}

/**
 * Formdaki vade girişi (#137): gün ve tarih alanı birlikte gösterilir; son düzenlenen alan (`basis`) kaynaktır, diğeri fatura
 * tarihinden hesaplanır. Fatura tarihi değişince kaynak korunarak türetilen alan yeniden hesaplanır.
 */
export type DueDraft = {basis: DueBasis | null; daysText: string; date: string};
export const emptyDue: DueDraft = {basis: null, daysText: "", date: ""};
export const dueDraftOf = (d: Partial<Due>): DueDraft =>
  ({basis: d.dueBasis ?? null, daysText: d.dueDays === null || d.dueDays === undefined ? "" : String(d.dueDays), date: d.dueDate ?? ""});
export function editDue(invoiceDate: string | null, draft: DueDraft): DueDraft {
  const known = validDate(invoiceDate) ? invoiceDate : null;
  if (draft.basis === "days") {
    const text = draft.daysText.trim(), days = /^\d{1,4}$/.test(text) ? Number(text) : null;
    return {...draft, date: known && days !== null && days <= maxDueDays ? addDays(known, days) : ""};
  }
  if (draft.basis === "date") {
    const days = known && validDate(draft.date) ? daysBetween(known, draft.date) : null;
    return {...draft, daysText: days !== null && days >= 0 && days <= maxDueDays ? String(days) : ""};
  }
  return draft;
}
/** Form girişini kayıt alanlarına çevirir; kaynak alan geçersizse hata döner (kayıt yapılmaz). */
export function dueInputOf(draft: DueDraft): {input: DueInput; error?: string} {
  if (draft.basis === "days") {
    const text = draft.daysText.trim();
    if (!text) return {input: {basis: null, days: null, date: null}};
    if (!/^\d{1,4}$/.test(text) || Number(text) > maxDueDays) return {input: {basis: null, days: null, date: null}, error: `Vade günü 0 ile ${maxDueDays} arasında tam sayı olmalı.`};
    return {input: {basis: "days", days: Number(text), date: draft.date || null}};
  }
  if (draft.basis === "date") {
    if (!draft.date) return {input: {basis: null, days: null, date: null}};
    return {input: {basis: "date", days: draft.daysText ? Number(draft.daysText) : null, date: draft.date}};
  }
  return {input: {basis: null, days: null, date: null}};
}

/**
 * Satıcı varsayılan vadesi (#142 inceleme 4990985201). Vade elle girilmediyse (boş ya da önceki satıcının varsayılanı) yeni
 * satıcının varsayılan günü uygulanır (kaynak: gün, fatura tarihinden hesaplanır); yeni satıcının varsayılanı yoksa önceki
 * otomatik vade kaldırılır. Elle girilen vade ve kayıtlı faturanın vadesi korunur. Açılır listeden seçim, PDF'den tanınan
 * satıcı ve satıcı değişimi aynı kuralı kullanır.
 */
export function supplierDue(invoiceDate: string | null, current: {due: DueDraft; auto: boolean}, fallback: number | null | undefined): {due: DueDraft; auto: boolean} {
  const empty = current.due.basis === null && !current.due.daysText.trim() && !current.due.date;
  if (!empty && !current.auto) return current;
  if (fallback === null || fallback === undefined) return current.auto ? {due: emptyDue, auto: false} : current;
  return {due: editDue(invoiceDate, {basis: "days", daysText: String(fallback), date: ""}), auto: true};
}
