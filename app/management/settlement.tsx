"use client";
// Yönetim Raporu → Hakediş (#50). Trendyol ekstre CSV'sini seçili mağazanın mevcut sipariş aktarımıyla salt okunur
// karşılaştırır. Dosya, önizleme ve banka girdisi yalnızca bu sekmenin belleğindedir: mağaza sorgusu, komisyon
// sabitlemesi, yazma isteği veya tarayıcı deposu yoktur. Üretim ve statik demo aynı bileşeni ve hesabı kullanır.
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { CircleAlert, Download, FileSpreadsheet, Info, Landmark, Trash2, Upload } from "lucide-react";
import { ChannelName, Select, saveCsvText } from "../panel-ui";
import { OrderDetail } from "../records";
import { usePanelClient } from "../panel-client";
import { countText, dateTime, salesNames, storeKey, type Connected, type Order } from "@/lib/commerce/model";
import { money } from "@/lib/commerce/profit";
import {
  decodeSettlement, orderStatusText, parseSettlement, paymentStatusNames, reconcile, settlementKinds, settlementSample, settlementStatusNames,
  settlementTemplate, settlementCurrency, type BankEntry, type PaymentOrderView, type SettlementLine,
} from "@/lib/commerce/settlement";

/** Hakediş görünümünün oturum içi durumu (Yönetim Raporu'nda tutulur; görünüm değişiminde korunur, yenilemede silinir). */
export type SettlementState = {store: string; file: {name: string; text: string; sample: boolean} | null; bank: Record<string, BankEntry>; error: string};
export const emptySettlement: SettlementState = {store: "", file: null, bank: {}, error: ""};

const plain = (n: number | null) => n === null ? "—" : (n < 0 ? "−" : "") + money(Math.abs(n), settlementCurrency);
const signed = (n: number | null) => n === null ? "—" : (n < 0 ? "−" : n > 0 ? "+" : "") + money(Math.abs(n), settlementCurrency);
const when = (t: number | null) => t === null ? "—" : dateTime(t, {day: "2-digit", month: "2-digit", year: "numeric"});
const matchText = (l: SettlementLine) => l.match.state === "matched" ? "Panelde eşleşti" : l.match.state === "missing"
  ? (l.match.old ? "Panelde bulunamadı · son 14 gün dışında" : "Panelde bulunamadı") : l.match.state === "conflict" ? "Otomatik atanmadı" : "Sipariş bilgisi yok";

