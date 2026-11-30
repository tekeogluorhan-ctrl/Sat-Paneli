"use client";
import { useState } from "react";
import { Search, Download, ChevronLeft, ChevronRight, Boxes, ShoppingBag } from "lucide-react";
import { channelIds, names, recordKey, storeKey, amountText, countText, states, dateTime, type Channel, type Order, type StockGroup, type Product, type Connected } from "@/lib/commerce/model";
import { orderPivot } from "@/lib/commerce/order-filters";
import { ChannelName, StatusTag, Dialog, saveCsv, type OrderFilter, type StockFilter } from "./panel-ui";

const stamp=(at:number)=> dateTime(at,{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});
const normalized=(s:string)=>s.trim().toLocaleLowerCase("tr");
const stockFlag=(g:StockGroup)=> g.ambiguous ? "Kod tekrarı" : g.diff ? "Stok farkı" : g.low ? "Düşük stok" : g.entries.length===1 ? "Tek mağaza" : g.entries.some(p=>p.quantity===null) ? "Stok belirtilmedi" : "Eşleşiyor";
function stockClass(g:StockGroup){return g.ambiguous||g.diff?"s-returned":g.low?"s-preparing":g.entries.length===1||g.entries.some(p=>p.quantity===null)?"s-other":"s-delivered";}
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
function OrderTable({rows,onDetail}:{rows:Order[];onDetail:(row:Order)=>void}) {
  return <div className="table-wrap"><table className="order-table"><thead><tr><th>Sipariş / ilk ürün</th><th>Kanal</th><th>Tarih</th><th>Durum</th><th className="num">Tutar</th></tr></thead>
    <tbody>{rows.map(o=><tr key={recordKey(o)}><td data-head="Sipariş"><button className="order-link" onClick={()=>onDetail(o)}>{o.number}</button><small className="truncate">{o.title||"Ürün bilgisi yok"}</small></td>
      <td data-head="Kanal"><ChannelName channel={o.channel}/>{o.account&&<small className="store-identity">{o.account}</small>}</td><td data-head="Tarih" className="date-cell">{stamp(o.at)}</td><td data-head="Durum"><StatusTag status={o.status}/></td><td data-head="Tutar" className="num amount">{amountText(o.amount,o.currency,true)}</td></tr>)}</tbody></table></div>;
}
export function Recent({rows,onDetail,allOrders}:{rows:Order[];onDetail:(row:Order)=>void;allOrders:()=>void}) {
  return <section className="panel record-panel"><div className="section-heading"><div className="section-inline"><span className="section-icon"><ShoppingBag size={19}/></span><h2>Son siparişler</h2></div><button className="text-btn" onClick={allOrders}>Tüm siparişler</button></div>
  {rows.length?<OrderTable rows={rows.slice(0,5)} onDetail={onDetail}/>:<Empty/>}</section>;
}
function OrderFilterChoices<T extends string>({title,choices,selected,onChange}:{
  title:string; choices:{value:T;label:string;count:number}[]; selected:T; onChange:(value:T)=>void;
}) {
  return <div className="order-filter-group" role="group" aria-label={title}>
    <span className="order-filter-title" aria-hidden="true">{title}</span>
    <div className="order-filter-choices">
      {choices.map(({value,label,count})=><button className="order-filter-button" type="button" key={value}
        aria-pressed={value===selected} onClick={()=>onChange(value)}>
        {label}
        <span className="order-filter-count">{countText(count)}<span className="sr-only"> kayıt</span></span>
      </button>)}
    </div>
  </div>;
}
export function Orders({orders,filter,setFilter,channel,setChannel,onDetail,demo,connections}:{connections:Connected[];orders:Order[];filter:OrderFilter;setFilter:(v:OrderFilter)=>void;channel:Channel|"all";setChannel:(v:Channel|"all")=>void;onDetail:(o:Order)=>void;demo:boolean}) {
  const [q,setQ]=useState(""), [page,setPage]=useState(1),[store,setStore]=useState("all");
  const available=connections.filter(c=>channel==="all"||c.channel===channel);
  const account=available.some(c=>storeKey(c.channel,c.label)===store)?store:"all";
  const scoped=account==="all"?orders:orders.filter(o=>storeKey(o.channel,o.account)===account);
  const platforms=demo?undefined:connections.map(c=>c.channel);
  const {rows,channels,statuses}=orderPivot(scoped,q,channel,filter,platforms);
  const stores=[{value:"all",label:"Tüm mağazalar",count:orderPivot(orders,q,channel,filter).rows.length},
    ...available.map(c=>({value:storeKey(c.channel,c.label),label:names[c.channel]+" · "+c.label,
      count:orderPivot(orders.filter(o=>o.channel===c.channel&&o.account===c.label),q,channel,filter).rows.length}))];
  const current=Math.min(page,Math.max(1,Math.ceil(rows.length/12)));
  const download=()=>saveCsv((demo?"ornek-":"")+"siparisler", [["Kanal","Mağaza","Sipariş","Kayıt / paket","Tarih (Türkiye)","Durum","Tutar","Para birimi","İlk ürün","İlk ürün kodu"],
    ...rows.map(o=>[names[o.channel],o.account??"",o.number,o.id,dateTime(o.at,{dateStyle:"short",timeStyle:"short"}),states[o.status],o.amount,o.currency,o.title,o.sku])]);
  const clear=()=>{setQ("");setFilter("all");setChannel("all");setStore("all");setPage(1);};
  return <section className="panel record-panel"><div className="section-heading"><div className="section-inline"><span className="section-icon"><ShoppingBag size={19}/></span><h2>Sipariş kayıtları</h2></div>
    <button className="btn subtle" disabled={!rows.length} onClick={download}><Download size={16}/> CSV indir</button></div>
    <div className="filters order-filters">
      <div className="order-filter-search">
        <SearchBox q={q} setQ={s=>{setQ(s);setPage(1);}} placeholder="Sipariş no, ilk ürün veya ürün kodu ara"/>
        {(q||channel!=="all"||account!=="all"||filter!=="all")&&rows.length>0&&<button className="text-btn" type="button" onClick={clear}>Temizle</button>}
      </div>
      <OrderFilterChoices title="Satış kanalı" choices={channels} selected={channel} onChange={v=>{setChannel(v);setStore("all");setPage(1);}}/>
      {available.length>1&&<OrderFilterChoices title="Mağaza" choices={stores} selected={account} onChange={v=>{setStore(v);setPage(1);}}/>}
      <OrderFilterChoices title="Sipariş durumu" choices={statuses} selected={filter} onChange={v=>{setFilter(v);setPage(1);}}/>
      <span className="sr-only" role="status">{countText(rows.length)} kayıt</span>
    </div>
    {rows.length?<OrderTable rows={rows.slice((current-1)*12,current*12)} onDetail={onDetail}/>:<Empty onClear={clear}/>}
    <Pagination total={rows.length} page={current} setPage={setPage}/><p className="table-note">Ayrı paketler ayrı satırda görünür. Özette sipariş adedi, her mağazanın tekil sipariş numaralarıyla hesaplanır.</p></section>;
}
export function OrderDetail({o,close}:{o:Order;close:()=>void}) {
  return <Dialog title={"Sipariş "+o.number} onClose={close}><div className="detail-banner"><ChannelName channel={o.channel}/><StatusTag status={o.status}/></div><dl className="details">
    <dt>Tutar</dt><dd>{amountText(o.amount,o.currency,true)}</dd><dt>Sipariş tarihi</dt><dd>{dateTime(o.at,{dateStyle:"long",timeStyle:"short"})}</dd><dt>İlk ürün</dt><dd>{o.title||"—"}</dd><dt>Ürün kodu</dt><dd className="mono">{o.sku||"—"}</dd>
    {o.account&&<><dt>Mağaza</dt><dd className="store-identity">{o.account}</dd></>}{o.channel!=="shopify"&&o.channel!=="hepsiburada"&&<><dt>Paket numarası</dt><dd className="mono">{o.id}</dd></>}{o.raw&&<><dt>Kanalın bildirdiği durum</dt><dd>{o.raw}</dd></>}</dl>
    <div className="dialog-actions"><button className="btn primary" onClick={close}>Tamam</button></div></Dialog>;
}
function StockCell({items}:{items:Product[]}) {
  return items.length===1?<><strong>{items[0].quantity===null?"Belirtilmedi":countText(items[0].quantity)+" adet"}</strong><small>{amountText(items[0].price,items[0].currency,true)}</small></>:items.length>1?<span>{items.length} kayıt</span>:<span className="muted">—</span>;
}
export function Stock({groups,filter,setFilter,demo,onAnalyze}:{groups:StockGroup[];filter:StockFilter;setFilter:(f:StockFilter)=>void;demo:boolean;onAnalyze:(p:Product)=>void}) {
  const [q,setQ]=useState(""),[page,setPage]=useState(1),[detail,setDetail]=useState<StockGroup|null>(null);
  const filtered=groups.filter(g=>(filter==="all"||g[filter])&&normalized([g.sku,...g.entries.map(e=>e.name)].join(" ")).includes(normalized(q)));
  const current=Math.min(page,Math.max(1,Math.ceil(filtered.length/12)));
  const columns=channelIds.filter(c=>groups.some(g=>g.entries.some(p=>p.channel===c)));
  const opts: [StockFilter,string][]=[["all","Tüm ürünler"],["diff","Stok farkı"],["low","Düşük stok"]];
  const download=()=>saveCsv((demo?"ornek-":"")+"urunler-ve-stok", [["Ürün kodu","Ürün","Kanal","Mağaza","Stok","Fiyat","Para birimi","Kontrol"],...filtered.flatMap(g=>g.entries.map(p=>[g.sku,p.name,names[p.channel],p.account??"",p.quantity,p.price,p.currency,stockFlag(g)]))]);
  return <section className="panel record-panel"><div className="section-heading"><div className="section-inline"><span className="section-icon"><Boxes size={19}/></span><h2>Stok karşılaştırması</h2></div><button className="btn subtle" disabled={!filtered.length} onClick={download}><Download size={16}/> CSV indir</button></div>
    <div className="filters stock-filters"><div className="segmented">{opts.map(([k,v])=><button data-on={k===filter} aria-pressed={k===filter} key={k} onClick={()=>{setFilter(k);setPage(1);}}>{v}</button>)}</div><SearchBox q={q} setQ={s=>{setQ(s);setPage(1);}} placeholder="Ürün adı veya kodu ara"/></div>
    {filtered.length?<div className="table-wrap"><table className="stock-table"><thead><tr><th>Ürün / ürün kodu</th>{columns.map(c=><th key={c}>{names[c]}</th>)}<th>Kontrol</th></tr></thead><tbody>{filtered.slice((current-1)*12,current*12).map(g=><tr key={g.key}>
    <td data-head="Ürün"><button className="product-link" onClick={()=>setDetail(g)}>{g.name}</button><small className="mono">{g.sku||"Ürün kodu yok"}</small></td>
    {columns.map(c=><td className="stock-channel" key={c} data-head={names[c]}><StockCell items={g.entries.filter(e=>e.channel===c)}/></td>)}<td className="stock-control" data-head="Kontrol"><span className={"status-tag "+stockClass(g)}>{stockFlag(g)}</span></td></tr>)}</tbody></table></div>:<Empty kind="ürün" onClear={()=>{setQ("");setFilter("all");}}/>}
    <Pagination total={filtered.length} page={current} setPage={setPage}/><p className="table-note">Kanallar aynı ürün kodu (SKU) üzerinden eşleştirilir. Düşük stok eşiği mağaza başına 5 adettir.</p>
    {detail&&<Dialog title={detail.name} onClose={()=>setDetail(null)}><div className="detail-banner"><span className="mono">{detail.sku||"Ürün kodu yok"}</span><span className={"status-tag "+stockClass(detail)}>{stockFlag(detail)}</span></div>
      {detail.entries.map(p=><div className="stock-detail" key={recordKey(p)}><div><ChannelName channel={p.channel}/>{p.account&&<small className="store-identity">{p.account}</small>}</div><div><b>{p.quantity==null?"Stok belirtilmedi":p.quantity+" adet"}</b><small>{amountText(p.price,p.currency,true)}</small><button className="text-btn analyze-link" onClick={()=>onAnalyze(p)}>Kârlılığı hesapla</button></div></div>)}
      {detail.ambiguous&&<p className="table-note">Aynı mağazada bu kodu taşıyan birden fazla varyant var. Stok karşılaştırması için varyantların ayrı kodları olmalı.</p>}
      <div className="dialog-actions"><button className="btn primary" onClick={()=>setDetail(null)}>Tamam</button></div></Dialog>}</section>;
}
