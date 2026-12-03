import { recordKey, salesNames, type Connected, type Product, type StockSource } from "./model";
import type { Shipment } from "./management";

export const directAccount = "İşletme stoğu";
export const directStock: StockSource = {channel:"manual",account:directAccount};
export const maxDirectLines = 20;
export const maxDirectStock = 1_000_000_000;

export type DirectProduct = Product & {
  channel:"manual"; account:string; quantity:number; revision:string; unitCost:number|null;
  countedAt:number|null; shortage:number;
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
  | {action:"set-cost"; id:string; revision:string; unitCost:number|null};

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
