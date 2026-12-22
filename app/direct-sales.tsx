"use client";

import { useRef, useState, type FormEvent } from "react";
import { Banknote, Boxes, ChevronDown, CircleCheck, FileSpreadsheet, FolderTree, PackagePlus, Plus, Store, Trash2 } from "lucide-react";
import {
  activeProducts, directStock, maxDirectLines, maxDirectStock, packContentText, stockSourceName, stockUnit,
  type DirectCommand, type DirectPanel, type DirectProduct, type DirectSaleLineInput,
} from "@/lib/commerce/direct-sale";
import { amountText, countText, dateTime, type Connected, type Order, type Product } from "@/lib/commerce/model";
import { istanbulDate, minor } from "@/lib/commerce/management";
import { inputMinor, maxUnits, money, parseMinor, percent } from "@/lib/commerce/profit";
import { Dialog } from "./panel-ui";
import { usePanelClient, type PurchaseClient } from "./panel-client";
import { SaleProductField } from "./sale-product-field";
import { exactCard } from "@/lib/commerce/sale-search";
import { CardRemovalDialog, type RemovalMode } from "./product-archive";
import { ProductPicker, type Picked } from "./product-picker";
import { productTabHash } from "./product-tabs";
import { SupplyDialog, type SaveSupply } from "./supply-dialog";
import { StockImportDialog, type ImportStock } from "./stock-import";
import { Pagination, SearchBox } from "./records";
import { SaleSyncStatus } from "./sale-cancel";
import { MovementsDialog, parseKurus, ResolveDialog, RevalueDialog, StockFigures, StockReceiptDialog, useStockLinks } from "./stock-ledger-ui";

type Save = (command:DirectCommand)=>Promise<Order|undefined>;
/** #136: satış kaydı ve eşitleme başlangıcı (sunucunun bu satış isteğini aldığı an). */
export type Sell = (command:Extract<DirectCommand,{action:"sell"}>)=>Promise<{order:Order;syncFrom:number}|undefined>;
type Draft = {key:number; productId:string; units:string; price:string; vat:string};
const blank=(key:number):Draft=>({key,productId:"",units:"1",price:"",vat:""});
const match=(product:Product,query:string)=>[product.name,product.sku,product.barcode].join(" ")
  .toLocaleLowerCase("tr").includes(query.trim().toLocaleLowerCase("tr"));

/**
 * Yeni elden satış (#136). Stok kaynağı her zaman fiziki envanterdir: ürün fiziki katalogdan seçilir, miktar kartın satış
 * birimindedir (ADT/PAK) ve kayıt fiziki bakiyeden bir kez düşer. Bağlı mağaza ilanları satıştan sonra mevcut eşitlemeyle
 * kalan fiziki miktara çekilir; durumları mağaza bazında ayrı gösterilir.
 */
