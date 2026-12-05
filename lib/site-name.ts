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
