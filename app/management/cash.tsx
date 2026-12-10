"use client";
// Yönetim Raporu → Nakit (#58). Önümüzdeki 8 haftada pazaryerlerinden gelecek tahmini ödemeler (net satış − komisyon −
// satıcı kargosu, sipariş günü + mağaza vadesi), #54 işletme giderleri ve hafta sonu kümülatif net nakit. Satırlar kalıcı
// sipariş geçmişinin salt okunur okumasıdır (`useHistory`); yalnız mağaza vadesi kaydedilir. Hesap `cashForecast`.
// #88: önce haftalık tahmin; eksik vade tek satır uyarı + "Vade gir"; vade tablosu tahminin altında açılırda; boş haftalar gruplu.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CircleAlert, Info, Pencil, Wallet } from "lucide-react";
import { ChannelName, Dialog, Select } from "../panel-ui";
import { usePanelClient } from "../panel-client";
import { useHistory } from "./history-data";
import { scopeCurrencies } from "./views";
import type { ReportScope } from "./views";
import { Completeness, HowCalculated } from "./insight-ui";
import type { SalesLinesInitial } from "./sales-lines";
import type { DirectPanel } from "@/lib/commerce/direct-sale";
import { expenseCategoryNames, type BusinessExpense } from "@/lib/commerce/expenses";
import { cashForecast, cashLookback, groupCashWeeks, keyReach, type CashStore } from "@/lib/commerce/insights";
import { countText, dateTime, day, names, type Channel, type Connected } from "@/lib/commerce/model";
import { istanbulDate } from "@/lib/commerce/management";
import { maxPayoutDays, type PayoutTerm } from "@/lib/commerce/payout";
import { money } from "@/lib/commerce/profit";

type Load<T> = {status: "loading"} | {status: "error"; message: string} | {status: "ready"; list: T[]};
type Shop = {channel: Channel; account: string};
const short = (t: number) => dateTime(t, {day: "numeric", month: "short"});

