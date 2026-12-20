// İptal ekranının mağaza stok eşitlemesi akışı (#106 inceleme 4898262569). React'tan bağımsızdır; panel ve iptal ekranı aynı
// yenileme işlevini kullanır, testler gerçek akışı sahte istemciyle çalıştırır.
//
// "Eşitlendi" yalnız iki kaynak (güncel fiziki stok `/api/direct-sales` ve mağaza verisi `/api/channels`) bu doğrulama için
// başarıyla okunup uygulandıktan sonra verilir. Yeni bir eşitleme sonucu geldiğinde doğrulama önce "checking" olur; okuma
// bitene kadar sonuç beklemede kalır. Biri başarısızsa "failed" olur, sonraki okuma turunda ve yeniden denemede tekrar denenir.
import type { DirectPanel } from "./direct-sale";
import type { Connected, Order } from "./model";
import { cancelSyncView, stockEventSyncView, type CancelSyncView } from "./cancel-sync";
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
 *
 * Aynı eşitleme sonucu (aynı `finishedAt`) yeniden okunduğunda sürmekte olan doğrulama geçersiz sayılmaz; yeni doğrulama
 * açılmaz, sürmekte olanın sonucu beklenir (#106 inceleme 4898301723). Doğrulama yoksa ve stok doğrulanmamışsa
 * (başarısız okuma) aynı sonuç için yeniden denenir.
 */
export class CancelSyncTracker {
  status: StockSyncStatus | null = null;
  stock: StockCheck = "checking";
  error = "";
  private seen: number | null | undefined = undefined;
  private generation = 0;
  private inflight: Promise<boolean> | null = null;
  constructor(private deps: {sync: SyncClient; refresh: () => Promise<boolean>; changed: () => void}) {}

  view(order: Pick<Order, "cancellation">, connections: Pick<Connected, "channel" | "label" | "products">[],
    storeStock: DirectPanel["storeStock"] | null | undefined): CancelSyncView {
    return cancelSyncView(order, connections, this.status, storeStock, this.stock === "ok");
  }

  /** Doğrudan satış (#136) gibi başka bir stok olayı için aynı izleme: olay zamanı ve kalemlerin SKU'ları. */
  eventView(event: Parameters<typeof stockEventSyncView>[0], connections: Pick<Connected, "channel" | "label" | "products">[],
    storeStock: DirectPanel["storeStock"] | null | undefined) {
    return stockEventSyncView(event, connections, this.status, storeStock, this.stock === "ok");
  }

  /** Durum okuması: yeni çalışma bittiyse veya stok henüz doğrulanmadıysa stok yeniden okunur. */
  async poll(signal: AbortSignal) {
    try {
      const reply = await this.deps.sync.read(signal);
      if (signal.aborted) return;
      if (!reply.ok) { this.error = reply.body.error ?? "Eşitleme durumu okunamadı."; this.deps.changed(); return; }
      this.error = "";
      await this.settle(reply.body);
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
      if (!await this.settle(reply.body)) { this.error = "Güncel stok okunamadı; mağaza adedi doğrulanamadı. Durum yeniden okunacak."; this.deps.changed(); }
    } catch { this.error = "Eşitleme başlatılamadı. Bağlantınızı kontrol edin."; this.deps.changed(); }
  }

  /**
   * Sonucu uygular ve stok doğrulamasının sonucunu döner. Yeni sonuç: yeni doğrulama (eskisinin yanıtı yok sayılır).
   * Aynı sonuç: sürmekte olan doğrulama beklenir; yoksa ve stok doğrulanmamışsa yeniden denenir.
   */
  private async settle(status: StockSyncStatus): Promise<boolean> {
    const isNew = this.seen === undefined || this.seen !== status.finishedAt;
    this.seen = status.finishedAt;
    this.status = status;
    if (isNew || (!this.inflight && this.stock !== "ok")) {
      this.generation++;
      this.stock = "checking";
      this.deps.changed();
      return this.verify();
    }
    this.deps.changed();
    return this.inflight ? this.inflight : true;
  }

  private verify(): Promise<boolean> {
    const generation = this.generation;
    // Gövde bir sonraki mikro görevde başlar; böylece `inflight` atanmadan önce doğrulama bitip onu temizleyemez.
    const run = Promise.resolve().then(async () => {
      let ok = false;
      try { ok = await this.deps.refresh(); } catch { ok = false; }
      if (generation === this.generation) {
        this.inflight = null;
        this.stock = ok ? "ok" : "failed";
        this.deps.changed();
      }
      return ok;
    });
    this.inflight = run;
    return run;
  }
}
