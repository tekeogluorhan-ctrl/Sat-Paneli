"use client";

// #145: tekil ürün kartını silme ve arşivleme. Silme koşulları sunucuda, silme anında doğrulanır; reddedilirse nedenler
// pencerede gösterilir ve aynı pencereden arşivleme önerilir.
import { useRef, useState } from "react";
import { stockUnit, type DirectCommand, type DirectProduct } from "@/lib/commerce/direct-sale";
import { countText } from "@/lib/commerce/model";
import { cardNotDeletable } from "@/lib/commerce/product-archive";
import { Dialog } from "./panel-ui";

/** Silinemeyen kart (409): sunucunun bildirdiği nedenler. */
export class CardInUseError extends Error {
  constructor(message: string, readonly blockers: string[]) { super(message); }
}
export type RemovalMode = "delete" | "archive" | "restore";

export function CardRemovalDialog({product, mode: opened, listings, close, save, done}: {
  product: DirectProduct; mode: RemovalMode; listings: number; close: () => void;
  save: (command: DirectCommand) => Promise<unknown>; done: (message: string) => void;
}) {
  const [mode, setMode] = useState(opened), [blockers, setBlockers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const lock = useRef(false);
  const archived = product.archivedAt != null, balance = product.quantity - product.shortage;
  async function run(next: RemovalMode) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setMode(next);
    try {
      await save(next === "delete" ? {action: "delete-product", id: product.id, revision: product.revision}
        : {action: "archive-product", id: product.id, revision: product.revision, archived: next === "archive"});
      done(product.name + (next === "delete" ? " kartı silindi." : next === "archive" ? " arşivlendi." : " arşivden çıkarıldı."));
      close();
    } catch (e) {
      if (e instanceof CardInUseError) setBlockers(e.blockers);
      else setError(e instanceof Error ? e.message : "İşlem tamamlanamadı. Yeniden deneyin.");
    } finally { lock.current = false; setBusy(false); }
  }
  const title = mode === "delete" ? "Ürün kartını sil" : mode === "archive" ? "Ürün kartını arşivle" : "Kartı arşivden çıkar";
  return <Dialog title={title} onClose={close} freeze={busy} className="card-removal-dialog">
    <p className="dialog-help"><strong>{product.name}</strong> · {product.sku}</p>
    {mode === "delete" && !blockers.length && <p className="dialog-help">Kart kalıcı olarak silinir ve geri alınamaz. Yalnız hiç kullanılmamış kart silinir:
      stoğu sıfır olan; stok hareketi, alış, satış veya mağaza ilanı bağlantısı bulunmayan.</p>}
    {mode === "delete" && blockers.length > 0 && <div className="notice warning card-blockers" role="alert"><div><strong>{cardNotDeletable}</strong>
      <ul>{blockers.map(b => <li key={b}>{b}</li>)}</ul>
      {!archived && <p>Artık kullanmayacaksanız kartı arşivleyebilirsiniz; geçmiş kayıtları görünmeye devam eder.</p>}</div></div>}
    {mode === "archive" && <><p className="dialog-help">Arşivdeki kart yeni alış ve satışta seçilemez. Eski fatura, satış, stok hareketi ve raporlarda görünmeye devam eder.</p>
      {(balance !== 0 || listings > 0) && <p className="dialog-help">Fiziki stok ({countText(balance)} {stockUnit(product)})
        {listings > 0 ? " ve " + countText(listings) + " bağlı ilan" : ""} değişmez{listings > 0 ? "; mevcut mağaza eşitlemesi sürer" : ""}.</p>}</>}
    {mode === "restore" && <p className="dialog-help">Kart yeniden aktif olur; yeni alış ve satışta seçilebilir.</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="dialog-actions">
      <button className="btn subtle" type="button" disabled={busy} onClick={close}>{blockers.length ? "Kapat" : "Vazgeç"}</button>
      {mode === "delete" ? blockers.length ? !archived && <button className="btn primary" type="button" disabled={busy} onClick={() => void run("archive")}>Arşivle</button>
        : <button className="btn danger" type="button" disabled={busy} onClick={() => void run("delete")}>{busy ? "Siliniyor…" : "Kalıcı sil"}</button>
        : <button className="btn primary" type="button" disabled={busy} onClick={() => void run(mode)}>{busy ? "Kaydediliyor…" : mode === "archive" ? "Arşivle" : "Arşivden çıkar"}</button>}
    </div>
  </Dialog>;
}