export default function Cash({connections, direct, now, demo, scope, onScope, onLines, lineKeys, fixableKeys}: {
  connections: Connected[]; direct: Pick<DirectPanel, "orders" | "products">; now: number; demo: boolean;
  /** Ortak para birimi (#69); Nakit her zaman önümüzdeki 8 haftadır, dönemi kullanmaz. */
  scope: ReportScope; onScope: (patch: Partial<ReportScope>) => void;
  /** Veri tamlığı rozetinden Satış satırları (#74). */
  onLines?: (initial: SalesLinesInitial) => void;
  /** Satış satırları tablosundaki satır anahtarları (#74 inceleme): "Tamamla"nın ulaşabildiği satırlar. */
  lineKeys?: ReadonlySet<string>;
  /** Satış satırlarında eksik gider süzgecine giren satır anahtarları: "Tamamla"nın gerçekten düzeltebileceği satırlar. */
  fixableKeys?: ReadonlySet<string>;
}) {
  const client = usePanelClient();
  const [terms, setTerms] = useState<Load<PayoutTerm>>({status: "loading"});
  const [expenses, setExpenses] = useState<Load<BusinessExpense>>({status: "loading"});
  const [attempt, setAttempt] = useState(0);
  const chosen = scope.currency;
  const setCurrency = (currency: string) => onScope({currency});
  const [editing, setEditing] = useState<Shop | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (demo) return;
    let live = true;
    const fail = (fallback: string) => (e: unknown) => ({status: "error" as const, message: e instanceof Error ? e.message : fallback});
    client.payoutTerms().then(({ok, body}) => {
      if (!ok || !Array.isArray(body.terms)) throw new Error(body.error || "Ödeme vadeleri yüklenemedi.");
      if (live) setTerms({status: "ready", list: body.terms});
    }).catch((e: unknown) => { if (live) setTerms(fail("Ödeme vadeleri yüklenemedi.")(e)); });
    client.expenses().then(({ok, body}) => {
      if (!ok || !Array.isArray(body.expenses)) throw new Error(body.error || "İşletme giderleri yüklenemedi.");
      if (live) setExpenses({status: "ready", list: body.expenses});
    }).catch((e: unknown) => { if (live) setExpenses(fail("İşletme giderleri yüklenemedi.")(e)); });
    return () => { live = false; };
  }, [client, demo, attempt]);
  const range = terms.status === "ready" ? cashLookback(terms.list, now) : null;
  const history = useHistory(client, demo ? null : range, connections, direct);

  if (demo) return <section className="panel insight" aria-labelledby="nakit-title">
    <h2 id="nakit-title"><Wallet size={19} aria-hidden="true"/> Nakit akışı takvimi</h2>
    <p className="notice info"><Info size={17} aria-hidden="true"/>Nakit akışı takvimi mağaza bağlandıktan ve ödeme vadeleri girildikten sonra çalışır.</p>
  </section>;

  const termList = terms.status === "ready" ? terms.list : [];
  const expenseList = expenses.status === "ready" ? expenses.list : [];
  const rows = history.status === "ready" ? history.report.rows : null;
  const stores: Shop[] = connections.map(c => ({channel: c.channel, account: c.label}));
  const {codes, currency, empty: noCurrency} = scopeCurrencies([...(rows ?? []).filter(r => r.shipment.channel !== "manual").map(r => r.shipment.currency), ...expenseList.map(e => e.currency)], chosen);
  const ready = rows && terms.status === "ready" && expenses.status === "ready";
  const result = ready ? cashForecast({rows, terms: termList, expenses: expenseList, stores, currency, now, windows: history.status === "ready" ? history.windows : null}) : null;
  // Rozet ve "Tamamla" aynı küme (#74 inceleme 7580735314): tahminin hesaplayamadığı satırlar.
  const cashReach = result && lineKeys && fixableKeys ? keyReach(result.unknown.keys, lineKeys, fixableKeys) : null;
  const signed = (n: number) => (n < 0 ? "−" : "") + money(Math.abs(n), currency);
  const minus = (n: number) => n ? "−" + money(n, currency) : "—";
  const missing = result ? result.stores.filter(s => s.days === null) : [];
  const low = result ? result.weeks.reduce((a, w) => w.cumulative < a.cumulative ? w : a, result.weeks[0]) : null;

  async function mutate(body: unknown) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setProblem("");
    try {
      const {ok, body: data} = await client.payoutTerms(body);
      if (!ok || !Array.isArray(data.terms)) throw new Error(data.error || "Vade kaydedilemedi.");
      setTerms({status: "ready", list: data.terms});
      return true;
    } catch (e) { setProblem(e instanceof Error ? e.message : "Vade kaydedilemedi."); return false; }
    finally { lock.current = false; setBusy(false); }
  }
  const termOf = (s: Shop) => termList.find(t => t.channel === s.channel && t.account === s.account) ?? null;
  const storeCells = (s: CashStore) => <>
    <td data-label="Ödeme vadesi">{s.days === null ? <span className="insight-badge" data-tone="warn">Vade girilmedi</span> : countText(s.days) + " gün"}</td>
    <td data-label="8 haftalık tahsilat">{s.days === null || !s.lines ? "—" : money(s.amount, currency)}{s.lines > 0 && <small>{countText(s.lines)} satır</small>}</td>
    <td data-label="Hesaplanamayan">{s.unknown.lines ? <>{countText(s.unknown.lines)} satır<small>bilinen net satış {money(s.unknown.sales, currency)}</small></> : "—"}</td>
  </>;

  return <div className="insight">
    <section className="panel insight-controls" aria-labelledby="nakit-title">
      <div className="insight-head">
        <h2 id="nakit-title"><Wallet size={19} aria-hidden="true"/> Nakit akışı takvimi</h2>
        <p>Önümüzdeki 8 haftada pazaryerlerinden gelecek tahmini ödemeler ve işletme giderleri. Tahsilat = net satış − komisyon − satıcı kargosu; sipariş günü + mağaza vadesine yazılır. Tutarlar KDV hariç, seçili para birimindedir.</p>
      </div>
      {codes.length > 1 && <div className="insight-filters"><Select value={currency} label="Para birimi" onChange={setCurrency}>{codes.map(c => <option key={c}>{c}</option>)}</Select></div>}
      {noCurrency && (history.status === "ready") && <p className="notice info" data-currency-empty>{currency} satırı ve gideri yok; tutarlar boş.</p>}
      {result && <p className="insight-periods">{dateTime(result.start, {day: "numeric", month: "short", year: "numeric"})} – {dateTime(result.end - day, {day: "numeric", month: "short", year: "numeric"})}
        {result.lookback > 0 && <> · Geçmiş {countText(result.lookback)} gün geriden okundu</>}</p>}
    </section>
    {problem && !editing && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{problem}</p>}
    {(terms.status === "loading" || expenses.status === "loading" || history.status === "loading") && <p className="notice" role="status">Vadeler, giderler ve sipariş geçmişi yükleniyor…</p>}
    {history.status === "error" && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{history.message}</p>}
    {(terms.status === "error" || expenses.status === "error") && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>
      {terms.status === "error" ? terms.message : expenses.status === "error" ? expenses.message : ""}
      <button type="button" className="btn subtle" onClick={() => { setTerms({status: "loading"}); setExpenses({status: "loading"}); setAttempt(n => n + 1); }}>Tekrar dene</button></p>}
    {result && low && <>
      {history.status === "ready" && history.partial && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Geçmiş okuma sınırına ulaşıldı (5.000 paket); tahsilat eksik olabilir.</p>}
      {result.incomplete > 0 && <p className="notice warning" data-cash="coverage"><CircleAlert size={17} aria-hidden="true"/>
        {countText(result.incomplete)} haftanın tahsilatı eksik olabilir: ödemesi bu haftalara düşecek siparişlerin bir kısmının geçmişi okunamadı
        (mağaza ilk bağlandığında yalnız son 14 gün aktarılır veya veriler düzenli yenilenmedi). Bu haftalardaki tutar kesin sıfır değildir.</p>}
      {missing.length > 0 && <p className="notice warning cash-missing" role="alert"><CircleAlert size={17} aria-hidden="true"/>
        <span>Vade girilmedi: {missing.map(s => names[s.channel] + " · " + s.account).join(", ")}. Bu mağazaların satışları tahmine girmez.</span>
        {missing.map(s => <button key={s.key} type="button" className="btn subtle" disabled={busy} onClick={() => { setProblem(""); setEditing(s); }}
          aria-label={names[s.channel] + " · " + s.account + " ödeme vadesini gir"}>Vade gir{missing.length > 1 ? " · " + names[s.channel] : ""}</button>)}</p>}
      <section className="panel insight-table-panel" aria-labelledby="nakit-haftalar">
        <h3 id="nakit-haftalar">Haftalık nakit · {currency} <span className="insight-badge">Tahmini</span></h3>
        <p className="insight-coverage">
          <span><b>Tahmini tahsilat:</b> {money(result.collections, currency)}</span>
          <span><b>İşletme gideri:</b> {minus(result.expenses)}</span>
          <span><b>8 hafta sonunda:</b> <span className={result.net < 0 ? "loss" : undefined}>{signed(result.net)}</span></span>
          <span><b>En düşük kümülatif:</b> <span className={low.cumulative < 0 ? "loss" : undefined}>{signed(low.cumulative)}</span> ({low.start === result.start ? "bu hafta" : short(low.start) + " haftası"})</span></p>
        <div className="insight-scroll"><table className="insight-table">
          <thead><tr><th scope="col">Hafta</th><th scope="col">Tahmini tahsilat</th><th scope="col">İşletme gideri</th><th scope="col">Net</th><th scope="col">Kümülatif</th></tr></thead>
          <tbody>{groupCashWeeks(result.weeks).map(row => {
            if (row.kind === "empty") return <tr key={row.start} data-empty={row.weeks}>
              <th scope="row">{short(row.start)} – {short(row.end - day)}: beklenen tahsilat ve gider yok</th>
              <td data-label="Tahmini tahsilat" className="desk-only">—</td><td data-label="İşletme gideri" className="desk-only">—</td><td data-label="Net" className="desk-only">—</td>
              <td data-label="Kümülatif" className={row.cumulative < 0 ? "loss" : undefined}>{signed(row.cumulative)}</td></tr>;
            const w = row.week, i = row.index;
            return <tr key={w.start}>
            <th scope="row">{i === 0 ? "Bu hafta" : short(w.start) + " haftası"}<small>{short(w.start)} – {short(w.end - day)}</small></th>
            <td data-label="Tahmini tahsilat" data-missing={w.missing.length || undefined}>{w.collections ? money(w.collections, currency) : "—"}
              {w.missing.length > 0 && <span className="insight-badge" data-tone="warn">Eksik olabilir</span>}
              {/* #88: mağaza kırılımı yalnız haftaya iki veya daha çok mağaza katkı veriyorsa. */}
              {w.stores.length > 1 && w.stores.map(s => <small key={s.key}>{names[s.channel]} · {s.account}: {money(s.amount, currency)}</small>)}
              {w.missing.map(m => <small key={"m" + m.key}>{names[m.channel]} · {m.account}: {m.days ? countText(m.days) + " sipariş günü okunamadı" : "kısmi aktarım"}</small>)}</td>
            <td data-label="İşletme gideri">{minus(w.expenses)}{w.items.map(x => <small key={x.category + x.month}>{expenseCategoryNames[x.category]}: {money(x.amount, currency)}
              {x.planned > 0 && <> · {x.planned === x.amount ? "planlı" : money(x.planned, currency) + " planlı"}</>}</small>)}</td>
            <td data-label="Net" className={w.net < 0 ? "loss" : undefined}>{w.net ? signed(w.net) : "—"}</td>
            <td data-label="Kümülatif" className={w.cumulative < 0 ? "loss" : undefined}>{signed(w.cumulative)}</td></tr>;
          })}
            <tr className="insight-total"><th scope="row">8 hafta</th><td data-label="Tahmini tahsilat">{money(result.collections, currency)}</td>
              <td data-label="İşletme gideri">{minus(result.expenses)}</td><td data-label="Net" className={result.net < 0 ? "loss" : undefined}>{signed(result.net)}</td>
              <td data-label="Kümülatif" className={result.net < 0 ? "loss" : undefined}>{signed(result.net)}</td></tr></tbody>
        </table></div>
        {/* Veri tamlığı (#74): ödeme günü pencerede olan satırlardan tahsilatı hesaplanabilenler; vadesiz mağaza tahmine girmez. */}
        <Completeness label="Tahsilat verisi" known={result.stores.reduce((n, s) => n + s.lines, 0)} total={result.stores.reduce((n, s) => n + s.lines, 0) + result.unknown.lines}
          onComplete={onLines && (!cashReach || cashReach.reachable) ? () => onLines({start: istanbulDate(result.start - result.lookback * day), end: istanbulDate(now), currency,
            focus: "all", keys: cashReach?.keys, keysLabel: "Nakit tahmininde tahsilatı hesaplanamayan satırlar"}) : undefined}
          reach={cashReach}/>
        {result.pastExpenses > 0 && <p className="insight-hint"><Info size={13} aria-hidden="true"/> Bu ayın {minus(result.pastExpenses)} gideri ay başında gerçekleşmiş sayıldı ve tahmine girmedi.
          Gelecek ayların giderlerini İşletme görünümünden ekleyebilirsiniz.</p>}
        <HowCalculated><p className="insight-hint">Kümülatif nakit sıfırdan başlar; banka bakiyesi dahil değildir. İptal, iade ve onay bekleyen satırlar tahsilata girmez; ödeme günü bugünden önce olan
          satış ödenmiş sayılır. İşletme giderleri ayın ilk gününün haftasına yazılır; “Her ay tekrarla” işaretli giderler sonraki aylarda planlı olarak eklenir. Pazaryerinin gerçek ödeme takvimi ve kesintileri farklı olabilir.</p></HowCalculated>
      </section>
      <section className="panel insight-table-panel" aria-labelledby="nakit-vadeler">
        <details className="insight-breakdown cash-terms">
          <summary><h3 id="nakit-vadeler">Mağaza ödeme vadeleri</h3></summary>
        {result.stores.length ? <div className="insight-scroll"><table className="insight-table">
          <thead><tr><th scope="col">Mağaza</th><th scope="col">Ödeme vadesi</th><th scope="col">8 haftalık tahsilat</th><th scope="col">Hesaplanamayan</th>
            <th scope="col"><span className="sr-only">İşlem</span></th></tr></thead>
          <tbody>{result.stores.map(s => <tr key={s.key}><th scope="row"><ChannelName channel={s.channel}/><small className="store-identity">{s.account}</small></th>
            {storeCells(s)}
            <td data-label="İşlem"><button type="button" className="btn subtle" disabled={busy} onClick={() => { setProblem(""); setEditing(s); }}
              aria-label={names[s.channel] + " · " + s.account + " ödeme vadesini " + (s.days === null ? "gir" : "düzenle")}>
              <Pencil size={15} aria-hidden="true"/> {s.days === null ? "Vade gir" : "Düzenle"}</button></td></tr>)}</tbody>
        </table></div> : <p className="insight-muted">Bağlı pazaryeri mağazası yok.</p>}
        <p className="insight-hint">Vade, sipariş tarihinden sonra pazaryerinin ödemeyi yaptığı gün sayısıdır (0–{maxPayoutDays}). Doğrudan satış peşin sayılır ve takvime girmez.</p>
        </details>
      </section>
    </>}
    {editing && <TermDialog shop={editing} term={termOf(editing)} busy={busy} problem={problem} onClose={() => { setEditing(null); setProblem(""); }}
      save={async body => { if (await mutate(body)) setEditing(null); }}/>}
  </div>;
}

