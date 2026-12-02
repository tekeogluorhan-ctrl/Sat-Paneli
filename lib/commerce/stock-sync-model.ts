import type { Channel } from "./model";

export type StockBatch = {
  kind:"trendyol"|"n11"|"hepsiburada-stock"|"hepsiburada-inventory";
  id:string;
  count:number;
};

export type StockSyncState = "matched"|"sending"|"pending"|"waiting"|"error";

export type StoreStockSyncStatus = {
  channel:Channel;
  account:string;
  state:StockSyncState;
  detail:string;
  updatedAt:number;
};

export type StockSyncStatus = {
  running:boolean;
  finishedAt:number|null;
  stores:StoreStockSyncStatus[];
};
