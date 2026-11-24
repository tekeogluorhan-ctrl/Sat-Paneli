"use client";
import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, CircleDollarSign, Coins, Download, FileChartColumn, Pencil, Plus, Search } from "lucide-react";
import { ChannelName, Select, saveCsv } from "../panel-ui";
import { Pagination, SearchBox } from "../records";
import { countText } from "@/lib/commerce/model";
import { analysisNames, groupMargin, groupedCosts, measure, money, percent, profitStatus, signClass, statusNames, summarize, type AnalysisChannel, type ProfitFilter, type ProfitGroup, type ProfitRecord } from "@/lib/commerce/profit";

type Props = {records:ProfitRecord[];example:boolean;currency:string;onCurrency:(c:string)=>void;onEdit:(entry:ProfitRecord)=>void;onAdd:()=>void};
const normalize=(s:string)=>s.trim().toLocaleLowerCase("tr");
const avg=(n:number,units:number)=>n/units/100;
function reportCsv(groups:ProfitGroup[],example:boolean) {
  const header=["Ürün kodu","Ürün adı","Kanallar","Para birimi","Analiz adedi","Ort. satış fiyatı","Ort. alış fiyatı","Ort. kargo","Ort. diğer maliyet","Ort. komisyon","Ort. birim maliyet","Ort. birim kâr","Toplam satış","Toplam maliyet","Toplam kâr","Kâr marjı (%)","Sonuç"];
  const data=groups.map(g=>[g.sku,g.name,g.entries.map(r=>analysisNames[r.channel]).join(", "),g.currency,g.units,avg(g.sales,g.units),avg(g.purchase,g.units),avg(g.shipping,g.units),avg(g.extra,g.units),avg(g.commission,g.units),avg(g.cost,g.units),avg(g.profit,g.units),g.sales/100,g.cost/100,g.profit/100,groupMargin(g),statusNames[profitStatus(g.profit)]]);
  saveCsv((example?"ornek-":"")+"urun-karlilik-raporu-"+groups[0].currency,[header,...data]);
}
function ChannelLabel({channel}:{channel:AnalysisChannel}) {
  return channel==="manual"?<span className="direct-channel">Doğrudan satış</span>:<ChannelName channel={channel}/>;
}
function ChannelDetails({group,onEdit}:{group:ProfitGroup;onEdit:(entry:ProfitRecord)=>void}) {
  return <div className="entry-details">{group.entries.map(r=>{
    const unit=measure(r);
    const fields:[string,string][]=[
      ["Satış fiyatı",money(r.sale,r.currency)],["Alış fiyatı",money(r.purchase,r.currency)],
      ["Birim kargo",money(r.shipping,r.currency)],["Diğer maliyet",money(r.extra,r.currency)],
      ["Komisyon ("+percent(r.commissionBp/100)+")",money(unit.commission,r.currency)],
      ["Birim maliyet",money(unit.cost,r.currency)],["Birim kâr",money(unit.profit,r.currency)],["Kâr marjı",percent(unit.margin)],
    ];
    return <div className="entry-card" key={r.id}><div className="entry-head"><ChannelLabel channel={r.channel}/><span>{countText(r.units)} adet</span><button className="btn subtle" onClick={()=>onEdit(r)} aria-label={r.sku+" "+analysisNames[r.channel]+" analizini düzenle"}><Pencil size={14}/> Düzenle</button></div>
      <dl>{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></div>;
  })}</div>;
}
export function ProfitReport({records,example,currency,onCurrency,onEdit,onAdd}:Props) {
  const [query,setQuery]=useState(""),[channel,setChannel]=useState("all"),[filter,setFilter]=useState<ProfitFilter>("all"),[sort,setSort]=useState("profit"),[page,setPage]=useState(1),[expanded,setExpanded]=useState("");
  const codes=[...new Set([currency,...records.map(r=>r.currency)])].sort();
  const entries=records.filter(r=>r.currency===currency&&(channel==="all"||r.channel===channel));
  const queryText=normalize(query);
  const groups=groupedCosts(entries).filter(g=>(filter==="all"||profitStatus(g.profit)===filter)&&(!queryText||g.entries.some(r=>normalize(r.name+" "+r.sku).includes(queryText))));
  groups.sort((a,b)=>{
    if(sort==="name")return a.name.localeCompare(b.name,"tr");
    if(sort==="loss")return a.profit-b.profit||a.sku.localeCompare(b.sku,"tr");
    if(sort==="margin")return (groupMargin(b)??-Infinity)-(groupMargin(a)??-Infinity)||a.sku.localeCompare(b.sku,"tr");
    return b.profit-a.profit||a.sku.localeCompare(b.sku,"tr");
  });
  const totals=summarize(groups), current=Math.min(page,Math.max(1,Math.ceil(groups.length/10)));
  const filtered=!!query||channel!=="all"||filter!=="all";
  function reset(){setQuery("");setChannel("all");setFilter("all");markPage();}
  function markPage(){setPage(1);setExpanded("");}
  return <><div className="profit-totals" aria-label="Gösterilen ürünlerin toplamları">
    <div className="profit-total hero"><span className="sum-title"><CircleDollarSign size={19}/> Toplam kâr</span><strong className={totals.profit<0?"negative-amount":""}>{groups.length?money(totals.profit,currency):"—"}</strong><small>{groups.length} ürün kodu · {countText(totals.units)} analiz adedi</small></div>
    <div className="profit-total"><span className="sum-title">Toplam satış tutarı</span><strong>{groups.length?money(totals.sales,currency):"—"}</strong><small>Fiyat × analiz adedi</small></div>
    <div className="profit-total"><span className="sum-title">Toplam maliyet</span><strong>{groups.length?money(totals.cost,currency):"—"}</strong><small>Alış ve birim giderler dahil</small></div>
    <div className="profit-total"><span className="sum-title">Ağırlıklı kâr marjı</span><strong className={signClass(totals.profit)}>{percent(groupMargin(totals))}</strong><small>Toplam kâr / satış tutarı</small></div>
  </div><section className="panel record-panel profit-panel"><div className="section-heading"><div className="section-inline"><span className="section-icon"><FileChartColumn size={19}/></span><h2>Ürün bazında kârlılık raporu</h2></div>
    <button className="btn subtle" disabled={!groups.length} onClick={()=>reportCsv(groups,example)}><Download size={16}/> CSV indir</button></div>
    {records.length>0&&<div className="filters profit-filters"><SearchBox q={query} setQ={v=>{setQuery(v);markPage();}} placeholder="Ürün adı veya SKU ara"/>
      <Select label="Rapor satış kanalı" value={channel} onChange={v=>{setChannel(v);markPage();}}><option value="all">Tüm kanallar</option>{Object.entries(analysisNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select>
      <Select label="Kârlılık durumu" value={filter} onChange={v=>{setFilter(v as ProfitFilter);markPage();}}>{Object.entries(statusNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select>
      <Select label="Rapor para birimi" value={currency} onChange={v=>{onCurrency(v);markPage();}}>{codes.map(c=><option key={c}>{c}</option>)}</Select>
      <Select label="Rapor sıralaması" value={sort} onChange={v=>{setSort(v);markPage();}}><option value="profit">En yüksek kâr</option><option value="loss">En düşük kâr</option><option value="margin">En yüksek marj</option><option value="name">Ürün adına göre</option></Select></div>}
    {groups.length>0?<div className="profit-table-scroll"><table className="profit-table"><thead><tr><th>Ürün / SKU</th><th className="num">Adet</th><th className="num">Ort. satış</th><th className="num">Birim maliyet</th><th className="num">Birim kâr</th><th className="num">Marj</th><th className="num">Toplam kâr</th></tr></thead>
      <tbody>{groups.slice((current-1)*10,current*10).map(g=>{
        const open=expanded===g.key, label=statusNames[profitStatus(g.profit)];
        return <Fragment key={g.key}><tr className={"profit-row "+(open?"row-open":"")}><td className="identity-cell"><button className="expand-product" aria-expanded={open} onClick={()=>setExpanded(open?"":g.key)} aria-label={g.sku+" "+g.name+" kanal ayrıntıları"}>{open?<ChevronDown size={16}/>:<ChevronRight size={16}/>}
          <span><b>{g.name}</b><small><span className="mono">{g.sku}</span> · {g.entries.length===1?analysisNames[g.entries[0].channel]:g.entries.length+" kanal"}</small></span></button></td>
          <td data-label="Adet" className="num">{countText(g.units)}</td><td data-label="Ort. satış" className="num">{money(g.sales/g.units,currency)}</td>
          <td data-label="Birim maliyet" className="num">{money(g.cost/g.units,currency)}</td><td data-label="Birim kâr" className={"num "+signClass(g.profit)}>{money(g.profit/g.units,currency)}</td>
          <td data-label="Marj" className="num"><span className={"margin-pill "+signClass(g.profit)}>{percent(groupMargin(g))}</span></td>
          <td data-label="Toplam kâr" className={"num profit-amount "+signClass(g.profit)}>{money(g.profit,currency)}<small>{label}</small></td></tr>
          {open&&<tr className="profit-expanded"><td colSpan={7}><ChannelDetails group={g} onEdit={onEdit}/></td></tr>}</Fragment>;
      })}</tbody></table></div>:
      <div className="empty profit-empty">{records.length?<Search size={25}/>:<Coins size={27}/>}<h3>{records.length?"Filtreyle eşleşen ürün yok":"İlk ürününüzün kârını hesaplayın"}</h3>
        <p>{records.length?"Başka bir ürün kodunu, kanalı veya para birimini seçebilirsiniz.":"Satış ve alış fiyatını girin. Kargo ve ek maliyetleri eklediğinizde sonuç burada görünür."}</p>
        {filtered?<button className="text-btn" onClick={reset}>Filtreleri temizle</button>:!records.length&&<button className="btn subtle" onClick={onAdd}><Plus size={15}/> Ürün analizi ekle</button>}</div>}
    <Pagination total={groups.length} page={current} setPage={setPage} size={10}/>
    <p className="table-note">Aynı ürün kodundaki kanal kayıtları adetle ağırlıklandırılır. Bir ürünün alış, kargo ve komisyon ayrıntıları için ürün adına dokunun.</p>
  </section></>;
}
