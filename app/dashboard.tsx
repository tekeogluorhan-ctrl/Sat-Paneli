"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid, ShoppingBag, Boxes, PackagePlus, Calculator, ChartNoAxesCombined, Cable, PanelLeft, ChevronRight, Menu, CalendarDays, Plus, Store, FlaskConical, Percent, CircleAlert, CircleCheck, Info, X, Banknote, Search, ShieldCheck, Wallet } from "lucide-react";
import { type Connected, type Order, type Product, type SalesChannel, names, dateTime, since, storeKey } from "@/lib/commerce/model";
import type { StockFilter } from "@/lib/commerce/inventory";
import { activeProducts, applySharedStock, type DirectCommand, type DirectPanel } from "@/lib/commerce/direct-sale";
import { reloadPanelStock } from "@/lib/commerce/cancel-sync-flow";
import { carriedRequest, demoData, demoMode, exampleCatalog as exampleMarketCatalog, exampleScenarioData, exampleWorkspace } from "@/lib/commerce/demo";
import { productTabFromHash, siteName, viewFromLocation, type ProductTab } from "@/lib/site-name";
import { ProductTabs } from "./product-tabs";
import ProductStructure from "./product-structure";
import { writtenRevision, type SaveSupply } from "./supply-dialog";
import { Brand, Select, type View, type OrderFilter } from "./panel-ui";
import { Overview, Freshness } from "./overview";
import { Cockpit, type CockpitFinance, type CockpitTarget } from "./cockpit";
import { useReportData } from "./management/report-data";
import { istanbulDate } from "@/lib/commerce/management";
import { cockpitSummary, panelReportInput, reportReadiness, salesLineRange, salesLineReport } from "@/lib/commerce/sales-lines";
import { OrderDetail, Orders, Recent } from "./records";
import { Inventory } from "./inventory";
import type { ScenarioSource } from "./stock-scenario";
import DirectSales, { PhysicalInventory, type Sell } from "./direct-sales";
import Payables from "./payables";
import { OrderPeriodControls, OrderPeriodNotice } from "./order-period-ui";
import { useOrderHistory } from "./order-history";
import { defaultOrderPeriod, orderYears, periodOrders, resolveOrderPeriod, type OrderPeriod } from "@/lib/commerce/order-period";
import { CardInUseError } from "./product-archive";
import { MovementsDialog, StockChangedError, StockLinksContext, type StockLinks } from "./stock-ledger-ui";
import Purchases, { type PurchaseTarget } from "./purchases";
import { Channels, type ConnectionAction, type ConnectOptions } from "./channel-settings";
import ManagementTab, { type ManagementTarget } from "./management/tab";
import CommissionsTab from "./commissions/tab";
import ProfitTab, {type AnalyzeRequest} from "./profit/tab";
import MarketAnalysis from "./market-analysis";
import SalePrices, { type SavePrice } from "./sale-prices";
import type { ImportStock } from "./stock-import";
import { PanelClientProvider, type PanelClient } from "./panel-client";
import MembersTab from "./members-tab";
import { allows, ownerView, type AccessView } from "@/lib/commerce/access";
import { useHistory } from "./management/history-data";
import StockCoverageSection, { type CoverageFilter, type CoverageSource } from "./stock-coverage";
import ReplacementSection from "./replacement";
import { cashForecast, cashLookback, periodCoverage, presetPeriods, returnAnalysis, setupChecklist, stockCoverage, todoRules, type SetupStepId } from "@/lib/commerce/insights";
import { SetupCard } from "./setup";
import { StoreFilter, StoreStatus, WorkItems, type WorkSource, type WorkTarget } from "./today";
import { scopeOf, storeHealth, storeScopes, todayWork } from "@/lib/commerce/today";
import { useFulfillment } from "./fulfillment";
import { orderProfitKey } from "@/lib/commerce/order-profit";
import type { OrderOpenRequest } from "./records";
import type { StockSyncStatus } from "@/lib/commerce/stock-sync-model";
import type { BusinessExpense } from "@/lib/commerce/expenses";
import type { PayoutTerm } from "@/lib/commerce/payout";

const nav=[
  {id:"ozet",label:"Genel bakış",icon:LayoutGrid}, {id:"siparisler",label:"Siparişler",icon:ShoppingBag},
  {id:"dogrudan-satis",label:"Doğrudan satış",icon:Banknote}, {id:"satin-alma",label:"Satın alma",icon:PackagePlus},
  {id:"cari",label:"Cari İşlemler",icon:Wallet},
  {id:"urunler",label:"Ürünler ve stok",icon:Boxes}, {id:"karlilik",label:"Fiyat ve maliyet planı",icon:Calculator}, {id:"piyasa",label:"Piyasa Analizi",icon:Search}, {id:"yonetim",label:"Yönetim raporu",icon:ChartNoAxesCombined}, {id:"komisyonlar",label:"Komisyon oranları",icon:Percent}, {id:"kanallar",label:"Bağlantılar",icon:Cable}, {id:"kullanicilar",label:"Kullanıcılar ve Yetkiler",icon:ShieldCheck},
] as const;
// Telefon alt menüsü (#89): 640 px altında yan menü yerine sabit alt çubuk. Aynı `nav` listesinden üretilir: dört ana sekme kısa adla,
// kalanlar "Diğer" menüsünde. Masaüstü düzeni değişmez.
const phoneMain: Partial<Record<View,string>> = {ozet:"Özet",siparisler:"Siparişler",urunler:"Ürünler",yonetim:"Rapor"};
// #127: menü, telefon menüsü ve doğrudan sekme bağlantıları erişimdeki görünür bölümlerle sınırlıdır (`navFor`).
const headings: Record<View,[string,string]> = {
  ozet:["Satış özeti","Satış performansınızı ve işlem bekleyen siparişleri takip edin."],
  siparisler:["Siparişler","Tüm satış kanallarındaki siparişleri ve paket durumlarını inceleyin."],
  "dogrudan-satis":["Doğrudan satış","Elden teslim ettiğiniz ürünlerin satışını ve stok düşümünü kaydedin."],
  "satin-alma":["Satın alma","Alış faturasını taslağa alın, kontrol edin ve tek onayla stoğa dahil edin."],
  cari:["Cari İşlemler","Satıcı borçlarını, fatura vadelerini ve yaptığınız ödemeleri izleyin."],
  urunler:["Ürünler ve stok","Mağazalarınızın ürünlerini, stoklarını ve satış fiyatlarını izleyin."],
  karlilik:["Fiyat ve maliyet planı","Planlanan satış fiyatı, birim maliyet ve analiz adediyle beklenen kârı hesaplayın. Gerçekleşen kâr Yönetim raporundadır."],
  piyasa:["Piyasa Analizi","Bir ürünü arayın; Türkiye’deki pazaryeri ve mağaza tekliflerini kargo dahil toplamla karşılaştırın."],
  yonetim:["Yönetim raporu","En çok satan ürünleri, sipariş kârlılığını ve son katalog durumunu inceleyin."],
  komisyonlar:["Komisyon oranları","Mağaza ve kategori bazında komisyon kurallarını yönet."],
  kanallar:["Mağaza bağlantıları","Pazaryerinizi ve e-ticaret mağazanızı panele bağlayın."],
  kullanicilar:["Kullanıcılar ve Yetkiler","Ekip üyelerini e-postayla ekleyin; her bölüm için erişim, görüntüleme veya yazma yetkisi verin."],
};
/** Bölüm bu erişimde açık mı: Kullanıcılar ve Yetkiler yalnız sahibe (ve üye istemcisi olan üretim paneline). */
const opens=(access:AccessView,client:PanelClient,v:View)=>v==="kullanicilar"?access.role==="owner"&&!!client.members:allows(access,v);
const ownerAccess=ownerView();
export const navFor=(access:AccessView,client:PanelClient)=>nav.filter(n=>opens(access,client,n.id));
/**
 * Statik demo (#48): aynı panel, bellekteki örnek çalışma alanı istemcisiyle. Yalnızca demo işareti, ortak geçicilik
 * bildirimi, eski demo bağlantıları (`#genel`) ve örnek mağaza seçimi farklıdır; ekranlar ve hesaplar üretimle aynıdır.
 */
