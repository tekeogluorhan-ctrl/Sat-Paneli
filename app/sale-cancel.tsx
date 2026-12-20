"use client";
// Doğrudan satış iptali (#106): sipariş detayında "Satışı iptal et". Neden zorunludur; stok kararı başlangıçta seçili değildir
// ve kullanıcı iki seçenekten birini açıkça seçer. Gönderim sürerken ikinci gönderim yapılmaz. Ağ adresi içermez: komut
// `saveDirectPanel` (üretimde `/api/direct-sales`, demoda bellek) ile gönderilir.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import { cancelSyncNames, saleSyncNames, type CancelSyncState, type CancelSyncView } from "@/lib/commerce/cancel-sync";
import { checkCancelReason, type DirectPanel, type SaleSyncData } from "@/lib/commerce/direct-sale";
import type { StockSyncStatus } from "@/lib/commerce/stock-sync-model";
import { CancelSyncTracker } from "@/lib/commerce/cancel-sync-flow";
import { countText, dateTime, salesNames, type Connected, type Order } from "@/lib/commerce/model";
import { money } from "@/lib/commerce/profit";
import { usePanelClient } from "./panel-client";

export type CancelSaleCommand = {action: "cancel-sale"; id: string; reason: string; restock: boolean};

/**
 * `done`: satış iptal edildi. Bu oturumda form açıksa yerinde kısa bir onay kalır (çift tıklamanın ikinci tıklaması başka bir
 * denetime düşmez); önceden iptal edilmiş satışta hiçbir şey gösterilmez.
 */
export function SaleCancel({order, onCancel, done = false}: {order: Order; onCancel: (command: CancelSaleCommand) => Promise<unknown>; done?: boolean}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [restock, setRestock] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lines = order.lines ?? [];
  const units = lines.reduce((n, l) => n + (l.units ?? 0), 0);
  const gross = lines.reduce((n, l) => n + (l.shippedValue ?? 0), 0);
  const checked = checkCancelReason(reason);
  const ready = checked.error === undefined && restock !== null && !busy;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (checked.error !== undefined) { setError(checked.error); return; }
    if (restock === null) { setError("Stok kararını seçin."); return; }
    setBusy(true); setError("");
    try { await onCancel({action: "cancel-sale", id: order.id, reason: checked.value, restock}); }
    catch (e) { setError(e instanceof Error && e.message ? e.message : "İptal kaydedilemedi. Bağlantıyı kontrol edip yeniden deneyin."); }
    finally { setBusy(false); }
  };
  if (done) return open ? <section className="order-detail-section sale-cancel" aria-labelledby={id} data-sale-cancel-done="">
    <h3 id={id} className="sr-only">Satış iptali</h3>
    <p className="dispatch-note" role="status">İptal kaydedildi.</p>
    <button className="btn danger-btn" type="button" disabled>İptal kaydedildi</button>
  </section> : null;
  if (!open) return <section className="order-detail-section sale-cancel" aria-labelledby={id}>
    <h3 id={id} className="sr-only">Satış iptali</h3>
    <button className="btn subtle danger-btn" type="button" onClick={() => setOpen(true)}>Satışı iptal et</button>
  </section>;
  return <section className="order-detail-section sale-cancel" aria-labelledby={id} data-sale-cancel="">
    <h3 id={id}>Satışı iptal et</h3>
    <dl className="details">
      <dt>Sipariş numarası</dt><dd className="mono">{order.number}</dd>
      <dt>Orijinal tutar</dt><dd>{money(gross, order.currency)}</dd>
      <dt>Ürünler</dt><dd><ul className="cancel-lines">{lines.map(l =>
        <li key={l.id}>{l.name} <small className="mono">{l.sku}</small> · {countText(l.units ?? 0)} adet</li>)}</ul></dd>
    </dl>
    <form className="cancel-form" onSubmit={e => void submit(e)}>
      <label className="field">İptal nedeni <small>(zorunlu)</small>
        <textarea value={reason} maxLength={300} rows={2} required disabled={busy} onChange={e => setReason(e.target.value)}
          placeholder="Ör. Müşteri ürünü teslim almadı"/></label>
      <fieldset className="cancel-stock" disabled={busy}><legend>Stok kararı</legend>
        <label><input type="radio" name={id + "-stock"} checked={restock === true} onChange={() => setRestock(true)}/>
          <span><strong>Ürünler depoda — stoğa geri ekle</strong>
            <small>Satıştaki bütün kalemler ({countText(units)} adet) fiziki stoğa geri eklenir. Ürünler sonraki bir sayımda zaten
              sayıldıysa bu seçeneği kullanmayın; aksi hâlde ikinci kez eklenir.</small></span></label>
        <label><input type="radio" name={id + "-stock"} checked={restock === false} onChange={() => setRestock(false)}/>
          <span><strong>Stoğa geri ekleme</strong>
            <small>Stok değişmez. Ürün depoya dönmediyse veya sayımda zaten dahil edildiyse bunu seçin.</small></span></label>
      </fieldset>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="fulfill-actions">
        <button className="btn danger-btn" type="submit" disabled={!ready} aria-busy={busy}>{busy ? "İptal kaydediliyor…" : "İptali onayla"}</button>
        <button className="text-btn" type="button" disabled={busy} onClick={() => { setOpen(false); setError(""); }}>Vazgeç</button>
      </div>
      <p className="detail-footnote">İptal geri alınamaz. Satışın orijinal kaydı, fatura PDF'i ve kargo geçmişi korunur; fatura ve kargo
        kayıtları artık değiştirilemez.</p>
    </form>
  </section>;
}

