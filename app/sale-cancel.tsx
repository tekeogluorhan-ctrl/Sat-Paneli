"use client";
// Doğrudan satış iptali (#106): sipariş detayında "Satışı iptal et". Neden zorunludur; stok kararı başlangıçta seçili değildir
// ve kullanıcı iki seçenekten birini açıkça seçer. Gönderim sürerken ikinci gönderim yapılmaz. Ağ adresi içermez: komut
// `saveDirectPanel` (üretimde `/api/direct-sales`, demoda bellek) ile gönderilir.
import { useId, useState, type FormEvent } from "react";
import { checkCancelReason } from "@/lib/commerce/direct-sale";
import { countText, type Order } from "@/lib/commerce/model";
import { money } from "@/lib/commerce/profit";

export type CancelSaleCommand = {action: "cancel-sale"; id: string; reason: string; restock: boolean};

export function SaleCancel({order, onCancel}: {order: Order; onCancel: (command: CancelSaleCommand) => Promise<unknown>}) {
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
