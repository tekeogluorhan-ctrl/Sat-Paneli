// Siparişlerde manuel fatura ve kargo (#104). Saf model ve kurallar: üretim sunucusu (`fulfillment-store.ts`), panel
// ekranı (`app/fulfillment.tsx`) ve statik demonun bellek içi kaydı (`fulfillment-memory.ts`) aynı kuralları kullanır.
// Ağ, D1 veya R2 kodu içermez.
import type { Order, SalesChannel } from "./model";

/** Fatura PDF'i üst sınırı (bayt). */
export const maxPdfBytes = 5 * 1024 * 1024;
export const pdfType = "application/pdf";
/** Kargo firması önerileri (serbest metin de girilebilir). */
export const carriers = ["Yurtiçi Kargo", "Aras Kargo", "MNG Kargo", "PTT Kargo", "Sürat Kargo", "HepsiJet", "Trendyol Express",
  "Kolay Gelsin", "UPS", "DHL"];

/**
 * Kayıt hedefi: kullanıcı (sunucuda oturumdan) + kanal + bağlı mağaza + kararlı sipariş kimliği. Doğrudan satışta mağaza
 * yoktur (`account` boş) ve sipariş kimliği kalıcı satış kimliğidir.
 */
export type FulfillmentTarget = {channel: SalesChannel; account: string; order: string};
export type InvoiceFile = {name: string; size: number; uploadedAt: number};
/** Sipariş başına tek etkin fatura kaydı. Numara ve PDF bağımsız kaydedilir; depo anahtarı istemciye verilmez. */
export type InvoiceRecord = FulfillmentTarget & {number: string | null; file: InvoiceFile | null; revision: string; updatedAt: number};
export type Delivery = "cargo" | "handover";
/**
 * Paket kargo kaydı. `id`: kanal paketi için `ch:<kanal paket kimliği>`, panel içi paket için `pn:<uuid>`.
 * Elden teslimde firma ve takip numarası tutulmaz.
 */
export type PackageRecord = FulfillmentTarget & {
  id: string; source: "channel" | "panel"; delivery: Delivery; carrier: string | null; tracking: string | null;
  revision: string; updatedAt: number;
};
export type DispatchKind = "invoice" | "tracking";
/**
 * Ortak gönderim kuyruğu işi: kullanıcının açıkça istediği kanal gönderimi. Hedef (mağaza, sipariş, paket), işlem türü ve
 * kayıt revizyonuna bağlıdır. Bu aşamada yürütücü yoktur: iş "queued" kalır; aynı hedefin yeni kayıt revizyonu eski işi
 * "superseded" yapar (eski iş yeni kaydın üzerine yazacak şekilde yürütülmez). "Mağazaya gönderildi" durumu yoktur.
 */
export type DispatchJob = FulfillmentTarget & {
  id: string; kind: DispatchKind; package: string | null; revision: string; status: "queued" | "superseded"; createdAt: number;
};
export type FulfillmentData = {invoices: InvoiceRecord[]; packages: PackageRecord[]; jobs: DispatchJob[]};
export const emptyFulfillment: FulfillmentData = {invoices: [], packages: [], jobs: []};

export type FulfillmentCommand =
  | (FulfillmentTarget & {action: "set-invoice-number"; revision: string | null; number: string | null})
  | (FulfillmentTarget & {action: "save-package"; id: string | null; revision: string | null; delivery: Delivery; carrier: string | null; tracking: string | null})
  | (FulfillmentTarget & {action: "remove-package"; id: string; revision: string})
  | (FulfillmentTarget & {action: "request-dispatch"; kind: DispatchKind; package: string | null; revision: string});

/** Kanalın bu aşamadaki gönderim durumu: ekranda açıkça gösterilir. */
export const dispatchDisabled = "Kanal gönderimi henüz etkin değil";

