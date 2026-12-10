"use client";
// Yönetim Raporu → Satış Satırları (#44). Üretim paneli ve statik demo aynı bileşeni kullanır. Ağ isteği içermez:
// satırlar `lib/commerce/sales-lines.ts` ile bir kez, filtrelemeden önce hesaplanır; satır tıklaması mevcut sipariş
// detayını `onOpen` ile açar. Masaüstünde tablo, dar ekranda açılır satır gösterilir.
import { useMemo, useState, type ReactNode } from "react";
import { CircleAlert, ListOrdered, RefreshCw, SlidersHorizontal } from "lucide-react";
import { HowCalculated } from "./insight-ui";
import { ChannelName, Select } from "../panel-ui";
import { Pagination, SearchBox } from "../list-controls";
import { countText, dateTime, salesChannelIds, salesNames, since, states, storeKey, type SalesChannel, type Status } from "@/lib/commerce/model";
import { istanbulDate, type Shipment } from "@/lib/commerce/management";
import { money, signClass } from "@/lib/commerce/profit";
import { expenseNames, filterSalesLines, focusSalesLines, missingExpenses, salesLineFocuses, salesLineRange, salesLineReport, salesLineTotals,
  type SalesLineFocus, type SalesLineInput, type SalesLineRow } from "@/lib/commerce/sales-lines";

const pageSize = 20;
const dash = "—";
const amount = (n: number | null, c: string) => n === null ? dash : money(n, c);
const stateNames: Record<SalesLineRow["state"], string> = {
  sale: "", partial: "Kısmi iade", returned: "İade", cancelled: "İptal", pending: "Finansal veri bekleniyor",
};
const commissionNames = {verified: "Kesinti", rule: "Tahmini", direct: "Doğrudan satış", zero: "", missing: ""} as const;
const shortDate = (at: number) => dateTime(at, {day: "2-digit", month: "short", year: "numeric"});
const fullDate = (at: number) => dateTime(at, {dateStyle: "medium", timeStyle: "short"});

function Profit({row}: {row: SalesLineRow}) {
  const c = row.shipment.currency;
  return <span className="sales-line-profit">
    <strong className={row.profit === null ? "" : signClass(row.profit)}>{amount(row.profit, c)}</strong>
    {row.estimated && <span className="sales-line-badge">Tahmini</span>}
    {row.profitNote && <small>{row.profitNote}</small>}
  </span>;
}
function Commission({row}: {row: SalesLineRow}) {
  const label = commissionNames[row.commissionSource];
  return <span className="sales-line-stack">
    <span>{amount(row.commission, row.shipment.currency)}</span>
    {(label || row.commissionNote) && <small>{label === "Tahmini" ? <span className="sales-line-badge">Tahmini</span> : label || row.commissionNote}</small>}
  </span>;
}
function Shop({s}: {s: Shipment}) {
  return <span className="sales-line-stack"><ChannelName channel={s.channel}/><small className="store-identity">{s.account}</small></span>;
}
function State({row}: {row: SalesLineRow}) {
  return <span className="sales-line-stack"><span className={"status-tag s-" + row.shipment.status}>{states[row.shipment.status]}</span>
    {stateNames[row.state] && stateNames[row.state] !== states[row.shipment.status] && <small>{stateNames[row.state]}</small>}</span>;
}

/** Bir satırın bütün alanları: masaüstü sütunlarıyla mobil açılır satır aynı listeden üretilir. */
function fields(r: SalesLineRow) {
  const s = r.shipment, c = s.currency;
  return [
    ["Fatura no", <span className="mono" key="i">{r.invoice ?? dash}</span>],
    ["Sipariş no", <span className="mono" key="o">{s.number}</span>],
    ["Satış tarihi", <time key="d" dateTime={new Date(s.at).toISOString()} title={fullDate(s.at)}>{shortDate(s.at)}</time>],
    ["Kargo takip no", <span className="mono" key="t">{r.tracking ?? dash}</span>],
    ["Ürün / SKU", <span className="sales-line-stack" key="p"><b>{r.line.name || "Ürün adı eksik"}</b><small className="mono">{r.line.sku || "SKU eksik"}</small></span>],
    ["Net adet", r.units === null ? dash : countText(r.units)],
    ["Birim satış", amount(r.unitSale, c)],
    ["Net satış tutarı", <b key="n">{amount(r.sales, c)}</b>],
    ["Birim alış", amount(r.unitCost, c)],
    ["Toplam alış maliyeti", amount(r.cost, c)],
    ["Komisyon", <Commission row={r} key="c"/>],
    ["Satıcı kargo gideri", amount(r.shipping, c)],
    ["Net kâr/zarar", <Profit row={r} key="k"/>],
    ["Platform / mağaza", <Shop s={s} key="s"/>],
    ["Durum", <State row={r} key="st"/>],
  ] as const;
}
const columns = ["Fatura no", "Sipariş no", "Satış tarihi", "Kargo takip no", "Ürün / SKU", "Net adet", "Birim satış",
  "Net satış tutarı", "Birim alış", "Toplam alış maliyeti", "Komisyon", "Satıcı kargo gideri", "Net kâr/zarar", "Platform / mağaza", "Durum"];
