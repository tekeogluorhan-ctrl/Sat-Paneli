// Piyasa Analizi'nin canlı istemcisi: SerpApi aramasını yapan `/api/market` ve oturumdaki kullanıcının kârlılık
// kayıtlarını okuyan `/api/profits`. Yalnızca panel (`app/dashboard.tsx`) kullanır; statik demo (#35) bu modülü içe
// aktarmaz, bu yüzden demo paketinde canlı istek kodu bulunmaz.
import type { MarketResult } from "@/lib/commerce/market";
import type { MarketCheck, ProfitRecord } from "@/lib/commerce/profit";

/** check (#98): kartın saklanan son piyasa özeti; yalnız fiziki karta bağlı aramada gelir (hata yanıtında da önceki özet). */
export type MarketReply = { result?: MarketResult; check?: MarketCheck | null; error?: string; code?: string };
/** #127: maliyet kayıtlarını görme yetkisi olmayan üyeye öneri kartında gösterilen açıklama. */
export const restrictedRecords = "Birim kâr ve önerilen fiyat, Fiyat ve maliyet planındaki alış ve gider kayıtlarını kullanır; bu kayıtları görme yetkiniz yok. Piyasa karşılaştırması aşağıda.";
export type MarketClient = {
  /** Canlı arama; `ok` yanıtın HTTP durumudur. Ağ hatasında promise reddedilir. */
  search: (query: string, signal: AbortSignal, productId?: string) => Promise<{ ok: boolean; reply: MarketReply | null }>;
  /** Satış fiyatları (#98): kartın kendi sorgusuyla yalnız o ürünü yeniler. */
  refresh: (productId: string, signal: AbortSignal) => Promise<{ ok: boolean; reply: MarketReply | null }>;
  /** Satış fiyatları (#98): saklanan özetler; sağlayıcıya istek gitmez. Geçersiz yanıtta hata mesajıyla reddeder. */
  checks: () => Promise<MarketCheck[]>;
  /** Oturumdaki kullanıcının kârlılık kayıtları; yanıt geçersizse hata mesajıyla reddeder. */
  records: () => Promise<ProfitRecord[]>;
};

async function post(body: unknown, signal: AbortSignal) {
  const response = await fetch("/api/market", {method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body), signal, cache: "no-store"});
  const reply = await response.json().catch(() => null) as MarketReply | null;
  return {ok: response.ok, reply};
}

export const marketClient: MarketClient = {
  search: (query, signal, productId) => post(productId ? {query, productId} : {query}, signal),
  refresh: (productId, signal) => post({productId}, signal),
  async checks() {
    const response = await fetch("/api/market", {cache: "no-store"});
    const reply = await response.json().catch(() => null) as {checks?: MarketCheck[]; error?: string} | null;
    if (!response.ok || !Array.isArray(reply?.checks)) throw new Error(reply?.error || "Piyasa özetleri yüklenemedi.");
    return reply.checks;
  },
  async records() {
    const response = await fetch("/api/profits", {cache: "no-store"});
    const reply = await response.json().catch(() => null) as {records?: ProfitRecord[]; error?: string; restricted?: boolean} | null;
    if (!response.ok || !Array.isArray(reply?.records)) throw new Error(reply?.error || "Kârlılık kayıtları yüklenemedi.");
    // #127: yalnız Piyasa Analizi yetkisi: maliyet kaydı gelmez; öneri birim kâr hesaplamaz, piyasa karşılaştırması gösterilir.
    if (reply.restricted) throw new Error(restrictedRecords);
    return reply.records;
  },
};
