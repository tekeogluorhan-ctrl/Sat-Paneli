"use client";
// Kartın birim ve paket içeriği (#119): ürün yapısında sınıflandırılmışsa `?pick={"kind":"of"}` ile okunur. Satın alma satırı ve
// Stok ekle penceresi (kart satırından açıldığında da) aynı bilgiyi kullanır. Ayrı modül: döngüsel içe aktarma olmaz.
import { useEffect, useMemo, useState } from "react";
import type { PickOf } from "@/lib/commerce/product-picker";
import { usePanelClient } from "./panel-client";

/** Kartın birim ve paket içeriği (sınıflandırılmışsa). Satın alma satırında kayıtlı taslaktan gelen kartlar için. */
export function usePacks(ids: string[]) {
  const structure = usePanelClient().structure;
  const [packs, setPacks] = useState<Record<string, PickOf>>({});
  const key = useMemo(() => [...new Set(ids)].sort().join(","), [ids]);
  useEffect(() => {
    if (!structure || !key) return;
    let live = true;
    // Okunamazsa (ağ, yetki) kart sınıflandırılmamış sayılır: bekleme sonsuz sürmez, birim "adet" olur.
    for (const id of key.split(",")) if (!(id in packs)) structure.pick({kind: "of", product: id}).then(r => {
      if (live) setPacks(p => ({...p, [id]: r.ok ? r.body.of ?? null : null}));
    }, () => { if (live) setPacks(p => ({...p, [id]: null})); });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure, key]);
  return packs;
}
