"use client";
// Sipariş faturası, paket kargosu ve gönderim talebi (#104). Ağ adresi içermez: kayıtlar `PanelClient.fulfillment` ile
// okunur ve yazılır (üretim: oturuma bağlı uç ve özel belge deposu; statik demo: bellekteki geçici kayıtlar).
// "Kaydet" yalnız panelde saklar. Gönderim talebi kuyrukta iş açar; bu aşamada mağazaya gönderilmez.
import { useEffect, useId, useState, type FormEvent } from "react";
import { ExternalLink, FileText, Plus, Send } from "lucide-react";
import { countText, dateTime, type Order } from "@/lib/commerce/model";
import {
  carriers, checkInvoiceNumber, checkPackage, dispatchDisabled, dispatchProblem, fileSizeText, fulfillmentTarget, invoiceFor, invoiceLabels,
  invoiceState, maxPdfBytes, openJob, orderPackages, pdfHeaderProblem, rowTracking, trackingLabels,
  type ChannelPackage, type Delivery, type DispatchKind, type FulfillmentData, type FulfillmentTarget, type InvoiceRecord, type PackageRecord, type PackageView,
} from "@/lib/commerce/fulfillment";
import type { FulfillmentClient, FulfillmentReply, Reply } from "./panel-client";

export type FulfillmentStore = {
  client: FulfillmentClient; data: FulfillmentData | null; failed: boolean;
  reload: () => void; apply: (body: FulfillmentReply) => void;
};

/** Kullanıcının fatura, paket ve gönderim kayıtları. `enabled` false ise (örnek hesap) okunmaz ve null döner. */
export function useFulfillment(client: FulfillmentClient | undefined, enabled: boolean): FulfillmentStore | null {
  const [data, setData] = useState<FulfillmentData | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!client || !enabled) return;
    const controller = new AbortController();
    void client.read(controller.signal).then(response => {
      const {invoices, packages, jobs} = response.body;
      if (!response.ok || !invoices || !packages || !jobs) throw new Error();
      if (!controller.signal.aborted) { setData({invoices, packages, jobs}); setFailed(false); }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [client, enabled, attempt]);
  if (!client || !enabled) return null;
  return {client, data, failed, reload: () => setAttempt(n => n + 1), apply: body => {
    if (body.invoices && body.packages && body.jobs) { setData({invoices: body.invoices, packages: body.packages, jobs: body.jobs}); setFailed(false); }
  }};
}

/** Liste satırındaki eksik işaretleri: fatura siparişe, takip bu satırın paketine bağlıdır. */
export function FulfillmentMarks({row, rows, data}: {row: Order; rows: Order[]; data: FulfillmentData}) {
  const invoice = invoiceState(rows, data), tracking = rowTracking(row, data);
  const tags: {text: string; kind: string}[] = [];
  if (invoice !== "none" && invoice !== "complete") tags.push({text: invoiceLabels[invoice], kind: "warn"});
  if (tracking === "missing") tags.push({text: trackingLabels.missing, kind: "warn"});
  if (tracking === "handover") tags.push({text: trackingLabels.handover, kind: "info"});
  if (tracking === "unverified") tags.push({text: trackingLabels.unverified, kind: "warn"});
  if (!tags.length) return null;
  return <span className="fulfill-tags">{tags.map(t => <span key={t.text} className={"fulfill-tag " + t.kind}>{t.text}</span>)}</span>;
}

const stamp = (at: number) => dateTime(at, {dateStyle: "medium", timeStyle: "short"});
const failure = (r: Reply<FulfillmentReply>, fallback: string) => r.body.error || fallback;