function Line({line, open}: {line: SettlementLine; open: (o: Order) => void}) {
  const m = line.match;
  return <li className="settlement-line">
    <div className="settlement-line-head">
      <span><b>{settlementKinds[line.kind]}</b> <small className="mono">{line.id}</small></span>
      <strong className={line.counted === null ? "settlement-muted" : line.amount < 0 ? "loss" : undefined}>{plain(line.amount)}</strong>
    </div>
    <dl className="settlement-line-facts">
      <div><dt>İşlem tarihi</dt><dd>{dateTime(line.at, {day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit"})}</dd></div>
      {(line.order || line.package) && <div><dt>Sipariş / paket</dt><dd className="mono">{line.order || "—"} · {line.package || "—"}</dd></div>}
      <div><dt>Sipariş eşleşmesi</dt><dd>{matchText(line)}</dd></div>
      {m.state === "matched" && <div><dt>Sipariş durumu</dt><dd>{orderStatusText(m.order)}</dd></div>}
      <div><dt>Ödeme durumu</dt><dd>{line.paymentStatus ? paymentStatusNames[line.paymentStatus] : "Belirtilmedi"}</dd></div>
    </dl>
    {m.state === "conflict" && <p className="settlement-note">{m.reason}</p>}
    {line.note && <p className="settlement-note">{line.note}</p>}
    {m.state === "matched" && <button type="button" className="text-btn" onClick={() => open(m.order)}>Sipariş ayrıntısı · {m.order.number}</button>}
  </li>;
}

function PaymentOrder({order, bank, setBank, open}: {order: PaymentOrderView; bank: BankEntry; setBank: (b: BankEntry) => void; open: (o: Order) => void}) {
  const id = "hakedis-" + order.id.replace(/[^\p{L}\p{N}]+/gu, "-");
  const b = order.breakdown;
  return <article className={"panel settlement-order s-" + order.status} aria-labelledby={id + "-title"}>
    <header className="settlement-order-head">
      <div><h3 id={id + "-title"}>Ödeme emri <span className="mono">{order.id}</span></h3>
        <small>Ödeme durumu: {order.paymentStatus ? paymentStatusNames[order.paymentStatus] : "Belirtilmedi"}{order.paidAt !== null ? " · Ödeme tarihi " + when(order.paidAt) : ""}</small></div>
      <strong className="settlement-status" data-status={order.status}>{settlementStatusNames[order.status]}</strong>
    </header>
    <dl className="settlement-money">
      <div><dt>Ekstre neti</dt><dd>{plain(order.net)}{order.net === null && <small>Doğrulanan hareketler {plain(order.known)} · kısmi</small>}</dd></div>
      <div><dt>Trendyol ödeme bildirimi</dt><dd>{plain(order.notice)}</dd></div>
      <div className="settlement-bank"><dt><label htmlFor={id + "-bank"}>Bankaya geçen tutar</label></dt>
        <dd><input id={id + "-bank"} inputMode="decimal" autoComplete="off" placeholder="ör. 800,00" value={bank.amount}
          onChange={e => setBank({...bank, amount: e.target.value})} aria-describedby={id + "-bank-help"}/>
          <label className="settlement-date"><span>Banka tarihi</span><input type="date" value={bank.date} onChange={e => setBank({...bank, date: e.target.value})}/></label></dd></div>
      <div><dt>Ödeme farkı <small>banka − Trendyol</small></dt><dd className={order.paymentDiff ? "loss" : undefined}>{signed(order.paymentDiff)}</dd></div>
      <div><dt>Ekstre farkı <small>Trendyol − ekstre neti</small></dt><dd className={order.statementDiff ? "loss" : undefined}>{signed(order.statementDiff)}</dd></div>
    </dl>
    <p className="settlement-hint" id={id + "-bank-help"}>Banka tutarını elle girin; boş alan girilmedi sayılır, 0 doğrulanmış sıfırdır. Girdi kaydedilmez.</p>
    {order.reasons.length > 0 && <ul className="settlement-reasons" aria-label="Kesin mutabakat engelleri">{order.reasons.map(r => <li key={r}>{r}</li>)}</ul>}
    <details className="settlement-details">
      <summary>Hareketler ve siparişler ({countText(order.lines.length)})</summary>
      <dl className="settlement-breakdown">
        {(["sale", "return", "commission", "shipping", "other"] as const).map(k => <div key={k}><dt>{settlementKinds[k]}</dt><dd>{plain(b[k])}</dd></div>)}
      </dl>
      <ul className="settlement-lines">{order.lines.map(l => <Line key={l.id + ":" + l.line} line={l} open={open}/>)}</ul>
    </details>
  </article>;
}

export default function Settlement({connections, state, setState}: {connections: Connected[]; state: SettlementState; setState: (s: SettlementState) => void}) {
  const client = usePanelClient();
  const stores = connections.filter(c => c.channel === "trendyol");
  const store = stores.find(c => storeKey(c.channel, c.label) === state.store) ?? (stores.length === 1 ? stores[0] : undefined);
  const key = store ? storeKey(store.channel, store.label) : "";
  const input = useRef<HTMLInputElement>(null);
  const [opened, setOpened] = useState<Order | null>(null);
  const parsed = state.file ? parseSettlement(state.file.text) : null;
  const view = parsed?.ok && store ? reconcile(parsed, {seller: store.label, orders: store.orders, syncedAt: store.syncedAt}, state.bank) : null;
  // Dosya okuması eşzamansızdır (PR #51 4808122923). Her yeni okuma, kaldırma, örnek dosya, mağaza değişimi ve görünümün
  // kapanması sırayı ilerletir; geç biten eski okuma oturum durumuna uygulanmaz.
  const reading = useRef(0);
  useEffect(() => () => { reading.current++; }, []);
  const reset = (next: Partial<SettlementState>) => { reading.current++; setState({...emptySettlement, store: key, ...next}); };
  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5_000_000) { reset({error: "Dosya 5 MB'tan büyük. Tek ödeme dönemini içeren bir ekstre yükleyin."}); return; }
    const ticket = ++reading.current, storeAtStart = key;
    const bytes = await file.arrayBuffer().catch(() => null);
    if (ticket !== reading.current) return;
    if (!bytes) { reset({error: "Dosya okunamadı."}); return; }
    const decoded = decodeSettlement(bytes);
    reading.current++;
    setState({...emptySettlement, store: storeAtStart, ...(decoded.ok ? {file: {name: file.name, text: decoded.text, sample: false}} : {error: decoded.error})});
  }
  const sample = () => store ? settlementSample(store.label, client.settlementSample?.(store) ?? []) : "";
  if (!stores.length) return <section className="panel settlement" aria-labelledby="hakedis-title">
    <h2 id="hakedis-title">Hakediş mutabakatı</h2>
    <p className="notice info"><Info size={17} aria-hidden="true"/>Hakediş karşılaştırması için bağlı bir Trendyol mağazası gerekir. Bağlantılar sekmesinden Trendyol mağazanızı bağlayın.</p>
  </section>;
  const own = view ? view.counts.valid - view.excluded.length + view.conflicts.length : 0;
  const noOwnRows = !!view && parsed?.ok && parsed.rows.length > 0 && parsed.rows.every(r => r.seller !== store!.label);
  const missingOld = view ? [...view.orders.flatMap(o => o.lines), ...view.unassigned].some(l => l.match.state === "missing") : false;
  return <div className="settlement">
    <section className="panel settlement-source" aria-labelledby="hakedis-title">
      <div className="settlement-source-head">
        <div><h2 id="hakedis-title"><FileSpreadsheet size={18} aria-hidden="true"/> Hakediş mutabakatı</h2>
          <p>Trendyol ekstresinin neti, Trendyol’un bildirdiği ödeme ve bankaya geçen tutar ödeme emri bazında karşılaştırılır. {settlementCurrency}, KDV dahil ekstre tutarları.</p></div>
        {stores.length > 1 && <Select label="Hakediş mağazası" value={key} channel="trendyol" onChange={v => { reading.current++; setState({...emptySettlement, store: v}); }}>
          <option value="" disabled>Mağaza seçin</option>
          {stores.map(c => <option key={c.label} value={storeKey(c.channel, c.label)}>{salesNames[c.channel]} · {c.label}</option>)}
        </Select>}
        {store && stores.length === 1 && <p className="settlement-store"><ChannelName channel="trendyol"/> <span className="store-identity">{store.label}</span></p>}
      </div>
      {store ? <div className="settlement-actions">
        <label className="btn primary settlement-file"><Upload size={16} aria-hidden="true"/> Ekstre dosyası seç (CSV)
          <input ref={input} type="file" accept=".csv,text/csv" onChange={e => void choose(e)} aria-label="Ekstre dosyası (CSV)"/></label>
        <button type="button" className="btn subtle" onClick={() => reset({file: {name: "ornek-hakedis.csv", text: sample(), sample: true}})}>Örnek dosyayı yükle</button>
        <button type="button" className="btn subtle" onClick={() => saveCsvText("hakedis-sablonu", settlementTemplate())}><Download size={16} aria-hidden="true"/> Şablon</button>
        <button type="button" className="btn subtle" onClick={() => saveCsvText("ornek-hakedis", sample())}><Download size={16} aria-hidden="true"/> Örnek dosya</button>
        {(state.file || state.error) && <button type="button" className="btn subtle" onClick={() => reset({})}><Trash2 size={16} aria-hidden="true"/> Dosyayı kaldır</button>}
      </div> : <p className="notice info" role="status">Önce mağazayı seçin; dosyadaki satıcı kimliği bu mağazayla eşleşmelidir.</p>}
      <p className="settlement-hint"><Info size={13} aria-hidden="true"/> Dosya ve banka girdileri yalnızca bu sekmede, tarayıcı belleğinde tutulur; sunucuya gönderilmez ve sayfa yenilenince silinir. Excel’de “CSV UTF-8” olarak kaydedin; kimlik sütunlarını Metin olarak tutun.</p>
      {state.error && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{state.error}</p>}
      {parsed && !parsed.ok && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{parsed.error}</p>}
    </section>

    {view && state.file && <section className="panel settlement-summary" aria-label="Hakediş dosya özeti">
      <h3>{state.file.name}{state.file.sample && <span className="sales-line-badge">Örnek</span>}</h3>
      <dl className="settlement-counts">
        <div><dt>Satır</dt><dd>{countText(view.counts.total)}</dd></div>
        <div><dt>Bu mağaza · {settlementCurrency}</dt><dd>{countText(own)}</dd></div>
        <div><dt>Birebir tekrar</dt><dd>{countText(view.counts.duplicates)}</dd></div>
        <div><dt>Geçersiz</dt><dd>{countText(view.counts.invalid)}</dd></div>
        <div><dt>Çelişen kimlik</dt><dd>{countText(view.counts.conflicts)}</dd></div>
        <div><dt>Kapsam dışı</dt><dd>{countText(view.excluded.length - view.conflicts.reduce((n, id) => n + view.excluded.filter(e => e.id === id).length, 0))}</dd></div>
        <div><dt>Ödeme emri</dt><dd>{countText(view.orders.length)}</dd></div>
        <div><dt>Siparişle eşleşen</dt><dd>{countText(view.orderCoverage.matched)} hareket</dd></div>
      </dl>
      {noOwnRows && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>Dosyadaki satıcı kimliği seçili mağazayla ({store!.label}) eşleşmiyor; hiçbir satır hesaba alınmadı.</p>}
      {view.fileReasons.map(r => <p key={r} className="notice warning">{r}</p>)}
      {missingOld && <p className="notice warning">Mağaza aktarımı son 14 günü kapsar. “Panelde bulunamadı” siparişler ödeme emri toplamını değiştirmez; eski veya eksik aktarım için mağaza verilerini yenileyin.</p>}
      {(view.invalid.length > 0 || view.excluded.length > 0) && <details className="settlement-details">
        <summary>Geçersiz ve kapsam dışı satırlar ({countText(view.invalid.length + view.excluded.length)})</summary>
        <ul className="settlement-reasons">
          {view.invalid.map(p => <li key={"i" + p.line}>Satır {p.line}{p.id ? " · " + p.id : ""}: {p.reason}</li>)}
          {view.excluded.map(p => <li key={"e" + p.line}>Satır {p.line} · {p.id}: {p.reason}</li>)}
        </ul>
      </details>}
    </section>}

    {view && view.orders.map(o => <PaymentOrder key={o.id} order={o} bank={state.bank[o.id] ?? {amount: "", date: ""}}
      setBank={b => setState({...state, store: key, bank: {...state.bank, [o.id]: b}})} open={setOpened}/>)}
    {view && view.unassigned.length > 0 && <section className="panel settlement-order" aria-labelledby="hakedis-unassigned">
      <header className="settlement-order-head"><h3 id="hakedis-unassigned">Ödeme emrine bağlı olmayan hareketler</h3>
        <strong className="settlement-status" data-status="review">{settlementStatusNames.review}</strong></header>
      <p className="settlement-hint">Ödeme emri kimliği olmayan satırlar hiçbir ödemeyle karşılaştırılmaz.</p>
      <ul className="settlement-lines">{view.unassigned.map(l => <Line key={l.id + ":" + l.line} line={l} open={setOpened}/>)}</ul>
    </section>}
    {view && !view.orders.length && !view.unassigned.length && !noOwnRows && <p className="notice info">Dosyada karşılaştırılabilir hareket yok.</p>}
    {!state.file && !state.error && store && <section className="panel settlement-empty"><Landmark size={22} aria-hidden="true"/>
      <p>Trendyol ekstresini şablona göre CSV olarak seçin veya örnek dosyayla deneyin.</p></section>}
    {opened && <OrderDetail o={opened} remote={false} close={() => setOpened(null)}/>}
  </div>;
}
