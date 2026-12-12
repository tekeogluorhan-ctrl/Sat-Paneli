// Doğrudan satış iptali sonrası mağaza stok eşitlemesi (#106 inceleme 4898082476). Yerel iptal ile mağaza eşitlemesi ayrı
// durumlardır: iptal kalıcıdır; eşitleme bekleyebilir, sürebilir veya başarısız olabilir ve mevcut eşitleme akışıyla yeniden
// denenir. Yeniden deneme güncel fiziki bakiyeyi yazar; iptal kaydından türeyen adedi ikinci kez eklemez.
import type { DirectPanel } from "./direct-sale";
import { recordKey, type Connected, type Order } from "./model";
import type { StockSyncStatus } from "./stock-sync-model";

/**
 * not-run: bu iptalden sonra mağaza için eşitleme sonucu yok (önceki çalışma bu iptalin sonucu sayılmaz).
 * working: mağaza güncellemeyi işliyor. done: ilanlar fiziki adetle eşleşiyor. waiting: eşitleme bekliyor (ör. sipariş verisi).
 * failed: mağaza güncellemesi başarısız.
 */
export type CancelSyncState = "not-run" | "working" | "done" | "waiting" | "failed";
export type CancelSyncStore = {channel: Connected["channel"]; account: string; state: CancelSyncState; detail: string | null; updatedAt: number | null};
export type CancelSyncView =
  | {kind: "not-needed"}
  | {kind: "no-stores"}
  | {kind: "stores"; stores: CancelSyncStore[]; running: boolean; retry: boolean; check: boolean; complete: boolean};

export const cancelSyncNames: Record<CancelSyncState, string> = {
  "not-run": "İptal sonrası eşitleme henüz çalışmadı", working: "Mağaza güncellemeyi işliyor", done: "Eşitlendi",
  waiting: "Eşitleme bekliyor", failed: "Eşitleme başarısız",
};

/**
 * İptal edilen satışın stoğa dönüşü için ilgili mağazalar: iptal edilen kalemlerin SKU'sunu taşıyan bağlı ilanı olan
 * mağazalar (eşitleme SKU üzerinden çalışır). Başka mağazanın durumu veya iptalden önceki bir çalışma bu iptalin sonucu
 * sayılmaz.
 *
 * "Eşitlendi" yalnız doğrulanmış güncel adetle verilir (#106 inceleme 4898177997): mağaza kaydı iptalden sonra `matched`
 * yazılmış olsa da bu, iptalden önce okunmuş stokla (ör. 8) yapılmış bir çalışmanın geç sonucu olabilir. Bu yüzden ilgili her
 * bağlı ilanın mağazanın son bildirdiği adedi (`connections` anlık görüntüsü) panelin güncel fiziki adedine
 * (`storeStock`) eşit olmalıdır; değilse durum "bekliyor"dur ve yeniden deneme sunulur.
 *
 * Mağaza işlemi `pending` iken çalışma durmuşsa (#106 inceleme 4898178001) `check` açıktır: mevcut eşitleme akışı
 * kayıtlı batch'i kontrol eder; aynı güncellemeyi yeniden göndermez.
 */
export function cancelSyncView(order: Pick<Order, "cancellation">, connections: Pick<Connected, "channel" | "label" | "products">[],
  status: StockSyncStatus | null, storeStock: DirectPanel["storeStock"] = {}): CancelSyncView {
  const cancellation = order.cancellation;
  if (!cancellation?.restock) return {kind: "not-needed"};
  const skus = new Set(cancellation.lines.map(l => l.sku).filter(Boolean));
  const related = connections.filter(c => c.products.some(p => skus.has(p.sku)));
  if (!related.length) return {kind: "no-stores"};
  const stores = related.map((c): CancelSyncStore => {
    const s = status?.stores.find(x => x.channel === c.channel && x.account === c.label);
    if (!s || s.updatedAt < cancellation.at) return {channel: c.channel, account: c.label, state: "not-run", detail: null, updatedAt: s?.updatedAt ?? null};
    let state: CancelSyncState = s.state === "matched" ? "done" : s.state === "sending" || s.state === "pending" ? "working"
      : s.state === "error" ? "failed" : "waiting";
    let detail = s.detail || null;
    if (state === "done") {
      const gaps = c.products.filter(p => skus.has(p.sku)).flatMap(p => {
        const item = storeStock[recordKey({channel: c.channel, account: c.label, id: p.id})];
        const reported = p.reportedQuantity ?? p.quantity;
        return item?.linked && item.quantity !== null && reported !== item.quantity ? [{reported, physical: item.quantity}] : [];
      });
      if (gaps.length) {
        state = "waiting";
        detail = "Mağazada " + gaps.map(g => g.reported ?? "—").join(", ") + " adet, fiziki stok " + gaps.map(g => g.physical).join(", ") +
          " adet. İptal sonrası adet henüz mağazaya yazılmadı.";
      }
    }
    return {channel: c.channel, account: c.label, state, detail, updatedAt: s.updatedAt};
  });
  const running = !!status?.running;
  return {kind: "stores", stores, running, complete: stores.every(s => s.state === "done"),
    retry: !running && stores.some(s => s.state === "failed" || s.state === "not-run" || s.state === "waiting"),
    check: !running && stores.some(s => s.state === "working")};
}