// ── Kimlikler ───────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Kararlı sipariş kimliği. Paket düzeyindeki kanallarda (Trendyol, Hepsiburada, n11) satır kimliği paketi gösterir; sipariş
 * kanalın sipariş numarasıdır. Shopify ve doğrudan satış sipariş düzeyindedir: kalıcı kayıt kimliği kullanılır.
 */
export function orderRef(order: Pick<Order, "channel" | "id" | "number">): string {
  return order.channel === "shopify" || order.channel === "manual" ? order.id : order.number;
}
export function fulfillmentTarget(order: Pick<Order, "channel" | "account" | "id" | "number">): FulfillmentTarget {
  return {channel: order.channel, account: order.channel === "manual" ? "" : order.account ?? "", order: orderRef(order)};
}
export const targetKey = (t: FulfillmentTarget) => JSON.stringify([t.channel, t.account, t.order]);
export const sameTarget = (a: FulfillmentTarget, b: FulfillmentTarget) => a.channel === b.channel && a.account === b.account && a.order === b.order;

/**
 * Kanalın açıkça ayırdığı paket kimliği; yoksa null. Trendyol satırı bir gönderi paketidir. n11'de paket kimliği olmayan
 * satır (`direct:` öneki) ve Hepsiburada'da paket numarası olmayan grup paket sayılmaz. Shopify ve doğrudan satış paket
 * vermez.
 */
export function channelPackageId(order: Pick<Order, "channel" | "id">): string | null {
  if (order.channel === "trendyol") return order.id;
  if (order.channel === "n11") return order.id.startsWith("direct:") ? null : order.id;
  if (order.channel === "hepsiburada") {
    try {
      const key = JSON.parse(order.id) as unknown;
      if (Array.isArray(key)) return typeof key[1] === "string" && key[1] ? order.id : null;
    } catch { /* paket kimliği JSON değil: doğrudan paket kimliği */ }
    return order.id;
  }
  return null;
}
export const channelPackageRef = (id: string) => "ch:" + id;
/** Kanalın doğrulanmış verisindeki paket: kimlik, varsa takip numarası ve kargo firması. */
export type ChannelPackage = {id: string; tracking: string | null; carrier: string | null};
/**
 * Bir satırın kanal paketleri. Paket düzeyindeki kanallarda satırın kendisi; Shopify'da aktarımdaki gönderiler
 * (`Order.shipments`, gerçek fulfillment kimlikleri). Paket yoksa boş.
 */
export function rowChannelPackages(row: Pick<Order, "channel" | "id" | "trackingNumber" | "shipments" | "shipmentsMore">): ChannelPackage[] {
  const pid = channelPackageId(row);
  if (pid) return [{id: pid, tracking: row.trackingNumber ?? null, carrier: null}];
  if (row.channel === "shopify") return (row.shipments ?? []).map(s => ({id: s.id, tracking: s.trackingNumber ?? null, carrier: s.carrier ?? null}));
  return [];
}
export const isPanelPackage = (id: string) => /^pn:[0-9a-f-]{36}$/.test(id);

/** Aynı siparişin paneldeki satırları (aynı kanal, mağaza ve kararlı sipariş kimliği). */
export function orderSiblings<T extends Pick<Order, "channel" | "account" | "id" | "number">>(order: T, rows: T[]): T[] {
  const key = targetKey(fulfillmentTarget(order));
  const found = rows.filter(row => targetKey(fulfillmentTarget(row)) === key);
  return found.length ? found : [order];
}