export type Sandbox = {badge:string;notice:string;aliases:Record<string,View>};
export default function Dashboard({client,connect,initial,initialError,initialDirect,initialDirectError,directSignInUrl,marketSignInUrl,channelSignInUrl,profitSignInUrl,signedIn,initialTime,sandbox,access=ownerAccess}:{
  client:PanelClient;connect:ConnectOptions;initial:Connected[];initialError:string;initialDirect:DirectPanel;initialDirectError:string;
  directSignInUrl:string;marketSignInUrl:string;channelSignInUrl:string;profitSignInUrl:string;signedIn:boolean;initialTime:number;sandbox?:Sandbox;
  /** #127: sunucunun çözdüğü erişim (rol ve sekme yetkileri). Verilmezse sahip (statik demo). */
  access?:AccessView;
}) {
  const visibleNav=useMemo(()=>navFor(access,client),[access,client]);
  const can=(v:View)=>visibleNav.some(n=>n.id===v);
  const firstView:View=visibleNav[0]?.id??"ozet";
  const phoneTabs=visibleNav.filter(n=>n.id in phoneMain), phoneMore=visibleNav.filter(n=>!(n.id in phoneMain));
  const [connected,setConnected]=useState(initial),[page,setPage]=useState<View>(firstView),[now,setNow]=useState(initialTime);
  const [productTab,setProductTab]=useState<ProductTab>("envanter");
  const [moreOpen,setMoreOpen]=useState(false);const moreButton=useRef<HTMLButtonElement>(null);
  // "Diğer" menüsü dışarı dokunulunca kapanır (#89).
  useEffect(()=>{if(!moreOpen)return;const close=(e:PointerEvent)=>{if(!(e.target as Element|null)?.closest?.(".phone-nav"))setMoreOpen(false);};
    document.addEventListener("pointerdown",close);return ()=>document.removeEventListener("pointerdown",close);},[moreOpen]);
  const [direct,setDirect]=useState(initialDirect),[directProblem,setDirectProblem]=useState(initialDirectError);
  const [period,setPeriod]=useState(7),[chosenCode,setCode]=useState("TRY"),[filter,setFilter]=useState<OrderFilter>("all"),[stockFilter,setStockFilter]=useState<StockFilter>("all"),[channel,setChannel]=useState<SalesChannel|"all">("all");
  const [detail,setDetail]=useState<Order|null>(null),[initialProblem,setInitialProblem]=useState(initialError),[message,setMessage]=useState(""),[problem,setProblem]=useState("");
  const [busy,setBusy]=useState<string|null>(null), lock=useRef(false);
  // Doğrudan satış verisinin sırası (#98 inceleme 4873690805): okumalar başlarken, yazmalar uygulanırken damga alır; yanıt
  // yalnız son uygulanandan yeniyse uygulanır. Kayıttan önce başlamış periyodik okuma kaydedilen değeri geri almaz.
  const directClock=useRef(0),directApplied=useRef(0);
  const applyDirect=useCallback((panel:DirectPanel,stamp=++directClock.current)=>{
    if(stamp<=directApplied.current)return false;
    directApplied.current=stamp;setDirect(panel);setDirectProblem("");return true;
  },[]);
  const [analysisRequest,setAnalysisRequest]=useState<AnalyzeRequest|null>(null);
  const clearAnalysisRequest=useCallback(()=>setAnalysisRequest(null),[]);
  const [marketRequest,setMarketRequest]=useState<Product|null>(null);
  const clearMarketRequest=useCallback(()=>setMarketRequest(null),[]);
  // Örnekler yalnızca kayıtları okunmuş ve gerçek kaydı olmayan hesapta; ilk bağlantı veya fiziki ürün kaydıyla anında kalkar.
  // #127: üye sahibin çalışma alanını görür; süzülmüş boş alanlar örnek veriyle doldurulmaz.
  const demo=access.role==="owner"&&demoMode({channelsError:initialProblem,directError:directProblem,connected,direct});
  useEffect(()=>{
    const read=()=>{
      const {hash,search}=window.location;
      const alias=sandbox?.aliases[hash.slice(1)];
      const asked=(alias??viewFromLocation(hash,search,nav.map(n=>n.id))) as View|null;
      // #127: doğrudan sekme bağlantısı da yetkiye bağlı; kapalı bölüm açılmaz, ilk açık bölüm gösterilir.
      if(asked&&!can(asked))setProblem("Bu bölüme erişim yetkiniz yok.");
      setPage(asked&&can(asked)?asked:firstView);setProductTab(productTabFromHash(hash));setDetail(null);
    };
    read(); window.addEventListener("hashchange",read); return()=>window.removeEventListener("hashchange",read);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- erişim oturum boyunca değişmez
  },[sandbox]);
  /** `sub`: bölümün alt yolu (ör. Yönetim raporu görünümü `satirlar` → `#yonetim/satirlar`, #68). */
  function go(v:View,sub?:string) {
    if(!can(v)){setProblem("Bu bölüme erişim yetkiniz yok.");return;}
    const hash=sub?v+"/"+sub:v;
    if (typeof window!=="undefined") {if(window.location.hash.slice(1)!==hash)window.location.hash=hash;window.scrollTo({top:0});}
    setPage(v);setProductTab(productTabFromHash("#"+hash));setDetail(null);
  }
  // #132: Siparişler ekranının mağaza seçimi ve Genel Bakış'tan gelen kayıt açma isteği.
  const [orderStore,setOrderStore]=useState("all"),[orderRequest,setOrderRequest]=useState<OrderOpenRequest|null>(null);
  const [inventoryFocus,setInventoryFocus]=useState<string|undefined>(undefined);
  // #140: Siparişler'in kendi dönemi var (Son 7/14 gün, Yıl, Özel aralık); Satış özetinin dönemine bağlı değildir. Genel Bakış'tan
  // gelen geçişte (kayıt veya iş açma) özetin son günleri kullanılır ki istenen kayıt listede bulunsun.
  const [orderPeriod,setOrderPeriod]=useState<OrderPeriod>(defaultOrderPeriod);
  function goOrders(f:OrderFilter="all",c?:SalesChannel,store="all",fromOverview=false){setFilter(f);setChannel(c||"all");setOrderStore(store);setOrderRequest(null);
    if(fromOverview)setOrderPeriod({kind:"days",days:period===14?14:7});go("siparisler");}
  function navGo(v:View){setReportTarget(null);if(v==="siparisler")goOrders();else {if(v==="urunler"){setStockFilter("all");setInventoryFocus(undefined);setCoverageOpen({filter:undefined,nonce:0});}go(v);}}
  const stocked=useMemo(()=>applySharedStock(connected,direct.storeStock),[connected,direct.storeStock]);
  // #145: arşivdeki kart yeni iş listelerine (fiyat, stok planı, tedarik, piyasa) girmez; geçmiş ve raporlar bütün kartları kullanır.
  const activeCards=useMemo(()=>activeProducts(direct.products),[direct.products]);
  // Envanter tablosunda arşivdeki kart yalnız elde stoğu veya aynı SKU'lu ilanı varken görünür ("Arşivde" etiketiyle).
  const inventoryCards=useMemo(()=>{
    const listed=new Set(stocked.flatMap(r=>r.products.map(p=>p.sku)));
    return direct.products.filter(p=>p.archivedAt==null||p.quantity>0||p.shortage>0||listed.has(p.sku));
  },[direct.products,stocked]);
  const data=useMemo(()=>demo?demoData(now):{
    orders:[...stocked.flatMap(r=>r.orders),...direct.orders],
    products:[...stocked.flatMap(r=>r.products),...activeCards],
    partial:stocked.some(r=>r.partial),
  },[demo,stocked,direct.orders,activeCards,now]);
  // Örnek ilanlar ve fiziki kartlar yalnızca bellekte; kayıt, sayım, maliyet veya stok senkronu akışlarına verilmez.
  const example=useMemo(()=>exampleWorkspace(now),[now]);
  const exampleCatalog=example.listings;
  // Piyasa Analizi gerçek hesaptaki gibi mağaza ilanlarını ve fiziki kartları birlikte seçtirir.
  const marketExamples=useMemo(()=>exampleMarketCatalog(example),[example]);
  // Stok satış senaryosu (#38): örnek hesapta bellekteki örnek kayıtlar; gerçek hesapta Ürünler ve stok her açıldığında
  // oturuma bağlı okuma uçlarından taze kayıtlar. Yazma yapılmaz.
  const exampleScenario=useMemo<ScenarioSource>(()=>({status:"ready",data:exampleScenarioData(marketExamples)}),[marketExamples]);
  const [liveScenario,setLiveScenario]=useState<ScenarioSource>({status:"loading"});
  useEffect(()=>{
    if(page!=="urunler"||demo||!signedIn)return;
    const controller=new AbortController();
    client.scenario(controller.signal).then(data=>setLiveScenario({status:"ready",data}),
      (e:unknown)=>{if(!controller.signal.aborted)setLiveScenario({status:"error",message:(e instanceof Error?e.message:"Senaryo verisi okunamadı.")+" Satış senaryosu hesaplanmadı."});});
    return()=>controller.abort();
  },[page,demo,signedIn,client]);
  const scenario:ScenarioSource=demo?exampleScenario:signedIn?liveScenario:{status:"unavailable",message:"Satış senaryosu için oturum açın."};
  const currencies=[...new Set([...data.orders.map(o=>o.currency),...data.products.map(p=>p.currency)])].sort();
  const code=currencies.includes(chosenCode)?chosenCode:(currencies[0]||"TRY");
  const rows=useMemo(()=>data.orders.filter(o=>o.at>=since(now,period)&&o.at<=now&&o.currency===code).sort((a,b)=>b.at-a.at),[data,now,period,code]);
  // #140: Siparişler kapsamı. Son günler panelin kayıtlarından; yıl/özel aralık kalıcı geçmişten + doğrudan satışlar. Liste, sayaç ve
  // CSV aynı `orderRows` kümesinden türer.
  const orderRange=useMemo(()=>resolveOrderPeriod(orderPeriod,now),[orderPeriod,now]);
  const orderHistory=useOrderHistory(client,page==="siparisler"&&!demo?orderRange.history:null,stocked);
  // #144 inceleme 4990985300: yıl/özel aralıkta para birimi seçenekleri dönem kaynağından da gelir; yalnız arşivde kalan para birimi
  // (ör. güncel veride TRY, Mart arşivinde USD) seçilebilir ve liste/sayaç/CSV aynı kümeyi kullanır.
  const orderSource=useMemo(()=>!orderRange.period?[]:(!orderRange.history||demo)?data.orders
    :orderHistory.status==="ready"?[...orderHistory.orders,...direct.orders]:[],[orderRange,demo,data.orders,orderHistory,direct.orders]);
  const orderCurrencies=useMemo(()=>{
    const p=orderRange.period;
    return [...new Set([...currencies,...orderSource.filter(o=>p&&o.at>=p.start&&o.at<p.end).map(o=>o.currency)])].sort();
  },[currencies,orderSource,orderRange]);
  const orderCode=orderCurrencies.includes(chosenCode)?chosenCode:orderCurrencies.includes(code)?code:(orderCurrencies[0]||"TRY");
  const orderRows=useMemo(()=>orderRange.period?periodOrders(orderSource,orderRange.period,orderCode):[],[orderRange,orderSource,orderCode]);
  const orderCoverage=orderRange.history&&orderRange.period&&orderHistory.status==="ready"
    ?{...periodCoverage(orderRange.period,stocked.map(c=>({channel:c.channel,label:c.label})),orderHistory.windows,now),limit:orderHistory.partial}:null;
  // Genel Bakış kokpiti (#46). Finansal alanlar Yönetim Raporu ile aynı rapor verisini ve Satış Satırları hesabını kullanır.
  // Açılış salt okunurdur (`view=cockpit`); kayıt sonrası aynı veri hem kokpiti hem listeyi günceller.
  const report=useReportData(client);
  const [reportTarget,setReportTarget]=useState<ManagementTarget|null>(null);
  const reportNeeded=signedIn&&!demo&&stocked.length>0;
  const {load:loadReport}=report;
  useEffect(()=>{if(page==="ozet"&&reportNeeded)loadReport("read");},[page,reportNeeded,stocked,loadReport]);
  const reportInput=useMemo(()=>panelReportInput({demo,now,connections:stocked,direct,entries:report.entries,commissions:report.commissions}),
    [demo,now,stocked,direct,report.entries,report.commissions]);
  const linesReport=useMemo(()=>salesLineReport(reportInput),[reportInput]);
  const cockpitRange={start:istanbulDate(since(now,period)),end:istanbulDate(now)};
  // Tutarlar yalnızca rapor yanıtı panelin elindeki mağaza aktarımlarıyla aynıysa gösterilir (#46).
  const readiness=reportReadiness({needed:reportNeeded,status:report.status,problem:report.problem,revisions:report.revisions,connections:stocked});
  const [staleTries,setStaleTries]=useState(0);
  // Mağaza kayıtlarını yenileme (salt okunur GET) başarısız olduysa arıza ve yeniden deneme gösterilir (PR #47 4800547935).
  const [refreshProblem,setRefreshProblem]=useState("");
  const staleFailed=readiness.state==="stale"&&staleTries>=2;
  const reportState=refreshProblem&&readiness.state!=="ready"?{state:"error" as const,message:refreshProblem}:
    staleFailed?{state:"error" as const,message:"Mağaza verileri ile rapor kayıtları farklı aktarımlara ait; tutarlar gösterilmiyor."}:
    readiness.state==="stale"?{state:"loading" as const}:readiness;
  const finance:CockpitFinance=reportState.state==="error"?{status:"error",message:reportState.message}:
    reportState.state!=="ready"?{status:"loading"}:
    {status:"ready",summary:cockpitSummary(linesReport,{...salesLineRange(cockpitRange.start,cockpitRange.end),currency:code})};
  // Stok yeterliliği (#53): son 30 günün salt okunur sipariş geçmişi; Genel Bakış ve Ürünler ve stok açıkken okunur.
  const coverageNeeded=signedIn&&!demo&&(page==="ozet"||page==="urunler");
  const coverageRange=coverageNeeded?{start:since(now,30),end:since(now,1)+86_400_000}:null;
  const coverageHistory=useHistory(client,coverageRange,stocked,direct);
  const coverage:CoverageSource=demo?{status:"unavailable",message:"Stok yeterliliği mağaza veya fiziki ürün kaydı eklendikten sonra satış geçmişiyle hesaplanır."}:
    !signedIn?{status:"unavailable",message:"Stok yeterliliği için oturum açın."}:
    coverageHistory.status==="error"?{status:"error",message:coverageHistory.message}:
    coverageHistory.status!=="ready"?{status:"loading"}:
    {status:"ready",coverage:stockCoverage({rows:coverageHistory.report.rows,cards:activeCards,stores:stocked,windows:coverageHistory.windows,now,partial:coverageHistory.partial})};
  const lowStock=coverage.status==="ready"?coverage.coverage.counts.out+coverage.coverage.counts.critical:null;
  // Bugün yapılacaklar kuralları (#72) ve Panel kurulumu (#73): Genel bakışta vade ve giderler salt okunur okunur; nakit
  // tahmini için geçmiş vade kadar geriden ayrıca okunur. Okunamayan kaynak null'dur: kuralı gösterilmez, kurulum adımı "Okunamadı".
  const rulesNeeded=signedIn&&!demo&&page==="ozet";
  const [ruleInputs,setRuleInputs]=useState<{terms:PayoutTerm[]|null;expenses:BusinessExpense[]|null}|null>(null);
  useEffect(()=>{
    if(!rulesNeeded)return;
    let live=true;
    Promise.all([
      client.payoutTerms().then(r=>r.ok&&Array.isArray(r.body.terms)?r.body.terms:null,()=>null),
      client.expenses().then(r=>r.ok&&Array.isArray(r.body.expenses)?r.body.expenses:null,()=>null),
    ]).then(([terms,expenses])=>{if(live)setRuleInputs({terms,expenses});});
    return()=>{live=false;};
  },[rulesNeeded,client]);
  const terms=ruleInputs?.terms??null,expenses=ruleInputs?.expenses??null;
  const cashHistory=useHistory(client,rulesNeeded&&terms?cashLookback(terms,now):null,stocked,direct);
  const rules=rulesNeeded?todoRules({
    cash:terms&&expenses&&cashHistory.status==="ready"?cashForecast({rows:cashHistory.report.rows,terms,expenses,
      stores:stocked.map(c=>({channel:c.channel,account:c.label})),currency:code,now}):null,
    coverage:coverage.status==="ready"?coverage.coverage:null,
    returns:coverageHistory.status==="ready"?returnAnalysis(coverageHistory.report.rows,presetPeriods("last-30",now).a,code):null,
  }):undefined;
  const setup=rulesNeeded&&ruleInputs&&coverage.status!=="loading"?setupChecklist({stores:connected,terms,expenses,
    cards:coverage.status==="ready"?coverage.coverage.items:null,month:istanbulDate(now).slice(0,7)}):null;
  function openSetup(id:SetupStepId){
    if(id==="store")navGo("kanallar");
    else if(id==="terms"){setReportTarget(null);go("yonetim","nakit");}
    else if(id==="expenses"){setReportTarget(null);go("yonetim","isletme");}
    else openCoverage();
  }
  // Stok yeterliliği süzgeci kokpitten taşınır (Sipariş ver, Atıl); her açılış bileşeni yeniden kurar.
  // #86: Stok planı sekmesinde açılır; süzgeç verilmezse bileşen varsayılanı seçer (öneri varsa Sipariş ver).
  const [coverageOpen,setCoverageOpen]=useState<{filter:CoverageFilter|undefined;nonce:number}>({filter:undefined,nonce:0});
  function openCoverage(filter?:CoverageFilter){
    setCoverageOpen({filter,nonce:Date.now()});go("urunler","stok-plani");
  }
  // #132: Bugün yapılacaklar mağaza kapsamı. Sayaçlar (hazırlanacak sipariş, fatura/takip eksiği, stok farkı) ve açılan
  // listeler aynı `todayWork` kalemlerinden; stok farkı Ürünler ve stok “Stok farkı” süzgeciyle aynı kapsamdan sayılır.
  const scopes=useMemo(()=>storeScopes(connected),[connected]);
  const [todayStoreRaw,setTodayStore]=useState("all");
  const todayStore=scopeOf(todayStoreRaw,scopes);
  const canOrders=can("siparisler");
  const todayRecords=useFulfillment(client.fulfillment,page==="ozet"&&!demo&&canOrders);
  // #132 inceleme 4988734617: son okumanın hatası eski veriden önce değerlendirilir. Önceki başarılı okumanın kayıtları hata
  // sonrası güncelmiş gibi sayılmaz; hata ve yeniden deneme görünür, sonraki başarılı okumada liste toparlanır.
  const workSource:WorkSource|null=demo?null:!client.fulfillment?null:!canOrders?"denied":todayRecords?.failed?"error":todayRecords?.data?"ready":"loading";
  const work=useMemo(()=>todayWork({orders:rows,data:workSource==="ready"?todayRecords?.data??null:null,store:todayStore,connections:stocked,
    example:demo?[...example.listings,...example.physical]:[],direct:direct.products}),[rows,workSource,todayRecords?.data,todayStore,stocked,demo,example,direct.products]);
  const syncAllowed=allows(access,"urunler")||allows(access,"kanallar");
  // #132 inceleme 4988734620: stok eşitleme sonucu Genel Bakış açıkken yeniden okunur (salt okunur durum). Arka planda süren
  // eşitleme (gönderiliyor, mağaza işliyor) varken kısa aralıkla, değilse Bağlantılar ekranındaki gibi 20 sn'de bir; böylece
  // mağaza yenilemesinden sonra gelen nihai "Eşitlendi" veya "Hata" sonucu ekrandan ayrılmadan görünür.
  const [syncRead,setSyncRead]=useState<{state:"loading"|"error"|"ready";status:StockSyncStatus|null}>({state:"loading",status:null});
  const syncStatus=useMemo(()=>syncAllowed?syncRead:{state:"denied" as const,status:null},[syncAllowed,syncRead]);
  const syncLive=page==="ozet"&&signedIn&&!demo&&connected.length>0&&syncAllowed;
  useEffect(()=>{
    if(!syncLive)return;
    const controller=new AbortController();
    let timer=0;
    const busy=(st:StockSyncStatus|null)=>!!st&&(st.running||st.stores.some(x=>x.state==="sending"||x.state==="pending"));
    async function update(){
      let next:StockSyncStatus|null=null;
      try{
        const r=await client.stockSync.read(controller.signal);
        if(controller.signal.aborted)return;
        if(r.ok&&Array.isArray(r.body.stores)){next=r.body;setSyncRead({state:"ready",status:r.body});}
        else setSyncRead(prev=>({state:"error",status:prev.status}));
      }catch{if(controller.signal.aborted)return;setSyncRead(prev=>({state:"error",status:prev.status}));}
      timer=window.setTimeout(()=>void update(),busy(next)?3_000:20_000);
    }
    void update();
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[syncLive,connected,client]);
  const health=useMemo(()=>storeHealth(connected,syncStatus.status?.stores??null).filter(h=>todayStore==="all"||h.scope.key===todayStore),[connected,syncStatus,todayStore]);
  const canRefresh=signedIn&&!demo&&allows(access,"kanallar","write");
  const stockDiff=work.stockDiff;
  function openWork(target:WorkTarget){
    const item=target.item;
    goOrders("all",undefined,storeKey(item.channel,item.account),true);
    setOrderRequest({key:orderProfitKey(item.order),focus:target.kind==="invoice"?{section:"invoice"}:{section:"package",pkg:target.item.pkg},nonce:Date.now()});
  }
  function openCockpit(target:CockpitTarget){
    if(target.kind==="orders"){
      // Tek kayıt varsa doğrudan o sipariş; değilse Siparişler seçili mağaza ve "Hazırlanacak" durumuyla.
      const single=work.open.single;
      goOrders("open",undefined,todayStore,true);
      if(single)setOrderRequest({key:orderProfitKey(single.order),nonce:Date.now()});
    }
    else if(target.kind==="stock"){setStockFilter("diff");setInventoryFocus(todayStore==="all"?undefined:todayStore);go("urunler");}
    else if(target.kind==="coverage")openCoverage(target.filter);
    // Kural maddeleri (#72): Nakit ve İadeler (Yüksek iade) ortak seçimin varsayılan dönemiyle, kokpitin para birimiyle açılır.
    else if(target.kind==="cash"){setReportTarget(null);go("yonetim","nakit"+(target.currency!=="TRY"?"?para="+target.currency:""));}
    else if(target.kind==="returns"){setReportTarget(null);go("yonetim","iadeler?kapsam=yuksek"+(target.currency!=="TRY"?"&para="+target.currency:""));}
    else {setReportTarget({...cockpitRange,currency:code,focus:target.focus,nonce:Date.now()});go("yonetim","satirlar");}
  }
  const activeIds=[...new Set(demo?data.orders.map(o=>o.channel):[...connected.map(r=>r.channel),...direct.orders.map(o=>o.channel)])];
  async function change(change:ConnectionAction) {
    const {channel:c,action}=change;
    const payload=change.action==="connect"?change:{channel:c,action:change.action,account:change.label,revision:change.revision};
    const account=change.action==="connect"?undefined:change.label;
    if(lock.current)return false;
    lock.current=true;setBusy(storeKey(c,account));setProblem("");setMessage("");
    try {
      const {ok,body:json}=await client.channels.act(payload);
      if(!ok||!Array.isArray(json.channels)||!json.panel)throw new Error(json.error||"İşlem tamamlanamadı.");
      setConnected(json.channels);applyDirect(json.panel);setNow(Date.now());setInitialProblem("");
      setMessage(names[c]+(account?" · "+account:"")+(action==="connect"?" mağazası bağlandı.":action==="sync"?" verileri yenilendi.":" bağlantısı kaldırıldı."));return true;
    } catch(e) {
      const problem=e instanceof Error?e.message:"İşlem tamamlanamadı.";setProblem(problem);
      await reloadStock();
      return false;
    } finally {lock.current=false;setBusy(null);}
  }
  /** Mağaza ve doğrudan satış kayıtlarını salt okunur yeniden okur. `stores`: mağaza listesi alındı; `direct`: güncel fiziki stok uygulandı. */
  const readStock=useCallback(()=>{
    const stamp=++directClock.current;
    return reloadPanelStock(client,{direct:panel=>applyDirect(panel,stamp),stores:channels=>{setConnected(channels);setInitialProblem("");}});
  },[client,applyDirect]);
  /**
   * Yalnız fiziki envanteri yeniden okur (#123): Ürün Yapısı'nda açılan veya adı değişen kart aynı oturumda envanterde ve
   * Stok ekle seçicisinde görünür. Okuma; yeniden deneme kart veya hareket yazmaz. Aynı damga kuralıyla eski yanıt yeni
   * kaydı geri almaz (daha yeni bir okuma/yazma uygulandıysa güncel veri zaten görünür, başarı sayılır).
   */
  const refreshDirect=useCallback(async():Promise<boolean>=>{
    const stamp=++directClock.current;
    try{
      const r=await client.direct.read();
      if(!r.ok||!r.body.panel)return false;
      applyDirect(r.body.panel,stamp);
      return true;
    }catch{return false;}
  },[client,applyDirect]);
  /** Mevcut sözleşme: mağaza listesi alınabildiyse true döner (fiziki stok okuması başarısızsa eski stok korunur). */
  const reloadStock=useCallback(async():Promise<boolean>=>(await readStock()).stores,[readStock]);
  /** İptal ekranı (#106 inceleme 4898262569): "Eşitlendi" için fiziki stok ve mağaza verisi birlikte okunup uygulanmış olmalı. */
  const reloadVerifiedStock=useCallback(async():Promise<boolean>=>{const r=await readStock();return r.stores&&r.direct;},[readStock]);
  // Aktarım uyuşmazlığında mağaza kayıtları salt okunur GET'lerle yenilenir; bağlantılar değişince rapor da yeniden okunur.
  // Sonsuz döngüye girmemek için en çok iki deneme; sonra arıza gösterilir.
  // Her uyuşmaz yanıt için en çok bir yenileme (aynı yanıtla tekrar tetiklenmez).
  const staleSeen=useRef<Record<string,string>|null>(null);
  // Yenileme sonucu beklenir: mağaza listesi alınamazsa (ör. 503) tutarlar kapalı kalır, arıza ve yeniden deneme gösterilir.
  const refreshStores=useCallback(async()=>{
    setRefreshProblem("");
    if(!await reloadStock())setRefreshProblem("Mağaza verileri yenilenemedi; tutarlar tutarlı veri gelene kadar gösterilmiyor.");
  },[reloadStock]);
  useEffect(()=>{
    if(readiness.state==="ready"){staleSeen.current=null;if(staleTries)setStaleTries(0);if(refreshProblem)setRefreshProblem("");return;}
    if(readiness.state!=="stale"||staleTries>=2||staleSeen.current===report.revisions)return;
    staleSeen.current=report.revisions;
    setStaleTries(n=>n+1);void refreshStores();
  },[readiness.state,staleTries,refreshStores,report.revisions,refreshProblem]);
  // Kullanıcının yeniden denemesi: deneme sayısı sıfırlanır, mağaza kayıtları ve (bağlantılar değişince) rapor yeniden okunur.
  const refreshReport=useCallback(()=>{setStaleTries(0);void refreshStores();},[refreshStores]);
  useEffect(()=>{
    if(!signedIn||!["dogrudan-satis","urunler","kanallar"].includes(page))return;
    const timer=window.setInterval(()=>{
      if(!lock.current&&document.visibilityState==="visible")void reloadStock();
    },30_000);
    return ()=>window.clearInterval(timer);
  },[signedIn,page,reloadStock]);
  async function saveDirect(command:DirectCommand) {
    const {panel,saleId}=await saveDirectPanel(command);
    return panel.orders.find(order=>order.id===saleId);
  }
  /** #136: fiziki envanterden satış; mağaza eşitlemesi sunucunun isteği aldığı andan sonraki sonuçlarla izlenir. */
  const sellDirect:Sell=async command=>{
    const {panel,saleId,syncFrom}=await saveDirectPanel(command);
    const order=panel.orders.find(order=>order.id===saleId);
    return order&&syncFrom!==undefined?{order,syncFrom}:undefined;
  };
  /**
   * Tedarik bilgisi (#86): tek komut; revizyonu pencere verir (açılış veya önceki adımın yanıtı), en yeni kart revizyonu
   * kullanılmaz (#86 inceleme 7579081739). Sıralama ve yeniden deneme `writeSupply` içinde.
   */
  const saveSupply:SaveSupply=async command=>writtenRevision(await saveDirectPanel(command));
  /** Satış fiyatım (#98): tek komut; yanıt bu yazmanın revizyonunu taşır. */
  const savePrice:SavePrice=async command=>writtenRevision(await saveDirectPanel(command));
  /**
   * Excel'den stok yükleme (#100): planın bir parçası. Yanıt alınamazsa (ağ hatası veya sunucu hatası) parçanın durumu
   * belirsizdir; istemci aynı planla yeniden dener ve sunucu önceki denemede yazılmış satırı tekrarlamaz. 4xx: parça işlenmedi.
   */
  const importStock:ImportStock=async rows=>{
    if(lock.current)return {kind:"rejected",error:"Başka bir işlem sürüyor. Biraz sonra yeniden deneyin."};
    lock.current=true;
    try{
      let res;
      try{res=await client.direct.save({action:"import-stock",rows});}
      catch{return {kind:"unknown",error:"Bağlantı kesildi."};}
      const reply=res.body;
      if(res.ok&&reply.panel&&Array.isArray(reply.imported)){applyDirect(reply.panel);return {kind:"done",results:reply.imported};}
      return {kind:res.status>=500?"unknown":"rejected",error:reply.error??"Stok yüklemesi kaydedilemedi."};
    }finally{lock.current=false;}
  };
  async function saveDirectPanel(command:DirectCommand) {
    if(lock.current)throw new Error("Başka bir işlem sürüyor. Biraz sonra tekrar deneyin.");
    lock.current=true;
    try{
      const res=await client.direct.save(command);
      const reply=res.body;
      if(!res.ok||!reply.panel){
        if(res.status===409){
          if(reply.panel)applyDirect(reply.panel);else await reloadStock();
          // Stok önizlemesi değişti (#112): pencere güncel bakiyeyle yeniden onay ister.
          if(reply.blockers)throw new CardInUseError(reply.error??"Bu kart silinemez.",reply.blockers);
          if(reply.current)throw new StockChangedError(reply.error??"Stok değişti.",reply.current);
        }
        throw new Error(reply.error??"Kayıt doğrulanamadı. Aynı formu tekrar gönderin.");
      }
      const order=reply.panel.orders.find(order=>order.id===reply.saleId);
      applyDirect(reply.panel);setNow(Math.max(Date.now(),order?.at??0));
      return {panel:reply.panel,saleId:reply.saleId,revision:reply.revision,syncFrom:reply.syncFrom};
    }finally{lock.current=false;}
  }
  // Stok hareketi ↔ sipariş bağlantıları (#112): hareketler penceresi, siparişten karta ve karttan siparişe.
  const [movementsFor,setMovementsFor]=useState<string|null>(null);
  const [purchaseTarget,setPurchaseTarget]=useState<PurchaseTarget>({tab:"yeni",nonce:0});
  const stockLinks=useMemo<StockLinks>(()=>({summary:direct.stock,products:direct.products,
    client:signedIn?{save:saveDirectPanel,
      movements:client.direct.movements?async(id,before)=>{const r=await client.direct.movements!(id,before);
        if(!r.ok||!r.body.items)throw new Error(r.body.error??"Hareketler yüklenemedi.");return {items:r.body.items,next:r.body.next??null};}:undefined,
      simulate:client.direct.simulate?async(id,opening)=>{const r=await client.direct.simulate!(id,opening);
        if(!r.ok||!r.body.exits)throw new Error(r.body.error??"Önizleme alınamadı.");return r.body;}:undefined}:null,
    openMovements:id=>setMovementsFor(id),
    openPurchases:client.purchases&&signedIn?id=>{setMovementsFor(null);setPurchaseTarget(t=>({tab:"gecmis",product:id,nonce:t.nonce+1}));go("satin-alma","gecmis");}:undefined,
    openInvoice:client.purchases&&signedIn?id=>{setMovementsFor(null);setPurchaseTarget(t=>({tab:"yeni",invoice:id,nonce:t.nonce+1}));go("satin-alma");}:undefined,
    openOrder:(channel,account,ref)=>{
      const found=data.orders.find(o=>channel==="manual"?o.channel==="manual"&&o.id===ref:o.channel===channel&&o.account===account&&o.number===ref);
      if(found){setMovementsFor(null);setDetail(found);}
    }}),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- saveDirectPanel her çizimde aynı kilitle çalışır
  [direct,signedIn,client,data.orders]);
  const movementsProduct=movementsFor?direct.products.find(p=>p.id===movementsFor):undefined;
  // Açık detay güncel kaydı gösterir (#106: iptal sonrası aynı pencerede durum güncellenir).
  const shownDetail=detail&&(data.orders.find(o=>o.channel===detail.channel&&o.account===detail.account&&o.id===detail.id)??detail);
  const dated=page==="siparisler"||page==="ozet";
  const loadFailed=!!initialProblem;
  const freshness=connected.length?Math.min(...connected.map(r=>r.syncedAt)):0;
  const hasError=connected.some(r=>r.error);
  // #127: hiçbir bölüme yetkisi olmayan üye: menü ve veri yok, yalnız bilgi.
  if(!visibleNav.length)return <div className="access-empty"><main id="main" tabIndex={-1}><div className="access-message"><div><h1>{siteName}</h1>
    <p>Çalışma alanı sahibi size henüz bir bölüm açmadı. Yetki verildiğinde sayfayı yenileyin.</p></div></div></main></div>;
  return <PanelClientProvider value={client}><StockLinksContext.Provider value={stockLinks}><div className={sandbox?"shell demo-shell":"shell"}><a className="skip" href="#main" onClick={e=>{e.preventDefault();document.getElementById("main")?.focus();}}>İçeriğe geç</a><aside className="sidebar"><a className="brand-link" href={"#"+firstView} onClick={()=>navGo(firstView)} aria-label={siteName+" ana sayfa"}><Brand/></a>
    <div className="nav-title">ÇALIŞMA ALANI</div><nav aria-label="Ana menü">{visibleNav.map(n=><a key={n.id} className={page===n.id?"nav-link active":"nav-link"} aria-current={page===n.id?"page":undefined} href={"#"+n.id} onClick={()=>navGo(n.id)}><n.icon size={19}/><span>{n.label}</span></a>)}</nav>
    <div className="side-bottom"><div className="side-store"><span className="side-icon"><Store size={19}/></span><div><strong>{page==="karlilik"?"Çalışma alanım":demo||sandbox?"Örnek mağaza":"Mağazalarım"}</strong><small>{page==="karlilik"?"Ürün analizleri":demo||sandbox?"Demo çalışma alanı":connected.length?connected.length+" bağlı mağaza":"İşletme stoğu"}</small></div></div></div></aside>
    <nav className="phone-nav" aria-label="Telefon menüsü" onKeyDown={e=>{if(e.key==="Escape"&&moreOpen){setMoreOpen(false);moreButton.current?.focus();}}}>
      {phoneTabs.map(n=><a key={n.id} className={page===n.id?"phone-link active":"phone-link"} aria-current={page===n.id?"page":undefined} href={"#"+n.id} onClick={()=>{setMoreOpen(false);navGo(n.id);}}><n.icon size={20} aria-hidden="true"/><span>{phoneMain[n.id]}</span></a>)}
      <button ref={moreButton} type="button" className={phoneMore.some(n=>n.id===page)?"phone-link active":"phone-link"} aria-expanded={moreOpen} aria-controls="phone-more" onClick={()=>setMoreOpen(!moreOpen)}><Menu size={20} aria-hidden="true"/><span>Diğer</span></button>
      <div id="phone-more" className="phone-more" hidden={!moreOpen}>{phoneMore.map(n=><a key={n.id} className={page===n.id?"active":undefined} aria-current={page===n.id?"page":undefined} href={"#"+n.id} onClick={()=>{setMoreOpen(false);navGo(n.id);}}><n.icon size={18} aria-hidden="true"/>{n.label}</a>)}</div>
    </nav>
    <div className="workspace"><header className="topbar"><div className="crumb"><PanelLeft size={18}/><span>Çalışma alanı</span><ChevronRight size={13}/><strong>{nav.find(n=>n.id===page)?.label}</strong></div>
      {sandbox?<div className="mode demo demo-badge" role="note"><FlaskConical size={15}/> {sandbox.badge}</div>:<div className={"mode "+(page==="karlilik"?"analysis-mode":demo&&page!=="dogrudan-satis"?"demo":"live")}>{page==="karlilik"?<Calculator size={15}/>:demo&&page!=="dogrudan-satis"?<FlaskConical size={15}/>:<Store size={15}/>} {page==="karlilik"?"Ürün analizi":page==="dogrudan-satis"?"İşletme kayıtları":demo?"Örnek veriler":loadFailed?"Veri bekleniyor":"Mağaza verileri"}</div>}</header>
    <main id="main" tabIndex={-1}><div className="heading"><div><div className="page-date"><CalendarDays size={15}/>{dateTime(now,{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</div>
      <h1>{headings[page][0]}</h1><p>{headings[page][1]}</p></div>
      {(page==="siparisler"||page==="urunler")?can("dogrudan-satis")&&<button className="btn primary main-cta" onClick={()=>go("dogrudan-satis")}><Plus size={17}/> Doğrudan satış</button>:
        page!=="kanallar"&&page!=="karlilik"&&page!=="dogrudan-satis"&&page!=="piyasa"&&page!=="satin-alma"&&page!=="cari"&&page!=="kullanicilar"&&can("kanallar")&&<button className="btn primary main-cta" onClick={()=>go("kanallar")}>{connected.length?<Cable size={17}/>:<Plus size={17}/>} {connected.length?"Bağlantıları yönet":"Mağaza bağla"}</button>}</div>
    {/* #127: salt okunur bölümde kayıt, yükleme ve iptal sunucuda reddedilir; kullanıcı baştan bilgilendirilir. */}
    {access.role==="member"&&page!=="kullanicilar"&&!allows(access,page,"write")&&<p className="notice access-readonly" role="note"><Info size={17}/>
      Bu bölümde yalnız görüntüleme yetkiniz var. Kayıt, yükleme ve iptal işlemleri yapılamaz.</p>}
    {sandbox&&<p className="notice demo-notice" role="note"><FlaskConical size={17}/>{sandbox.notice}</p>}
    {initialProblem&&<div className="notice warning" role="alert"><CircleAlert size={18}/>{initialProblem}<button className="text-btn" onClick={()=>window.location.reload()}>Yenile</button></div>}
    {directProblem&&page!=="kanallar"&&page!=="komisyonlar"&&page!=="piyasa"&&<div className="notice warning" role="alert">
      <CircleAlert size={18}/>{directProblem}<button className="text-btn" onClick={()=>window.location.reload()}>Yenile</button>
    </div>}
    {(!loadFailed&&hasError&&page!=="kanallar"&&page!=="piyasa")&&<div className="notice warning"><CircleAlert size={18}/>En az bir mağaza yenilenemedi. Son başarılı aktarım gösteriliyor.{can("kanallar")&&<button className="text-btn" onClick={()=>go("kanallar")}>Bağlantıları gör</button>}</div>}
    {data.partial&&!loadFailed&&page!=="karlilik"&&page!=="piyasa"&&<div className="notice warning"><Info size={17}/>Aktarım sınırına ulaşıldı. Tablolar ve toplamlar yalnızca getirilen kayıtları kapsıyor.</div>}
    {problem&&<div className="notice warning" role="status"><CircleAlert size={17}/>{problem}<button className="notice-close" aria-label="Bildirimi kapat" onClick={()=>setProblem("")}><X size={16}/></button></div>}
    {message&&<div className="notice success" role="status"><CircleCheck size={17}/>{message}<button className="notice-close" aria-label="Bildirimi kapat" onClick={()=>setMessage("")}><X size={16}/></button></div>}
    {dated&&!loadFailed&&<div className="period-line"><div className="period-controls">{page==="siparisler"?<OrderPeriodControls value={orderPeriod} onChange={setOrderPeriod} years={orderYears(now,data.orders.reduce<number|null>((m,o)=>m===null||o.at<m?o.at:m,null))} today={istanbulDate(now)}/>
        :<div className="segmented period"><CalendarDays size={15}/>{[7,14].map(n=><button key={n} data-on={period===n} aria-pressed={period===n} onClick={()=>setPeriod(n)}>Son {n} gün</button>)}</div>}
      {page==="siparisler"?orderCurrencies.length>1&&<Select value={orderCode} label="Para birimi" onChange={setCode}>{orderCurrencies.map(c=><option key={c}>{c}</option>)}</Select>
        :currencies.length>1&&<Select value={code} label="Para birimi" onChange={setCode}>{currencies.map(c=><option key={c}>{c}</option>)}</Select>}</div><Freshness>{page==="siparisler"&&orderPeriod.kind!=="days"?orderRange.label:freshness?"Son aktarım "+dateTime(freshness,{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"}):dateTime(since(now,period),{day:"numeric",month:"short"})+" – "+dateTime(now,{day:"numeric",month:"short"})}</Freshness></div>}
    {page==="ozet"&&!loadFailed&&<Overview all={data.orders} period={period} now={now} code={code} channels={activeIds} openOrders={(f,c)=>goOrders(f,c,"all",true)} onCurrency={currencies.length>1?setCode:undefined}
      cockpit={<Cockpit finance={finance} onRetry={reportNeeded?refreshReport:undefined} currency={code} demo={demo} openOrders={work.open.count} stockDiff={stockDiff} lowStock={signedIn&&!demo?lowStock:undefined} rules={rules} onOpen={openCockpit}
        storeNote={scopes.find(s=>s.key===todayStore)?.label}
        scope={scopes.length?<div className="today-scope"><StoreFilter scopes={scopes} store={todayStore} onStore={setTodayStore}/>
          <StoreStatus health={health} stock={syncStatus.state} busy={busy}
            onRefresh={canRefresh?h=>void change({action:"sync",channel:h.scope.channel,label:h.scope.account,revision:h.revision}):undefined}/></div>:undefined}
        work={workSource&&(workSource!=="ready"||work.invoices.length||work.tracking.items.length)?<WorkItems key="work" source={workSource} invoices={work.invoices}
          tracking={work.tracking.items} trackingOrders={work.tracking.orders} onOpen={openWork} onRetry={todayRecords?.reload}/>:undefined}
        period={dateTime(since(now,period),{day:"numeric",month:"short"})+" – "+dateTime(now,{day:"numeric",month:"short"})}/>}
      setup={rulesNeeded?<SetupCard checklist={setup} onOpen={openSetup}/>:undefined}>
      <Recent rows={rows} onDetail={setDetail} allOrders={()=>goOrders("all",undefined,"all",true)}/></Overview>}
    {page==="siparisler"&&!loadFailed&&<OrderPeriodNotice range={orderRange} history={orderHistory} coverage={orderCoverage} stores={stocked.length} demo={demo}/>}
    {page==="siparisler"&&!loadFailed&&<Orders orders={orderRows} filter={filter} setFilter={setFilter} channel={channel} setChannel={setChannel} demo={demo}
      store={orderStore} setStore={setOrderStore} request={orderRequest} connections={connected} remote={!!client.orderDetail} cancelSale={saveDirectPanel} afterSync={reloadVerifiedStock} storeStock={direct.storeStock}/>}
    {page==="dogrudan-satis"&&<DirectSales panel={direct} now={now} signedIn={signedIn}
      signInUrl={directSignInUrl} sell={sellDirect} canRetrySync={allows(access,"urunler","write")} viewReceipt={setDetail} openInventory={()=>navGo("urunler")}/>}
    {page==="cari"&&(signedIn?<Payables canWrite={allows(access,"cari","write")} canOpenInvoice={allows(access,"satin-alma")}/>
      :<section className="panel record-panel"><p className="empty">Cari hesapları görmek için <a className="doc-link" href={directSignInUrl}>oturum açın</a>.</p></section>)}
    {page==="satin-alma"&&(signedIn&&!directProblem?<Purchases canPay={allows(access,"cari","write")} key={purchaseTarget.nonce} target={purchaseTarget} onStockChanged={()=>void reloadStock()}/>
      :<section className="panel record-panel purchase-panel"><p className="empty">Satın alma kaydetmek için <a className="doc-link" href={directSignInUrl}>oturum açın</a>.</p></section>)}
    {/* #86: Ürünler ve stok üç sekme — Envanter · Stok planı · Tedarik maliyeti; oturum yoksa yalnız envanter. */}
    {page==="urunler"&&signedIn&&!directProblem&&<ProductTabs tab={productTab}/>}
    {page==="urunler"&&signedIn&&!directProblem&&productTab==="envanter"&&<PhysicalInventory products={direct.products} connections={stocked} save={saveDirect} saveSupply={saveSupply} importStock={importStock} refresh={refreshDirect}/>}
    {page==="urunler"&&signedIn&&!directProblem&&productTab==="stok-plani"&&<StockCoverageSection key={coverageOpen.nonce} filter={coverageOpen.filter} source={coverage} onSupply={saveSupply}/>}
    {page==="urunler"&&signedIn&&!directProblem&&productTab==="tedarik"&&<ReplacementSection cards={activeCards} catalog={stocked.flatMap(c=>c.products)} records={scenario}/>}
    {page==="urunler"&&signedIn&&!directProblem&&productTab==="urun-yapisi"&&<ProductStructure onCardsChanged={refreshDirect}/>}
    {page==="urunler"&&signedIn&&!directProblem&&productTab==="satis-fiyatlari"&&<SalePrices cards={activeCards} listings={stocked.flatMap(c=>c.products)} market={client.market} save={savePrice}/>}
    {/* Gerçek görünüme geçişte (key) açık detay, arama ve filtre durumu sıfırlanır. */}
    {page==="urunler"&&!loadFailed&&(productTab==="envanter"||!signedIn||!!directProblem)&&<Inventory storeFocus={inventoryFocus} onClearStoreFocus={()=>setInventoryFocus(undefined)} key={demo?"ornek":"gercek"} connections={stocked} example={demo?[...example.listings,...example.physical]:[]} direct={inventoryCards} demo={demo} filter={stockFilter} setFilter={setStockFilter} busy={busy}
      onSync={({channel,label,revision})=>void change({action:"sync",channel,label,revision})} onAnalyze={p=>{setAnalysisRequest({product:p,example:demo});go("karlilik");}}
      onMarket={p=>{setMarketRequest(p);go("piyasa");}} scenario={scenario} now={now}/>}
    {/* Mağaza bağlantısı veya aktarımı gerektirmez. */}
    {/* Örnekten gerçek görünüme geçişte (key) örnek seçim, sonuç ve senaryo alanı sıfırlanır; örnek istek taşınmaz. */}
    {page==="piyasa"&&<MarketAnalysis key={demo?"ornek":"gercek"} example={demo} signedIn={signedIn} signInUrl={marketSignInUrl} client={client.market}
      catalog={demo?marketExamples:data.products} physical={demo?example.physical:activeCards}
      request={carriedRequest(marketRequest,demo)} clearRequest={clearMarketRequest}
      saveReplacement={signedIn&&!demo?async(card,cost)=>{await saveDirect({action:"set-replacement",id:card.id,revision:card.revision,replacementCost:cost});}:undefined}/>}
    {page==="karlilik"&&<ProfitTab connections={connected} signedIn={signedIn} signInUrl={profitSignInUrl} liveCatalog={demo?[]:data.products} sampleCatalog={exampleCatalog} request={analysisRequest} clearRequest={clearAnalysisRequest}/>}
    {page==="yonetim"&&!loadFailed&&<ManagementTab key={reportTarget?"kokpit-"+reportTarget.nonce:"menu"} connections={stocked} direct={direct} now={now} demo={demo} signedIn={signedIn} report={report} target={reportTarget}
      readiness={reportState} refresh={refreshReport}/>}
    {page==="komisyonlar"&&!loadFailed&&<CommissionsTab connections={connected} now={now} signedIn={signedIn}/>}
    {page==="kullanicilar"&&client.members&&access.role==="owner"&&<MembersTab client={client.members}/>}
    {page==="kanallar"&&<Channels connected={connected} busy={busy} act={change} signedIn={signedIn} signInUrl={channelSignInUrl} options={connect} formError={problem} clearError={()=>setProblem("")} reloadStock={async()=>{await reloadStock();}}/>}
    {page==="ozet"&&!loadFailed&&<p className="footnote"><Info size={14}/>Sipariş tutarı iptal, iade ve onay bekleyen kayıtları hariç tutar. Tutarlar seçili para birimindedir.</p>}
    </main></div>{shownDetail&&<OrderDetail o={shownDetail} remote={!demo&&!!client.orderDetail} close={()=>setDetail(null)} example={demo} siblings={rows}
      cancelSale={demo?undefined:saveDirectPanel} connections={connected} afterSync={reloadVerifiedStock} storeStock={direct.storeStock}/>}
    {movementsProduct&&<MovementsDialog product={movementsProduct} close={()=>setMovementsFor(null)}/>}</div></StockLinksContext.Provider></PanelClientProvider>;
}
