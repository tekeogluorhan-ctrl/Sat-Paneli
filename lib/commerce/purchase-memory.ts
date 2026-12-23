/**
 * Statik demo satın alma istemcisi (#114): sunucudaki kuralların bellek içi karşılığı. Taslak, ürün arama (ilk 20), kontrol,
 * mükerrer fatura, elle girişe bağlama ve tek seferde stoğa dahil etme aynı saf fonksiyonlarla (`purchase.ts`, `StockPlan`)
 * çalışır. Ağ isteği, dosya yüklemesi ve PDF okuma yoktur; belgeler tarayıcı belleğinde (`blob:`) tutulur, yenilemede silinir.
 */
import { pdfFileProblem } from "./fulfillment";
import {
  docKey, fold, invoiceKey, omit, postedPreview, purchasePreview, purchaseProblems, searchPage,
  type HistoryRow, type LinkCandidate, type NewProduct, type Purchase, type PurchaseCheck, type PurchaseDraftInput, type PurchaseLine,
  type PurchaseSummary, type SearchItem, type Supplier,
} from "./purchase";
import { archivedCard } from "./product-archive";
import { parseMoney } from "./stock-ledger";
import { istanbulDate } from "./management";
import {
  allocationProblem, invoicePaymentProblem, newReturn, paidByInvoice, resolveDue, returnInputProblem, returnProblem, settledByInvoice, supplierAccounts, validDate, type ReturnInput, type ReturnRecord,
  type AllocationRecord, type PayableSource, type PaymentInput, type PaymentRecord, type SupplierCard,
} from "./payables";
import type { PayableCommand } from "./panel-commands";
import { parseHistoryFilter, supplierHistory } from "./supplier-history";
import { newBalance, StockPlan, type StockBalance, type StockMovement } from "./stock-plan";

type Reply<T> = {ok: boolean; status: number; body: T};
type Body = Record<string, unknown> & {error?: string};
export type MemoryCard = {id: string; sku: string; name: string; barcode: string; variant: string; units: number; unit?: string | null; content?: number;
  /** Arşivdeki kart (#145) aramada çıkmaz ve yeni alışa girmez. */
  archived?: boolean};
export type MemoryDeps = {
  now: () => number; newId: () => string;
  cards: () => MemoryCard[];
  balances: () => Map<string, StockBalance>;
  movements: () => StockMovement[];
  /** Planı uygular, yeni kartları açar ve `received` (alınan adet) farkını kartlara yazar. Başarısızsa hiçbir şey yazılmaz. */
  commit: (plan: StockPlan, cards: NewProduct[], received: Map<string, number>) => void;
};
export const demoReaderMessage = "Örnek çalışma alanında PDF okuma yok. Taslağı elle doldurabilirsiniz; gerçek hesapta okuma sunucuda yapılır.";

const clone = <T>(v: T): T => structuredClone(v);
const ok = <T extends Body>(body: T, status = 200): Reply<T> => ({ok: status < 300, status, body: clone(body)});
const fail = (status: number, error: string, extra: Body = {}): Reply<Body> => ({ok: false, status, body: {error, ...clone(extra)}});

export type MemoryPurchaseSeed = {
  supplier: Extract<PayableCommand, {action: "add-supplier"}>;
  draft: PurchaseDraftInput;
  file: {name: string; bytes: Uint8Array<ArrayBuffer>};
  followUps: Extract<PayableCommand, {action: "pay" | "return"}>[];
};

