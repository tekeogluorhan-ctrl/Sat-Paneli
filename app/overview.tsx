"use client";
import { useState, type ComponentType } from "react";
import { Wallet, ShoppingBag, PackageOpen, GitCompareArrows, ChartColumn, Clock3, Layers, ArrowUpRight, ArrowDownRight, type LucideProps } from "lucide-react";
import { type Order, type SalesChannel, amountText, countText, countOrders, counted, dateTime, startOfDay, since, day, salesNames } from "@/lib/commerce/model";
import { ChannelMark, type OrderFilter } from "./panel-ui";

type Icon = ComponentType<LucideProps>;
function Metric({title,value,detail,icon:IconName,accent,onClick,change}:{title:string;value:string;detail:string;icon:Icon;accent:string;onClick:()=>void;change?:number|null}) {
  return <button className={"metric "+accent} onClick={onClick}><span className="metric-top"><span>{title}</span><span className="metric-icon"><IconName size={20}/></span></span>
    <strong>{value}</strong><span className="metric-note">{change!=null&&<span className={"trend "+(change<0?"down":"")}>{change<0?<ArrowDownRight size={14}/>:<ArrowUpRight size={14}/>} %{Math.abs(change).toLocaleString("tr-TR",{maximumFractionDigits:0})}</span>}{detail}</span></button>;
}
const sum = (orders:Order[]) => orders.reduce((n,o)=>n+(o.amount ?? 0),0);
export function Overview({all,period,now,code,stockDiff,channels,openOrders,openDiff,onCurrency,cockpit,setup,children}:{all:Order[];period:number;now:number;code:string;stockDiff:number;channels:SalesChannel[];
  openOrders:(f:OrderFilter,c?:SalesChannel)=>void;openDiff:()=>void;
  /** Kanal dağılımında başka para birimindeki satışa geçiş (#84). */
  onCurrency?:(code:string)=>void;cockpit?:React.ReactNode;
  /** Panel kurulumu (#73): kokpitin altında. */
  setup?:React.ReactNode;children:React.ReactNode}) {
  const start=since(now,period), rows=all.filter(o=>o.at>=start&&o.at<=now&&o.currency===code);
  const active=rows.filter(counted), total=sum(active);
  const lastWeek=all.filter(o=>o.at>=start-period*day&&o.at<start&&o.currency===code&&counted(o));
  const previous=sum(lastWeek);
  const change=period===7&&previous>0 ? (total-previous)*100/previous : null;
  const open=rows.filter(o=>["new","preparing"].includes(o.status));
  return <div className="view-stack">{cockpit}{setup}<div className="metrics">
    <Metric title="Sipariş tutarı" value={amountText(total,code)} detail={change!=null?"önceki 7 güne göre":"Seçili dönemde"} change={change} icon={Wallet} accent="purple" onClick={()=>openOrders("active")}/>
    <Metric title="Sipariş sayısı" value={countText(countOrders(rows))} detail="Tekil sipariş" icon={ShoppingBag} accent="blue" onClick={()=>openOrders("all")}/>
    <Metric title="Hazırlanacak sipariş" value={countText(countOrders(open))} detail="Yeni ve hazırlanan" icon={PackageOpen} accent="amber" onClick={()=>openOrders("open")}/>
    <Metric title="Stok farkı" value={countText(stockDiff)} detail="Fark görülen ürün kodu" icon={GitCompareArrows} accent="rose" onClick={openDiff}/>
  </div><div className="chart-grid"><SalesChart orders={active} now={now} period={period} code={code}/><ChannelShares rows={active} others={all.filter(o=>o.at>=start&&o.at<=now&&o.currency!==code&&counted(o))} channels={channels} total={total} code={code} openOrders={openOrders} onCurrency={onCurrency}/></div>
  {children}</div>;
}
function SalesChart({orders,now,period,code}:{orders:Order[];now:number;period:number;code:string}) {
  const [selection,setSelection]=useState<number|null>(null);
  const points=Array.from({length:period},(_,i)=>{
    const at=since(now,period)+i*day;
    return {at,value:sum(orders.filter(o=>startOfDay(o.at)===at))};
  });
  const current=points.find(p=>p.at===selection) ?? points[points.length-1];
  const max=Math.max(...points.map(p=>p.value),1);
  const unit=10**Math.floor(Math.log10(max));
  const bound=Math.max(1,Math.ceil(max/(unit/2))*(unit/2));
  const axis=(v:number)=>v>=1000?(v/1000).toLocaleString("tr-TR",{maximumFractionDigits:1})+" B":countText(Math.round(v));
  return <section className="sales-chart"><div className="chart-head"><div><div className="chart-eyebrow"><ChartColumn size={15}/> SATIŞ PERFORMANSI</div><h2>Günlük satışlar</h2></div>
    <span className="chart-unit">{code}</span></div>
    <div className="value-label" aria-live="polite"><span className="lime-dot"/><b>{amountText(current.value,code)}</b><span>{dateTime(current.at,{day:"numeric",month:"long",weekday:"short"})}</span></div>
    <div className="plot"><div className="y-axis"><span>{axis(bound)}</span><span>{axis(bound/2)}</span><span>0</span></div>
    <div className="graph"><div className="grid-lines" aria-hidden="true"><i/><i/><i/></div><div className="bars">
    {points.map(p=><button key={p.at} className={"bar-area"+(p.at===current.at?" selected":"")} onClick={()=>setSelection(p.at)} onFocus={()=>setSelection(p.at)}
      aria-label={dateTime(p.at,{day:"numeric",month:"long"})+" "+amountText(p.value,code)} aria-pressed={p.at===current.at}>
      <span className="bar" style={{height:(p.value/bound*100)+"%",minHeight:p.value?3:0}}/></button>)}
    </div><div className={"x-axis "+(period===14?"dense":"")}>{points.map((p,i)=><span key={p.at}>{period===7?dateTime(p.at,{weekday:"short"}):i%2===0||i===period-1?dateTime(p.at,{day:"numeric"}):""}</span>)}</div>
    </div></div></section>;
}
/**
 * Kanal payları seçili para biriminde (#84): bu para biriminde satışı olmayan kanal ₺0 / %0 satırıyla gösterilmez; kanalın
 * dönemde başka para biriminde satışı varsa "Shopify satışları USD'de" notu ve o para birimine geçiş düğmesi gösterilir.
 */
