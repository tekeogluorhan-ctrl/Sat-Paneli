import { recordKey, salesNames, type Connected, type Product, type StockSource } from "./model";
import type { Shipment } from "./management";

export const directAccount = "İşletme stoğu";
export const directStock: StockSource = {channel:"manual",account:directAccount};
export const maxDirectLines = 20;
export const maxDirectStock = 1_000_000_000;

export type DirectProduct = Product & {
  channel:"manual"; account:string; quantity:number; revision:string; unitCost:number|null;
};
export type DirectSaleLineInput = {
  productId:string; units:number; price:number; vatBp:number|null; unitCost:number|null;
};
export type DirectSaleLine = DirectSaleLineInput & Pick<Product,"name"|"sku"|"barcode">;
export type DirectSaleInput = {
  id:string; source:StockSource; currency:string; date:string; lines:DirectSaleLineInput[];
};
export type DirectProductInput = {
  id:string; sku:string; name:string; barcode:string; quantity:number; price:number; unitCost:number|null;
};
export type DirectCommand =
  | (DirectSaleInput & {action:"sell"})
  | (DirectProductInput & {action:"add-product"})
  | {action:"add-stock"; id:string; revision:string; units:number};

export type DirectPanel = {products:DirectProduct[]; orders:Shipment[]; deductions:Record<string,number>};
export const emptyDirectPanel:DirectPanel = {products:[],orders:[],deductions:{}};
export const stockSourceName = (source:StockSource) =>
  source.channel==="manual"?directAccount:salesNames[source.channel]+" · "+source.account;

export function applyStockDeductions(connections:Connected[], deductions:Record<string,number>):Connected[] {
  return connections.map(connection=>({
    ...connection,
    products:connection.products.map(product=>{
      const sold=deductions[recordKey(product)]??0;
      return !sold||product.quantity===null?product:{...product,quantity:Math.max(0,product.quantity-sold)};
    }),
  }));
}

export function netDirectSale(gross:number, vatBp:number|null):number|null {
  if(vatBp===null)return null;
  const divisor=BigInt(10_000+vatBp);
  return Number((BigInt(gross)*BigInt(10_000)+divisor/BigInt(2))/divisor);
}
