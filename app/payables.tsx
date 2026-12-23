"use client";
/**
 * Cari İşlemler (#137). Satın alma'daki satıcılar cari listede görünür; satıcı seçilince "Cari kart ve ödemeler" alt sekmesinde
 * kart (iletişim, not, varsayılan vade günü), para birimi başına açık borç / vadesi geçen / avans, faturalar, ödeme ve iade
 * geçmişi; "Alış ve ödeme geçmişi" sekmesinde fatura başına ürünler ve ödemeler (#138); "Ekstre" sekmesinde borç/alacak dökümü (#147) bulunur. Yeni cari, Ödeme gir ve İade gir sayfa başındadır. Borç işlenmiş faturanın ödenecek toplamından (KDV dahil) gelir; stok adedi ve maliyeti değişmez.
 * Hesap sunucuda tekrar uygulanır; burada aynı saf kurallarla (`payables.ts`) yalnız önizleme yapılır. Ağ adresi bilmez.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Info, Plus, RotateCcw, Wallet } from "lucide-react";
import { minorText } from "@/lib/commerce/inventory";
import { dateTime } from "@/lib/commerce/model";
import {
  allocationProblem, dueText, invoiceStateNames, methodNames, paymentMethods, returnNames,
  type PaymentMethod, type SupplierAccount,
} from "@/lib/commerce/payables";
import { parseKurus, useStockLinks } from "./stock-ledger-ui";
import { usePanelClient, type PayablesReply } from "./panel-client";
import { ReturnForm, SupplierForm, useFirstField, type SendPayable } from "./cari-forms";
import { CariHistory } from "./cari-history";
import { CariStatement } from "./cari-statement";

const money = (v: string | null, currency: string) => v === null ? "—" : minorText(BigInt(v), currency);
const dateText = (d: string | null) => d ? d.split("-").reverse().join(".") : "—";
const stateTone = {missing: "warning", unpaid: "danger", partial: "warning", closed: "success"} as const;

/** Açık form: yeni cari, ödeme veya iade. */
type Mode = "supplier" | "pay" | "return" | null;

export default function Payables({canWrite, canOpenInvoice}: {canWrite: boolean; canOpenInvoice: boolean}) {
  const client = usePanelClient().payables;
  const [reply, setReply] = useState<PayablesReply | null>(null), [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null), [mode, setMode] = useState<Mode>(null), [added, setAdded] = useState("");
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
  const send: SendPayable = async command => {
    const r = await client.save(command);
    if (!r.ok) throw new Error(r.body.error || "Kayıt yapılamadı.");
    setReply(r.body);
    return r.body;
  };
  const start = (next: Mode) => { setAdded(""); setMode(next); };
  return <div className="cari-page">
    {!client.persistent && <p className="notice purchase-note" role="note"><Info size={16} aria-hidden="true"/> Örnek çalışma alanı: {"cari kayıtlar yalnız bu sekmede tutulur. Satıcılar ve faturalar Satın alma'dan gelir."}</p>}
    {error && <p className="notice warning" role="alert"><CircleAlert size={16} aria-hidden="true"/>{error}</p>}
    <section className="panel record-panel cari-panel" aria-labelledby="cari-list-title">
      <div className="section-heading"><span className="section-icon"><Wallet size={19}/></span><h2 id="cari-list-title">Cari hesaplar</h2></div>
      {canWrite && <div className="cari-actions" role="group" aria-label="Cari işlemleri">
        <button className="btn primary" type="button" aria-pressed={mode === "supplier"} onClick={() => start("supplier")}><Plus size={16} aria-hidden="true"/> Yeni cari</button>
        <button className="btn subtle" type="button" aria-pressed={mode === "pay"} disabled={!accounts.length} onClick={() => start("pay")}>Ödeme gir</button>
        <button className="btn subtle" type="button" aria-pressed={mode === "return"} disabled={!accounts.length} onClick={() => start("return")}>İade gir</button></div>}
      {canWrite && mode === "supplier" && <SupplierForm send={send} onClose={() => setMode(null)} onSaved={(id, name) => { setMode(null); setSelected(id); setAdded(name); }}/>}
      {added && <p className="price-saved" role="status"><CircleCheck size={15} aria-hidden="true"/> {added} carisi eklendi.</p>}
      {canWrite && !current && (mode === "pay" || mode === "return") && <label className="field cari-pick">{mode === "pay" ? "Ödeme yapılan cari" : "İade yapılan cari"}
        <select value="" autoFocus onChange={e => setSelected(e.target.value)}><option value="">Seçin</option>
          {accounts.map(a => <option key={a.supplier.id} value={a.supplier.id}>{a.supplier.name}</option>)}</select></label>}
      {accounts.length === 0 ? <p className="empty">{"Henüz cari yok. Yeni cari ile veya Satın alma'da satıcı ekleyerek başlayın."}</p>
        : <ul className="cari-list" aria-label="Satıcılar">{accounts.map(a => <li key={a.supplier.id}>
          <button type="button" className="cari-row" aria-pressed={a.supplier.id === selected} onClick={() => setSelected(a.supplier.id)}>
            <span className="cari-name"><b>{a.supplier.name}</b>{a.supplier.taxNo && <small>VKN/TCKN {a.supplier.taxNo}</small>}</span>
            <span className="cari-sums">{a.totals.length === 0 ? <small>Hareket yok</small> : a.totals.map(t => <small key={t.currency}>
              Açık {money(t.open, t.currency)}{t.overdue !== "0" && <b className="negative-amount"> · vadesi geçen {money(t.overdue, t.currency)}</b>}
              {t.advance !== "0" && <> · avans ve iade alacağı {money(t.advance, t.currency)}</>}{t.missing > 0 && <> · {t.missing} faturada toplam eksik</>}</small>)}</span>
          </button></li>)}</ul>}
    </section>
    {current && <Account key={current.supplier.id} account={current} today={reply.today ?? ""} canWrite={canWrite} canOpenInvoice={canOpenInvoice} send={send}
      mode={canWrite ? mode : null} onClose={() => setMode(null)}/>}
  </div>;
}

