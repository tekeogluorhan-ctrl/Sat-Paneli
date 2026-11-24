"use client";
import { useState, type FormEvent } from "react";
import { Link2, Plus, RefreshCw, Unplug, ExternalLink, ShieldCheck, Clock3 } from "lucide-react";
import { type Channel, type Connected, type Credentials, channelIds, names, dateTime } from "@/lib/commerce/model";
import { ChannelMark, Dialog } from "./panel-ui";

export type Action = "connect" | "sync" | "disconnect";
export type ChangeChannel = (channel:Channel,action:Action,values?:Credentials)=>Promise<boolean>;
const docs={
  trendyol:"https://developers.trendyol.com/docs/2-authorization",
  shopify:"https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant",
};
export function Channels({connected,busy,act,signedIn,formError,clearError}:{connected:Connected[];busy:Channel|null;act:ChangeChannel;signedIn:boolean;formError:string;clearError:()=>void}) {
  const [form,setForm]=useState<Channel|null>(null),[remove,setRemove]=useState<Channel|null>(null);
  function close() {setForm(null);setRemove(null);clearError();}
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); if(!form||busy)return;
    const data=new FormData(e.currentTarget);
    const success=await act(form,"connect",{account:String(data.get("account")||""),key:String(data.get("key")||""),secret:String(data.get("secret")||"")});
    if(success)close();
  }
  return <><div className="connection-grid">{channelIds.map(c=>{
    const record=connected.find(r=>r.channel===c);
    return <section key={c} className="panel connection"><div className="connection-top"><ChannelMark channel={c}/><span className={"status-tag "+(record?"s-delivered":"s-other")}>{record?"Bağlı":"Bağlantı bekliyor"}</span></div>
      <small className="provider-kind">{c==="trendyol"?"PAZARYERİ":"E-TİCARET ALTYAPISI"}</small><h2>{names[c]}</h2>
      <p>{c==="trendyol"?"Türkiye mağazanızdaki sipariş paketlerini, onaylı ürünlerin stok ve fiyatlarını alın.":"Shopify mağazanızdaki siparişleri, aktif ürün varyantlarını, stokları ve fiyatları alın."}</p>
      {record&&<div className="connection-data"><b>{record.label}</b><span><Clock3 size={14}/>{dateTime(record.syncedAt,{dateStyle:"short",timeStyle:"short"})}</span><span>{record.orders.length} sipariş kaydı · {record.products.length} varyant</span></div>}
      {record?.error&&<p className="inline-error" role="status">{record.error}</p>}
      <div className="connection-actions">{record?<><button className="btn subtle" disabled={!!busy} onClick={()=>void act(c,"sync")}><RefreshCw size={16} className={busy===c?"spin":""}/>{busy===c?"İşleniyor…":"Verileri yenile"}</button><button className="icon-btn" disabled={!!busy} aria-label={names[c]+" bağlantısını kaldır"} onClick={()=>{clearError();setRemove(c);}}><Unplug size={18}/></button></>:
      <button className="btn primary" onClick={()=>{clearError();setForm(c);}} disabled={!!busy}><Plus size={17}/> Mağaza bağla</button>}</div></section>;})}</div>
    <div className="connection-info"><ShieldCheck size={21}/><div><b>Mağazadan panele veri aktarımı</b><p>Panel son 14 günün siparişlerini ve güncel kataloğu getirir. Her kanaldan en fazla 400 sipariş kaydı ve 400 varyant gösterilir. Yeni verileri almak için bağlı mağazadaki “Verileri yenile” seçeneğini kullanın.</p></div></div>
    {form&&<Dialog title={names[form]+" mağazasını bağla"} freeze={!!busy} onClose={close}><form onSubmit={submit}>
      <p className="dialog-help">{form==="trendyol"?"Trendyol Satıcı Paneli’nde Hesap Bilgilerim → Entegrasyon Bilgileri bölümündeki üretim hesabı bilgilerinizi girin.":"Kendi Shopify kuruluşunuzdaki mağazaya kurulu uygulamanın bilgilerini girin. Uygulamada read_orders, read_products ve read_inventory izinleri açık olmalı."}</p>
      <label className="field">{form==="trendyol"?"Satıcı ID":"Mağaza adresi"}<input autoFocus dir="ltr" name="account" autoComplete="off" required maxLength={255} inputMode={form==="trendyol"?"numeric":"url"} placeholder={form==="trendyol"?"Örn. 123456":"magazaniz.myshopify.com"}/></label>
      <label className="field">{form==="trendyol"?"API Key":"Client ID"}<input type="password" dir="ltr" name="key" autoComplete="off" required maxLength={512}/></label>
      <label className="field">{form==="trendyol"?"API Secret":"Client secret"}<input type="password" dir="ltr" name="secret" autoComplete="new-password" required maxLength={1024}/></label>
      <a className="doc-link" href={docs[form]} target="_blank" rel="noopener noreferrer">{names[form]} bağlantı rehberi <ExternalLink size={14}/></a>
      {formError&&<p className="inline-error" role="alert">{formError}</p>}
      <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close} disabled={!!busy}>Vazgeç</button>{signedIn?<button className="btn primary" type="submit" disabled={!!busy}>{busy?<RefreshCw className="spin" size={16}/>:<Link2 size={16}/>} {busy?"Doğrulanıyor…":"Doğrula ve bağla"}</button>:
      <a className="btn primary" href="/signin-with-chatgpt?return_to=%2F%23kanallar" target="_top">Bağlamak için oturum aç</a>}</div></form></Dialog>}
    {remove&&<Dialog title="Mağaza bağlantısını kaldır" onClose={close} freeze={!!busy}><p className="dialog-help">{names[remove]} için kayıtlı erişim bilgileri ve paneldeki son aktarım silinecek.</p>
      {formError&&<p className="inline-error" role="alert">{formError}</p>}<div className="dialog-actions"><button className="btn subtle" disabled={!!busy} onClick={close}>Vazgeç</button><button className="btn danger" disabled={!!busy} onClick={async()=>{if(await act(remove,"disconnect"))close();}}>Bağlantıyı kaldır</button></div></Dialog>}</>;
}
