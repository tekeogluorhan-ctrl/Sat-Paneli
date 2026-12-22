"use client";

import { useCallback, useMemo, useState } from "react";
import { AlertTriangle, Boxes, ChevronRight, Clock3, Download, GitCompareArrows, Layers, PackageX, RefreshCw, Search } from "lucide-react";
import {
  inventoryCsvRows, inventoryPivot, inventoryQuantity, inventoryRows, inventoryStores, inventoryTotals, inventoryUnitTotals, liquidation,
  minorText, parseDiscountRate, physicalStatusLabels, physicalTotals, physicalUnlinked, physicalValue, entryUnit, stockFilterLabels, stockState, stockStateLabels, unitTotalText,
  type InventoryRow, type InventoryStore, type PhysicalTotal, type StockFilter,
} from "@/lib/commerce/inventory";
import { storeInventoryRows } from "@/lib/commerce/today";
import { directStock, packContentText } from "@/lib/commerce/direct-sale";
import { amountText, countText, dateTime, salesNames, recordKey, stockPending, storeKey, type Connected, type Product } from "@/lib/commerce/model";
import { ChannelMark, ChannelName, Dialog, saveCsv } from "./panel-ui";
import { Pagination, SearchBox } from "./list-controls";
import { StockScenarioSection, StockScenarioSummary, type ScenarioDraft, type ScenarioDrafts, type ScenarioSource } from "./stock-scenario";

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

/** `unit`: kaydın satış birimi (#125, `entryUnit`); paketli karta bağlı kayıtta "PAK", aksi hâlde "adet". */

