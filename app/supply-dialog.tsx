"use client";
// Tedarik bilgisi penceresi (#86): güncel tedarik fiyatı (#56) ve tedarik süresi (#71) tek pencereden. Fiziki envanter
// kartının "Diğer" menüsü ve Stok planı'ndaki tedarik düğmesi bu pencereyi açar. Kayıt mevcut iki komutla yapılır
// (`set-replacement`, `set-lead-time`); yalnız değişen alan gönderilir, yeni uç veya şema yoktur.
import { useState, type FormEvent } from "react";
import { CircleAlert } from "lucide-react";
import { reorderSafetyDays } from "@/lib/commerce/insights";
import { money, parseMinor } from "@/lib/commerce/profit";
import { Dialog } from "./panel-ui";

/** Pencerenin açıldığı andaki kart; `revision` açılış revizyonudur (#86 inceleme 7579081739). */
export type SupplyTarget = {id: string; name: string; sku: string; unitCost: number | null; replacementCost?: number | null; leadDays?: number | null;
  revision?: string};
export type SupplyChange = {replacementCost?: number | null; leadDays?: number | null};
export type SupplyCommand =
  | {action: "set-replacement"; id: string; revision: string; replacementCost: number | null}
  | {action: "set-lead-time"; id: string; revision: string; leadDays: number | null};
/** Tek komutu kaydeder ve kartın yeni revizyonunu döndürür; eşzamanlı değişiklikte (409) hata atar. */
export type SaveSupply = (command: SupplyCommand) => Promise<string>;
/**
 * Tedarik yazması yanıtından bu yazmanın revizyonu (#86 inceleme 7580735789). Yanıttaki panel yazmadan sonra ayrıca okunur
 * ve araya başka oturumun yazması girmiş olabilir; panelden revizyon alınmaz. Alan yoksa güvenli tarafta kalınır (hata).
 */
export function writtenRevision(reply: {revision?: string}) {
  if (!reply.revision) throw new Error("Kayıt doğrulanamadı. Pencereyi kapatıp güncel bilgiyle yeniden açın.");
  return reply.revision;
}
/** Formun karşılaştırıldığı kayıt: açılış değerleri ve revizyonu; her başarılı adımdan sonra o adımın sonucuyla ilerler. */
export type SupplyBase = {revision: string; replacementCost: number | null; leadDays: number | null};

/**
 * Değişen alanları mevcut iki komutla sırayla yazar (#86 inceleme 7579081739). İlk yazma pencerenin açılış revizyonunu,
 * ikinci yazma ilk yanıtın yeni revizyonunu kullanır; araya başka oturumun değişikliği girerse sunucu 409 ile reddeder ve
 * değişiklik ezilmez. Her başarılı adım `step` ile bildirilir; ikinci adım başarısızsa yeniden denemede yalnız o adım,
 * ilk yanıtın revizyonuyla gönderilir.
 */
export async function writeSupply(id: string, base: SupplyBase, change: SupplyChange, save: SaveSupply, step: (next: SupplyBase) => void): Promise<SupplyBase> {
  let current = base, saved = false;
  if (change.replacementCost !== undefined) {
    const revision = await save({action: "set-replacement", id, revision: current.revision, replacementCost: change.replacementCost});
    current = {...current, revision, replacementCost: change.replacementCost}; saved = true; step(current);
  }
  if (change.leadDays !== undefined) {
    try {
      const revision = await save({action: "set-lead-time", id, revision: current.revision, leadDays: change.leadDays});
      current = {...current, revision, leadDays: change.leadDays}; step(current);
    } catch (e) {
      throw saved ? new Error("Tedarik fiyatı kaydedildi; tedarik süresi kaydedilemedi. " + (e instanceof Error ? e.message : "")) : e;
    }
  }
  return current;
}

const priceText = (n: number | null | undefined) => n == null ? "" : (n / 100).toLocaleString("tr-TR", {minimumFractionDigits: 2, useGrouping: false});

