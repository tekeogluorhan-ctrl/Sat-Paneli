"use client";

import { minorText } from "@/lib/commerce/inventory";
import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChartNoAxesCombined, ClipboardList, Coins, Package, ReceiptText, ShoppingBag, SlidersHorizontal,
  Truck, Wallet, ChevronDown } from "lucide-react";
import { ChannelName, Dialog, Select } from "../panel-ui";
import { OrderDetail, Pagination, SearchBox } from "../records";
import { SalesLines, type SalesLinesInitial } from "./sales-lines";
import Settlement, { emptySettlement, type SettlementState } from "./settlement";
import { reportLoadDue, type ManagementView, type ReportLoadKey, type ReportStore } from "./report-data";
import { defaultScope, scopeFromHash, scopeQuery, viewFromHash, viewGroups, viewHash, type ReportScope } from "./views";
import Periods from "./periods";
import Business from "./business";
import Channels from "./channels";
import Returns from "./returns";
import Cash from "./cash";
import { commissionRequest, usePanelClient, type ManagementReply, type PanelClient } from "../panel-client";
import { basisNames, commissionKey, commissionReview, commissionTotals, type CommissionResult } from "@/lib/commerce/commission";
import { amountText, salesChannelIds, countText, dateTime, day, salesNames, since, storeKey, recordKey, type Connected, type Product } from "@/lib/commerce/model";
import type { DirectPanel } from "@/lib/commerce/direct-sale";
import { dateFloor, istanbulDate, lineKey, ranked, reportKey, reportRows, totals,
  type EntryKind, type ReportEntry, type ReportInput, type ReportRow, type Shipment } from "@/lib/commerce/management";
import { inputMinor, money, parseMinor, percent, signClass } from "@/lib/commerce/profit";
import { calculateOrderCharges, calculateOrderProfits, orderProfitKey } from "@/lib/commerce/order-profit";
import { focusSalesLines, panelReportInput, profitSummary, salesLineReport, type SalesLineRow } from "@/lib/commerce/sales-lines";
import { Completeness } from "./insight-ui";

type Draft={row:ReportRow;kind:Exclude<EntryKind,"stock"|"stock-cutover">};
const value=(n:number|null,c:string)=>n===null?"—":money(n,c);
const simplify=(s:string)=>s.trim().toLocaleLowerCase("tr");
const orderTotal=(rows:ReportRow[],choose:(r:ReportRow)=>number|null)=>rows.every(r=>choose(r)!==null)
  ?rows.reduce((sum,r)=>sum+(choose(r)??0),0):null;
async function requestData(client:PanelClient,body?:unknown):Promise<ManagementReply>{
  const response=await client.management({body});
  if(!response.ok)throw new Error(response.body.error||"Rapor işlemi tamamlanamadı.");
  return response.body;
}
function EntryEditor({draft,entries,onClose,save}:{draft:Draft;entries:ReportEntry[];onClose:()=>void;save:(p:ReportInput&{invoice?:string;vat?:number})=>Promise<void>}){
  const {row,kind}=draft,s=row.shipment;
  const key=kind==="cost"?row.product?.sku||row.line.sku:kind==="freight"?s.id:lineKey(s.id,row.line.id);
  const list=entries.filter(r=>r.kind===kind&&r.key===key&&r.channel===s.channel&&r.account===s.account&&r.currency===s.currency);
  const [date,setDate]=useState(istanbulDate(row.costEntry?.effective??s.at));
  const effective=kind==="cost"?dateFloor(date):0;
  const prior=list.find(r=>r.effective===effective);
  const [amount,setAmount]=useState(prior?inputMinor(prior.amount):""),[serial,setSerial]=useState(""),[vat,setVat]=useState("0");
  const [imported,setImported]=useState<{serial:string;vat:number}|null>(null);
  const [problem,setProblem]=useState(""),[busy,setBusy]=useState(false);
  const lock=useRef(false),client=usePanelClient();
  async function run(action:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setProblem("");
    try{await action();}catch(e){setProblem(e instanceof Error?e.message:"İşlem tamamlanamadı.");}
    finally{lock.current=false;setBusy(false);}
  }
  function submit(e:FormEvent){
    e.preventDefault();
    const parsed=parseMinor(amount);
    if(parsed===null||!key||!Number.isFinite(effective)){setProblem("Geçerli tarih ve KDV hariç tutarı girin.");return;}
    void run(()=>save({kind,key,channel:s.channel,account:s.account,currency:s.currency,effective,amount:parsed,
      revision:prior?.revision,source:"Elle doğrulandı",invoice:imported?.serial,vat:imported?.vat}));
  }
  const title={cost:"Dönemsel birim maliyet","cost-line":"Siparişe özel birim maliyet",
    freight:"Gönderi kargo gideri","freight-line":"Ürün satırı kargo gideri","sales-line":"Doğrulanmış net ürün satışı"}[kind];
  return <Dialog title={title} onClose={onClose} freeze={busy}><form onSubmit={submit}>
    <p className="dialog-help">{kind==="cost"?key:s.number+" · "+s.id} · <ChannelName channel={s.channel}/> · KDV hariç {s.currency}</p>
    {kind==="cost"&&<label className="field">Geçerlilik başlangıcı<input type="date" required value={date} onChange={e=>{
      const next=e.target.value;setDate(next);const item=list.find(r=>r.effective===dateFloor(next));setAmount(item?inputMinor(item.amount):"");
    }}/></label>}
    <label className="field">KDV hariç tutar<input inputMode="decimal" value={amount} onChange={e=>{setAmount(e.target.value);setImported(null);}} required/></label>
    {kind==="sales-line"&&<p className="dialog-help">İadeler düşüldükten sonra bu ürün satırında kalan satış tutarını girin.</p>}
    {prior&&<p className="muted">Mevcut kaynak · {prior.source}</p>}
    {kind==="freight"&&s.channel==="trendyol"&&s.parcel&&s.currency==="TRY"&&<details className="management-invoice">
      <summary>Trendyol kargo faturasından getir</summary>
      <label className="field">Fatura seri numarası<input value={serial} onChange={e=>{setSerial(e.target.value);setImported(null);}} maxLength={50}/></label>
      <label className="field">Faturadaki KDV oranı (%)<input inputMode="decimal" value={vat} onChange={e=>{setVat(e.target.value);setImported(null);}}/></label>
      <p className="dialog-help">Fatura kalemi zaten KDV hariçse 0 girin. Birden çok belge varsa doğruladığınız toplamı tutar alanına girin.</p>
      <button className="btn subtle" type="button" disabled={busy} onClick={()=>void run(async()=>{
        const rate=parseMinor(vat);
        if(!/^[A-Za-z0-9-]{1,50}$/.test(serial.trim())||rate===null||rate>10000)throw new Error("Fatura seri numarasını ve KDV oranını kontrol edin.");
        const item={serial:serial.trim(),vat:rate/100};
        const r=await requestData(client,{action:"invoice",key,channel:s.channel,account:s.account,currency:s.currency,...item});
        if(r.amount===undefined)throw new Error("Fatura tutarı doğrulanamadı.");
        setAmount(inputMinor(r.amount));setImported(item);
      })}>Faturayı sorgula</button>
    </details>}
    {problem&&<p className="inline-error" role="alert">{problem}</p>}
    <div className="dialog-actions"><button className="btn subtle" type="button" disabled={busy} onClick={onClose}>Vazgeç</button>
      <button className="btn primary" disabled={busy} type="submit">{busy?"İşleniyor…":"Kaydet"}</button></div>
  </form></Dialog>;
}

