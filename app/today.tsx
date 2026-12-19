"use client";
// Genel Bakış → Bugün yapılacaklar (#132): mağaza seçimi, mağaza durumu ve bekleyen fatura/takip işleri. Üretim paneli ve
// statik demo aynı bileşeni kullanır; hesap `lib/commerce/today.ts`. Ağ isteği yoktur (okumaları ve Yenile eylemini panel verir).
import { useState } from "react";
import { CircleAlert, FileText, PackageSearch, RefreshCw, ChevronRight } from "lucide-react";
import { countText, dateTime } from "@/lib/commerce/model";
import { invoiceLabels } from "@/lib/commerce/fulfillment";
import { stageLabels, syncStateLabels, type InvoiceWork, type StoreHealth, type StoreScope, type TrackingWork } from "@/lib/commerce/today";
import { ChannelMark, Dialog, Select } from "./panel-ui";

export type WorkTarget = {kind: "invoice"; item: InvoiceWork} | {kind: "tracking"; item: TrackingWork};
/** Fatura ve kargo kayıtlarının durumu: okunuyor, okunamadı, yetki yok veya hazır (iş listesi yalnız hazırken). */
export type WorkSource = "loading" | "error" | "denied" | "ready";

const stamp = (at: number) => dateTime(at, {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"});

/** Mağaza seçimi: Tüm mağazalar ve bağlı mağazalar (kanal + mağaza adı). */
export function StoreFilter({scopes, store, onStore}: {scopes: StoreScope[]; store: string; onStore: (key: string) => void}) {
  if (!scopes.length) return null;
  const current = scopes.find(s => s.key === store);
  return <div className="today-store">
    <Select label="Mağaza" value={store} onChange={onStore} channel={current?.channel}>
      <option value="all">Tüm mağazalar</option>
      {scopes.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
    </Select>
  </div>;
}

/**
 * Mağaza durumu: son başarılı sipariş aktarımı, varsa son hata ve stok eşitleme sonucu. Hatalı mağazada son bilinen kayıt
 * ve zaman görünür; diğer mağazaların güncel kayıtları etkilenmez. Yenile yalnız yetkili kullanıcıya (Bağlantılar yazma).
 */
export function StoreStatus({health, stock, busy, onRefresh}: {
  health: StoreHealth[]; stock: "loading" | "error" | "ready" | "denied"; busy: string | null; onRefresh?: (h: StoreHealth) => void;
}) {
  if (!health.length) return null;
  return <ul className="today-health" aria-label="Mağaza durumu">{health.map(h => <li key={h.scope.key} data-store={h.scope.key} data-error={h.error ? "" : undefined}>
    <span className="today-health-name"><ChannelMark channel={h.scope.channel} small/><b>{h.scope.label}</b></span>
    <span className="today-health-sync">Son başarılı aktarım <time dateTime={new Date(h.syncedAt).toISOString()}>{stamp(h.syncedAt)}</time></span>
    {h.error && <span className="today-health-error" role="alert"><CircleAlert size={14} aria-hidden="true"/>Son yenileme başarısız: {h.error}</span>}
    <span className="today-health-stock">Stok eşitleme: {stock === "ready" ? h.stock ? <span className={"fulfill-tag " + (h.stock.state === "error" ? "warn" : h.stock.state === "matched" ? "ok" : "info")}
      title={h.stock.detail}>{syncStateLabels[h.stock.state]}</span> : "Henüz çalışmadı"
      : stock === "loading" ? "Okunuyor…" : stock === "denied" ? "Görüntüleme yetkisi yok" : "Okunamadı"}</span>
    {onRefresh && <button type="button" className="text-btn today-refresh" disabled={!!busy} onClick={() => onRefresh(h)}
      aria-label={h.scope.label + " verilerini yenile"}><RefreshCw size={14} className={busy === h.scope.key ? "spin" : ""} aria-hidden="true"/> Yenile</button>}
  </li>)}</ul>;
}

/** Bir işin satırı: mağaza, sipariş numarası, (takipte) paket sırası ve gerçek işlem aşaması. */
function WorkRow({target, onOpen}: {target: WorkTarget; onOpen: (t: WorkTarget) => void}) {
  const {item} = target;
  const what = target.kind === "invoice" ? invoiceLabels[target.item.state] : "Paket " + (target.item.index + 1) + " / " + target.item.total + " · takip eksik";
  return <li><button type="button" className="today-work-row" onClick={() => onOpen(target)}
    aria-label={item.number + " " + (item.account || "") + " " + what + " aç"}>
    <ChannelMark channel={item.channel} small/>
    <span className="today-work-text"><b className="mono">{item.number}</b><small>{item.account || "Doğrudan satış"} · {what}</small>
      {item.stages.length > 0 && <span className="today-stages">{item.stages.map(s => <span key={s} className="fulfill-tag info">{stageLabels[s]}</span>)}</span>}</span>
    <ChevronRight size={16} aria-hidden="true"/>
  </button></li>;
}

/**
 * Fatura ve takip eksiği maddeleri (Bugün yapılacaklar listesine). Tek kayıtta doğrudan o kayıt açılır; birden çoksa aynı
 * kalemlerden oluşan liste açılır (sayaç ve liste aynı kapsam). Okunuyor/okunamadı/yetki yok durumları ayrı yazılır.
 */
export function WorkItems({source, invoices, tracking, trackingOrders, onOpen, onRetry}: {
  source: WorkSource; invoices: InvoiceWork[]; tracking: TrackingWork[]; trackingOrders: number; onOpen: (t: WorkTarget) => void; onRetry?: () => void;
}) {
  const [list, setList] = useState<"invoice" | "tracking" | null>(null);
  if (source === "loading") return <li><p className="cockpit-state" role="status">Fatura ve kargo kayıtları okunuyor…</p></li>;
  if (source === "denied") return <li><p className="cockpit-state">Fatura ve takip işleri Siparişler görüntüleme yetkisiyle görünür.</p></li>;
  if (source === "error") return <li><div className="cockpit-state cockpit-error" role="alert"><CircleAlert size={16} aria-hidden="true"/>
    <span>Fatura ve kargo kayıtları okunamadı; bu işler sayılmadı.{onRetry && <> <button type="button" className="text-btn cockpit-retry" onClick={onRetry}>Yeniden dene</button></>}</span></div></li>;
  const open = (kind: "invoice" | "tracking") => {
    if (kind === "invoice" && invoices.length === 1) onOpen({kind, item: invoices[0]});
    else if (kind === "tracking" && tracking.length === 1) onOpen({kind, item: tracking[0]});
    else setList(kind);
  };
  const items: WorkTarget[] = list === "invoice" ? invoices.map(item => ({kind: "invoice", item})) : list === "tracking" ? tracking.map(item => ({kind: "tracking", item})) : [];
  return <>
    {invoices.length > 0 && <li><button type="button" className="cockpit-item" onClick={() => open("invoice")}>
      <span className="cockpit-item-icon" aria-hidden="true"><FileText size={17}/></span>
      <span className="cockpit-item-text"><b>Fatura eksiği</b><small>Numara veya PDF eksik · tekil sipariş</small></span>
      <strong className="cockpit-item-value">{countText(invoices.length)}</strong><ChevronRight className="cockpit-chevron" size={16} aria-hidden="true"/></button></li>}
    {tracking.length > 0 && <li><button type="button" className="cockpit-item" onClick={() => open("tracking")}>
      <span className="cockpit-item-icon" aria-hidden="true"><PackageSearch size={17}/></span>
      <span className="cockpit-item-text"><b>Takip eksiği</b><small>{countText(tracking.length)} pakette takip numarası yok · tekil sipariş</small></span>
      <strong className="cockpit-item-value">{countText(trackingOrders)}</strong><ChevronRight className="cockpit-chevron" size={16} aria-hidden="true"/></button></li>}
    {list && <Dialog title={list === "invoice" ? "Fatura eksiği" : "Takip eksiği"} onClose={() => setList(null)} className="today-work-dialog">
      <p className="dialog-help">{list === "invoice" ? "Sipariş başına bir kayıt. Seçince siparişin Fatura alanı açılır."
        : "Paket başına bir kayıt. Seçince siparişin Paketler ve kargo alanındaki paket açılır."}</p>
      <ul className="today-work-list">{items.map(t => <WorkRow key={t.item.key + (t.kind === "tracking" ? t.item.pkg : "")} target={t}
        onOpen={target => { setList(null); onOpen(target); }}/>)}</ul>
    </Dialog>}
  </>;
}
