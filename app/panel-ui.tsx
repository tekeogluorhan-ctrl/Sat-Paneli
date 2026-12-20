"use client";
import { channelLogos } from "@/lib/commerce/channel-logos";
import { csvText } from "@/lib/commerce/csv";
import { siteName } from "@/lib/site-name";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Store, X } from "lucide-react";
import { type Channel, type SalesChannel, type Status, salesNames, states } from "@/lib/commerce/model";

export type View = "ozet" | "siparisler" | "dogrudan-satis" | "satin-alma" | "cari" | "urunler" | "kanallar" | "karlilik" | "piyasa" | "yonetim" | "komisyonlar" | "kullanicilar";
export type { OrderFilter } from "@/lib/commerce/order-filters";
export function Brand() {
  return <span className="brand"><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span><span className="brand-name">{siteName}</span></span>;
}
const channelInitials: Record<Channel,string> = {trendyol:"TY",shopify:"S",hepsiburada:"HB",n11:"n11"};

export function ChannelMark({channel,small=false}:{channel:SalesChannel;small?:boolean}) {
  const [unavailable,setUnavailable]=useState<Channel|null>(null);
  const checkImage=useCallback((image:HTMLImageElement|null)=>{
    // The browser can fail to load a server-rendered image before hydration.
    if(channel!=="manual"&&image?.complete&&image.naturalWidth===0)setUnavailable(channel);
  },[channel]);
  return <span className={"channel-mark "+channel+(small?" small":"")} aria-hidden="true">
    {channel==="manual" ? <Store size={small?13:18}/> : unavailable===channel||!channelLogos[channel] ? channelInitials[channel] :
      <img ref={checkImage} src={channelLogos[channel]} alt="" width={small?25:36} height={small?25:36}
        referrerPolicy="no-referrer" decoding="async" onError={()=>setUnavailable(channel)}/>}
  </span>;
}
export function ChannelName({channel}:{channel:SalesChannel}) {
  return <span className="channel-name"><ChannelMark channel={channel} small/>{salesNames[channel]}</span>;
}
export function StatusTag({status,label}:{status:Status;label?:string}) {
  return <span className={"status-tag s-"+status}>{label??states[status]}</span>;
}
export function Select({value,onChange,label,children,channel}:{
  value:string;onChange:(v:string)=>void;label:string;children:ReactNode;channel?:SalesChannel;
}) {
  return <label className={channel?"select select-with-channel":"select"}>
    <span className="sr-only">{label}</span>
    {channel&&<ChannelMark channel={channel} small/>}
    <select value={value} onChange={e=>onChange(e.target.value)}>{children}</select>
    <ChevronDown size={15} aria-hidden="true"/>
  </label>;
}
export function Dialog({title,onClose,children,freeze=false,className="",channel}:{
  title:string;onClose:()=>void;children:ReactNode;freeze?:boolean;className?:string;channel?:Channel;
}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ const d=ref.current;const prior=document.activeElement as HTMLElement|null;d?.showModal();
    return ()=>{ d?.close(); prior?.focus(); }; },[]);
  return <dialog ref={ref} className={("dialog "+className).trim()} aria-labelledby="dialog-title" onCancel={e=>{e.preventDefault();if(!freeze)onClose();}}
    onClick={e=>{if(e.target===e.currentTarget&&!freeze){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose();}}}>
    <div className="dialog-title"><h2 id="dialog-title" className={channel?"channel-heading":undefined}>{channel&&<ChannelMark channel={channel} small/>}{title}</h2><button className="icon-btn" onClick={onClose} disabled={freeze} aria-label="Kapat"><X size={20}/></button></div>
    {children}</dialog>;
}
export function saveCsv(name:string, rows:(string|number|null)[][]) {
  saveCsvText(name,csvText(rows));
}
/** Hazır CSV metnini (BOM dahil) tarayıcıda dosya olarak indirir; ağ isteği yoktur. */
export function saveCsvText(name:string, content:string) {
  const url=URL.createObjectURL(new Blob([content],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download=name+".csv";document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