/** Formdaki iki alanı doğrular ve yalnız değişenleri döndürür; hata metni veya değişiklik. Boş alan kaydı siler. */
export function supplyChange(item: Pick<SupplyTarget, "replacementCost" | "leadDays">, price: string, days: string): {error: string} | {change: SupplyChange} {
  const p = price.trim(), d = days.trim();
  const replacementCost = p ? parseMinor(p) : null;
  if (p && (replacementCost === null || replacementCost <= 0)) return {error: "Tedarik fiyatını 320,00 biçiminde girin veya alanı boşaltın."};
  const leadDays = d ? Number(d) : null;
  if (d && (!/^\d{1,3}$/.test(d) || leadDays! < 1 || leadDays! > 180)) return {error: "Tedarik süresini 1 ile 180 gün arasında tam sayı olarak girin veya alanı boşaltın."};
  const change: SupplyChange = {};
  if (replacementCost !== (item.replacementCost ?? null)) change.replacementCost = replacementCost;
  if (leadDays !== (item.leadDays ?? null)) change.leadDays = leadDays;
  return {change};
}

export function SupplyDialog({item, close, save}: {item: SupplyTarget; close: () => void; save: SaveSupply}) {
  const [price, setPrice] = useState(priceText(item.replacementCost));
  const [days, setDays] = useState(item.leadDays == null ? "" : String(item.leadDays));
  const [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  // Açılış kaydı: panel arka planda yenilense de form bu revizyonla yazar; başka oturumun değişikliği 409 ile görünür.
  const [base, setBase] = useState<SupplyBase | null>(() => item.revision ? {revision: item.revision,
    replacementCost: item.replacementCost ?? null, leadDays: item.leadDays ?? null} : null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!base) { setProblem("Ürün kaydı bulunamadı. Sayfayı yenileyin."); return; }
    const result = supplyChange(base, price, days);
    if ("error" in result) { setProblem(result.error); return; }
    if (!Object.keys(result.change).length) { close(); return; }
    setBusy(true); setProblem("");
    try { await writeSupply(item.id, base, result.change, save, setBase); close(); }
    catch (err) { setProblem(err instanceof Error ? err.message : "Tedarik bilgisi kaydedilemedi."); }
    finally { setBusy(false); }
  }
  const edit = (set: (v: string) => void) => (e: {target: {value: string}}) => { set(e.target.value); setProblem(""); };
  return <Dialog title="Tedarik bilgisi" onClose={close} freeze={busy}><form onSubmit={submit}>
    <p className="dialog-help">{item.name} · <span className="mono">{item.sku}</span> · Kayıtlı birim alış maliyeti {item.unitCost === null ? "girilmedi" : money(item.unitCost, "TRY")}</p>
    <label className="field">Güncel tedarik fiyatı (KDV hariç, TRY)<input name="replacement" inputMode="decimal" value={price} onChange={edit(setPrice)}/></label>
    <p className="dialog-help">Ürünü bugün yeniden alsanız ödeyeceğiniz birim fiyat. Tedarik maliyeti sekmesinde stok değeri ve ilan kârı iki esasla gösterilir; kayıtlı alış maliyeti, adet ve satışlar değişmez.</p>
    <label className="field">Tedarik süresi (gün)<input name="lead" inputMode="numeric" value={days} onChange={edit(setDays)}/></label>
    <p className="dialog-help">Siparişi verdiğiniz günden ürünün depoya girdiği güne kadar geçen süre. Sipariş önerisi bu süre ve {reorderSafetyDays} günlük güvenlik payıyla hesaplanır.</p>
    <p className="dialog-help">Boşalttığınız alanın kaydı silinir.</p>
    {problem && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{problem}</p>}
    <div className="dialog-actions">
      <button className="btn subtle" type="button" disabled={busy} onClick={close}>Vazgeç</button>
      <button className="btn primary" type="submit" disabled={busy}>{busy ? "Kaydediliyor…" : "Kaydet"}</button></div>
  </form></Dialog>;
}
