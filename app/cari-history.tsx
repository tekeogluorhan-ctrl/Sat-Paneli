"use client";
/**
 * Alış ve ödeme geçmişi (#138): seçili carinin faturaları, altında ürünleri ve bağlı ödemeleri. Tutarlar fatura başına bir kez
 * gösterilir. Filtre ve sayfalama sunucudadır; hesap ekstreyle aynı kayıtlardan gelir. Kümülatif bakiye Ekstre sekmesindedir.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { minorText } from "@/lib/commerce/inventory";
import { countText } from "@/lib/commerce/model";
import { dueText, invoiceStateNames, methodNames, paymentMethods, type SupplierAccount } from "@/lib/commerce/payables";
import { historyCsv, historyStateNames, historyStates, invoiceOrigin, productUnits, type HistoryInvoice, type SupplierHistory } from "@/lib/commerce/supplier-history";
import { usePanelClient } from "./panel-client";
import { saveCsv } from "./panel-ui";
import { useStockLinks } from "./stock-ledger-ui";

const money = (v: string | null, currency: string) => v === null ? "—" : minorText(BigInt(v), currency);
const dateText = (d: string | null) => d ? d.split("-").reverse().join(".") : "—";
const stateTone = {missing: "warning", unpaid: "danger", partial: "warning", closed: "success"} as const;
const noFilter = {from: "", to: "", product: "", invoice: "", method: "", state: ""};
type Filter = typeof noFilter;
type Query = {supplier: string; params: Record<string, string>};
/** `signal`: sorgu değişince iptal olur; bu sonuçtan başlatılan sayfa ve CSV istekleri de onu kullanır. */
type Result = {query: Query; signal: AbortSignal; data: SupplierHistory | null; error: string};

