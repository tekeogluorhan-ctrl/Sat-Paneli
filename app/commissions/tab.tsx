"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CalendarClock, CopyPlus, Link2, Percent, Plus } from "lucide-react";
import { ChannelName, Dialog, Select } from "../panel-ui";
import { Pagination, SearchBox } from "../records";
import { basisNames, categoryFor, sampleCommissionRules, sameShop, type CategoryMapping, type CommissionRule } from "@/lib/commerce/commission";
import { dateFloor, istanbulDate } from "@/lib/commerce/management";
import { names, type Channel, type Connected, type ProductCategory } from "@/lib/commerce/model";
import { inputMinor, money, parseMinor, percent } from "@/lib/commerce/profit";
import { commissionRequest, usePanelClient } from "../panel-client";

const shopId=(c:Connected)=>JSON.stringify([c.channel,c.label]);
const title=(c:Connected)=>names[c.channel]+" · "+c.label;
const store=(c:Connected)=>({channel:c.channel,account:c.label});
const groupCategories=(c:Connected,rules:CommissionRule[],mappings:CategoryMapping[])=>{
  const result=new Map<string,ProductCategory>();
  for(const product of c.products)if(product.category)result.set(product.category.id,product.category);
  for(const order of c.orders)for(const line of order.lines??[]){
    if(line.category&&!result.has(line.category.id))result.set(line.category.id,line.category);
  }
  for(const rule of rules.filter(r=>sameShop(r,store(c))))result.set(rule.categoryId,{id:rule.categoryId,name:rule.categoryName});
  for(const mapping of mappings.filter(m=>sameShop(m,store(c))))result.set(mapping.categoryId,{id:mapping.categoryId,name:mapping.categoryName});
  return [...result.values()].sort((a,b)=>a.name.localeCompare(b.name,"tr"));
};
const field=(data:FormData,name:string)=>String(data.get(name)??"").trim();

function EditDialog({title,onClose,onSave,children,channel}:{
  title:string;onClose:()=>void;onSave:(d:FormData)=>Promise<void>;children:ReactNode;channel?:Channel;
}){
  const [busy,setBusy]=useState(false),[problem,setProblem]=useState("");
  const lock=useRef(false);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(lock.current)return;
    lock.current=true;setBusy(true);setProblem("");
    try{await onSave(new FormData(e.currentTarget));onClose();}
    catch(e){setProblem(e instanceof Error?e.message:"Kayıt tamamlanamadı.");}
    finally{lock.current=false;setBusy(false);}
  }
  return <Dialog title={title} channel={channel} onClose={onClose} freeze={busy} className="commission-dialog"><form onSubmit={submit}>
    {children}{problem&&<p className="inline-error" role="alert">{problem}</p>}
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={onClose} disabled={busy}>Vazgeç</button>
    <button className="btn primary" disabled={busy}>{busy?"Kaydediliyor…":"Kaydet"}</button></div>
  </form></Dialog>;
}

function CategoryFields({categories,initial}:{categories:ProductCategory[];initial?:ProductCategory}){
  const [id,setId]=useState(initial?.id??""),[name,setName]=useState(initial?.name??"");
  return <><label className="field">Mevcut kategori
    <select value={categories.some(c=>c.id===id)?id:""} onChange={e=>{
      const c=categories.find(c=>c.id===e.target.value);
      setId(c?.id??"");setName(c?.name??"");
    }}><option value="">Kategori kodu gir</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name===c.id?c.id:c.name+" · "+c.id}</option>)}</select></label>
    <div className="commission-fields">
      <label className="field">Kategori kodu<input name="categoryId" value={id} onChange={e=>setId(e.target.value)} maxLength={220} required/></label>
      <label className="field">Kategori adı<input name="categoryName" value={name} onChange={e=>setName(e.target.value)} maxLength={150} required/></label>
    </div></>;
}

