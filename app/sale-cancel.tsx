"use client";
// Doğrudan satış iptali (#106): sipariş detayında "Satışı iptal et". Neden zorunludur; stok kararı başlangıçta seçili değildir
// ve kullanıcı iki seçenekten birini açıkça seçer. Gönderim sürerken ikinci gönderim yapılmaz. Ağ adresi içermez: komut
// `saveDirectPanel` (üretimde `/api/direct-sales`, demoda bellek) ile gönderilir.
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import { cancelSyncNames, cancelSyncView } from "@/lib/commerce/cancel-sync";
import { checkCancelReason, type DirectPanel } from "@/lib/commerce/direct-sale";
import { countText, dateTime, salesNames, type Connected, type Order } from "@/lib/commerce/model";
import { money } from "@/lib/commerce/profit";
import type { StockSyncStatus } from "@/lib/commerce/stock-sync-model";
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
  storeStock?: DirectPanel["storeStock"]; onSynced?: () => Promise<unknown> | void; close?: () => void}) {
  const client = usePanelClient();
  const id = useId();
  const [status, setStatus] = useState<StockSyncStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const seen = useRef<number | null | undefined>(undefined);
  // Güncel stok okuması başarısızsa "Eşitlendi" verilmez; okuma her turda yeniden denenir (#106 inceleme 4898218480).
  const [stockOk, setStockOk] = useState(true);
  const stockFailed = useRef(false);
  const refreshStock = async () => {
    let ok = false;
    try { ok = (await onSynced?.()) !== false; } catch { ok = false; }
    stockFailed.current = !ok; setStockOk(ok);
    return ok;
  };
  const view = cancelSyncView(order, connections, status, storeStock, stockOk && !!onSynced);
  const needed = view.kind === "stores";
  const settled = view.kind === "stores" && view.complete;
  useEffect(() => {
    if (!needed || settled || busy) return;
    const controller = new AbortController();
    const read = async () => {
      try {
        const reply = await client.stockSync.read(controller.signal);
        if (controller.signal.aborted) return;
        if (reply.ok) {
          // İlk okumada ve yeni bir çalışma bittiğinde mağaza adetleri yeniden okunur ("Eşitlendi" doğrulanmış güncel adetle verilir).
          // Önceki stok okuması başarısızsa da yeniden okunur.
          if (seen.current === undefined || seen.current !== reply.body.finishedAt || stockFailed.current) {
            seen.current = reply.body.finishedAt; void refreshStock();
          }
          setStatus(reply.body);
          setError("");
        } else setError(reply.body.error ?? "Eşitleme durumu okunamadı.");
      } catch { if (!controller.signal.aborted) setError("Eşitleme durumu okunamadı. Bağlantınızı kontrol edin."); }
    };
    void read();
    const timer = window.setInterval(() => void read(), 15_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- onSynced her çizimde yeni olabilir; okuma döngüsü yeniden kurulmaz
  }, [client, needed, settled, busy]);
  const retry = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const reply = await client.stockSync.run();
      if (!reply.ok) { setError(reply.body.error ?? "Eşitleme başlatılamadı."); return; }
      setStatus(reply.body);
      if (!await refreshStock()) setError("Güncel stok okunamadı; mağaza adedi doğrulanamadı. Durum yeniden okunacak.");
    } catch { setError("Eşitleme başlatılamadı. Bağlantınızı kontrol edin."); }
    finally { setBusy(false); }
  };
  if (view.kind === "not-needed") return <section className="order-detail-section cancel-sync" aria-labelledby={id} data-cancel-sync="not-needed">
    <h3 id={id}>Mağaza stok eşitlemesi</h3>
    <p className="detail-empty">Ürünler stoğa geri eklenmediği için mağaza stoğu değişmez; eşitleme gerekmez.</p></section>;
  if (view.kind === "no-stores") return <section className="order-detail-section cancel-sync" aria-labelledby={id} data-cancel-sync="no-stores">
    <h3 id={id}>Mağaza stok eşitlemesi</h3>
    <p className="detail-empty">Bu ürünlerin SKU'suna bağlı mağaza ilanı yok. Stok yalnız fiziki envanterde arttı.</p></section>;
  return <section className="order-detail-section cancel-sync" aria-labelledby={id} data-cancel-sync={view.complete ? "done" : "open"}>
    <h3 id={id}>Mağaza stok eşitlemesi</h3>
    <p className="detail-empty">Yerel iptal kaydedildi ve kalıcıdır. Mağaza eşitlemesi ayrı çalışır; başarısız olsa da iptal geri alınmaz.</p>
    <ul className="cancel-sync-list">{view.stores.map(st => <li key={st.channel + st.account} data-state={st.state}>
      <b>{salesNames[st.channel]} · {st.account}</b>
      <span className={st.state === "failed" ? "negative-amount" : undefined}>{cancelSyncNames[st.state]}{st.detail ? " · " + st.detail : ""}
        {st.updatedAt !== null && st.state !== "not-run" && <small> · {dateTime(st.updatedAt, {dateStyle: "short", timeStyle: "short"})}</small>}</span>
    </li>)}</ul>
    {view.running && <p className="detail-empty" role="status">Eşitleme sürüyor; durum birkaç saniye içinde güncellenir.</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {!stockOk && <p className="inline-error" role="alert" data-cancel-sync-stock="failed">Güncel stok okunamadı; "Eşitlendi" doğrulanana kadar gösterilmez.</p>}
    <div className="fulfill-actions">
      {view.retry && <button className="btn subtle" type="button" disabled={busy} onClick={() => void retry()}>
        <RefreshCw size={15} aria-hidden="true" className={busy ? "spin" : undefined}/> {busy ? "Eşitleniyor…" : "Eşitlemeyi yeniden dene"}</button>}
      {!view.retry && view.check && <button className="btn subtle" type="button" disabled={busy} onClick={() => void retry()}>
        <RefreshCw size={15} aria-hidden="true" className={busy ? "spin" : undefined}/> {busy ? "Kontrol ediliyor…" : "Mağaza durumunu kontrol et"}</button>}
      <a className="text-btn" href="#kanallar" onClick={() => close?.()}>Bağlantılar'da eşitleme durumu</a>
    </div>
    {view.check && <p className="detail-empty">Mağaza önceki güncellemeyi işliyor. Durum kontrolü kayıtlı işlemi sorgular; aynı güncellemeyi yeniden göndermez.</p>}
    <p className="detail-footnote">Yeniden deneme mağazaya güncel fiziki adedi yazar; iptal edilen adet ikinci kez eklenmez. "Eşitlendi", mağazanın
      bildirdiği adet güncel fiziki adetle aynı olduğunda gösterilir.</p>
  </section>;
}

