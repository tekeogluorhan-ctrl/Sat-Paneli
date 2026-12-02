// Piyasa Analizi (#20): sağlayıcı tekliflerini ortak modele çevirme, eşleştirme ve sıralama.
// Bu dosya saf fonksiyonlardan oluşur; ağ isteği ve sır okuma market-search.ts içindedir.
// Tutarlar iki ondalık ölçekte tam sayı (kuruş). Bilinmeyen tutar null kalır, sıfır sayılmaz; fiyat üretilmez.

export type MarketSource = "trendyol" | "hepsiburada" | "n11" | "other";
export type ShippingKind = "free" | "paid" | "conditional" | "unknown";
export type ShippingInfo = {
  kind: ShippingKind;
  /** Kuruş. free için 0; conditional ve unknown için null. */
  amount: number | null;
  /** Koşullu ücretsiz kargoda sepet eşiği (kuruş). */
  threshold: number | null;
  /** Sağlayıcının kargo metni (gösterim için). */
  text: string | null;
};
export type OfferCondition = "new" | "used" | "refurbished";
export type OfferMatch = "exact" | "similar";
/** Sıralamadaki yeri: doğrulanmış toplam, kargo bilgisi eksik, başka para birimi, benzer, fiyatsız. */
export type OfferGroup = "verified" | "missing-shipping" | "other-currency" | "similar" | "no-price";
export type MarketOffer = {
  id: string;
  position: number;
  store: string;
  source: MarketSource;
  title: string;
  condition: OfferCondition;
  storage: string | null;
  pack: number;
  price: number | null;
  currency: string | null;
  shipping: ShippingInfo;
  total: number | null;
  links: { google: string | null; merchant: string | null };
  productId: string | null;
  match: OfferMatch;
  reason: string | null;
  group: OfferGroup;
};
export type MarketReference = { storage: string | null; pack: number; condition: OfferCondition; productId: string | null };
export type MarketResult = {
  query: string;
  kind: "text" | "barcode";
  provider: "serpapi-google-shopping";
  checkedAt: number;
  /** Karşılaştırma para birimi: Türkiye sonuçları TRY ile sıralanır. */
  currency: "TRY";
  reference: MarketReference;
  offers: MarketOffer[];
  winnerId: string | null;
};

export const marketCurrency = "TRY" as const;
const maxQuery = 120;

/** Kullanıcı sorgusunu doğrular: 2–120 karakter; 8–14 haneli sayı barkod sayılır. */
export function marketQuery(raw: unknown): { query: string; kind: "text" | "barcode" } | null {
  if (typeof raw !== "string") return null;
  const query = raw.normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (query.length < 2 || query.length > maxQuery) return null;
  return {query, kind: /^\d{8,14}$/.test(query) ? "barcode" : "text"};
}

type Bag = Record<string, unknown>;
const bag = (value: unknown): Bag | null => value && typeof value === "object" && !Array.isArray(value) ? value as Bag : null;
const str = (value: unknown) => typeof value === "string" && value.trim() ? value.trim().slice(0, 300) : null;
const lower = (value: string) => value.toLocaleLowerCase("tr-TR");

/** Yalnızca doğrulanabilen https bağlantıları gösterilir. */
export function safeLink(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password && url.hostname.includes(".") ? url.href : null;
  } catch { return null; }
}

const currencySigns: [RegExp, string][] = [[/₺|\btl\b|\btry\b/i, "TRY"], [/\$|\busd\b/i, "USD"], [/€|\beur\b/i, "EUR"], [/£|\bgbp\b/i, "GBP"]];
export function currencyOf(text: string | null): string | null {
  if (!text) return null;
  for (const [pattern, code] of currencySigns) if (pattern.test(text)) return code;
  return null;
}

/**
 * Metindeki ilk tutarı kuruşa çevirir: "₺1.234,56", "1.050 TL", "+₺29,99", "$5.88", "1,234.50".
 * Hem nokta hem virgül varsa sondaki ondalık ayırıcıdır. Tek ayırıcıda ardından tam üç hane geliyorsa binlik sayılır.
 */
export function parseAmount(text: string): number | null {
  const match = /\d[\d.,\s]*\d|\d/.exec(text.replace(/(\d)\s+(?=\d{3}\b)/g, "$1"));
  if (!match) return null;
  let raw = match[0].replace(/\s/g, "");
  const dot = raw.lastIndexOf("."), comma = raw.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) {
    const decimal = dot > comma ? "." : ",";
    raw = raw.split(decimal === "." ? "," : ".").join("");
    raw = raw.replace(decimal, ".");
  } else if (dot >= 0 || comma >= 0) {
    const sep = dot >= 0 ? "." : ",";
    const parts = raw.split(sep);
    const last = parts.at(-1)!;
    raw = parts.length > 2 || last.length === 3 ? parts.join("") : parts.slice(0, -1).join("") + "." + last;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
}

