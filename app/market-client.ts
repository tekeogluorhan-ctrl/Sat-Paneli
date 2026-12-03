// Piyasa Analizi'nin canlı istemcisi: SerpApi aramasını yapan `/api/market` ve oturumdaki kullanıcının kârlılık
// kayıtlarını okuyan `/api/profits`. Yalnızca panel (`app/dashboard.tsx`) kullanır; statik demo (#35) bu modülü içe
// aktarmaz, bu yüzden demo paketinde canlı istek kodu bulunmaz.
import type { MarketResult } from "@/lib/commerce/market";
import type { ProfitRecord } from "@/lib/commerce/profit";

export type MarketReply = { result?: MarketResult; error?: string; code?: string };
export type MarketClient = {
  /** Canlı arama; `ok` yanıtın HTTP durumudur. Ağ hatasında promise reddedilir. */
  search: (query: string, signal: AbortSignal) => Promise<{ ok: boolean; reply: MarketReply | null }>;
  /** Oturumdaki kullanıcının kârlılık kayıtları; yanıt geçersizse hata mesajıyla reddeder. */
  records: () => Promise<ProfitRecord[]>;
};

export const marketClient: MarketClient = {
  async search(query, signal) {
    const response = await fetch("/api/market", {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({query}), signal, cache: "no-store"});
    const reply = await response.json().catch(() => null) as MarketReply | null;
    return {ok: response.ok, reply};
  },
  async records() {
    const response = await fetch("/api/profits", {cache: "no-store"});
    const reply = await response.json().catch(() => null) as {records?: ProfitRecord[]; error?: string} | null;
    if (!response.ok || !Array.isArray(reply?.records)) throw new Error(reply?.error || "Kârlılık kayıtları yüklenemedi.");
    return reply.records;
  },
};
