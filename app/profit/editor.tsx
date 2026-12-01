"use client";
import { useState, type FormEvent } from "react";
import { Calculator, Check, Trash2 } from "lucide-react";
import { Dialog, Select } from "../panel-ui";
import { salesChannelIds, salesNames, recordKey, type Product, type Connected } from "@/lib/commerce/model";
import { analysisNames, inputMinor, maxUnits, measure, money, parseMinor, percent, sameListing, type AnalysisChannel, type ProfitInputs, type ProfitRecord } from "@/lib/commerce/profit";

import { categoryFor, selectCommissionRule, type CategoryMapping, type CommissionBasis, type CommissionRule } from "@/lib/commerce/commission";

export type Editing = {id:string;original?:ProfitRecord;product?:Product;preset?:ProfitInputs;example:boolean};
type Draft = {name:string;sku:string;channel:AnalysisChannel;account:string;currency:string;sale:string;purchase:string;shipping:string;extra:string;commissionBp:string;units:string};
type Props = {
  edit:Editing;catalog:Product[];known:ProfitRecord[];signedIn:boolean;busy:boolean;error:string;
  connections:Connected[];commissionSettings:{rules:CommissionRule[];mappings:CategoryMapping[]};
  onSave:(p:ProfitInputs)=>void;onDelete:()=>void;onClose:()=>void;onSwitch:(edit:Editing)=>void;
};
function makeDraft(edit:Editing):Draft {
  const row=edit.original??edit.preset, p=edit.product;
  return { name:row?.name??p?.name??"",sku:row?.sku??p?.sku??"",channel:row?.channel??p?.channel??"manual",
    account:row?.account??(p?.channel==="manual"?"":p?.account??""),currency:row?.currency??p?.currency??"TRY",sale:row?inputMinor(row.sale):p?.price!=null?inputMinor(Math.round(p.price*100)):"",
    purchase:row?inputMinor(row.purchase):"",shipping:row?inputMinor(row.shipping):"",extra:row?inputMinor(row.extra):"",
    commissionBp:row?inputMinor(row.commissionBp):"",units:row?String(row.units):"1" };
}
function numbers(d:Draft) {
  const sale=parseMinor(d.sale),purchase=parseMinor(d.purchase),shipping=parseMinor(d.shipping,true),extra=parseMinor(d.extra,true),commissionBp=parseMinor(d.commissionBp,true);
  const units=Number(d.units);
  if(sale===null||purchase===null||shipping===null||extra===null||commissionBp===null||commissionBp>10000) return null;
  if(!/^\d+$/.test(d.units)||!Number.isSafeInteger(units)||units<1||units>maxUnits) return null;
  return {sale,purchase,shipping,extra,commissionBp,units};
}
export function ProfitEditor({edit,catalog,known,signedIn,busy,error,connections,commissionSettings,onSave,onDelete,onClose,onSwitch}:Props) {
  const [draft,setDraft]=useState(()=>makeDraft(edit)),[invalid,setInvalid]=useState(""),[confirmDelete,setConfirmDelete]=useState(false);
  const [basis,setBasis]=useState<CommissionBasis|"">("");
  const shop=connections.find(c=>c.channel===draft.channel&&c.label===draft.account&&c.label===edit.product?.account);
  const account=shop?{channel:shop.channel,account:shop.label}:undefined;
  const category=account?categoryFor(edit.product,account,commissionSettings.mappings):undefined;
  const enteredSale=parseMinor(draft.sale);
  const suggested=!edit.original&&!edit.example&&account&&category&&basis&&draft.channel===account.channel&&enteredSale!==null
    ?selectCommissionRule(commissionSettings.rules,{...account,categoryId:category.id,currency:draft.currency,at:Date.now(),units:1,
      net:basis==="net"?enteredSale:null,gross:basis==="gross"?enteredSale:null}):undefined;
  const suggestedRate=suggested?Math.round(suggested.rateBp*10000/(10000+suggested.includedVatBp)):null;
  const base=numbers(draft);
  const calc=base?measure(base):null;
  const currencyOptions=[...new Set(["TRY","USD","EUR","GBP",draft.currency,...catalog.map(p=>p.currency),...known.map(p=>p.currency)])].sort();
  function set(field:keyof Draft,v:string) {
    setDraft(d=>({...d,[field]:v}));setInvalid("");
  }
  function selectProduct(value:string) {
    if(!value){onSwitch({id:crypto.randomUUID(),example:edit.example});return;}
    const product=catalog[Number(value)];
    if(!product)return;
    const existing=known.find(r=>product.sku&&sameListing(r,product));
    onSwitch({id:existing?.id??crypto.randomUUID(),original:existing,product,example:edit.example});
  }
  function prepare():ProfitInputs|null {
    if(!base||!draft.name.trim()||!draft.sku.trim())return null;
    return {name:draft.name.trim(),sku:draft.sku.trim(),channel:draft.channel,account:draft.account||undefined,currency:draft.currency,...base};
  }
  function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(!draft.name.trim()||!draft.sku.trim()){setInvalid("Ürün adını ve kodunu girin.");return;}
    const values=prepare();
    if(!values){setInvalid("Fiyatları kontrol edin. Komisyon %0–100 arasında, adet 1–100.000 arasında bir tam sayı olmalı. Tutarlar en fazla iki ondalık içerir.");return;}
    if(known.some(r=>r.id!==edit.id&&sameListing(r,values))){setInvalid("Bu mağaza, para birimi ve ürün kodu için bir analiz var. Rapordaki mevcut kaydı açın.");return;}
    onSave(values);
  }
  const fields: [keyof Draft,string,string,boolean][]=[
    ["sale","Satış fiyatı",draft.currency,true],["purchase","Alış fiyatı",draft.currency,true],
    ["shipping","Birim kargo bedeli",draft.currency,false],["extra","Diğer birim maliyet",draft.currency,false],
    ["commissionBp","Kanal komisyonu","%",false],["units","Analiz adedi","adet",true],
  ];
  const selectedIndex=catalog.findIndex(p=>edit.product&&recordKey(p)===recordKey(edit.product));
  const preset=edit.example&&signedIn?prepare():null;
  return <Dialog title={edit.original?"Ürün analizini düzenle":"Ürün analizi ekle"} onClose={onClose} freeze={busy} className="analysis-dialog">
    <form onSubmit={save} className="analysis-form">
      {edit.example&&<p className="sample-line">Örnek analiz · Bu sayfadan ayrılınca örnek değerler geri gelir.</p>}
      {!edit.original&&catalog.length>0&&<label className="field catalog-field">Katalogdan ürün seç
        <select value={selectedIndex>=0?String(selectedIndex):""} onChange={e=>selectProduct(e.target.value)}>
          <option value="">Elle gir</option>{salesChannelIds.filter(c=>catalog.some(p=>p.channel===c)).map(c=><optgroup key={c} label={salesNames[c]}>{catalog.map((p,i)=>p.channel===c&&<option key={recordKey(p)} value={String(i)}>{p.sku?p.sku+" · ":""}{p.name}{p.account?" · "+p.account:""}</option>)}</optgroup>)}
        </select></label>}
      {edit.product?.price!=null&&!edit.original&&<p className="catalog-note">Katalogdaki son satış fiyatı forma alındı. Analiz için değiştirebilirsiniz.</p>}
      <div className="analysis-fields identity-fields"><label className="field">Ürün adı<input required maxLength={180} value={draft.name} onChange={e=>set("name",e.target.value)} placeholder="Örn. Seramik kupa"/></label>
        <label className="field">Ürün kodu (SKU)<input required maxLength={150} value={draft.sku} onChange={e=>set("sku",e.target.value)} placeholder="Örn. EV-207"/></label>
        <div className="field"><span>Satış kanalı</span><Select label="Analiz satış kanalı" value={draft.channel} channel={draft.channel==="manual"?undefined:draft.channel} onChange={v=>{setDraft(d=>({...d,channel:v as AnalysisChannel,account:""}));setInvalid("");}}>{Object.entries(analysisNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></div>
        {draft.channel!=="manual"&&(draft.account||connections.some(c=>c.channel===draft.channel))&&
          <div className="field"><span>Mağaza</span><Select label="Analiz mağazası" value={draft.account} onChange={v=>set("account",v)}>
            <option value="">Mağaza seçilmedi</option>
            {[...new Set([...connections.filter(c=>c.channel===draft.channel).map(c=>c.label),...(draft.account?[draft.account]:[])])].map(label=>
              <option key={label} value={label}>{label}</option>)}
          </Select></div>}
        <div className="field"><span>Para birimi</span><Select label="Analiz para birimi" value={draft.currency} onChange={v=>set("currency",v)}>{currencyOptions.map(c=><option key={c}>{c}</option>)}</Select></div>
      </div>
      <div className="cost-field-heading"><h3>Birim fiyat ve giderler</h3><p>Tutarları aynı KDV esasında girin. Diğer maliyete ambalaj veya işçilik ekleyebilirsiniz.</p></div>
      <div className="analysis-fields numbers-fields">{fields.map(([k,label,unit,required])=><label className="field" key={k}>{label}
        <span className="amount-input"><input inputMode={k==="units"?"numeric":"decimal"} value={draft[k]} required={required} maxLength={20} onChange={e=>set(k,e.target.value)} placeholder={required?"":"0"} aria-label={label}/><span>{unit}</span></span></label>)}</div>
      {!edit.original&&!edit.example&&category&&commissionSettings.rules.length>0&&<div className="profit-note commission-suggestion">
        <div><label className="field">Senaryo satış fiyatının KDV esası<select value={basis} onChange={e=>setBasis(e.target.value as CommissionBasis|"")}>
          <option value="">KDV esasını seç</option><option value="net">KDV hariç</option><option value="gross">KDV dahil</option></select></label>
          {basis&&suggestedRate===null&&<p>Bu fiyat ve kategori için eşleşen oran bulunamadı.</p>}
          {suggestedRate!==null&&<button type="button" className="text-btn" onClick={()=>set("commissionBp",inputMinor(suggestedRate))}>
            {category.name} · {percent(suggestedRate/100)} önerisini uygula</button>}</div>
      </div>}
      <div className="live-calc" aria-live="polite"><div className="calc-caption"><Calculator size={16}/> Hesaplanan sonuç</div>
        <div className="calc-values"><div><small>Birim maliyet</small><b>{calc?money(calc.cost,draft.currency):"—"}</b></div><div><small>Birim kâr</small><b className={calc&&calc.profit<0?"loss-result":"gain-result"}>{calc?money(calc.profit,draft.currency):"—"}</b></div><div><small>Kâr marjı</small><b>{percent(calc?.margin??null)}</b></div><div><small>Toplam kâr</small><b>{calc&&base?money(calc.profit*base.units,draft.currency):"—"}</b></div></div>
      </div>
      {(invalid||error)&&<p className="inline-error" role="alert">{invalid||error}</p>}
      {confirmDelete?<div className="delete-confirm"><p>Bu ürünün {analysisNames[draft.channel]} analiz kaydı rapordan kaldırılsın mı?</p><div className="dialog-actions"><button type="button" className="btn subtle" disabled={busy} onClick={()=>setConfirmDelete(false)}>Vazgeç</button><button type="button" className="btn danger" disabled={busy} onClick={onDelete}>Kaydı kaldır</button></div></div>:
        <div className="dialog-actions editor-actions">{preset&&<button type="button" className="text-btn copy-link" disabled={busy} onClick={()=>onSwitch({id:crypto.randomUUID(),example:false,preset})}>Kayıtlarıma kopyala</button>}
          {edit.original&&!edit.example&&<button className="text-btn delete-link" type="button" disabled={busy} onClick={()=>setConfirmDelete(true)}><Trash2 size={15}/> Kaldır</button>}
          <button className="btn subtle" type="button" onClick={onClose} disabled={busy}>Vazgeç</button>
          {signedIn||edit.example?<button className="btn primary" type="submit" disabled={busy}><Check size={16}/>{busy?"Kaydediliyor…":edit.example?"Örneğe uygula":"Analizi kaydet"}</button>:
            <a className="btn primary" target="_top" href="/signin-with-chatgpt?return_to=%2F%23karlilik">Kaydetmek için oturum aç</a>}</div>}
    </form></Dialog>;
}