/** Kanal gönderim talebi: aynı kayıt revizyonu için tek iş. Ekran kanal gönderiminin etkin olmadığını açıkça yazar. */
function Dispatch({store, target, kind, pkg, record, subject}: {
  store: FulfillmentStore; target: FulfillmentTarget; kind: DispatchKind; pkg: string | null;
  record: InvoiceRecord | PackageRecord | undefined; subject: string;
}) {
  const [note, setNote] = useState<{text: string; error?: boolean} | null>(null);
  const [busy, setBusy] = useState(false);
  if (target.channel === "manual" || !store.data) return null;
  const job = record ? openJob(store.data, target, kind, pkg, record.revision) : undefined;
  const problem = dispatchProblem(kind, target, record);
  const request = async () => {
    if (!record) return;
    setBusy(true); setNote(null);
    try {
      const r = await store.client.save({action: "request-dispatch", ...target, kind, package: pkg, revision: record.revision});
      if (!r.ok) { setNote({text: failure(r, "Talep oluşturulamadı."), error: true}); if (r.status === 409) store.reload(); return; }
      store.apply(r.body);
      setNote({text: r.body.repeated ? "Bu kayıt için talep zaten sırada; ikinci iş açılmadı." : "Talep sıraya alındı. Mağazaya gönderilmedi."});
    } catch { setNote({text: "Talep oluşturulamadı. Bağlantıyı kontrol edin.", error: true}); }
    finally { setBusy(false); }
  };
  return <div className="dispatch-box" data-dispatch={kind}>
    <p className="dispatch-state"><strong>{dispatchDisabled}.</strong>{" "}
      {job ? "Gönderim talebi sırada (" + stamp(job.createdAt) + "); mağazaya gönderilmedi."
        : "İsterseniz kaydı ortak gönderim kuyruğuna alabilirsiniz; bu aşamada mağazaya gönderilmez."}</p>
    <button className="btn subtle" type="button" disabled={busy || !!problem} onClick={() => void request()}
      aria-label={"Mağazaya gönderim talebi oluştur: " + subject}><Send size={15} aria-hidden="true"/> Mağazaya gönderim talebi oluştur</button>
    {problem && <small className="dispatch-hint">{problem}</small>}
    {note && <p className={note.error ? "inline-error" : "dispatch-note"} role={note.error ? "alert" : "status"}>{note.text}</p>}
  </div>;
}

