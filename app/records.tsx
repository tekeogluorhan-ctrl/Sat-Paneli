"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Search, Download, ShoppingBag } from "lucide-react";
import { salesNames, recordKey, storeKey, amountText, countText, states, dateTime, type SalesChannel, type Order, type Connected } from "@/lib/commerce/model";
import { orderPivot } from "@/lib/commerce/order-filters";
import { directOrderCharges, directOrderProfit, exampleOrderProfit, initialOrderProfit, orderProfitKey, type OrderCharges, type OrderProfit, type OrderProfitReport } from "@/lib/commerce/order-profit";
import type { OrderDetailData } from "@/lib/commerce/order-detail";
import { ChannelMark, ChannelName, StatusTag, saveCsv, type OrderFilter } from "./panel-ui";
import { DetailRequestError, NetProfit, OrderDetailView, cancelledSaleLabel, type FulfillmentSlots, type OrderPartInfo } from "./order-detail-view";
import { CancelSyncStatus, SaleCancel, type CancelSaleCommand } from "./sale-cancel";
import type { DirectPanel } from "@/lib/commerce/direct-sale";
import { useStockEntries } from "./stock-ledger-ui";
import { FulfillmentMarks, InvoiceEditor, ShippingEditor, hasPanelCargo, useFulfillment, type FulfillmentStore } from "./fulfillment";
import { orderSiblings, targetKey, fulfillmentTarget } from "@/lib/commerce/fulfillment";
import { Pagination, SearchBox } from "./list-controls";
import { usePanelClient, type PanelClient } from "./panel-client";
// Ortak liste denetimleri ağ kodu içermeyen ayrı modülde (statik demo bu modülü kullanır, #35).
export { Pagination, SearchBox };