/**
 * İptal sonrası mağaza stok eşitlemesi (#106 inceleme 4898082476): yerel iptalden ayrı gösterilir. Yalnız iptal edilen
 * kalemlerin SKU'sunu taşıyan mağazalar ve bu iptalden sonraki çalışmalar sayılır. Bekleyen veya başarısız eşitlemede
 * mevcut eşitleme akışıyla yeniden denenir (güncel bakiye yazılır; adet ikinci kez eklenmez) ve Bağlantılar'a gidilebilir.
 */
export function CancelSyncStatus({order, connections, storeStock, onSynced, close}: {order: Order; connections: Connected[];
  storeStock?: DirectPanel["storeStock"]; onSynced?: () => Promise<boolean>; close?: () => void}) {
  const id = useId();
  const sync = useStockSync(onSynced);
  const view = sync.flow.view(order, connections, storeStock);
  useSyncPolling(sync, view.kind === "stores" && !view.complete, 15_000);
  if (view.kind === "not-needed") return <section className="order-detail-section cancel-sync" aria-labelledby={id} data-cancel-sync="not-needed">
    <h3 id={id}>Mağaza stok eşitlemesi</h3>
    <p className="detail-empty">Ürünler stoğa geri eklenmediği için mağaza stoğu değişmez; eşitleme gerekmez.</p></section>;
  if (view.kind === "no-stores") return <section className="order-detail-section cancel-sync" aria-labelledby={id} data-cancel-sync="no-stores">
    <h3 id={id}>Mağaza stok eşitlemesi</h3>
    <p className="detail-empty">Bu ürünlerin SKU'suna bağlı mağaza ilanı yok. Stok yalnız fiziki envanterde arttı.</p></section>;
  return <section className="order-detail-section cancel-sync" aria-labelledby={id} data-cancel-sync={view.complete ? "done" : "open"}>
    <h3 id={id}>Mağaza stok eşitlemesi</h3>
    <p className="detail-empty">Yerel iptal kaydedildi ve kalıcıdır. Mağaza eşitlemesi ayrı çalışır; başarısız olsa da iptal geri alınmaz.</p>
    <SyncStores view={view} names={cancelSyncNames} sync={sync} close={close}/>
    <p className="detail-footnote">Yeniden deneme mağazaya güncel fiziki adedi yazar; iptal edilen adet ikinci kez eklenmez. "Eşitlendi", mağazanın
      bildirdiği adet güncel fiziki adetle aynı olduğunda gösterilir.</p>
  </section>;
}