const commissionSource = (result:CommissionResult|undefined) => result?.source==="verified"?"Doğrulanmış kesinti":
  result?.source==="rule"?"Orandan hesaplandı":result?.source==="direct"?"Elden satış":"Komisyon eksik";

function VerifyCommission({result,onClose,onSaved}:{result:CommissionResult;onClose:()=>void;onSaved:()=>void}){
  const [problem,setProblem]=useState(""),[busy,setBusy]=useState(false);
  const lock=useRef(false),client=usePanelClient();
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(lock.current)return;
    const form=new FormData(e.currentTarget);
    const amount=parseMinor(String(form.get("amount")??""));
    const reference=String(form.get("reference")??"").trim();
    if(amount===null||!reference){setProblem("Tutarı ve hakediş veya fatura referansını gir.");return;}
    lock.current=true;setBusy(true);setProblem("");
    try{
      await commissionRequest(client,{action:"verify",key:result.key,snapshot:result.snapshot,revision:result.revision??null,amount,reference});
      onSaved();
    }catch(e){setProblem(e instanceof Error?e.message:"Kesinti kaydedilemedi.");}
    finally{lock.current=false;setBusy(false);}
  }
  return <Dialog title="Komisyon kesintisini doğrula" onClose={onClose} freeze={busy}><form onSubmit={submit}>
    <p className="dialog-help">İadeler dahil, ilgili ürün satırına ait KDV hariç net komisyon giderini gir.</p>
    <label className="field">Doğrulanan komisyon (KDV hariç)<input name="amount" inputMode="decimal" required defaultValue={result.source==="verified"&&result.amount!==null?inputMinor(result.amount):""}/></label>
    <label className="field">Hakediş veya fatura referansı<input name="reference" required maxLength={180} defaultValue={result.verifiedNote}/></label>
    {problem&&<p className="inline-error" role="alert">{problem}</p>}
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={onClose} disabled={busy}>Vazgeç</button>
      <button className="btn primary" disabled={busy}>{busy?"Kaydediliyor…":"Kaydet"}</button></div>
  </form></Dialog>;
}

function Catalog({products,updates}:{products:Product[];updates:Map<string,number>}){
  return products.length?<ul className="management-catalog">{products.map(p=><li key={recordKey(p)}>
    <span><ChannelName channel={p.channel}/>{p.account&&<small className="store-identity">{p.account}</small>}</span><strong>{p.quantity===null?"Stok bilinmiyor":countText(p.quantity)+" adet"}</strong>
    <span>{amountText(p.price,p.currency,true)}</span>
    {updates.has(storeKey(p.channel,p.account))&&<small>{dateTime(updates.get(storeKey(p.channel,p.account))!,{dateStyle:"short",timeStyle:"short"})}</small>}
  </li>)}</ul>:<span className="muted">Katalogda eşleşme yok</span>;
}

