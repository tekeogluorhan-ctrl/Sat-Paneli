// Yönetim Raporu gezinmesi (#68): görünümler üç başlıkta toplanır; seçili görünüm adreste `#yonetim/<görünüm>` olarak tutulur.
// Sunucu kodu içermez; ayrıştırma saf işlevdir ve testlerde doğrudan çağrılır.
import type { ManagementView } from "./report-data";

export const viewGroups: readonly {id: string; label: string; views: readonly (readonly [ManagementView, string])[]}[] = [
  {id: "kar", label: "Kâr", views: [["karlilik", "Kârlılık"], ["satirlar", "Satış satırları"], ["donemler", "Dönemler"]]},
  {id: "urun", label: "Ürün ve kanal", views: [["kanallar", "Kanallar"], ["iadeler", "İadeler"]]},
  {id: "para", label: "Para", views: [["isletme", "İşletme"], ["nakit", "Nakit"], ["hakedis", "Hakediş"]]},
];
export const managementViews: readonly ManagementView[] = viewGroups.flatMap(g => g.views.map(([id]) => id));
export const viewLabel = (view: ManagementView) => viewGroups.flatMap(g => g.views).find(([id]) => id === view)?.[1] ?? view;

/**
 * Adresteki Yönetim Raporu görünümü. `#yonetim` ve bilinmeyen görünüm Kârlılık'tır; adres Yönetim Raporu'na ait değilse null
 * (ör. `#ozet`). Sorgu kısmı (`?…`) yok sayılır.
 */
export function viewFromHash(hash: string): ManagementView | null {
  const [page, view] = hash.replace(/^#/, "").split("?")[0].split("/");
  if (page !== "yonetim") return null;
  return managementViews.find(v => v === view) ?? "karlilik";
}
/** Görünümün adresi (başında `#` yok): `yonetim/nakit`. */
export const viewHash = (view: ManagementView) => "yonetim/" + view;