/**
 * Doğrudan satış sonrası mağaza stok eşitlemesi (#136). Satış fiziki stoktan bir kez düşer; bu ürünün SKU'suna doğrulanmış
 * fiziki bağı olan ilanların mağazaları ayrı ayrı izlenir (bekliyor / işleniyor / eşitlendi / başarısız). Bağı olmayan ilan
 * listelenmez ve eşitleme ona yazmaz. `since`: sunucunun satış isteğini aldığı an; daha önceki mağaza sonucu sayılmaz.
 *
 * #141 inceleme 4990985142: veri yalnız `direct.saleSync` ucundan gelir (bu satışın bağlı ilanları, onların mağaza sonucu ve
 * fiziki adedi); yalnız Doğrudan satış yetkili üye de teyidi görür. Yeniden deneme mevcut eşitleme yetkisi (Ürünler ve stok
 * yazma) olanda görünür; yetki genişletilmez.
 */
export function SaleSyncStatus({order, since, canRetry}: {order: Order; since: number; canRetry: boolean}) {
  const id = useId();
  const client = usePanelClient();
  const [data, setData] = useState<SaleSyncData | null>(null);
  const read = client.direct.saleSync;
  const syncClient = useMemo(() => read ? {
    read: async (signal: AbortSignal) => {
      const r = await read(order.id, signal);
      if (r.ok && r.body.sync) { setData(r.body.sync); return {ok: true, status: r.status, body: r.body.sync.status as StockSyncStatus}; }
      return {ok: false, status: r.status, body: {error: r.status === 403 ? "Bu yetkiyle mağaza teyidi gösterilemiyor." : r.body.error} as StockSyncStatus & {error?: string}};
    },
    run: client.stockSync.run,
  } : null, [read, order.id, client.stockSync.run]);
  const refresh = useCallback(async () => {
    if (!read) return false;
    const r = await read(order.id).catch(() => null);
    if (!r?.ok || !r.body.sync) return false;
    setData(r.body.sync);
    return true;
  }, [read, order.id]);
  const sync = useStockSync(refresh, syncClient ?? undefined);
  const view = sync.flow.eventView({at: since, skus: order.lines?.map(l => l.sku) ?? [order.sku], phrase: "Satış sonrası"},
    (data?.connections ?? []) as unknown as Connected[], data?.storeStock);
  useSyncPolling(sync, !!syncClient && (data === null || (view.kind === "stores" && !view.complete)), 5_000);
  if (!syncClient) return null;
  if (data === null) return <section className="direct-sync" aria-labelledby={id} data-sale-sync="loading">
    <h3 id={id}>Mağaza stok eşitlemesi</h3>
    {sync.flow.error ? <p className="inline-error" role="alert">{sync.flow.error}</p> : <p className="direct-help" role="status">Bağlı mağazaların durumu okunuyor…</p>}</section>;
  if (view.kind === "no-stores") return <section className="direct-sync" aria-labelledby={id} data-sale-sync="no-stores">
    <h3 id={id}>Mağaza stok eşitlemesi</h3>
    <p className="direct-help">Bu ürünlere bağlı mağaza ilanı yok. Satış yalnız fiziki envanteri düşürdü.</p></section>;
  return <section className="direct-sync" aria-labelledby={id} data-sale-sync={view.complete ? "done" : "open"}>
    <h3 id={id}>Mağaza stok eşitlemesi</h3>
    <p className="direct-help">Satış kaydedildi ve kalıcıdır. Bağlı ilanlar kalan fiziki miktara ayrı ayrı eşitlenir; bir mağazanın hatası satışı ve
      diğer mağazaları etkilemez.</p>
    <SyncStores view={view} names={saleSyncNames} sync={sync} canRetry={canRetry}/>
    {!canRetry && !view.complete && <p className="direct-help" data-sale-sync-note>Eşitleme arka planda sürer; yeniden deneme Ürünler ve stok yazma yetkisi ister.</p>}
  </section>;
}

