"use client";
// Ürünler ve stok sayfa içi sekmeleri (#86, #98). Sekme adreste tutulur (`#urunler`, `#urunler/stok-plani`, `#urunler/tedarik`,
// `#urunler/satis-fiyatlari`);
// ayrıştırma `productTabFromHash` (lib/site-name.ts).
import { Boxes, FolderTree, Gauge, Repeat, Tags } from "lucide-react";
import type { ProductTab } from "@/lib/site-name";

const tabs: {id: ProductTab; label: string; icon: typeof Boxes}[] = [
  {id: "envanter", label: "Envanter", icon: Boxes}, {id: "stok-plani", label: "Stok planı", icon: Gauge}, {id: "tedarik", label: "Tedarik maliyeti", icon: Repeat},
  {id: "satis-fiyatlari", label: "Satış fiyatları", icon: Tags}, {id: "urun-yapisi", label: "Ürün Yapısı Bakımı", icon: FolderTree},
];
export const productTabHash = (tab: ProductTab) => "#urunler" + (tab === "envanter" ? "" : "/" + tab);

export function ProductTabs({tab}: {tab: ProductTab}) {
  return <nav className="product-tabs" aria-label="Ürünler ve stok bölümleri">
    {tabs.map(t => <a key={t.id} href={productTabHash(t.id)} className="product-tab" aria-current={t.id === tab ? "page" : undefined}>
      <t.icon size={16} aria-hidden="true"/>{t.label}</a>)}
  </nav>;
}
