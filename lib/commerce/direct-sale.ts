import { recordKey, salesNames, type Connected, type Product, type SalesChannel, type StockSource } from "./model";
import type { Shipment } from "./management";
import type { ImportRow } from "./stock-import";

export const directAccount = "İşletme stoğu";
export const directStock: StockSource = {channel:"manual",account:directAccount};
export const maxDirectLines = 20;
export const maxDirectStock = 1_000_000_000;

export type DirectProduct = Product & {
  channel:"manual"; account:string; quantity:number; revision:string; unitCost:number|null;
  countedAt:number|null; shortage:number;
  /** Güncel tedarik fiyatı (#56, yerine koyma maliyeti): KDV hariç TRY kuruş ve giriş zamanı. */
  replacementCost?:number|null; replacementAt?:number|null;
  /** Tedarik süresi (#71): gün (1–180); girilmemişse null. */
  leadDays?:number|null;
  /** Satış fiyatı toleransı (#102): kartın özel alt/üst yüzdesi (baz puan) ve revizyonu; yoksa null (varsayılan −%5 / +%5). */
  tolerance?:{lowerBp:number; upperBp:number; revision:string}|null;
};
export type DirectSaleLineInput = {
  productId:string; units:number; price:number; vatBp:number|null; unitCost:number|null;
};
export type DirectSaleLine = DirectSaleLineInput & Pick<Product,"name"|"sku"|"barcode"> & {physicalProductId?:string};
export type DirectSaleInput = {
  id:string; source:StockSource; currency:string; date:string; lines:DirectSaleLineInput[];
};
export type DirectProductInput = {
  id:string; sku:string; name:string; barcode:string; quantity:number; price:number; unitCost:number|null;
};
export type DirectCommand =
  | (DirectSaleInput & {action:"sell"})
  | (DirectProductInput & {action:"add-product"})
  | {action:"add-stock"; id:string; revision:string; units:number}
  | {action:"count-stock"; id:string; revision:string; balance:number; quantity:number}
  | {action:"set-cost"; id:string; revision:string; unitCost:number|null}
  | {action:"set-replacement"; id:string; revision:string; replacementCost:number|null}
  | {action:"set-lead-time"; id:string; revision:string; leadDays:number|null}
  /** Satış fiyatım (#98): KDV dahil TRY kuruş; yeni fiziki doğrudan satışta varsayılan birim fiyat. */
  | {action:"set-price"; id:string; revision:string; price:number}
  /**
   * Piyasa fiyatına eşitle (#100): kartın kayıtlı son piyasa kontrolündeki en düşük doğrulanmış kargo dahil TRY toplamı
   * (`total`, kuruş) onaylanınca KDV dahil satış fiyatı olur. `check`: onaylanan kontrolün kimliği (`checkRevision`); sunucu
   * kart revizyonunu, kontrol kimliğini ve tutarı aynı koşullu yazmada karşılaştırır.
   */
  | {action:"match-market"; id:string; revision:string; total:number; check:number}
  /**
   * Tolerans aralığı (#102): kartın özel alt/üst yüzdesi (baz puan). `revision`: mevcut özel ayarın revizyonu, özel ayar yoksa
   * null. Satış fiyatı, stok ve stok senkronu değişmez.
   */
  | {action:"set-tolerance"; id:string; revision:string|null; lowerBp:number; upperBp:number}
  /** Varsayılana dön (#102): yalnız bu kartın özel ayarını siler. */
  | {action:"reset-tolerance"; id:string; revision:string}
  /** Excel'den stok yükleme (#100): onaylanan planın en çok `importChunk` satırlık parçası. */
  | {action:"import-stock"; rows:ImportRow[]};

export type StoreStock = {quantity:number|null; linked:boolean};
export type DirectPanel = {products:DirectProduct[]; orders:Shipment[]; deductions:Record<string,number>; storeStock:Record<string,StoreStock>};
export const emptyDirectPanel:DirectPanel = {products:[],orders:[],deductions:{},storeStock:{}};
export const stockSourceName = (source:StockSource) =>
  source.channel==="manual"?"Fiziki envanter":salesNames[source.channel]+" · "+source.account;

export function applySharedStock(connections:Connected[], stock:DirectPanel["storeStock"]):Connected[] {
  return connections.map(connection=>({
    ...connection,
    products:connection.products.map(product=>{
      const item=stock[recordKey(product)];
      return {...product,reportedQuantity:product.quantity,quantity:item?.quantity??null,physicalLinked:item?.linked??false};
    }),
  }));
}

export function netDirectSale(gross:number, vatBp:number|null):number|null {
  if(vatBp===null)return null;
  const divisor=BigInt(10_000+vatBp);
  return Number((BigInt(gross)*BigInt(10_000)+divisor/BigInt(2))/divisor);
}

/** Kayıtlı doğrudan satışın sipariş görünümü (#48'de direct-store.ts'ten ayrıldı; panel ve statik demo ortak). */
export type DirectSaleRecord = {id:string; sourceChannel:SalesChannel; sourceAccount:string; currency:string; at:number; lines:DirectSaleLine[]};
export function directSaleOrder(sale:DirectSaleRecord):Shipment {
  const source={channel:sale.sourceChannel,account:sale.sourceAccount};
  const lines=sale.lines.map(line=>{
    const gross=line.price*line.units;
    return {
      id:line.productId,variant:line.productId,name:line.name,sku:line.sku,barcode:line.barcode,
      ordered:line.units,units:line.units,shippedValue:gross,unitCost:line.unitCost,
      sales:netDirectSale(gross,line.vatBp),currency:sale.currency,
    };
  });
  return {
    id:sale.id,number:"DS-"+sale.id.replaceAll("-","").slice(0,12).toUpperCase(),channel:"manual",
    account:stockSourceName(source),stockSource:source,at:sale.at,status:"delivered",
    currency:sale.currency,amount:lines.reduce((sum,line)=>sum+line.shippedValue,0)/100,
    raw:"Elden teslim",title:lines[0].name,sku:lines[0].sku,lines,customerShipping:0,
  };
}
