"use client";
// Shopify ilan başlığı (#120): standart ürün adını tek SKU'lu Shopify ürününe aktarma. Önce önizleme (hedef mağaza, Shopify
// ürün kimliği, fiziki SKU eşleşmesi, eski/yeni başlık), sonra açık onay. Onay anında sunucu önizlemeyi canlı veriden yeniden
// üretir; değiştiyse yazmaz, yeni önizleme gelir. Belirsiz yanıtta aynı işlem numarasıyla yalnız doğrulama yapılır.
import { useEffect, useState } from "react";
import { Info, RefreshCw, ShoppingBag } from "lucide-react";
import type { ListingPreview, ListingReply, ListingResult } from "@/lib/commerce/listing-title";
import { ChannelMark, Dialog } from "./panel-ui";
import { usePanelClient, type ListingClient } from "./panel-client";

const uuid = () => crypto.randomUUID();
type Outcome = {tone: "success" | "warning" | "info"; text: string} | null;

export function ListingTitleButton({product, label}: {product: string; label: string}) {
  const client = usePanelClient().listingTitles;
  const [open, setOpen] = useState(false);
  if (!client) return null;
  return <>
    <button className="text-btn" type="button" onClick={() => setOpen(true)} aria-label={label + " için Shopify başlığı"}>
      <ShoppingBag size={14} aria-hidden="true"/> Shopify başlığı</button>
    {open && <ListingTitleDialog client={client} product={product} close={() => setOpen(false)}/>}
  </>;
}

function ListingTitleDialog({client, product, close}: {client: ListingClient; product: string; close: () => void}) {
  const [info, setInfo] = useState<ListingReply | null>(null);
  const [account, setAccount] = useState("");
  const [preview, setPreview] = useState<ListingPreview | null>(null);
  const [requestId, setRequestId] = useState(uuid);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [result, setResult] = useState<ListingResult | null>(null);
  const [retry, setRetry] = useState(false);

  useEffect(() => {
    let live = true;
    client.read(product).then(r => {
      if (!live) return;
      if (!r.ok) { setError(r.body.error ?? "Shopify başlık bilgisi okunamadı."); return; }
      setInfo(r.body);
      setAccount(r.body.stores?.[0]?.account ?? "");
    }, () => { if (live) setError("Shopify başlık bilgisi okunamadı."); });
    return () => { live = false; };
  }, [client, product]);

  const fresh = (p: ListingPreview) => { setPreview(p); setRequestId(uuid()); setRetry(false); };
  async function runPreview() {
    setBusy(true); setError(""); setOutcome(null); setResult(null); setPreview(null);
    try {
      const r = await client.act({action: "preview", product, account});
      if (r.body.preview) fresh(r.body.preview);
      else if (r.body.pending) setOutcome({tone: "info", text: r.body.error ?? ""});
      else setError(r.body.error ?? "Önizleme hazırlanamadı.");
    } catch { setError("Shopify'a ulaşılamadı; önizleme hazırlanamadı."); }
    finally { setBusy(false); }
  }
  async function apply() {
    if (!preview) return;
    setBusy(true); setError(""); setOutcome(null);
    try {
      const r = await client.act({action: "apply", product, account, token: preview.token, requestId});
      if (r.body.result) {
        setResult(r.body.result); setPreview(null); setRetry(false);
        setOutcome({tone: "success", text: (r.body.result.kind === "create" ? "Taslak ürün oluşturuldu." : "Başlık güncellendi.") +
          (r.body.repeated ? " Bu işlem daha önce tamamlanmıştı; tekrar gönderilmedi." : "")});
      } else if (r.body.stale && r.body.preview) {
        fresh(r.body.preview);
        setOutcome({tone: "warning", text: r.body.error ?? "Önizleme değişti."});
      } else if (r.body.pending) {
        setRetry(true);
        setOutcome({tone: "info", text: r.body.error ?? ""});
      } else {
        setError(r.body.error ?? "Shopify işlemi tamamlanamadı; başlık değişmedi.");
        // Belirsiz taslak yanıtında (5xx) aynı işlem numarasıyla tekrar deneme yalnız doğrular veya SKU'yu tamamlar; yeni ürün
        // açmaz. Başlık güncellemesinde ve kesin retlerde önizleme kapanır: güncel durum yeniden önizlenir.
        if (preview.kind === "create" && r.status >= 500) setRetry(true); else setPreview(null);
      }
    } catch {
      if (preview.kind === "create") { setRetry(true); setError("Shopify yanıtı alınamadı. Aynı işlemi tekrar deneyin; sonuç doğrulanmadan ikinci kez gönderilmez."); }
      else { setPreview(null); setError("Shopify yanıtı alınamadı; başlığın güncellenip güncellenmediğini görmek için yeniden önizleyin."); }
    } finally { setBusy(false); }
  }

  const card = info?.card, stores = info?.stores ?? [];
  return <Dialog title="Shopify ilan başlığı" onClose={close} freeze={busy} channel="shopify">
    <div className="listing-title">
      {!info && !error && <p role="status">Okunuyor…</p>}
      {card && <p className="dialog-help">Kart <b>{card.name}</b> · SKU <b className="mono">{card.sku || "—"}</b></p>}
      {card?.problem && <p className="notice warning" role="alert">{card.problem}</p>}
      {card && !card.problem && !stores.length && <p className="notice info"><Info size={16} aria-hidden="true"/>Bağlı Shopify mağazası yok. Bağlantılar ekranından Shopify mağazası ekleyin.</p>}
      {card?.standardName && !!stores.length && <>
        <label className="field">Hedef Shopify mağazası
          <select value={account} disabled={busy} onChange={e => { setAccount(e.target.value); setPreview(null); setOutcome(null); setResult(null); }}>
            {stores.map(s => <option key={s.account} value={s.account}>{s.account}</option>)}
          </select></label>
        <p className="dialog-help">Standart ad: <b>{card.standardName}</b></p>
        {!client.live && <p className="notice info"><Info size={16} aria-hidden="true"/>{"Örnek mağaza: Shopify'a istek gönderilmez, işlem bu tarayıcıda örneklenir."}</p>}
        {!preview && !result && <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close} disabled={busy}>Vazgeç</button>
          <button className="btn primary" type="button" onClick={() => void runPreview()} disabled={busy || !account}>Önizle</button></div>}
      </>}
      {outcome && <p className={"notice " + outcome.tone} role={outcome.tone === "success" ? "status" : "alert"}>{outcome.text}</p>}
      {error && <p className="notice warning" role="alert">{error}</p>}
      {preview && <PreviewView p={preview}/>}
      {preview && <div className="dialog-actions">
        <button className="btn subtle" type="button" onClick={close} disabled={busy}>Vazgeç</button>
        {retry ? <button className="btn primary" type="button" onClick={() => void apply()} disabled={busy}><RefreshCw size={15} aria-hidden="true"/> Tekrar dene</button>
          : <button className="btn primary" type="button" onClick={() => void apply()} disabled={busy || (preview.kind === "update" && preview.unchanged)}>
            {preview.kind === "update" ? "Başlığı güncelle" : "Taslak ürün oluştur"}</button>}
      </div>}
      {result && <dl className="listing-values" aria-label="Shopify sonucu">
        <div><dt>Mağaza</dt><dd>{result.account}</dd></div>
        <div><dt>Shopify ürün kimliği</dt><dd className="mono">{result.productId}</dd></div>
        <div><dt>{"Shopify'daki başlık"}</dt><dd>{result.title}</dd></div>
        <div><dt>Durum</dt><dd>{result.status === "DRAFT" ? "Taslak (yayımlanmadı)" : result.status || "—"}</dd></div>
      </dl>}
      {result && <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Kapat</button></div>}
    </div>
  </Dialog>;
}

