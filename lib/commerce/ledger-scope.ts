// #127 inceleme 7853058366: stok defteri bakımı (eksik bakiyeye açılış hareketi, eski sürüm yazımlarının deftere aktarımı)
// kalıcı yazmadır. Salt okunur üyenin okuma isteği (ilk sayfa, envanter GET, satın alma kontrolü, düzeltme önizlemesi) bu
// bakımı çalıştırmaz: okuma, bakiyesi açılmamış kartı eski hesapla (`physicalStock`) gösterir. Bakım sahibin ve Ürünler'de
// yazma yetkili üyenin isteklerinde ve bütün yazma komutlarında (defter tutarlılığı için) eskisi gibi çalışır.
// İstek kapsamlı: aynı isolate'teki eşzamanlı istekler birbirini etkilemez.
import { AsyncLocalStorage } from "node:async_hooks";
export { ledgerNotOpen, ledgerPending } from "./ledger-messages";

const scope = new AsyncLocalStorage<{readOnly: boolean}>();
/** `fn` içinde stok defteri bakımı yazmaz. */
export const withoutLedgerMaintenance = <T>(fn: () => Promise<T>): Promise<T> => scope.run({readOnly: true}, fn);
export const ledgerMaintenanceAllowed = () => scope.getStore()?.readOnly !== true;
