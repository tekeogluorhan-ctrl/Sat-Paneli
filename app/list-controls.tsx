"use client";
// Ortak liste denetimleri: arama kutusu ve sayfalama. Ağ isteği veya sunucu kodu içermez; statik demo (#35) ve panel
// aynı bileşenleri kullanır.
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { countText } from "@/lib/commerce/model";

export function SearchBox({q,setQ,placeholder}:{q:string;setQ:(s:string)=>void;placeholder:string}) {
  return <label className="search-box"><Search size={17}/><input aria-label={placeholder} placeholder={placeholder} value={q} onChange={e=>setQ(e.target.value)}/></label>;
}
export function Pagination({page,setPage,total,size=12}:{page:number;setPage:(n:number)=>void;total:number;size?:number}) {
  const pages=Math.max(1,Math.ceil(total/size));
  if (!total) return null;
  return <div className="paging"><span>{countText(total)} kayıttan {Math.min(total,(page-1)*size+1)}–{Math.min(total,page*size)} gösteriliyor</span>
    <div><button className="icon-btn" aria-label="Önceki sayfa" disabled={page<=1} onClick={()=>setPage(page-1)}><ChevronLeft size={17}/></button>
    <span>{page} / {pages}</span><button className="icon-btn" aria-label="Sonraki sayfa" disabled={page>=pages} onClick={()=>setPage(page+1)}><ChevronRight size={17}/></button></div></div>;
}