// ── Doğrulama ───────────────────────────────────────────────────────────────────────────────────────────────────
export type Checked<T> = {value: T; error?: undefined} | {value?: undefined; error: string};
const collapse = (raw: string) => raw.normalize("NFC").replace(/\s+/g, " ").trim();
/** Fatura numarası: boşsa kayıt numarasız kalır. Harf, rakam, boşluk ve - / . _ ; en çok 64 karakter. */
export function checkInvoiceNumber(raw: string | null): Checked<string | null> {
  const value = collapse(raw ?? "");
  if (!value) return {value: null};
  if (value.length > 64 || !/^[\p{L}\p{N}][\p{L}\p{N} ./_-]*$/u.test(value))
    return {error: "Fatura numarası harf veya rakamla başlamalı; yalnız harf, rakam, boşluk ve - / . _ içerebilir (en çok 64 karakter)."};
  return {value};
}
/** Kargo firması: serbest metin, en çok 60 karakter. */
export function checkCarrier(raw: string | null): Checked<string | null> {
  const value = collapse(raw ?? "");
  if (!value) return {value: null};
  if (value.length > 60 || !/^[\p{L}\p{N}][\p{L}\p{N} .&()'-]*$/u.test(value)) return {error: "Kargo firması adı geçersiz (en çok 60 karakter)."};
  return {value};
}
/** Takip numarası: boşluklar atılır; 4–40 harf, rakam veya tire. */
export function checkTracking(raw: string | null): Checked<string | null> {
  const value = (raw ?? "").normalize("NFC").replace(/\s+/g, "");
  if (!value) return {value: null};
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{3,39}$/.test(value)) return {error: "Takip numarası 4–40 harf, rakam veya tire olmalı."};
  return {value};
}
/** Paket formu: elden teslimde firma ve takip numarası tutulmaz; kargoda ikisi de isteğe bağlıdır (eksik durum gösterilir). */
export function checkPackage(input: {delivery: Delivery; carrier: string | null; tracking: string | null}):
  Checked<{delivery: Delivery; carrier: string | null; tracking: string | null}> {
  if (input.delivery === "handover") return {value: {delivery: "handover", carrier: null, tracking: null}};
  const carrier = checkCarrier(input.carrier), tracking = checkTracking(input.tracking);
  if (carrier.error !== undefined) return {error: carrier.error};
  if (tracking.error !== undefined) return {error: tracking.error};
  return {value: {delivery: "cargo", carrier: carrier.value, tracking: tracking.value}};
}

/**
 * İstemci ön kontrolü (yalnız dosyanın ilk 1024 baytı ve boyutu): boş dosya, 5 MB sınırı ve `%PDF-` imzası. Kayıt için
 * yeterli değildir; sunucu ve demo kaydı `pdfFileProblem` ile bütün dosyayı denetler.
 */
export function pdfHeaderProblem(head: Uint8Array, size: number): string | null {
  if (!size) return "Dosya boş.";
  if (size > maxPdfBytes) return "PDF en fazla 5 MB olabilir.";
  if (latin1(head, 0, 5) !== "%PDF-") return "Dosya PDF değil. Yalnız PDF fatura yüklenebilir.";
  return null;
}
const latin1 = (bytes: Uint8Array, from: number, to: number) => {
  let out = "";
  for (let i = Math.max(0, from); i < Math.min(bytes.length, to); i++) out += String.fromCharCode(bytes[i]);
  return out;
};
export const brokenPdf = "PDF eksik veya bozuk görünüyor (dosya sonu veya çapraz başvuru tablosu bulunamadı). Belgeyi yeniden indirip yükleyin.";
/**
 * Tam dosya denetimi (kayıttan önce): imza ve sürüm (`%PDF-1.x`/`2.x`), dosya sonundaki `startxref <konum>` + `%%EOF` ve
 * konumun dosya içinde bir çapraz başvuru tablosunu (`xref`) veya tablo nesnesini (`N G obj`) göstermesi. Kesik veya yarım
 * yüklenmiş dosya bu yapıyı taşımaz ve reddedilir.
 */
export function pdfFileProblem(bytes: Uint8Array): string | null {
  const head = pdfHeaderProblem(bytes.subarray(0, 1024), bytes.length);
  if (head) return head;
  if (!/^%PDF-[12]\.\d/.test(latin1(bytes, 0, 8))) return brokenPdf;
  const tailStart = Math.max(0, bytes.length - 2048), tail = latin1(bytes, tailStart, bytes.length);
  const eof = tail.lastIndexOf("%%EOF");
  if (eof < 0) return brokenPdf;
  const pointer = /startxref\s+(\d{1,10})\s+$/.exec(tail.slice(0, eof));
  if (!pointer) return brokenPdf;
  const offset = Number(pointer[1]), at = tailStart + pointer.index;
  if (!Number.isSafeInteger(offset) || offset < 9 || offset >= at) return brokenPdf;
  const table = latin1(bytes, offset, offset + 40).replace(/^\s+/, "");
  if (/^xref\s/.test(table)) return latin1(bytes, offset, at).includes("trailer") ? null : brokenPdf;
  return /^\d+\s+\d+\s+obj\b/.test(table) ? null : brokenPdf;
}
/** Görünen dosya adı: yol ve denetim karakterleri atılır, en çok 80 karakter, `.pdf` uzantılı. */
export function safeFileName(raw: string): string {
  const base = (raw.split(/[\\/]/).pop() ?? "").normalize("NFC").replace(/[^\p{L}\p{N} ._()-]/gu, "").replace(/\s+/g, " ").trim();
  const stem = base.replace(/\.pdf$/i, "").slice(0, 76).trim();
  return (stem || "fatura") + ".pdf";
}
const oneDecimal = (n: number) => new Intl.NumberFormat("tr-TR", {maximumFractionDigits: 1}).format(n);
export const fileSizeText = (size: number) => size < 1024 ? size + " B"
  : size < 1024 * 1024 ? oneDecimal(size / 1024) + " KB" : oneDecimal(size / (1024 * 1024)) + " MB";

// ── Eksik durumları ─────────────────────────────────────────────────────────────────────────────────────────────
export const invoiceFor = (data: FulfillmentData, t: FulfillmentTarget) => data.invoices.find(r => sameTarget(r, t));
export const packagesFor = (data: FulfillmentData, t: FulfillmentTarget) => data.packages.filter(r => sameTarget(r, t));
export const packageRecord = (data: FulfillmentData, t: FulfillmentTarget, id: string) => packagesFor(data, t).find(r => r.id === id);

export type InvoiceState = "complete" | "no-number" | "no-file" | "missing" | "none";
export const invoiceLabels: Record<Exclude<InvoiceState, "none">, string> = {
  complete: "Fatura tamam", "no-number": "Fatura no eksik", "no-file": "Fatura PDF eksik", missing: "Fatura eksik",
};
/**
 * Sipariş düzeyinde fatura durumu (siparişin bütün paket satırlarında aynı). İptal edilen siparişte fatura beklenmez.
 * Kanalın doğrulanmış alanla verdiği fatura numarası (`Order.invoiceNumber`) numara sayılır.
 */
export function invoiceState(rows: Pick<Order, "channel" | "account" | "id" | "number" | "status" | "invoiceNumber">[], data: FulfillmentData): InvoiceState {
  if (rows.every(row => row.status === "cancelled")) return "none";
  const record = invoiceFor(data, fulfillmentTarget(rows[0]));
  const number = !!record?.number || rows.some(row => !!row.invoiceNumber), file = !!record?.file;
  return number && file ? "complete" : number ? "no-file" : file ? "no-number" : "missing";
}

/** `unverified`: aktarım siparişin bütün gönderilerini taşımıyor (Shopify'da ilk 5); bilinenler takipli olsa da tamam sayılmaz. */
export type TrackingState = "ok" | "missing" | "handover" | "unverified" | "none";
export const trackingLabels: Record<Exclude<TrackingState, "none">, string> = {
  ok: "Takip var", missing: "Takip eksik", handover: "Elden teslim", unverified: "Takip kısmen doğrulandı",
};
/** Bir paketin durumu: elden teslimde takip aranmaz; panel kaydı yoksa kanalın doğrulanmış takip numarası geçerlidir. */
export function packageState(record: Pick<PackageRecord, "delivery" | "tracking"> | undefined, channelTracking?: string | null): TrackingState {
  if (record?.delivery === "handover") return "handover";
  return record?.tracking || channelTracking ? "ok" : "missing";
}
type TrackRow = Pick<Order, "channel" | "account" | "id" | "number" | "status" | "trackingNumber" | "shipments" | "shipmentsMore">;
/**
 * Liste satırının takip durumu. Satır kanal paketi taşıyorsa (paket düzeyindeki kanallarda satırın kendisi, Shopify'da
 * aktarımdaki gönderiler) yalnız bu paketlerin kaydı ve kanalın doğrulanmış takip numarası değerlendirilir; aynı siparişin
 * başka paketi veya hiçbir kanal paketine bağlanmamış panel kaydı bu satırı tamamlamaz. Kanal paketi olmayan satırda
 * (paketsiz sipariş, doğrudan satış) panel paketleri birlikte değerlendirilir: doğrudan satışta panel paketi yoksa elden
 * teslimdir; kargo yalnız kullanıcı kargolu paket eklediyse beklenir. Shopify aktarımı ilk 5 gönderiyi taşır; daha fazlası
 * varsa (`shipmentsMore`) bilinenlerde eksik yoksa durum `unverified` olur (detaydaki canlı ayrıntı bütün gönderileri gösterir).
 */
export function rowTracking(row: TrackRow, data: FulfillmentData): TrackingState {
  if (row.status === "cancelled") return "none";
  const target = fulfillmentTarget(row), channel = rowChannelPackages(row);
  const combine = (states: TrackingState[]) =>
    states.includes("missing") ? "missing" : states.every(s => s === "handover") ? "handover" : "ok";
  if (channel.length) {
    const state = combine(channel.map(p => packageState(packageRecord(data, target, channelPackageRef(p.id)), p.tracking)));
    // Aktarımda olmayan gönderilerin durumu bilinmez: bilinenlerde eksik yoksa liste tamam izlenimi vermez.
    return row.shipmentsMore && state !== "missing" ? "unverified" : state;
  }
  const panel = packagesFor(data, target).filter(r => r.source === "panel");
  if (!panel.length) return row.channel === "manual" ? "handover" : row.trackingNumber ? "ok" : "missing";
  return combine(panel.map(r => packageState(r)));
}

/**
 * Detay penceresindeki paket listesi: önce kanal paketleri (satır sırasıyla; Shopify'da aktarımdaki ve isteğe bağlı canlı
 * ayrıntıdaki gönderiler), ardından siparişin panel paketleri. Panel paketi kanal paketi sonradan gelse de görünür ve
 * düzenlenebilir kalır; hiçbir kanal paketine kendiliğinden bağlanmaz (`detached`).
 */
export type PackageView = {
  id: string; source: "channel" | "panel"; channelId: string | null; channelTracking: string | null; channelCarrier: string | null;
  record: PackageRecord | undefined; state: TrackingState; detached: boolean;
};
export function orderPackages(rows: Pick<Order, "channel" | "account" | "id" | "number" | "trackingNumber" | "shipments">[], data: FulfillmentData,
  live: ChannelPackage[] = []): PackageView[] {
  const target = fulfillmentTarget(rows[0]), merged = new Map<string, ChannelPackage>();
  for (const p of rows.flatMap(rowChannelPackages)) if (!merged.has(p.id)) merged.set(p.id, p);
  // Aynı kimlikte canlı kanal ayrıntısı esastır (sonradan eklenen veya değişen takip numarası ve firma); sıra korunur.
  // Panel kaydı (`record`) ayrı tutulur ve değişmez.
  for (const p of live) merged.set(p.id, p);
  const channel = [...merged.values()];
  const views: PackageView[] = channel.map(p => {
    const id = channelPackageRef(p.id), record = packageRecord(data, target, id);
    return {id, source: "channel", channelId: p.id, channelTracking: p.tracking, channelCarrier: p.carrier, record,
      state: packageState(record, p.tracking), detached: false};
  });
  // Kanal paketi olarak kaydedilmiş ama artık kanal verisinde görünmeyen kayıtlar da kaybolmaz.
  const extra = packagesFor(data, target).filter(r => r.source === "panel" || !channel.some(p => channelPackageRef(p.id) === r.id))
    .sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))
    .map((record): PackageView => ({id: record.id, source: record.source, channelId: record.source === "channel" ? record.id.slice(3) : null,
      channelTracking: null, channelCarrier: null, record, state: packageState(record), detached: channel.length > 0}));
  return [...views, ...extra];
}

