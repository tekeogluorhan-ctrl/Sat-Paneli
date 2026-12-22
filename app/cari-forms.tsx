"use client";
/** Yeni cari ve İade gir formları (#147). Kurallar `payables.ts` içindedir ve sunucuda yeniden uygulanır. */
import { useEffect, useRef, useState } from "react";
import { CircleCheck } from "lucide-react";
import { minorText } from "@/lib/commerce/inventory";
import {
  methodNames, newReturn, paymentMethods, returnInputProblem, returnKinds, returnNames, returnProblem,
  type PaymentMethod, type ReturnInput, type ReturnKind, type SupplierAccount,
} from "@/lib/commerce/payables";
import type { PayableCommand } from "@/lib/commerce/panel-commands";
import type { PayablesReply } from "./panel-client";
import { parseKurus } from "./stock-ledger-ui";

export type SendPayable = (command: PayableCommand) => Promise<PayablesReply>;
const money = (v: string, currency: string) => minorText(BigInt(v), currency);
const dateText = (d: string) => d.split("-").reverse().join(".");
/** Form açılınca ilk alana odaklanır; telefonda form görünür alana gelir. */
export function useFirstField() {
  const ref = useRef<HTMLFieldSetElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("input,select")?.focus(); }, []);
  return ref;
}

