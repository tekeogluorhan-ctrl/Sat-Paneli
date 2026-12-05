"use client";

import { useRef, useState, type FormEvent } from "react";
import { Banknote, Boxes, CircleCheck, Plus, Store, Trash2 } from "lucide-react";
import {
  directStock, maxDirectLines, maxDirectStock, stockSourceName,
  type DirectCommand, type DirectPanel, type DirectProduct, type DirectSaleLineInput,
} from "@/lib/commerce/direct-sale";
import { amountText, countText, dateTime, storeKey, type Connected, type Order, type Product } from "@/lib/commerce/model";
import { istanbulDate, minor } from "@/lib/commerce/management";
import { inputMinor, maxUnits, money, parseMinor, percent } from "@/lib/commerce/profit";
import { minorText } from "@/lib/commerce/inventory";
import { Dialog } from "./panel-ui";
import { Pagination, SearchBox } from "./records";

type Save = (command:DirectCommand)=>Promise<Order|undefined>;
type Draft = {key:number; productId:string; units:string; price:string; vat:string; cost:string};
const blank=(key:number):Draft=>({key,productId:"",units:"1",price:"",vat:"",cost:""});
const match=(product:Product,query:string)=>[product.name,product.sku,product.barcode].join(" ")
  .toLocaleLowerCase("tr").includes(query.trim().toLocaleLowerCase("tr"));