/** Para birimi işaretinin yanındaki tutar öncelikli; yoksa metindeki ilk sayı. */
function moneyIn(text: string): number | null {
  const near = /(₺|\$|€|£)\s*\d[\d.,]*|\d[\d.,]*\s*(?:₺|(?:tl|try|usd|eur|gbp)\b)/i.exec(text);
  return parseAmount(near ? near[0] : text);
}
const freeWords = /(ücretsiz|bedava)\s*(kargo|teslimat|gönderim)|(kargo|teslimat|gönderim)\s*(ücretsiz|bedava)|free\s+(delivery|shipping)/i;
const shippingWords = /kargo|teslimat|gönderim|delivery|shipping/i;
const thresholdWords = /(üzeri|üstü|ve\s+üzeri|\+|over|above|orders?\s+(of|over)|minimum|en\s+az)/i;

/**
 * Kargo metnini yorumlar. Eşikli ücretsiz kargo, ürün fiyatı eşiği aynı para biriminde karşılıyorsa ücretsiz sayılır;
 * aksi halde koşullu kalır ve toplam hesaplanmaz. Tutar ve kargo kelimesi birlikte yoksa kargo bilinmez.
 */
export function parseShipping(texts: (string | null)[], price: number | null, currency: string | null): ShippingInfo {
  const candidates = texts.filter((t): t is string => !!t && shippingWords.test(t));
  const text = candidates[0] ?? null;
  for (const t of candidates) {
    if (freeWords.test(t)) {
      if (thresholdWords.test(t) && /\d/.test(t)) {
        const threshold = moneyIn(t);
        const sameCurrency = (currencyOf(t) ?? currency) === currency;
        if (threshold !== null && price !== null && sameCurrency && price >= threshold) return {kind: "free", amount: 0, threshold, text: t};
        return {kind: "conditional", amount: null, threshold, text: t};
      }
      return {kind: "free", amount: 0, threshold: null, text: t};
    }
  }
  for (const t of candidates) {
    const amount = /\d/.test(t) ? moneyIn(t) : null;
    const code = currencyOf(t) ?? currency;
    if (amount !== null && code === currency) return {kind: "paid", amount, threshold: null, text: t};
  }
  return {kind: "unknown", amount: null, threshold: null, text};
}

const marketplaces: [RegExp, MarketSource][] = [[/trendyol/i, "trendyol"], [/hepsiburada/i, "hepsiburada"], [/(^|\W)n11(\W|$)|n11\.com/i, "n11"]];
export function marketSource(store: string): MarketSource {
  for (const [pattern, source] of marketplaces) if (pattern.test(store)) return source;
  return "other";
}