function ChannelShares({rows,others,channels,total,code,openOrders,onCurrency}:{rows:Order[];others:Order[];channels:SalesChannel[];total:number;code:string;
  openOrders:(f:OrderFilter,c?:SalesChannel)=>void;onCurrency?:(code:string)=>void}) {
  const all=channels.map(channel=>({channel,value:sum(rows.filter(o=>o.channel===channel))})).sort((a,b)=>b.value-a.value);
  const values=all.filter(v=>v.value>0||!rows.length);
  const elsewhere=all.filter(v=>v.value<=0).flatMap(v=>{
    const codes=[...new Set(others.filter(o=>o.channel===v.channel).map(o=>o.currency))].sort();
    return codes.length?[{channel:v.channel,codes}]:[];
  });
  return <section className="panel channel-share"><div className="section-heading"><div><div className="eyebrow"><Layers size={14}/> KANAL ANALİZİ</div><h2>Satış dağılımı</h2></div></div>
    <div className="share-summary"><strong>{amountText(total,code)}</strong><span>toplam sipariş tutarı</span></div>
    <div className="share-track" aria-hidden="true">{values.filter(v=>v.value>0).map(v=><span key={v.channel} className={v.channel} style={{width:(total?v.value/total*100:0)+"%"}}/>)}</div>
    <div className="share-list">{values.map(v=><button key={v.channel} className="share-row" onClick={()=>openOrders("active",v.channel)}><ChannelMark channel={v.channel}/>
      <span><b>{salesNames[v.channel]}</b><small>{amountText(v.value,code)}</small></span><strong>%{(total?v.value/total*100:0).toLocaleString("tr-TR",{maximumFractionDigits:1})}</strong></button>)}</div>
    {elsewhere.map(e=><p className="share-elsewhere" key={e.channel}>{salesNames[e.channel]} satışları {e.codes.join(", ")} para biriminde
      {onCurrency&&<> · <button type="button" className="text-btn" onClick={()=>onCurrency(e.codes[0])}>{e.codes[0]} tutarlarını göster</button></>}</p>)}
    {!values.length&&<p className="muted">Mağaza bağlandığında kanal payları burada görünür.</p>}</section>;
}
export function Freshness({children}:{children:React.ReactNode}) {
  return <span className="freshness"><Clock3 size={14}/>{children}</span>;
}
