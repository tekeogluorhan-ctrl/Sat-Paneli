// Girişsiz, salt okunur statik demo (#35): Genel Bakış kokpiti (#46), Ürünler ve stok, Piyasa Analizi ve Ürün kârlılığı. PR #34'ün örnek
// kataloğu, fiziki kartları, yerel teklifleri ve kârlılık girdileri tarayıcı belleğinde kullanılır. Yönetim Raporu →
// Satış Satırları (#44) panelle aynı tablo bileşenini örnek satırlarla gösterir; sipariş detayı istemcisiz açılır. Canlı istemci
// (`app/market-client.ts`) verilmez; kayıt, bağlantı, stok senkronu ve giriş akışı yoktur.
import { useEffect, useMemo, useState } from "react";
import { Boxes, Calculator, ChartNoAxesCombined, ChevronRight, FlaskConical, LayoutGrid, ListOrdered, PanelLeft } from "lucide-react";
import { stockDiffCount, type StockFilter } from "@/lib/commerce/inventory";
import type { Order, Product } from "@/lib/commerce/model";
import { exampleCatalog, exampleProfitRecords, exampleScenarioData, exampleWorkspace } from "@/lib/commerce/demo";
import { Brand } from "@/app/panel-ui";
import { Inventory } from "@/app/inventory";
import MarketAnalysis from "@/app/market-analysis";
import { ProfitReport } from "@/app/profit/report";
import { SalesLines, type SalesLinesInitial } from "@/app/management/sales-lines";
import { Cockpit, type CockpitTarget } from "@/app/cockpit";
import { OrderDetailView } from "@/app/order-detail-view";
import { istanbulDate, type Shipment } from "@/lib/commerce/management";
import { cockpitSummary, salesLineRange, salesLineReport, salesLinesDemo } from "@/lib/commerce/sales-lines";
import { dateTime, since } from "@/lib/commerce/model";
import { calculateOrderCharges, calculateOrderProfits, orderProfitKey } from "@/lib/commerce/order-profit";

export type DemoView = "genel" | "urunler" | "piyasa" | "karlilik" | "yonetim";
export const demoViews: {id: DemoView; label: string; title: string; text: string; icon: typeof Boxes}[] = [
  {id: "genel", label: "Genel bakış", title: "Genel bakış", text: "Örnek siparişlerin net kârı, bugün yapılacaklar ve eksik giderler. Her sayı ilgili örnek listeyi açar.", icon: LayoutGrid},
  {id: "urunler", label: "Ürünler ve stok", title: "Ürünler ve stok", text: "Örnek mağaza ilanları, fiziki sayım, birim alış maliyeti, stok değeri ve stok satış senaryosu.", icon: Boxes},
  {id: "piyasa", label: "Piyasa Analizi", title: "Piyasa Analizi", text: "Örnek ürünler için yerel teklifler, fiyat ve kâr önerisi ile yeniden alım senaryosu.", icon: ChartNoAxesCombined},
  {id: "karlilik", label: "Ürün kârlılığı", title: "Ürün kârlılığı", text: "Örnek kârlılık girdileriyle salt okunur rapor.", icon: Calculator},
  {id: "yonetim", label: "Yönetim Raporu", title: "Yönetim Raporu · Satış satırları", text: "Örnek siparişlerin ürün satırları: maliyet, komisyon, satıcı kargo payı ve net kâr/zarar.", icon: ListOrdered},
];
const viewOf = (hash: string): DemoView => (demoViews.find(v => "#" + v.id === hash)?.id ?? "urunler");
const noop = () => {};