function SaleForm({panel,today,sell,viewReceipt,canRetrySync}:{
  panel:DirectPanel;today:string;sell:Sell;viewReceipt:(order:Order)=>void;canRetrySync:boolean;
}) {
  const [date,setDate]=useState(today),[drafts,setDrafts]=useState<Draft[]>([blank(0)]);
  const [saving,setSaving]=useState(false),[error,setError]=useState("");
  const [receipt,setReceipt]=useState<{order:Order;syncFrom:number}>();
  const requestId=useRef<string>(null), lock=useRef(false), nextKey=useRef(1);
  // Arşivdeki kart (#145) yeni satışta seçilemez; sunucu da reddeder.
  const catalog=activeProducts(panel.products);
  const byId=new Map(catalog.map(p=>[p.id,p]));
  // Doğrulanmayı bekleyen kartın adedi gösterilmez (#127); satılabilir yalnız güncel fiziki adedi olan kart.
  const available=catalog.filter(p=>p.ledger!=="pending"&&p.quantity>0);
  const currency="TRY";
  const total=drafts.reduce((sum,row)=>sum+(row.productId?(parseMinor(row.price)??0)*(Number(row.units)||0):0),0);

  function update(key:number, fields:Partial<Draft>) {
    setDrafts(rows=>rows.map(row=>row.key===key?{...row,...fields}:row));
  }
  function pickProduct(row:Draft,id:string) {
    const product=byId.get(id), price=minor(product?.price??null);
    update(row.key,{productId:id,units:"1",price:price===null?"":inputMinor(price)});
  }
  /** #146: tam SKU/barkod yazıldı ama kart bu satırda seçilemiyorsa nedeni. */
  function blockedReason(query:string,taken:Set<string>) {
    const p=panel.products.find(p=>exactCard(p,query));
    if(!p)return null;
    return p.archivedAt!=null?p.name+" arşivde.":taken.has(p.id)?p.name+" başka satırda seçili."
      :p.ledger==="pending"?p.name+" doğrulanmayı bekliyor.":p.quantity<1?p.name+" için fiziki stok yok.":null;
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(lock.current)return;
    setError("");
    try{
      if(!date||date>today||drafts.some(row=>!row.productId))throw new Error("Ürün ve satış tarihini seçin.");
      const lines:DirectSaleLineInput[]=drafts.map(row=>{
        const p=byId.get(row.productId), units=Number(row.units), price=parseMinor(row.price);
        if(!p)throw new Error("Ürünü fiziki envanterden seçin.");
        if(!Number.isSafeInteger(units)||units<1||units>maxUnits||p.ledger==="pending"||units>p.quantity)
          throw new Error(p.name+" için girilen miktarı ve mevcut fiziki stoğu kontrol edin.");
        if(price===null)throw new Error(p.name+" için birim satış fiyatını girin.");
        const vatBp=row.vat.trim()?parseMinor(row.vat):null;
        if((row.vat.trim()&&vatBp===null)||(vatBp!==null&&vatBp>10_000))
          throw new Error(p.name+" için KDV oranını kontrol edin.");
        // #112: satış maliyeti sunucuda fiziki stok ortalamasından ayrılır; formda maliyet alanı yoktur.
        return {productId:p.id,units,price,vatBp};
      });
      if(new Set(lines.map(line=>line.productId)).size!==lines.length)
        throw new Error("Aynı ürünü tek satırda girin.");
      lock.current=true;setSaving(true);
      requestId.current??=crypto.randomUUID();
      const saved=await sell({action:"sell",id:requestId.current,source:directStock,date,currency,lines});
      if(!saved)throw new Error("Satış kaydını doğrulamak için aynı formu tekrar gönderin.");
      requestId.current=null;
      setDrafts([blank(nextKey.current++)]);setReceipt(saved);setDate(today);
    }catch(e){setError(e instanceof Error?e.message:"Satış kaydedilemedi.");}
    finally{lock.current=false;setSaving(false);}
  }
  return <section className="panel direct-panel" aria-labelledby="direct-form-title">
    <div className="section-inline"><span className="section-icon"><Banknote size={19}/></span><h2 id="direct-form-title">Yeni satış</h2></div>
    {receipt&&<><div className="notice success direct-success" role="status"><CircleCheck size={18}/>
      <span>{receipt.order.number} kaydedildi. Fiziki stoktan düşüldü.</span><button type="button" className="text-btn" onClick={()=>viewReceipt(receipt.order)}>Siparişi aç</button>
    </div>
      <SaleSyncStatus key={receipt.order.id} order={receipt.order} since={receipt.syncFrom} canRetry={canRetrySync}/></>}
    <form onSubmit={submit}>
      <fieldset className="direct-fields" disabled={saving}>
        <div className="direct-top-fields">
          <div className="field direct-source">Stok kaynağı<span className="direct-source-value"><Boxes size={16} aria-hidden="true"/>{stockSourceName(directStock)}</span></div>
          <label className="field">Satış tarihi<input type="date" value={date} max={today} required onChange={e=>setDate(e.target.value)}/></label>
        </div>
        <p className="direct-help">Satış fiziki stoğu bir kez düşürür. Bu ürüne bağlı mağaza ilanları kalan miktara eşitlenir.</p>
        {available.length===0&&drafts.every(row=>!row.productId)?<div className="direct-empty">
          <Boxes size={23} aria-hidden="true"/><strong>Satılabilir ürün yok</strong>
          <p>Fiziki envantere ürün veya stok ekleyin.</p>
        </div>:<>
          <div className="direct-line-list">
            {drafts.map((row,index)=>{
              const product=byId.get(row.productId);
              const unit=product?stockUnit(product):"adet";
              const taken=new Set(drafts.filter(other=>other.key!==row.key).map(other=>other.productId));
              const choices=available.filter(p=>!taken.has(p.id));
              return <div key={row.key} className="direct-line" role="group" aria-label={"Satış satırı "+(index+1)}>
                <div className="direct-line-top">
                  <SaleProductField product={product} choices={choices} onPick={id=>pickProduct(row,id)} onClear={()=>update(row.key,{productId:""})}
                    blocked={query=>blockedReason(query,taken)}/>
                  {drafts.length>1&&<button className="icon-btn" type="button" aria-label={(index+1)+". satırı kaldır"}
                    onClick={()=>setDrafts(rows=>rows.filter(item=>item.key!==row.key))}><Trash2 size={17}/></button>}
                </div>
                <div className="direct-line-fields">
                  <label className="field">{unit==="adet"?"Adet":"Miktar ("+unit+")"}<input type="number" min={1} max={maxUnits} step={1} value={row.units} required
                    onChange={e=>update(row.key,{units:e.target.value})}/></label>
                  <label className="field">Birim satış {currency}<input inputMode="decimal" value={row.price}
                    required onChange={e=>update(row.key,{price:e.target.value})}/></label>
                  <label className="field">KDV oranı %<input inputMode="decimal" value={row.vat} placeholder="İsteğe bağlı"
                    onChange={e=>update(row.key,{vat:e.target.value})}/></label>
                </div>
                {product&&<p className="direct-help">{"Fiziki stok "+countText(product.quantity)+" "+unit}
                  {packContentText(product)?" · paket içeriği "+packContentText(product):""}
                  {" · Satılan malın maliyeti kayıtta fiziki stok ortalamasından ayrılır."}</p>}
              </div>;
            })}
          </div>
          {drafts.length<maxDirectLines&&available.length>drafts.length&&<button className="btn subtle direct-line-add" type="button"
            onClick={()=>setDrafts(rows=>[...rows,blank(nextKey.current++)])}><Plus size={16}/> Ürün satırı ekle</button>}
          <p className="direct-help direct-tax-help">Birim satışa müşterinin ödediği fiyatı, maliyete KDV hariç tutarı girin. Net kâr için KDV oranını ve maliyeti doldurun. KDV yoksa 0 yazın.</p>
          <div className="direct-total"><div><span>Satış toplamı</span><strong>{money(total,currency)}</strong></div>
            <button className="btn primary" type="submit">{saving?"Kaydediliyor…":"Kaydet ve stoktan düş"}</button></div>
        </>}
      </fieldset>
      {error&&<p className="inline-error" role="alert">{error}</p>}
    </form>
  </section>;
}

