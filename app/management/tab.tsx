"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChartNoAxesCombined, ClipboardList, Package, ReceiptText } from "lucide-react";
import { ChannelName, Dialog, Select } from "../panel-ui";
import { Pagination, SearchBox } from "../records";
import { commissionRequest } from "../commissions/client";
import { basisNames, commissionKey, commissionReview, commissionTotals, sampleCommissionRules, selectCommissionRule,
  type CommissionResult } from "@/lib/commerce/commission";
import { amountText, channelIds, countText, dateTime, day, names, since, type Connected, type Product } from "@/lib/commerce/model";
import { dateFloor, istanbulDate, lineKey, managementDemo, ranked, reportKey, reportRows, totals,
  type EntryKind, type ReportEntry, type ReportInput, type ReportRow } from "@/lib/commerce/management";
import { inputMinor, money, parseMinor, percent, signClass } from "@/lib/commerce/profit";

type Draft={row:ReportRow;kind:EntryKind};
type Reply={entries?:ReportEntry[];entry?:ReportEntry;amount?:number;error?:string};
const value=(n:number|null,c:string)=>n===null?"—":money(n,c);
const simplify=(s:string)=>s.trim().toLocaleLowerCase("tr");
const orderTotal=(rows:ReportRow[],choose:(r:ReportRow)=>number|null)=>rows.every(r=>choose(r)!==null)
  ?rows.reduce((sum,r)=>sum+(choose(r)??0),0):null;
