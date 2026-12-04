// Girişsiz, salt okunur statik demo (#35): Ürünler ve stok, Piyasa Analizi ve Ürün kârlılığı. PR #34'ün örnek
// kataloğu, fiziki kartları, yerel teklifleri ve kârlılık girdileri tarayıcı belleğinde kullanılır. Canlı istemci
// (`app/market-client.ts`) verilmez; kayıt, bağlantı, stok senkronu ve giriş akışı yoktur.
import { useEffect, useMemo, useState } from "react";
import { Boxes, Calculator, ChartNoAxesCombined, ChevronRight, FlaskConical, PanelLeft } from "lucide-react";
import type { StockFilter } from "@/lib/commerce/inventory";
import type { Product } from "@/lib/commerce/model";
import { exampleCatalog, exampleProfitRecords, exampleScenarioData, exampleWorkspace } from "@/lib/commerce/demo";
import { Brand } from "@/app/panel-ui";
import { Inventory } from "@/app/inventory";
import MarketAnalysis from "@/app/market-analysis";
import { ProfitReport } from "@/app/profit/report";

export type DemoView = "urunler" | "piyasa" | "karlilik";
export const demoViews: {id: DemoView; label: string; title: string; text: string; icon: typeof Boxes}[] = [
  {id: "urunler", label: "Ürünler ve stok", title: "Ürünler ve stok", text: "Örnek mağaza ilanları, fiziki sayım, birim alış maliyeti, stok değeri ve stok satış senaryosu.", icon: Boxes},
  {id: "piyasa", label: "Piyasa Analizi", title: "Piyasa Analizi", text: "Örnek ürünler için yerel teklifler, fiyat ve kâr önerisi ile yeniden alım senaryosu.", icon: ChartNoAxesCombined},
  {id: "karlilik", label: "Ürün kârlılığı", title: "Ürün kârlılığı", text: "Örnek kârlılık girdileriyle salt okunur rapor.", icon: Calculator},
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

  return <div className="shell demo-shell">
    <a className="skip" href="#main" onClick={e => { e.preventDefault(); document.getElementById("main")?.focus(); }}>İçeriğe geç</a>
    <aside className="sidebar">
      <span className="brand-link"><Brand/></span>
      <div className="nav-title">DEMO</div>
      <nav aria-label="Demo menüsü">{demoViews.map(v => <a key={v.id} className={view === v.id ? "nav-link active" : "nav-link"} aria-current={view === v.id ? "page" : undefined}
        href={"#" + v.id} onClick={e => { e.preventDefault(); go(v.id); }}><v.icon size={19}/><span>{v.label}</span></a>)}</nav>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="crumb"><PanelLeft size={18}/><span>Demo</span><ChevronRight size={13}/><strong>{page.label}</strong></div>
        <div className="mode demo demo-badge" role="note"><FlaskConical size={15}/> Demo · örnek veriler · kayıt yapılmaz</div>
      </header>
      <main id="main" tabIndex={-1}>
        <div className="heading"><div><h1>{page.title}</h1><p>{page.text}</p></div></div>
        {view === "urunler" && <Inventory connections={[]} example={[...workspace.listings, ...workspace.physical]} direct={[]} demo
          exampleNote="Bu demo yalnızca örnek verilerle çalışır: fiziki sayım, birim alış maliyeti ve stok değeri temsilidir; kayıt yapılmaz, mağaza bağlantısı ve stok senkronu yoktur."
          filter={stockFilter} setFilter={setStockFilter} busy={null} onSync={noop}
          onAnalyze={() => go("karlilik")} onMarket={p => { setRequest(p); go("piyasa"); }} scenario={scenario} now={now}/>}
        {view === "piyasa" && <MarketAnalysis example signedIn={false} catalog={catalog} physical={workspace.physical}
          request={request} clearRequest={() => setRequest(null)}/>}
        {view === "karlilik" && <ProfitReport records={records} example currency={currency} onCurrency={setCurrency}/>}
      </main>
    </div>
  </div>;
}
