"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Boxes, ChevronRight, Clock3, Download, GitCompareArrows, Layers, PackageX, RefreshCw, Search } from "lucide-react";
import {
  inventoryCsvRows, inventoryPivot, inventoryRows, inventoryStores, stockFilterLabels, stockState, stockStateLabels,
  type InventoryRow, type InventoryStore, type StockFilter,
} from "@/lib/commerce/inventory";
import { amountText, countText, dateTime, salesNames, recordKey, storeKey, type Connected, type Product } from "@/lib/commerce/model";
import { ChannelMark, ChannelName, Dialog, saveCsv } from "./panel-ui";
import { Pagination, SearchBox } from "./records";

const pageSize = 12;
const stockFilters = [
  {value:"all",icon:Boxes},
  {value:"low",icon:AlertTriangle},
  {value:"out",icon:PackageX},
  {value:"diff",icon:GitCompareArrows},
] as const;

function InventoryScope({stores, selected, onSelect}:{
  stores: InventoryStore[]; selected: string; onSelect: (key: string) => void;
}) {
  return <div className="inventory-scope" role="group" aria-label="Envanter görünümü">
    <button className="inventory-scope-button inventory-scope-all" type="button" aria-pressed={selected==="all"} onClick={()=>onSelect("all")}>
      <span className="inventory-scope-icon"><Layers size={21} aria-hidden="true"/></span>
      <span><b>Tüm envanter</b><small>{countText(stores.filter(store=>store.channel!=="manual").length)} mağaza</small></span>
    </button>
    <div className="inventory-stores">
      {stores.map(store => <button className="inventory-scope-button" type="button" key={store.key}
        title={store.account ? salesNames[store.channel]+" · "+store.account : undefined}
        aria-pressed={store.key===selected} onClick={()=>onSelect(store.key)}>
        <ChannelMark channel={store.channel}/>
        <span className="inventory-store-label"><b>{store.channel==="manual"?"Fiziki envanter":salesNames[store.channel]}</b>
          {store.channel!=="manual"&&<small>{store.account ?? "Örnek mağaza"}</small>}</span>
      </button>)}
    </div>
  </div>;
}

function StockQuantity({product}:{product:Product}) {
  const state=stockState(product.quantity);
  return <div className={"inventory-quantity inventory-"+state}>
    <b>{product.quantity===null?"—":countText(product.quantity)}</b>
    <small>{product.physicalLinked===false?"Fiziki SKU eşleşmedi":state==="available"?"adet":stockStateLabels[state]}</small>
    {product.reportedQuantity!=null&&product.reportedQuantity!==product.quantity&&
      <small>Mağaza bildirimi {countText(product.reportedQuantity)} adet</small>}
  </div>;
}

function ListingStore({product, showVariant=false}:{product:Product; showVariant?:boolean}) {
  return <div className="inventory-listing-store">
    {product.channel==="manual"?<span className="channel-name"><ChannelMark channel="manual" small/>Fiziki envanter</span>:
      <ChannelName channel={product.channel}/>}
    {product.channel!=="manual"&&product.account&&<small className="store-identity">{product.account}</small>}
    {showVariant&&<small>{product.name}{product.barcode?" · "+product.barcode:""}</small>}
  </div>;
}

