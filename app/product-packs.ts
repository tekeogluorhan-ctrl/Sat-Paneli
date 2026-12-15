"use client";
// Kartın birim ve paket içeriği (#119): ürün yapısında sınıflandırılmışsa `?pick={"kind":"of"}` ile okunur. Satın alma satırı ve
// Stok ekle penceresi (kart satırından açıldığında da) aynı bilgiyi kullanır. Ayrı modül: döngüsel içe aktarma olmaz.
//
// Durumlar ayrıdır (#119 inceleme 7734588265): `loading` (okunuyor), `error` (ağ/503/yetki; yeniden denenebilir) ve `ok` (başarılı
// yanıt; `of: null` gerçekten sınıflandırılmamış kart, birim "adet"). Okuma bitmeden veya hata varken miktar girişi ve stok onayı
// kapalı kalır: birimi bilinmeyen miktar deftere yanlış birimle yazılmaz.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PickOf } from "@/lib/commerce/product-picker";
import { usePanelClient } from "./panel-client";

export type PackState = {status: "loading"} | {status: "error"} | {status: "ok"; of: PickOf};
/** Birim bilgisi: null → sınıflandırılmamış kart (adet). */
export type PackInfo = {unit: string; content: number} | null;
export const packInfo = (s: PackState | undefined): PackInfo | undefined =>
  s?.status === "ok" ? (s.of ? {unit: s.of.product.unit, content: s.of.product.content} : null) : undefined;

export function usePacks(ids: string[]) {
  const structure = usePanelClient().structure;
  const [packs, setPacks] = useState<Record<string, PackState>>({});
  const [attempt, setAttempt] = useState(0);
  const key = useMemo(() => [...new Set(ids)].sort().join(","), [ids]);
  useEffect(() => {
    if (!structure || !key) return;
    let live = true;
    for (const id of key.split(",")) {
      const cur = packs[id];
      if (cur && cur.status !== "loading") continue;
      structure.pick({kind: "of", product: id}).then(r => {
        if (live) setPacks(p => ({...p, [id]: r.ok ? {status: "ok", of: r.body.of ?? null} : {status: "error"}}));
      }, () => { if (live) setPacks(p => ({...p, [id]: {status: "error"}})); });
    }
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure, key, attempt]);
  /** Hata durumundaki kartı yeniden okur. */
  const retry = useCallback((id: string) => { setPacks(p => ({...p, [id]: {status: "loading"}})); setAttempt(a => a + 1); }, []);
  /** Ürün yapısı yoksa (istemci desteklemiyor) kart sınıflandırılmamış sayılır; aksi hâlde istenmemiş kart okunuyor durumundadır. */
  const state = useCallback((id: string): PackState => !structure ? {status: "ok", of: null} : packs[id] ?? {status: "loading"}, [structure, packs]);
  return {state, retry};
}
