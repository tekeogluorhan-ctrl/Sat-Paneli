"use client";
import { useEffect, useState } from "react";
import { Search, Download, ChevronLeft, ChevronRight, ShoppingBag } from "lucide-react";
import { salesNames, recordKey, storeKey, amountText, countText, states, dateTime, type SalesChannel, type Order, type Connected } from "@/lib/commerce/model";
import { orderPivot } from "@/lib/commerce/order-filters";
import { directOrderProfit, exampleOrderProfit, initialOrderProfit, orderProfitKey, type OrderProfit, type OrderProfitReport } from "@/lib/commerce/order-profit";
import { money } from "@/lib/commerce/profit";
import { ChannelMark, ChannelName, StatusTag, Dialog, saveCsv, type OrderFilter } from "./panel-ui";

const stamp=(at:number)=> dateTime(at,{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});
function Empty({onClear,kind="sipariş"}:{onClear?:()=>void;kind?:string}) {
  return <div className="empty"><Search size={25}/><h3>Gösterilecek {kind} yok</h3><p>Seçili dönemi veya filtreleri kontrol edin.</p>{onClear&&<button className="text-btn" onClick={onClear}>Filtreleri temizle</button>}</div>;
}
export function SearchBox({q,setQ,placeholder}:{q:string;setQ:(s:string)=>void;placeholder:string}) {
  return <label className="search-box"><Search size={17}/><input aria-label={placeholder} placeholder={placeholder} value={q} onChange={e=>setQ(e.target.value)}/></label>;
}
export function Pagination({page,setPage,total,size=12}:{page:number;setPage:(n:number)=>void;total:number;size?:number}) {
  const pages=Math.max(1,Math.ceil(total/size));
  if (!total) return null;
  return <div className="paging"><span>{countText(total)} kayıttan {Math.min(total,(page-1)*size+1)}–{Math.min(total,page*size)} gösteriliyor</span>
    <div><button className="icon-btn" aria-label="Önceki sayfa" disabled={page<=1} onClick={()=>setPage(page-1)}><ChevronLeft size={17}/></button>
    <span>{page} / {pages}</span><button className="icon-btn" aria-label="Sonraki sayfa" disabled={page>=pages} onClick={()=>setPage(page+1)}><ChevronRight size={17}/></button></div></div>;
}
function NetProfit({profit,currency}:{profit:OrderProfit;currency:string}) {
  const amount=profit.amount;
  let note="";
  if(profit.source==="returned")note=amount===null?"Kargo teyidi bekleniyor":"Satıcı kargo gideri";
  else if(profit.source==="rate")note="Komisyon oranıyla hesaplandı";
  else if(profit.source==="net"&&amount===null)note="Eksik veri";
  const color=amount===null||amount===0?"":amount<0?" order-net-loss":" order-net-gain";
  return <div className={"order-net-value"+color}>
    <strong>{amount===null?"—":money(amount,currency)}</strong>
    {note&&<small>{note}</small>}
  </div>;
}
function OrderTable({rows,onDetail,netProfit}:{rows:Order[];onDetail:(row:Order)=>void;netProfit?:(row:Order)=>OrderProfit}) {
  return <div className="table-wrap"><table className="order-table"><thead><tr><th>Sipariş / ilk ürün</th><th>Kanal</th><th>Tarih</th><th>Durum</th><th className="num">Tutar</th>{netProfit&&<th className="num">Net kâr</th>}</tr></thead>
    <tbody>{rows.map(o=><tr key={recordKey(o)}><td data-head="Sipariş"><button className="order-link" onClick={()=>onDetail(o)}>{o.number}</button><small className="truncate">{o.title||"Ürün bilgisi yok"}</small></td>
      <td data-head="Kanal"><ChannelName channel={o.channel}/>{o.account&&<small className="store-identity">{o.account}</small>}</td><td data-head="Tarih" className="date-cell">{stamp(o.at)}</td><td data-head="Durum"><StatusTag status={o.status}/></td><td data-head="Tutar" className="num amount">{amountText(o.amount,o.currency,true)}</td>
      {netProfit&&<td className="num order-net-cell"><div className="order-net-line">
        <span className="order-net-mobile-label">Net kâr</span><NetProfit profit={netProfit(o)} currency={o.currency}/>
      </div></td>}</tr>)}</tbody></table></div>;
}
export function Recent({rows,onDetail,allOrders}:{rows:Order[];onDetail:(row:Order)=>void;allOrders:()=>void}) {
  return <section className="panel record-panel"><div className="section-heading"><div className="section-inline"><span className="section-icon"><ShoppingBag size={19}/></span><h2>Son siparişler</h2></div><button className="text-btn" onClick={allOrders}>Tüm siparişler</button></div>
  {rows.length?<OrderTable rows={rows.slice(0,5)} onDetail={onDetail}/>:<Empty/>}</section>;
}
function OrderFilterChoices<T extends string>({title,choices,selected,onChange}:{
  title:string; choices:{value:T;label:string;count:number;channel?:SalesChannel}[]; selected:T; onChange:(value:T)=>void;
}) {
  return <div className="order-filter-group" role="group" aria-label={title}>
    <span className="order-filter-title" aria-hidden="true">{title}</span>
    <div className="order-filter-choices">
      {choices.map(({value,label,count,channel})=><button className="order-filter-button" type="button" key={value}
        aria-pressed={value===selected} onClick={()=>onChange(value)}>
        {channel&&<ChannelMark channel={channel} small/>}
        {label}
        <span className="order-filter-count">{countText(count)}<span className="sr-only"> kayıt</span></span>
      </button>)}
    </div>
  </div>;
}
export function Orders({orders,filter,setFilter,channel,setChannel,demo,connections}:{connections:Connected[];orders:Order[];filter:OrderFilter;setFilter:(v:OrderFilter)=>void;channel:SalesChannel|"all";setChannel:(v:SalesChannel|"all")=>void;demo:boolean}) {
  const [q,setQ]=useState(""), [page,setPage]=useState(1),[store,setStore]=useState("all");
  const [detailKey,setDetailKey]=useState<string|null>(null);
  const [profitFeed,setProfitFeed]=useState<{connections:Connected[];data:OrderProfitReport|null}|null>(null);
  const [attempt,setAttempt]=useState(0);

  useEffect(()=>{
    if(demo||!connections.length)return;
    const controller=new AbortController();
    const {signal}=controller;
    void fetch("/api/management",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"order-profits"}),signal,
    }).then(async response=>{
      if(!response.ok)throw new Error();
      const data=await response.json() as OrderProfitReport;
      if(!signal.aborted)setProfitFeed({connections,data});
    }).catch(()=>{
      if(!signal.aborted)setProfitFeed({connections,data:null});
    });
    return()=>controller.abort();
  },[connections,demo,attempt]);

  const feed=profitFeed?.connections===connections?profitFeed:null;
  const revisions=new Map(connections.map(connection=>[storeKey(connection.channel,connection.label),connection.revision]));
  const netProfit=(order:Order)=>{
    if(order.channel==="manual")return directOrderProfit(order);
    if(demo)return exampleOrderProfit(order);
    const key=storeKey(order.channel,order.account);
    const revision=revisions.get(key);
    const report=feed?.data;
    if(report&&revision&&report.revisions[key]===revision){
      return report.profits[orderProfitKey(order)] ?? initialOrderProfit(order);
    }
    return initialOrderProfit(order);
  };
  const detail=detailKey?orders.find(order=>orderProfitKey(order)===detailKey):undefined;
  const directAccounts=[...new Set(orders.filter(o=>o.channel==="manual").map(o=>o.account??""))];
  const available=[...connections.map(c=>({channel:c.channel,account:c.label})),
    ...directAccounts.map(account=>({channel:"manual" as const,account}))].filter(c=>channel==="all"||c.channel===channel);
  const account=available.some(c=>storeKey(c.channel,c.account)===store)?store:"all";
  const scoped=account==="all"?orders:orders.filter(o=>storeKey(o.channel,o.account)===account);
  const platforms=demo?undefined:[...connections.map(c=>c.channel),...(directAccounts.length?["manual" as const]:[])];
  const {rows,channels,statuses}=orderPivot(scoped,q,channel,filter,platforms);
  const stores=[{value:"all",label:"Tüm mağazalar",count:orderPivot(orders,q,channel,filter).rows.length},
    ...available.map(c=>({value:storeKey(c.channel,c.account),label:salesNames[c.channel]+" · "+c.account,channel:c.channel,
      count:orderPivot(orders.filter(o=>o.channel===c.channel&&o.account===c.account),q,channel,filter).rows.length}))];
  const current=Math.min(page,Math.max(1,Math.ceil(rows.length/12)));
  const download=()=>saveCsv((demo?"ornek-":"")+"siparisler", [["Kanal","Mağaza","Sipariş","Kayıt / paket","Tarih (Türkiye)","Durum","Tutar","Para birimi","İlk ürün","İlk ürün kodu","Net kâr"],
    ...rows.map(o=>{
      const net=netProfit(o).amount;
      return [salesNames[o.channel],o.account??"",o.number,o.id,dateTime(o.at,{dateStyle:"short",timeStyle:"short"}),states[o.status],o.amount,o.currency,o.title,o.sku,net===null?null:net/100];
    })]);
  const clear=()=>{setQ("");setFilter("all");setChannel("all");setStore("all");setPage(1);};
  return <section className="panel record-panel"><div className="section-heading"><div className="section-inline"><span className="section-icon"><ShoppingBag size={19}/></span><h2>Sipariş kayıtları</h2></div>
    <button className="btn subtle" disabled={!rows.length} onClick={download}><Download size={16}/> CSV indir</button></div>
    <div className="filters order-filters">
      <div className="order-filter-search">
        <SearchBox q={q} setQ={s=>{setQ(s);setPage(1);}} placeholder="Sipariş no, ilk ürün veya ürün kodu ara"/>
        {(q||channel!=="all"||account!=="all"||filter!=="all")&&rows.length>0&&<button className="text-btn" type="button" onClick={clear}>Temizle</button>}
      </div>
      <OrderFilterChoices title="Satış kanalı" choices={channels.map(choice=>({...choice,channel:choice.value==="all"?undefined:choice.value}))} selected={channel} onChange={v=>{setChannel(v);setStore("all");setPage(1);}}/>
      {available.length>1&&<OrderFilterChoices title="Mağaza" choices={stores} selected={account} onChange={v=>{setStore(v);setPage(1);}}/>}
      <OrderFilterChoices title="Sipariş durumu" choices={statuses} selected={filter} onChange={v=>{setFilter(v);setPage(1);}}/>
      <span className="sr-only" role="status">{countText(rows.length)} kayıt</span>
    </div>
    {!demo&&channel!=="manual"&&connections.length>0&&(!feed||!feed.data)&&<div className="order-net-notice" role="status">
      {feed?"Net kâr kayıtları yüklenemedi.":"Net kâr kayıtları yükleniyor…"}
      {feed&&<button className="text-btn" type="button" onClick={()=>{setProfitFeed(null);setAttempt(n=>n+1);}}>Tekrar dene</button>}
    </div>}
    {rows.length?<OrderTable rows={rows.slice((current-1)*12,current*12)} netProfit={netProfit}
      onDetail={order=>setDetailKey(orderProfitKey(order))}/>:<Empty onClear={clear}/>}
    <Pagination total={rows.length} page={current} setPage={setPage}/>
    <p className="table-note">Net kâr paket bazında, KDV hariç satıştan ürün maliyeti, satıcı kargosu ve komisyon düşülerek hesaplanır.
      İade giderleri Yönetim Raporu’ndaki doğrulanmış kargo tutarından alınır. Ayrı paketler ayrı satırda görünür.</p>
    {detail&&<OrderDetail o={detail} net={netProfit(detail)} close={()=>setDetailKey(null)}/>}
  </section>;
}
export function OrderDetail({o,close,net}:{o:Order;close:()=>void;net?:OrderProfit}) {
  const direct=o.channel==="manual";
  const profit=net??(direct?directOrderProfit(o):undefined);
  return <Dialog title={"Sipariş "+o.number} onClose={close}><div className="detail-banner"><ChannelName channel={o.channel}/><StatusTag status={o.status}/></div><dl className="details">
    <dt>Tutar</dt><dd>{amountText(o.amount,o.currency,true)}</dd>
    {profit&&<><dt>Net kâr</dt><dd><NetProfit profit={profit} currency={o.currency}/></dd></>}
    <dt>Sipariş tarihi</dt><dd>{dateTime(o.at,{dateStyle:"long",timeStyle:"short"})}</dd>
    {!direct&&<><dt>İlk ürün</dt><dd>{o.title||"—"}</dd><dt>Ürün kodu</dt><dd className="mono">{o.sku||"—"}</dd></>}
    {o.account&&<><dt>{direct?"Stok kaynağı":"Mağaza"}</dt><dd className="store-identity">{o.account}</dd></>}
    {!direct&&o.channel!=="shopify"&&o.channel!=="hepsiburada"&&<><dt>Paket numarası</dt><dd className="mono">{o.id}</dd></>}
    {o.raw&&<><dt>{direct?"Teslimat":"Kanalın bildirdiği durum"}</dt><dd>{o.raw}</dd></>}</dl>
    {direct&&<ul className="direct-receipt-lines" aria-label="Satılan ürünler">
      {o.lines?.map(line=><li key={line.id}><div><strong>{line.name}</strong><small>{line.sku} · {countText(line.ordered)} adet</small></div>
        <b>{line.shippedValue===null?"—":money(line.shippedValue,o.currency)}</b></li>)}
    </ul>}
    <div className="dialog-actions"><button className="btn primary" onClick={close}>Tamam</button></div></Dialog>;
}