function InventoryTable({rows, combined, onDetail}:{
  rows:InventoryRow[]; combined:boolean; onDetail:(key:string)=>void;
}) {
  return <table className={"inventory-table"+(combined?" inventory-combined":"")} role="table" aria-label="Envanter kayıtları">
    <thead role="rowgroup"><tr role="row">
      <th scope="col" role="columnheader">Ürün / SKU</th>
      {combined&&<th scope="col" role="columnheader">Mağaza</th>}
      <th scope="col" role="columnheader">Stok</th>
      <th scope="col" role="columnheader">Satış fiyatı</th>
    </tr></thead>
    {rows.map(row => <tbody role="rowgroup" key={row.key}>
      {row.entries.map((product,index) => <tr role="row" key={recordKey(product)}>
        {index===0&&<th className="inventory-product" scope="rowgroup" role="rowheader" rowSpan={row.entries.length}>
          <button type="button" className="product-link" onClick={()=>onDetail(row.key)}>
            {row.name}<ChevronRight size={15} aria-hidden="true"/>
          </button>
          <div className="inventory-product-meta">
            <span className="mono">{row.sku||"SKU eksik"}</span>
            {!combined&&(row.ambiguous||!row.sku)&&product.barcode&&
              <span className="mono">Barkod {product.barcode}</span>}
            {row.diff&&<span className="status-tag s-shipped">Stok farkı</span>}
            {row.ambiguous&&<span className="status-tag s-returned">SKU tekrarı</span>}
          </div>
        </th>}
        {combined&&<td className="inventory-shop" role="cell"><ListingStore product={product} showVariant={row.ambiguous}/></td>}
        <td className="inventory-stock" role="cell"><StockQuantity product={product}/></td>
        <td className="inventory-price" role="cell">
          <b>{amountText(product.price,product.currency,true)}</b>
          <small>{product.price===null?"Fiyat belirtilmedi":product.currency}</small>
        </td>
      </tr>)}
    </tbody>)}
  </table>;
}

function InventoryDetail({row,stores,onClose,onAnalyze}:{
  row:InventoryRow;stores:InventoryStore[];onClose:()=>void;onAnalyze:(product:Product)=>void;
}) {
  return <Dialog title={row.name} onClose={onClose} className="inventory-dialog">
    <p className="inventory-dialog-code"><span>SKU</span><b className="mono">{row.sku||"Belirtilmedi"}</b></p>
    <ul className="inventory-detail-list">
      {row.entries.map(product => {
        const connection=stores.find(store=>store.key===storeKey(product.channel,product.account))?.connection;
        return <li key={recordKey(product)}>
          <div className="inventory-detail-heading">
            <ListingStore product={product} showVariant={row.ambiguous}/>
            {connection&&<span className="inventory-synced">{dateTime(connection.syncedAt,{dateStyle:"short",timeStyle:"short"})}</span>}
          </div>
          <dl className="inventory-detail-values">
            <div><dt>Stok</dt><dd><StockQuantity product={product}/></dd></div>
            <div><dt>Satış fiyatı</dt><dd>{amountText(product.price,product.currency,true)} {product.price!==null&&<small>{product.currency}</small>}</dd></div>
            {product.barcode&&<div><dt>Barkod</dt><dd className="mono">{product.barcode}</dd></div>}
            {product.category&&<div><dt>Kategori</dt><dd>{product.category.name}</dd></div>}
          </dl>
          <button type="button" className="text-btn" onClick={()=>onAnalyze(product)}>Kârlılığı hesapla</button>
        </li>;
      })}
    </ul>
  </Dialog>;
}