export function CariHistory({account, canOpenInvoice}: {account: SupplierAccount; canOpenInvoice: boolean}) {
  const client = usePanelClient().payables;
  const [filter, setFilter] = useState<Filter>(noFilter), [result, setResult] = useState<Result | null>(null);
  const [action, setAction] = useState<{query: Query; error: string} | null>(null);
  const reversed = !!filter.from && !!filter.to && filter.from > filter.to, filtered = Object.values(filter).some(v => v.trim());
  const params = JSON.stringify(Object.fromEntries(Object.entries(filter).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)));
  // Tek sorgu kimliği: cari, filtre veya hesap (ödeme, iade, ters kayıt) değişince yenilenir. Liste, sayfalama ve CSV buna bağlıdır.
  const query = useMemo<Query>(() => ({supplier: account.supplier.id, params: JSON.parse(params)}), [account, params]);
  const load = useCallback(async (extra: Record<string, string>, signal: AbortSignal) => {
    const r = await client!.history(query.supplier, {...query.params, ...extra}, signal);
    if (!r.ok || r.body.history?.supplierId !== query.supplier) throw new Error(r.body.error || "Alış ve ödeme geçmişi yüklenemedi.");
    return r.body.history;
  }, [client, query]);
  // Sorgu değişince listeyle birlikte bekleyen sayfa ve CSV istekleri de iptal edilir.
  useEffect(() => {
    if (reversed) return;
    const abort = new AbortController(), {signal} = abort;
    const timer = setTimeout(() => load({}, signal).then(data => { if (!signal.aborted) setResult({query, signal, data, error: ""}); },
      e => { if (!signal.aborted) setResult({query, signal, data: null, error: (e as Error).message}); }), 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [load, query, reversed]);
  // Önceki sorgunun sonucu, hatası ve eylemleri gösterilmez.
  const current = result?.query === query ? result : null, data = current?.data ?? null, own = action?.query === query ? action : null;
  const busy = !!own && !own.error, error = current?.error || own?.error;
  /** Ekrandaki sonuç üzerinden istek; yanıt beklenirken sorgu değiştiyse `apply` çalışmaz. */
  async function run(shown: Result, extra: Record<string, string>, apply: (h: SupplierHistory) => void) {
    setAction({query: shown.query, error: ""});
    try {
      const h = await load(extra, shown.signal);
      if (shown.signal.aborted) return;
      apply(h); setAction(null);
    } catch (e) { if (!shown.signal.aborted) setAction({query: shown.query, error: (e as Error).message || "İşlem tamamlanamadı."}); }
  }
  const more = (shown: Result, first: SupplierHistory) => run(shown, {offset: String(first.next)}, h =>
    setResult({...shown, data: {...h, invoices: [...first.invoices, ...h.invoices.filter(i => !first.invoices.some(x => x.id === i.id))]}}));
  const download = (shown: Result) => run(shown, {all: "1"}, h => saveCsv("cari-gecmis", historyCsv(account.supplier.name, h)));
  const set = (key: keyof Filter) => (e: {target: {value: string}}) => setFilter(f => ({...f, [key]: e.target.value}));
  return <div className="cari-body cari-history" role="tabpanel" aria-label="Alış ve ödeme geçmişi">
    <div className="cari-range">
      <label className="field">Başlangıç<input type="date" value={filter.from} onChange={set("from")}/></label>
      <label className="field">Bitiş<input type="date" value={filter.to} onChange={set("to")}/></label>
      <label className="field">Ürün veya SKU<input value={filter.product} maxLength={100} onChange={set("product")}/></label>
      <label className="field">Fatura no<input value={filter.invoice} maxLength={100} onChange={set("invoice")}/></label>
      <label className="field">Ödeme yöntemi<select value={filter.method} onChange={set("method")}><option value="">Tümü</option>
        {paymentMethods.map(m => <option key={m} value={m}>{methodNames[m]}</option>)}</select></label>
      <label className="field">Durum<select value={filter.state} onChange={set("state")}><option value="">Tümü</option>
        {historyStates.map(s => <option key={s} value={s}>{historyStateNames[s]}</option>)}</select></label>
      {filtered && <button className="text-btn" type="button" onClick={() => setFilter(noFilter)}>Filtreleri temizle</button>}
    </div>
    {reversed ? <p className="inline-error" role="alert">Başlangıç tarihi bitişten sonra olamaz.</p> : <>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {!current || !data ? !current && <p className="empty" role="status">Geçmiş yükleniyor…</p> : <>
        <div className="cari-history-head"><p className="field-help" role="status">{countText(data.count)} fatura{data.advances.length > 0 && " · " + countText(data.advances.length) + " avans"}</p>
          <button className="btn subtle" type="button" disabled={busy || (!data.count && !data.advances.length)} onClick={() => void download(current)}><Download size={16} aria-hidden="true"/> CSV indir</button></div>
        {data.totals.length > 0 && <div className="cari-totals" aria-label="Seçili faturaların toplamı">{data.totals.map(t => <dl key={t.currency} className="cari-total" data-currency={t.currency}>
          <div><dt>Ödenecek ({t.currency})</dt><dd data-payable>{money(t.payable, t.currency)}</dd></div>
          <div><dt>Ödenen</dt><dd data-paid>{money(t.paid, t.currency)}</dd></div>
          <div><dt>Kalan</dt><dd data-open>{money(t.open, t.currency)}</dd></div></dl>)}</div>}
        {data.count === 0 ? <p className="empty">{filtered ? "Bu filtreye uyan fatura yok." : "Bu caride işlenmiş fatura yok."}</p>
          : <ul className="cari-history-list" aria-label="Alış ve ödeme geçmişi">{data.invoices.map(i => <InvoiceItem key={i.id} invoice={i} canOpen={canOpenInvoice}/>)}</ul>}
        {data.next !== null && <button className="btn subtle" type="button" disabled={busy} onClick={() => void more(current, data)}>Daha eski faturalar</button>}
        {data.advances.length > 0 && <section aria-labelledby="cari-advance-title"><h3 className="purchase-subtitle" id="cari-advance-title">Faturaya dağıtılmamış avans</h3>
          <ul className="cari-history-parts cari-advances">{data.advances.map(a => <li key={a.id}><span>{dateText(a.paidOn)} · {methodNames[a.method]}</span><b>{money(a.amount, a.currency)}</b></li>)}</ul></section>}
      </>}</>}
  </div>;
}

function InvoiceItem({invoice: i, canOpen}: {invoice: HistoryInvoice; canOpen: boolean}) {
  const links = useStockLinks(), purchases = usePanelClient().purchases;
  const name = i.invoiceNo || "Numarasız fatura", pdf = canOpen && i.hasFile ? purchases?.fileUrl(i.id, "invoice") : null;
  return <li data-invoice={i.id} data-state={i.state}>
    <div className="cari-history-title">
      <div>{canOpen && links?.openInvoice ? <button className="text-btn" type="button" aria-label={name + " faturasını aç"} onClick={() => links.openInvoice!(i.id)}>{name}</button> : <b>{name}</b>}
        <small>Fatura {dateText(i.invoiceDate)} · Alış {dateText(i.purchaseDate)} · {invoiceOrigin(i)} · Vade {dueText(i)}</small></div>
      <div className="cari-history-tags"><span className={"status-tag " + stateTone[i.state]}>{invoiceStateNames[i.state]}</span>
        {i.overdue !== "0" && <span className="status-tag danger">Vadesi geçti</span>}
        {pdf && <a className="doc-link" href={pdf} target="_blank" rel="noopener noreferrer" aria-label={name + " PDF"}>PDF</a>}</div>
    </div>
    <dl className="cari-total">
      <div><dt>Ödenecek</dt><dd data-payable>{money(i.payable, i.currency)}</dd></div>
      <div><dt>Ödenen</dt><dd data-paid>{money(i.paid, i.currency)}</dd></div>
      {i.returned !== "0" && <div><dt>Mal iadesi</dt><dd>{money(i.returned, i.currency)}</dd></div>}
      {i.refunded !== "0" && <div><dt>Para iadesi</dt><dd>{money(i.refunded, i.currency)}</dd></div>}
      <div><dt>Kalan</dt><dd data-open>{money(i.open, i.currency)}</dd></div>
    </dl>
    <div className="cari-history-cols">
      <div><h4>Ürünler</h4><ul className="cari-history-parts" aria-label={name + " ürünleri"}>{i.products.map(p => <li key={p.id}>
        <span>{p.name}{p.sku && <small>{p.sku}</small>}</span><b>{countText(p.units)} {productUnits(p)}</b></li>)}</ul>
        {i.hidden > 0 && <small>Faturada {countText(i.hidden)} ürün daha var.</small>}</div>
      <div><h4>Ödemeler</h4>{i.payments.length === 0 ? <small>Bağlı ödeme yok.</small> : <ul className="cari-history-parts" aria-label={name + " ödemeleri"}>{i.payments.map(p => <li key={p.id}>
        <span>{dateText(p.paidOn)} · {methodNames[p.method]}</span><b>{money(p.amount, i.currency)}</b></li>)}</ul>}</div>
    </div>
  </li>;
}