/** Kârlılık özeti (#84): kokpitle aynı satır kuralından tek "Net kâr"; ara kademeler "Hesap dökümü" açılırında. */
function ReportSummary({summary,currency,period,demo,onComplete,loss}:{
  summary:ReturnType<typeof profitSummary>; currency:string; period:string; demo:boolean; onComplete?:()=>void;
  /** Stok kaybı (#112): satılabilir stoğa dönmeyen ürün ve eksi sayım farkı; yönetim toplamında bir kez (TRY). */
  loss?:{total:string;pending:number;count:number};
}){
  const {totals:t,breakdown:b}=summary;
  const missing=(k:{known:number})=>t.count-k.known;
  const tiles=[
    {label:"Net ürün satışı",icon:ShoppingBag,k:t.sales,caption:countText(t.units.amount)+" net adet"},
    {label:"Ürün maliyeti",icon:Package,k:t.cost},
    {label:"Satıcı kargosu",icon:Truck,k:t.shipping},
    {label:"Komisyon",icon:ReceiptText,k:t.commission},
  ];
  return <section className="management-summary" aria-label="Gerçekleşen kâr özeti">
    <div className="management-hero">
      <div className="management-hero-heading">
        <h2>Gerçekleşen kâr özeti</h2>
        <p>{period} · {currency} · KDV hariç{demo?" · Örnek veri":""}</p>
      </div>
      <div className="management-profit-metric management-net">
        <span>Net kâr</span>
        <strong data-loss={summary.net!==null&&summary.net<0} data-summary="net">{value(summary.net,currency)}</strong>
        <small><b>{percent(summary.margin)} marj</b>{summary.estimated?countText(summary.estimated)+" satırda komisyon orandan hesaplandı":"Komisyon ve satıcı kargosu sonrası"}</small>
      </div>
      <div className="management-coverage" data-summary="coverage" data-lines={summary.computed+"/"+summary.total}>
        <Completeness known={summary.computed} total={summary.total} onComplete={onComplete}/>
      </div>
      {summary.computed>0&&<details className="management-breakdown">
        <summary>Hesap dökümü</summary>
        <p>Kârı hesaplanan {countText(summary.computed)} satır:</p>
        <dl>
          <div><dt>Net satış</dt><dd>{value(b.sales,currency)}</dd></div>
          <div><dt>− Ürün maliyeti</dt><dd>{value(b.cost,currency)}</dd></div>
          <div><dt>− Satıcı kargosu</dt><dd>{value(b.shipping,currency)}</dd></div>
          <div><dt>= Kargo sonrası kâr</dt><dd>{value(b.sales-b.cost-b.shipping,currency)}</dd></div>
          <div><dt>− Komisyon</dt><dd>{value(b.commission,currency)}</dd></div>
          <div className="management-breakdown-total"><dt>= Net kâr</dt><dd>{value(b.profit,currency)}</dd></div>
        </dl>
      </details>}
    </div>
    <dl className="management-metrics">
      {tiles.map(({label,icon:Icon,k,caption})=><div className="management-metric" key={label}>
        <dt><span aria-hidden="true"><Icon size={17}/></span>{label}</dt>
        <dd>{value(k.known?k.amount:null,currency)}{missing(k)>0?<small>{countText(missing(k))} satır eksik</small>:caption&&<small>{caption}</small>}</dd>
      </div>)}
      {loss&&loss.count>0&&currency==="TRY"&&<div className="management-metric" data-summary="stock-loss">
        <dt><span aria-hidden="true"><Package size={17}/></span>Stok kaybı</dt>
        <dd>{minorText(BigInt(loss.total))}<small>{loss.pending?countText(loss.pending)+" kayıt maliyet bekliyor · ":""}Sipariş kârından ayrı izlenir</small></dd>
      </div>}
    </dl>
  </section>;
}

function OrderProfit({net,margin,currency}:{net:number|null; margin:number|null; currency:string}){
  return <>
    <strong className={net===null?"":signClass(net)}>{value(net,currency)}</strong>
    {margin!==null&&<span className="management-margin">{percent(margin)}</span>}
    {net===null&&<small>Eksik veri</small>}
  </>;
}

/** Kokpitten açılan hedef (#46): Satış satırları görünümü, taşınan filtrelerle. `nonce` her tıklamada yenidir. */
export type ManagementTarget = SalesLinesInitial & {nonce:number};

