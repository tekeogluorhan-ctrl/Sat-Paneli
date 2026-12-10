"use client";
// Yönetim Raporu → İşletme (#54). Seçili ayın komisyon sonrası ürün kârından (kalıcı sipariş geçmişi + doğrudan satış,
// Satış Satırları kuralları) işletme giderleri düşülür. Reklam mağaza ve SKU bazında net satışla oranlanır (reklam / satış, #88).
// Para birimleri birleştirilmez; kârı hesaplanamayan satır tahminle doldurulmaz, kapsam yazılır.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Building2, CircleAlert, CircleCheck, Info, Megaphone, Plus, Trash2 } from "lucide-react";
import { ChannelName, Dialog, Select } from "../panel-ui";
import { usePanelClient } from "../panel-client";
import { useHistory } from "./history-data";
import { monthScope, scopeMonth, type ReportScope, scopeCurrencies } from "./views";
import { Completeness, HowCalculated } from "./insight-ui";
import type { SalesLinesInitial } from "./sales-lines";
import type { DirectPanel } from "@/lib/commerce/direct-sale";
import { expenseCategoryIds, expenseCategoryNames, monthPattern, type BusinessExpense, type ExpenseCategory, type ExpenseEntry } from "@/lib/commerce/expenses";
import { businessMonth, lineReach, monthExpenses, monthOf, monthPeriod, periodCoverage, periodText, realizedExpenseId, shiftMonth, type AdTarget, type PlannedExpense } from "@/lib/commerce/insights";
import { countText, dateTime, names, storeKey, type Channel, type Connected } from "@/lib/commerce/model";
import { inputMinor, money, parseMinor, percent } from "@/lib/commerce/profit";

type Expenses = {status: "loading"} | {status: "error"; message: string} | {status: "ready"; list: BusinessExpense[]};
type Editing = {expense: BusinessExpense | null};
const monthName = (month: string) => dateTime(monthPeriod(month).start + 12 * 3_600_000, {month: "long", year: "numeric"});