/** Sipariş detayı → Fatura: numara ve PDF ayrı kaydedilir; PDF açılır ve değiştirilir. Kanalın fatura adresi ayrı bölümdedir. */
/** `locked`: iptal edilen doğrudan satış (#106); kayıt ve PDF görünür, değişiklik formları gösterilmez (sunucu da reddeder). */
export function InvoiceEditor({store, order, rows, locked = false}: {store: FulfillmentStore; order: Order; rows: Order[]; locked?: boolean}) {
  const id = useId();
  const target = fulfillmentTarget(order);
  const data = store.data;
  const record = data ? invoiceFor(data, target) : undefined;
  const revision = record?.revision ?? null;
  const [draft, setDraft] = useState<{revision: string | null; value: string} | null>(null);
  const [busy, setBusy] = useState<"number" | "file" | null>(null);
  const [message, setMessage] = useState<{text: string; error?: boolean} | null>(null);
  if (!data) return <section className="order-detail-section" aria-labelledby={id}><h3 id={id}>Fatura</h3>
    <p className="detail-empty">{store.failed ? "Fatura kaydı yüklenemedi." : "Fatura kaydı yükleniyor…"}</p>
    {store.failed && <button className="text-btn" type="button" onClick={store.reload}>Tekrar dene</button>}</section>;
  const value = draft && draft.revision === revision ? draft.value : record?.number ?? "";
  const state = invoiceState(rows, data);
  const channelNumber = rows.find(row => row.invoiceNumber)?.invoiceNumber;
  const fileUrl = record?.file ? store.client.fileUrl(target) : null;
  const saveNumber = async (event: FormEvent) => {
    event.preventDefault();
    const checked = checkInvoiceNumber(value);
    if (checked.error !== undefined) { setMessage({text: checked.error, error: true}); return; }
    setBusy("number"); setMessage(null);
    try {
      const r = await store.client.save({action: "set-invoice-number", ...target, revision, number: checked.value});
      if (!r.ok) { setMessage({text: failure(r, "Fatura numarası kaydedilemedi."), error: true}); if (r.status === 409) store.reload(); return; }
      store.apply(r.body); setDraft(null);
      setMessage({text: checked.value ? "Fatura numarası kaydedildi." : "Fatura numarası kaldırıldı."});
    } catch { setMessage({text: "Fatura numarası kaydedilemedi. Bağlantıyı kontrol edin.", error: true}); }
    finally { setBusy(null); }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setMessage(null);
    const keep = record?.file ? " Önceki belge korunuyor ve açılabilir." : "";
    // Ön kontrol yalnız ilk 1024 bayt ve boyuttur; dosyanın bütün yapısı kayıttan önce sunucuda (demoda bellekte) denetlenir.
    const problem = file.size > maxPdfBytes ? "PDF en fazla 5 MB olabilir." : pdfHeaderProblem(new Uint8Array(await file.slice(0, 1024).arrayBuffer()), file.size);
    if (problem) { setMessage({text: "Belge kaydedilmedi: " + problem + keep, error: true}); return; }
    setBusy("file");
    try {
      const r = await store.client.upload(target, revision, file);
      if (!r.ok) { setMessage({text: "Belge kaydedilmedi: " + failure(r, "Yükleme tamamlanamadı.") + keep, error: true}); if (r.status === 409) store.reload(); return; }
      store.apply(r.body);
      setMessage({text: record?.file ? "PDF değiştirildi." : "PDF yüklendi."});
    } catch { setMessage({text: "Belge kaydedilmedi: bağlantı kesildi." + keep, error: true}); }
    finally { setBusy(null); }
  };
  return <section className="order-detail-section fulfillment" aria-labelledby={id} data-fulfillment="invoice">
    <h3 id={id}>Fatura {state !== "none" && <span className={"fulfill-tag " + (state === "complete" ? "ok" : "warn")}>{invoiceLabels[state]}</span>}</h3>
    {channelNumber && <p className="detail-empty">Kanalın bildirdiği fatura numarası: <strong className="mono">{channelNumber}</strong></p>}
    {locked ? <p className="locked-note">Fatura numarası: <strong className="mono">{record?.number ?? "—"}</strong>
      <small>Satış iptal edildi; fatura kaydı değiştirilemez.</small></p> :
    <form className="fulfill-form" onSubmit={e => void saveNumber(e)}>
      <label className="field">Fatura numarası
        <input value={value} maxLength={64} autoComplete="off" placeholder="Ör. ABC2026000000123"
          onChange={e => setDraft({revision, value: e.target.value})}/></label>
      <button className="btn subtle" type="submit" disabled={busy !== null || value.trim() === (record?.number ?? "")}>Numarayı kaydet</button>
    </form>}
    <div className="fulfill-file">
      {record?.file
        ? <p><FileText size={15} aria-hidden="true"/> <strong>{record.file.name}</strong> · {fileSizeText(record.file.size)} · {stamp(record.file.uploadedAt)}
          {fileUrl && <> · <a className="tracking-link" href={fileUrl} target="_blank" rel="noopener noreferrer">PDF'yi aç<ExternalLink size={13} aria-hidden="true"/>
            <span className="sr-only"> (yeni sekmede açılır)</span></a></>}</p>
        : <p className="detail-empty">PDF yüklenmedi.</p>}
      {!locked && <><label className={"btn subtle file-pick" + (busy ? " disabled" : "")}>
        <input type="file" accept="application/pdf,.pdf" disabled={busy !== null}
          onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; void upload(file); }}/>
        {busy === "file" ? "Yükleniyor…" : record?.file ? "PDF'yi değiştir" : "PDF yükle"}</label>
      <small className="detail-empty">Yalnız PDF, en çok 5 MB.</small></>}
    </div>
    {message && <p className={message.error ? "inline-error" : "dispatch-note"} role={message.error ? "alert" : "status"}>{message.text}</p>}
    {!locked && <Dispatch store={store} target={target} kind="invoice" pkg={null} record={record} subject="fatura"/>}
    <p className="detail-footnote">Kaydet yalnız panelde saklar; pazaryerindeki sipariş durumu değişmez.
      {!store.client.persistent && " Demo: numara ve PDF yalnız bu sayfada geçicidir; dosya bir yere yüklenmez."}</p>
  </section>;
}