function SaleForm({panel,connections,today,save,viewReceipt}:{
  panel:DirectPanel;connections:Connected[];today:string;save:Save;viewReceipt:(order:Order)=>void;
}) {
  const defaultKey=storeKey(directStock.channel,directStock.account);
  const sources=[{key:defaultKey,source:directStock,products:panel.products},
    ...connections.map(c=>({key:storeKey(c.channel,c.label),source:{channel:c.channel,account:c.label},products:c.products}))];
  const [chosen,setChosen]=useState(defaultKey);
  const [date,setDate]=useState(today),[drafts,setDrafts]=useState<Draft[]>([blank(0)]),[query,setQuery]=useState("");
  const [saving,setSaving]=useState(false),[error,setError]=useState("");
  const [receipt,setReceipt]=useState<Order>();
  const requestId=useRef<string>(null), lock=useRef(false), nextKey=useRef(1);
  const shop=sources.find(source=>source.key===chosen)??sources[0];
  const byId=new Map(shop.products.map(p=>[p.id,p]));
  const available=shop.products.filter(p=>p.quantity!==null&&p.quantity>0);
  const currency=drafts.map(row=>byId.get(row.productId)).find(product=>product)?.currency;
  const total=drafts.reduce((sum,row)=>sum+(row.productId?(parseMinor(row.price)??0)*(Number(row.units)||0):0),0);

  function update(key:number, fields:Partial<Draft>) {
    setDrafts(rows=>rows.map(row=>row.key===key?{...row,...fields}:row));
  }
  function pickProduct(row:Draft,id:string) {
    const product=byId.get(id), price=minor(product?.price??null);
    const productCost=panel.products.find(p=>shop.source.channel==="manual"&&p.id===id)?.unitCost;
    update(row.key,{productId:id,units:"1",price:price===null?"":inputMinor(price),
      cost:productCost==null?"":inputMinor(productCost)});
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(lock.current)return;
    setError("");
    try{
      if(!currency||!date||date>today)throw new Error("Ürün ve satış tarihini seçin.");
      const lines:DirectSaleLineInput[]=drafts.map(row=>{
        const p=byId.get(row.productId), units=Number(row.units), price=parseMinor(row.price);
        if(!p||p.currency!==currency)throw new Error("Aynı para biriminden ürünler seçin.");
        if(!Number.isSafeInteger(units)||units<1||units>maxUnits||p.quantity===null||units>p.quantity)
          throw new Error(p.name+" için girilen adedi ve mevcut stoğu kontrol edin.");
        if(price===null)throw new Error(p.name+" için birim satış fiyatını girin.");
        const vatBp=row.vat.trim()?parseMinor(row.vat):null;
        const unitCost=row.cost.trim()?parseMinor(row.cost):null;
        if((row.vat.trim()&&vatBp===null)||(vatBp!==null&&vatBp>10_000)||(row.cost.trim()&&unitCost===null))
          throw new Error(p.name+" için KDV oranını ve birim maliyeti kontrol edin.");
        return {productId:p.id,units,price,vatBp,unitCost};
      });
      if(new Set(lines.map(line=>line.productId)).size!==lines.length)
        throw new Error("Aynı ürünü tek satırda girin.");
      lock.current=true;setSaving(true);
      requestId.current??=crypto.randomUUID();
      const order=await save({action:"sell",id:requestId.current,source:shop.source,date,currency,lines});
      if(!order)throw new Error("Satış kaydını doğrulamak için aynı formu tekrar gönderin.");
      requestId.current=null;
      setDrafts([blank(nextKey.current++)]);setQuery("");setReceipt(order);setDate(today);
    }catch(e){setError(e instanceof Error?e.message:"Satış kaydedilemedi.");}
    finally{lock.current=false;setSaving(false);}
  }
  return <section className="panel direct-panel" aria-labelledby="direct-form-title">
    <div className="section-inline"><span className="section-icon"><Banknote size={19}/></span><h2 id="direct-form-title">Yeni satış</h2></div>
    {receipt&&<div className="notice success direct-success" role="status"><CircleCheck size={18}/>
      <span>{receipt.number} kaydedildi. Stok düşüldü.</span><button type="button" className="text-btn" onClick={()=>viewReceipt(receipt)}>Siparişi aç</button>
    </div>}
    <form onSubmit={submit}>
      <fieldset className="direct-fields" disabled={saving}>
        <div className="direct-top-fields">
          <label className="field">Stok kaynağı<select value={shop.key} onChange={e=>{
            setChosen(e.target.value);setDrafts([blank(nextKey.current++)]);setQuery("");setError("");
          }}>
            {sources.map(({key,source})=><option key={key} value={key}>{stockSourceName(source)}</option>)}
          </select></label>
          <label className="field">Satış tarihi<input type="date" value={date} max={today} required onChange={e=>setDate(e.target.value)}/></label>
        </div>
        {shop.source.channel!=="manual"&&<p className="direct-help">Satış fiziki stoğu düşürür. Bağlı ilanlar kalan adede eşitlenir.</p>}
        {available.length===0&&drafts.every(row=>!row.productId)?<div className="direct-empty">
          <Boxes size={23} aria-hidden="true"/><strong>Satılabilir ürün yok</strong>
          <p>{shop.source.channel==="manual"?"Fiziki envantere ürün veya adet ekleyin.":"Mağaza SKU’larını fiziki envantere ekleyin ve mağaza stoğunu kontrol edin."}</p>
        </div>:<>
          {shop.products.length>8&&<SearchBox q={query} setQ={setQuery} placeholder="Ürün adı, SKU veya barkod ara"/>}
          <div className="direct-line-list">
            {drafts.map((row,index)=>{
              const product=byId.get(row.productId);
              const otherCurrency=drafts.filter(other=>other.key!==row.key).map(other=>byId.get(other.productId)?.currency).find(Boolean);
              const choices=available.filter(p=>p.id===row.productId||match(p,query)&&
                (!otherCurrency||p.currency===otherCurrency)&&!drafts.some(other=>other.key!==row.key&&other.productId===p.id));
              if(product&&!choices.some(p=>p.id===product.id))choices.unshift(product);
              return <div key={row.key} className="direct-line" role="group" aria-label={"Satış satırı "+(index+1)}>
                <div className="direct-line-top">
                  <label className="field">Ürün<select value={row.productId} required onChange={e=>pickProduct(row,e.target.value)}>
                    <option value="">Ürün seçin</option>{choices.map(p=><option key={p.id} value={p.id}>
                      {p.name}{p.sku?" · "+p.sku:""} · {countText(p.quantity??0)} adet
                    </option>)}
                  </select></label>
                  {drafts.length>1&&<button className="icon-btn" type="button" aria-label={(index+1)+". satırı kaldır"}
                    onClick={()=>setDrafts(rows=>rows.filter(item=>item.key!==row.key))}><Trash2 size={17}/></button>}
                </div>
                <div className="direct-line-fields">
                  <label className="field">Adet<input type="number" min={1} max={maxUnits} step={1} value={row.units} required
                    onChange={e=>update(row.key,{units:e.target.value})}/></label>
                  <label className="field">Birim satış {product?.currency??currency??""}<input inputMode="decimal" value={row.price}
                    required onChange={e=>update(row.key,{price:e.target.value})}/></label>
                  <label className="field">KDV oranı %<input inputMode="decimal" value={row.vat} placeholder="İsteğe bağlı"
                    onChange={e=>update(row.key,{vat:e.target.value})}/></label>
                  <label className="field">Birim maliyet<input inputMode="decimal" value={row.cost} placeholder="İsteğe bağlı"
                    onChange={e=>update(row.key,{cost:e.target.value})}/></label>
                </div>
                {product&&<p className="direct-help">{product.quantity===null?"Stok bilinmiyor":"Kullanılabilir stok "+countText(product.quantity)+" adet"}</p>}
              </div>;
            })}
          </div>
          {drafts.length<maxDirectLines&&available.length>drafts.length&&<button className="btn subtle direct-line-add" type="button"
            onClick={()=>setDrafts(rows=>[...rows,blank(nextKey.current++)])}><Plus size={16}/> Ürün satırı ekle</button>}
          <p className="direct-help direct-tax-help">Birim satışa müşterinin ödediği fiyatı, maliyete KDV hariç tutarı girin. Net kâr için KDV oranını ve maliyeti doldurun. KDV yoksa 0 yazın.</p>
          <div className="direct-total"><div><span>Satış toplamı</span><strong>{money(total,currency??"TRY")}</strong></div>
            <button className="btn primary" type="submit">{saving?"Kaydediliyor…":"Kaydet ve stoktan düş"}</button></div>
        </>}
      </fieldset>
      {error&&<p className="inline-error" role="alert">{error}</p>}
    </form>
  </section>;
}

