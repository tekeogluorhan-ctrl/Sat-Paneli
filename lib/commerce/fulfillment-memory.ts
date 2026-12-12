// Statik demonun fatura ve kargo kayıtları (#104): üretim ucunun (`/api/fulfillment`) bellek içi karşılığı. Doğrulama,
// sahiplik, revizyon, panel paketi ve gönderim kuyruğu kuralları üretimle aynıdır. Kayıtlar ve örnek PDF yalnız bu sayfa
// açıkken bellektedir; ağ isteği, dosya yüklemesi veya kalıcı kayıt yoktur. Gönderim işi oluşur ama yürütülmez.
import {
  checkInvoiceNumber, checkPackage, conflictMessage, dispatchProblem, emptyFulfillment, isPanelPackage, pdfFileProblem, rowChannelPackages,
  safeFileName, sameTarget,
  type DispatchJob, type FulfillmentCommand, type FulfillmentData, type FulfillmentTarget, type InvoiceRecord, type PackageRecord,
} from "./fulfillment";
import type { Order } from "./model";
import { fulfillmentCommand } from "./panel-commands";

type Reply<T> = {ok: boolean; status: number; body: T};
type Body = Partial<FulfillmentData> & {job?: DispatchJob; repeated?: boolean; package?: string; error?: string};
class Refusal extends Error { constructor(message: string, readonly status: number) { super(message); } }

export type MemoryFulfillmentOptions = {
  /** Hedefin bu çalışma alanındaki satırları; sipariş yoksa boş dizi. */
  orders: (target: FulfillmentTarget) => Pick<Order, "channel" | "id" | "shipments">[];
  now?: () => number;
  newId?: () => string;
  /** Bellekteki PDF için tarayıcı adresi (`URL.createObjectURL`); testte taklit edilebilir. */
  objectUrl?: (blob: Blob) => string;
  revokeUrl?: (url: string) => void;
  /** İptal edilen doğrudan satış (#106): kayıtlar okunur, yazma reddedilir (üretimdeki koşullu yazmayla aynı). */
  locked?: (target: FulfillmentTarget) => boolean;
};
const lockedMessage = "Satış iptal edildi; fatura ve kargo kayıtları değiştirilemez. PDF ve önceki kayıtlar açılabilir.";

