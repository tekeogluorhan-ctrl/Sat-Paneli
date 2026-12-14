export const siteName = "Ticaret Entegre Paneli";
export const siteUrl = "https://kanal-atlasi.seasonalpiano4.chatgpt.site";
/** ChatGPT girişinden sonra panelin açılacağı bölümün adresi (ör. Piyasa Analizi → /?view=piyasa). */
export const signInUrl = (view: string) => new URL("/?view=" + encodeURIComponent(view), siteUrl).href;
/** Adresteki bölüm: önce #bölüm, yoksa ?view=; izinli bölümlerden değilse null. */
export function viewFromLocation(hash: string, search: string, allowed: readonly string[]): string | null {
  // Alt yol ve sorgu yok sayılır: `#yonetim/nakit?…` Yönetim Raporu'nu açar (#68).
  const view = hash.slice(1).split(/[/?]/)[0] || new URLSearchParams(search).get("view");
  return view && allowed.includes(view) ? view : null;
}
/** Ürünler ve stok sayfa içi sekmeleri (#86, #98): `#urunler` Envanter, `#urunler/stok-plani`, `#urunler/tedarik`, `#urunler/satis-fiyatlari`, `#urunler/urun-yapisi` (#118). */
export const productTabs = ["envanter", "stok-plani", "tedarik", "satis-fiyatlari", "urun-yapisi"] as const;
export type ProductTab = (typeof productTabs)[number];
export function productTabFromHash(hash: string): ProductTab {
  const [view, sub] = hash.replace(/^#/, "").split("?")[0].split("/");
  return view === "urunler" && (productTabs as readonly string[]).includes(sub) ? sub as ProductTab : "envanter";
}