function Account({account, today, canWrite, canOpenInvoice, send, mode, onClose}: {account: SupplierAccount; today: string; canWrite: boolean; canOpenInvoice: boolean; send: SendPayable;
  mode: Mode; onClose: () => void}) {
  const {supplier} = account, [tab, setTab] = useState<"card" | "history" | "statement">("card");
  const links = useStockLinks();
  return <section className="panel record-panel cari-panel cari-account" aria-labelledby="cari-account-title">
    <div className="section-heading"><h2 id="cari-account-title">{supplier.name}</h2></div>
    {mode === "pay" && <PaymentForm account={account} today={today} send={send} onClose={onClose}/>}
    {mode === "return" && <ReturnForm account={account} today={today} send={send} onClose={onClose}/>}
    <div className="segmented cari-tabs" role="tablist" aria-label="Cari görünümleri">
      {([["card", "Cari kart ve ödemeler"], ["history", "Alış ve ödeme geçmişi"], ["statement", "Ekstre"]] as const).map(([id, name]) =>
        <button key={id} role="tab" type="button" aria-selected={tab === id} data-on={tab === id} onClick={() => setTab(id)}>{name}</button>)}</div>
    {tab === "statement" ? <CariStatement account={account} canOpenInvoice={canOpenInvoice}/> : tab === "history" ? <CariHistory account={account} canOpenInvoice={canOpenInvoice}/> : <div className="cari-body" role="tabpanel" aria-label="Cari kart ve ödemeler">
      <CardForm account={account} canWrite={canWrite} send={send}/>
      <div className="cari-totals" aria-label="Para birimi toplamları">{account.totals.length === 0 ? <p className="empty">Bu satıcıya ait işlenmiş fatura veya ödeme yok.</p>
        : account.totals.map(t => <dl key={t.currency} className="cari-total" data-currency={t.currency}>
          <div><dt>Açık borç ({t.currency})</dt><dd data-open>{money(t.open, t.currency)}</dd></div>
          <div><dt>Vadesi geçen</dt><dd data-overdue className={t.overdue !== "0" ? "negative-amount" : undefined}>{money(t.overdue, t.currency)}</dd></div>
          <div><dt>Avans ve iade alacağı</dt><dd data-advance>{money(t.advance, t.currency)}</dd></div>
          {t.missing > 0 && <div><dt>Toplamı eksik</dt><dd>{t.missing} fatura</dd></div>}
        </dl>)}</div>
      <h3 className="purchase-subtitle">Faturalar</h3>
      {account.invoices.length === 0 ? <p className="empty">İşlenmiş fatura yok.</p>
        : <ul className="cari-invoices" aria-label="Faturalar">{account.invoices.map(i => <li key={i.id} data-state={i.state}>
          <div><b>{i.invoiceNo || "Numarasız fatura"}</b><small>Fatura {dateText(i.invoiceDate)} · Vade {dueText(i)}</small>
            {links?.openInvoice && <button className="text-btn" type="button" onClick={() => links.openInvoice!(i.id)}>Faturayı aç</button>}</div>
          <div className="num"><span className={"status-tag " + stateTone[i.state]}>{invoiceStateNames[i.state]}</span>
            {i.state === "missing" ? <small>{"Ödenecek toplamı Satın alma'da girin."}</small> : <>
              <small>Toplam {money(i.payable, i.currency)} · Ödenen {money(i.paid, i.currency)}{i.returned !== "0" && <> · Mal iadesi {money(i.returned, i.currency)}</>}
                {i.refunded !== "0" && <> · Para iadesi {money(i.refunded, i.currency)}</>}</small>
              <b data-invoice-open>Açık {money(i.open, i.currency)}</b>
              {i.overdue !== "0" && <small className="negative-amount">Vadesi geçti</small>}</>}</div>
        </li>)}</ul>}
      <h3 className="purchase-subtitle">Ödeme geçmişi</h3>
      {account.payments.length === 0 ? <p className="empty">Ödeme kaydı yok.</p>
        : <ul className="cari-payments" aria-label="Ödeme geçmişi">{account.payments.map(p => <PaymentRow key={p.id} payment={p} canWrite={canWrite} send={send} today={today}/>)}</ul>}
      <h3 className="purchase-subtitle">İade geçmişi</h3>
      {account.returns.length === 0 ? <p className="empty">İade kaydı yok.</p>
        : <ul className="cari-payments cari-returns" aria-label="İade geçmişi">{account.returns.map(r => <ReturnRow key={r.id} entry={r} canWrite={canWrite} send={send} today={today}/>)}</ul>}
    </div>}
  </section>;
}

