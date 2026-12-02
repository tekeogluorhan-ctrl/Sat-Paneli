// Piyasa Analizi sağlayıcı adaptörü: SerpApi Google Shopping (salt okunur).
// Anahtar yalnızca sunucuda, çağıran tarafından verilir; yanıtlara, hata mesajlarına veya loglara yazılmaz.
import { compareOffers, marketCurrency, serpOffers, type MarketResult } from "./market";

export type MarketErrorCode = "not_configured" | "provider_auth" | "quota" | "unavailable" | "timeout";
export class MarketError extends Error {
  constructor(message: string, readonly status: number, readonly code: MarketErrorCode) { super(message); }
}

const endpoint = "https://serpapi.com/search.json";
export const marketTimeoutMs = 12_000;
/** Türkiye ve Türkçe parametreleri sunucu tarafında sabittir; istemci değiştiremez. */
export function serpApiUrl(query: string, apiKey: string) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({engine: "google_shopping", q: query, gl: "tr", hl: "tr", google_domain: "google.com.tr", api_key: apiKey}).toString();
  return url;
}

const providerFailure = "Fiyat arama servisine şu an ulaşılamıyor. Biraz sonra yeniden deneyin.";
const noResults = /hasn'?t returned any results|no results|sonuç bulunamadı/i;
const outOfSearches = /run out of searches|throughput|rate limit|too many requests/i;

async function readError(response: Response) {
  const body = await response.json().catch(() => null) as {error?: unknown} | null;
  return typeof body?.error === "string" ? body.error : "";
}

/**
 * Sorguyu SerpApi'ye gönderir ve teklifleri karşılaştırılmış olarak döndürür.
 * Yapılandırılmamış anahtar, geçersiz anahtar, kota, süre aşımı ve servis kesintisi ayrı hatalardır; boş sonuç hata değildir.
 */
export async function searchMarket(query: string, kind: "text" | "barcode", options: {
  apiKey: string | undefined; fetch?: typeof fetch; now?: () => number; timeoutMs?: number;
}): Promise<MarketResult> {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) throw new MarketError("Fiyat arama sağlayıcısı henüz yapılandırılmadı. Yönetici SerpApi anahtarını Sites ortamına eklemeli.", 503, "not_configured");
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  let response: Response;
  try {
    response = await request(serpApiUrl(query, apiKey), {
      headers: {Accept: "application/json"}, signal: AbortSignal.timeout(options.timeoutMs ?? marketTimeoutMs),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
    throw timedOut
      ? new MarketError("Fiyat arama servisi zamanında yanıt vermedi. Biraz sonra yeniden deneyin.", 504, "timeout")
      : new MarketError(providerFailure, 503, "unavailable");
  }
  if (response.status === 401 || response.status === 403) {
    throw new MarketError("Fiyat arama sağlayıcısı anahtarı geçersiz veya yetkisiz. Yönetici anahtarı kontrol etmeli.", 502, "provider_auth");
  }
  if (response.status === 429) {
    throw new MarketError("Fiyat arama kotası doldu veya saatlik sınıra ulaşıldı. Daha sonra yeniden deneyin.", 429, "quota");
  }
  if (!response.ok) {
    const message = await readError(response);
    if (outOfSearches.test(message)) throw new MarketError("Fiyat arama kotası doldu veya saatlik sınıra ulaşıldı. Daha sonra yeniden deneyin.", 429, "quota");
    throw new MarketError(providerFailure, 503, "unavailable");
  }
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") throw new MarketError(providerFailure, 503, "unavailable");
  const error = typeof body.error === "string" ? body.error : "";
  if (error && !noResults.test(error)) {
    throw outOfSearches.test(error)
      ? new MarketError("Fiyat arama kotası doldu veya saatlik sınıra ulaşıldı. Daha sonra yeniden deneyin.", 429, "quota")
      : new MarketError(providerFailure, 503, "unavailable");
  }
  const metadata = body.search_metadata && typeof body.search_metadata === "object" ? body.search_metadata as Record<string, unknown> : {};
  const processed = typeof metadata.processed_at === "string" ? Date.parse(metadata.processed_at.replace(" UTC", "Z").replace(" ", "T")) : NaN;
  const compared = compareOffers(query, kind, error ? [] : serpOffers(body.shopping_results));
  return {
    query, kind, provider: "serpapi-google-shopping", currency: marketCurrency,
    checkedAt: Number.isFinite(processed) ? processed : now(),
    reference: compared.reference, modelCheck: compared.modelCheck, alternatives: compared.alternatives,
    offers: compared.offers, winnerId: compared.winnerId,
  };
}