function PreviewView({p}: {p: ListingPreview}) {
  return <section aria-label="Önizleme">
    <dl className="listing-values">
      <div><dt>Hedef mağaza</dt><dd><ChannelMark channel="shopify" small/> {p.account}</dd></div>
      <div><dt>İşlem</dt><dd>{p.kind === "update" ? "Mevcut ürünün yalnız başlığı güncellenir" : "Yeni taslak ürün oluşturulur"}</dd></div>
      <div><dt>Shopify ürün kimliği</dt><dd className="mono">{p.kind === "update" ? p.productId : "Yeni (oluşturulunca atanır)"}</dd></div>
      <div><dt>Fiziki SKU eşleşmesi</dt><dd>{p.kind === "update"
        ? <>Kart <span className="mono">{p.sku}</span> = Shopify varyantı <span className="mono">{p.variantSku}</span></>
        : <>Mağazada <span className="mono">{p.sku}</span> yok; taslağın tek varyantına bu SKU yazılır</>}</dd></div>
      <div><dt>Mevcut başlık</dt><dd>{p.kind === "update" ? p.oldTitle : "—"}</dd></div>
      <div><dt>Yeni başlık</dt><dd><b>{p.newTitle}</b></dd></div>
    </dl>
    {p.kind === "update" && p.unchanged && <p className="notice info"><Info size={16} aria-hidden="true"/>Shopify başlığı zaten standart adla aynı; güncellenecek bir şey yok.</p>}
    <p className="dialog-help">{p.kind === "update" ? "Onaydan sonra yalnız ürün başlığı değişir. Stok, fiyat, varyant ve yayın durumu değişmez."
      : "Ürün taslak (DRAFT) açılır ve yayımlanmaz. Fiyat ve stok girilmez; yayın mevcut kurallarla ayrıca yapılır."}</p>
  </section>;
}