function StockDialog({product,counting,close,save}:{product?:DirectProduct;counting:boolean;close:()=>void;save:Save}) {
  const [error,setError]=useState(""),[saving,setSaving]=useState(false);
  const requestId=useRef<string>(null),lock=useRef(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(lock.current)return;
    const form=new FormData(event.currentTarget);
    const get=(field:string)=>String(form.get(field)??"").trim();
    // #125 (inceleme 7745266691): yeni kartta başlangıç miktarı isteğe bağlı; boş alan 0 sayılır. Sayımda miktar zorunlu
    // (tarayıcı `required` ile ve burada da: boş sayım 0 adet olarak yazılmaz).
    if(counting&&!get("quantity")){setError("Sayılan fiziki miktarı girin.");return;}
    const units=get("quantity")?Number(get("quantity")):0;
    setError("");
    if(!Number.isSafeInteger(units)||units<0||units>maxDirectStock){
      setError("Geçerli bir stok adedi girin.");return;
    }
    lock.current=true;setSaving(true);
    try{
      if(product&&counting)await save({action:"count-stock",id:product.id,revision:product.stock?.revision??product.revision,
        balance:product.quantity-product.shortage,quantity:units});
      else{
        const price=parseMinor(get("price")),totalCost=get("cost")?parseKurus(get("cost")):null;
        if(!get("name")||!get("sku")||price===null)throw new Error("Ürün adını, kodunu ve geçerli satış fiyatını girin.");
        // #112: ilk stoklu kartta toplam alış maliyeti zorunlu; açıkça 0,00 girilebilir. Adetsiz kart maliyetsiz açılır.
        if(get("cost")&&totalCost===null)throw new Error("Toplam alış maliyetini 6.000,00 biçiminde girin.");
        if(units>0&&totalCost===null)throw new Error("Başlangıç adedi için toplam alış maliyetini (KDV hariç, TL) girin; ücretsiz girişte 0,00 yazın.");
        requestId.current??=crypto.randomUUID();
        await save({action:"add-product",id:requestId.current,name:get("name"),sku:get("sku"),
          barcode:get("barcode"),quantity:units,price,totalCost:units>0?totalCost:null});
      }
      close();
    }catch(e){setError(e instanceof Error?e.message:"Stok kaydedilemedi.");}
    finally{lock.current=false;setSaving(false);}
  }
  // #125: yeni kart "Yeni ürün kartı aç → Basit ürün" yolundan açılır; sayımda miktar kartın satış birimindedir (PAK).
  const unit=product?stockUnit(product):"adet";
  const dialogTitle=product?"Fiziki sayımı kaydet":"Yeni ürün kartı: basit ürün";
  return <Dialog title={dialogTitle} onClose={close} freeze={saving}>
    <form onSubmit={submit}>
      <fieldset className="direct-fields" disabled={saving}>
        {product?<p className="dialog-help">{product.name} · Mevcut stok {countText(product.quantity)} {unit}{packContentText(product)?" · paket içeriği "+packContentText(product):""}</p>:<>
          <label className="field">Ürün adı<input name="name" required maxLength={180}/></label>
          <label className="field">Ürün kodu (SKU)<input name="sku" required maxLength={150}/></label>
          <label className="field">Barkod<input name="barcode" inputMode="numeric" maxLength={100}/></label>
          <label className="field">Birim satış fiyatı (TRY)<input name="price" inputMode="decimal" required/></label>
        </>}
        <label className="field">{counting?(unit==="adet"?"Sayılan fiziki adet":"Sayılan fiziki miktar ("+unit+")"):"Başlangıçtaki fiziki adet (isteğe bağlı)"}
          <input name="quantity" type="number" min={0} max={maxDirectStock} step={1} defaultValue={counting?product?.quantity:0} required={counting}/></label>
        {!product&&<label className="field">Bu adedin toplam alış maliyeti (KDV hariç, TL)<input name="cost" inputMode="decimal" placeholder="Adet varsa zorunlu"/></label>}
        {counting&&<p className="dialog-help">Azalan adet işlem anındaki ortalama maliyetle stok farkına çıkar. Artan adedin kaynağı ve değeri bilinmediği için
          stok değeri “Maliyet bekliyor” olur; değer mutabakatıyla tamamlayın.</p>}
        <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
          <button className="btn primary" type="submit">{saving?"Kaydediliyor…":"Kaydet"}</button></div>
      </fieldset>
      {error&&<p className="inline-error" role="alert">{error}</p>}
    </form>
  </Dialog>;
}