export function Inventory({connections, example, direct, demo, filter, setFilter, busy, onSync, onAnalyze}:{
  connections:Connected[];example:Product[];direct:Product[];demo:boolean;filter:StockFilter;setFilter:(filter:StockFilter)=>void;
  busy:string|null;onSync:(connection:Connected)=>void;onAnalyze:(product:Product)=>void;
}) {
  const [scope,setScope]=useState("all");
  const [query,setQuery]=useState("");
  const [page,setPage]=useState(1);
  const [detailKey,setDetailKey]=useState<string|null>(null);
  const stores=useMemo(()=>inventoryStores(connections,example,direct),[connections,example,direct]);
  const selected=stores.find(store=>store.key===scope);
  const source=useMemo(()=>inventoryRows(stores,selected),[stores,selected]);
  const {rows,counts}=useMemo(()=>inventoryPivot(source,query,filter),[source,query,filter]);
  const current=Math.min(page,Math.max(1,Math.ceil(rows.length/pageSize)));
  const detail=detailKey ? source.find(row=>row.key===detailKey) : undefined;
  const connection=selected?.connection;
  const working=!!selected&&busy===selected.key;
  const title=selected ? selected.channel==="manual"?"Fiziki ürünler":salesNames[selected.channel]+" envanteri" : "Birleşik envanter";
  const activeFilters=!!query.trim()||filter!=="all";
  const download=()=>saveCsv((demo?"ornek-":"")+(selected?"magaza-envanteri":"tum-envanter"),inventoryCsvRows(rows));

  function selectScope(key:string) {
    setScope(key);
    setQuery("");
    setFilter("all");
    setPage(1);
    setDetailKey(null);
  }
  function pickFilter(value:StockFilter) {
    setFilter(value);
    setPage(1);
  }

  return <div className="inventory">
    <InventoryScope stores={stores} selected={selected?.key??"all"} onSelect={selectScope}/>
    <section className="panel inventory-panel" aria-labelledby="inventory-title">
      <div className="inventory-header">
        <div className="inventory-heading">
          <h2 id="inventory-title" className={selected?"channel-heading":undefined}>{selected&&<ChannelMark channel={selected.channel} small/>}{title}</h2>
          {selected?.channel!=="manual"&&selected?.account&&<span className="inventory-account">{selected.account}</span>}
          {connection&&<p className="inventory-synced">
            <Clock3 size={14} aria-hidden="true"/> Son aktarım {dateTime(connection.syncedAt,{dateStyle:"short",timeStyle:"short"})}
          </p>}
        </div>
        <div className="inventory-actions">
          {connection&&<button type="button" className="btn subtle" disabled={!!busy} onClick={()=>onSync(connection)}>
            <RefreshCw size={15} className={working?"spin":""} aria-hidden="true"/>{working?"Yenileniyor…":"Yenile"}
          </button>}
          <button type="button" className="btn subtle" onClick={download} disabled={!rows.length}>
            <Download size={16} aria-hidden="true"/> CSV indir
          </button>
        </div>
      </div>
      <div className="inventory-controls">
        <div className="inventory-filter-options" role="group" aria-label="Stok durumuna göre filtrele">
          {stockFilters.filter(option=>option.value!=="diff"||!selected).map(({value,icon:Icon})=>
            <button type="button" key={value} className={"inventory-filter inventory-filter-"+value}
              aria-pressed={filter===value} onClick={()=>pickFilter(value)}>
              <Icon size={16} aria-hidden="true"/><span>{stockFilterLabels[value]}</span><b>{countText(counts[value])}</b>
            </button>
          )}
        </div>
        <div className="inventory-search">
          <SearchBox q={query} setQ={value=>{setQuery(value);setPage(1);}} placeholder="Ürün adı, SKU veya barkod ara"/>
          {(counts.unknown>0||filter==="unknown")&&<button className="inventory-filter inventory-filter-unknown" type="button"
            aria-pressed={filter==="unknown"} onClick={()=>pickFilter("unknown")}>
            <span>{stockFilterLabels.unknown}</span><b>{countText(counts.unknown)}</b>
          </button>}
          {activeFilters&&<button className="text-btn inventory-clear" type="button" onClick={()=>{setQuery("");pickFilter("all");}}>Temizle</button>}
        </div>
      </div>
      <span className="sr-only" role="status">{countText(rows.length)} envanter kaydı</span>
      {rows.length
        ? <InventoryTable rows={rows.slice((current-1)*pageSize,current*pageSize)} combined={!selected} onDetail={setDetailKey}/>
        : <div className="empty inventory-empty"><Search size={25} aria-hidden="true"/>
          <h3>{activeFilters?"Eşleşen ürün bulunamadı":"Envanterde ürün yok"}</h3>
          <p>{activeFilters?"Aramayı veya stok filtresini değiştirin.":"Mağazanın son aktarımında ürün kaydı bulunmuyor."}</p>
        </div>}
      <Pagination page={current} setPage={setPage} total={rows.length} size={pageSize}/>
      {!selected&&rows.length>0&&<p className="inventory-note">
        {demo?"Aynı SKU’lar birlikte gösterilir. Stok ve fiyatlar mağaza bazındadır.":"Aynı SKU’ya bağlı her ilanın hedefi güncel fiziki adettir. Mağaza bildirimi son okunan adedi gösterir."}
      </p>}
    </section>
    {detail&&<InventoryDetail row={detail} stores={stores} onClose={()=>setDetailKey(null)} onAnalyze={onAnalyze}/>}
  </div>;
}