export default function ManagementTab({connections,direct,now,demo,signedIn,report,target,readiness={state:"ready"},refresh}:{connections:Connected[];direct:DirectPanel;now:number;demo:boolean;signedIn:boolean;
  /** Panelin ortak rapor verisi (#46): kokpit ve bu sekme aynı kayıtları gösterir. */
  report:ReportStore;target?:ManagementTarget|null;
  /** Ortak rapor verisi hazır ve panelin mağaza aktarımıyla tutarlı mı (#46)? Değilse Satış Satırları tutar göstermez. */
  readiness?:{state:"ready"}|{state:"loading"}|{state:"error";message:string};
  /** Mağaza kayıtlarını ve rapor verisini salt okunur yeniden okur. */
  refresh?:()=>void}){
  const entries=report.entries,problem=report.problem,loading=report.status==="loading";
  const [attempt,setAttempt]=useState(0);
  const [start,setStart]=useState(istanbulDate(since(now,7))),[end,setEnd]=useState(istanbulDate(now));
  const [channel,setChannel]=useState("all"),[store,setStore]=useState("all"),[chosen,setCurrency]=useState("TRY"),[status,setStatus]=useState("all");
  const [term,setTerm]=useState(""),[orderNo,setOrderNo]=useState(""),[sort,setSort]=useState("units");
  const [selected,setSelected]=useState(""),[page,setPage]=useState(1);
  // Telefonda sipariş kartları kapalı başlar (#89); masaüstünde açma düğmesi gizlidir ve satırlar her zaman görünür.
  const [openOrders,setOpenOrders]=useState<ReadonlySet<string>>(new Set());
  const toggleOrder=(key:string)=>setOpenOrders(prev=>{const next=new Set(prev);if(!next.delete(key))next.add(key);return next;});
  const [detail,setDetail]=useState<ReportRow|null>(null),[editor,setEditor]=useState<Draft|null>(null);
  const [changed,setChanged]=useState("");
  const [verifying,setVerifying]=useState<CommissionResult|null>(null);
  // Görünüm adreste (#68): `#yonetim/<görünüm>`; geri/ileri ve bağlantı aynı görünümü açar. Kokpitten açılış Satış satırlarıdır.
  const [view,setView]=useState<ManagementView>(()=>target?"satirlar":typeof window==="undefined"?"karlilik":viewFromHash(window.location.hash)??"karlilik");
  const [opened,setOpened]=useState<Shipment|null>(null);
  // Ortak dönem ve para birimi (#69): Dönemler, Kanallar, İadeler, İşletme ve Nakit aynı seçimi kullanır; adreste `?donem=…&para=…`.
  const [scope,setScopeState]=useState<ReportScope>(()=>typeof window==="undefined"?defaultScope(now):scopeFromHash(window.location.hash,now));
  function setScope(patch:Partial<ReportScope>){
    const next={...scope,...patch};
    setScopeState(next);
    // Seçim değişikliği geçmişe kayıt eklemez; yalnız mevcut adres güncellenir.
    window.history.replaceState(null,"","#"+viewHash(view)+scopeQuery(next));
  }
  useEffect(()=>{
    const read=()=>{const next=viewFromHash(window.location.hash);if(next){setView(next);setScopeState(scopeFromHash(window.location.hash,now));}};
    window.addEventListener("hashchange",read);window.addEventListener("popstate",read);
    return()=>{window.removeEventListener("hashchange",read);window.removeEventListener("popstate",read);};
  },[now]);
  // Veri tamlığı rozetinden "Tamamla" (#74): Satış satırları görünümün dönemi ve para birimiyle, eksik gider süzgeciyle açılır.
  const [linesTarget,setLinesTarget]=useState<ManagementTarget|null>(null);
  function openLines(initial:SalesLinesInitial){setLinesTarget(t=>({...initial,nonce:(t?.nonce??0)+1}));pickView("satirlar",true);}
  /** `keep`: rozetten açılan Satış satırları süzgecini korur; menüden seçim süzgeci bırakır. */
  function pickView(next:ManagementView,keep=false){
    if(!keep)setLinesTarget(null);
    setView(next);
    // Tarayıcı geçmişine kayıt eklenir; geri/ileri `popstate` ve `hashchange` ile aynı görünümü açar.
    const hash=viewHash(next)+scopeQuery(scope);
    if(window.location.hash.slice(1)!==hash)window.history.pushState(null,"","#"+hash);
  }
  // Hakediş (#50): dosya ve banka girdisi yalnızca bu sekmenin belleğinde; görünüm değişiminde korunur, yenilemede silinir.
  const [settlement,setSettlement]=useState<SettlementState>(emptySettlement);
  const {load}=report,client=usePanelClient();
  // Menüden açılış: mevcut Yönetim Raporu akışı (komisyon raporu, kural sabitleme dahil).
  // Kokpit kartından açılış (#46, PR #47 4801604141): ilk yükleme, yeniden deneme ve mağaza yenilemesi sonrası okuma
  // kokpitle aynı salt okunur yoldan (`GET /api/management?view=cockpit`) yapılır; komisyon kuralı sabitlenmez.
  const mode=target?"read":"pin";
  // Hakediş (#50, PR #51 4808122929) açıkken mağaza aktarımı yenilense de rapor yüklemesi başlatılmaz; Kârlılık veya
  // Satış satırlarına dönülünce aynı yol (menüden pin, kokpitten read) bir kez çalışır.
  const lastLoad=useRef<ReportLoadKey|null>(null);
  useEffect(()=>{
    if(!signedIn||demo||!connections.length)return;
    const next:ReportLoadKey={attempt,connections,mode};
    if(!reportLoadDue(view,lastLoad.current,next))return;
    lastLoad.current=next;
    load(mode);
  },[signedIn,demo,attempt,connections,load,mode,view]);
  // Kokpit ile aynı rapor girdisi ve komisyon sonuçları (lib/commerce/sales-lines.ts → panelReportInput).
  const salesInput=useMemo(()=>panelReportInput({demo,now,connections,direct,entries,commissions:report.commissions}),
    [demo,now,connections,direct,entries,report.commissions]);
  const data=salesInput,commissionByLine=salesInput.byLine;
  // "Tamamla"nın ulaşabildiği eksik satırlar (#74 inceleme 7579082321): Satış satırları yalnız son aktarımı ve doğrudan satışları gösterir.
  // Tablodaki bütün satır anahtarları: geçmişte eksik görünen satır tabloda varsa "eski" sayılmaz (komisyon/gider kaydı farklı yüklenmiş olsa da).
  const lineRows=useMemo(()=>salesLineReport(salesInput).rows,[salesInput]);
  const lineKeys=useMemo(()=>new Set(lineRows.map(r=>r.key)),[lineRows]);
  const fixableKeys=useMemo(()=>new Set(focusSalesLines(lineRows,"missing").map(r=>r.key)),[lineRows]);
  const updates=new Map(connections.map(c=>[storeKey(c.channel,c.label),c.syncedAt]));
  const directAccounts=[...new Set(direct.orders.map(order=>order.account))];
  const shops=[...connections,...directAccounts.map(label=>({channel:"manual" as const,label}))]
    .filter(c=>channel==="all"||c.channel===channel);
  const account=shops.some(c=>storeKey(c.channel,c.label)===store)?store:"all";
  const codes=[...new Set(data.shipments.map(s=>s.currency))].sort();
  const currency=codes.includes(chosen)?chosen:codes[0]??"TRY";
  const allRows=useMemo(()=>reportRows(data.shipments,data.products,data.entries),[data]);
  // Kâr tek kuraldan (#84): Satış satırları ve kokpitle aynı satır kârı (tam iadede satıcı kargo payı zarar).
  const lineByKey=useMemo(()=>new Map(salesLineReport(data).rows.map(r=>[r.key,r])),[data]);
  const lineOf=(r:ReportRow)=>lineByKey.get(commissionKey(r.shipment,r.line));
  const net=(r:ReportRow)=>lineOf(r)?.profit??null;
  const orderMoney=useMemo(()=>{
    if(view!=="satirlar")return null;
    const results=[...commissionByLine.values()];
    return {profits:calculateOrderProfits(data.shipments,data.products,data.entries,results),
      charges:calculateOrderCharges(data.shipments,data.products,data.entries,results)};
  },[view,data,commissionByLine]);
  const commission=(r:ReportRow)=>r.shipment.channel==="manual"?commissionReview(r.shipment,r.line,undefined,undefined):
    commissionByLine.get(commissionKey(r.shipment,r.line));
  const startAt=dateFloor(start),endAt=dateFloor(end)+day;
  const validDates=Number.isFinite(startAt)&&Number.isFinite(endAt)&&startAt<endAt;
  const filtered=allRows.filter(r=>validDates&&r.shipment.at>=startAt&&r.shipment.at<endAt&&
    (channel==="all"||r.shipment.channel===channel)&&(account==="all"||storeKey(r.shipment.channel,r.shipment.account)===account)&&r.shipment.currency===currency&&
    simplify(r.line.name+" "+r.line.sku).includes(simplify(term))&&simplify(r.shipment.number).includes(simplify(orderNo))&&
    (status==="all"||(status==="missing"?net(r)===null:net(r)!==null&&(status==="loss"?net(r)!<0:net(r)!>=0))));
  const chart=ranked(filtered.map(r=>({...r,profit:net(r)})),sort==="profit").filter(g=>g.total.units>0||sort==="profit").slice(0,10);
  const visible=selected?filtered.filter(r=>r.productKey===selected):filtered;
  const summary=profitSummary(visible.flatMap(r=>lineOf(r)??[]));
  const ordered=new Map<string,ReportRow[]>();
  for(const r of [...visible].sort((a,b)=>b.shipment.at-a.shipment.at)){
    const key=reportKey(r.shipment),group=ordered.get(key)??[];group.push(r);ordered.set(key,group);
  }
  const orders=[...ordered],current=Math.min(page,Math.max(1,Math.ceil(orders.length/8)));
  const selectedName=filtered.find(r=>r.productKey===selected)?.line.name;
  const largestUnits=Math.max(1,...chart.map(g=>g.total.units));
  const defaultStart=istanbulDate(since(now,7)),defaultEnd=istanbulDate(now);
  const hasFilters=start!==defaultStart||end!==defaultEnd||channel!=="all"||account!=="all"||currency!==(codes.includes("TRY")?"TRY":codes[0]??"TRY")||
    status!=="all"||!!term||!!orderNo||!!selected;
  const period=validDates
    ?dateTime(startAt,{day:"numeric",month:"short"})+" – "+dateTime(endAt-day,{day:"numeric",month:"short",year:"numeric"})
    :"Tarih aralığı bekleniyor";
  const partial=connections.some(c=>c.partial||c.reportPartial||c.orders.some(o=>!o.lines?.length)||!!c.error);
  const coverage=connections.length?Math.max(...connections.map(c=>since(c.syncedAt,14))):since(now,14);
  const matches=(r:ReportRow)=>r.productKey.startsWith("sku:")?data.products.filter(p=>p.sku===r.productKey.slice(4)):r.product?[r.product]:[];
  function resetPage(){setPage(1);setSelected("");}
  function pickPeriod(days:number){setStart(istanbulDate(since(now,days)));setEnd(defaultEnd);resetPage();}
  function resetFilters(){
    pickPeriod(7);setChannel("all");setStore("all");setCurrency("TRY");setStatus("all");setTerm("");setOrderNo("");
  }
  async function save(input:ReportInput&{invoice?:string;vat?:number}){
    const r=await requestData(client,{action:"save",...input});
    const saved=r.entry;
    if(!saved)throw new Error("Kayıt yanıtı alınamadı.");
    report.saved(saved);
    setEditor(null);setChanged("Rapor kaydı güncellendi.");
  }
  // Ayrıntı ve mevcut yetkili maliyet/kargo/komisyon düzenleme akışları iki görünümde de açılır (#46).
  const dialogs=<>
    {detail&&!editor&&!verifying&&(()=>{
      const row=allRows.find(r=>r.shipment.channel===detail.shipment.channel&&r.shipment.account===detail.shipment.account&&r.shipment.id===detail.shipment.id&&r.line.id===detail.line.id)??detail;
      const s=row.shipment,result=commission(row);
      const profit=net(row);
      return <Dialog title={row.line.name||"Ürün ayrıntıları"} onClose={()=>setDetail(null)} className="management-detail">
        <p className="dialog-help">{s.number} · <ChannelName channel={s.channel}/> · {s.account} · {row.line.sku||"SKU eksik"}</p>
        <div className="management-detail-top">
          <div><Wallet size={17} aria-hidden="true"/><span>Net satış</span><strong>{value(row.line.sales,s.currency)}</strong></div>
          <div><Coins size={17} aria-hidden="true"/><span>Net kâr</span><strong className={profit===null?"":signClass(profit)}>{value(profit,s.currency)}</strong></div>
        </div>
        <section className="management-detail-catalog">
          <h3><Package size={16} aria-hidden="true"/> Son katalog kaydı</h3><Catalog products={matches(row)} updates={updates}/>
        </section>
        <dl className="details">
          <dt>Maliyet kaynağı</dt><dd>{row.costEntry?row.costEntry.source+" · "+(row.costEntry.kind==="cost-line"?"Sipariş satırı":istanbulDate(row.costEntry.effective)):
            s.channel==="manual"&&row.unitCost!==null?"Satış kaydındaki birim maliyet":"Maliyet eksik"}</dd>
          <dt>Veri durumu</dt><dd>{[row.line.sales===null?"Satış eksik":"",row.line.units===null?"Net adet eksik":"",row.cost===null?"Maliyet eksik":"",row.shipping===null?"Kargo eksik":""].filter(Boolean).join(" · ")||"Hesaplandı"}</dd>
          <dt>Komisyon</dt><dd>{value(result?.amount??null,s.currency)} · {commissionSource(result)}</dd>
          {result?.rule&&<><dt>Uygulanan kategori ve oran</dt><dd>{result.rule.categoryName} · {percent(result.rule.rateBp/100)} · {basisNames[result.rule.basis]}</dd>
          <dt>Kuralın başlangıcı</dt><dd>{demo?"Temsili oran":istanbulDate(result.rule.from)}</dd></>}
          {result?.basisAmount!==undefined&&<><dt>Komisyon matrahı</dt><dd>{value(result.basisAmount,s.currency)}</dd></>}
          {result?.reason&&<><dt>Komisyon durumu</dt><dd>{result.reason}</dd></>}
          {result?.verifiedNote&&<><dt>Kesinti referansı</dt><dd>{result.verifiedNote}</dd></>}
          <dt>Ürün maliyeti</dt><dd>{value(row.cost,s.currency)}</dd>
          <dt>Satıcı kargo payı</dt><dd>{value(row.shipping,s.currency)}</dd>
          <dt>Müşteriden alınan kargo</dt><dd>{amountText(s.customerShipping??null,s.currency,true)}</dd>
          {s.channel!=="manual"&&<><dt>Gönderi / paket</dt><dd>{s.id}</dd></>}
        </dl>
        {!demo&&signedIn&&s.channel!=="manual"&&<div className="management-entry-actions">
          <button className="btn subtle" disabled={!row.line.sku&&!row.product?.sku} onClick={()=>setEditor({row,kind:"cost"})}>Dönemsel maliyet</button>
          <button className="btn subtle" onClick={()=>setEditor({row,kind:"cost-line"})}>Satır maliyeti</button>
          {row.line.sales===null&&row.line.units!==null&&<button className="btn subtle" onClick={()=>setEditor({row,kind:"sales-line"})}>Net satış gir</button>}
          <button className="btn subtle" onClick={()=>setEditor({row,kind:"freight"})}><ReceiptText size={16}/> Paket kargosu</button>
          <button className="btn subtle" onClick={()=>setEditor({row,kind:"freight-line"})}>Satır kargosu</button>
          {result&&<button className="btn subtle" onClick={()=>setVerifying(result)}>Komisyon kesintisini gir</button>}</div>}
      </Dialog>;
    })()}
    {verifying&&<VerifyCommission result={verifying} onClose={()=>setVerifying(null)} onSaved={()=>{
      setVerifying(null);setAttempt(n=>n+1);setChanged("Doğrulanmış komisyon kaydedildi.");
    }}/>}
    {editor&&<EntryEditor draft={editor} entries={entries} onClose={()=>setEditor(null)} save={save}/>}
  </>;
  const moneyLabel=(n:number)=>value(n,currency);
  // Satış satırından düzenleme: aynı rapor satırının ayrıntısı, mevcut düzenleme düğmeleriyle açılır.
  const edit=(r:SalesLineRow)=>{
    const row=allRows.find(x=>x.shipment.channel===r.shipment.channel&&x.shipment.account===r.shipment.account&&x.shipment.id===r.shipment.id&&x.line.id===r.line.id);
    if(row){setChanged("");setDetail(row);}
  };
  // Üç başlık (#68): masaüstünde başlıklı düğme grupları, dar ekranda gruplu tek açılır liste.
  const tabs=<nav className="management-nav" aria-label="Yönetim raporu gezinmesi">
    <div className="management-views" role="group" aria-label="Yönetim raporu görünümü">
      {viewGroups.map(g=><div key={g.id} className="management-view-group" role="group" aria-label={g.label}>
        <span className="management-view-label" aria-hidden="true">{g.label}</span>
        <div className="management-segment">{g.views.map(([id,label])=><button type="button" key={id} aria-pressed={view===id} onClick={()=>pickView(id)}>{label}</button>)}</div>
      </div>)}
    </div>
    <div className="management-view-select"><Select value={view} label="Görünüm" onChange={v=>pickView(v as ManagementView)}>
      {viewGroups.map(g=><optgroup key={g.id} label={g.label}>{g.views.map(([id,label])=><option key={id} value={id}>{label}</option>)}</optgroup>)}
    </Select></div>
  </nav>;
  // Satış satırlarında (kokpitten açılış dahil) rapor verisi yüklenirken, okunamadığında veya farklı aktarıma aitken
  // finansal tutarlar ve gider düzenleme gösterilmez; taşınan filtreler korunur, başarılı yeniden denemede aynı tutar gelir.
  const retry=()=>{if(refresh)refresh();else setAttempt(n=>n+1);};
  const blocked=readiness.state==="ready"?undefined:readiness.state==="loading"
    ?<p className="notice" role="status">Maliyet, kargo ve komisyon kayıtları yükleniyor… Tutarlar güncel veri gelince gösterilir.</p>
    :<p className="notice warning" role="alert">{readiness.message} Finansal tutarlar gösterilmiyor. <button type="button" className="text-btn" onClick={retry}>Yeniden dene</button></p>;
  // Hakediş açılışı, dosya seçimi ve karşılaştırma rapor yüklemesi, mağaza sorgusu veya komisyon sabitlemesi başlatmaz:
  // yükleme etkisi Hakediş açıkken rapor isteği başlatmaz (`reportLoadDue`); bileşen yalnızca panelde zaten olan mağaza siparişlerini okur.
  // Dönemler (#52): kalıcı geçmişin salt okunur okuması; rapor yüklemesi ve kural sabitlemesi başlatmaz.
  if(view==="donemler")return <div className="view-stack management-view">
    {tabs}
    <Periods connections={connections} direct={direct} now={now} demo={demo||!signedIn} scope={scope} onScope={setScope} onLines={openLines} lineKeys={lineKeys} fixableKeys={fixableKeys}/>
  </div>;
  // Kanallar (#55): ürün bazında mağaza karşılaştırması; geçmişin salt okunur okuması.
  if(view==="kanallar")return <div className="view-stack management-view">
    {tabs}
    <Channels connections={connections} direct={direct} now={now} demo={demo||!signedIn} scope={scope} onScope={setScope} onLines={openLines} lineKeys={lineKeys}/>
  </div>;
  // İadeler (#57): ürün ve mağaza bazında iade dökümü; geçmişin salt okunur okuması.
  if(view==="iadeler")return <div className="view-stack management-view">
    {tabs}
    <Returns connections={connections} direct={direct} now={now} demo={demo||!signedIn} scope={scope} onScope={setScope}/>
  </div>;
  // İşletme (#54): ayın geçmiş okuması salt okunurdur; yalnız gider ekleme/düzenleme/silme yazar.
  if(view==="isletme")return <div className="view-stack management-view">
    {tabs}
    <Business connections={connections} direct={direct} now={now} demo={demo||!signedIn} scope={scope} onScope={setScope} onLines={openLines} lineKeys={lineKeys}/>
  </div>;
  // Nakit (#58): geçmişin salt okunur okuması ve giderler; yalnız mağaza ödeme vadesi yazar.
  if(view==="nakit")return <div className="view-stack management-view">
    {tabs}
    <Cash connections={connections} direct={direct} now={now} demo={demo||!signedIn} scope={scope} onScope={setScope} onLines={openLines} lineKeys={lineKeys} fixableKeys={fixableKeys}/>
  </div>;
  if(view==="hakedis")return <div className="view-stack management-view">
    {tabs}
    <Settlement connections={connections} state={settlement} setState={setSettlement}/>
  </div>;
  if(view==="satirlar"){
    const parts=opened?(opened.channel==="manual"?[opened]:data.shipments.filter(o=>o.channel===opened.channel&&o.account===opened.account&&o.number===opened.number)):[];
    const warnings=[
      ...(partial?["Aktarım kapsamı sınırlı. Bazı siparişlerin ürün satırları alınamadı; mağaza verilerini yenileyin."]:[]),
      ...(connections.length?["Mağaza aktarımı son 14 günü kapsar; daha eski satışlar bu tabloda yer almaz."]:[]),
    ];
    return <div className="view-stack management-view">
      {tabs}
      {changed&&<p className="notice success" role="status">{changed}</p>}
      <SalesLines key={(linesTarget??target)?.nonce??0} input={salesInput} now={now} warnings={warnings} onOpen={setOpened} demo={demo}
        initial={linesTarget??target??undefined} onEdit={!demo&&signedIn?edit:undefined} blocked={blocked}/>
      {opened&&<OrderDetail o={opened} remote={!demo} close={()=>setOpened(null)}
        parts={parts.map(o=>({order:o,profit:orderMoney?.profits[orderProfitKey(o)],charges:orderMoney?.charges[orderProfitKey(o)]}))}/>}
      {!blocked&&dialogs}
    </div>;
  }
  return <div className="view-stack management-view">
    {tabs}
    <ReportSummary summary={summary} currency={currency} period={period} demo={demo} loss={direct.stock?.loss}
      onComplete={validDates?()=>openLines({start,end,currency,focus:"missing"}):undefined}/>
    <section className="panel management-filters" aria-label="Yönetim raporu filtreleri">
      <div className="management-filter-heading">
        <h2><SlidersHorizontal size={17} aria-hidden="true"/> Filtreler</h2>
        <div className="management-filter-actions">
          <div className="management-segment" role="group" aria-label="Hazır tarih aralıkları">
            {[7,14].map(days=><button type="button" key={days} aria-pressed={start===istanbulDate(since(now,days))&&end===defaultEnd}
              onClick={()=>pickPeriod(days)}>Son {days} gün</button>)}
          </div>
          {hasFilters&&<button type="button" className="text-btn management-reset" onClick={resetFilters}>Sıfırla</button>}
        </div>
      </div>
      <div className="management-filter-grid">
        <label className="field">Başlangıç<input type="date" value={start} onChange={e=>{setStart(e.target.value);resetPage();}}/></label>
        <label className="field">Bitiş<input type="date" value={end} onChange={e=>{setEnd(e.target.value);resetPage();}}/></label>
        <div className="management-control"><span aria-hidden="true">Satış kanalı</span>
          <Select label="Rapor kanalı" value={channel} channel={salesChannelIds.find(id=>id===channel)} onChange={v=>{setChannel(v);setStore("all");resetPage();}}><option value="all">Tüm kanallar</option>{salesChannelIds.map(c=><option value={c} key={c}>{salesNames[c]}</option>)}</Select></div>
        {shops.length>1&&<div className="management-control"><span aria-hidden="true">Mağaza</span>
          <Select label="Rapor mağazası" value={account} channel={shops.find(shop=>storeKey(shop.channel,shop.label)===account)?.channel} onChange={v=>{setStore(v);resetPage();}}><option value="all">Tüm mağazalar</option>
            {shops.map(c=><option key={storeKey(c.channel,c.label)} value={storeKey(c.channel,c.label)}>{salesNames[c.channel]} · {c.label}</option>)}
          </Select></div>}
        <div className="management-control"><span aria-hidden="true">Para birimi</span>
          <Select label="Rapor para birimi" value={currency} onChange={v=>{setCurrency(v);resetPage();}}>{(codes.length?codes:[currency]).map(c=><option key={c}>{c}</option>)}</Select></div>
        <div className="management-control management-result-filter"><span aria-hidden="true">Kârlılık sonucu</span>
          <Select label="Kârlılık sonucu" value={status} onChange={v=>{setStatus(v);resetPage();}}><option value="all">Tüm sonuçlar</option><option value="profit">Kârlı / başabaş</option><option value="loss">Zararda</option><option value="missing">Eksik veri</option></Select></div>
      </div>
      <div className="management-searches">
        <SearchBox q={term} setQ={v=>{setTerm(v);resetPage();}} placeholder="Ürün veya SKU ara"/>
        <SearchBox q={orderNo} setQ={v=>{setOrderNo(v);resetPage();}} placeholder="Sipariş no ara"/>
      </div>
    </section>
    {!validDates&&<p className="notice warning" role="alert">Başlangıç ve bitiş tarihlerini kontrol edin.</p>}
    {problem&&<p className="notice warning" role="alert">{problem} <button className="text-btn" onClick={()=>setAttempt(n=>n+1)}>Yenile</button></p>}
    {!demo&&connections.some(c=>(c.channel==="hepsiburada"||c.channel==="n11")&&c.reportPartial)&&
      <p className="notice warning">Hepsiburada ve n11 gönderilerinde iade sonrası net satış doğrulanamadığında kâr alanı boş kalır.</p>}
    {loading&&<p className="notice" role="status">Maliyet, kargo ve komisyon kayıtları yükleniyor…</p>}
    {changed&&<p className="notice success" role="status">{changed}</p>}
    {channel!=="manual"&&connections.length>0&&(partial||(!demo&&validDates&&startAt<coverage))&&<p className="notice warning">Aktarım kapsamı sınırlı. Tutarlar alınabilen sipariş satırlarını gösterir. Satır ayrıntıları için mağaza verilerini yenileyin.</p>}
    <section className="panel record-panel management-ranking">
      <div className="section-heading">
        <div className="section-inline"><span className="section-icon"><ChartNoAxesCombined size={19}/></span><h2>En çok satılan ürünler</h2></div>
        <div className="management-segment" role="group" aria-label="Ürün sıralaması">
          <button type="button" aria-pressed={sort==="units"} onClick={()=>setSort("units")}>Net adet</button>
          <button type="button" aria-pressed={sort==="profit"} onClick={()=>setSort("profit")}>Kâr</button>
        </div>
      </div>
      {chart.length?<ol className="management-ranks">{chart.map((g,i)=><li key={g.key}>
        <button type="button" aria-pressed={g.key===selected} onClick={()=>{setSelected(selected===g.key?"":g.key);setPage(1);}}>
          <span className="rank-number" aria-hidden="true">{i+1}</span>
          <span className="rank-product"><b>{g.records[0].line.name||"Ürün adı eksik"}</b><small>{g.records[0].line.sku||"SKU eksik"}</small></span>
          <span className="rank-units">
            <strong>{countText(g.total.units)} adet</strong>
            <span className="rank-track" aria-hidden="true"><span style={{width:100*g.total.units/largestUnits+"%"}}/></span>
          </span>
          <span className="rank-sale"><small>Net satış</small>{g.records.some(r=>r.line.sales!==null)?moneyLabel(g.total.sales):"—"}</span>
          <span className="rank-profit"><small>Net kâr</small><strong className={signClass(g.total.profit)}>{g.total.complete?moneyLabel(g.total.profit):"—"}</strong></span>
        </button>
      </li>)}</ol>:<p className="management-caption">Bu filtrelerle listelenecek ürün bulunamadı.</p>}
    </section>
    <section className="panel record-panel management-orders">
      <div className="section-heading">
        <div className="section-inline"><span className="section-icon"><ClipboardList size={19}/></span>
          <div><h2>Sipariş bazında kârlılık</h2><p className="management-orders-count">{countText(orders.length)} sipariş · {countText(visible.length)} ürün satırı</p></div>
        </div>
        {selected&&<button type="button" className="btn subtle management-selection" onClick={()=>{setSelected("");setPage(1);}}>{selectedName||"Ürün filtresi"} · Temizle</button>}
      </div>
      {orders.length?<><div className="management-table-scroll"><table className="management-table" aria-label="Sipariş kârlılığı" role="table"><thead><tr>
        {["Ürün","Net satış","Ürün maliyeti","Kargo ve komisyon","Net kâr","Son stok / fiyat"].map(t=><th scope="col" key={t}>{t}</th>)}
      </tr></thead>{orders.slice((current-1)*8,current*8).map(([key,rows])=>{
        const s=rows[0].shipment,sub=totals(rows);
        const subCommission=commissionTotals(rows.map(r=>({profit:r.profit,sales:r.line.sales,commission:commission(r)})));
        const subNet=orderTotal(rows,net),subSales=orderTotal(rows,r=>r.line.sales);
        const label=rows.length<(s.lines?.length??0)||selected||term||status!=="all"?"Gösterilen satırların toplamı":"Sipariş toplamı";
        const expanded=openOrders.has(key);
        return <tbody className="management-order-group" key={key} role="rowgroup" data-open={expanded||undefined}>
          <tr className="management-order" role="row"><th scope="rowgroup" colSpan={6}><div>
            <strong>{s.number}</strong><ChannelName channel={s.channel}/><small className="store-identity">{s.account}</small>
            <time dateTime={new Date(s.at).toISOString()}>{dateTime(s.at,{day:"numeric",month:"short",year:"numeric"})}</time>
          </div>
            <button type="button" className="management-order-toggle" aria-expanded={expanded} onClick={()=>toggleOrder(key)}
              aria-label={`${s.number} siparişi · tutar ${value(subSales,currency)} · net kâr ${value(subNet,currency)} · ${expanded?"satırları gizle":"satırları göster"}`}>
              <span><small>Tutar</small><b>{value(subSales,currency)}</b></span>
              <span><small>Net kâr</small><b className={subNet===null?"":signClass(subNet)}>{value(subNet,currency)}</b></span>
              <ChevronDown size={18} aria-hidden="true"/></button></th></tr>
          {rows.map(r=>{
            const result=commission(r),profit=net(r),sales=r.line.sales;
            const saleUnit=sales!==null&&r.line.units?sales/r.line.units:null;
            return <tr className="management-line" role="row" key={lineKey(r.shipment.id,r.line.id)}>
              <td className="management-identity" role="cell"><button type="button" className="text-btn management-product" onClick={()=>setDetail(r)}>{r.line.name||"Ürün adı eksik"}</button><small>{r.line.sku||"SKU eksik"}</small></td>
              <td data-label="Net satış" role="cell"><strong>{value(sales,currency)}</strong>
                <small>{r.line.units===null?"Adet bilinmiyor":countText(r.line.units)+" net adet"} · {value(saleUnit,currency)} / birim</small></td>
              <td data-label="Ürün maliyeti" role="cell"><strong>{value(r.cost,currency)}</strong><small>{value(r.unitCost,currency)} / birim</small></td>
              <td className="management-expenses" data-label="Kargo ve komisyon" role="cell">
                <span><span>Kargo</span> <b>{value(r.shipping,currency)}</b></span>
                <span><span>Komisyon</span> <b>{value(result?.amount??null,currency)}</b></span>
                <small>{commissionSource(result)}</small>
              </td>
              <td className="management-net-profit" data-label="Net kâr" role="cell">
                <OrderProfit net={profit} margin={profit!==null&&sales!==null&&sales>0?100*profit/sales:null} currency={currency}/>
              </td>
              <td className="management-desktop-stock" role="cell"><Catalog products={matches(r)} updates={updates}/></td>
            </tr>;
          })}
          <tr className="management-subtotal" role="row">
            <td className="management-identity" role="cell"><strong>{label}</strong></td>
            <td data-label="Net satış" role="cell"><strong>{value(orderTotal(rows,r=>r.line.sales),currency)}</strong>
              <small>{rows.every(r=>r.line.units!==null)?countText(sub.units)+" net adet":"Adet bilinmiyor"}</small></td>
            <td data-label="Ürün maliyeti" role="cell"><strong>{value(orderTotal(rows,r=>r.cost),currency)}</strong></td>
            <td className="management-expenses" data-label="Kargo ve komisyon" role="cell">
              <span><span>Kargo</span> <b>{value(orderTotal(rows,r=>r.shipping),currency)}</b></span>
              <span><span>Komisyon</span> <b>{value(subCommission.known===rows.length?subCommission.commission:null,currency)}</b></span>
            </td>
            <td className="management-net-profit" data-label="Net kâr" role="cell">
              <OrderProfit net={subNet} margin={subNet!==null&&subSales!==null&&subSales>0?100*subNet/subSales:null} currency={currency}/>
            </td>
            <td className="management-desktop-stock" role="cell"/>
          </tr>
        </tbody>;
      })}</table></div><Pagination total={orders.length} page={current} setPage={setPage} size={8}/></>:<div className="empty"><h3>Sipariş satırı bulunamadı</h3><p>Tarih ve filtreleri kontrol edin.</p></div>}
    </section>
    {dialogs}
  </div>;
}
