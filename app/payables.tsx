"use client";
/**
 * Cari İşlemler (#137). Satın alma'daki satıcılar cari listede görünür; satıcı seçilince "Cari kart ve ödemeler" alt sekmesinde
 * kart (iletişim, not, varsayılan vade günü), para birimi başına açık borç / vadesi geçen / avans, faturalar ve ödeme geçmişi
 * ile "Ödeme kaydet" bulunur. Borç işlenmiş faturanın ödenecek toplamından (KDV dahil) gelir; stok adedi ve maliyeti değişmez.
 * Hesap sunucuda tekrar uygulanır; burada aynı saf kurallarla (`payables.ts`) yalnız önizleme yapılır. Ağ adresi bilmez.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Info, RotateCcw, Wallet } from "lucide-react";
import { minorText } from "@/lib/commerce/inventory";
import { dateTime } from "@/lib/commerce/model";
import {
  allocationProblem, dueText, invoiceStateNames, methodNames, paymentMethods,
  type PaymentMethod, type SupplierAccount,
} from "@/lib/commerce/payables";
import { parseKurus, useStockLinks } from "./stock-ledger-ui";
import { usePanelClient, type PayablesClient, type PayablesReply } from "./panel-client";
import type { PayableCommand } from "@/lib/commerce/panel-commands";

const money = (v: string | null, currency: string) => v === null ? "—" : minorText(BigInt(v), currency);
const dateText = (d: string | null) => d ? d.split("-").reverse().join(".") : "—";
const stateTone = {missing: "warning", unpaid: "danger", partial: "warning", closed: "success"} as const;

export default function Payables({canWrite}: {canWrite: boolean}) {
  const client = usePanelClient().payables;
  const [reply, setReply] = useState<PayablesReply | null>(null), [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!client) return;
    try {
      const r = await client.read();
      if (!r.ok) throw new Error(r.body.error || "Cari hesaplar yüklenemedi.");
      setError("");
      setReply(r.body);
    } catch (e) { setError((e as Error).message); }
  }, [client]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await client?.read().catch(() => null);
      if (!live || r === undefined) return;
      if (r?.ok) setReply(r.body); else setError(r?.body.error || "Cari hesaplar yüklenemedi.");
    })();
    return () => { live = false; };
  }, [client]);
  if (!client) return <section className="panel record-panel"><p className="empty">Cari İşlemler bu görünümde kullanılamıyor.</p></section>;
  if (!reply) return <section className="panel record-panel cari-panel">{error
    ? <p className="notice warning" role="alert"><CircleAlert size={16} aria-hidden="true"/>{error}<button className="text-btn" type="button" onClick={() => void load()}>Yeniden dene</button></p>
    : <p className="empty" role="status">Cari hesaplar yükleniyor…</p>}</section>;
  const accounts = reply.accounts ?? [], current = accounts.find(a => a.supplier.id === selected) ?? null;
  return <div className="cari-page">
    {!client.persistent && <p className="notice purchase-note" role="note"><Info size={16} aria-hidden="true"/> Örnek çalışma alanı: {"cari kayıtlar yalnız bu sekmede tutulur. Satıcılar ve faturalar Satın alma'dan gelir."}</p>}
    {error && <p className="notice warning" role="alert"><CircleAlert size={16} aria-hidden="true"/>{error}</p>}
    <section className="panel record-panel cari-panel" aria-labelledby="cari-list-title">
      <div className="section-heading"><span className="section-icon"><Wallet size={19}/></span><h2 id="cari-list-title">Cari hesaplar</h2></div>
      {accounts.length === 0 ? <p className="empty">{"Henüz satıcı yok. Satın alma'da satıcı eklediğinizde cari kartı burada açılır."}</p>
        : <ul className="cari-list" aria-label="Satıcılar">{accounts.map(a => <li key={a.supplier.id}>
          <button type="button" className="cari-row" aria-pressed={a.supplier.id === selected} onClick={() => setSelected(a.supplier.id)}>
            <span className="cari-name"><b>{a.supplier.name}</b>{a.supplier.taxNo && <small>VKN/TCKN {a.supplier.taxNo}</small>}</span>
            <span className="cari-sums">{a.totals.length === 0 ? <small>Hareket yok</small> : a.totals.map(t => <small key={t.currency}>
              Açık {money(t.open, t.currency)}{t.overdue !== "0" && <b className="negative-amount"> · vadesi geçen {money(t.overdue, t.currency)}</b>}
              {t.advance !== "0" && <> · avans {money(t.advance, t.currency)}</>}{t.missing > 0 && <> · {t.missing} faturada toplam eksik</>}</small>)}</span>
          </button></li>)}</ul>}
    </section>
    {current && <Account key={current.supplier.id} account={current} today={reply.today ?? ""} client={client} canWrite={canWrite}
      onReply={r => setReply(r)}/>}
  </div>;
}

function Account({account, today, client, canWrite, onReply}: {account: SupplierAccount; today: string; client: PayablesClient; canWrite: boolean;
  onReply: (r: PayablesReply) => void}) {
  const {supplier} = account;
  const links = useStockLinks();
  const send = async (command: PayableCommand) => {
    const r = await client.save(command);
    if (!r.ok) throw new Error(r.body.error || "Kayıt yapılamadı.");
    onReply(r.body);
    return r.body;
  };
  return <section className="panel record-panel cari-panel cari-account" aria-labelledby="cari-account-title">
    <div className="section-heading"><h2 id="cari-account-title">{supplier.name}</h2></div>
    <div className="segmented cari-tabs" role="tablist" aria-label="Cari görünümleri">
      <button role="tab" type="button" aria-selected="true" data-on="true">Cari kart ve ödemeler</button></div>
    <div className="cari-body" role="tabpanel" aria-label="Cari kart ve ödemeler">
      <CardForm account={account} canWrite={canWrite} send={send}/>
      <div className="cari-totals" aria-label="Para birimi toplamları">{account.totals.length === 0 ? <p className="empty">Bu satıcıya ait işlenmiş fatura veya ödeme yok.</p>
        : account.totals.map(t => <dl key={t.currency} className="cari-total" data-currency={t.currency}>
          <div><dt>Açık borç ({t.currency})</dt><dd data-open>{money(t.open, t.currency)}</dd></div>
          <div><dt>Vadesi geçen</dt><dd data-overdue className={t.overdue !== "0" ? "negative-amount" : undefined}>{money(t.overdue, t.currency)}</dd></div>
          <div><dt>Avans</dt><dd data-advance>{money(t.advance, t.currency)}</dd></div>
          {t.missing > 0 && <div><dt>Toplamı eksik</dt><dd>{t.missing} fatura</dd></div>}
        </dl>)}</div>
      <h3 className="purchase-subtitle">Faturalar</h3>
      {account.invoices.length === 0 ? <p className="empty">İşlenmiş fatura yok.</p>
        : <ul className="cari-invoices" aria-label="Faturalar">{account.invoices.map(i => <li key={i.id} data-state={i.state}>
          <div><b>{i.invoiceNo || "Numarasız fatura"}</b><small>Fatura {dateText(i.invoiceDate)} · Vade {dueText(i)}</small>
            {links?.openInvoice && <button className="text-btn" type="button" onClick={() => links.openInvoice!(i.id)}>Faturayı aç</button>}</div>
          <div className="num"><span className={"status-tag " + stateTone[i.state]}>{invoiceStateNames[i.state]}</span>
            {i.state === "missing" ? <small>{"Ödenecek toplamı Satın alma'da girin."}</small> : <>
              <small>Toplam {money(i.payable, i.currency)} · Ödenen {money(i.paid, i.currency)}</small>
              <b data-invoice-open>Açık {money(i.open, i.currency)}</b>
              {i.overdue !== "0" && <small className="negative-amount">Vadesi geçti</small>}</>}</div>
        </li>)}</ul>}
      {canWrite && <PaymentForm account={account} today={today} send={send}/>}
      <h3 className="purchase-subtitle">Ödeme geçmişi</h3>
      {account.payments.length === 0 ? <p className="empty">Ödeme kaydı yok.</p>
        : <ul className="cari-payments" aria-label="Ödeme geçmişi">{account.payments.map(p => <PaymentRow key={p.id} payment={p} canWrite={canWrite} send={send} today={today}/>)}</ul>}
    </div>
  </section>;
}

function CardForm({account, canWrite, send}: {account: SupplierAccount; canWrite: boolean; send: (c: PayableCommand) => Promise<PayablesReply>}) {
  const s = account.supplier;
  const [phone, setPhone] = useState(s.phone ?? ""), [email, setEmail] = useState(s.email ?? ""), [note, setNote] = useState(s.note);
  const [days, setDays] = useState(s.dueDays === null ? "" : String(s.dueDays));
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [saved, setSaved] = useState(false);
  async function submit() {
    setError(""); setSaved(false);
    if (days.trim() && !/^\d{1,4}$/.test(days.trim())) { setError("Varsayılan vade günü 0 veya daha büyük tam sayı olmalı."); return; }
    setBusy(true);
    try {
      await send({action: "save-card", id: s.id, revision: s.revision, phone: phone.trim() || null, email: email.trim() || null, note: note.trim(),
        dueDays: days.trim() ? Number(days) : null});
      setSaved(true);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <fieldset className="cari-card" disabled={!canWrite || busy}><legend className="purchase-subtitle">Cari kart</legend>
    <div className="purchase-grid">
      <div className="field">Ad / unvan<span className="cari-static">{s.name}</span></div>
      <div className="field">Vergi no<span className="cari-static">{s.taxNo ?? "—"}</span></div>
      <label className="field">Telefon (isteğe bağlı)<input value={phone} maxLength={40} inputMode="tel" onChange={e => setPhone(e.target.value)}/></label>
      <label className="field">E-posta (isteğe bağlı)<input value={email} maxLength={254} type="email" onChange={e => setEmail(e.target.value)}/></label>
      <label className="field">Varsayılan vade günü<input value={days} type="number" min={0} step={1} inputMode="numeric" onChange={e => setDays(e.target.value)}/>
        <small className="field-help">Sonraki faturalara önerilir; kayıtlı faturaların vadesi değişmez.</small></label>
      <label className="field cari-note">Not<textarea value={note} maxLength={1000} rows={2} onChange={e => setNote(e.target.value)}/></label>
    </div>
    {canWrite && <div className="dialog-actions"><button className="btn subtle" type="button" onClick={() => void submit()}>{busy ? "Kaydediliyor…" : "Kartı kaydet"}</button></div>}
    {saved && <p className="price-saved" role="status"><CircleCheck size={15} aria-hidden="true"/> Cari kart kaydedildi.</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </fieldset>;
}

/**
 * Ödeme kaydet: tarih, tutar, para birimi, yöntem (Kart, Nakit, Havale/EFT), isteğe bağlı açıklama ve dekont referansı. Aynı
 * satıcının aynı para birimindeki açık faturalarına tam veya kısmi dağıtılır; kalan kısım avanstır. Aynı form tekrar
 * gönderilirse aynı işlem numarası kullanılır (tek ödeme).
 */