const stamp=(at:number)=> dateTime(at,{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});
function Empty({onClear,kind="sipariş"}:{onClear?:()=>void;kind?:string}) {
  return <div className="empty"><Search size={25}/><h3>Gösterilecek {kind} yok</h3><p>Seçili dönemi veya filtreleri kontrol edin.</p>{onClear&&<button className="text-btn" onClick={onClear}>Filtreleri temizle</button>}</div>;
}
function OrderTable({rows,onDetail,netProfit,marks}:{rows:Order[];onDetail:(row:Order)=>void;netProfit?:(row:Order)=>OrderProfit;marks?:(row:Order)=>ReactNode}) {
  return <div className="table-wrap"><table className="order-table"><thead><tr><th>Sipariş / ilk ürün</th><th>Kanal</th><th>Tarih</th><th>Durum</th><th className="num">Tutar</th>{netProfit&&<th className="num">Net kâr</th>}</tr></thead>
    <tbody>{rows.map(o=><tr key={recordKey(o)} className="order-row" onClick={()=>onDetail(o)}><td data-head="Sipariş"><button className="order-link" type="button" aria-haspopup="dialog"
      onClick={event=>{event.stopPropagation();onDetail(o);}}>{o.number}</button><small className="truncate">{o.title||"Ürün bilgisi yok"}</small></td>
      <td data-head="Kanal"><ChannelName channel={o.channel}/>{o.account&&<small className="store-identity">{o.account}</small>}</td><td data-head="Tarih" className="date-cell">{stamp(o.at)}</td><td data-head="Durum"><StatusTag status={o.status} label={o.cancellation?cancelledSaleLabel:undefined}/>{marks?.(o)}</td><td data-head="Tutar" className="num amount">{amountText(o.amount,o.currency,true)}</td>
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
/**
 * #132: Genel Bakış'tan belirli bir kaydı açma isteği. `key`: `orderProfitKey` (liste satırı; paket düzeyindeki kanallarda
 * ilgili paket satırı), `focus`: ayrıntıda açılacak alan (Fatura veya Paketler ve kargodaki paket). `nonce` her istekte değişir.
 */
export type OrderOpenRequest = {key:string;focus?:DetailFocus;nonce:number};
export type DetailFocus = {section:"invoice"}|{section:"package";pkg:string};
export function Orders({orders,filter,setFilter,channel,setChannel,demo,connections,remote=true,cancelSale,afterSync,storeStock,store:storeProp,setStore:setStoreProp,request}:{connections:Connected[];orders:Order[];filter:OrderFilter;setFilter:(v:OrderFilter)=>void;channel:SalesChannel|"all";setChannel:(v:SalesChannel|"all")=>void;demo:boolean;remote?:boolean;
  /** #132: mağaza seçimi dışarıdan (Genel Bakış'taki mağaza seçimiyle aynı anahtar); verilmezse ekranın kendi seçimi. */
  store?:string;setStore?:(v:string)=>void;request?:OrderOpenRequest|null;
  /** Doğrudan satış iptali (#106); örnek hesapta verilmez. `afterSync`: iptal sonrası stoğu yeniden okur; fiziki stok ve mağaza verisi birlikte uygulandıysa true. */
  cancelSale?:(command:CancelSaleCommand)=>Promise<unknown>;afterSync?:()=>Promise<boolean>;storeStock?:DirectPanel["storeStock"]}) {
  const client=usePanelClient();
  const [q,setQ]=useState(""), [page,setPage]=useState(1),[ownStore,setOwnStore]=useState("all");
  const store=storeProp??ownStore, setStore=setStoreProp??setOwnStore;
  const [detailKey,setDetailKey]=useState<string|null>(null);
  const [focus,setFocus]=useState<DetailFocus|undefined>(undefined);
  // #132: Genel Bakış'tan gelen açma isteği (her nonce bir kez).
  const [handled,setHandled]=useState<number|null>(null);
  if(request&&request.nonce!==handled){setHandled(request.nonce);setDetailKey(request.key);setFocus(request.focus);}
  const [profitFeed,setProfitFeed]=useState<{connections:Connected[];data:OrderProfitReport|null}|null>(null);
  const [attempt,setAttempt]=useState(0);
  // Fatura ve kargo kayıtları (#104): örnek hesapta tutulmaz.
  const records=useFulfillment(client.fulfillment,!demo);
  const stockEntries=useStockEntries();
  const byOrder=useMemo(()=>{
    const map=new Map<string,Order[]>();
    for(const o of orders){const key=targetKey(fulfillmentTarget(o));map.set(key,[...(map.get(key)??[]),o]);}
    return map;
  },[orders]);
  const siblings=(o:Order)=>byOrder.get(targetKey(fulfillmentTarget(o)))??[o];

  useEffect(()=>{
    if(demo||!connections.length)return;
    const controller=new AbortController();
    const {signal}=controller;
    void client.management({body:{action:"order-profits"},signal}).then(response=>{
      if(!response.ok||!response.body.profits||!response.body.revisions)throw new Error();
      const data:OrderProfitReport={profits:response.body.profits,revisions:response.body.revisions,charges:response.body.charges};
      if(!signal.aborted)setProfitFeed({connections,data});
    }).catch(()=>{
      if(!signal.aborted)setProfitFeed({connections,data:null});
    });
    return()=>controller.abort();
  },[connections,demo,attempt,client]);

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
    if(order.channel==="manual")return directOrderProfit(order,stockEntries);
    if(demo)return exampleOrderProfit(order);
    return reportFor(order)?.profits[orderProfitKey(order)] ?? initialOrderProfit(order);
  };
  const sellerCharges=(order:Order):OrderCharges|undefined=>{
    if(order.channel==="manual")return directOrderCharges(order,stockEntries);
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
    {records?.failed&&<div className="order-net-notice" role="status">Fatura ve kargo kayıtları yüklenemedi.
      <button className="text-btn" type="button" onClick={records.reload}>Tekrar dene</button></div>}
    {rows.length?<OrderTable rows={rows.slice((current-1)*12,current*12)} netProfit={netProfit}
      marks={records?.data?o=>records.data&&<FulfillmentMarks row={o} rows={siblings(o)} data={records.data}/>:undefined}
      onDetail={order=>{setFocus(undefined);setDetailKey(orderProfitKey(order));}}/>:<Empty onClear={clear}/>}
    <Pagination total={rows.length} page={current} setPage={setPage}/>
    <p className="table-note">Net kâr paket bazında, KDV hariç satıştan ürün maliyeti, satıcı kargosu ve komisyon düşülerek hesaplanır.
      İade giderleri Yönetim Raporu’ndaki doğrulanmış kargo tutarından alınır. Ayrı paketler ayrı satırda görünür.</p>
    {/* Aynı siparişin panelde bulunan paketleri; kapsam kanal yanıtıyla karşılaştırılarak ayrıntıda seçilir. */}
    {detail&&<OrderDetail o={detail} focus={focus} remote={!demo&&remote} close={()=>{setDetailKey(null);setFocus(undefined);}} example={demo} records={records} cancelSale={demo?undefined:cancelSale}
      connections={connections} afterSync={afterSync} storeStock={storeStock}
      parts={(detail.channel==="manual"?[detail]:orders.filter(o=>o.channel===detail.channel&&o.account===detail.account&&o.number===detail.number))
        .map(o=>({order:o,profit:netProfit(o),charges:sellerCharges(o)}))}/>}
  </section>;
}
const detailFailure="Sipariş ayrıntısı alınamadı. Bağlantıyı kontrol edip yeniden deneyin.";
/** Paneldeki yetkili sipariş ayrıntısı isteği: yalnızca kullanıcı detayı açtığında yapılır. */
export async function loadOrderDetail(client:PanelClient,o:Order,signal:AbortSignal):Promise<OrderDetailData> {
  if(!client.orderDetail)throw new DetailRequestError(detailFailure);
  const response=await client.orderDetail(o,signal);
  const body=response.body as {detail?:OrderDetailData;error?:string}|null;
  if(!response.ok||!body?.detail)throw new DetailRequestError(body?.error||detailFailure);
  return body.detail;
}
/**
 * Sipariş detayı. `records`: liste ekranının fatura/kargo kayıtları; verilmezse (Son siparişler) pencere kendisi okur.
 * `example`: örnek hesap; fatura ve kargo kaydı tutulmaz.
 */
export function OrderDetail({remote=true,example=false,records,siblings,cancelSale,connections,storeStock,afterSync,focus,...props}:{o:Order;close:()=>void;net?:OrderProfit;charges?:OrderCharges;parts?:OrderPartInfo[];
  remote?:boolean;example?:boolean;records?:FulfillmentStore|null;siblings?:Order[];cancelSale?:(command:CancelSaleCommand)=>Promise<unknown>;
  connections?:Connected[];storeStock?:DirectPanel["storeStock"];afterSync?:()=>Promise<boolean>;
  /** #132: açılınca kaydırılıp vurgulanacak alan (Fatura veya Paketler ve kargodaki paket). */
  focus?:DetailFocus}) {
  const client=usePanelClient();
  useDetailFocus(focus,props.o);
  const own=useFulfillment(client.fulfillment,!example&&records===undefined);
  const store=records===undefined?own:records;
  const rows=orderSiblings(props.o,siblings??props.parts?.map(p=>p.order)??[props.o]);
  // İptal edilen doğrudan satışta (#106) fatura ve kargo kayıtları salt okunurdur; PDF sahibine açık kalır.
  const locked=!!props.o.cancellation;
  const slots:FulfillmentSlots|undefined=store?{
    invoice:<InvoiceEditor store={store} order={props.o} rows={rows} locked={locked}/>,
    shipping:live=><ShippingEditor store={store} order={props.o} rows={rows} live={live} locked={locked}/>,
    replacesHandover:props.o.channel==="manual"&&hasPanelCargo(store.data,props.o),
  }:example&&client.fulfillment?{invoice:<p className="detail-empty order-detail-section">Örnek siparişlerde fatura ve kargo kaydı tutulmaz.</p>,shipping:()=>null}:undefined;
  // İptal sonrası mağaza eşitlemesi yerel iptalden ayrı gösterilir (#106 inceleme 4898082476).
  // Form iptalden sonra da aynı yerde kalır (bu oturumda açıksa kısa onay gösterir); eşitleme durumu ondan sonra gelir.
  const cancel=example||props.o.channel!=="manual"||(!cancelSale&&!props.o.cancellation)?undefined:<>
    {cancelSale?<SaleCancel key={props.o.id} order={props.o} onCancel={cancelSale} done={!!props.o.cancellation}/>:null}
    {props.o.cancellation&&<CancelSyncStatus key={props.o.id+"-sync"} order={props.o} connections={connections??[]} storeStock={storeStock}
      onSynced={afterSync} close={props.close}/>}
  </>;
  return <OrderDetailView {...props} fulfillment={slots} cancel={cancel} load={remote&&client.orderDetail?(o,signal)=>loadOrderDetail(client,o,signal):undefined}/>;
}

/**
 * #132: ayrıntı açılınca istenen alanı (Fatura bölümü veya Paketler ve kargodaki paket) görünür yapar, odaklar ve vurgular.
 * Fatura ve kargo kayıtları ayrı okunduğu için alan birkaç saniye içinde belirir; o zamana kadar beklenir. Paket kanal paket
 * kimliğiyle (`data-package`) bulunur; sipariş numarası yeniden aranmaz.
 */
function useDetailFocus(focus:DetailFocus|undefined,order:Order) {
  const key=focus?(focus.section==="invoice"?"invoice":"package:"+focus.pkg)+"|"+recordKey(order):"";
  useEffect(()=>{
    if(!focus)return;
    const selector=focus.section==="invoice"?'[data-fulfillment="invoice"]':'li[data-package="'+CSS.escape(focus.pkg)+'"]';
    let tries=0;const timer=window.setInterval(()=>{
      const node=document.querySelector<HTMLElement>(".order-detail-dialog "+selector);
      if(node){
        window.clearInterval(timer);
        document.querySelectorAll("[data-focus-target]").forEach(n=>n.removeAttribute("data-focus-target"));
        node.setAttribute("data-focus-target","");
        if(!node.hasAttribute("tabindex"))node.setAttribute("tabindex","-1");
        node.scrollIntoView({block:"center"});node.focus({preventScroll:true});
      } else if(++tries>100)window.clearInterval(timer);
    },50);
    return ()=>window.clearInterval(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- yalnız istek kimliği değişince
  },[key]);
}