export default function CommissionsTab({connections,now,signedIn}:{connections:Connected[];now:number;signedIn:boolean}){
  const [rules,setRules]=useState<CommissionRule[]>([]),[mappings,setMappings]=useState<CategoryMapping[]>([]);
  const [shopFilter,setShopFilter]=useState("all"),[period,setPeriod]=useState("all"),[query,setQuery]=useState(""),[page,setPage]=useState(1);
  const [problem,setProblem]=useState(""),[notice,setNotice]=useState(""),[loading,setLoading]=useState(false);
  const [editing,setEditing]=useState<{kind:"rule"|"close"|"map";rule?:CommissionRule}|null>(null);
  const [shop,setShop]=useState(""),[product,setProduct]=useState("");
  const example=connections.length===0,client=usePanelClient();
  const reload=useCallback(async()=>{
    if(!signedIn||example)return;
    setLoading(true);setProblem("");
    try{const r=await commissionRequest(client);setRules(r.rules??[]);setMappings(r.mappings??[]);}
    catch(e){setProblem(e instanceof Error?e.message:"Oranlar okunamadı.");}
    finally{setLoading(false);}
  },[example,signedIn,client]);
  useEffect(()=>{void reload();},[reload]);
  const items=example?sampleCommissionRules():rules;
  const shops=new Map(items.map(r=>[JSON.stringify([r.channel,r.account]),{label:names[r.channel]+" · "+r.account,channel:r.channel}]));
  for(const c of connections)shops.set(shopId(c),{label:title(c),channel:c.channel});
  const state=(r:CommissionRule)=>r.from>now?"future":r.until!==null&&r.until<=now?"past":"current";
  const labels={future:"Planlı",past:"Sona erdi",current:"Yürürlükte"};
  const term=query.trim().toLocaleLowerCase("tr");
  const listed=items.filter(r=>(shopFilter==="all"||JSON.stringify([r.channel,r.account])===shopFilter)&&
    (period==="all"||state(r)===period)&&(r.categoryName+" "+r.categoryId).toLocaleLowerCase("tr").includes(term));
  const currentPage=Math.min(page,Math.max(1,Math.ceil(listed.length/10)));
  const selected=connections.find(c=>shopId(c)===shop);
  const categoryOptions=selected?groupCategories(selected,rules,mappings):[];
  const selectedProduct=selected?.products.find(p=>p.id===product);
  function open(kind:"rule"|"close"|"map",rule?:CommissionRule){
    const first=rule?connections.find(c=>sameShop(rule,store(c))):connections[0];
    setNotice("");setShop(first?shopId(first):"");setProduct("");setEditing({kind,rule});
  }
  async function save(body:unknown,message:string){
    await commissionRequest(client,body);await reload();setNotice(message);
  }
  const rule=editing?.rule;
  const today=istanbulDate(now);
  return <div className="view-stack">
    {notice&&<p className="notice success" role="status">{notice}</p>}
    {problem&&<p className="notice warning" role="alert">{problem} <button className="text-btn" onClick={()=>void reload()}>Yenile</button></p>}
    <section className="panel record-panel">
      <div className="section-heading"><div className="section-inline"><span className="section-icon"><Percent size={19}/></span><h2>Kategori oranları</h2></div>
      {!example&&signedIn&&<div className="commission-actions">
        <button className="btn subtle" onClick={()=>open("map")} disabled={loading}><Link2 size={16}/> Ürünü kategoriye bağla</button>
        <button className="btn primary" onClick={()=>open("rule")} disabled={loading}><Plus size={16}/> Oran ekle</button>
      </div>}</div>
      {example&&<p className="table-note">Temsili oranlar. Kendi oranlarını kaydetmek için mağazanı bağla.</p>}
      <div className="filters">
        <Select label="Komisyon mağazası" value={shopFilter} channel={shops.get(shopFilter)?.channel} onChange={v=>{setShopFilter(v);setPage(1);}}><option value="all">Tüm mağazalar</option>
          {[...shops].map(([key,{label}])=><option key={key} value={key}>{label}</option>)}</Select>
        <Select label="Geçerlilik durumu" value={period} onChange={v=>{setPeriod(v);setPage(1);}}><option value="all">Tüm dönemler</option>
          {Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</Select>
        <SearchBox q={query} setQ={v=>{setQuery(v);setPage(1);}} placeholder="Kategori adı veya kodu ara"/>
      </div>
      {listed.length?<div className="profit-table-scroll"><table className="commission-table">
        <thead><tr>{["Mağaza / kategori","Birim fiyat aralığı","Oran / matrah","Geçerlilik","İşlemler"].map(label=><th key={label}>{label}</th>)}</tr></thead>
        <tbody>{listed.slice((currentPage-1)*10,currentPage*10).map(r=><tr key={r.id}>
          <td><strong>{r.categoryName}</strong><small><ChannelName channel={r.channel}/></small><small className="store-identity">{r.account} · {r.categoryId}</small></td>
          <td data-label="Birim fiyat">{r.minimum===0&&r.maximum===null?"Tüm fiyatlar":
            r.maximum===null?money(r.minimum,r.currency)+" ve üzeri":money(r.minimum,r.currency)+" – "+money(r.maximum,r.currency)}<small>{r.currency}</small></td>
          <td data-label="Oran / matrah"><b>{percent(r.rateBp/100)}</b><small>{basisNames[r.basis]}</small>{r.note&&<small>{r.note}</small>}</td>
          <td data-label="Geçerlilik"><b>{labels[state(r)]}</b><small>{example?"Temsili dönem":istanbulDate(r.from)+(r.until?" – "+istanbulDate(r.until):" ve sonrası")}</small></td>
          <td>{!example&&signedIn&&<div className="commission-actions">
            <button className="text-btn" disabled={!connections.some(c=>sameShop(r,store(c)))} onClick={()=>open("rule",r)}><CopyPlus size={15}/> Yeni dönem</button>
            {state(r)!=="past"&&<button className="text-btn" onClick={()=>open("close",r)}><CalendarClock size={15}/> Bitiş ata</button>}
          </div>}</td>
        </tr>)}</tbody>
      </table></div>:<div className="empty"><h3>{loading?"Oranlar yükleniyor…":"Komisyon kuralı bulunamadı"}</h3>
        <p>{items.length?"Kategori, mağaza veya dönem filtresini değiştir.":"Siparişlerde uygulanacak ilk kategori oranını ekle."}</p></div>}
      <Pagination total={listed.length} page={currentPage} setPage={setPage} size={10}/>
      <p className="table-note">Fiyat aralığının alt sınırı dahildir. Üst sınır ve dönem bitiş günü hariçtir.</p>
    </section>
    {editing?.kind==="close"&&rule&&<EditDialog title="Geçerlilik bitişini ata" channel={rule.channel} onClose={()=>setEditing(null)} onSave={async data=>{
      const until=dateFloor(field(data,"until"));
      if(!Number.isFinite(until)||until<=rule.from)throw new Error("Bitiş günü başlangıçtan sonra olmalı.");
      await save({action:"close",id:rule.id,revision:rule.revision,until},"Geçerlilik bitişi kaydedildi.");
    }}><p className="dialog-help">{rule.categoryName} · <ChannelName channel={rule.channel}/> · {rule.account}</p>
      <label className="field">Bitiş günü (hariç)<input name="until" type="date" required defaultValue={rule.until?istanbulDate(rule.until):today}/></label>
      <p className="dialog-help">Yeni dönem aynı gün başlayabilir. Siparişlere daha önce uygulanmış oranlar korunur.</p>
    </EditDialog>}
    {editing&&editing.kind!=="close"&&<EditDialog title={editing.kind==="map"?"Ürünü kategoriye bağla":rule?"Yeni dönem oranı":"Kategori oranı ekle"} channel={selected?.channel}
      onClose={()=>setEditing(null)} onSave={async data=>{
      if(!selected)throw new Error("Mağaza seç.");
      const categoryId=field(data,"categoryId"),categoryName=field(data,"categoryName");
      if(editing.kind==="map"){
        if(!selectedProduct)throw new Error("Katalogdan ürünü seç.");
        await save({action:"map",...store(selected),productId:selectedProduct.id,categoryId,categoryName},"Ürün kategoriye bağlandı.");
        return;
      }
      const from=dateFloor(field(data,"from")),until=field(data,"until")?dateFloor(field(data,"until")):null;
      const minimum=parseMinor(field(data,"minimum"),true),maximum=field(data,"maximum")?parseMinor(field(data,"maximum")):null;
      const rateBp=parseMinor(field(data,"rate")),includedVatBp=parseMinor(field(data,"vat"),true);
      if(minimum===null||(field(data,"maximum")&&maximum===null)||rateBp===null||includedVatBp===null||rateBp>10000||includedVatBp>10000)
        throw new Error("Fiyatları ve 0–100 arası oranları kontrol et.");
      if(!Number.isFinite(from)||until!==null&&(!Number.isFinite(until)||until<=from)||maximum!==null&&maximum<=minimum)
        throw new Error("Geçerlilik ve fiyat aralığının sınırlarını kontrol et.");
      await save({action:"save",...store(selected),categoryId,categoryName,from,until,minimum,maximum,rateBp,includedVatBp,
        currency:field(data,"currency").toUpperCase(),basis:field(data,"basis"),note:field(data,"note")},"Komisyon oranı kaydedildi.");
    }}>
      <label className="field">Satış kanalı ve mağaza<select value={shop} required onChange={e=>{setShop(e.target.value);setProduct("");}}>
        <option value="">Mağaza seç</option>{connections.map(c=><option key={shopId(c)} value={shopId(c)}>{title(c)}</option>)}</select></label>
      {editing.kind==="map"&&<><label className="field">Katalog ürünü<select required value={product} onChange={e=>setProduct(e.target.value)}>
        <option value="">Ürün seç</option>{selected?.products.map(p=><option key={p.id} value={p.id}>{p.sku?p.sku+" · ":""}{p.name}</option>)}</select></label>
        <p className="dialog-help">Bu bağlantı, sipariş satırında kategori kodu bulunmadığında kullanılır.</p></>}
      <CategoryFields key={shop+product} categories={categoryOptions} initial={editing.kind==="map"&&selected
        ?categoryFor(selectedProduct,store(selected),mappings):rule&&selected&&sameShop(rule,store(selected))?{id:rule.categoryId,name:rule.categoryName}:undefined}/>
      {editing.kind==="rule"&&<><div className="commission-fields">
        <label className="field">Para birimi<input name="currency" defaultValue={rule?.currency??"TRY"} maxLength={3} pattern="[A-Za-z]{3}" required/></label>
        <label className="field">Komisyon oranı (%)<input name="rate" defaultValue={rule?inputMinor(rule.rateBp):""} inputMode="decimal" required/></label>
        <label className="field">Satış matrahı<select name="basis" defaultValue={rule?.basis??"net"}>{Object.entries(basisNames).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
        <label className="field">Komisyon tutarına dahil KDV (%)<input name="vat" defaultValue={rule?inputMinor(rule.includedVatBp):"0"} inputMode="decimal"/></label>
        <label className="field">En düşük birim fiyat<input name="minimum" defaultValue={rule?inputMinor(rule.minimum):""} placeholder="0" inputMode="decimal"/></label>
        <label className="field">Üst fiyat sınırı (hariç)<input name="maximum" defaultValue={rule?.maximum!=null?inputMinor(rule.maximum):""} placeholder="Sınırsız" inputMode="decimal"/></label>
        <label className="field">Geçerlilik başlangıcı<input type="date" name="from" defaultValue={rule?.until?istanbulDate(rule.until):today} required/></label>
        <label className="field">Bitiş günü (hariç)<input name="until" type="date"/></label>
      </div><label className="field">Açıklama<input name="note" maxLength={240} defaultValue={rule?.note??""}/></label>
      {rule&&<p className="dialog-help">Önceki dönem açık ise yeni başlangıç gününü önceki kurala bitiş olarak ata.</p>}</>}
    </EditDialog>}
  </div>;
}