function CardForm({account, canWrite, send}: {account: SupplierAccount; canWrite: boolean; send: SendPayable}) {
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
 * Ödeme gir: tarih, tutar, para birimi, yöntem (Kart, Nakit, Havale/EFT), isteğe bağlı açıklama ve dekont referansı. Aynı
 * satıcının aynı para birimindeki açık faturalarına tam veya kısmi dağıtılır; kalan kısım avanstır. Aynı form tekrar
 * gönderilirse aynı işlem numarası kullanılır (tek ödeme).
 */
function PaymentForm({account, today, send, onClose}: {account: SupplierAccount; today: string; send: SendPayable; onClose: () => void}) {
  const ref = useFirstField();
  const currencies = useMemo(() => [...new Set(["TRY", ...account.invoices.map(i => i.currency)])].sort(), [account.invoices]);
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
      new Map(account.invoices.map(i => [i.id, i])), new Map(account.invoices.map(i => [i.id, BigInt(i.paid) + BigInt(i.returned) - BigInt(i.refunded)])));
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
  return <fieldset ref={ref} className="cari-payment" disabled={busy}><legend className="purchase-subtitle">Ödeme gir</legend>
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
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={onClose}>Vazgeç</button>
      <button className="btn primary" type="button" onClick={() => void submit()}>{busy ? "Kaydediliyor…" : "Ödemeyi kaydet"}</button></div>
    {done && <p className="price-saved" role="status"><CircleCheck size={15} aria-hidden="true"/> {done}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </fieldset>;
}

/** Ödeme ve iade satırı: kayıt silinmez, hata tek ters kayıtla düzeltilir. */
function EntryRow({date, title, lines, actor, createdAt, amount, currency, reversal, voided, reversible, noun, reverse, today}: {date: string; title: string; lines: string[];
  actor: string; createdAt: number; amount: string; currency: string; reversal: boolean; voided: boolean; reversible: boolean; noun: string; today: string;
  reverse: (id: string, reason: string) => Promise<unknown>}) {
  const [reversing, setReversing] = useState(false), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const requestId = useRef<string | null>(null);
  async function submit() {
    if (reason.trim().length < 3) { setError("Ters kayıt nedenini yazın."); return; }
    setBusy(true); setError("");
    requestId.current ??= crypto.randomUUID();
    try { await reverse(requestId.current, reason.trim()); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return <li data-reversed={voided || undefined} data-reversal={reversal || undefined}>
    <div><b>{dateText(date)} · {title}{reversal ? " · Ters kayıt" : ""}</b>
      {lines.map((l, i) => <small key={i}>{l}</small>)}
      <small>{actor} · {dateTime(createdAt, {dateStyle: "short", timeStyle: "short"})}</small></div>
    <div className="num"><b className={reversal ? "negative-amount" : undefined}>{reversal ? "−" : ""}{money(amount, currency)}</b>
      {voided && <span className="status-tag warning">Ters kayıtla düzeltildi</span>}
      {reversible && !reversal && !voided && !reversing && <button className="text-btn" type="button" onClick={() => setReversing(true)}>
        <RotateCcw size={14} aria-hidden="true"/> Ters kayıt</button>}</div>
    {reversing && !voided && <div className="cari-reverse" role="group" aria-label="Ters kayıt">
      <label className="field">Ters kayıt nedeni<input value={reason} maxLength={300} disabled={busy} onChange={e => { requestId.current = null; setReason(e.target.value); }}/></label>
      <p className="field-help">{noun} silinmez; {today ? dateText(today) + " tarihli " : ""}ters kayıt eklenir ve bakiyeden çıkar.</p>
      <div className="dialog-actions"><button className="btn subtle" type="button" disabled={busy} onClick={() => setReversing(false)}>Vazgeç</button>
        <button className="btn subtle" type="button" disabled={busy} onClick={() => void submit()}>{busy ? "Kaydediliyor…" : "Ters kaydı kaydet"}</button></div>
      {error && <p className="inline-error" role="alert">{error}</p>}</div>}
  </li>;
}

function PaymentRow({payment: p, canWrite, send, today}: {payment: SupplierAccount["payments"][number]; canWrite: boolean; today: string; send: SendPayable}) {
  const lines = [p.reverses ? "Düzeltilen ödeme · " + p.note : [p.note, p.reference && "Dekont " + p.reference].filter(Boolean).join(" · ") || "Açıklama yok",
    ...(p.reverses ? [] : [(p.allocations.length ? p.allocations.map(a => (a.invoiceNo || "Fatura") + ": " + money(a.amount, p.currency)).join(" · ") : "Faturaya bağlanmadı")
      + (p.advance !== "0" ? " · Avans " + money(p.advance, p.currency) : "")])];
  return <EntryRow date={p.paidOn} title={methodNames[p.method]} lines={lines} actor={p.actor} createdAt={p.createdAt} amount={p.amount} currency={p.currency} noun="Ödeme"
    reversal={!!p.reverses} voided={!!p.reversedBy} reversible={canWrite} today={today} reverse={(id, reason) => send({action: "reverse", id, payment: p.id, reason})}/>;
}

function ReturnRow({entry: r, canWrite, send, today}: {entry: SupplierAccount["returns"][number]; canWrite: boolean; today: string; send: SendPayable}) {
  const lines = [r.reverses ? "Düzeltilen iade · " + r.note : [r.note, r.reference && "Belge " + r.reference].filter(Boolean).join(" · ") || "Açıklama yok",
    r.invoiceId ? "Fatura " + (r.invoiceNo || "numarasız") : r.paymentOn ? dateText(r.paymentOn) + " tarihli ödeme" : "Kayda bağlanmadı"];
  return <EntryRow date={r.returnedOn} title={returnNames[r.kind] + (r.method ? " · " + methodNames[r.method] : "")} lines={lines} actor={r.actor} createdAt={r.createdAt}
    amount={r.amount} currency={r.currency} noun="İade" reversal={!!r.reverses} voided={!!r.reversedBy} reversible={canWrite} today={today}
    reverse={(id, reason) => send({action: "reverse-return", id, entry: r.id, reason})}/>;
}