export function PhysicalInventory({products,connections,save,saveSupply,importStock,refresh}:{products:DirectProduct[];connections:Connected[];save:Save;
  /** Tedarik bilgisi (#86): tedarik fiyatı ve süresi tek pencereden. */
  saveSupply:SaveSupply;
  /** Excel'den stok yükleme (#100): onaylanan planın bir parçasını yazar. */
  importStock:ImportStock;
  /** #123: fiziki envanteri yeniden okur (kart yazmaz); seçilen kart listede yoksa Stok ekle'den çağrılır. */
  refresh?:()=>Promise<boolean>}) {
  const [importing,setImporting]=useState(false);
  const links=useStockLinks();
  const [editing,setEditing]=useState<{product?:DirectProduct;counting:boolean}|null>(null);
  const [stockDialog,setStockDialog]=useState<{product:DirectProduct;kind:"receipt"|"revalue"|"movements"|"resolve"}|null>(null);
  const [replacing,setReplacing]=useState<DirectProduct|null>(null);
  // #119: Stok ekle → ortak ürün seçici; seçilen kart ve birim/paket içeriğiyle stok girişi.
  const purchaseClient=usePanelClient().purchases;
  const [choosing,setChoosing]=useState(false),[creating,setCreating]=useState(false);
  const [receiptPack,setReceiptPack]=useState<{unit:string;content:number;path:string}|null>(null);
  const [query,setQuery]=useState(""),[page,setPage]=useState(1);
  // #145: arşivdeki kartlar ayrı görünümde; silme ve arşivleme "Diğer" menüsünden.
  const [archiveView,setArchiveView]=useState(false),[removal,setRemoval]=useState<{id:string;mode:RemovalMode}|null>(null),[notice,setNotice]=useState("");
  const active=activeProducts(products),archivedCount=products.length-active.length;
  const showArchive=archiveView&&archivedCount>0;
  const listed=showArchive?products.filter(p=>p.archivedAt!=null):active;
  const removing=removal?products.find(p=>p.id===removal.id):undefined;
  const matches=listed.filter(product=>match(product,query));
  const size=6, current=Math.min(page,Math.max(1,Math.ceil(matches.length/size)));
  const listings=new Map<string,number>();
  for(const {products:catalog} of connections)for(const item of catalog) {
    if(item.physicalLinked)listings.set(item.sku,(listings.get(item.sku)??0)+1);
  }
  return <section className="panel direct-panel direct-stock" aria-labelledby="direct-stock-title">
    <div className="direct-stock-heading">
      <div className="section-inline"><span className="section-icon"><Boxes size={19}/></span><h2 id="direct-stock-title">Fiziki envanter</h2></div>
      <div className="direct-stock-buttons">
        <button className="btn subtle" type="button" onClick={()=>setImporting(true)}><FileSpreadsheet size={16} aria-hidden="true"/> Excel’den stok yükle</button>
        {/* #125: iki ayrı işlem — yeni ürün kaydı (kart) ve var olan karta stok hareketi. */}
        <button className="btn subtle" type="button" onClick={()=>setCreating(true)}><Plus size={16} aria-hidden="true"/> Yeni ürün kartı aç</button>
        {purchaseClient&&<button className="btn primary" type="button" onClick={()=>setChoosing(true)}><PackagePlus size={16} aria-hidden="true"/> Mevcut ürüne stok gir</button>}
      </div>
    </div>
    <p className="direct-help">Mağaza SKU’sunu fiziki envanterde kullanın. Doğrudan satışlar ve mağaza siparişleri bu adedi düşürür.</p>
    {notice&&<div className="notice success" role="status"><CircleCheck size={17} aria-hidden="true"/>{notice}</div>}
    {archivedCount>0&&<div className="segmented direct-archive-view" role="group" aria-label="Kart görünümü">
      <button type="button" data-on={!showArchive} aria-pressed={!showArchive} onClick={()=>{setArchiveView(false);setPage(1);}}>Aktif ({countText(active.length)})</button>
      <button type="button" data-on={showArchive} aria-pressed={showArchive} onClick={()=>{setArchiveView(true);setPage(1);}}>Arşiv ({countText(archivedCount)})</button>
    </div>}
    {listed.length>=5&&<SearchBox q={query} setQ={value=>{setQuery(value);setPage(1);}} placeholder="Fiziki envanterde ara"/>}
    {matches.length?<ul className="direct-stock-list">{matches.slice((current-1)*size,current*size).map(product=><li key={product.id}>
      <div><strong>{product.name}</strong>{product.archivedAt!=null&&<span className="status-tag">Arşivde</span>}<small>{product.sku} · {amountText(product.price,product.currency,true)}</small>
        <small>{countText(listings.get(product.sku)??0)} bağlı ilan</small>
        {product.shortage>0&&<small className="negative-amount">{countText(product.shortage)} {stockUnit(product)} stok açığı</small>}
        {product.countedAt===null&&<small>Mağaza düşümü için fiziki sayımı kaydedin.</small>}
        <StockFigures product={product}/>
        {product.leadDays!=null&&<small>Tedarik süresi {countText(product.leadDays)} gün</small>}
        {product.replacementCost!=null&&<small>Güncel tedarik fiyatı {money(product.replacementCost,"TRY")}
          {product.unitCost?" ("+(product.replacementCost>product.unitCost?"+":"")+percent(100*(product.replacementCost-product.unitCost)/product.unitCost)+")":""}
          {product.replacementAt?" · "+dateTime(product.replacementAt,{day:"numeric",month:"short",year:"numeric"}):""}</small>}
      </div>
      <div className="direct-stock-actions"><b>{product.ledger==="pending"?"Doğrulanmayı bekliyor":countText(product.quantity)+" "+stockUnit(product)}</b>
        {packContentText(product)&&<small>{packContentText(product)}</small>}
        {product.archivedAt==null&&<button className="text-btn" type="button" aria-label={product.name+" için stok ekle"}
          onClick={()=>setStockDialog({product,kind:"receipt"})}>Stok ekle</button>}
        {/* #86: seyrek işler "Diğer" menüsünde; menü bir düğmeye basınca kapanır. */}
        <details className="direct-more" onClick={e=>{if((e.target as HTMLElement).closest("button"))(e.currentTarget as HTMLDetailsElement).open=false;}}>
          <summary aria-label={product.name+" için diğer işlemler"}>Diğer <ChevronDown size={14} aria-hidden="true"/></summary>
          <div className="direct-more-menu">
            <button className="text-btn" type="button" aria-label={product.name+" için fiziki sayımı kaydet"}
              onClick={()=>setEditing({product,counting:true})}>Sayım gir</button>
            <button className="text-btn" type="button" aria-label={product.name+" için stok hareketlerini göster"}
              onClick={()=>setStockDialog({product,kind:"movements"})}>Stok hareketleri</button>
            {links?.openPurchases&&<button className="text-btn" type="button" aria-label={product.name+" için alış geçmişini göster"}
              onClick={()=>links.openPurchases!(product.id)}>Alış geçmişi</button>}
            {product.quantity>0&&product.stock?.costState!=="review"&&<button className="text-btn" type="button" aria-label={product.name+" için değer mutabakatı"}
              onClick={()=>setStockDialog({product,kind:"revalue"})}>Değer mutabakatı</button>}
            <button className="text-btn" type="button" aria-label={product.name+" için kronolojik maliyet düzeltmesi"}
              onClick={()=>setStockDialog({product,kind:"resolve"})}>Kronolojik düzeltme</button>
            <button className="text-btn" type="button" aria-label={product.name+" için tedarik bilgisini düzenle"}
              onClick={()=>setReplacing(product)}>Tedarik bilgisi</button>
            <button className="text-btn" type="button" aria-label={product.name+(product.archivedAt!=null?" kartını arşivden çıkar":" kartını arşivle")}
              onClick={()=>{setNotice("");setRemoval({id:product.id,mode:product.archivedAt!=null?"restore":"archive"});}}>{product.archivedAt!=null?"Arşivden çıkar":"Arşivle"}</button>
            <button className="text-btn direct-delete" type="button" aria-label={product.name+" kartını sil"}
              onClick={()=>{setNotice("");setRemoval({id:product.id,mode:"delete"});}}>Sil</button>
          </div>
        </details>
      </div>
    </li>)}</ul>:<p className="direct-help">{query?"Aramanıza uygun ürün yok.":"Ürünlerinizi ve saydığınız başlangıç adetlerini ekleyin."}</p>}
    <Pagination page={current} setPage={setPage} total={matches.length} size={size}/>
    {creating&&<NewCardChoice close={()=>setCreating(false)} simple={()=>{setCreating(false);setEditing({counting:false});}}/>}
    {editing&&<StockDialog product={editing.product} counting={editing.counting} close={()=>setEditing(null)} save={save}/>}
    {stockDialog?.kind==="receipt"&&<StockReceiptDialog product={stockDialog.product} close={()=>{setStockDialog(null);setReceiptPack(null);}} save={save} pack={receiptPack ?? undefined}/>}
    {choosing&&purchaseClient&&<ChooseStockProduct purchases={purchaseClient} products={active} refresh={refresh} close={()=>setChoosing(false)}
      onChoose={(product,pack)=>{setChoosing(false);setReceiptPack(pack);setStockDialog({product,kind:"receipt"});}}/>}
    {stockDialog?.kind==="revalue"&&<RevalueDialog product={stockDialog.product} close={()=>setStockDialog(null)} save={save}/>}
    {stockDialog?.kind==="movements"&&<MovementsDialog product={stockDialog.product} close={()=>setStockDialog(null)}/>}
    {stockDialog?.kind==="resolve"&&<ResolveDialog product={stockDialog.product} close={()=>setStockDialog(null)} save={save}/>}
    {removing&&<CardRemovalDialog product={removing} mode={removal!.mode} listings={listings.get(removing.sku)??0} close={()=>setRemoval(null)} save={save} done={setNotice}/>}
    {replacing&&<SupplyDialog item={replacing} close={()=>setReplacing(null)} save={saveSupply}/>}
    {importing&&<StockImportDialog cards={products} close={()=>setImporting(false)} importStock={importStock}/>}
  </section>;
}