function StockDialog({product,counting,close,save}:{product?:DirectProduct;counting:boolean;close:()=>void;save:Save}) {
  const [error,setError]=useState(""),[saving,setSaving]=useState(false);
  const requestId=useRef<string>(null),revision=useRef(product?.revision),lock=useRef(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(lock.current)return;
    const form=new FormData(event.currentTarget);
    const get=(field:string)=>String(form.get(field)??"").trim();
    const units=Number(get("quantity"));
    setError("");
    const addingStock=!!product&&!counting;
    if(!Number.isSafeInteger(units)||units<(addingStock?1:0)||units>(addingStock?maxUnits:maxDirectStock)){
      setError("Geçerli bir stok adedi girin.");return;
    }
    lock.current=true;setSaving(true);
    try{
      if(product&&counting)await save({action:"count-stock",id:product.id,revision:product.revision,
        balance:product.quantity-product.shortage,quantity:units});
      else if(product&&revision.current)await save({action:"add-stock",id:product.id,revision:revision.current,units});
      else{
        const price=parseMinor(get("price")),unitCost=get("cost")?parseMinor(get("cost")):null;
        if(!get("name")||!get("sku")||price===null||(get("cost")&&unitCost===null))
          throw new Error("Ürün adını, kodunu ve geçerli satış fiyatını girin.");
        requestId.current??=crypto.randomUUID();
        await save({action:"add-product",id:requestId.current,name:get("name"),sku:get("sku"),
          barcode:get("barcode"),quantity:units,price,unitCost});
      }
      close();
    }catch(e){setError(e instanceof Error?e.message:"Stok kaydedilemedi.");}
    finally{lock.current=false;setSaving(false);}
  }
  const dialogTitle=product?(counting?"Fiziki sayımı kaydet":"Fiziki stoğa adet ekle"):"Fiziki envantere ürün ekle";
  return <Dialog title={dialogTitle} onClose={close} freeze={saving}>
    <form onSubmit={submit}>
      <fieldset className="direct-fields" disabled={saving}>
        {product?<p className="dialog-help">{product.name} · Mevcut stok {countText(product.quantity)} adet</p>:<>
          <label className="field">Ürün adı<input name="name" required maxLength={180}/></label>
          <label className="field">Ürün kodu (SKU)<input name="sku" required maxLength={150}/></label>
          <label className="field">Barkod<input name="barcode" inputMode="numeric" maxLength={100}/></label>
          <label className="field">Birim satış fiyatı (TRY)<input name="price" inputMode="decimal" required/></label>
          <label className="field">Birim alış maliyeti (KDV hariç, TRY)<input name="cost" inputMode="decimal"/></label>
        </>}
        <label className="field">{counting?"Sayılan fiziki adet":product?"Eklenecek adet":"Başlangıçtaki fiziki adet"}
          <input name="quantity" type="number" min={product&&!counting?1:0}
            max={product&&!counting?maxUnits:maxDirectStock} step={1} defaultValue={counting?product?.quantity:product?1:0} required/></label>
        <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
          <button className="btn primary" type="submit">{saving?"Kaydediliyor…":"Kaydet"}</button></div>
      </fieldset>
      {error&&<p className="inline-error" role="alert">{error}</p>}
    </form>
  </Dialog>;
}