function PaymentForm({account, today, send}: {account: SupplierAccount; today: string; send: (c: PayableCommand) => Promise<PayablesReply>}) {
  const currencies = useMemo(() => [...new Set(["TRY", ...account.invoices.map(i => i.currency)])].sort(), [account.invoices]);
  const [open, setOpen] = useState(false);
  const [paidOn, setPaidOn] = useState(today), [amount, setAmount] = useState(""), [currency, setCurrency] = useState(currencies.includes("TRY") ? "TRY" : currencies[0]);
  const [method, setMethod] = useState<PaymentMethod | "">(""), [note, setNote] = useState(""), [reference, setReference] = useState("");
  const [split, setSplit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState("");
  const requestId = useRef<string | null>(null);
  const openInvoices = account.invoices.filter(i => i.currency === currency && i.state !== "missing" && i.open !== "0");
  const value = parseKurus(amount), parts = Object.entries(split).filter(([, v]) => v.trim()).map(([invoiceId, v]) => ({invoiceId, amount: parseKurus(v)}));
  const allocated = parts.reduce((n, p) => n + BigInt(p.amount ?? "0"), BigInt(0));
  const advance = value === null ? null : BigInt(value) - allocated;
  const reset = (fields: () => void) => { requestId.current = null; fields(); };
  async function submit() {
    setError(""); setDone("");
    if (value === null || value === "0") { setError("Ödeme tutarını 5.000,00 biçiminde girin."); return; }
    if (!method) { setError("Ödeme yöntemini seçin."); return; }
    if (!paidOn || paidOn > today) { setError("Ödeme tarihi bugün veya daha önce olmalı."); return; }
    if (parts.some(p => p.amount === null)) { setError("Dağıtım tutarlarını 5.000,00 biçiminde girin."); return; }
    const allocations = parts.map(p => ({invoiceId: p.invoiceId, amount: p.amount!}));
    const problem = allocationProblem({supplierId: account.supplier.id, currency, amount: value, allocations},
      new Map(account.invoices.map(i => [i.id, i])), new Map(account.invoices.map(i => [i.id, BigInt(i.paid)])));
    if (problem) { setError(problem); return; }
    setBusy(true);
    requestId.current ??= crypto.randomUUID();
    try {
      await send({action: "pay", id: requestId.current, supplierId: account.supplier.id, currency, amount: value, method, paidOn, note: note.trim(),
        reference: reference.trim(), allocations});
      requestId.current = null;
      setDone(money(value, currency) + " ödeme kaydedildi" + (advance && advance > BigInt(0) ? "; " + money(advance.toString(), currency) + " avans olarak görünür." : "."));
      setAmount(""); setSplit({}); setNote(""); setReference(""); setMethod("");
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  if (!open) return <div className="cari-actions"><button className="btn primary" type="button" onClick={() => setOpen(true)}>Ödeme kaydet</button>
    {done && <p className="price-saved" role="status"><CircleCheck size={15} aria-hidden="true"/> {done}</p>}</div>;
  return <fieldset className="cari-payment" disabled={busy}><legend className="purchase-subtitle">Ödeme kaydet</legend>
    <div className="purchase-grid">
      <label className="field">Ödeme tarihi<input type="date" value={paidOn} max={today} onChange={e => reset(() => setPaidOn(e.target.value))}/></label>
      <label className="field">Tutar<input inputMode="decimal" placeholder="5.000,00" value={amount} onChange={e => reset(() => setAmount(e.target.value))}/></label>
      <label className="field">Para birimi<select value={currency} onChange={e => reset(() => { setCurrency(e.target.value); setSplit({}); })}>
        {currencies.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
      <label className="field">Yöntem<select value={method} onChange={e => reset(() => setMethod(e.target.value as PaymentMethod))}>
        <option value="">Seçin</option>{paymentMethods.map(m => <option key={m} value={m}>{methodNames[m]}</option>)}</select></label>
      <label className="field">Açıklama (isteğe bağlı)<input value={note} maxLength={300} onChange={e => reset(() => setNote(e.target.value))}/></label>
      <label className="field">Dekont referansı (isteğe bağlı)<input value={reference} maxLength={120} onChange={e => reset(() => setReference(e.target.value))}/></label>
    </div>
    <h4 className="cari-split-title">Faturalara dağıtım</h4>
    {openInvoices.length === 0 ? <p className="field-help">Bu para biriminde açık fatura yok; ödeme avans olarak kaydedilir.</p>
      : <ul className="cari-split" aria-label="Faturalara dağıtım">{openInvoices.map(i => <li key={i.id}>
        <label className="field">{(i.invoiceNo || "Numarasız fatura") + " · açık " + money(i.open, i.currency)}
          <input inputMode="decimal" placeholder="0,00" value={split[i.id] ?? ""} onChange={e => reset(() => setSplit(s => ({...s, [i.id]: e.target.value})))}/></label>
        <button className="text-btn" type="button" onClick={() => reset(() => {
          const rest = value === null ? null : BigInt(value) - allocated + BigInt(parseKurus(split[i.id] ?? "") ?? "0");
          const take = rest === null || rest > BigInt(i.open!) ? BigInt(i.open!) : rest > BigInt(0) ? rest : BigInt(0);
          setSplit(s => ({...s, [i.id]: minorText(take, i.currency).replace(/[^\d.,]/g, "")}));
        })}>Açığı kapat</button></li>)}</ul>}
    <p className="cari-split-sum" data-split-sum>Dağıtılan {money(allocated.toString(), currency)} · Avans {advance === null ? "—" : advance < BigInt(0)
      ? <b className="negative-amount">dağıtım tutarı aşıyor</b> : money(advance.toString(), currency)}</p>
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={() => setOpen(false)}>Vazgeç</button>
      <button className="btn primary" type="button" onClick={() => void submit()}>{busy ? "Kaydediliyor…" : "Ödemeyi kaydet"}</button></div>
    {done && <p className="price-saved" role="status"><CircleCheck size={15} aria-hidden="true"/> {done}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </fieldset>;
}

function PaymentRow({payment: p, canWrite, send, today}: {payment: SupplierAccount["payments"][number]; canWrite: boolean; today: string;
  send: (c: PayableCommand) => Promise<PayablesReply>}) {
  const [reversing, setReversing] = useState(false), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const requestId = useRef<string | null>(null);
  async function reverse() {
    if (reason.trim().length < 3) { setError("Ters kayıt nedenini yazın."); return; }
    setBusy(true); setError("");
    requestId.current ??= crypto.randomUUID();
    try { await send({action: "reverse", id: requestId.current, payment: p.id, reason: reason.trim()}); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }
  const voided = !!p.reversedBy;
  return <li data-reversed={voided || undefined} data-reversal={p.reverses ? true : undefined}>
    <div><b>{dateText(p.paidOn)} · {methodNames[p.method]}{p.reverses ? " · Ters kayıt" : ""}</b>
      <small>{p.reverses ? "Düzeltilen ödeme · " + p.note : [p.note, p.reference && "Dekont " + p.reference].filter(Boolean).join(" · ") || "Açıklama yok"}</small>
      {!p.reverses && <small>{p.allocations.length ? p.allocations.map(a => (a.invoiceNo || "Fatura") + ": " + money(a.amount, p.currency)).join(" · ") : "Faturaya bağlanmadı"}
        {p.advance !== "0" && " · Avans " + money(p.advance, p.currency)}</small>}
      <small>{p.actor} · {dateTime(p.createdAt, {dateStyle: "short", timeStyle: "short"})}</small></div>
    <div className="num"><b className={p.reverses ? "negative-amount" : undefined}>{p.reverses ? "−" : ""}{money(p.amount, p.currency)}</b>
      {voided && <span className="status-tag warning">Ters kayıtla düzeltildi</span>}
      {canWrite && !p.reverses && !voided && !reversing && <button className="text-btn" type="button" onClick={() => setReversing(true)}>
        <RotateCcw size={14} aria-hidden="true"/> Ters kayıt</button>}</div>
    {reversing && <div className="cari-reverse" role="group" aria-label="Ters kayıt">
      <label className="field">Ters kayıt nedeni<input value={reason} maxLength={300} disabled={busy} onChange={e => { requestId.current = null; setReason(e.target.value); }}/></label>
      <p className="field-help">Ödeme silinmez; {today ? dateText(today) + " tarihli " : ""}ters kayıt eklenir ve dağıtımları bakiyeden çıkar.</p>
      <div className="dialog-actions"><button className="btn subtle" type="button" disabled={busy} onClick={() => setReversing(false)}>Vazgeç</button>
        <button className="btn subtle" type="button" disabled={busy} onClick={() => void reverse()}>{busy ? "Kaydediliyor…" : "Ters kaydı kaydet"}</button></div>
      {error && <p className="inline-error" role="alert">{error}</p>}</div>}
  </li>;
}