async function requestData(body?:unknown){
  const response=await fetch("/api/management",body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{cache:"no-store"});
  const reply=await response.json() as Reply;
  if(!response.ok)throw new Error(reply.error||"Rapor işlemi tamamlanamadı.");
  return reply;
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
  const lock=useRef(false);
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
    <p className="dialog-help">{kind==="cost"?key:s.number+" · "+s.id} · {names[s.channel]} · KDV hariç {s.currency}</p>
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
        const r=await requestData({action:"invoice",key,channel:s.channel,account:s.account,currency:s.currency,...item});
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
  result?.source==="rule"?"Orandan hesaplandı":"Komisyon eksik";
const afterCommission=(row:ReportRow,result:CommissionResult|undefined)=>
  row.profit===null||result?.amount==null?null:row.profit-result.amount;

function VerifyCommission({result,onClose,onSaved}:{result:CommissionResult;onClose:()=>void;onSaved:()=>void}){
  const [problem,setProblem]=useState(""),[busy,setBusy]=useState(false);
  const lock=useRef(false);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(lock.current)return;
    const form=new FormData(e.currentTarget);
    const amount=parseMinor(String(form.get("amount")??""));
    const reference=String(form.get("reference")??"").trim();
    if(amount===null||!reference){setProblem("Tutarı ve hakediş veya fatura referansını gir.");return;}
    lock.current=true;setBusy(true);setProblem("");
    try{
      await commissionRequest({action:"verify",key:result.key,snapshot:result.snapshot,revision:result.revision??null,amount,reference});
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
  return products.length?<ul className="management-catalog">{products.map(p=><li key={p.channel+p.id}>
    <ChannelName channel={p.channel}/><strong>{p.quantity===null?"Stok bilinmiyor":countText(p.quantity)+" adet"}</strong>
    <span>{amountText(p.price,p.currency,true)}</span>
    {updates.has(p.channel)&&<small>{dateTime(updates.get(p.channel)!,{dateStyle:"short",timeStyle:"short"})}</small>}
  </li>)}</ul>:<span className="muted">Katalogda eşleşme yok</span>;
}

export default function ManagementTab({connections,now,demo,signedIn}:{connections:Connected[];now:number;demo:boolean;signedIn:boolean}){
  const [entries,setEntries]=useState<ReportEntry[]>([]),[problem,setProblem]=useState(""),[loading,setLoading]=useState(false),[attempt,setAttempt]=useState(0);
  const [start,setStart]=useState(istanbulDate(since(now,7))),[end,setEnd]=useState(istanbulDate(now));
  const [channel,setChannel]=useState("all"),[chosen,setCurrency]=useState("TRY"),[status,setStatus]=useState("all");
  const [term,setTerm]=useState(""),[orderNo,setOrderNo]=useState(""),[sort,setSort]=useState("units");
  const [selected,setSelected]=useState(""),[page,setPage]=useState(1);
  const [detail,setDetail]=useState<ReportRow|null>(null),[editor,setEditor]=useState<Draft|null>(null);
  const [changed,setChanged]=useState("");
  const [commissionResults,setCommissionResults]=useState<CommissionResult[]>([]);
  const [verifying,setVerifying]=useState<CommissionResult|null>(null);
  useEffect(()=>{
    if(!signedIn||demo)return;
    let active=true;
    setLoading(true);setProblem("");
    void Promise.allSettled([requestData(),commissionRequest({action:"report"})]).then(([report,commissions])=>{
      if(!active)return;
      if(report.status==="fulfilled")setEntries(report.value.entries??[]);
      if(commissions.status==="fulfilled")setCommissionResults(commissions.value.results??[]);
      else setCommissionResults([]);
      if(report.status==="rejected"||commissions.status==="rejected"){
        const reason=report.status==="rejected"?report.reason:commissions.status==="rejected"?commissions.reason:undefined;
        setProblem(reason instanceof Error?reason.message:"Rapor açılamadı.");
      }
      setLoading(false);
    });
    return()=>{active=false;};
  },[signedIn,demo,attempt,connections]);
  const data=useMemo(()=>demo?managementDemo(now):{
    shipments:connections.flatMap(c=>c.orders.map(o=>({...o,account:c.label}))),
    products:connections.flatMap(c=>c.products),entries,
  },[demo,connections,entries,now]);
  const updates=new Map(connections.map(c=>[c.channel,c.syncedAt]));
  const codes=[...new Set(data.shipments.map(s=>s.currency))].sort();
  const currency=codes.includes(chosen)?chosen:codes[0]??"TRY";
  const allRows=useMemo(()=>reportRows(data.shipments,data.products,data.entries),[data]);
  const commissionByLine=useMemo(()=>{
    if(!demo)return new Map(commissionResults.map(r=>[r.key,r]));
    const rules=sampleCommissionRules();
    return new Map(allRows.map(({shipment,line})=>{
      const category=line.category,rule=category?selectCommissionRule(rules,{...shipment,categoryId:category.id,
        units:line.units??0,net:line.sales,gross:line.commissionGross??null}):undefined;
      const result=commissionReview(shipment,line,rule,category);
      return [result.key,result];
    }));
  },[allRows,commissionResults,demo]);
  const commission=(r:ReportRow)=>commissionByLine.get(commissionKey(r.shipment,r.line));
  const startAt=dateFloor(start),endAt=dateFloor(end)+day;
  const validDates=Number.isFinite(startAt)&&Number.isFinite(endAt)&&startAt<endAt;
  const filtered=allRows.filter(r=>validDates&&r.shipment.at>=startAt&&r.shipment.at<endAt&&
    (channel==="all"||r.shipment.channel===channel)&&r.shipment.currency===currency&&
    simplify(r.line.name+" "+r.line.sku).includes(simplify(term))&&simplify(r.shipment.number).includes(simplify(orderNo))&&
    (status==="all"||(status==="missing"?r.profit===null:r.profit!==null&&(status==="loss"?r.profit<0:r.profit>=0))));
  const chart=ranked(filtered,sort==="profit").filter(g=>g.total.units>0||sort==="profit").slice(0,10);
  const visible=selected?filtered.filter(r=>r.productKey===selected):filtered;
  const summary=totals(visible);
  const commissionSummary=commissionTotals(visible.map(r=>({profit:r.profit,sales:r.line.sales,commission:commission(r)})));
  const ordered=new Map<string,ReportRow[]>();
  for(const r of [...visible].sort((a,b)=>b.shipment.at-a.shipment.at)){
    const key=reportKey(r.shipment),group=ordered.get(key)??[];group.push(r);ordered.set(key,group);
  }
  const orders=[...ordered],current=Math.min(page,Math.max(1,Math.ceil(orders.length/8)));
  const selectedName=filtered.find(r=>r.productKey===selected)?.line.name;
  const partial=connections.some(c=>c.partial||c.reportPartial||c.orders.some(o=>!o.lines?.length)||!!c.error);
  const coverage=connections.length?Math.max(...connections.map(c=>since(c.syncedAt,14))):since(now,14);
  const matches=(r:ReportRow)=>r.productKey.startsWith("sku:")?data.products.filter(p=>p.sku===r.productKey.slice(4)):r.product?[r.product]:[];
  function resetPage(){setPage(1);setSelected("");}
  async function save(input:ReportInput&{invoice?:string;vat?:number}){
    const r=await requestData({action:"save",...input});
    const saved=r.entry;
    if(!saved)throw new Error("Kayıt yanıtı alınamadı.");
    setEntries(prev=>[...prev.filter(e=>e.channel!==saved.channel||e.account!==saved.account||e.currency!==saved.currency||
      e.kind!==saved.kind||e.key!==saved.key||e.effective!==saved.effective),saved]);
    setEditor(null);setChanged("Rapor kaydı güncellendi.");
  }
  const moneyLabel=(n:number)=>value(n,currency);
  return <div className="view-stack management-view">
    <section className="panel management-filters" aria-label="Yönetim raporu filtreleri">
      <label className="field">Başlangıç<input type="date" value={start} onChange={e=>{setStart(e.target.value);resetPage();}}/></label>
      <label className="field">Bitiş<input type="date" value={end} onChange={e=>{setEnd(e.target.value);resetPage();}}/></label>
      <Select label="Rapor kanalı" value={channel} onChange={v=>{setChannel(v);resetPage();}}><option value="all">Tüm kanallar</option>{channelIds.map(c=><option value={c} key={c}>{names[c]}</option>)}</Select>
      <Select label="Rapor para birimi" value={currency} onChange={v=>{setCurrency(v);resetPage();}}>{(codes.length?codes:[currency]).map(c=><option key={c}>{c}</option>)}</Select>
      <Select label="Kârlılık sonucu" value={status} onChange={v=>{setStatus(v);resetPage();}}><option value="all">Tüm sonuçlar</option><option value="profit">Kârlı / başabaş</option><option value="loss">Zararda</option><option value="missing">Eksik veri</option></Select>
      <SearchBox q={term} setQ={v=>{setTerm(v);resetPage();}} placeholder="Ürün veya SKU ara"/>
      <SearchBox q={orderNo} setQ={v=>{setOrderNo(v);resetPage();}} placeholder="Sipariş no ara"/>
    </section>
    {!validDates&&<p className="notice warning" role="alert">Başlangıç ve bitiş tarihlerini kontrol edin.</p>}
    {problem&&<p className="notice warning" role="alert">{problem} <button className="text-btn" onClick={()=>setAttempt(n=>n+1)}>Yenile</button></p>}
    {loading&&<p className="notice" role="status">Maliyet, kargo ve komisyon kayıtları yükleniyor…</p>}
    {changed&&<p className="notice success" role="status">{changed}</p>}
    {(partial||(!demo&&validDates&&startAt<coverage))&&<p className="notice warning">Aktarım kapsamı sınırlı. Tutarlar alınabilen sipariş satırlarını gösterir. Satır ayrıntıları için mağaza verilerini yenileyin.</p>}
    {demo&&<p className="management-caption">Temsili sipariş verileri · KDV hariç</p>}
    <div className="profit-totals management-totals">
      <div className="profit-total hero"><span>Kargo sonrası kâr</span><strong>{summary.complete?moneyLabel(summary.profit):"—"}</strong><small>{summary.complete} hesaplanan · {summary.missing} eksik satır</small></div>
      <div className="profit-total"><span>Net ürün satışı</span><strong>{visible.some(r=>r.line.sales!==null)?moneyLabel(summary.sales):"—"}</strong><small>{countText(summary.units)} net adet</small></div>
      <div className="profit-total"><span>Bilinen ürün maliyeti</span><strong>{visible.some(r=>r.cost!==null)?moneyLabel(summary.cost):"—"}</strong><small>KDV hariç</small></div>
      <div className="profit-total"><span>Bilinen satıcı kargosu</span><strong>{visible.some(r=>r.shipping!==null)?moneyLabel(summary.shipping):"—"}</strong><small>KDV hariç</small></div>
      <div className="profit-total"><span>Kargo sonrası marj</span><strong>{percent(summary.margin)}</strong><small>Hesaplanabilen satışlara göre</small></div>
      <div className="profit-total"><span>Bilinen komisyon</span><strong>{commissionSummary.known?moneyLabel(commissionSummary.commission):"—"}</strong><small>KDV hariç · {commissionSummary.known} satır</small></div>
      <div className="profit-total hero"><span>Komisyon sonrası kâr</span><strong>{commissionSummary.complete?moneyLabel(commissionSummary.profit):"—"}</strong>
        <small>{commissionSummary.complete} hesaplanan · {visible.length-commissionSummary.complete} eksik · {commissionSummary.estimated} orandan</small></div>
      <div className="profit-total"><span>Komisyon sonrası marj</span><strong>{percent(commissionSummary.margin)}</strong><small>Hesaplanabilen satışlara göre</small></div>
    </div>
    <section className="panel record-panel management-ranking">
      <div className="section-heading"><div className="section-inline"><span className="section-icon"><ChartNoAxesCombined size={19}/></span><h2>En çok satılan ürünler</h2></div>
        <Select value={sort} label="Ürün sıralaması" onChange={setSort}><option value="units">Net adede göre</option><option value="profit">Kâra göre</option></Select></div>
      {chart.length?<div className="management-ranks">{chart.map((g,i)=><button key={g.key} aria-pressed={g.key===selected} onClick={()=>{setSelected(selected===g.key?"":g.key);setPage(1);}}>
        <span className="rank-number">{i+1}</span><span className="rank-product"><b>{g.records[0].line.name||"Ürün adı eksik"}</b><small>{g.records[0].line.sku||"SKU eksik"}</small></span>
        <strong>{countText(g.total.units)} adet</strong><span>{g.records.some(r=>r.line.sales!==null)?moneyLabel(g.total.sales):"—"}<small>Net satış</small></span>
        <span className={signClass(g.total.profit)}>{g.total.complete?moneyLabel(g.total.profit):"—"}<small>Kargo sonrası kâr</small></span>
      </button>)}</div>:<p className="management-caption">Bu filtrelerle listelenecek ürün bulunamadı.</p>}
    </section>
    <section className="panel record-panel"><div className="section-heading"><div className="section-inline"><span className="section-icon"><ClipboardList size={19}/></span><h2>Sipariş bazında kârlılık</h2></div>
      {selected&&<button className="btn subtle" onClick={()=>{setSelected("");setPage(1);}}>{selectedName||"Ürün filtresi"} · Temizle</button>}</div>
      {orders.length?<><div className="profit-table-scroll"><table className="management-table"><thead><tr>
        {["Sipariş / ürün","Net adet","Birim satış","Net satış","Birim maliyet","Ürün maliyeti","Kargo payı","Kargo sonrası kâr","Komisyon / sonrası kâr","Son stok / fiyat"].map(t=><th key={t}>{t}</th>)}
      </tr></thead><tbody>{orders.slice((current-1)*8,current*8).map(([key,rows])=>{
        const s=rows[0].shipment,sub=totals(rows),complete=sub.missing===0;
        const subCommission=commissionTotals(rows.map(r=>({profit:r.profit,sales:r.line.sales,commission:commission(r)})));
        return <Fragment key={key}><tr className="management-order"><th colSpan={10}>{s.number} · {names[s.channel]} · {dateTime(s.at,{day:"numeric",month:"short",year:"numeric"})}</th></tr>
          {rows.map(r=>{
            const result=commission(r),profit=afterCommission(r,result);
            return <tr className="management-line" key={lineKey(r.shipment.id,r.line.id)}>
            <td><button className="text-btn management-product" onClick={()=>setDetail(r)}>{r.line.name||"Ürün adı eksik"}</button><small>{r.line.sku||"SKU eksik"}</small></td>
            <td data-label="Net adet">{r.line.units===null?"—":countText(r.line.units)}</td>
            <td data-label="Birim satış">{value(r.line.sales!==null&&r.line.units?r.line.sales/r.line.units:null,currency)}</td>
            <td data-label="Net satış">{value(r.line.sales,currency)}</td><td data-label="Birim maliyet">{value(r.unitCost,currency)}</td>
            <td data-label="Ürün maliyeti">{value(r.cost,currency)}</td><td data-label="Kargo payı">{value(r.shipping,currency)}</td>
            <td data-label="Kargo sonrası kâr"><strong className={r.profit===null?"":signClass(r.profit)}>{value(r.profit,currency)}</strong><small>{r.profit===null?"Eksik veri":percent(r.line.sales&&r.line.sales>0?100*r.profit/r.line.sales:null)}</small></td>
            <td data-label="Komisyon / sonrası kâr"><span>{value(result?.amount??null,currency)}</span><small>{commissionSource(result)}</small>
              <b>{value(profit,currency)}</b><small>{profit===null||!r.line.sales?"":percent(100*profit/r.line.sales)}</small></td>
            <td className="management-desktop-stock"><Catalog products={matches(r)} updates={updates}/></td>
          </tr>})}
          <tr className="management-subtotal"><td>{rows.length<(s.lines?.length??0)||selected||term||status!=="all"?"Gösterilen satırların toplamı":"Sipariş toplamı"}</td><td>{rows.every(r=>r.line.units!==null)?countText(sub.units):"—"}</td><td/> <td>{value(orderTotal(rows,r=>r.line.sales),currency)}</td><td/>
            <td>{value(orderTotal(rows,r=>r.cost),currency)}</td><td>{value(orderTotal(rows,r=>r.shipping),currency)}</td><td><b>{value(complete?sub.profit:null,currency)}</b><small>{complete?percent(sub.margin):"Eksik veri"}</small></td>
            <td>{value(subCommission.known===rows.length?subCommission.commission:null,currency)}<br/>
              <b>{value(subCommission.complete===rows.length?subCommission.profit:null,currency)}</b>
              <small>{subCommission.complete===rows.length?percent(subCommission.margin):"Eksik veri"}</small></td><td/></tr>
        </Fragment>;
      })}</tbody></table></div><Pagination total={orders.length} page={current} setPage={setPage} size={8}/></>:<div className="empty"><h3>Sipariş satırı bulunamadı</h3><p>Tarih ve filtreleri kontrol edin.</p></div>}
    </section>
    {detail&&!editor&&!verifying&&(()=>{
      const row=allRows.find(r=>r.shipment.channel===detail.shipment.channel&&r.shipment.account===detail.shipment.account&&r.shipment.id===detail.shipment.id&&r.line.id===detail.line.id)??detail;
      const s=row.shipment,result=commission(row);
      return <Dialog title={row.line.name||"Ürün ayrıntıları"} onClose={()=>setDetail(null)}>
        <p className="dialog-help">{s.number} · {names[s.channel]} · {row.line.sku||"SKU eksik"}</p>
        <h3><Package size={16}/> Son katalog kaydı</h3><Catalog products={matches(row)} updates={updates}/>
        <dl className="details">
          <dt>Maliyet kaynağı</dt><dd>{row.costEntry?row.costEntry.source+" · "+(row.costEntry.kind==="cost-line"?"Sipariş satırı":istanbulDate(row.costEntry.effective)):"Maliyet eksik"}</dd>
          <dt>Veri durumu</dt><dd>{[row.line.sales===null?"Satış eksik":"",row.line.units===null?"Net adet eksik":"",row.cost===null?"Maliyet eksik":"",row.shipping===null?"Kargo eksik":""].filter(Boolean).join(" · ")||"Hesaplandı"}</dd>
          <dt>Komisyon</dt><dd>{value(result?.amount??null,s.currency)} · {commissionSource(result)}</dd>
          {result?.rule&&<><dt>Uygulanan kategori ve oran</dt><dd>{result.rule.categoryName} · {percent(result.rule.rateBp/100)} · {basisNames[result.rule.basis]}</dd>
          <dt>Kuralın başlangıcı</dt><dd>{demo?"Temsili oran":istanbulDate(result.rule.from)}</dd></>}
          {result?.basisAmount!==undefined&&<><dt>Komisyon matrahı</dt><dd>{value(result.basisAmount,s.currency)}</dd></>}
          {result?.reason&&<><dt>Komisyon durumu</dt><dd>{result.reason}</dd></>}
          {result?.verifiedNote&&<><dt>Kesinti referansı</dt><dd>{result.verifiedNote}</dd></>}
          <dt>Komisyon sonrası kâr</dt><dd>{value(afterCommission(row,result),s.currency)}</dd>
          <dt>Satıcı kargo payı</dt><dd>{value(row.shipping,s.currency)}</dd>
          <dt>Müşteriden alınan kargo</dt><dd>{amountText(s.customerShipping??null,s.currency,true)}</dd>
          <dt>Gönderi / paket</dt><dd>{s.id}</dd>
        </dl>
        {!demo&&signedIn&&<div className="management-entry-actions">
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
  </div>;
}