export function createMemoryPurchases(d: MemoryDeps, seed?: MemoryPurchaseSeed) {
  const suppliers: SupplierCard[] = [];
  // Cari (#137): ödemeler, dağıtımlar ve işlenmiş fatura vade/toplam düzeltme kayıtları (sunucudaki tabloların bellek karşılığı).
  const payments: (PaymentRecord & {hash: string})[] = [];
  const allocations: AllocationRecord[] = [];
  const returns: (ReturnRecord & {hash: string})[] = [];
  const termChanges: {invoiceId: string; at: number; actor: string; reason: string; before: Record<string, unknown>; after: Record<string, unknown>}[] = [];
  const today = () => istanbulDate(d.now());
  const sources = (): PayableSource[] => [...invoices.values()].filter(p => p.status === "posted" && p.supplierId).map(p => ({id: p.id,
    supplierId: p.supplierId!, invoiceNo: p.invoiceNo, invoiceDate: p.invoiceDate, currency: p.currency, payable: p.payableTotal ?? null,
    dueDays: p.dueDays ?? null, dueDate: p.dueDate ?? null, postedAt: p.postedAt, revision: p.revision, hasFile: !!p.file}));
  const accounts = () => supplierAccounts(suppliers, sources(), payments.map(p => omit(p, "hash")), allocations, today(), returns.map(r => omit(r, "hash")));
  /** Tek satıcının kayıtları (#147): `returnProblem` bu küme üzerinde. */
  const ofSupplier = (id: string) => ({invoices: sources().filter(i => i.supplierId === id), payments: payments.filter(p => p.supplierId === id),
    returns: returns.filter(r => r.supplierId === id)});
  const invoices = new Map<string, Purchase & {fileUrl?: string; waybillUrl?: string}>();
  const matches = new Map<string, string>();
  const card = (id: string) => d.cards().find(c => c.id === id);
  const withProducts = (p: Purchase): Purchase => ({...p, supplierName: suppliers.find(s => s.id === p.supplierId)?.name ?? null,
    lines: p.lines.map(l => ({...l, product: l.match && "new" in l.match ? {...l.match.new}
      : l.match ? (c => c ? {id: c.id, name: c.name, sku: c.sku, barcode: c.barcode, variant: c.variant} : null)(card(l.match.product)) : null}))});

  /** Sunucudaki gibi: yalnız faturanın yazdığı hareketler ve kart başına ondan önceki hareket (kesin onay anı bakiyesi). */
  function posted(p: Purchase) {
    const all = d.movements(), mine = new Set(p.lines.flatMap(l => !l.link && l.movementId ? [l.movementId] : []));
    const own = all.filter(m => mine.has(m.id));
    const previous = new Map<string, StockMovement | null>();
    for (const m of own) {
      const firstSeq = Math.min(...own.filter(x => x.productId === m.productId).map(x => x.seq));
      if (firstSeq <= 1) previous.set(m.productId, null);
      else { const prior = all.find(x => x.productId === m.productId && x.seq === firstSeq - 1); if (prior) previous.set(m.productId, prior); }
    }
    return postedPreview(p.lines, own, previous);
  }
  function check(id: string): PurchaseCheck {
    const p = withProducts(invoices.get(id)!);
    const balances = d.balances();
    // İşlenmiş fatura yeniden önizlenmez: stok etkisi faturanın yazdığı hareketlerden.
    const items = p.status === "posted" ? posted(p) : purchasePreview(p.lines, balances);
    const problems = p.status === "posted" ? [] : purchaseProblems(p, {hasFile: !!p.file});
    const paymentProblem = p.status === "draft" ? invoicePaymentProblem(p.payment, p.payableTotal, today()) : null;
    if (paymentProblem) problems.push({line: null, text: paymentProblem});
    if (p.status === "draft") for (const l of p.lines) if (l.match && "product" in l.match) {
      const held = card(l.match.product);
      if (held?.archived) problems.push({line: l.id, text: archivedCard(held.name)});
    }
    if (p.status === "draft") for (const l of p.lines) if (l.match && "new" in l.match) {
      const n = l.match.new, clash = d.cards().find(c => c.sku === n.sku || (n.barcode && c.barcode === n.barcode));
      if (clash) problems.push({line: l.id, text: `${l.docName}: Yeni ürünün SKU/barkodu "${clash.name} · ${clash.sku}" kartında kullanılıyor. Mevcut ürünü seçin veya kodu değiştirin.`});
    }
    const used = new Set([...invoices.values()].flatMap(x => x.lines.flatMap(l => x.id !== id || x.status === "posted" ? [l.movementId, x.id !== id ? l.link : null] : [])));
    const since = d.now() - 60 * 86_400_000;
    const receipts: LinkCandidate[] = p.status === "draft" ? d.movements().filter(m => (m.kind === "receipt" || m.kind === "opening") &&
      (m.sourceType === "form" || m.sourceType === "excel") && m.recordedAt >= since && !used.has(m.id) &&
      p.lines.some(l => l.match && "product" in l.match && l.match.product === m.productId))
      .map(m => ({id: m.id, productId: m.productId, units: m.units, value: m.value, at: m.recordedAt, source: m.sourceType})) : [];
    const links: Record<string, LinkCandidate[]> = {};
    for (const l of p.lines) {
      const pid = l.match && "product" in l.match ? l.match.product : null;
      const exact = receipts.filter(r => r.productId === pid && r.units === l.units && r.value === l.total);
      if (exact.length) links[l.id] = exact;
    }
    const linked = new Set(p.lines.flatMap(l => l.link ? [l.link] : []));
    const nearby = receipts.filter(r => !linked.has(r.id) && p.lines.some(l => !l.link && l.match && "product" in l.match && l.match.product === r.productId));
    const twin = [...invoices.values()].find(x => x.id !== id && x.status === "posted" && x.supplierId && x.supplierId === p.supplierId && invoiceKey(x.invoiceNo) === invoiceKey(p.invoiceNo));
    const duplicate = twin ? {id: twin.id, postedAt: twin.postedAt ?? 0} : null;
    if (duplicate) problems.push({line: null, text: "Bu satıcının aynı numaralı faturası daha önce stoğa dahil edildi."});
    return {purchase: p, problems, items, links, nearby, duplicate};
  }

  function save(c: {action: string} & Record<string, unknown>): Reply<Body> {
    const now = d.now();
    if (c.action === "save-supplier") {
      const name = String(c.name).trim(), key = fold(name);
      let s = suppliers.find(x => fold(x.name) === key);
      if (!s) { s = {id: String(c.id), name, taxNo: (c.taxNo as string | null) ?? null, phone: null, email: null, note: "", dueDays: null, revision: null};
        suppliers.push(s); }
      return ok({supplier: s, suppliers});
    }
    if (c.action === "delete-draft") {
      const p = invoices.get(String(c.id));
      if (!p || p.revision !== c.revision || p.status !== "draft") return fail(409, "Bu fatura başka bir oturumda değişti.");
      invoices.delete(p.id);
      return ok({deleted: p.id});
    }
    if (c.action === "save-draft") {
      const draft = c.draft as PurchaseDraftInput, prior = invoices.get(draft.id);
      if (draft.revision === null ? !!prior : !prior || prior.revision !== draft.revision) return fail(409, "Bu fatura başka bir oturumda değişti. Güncel taslağı açıp yeniden kaydedin.");
      if (prior?.status === "posted") return fail(409, "Bu fatura stoğa dahil edildi; tutarlar doğrudan değiştirilemez.");
      for (const l of draft.lines) if (l.match && "product" in l.match && !card(l.match.product)) return fail(404, "Seçilen ürün bulunamadı. Ürünü yeniden arayın.");
      // #145: arşivdeki karta yeni bağ kurulmaz; aynı satırda önceden kayıtlı bağ kalabilir.
      for (const l of draft.lines) if (l.match && "product" in l.match) {
        const {product} = l.match, held = card(product), old = prior?.lines.find(x => x.id === l.id)?.match;
        if (held?.archived && !(old && "product" in old && old.product === product)) return fail(422, archivedCard(held.name));
      }
      // #137: sunucudaki gibi vade fatura tarihinden yeniden türetilir.
      const {due, error} = resolveDue(draft.invoiceDate, {basis: draft.dueBasis ?? null, days: draft.dueDays ?? null, date: draft.dueDate ?? null});
      if (error) return fail(422, error);
      const {lines} = draft, head = {...omit(draft, "lines", "revision"), payableTotal: draft.payableTotal ?? null, payment: draft.payment ?? null, ...due};
      invoices.set(draft.id, {...head, revision: crypto.randomUUID(), status: "draft", supplierName: null, file: prior?.file ?? null, waybill: prior?.waybill ?? null,
        fileUrl: prior?.fileUrl, waybillUrl: prior?.waybillUrl, createdAt: prior?.createdAt ?? now, updatedAt: now, postedAt: null, read: null,
        lines: lines.map(l => ({...l, product: null, movementId: null}))});
      return ok({purchase: withProducts(invoices.get(draft.id)!)});
    }
    if (c.action === "post") {
      const p = invoices.get(String(c.id));
      if (!p) return fail(404, "Fatura bulunamadı.");
      if (p.status === "posted") return ok({check: check(p.id), repeated: true});
      const current = check(p.id);
      if (p.revision !== c.revision) return fail(409, "Bu fatura başka bir oturumda değişti.", {check: current});
      if (current.duplicate) return fail(409, "Bu satıcının aynı numaralı faturası daha önce stoğa dahil edildi.", {check: current});
      if (current.problems.length) return fail(422, "Fatura kontrolden geçmedi: " + current.problems[0].text, {check: current});
      const stock = c.stock as Record<string, string>;
      if (current.items.some(i => !i.isNew && stock[i.productId] !== i.revision))
        return fail(409, "Stok bu arada değişti (satış, sayım veya başka bir giriş). Güncel önizlemeyi kontrol edip yeniden onaylayın.", {check: current});
      if (current.nearby.length && !c.acknowledge)
        return fail(409, "Bu faturadaki ürünlere son 60 günde elle stok girişi yapılmış. Aynı mal ise girişi faturaya bağlayın; değilse ikinci stok etkisini onaylayın.", {check: current});
      const fresh = new Map<string, NewProduct>();
      for (const l of p.lines) if (l.match && "new" in l.match) fresh.set(l.match.new.id, l.match.new);
      const all = new Map(d.balances());
      for (const id of fresh.keys()) all.set(id, newBalance(id, now, ""));
      const plan = new StockPlan(all, now, d.newId, "purchase:" + p.id);
      const received = new Map<string, number>(), opened = new Set<string>(), moves = new Map<string, string>();
      for (const l of p.lines) {
        const m = l.match!, pid = "new" in m ? m.new.id : m.product;
        if (l.link) { moves.set(l.id, l.link); continue; }
        const first = "new" in m && !opened.has(pid);
        if (first) opened.add(pid);
        const mv = plan.receipt(pid, l.units!, parseMoney(l.total), {type: "purchase", ref: p.id}, "purchase:" + p.id + ":" + l.id,
          {kind: first ? "opening" : "receipt", note: JSON.stringify({purchase: p.id, line: l.id, doc: l.docName.slice(0, 120), invoiceNo: p.invoiceNo})});
        moves.set(l.id, mv.id);
        received.set(pid, (received.get(pid) ?? 0) + l.units!);
      }
      try { d.commit(plan, [...fresh.values()], received); }
      catch (e) { return fail(409, e instanceof Error ? e.message : "Stok bu arada değişti.", {check: check(p.id)}); }
      // #148: stok işlendikten sonra, faturayla aynı adımda tek ödeme; kimlik fatura kimliğidir.
      if (p.payment) {
        payments.push({id: p.id, supplierId: p.supplierId!, currency: p.currency, amount: p.payment.amount!, method: p.payment.method!, paidOn: p.payment.paidOn!,
          note: "Faturayla birlikte", reference: "", reverses: null, createdAt: now, actor: "Örnek kullanıcı", hash: "invoice-payment"});
        allocations.push({paymentId: p.id, invoiceId: p.id, amount: p.payment.amount!});
      }
      Object.assign(p, {status: "posted", payment: null, revision: crypto.randomUUID(), postedAt: now, updatedAt: now,
        lines: p.lines.map(l => ({...l, movementId: moves.get(l.id) ?? null}))});
      for (const l of p.lines) if (p.supplierId) matches.set(p.supplierId + "|" + docKey(l), l.match && "new" in l.match ? l.match.new.id : (l.match as {product: string}).product);
      return ok({check: check(p.id), repeated: false});
    }
    if (c.action === "set-terms") {
      const p = invoices.get(String(c.id));
      if (!p) return fail(404, "Fatura bulunamadı.");
      if (p.status !== "posted") return fail(422, "Taslak faturada vade ve toplam taslakla birlikte kaydedilir.");
      if (p.revision !== c.revision) return fail(409, "Bu fatura başka bir oturumda değişti. Güncel faturayı açıp yeniden deneyin.");
      const {due, error} = resolveDue(p.invoiceDate, {basis: c.dueBasis as "days" | "date" | null, days: c.dueDays as number | null, date: c.dueDate as string | null});
      if (error) return fail(422, error);
      const paid = paidByInvoice(payments, allocations).get(p.id) ?? BigInt(0), total = c.payableTotal as string | null;
      if (paid > BigInt(0) && (total === null || BigInt(total) < paid))
        return fail(422, "Ödenecek toplam, faturaya bağlanmış ödemelerin altında olamaz. Önce hatalı ödemeyi ters kayıtla düzeltin.");
      const own = ofSupplier(p.supplierId ?? "");
      const problem = own.returns.length ? returnProblem(own.invoices.map(i => i.id === p.id ? {...i, payable: total} : i), own.payments, allocations, own.returns) : null;
      if (problem) return fail(422, "Ödenecek toplam bu faturanın iadeleriyle uyuşmuyor. " + problem);
      const before = {payableTotal: p.payableTotal ?? null, dueBasis: p.dueBasis ?? null, dueDays: p.dueDays ?? null, dueDate: p.dueDate ?? null};
      Object.assign(p, {payableTotal: total, ...due, revision: crypto.randomUUID(), updatedAt: now});
      termChanges.push({invoiceId: p.id, at: now, actor: "Örnek kullanıcı", reason: String(c.reason), before, after: {payableTotal: total, ...due}});
      return ok({purchase: withProducts(p), terms: terms(p.id)});
    }
    return fail(400, "İstek geçersiz.");
  }
  const terms = (id: string) => termChanges.filter(t => t.invoiceId === id).sort((a, b) => b.at - a.at).map(t => omit(t, "invoiceId"));

  /** Cari kayıtları (#137): sunucudaki `saveCard` / `recordPayment` / `reversePayment` kuralları bellekte. */
  function savePayable(c: {action: string} & Record<string, unknown>): Reply<Body> {
    const now = d.now(), hash = JSON.stringify(c.action === "pay" || c.action === "return" ? omit(c as Record<string, unknown>, "id") : [c.payment ?? c.entry, c.reason]);
    const done = (repeated: boolean) => ok({accounts: accounts(), today: today(), repeated});
    // #147: yeni cari, iade ve iadenin ters kaydı (sunucudaki `addSupplier` / `recordReturn` / `reverseReturn`).
    if (c.action === "add-supplier") {
      const name = String(c.name), held = suppliers.find(x => x.id === c.id) ?? suppliers.find(x => fold(x.name) === fold(name));
      if (held) return held.id === c.id && fold(held.name) === fold(name) ? done(true) : fail(409, held.name + " adlı cari zaten kayıtlı. Listeden seçin.");
      suppliers.push({id: String(c.id), name, taxNo: (c.taxNo as string | null) || null, phone: (c.phone as string | null) || null, email: (c.email as string | null) || null,
        note: String(c.note), dueDays: c.dueDays as number | null, revision: crypto.randomUUID()});
      return done(false);
    }
    if (c.action === "return" || c.action === "reverse-return") {
      const prior = returns.find(r => r.id === c.id);
      if (prior) return prior.hash === hash ? done(true) : fail(409, "Bu işlem numarasıyla farklı bir iade kaydedilmiş. İade geçmişini kontrol edin.");
      if (c.action === "return") {
        const {id, supplierId, kind, currency, amount, method, returnedOn, note, reference, invoiceId, paymentId} = c as unknown as ReturnInput;
        const input: ReturnInput = {id, supplierId, kind, currency, amount, method, returnedOn, note, reference, invoiceId, paymentId};
        if (!suppliers.some(s => s.id === supplierId)) return fail(404, "Satıcı bulunamadı.");
        const own = ofSupplier(supplierId), record = newReturn(input, now, "Örnek kullanıcı");
        const problem = returnInputProblem(input, own.invoices, own.payments, today()) ?? returnProblem(own.invoices, own.payments, allocations, [...own.returns, record]);
        if (problem) return fail(422, problem);
        returns.push({...record, hash});
        return done(false);
      }
      const original = returns.find(r => r.id === c.entry);
      if (!original) return fail(404, "İade bulunamadı.");
      if (original.reverses) return fail(422, "Ters kayıt yeniden ters çevrilemez.");
      const own = ofSupplier(original.supplierId);
      if (own.returns.some(r => r.reverses === original.id)) return fail(409, "Bu iade daha önce ters kayıtla düzeltildi.");
      const record = {...original, id: String(c.id), hash, returnedOn: today(), note: String(c.reason), reference: "", reverses: original.id, createdAt: now, actor: "Örnek kullanıcı"};
      if (returnProblem(own.invoices, own.payments, allocations, [...own.returns, record])) return fail(422, "Bu mal iadesine dayanan para iadesi var. Önce para iadesini ters kayıtla düzeltin.");
      returns.push(record);
      return done(false);
    }
    if (c.action === "save-card") {
      const s = suppliers.find(x => x.id === c.id);
      if (!s) return fail(404, "Satıcı bulunamadı.");
      if (s.revision !== c.revision) return fail(409, "Cari kart başka bir oturumda değişti. Güncel kartı açıp yeniden kaydedin.");
      Object.assign(s, {phone: (c.phone as string | null) || null, email: (c.email as string | null) || null, note: String(c.note),
        dueDays: c.dueDays as number | null, revision: crypto.randomUUID()});
      return ok({accounts: accounts(), today: today()});
    }
    const prior = payments.find(p => p.id === c.id);
    if (prior) return prior.hash === hash ? ok({accounts: accounts(), today: today(), repeated: true})
      : fail(409, "Bu işlem numarasıyla farklı bir ödeme kaydedilmiş. Ödeme geçmişini kontrol edin.");
    if (c.action === "pay") {
      const input = c as unknown as PaymentInput;
      if (!validDate(input.paidOn) || input.paidOn > today()) return fail(422, "Ödeme tarihi bugün veya daha önce olmalı.");
      if (!suppliers.some(s => s.id === input.supplierId)) return fail(404, "Satıcı bulunamadı.");
      const problem = allocationProblem(input, new Map(sources().map(i => [i.id, i])), settledByInvoice(payments, allocations, returns));
      if (problem) return fail(422, problem);
      payments.push({id: input.id, hash, supplierId: input.supplierId, currency: input.currency, amount: input.amount, method: input.method,
        paidOn: input.paidOn, note: input.note, reference: input.reference, reverses: null, createdAt: now, actor: "Örnek kullanıcı"});
      for (const a of input.allocations) allocations.push({paymentId: input.id, invoiceId: a.invoiceId, amount: a.amount});
      return ok({accounts: accounts(), today: today(), repeated: false});
    }
    if (c.action === "reverse") {
      const original = payments.find(p => p.id === c.payment);
      if (!original) return fail(404, "Ödeme bulunamadı.");
      if (original.reverses) return fail(422, "Ters kayıt yeniden ters çevrilemez.");
      if (payments.some(p => p.reverses === original.id)) return fail(409, "Bu ödeme daha önce ters kayıtla düzeltildi.");
      const reversal = {...original, id: String(c.id), hash, paidOn: today(), note: String(c.reason), reference: "", reverses: original.id, createdAt: now,
        actor: "Örnek kullanıcı"}, own = ofSupplier(original.supplierId);
      const linked = own.returns.some(r => r.paymentId === original.id && !r.reverses && !own.returns.some(x => x.reverses === r.id));
      if (linked || (own.returns.length && returnProblem(own.invoices, [...own.payments, reversal], allocations, own.returns)))
        return fail(422, "Bu ödemeye dayanan para iadesi var. Önce para iadesini ters kayıtla düzeltin.");
      payments.push(reversal);
      return ok({accounts: accounts(), today: today(), repeated: false});
    }
    return fail(400, "İstek geçersiz.");
  }

  function search(q: string, offset: number): {items: SearchItem[]; next: number | null} {
    const text = q.trim(), key = fold(text);
    if (!key) return {items: [], next: null};
    const tokens = key.split(" ").slice(0, 5);
    const rank = (c: MemoryCard) => fold(c.sku) === key || (c.barcode && c.barcode === text) ? 0
      : fold(c.sku).startsWith(key) || (c.barcode && c.barcode.startsWith(text)) ? 1 : 2;
    const found = d.cards().filter(c => !c.archived && tokens.every(t => [c.name, c.variant, c.sku].some(v => fold(v).includes(t)) || c.barcode.includes(t)))
      .sort((a, b) => rank(a) - rank(b) || fold(a.name).localeCompare(fold(b.name)) || a.variant.localeCompare(b.variant) || a.sku.localeCompare(b.sku));
    const page = found.slice(offset, offset + searchPage);
    return {items: page.map(c => ({id: c.id, name: c.name, sku: c.sku, barcode: c.barcode, variant: c.variant, units: c.units, exact: rank(c) === 0,
      unit: c.unit ?? null, content: c.content ?? 0})),
      next: found.length > offset + searchPage ? offset + searchPage : null};
  }

  function history(q: Record<string, string>): {rows: HistoryRow[]; next: number | null} {
    const key = q.q ? fold(q.q) : "";
    const rows: HistoryRow[] = [];
    for (const raw of [...invoices.values()].filter(x => x.status === "posted").sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0))) {
      const p = withProducts(raw), date = p.invoiceDate ?? p.purchaseDate ?? "";
      if ((q.from && date < q.from) || (q.to && date > q.to) || (q.supplier && p.supplierId !== q.supplier)) continue;
      for (const l of p.lines) {
        const product = l.product!, pid = product.id;
        if (q.product && pid !== q.product) continue;
        const c = card(pid);
        if (key && ![c?.name ?? "", c?.sku ?? "", p.supplierName ?? "", p.invoiceNo, l.docName].some(v => fold(v).includes(key)) && c?.barcode !== q.q?.trim()) continue;
        rows.push({invoiceId: p.id, lineId: l.id, postedAt: p.postedAt!, invoiceDate: p.invoiceDate, purchaseDate: p.purchaseDate, deliveredDate: p.deliveredDate,
          supplierName: p.supplierName, platform: p.platform, source: p.source, invoiceNo: p.invoiceNo, docName: l.docName, productId: pid,
          productName: c?.name ?? product.name, sku: c?.sku ?? product.sku, units: l.units ?? 0, total: l.total ?? "0", movementId: l.movementId,
          hasFile: !!p.file, hasWaybill: !!p.waybill});
      }
    }
    return {rows: rows.slice(0, 200), next: null};
  }

  const summary = (raw: Purchase): PurchaseSummary => {
    const p = withProducts(raw);
    return {id: p.id, status: p.status, source: p.source, platform: p.platform, supplierName: p.supplierName, invoiceNo: p.invoiceNo, invoiceDate: p.invoiceDate,
      purchaseDate: p.purchaseDate, total: p.stockTotal, lines: p.lines.length, hasFile: !!p.file, updatedAt: p.updatedAt, postedAt: p.postedAt};
  };
  const strip = (p: Purchase & {fileUrl?: string; waybillUrl?: string}): Purchase => omit(withProducts(p) as typeof p, "fileUrl", "waybillUrl");

  if (seed) {
    const requireOk = (result: Reply<Body>) => {
      if (!result.ok) throw new Error(result.body.error ?? "Demo alış faturası kurulamadı.");
    };
    const invalidPdf = pdfFileProblem(seed.file.bytes);
    if (invalidPdf) throw new Error(invalidPdf);
    requireOk(savePayable(seed.supplier));
    requireOk(save({action: "save-draft", draft: seed.draft}));
    const invoice = invoices.get(seed.draft.id)!;
    invoice.file = {name: seed.file.name, size: seed.file.bytes.byteLength};
    const stock = Object.fromEntries(check(invoice.id).items.map(row => [row.productId, row.revision]));
    requireOk(save({action: "post", id: invoice.id, revision: invoice.revision, stock, acknowledge: false}));
    for (const command of seed.followUps) requireOk(savePayable(command));
  }


  return {
    persistent: false,
    list: async (q: Record<string, string>) => {
      const key = q.q ? fold(q.q) : "";
      const rows = [...invoices.values()].filter(p => (!q.status || p.status === q.status) && (!q.supplier || p.supplierId === q.supplier) &&
        (!q.platform || p.platform === q.platform) && (!key || [p.invoiceNo, withProducts(p).supplierName ?? "", ...p.lines.map(l => l.docName)].some(v => fold(v).includes(key))))
        .sort((a, b) => (b.postedAt ?? b.updatedAt) - (a.postedAt ?? a.updatedAt));
      return ok({invoices: rows.map(summary), suppliers});
    },
    get: async (id: string) => invoices.has(id) ? ok({purchase: strip(invoices.get(id)!), suppliers, terms: terms(id)}) : fail(404, "Fatura bulunamadı."),
    check: async (id: string) => invoices.has(id) ? ok({check: {...check(id), purchase: strip(invoices.get(id)!)}}) : fail(404, "Fatura bulunamadı."),
    save: async (command: unknown) => {
      const reply = save(command as {action: string});
      const body = reply.body as Body & {purchase?: Purchase};
      if (body.purchase) body.purchase = strip(invoices.get(body.purchase.id)!);
      return reply;
    },
    search: async (q: string, offset: number) => ok(search(q, offset)),
    history: async (q: Record<string, string>) => ok(history(q)),
    upload: async (id: string, kind: "invoice" | "waybill", revision: string, file: File) => {
      const p = invoices.get(id);
      if (!p) return fail(404, "Önce taslağı kaydedin.");
      if (p.status !== "draft") return fail(409, "Stoğa dahil edilmiş faturanın belgesi değiştirilemez.");
      if (p.revision !== revision) return fail(409, "Bu fatura başka bir oturumda değişti.");
      const problem = pdfFileProblem(new Uint8Array(await file.arrayBuffer()));
      if (problem) return fail(400, problem);
      const url = URL.createObjectURL(file), doc = {name: file.name.slice(0, 80) || "belge.pdf", size: file.size};
      if (kind === "invoice") { if (p.fileUrl) URL.revokeObjectURL(p.fileUrl); Object.assign(p, {file: doc, fileUrl: url}); }
      else { if (p.waybillUrl) URL.revokeObjectURL(p.waybillUrl); Object.assign(p, {waybill: doc, waybillUrl: url}); }
      Object.assign(p, {revision: crypto.randomUUID(), updatedAt: d.now()});
      return ok({purchase: strip(p)});
    },
    read: async () => fail(503, demoReaderMessage),
    /** Cari İşlemler (#137): aynı bellek kayıtları (satıcılar ve işlenmiş faturalar Satın alma ile ortak). */
    payables: {
      persistent: false,
      read: async () => ok({accounts: accounts(), today: today()}),
      /** #138: sunucudaki gibi filtre ve sayfalama; ürün satırları işlenmiş faturalardan. */
      history: async (supplierId: string, q: Record<string, string>): Promise<Reply<Body>> => {
        const filter = parseHistoryFilter(key => q[key]), account = accounts().find(a => a.supplier.id === supplierId);
        if (!filter) return fail(400, "Geçmiş filtresi geçersiz.");
        if (!account) return fail(404, "Satıcı bulunamadı.");
        const own = [...invoices.values()].filter(p => p.status === "posted" && p.supplierId === supplierId).map(withProducts);
        return ok({history: supplierHistory(account, own.map(p => ({id: p.id, purchaseDate: p.purchaseDate, platform: p.platform, source: p.source, hasFile: !!p.file})),
          own.flatMap(p => p.lines.map(l => { const c = l.product ? card(l.product.id) : undefined;
            return {invoiceId: p.id, id: l.id, name: c?.name ?? l.product?.name ?? l.docName, sku: c?.sku ?? l.product?.sku ?? "", docName: l.docName, units: l.units ?? 0,
              unit: c?.unit ?? null, content: c?.content ?? 0}; })), filter, q.all === "1" ? null : Number(q.offset ?? 0))});
      },
      save: async (command: unknown) => savePayable(JSON.parse(JSON.stringify(command)) as {action: string}),
    },
    fileUrl: (id: string, kind: "invoice" | "waybill") => {
      const invoice = invoices.get(id);
      if (!invoice) return null;
      if (kind === "waybill") return invoice.waybillUrl ?? null;
      if (seed?.draft.id === id && !invoice.fileUrl)
        invoice.fileUrl = URL.createObjectURL(new Blob([seed.file.bytes], {type: "application/pdf"}));
      return invoice.fileUrl ?? null;
    },
    /** #145: kartın kesinleşmiş ve taslak fatura satırları (silme denetimi). */
    cardUse: (id: string) => {
      const lines = (status: Purchase["status"]) => [...invoices.values()].filter(p => p.status === status).flatMap(p => p.lines)
        .filter(l => l.match && ("new" in l.match ? status === "posted" && l.match.new.id === id : l.match.product === id)).length;
      return {purchases: lines("posted"), drafts: lines("draft")};
    },
    /** Demo: önceden onaylanmış tedarikçi eşleşmesi (okuma yok; testler için). */
    matchFor: (supplierId: string, line: Pick<PurchaseLine, "docCode" | "docName">) => matches.get(supplierId + "|" + docKey(line)) ?? null,
  };
}