export default function DemoApp() {
  const [now] = useState(() => Date.now());
  const workspace = useMemo(() => exampleWorkspace(now), [now]);
  const catalog = useMemo(() => exampleCatalog(workspace), [workspace]);
  const records = useMemo(() => exampleProfitRecords(catalog), [catalog]);
  // Stok satış senaryosu (#38): örnek kayıtlar tarayıcıda; canlı istemci verilmez.
  const scenario = useMemo(() => ({status: "ready" as const, data: exampleScenarioData(catalog)}), [catalog]);
  const [view, setView] = useState<DemoView>(() => typeof window === "undefined" ? "urunler" : viewOf(window.location.hash));
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const [request, setRequest] = useState<Product | null>(null);
  const [currency, setCurrency] = useState("TRY");
  // Satış satırları (#44): yerel örnek veri ve örnek komisyon kuralları; canlı istek yok.
  const sales = useMemo(() => salesLinesDemo(now), [now]);
  const [opened, setOpened] = useState<Shipment | null>(null);
  // Genel Bakış kokpiti (#46): panelle aynı bileşen ve aynı hesap; son 7 gün, TRY. Tıklanan sayı örnek filtreli listeyi açar.
  const range = useMemo(() => ({start: istanbulDate(since(now, 7)), end: istanbulDate(now)}), [now]);
  const summary = useMemo(() => cockpitSummary(salesLineReport(sales), {...salesLineRange(range.start, range.end), currency: "TRY"}), [sales, range]);
  const stockDiff = useMemo(() => stockDiffCount([], [...workspace.listings, ...workspace.physical]), [workspace]);
  const [target, setTarget] = useState<(SalesLinesInitial & {nonce: number}) | null>(null);
  const orderMoney = useMemo(() => {
    const results = sales.shipments.flatMap(s => (s.lines ?? []).map(l => sales.commission(s, l))).filter(r => r !== undefined);
    const profits = calculateOrderProfits(sales.shipments, sales.products, sales.entries, results);
    const charges = calculateOrderCharges(sales.shipments, sales.products, sales.entries, results);
    return (o: Order) => ({profit: profits[orderProfitKey(o)], charges: charges[orderProfitKey(o)]});
  }, [sales]);
  useEffect(() => {
    const sync = () => setView(viewOf(window.location.hash));
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const go = (next: DemoView) => {
    if (window.location.hash.slice(1) !== next) window.history.pushState(null, "", "#" + next);
    setView(next);
    window.scrollTo({top: 0});
  };
  const page = demoViews.find(v => v.id === view)!;
  const openCockpit = (t: CockpitTarget) => {
    if (t.kind === "stock") { setStockFilter("diff"); go("urunler"); return; }
    setTarget({...range, currency: "TRY", focus: t.kind === "orders" ? "open" : t.focus, nonce: Date.now()});
    go("yonetim");
  };

  return <div className="shell demo-shell">
    <a className="skip" href="#main" onClick={e => { e.preventDefault(); document.getElementById("main")?.focus(); }}>İçeriğe geç</a>
    <aside className="sidebar">
      <span className="brand-link"><Brand/></span>
      <div className="nav-title">DEMO</div>
      <nav aria-label="Demo menüsü">{demoViews.map(v => <a key={v.id} className={view === v.id ? "nav-link active" : "nav-link"} aria-current={view === v.id ? "page" : undefined}
        href={"#" + v.id} onClick={e => { e.preventDefault(); setTarget(null); if (v.id === "urunler") setStockFilter("all"); go(v.id); }}><v.icon size={19}/><span>{v.label}</span></a>)}</nav>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="crumb"><PanelLeft size={18}/><span>Demo</span><ChevronRight size={13}/><strong>{page.label}</strong></div>
        <div className="mode demo demo-badge" role="note"><FlaskConical size={15}/> Demo · örnek veriler · kayıt yapılmaz</div>
      </header>
      <main id="main" tabIndex={-1}>
        <div className="heading"><div><h1>{page.title}</h1><p>{page.text}</p></div></div>
        {view === "genel" && <div className="view-stack">
          <p className="notice">Bu demo örnek verilerle çalışır: sayılar örnek siparişlerden hesaplanır; kayıt yapılmaz, mağaza bağlantısı yoktur.</p>
          <Cockpit finance={{status: "ready", summary}} currency="TRY" demo openOrders={summary.open.orders} stockDiff={stockDiff} onOpen={openCockpit}
            period={dateTime(since(now, 7), {day: "numeric", month: "short"}) + " – " + dateTime(now, {day: "numeric", month: "short"})}/>
        </div>}
        {view === "urunler" && <Inventory connections={[]} example={[...workspace.listings, ...workspace.physical]} direct={[]} demo
          exampleNote="Bu demo yalnızca örnek verilerle çalışır: fiziki sayım, birim alış maliyeti ve stok değeri temsilidir; kayıt yapılmaz, mağaza bağlantısı ve stok senkronu yoktur."
          filter={stockFilter} setFilter={setStockFilter} busy={null} onSync={noop}
          onAnalyze={() => go("karlilik")} onMarket={p => { setRequest(p); go("piyasa"); }} scenario={scenario} now={now}/>}
        {view === "piyasa" && <MarketAnalysis example signedIn={false} catalog={catalog} physical={workspace.physical}
          request={request} clearRequest={() => setRequest(null)}/>}
        {view === "karlilik" && <ProfitReport records={records} example currency={currency} onCurrency={setCurrency}/>}
        {view === "yonetim" && <div className="view-stack management-view">
          <p className="notice">Bu demo örnek verilerle çalışır: maliyet, kargo ve komisyon kayıtları temsilidir; kayıt yapılmaz, mağaza bağlantısı yoktur.</p>
          <SalesLines key={target?.nonce ?? 0} input={sales} now={now} demo onOpen={setOpened} initial={target ?? undefined}
            warnings={["Örnek aktarım son 14 günü kapsar; daha eski satışlar tabloda yer almaz."]}/>
        </div>}
        {opened && <OrderDetailView o={opened} close={() => setOpened(null)}
          parts={sales.shipments.filter(o => o.channel === opened.channel && o.account === opened.account && o.number === opened.number)
            .map(o => ({order: o, ...orderMoney(o)}))}/>}
      </main>
    </div>
  </div>;
}