type StockSync = {flow: CancelSyncTracker; busy: boolean; retry: () => Promise<void>};
/** Ortak eşitleme izleyicisi: `onSynced` fiziki stok ve mağaza verisi bu doğrulama için okunup uygulandığında true döner. */
function useStockSync(onSynced?: () => Promise<boolean>, syncClient?: ConstructorParameters<typeof CancelSyncTracker>[0]["sync"]): StockSync {
  const client = usePanelClient();
  const [, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const refresh = useRef(onSynced);
  useEffect(() => { refresh.current = onSynced; }, [onSynced]);
  const tracker = useRef<CancelSyncTracker | null>(null);
  if (!tracker.current) tracker.current = new CancelSyncTracker({sync: syncClient ?? client.stockSync,
    refresh: async () => !!refresh.current && await refresh.current(), changed: () => setTick(n => n + 1)});
  const flow = tracker.current;
  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try { await flow.retry(); } finally { setBusy(false); }
  };
  return {flow, busy, retry};
}
/** Sonuç tamamlanana kadar durum okunur; yeniden deneme sürerken okuma durur. */
function useSyncPolling({flow, busy}: StockSync, open: boolean, every: number) {
  useEffect(() => {
    if (!open || busy) return;
    const controller = new AbortController();
    void flow.poll(controller.signal);
    const timer = window.setInterval(() => void flow.poll(controller.signal), every);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [flow, open, busy, every]);
}

function SyncStores({view, names, sync, close, canRetry = true}: {view: Extract<CancelSyncView, {kind: "stores"}>; names: Record<CancelSyncState, string>;
  sync: StockSync; close?: () => void; canRetry?: boolean}) {
  const {flow, busy, retry} = sync;
  const error = flow.error, stockOk = flow.stock;
  return <>
    <ul className="cancel-sync-list">{view.stores.map(st => <li key={st.channel + st.account} data-state={st.state}>
      <b>{salesNames[st.channel]} · {st.account}</b>
      <span className={st.state === "failed" ? "negative-amount" : undefined}>{names[st.state]}{st.detail ? " · " + st.detail : ""}
        {st.updatedAt !== null && st.state !== "not-run" && <small> · {dateTime(st.updatedAt, {dateStyle: "short", timeStyle: "short"})}</small>}</span>
    </li>)}</ul>
    {view.running && <p className="detail-empty" role="status">Eşitleme sürüyor; durum birkaç saniye içinde güncellenir.</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {stockOk === "failed" && <p className="inline-error" role="alert" data-cancel-sync-stock="failed">Güncel stok okunamadı; "Eşitlendi" doğrulanana kadar gösterilmez.</p>}
    {stockOk === "checking" && <p className="detail-empty" role="status" data-cancel-sync-stock="checking">Güncel fiziki stok ve mağaza adetleri doğrulanıyor…</p>}
    <div className="fulfill-actions">
      {canRetry && view.retry && <button className="btn subtle" type="button" disabled={busy} onClick={() => void retry()}>
        <RefreshCw size={15} aria-hidden="true" className={busy ? "spin" : undefined}/> {busy ? "Eşitleniyor…" : "Eşitlemeyi yeniden dene"}</button>}
      {canRetry && !view.retry && view.check && <button className="btn subtle" type="button" disabled={busy} onClick={() => void retry()}>
        <RefreshCw size={15} aria-hidden="true" className={busy ? "spin" : undefined}/> {busy ? "Kontrol ediliyor…" : "Mağaza durumunu kontrol et"}</button>}
      {canRetry && <a className="text-btn" href="#kanallar" onClick={() => close?.()}>Bağlantılar'da eşitleme durumu</a>}
    </div>
    {canRetry && view.check && <p className="detail-empty">Mağaza önceki güncellemeyi işliyor. Durum kontrolü kayıtlı işlemi sorgular; aynı güncellemeyi yeniden göndermez.</p>}
  </>;
}