export default function Business({connections, direct, now, demo, scope, onScope, onLines, lineKeys}: {
  connections: Connected[]; direct: Pick<DirectPanel, "orders" | "products">; now: number; demo: boolean;
  /** Ortak dönem ve para birimi (#69). */
  scope: ReportScope; onScope: (patch: Partial<ReportScope>) => void;
  /** Veri tamlığı rozetinden Satış satırları (#74). */
  onLines?: (initial: SalesLinesInitial) => void;
  /** Satış satırları tablosundaki satır anahtarları (#74 inceleme): "Tamamla"nın ulaşabildiği satırlar. */
  lineKeys?: ReadonlySet<string>;
}) {
  const client = usePanelClient();
  // Ay ortak dönemin bitiş ayıdır (#69); ay değişince ortak dönem o ay olur.
  const month = scopeMonth(scope, now), chosen = scope.currency;
  const setMonth = (next: string) => { if (monthPattern.test(next)) onScope(monthScope(next, now)); };
  const setCurrency = (currency: string) => onScope({currency});
  const [expenses, setExpenses] = useState<Expenses>({status: "loading"});
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (demo) return;
    let live = true;
    client.expenses().then(({ok, body}) => {
      if (!live) return;
      if (!ok || !Array.isArray(body.expenses)) throw new Error(body.error || "İşletme giderleri yüklenemedi.");
      setExpenses({status: "ready", list: body.expenses});
    }).catch((e: unknown) => { if (live) setExpenses({status: "error", message: e instanceof Error ? e.message : "İşletme giderleri yüklenemedi."}); });
    return () => { live = false; };
  }, [client, demo, attempt]);
  const valid = monthPattern.test(month);
  const history = useHistory(client, demo || !valid ? null : monthPeriod(month), connections, direct);

  if (demo) return <section className="panel insight" aria-labelledby="isletme-title">
    <h2 id="isletme-title"><Building2 size={19} aria-hidden="true"/> İşletme net kârı</h2>
    <p className="notice info"><Info size={17} aria-hidden="true"/>İşletme giderleri oturum açıldıktan sonra kaydedilir ve ürün kârından düşülür.</p>
  </section>;

  const list = expenses.status === "ready" ? expenses.list : [];
  // Ayın gerçek ve tekrar eden giderlerden planlı giderleri (#70).
  const own = monthExpenses(list, month);
  const rows = history.status === "ready" ? history.report.rows : null;
  const {codes, currency, empty: noCurrency} = scopeCurrencies([...(rows ?? []).map(r => r.shipment.currency), ...own.map(e => e.currency)], chosen);
  // Ayın mağaza-gün kapsamı (#54 inceleme): geçmişi hiç olmayan ayda net kâr bilinmiyor; kısmi kapsam ve okuma sınırı yazılır.
  const coverage = history.status === "ready" && valid ? periodCoverage(monthPeriod(month), connections, history.windows, now) : null;
  const result = rows && expenses.status === "ready" && valid
    ? businessMonth({rows, expenses: list, month, currency, coverage, partial: history.status === "ready" && history.partial}) : null;
  const uncovered = result?.coverage?.status === "none";
  const value = (n: number | null) => n === null ? "—" : (n < 0 ? "−" : "") + money(Math.abs(n), currency);
  const minus = (n: number) => n ? "−" + money(n, currency) : money(0, currency);

  async function mutate(body: unknown) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setProblem("");
    try {
      const {ok, body: data} = await client.expenses(body);
      if (!ok || !Array.isArray(data.expenses)) throw new Error(data.error || "Gider kaydedilemedi.");
      setExpenses({status: "ready", list: data.expenses});
      return true;
    } catch (e) { setProblem(e instanceof Error ? e.message : "Gider kaydedilemedi."); return false; }
    finally { lock.current = false; setBusy(false); }
  }
  /**
   * Planlı gideri ayın gerçek kaydı yapar (#70): aynı alanlar ve tekrar işaretiyle yeni kayıt; plan kendiliğinden kalkar.
   * Kimlik kaynak ve aydan türetilir; iki sekmeden gelen gerçekleşme tek kayıt bırakır.
   */
  const realize = async (e: PlannedExpense) => mutate({action: "save", id: await realizedExpenseId(e.source, e.month), revision: null, entry: {month: e.month, category: e.category,
    channel: e.channel, account: e.account, sku: e.sku, currency: e.currency, amount: e.amount, note: e.note, recurring: true}});
  const target = (t: Pick<AdTarget, "channel" | "account" | "sku">) => <><ChannelName channel={t.channel}/>
    <small className="store-identity">{t.account}{t.sku ? <> · <span className="mono">{t.sku}</span></> : null}</small></>;

  return <div className="insight">
    <section className="panel insight-controls" aria-labelledby="isletme-title">
      <div className="insight-head">
        <h2 id="isletme-title"><Building2 size={19} aria-hidden="true"/> İşletme net kârı</h2>
        <p>Komisyon sonrası ürün kârından ayın kira, personel, paketleme, yazılım, muhasebe, reklam ve diğer giderleri düşülür. Tutarlar KDV hariç, seçili para birimindedir.</p>
      </div>
      <div className="insight-filters">
        <button type="button" className="btn subtle" onClick={() => valid && setMonth(shiftMonth(month, -1))} aria-label="Önceki ay">‹</button>
        <label className="insight-month"><span className="sr-only">Ay</span><input type="month" value={month} onChange={e => setMonth(e.target.value)} aria-label="Ay"/></label>
        <button type="button" className="btn subtle" onClick={() => valid && setMonth(shiftMonth(month, 1))} aria-label="Sonraki ay">›</button>
        {codes.length > 1 && <Select value={currency} label="Para birimi" onChange={setCurrency}>{codes.map(c => <option key={c}>{c}</option>)}</Select>}
        {rows && noCurrency && <p className="notice info" data-currency-empty>Seçili dönemde {currency} satırı yok; para birimleri birleştirilmez.</p>}
        <button type="button" className="btn primary" disabled={expenses.status !== "ready" || busy} onClick={() => { setProblem(""); setEditing({expense: null}); }}>
          <Plus size={16} aria-hidden="true"/> Gider ekle</button>
      </div>
      {!valid && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Geçerli bir ay seçin.</p>}
    </section>
    {problem && !editing && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{problem}</p>}
    {(history.status === "loading" || expenses.status === "loading") && <p className="notice" role="status">Ayın satışları ve giderleri yükleniyor…</p>}
    {history.status === "error" && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{history.message}</p>}
    {expenses.status === "error" && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{expenses.message}
      <button type="button" className="btn subtle" onClick={() => { setExpenses({status: "loading"}); setAttempt(n => n + 1); }}>Tekrar dene</button></p>}
    {result && <>
      <section className="panel insight-table-panel" aria-labelledby="isletme-ozet">
        <h3 id="isletme-ozet">{monthName(month)} · {currency}</h3>
        <div className="insight-scroll"><table className="insight-table">
          <thead><tr><th scope="col">Kalem</th><th scope="col">Tutar</th></tr></thead>
          <tbody>
            <tr><th scope="row">Net satış</th><td data-label="Tutar">{value(!uncovered && result.summary.sales.known ? result.summary.sales.amount : null)}
              <small>{uncovered ? "Sipariş geçmişi yok" : countText(result.summary.orders) + " tekil sipariş"}</small></td></tr>
            {/* #88: kapsam notu yok; tamlık tablonun altındaki rozette. Geçmiş yoksa (#54 inceleme) tutar bilinmiyor. */}
            <tr><th scope="row">Komisyon sonrası ürün kârı</th><td data-label="Tutar" data-lines={result.summary.profit.known + "/" + result.summary.lines}>
              {value(uncovered || (result.summary.lines && !result.summary.profit.known) ? null : result.summary.profit.amount)}{uncovered && <small>Bilinmiyor</small>}</td></tr>
            {result.categories.map(c => <tr key={c.category}><th scope="row">{expenseCategoryNames[c.category]}</th>
              <td data-label="Tutar" className="loss">{minus(c.amount)}<small>{countText(c.count)} kayıt</small></td></tr>)}
            <tr className="insight-total"><th scope="row">İşletme net kârı</th>
              <td data-label="Tutar" className={result.net !== null && result.net < 0 ? "loss" : "positive"}><b>{value(result.net)}</b>
                {result.planned > 0 && <small>{money(result.planned, currency)} planlı gider dahil</small>}</td></tr>
          </tbody>
        </table></div>
        {uncovered && <p className="notice warning" data-coverage="none">Bu ay için bağlı mağazaların sipariş geçmişi yok; satış ve ürün kârı bilinmediği için işletme net kârı hesaplanmadı. Giderler aşağıda listelenir.</p>}
        {!uncovered && result.coverage?.status === "partial" && <p className="notice warning" data-coverage="partial">Ayın {countText(result.coverage.missingDays)} mağaza-günü için sipariş geçmişi yok; satış ve ürün kârı eksik olabilir.</p>}
        {!uncovered && (result.coverage?.limited || result.partial) && <p className="notice warning" data-coverage="limited">{result.partial ? "Sipariş geçmişi 5.000 paket sınırında kesildi" : "Bazı günler yalnız kısmi mağaza aktarımıyla kapsanıyor"}; satış ve ürün kârı eksik olabilir.</p>}
        <Completeness known={result.summary.profit.known} total={result.summary.lines}
          onComplete={onLines ? () => onLines({...periodText(monthPeriod(month)), currency, focus: "missing"}) : undefined}
          reach={rows && lineKeys ? lineReach(rows, monthPeriod(month), currency, lineKeys) : null}/>
        {month === monthOf(now) && <p className="insight-hint"><Info size={13} aria-hidden="true"/> Ay sürüyor: satışlar bugüne kadardır, aylık giderler ayın tamamı içindir.</p>}
        <HowCalculated><p className="insight-hint">Bekleyen ve iptal kalemler hariçtir. Ürün kârı yalnız hesaplanabilen satırlardan; bilinmeyen tutar sıfır sayılmaz. Başka para birimindeki giderler bu sonuca girmez.</p></HowCalculated>
      </section>
      <section className="panel insight-table-panel" aria-labelledby="isletme-reklam">
        <h3 id="isletme-reklam"><Megaphone size={17} aria-hidden="true"/> Reklam ve satış</h3>
        <p className="insight-coverage"><span><b>Toplam reklam:</b> {money(result.ads, currency)}</span><span><b>Reklam / net satış:</b> {percent(result.acos)}</span>
          {result.general > 0 && <span><b>Mağazaya bağlanmamış:</b> {money(result.general, currency)}</span>}</p>
        {result.stores.length + result.skus.length ? <div className="insight-scroll"><table className="insight-table">
          <thead><tr><th scope="col">Reklam hedefi</th><th scope="col">Reklam</th><th scope="col">Net satış</th><th scope="col">Reklam / satış</th><th scope="col">Reklam sonrası kâr</th></tr></thead>
          <tbody>{[...result.stores, ...result.skus].map(t => <tr key={t.key}><th scope="row">{target(t)}</th>
            <td data-label="Reklam">{money(t.ads, currency)}</td>
            <td data-label="Net satış">{value(t.sales.known ? t.sales.amount : null)}{!t.lines && <small>Bu ay satış yok</small>}</td>
            <td data-label="Reklam / satış">{percent(t.acos)}</td>
            <td data-label="Reklam sonrası kâr" className={t.afterAds !== null && t.afterAds < 0 ? "loss" : undefined}>{value(t.afterAds)}</td></tr>)}</tbody>
        </table></div> : <p className="insight-muted">Bu ay mağazaya bağlı reklam gideri yok.</p>}
        <HowCalculated><p className="insight-hint">Reklam / satış = reklam ÷ hedefin net satışı. Ürün koduna bağlı reklam yalnız o mağazadaki ürün satırlarıyla oranlanır; mağazaya bağlanmamış reklam yalnız toplam orana girer.</p></HowCalculated>
      </section>
    </>}
    {expenses.status === "ready" && valid && <section className="panel insight-table-panel" aria-labelledby="isletme-giderler">
      <h3 id="isletme-giderler">Giderler · {monthName(month)}</h3>
      {/* #88: gider satırı tek satır (Tür · Hedef · Tutar); satıra dokunmak düzenlemeyi açar, Sil düzenleme penceresinde. */}
      {own.length ? <div className="insight-scroll"><table className="insight-table expense-table">
        <thead><tr><th scope="col">Tür</th><th scope="col">Hedef</th><th scope="col">Tutar</th></tr></thead>
        <tbody>{own.map(e => {
          const label = expenseCategoryNames[e.category] + " " + money(e.amount, e.currency);
          const planned = "planned" in e;
          const open = () => { if (!busy && !planned) { setProblem(""); setEditing({expense: e}); } };
          return <tr key={e.id} data-planned={planned || undefined} className={planned ? undefined : "expense-row"} onClick={open}>
            <th scope="row">{planned ? expenseCategoryNames[e.category] : <button type="button" className="expense-open" disabled={busy} aria-haspopup="dialog"
              aria-label={"Düzenle: " + label} onClick={ev => { ev.stopPropagation(); open(); }}>{expenseCategoryNames[e.category]}</button>}
              {planned ? <span className="insight-badge" data-tone="warn">Planlı</span> : e.recurring && <span className="insight-badge">Her ay</span>}
              {planned && <button type="button" className="text-btn expense-realize" disabled={busy} aria-label={"Gerçekleşti olarak kaydet: " + label}
                onClick={() => void realize(e)}><CircleCheck size={14} aria-hidden="true"/> Gerçekleşti</button>}</th>
            <td data-label="Hedef">{e.channel && e.account ? target({channel: e.channel, account: e.account, sku: e.sku}) : "Genel"}</td>
            <td data-label="Tutar">{money(e.amount, e.currency)}</td></tr>;
        })}</tbody>
      </table></div> : <p className="insight-muted">Bu ay için gider kaydı yok.</p>}
      {own.some(e => "planned" in e) && <p className="insight-hint">Planlı giderler “Her ay tekrarla” işaretli son kayıttan gelir ve net kâra dahildir. Gerçek tutar farklıysa
        “Gerçekleşti” ile kaydedip sonra düzenleyin; tekrarı durdurmak için son kaydın işaretini kaldırın.</p>}
    </section>}
    {editing && <ExpenseDialog expense={editing.expense} month={month} connections={connections} busy={busy} problem={problem}
      onClose={() => { setEditing(null); setProblem(""); }}
      remove={editing.expense ? async () => { const e = editing.expense!; if (await mutate({action: "remove", id: e.id, revision: e.revision})) setEditing(null); } : undefined}
      save={async (id, revision, entry) => { if (await mutate({action: "save", id, revision, entry})) { setEditing(null); setMonth(entry.month); } }}/>}
  </div>;
}