export function SupplierForm({send, onClose, onSaved}: {send: SendPayable; onClose: () => void; onSaved: (id: string, name: string) => void}) {
  const ref = useFirstField(), requestId = useRef<string | null>(null);
  const [form, setForm] = useState({name: "", taxNo: "", phone: "", email: "", days: "", note: ""});
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const set = (key: keyof typeof form) => (e: {target: {value: string}}) => { requestId.current = null; setForm(f => ({...f, [key]: e.target.value})); };
  async function submit() {
    setError("");
    const name = form.name.trim(), taxNo = form.taxNo.trim(), days = form.days.trim();
    if (!name) { setError("Ad veya unvan girin."); return; }
    if (taxNo && !/^\d{10,11}$/.test(taxNo)) { setError("Vergi no 10, TCKN 11 rakam olmalı."); return; }
    if (days && !/^\d{1,4}$/.test(days)) { setError("Varsayılan vade günü 0 veya daha büyük tam sayı olmalı."); return; }
    setBusy(true);
    const id = requestId.current ??= crypto.randomUUID();
    try {
      await send({action: "add-supplier", id, name, taxNo: taxNo || null, phone: form.phone.trim() || null, email: form.email.trim() || null,
        note: form.note.trim(), dueDays: days ? Number(days) : null});
      onSaved(id, name);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return <fieldset ref={ref} className="cari-payment cari-new" disabled={busy}><legend className="purchase-subtitle">Yeni cari</legend>
    <div className="purchase-grid">
      <label className="field">Ad / unvan<input value={form.name} maxLength={160} onChange={set("name")}/></label>
      <label className="field">Vergi no (isteğe bağlı)<input value={form.taxNo} maxLength={11} inputMode="numeric" onChange={set("taxNo")}/></label>
      <label className="field">Telefon (isteğe bağlı)<input value={form.phone} maxLength={40} inputMode="tel" onChange={set("phone")}/></label>
      <label className="field">E-posta (isteğe bağlı)<input value={form.email} maxLength={254} type="email" onChange={set("email")}/></label>
      <label className="field">Varsayılan vade günü<input value={form.days} type="number" min={0} step={1} inputMode="numeric" onChange={set("days")}/></label>
      <label className="field">Not (isteğe bağlı)<input value={form.note} maxLength={1000} onChange={set("note")}/></label>
    </div>
    <p className="field-help">{"Bu cari Satın alma'da satıcı olarak seçilebilir."}</p>
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={onClose}>Vazgeç</button>
      <button className="btn primary" type="button" onClick={() => void submit()}>{busy ? "Kaydediliyor…" : "Cariyi kaydet"}</button></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
  </fieldset>;
}

const kindHelp: Record<ReturnKind, string> = {
  goods: "Borcunuzdan düşer. Tedarikçi parayı gönderdiyse ayrıca Para iadesi girin. Stok adedi değişmez.",
  refund: "Tedarikçinin size gönderdiği para. Borçtan yeniden düşmez; mal iadesi veya avanstan doğan alacağınızı kapatır.",
};
export function ReturnForm({account, today, send, onClose}: {account: SupplierAccount; today: string; send: SendPayable; onClose: () => void}) {
  const ref = useFirstField(), requestId = useRef<string | null>(null);
  const currencies = [...new Set(["TRY", ...account.totals.map(t => t.currency)])].sort();
  const [kind, setKind] = useState<ReturnKind>("goods"), [returnedOn, setReturnedOn] = useState(today), [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("TRY"), [method, setMethod] = useState<PaymentMethod | "">(""), [link, setLink] = useState("");
  const [note, setNote] = useState(""), [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState("");
  const reset = (fields: () => void) => { requestId.current = null; setDone(""); fields(); };
  const invoices = account.invoices.filter(i => i.currency === currency && i.state !== "missing" && (kind === "goods" || i.paid !== "0"));
  const payments = kind === "refund" ? account.payments.filter(p => p.currency === currency && !p.reverses && !p.reversedBy && p.advance !== "0") : [];
  async function submit() {
    setError(""); setDone("");
    const value = parseKurus(amount);
    if (value === null || value === "0") { setError("İade tutarını 1.000,00 biçiminde girin."); return; }
    const [type, target] = link.split(":");
    const input: ReturnInput = {id: requestId.current ?? crypto.randomUUID(), supplierId: account.supplier.id, kind, currency, amount: value,
      method: kind === "refund" ? method || null : null, returnedOn, note: note.trim(), reference: reference.trim(),
      invoiceId: type === "invoice" ? target : null, paymentId: type === "payment" ? target : null};
    const problem = returnInputProblem(input, account.invoices, account.payments, today) ?? returnProblem(account.invoices, account.payments,
      account.payments.flatMap(p => p.allocations.map(a => ({paymentId: p.id, invoiceId: a.invoiceId, amount: a.amount}))), [...account.returns, newReturn(input, 0, "")]);
    if (problem) { setError(problem); return; }
    requestId.current = input.id;
    setBusy(true);
    try {
      await send({action: "return", ...input});
      requestId.current = null;
      setDone(money(value, currency) + " " + returnNames[kind].toLocaleLowerCase("tr") + " kaydedildi.");
      setAmount(""); setLink(""); setNote(""); setReference(""); setMethod("");
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <fieldset ref={ref} className="cari-payment cari-return" disabled={busy}><legend className="purchase-subtitle">İade gir</legend>
    <div className="purchase-grid">
      <label className="field">İade türü<select value={kind} onChange={e => reset(() => { setKind(e.target.value as ReturnKind); setLink(""); })}>
        {returnKinds.map(k => <option key={k} value={k}>{returnNames[k]}</option>)}</select></label>
      <label className="field">İade tarihi<input type="date" value={returnedOn} max={today} onChange={e => reset(() => setReturnedOn(e.target.value))}/></label>
      <label className="field">Tutar<input inputMode="decimal" placeholder="1.000,00" value={amount} onChange={e => reset(() => setAmount(e.target.value))}/></label>
      <label className="field">Para birimi<select value={currency} onChange={e => reset(() => { setCurrency(e.target.value); setLink(""); })}>
        {currencies.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
      {kind === "refund" && <label className="field">Yöntem<select value={method} onChange={e => reset(() => setMethod(e.target.value as PaymentMethod))}>
        <option value="">Seçin</option>{paymentMethods.map(m => <option key={m} value={m}>{methodNames[m]}</option>)}</select></label>}
      <label className="field">İlgili kayıt (isteğe bağlı)<select value={link} onChange={e => reset(() => setLink(e.target.value))}>
        <option value="">Bağlama</option>
        {invoices.map(i => <option key={i.id} value={"invoice:" + i.id}>{"Fatura " + (i.invoiceNo || "numarasız") + " · açık " + money(i.open!, currency)}</option>)}
        {payments.map(p => <option key={p.id} value={"payment:" + p.id}>{"Ödeme " + dateText(p.paidOn) + " · avans " + money(p.advance, currency)}</option>)}</select></label>
      <label className="field">Açıklama (isteğe bağlı)<input value={note} maxLength={300} onChange={e => reset(() => setNote(e.target.value))}/></label>
      <label className="field">Belge no (isteğe bağlı)<input value={reference} maxLength={120} onChange={e => reset(() => setReference(e.target.value))}/></label>
    </div>
    <p className="field-help">{kindHelp[kind]}</p>
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={onClose}>Vazgeç</button>
      <button className="btn primary" type="button" onClick={() => void submit()}>{busy ? "Kaydediliyor…" : "İadeyi kaydet"}</button></div>
    {done && <p className="price-saved" role="status"><CircleCheck size={15} aria-hidden="true"/> {done}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </fieldset>;
}
