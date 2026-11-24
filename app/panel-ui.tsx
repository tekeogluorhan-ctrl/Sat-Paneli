"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { ChevronDown, ShoppingBag, X } from "lucide-react";
import { type Channel, type Status, names, states } from "@/lib/commerce/model";

export type View = "ozet" | "siparisler" | "urunler" | "kanallar" | "karlilik";
export type OrderFilter = "all" | "active" | "open" | Status;
export type StockFilter = "all" | "diff" | "low";
export function Brand() {
  return <span className="brand"><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span><span>Kanal<span className="brand-light">Atlası</span></span></span>;
}
export function ChannelMark({channel,small=false}:{channel:Channel;small?:boolean}) {
  return <span className={"channel-mark "+channel+(small?" small":"")} aria-hidden="true">{channel==="trendyol" ? "ty" : <ShoppingBag size={small?16:23} strokeWidth={2.3}/>}</span>;
}
export function ChannelName({channel}:{channel:Channel}) {
  return <span className="channel-name"><ChannelMark channel={channel} small/>{names[channel]}</span>;
}
export function StatusTag({status}:{status:Status}) {
  return <span className={"status-tag s-"+status}>{states[status]}</span>;
}
export function Select({value,onChange,label,children}:{value:string;onChange:(v:string)=>void;label:string;children:ReactNode}) {
  return <label className="select"><span className="sr-only">{label}</span><select value={value} onChange={e=>onChange(e.target.value)}>{children}</select><ChevronDown size={15} aria-hidden="true"/></label>;
}
export function Dialog({title,onClose,children,freeze=false,className=""}:{title:string;onClose:()=>void;children:ReactNode;freeze?:boolean;className?:string}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ const d=ref.current;const prior=document.activeElement as HTMLElement|null;d?.showModal();
    return ()=>{ d?.close(); prior?.focus(); }; },[]);
  return <dialog ref={ref} className={("dialog "+className).trim()} aria-labelledby="dialog-title" onCancel={e=>{e.preventDefault();if(!freeze)onClose();}}
    onClick={e=>{if(e.target===e.currentTarget&&!freeze){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose();}}}>
    <div className="dialog-title"><h2 id="dialog-title">{title}</h2><button className="icon-btn" onClick={onClose} disabled={freeze} aria-label="Kapat"><X size={20}/></button></div>
    {children}</dialog>;
}
function csvCell(value: string | number | null) {
  if (typeof value==="number") return value.toLocaleString("tr-TR",{useGrouping:false,maximumFractionDigits:4});
  let str=String(value ?? "");
  if (/^[\s]*[=+@-]/.test(str)||/^[\t\r]/.test(str)) str="'"+str;
  return '"'+str.replace(/"/g,'""')+'"';
}
export function saveCsv(name:string, rows:(string|number|null)[][]) {
  const content="\uFEFF"+rows.map(row=>row.map(csvCell).join(";")).join("\r\n");
  const url=URL.createObjectURL(new Blob([content],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download=name+".csv";document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
