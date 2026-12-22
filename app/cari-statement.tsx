"use client";
/**
 * Cari ekstre (#147): Tarih, İşlem, Belge/Açıklama, Ödeme yöntemi, Borç, Alacak ve kümülatif Bakiye. Hesap `supplierStatements`
 * içindedir; para birimleri ayrı tablodur. Başlangıç tarihi seçilince önceki hareketler "Önceki bakiye" olarak devreder.
 */
import { useState } from "react";
import { minorText } from "@/lib/commerce/inventory";
import { balanceSide, methodNames, supplierStatements, type SupplierAccount } from "@/lib/commerce/payables";

const money = (v: string | null, currency: string) => v === null ? "—" : minorText(BigInt(v), currency);
const dateText = (d: string) => d ? d.split("-").reverse().join(".") : "—";
function Balance({value, currency}: {value: string; currency: string}) {
  const side = balanceSide(value);
  return <span className="cari-balance" data-side={side}><b>{money(value.replace("-", ""), currency)}</b> <small>{side}</small></span>;
}

export function CariStatement({account}: {account: SupplierAccount}) {
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const reversed = !!from && !!to && from > to;
  const statements = reversed ? [] : supplierStatements(account, {from: from || null, to: to || null});
  return <div className="cari-body" role="tabpanel" aria-label="Ekstre">
    <div className="cari-range">
      <label className="field">Başlangıç<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label className="field">Bitiş<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
      {(from || to) && <button className="text-btn" type="button" onClick={() => { setFrom(""); setTo(""); }}>Tüm tarihler</button>}
    </div>
    <p className="field-help">Alacak: tedarikçiye borcunuz. Borç: tedarikçideki alacağınız.</p>
    {reversed ? <p className="inline-error" role="alert">Başlangıç tarihi bitişten sonra olamaz.</p>
      : statements.length === 0 ? <p className="empty">Bu caride hareket yok.</p>
      : statements.map(s => <section key={s.currency} className="cari-statement" data-currency={s.currency} aria-label={s.currency + " ekstresi"}>
        <h3 className="purchase-subtitle">{s.currency}</h3>
        <div className="table-wrap"><table><thead><tr><th>Tarih</th><th>İşlem</th><th>Belge/Açıklama</th><th>Ödeme yöntemi</th>
          <th className="num">Borç</th><th className="num">Alacak</th><th className="num">Bakiye</th></tr></thead>
        <tbody>
          {from && <tr data-opening><td data-label="Tarih">{dateText(from)}</td><td data-label="İşlem">Önceki bakiye</td><td data-label="Belge/Açıklama">—</td>
            <td data-label="Ödeme yöntemi">—</td><td className="num" data-label="Borç">—</td><td className="num" data-label="Alacak">—</td>
            <td className="num" data-label="Bakiye"><Balance value={s.opening} currency={s.currency}/></td></tr>}
          {s.rows.map(r => <tr key={r.kind + r.id} data-kind={r.kind}><td data-label="Tarih">{dateText(r.date)}</td><td data-label="İşlem">{r.label}</td>
            <td data-label="Belge/Açıklama"><span>{r.document || "—"}</span></td><td data-label="Ödeme yöntemi">{r.method ? methodNames[r.method] : "—"}</td>
            <td className="num" data-label="Borç">{money(r.debit, s.currency)}</td><td className="num" data-label="Alacak">{money(r.credit, s.currency)}</td>
            <td className="num" data-label="Bakiye"><Balance value={r.balance} currency={s.currency}/></td></tr>)}
          {s.rows.length === 0 && <tr><td colSpan={7}>Bu tarih aralığında hareket yok.</td></tr>}
        </tbody>
        <tfoot><tr><th colSpan={4} scope="row">Toplam</th><td className="num" data-label="Borç">{money(s.debit, s.currency)}</td>
          <td className="num" data-label="Alacak">{money(s.credit, s.currency)}</td><td className="num" data-label="Bakiye"><Balance value={s.closing} currency={s.currency}/></td></tr></tfoot>
        </table></div>
      </section>)}
  </div>;
}