function ExpenseDialog({expense, month, connections, busy, problem, onClose, save, remove}: {
  expense: BusinessExpense | null; month: string; connections: Connected[]; busy: boolean; problem: string;
  onClose: () => void; save: (id: string, revision: string | null, entry: ExpenseEntry) => Promise<void>;
  /** Kayıtlı gideri siler (#88): onay adımıyla. */
  remove?: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [id] = useState(() => expense?.id ?? crypto.randomUUID());
  const [form, setForm] = useState({
    month: expense?.month ?? month, category: expense?.category ?? "rent" as ExpenseCategory,
    store: expense?.channel && expense.account ? storeKey(expense.channel, expense.account) : "",
    sku: expense?.sku ?? "", amount: expense ? inputMinor(expense.amount) : "", currency: expense?.currency ?? "TRY", note: expense?.note ?? "",
    recurring: expense?.recurring ?? false,
  });
  const [invalid, setInvalid] = useState("");
  const stores = connections.map(c => ({key: storeKey(c.channel, c.label), channel: c.channel as Channel, account: c.label}));
  if (expense?.channel && expense.account && !stores.some(s => s.key === storeKey(expense.channel!, expense.account!)))
    stores.push({key: storeKey(expense.channel, expense.account), channel: expense.channel, account: expense.account});
  const set = (patch: Partial<typeof form>) => { setForm({...form, ...patch}); setInvalid(""); };
  function submit(e: FormEvent) {
    e.preventDefault();
    const amount = parseMinor(form.amount), currency = form.currency.trim().toUpperCase();
    const shop = form.category === "ads" ? stores.find(s => s.key === form.store) : undefined;
    const sku = shop ? form.sku.trim() : "";
    if (!monthPattern.test(form.month) || amount === null || amount <= 0 || !/^[A-Z]{3}$/.test(currency)) {
      setInvalid("Geçerli ay, KDV hariç tutar ve üç harfli para birimi girin."); return;
    }
    void save(id, expense?.revision ?? null, {month: form.month, category: form.category, channel: shop?.channel ?? null, account: shop?.account ?? null,
      sku: sku || null, currency, amount, note: form.note.trim(), recurring: form.recurring});
  }
  return <Dialog title={expense ? "Gideri düzenle" : "İşletme gideri ekle"} onClose={onClose} freeze={busy}><form onSubmit={submit}>
    <label className="field">Ay<input type="month" required value={form.month} onChange={e => set({month: e.target.value})}/></label>
    <label className="field">Kategori<select value={form.category} onChange={e => set({category: e.target.value as ExpenseCategory})}>
      {expenseCategoryIds.map(c => <option key={c} value={c}>{expenseCategoryNames[c]}</option>)}</select></label>
    <label className="field">KDV hariç tutar<input inputMode="decimal" required value={form.amount} onChange={e => set({amount: e.target.value})}/></label>
    <label className="field">Para birimi<input maxLength={3} pattern="[A-Za-z]{3}" required value={form.currency} onChange={e => set({currency: e.target.value})}/></label>
    {form.category === "ads" && <>
      <label className="field">Reklamın mağazası<select value={form.store} onChange={e => set({store: e.target.value})}>
        <option value="">Genel (mağazaya bağlı değil)</option>
        {stores.map(s => <option key={s.key} value={s.key}>{names[s.channel]} · {s.account}</option>)}</select></label>
      {form.store && <label className="field">Ürün kodu (isteğe bağlı)<input maxLength={150} value={form.sku} onChange={e => set({sku: e.target.value})}/></label>}
      <p className="dialog-help">Mağaza seçilirse reklam o mağazanın net satışıyla oranlanır; ürün kodu da girilirse yalnız o ürünün satırlarıyla.</p>
    </>}
    <label className="field">Not<input maxLength={240} value={form.note} onChange={e => set({note: e.target.value})}/></label>
    <label className="field-check"><input type="checkbox" checked={form.recurring} onChange={e => set({recurring: e.target.checked})}/>
      <span>Her ay tekrarla<small>Sonraki aylarda aynı gider yeniden girilene kadar planlı olarak görünür.</small></span></label>
    {(invalid || problem) && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{invalid || problem}</p>}
    {confirming && remove ? <div className="dialog-actions expense-confirm" role="group" aria-label="Silme onayı">
      <span>Bu gider silinsin mi?</span>
      <button className="btn subtle" type="button" disabled={busy} onClick={() => setConfirming(false)}>Vazgeç</button>
      <button className="btn danger" type="button" disabled={busy} onClick={() => void remove()}><Trash2 size={15} aria-hidden="true"/> Evet, sil</button></div>
    : <div className="dialog-actions">
      {remove && <button className="btn subtle expense-remove" type="button" disabled={busy} onClick={() => setConfirming(true)}><Trash2 size={15} aria-hidden="true"/> Sil</button>}
      <button className="btn subtle" type="button" disabled={busy} onClick={onClose}>Vazgeç</button>
      <button className="btn primary" type="submit" disabled={busy}>{busy ? "Kaydediliyor…" : "Kaydet"}</button></div>}
  </form></Dialog>;
}