const numeric = new Set(["Net adet", "Birim satış", "Net satış tutarı", "Birim alış", "Toplam alış maliyeti", "Komisyon", "Satıcı kargo gideri", "Net kâr/zarar"]);

/** Kokpitten (#46) açılışta taşınan filtre: aynı dönem (Türkiye saati), para birimi, varsa mağaza ve satır kapsamı. */
export type SalesLinesInitial = {start: string; end: string; currency: string; store?: string; focus: SalesLineFocus;
  /** Yalnız bu satır kimlikleri (#74 inceleme): rozetten açılan liste rozetin saydığı satırlarla aynıdır; kaldırılabilir. */
  keys?: string[]; keysLabel?: string};

export function SalesLines({input, now, warnings, onOpen, onEdit, initial, blocked, demo = false}: {
  input: SalesLineInput; now: number; warnings: string[]; onOpen: (shipment: Shipment) => void;
  /** Yetkili kullanıcıda eksik gideri mevcut maliyet/kargo/komisyon akışıyla tamamlar. */
  onEdit?: (row: SalesLineRow) => void; initial?: SalesLinesInitial; demo?: boolean;
  /** Rapor verisi hazır değilse (yükleniyor, okunamadı, farklı aktarım) gösterilecek durum; tutar ve düzenleme gizlenir. */
  blocked?: ReactNode;
}) {
  // Kargo paylaştırması ve kâr bütün aktarım için bir kez hesaplanır; filtre ve sayfa yalnızca satırları seçer.
  const report = useMemo(() => salesLineReport(input), [input]);
  const defaultStart = istanbulDate(since(now, 7)), defaultEnd = istanbulDate(now);
  const [start, setStart] = useState(initial?.start ?? defaultStart), [end, setEnd] = useState(initial?.end ?? defaultEnd);
  const [channel, setChannel] = useState<SalesChannel | "all">("all"), [store, setStore] = useState(initial?.store ?? "all");
  const [chosen, setCurrency] = useState(initial?.currency ?? "TRY"), [status, setStatus] = useState<Status | "all">("all");
  const [focus, setFocus] = useState<SalesLineFocus>(initial?.focus ?? "all");
  const [query, setQuery] = useState(""), [page, setPage] = useState(1);
  const [only, setOnly] = useState<ReadonlySet<string> | null>(initial?.keys ? new Set(initial.keys) : null);
  const shipments = input.shipments;
  // Kokpitten taşınan para birimi, o birimde satır olmasa da seçenekte kalır (boş sonuç gösterilir).
  const codes = [...new Set([...shipments.map(s => s.currency), ...(initial ? [initial.currency] : [])])].sort();
  const currency = codes.includes(chosen) ? chosen : codes[0] ?? "TRY";
  const shops = [...new Map(shipments.filter(s => channel === "all" || s.channel === channel)
    .map(s => [storeKey(s.channel, s.account), s])).values()];
  const account = shops.some(s => storeKey(s.channel, s.account) === store) ? store : "all";
  const statuses = [...new Set(shipments.map(s => s.status))];
  const range = salesLineRange(start, end);
  const validDates = Number.isFinite(range.start) && Number.isFinite(range.end) && range.start < range.end;
  // Kokpitle aynı sıra: kargo payı hesaplanmış satırlar → dönem/para birimi/mağaza filtresi → satır kapsamı. Toplam sayfalamadan önce.
  const filtered = validDates ? focusSalesLines(filterSalesLines(report.rows, {...range, channel, store: account, currency, status, query}), focus)
    .filter(r => !only || only.has(r.key)) : [];
  const totals = salesLineTotals(filtered);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)), current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize);
  const reset = () => setPage(1);
  const pick = (days: number) => { setStart(istanbulDate(since(now, days))); setEnd(defaultEnd); reset(); };
  const missing = report.withoutLines.filter(s => s.currency === currency && (channel === "all" || s.channel === channel)).length;
  const known = (k: {amount: number; known: number}) => k.known ? money(k.amount, currency) : dash;
  const ofRows = (k: {known: number}) => countText(k.known) + " / " + countText(totals.count) + " satır";
  const totalCells: Record<string, ReactNode> = {
    "Net adet": totals.units.known ? countText(totals.units.amount) : dash,
    "Net satış tutarı": <span className="sales-line-stack"><b>{known(totals.sales)}</b><small>{ofRows(totals.sales)}</small></span>,
    "Toplam alış maliyeti": <span className="sales-line-stack">{known(totals.cost)}<small>{ofRows(totals.cost)}</small></span>,
    "Komisyon": <span className="sales-line-stack">{known(totals.commission)}<small>{ofRows(totals.commission)}</small></span>,
    "Satıcı kargo gideri": <span className="sales-line-stack">{known(totals.shipping)}<small>{ofRows(totals.shipping)}</small></span>,
    "Net kâr/zarar": <span className="sales-line-stack"><strong className={totals.profit.known ? signClass(totals.profit.amount) : ""}>{known(totals.profit)}</strong>
      <small>{countText(totals.profit.known)} / {countText(totals.count)} satırda kâr hesaplandı{totals.estimated ? " · " + countText(totals.estimated) + " tahmini" : ""}</small></span>,
  };
  const notes = [...warnings, ...(missing ? [countText(missing) + " kayıtta ürün satırı yok; bu kayıtlar tabloda gösterilmez."] : [])];

  return <section className="panel record-panel sales-lines" aria-label="Satış satırları">
    <div className="section-heading">
      <div className="section-inline"><span className="section-icon"><ListOrdered size={19}/></span>
        <div><h2>Satış satırları</h2><p className="sales-lines-sub">Her satır bir sipariş/paketin bir ürün satırıdır · {currency} · KDV hariç{demo ? " · Örnek veri" : ""}</p></div></div>
    </div>
    <div className="sales-lines-filters" role="group" aria-label="Satış satırı filtreleri">
      <div className="sales-lines-filter-head"><span><SlidersHorizontal size={16} aria-hidden="true"/> Filtreler</span>
        <div className="management-segment" role="group" aria-label="Hazır tarih aralıkları">
          {[7, 14].map(days => <button type="button" key={days} aria-pressed={start === istanbulDate(since(now, days)) && end === defaultEnd}
            onClick={() => pick(days)}>Son {days} gün</button>)}
        </div></div>
      <div className="sales-lines-grid">
        <label className="field">Başlangıç<input type="date" value={start} onChange={e => { setStart(e.target.value); reset(); }}/></label>
        <label className="field">Bitiş<input type="date" value={end} onChange={e => { setEnd(e.target.value); reset(); }}/></label>
        <div className="management-control"><span aria-hidden="true">Platform</span>
          <Select label="Satır platformu" value={channel} channel={channel === "all" ? undefined : channel}
            onChange={v => { setChannel(v as SalesChannel | "all"); setStore("all"); reset(); }}>
            <option value="all">Tüm platformlar</option>{salesChannelIds.map(c => <option key={c} value={c}>{salesNames[c]}</option>)}</Select></div>
        <div className="management-control"><span aria-hidden="true">Mağaza</span>
          <Select label="Satır mağazası" value={account} onChange={v => { setStore(v); reset(); }}>
            <option value="all">Tüm mağazalar</option>{shops.map(s => <option key={storeKey(s.channel, s.account)} value={storeKey(s.channel, s.account)}>{salesNames[s.channel]} · {s.account}</option>)}</Select></div>
        <div className="management-control"><span aria-hidden="true">Para birimi</span>
          <Select label="Satır para birimi" value={currency} onChange={v => { setCurrency(v); reset(); }}>{(codes.length ? codes : [currency]).map(c => <option key={c}>{c}</option>)}</Select></div>
        <div className="management-control"><span aria-hidden="true">Sipariş durumu</span>
          <Select label="Satır sipariş durumu" value={status} onChange={v => { setStatus(v as Status | "all"); reset(); }}>
            <option value="all">Tüm durumlar</option>{statuses.map(s => <option key={s} value={s}>{states[s]}</option>)}</Select></div>
        <div className="management-control"><span aria-hidden="true">Satır kapsamı</span>
          <Select label="Satır kapsamı" value={focus} onChange={v => { setFocus(v as SalesLineFocus); reset(); }}>
            {(Object.keys(salesLineFocuses) as SalesLineFocus[]).map(f => <option key={f} value={f}>{salesLineFocuses[f]}</option>)}</Select></div>
      </div>
      <SearchBox q={query} setQ={v => { setQuery(v); reset(); }} placeholder="Ürün adı, SKU veya sipariş no ara"/>
    </div>
    {!validDates && <p className="notice warning" role="alert">Başlangıç ve bitiş tarihlerini kontrol edin.</p>}
    {/* #88: kapsam uyarıları tek uyarıda; mağaza verilerini yenileme yolu Bağlantılar'dadır. */}
    {notes.length > 0 && <div className="notice warning sales-lines-coverage" role="status"><CircleAlert size={17} aria-hidden="true"/>
      <div>{notes.length === 1 ? <p>{notes[0]}</p> : <ul>{notes.map(n => <li key={n}>{n}</li>)}</ul>}</div>
      <a className="btn subtle" href="#kanallar"><RefreshCw size={15} aria-hidden="true"/> Mağaza verilerini yenile</a></div>}
    {only && <p className="notice info sales-lines-keys" data-keys={only.size}>{initial?.keysLabel ?? "Seçili satırlar"}: {countText(only.size)} satır gösteriliyor.
      {" "}<button type="button" className="text-btn" onClick={() => { setOnly(null); reset(); }}>Süzgeci kaldır</button></p>}
    <HowCalculated><p className="sales-lines-legend">Kargo payı ve kâr paket genelinde bir kez hesaplanır; filtre ve sayfa değiştirmez. <span className="sales-line-badge">Tahmini</span> komisyon orandan hesaplandı. Bilinmeyen tutar “—”.</p></HowCalculated>
    {blocked ? <div className="sales-lines-blocked">{blocked}</div> : filtered.length ? <>
      <div className="sales-lines-scroll"><table className="sales-lines-table" aria-label="Satış satırları tablosu">
        <thead><tr>{columns.map(c => <th scope="col" key={c} className={numeric.has(c) ? "num" : undefined}>{c}</th>)}</tr></thead>
        <tbody>{visible.map(r => <tr key={r.key} className="sales-line-row" onClick={() => onOpen(r.shipment)}>
          {fields(r).map(([label, value]) => <td key={label} data-label={label} className={numeric.has(label) ? "num" : undefined}>
            {label === "Sipariş no" ? <button type="button" className="order-link" aria-haspopup="dialog"
              onClick={e => { e.stopPropagation(); onOpen(r.shipment); }}>{r.shipment.number}</button> : value}
            {label === "Net kâr/zarar" && onEdit && missingExpenses(r).length > 0 && <button type="button" className="text-btn sales-line-edit"
              aria-haspopup="dialog" title={"Eksik: " + missingExpenses(r).map(k => expenseNames[k]).join(", ")}
              onClick={e => { e.stopPropagation(); onEdit(r); }}>Gideri tamamla</button>}</td>)}
        </tr>)}</tbody>
        <tfoot><tr><th scope="row" colSpan={5}>Filtre toplamı · {countText(totals.count)} satır{focus !== "all" ? " · " + salesLineFocuses[focus] : ""}</th>
          {columns.slice(5).map(c => <td key={c} className={numeric.has(c) ? "num" : undefined}>{totalCells[c] ?? ""}</td>)}</tr></tfoot>
      </table></div>
      <ul className="sales-line-cards" aria-label="Satış satırları">{visible.map(r => {
        const c = r.shipment.currency;
        return <li key={r.key}><details>
          <summary><span className="sales-line-stack"><b>{r.line.name || "Ürün adı eksik"}</b><small>{r.line.sku || "SKU eksik"} · {r.shipment.number}</small></span>
            <span className="sales-line-card-money"><span><small>Net satış</small>{amount(r.sales, c)}</span><span><small>Net kâr/zarar</small><Profit row={r}/></span></span></summary>
          <dl>{fields(r).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          <button type="button" className="btn subtle" aria-haspopup="dialog" onClick={() => onOpen(r.shipment)}>Sipariş detayını aç</button>
        </details>
        {/* #88: kart kapalıyken eksik gider adı ve Tamamla görünür. */}
        {onEdit && missingExpenses(r).length > 0 && <p className="sales-line-card-missing">
          <span>{missingExpenses(r).map(k => expenseNames[k]).join(", ")} eksik</span> · <button type="button" className="text-btn" aria-haspopup="dialog"
            aria-label={(r.line.name || r.line.sku || "Satır") + " · " + r.shipment.number + " için gideri tamamla"} onClick={() => onEdit(r)}>Tamamla</button></p>}
        </li>;
      })}</ul>
      <div className="sales-line-card-total" aria-label="Filtre toplamı">
        <span>Filtre toplamı · {countText(totals.count)} satır{focus !== "all" ? " · " + salesLineFocuses[focus] : ""}</span>
        <dl>{["Net satış tutarı", "Toplam alış maliyeti", "Komisyon", "Satıcı kargo gideri", "Net kâr/zarar"].map(c => <div key={c}><dt>{c}</dt><dd>{totalCells[c]}</dd></div>)}</dl>
      </div>
      <Pagination total={filtered.length} page={current} setPage={setPage} size={pageSize}/>
    </> : <div className="empty"><h3>Satış satırı bulunamadı</h3><p>Tarih ve filtreleri kontrol edin.</p></div>}
  </section>;
}