/** Kayıt için açık (sırada) gönderim işi: aynı hedef, tür, paket ve kayıt revizyonu. */
export function openJob(data: FulfillmentData, t: FulfillmentTarget, kind: DispatchKind, pkg: string | null, revision: string) {
  return data.jobs.find(j => sameTarget(j, t) && j.kind === kind && j.package === pkg && j.revision === revision && j.status === "queued");
}
/** Gönderim talebi yalnız mağaza siparişinde ve gönderilecek bilgi kayıtlıysa açılabilir. */
export function dispatchProblem(kind: DispatchKind, t: FulfillmentTarget, record: InvoiceRecord | PackageRecord | undefined): string | null {
  if (t.channel === "manual") return "Doğrudan satış bir mağazaya gönderilmez.";
  if (!record) return "Önce kaydı panelde saklayın.";
  if (kind === "invoice") {
    const r = record as InvoiceRecord;
    return r.number || r.file ? null : "Gönderilecek fatura numarası veya PDF yok.";
  }
  const r = record as PackageRecord;
  if (r.delivery === "handover") return "Elden teslim paketinde gönderilecek takip bilgisi yok.";
  return r.tracking ? null : "Gönderilecek takip numarası yok.";
}

// ── Belge değiştirme sırası ─────────────────────────────────────────────────────────────────────────────────────
/**
 * Fatura PDF'inin yazılma sırası (üretimde D1 + R2). Adımlar:
 * 1. `reserve`: yeni nesne anahtarı "temizlenecek" listesine yazılır (yarım kalan yükleme bulunabilir kalır).
 * 2. `put`: nesne özel depoya yazılır. Hata → yeni nesne silinmeye çalışılır; kayıt ve önceki belge değişmez.
 * 3. `commit`: kayıt revizyonu tutuyorsa tek koşullu yazmada belge anahtarı değişir, yeni anahtar listeden çıkar, önceki
 *    anahtar listeye girer. Revizyon tutmazsa null döner → yeni nesne silinir, sonuç "conflict".
 *    `commit` hata verirse yazılıp yazılmadığı bilinmez: yeni nesne silinmez, listede kalır (temizlik, hiçbir kaydın
 *    göstermediği anahtarı siler).
 * 4. `retire`: önceki nesne silinir ve listeden çıkar (hata önemsizdir; liste kalır).
 */
export type FileSteps = {
  reserve: (key: string) => Promise<void>;
  put: (key: string) => Promise<void>;
  commit: (key: string) => Promise<{previous: string | null} | null>;
  release: (key: string) => Promise<void>;
  retire: (key: string) => Promise<void>;
};
export async function replaceFile(key: string, steps: FileSteps): Promise<"saved" | "conflict"> {
  await steps.reserve(key);
  try { await steps.put(key); }
  catch (error) { await steps.release(key).catch(() => undefined); throw error; }
  const result = await steps.commit(key);
  if (!result) { await steps.release(key).catch(() => undefined); return "conflict"; }
  if (result.previous && result.previous !== key) await steps.retire(result.previous).catch(() => undefined);
  return "saved";
}

export const conflictMessage = "Bu kayıt başka bir oturumda değişti. Güncel bilgiyi kontrol edip yeniden kaydedin.";