export function createMemoryFulfillment(options: MemoryFulfillmentOptions) {
  const now = options.now ?? Date.now, newId = options.newId ?? (() => crypto.randomUUID());
  const objectUrl = options.objectUrl ?? (blob => URL.createObjectURL(blob)), revokeUrl = options.revokeUrl ?? (url => URL.revokeObjectURL(url));
  const state: FulfillmentData = {invoices: [], packages: [], jobs: []};
  const files = new Map<string, string>();
  const fileKey = (t: FulfillmentTarget) => JSON.stringify([t.channel, t.account, t.order]);
  const snapshot = (): FulfillmentData => structuredClone({...emptyFulfillment, ...state});
  const reply = (extra: Partial<Body> = {}): Reply<Body> => ({ok: true, status: 200, body: {...snapshot(), ...extra}});
  const refuse = (e: unknown): Reply<Body> => e instanceof Refusal ? {ok: false, status: e.status, body: {error: e.message}}
    : {ok: false, status: 400, body: {error: "Fatura veya kargo bilgisi geçersiz."}};

  function requireOrder(t: FulfillmentTarget, pkg?: {id: string; create: boolean}) {
    const rows = options.orders(t);
    const saved = state.invoices.some(r => sameTarget(r, t)) || state.packages.some(r => sameTarget(r, t));
    if (!rows.length && !saved) throw new Refusal("Sipariş bu mağazada bulunamadı.", 404);
    if (!pkg) return;
    if (t.channel === "manual" && !isPanelPackage(pkg.id)) throw new Refusal("Sipariş bu mağazada bulunamadı.", 404);
    const ids = rows.flatMap(row => rowChannelPackages(row).map(p => p.id));
    if (pkg.id.startsWith("ch:")) {
      const kept = !pkg.create && state.packages.some(r => sameTarget(r, t) && r.id === pkg.id);
      if (!ids.includes(pkg.id.slice(3)) && !kept) throw new Refusal("Sipariş bu mağazada bulunamadı.", 404);
      return;
    }
    if (!isPanelPackage(pkg.id)) throw new Refusal("Sipariş bu mağazada bulunamadı.", 404);
    if (pkg.create && ids.length) throw new Refusal("Bu siparişin kanal paketleri var; kargo bilgisini ilgili pakete girin.", 409);
  }
  const supersede = (t: FulfillmentTarget, kind: DispatchJob["kind"], pkg: string | null, current: string | null) => {
    for (const job of state.jobs) if (sameTarget(job, t) && job.kind === kind && job.package === pkg && job.status === "queued" && job.revision !== current)
      job.status = "superseded";
  };
  const target = (c: FulfillmentTarget): FulfillmentTarget => ({channel: c.channel, account: c.account, order: c.order});

  const assertOpen = (t: FulfillmentTarget) => { if (options.locked?.(t)) throw new Refusal(lockedMessage, 409); };
  function apply(c: FulfillmentCommand): Partial<Body> {
    const t = target(c);
    if (c.action !== "request-dispatch") { requireOrder(t); assertOpen(t); }
    if (c.action === "set-invoice-number") {
      const checked = checkInvoiceNumber(c.number);
      if (checked.error !== undefined) throw new Refusal(checked.error, 400);
      requireOrder(t);
      const record = state.invoices.find(r => sameTarget(r, t)), revision = newId();
      if ((record?.revision ?? null) !== c.revision) throw new Refusal(conflictMessage, 409);
      if (record) Object.assign(record, {number: checked.value, revision, updatedAt: now()});
      else state.invoices.push({...t, number: checked.value, file: null, revision, updatedAt: now()});
      supersede(t, "invoice", null, revision);
      return {};
    }
    if (c.action === "save-package") {
      const checked = checkPackage(c);
      if (checked.error !== undefined) throw new Refusal(checked.error, 400);
      if (c.id === null && c.revision !== null) throw new Refusal("Paket seçimi geçersiz.", 400);
      const id = c.id ?? "pn:" + newId();
      requireOrder(t, {id, create: c.revision === null});
      if (c.id === null && state.packages.filter(r => sameTarget(r, t) && r.source === "panel").length >= 20)
        throw new Refusal("Bir siparişe en çok 20 panel paketi eklenebilir.", 422);
      const record = state.packages.find(r => sameTarget(r, t) && r.id === id), revision = newId();
      if ((record?.revision ?? null) !== c.revision) throw new Refusal(conflictMessage, 409);
      if (record) Object.assign(record, {...checked.value, revision, updatedAt: now()});
      else state.packages.push({...t, id, source: id.startsWith("ch:") ? "channel" : "panel", ...checked.value, revision, updatedAt: now()});
      supersede(t, "tracking", id, revision);
      return {package: id};
    }
    if (c.action === "remove-package") {
      if (!isPanelPackage(c.id)) throw new Refusal("Kanal paketi kaldırılamaz.", 400);
      requireOrder(t, {id: c.id, create: false});
      const index = state.packages.findIndex(r => sameTarget(r, t) && r.id === c.id && r.revision === c.revision);
      if (index < 0) throw new Refusal(conflictMessage, 409);
      state.packages.splice(index, 1);
      supersede(t, "tracking", c.id, null);
      return {};
    }
    if (t.channel === "manual") throw new Refusal("Doğrudan satış bir mağazaya gönderilmez.", 422);
    if ((c.kind === "invoice") !== (c.package === null)) throw new Refusal("Gönderim hedefi geçersiz.", 400);
    requireOrder(t, c.package ? {id: c.package, create: false} : undefined);
    const record: InvoiceRecord | PackageRecord | undefined = c.kind === "invoice"
      ? state.invoices.find(r => sameTarget(r, t)) : state.packages.find(r => sameTarget(r, t) && r.id === c.package);
    const problem = dispatchProblem(c.kind, t, record);
    if (problem && !record) throw new Refusal(problem, 409);
    if (record && record.revision !== c.revision) throw new Refusal(conflictMessage, 409);
    if (problem) throw new Refusal(problem, 422);
    const prior = state.jobs.find(j => sameTarget(j, t) && j.kind === c.kind && j.package === c.package && j.revision === c.revision);
    if (prior) return {job: structuredClone(prior), repeated: true};
    const job: DispatchJob = {...t, id: newId(), kind: c.kind, package: c.package, revision: c.revision, status: "queued", createdAt: now()};
    state.jobs.unshift(job);
    return {job: structuredClone(job), repeated: false};
  }

  return {
    persistent: false,
    read: async () => reply(),
    save: async (command: unknown) => {
      try { return reply(apply(fulfillmentCommand.parse(command) as FulfillmentCommand)); }
      catch (e) { return refuse(e); }
    },
    /** Dosya yalnız bu sayfanın belleğinde tutulur. Geçersiz dosya veya eski revizyon önceki belgeyi değiştirmez. */
    upload: async (t: FulfillmentTarget, revision: string | null, file: Blob & {name?: string}) => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const problem = pdfFileProblem(bytes);
        if (problem) throw new Refusal(problem, file.size > 5 * 1024 * 1024 ? 413 : 400);
        const key = target(t);
        requireOrder(key);
        assertOpen(key);
        const record = state.invoices.find(r => sameTarget(r, key));
        if ((record?.revision ?? null) !== revision) throw new Refusal(conflictMessage, 409);
        const url = objectUrl(new Blob([bytes], {type: "application/pdf"})), previous = files.get(fileKey(key));
        const stamp = now(), next = newId(), meta = {name: safeFileName(file.name ?? "fatura.pdf"), size: bytes.length, uploadedAt: stamp};
        if (record) Object.assign(record, {file: meta, revision: next, updatedAt: stamp});
        else state.invoices.push({...key, number: null, file: meta, revision: next, updatedAt: stamp});
        files.set(fileKey(key), url);
        if (previous) revokeUrl(previous);
        supersede(key, "invoice", null, next);
        return reply();
      } catch (e) { return refuse(e); }
    },
    fileUrl: (t: FulfillmentTarget) => files.get(fileKey(t)) ?? null,
  };
}