/** Önceden açılmış fiziki ürünün birim alış maliyetini düzenler; adet ve mağaza stoku değişmez (#26). */
function CostDialog({product,close,save}:{product:DirectProduct;close:()=>void;save:Save}) {
  const [error,setError]=useState(""),[saving,setSaving]=useState(false),lock=useRef(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(lock.current)return;
    const text=String(new FormData(event.currentTarget).get("cost")??"").trim();
    const unitCost=text?parseMinor(text):null;
    if(text&&unitCost===null){setError("Birim alış maliyetini 600,00 biçiminde girin veya alanı boşaltın.");return;}
    lock.current=true;setSaving(true);setError("");
    try{await save({action:"set-cost",id:product.id,revision:product.revision,unitCost});close();}
    catch(e){setError(e instanceof Error?e.message:"Maliyet kaydedilemedi.");}
    finally{lock.current=false;setSaving(false);}
  }
  return <Dialog title="Birim alış maliyetini düzenle" onClose={close} freeze={saving}>
    <form onSubmit={submit}>
      <fieldset className="direct-fields" disabled={saving}>
        <p className="dialog-help">{product.name} · {product.sku} · Mevcut stok {countText(product.quantity)} adet</p>
        <label className="field">Birim alış maliyeti (KDV hariç, TRY)
          <input name="cost" inputMode="decimal" defaultValue={product.unitCost===null?"":(product.unitCost/100).toLocaleString("tr-TR",{minimumFractionDigits:2,useGrouping:false})}/></label>
        <p className="dialog-help">Son kaydedilen maliyet elde kalan bütün adede uygulanır. Kayıtlı satışların maliyeti, adet ve mağaza fiyatı değişmez.</p>
        <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
          <button className="btn primary" type="submit">{saving?"Kaydediliyor…":"Kaydet"}</button></div>
      </fieldset>
      {error&&<p className="inline-error" role="alert">{error}</p>}
    </form>
  </Dialog>;
}

/** Güncel tedarik fiyatı (#56): yerine koyma maliyeti; kayıtlı alış maliyeti, adet ve satışlar değişmez. */
function ReplacementDialog({product,close,save}:{product:DirectProduct;close:()=>void;save:Save}) {
  const [error,setError]=useState(""),[saving,setSaving]=useState(false),lock=useRef(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(lock.current)return;
    const text=String(new FormData(event.currentTarget).get("replacement")??"").trim();
    const replacementCost=text?parseMinor(text):null;
    if(text&&replacementCost===null){setError("Tedarik fiyatını 320,00 biçiminde girin veya alanı boşaltın.");return;}
    lock.current=true;setSaving(true);setError("");
    try{await save({action:"set-replacement",id:product.id,revision:product.revision,replacementCost});close();}
    catch(e){setError(e instanceof Error?e.message:"Tedarik fiyatı kaydedilemedi.");}
    finally{lock.current=false;setSaving(false);}
  }
  const current=product.replacementCost??null;
  return <Dialog title="Güncel tedarik fiyatı" onClose={close} freeze={saving}>
    <form onSubmit={submit}>
      <fieldset className="direct-fields" disabled={saving}>
        <p className="dialog-help">{product.name} · {product.sku} · Kayıtlı birim alış maliyeti {product.unitCost===null?"girilmedi":money(product.unitCost,"TRY")}</p>
        <label className="field">Güncel tedarik fiyatı (KDV hariç, TRY)
          <input name="replacement" inputMode="decimal" defaultValue={current===null?"":(current/100).toLocaleString("tr-TR",{minimumFractionDigits:2,useGrouping:false})}/></label>
        <p className="dialog-help">Ürünü bugün yeniden alsanız ödeyeceğiniz birim fiyat (yerine koyma maliyeti). Kâr ve stok değeri iki esasla gösterilir; kayıtlı alış maliyeti, adet ve satışlar değişmez. Alanı boşaltırsanız tedarik fiyatı silinir.</p>
        <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
          <button className="btn primary" type="submit">{saving?"Kaydediliyor…":"Kaydet"}</button></div>
      </fieldset>
      {error&&<p className="inline-error" role="alert">{error}</p>}
    </form>
  </Dialog>;
}

