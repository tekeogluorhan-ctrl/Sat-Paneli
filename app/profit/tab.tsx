"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, CircleAlert, CircleCheck, FlaskConical, Info, Plus, X } from "lucide-react";
import { type Product, type Connected } from "@/lib/commerce/model";
import { exampleAnalyses } from "@/lib/commerce/profit-demo";
import { sameListing, type ProfitInputs, type ProfitRecord } from "@/lib/commerce/profit";
import { ProfitEditor, type Editing } from "./editor";
import { ProfitReport } from "./report";
import { ProfitSimulation } from "./simulation";
import { commissionRequest, usePanelClient } from "../panel-client";
import { type CategoryMapping, type CommissionRule } from "@/lib/commerce/commission";

export type AnalyzeRequest={product:Product;example:boolean};
type Mode="mine"|"example";
type Props={connections:Connected[];liveCatalog:Product[];sampleCatalog:Product[];signedIn:boolean;signInUrl:string;request:AnalyzeRequest|null;clearRequest:()=>void};

export default function ProfitTab({connections,liveCatalog,sampleCatalog,signedIn,signInUrl,request,clearRequest}:Props) {
  const client=usePanelClient();
  const [records,setRecords]=useState<ProfitRecord[]>([]),[examples,setExamples]=useState<ProfitRecord[]>(exampleAnalyses);
  const [loading,setLoading]=useState(signedIn),[loadError,setLoadError]=useState(""),[picked,setPicked]=useState<Mode|null>(null);
  const [edit,setEdit]=useState<Editing|null>(null),[editError,setEditError]=useState(""),[message,setMessage]=useState("");
  const [busy,setBusy]=useState(false),lock=useRef(false),generation=useRef(0);
  const [chosenCurrency,setCurrency]=useState("TRY");
  const [commissionSettings,setCommissionSettings]=useState<{rules:CommissionRule[];mappings:CategoryMapping[]}>({rules:[],mappings:[]});
  useEffect(()=>{
    if(!signedIn||!connections.length)return;
    let active=true;
    void commissionRequest(client).then(r=>{if(active)setCommissionSettings({rules:r.rules??[],mappings:r.mappings??[]});}).catch(()=>{});
    return()=>{active=false;};
  },[signedIn,connections,client]);
  const reload=useCallback(async()=>{
    if(!signedIn)return;
    const run=++generation.current;
    setLoading(true);setLoadError("");
    try{
      const res=await client.profits();
      const result=res.body;
      if(!res.ok||!Array.isArray(result.records))throw new Error(result.error||"Kârlılık kayıtları yüklenemedi.");
      if(run===generation.current)setRecords(result.records);
    }catch(e){if(run===generation.current)setLoadError(e instanceof Error?e.message:"Kârlılık kayıtları yüklenemedi.");}
    finally{if(run===generation.current)setLoading(false);}
  },[signedIn,client]);
  useEffect(()=>{void reload();return()=>{generation.current++;};},[reload]);
  const mode=picked ?? (records.length||liveCatalog.length||loadError?"mine":"example");
  const showingExamples=mode==="example", list=showingExamples?examples:records;
  const codes=[...new Set(list.map(r=>r.currency))];
  const currency=codes.includes(chosenCurrency)?chosenCurrency:codes[0]??"TRY";

  useEffect(()=>{
    if(!request||loading||(!request.example&&loadError))return;
    const source=request.example?examples:records;
    const existing=source.find(r=>request.product.sku&&sameListing(r,request.product));
    setPicked(request.example?"example":"mine");
    setEdit({id:existing?.id??crypto.randomUUID(),original:existing,product:request.product,example:request.example});
    setEditError("");clearRequest();
  },[request,loading,loadError,records,examples,clearRequest]);
  function open(next:Editing) {setEdit(next);setEditError("");setMessage("");}
  function add() {open({id:crypto.randomUUID(),example:false});}
  function close() {setEdit(null);setEditError("");}
  function pick(next:Mode) {setPicked(next);setMessage("");}
  async function mutate(values:ProfitInputs|null) {
    if(!edit||lock.current)return;
    const current=edit;
    lock.current=true;setBusy(true);setEditError("");
    try{
      let saved:ProfitRecord|undefined;
      if(current.example) {
        if(values)saved={...values,id:current.id,revision:crypto.randomUUID()};
      } else {
        const body=values?{action:"save",id:current.id,revision:current.original?.revision??null,entry:values}:{action:"remove",id:current.id,revision:current.original?.revision};
        const res=await client.profits(body);
        const result=res.body;
        if(!res.ok){if(res.status===409)await reload();throw new Error(result.error||"Kayıt tamamlanamadı.");}
        if((values&&!result.record)||(!values&&result.removed!==current.id))throw new Error("Kayıt sonucu doğrulanamadı. Raporu yenileyin.");
        saved=result.record;
      }
      const update=current.example?setExamples:setRecords;
      update(prev=>saved?[...prev.filter(r=>r.id!==current.id),saved]:prev.filter(r=>r.id!==current.id));
      if(saved)setCurrency(saved.currency);
      setPicked(current.example?"example":"mine");close();
      setMessage(values?(current.example?"Örnek rapor güncellendi.":"Ürün analizi kaydedildi."):"Analiz kaydı kaldırıldı.");
    }catch(e){setEditError(e instanceof Error?e.message:"İşlem tamamlanamadı.");}
    finally{lock.current=false;setBusy(false);}
  }
  return <div className="view-stack profit-view"><div className="profit-command"><div className="segmented source-toggle" aria-label="Rapor kaynağı">
    <button data-on={!showingExamples} aria-pressed={!showingExamples} onClick={()=>pick("mine")}><BookOpen size={15}/> Kayıtlarım</button>
    <button data-on={showingExamples} aria-pressed={showingExamples} onClick={()=>pick("example")}><FlaskConical size={15}/> Örnek rapor</button></div>
    <button className="btn primary" disabled={loading||!!loadError} onClick={add}><Plus size={17}/>{showingExamples?"Kendi ürünümü ekle":"Ürün analizi ekle"}</button></div>
    {message&&<div className="notice success" role="status"><CircleCheck size={16}/>{message}<button className="notice-close" onClick={()=>setMessage("")} aria-label="Bildirimi kapat"><X size={15}/></button></div>}
    {loadError&&<div className="notice warning" role="alert"><CircleAlert size={17}/>{loadError}<button className="text-btn" onClick={()=>void reload()}>Raporu yenile</button></div>}
    {loading&&!picked?<p className="muted" role="status">Kârlılık kayıtları yükleniyor…</p>:(!loadError||showingExamples)&&<>
      <ProfitReport key={mode} records={list} currency={currency} onCurrency={setCurrency} example={showingExamples}
        onEdit={r=>open({id:r.id,original:r,example:showingExamples})} onAdd={add}/>
      {/* Simülasyon (#59): kaydetmeden fiyat/gider değişikliğinin kanallardaki etkisi. */}
      <ProfitSimulation key={"simulation-"+mode} records={list} currency={currency}/></>}
    <div className="profit-note"><Info size={16}/><p>{showingExamples?"Örnek raporda temsili fiyat ve giderler kullanılır. ":""}Planlanan kâr, girilen analiz adedi üzerinden hesaplanır; gerçekleşen kâr Yönetim raporu → Gerçekleşen kâr görünümündedir. Komisyon birim satış fiyatına uygulanır.</p></div>
    {edit&&<ProfitEditor key={edit.id} edit={edit} connections={connections} commissionSettings={commissionSettings} catalog={edit.example?sampleCatalog:liveCatalog} known={edit.example?examples:records}
      signedIn={signedIn} signInUrl={signInUrl} busy={busy} error={editError} onSave={v=>void mutate(v)} onDelete={()=>void mutate(null)} onSwitch={open} onClose={close}/>}
  </div>;
}