/** Başlıktaki depolama kapasiteleri (ör. "8GB 256GB" → "256GB+8GB"); RAM ve depolama birlikte imza olur. */
export function storageOf(title: string): string | null {
  const sizes = [...title.matchAll(/(\d+(?:[.,]\d+)?)\s?(gb|tb)\b/gi)].map(m => m[1].replace(",", ".") + m[2].toUpperCase());
  return sizes.length ? [...new Set(sizes)].sort().join("+") : null;
}
/** Paket adedi: "2'li", "3 lü", "6 adet", "4 paket", "2x"; belirtilmemişse 1. */
export function packOf(title: string): number {
  const text = lower(title);
  // Türkçe ekler (lı, lü) ASCII dışı olduğundan kelime sonu Unicode harf sınıfıyla denetlenir.
  const match = /(\d{1,3})\s*['’]?\s*(li|lı|lu|lü)(?![\p{L}\p{N}])/u.exec(text) ?? /(\d{1,3})\s*(adet|paket|kutu|pcs|pack)(?![\p{L}\p{N}])/u.exec(text) ??
    /\b(\d{1,2})\s*x\b(?!\s*\d)/.exec(text);
  const n = match ? Number(match[1]) : 1;
  return Number.isInteger(n) && n >= 1 && n <= 500 ? n : 1;
}
export function conditionOf(title: string, extra: string | null = null): OfferCondition {
  const text = lower([title, extra ?? ""].join(" "));
  if (/yenilenmiş|yenilenmis|refurbished|renewed/.test(text)) return "refurbished";
  if (/ikinci\s*el|2\.?\s*el\b|used|pre-owned|kullanılmış/.test(text)) return "used";
  return "new";
}

const tokenize = (text: string) => lower(text).normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(t => t.length >= 2);
/** Sorgudaki bütün anlamlı kelimeler başlıkta geçiyorsa model eşleşir (boşluksuz yazımlar da kabul edilir). */
function modelMatches(query: string, title: string) {
  const words = tokenize(query).filter(t => !/^(\d+(gb|tb)|li|lı|lu|lü|adet|paket)$/.test(t));
  const titleTokens = new Set(tokenize(title));
  const compact = tokenize(title).join("");
  return words.length > 0 && words.every(word => titleTokens.has(word) || compact.includes(word));
}

const conditionLabels: Record<OfferCondition, string> = {new: "Sıfır", used: "İkinci el", refurbished: "Yenilenmiş"};
export const conditionLabel = (condition: OfferCondition) => conditionLabels[condition];

type Draft = Omit<MarketOffer, "match" | "reason" | "group">;
/** SerpApi google_shopping shopping_results öğelerini ortak teklif modeline çevirir; fiyatı olmayan teklif fiyatsız kalır. */
export function serpOffers(results: unknown): Draft[] {
  const rows = Array.isArray(results) ? results : [];
  return rows.map(bag).filter((r): r is Bag => !!r).slice(0, 60).map((r, i): Draft => {
    const title = str(r.title) ?? "";
    const store = str(r.source) ?? "Bilinmeyen mağaza";
    const shown = str(r.price);
    const extracted = typeof r.extracted_price === "number" && Number.isFinite(r.extracted_price) && r.extracted_price >= 0
      ? Math.round(r.extracted_price * 100) : null;
    const currency = extracted === null ? null : currencyOf(shown);
    const extensions = Array.isArray(r.extensions) ? r.extensions.map(str).filter((e): e is string => !!e) : [];
    const shipping = parseShipping([str(r.delivery), ...extensions], extracted, currency);
    const total = extracted === null || shipping.amount === null ? null : extracted + shipping.amount;
    const position = typeof r.position === "number" ? r.position : i + 1;
    return {
      id: (str(r.product_id) ?? "p") + ":" + position, position, store, source: marketSource(store), title,
      condition: conditionOf(title, str(r.second_hand_condition)), storage: storageOf(title), pack: packOf(title),
      price: extracted, currency, shipping, total,
      links: {google: safeLink(r.product_link), merchant: safeLink(r.link)},
      productId: str(r.product_id),
    };
  });
}

function mostCommon<T>(values: T[]): T | null {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: T | null = null, count = 0;
  for (const [value, n] of counts) if (n > count) { best = value; count = n; }
  return best;
}

/**
 * Teklifleri eşleştirir ve sıralar. Kesin eşleşme: model (veya barkodda Google ürün kimliği), depolama, paket adedi
 * ve ürün durumu referansla aynı. Referans önce sorgudan, sorguda yoksa model eşleşen tekliflerin en sık görülen
 * değerinden gelir. Doğrulanmış toplam: kesin eşleşme, TRY, fiyat ve kargo biliniyor. Kazanan yalnızca bunlardan seçilir.
 */
export function compareOffers(query: string, kind: "text" | "barcode", drafts: Draft[]): { offers: MarketOffer[]; winnerId: string | null; reference: MarketReference } {
  const modelOk = (d: Draft) => kind === "barcode" ? !!d.productId : modelMatches(query, d.title);
  const candidates = drafts.filter(modelOk);
  const reference: MarketReference = {
    storage: storageOf(query) ?? mostCommon(candidates.map(d => d.storage)) ?? null,
    pack: /\d\s*['’]?\s*(li|lı|lu|lü|adet|paket)(?![\p{L}\p{N}])/iu.test(query) ? packOf(query) : mostCommon(candidates.map(d => d.pack)) ?? 1,
    condition: conditionOf(query),
    productId: kind === "barcode" ? mostCommon(candidates.map(d => d.productId)) : null,
  };
  const offers = drafts.map((d): MarketOffer => {
    let reason: string | null = null;
    if (!modelOk(d)) reason = kind === "barcode" ? "Ürün kimliği doğrulanamadı" : "Model eşleşmesi doğrulanamadı";
    else if (kind === "barcode" && d.productId !== reference.productId) reason = "Farklı ürün kaydı";
    else if (reference.storage && d.storage !== reference.storage) reason = d.storage ? "Farklı depolama kapasitesi" : "Depolama kapasitesi doğrulanamadı";
    else if (!reference.storage && d.storage) reason = "Depolama kapasitesi doğrulanamadı";
    else if (d.pack !== reference.pack) reason = "Farklı paket adedi";
    else if (d.condition !== reference.condition) reason = "Farklı ürün durumu";
    const match: OfferMatch = reason ? "similar" : "exact";
    const group: OfferGroup = d.price === null ? "no-price" : match === "similar" ? "similar"
      : d.currency !== marketCurrency ? "other-currency" : d.total === null ? "missing-shipping" : "verified";
    return {...d, match, reason, group};
  });
  const order: OfferGroup[] = ["verified", "missing-shipping", "other-currency", "similar", "no-price"];
  const byGroup = (a: MarketOffer, b: MarketOffer) => order.indexOf(a.group) - order.indexOf(b.group);
  const amount = (o: MarketOffer) => o.group === "verified" ? o.total! : o.group === "missing-shipping" ? o.price! : Infinity;
  offers.sort((a, b) => byGroup(a, b) || (a.group === "other-currency" ? (a.currency ?? "").localeCompare(b.currency ?? "") || a.price! - b.price! : 0) ||
    amount(a) - amount(b) || a.position - b.position);
  const winner = offers.find(o => o.group === "verified") ?? null;
  return {offers, winnerId: winner?.id ?? null, reference};
}
