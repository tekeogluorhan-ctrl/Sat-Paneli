"use client";
// Genel Bakış kokpiti (#46). Üretim paneli ve statik demo aynı bileşeni kullanır; ağ isteği içermez.
// Finansal alanlar `cockpitSummary` (lib/commerce/sales-lines.ts) sonucunu gösterir: Satış Satırları listesiyle aynı
// satır kümesi, dönem ve para birimi. Sipariş ve stok sayıları kendi kapsamlarından gelir. Veri okunamadığında
// finansal alan arızayı gösterir ve tutar üretmez. Her sayı `onOpen` ile ilgili filtreli listeyi açar.
import type { ReactNode } from "react";
import { Archive, Banknote, CircleAlert, CircleCheck, ClipboardCheck, Gauge, GitCompareArrows, PackageOpen, ReceiptText, ShoppingCart, TrendingDown, Truck, Package, Undo2, Wallet, ChevronRight } from "lucide-react";
import type { TodoRule } from "@/lib/commerce/insights";
import { minorText } from "@/lib/commerce/inventory";
import { countText, dateTime } from "@/lib/commerce/model";
import { money, signClass } from "@/lib/commerce/profit";
import { expenseNames, type CockpitSummary, type ExpenseKind, type SalesLineFocus } from "@/lib/commerce/sales-lines";

export type CockpitFinance = {status: "loading"} | {status: "error"; message: string} | {status: "ready"; summary: CockpitSummary};
export type CockpitTarget = {kind: "orders"} | {kind: "stock"} | {kind: "coverage"; filter?: "reorder" | "declining" | "idle"} | {kind: "lines"; focus: SalesLineFocus}
  | {kind: "cash"; currency: string} | {kind: "returns"; currency: string};

const expenseIcons: Record<ExpenseKind, typeof Package> = {cost: Package, shipping: Truck, commission: ReceiptText};
const expenseFocus: Record<ExpenseKind, SalesLineFocus> = {cost: "missing-cost", shipping: "missing-shipping", commission: "missing-commission"};

function Item({icon: Icon, label, value, note, onClick, disabled}: {
  icon: typeof Package; label: string; value: ReactNode; note: ReactNode; onClick: () => void; disabled?: boolean;
}) {
  return <li><button type="button" className="cockpit-item" onClick={onClick} disabled={disabled}>
    <span className="cockpit-item-icon" aria-hidden="true"><Icon size={17}/></span>
    <span className="cockpit-item-text"><b>{label}</b><small>{note}</small></span>
    <strong className="cockpit-item-value">{value}</strong>
    <ChevronRight className="cockpit-chevron" size={16} aria-hidden="true"/>
  </button></li>;
}
function Problem({finance, onRetry}: {finance: CockpitFinance; onRetry?: () => void}) {
  if (finance.status === "loading") return <p className="cockpit-state" role="status">Maliyet, kargo ve komisyon kayıtları okunuyor…</p>;
  if (finance.status === "error") return <div className="cockpit-state cockpit-error" role="alert"><CircleAlert size={16} aria-hidden="true"/>
    <span>{finance.message} Finansal tutarlar gösterilmiyor.
      {onRetry && <> <button type="button" className="text-btn cockpit-retry" onClick={onRetry}>Yeniden dene</button></>}</span></div>;
  return null;
}

/** Kural maddesi (#72): hesaplandığı görünümün sonucu ve o görünüme giden bağlantı. */
function RuleItem({rule, onOpen}: {rule: TodoRule; onOpen: (target: CockpitTarget) => void}) {
  const signed = (n: number, code: string) => (n < 0 ? "−" : "") + money(Math.abs(n), code);
  switch (rule.kind) {
    case "cash": return <Item icon={Banknote} label="Nakit eksiye düşüyor" value={signed(rule.amount, rule.currency)}
      note={"8 haftalık tahminde en düşük kümülatif · " + dateTime(rule.week, {day: "numeric", month: "short"}) + " haftası"} onClick={() => onOpen({kind: "cash", currency: rule.currency})}/>;
    case "reorder": return <Item icon={ShoppingCart} label="Sipariş verilecek ürün" value={countText(rule.count)}
      note={rule.amount ? "Önerilen alım " + minorText(rule.amount) + (rule.missingCost ? " · " + countText(rule.missingCost) + " üründe maliyet yok" : "") : "Tedarik süresine göre önerilen alım"}
      onClick={() => onOpen({kind: "coverage", filter: "reorder"})}/>;
    case "returns": return <Item icon={Undo2} label="Yüksek iadeli ürün" value={countText(rule.count)} note={"Son 30 gün · " + rule.currency + " · mağaza ortalamasının 1,5 katı"}
      onClick={() => onOpen({kind: "returns", currency: rule.currency})}/>;
    case "idle": return <Item icon={Archive} label="Atıl stok" value={countText(rule.count)}
      note={minorText(rule.amount) + " sermaye bağlı · 30 günde satış yok" + (rule.missingCost ? " · " + countText(rule.missingCost) + " üründe maliyet yok" : "")}
      onClick={() => onOpen({kind: "coverage", filter: "idle"})}/>;
  }
}