export default function DirectSales({panel,now,signedIn,signInUrl,sell,viewReceipt,openInventory,canRetrySync}:{
  panel:DirectPanel;now:number;signedIn:boolean;signInUrl:string;
  sell:Sell;viewReceipt:(order:Order)=>void;
  /** #141: satış sonrası eşitlemeyi yeniden deneme mevcut eşitleme yetkisiyle (Ürünler ve stok yazma); yetki genişletilmez. */
  canRetrySync:boolean;
  /** #86: fiziki envanter Ürünler ve stok › Envanter'de yönetilir. */
  openInventory:()=>void;
}) {
  if(!signedIn)return <div className="notice warning direct-sign-in">
    <Store size={18} aria-hidden="true"/>
    <span>Ürün ve elden satış kaydetmek için panelin bağlı olduğu ChatGPT hesabınla giriş yap.</span>
    <a className="btn primary" href={signInUrl} target="_top">ChatGPT ile giriş yap</a>
  </div>;
  return <div className="direct-grid">
    <SaleForm panel={panel} today={istanbulDate(now)} sell={sell} viewReceipt={viewReceipt} canRetrySync={canRetrySync}/>
    <p className="direct-help direct-inventory-link"><Boxes size={16} aria-hidden="true"/>
      <button className="text-btn" type="button" onClick={openInventory}>{"Fiziki envanteri Ürünler ve stok'ta yönetin"}</button></p>
  </div>;
}