function StockQuantity({product,unit}:{product:Product;unit:string}) {
  const state=stockState(product.quantity), content=packContentText(product);
  return <div className={"inventory-quantity inventory-"+state}>
    {/* #127: kart veya bağlı ilanın fiziki adedi doğrulanmayı bekliyor; mağazanın kendi adedi ayrı yazılır. */}
    {stockPending(product)?<><b>—</b><small>Doğrulanmayı bekliyor</small>
      {product.reportedQuantity!=null&&<small>Mağaza bildirimi {countText(product.reportedQuantity)} {unit}</small>}</>:<>
    <b>{product.quantity===null?"—":countText(product.quantity)}{unit!=="adet"&&product.quantity!==null?" "+unit:""}</b>
    <small>{product.physicalLinked===false?"Fiziki SKU eşleşmedi":state==="available"?(unit==="adet"?"adet":stockStateLabels.available):stockStateLabels[state]}</small>
    {content&&<small>{content}</small>}
    {product.reportedQuantity!=null&&product.reportedQuantity!==product.quantity&&
      <small>Mağaza bildirimi {countText(product.reportedQuantity)} {unit}</small>}</>}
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

function StoreQuantities({products,unitOf}:{products:Product[];unitOf:(product:Product)=>string}) {
  if (!products.length) return <>
    <span aria-hidden="true">—</span><span className="sr-only">Kayıt yok</span>
  </>;
  return products.map(product => {
    const quantity = inventoryQuantity(product), unit = unitOf(product), pending = stockPending(product);
    return <div key={recordKey(product)} className={"inventory-quantity inventory-"+stockState(pending?null:quantity)}>
      <b>{pending||quantity===null?"—":countText(quantity)}{!pending&&unit!=="adet"&&quantity!==null?" "+unit:""}</b>
      {pending&&<small>Doğrulanmayı bekliyor</small>}
      {/* #127: bekleyen ilanda mağazanın kendi bildirdiği adet fiziki adetten ayrı yazılır. */}
      {pending&&product.channel!=="manual"&&product.reportedQuantity!=null&&<small>Mağaza bildirimi {countText(product.reportedQuantity)} {unit}</small>}
      {!pending&&quantity===null&&<small>Stok belirtilmedi</small>}
      {product.channel==="manual"&&packContentText(product)&&<small>{packContentText(product)}</small>}
      {products.length>1&&<small>{product.barcode||product.name}</small>}
    </div>;
  });
}

/** Fiziki değer: güncel fiziki adet × birim alış maliyeti (KDV hariç, TRY). Hesaplanamazsa tutar boş, durum yazılı. */
function PhysicalValueCell({entries}:{entries:Product[]}) {
  const v=physicalValue(entries);
  if(v.status!=="valued")return <div className="inventory-value inventory-value-missing">
    <b aria-hidden="true">—</b><small>{physicalStatusLabels[v.status]}</small>
    {v.status!=="no-physical"&&v.unitCost!==null&&<small>Birim {minorText(BigInt(v.unitCost))}</small>}
  </div>;
  return <div className="inventory-value">
    <b>{minorText(v.value)}</b>
    <small>{countText(v.quantity)} × {minorText(BigInt(v.unitCost))} · KDV hariç</small>
  </div>;
}

function PhysicalTotalCell({total}:{total:PhysicalTotal}) {
  return <div className="inventory-value">
    <b>{total.valued?minorText(total.value):"—"}</b>
    <small>{total.complete?"Tüm fiziki ürünler dahil":"Kısmi değer"}</small>
    {total.missingSkus>0&&<small className="inventory-value-gap">Maliyet eksik: {countText(total.missingSkus)} SKU · {countText(total.missingUnits)} adet</small>}
    {total.uncounted>0&&<small className="inventory-value-gap">Sayım bekliyor: {countText(total.uncounted)} SKU</small>}
  </div>;
}

/**
 * Stok elden çıkarma senaryosu (#42): dip toplamın (filtreye uyan bütün sayfalar) fiziki değeri üzerinden, girilen
 * "maliyetten zarar oranı" ile tahmini tahsilat ve zarar. Oran yalnızca bu bileşenin üst durumunda tutulur; kaydedilmez.
 * Tablonun dışında, kendi bölümünde durur: mobilde tablo yana kaydırılmadan okunur.
 */
function LiquidationScenario({total, filtered, rate, setRate}:{total:PhysicalTotal; filtered:boolean; rate:string; setRate:(value:string)=>void}) {
  const {bp, error} = parseDiscountRate(rate);
  const result = liquidation(total, bp);
  const help = "liquidation-help", errorId = "liquidation-error";
  const amount = (minor:bigint|null) => minor===null?"—":minorText(minor);
  return <section className="liquidation" aria-labelledby="liquidation-title">
    <h3 id="liquidation-title" className="liquidation-title">{filtered?"Filtre toplamı":"Dip toplam"} · Stok elden çıkarma senaryosu</h3>
    <dl className="liquidation-values">
      <div><dt>Fiziki stok değeri</dt><dd><b>{total.valued?minorText(total.value):"—"}</b>
        <small>{total.valued?(total.complete?"Tüm fiziki ürünler dahil":"Kısmi değer")+" · KDV hariç alış maliyeti":"Değerlenebilen fiziki kayıt yok"}</small></dd></div>
      <div className="liquidation-rate"><dt><label htmlFor="liquidation-rate">Maliyetten zarar oranı (%)</label></dt><dd>
        <input id="liquidation-rate" inputMode="decimal" autoComplete="off" placeholder="ör. 20 veya 12,50" value={rate}
          aria-invalid={error?true:undefined} aria-describedby={error?errorId+" "+help:help} onChange={e=>setRate(e.target.value)}/>
        {error&&<small id={errorId} className="liquidation-error" role="alert">{error}</small>}
      </dd></div>
      <div><dt>Tahmini tahsilat</dt><dd><b>{amount(result.proceeds)}</b></dd></div>
      <div><dt>Tahmini zarar</dt><dd><b className={result.loss!==null&&result.loss>BigInt(0)?"loss":undefined}>{amount(result.loss)}</b></dd></div>
    </dl>
    {result.proceeds!==null&&result.partial&&<p className="liquidation-partial" role="note"><b>Kısmi tahmin.</b> Yalnızca değerlenebilen kayıtlar dahil.
      {total.missingSkus>0&&<> Maliyet eksik: {countText(total.missingSkus)} SKU · {countText(total.missingUnits)} adet.</>}
      {total.uncounted>0&&<> Sayım bekliyor: {countText(total.uncounted)} SKU.</>}</p>}
    <p id={help} className="liquidation-help">Fiziki stokun tamamı bugün alış maliyetinin bu oran kadar altında satılırsa. 0 ile 100 arası, en fazla iki ondalık; virgül ve nokta eşdeğer. Tahsilat KDV, komisyon, kargo ve diğer satış giderleri hariç bir tahmindir; hiçbir kayıt değişmez.</p>
  </section>;
}

function InventoryTable({rows, columns, totals, unitTotals, unitOf, physical, valued, combined, filtered, onDetail}:{
  rows:InventoryRow[]; columns:InventoryStore[]; totals:ReturnType<typeof inventoryTotals>; unitTotals:ReturnType<typeof inventoryUnitTotals>;
  unitOf:(product:Product)=>string; physical:PhysicalTotal;
  valued:boolean; combined:boolean; filtered:boolean; onDetail:(key:string)=>void;
}) {
  const table = <table className={"inventory-table"+(combined?" inventory-matrix":"")} role="table" aria-label="Envanter kayıtları">
    <thead role="rowgroup"><tr role="row">
      <th scope="col" role="columnheader">Malzeme / SKU</th>
      {combined ? columns.map(store => <th key={store.key} scope="col" role="columnheader"
        className="inventory-column" data-physical={store.channel==="manual"||undefined}>
        {store.channel==="manual" ? <span className="channel-name"><ChannelMark channel="manual" small/>Fiziki stok</span> : <>
          <ChannelName channel={store.channel}/>
          {store.account&&<small>{store.account}</small>}
        </>}
      </th>) : <>
        <th scope="col" role="columnheader">Stok</th>
        <th scope="col" role="columnheader">Satış fiyatı</th>
      </>}
      {valued&&<th scope="col" role="columnheader" className="inventory-column" data-physical>Fiziki değer<small>Alış maliyeti · TRY</small></th>}
    </tr></thead>
    <tbody role="rowgroup">{rows.map(row => {
      const product = row.entries[0];
      return <tr key={row.key} role="row">
        <th className="inventory-product" scope="row" role="rowheader">
          <button type="button" className="product-link" onClick={()=>onDetail(row.key)}>
            {row.name}<ChevronRight size={15} aria-hidden="true"/>
          </button>
          <div className="inventory-product-meta">
            <span className="mono">{row.sku||"SKU eksik"}</span>
            {!combined&&(row.ambiguous||!row.sku)&&product.barcode&&
              <span className="mono">Barkod {product.barcode}</span>}
            {row.entries.some(p=>"archivedAt" in p&&p.archivedAt!=null)&&<span className="status-tag">Arşivde</span>}
            {row.diff&&<span className="status-tag s-shipped">Stok farkı</span>}
            {row.ambiguous&&<span className="status-tag s-returned">SKU tekrarı</span>}
          </div>
        </th>
        {combined ? columns.map(store => <td key={store.key} className="inventory-stock" role="cell"
          data-physical={store.channel==="manual"||undefined}>
          <StoreQuantities products={row.entries.filter(item=>storeKey(item.channel,item.account)===store.key)} unitOf={unitOf}/>
        </td>) : <>
          <td className="inventory-stock" role="cell"><StockQuantity product={product} unit={unitOf(product)}/></td>
          <td className="inventory-price" role="cell">
            <b>{amountText(product.price,product.currency,true)}</b>
            <small>{product.price===null?"Fiyat belirtilmedi":product.currency}</small>
          </td>
        </>}
        {valued&&<td className="inventory-stock" role="cell" data-physical><PhysicalValueCell entries={row.entries}/></td>}
      </tr>;
    })}</tbody>
    <tfoot role="rowgroup"><tr role="row">
      <th scope="row" role="rowheader">{filtered?"Filtre toplamı":"Dip toplam"}</th>
      {columns.map(store => {
        const total = totals.get(store.key);
        return <td key={store.key} className="inventory-stock" role="cell"
          data-physical={store.channel==="manual"||undefined}>
          <b>{total&&total.known===0?"—":unitTotalText(unitTotals.get(store.key))}</b>
          {!!total?.unknown&&<small>{countText(total.unknown)} ilanın stoku belirsiz</small>}
        </td>;
      })}
      {!combined&&<td role="cell"/>}
      {valued&&<td className="inventory-stock" role="cell" data-physical><PhysicalTotalCell total={physical}/></td>}
    </tr></tfoot>
  </table>;
  return combined ? <div className="inventory-matrix-scroll" role="region"
    aria-label="Mağaza stok karşılaştırması" tabIndex={0}>{table}</div> : table;
}

function PhysicalDetail({product}:{product:Product}) {
  const v=physicalValue([product]);
  return <>
    <div><dt>Birim alış maliyeti</dt><dd>{v.unitCost===null?physicalStatusLabels["missing-cost"]:minorText(BigInt(v.unitCost))} <small>KDV hariç, TRY</small></dd></div>
    <div><dt>Fiziki değer</dt><dd><PhysicalValueCell entries={[product]}/></dd></div>
  </>;
}

type ScenarioProps = {source:ScenarioSource|undefined; at:number; drafts:ScenarioDrafts; setDraft:(key:string,draft:ScenarioDraft)=>void};
function InventoryDetail({row,stores,unitOf,scenario,onClose,onAnalyze,onMarket}:{unitOf:(product:Product)=>string;
  row:InventoryRow;stores:InventoryStore[];scenario:ScenarioProps;onClose:()=>void;onAnalyze:(product:Product)=>void;onMarket?:(product:Product)=>void;
}) {
  const catalog=stores.flatMap(store=>store.products);
  const physical=stores.filter(store=>store.channel==="manual").flatMap(store=>store.products);
  return <Dialog title={row.name} onClose={onClose} className="inventory-dialog">
    <p className="inventory-dialog-code"><span>SKU</span><b className="mono">{row.sku||"Belirtilmedi"}</b></p>
    {physicalUnlinked(row.entries)&&<p className="inventory-note">Fiziki değer: {physicalStatusLabels["no-physical"]}</p>}
    <ul className="inventory-detail-list">
      {row.entries.map(product => {
        const connection=stores.find(store=>store.key===storeKey(product.channel,product.account))?.connection;
        return <li key={recordKey(product)}>
          <div className="inventory-detail-heading">
            <ListingStore product={product} showVariant={row.ambiguous}/>
            {connection&&<span className="inventory-synced">{dateTime(connection.syncedAt,{dateStyle:"short",timeStyle:"short"})}</span>}
          </div>
          <dl className="inventory-detail-values">
            <div><dt>Stok</dt><dd><StockQuantity product={product} unit={unitOf(product)}/></dd></div>
            <div><dt>Satış fiyatı</dt><dd>{amountText(product.price,product.currency,true)} {product.price!==null&&<small>{product.currency}</small>}</dd></div>
            {product.channel==="manual"&&<PhysicalDetail product={product}/>}
            {product.barcode&&<div><dt>Barkod</dt><dd className="mono">{product.barcode}</dd></div>}
            {product.category&&<div><dt>Kategori</dt><dd>{product.category.name}</dd></div>}
          </dl>
          <div className="inventory-detail-actions">
            <button type="button" className="text-btn" onClick={()=>onAnalyze(product)}>Kârlılığı hesapla</button>
            {/* Ürün kanal, mağaza ve kayıt kimliğiyle taşınır; arama Piyasa Analizi'nde kullanıcı başlatınca yapılır. */}
            {onMarket&&<button type="button" className="text-btn" onClick={()=>onMarket(product)}>Piyasada ara</button>}
          </div>
        </li>;
      })}
    </ul>
    {/* Değerleme (alış maliyeti) yukarıda; satış senaryosu ayrı bölümde ve yalnızca bellekte. */}
    <StockScenarioSection entries={row.entries} catalog={catalog} physical={physical} {...scenario}/>
  </Dialog>;
}

export function Inventory({connections, example, direct, demo, exampleNote, filter, setFilter, busy, onSync, onAnalyze, onMarket, scenario, now, storeFocus, onClearStoreFocus}:{
  connections:Connected[];example:Product[];direct:Product[];demo:boolean;exampleNote?:string;filter:StockFilter;setFilter:(filter:StockFilter)=>void;
  busy:string|null;onSync:(connection:Connected)=>void;onAnalyze:(product:Product)=>void;onMarket?:(product:Product)=>void;
  /** Stok satış senaryosunun verisi (#38): panelde oturuma bağlı okuma uçlarından, demoda örnek kayıtlardan. */
  scenario?:ScenarioSource; now:number;
  /**
   * #132: Genel Bakış'tan gelen mağaza süzgeci (kanal + mağaza anahtarı). Tüm envanter görünümünde yalnız bu mağazanın kaydını
   * içeren satırlar; stok farkı yalnız bu mağazanın kaydından doğuyorsa (Genel Bakış sayacıyla aynı `storeInventoryRows`).
   */
  storeFocus?:string; onClearStoreFocus?:()=>void;
}) {
  const [drafts,setDrafts]=useState<ScenarioDrafts>({});
  const setDraft=useCallback((key:string,draft:ScenarioDraft)=>setDrafts(all=>({...all,[key]:draft})),[]);
  const [scope,setScope]=useState("all");
  // Stok elden çıkarma oranı: arama, filtre, görünüm ve sayfa değişiminde korunur; sayfa yenilenince boşalır.
  const [liquidationRate,setLiquidationRate]=useState("");
  const [query,setQuery]=useState("");
  const [page,setPage]=useState(1);
  const [detailKey,setDetailKey]=useState<string|null>(null);
  const stores=useMemo(()=>inventoryStores(connections,example,direct),[connections,example,direct]);
  const selected=stores.find(store=>store.key===scope);
  const physical=stores.find(store=>store.channel==="manual")??{...directStock,key:storeKey(directStock.channel,directStock.account),products:[]};
  const columns=selected?[selected]:[physical,...stores.filter(store=>store.channel!=="manual")];
  const quantityOf=selected?undefined:inventoryQuantity;
  const focusScope=!selected&&storeFocus?stores.find(store=>store.key===storeFocus):undefined;
  const source=useMemo(()=>focusScope?storeInventoryRows(stores,focusScope.key):inventoryRows(stores,selected),[stores,selected,focusScope]);
  const {rows,counts}=useMemo(()=>inventoryPivot(source,query,filter,quantityOf),[source,query,filter,quantityOf]);
  const totals=useMemo(()=>inventoryTotals(rows,quantityOf),[rows,quantityOf]);
  // #125: birim tüm fiziki kartlardan (görünümden bağımsız) çözülür; seçili mağazada da bağlı ilan kartın biriminde kalır.
  const physicalCards=useMemo(()=>stores.filter(store=>store.channel==="manual").flatMap(store=>store.products),[stores]);
  const unitOf=useCallback((product:Product)=>entryUnit(product,physicalCards),[physicalCards]);
  const unitTotals=useMemo(()=>inventoryUnitTotals(rows,physicalCards,quantityOf),[rows,physicalCards,quantityOf]);
  // Fiziki değer yalnızca Tüm envanter ve Fiziki envanter görünümlerinde; dip toplam filtreye uyan bütün sayfaları kapsar.
  // Örnek hesapta değerler bellekteki örnek fiziki kartlardan gelir.
  const valued=!selected||selected.channel==="manual";
  const physicalTotal=useMemo(()=>physicalTotals(rows),[rows]);
  // Mağaza özeti yalnızca Fiziki envanter görünümünde; filtreye uyan bütün satırlar (tüm sayfalar).
  const scenarioStores=useMemo(()=>[
    ...stores.filter(store=>store.channel!=="manual").map(store=>({key:store.key,channel:store.channel,account:store.account,label:salesNames[store.channel]})),
    {key:storeKey("manual"),channel:"manual" as const,label:"Doğrudan satış"},
  ],[stores]);
  const scenarioCatalog=useMemo(()=>stores.flatMap(store=>store.products),[stores]);
  const scenarioProps={source:scenario,at:now,drafts,setDraft};
  const current=Math.min(page,Math.max(1,Math.ceil(rows.length/pageSize)));
  const detail=detailKey ? source.find(row=>row.key===detailKey) : undefined;
  const connection=selected?.connection;
  const working=!!selected&&busy===selected.key;
  const title=selected ? selected.channel==="manual"?"Fiziki ürünler":salesNames[selected.channel]+" envanteri" : "Birleşik envanter";
  const activeFilters=!!query.trim()||filter!=="all";
  const download=()=>saveCsv((demo?"ornek-":"")+(selected?"magaza-envanteri":"tum-envanter"),inventoryCsvRows(rows,quantityOf));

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
      {focusScope&&<p className="inventory-store-focus" role="status"><ChannelMark channel={focusScope.channel} small/>
        <span>Yalnız <b>{salesNames[focusScope.channel]} · {focusScope.account}</b> kayıtları</span>
        {onClearStoreFocus&&<button type="button" className="text-btn" onClick={onClearStoreFocus}>Tüm mağazalar</button>}</p>}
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
        ? <InventoryTable rows={rows.slice((current-1)*pageSize,current*pageSize)} columns={columns} totals={totals} unitTotals={unitTotals} unitOf={unitOf}
            physical={physicalTotal} valued={valued} combined={!selected} filtered={activeFilters} onDetail={setDetailKey}/>
        : <div className="empty inventory-empty"><Search size={25} aria-hidden="true"/>
          <h3>{activeFilters?"Eşleşen ürün bulunamadı":"Envanterde ürün yok"}</h3>
          <p>{activeFilters?"Aramayı veya stok filtresini değiştirin.":"Mağazanın son aktarımında ürün kaydı bulunmuyor."}</p>
        </div>}
      <Pagination page={current} setPage={setPage} total={rows.length} size={pageSize}/>
      {valued&&<LiquidationScenario total={physicalTotal} filtered={activeFilters} rate={liquidationRate} setRate={setLiquidationRate}/>}
      {selected?.channel==="manual"&&rows.length>0&&<StockScenarioSummary cards={rows.flatMap(row=>row.entries)} stores={scenarioStores}
        catalog={scenarioCatalog} physical={physical.products} source={scenario} at={now} drafts={drafts} filtered={activeFilters}/>}
      {!selected&&rows.length>0&&<p className="inventory-note">
        {demo?"Mağaza sütunları örnek stok adetlerini gösterir.":"Mağaza sütunları son aktarımda okunan ilan adetlerini gösterir."}
      </p>}
      {demo&&<p className="inventory-note inventory-example" role="note"><b>Örnek veriler</b> {exampleNote??"Fiziki sayım, birim alış maliyeti ve stok değeri temsilidir; kaydedilmez. İlk mağaza bağlantısı veya ilk fiziki ürün kaydıyla gerçek kayıtlar gösterilir."}</p>}
    </section>
    {detail&&<InventoryDetail row={detail} stores={stores} unitOf={unitOf} scenario={scenarioProps} onClose={()=>setDetailKey(null)} onAnalyze={onAnalyze} onMarket={onMarket}/>}
  </div>;
}