export function Cockpit({finance, onRetry, currency, period, openOrders, stockDiff, lowStock, rules, onOpen, demo = false, scope, work, storeNote}: {
  finance: CockpitFinance; onRetry?: () => void; currency: string; period: string; openOrders: number; stockDiff: number;
  /** Stok yeterliliği (#53): Tükendi + Kritik fiziki ürün sayısı; null okunuyor, undefined gösterilmez. */
  lowStock?: number | null;
  /** Bugün yapılacaklar kuralları (#72): öncelik sırasıyla en çok üç madde; undefined gösterilmez. */
  rules?: TodoRule[];
  onOpen: (target: CockpitTarget) => void; demo?: boolean;
  /** #132: mağaza seçimi ve mağaza durumu (Bugün yapılacaklar başında). */
  scope?: ReactNode;
  /** #132: fatura ve takip eksiği maddeleri (okunuyor/okunamadı durumları dahil); yoksa undefined. */
  work?: ReactNode;
  /** #132: seçili mağaza notu (madde açıklamalarına eklenir), ör. "Trendyol · Mağaza A". */
  storeNote?: string;
}) {
  const s = finance.status === "ready" ? finance.summary : null;
  const lines = (focus: SalesLineFocus) => () => onOpen({kind: "lines", focus});
  const profit = s?.profit;
  const todo = [
    openOrders > 0 && <Item key="orders" icon={PackageOpen} label="Hazırlanacak sipariş" note={"Yeni ve hazırlanan · tekil sipariş" + (storeNote ? " · " + storeNote : "")} value={countText(openOrders)} onClick={() => onOpen({kind: "orders"})}/>,
    work,
    stockDiff > 0 && <Item key="stock" icon={GitCompareArrows} label="Stok farkı" note={"Fark görülen ürün kodu" + (storeNote ? " · " + storeNote : "")} value={countText(stockDiff)} onClick={() => onOpen({kind: "stock"})}/>,
    lowStock !== undefined && lowStock !== 0 && <Item key="low" icon={Gauge} label="Tükenmek üzere" note="Tükendi veya 7 gün içinde bitecek fiziki ürün" value={lowStock === null ? "…" : countText(lowStock)}
      onClick={() => onOpen({kind: "coverage", filter: "declining"})}/>,
    s ? s.loss.rows > 0 && <Item key="loss" icon={TrendingDown} label="Zarar eden satış satırı" onClick={lines("loss")} value={countText(s.loss.rows)}
      note={<>{money(s.loss.amount, currency)}{s.loss.estimated ? <> · <span className="sales-line-badge">{countText(s.loss.estimated)} tahmini</span></> : null}</>}/>
      : <li key="loss"><Problem finance={finance}/></li>,
    ...(rules ?? []).map(r => <RuleItem key={r.kind} rule={r} onOpen={onOpen}/>),
  ].filter(Boolean);
  return <section className="cockpit" aria-label="Genel bakış kokpiti">
    <article className="panel cockpit-area cockpit-profit" aria-labelledby="cockpit-profit-title">
      <div className="cockpit-head"><span className="cockpit-icon" aria-hidden="true"><Wallet size={18}/></span>
        <div><h2 id="cockpit-profit-title">Net kâr</h2><p>{period} · {currency} · KDV hariç{demo ? " · Örnek veri" : ""}</p></div></div>
      {profit ? <button type="button" className="cockpit-profit-card" onClick={lines("coverage")}
        aria-label={"Net kâr " + (profit.amount === null ? "hesaplanamadı" : money(profit.amount, currency)) + ", satış satırlarını aç"}>
        <strong className={profit.amount === null ? "" : signClass(profit.amount)} data-cockpit="profit">{profit.amount === null ? "—" : money(profit.amount, currency)}</strong>
        <span className="cockpit-coverage" data-cockpit="coverage">{countText(profit.computed)} / {countText(profit.total)} satır hesaplandı
          {profit.estimated ? <> · <span className="sales-line-badge">{countText(profit.estimated)} tahmini</span></> : null}</span>
        <progress value={profit.computed} max={Math.max(profit.total, 1)} aria-hidden="true"/>
        <span className="cockpit-link">Satış satırlarını aç <ChevronRight size={15} aria-hidden="true"/></span>
      </button> : <Problem finance={finance} onRetry={onRetry}/>}
    </article>
    <article className="panel cockpit-area cockpit-todo" aria-labelledby="cockpit-todo-title">
      <div className="cockpit-head"><span className="cockpit-icon" aria-hidden="true"><ClipboardCheck size={18}/></span>
        <div><h2 id="cockpit-todo-title">Bugün yapılacaklar</h2><p>Bekleyen işler ve dikkat isteyen kayıtlar</p></div></div>
      {scope}
      {/* #85: sayısı 0 olan madde gizli; okunuyor ("…") ve okunamayan madde gizlenmez. Hepsi 0 ise boş durum. */}
      {todo.length ? <ul className="cockpit-list">{todo}</ul>
        : <p className="cockpit-empty" data-cockpit="todo-empty"><CircleCheck size={17} aria-hidden="true"/>Bugün acil iş yok</p>}
    </article>
    <article className="panel cockpit-area cockpit-missing" aria-labelledby="cockpit-missing-title">
      <div className="cockpit-head"><span className="cockpit-icon" aria-hidden="true"><CircleAlert size={18}/></span>
        <div><h2 id="cockpit-missing-title">Eksik giderler</h2>
          <p>{s ? <button type="button" className="text-btn cockpit-missing-all" onClick={lines("missing")}>{countText(s.missing.rows)} satırda gider eksik</button> : "Gideri tamamlanacak satış satırları"}</p></div></div>
      {s ? <ul className="cockpit-list">{(["cost", "shipping", "commission"] as const).map(kind =>
        <Item key={kind} icon={expenseIcons[kind]} label={expenseNames[kind]} note={s.missing[kind] ? "Satırları aç ve tamamla" : "Eksik yok"}
          value={countText(s.missing[kind])} onClick={lines(expenseFocus[kind])}/>)}</ul> : <Problem finance={finance}/>}
    </article>
  </section>;
}