/** #119: Fiziki envanter → Stok ekle. Ürün ara (tam SKU/barkod önce) veya kategoriden seç; seçilen kartla stok girişi. */
function ChooseStockProduct({purchases,products,refresh,close,onChoose}:{purchases:PurchaseClient;products:DirectProduct[];refresh?:()=>Promise<boolean>;close:()=>void;
  onChoose:(product:DirectProduct,pack:{unit:string;content:number;path:string}|null)=>void}) {
  const [picked,setPicked]=useState<Picked|null>(null);
  const card=picked?products.find(p=>p.id===picked.id):undefined;
  // #123: seçilen kart listede yoksa (ör. Ürün Yapısı'nda yeni açıldı, envanter okuması başarısız oldu) yalnız liste yeniden okunur.
  const [reading,setReading]=useState<"idle"|"loading"|"error">("idle");
  const reread=async()=>{if(!refresh)return;setReading("loading");setReading(await refresh().catch(()=>false)?"idle":"error");};
  return <Dialog title="Mevcut ürüne stok gir" onClose={close} className="picker-dialog">
    <p className="dialog-help">Kayıtlı kartlar arasında SKU, barkod veya ürün adıyla arayın ya da kategoriden bulun. Burada yeni kart açılmaz.</p>
    <ProductPicker purchases={purchases} label="Stok eklenecek ürünü ara" onPick={setPicked}
      stepsNote="Kategori adımları yalnız kayıtlı kartları süzer; yeni kart için “Yeni ürün kartı aç”ı kullanın."/>
    {picked&&<div className="picked" role="status"><strong>{picked.name}</strong>
      <span>{picked.sku}{picked.pack?" · "+picked.pack.packLabel:""}{picked.path?" · "+picked.path:""}</span>
      {card?<span>Güncel stok {countText(card.quantity)} {picked.pack?(picked.pack.unit!=="ADT"?picked.pack.unit:"adet"):stockUnit(card)}</span>
        :<><span>Kart fiziki envanter listesinde henüz yok; stok girişi kart doğrulanınca açılır.</span>
          {refresh&&<button className="text-btn" type="button" disabled={reading==="loading"} onClick={()=>void reread()}>
            {reading==="loading"?"Envanter okunuyor…":"Envanteri yeniden oku"}</button>}
          {reading==="error"&&<span className="inline-error" role="alert">Envanter okunamadı; yeniden deneyin.</span>}</>}</div>}
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
      <button className="btn primary" type="button" disabled={!card} onClick={()=>card&&onChoose(card,picked!.pack?{unit:picked!.pack.unit,content:picked!.pack.content,path:picked!.path}:null)}>Devam</button></div>
  </Dialog>;
}

