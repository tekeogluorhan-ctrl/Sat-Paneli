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

const istanbulDay = (at: number) => new Date(at + 3 * 3_600_000).toISOString().slice(0, 10);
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

export const returnKinds = ["goods", "refund"] as const;
/** `goods`: mal iadesi (borçtan düşer, Borç); `refund`: tedarikçinin fiilen geri ödediği para (Alacak). */
export type ReturnKind = typeof returnKinds[number];
export const returnNames: Record<ReturnKind, string> = {goods: "Mal iadesi", refund: "Para iadesi"};
/** Tedarikçi iadesi (#147). `method` yalnız para iadesinde; `invoiceId`/`paymentId` isteğe bağlı bağ (en çok biri). */
export type ReturnRecord = {id: string; supplierId: string; kind: ReturnKind; currency: string; amount: string; method: PaymentMethod | null; returnedOn: string;
  note: string; reference: string; invoiceId: string | null; paymentId: string | null; reverses: string | null; createdAt: number; actor: string};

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
/** `paid`: bağlanan ödemeler; `returned`/`refunded`: faturaya bağlı mal ve para iadeleri (#147). */
export type PayableInvoice = PayableSource & {paid: string; returned: string; refunded: string; open: string | null; overdue: string; state: InvoiceState};
export type PaymentView = PaymentRecord & {allocations: {invoiceId: string; invoiceNo: string; amount: string}[]; advance: string;
  /** Bu ödemeyi düzelten ters kayıt (varsa); ters kaydın kendisinde `reverses`. */
  reversedBy: string | null};
export type ReturnView = ReturnRecord & {invoiceNo: string | null; paymentOn: string | null; reversedBy: string | null};
/** `advance`: tedarikçideki alacağımız (avans, faturayı aşan veya bağsız mal iadesi; alınan para iadesi düşülmüş). */
export type CurrencyTotal = {currency: string; payable: string; paid: string; open: string; overdue: string; advance: string; missing: number};
export type SupplierAccount = {supplier: SupplierCard; totals: CurrencyTotal[]; invoices: PayableInvoice[]; payments: PaymentView[]; returns: ReturnView[]};

