"use client";
// Sipariş detayı penceresi (#44'te records.tsx'ten ayrıldı). Ağ isteği içermez: canlı kanal ayrıntısı `load` ile
// verilir. Panel `/api/orders` istemcisini verir; statik demo vermez ve yalnızca örnek kayıttaki bilgileri gösterir.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { salesNames, recordKey, countText, states, dateTime, type Order } from "@/lib/commerce/model";
import { directOrderCharges, directOrderProfit, type OrderCharges, type OrderProfit } from "@/lib/commerce/order-profit";
import { costSourceText, OrderStock, useStockEntries } from "./stock-ledger-ui";
import { cargoCreated, orderMoneySummary, packageLabel, packageStatus, summaryOrderDetail, type DetailAddress, type DetailPackage, type OrderDetailData } from "@/lib/commerce/order-detail";
import { money } from "@/lib/commerce/profit";
import type { ChannelPackage } from "@/lib/commerce/fulfillment";
import { ChannelName, StatusTag, Dialog } from "./panel-ui";

export function NetProfit({profit,currency}:{profit:OrderProfit;currency:string}) {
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
type DetailFeed = {key:string; detail?:OrderDetailData; error?:string};
const detailFailure="Sipariş ayrıntısı alınamadı. Bağlantıyı kontrol edip yeniden deneyin.";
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

export type OrderPartInfo = {order:Order; profit?:OrderProfit; charges?:OrderCharges};
/** Kanal ayrıntısını getiren istemci. Verilmezse (statik demo) yalnızca liste özetindeki bilgiler gösterilir. */
export type DetailLoader = (order:Order, signal:AbortSignal)=>Promise<OrderDetailData>;
export class DetailRequestError extends Error {}
/**
 * Panelde girilen fatura ve kargo kaydı (#104): ekranlar `app/fulfillment.tsx` içinde, istemciyle birlikte verilir.
 * `replacesHandover`: doğrudan satışta kullanıcı panel paketi eklediyse varsayılan "Elden teslim" kartı gösterilmez.
 */
export type FulfillmentSlots = {invoice: ReactNode; shipping: (live: ChannelPackage[] | undefined) => ReactNode; replacesHandover?: boolean};
/** İptal edilen doğrudan satışın listede ve detayda görünen durumu (#106). */
export const cancelledSaleLabel="İptal edildi";
/**
 * `cancel`: doğrudan satışta "Satışı iptal et" bölümü (#106; ekran `app/sale-cancel.tsx`). Pazaryeri siparişinde verilmez.
 */
export function OrderDetailView({o,close,net,charges,parts,load,fulfillment,cancel}:{o:Order;close:()=>void;net?:OrderProfit;charges?:OrderCharges;parts?:OrderPartInfo[];load?:DetailLoader;fulfillment?:FulfillmentSlots;cancel?:ReactNode}) {
  const direct=o.channel==="manual";
  const stockEntries=useStockEntries();
  const live=!!load&&!direct&&!!o.account;
  const key=recordKey(o);
  const [feed,setFeed]=useState<DetailFeed|null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!live||!load)return;
    const controller=new AbortController();
    void load(o,controller.signal).then(detail=>{
      if(!controller.signal.aborted)setFeed({key,detail});
    }).catch((error:unknown)=>{
      // Kapatılan pencere veya yeni seçim için önceki isteğin sonucu ekrana yazılmaz.
      if(controller.signal.aborted)return;
      setFeed({key,error:error instanceof DetailRequestError?error.message:detailFailure});
    });
    return()=>controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- o ve load aynı kayıt anahtarı için sabittir
  },[key,live,attempt]);
  const current=feed?.key===key?feed:null;
  const summary=useMemo(()=>summaryOrderDetail(o),[o]);
  const detail=current?.detail??summary;
  const pending=live&&!current;
  const failed=!!current?.error;
  const currency=detail.currency||o.currency;
  const price=(value:number|null)=>value===null?"—":money(value,currency);
  // Satıcı giderleri ve net kâr, sipariş toplamıyla aynı paketleri kapsayabiliyorsa sipariş genelidir; yoksa yalnız seçilen paket.
  // Sipariş toplamı, satıcı giderleri ve net kâr aynı kapsamı anlatır; kural orderMoneySummary içinde ve test edilir.
  const own:OrderPartInfo={order:o,profit:net??(direct?directOrderProfit(o,stockEntries):undefined),charges:charges??(direct?directOrderCharges(o,stockEntries):undefined)};
  const totals=orderMoneySummary(o,parts?.some(part=>part.order===o)?parts:[own],current?.detail??null);
  const profit=totals.profit, cost=totals.charges;
  const charge=(value:number|null|undefined)=>value===undefined?"—":value===null
    ?<span className="detail-missing">—<small>Eksik veri</small></span>:value===0?money(0,o.currency):"−"+money(value,o.currency);
  const lines=detail.lines.length?detail.lines:summary.lines;
  const linesPartial=detail.lines.length?detail.linesPartial:summary.linesPartial;
  const t=detail.totals;
  // Shopify gönderileri (#104 inceleme): canlı ayrıntıdaki gerçek fulfillment kimlikleri takip düzenleyicisine verilir.
  const liveShipments=o.channel==="shopify"&&current?.detail?current.detail.packages.map(p=>({id:p.id,tracking:p.trackingNumber,carrier:p.carrier})):undefined;
  return <Dialog title={"Sipariş detayı · "+o.number} onClose={close} className="order-detail-dialog">
    <div className="detail-banner"><ChannelName channel={o.channel}/><StatusTag status={o.status} label={o.cancellation?cancelledSaleLabel:undefined}/></div>
    <dl className="details">
      <dt>Sipariş numarası</dt><dd className="mono">{o.number}</dd>
      <dt>Kanal</dt><dd>{salesNames[o.channel]}</dd>
      {o.account&&<><dt>{direct?"Stok kaynağı":"Bağlı mağaza"}</dt><dd className="store-identity">{o.account}</dd></>}
      <dt>Sipariş tarihi</dt><dd>{dateTime(o.at,{dateStyle:"long",timeStyle:"short"})}</dd>
      {o.raw&&!direct&&<><dt>Kanalın bildirdiği durum</dt><dd>{o.raw}</dd></>}
    </dl>
    {o.cancellation&&<section className="order-detail-section sale-cancelled" aria-labelledby="order-detail-cancelled" data-sale-cancelled="">
      <h3 id="order-detail-cancelled">Satış iptal edildi</h3>
      <dl className="details">
        <dt>İptal zamanı</dt><dd>{dateTime(o.cancellation.at,{dateStyle:"long",timeStyle:"short"})}</dd>
        <dt>İptal nedeni</dt><dd className="cancel-reason">{o.cancellation.reason}</dd>
        <dt>Stok kararı</dt><dd>{o.cancellation.restock?"Ürünler stoğa geri eklendi":"Stoğa geri eklenmedi"}</dd>
        <dt>Orijinal tutar</dt><dd>{money(o.cancellation.gross,o.currency)}</dd>
      </dl>
      <p className="detail-footnote">İptal edilen satış aktif ciroya, net kâra ve satılan adede dahil edilmez. Orijinal tarih, kalemler ve tutar tarihçe olarak korunur.</p>
    </section>}
    {cancel}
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

    {fulfillment?.invoice}

    <section className="order-detail-section" aria-labelledby="order-detail-packages"><h3 id="order-detail-packages">{detail.handover||detail.cancelled?"Teslimat":"Paketler ve kargo"}</h3>
      {detail.cancelled?<p className="detail-empty">Satış iptal edildi; teslimat ve gönderim işlemleri kapalı. Önceki kargo kayıtları aşağıda değiştirilemez olarak durur.</p>
        :detail.handover?fulfillment?.replacesHandover?null:<div className="package-card"><div className="package-head"><strong>Elden teslim</strong><span className="status-tag s-delivered">{states.delivered}</span></div>
          <p className="detail-empty">Ürünler müşteriye elden teslim edildi; kargo kaydı yok.</p></div>
        :!detail.packagesShared?<p className="detail-empty">{pending?"Paket ve kargo bilgisi yükleniyor…":failed?"Paket ve kargo bilgisi şu an alınamadı.":"Kanal bu sipariş için paket veya kargo bilgisi paylaşmıyor."}</p>
        :!detail.packages.length?<p className="detail-empty">Kargo henüz oluşmadı. Paket hazırlandığında takip bilgisi burada görünür.</p>
        :<ol className="package-list">{detail.packages.map((p,i)=><PackageCard key={p.id} p={p} index={i} count={detail.packages.length}/>)}</ol>}
      {fulfillment?.shipping(liveShipments)}
    </section>

    {!direct&&<section className="order-detail-section" aria-labelledby="order-detail-contact"><h3 id="order-detail-contact">Teslimat ve fatura</h3>
      {detail.customer&&<p className="order-detail-customer">Müşteri: <strong>{detail.customer}</strong></p>}
      <div className="address-grid"><AddressBlock title="Teslimat ve iletişim" value={detail.delivery} pending={pending}/>
        <AddressBlock title="Kanalın fatura bilgileri" value={detail.invoice} pending={pending}/></div>
    </section>}

    <section className="order-detail-section" aria-labelledby="order-detail-money"><h3 id="order-detail-money">Ticari döküm</h3>
      <dl className="details">
        <dt>Ürün toplamı</dt><dd>{price(t.products)}</dd>
        <dt>İndirim</dt><dd>{t.discount===null?"—":t.discount?"−"+money(t.discount,currency):money(0,currency)}</dd>
        <dt>KDV</dt><dd>{price(t.tax)}</dd>
        <dt>Müşterinin ödediği kargo</dt><dd>{price(t.customerShipping)}</dd>
        <dt>{totals.totalLabel}</dt>
        <dd>{totals.total===null?<span className="detail-missing">—<small>Eksik veri</small></span>:<strong>{money(totals.total,totals.currency)}</strong>}
          {totals.totalPackages>1&&<small className="detail-scope">{countText(totals.totalPackages)} paket</small>}</dd>
      </dl>
      <h4 className="detail-subhead">Satıcı giderleri ve kâr <small className="detail-scope">{totals.scopeLabel}</small></h4>
      <dl className="details">
        {cost?.goodsCost!==undefined&&<><dt>Satılan malın maliyeti</dt><dd>{charge(cost.goodsCost)}</dd>
          <dt>Maliyet kaynağı</dt><dd className="cost-source">{costSourceText(cost.costSource)}</dd></>}
        <dt>Satıcı kargo gideri</dt><dd>{charge(cost?.sellerShipping)}</dd>
        <dt>Komisyon</dt><dd>{charge(cost?.commission)}</dd>
        {profit&&<><dt>Net kâr/zarar</dt><dd><NetProfit profit={profit} currency={o.currency}/></dd></>}
      </dl>
      {detail.notes.length>0&&<ul className="detail-notes" aria-label="İptal ve iade bilgileri">{detail.notes.map((note,i)=><li key={i}>{note}</li>)}</ul>}
      <p className="detail-footnote">{totals.note&&totals.note+" "}
        Satıcı giderleri ve net kâr KDV hariçtir ve Yönetim Raporu’ndaki doğrulanmış kayıtlardan hesaplanır.</p>
    </section>
    <OrderStock channel={o.channel} account={o.account??""} number={o.number} saleId={direct?o.id:undefined} onLeave={close}/>
    <div className="dialog-actions"><button className="btn primary" type="button" onClick={close}>Kapat</button></div></Dialog>;
}
