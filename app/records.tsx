"use client";
import { useEffect, useMemo, useState } from "react";
import { Search, Download, ChevronLeft, ChevronRight, ExternalLink, RefreshCw, ShoppingBag } from "lucide-react";
import { salesNames, recordKey, storeKey, amountText, countText, states, dateTime, type SalesChannel, type Order, type Connected } from "@/lib/commerce/model";
import { orderPivot } from "@/lib/commerce/order-filters";
import { combineOrderParts, directOrderCharges, directOrderProfit, exampleOrderProfit, initialOrderProfit, orderProfitKey, type OrderCharges, type OrderProfit, type OrderProfitReport } from "@/lib/commerce/order-profit";
import { cargoCreated, channelPackageKey, chargeScope, packageLabel, packageStatus, summaryOrderDetail, type DetailAddress, type DetailPackage, type OrderDetailData } from "@/lib/commerce/order-detail";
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
    <tbody>{rows.map(o=><tr key={recordKey(o)} className="order-row" onClick={()=>onDetail(o)}><td data-head="Sipariş"><button className="order-link" type="button" aria-haspopup="dialog"
      onClick={event=>{event.stopPropagation();onDetail(o);}}>{o.number}</button><small className="truncate">{o.title||"Ürün bilgisi yok"}</small></td>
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
  // Rapor yalnızca mağazanın güncel aktarım revizyonuyla eşleşiyorsa kullanılır.
  const reportFor=(order:Order)=>{
    const key=storeKey(order.channel,order.account);
    const revision=revisions.get(key);
    const report=feed?.data;
    return report&&revision&&report.revisions[key]===revision?report:null;
  };
  const netProfit=(order:Order)=>{
    if(order.channel==="manual")return directOrderProfit(order);
    if(demo)return exampleOrderProfit(order);
    return reportFor(order)?.profits[orderProfitKey(order)] ?? initialOrderProfit(order);
  };
  const sellerCharges=(order:Order):OrderCharges|undefined=>{
    if(order.channel==="manual")return directOrderCharges(order);
    if(demo)return undefined;
    const report=reportFor(order);
    return report?report.charges?.[orderProfitKey(order)]??{sellerShipping:null,commission:null}:undefined;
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
    {/* Aynı siparişin panelde bulunan paketleri; kapsam kanal yanıtıyla karşılaştırılarak ayrıntıda seçilir. */}
    {detail&&<OrderDetail o={detail} remote={!demo} close={()=>setDetailKey(null)}
      parts={(detail.channel==="manual"?[detail]:orders.filter(o=>o.channel===detail.channel&&o.account===detail.account&&o.number===detail.number))
        .map(o=>({order:o,profit:netProfit(o),charges:sellerCharges(o)}))}/>}
  </section>;
}
type DetailFeed = {key:string; detail?:OrderDetailData; error?:string};
const detailFailure="Sipariş ayrıntısı alınamadı. Bağlantıyı kontrol edip yeniden deneyin.";
class DetailRequestError extends Error {}
const fullStamp=(at:number)=>dateTime(at,{dateStyle:"medium",timeStyle:"short"});
const packageNumber=(id:string)=>id.replace(/^gid:\/\/shopify\/\w+\//,"");
const eventLabel=(status:string)=>{const state=packageStatus(status);return state==="other"?status:states[state];};

function AddressBlock({title,value,pending}:{title:string;value:DetailAddress|null;pending:boolean}) {
  return <div className="address-block"><h4>{title}</h4>
    {value?<>
      {value.name&&<p><strong>{value.name}</strong></p>}
      {value.company&&<p>{value.company}</p>}
      {value.lines.map((line,i)=><p key={i}>{line}</p>)}
      {!value.lines.length&&!value.name&&!value.company&&<p className="detail-empty">Adres bilgisi paylaşılmıyor.</p>}
      {value.phone&&<p>Telefon: {value.phone}</p>}
      {value.email&&<p>E-posta: {value.email}</p>}
      {(value.taxOffice||value.taxNumber)&&<p>Vergi: {[value.taxOffice,value.taxNumber].filter(Boolean).join(" · ")}</p>}
    </>:<p className="detail-empty">{pending?"Yükleniyor…":"Kanal bu bilgiyi paylaşmıyor."}</p>}
  </div>;
}
function PackageCard({p,index,count}:{p:DetailPackage;index:number;count:number}) {
  return <li className="package-card" aria-label={"Paket "+(index+1)+" / "+count}>
    <div className="package-head"><strong>{count>1?"Paket "+(index+1)+" / "+count:"Paket"}</strong><span className={"status-tag s-"+p.state}>{packageLabel(p)}</span></div>
    {!cargoCreated(p)&&<p className="detail-empty">Kargo henüz oluşmadı. Paket kargoya verildiğinde takip bilgisi burada görünür.</p>}
    <dl className="details compact">
      <dt>Paket numarası</dt><dd className="mono">{packageNumber(p.id)}</dd>
      {p.carrier&&<><dt>Kargo firması</dt><dd>{p.carrier}</dd></>}
      {p.barcode&&<><dt>Barkod / kampanya kodu</dt><dd className="mono">{p.barcode}</dd></>}
      {p.trackingNumber&&<><dt>Takip numarası</dt><dd className="mono">{p.trackingNumber}</dd></>}
      {p.trackingUrl&&<><dt>Takip bağlantısı</dt><dd><a className="tracking-link" href={p.trackingUrl} target="_blank" rel="noopener noreferrer">
        Kargoyu takip et<ExternalLink size={13} aria-hidden="true"/><span className="sr-only"> (yeni sekmede açılır)</span></a></dd></>}
      {p.shippedAt&&<><dt>Kargoya verildi</dt><dd>{fullStamp(p.shippedAt)}</dd></>}
      {p.deliveredAt&&<><dt>Teslim edildi</dt><dd>{fullStamp(p.deliveredAt)}</dd></>}
      {p.estimatedAt&&!p.deliveredAt&&<><dt>Tahmini teslimat</dt><dd>{fullStamp(p.estimatedAt)}</dd></>}
    </dl>
    {p.items.length>0&&<ul className="package-items" aria-label="Paketteki ürünler">{p.items.map((item,i)=><li key={i}>
      <span>{item.name||item.sku||"Ürün"}{item.sku&&item.name&&<small className="mono"> {item.sku}</small>}</span>
      <b>{item.quantity===null?"—":countText(item.quantity)+" adet"}</b></li>)}</ul>}
    {p.events.length>0&&<details className="package-events"><summary>Hareket geçmişi ({countText(p.events.length)})</summary>
      <ol>{p.events.map((event,i)=><li key={i}><span>{eventLabel(event.status)}</span><time>{event.at?fullStamp(event.at):"—"}</time></li>)}</ol></details>}
  </li>;
}

type OrderPartInfo = {order:Order; profit?:OrderProfit; charges?:OrderCharges};
export function OrderDetail({o,close,net,charges,parts,remote=true}:{o:Order;close:()=>void;net?:OrderProfit;charges?:OrderCharges;parts?:OrderPartInfo[];remote?:boolean}) {
  const direct=o.channel==="manual";
  const live=remote&&!direct&&!!o.account;
  const key=recordKey(o);
  const [feed,setFeed]=useState<DetailFeed|null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!live||!o.account)return;
    const controller=new AbortController();
    const params=new URLSearchParams({channel:o.channel,account:o.account,id:o.id});
    void fetch("/api/orders?"+params.toString(),{signal:controller.signal,cache:"no-store"}).then(async response=>{
      const body=await response.json().catch(()=>null) as {detail?:OrderDetailData;error?:string}|null;
      if(!response.ok||!body?.detail)throw new DetailRequestError(body?.error||detailFailure);
      if(!controller.signal.aborted)setFeed({key,detail:body.detail});
    }).catch((error:unknown)=>{
      // Kapatılan pencere veya yeni seçim için önceki isteğin sonucu ekrana yazılmaz.
      if(controller.signal.aborted)return;
      setFeed({key,error:error instanceof DetailRequestError?error.message:detailFailure});
    });
    return()=>controller.abort();
  },[key,live,attempt,o.channel,o.account,o.id]);
  const current=feed?.key===key?feed:null;
  const summary=useMemo(()=>summaryOrderDetail(o),[o]);
  const detail=current?.detail??summary;
  const pending=live&&!current;
  const failed=!!current?.error;
  const currency=detail.currency||o.currency;
  const price=(value:number|null)=>value===null?"—":money(value,currency);
  // Satıcı giderleri ve net kâr, sipariş toplamıyla aynı paketleri kapsayabiliyorsa sipariş genelidir; yoksa yalnız seçilen paket.
  const own:OrderPartInfo={order:o,profit:net??(direct?directOrderProfit(o):undefined),charges:charges??(direct?directOrderCharges(o):undefined)};
  const infos=parts?.some(part=>part.order===o)?parts:[own];
  const scope=chargeScope(o,infos.map(part=>part.order),current?.detail??null);
  const whole=combineOrderParts(infos.filter(part=>scope.parts.includes(part.order))
    .map(part=>({currency:part.order.currency,profit:part.profit,charges:part.charges})));
  const profit=whole.profit, cost=whole.charges;
  const perPackage=o.channel==="trendyol"||o.channel==="n11"||o.channel==="hepsiburada";
  const channelTotals=!!current?.detail;
  const channelPackages=current?.detail?.scopeIds.length??0;
  const ownPackage=channelPackageKey(o);
  const scopeLabel=scope.kind==="order"
    ?scope.parts.length>1?"Sipariş geneli · "+countText(scope.parts.length)+" paket":"Sipariş geneli"
    :"Yalnızca bu paket"+(ownPackage?" · "+packageNumber(ownPackage):"");
  const charge=(value:number|null|undefined)=>value===undefined?"—":value===null
    ?<span className="detail-missing">—<small>Eksik veri</small></span>:value===0?money(0,o.currency):"−"+money(value,o.currency);
  const lines=detail.lines.length?detail.lines:summary.lines;
  const linesPartial=detail.lines.length?detail.linesPartial:summary.linesPartial;
  const t=detail.totals;
  return <Dialog title={"Sipariş detayı · "+o.number} onClose={close} className="order-detail-dialog">
    <div className="detail-banner"><ChannelName channel={o.channel}/><StatusTag status={o.status}/></div>
    <dl className="details">
      <dt>Sipariş numarası</dt><dd className="mono">{o.number}</dd>
      <dt>Kanal</dt><dd>{salesNames[o.channel]}</dd>
      {o.account&&<><dt>{direct?"Stok kaynağı":"Bağlı mağaza"}</dt><dd className="store-identity">{o.account}</dd></>}
      <dt>Sipariş tarihi</dt><dd>{dateTime(o.at,{dateStyle:"long",timeStyle:"short"})}</dd>
      {o.raw&&!direct&&<><dt>Kanalın bildirdiği durum</dt><dd>{o.raw}</dd></>}
    </dl>
    {pending&&<p className="order-detail-status" role="status"><RefreshCw className="spin" size={15} aria-hidden="true"/>Kanal ayrıntıları yükleniyor…</p>}
    {failed&&<div className="inline-error order-detail-error" role="alert"><span>{current?.error}</span>
      <button className="text-btn" type="button" onClick={()=>{setFeed(null);setAttempt(n=>n+1);}}>Tekrar dene</button>
      <small>Liste özetindeki bilgiler gösteriliyor.</small></div>}

    <section className="order-detail-section" aria-labelledby="order-detail-lines"><h3 id="order-detail-lines">Ürünler</h3>
      {lines.length?<table className="detail-lines"><thead><tr><th>Ürün</th><th>Ürün kodu</th><th className="num">Adet</th><th className="num">Birim fiyat</th><th className="num">Tutar</th></tr></thead>
        <tbody>{lines.map(line=><tr key={line.id}>
          <td data-head="Ürün"><strong>{line.name||"Ürün adı yok"}</strong>{line.variant&&<small>{line.variant}</small>}{line.status&&<small>{line.status}</small>}</td>
          <td data-head="Ürün kodu" className="mono">{line.sku||"—"}</td>
          <td data-head="Adet" className="num">{line.quantity===null?"—":countText(line.quantity)}</td>
          <td data-head="Birim fiyat" className="num">{price(line.unitPrice)}</td>
          <td data-head="Tutar" className="num">{price(line.total)}</td></tr>)}</tbody></table>
        :<p className="detail-empty">{pending?"Ürün satırları yükleniyor…":"Kanal bu sipariş için ürün satırı paylaşmıyor."}</p>}
      {linesPartial&&!pending&&<p className="detail-empty">{detail.lines.length?"Kanal siparişin bütün kalemlerini döndürmedi; liste eksik."
        :"Bu kayıtta yalnızca ilk ürün bilgisi var; siparişin tam kalem listesi, adedi ve tutarı bilinmiyor."}</p>}
    </section>

    <section className="order-detail-section" aria-labelledby="order-detail-packages"><h3 id="order-detail-packages">{detail.handover?"Teslimat":"Paketler ve kargo"}</h3>
      {detail.handover?<div className="package-card"><div className="package-head"><strong>Elden teslim</strong><span className="status-tag s-delivered">{states.delivered}</span></div>
          <p className="detail-empty">Ürünler müşteriye elden teslim edildi; kargo kaydı yok.</p></div>
        :!detail.packagesShared?<p className="detail-empty">{pending?"Paket ve kargo bilgisi yükleniyor…":failed?"Paket ve kargo bilgisi şu an alınamadı.":"Kanal bu sipariş için paket veya kargo bilgisi paylaşmıyor."}</p>
        :!detail.packages.length?<p className="detail-empty">Kargo henüz oluşmadı. Paket hazırlandığında takip bilgisi burada görünür.</p>
        :<ol className="package-list">{detail.packages.map((p,i)=><PackageCard key={p.id} p={p} index={i} count={detail.packages.length}/>)}</ol>}
    </section>

    {!direct&&<section className="order-detail-section" aria-labelledby="order-detail-contact"><h3 id="order-detail-contact">Teslimat ve fatura</h3>
      {detail.customer&&<p className="order-detail-customer">Müşteri: <strong>{detail.customer}</strong></p>}
      <div className="address-grid"><AddressBlock title="Teslimat ve iletişim" value={detail.delivery} pending={pending}/>
        <AddressBlock title="Fatura bilgileri" value={detail.invoice} pending={pending}/></div>
    </section>}

    <section className="order-detail-section" aria-labelledby="order-detail-money"><h3 id="order-detail-money">Ticari döküm</h3>
      <dl className="details">
        <dt>Ürün toplamı</dt><dd>{price(t.products)}</dd>
        <dt>İndirim</dt><dd>{t.discount===null?"—":t.discount?"−"+money(t.discount,currency):money(0,currency)}</dd>
        <dt>KDV</dt><dd>{price(t.tax)}</dd>
        <dt>Müşterinin ödediği kargo</dt><dd>{price(t.customerShipping)}</dd>
        {/* Kanal ayrıntısı yoksa tutar liste özetindeki seçilen paketin tutarıdır. */}
        <dt>{channelTotals||!perPackage?"Sipariş toplamı":"Bu paketin tutarı"}</dt>
        <dd><strong>{t.total===null?amountText(o.amount,o.currency,true):price(t.total)}</strong>
          {channelTotals&&channelPackages>1&&<small className="detail-scope">{countText(channelPackages)} paket</small>}</dd>
      </dl>
      <h4 className="detail-subhead">Satıcı giderleri ve kâr <small className="detail-scope">{scopeLabel}</small></h4>
      <dl className="details">
        <dt>Satıcı kargo gideri</dt><dd>{charge(cost?.sellerShipping)}</dd>
        <dt>Komisyon</dt><dd>{charge(cost?.commission)}</dd>
        {profit&&<><dt>Net kâr</dt><dd><NetProfit profit={profit} currency={o.currency}/></dd></>}
      </dl>
      {detail.notes.length>0&&<ul className="detail-notes" aria-label="İptal ve iade bilgileri">{detail.notes.map((note,i)=><li key={i}>{note}</li>)}</ul>}
      <p className="detail-footnote">
        {scope.kind==="package"&&perPackage&&(channelTotals&&channelPackages>1
          ?"Sipariş toplamı kanaldaki "+countText(channelPackages)+" paketi kapsıyor. Panelde bu paketlerin tamamı aynı para birimiyle doğrulanamadığı için satıcı giderleri ve net kâr yalnızca seçilen paket için gösteriliyor. "
          :!channelTotals?"Kanal ayrıntısı alınamadığı için tutarlar yalnızca seçilen paketi kapsıyor. ":"")}
        Satıcı giderleri ve net kâr KDV hariçtir ve Yönetim Raporu’ndaki doğrulanmış kayıtlardan hesaplanır.</p>
    </section>
    <div className="dialog-actions"><button className="btn primary" type="button" onClick={close}>Kapat</button></div></Dialog>;
}
