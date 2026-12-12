// İptal ekranının mağaza stok eşitlemesi akışı (#106 inceleme 4898262569). React'tan bağımsızdır; panel ve iptal ekranı aynı
// yenileme işlevini kullanır, testler gerçek akışı sahte istemciyle çalıştırır.
//
// "Eşitlendi" yalnız iki kaynak (güncel fiziki stok `/api/direct-sales` ve mağaza verisi `/api/channels`) bu doğrulama için
// başarıyla okunup uygulandıktan sonra verilir. Yeni bir eşitleme sonucu geldiğinde doğrulama önce "checking" olur; okuma
// bitene kadar sonuç beklemede kalır. Biri başarısızsa "failed" olur, sonraki okuma turunda ve yeniden denemede tekrar denenir.
import type { DirectPanel } from "./direct-sale";
import type { Connected, Order } from "./model";
import { cancelSyncView, type CancelSyncView } from "./cancel-sync";
import type { StockSyncStatus } from "./stock-sync-model";

type Reply<T> = {ok: boolean; status: number; body: T};
export type StockReloadClient = {
  direct: {read: () => Promise<Reply<{panel?: DirectPanel}>>};
  channels: {list: () => Promise<Reply<{channels?: Connected[]; signedIn?: boolean}>>};
};
/** `direct`: fiziki stok yanıtını uygulayıp uygulamadığını döner (eski damgalı yanıt uygulanmaz). */
export type StockReloadApply = {direct: (panel: DirectPanel) => boolean; stores: (channels: Connected[]) => void};

/**
 * Fiziki stok ve mağaza verisini salt okunur yeniden okur. `stores`: mağaza listesi alınıp uygulandı (panelin mevcut
 * `reloadStock` sözleşmesi). `direct`: güncel fiziki stok alınıp uygulandı. İptal ekranı ikisini birden ister.
 */
export async function reloadPanelStock(client: StockReloadClient, apply: StockReloadApply): Promise<{stores: boolean; direct: boolean}> {
  const [panel, stores] = await Promise.allSettled([
    client.direct.read().then(r => r.ok ? r.body : null),
    client.channels.list().then(r => r.ok ? r.body : null),
  ]);
  const direct = panel.status === "fulfilled" && !!panel.value?.panel && apply.direct(panel.value.panel);
  let storesOk = false;
  if (stores.status === "fulfilled" && stores.value?.signedIn && Array.isArray(stores.value.channels)) {
    apply.stores(stores.value.channels);
    storesOk = true;
  }
  return {stores: storesOk, direct};
}

export type StockCheck = "checking" | "ok" | "failed";
type SyncClient = {
  read: (signal: AbortSignal) => Promise<Reply<StockSyncStatus & {error?: string}>>;
  run: () => Promise<Reply<StockSyncStatus & {error?: string}>>;
};

/**
 * İptal ekranının durumu: eşitleme sonucu, stok doğrulaması ve hata. `refresh` iki kaynağın güncel okunup uygulandığında
 * true döner. Yeni sonuç ile doğrulamanın "checking" durumu aynı anda yazılır; böylece eski doğrulama yeni `matched` sonucunu
 * "Eşitlendi" göstermez. Daha yeni bir doğrulama başladıysa eskisinin sonucu yok sayılır.
 */
export class CancelSyncTracker {
  status: StockSyncStatus | null = null;
  stock: StockCheck = "checking";
  error = "";
  private seen: number | null | undefined = undefined;
  private generation = 0;
  constructor(private deps: {sync: SyncClient; refresh: () => Promise<boolean>; changed: () => void}) {}

  view(order: Pick<Order, "cancellation">, connections: Pick<Connected, "channel" | "label" | "products">[],
    storeStock: DirectPanel["storeStock"] | null | undefined): CancelSyncView {
    return cancelSyncView(order, connections, this.status, storeStock, this.stock === "ok");
  }

  /** Durum okuması: yeni çalışma bittiyse veya stok henüz doğrulanmadıysa stok yeniden okunur. */
  async poll(signal: AbortSignal) {
    try {
      const reply = await this.deps.sync.read(signal);
      if (signal.aborted) return;
      if (!reply.ok) { this.error = reply.body.error ?? "Eşitleme durumu okunamadı."; this.deps.changed(); return; }
      const fresh = this.seen === undefined || this.seen !== reply.body.finishedAt || this.stock !== "ok";
      this.seen = reply.body.finishedAt;
      this.error = "";
      this.accept(reply.body, fresh);
      if (fresh) await this.verify();
    } catch {
      if (!signal.aborted) { this.error = "Eşitleme durumu okunamadı. Bağlantınızı kontrol edin."; this.deps.changed(); }
    }
  }

  /** Yeniden deneme / durum kontrolü: mevcut eşitleme ucu (pending batch'i yeniden göndermez), ardından stok doğrulaması. */
  async retry() {
    this.error = "";
    try {
      const reply = await this.deps.sync.run();
      if (!reply.ok) { this.error = reply.body.error ?? "Eşitleme başlatılamadı."; this.deps.changed(); return; }
      this.seen = reply.body.finishedAt;
      this.accept(reply.body, true);
      if (!await this.verify()) { this.error = "Güncel stok okunamadı; mağaza adedi doğrulanamadı. Durum yeniden okunacak."; this.deps.changed(); }
    } catch { this.error = "Eşitleme başlatılamadı. Bağlantınızı kontrol edin."; this.deps.changed(); }
  }

  private accept(status: StockSyncStatus, fresh: boolean) {
    this.status = status;
    if (fresh) { this.generation++; this.stock = "checking"; }
    this.deps.changed();
  }

  private async verify() {
    const generation = this.generation;
    let ok = false;
    try { ok = await this.deps.refresh(); } catch { ok = false; }
    if (generation !== this.generation) return ok;
    this.stock = ok ? "ok" : "failed";
    this.deps.changed();
    return ok;
  }
}