function TermDialog({shop, term, busy, problem, onClose, save}: {
  shop: Shop; term: PayoutTerm | null; busy: boolean; problem: string; onClose: () => void; save: (body: unknown) => Promise<void>;
}) {
  const [days, setDays] = useState(term ? String(term.days) : "");
  const [invalid, setInvalid] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault();
    const value = Number(days);
    if (!/^\d{1,3}$/.test(days.trim()) || value > maxPayoutDays) { setInvalid("Vadeyi 0 ile " + maxPayoutDays + " gün arasında tam sayı olarak girin."); return; }
    void save({action: "save", channel: shop.channel, account: shop.account, revision: term?.revision ?? null, days: value});
  }
  return <Dialog title="Ödeme vadesi" onClose={onClose} freeze={busy} channel={shop.channel}><form onSubmit={submit}>
    <p className="dialog-help"><ChannelName channel={shop.channel}/> · {shop.account}</p>
    <label className="field">Ödeme vadesi (gün)<input inputMode="numeric" required value={days} onChange={e => { setDays(e.target.value); setInvalid(""); }}/></label>
    <p className="dialog-help">Sipariş tarihinden sonra pazaryerinin ödemeyi hesabınıza yaptığı gün sayısı. Hakediş raporundaki vadeye bakabilirsiniz.</p>
    {(invalid || problem) && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{invalid || problem}</p>}
    <div className="dialog-actions">
      {term && <button className="btn subtle" type="button" disabled={busy}
        onClick={() => void save({action: "remove", channel: shop.channel, account: shop.account, revision: term.revision})}>Vadeyi kaldır</button>}
      <button className="btn subtle" type="button" disabled={busy} onClick={onClose}>Vazgeç</button>
      <button className="btn primary" type="submit" disabled={busy}>{busy ? "Kaydediliyor…" : "Kaydet"}</button></div>
  </form></Dialog>;
}