/**
 * #125: Yeni ürün kartı aç. Basit ürün mevcut hızlı kart formunu açar; kategorili/paketli ürün Ürün Yapısı Bakımı'na gider
 * (kart orada SKU kaydıyla açılır ve #123 ile aynı oturumda envantere gelir). Vazgeç kayıt oluşturmaz.
 */
function NewCardChoice({close,simple}:{close:()=>void;simple:()=>void}) {
  return <Dialog title="Yeni ürün kartı aç" onClose={close} className="new-card-dialog">
    <p className="dialog-help">Yeni bir ürün kaydı açar. Var olan karta stok girmek için “Mevcut ürüne stok gir”i kullanın.</p>
    <div className="new-card-options">
      <button className="new-card-option" type="button" onClick={simple}>
        <Plus size={18} aria-hidden="true"/><span><strong>Basit ürün</strong>
          <small>Ad, SKU, barkod ve satış fiyatıyla hızlı kart. Başlangıç miktarı isteğe bağlı; miktar girilirse toplam alış maliyeti istenir.</small></span></button>
      <a className="new-card-option" href={productTabHash("urun-yapisi")} onClick={close}>
        <FolderTree size={18} aria-hidden="true"/><span><strong>Kategorili / paketli ürün</strong>
          <small>Ürün Yapısı Bakımı: kategori, model, varyant, satış birimi ve paket içeriğiyle SKU. Kart kaydedilince envanterde görünür.</small></span></a>
    </div>
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button></div>
  </Dialog>;
}