const big = (v: string | null | undefined) => BigInt(v ?? "0");
const text = (v: bigint) => v.toString();
/** Ters kayıtla düzeltilmiş ödemeler (ve ters kayıtlar) bakiyeye girmez. */
export const voidPayments = (payments: {id: string; reverses: string | null}[]) => {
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

const zero = BigInt(0);
const sumOf = <T,>(rows: T[], f: (row: T) => string | null) => rows.reduce((n, r) => n + big(f(r)), zero);
/** Ters kaydı olmayan (etkin) iadeler. */
export const activeReturns = (returns: ReturnRecord[]) => { const voided = voidPayments(returns); return returns.filter(r => !voided.has(r.id)); };
/** Faturayı kapatan net tutar (fatura → kuruş): bağlı ödemeler + mal iadeleri − para iadeleri. */
export function settledByInvoice(payments: Pick<PaymentRecord, "id" | "reverses">[], allocations: AllocationRecord[], returns: ReturnRecord[]): Map<string, bigint> {
  const out = paidByInvoice(payments, allocations);
  for (const r of activeReturns(returns)) if (r.invoiceId)
    out.set(r.invoiceId, (out.get(r.invoiceId) ?? zero) + (r.kind === "goods" ? big(r.amount) : -big(r.amount)));
  return out;
}

/** Faturanın ödeme durumu bakiyeden türer; vadesi geçen yalnız açık tutar için (vade günü bugünden önceyse). */
export function invoiceState(source: PayableSource, paid: bigint, today: string, returned = zero, refunded = zero): PayableInvoice {
  const parts = {paid: text(paid), returned: text(returned), refunded: text(refunded)}, settled = paid + returned - refunded;
  if (source.payable === null) return {...source, ...parts, open: null, overdue: "0", state: "missing"};
  const open = big(source.payable) - settled;
  const state: InvoiceState = open <= BigInt(0) ? "closed" : settled > BigInt(0) ? "partial" : "unpaid";
  const overdue = open > BigInt(0) && source.dueDate !== null && source.dueDate < today ? open : BigInt(0);
  return {...source, ...parts, open: text(open > BigInt(0) ? open : BigInt(0)), overdue: text(overdue), state};
}

/** Satıcı cari hesapları: kart, para birimi başına toplamlar, faturalar ve ödeme geçmişi (en yeni önce). */
export function supplierAccounts(cards: SupplierCard[], invoices: PayableSource[], payments: PaymentRecord[], allocations: AllocationRecord[],
  today: string, returns: ReturnRecord[] = []): SupplierAccount[] {
  const paid = paidByInvoice(payments, allocations), voided = voidPayments(payments);
  const reversedBy = new Map(payments.filter(p => p.reverses).map(p => [p.reverses!, p.id]));
  const invoiceNo = new Map(invoices.map(i => [i.id, i.invoiceNo]));
  const live = activeReturns(returns), returnReversed = new Map(returns.filter(r => r.reverses).map(r => [r.reverses!, r.id]));
  const linked = (id: string, kind: ReturnKind) => sumOf(live.filter(r => r.invoiceId === id && r.kind === kind), r => r.amount);
  return cards.map(supplier => {
    const own = invoices.filter(i => i.supplierId === supplier.id)
      .map(i => invoiceState(i, paid.get(i.id) ?? BigInt(0), today, linked(i.id, "goods"), linked(i.id, "refund")))
      .sort((a, b) => (b.invoiceDate ?? "").localeCompare(a.invoiceDate ?? "") || (b.postedAt ?? 0) - (a.postedAt ?? 0));
    const views: PaymentView[] = payments.filter(p => p.supplierId === supplier.id).map(p => {
      const mine = allocations.filter(a => a.paymentId === p.id);
      // Ödemeye bağlı para iadesi o ödemenin avansından düşer.
      const used = sumOf(mine, a => a.amount) + sumOf(live.filter(r => r.kind === "refund" && r.paymentId === p.id), r => r.amount);
      return {...p, allocations: mine.map(a => ({invoiceId: a.invoiceId, invoiceNo: invoiceNo.get(a.invoiceId) ?? "", amount: a.amount})),
        advance: p.reverses ? "0" : text(big(p.amount) - used), reversedBy: reversedBy.get(p.id) ?? null};
    }).sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.createdAt - a.createdAt);
    const mine: ReturnView[] = returns.filter(r => r.supplierId === supplier.id).map(r => ({...r, invoiceNo: r.invoiceId ? invoiceNo.get(r.invoiceId) ?? "" : null,
      paymentOn: payments.find(p => p.id === r.paymentId)?.paidOn ?? null, reversedBy: returnReversed.get(r.id) ?? null}))
      .sort((a, b) => b.returnedOn.localeCompare(a.returnedOn) || b.createdAt - a.createdAt);
    const currencies = [...new Set([...own.map(i => i.currency), ...views.map(p => p.currency), ...mine.map(r => r.currency)])].sort();
    const totals = currencies.map((currency): CurrencyTotal => {
      const inv = own.filter(i => i.currency === currency), known = inv.filter(i => i.state !== "missing");
      const sum = (f: (i: PayableInvoice) => bigint) => text(known.reduce((n, i) => n + f(i), BigInt(0)));
      const free = live.filter(r => r.supplierId === supplier.id && r.currency === currency && !r.invoiceId && !r.paymentId);
      const advance = views.filter(p => p.currency === currency && !voided.has(p.id)).reduce((n, p) => n + big(p.advance), BigInt(0))
        // Faturayı aşan kapama (ör. ödenmiş faturaya mal iadesi) ve bağsız iadeler tedarikçideki alacağımızdır.
        + known.reduce((n, i) => { const over = big(i.paid) + big(i.returned) - big(i.refunded) - big(i.payable); return over > zero ? n + over : n; }, zero)
        + sumOf(free.filter(r => r.kind === "goods"), r => r.amount) - sumOf(free.filter(r => r.kind === "refund"), r => r.amount);
      return {currency, payable: sum(i => big(i.payable)), paid: sum(i => big(i.paid)), open: sum(i => big(i.open)), overdue: sum(i => big(i.overdue)),
        advance: text(advance), missing: inv.length - known.length};
    });
    return {supplier, totals, invoices: own, payments: views, returns: mine};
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

/** Satın alma'da faturayla birlikte girilen ödeme (#148). Taslakta yalnız niyettir; ödeme kaydı kesinleştirmeyle oluşur. */
export type InvoicePayment = {amount: string | null; method: PaymentMethod | null; paidOn: string | null};
export const noPayRight = "Faturayla ödeme kaydetmek için Cari İşlemler düzenleme yetkisi gerekir. Ödeme bilgisini kaldırın veya yetkili kullanıcıdan onay isteyin.";
/** Kesinleştirme engeli; ödeme bilgisi yoksa null. Ödeme faturanın ödenecek toplamını aşamaz. */
export function invoicePaymentProblem(p: InvoicePayment | null | undefined, payable: string | null | undefined, today: string): string | null {
  if (!p) return null;
  if (!p.amount || big(p.amount) <= zero) return "Faturayla ödeme: tutarı girin veya ödeme bilgisini temizleyin.";
  if (!p.method) return "Faturayla ödeme: yöntemi seçin.";
  if (!validDate(p.paidOn) || p.paidOn > today) return "Faturayla ödeme: tarih bugün veya daha önce olmalı.";
  if (!payable) return "Faturayla ödeme: önce ödenecek toplamı (KDV dahil) girin.";
  if (big(p.amount) > big(payable)) return "Faturayla ödeme: tutar ödenecek toplamı aşamaz. Fazlasını Cari İşlemler'de avans olarak girin.";
  return null;
}
export const samePayment = (a: InvoicePayment | null | undefined, b: InvoicePayment | null | undefined) =>
  a && b ? a.amount === b.amount && a.method === b.method && a.paidOn === b.paidOn : !a && !b;

export type ReturnInput = {id: string; supplierId: string; kind: ReturnKind; currency: string; amount: string; method: PaymentMethod | null; returnedOn: string;
  note: string; reference: string; invoiceId: string | null; paymentId: string | null};

const money = (v: bigint) => { const s = v.toString().padStart(3, "0"); return s.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ".") + "," + s.slice(-2); };
/**
 * Tek satıcının kayıtları tutarlı mı (#147). İade, ters kayıt veya toplam düzeltmesinden **sonraki** hâl denetlenir:
 * - faturaya bağlı mal iadesi fatura toplamını, para iadesi o faturaya bağlanmış ödemeyi aşamaz;
 * - ödemeye bağlı para iadesi ödemenin faturaya dağıtılmamış kısmını aşamaz;
 * - para iadesi tedarikçideki alacağımızı aşamaz. Böylece aynı tutar bakiyeyi iki kez azaltmaz.
 */
export function returnProblem(invoices: PayableSource[], payments: PaymentRecord[], allocations: AllocationRecord[], returns: ReturnRecord[]): string | null {
  const supplierId = invoices[0]?.supplierId ?? payments[0]?.supplierId ?? returns[0]?.supplierId;
  if (!supplierId) return null;
  const [acc] = supplierAccounts([{id: supplierId} as SupplierCard], invoices, payments, allocations, "", returns);
  for (const i of acc.invoices) {
    const no = i.invoiceNo || "Fatura";
    if (i.payable === null) { if (i.returned !== "0" || i.refunded !== "0") return no + ": fatura toplamı eksik; önce ödenecek toplamı girin."; continue; }
    if (big(i.returned) > big(i.payable)) return no + ": mal iadeleri fatura toplamını aşamaz (" + money(big(i.payable)) + ").";
    if (big(i.refunded) > big(i.paid)) return no + ": para iadesi faturaya bağlı ödemeyi aşamaz (" + money(big(i.paid)) + ").";
  }
  for (const p of acc.payments) if (big(p.advance) < zero)
    return "Para iadesi ödemenin faturaya dağıtılmamış kısmını aşıyor. Ödeme faturaya dağıtıldıysa iadeyi o faturaya bağlayın.";
  for (const t of acc.totals) if (big(t.advance) < zero)
    return "Para iadesi tedarikçideki alacağınızı aşıyor. Mal iadesi varsa önce onu kaydedin veya para iadesini ilgili faturaya bağlayın.";
  return null;
}
/** Yeni iadenin alan ve bağ denetimi; tutarlılık `returnProblem` ile. */
export function returnInputProblem(input: ReturnInput, invoices: PayableSource[], payments: PaymentRecord[], today: string): string | null {
  if (big(input.amount) <= zero) return "İade tutarı sıfırdan büyük olmalı.";
  if (!validDate(input.returnedOn) || input.returnedOn > today) return "İade tarihi bugün veya daha önce olmalı.";
  if (input.kind === "refund" && !input.method) return "Para iadesinin yöntemini seçin.";
  if (input.kind === "goods" && input.method) return "Mal iadesinde ödeme yöntemi olmaz; tedarikçi para gönderdiyse ayrıca para iadesi girin.";
  if (input.invoiceId && input.paymentId) return "İadeyi faturaya veya ödemeye bağlayın; ikisine birden bağlanmaz.";
  if (input.kind === "goods" && input.paymentId) return "Mal iadesi faturaya bağlanır.";
  const link = input.invoiceId ? invoices.find(i => i.id === input.invoiceId) : input.paymentId ? payments.find(p => p.id === input.paymentId && !p.reverses) : null;
  if (link === undefined || (link && link.supplierId !== input.supplierId)) return "İade yalnız aynı carinin kaydına bağlanabilir.";
  if (link && link.currency !== input.currency) return "İade yalnız aynı para birimindeki kayda bağlanabilir.";
  if (input.paymentId && voidPayments(payments).has(input.paymentId)) return "Ters kayıtla düzeltilmiş ödemeye iade bağlanamaz.";
  return null;
}
export const newReturn = (input: ReturnInput, createdAt: number, actor: string): ReturnRecord => ({...input, reverses: null, createdAt, actor});

// ── Cari ekstre (#147) ───────────────────────────────────────────────────────────────────────────────────────
export type BalanceSide = "Borç" | "Alacak" | "Kapalı";
/** İşaretli bakiye (alacak − borç): artı "Alacak" (tedarikçiye borcumuz), eksi "Borç" (tedarikçideki alacağımız). */
export const balanceSide = (balance: string): BalanceSide => { const v = big(balance); return v > zero ? "Alacak" : v < zero ? "Borç" : "Kapalı"; };
export type StatementRow = {id: string; kind: "invoice" | "payment" | ReturnKind; reversal: boolean; date: string; label: string; reference: string; description: string;
  method: PaymentMethod | null; debit: string | null; credit: string | null; balance: string; invoiceId: string | null};
export type Statement = {currency: string; opening: string; rows: StatementRow[]; debit: string; credit: string; closing: string};
const kindOrder = {invoice: 0, payment: 1, goods: 2, refund: 3} as const;
const shortDate = (d: string) => d.split("-").reverse().join(".");

/**
 * Tedarikçi hesabı ekstresi, para birimi başına ayrı. Alış faturası Alacak; ödeme ve mal iadesi Borç; fiilî para iadesi
 * Alacak. Ters kayıt kendi tarihinde karşı sütuna yazılır. Sıra: tarih → fatura, ödeme, mal iadesi, para iadesi → ters kayıt
 * sonra → kayıt anı → kimlik. `from` verilince önceki hareketler `opening` olarak devreder. Fatura toplamı eksikse satır
 * görünür, bakiyeye girmez.
 */
export function supplierStatements(account: SupplierAccount, range: {from?: string | null; to?: string | null} = {}): Statement[] {
  type Entry = Omit<StatementRow, "balance"> & {currency: string; at: number; amount: bigint; side: "debit" | "credit"};
  const entries: Entry[] = [];
  const add = (e: Omit<Entry, "debit" | "credit">) => entries.push({...e, debit: e.side === "debit" && e.amount > zero ? text(e.amount) : null,
    credit: e.side === "credit" && e.amount > zero ? text(e.amount) : null});
  for (const i of account.invoices) add({id: i.id, kind: "invoice", reversal: false, label: "Alış faturası", currency: i.currency, method: null, at: i.postedAt ?? 0, invoiceId: i.id,
    date: i.invoiceDate ?? (i.postedAt ? istanbulDay(i.postedAt) : ""), amount: big(i.payable), side: "credit",
    reference: i.invoiceNo || "Numarasız fatura", description: i.payable === null ? "Fatura toplamı eksik" : "Satın alma kaydı"});
  for (const p of account.payments) {
    const original = p.reverses ? account.payments.find(x => x.id === p.reverses) : null;
    add({id: p.id, kind: "payment", reversal: !!p.reverses, label: p.reverses ? "Ödeme ters kaydı" : "Ödeme", currency: p.currency, method: p.method, at: p.createdAt,
      date: p.paidOn, amount: big(p.amount), side: p.reverses ? "credit" : "debit", invoiceId: p.allocations.length === 1 ? p.allocations[0].invoiceId : null,
      reference: (original ?? p).allocations.map(a => a.invoiceNo || "Numarasız fatura").join(", ") || p.reference,
      description: [original && shortDate(original.paidOn) + " tarihli ödeme", p.note, p.reference && "Dekont " + p.reference].filter(Boolean).join(" · ")});
  }
  for (const r of account.returns) {
    const original = r.reverses ? account.returns.find(x => x.id === r.reverses) : null;
    add({id: r.id, kind: r.kind, reversal: !!r.reverses, label: returnNames[r.kind] + (r.reverses ? " ters kaydı" : ""), currency: r.currency, method: r.method, at: r.createdAt,
      date: r.returnedOn, amount: big(r.amount), side: (r.kind === "goods") === !r.reverses ? "debit" : "credit", invoiceId: r.invoiceId,
      reference: r.invoiceId ? r.invoiceNo || "Numarasız fatura" : r.reference,
      description: [original && shortDate(original.returnedOn) + " tarihli kayıt", r.paymentOn && shortDate(r.paymentOn) + " tarihli ödeme",
        r.note || (r.kind === "goods" && r.invoiceId ? "Faturaya bağlı iade" : ""), r.reference && "Belge " + r.reference].filter(Boolean).join(" · ")});
  }
  entries.sort((a, b) => a.date.localeCompare(b.date) || Number(a.reversal) - Number(b.reversal) || kindOrder[a.kind] - kindOrder[b.kind] || a.at - b.at || a.id.localeCompare(b.id));
  return [...new Set(entries.map(e => e.currency))].sort().map(currency => {
    let balance = zero, opening = zero, debit = zero, credit = zero;
    const rows: StatementRow[] = [];
    for (const {currency: own, at, amount, side, ...row} of entries) {
      void at;
      if (own !== currency || (range.to && row.date > range.to)) continue;
      balance += side === "credit" ? amount : -amount;
      if (range.from && row.date < range.from) { opening = balance; continue; }
      if (side === "credit") credit += amount; else debit += amount;
      rows.push({...row, balance: text(balance)});
    }
    return {currency, opening: text(opening), rows, debit: text(debit), credit: text(credit), closing: text(balance)};
  });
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