const deliveryNames: Record<Delivery, string> = {cargo: "Kargolu", handover: "Elden teslim"};
const shortId = (id: string) => {
  const plain = id.replace(/^gid:\/\/shopify\/\w+\//, "");
  return plain.length > 40 ? "…" + plain.slice(-24) : plain;
};

function PackageForm({store, target, view, index, count, onDone, locked = false}: {
  store: FulfillmentStore; target: FulfillmentTarget; view: PackageView | null; index: number; count: number; onDone?: () => void; locked?: boolean;
}) {
  const id = useId();
  const record = view?.record;
  const revision = record?.revision ?? null;
  const initial = {delivery: record?.delivery ?? "cargo" as Delivery, carrier: record?.carrier ?? "", tracking: record?.tracking ?? ""};
  const [draft, setDraft] = useState<{revision: string | null; value: typeof initial} | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{text: string; error?: boolean} | null>(null);
  const form = draft && draft.revision === revision ? draft.value : initial;
  const set = (patch: Partial<typeof initial>) => setDraft({revision, value: {...form, ...patch}});
  const title = view ? (view.detached ? "Bağlanmamış panel kaydı" : count > 1 ? "Paket " + (index + 1) + " / " + count : "Paket") : "Yeni paket";
  const changed = !record || form.delivery !== initial.delivery || form.carrier.trim() !== initial.carrier || form.tracking.replace(/\s+/g, "") !== initial.tracking;
  const run = async (command: Parameters<FulfillmentClient["save"]>[0], done: string) => {
    setBusy(true); setMessage(null);
    try {
      const r = await store.client.save(command);
      if (!r.ok) { setMessage({text: failure(r, "Kargo bilgisi kaydedilemedi."), error: true}); if (r.status === 409) store.reload(); return; }
      store.apply(r.body); setDraft(null);
      if (onDone) onDone(); else setMessage({text: done});
    } catch { setMessage({text: "Kargo bilgisi kaydedilemedi. Bağlantıyı kontrol edin.", error: true}); }
    finally { setBusy(false); }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    const checked = checkPackage({delivery: form.delivery, carrier: form.carrier, tracking: form.tracking});
    if (checked.error !== undefined) { setMessage({text: checked.error, error: true}); return; }
    void run({action: "save-package", ...target, id: view?.id ?? null, revision, ...checked.value}, "Kargo bilgisi kaydedildi.");
  };
  const listId = id + "-carriers";
  return <li className="package-card fulfill-package" aria-label={title} data-package={view?.channelId ?? view?.id ?? "yeni"}>
    <div className="package-head"><strong>{title}</strong>
      {view && <span className={"fulfill-tag " + (view.state === "missing" ? "warn" : view.state === "handover" ? "info" : "ok")}>{trackingLabels[view.state === "none" ? "missing" : view.state]}</span>}</div>
    {view?.channelId && <p className="detail-empty">Kanal paketi <span className="mono">{shortId(view.channelId)}</span>
      {view.detached ? " · güncel kanal verisinde görünmüyor"
        : view.channelTracking ? <> · kanalın takip numarası <strong className="mono">{view.channelTracking}</strong>{view.channelCarrier && " (" + view.channelCarrier + ")"}</>
        : " · kanal takip numarası paylaşmadı"}</p>}
    {view?.source === "panel" && <p className="detail-empty">Panel içi paket</p>}
    {view?.detached && <p className="detached-note" role="note">Bu kayıt hiçbir kanal paketine bağlı değil ve listedeki paket durumlarını etkilemez.
      Takip numarası bir kanal paketine aitse onu ilgili pakete girin, sonra bu kaydı kaldırın.</p>}
    {locked ? <p className="locked-note">{record ? deliveryNames[record.delivery] + (record.delivery === "cargo"
      ? " · " + (record.carrier ?? "firma yok") + " · " + (record.tracking ?? "takip numarası yok") : "") : "Panel kaydı yok"}
      <small>Satış iptal edildi; kargo kaydı değiştirilemez.</small></p> :
    <form className="fulfill-form package-form" onSubmit={save}>
      <fieldset className="delivery-choice"><legend>Gönderim türü</legend>
        {(["cargo", "handover"] as Delivery[]).map(d => <label key={d}><input type="radio" name={id + "-delivery"} value={d} checked={form.delivery === d}
          onChange={() => set({delivery: d})}/> {deliveryNames[d]}</label>)}
      </fieldset>
      {form.delivery === "cargo" ? <>
        <label className="field">Kargo firması<input list={listId} value={form.carrier} maxLength={60} autoComplete="off"
          onChange={e => set({carrier: e.target.value})}/></label>
        <datalist id={listId}>{carriers.map(c => <option key={c} value={c}/>)}</datalist>
        <label className="field">Takip numarası<input value={form.tracking} maxLength={48} autoComplete="off" inputMode="text"
          onChange={e => set({tracking: e.target.value})}/></label>
      </> : <p className="detail-empty">Elden teslimde takip numarası aranmaz.</p>}
      <div className="fulfill-actions">
        <button className="btn subtle" type="submit" disabled={busy || !changed}>{view ? "Kargo bilgisini kaydet" : "Paketi ekle"}</button>
        {view?.source === "panel" && record && <button className="text-btn" type="button" disabled={busy}
          onClick={() => void run({action: "remove-package", ...target, id: view.id, revision: record.revision}, "Paket kaldırıldı.")}>Paketi kaldır</button>}
        {!view && onDone && <button className="text-btn" type="button" disabled={busy} onClick={onDone}>Vazgeç</button>}
      </div>
    </form>}
    {message && <p className={message.error ? "inline-error" : "dispatch-note"} role={message.error ? "alert" : "status"}>{message.text}</p>}
    {view && !locked && <Dispatch store={store} target={target} kind="tracking" pkg={view.id} record={record} subject={title}/>}
  </li>;
}

/**
 * Sipariş detayı → Paketler ve kargo (panel kaydı). Kanal paketleri varsa her pakete ayrı firma ve takip numarası; yoksa
 * panel içi paket eklenebilir. Doğrudan satışta kargo, yalnız kullanıcı kargolu paket eklerse beklenir.
 */
export function ShippingEditor({store, order, rows, live, locked = false}: {store: FulfillmentStore; order: Order; rows: Order[]; live?: ChannelPackage[];
  locked?: boolean}) {
  const id = useId();
  const [adding, setAdding] = useState(false);
  if (!store.data) return <div className="fulfill-shipping"><h4 className="detail-subhead" id={id}>Panel kargo kaydı</h4>
    <p className="detail-empty">{store.failed ? "Kargo kaydı yüklenemedi." : "Kargo kaydı yükleniyor…"}</p>
    {store.failed && <button className="text-btn" type="button" onClick={store.reload}>Tekrar dene</button>}</div>;
  const target = fulfillmentTarget(order), views = orderPackages(rows, store.data, live);
  const channelCount = views.filter(v => v.source === "channel" && !v.detached).length, channelPackages = channelCount > 0;
  const manual = order.channel === "manual";
  return <div className="fulfill-shipping" data-fulfillment="shipping" aria-labelledby={id} role="group">
    <h4 className="detail-subhead" id={id}>Panel kargo kaydı
      <small className="detail-scope">{channelPackages ? countText(channelCount) + " kanal paketi" : manual ? "Doğrudan satış" : "Kanal paketi yok"}</small></h4>
    {!channelPackages && !views.length && <p className="detail-empty">{locked ? "Kargo kaydı yok." : manual
      ? "Elden teslim. Kargoyla gönderdiyseniz kargolu paket ekleyin; takip numarası yalnız o zaman beklenir."
      : "Kanal bu sipariş için ayrı paket vermiyor. Kargo bilgisini panel içi paket olarak ekleyin."}</p>}
    {(views.length > 0 || adding) && <ol className="package-list">
      {views.map((view, i) => <PackageForm key={view.id} store={store} target={target} view={view} index={i} locked={locked}
        count={channelPackages ? channelCount : views.length}/>)}
      {adding && <PackageForm store={store} target={target} view={null} index={views.length} count={views.length + 1} onDone={() => setAdding(false)}/>}
    </ol>}
    {!channelPackages && !adding && !locked && <button className="btn subtle add-package" type="button" onClick={() => setAdding(true)}>
      <Plus size={15} aria-hidden="true"/> {manual && !views.length ? "Kargolu gönderim ekle" : "Panel paketi ekle"}</button>}
    <p className="detail-footnote">Takip numarası kaydetmek pazaryeri sipariş durumunu değiştirmez. Sonraki kanal aktarımı elle girilen bilgiyi ezmez.
      {!store.client.persistent && " Demo: değişiklikler yalnız bu sayfada geçicidir."}</p>
  </div>;
}

/** Elle eklenmiş kargolu panel paketi var mı (doğrudan satışta "Elden teslim" kartı yerine kayıt gösterilir). */
export const hasPanelCargo = (data: FulfillmentData | null, order: Order) =>
  !!data && orderPackages([order], data).some(v => v.source === "panel");
