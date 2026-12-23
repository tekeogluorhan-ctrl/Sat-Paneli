"use client";

import { useState } from "react";
import { minorText } from "@/lib/commerce/inventory";
import { balanceSide, methodNames, supplierStatements, type SupplierAccount } from "@/lib/commerce/payables";
import { useStockLinks } from "./stock-ledger-ui";

const money = (v: string | null, currency: string) => v === null ? "—" : minorText(BigInt(v), currency);
const dateText = (d: string) => d ? d.split("-").reverse().join(".") : "—";
const columns = ["Belge tarihi", "Belge / Referans", "İşlem", "Açıklama", "Borç", "Alacak", "Bakiye"];

function Balance({value, currency}: {value: string; currency: string}) {
  const side = balanceSide(value);
  return <span className="cari-balance" data-side={side}><b>{money(value.replace("-", ""), currency)}</b> <small>{side}</small></span>;
}

export function CariStatement({account, canOpenInvoice}: {account: SupplierAccount; canOpenInvoice: boolean}) {
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const links = useStockLinks();
  const openInvoice = canOpenInvoice ? links?.openInvoice : undefined;
  const reversed = !!from && !!to && from > to;
  const statements = reversed ? [] : supplierStatements(account, {from: from || null, to: to || null});
  const period = from && to ? `${dateText(from)} – ${dateText(to)}` : from ? `${dateText(from)} ve sonrası` : to ? `${dateText(to)} ve öncesi` : "Tüm tarihler";
  return <div className="cari-body" role="tabpanel" aria-label="Ekstre">
    <div className="cari-range">
      <label className="field">Başlangıç<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label className="field">Bitiş<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
      {(from || to) && <button className="text-btn" type="button" onClick={() => { setFrom(""); setTo(""); }}>Tüm tarihler</button>}
    </div>
    {reversed ? <p className="inline-error" role="alert">Başlangıç tarihi bitişten sonra olamaz.</p>
      : statements.length === 0 ? <p className="empty">Bu caride hareket yok.</p>
      : statements.map(s => <section key={s.currency} className="cari-statement" data-currency={s.currency} aria-label={s.currency + " ekstresi"}>
        <dl className="cari-statement-meta">
          <div><dt>Cari adı</dt><dd>{account.supplier.name}</dd></div>
          <div><dt>Ekstre dönemi</dt><dd>{period}</dd></div>
          <div><dt>Para birimi</dt><dd>{s.currency}</dd></div>
        </dl>
        <div className="table-wrap"><table><thead><tr>{columns.map((column, index) => <th key={column} scope="col" className={index >= 4 ? "num" : undefined}>{column}</th>)}</tr></thead>
        <tbody>
          <tr data-opening><td data-label="Belge tarihi">{dateText(from)}</td><td data-label="Belge / Referans">—</td><td data-label="İşlem">Devir bakiyesi</td><td data-label="Açıklama">—</td>
            <td className="num" data-label="Borç">—</td><td className="num" data-label="Alacak">—</td>
            <td className="num" data-label="Bakiye"><Balance value={s.opening} currency={s.currency}/></td></tr>
          {s.rows.map(r => {
            const method = r.method && methodNames[r.method];
            const description = [method, r.description].filter(Boolean).join(" · ");
            const label = r.kind === "invoice" ? "Satın alma faturası" : r.kind === "payment" && !r.reversal ? "Giden ödeme" : r.label;
            const invoiceId = r.invoiceId;
            return <tr key={r.kind + r.id} data-kind={r.kind}>
              <td data-label="Belge tarihi">{dateText(r.date)}</td>
              <td data-label="Belge / Referans">{invoiceId && openInvoice ? <button className="text-btn cari-statement-reference" type="button"
                aria-label={r.reference + " faturasını aç"} onClick={() => openInvoice(invoiceId)}>{r.reference}</button> : r.reference || "—"}</td>
              <td data-label="İşlem">{label}</td>
              <td data-label="Açıklama" className="cari-statement-description">{r.description ? <>
                <span className="cari-statement-description-text">{description}</span>
                <details><summary>{method || "Açıklamayı göster"}</summary><div>{r.description}</div></details>
              </> : <span>{description || "—"}</span>}</td>
              <td className="num" data-label="Borç">{money(r.debit, s.currency)}</td><td className="num" data-label="Alacak">{money(r.credit, s.currency)}</td>
              <td className="num" data-label="Bakiye"><Balance value={r.balance} currency={s.currency}/></td></tr>;
          })}
          {s.rows.length === 0 && <tr><td colSpan={7}>Bu tarih aralığında hareket yok.</td></tr>}
        </tbody>
        <tfoot><tr><th colSpan={4} scope="row">Dönem toplamı</th><td className="num" data-label="Borç">{money(s.debit, s.currency)}</td>
          <td className="num" data-label="Alacak">{money(s.credit, s.currency)}</td><td className="num" data-label="Bakiye"><Balance value={s.closing} currency={s.currency}/></td></tr></tfoot>
        </table></div>
      </section>)}
  </div>;
}