export function PhysicalInventory({products,connections,save}:{products:DirectProduct[];connections:Connected[];save:Save}) {
  const [editing,setEditing]=useState<{product?:DirectProduct;counting:boolean}|null>(null);
  const [costing,setCosting]=useState<DirectProduct|null>(null);
  const [replacing,setReplacing]=useState<DirectProduct|null>(null);
  const [query,setQuery]=useState(""),[page,setPage]=useState(1);
  const matches=products.filter(product=>match(product,query));
  const size=6, current=Math.min(page,Math.max(1,Math.ceil(matches.length/size)));
  const listings=new Map<string,number>();
  for(const {products:catalog} of connections)for(const item of catalog) {
    if(item.physicalLinked)listings.set(item.sku,(listings.get(item.sku)??0)+1);
  }
  return <section className="panel direct-panel direct-stock" aria-labelledby="direct-stock-title">
    <div className="direct-stock-heading">
      <div className="section-inline"><span className="section-icon"><Boxes size={19}/></span><h2 id="direct-stock-title">Fiziki envanter</h2></div>
      <button className="btn subtle" type="button" onClick={()=>setEditing({counting:false})}><Plus size={16}/> Ürün ekle</button>
    </div>
    <p className="direct-help">Mağaza SKU’sunu fiziki envanterde kullanın. Doğrudan satışlar ve mağaza siparişleri bu adedi düşürür.</p>
    {products.length>=5&&<SearchBox q={query} setQ={value=>{setQuery(value);setPage(1);}} placeholder="Fiziki envanterde ara"/>}
    {matches.length?<ul className="direct-stock-list">{matches.slice((current-1)*size,current*size).map(product=><li key={product.id}>
      <div><strong>{product.name}</strong><small>{product.sku} · {amountText(product.price,product.currency,true)}</small>
        <small>{countText(listings.get(product.sku)??0)} bağlı ilan</small>
        {product.shortage>0&&<small className="negative-amount">{countText(product.shortage)} adet stok açığı</small>}
        {product.countedAt===null&&<small>Mağaza düşümü için fiziki sayımı kaydedin.</small>}
        <small>Birim alış maliyeti {product.unitCost===null?"girilmedi":money(product.unitCost,"TRY")+" (KDV hariç)"}
          {product.unitCost!==null&&product.countedAt!==null&&" · Fiziki değer "+minorText(BigInt(product.quantity)*BigInt(product.unitCost))}</small>
        {product.replacementCost!=null&&<small>Güncel tedarik fiyatı {money(product.replacementCost,"TRY")}
          {product.unitCost?" ("+(product.replacementCost>product.unitCost?"+":"")+percent(100*(product.replacementCost-product.unitCost)/product.unitCost)+")":""}
          {product.replacementAt?" · "+dateTime(product.replacementAt,{day:"numeric",month:"short",year:"numeric"}):""}</small>}
      </div>
      <div className="direct-stock-actions"><b>{countText(product.quantity)} adet</b>
        <button className="text-btn" type="button" aria-label={product.name+" için stok ekle"}
          onClick={()=>setEditing({product,counting:false})}>Stok ekle</button>
        <button className="text-btn" type="button" aria-label={product.name+" için fiziki sayımı kaydet"}
          onClick={()=>setEditing({product,counting:true})}>Sayım gir</button>
        <button className="text-btn" type="button" aria-label={product.name+" için birim alış maliyetini düzenle"}
          onClick={()=>setCosting(product)}>Maliyeti düzenle</button>
        <button className="text-btn" type="button" aria-label={product.name+" için güncel tedarik fiyatını düzenle"}
          onClick={()=>setReplacing(product)}>Tedarik fiyatı</button>
      </div>
    </li>)}</ul>:<p className="direct-help">{query?"Aramanıza uygun ürün yok.":"Ürünlerinizi ve saydığınız başlangıç adetlerini ekleyin."}</p>}
    <Pagination page={current} setPage={setPage} total={matches.length} size={size}/>
    {editing&&<StockDialog product={editing.product} counting={editing.counting} close={()=>setEditing(null)} save={save}/>}
    {costing&&<CostDialog product={costing} close={()=>setCosting(null)} save={save}/>}
    {replacing&&<ReplacementDialog product={replacing} close={()=>setReplacing(null)} save={save}/>}
  </section>;
}

export default function DirectSales({panel,connections,now,signedIn,signInUrl,save,viewReceipt}:{
  panel:DirectPanel;connections:Connected[];now:number;signedIn:boolean;signInUrl:string;
  save:Save;viewReceipt:(order:Order)=>void;
}) {
  if(!signedIn)return <div className="notice warning direct-sign-in">
    <Store size={18} aria-hidden="true"/>
    <span>Ürün ve elden satış kaydetmek için panelin bağlı olduğu ChatGPT hesabınla giriş yap.</span>
    <a className="btn primary" href={signInUrl} target="_top">ChatGPT ile giriş yap</a>
  </div>;
  return <div className="direct-grid">
    <SaleForm panel={panel} connections={connections} today={istanbulDate(now)} save={save} viewReceipt={viewReceipt}/>
    <PhysicalInventory products={panel.products} connections={connections} save={save}/>
  </div>;
}
