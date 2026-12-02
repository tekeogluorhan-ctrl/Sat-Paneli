// Piyasa Analizi (#20): sağlayıcı tekliflerini ortak modele çevirme, eşleştirme ve sıralama.
// Bu dosya saf fonksiyonlardan oluşur; ağ isteği ve sır okuma market-search.ts içindedir.
// Tutarlar iki ondalık ölçekte tam sayı (kuruş). Bilinmeyen tutar null kalır, sıfır sayılmaz; fiyat üretilmez.
import { money } from "./profit";

export type MarketSource = "trendyol" | "hepsiburada" | "n11" | "other";
export type ShippingKind = "free" | "paid" | "conditional" | "unknown";
export type ShippingInfo = {
  kind: ShippingKind;
  /** Kuruş. free için 0; conditional ve unknown için null. */
  amount: number | null;
  /** Koşullu ücretsiz kargoda sepet eşiği (kuruş). */
  threshold: number | null;
  /** Ücretin veya eşiğin metinde açıkça yazan para birimi; yazmıyorsa null. */
  currency: string | null;
  /** Sağlayıcının kargo metni (gösterim için). */
  text: string | null;
};
export type OfferCondition = "new" | "used" | "refurbished";
export type OfferMatch = "exact" | "similar";
/** Sıralamadaki yeri: doğrulanmış toplam, kargo bilgisi eksik, başka para birimi, para birimi belirsiz, benzer, fiyatsız. */
export type OfferGroup = "verified" | "missing-shipping" | "other-currency" | "unknown-currency" | "similar" | "no-price";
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
  /** Fiyat metninde açıkça yazan para birimi; yazmıyorsa null ve tutar karşılaştırılmaz. */
  currency: string | null;
  /** Sağlayıcının özgün fiyat metni (para birimi belirsizse olduğu gibi gösterilir). */
  priceText: string | null;
  shipping: ShippingInfo;
  total: number | null;
  links: { google: string | null; merchant: string | null };
  productId: string | null;
  /** Başlık ve eklerde geçen 8–14 haneli barkodlar. */
  barcodes: string[];
  match: OfferMatch;
  reason: string | null;
  group: OfferGroup;
};
export type MarketReference = { storage: string | null; pack: number; condition: OfferCondition; productId: string | null };
/**
 * verified: sorgudaki model kodu veya barkod tekliflerde doğrulandı. generic: sorguda model kodu yok; farklı marka ve
 * modeller aynı ürün sayılmaz. barcode-unverified: barkod hiçbir teklifte geçmiyor.
 */
export type ModelCheck = "verified" | "generic" | "barcode-unverified";
/** Kullanıcının seçebileceği daha dar arama (ör. "iPhone 15 128GB Pro"). */
export type MarketAlternative = { query: string; count: number };
export type MarketResult = {
  query: string;
  kind: "text" | "barcode";
  provider: "serpapi-google-shopping";
  checkedAt: number;
  /** Karşılaştırma para birimi: Türkiye sonuçları TRY ile sıralanır. */
  currency: "TRY";
  reference: MarketReference;
  modelCheck: ModelCheck;
  alternatives: MarketAlternative[];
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

// Kısaltmalar harfe bitişik olmamalı ("1.050TL" geçerli); \b Türkçe harflerde çalışmadığı için Unicode sınıfı kullanılır.
const currencySigns: [RegExp, string][] = [
  [/₺|(?<!\p{L})(?:tl|try)(?!\p{L})/iu, "TRY"], [/\$|(?<!\p{L})usd(?!\p{L})/iu, "USD"],
  [/€|(?<!\p{L})eur(?!\p{L})/iu, "EUR"], [/£|(?<!\p{L})gbp(?!\p{L})/iu, "GBP"]];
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

type Money = { amount: number; currency: string };
const moneyPattern = /([₺$€£])\s*(\d[\d.,]*)|(\d[\d.,]*)\s*(₺|(?:tl|try|usd|eur|gbp)(?![\p{L}\p{N}]))/iu;
/** Yalnızca para birimi işaretiyle birlikte yazılmış tutarı okur; "3 gün" gibi işaretsiz sayılar tutar sayılmaz. */
function moneyIn(text: string): Money | null {
  const m = moneyPattern.exec(text);
  if (!m) return null;
  const amount = parseAmount(m[2] ?? m[3]);
  const currency = currencyOf(m[1] ?? m[4]);
  return amount === null || !currency ? null : {amount, currency};
}
const freeWords = /(ücretsiz|bedava)\s*(kargo|teslimat|gönderim)|(kargo|teslimat|gönderim)\s*(ücretsiz|bedava)|free\s+(delivery|shipping)/i;
const shippingWords = /kargo|teslimat|gönderim|delivery|shipping/i;
// "+₺29,99" ücret yazımıdır; "500 TL+" gibi sonda kalan artı eşik sayılır.
const thresholdWords = /(üzeri|üstü|over|above|orders?\s+(of|over)|minimum|en\s+az|\+(?!\s*[₺$€£\d]))/i;
// Üyelik, kupon veya kampanya şartı satıcıdan doğrulanamaz.
const conditionWords = /üye|plus|premium|prime|elite|kupon|kod\s*ile|ilk\s+sipariş|seçili|kampanya|koşul|member|subscription|abone|uygulama|(?<!\p{L})app(?!\p{L})/iu;

/**
 * Kargo metnini yorumlar. Ücret yalnızca kargo metninde para birimiyle açıkça yazılmışsa ve teklifle aynı para
 * birimindeyse kabul edilir; süre ("3 gün içinde teslimat") veya işaretsiz sayı ücret sayılmaz. Eşikli ücretsiz kargo,
 * ürün fiyatı aynı para birimindeki eşiği karşılıyorsa ücretsizdir. Üyelik, kupon gibi şartlar koşullu kalır.
 */
export function parseShipping(texts: (string | null)[], price: number | null, currency: string | null): ShippingInfo {
  const candidates = texts.filter((t): t is string => !!t && shippingWords.test(t));
  const text = candidates[0] ?? null;
  for (const t of candidates) {
    if (!freeWords.test(t)) continue;
    const limit = thresholdWords.test(t) ? moneyIn(t) : null;
    const hasThreshold = thresholdWords.test(t) && /\d/.test(t);
    const threshold = limit?.amount ?? null, limitCurrency = limit?.currency ?? null;
    if (conditionWords.test(t)) return {kind: "conditional", amount: null, threshold, currency: limitCurrency, text: t};
    if (hasThreshold) {
      if (limit && price !== null && limit.currency === currency && price >= limit.amount) return {kind: "free", amount: 0, threshold, currency, text: t};
      return {kind: "conditional", amount: null, threshold, currency: limitCurrency, text: t};
    }
    return {kind: "free", amount: 0, threshold: null, currency, text: t};
  }
  for (const t of candidates) {
    // Eşiğe veya şarta bağlı ücret doğrulanamaz.
    if (thresholdWords.test(t) || conditionWords.test(t)) continue;
    const fee = moneyIn(t);
    if (fee && currency && fee.currency === currency) {
      return fee.amount === 0 ? {kind: "free", amount: 0, threshold: null, currency, text: t} : {kind: "paid", amount: fee.amount, threshold: null, currency, text: t};
    }
  }
  return {kind: "unknown", amount: null, threshold: null, currency: null, text};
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

// Model karşılaştırmasında kapasite, paket ve ölçü (W, inç, kg, yıl…) yok sayılır; bunlar ayrı denetlenir.
const storagePattern = /\d+(?:[.,]\d+)?\s?(?:gb|tb)(?![\p{L}\p{N}])/giu;
const packPattern = /\d{1,3}\s*['’]?\s*(?:li|lı|lu|lü|adet|paket|kutu|pcs|pack)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])\d{1,2}\s*x(?![\p{L}\p{N}])/giu;
const specPattern = /\d+(?:[.,]\d+)?\s*(?:mb|mp|mah|wh|w|watt|hz|khz|ghz|inç|inc|inch|"|''|″|cm|mm|m|km|g|gr|gram|kg|mg|ml|cl|l|lt|litre|v|volt|bar|rpm|dpi|yıl|ay|gün|saat|dk|parça|°c?|derece)(?![\p{L}\p{N}])|%\s*\d+/giu;
const fold: Record<string, string> = {ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u"};
// Model/varyant kelimeleri: sorguda yoksa başlıktaki varlığı farklı ürün demektir (iPhone 15 ≠ iPhone 15 Pro).
const variantWords = new Set(["pro", "max", "plus", "ultra", "mini", "lite", "air", "se", "fe", "neo", "slim", "xl", "fold", "flip", "edge"]);
const isCode = (token: string) => /^\p{N}+$/u.test(token);
/** Harf ve rakam sınırında bölünmüş, Türkçe karakterleri sadeleştirilmiş model kelimeleri: "EP2220" → ep, 2220. */
export function modelTokens(text: string): string[] {
  return lower(text).normalize("NFC").replace(storagePattern, " ").replace(packPattern, " ").replace(specPattern, " ")
    .replace(/[çğıöşü]/g, c => fold[c]).replace(/(\p{L})(?=\p{N})|(\p{N})(?=\p{L})/gu, "$1$2 ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(Boolean);
}
/** Başlıkta olup sorguda olmayan model kodları (sayılar) ve varyant kelimeleri. */
function extraModel(query: Set<string>, title: string[]) {
  const extra = (test: (t: string) => boolean) => [...new Set(title.filter(t => test(t) && !query.has(t)))];
  return {codes: extra(isCode), variants: extra(t => variantWords.has(t))};
}
/** Ek model kodlarını veya varyantı başlıktaki özgün yazımıyla verir (ör. "Pro", "EP2220/10"). */
function modelLabel(title: string, extras: Set<string>) {
  const words = title.split(/\s+/).map(w => w.replace(/^[()[\],;:]+|[()[\],;:]+$/g, "")).filter(w => w && modelTokens(w).some(t => extras.has(t)));
  return [...new Set(words)].slice(0, 3).join(" ");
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
    // Para birimi fiyat metninde açıkça yazmıyorsa varsayılmaz (ör. "1.050,00" → belirsiz, ₺ gösterilmez).
    const currency = extracted === null ? null : currencyOf(shown);
    const extensions = Array.isArray(r.extensions) ? r.extensions.map(str).filter((e): e is string => !!e) : [];
    const shipping = parseShipping([str(r.delivery), ...extensions], extracted, currency);
    const total = extracted === null || currency === null || shipping.amount === null ? null : extracted + shipping.amount;
    const barcodes = [...new Set([title, ...extensions].flatMap(t => [...t.matchAll(/(?<!\d)\d{8,14}(?!\d)/g)].map(m => m[0])))];
    const position = typeof r.position === "number" ? r.position : i + 1;
    return {
      id: (str(r.product_id) ?? "p") + ":" + position, position, store, source: marketSource(store), title,
      condition: conditionOf(title, str(r.second_hand_condition)), storage: storageOf(title), pack: packOf(title),
      price: extracted, currency, priceText: shown, shipping, total,
      links: {google: safeLink(r.product_link), merchant: safeLink(r.link)},
      productId: str(r.product_id), barcodes,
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

function variantReason(d: Draft, reference: MarketReference): string | null {
  if (reference.storage && d.storage !== reference.storage) return d.storage ? "Farklı depolama kapasitesi" : "Depolama kapasitesi doğrulanamadı";
  if (!reference.storage && d.storage) return "Depolama kapasitesi doğrulanamadı";
  if (d.pack !== reference.pack) return "Farklı paket adedi";
  if (d.condition !== reference.condition) return "Farklı ürün durumu";
  return null;
}
const sameBarcode = (a: string, b: string) => a.replace(/^0+/, "") === b.replace(/^0+/, "");

/**
 * Teklifleri eşleştirir ve sıralar. Kesin eşleşme: aynı model ve varyant, depolama, paket adedi ve ürün durumu.
 * Metin aramasında sorgunun bütün model kelimeleri başlıkta geçmeli ve başlıkta sorguda olmayan model kodu veya varyant
 * (Pro, Max, Plus…) bulunmamalı; sorguda model kodu yoksa (ör. "Kahve makinesi") hiçbir teklif aynı ürün sayılmaz.
 * Barkod aramasında barkod teklifin başlığında veya eklerinde geçmeli; aynı Google ürün kaydındaki teklifler buna bağlanır.
 * Referans kapasite önce sorgudan, yoksa doğrulanmış tekliflerin en sık değerinden gelir. Kazanan yalnızca kesin
 * eşleşen, TRY, fiyatı ve kargosu bilinen tekliflerden seçilir. Ayrılan modeller kullanıcıya daha dar arama olarak sunulur.
 */
export function compareOffers(query: string, kind: "text" | "barcode", drafts: Draft[]): {
  offers: MarketOffer[]; winnerId: string | null; reference: MarketReference; modelCheck: ModelCheck; alternatives: MarketAlternative[];
} {
  const queryTokens = modelTokens(query), querySet = new Set(queryTokens);
  const generic = kind === "text" && !queryTokens.some(isCode);
  const hits = kind === "barcode" ? drafts.filter(d => d.barcodes.some(b => sameBarcode(b, query))) : [];
  const anchored = new Set(hits.map(d => d.productId).filter((id): id is string => !!id));
  const alternatives = new Map<string, number>();
  const modelReason = (d: Draft): string | null => {
    if (kind === "barcode") {
      if (hits.includes(d)) return null;
      if (d.barcodes.length) return "Farklı barkod";
      return d.productId && anchored.has(d.productId) ? null : "Barkod teklifte doğrulanamadı";
    }
    const title = modelTokens(d.title), titleSet = new Set(title);
    if (!queryTokens.length || !queryTokens.every(t => titleSet.has(t))) return "Model eşleşmesi doğrulanamadı";
    const extra = extraModel(querySet, title);
    const label = modelLabel(d.title, new Set([...extra.codes, ...extra.variants]));
    const narrower = label ? marketQuery(query + " " + label) : null;
    if (narrower && (generic || extra.codes.length || extra.variants.length)) alternatives.set(narrower.query, (alternatives.get(narrower.query) ?? 0) + 1);
    if (generic) return "Genel ürün adı; model doğrulanamadı";
    if (extra.variants.length) return "Farklı model veya varyant";
    if (extra.codes.length) return "Ek model kodu doğrulanamadı";
    return null;
  };
  const reasons = new Map(drafts.map(d => [d, modelReason(d)]));
  const candidates = drafts.filter(d => reasons.get(d) === null);
  const reference: MarketReference = {
    storage: storageOf(query) ?? mostCommon(candidates.map(d => d.storage)) ?? null,
    pack: /\d\s*['’]?\s*(li|lı|lu|lü|adet|paket)(?![\p{L}\p{N}])/iu.test(query) ? packOf(query) : mostCommon(candidates.map(d => d.pack)) ?? 1,
    condition: conditionOf(query),
    productId: kind === "barcode" ? mostCommon(hits.map(d => d.productId).filter((id): id is string => !!id)) : null,
  };
  const offers = drafts.map((d): MarketOffer => {
    // Önce model/barkod gerekçesi; yoksa varyant (kapasite, paket, durum) denetlenir.
    const reason = reasons.get(d) ?? variantReason(d, reference);
    const match: OfferMatch = reason ? "similar" : "exact";
    const group: OfferGroup = d.price === null ? "no-price" : match === "similar" ? "similar" : d.currency === null ? "unknown-currency"
      : d.currency !== marketCurrency ? "other-currency" : d.total === null ? "missing-shipping" : "verified";
    return {...d, match, reason, group};
  });
  const order: OfferGroup[] = ["verified", "missing-shipping", "other-currency", "unknown-currency", "similar", "no-price"];
  const byGroup = (a: MarketOffer, b: MarketOffer) => order.indexOf(a.group) - order.indexOf(b.group);
  const amount = (o: MarketOffer) => o.group === "verified" ? o.total! : o.group === "missing-shipping" ? o.price! : Infinity;
  offers.sort((a, b) => byGroup(a, b) || (a.group === "other-currency" ? (a.currency ?? "").localeCompare(b.currency ?? "") || a.price! - b.price! : 0) ||
    amount(a) - amount(b) || a.position - b.position);
  const winner = offers.find(o => o.group === "verified") ?? null;
  const modelCheck: ModelCheck = kind === "barcode" ? (hits.length ? "verified" : "barcode-unverified") : generic ? "generic" : "verified";
  return {
    offers, winnerId: winner?.id ?? null, reference, modelCheck,
    alternatives: [...alternatives].map(([q, count]) => ({query: q, count})).sort((a, b) => b.count - a.count || a.query.localeCompare(b.query, "tr")).slice(0, 6),
  };
}

/** Fiyat gösterimi: para birimi belirsizse özgün metin "Para birimi belirsiz" notuyla verilir, ₺ varsayılmaz. */
export function offerPriceText(o: Pick<MarketOffer, "price" | "currency" | "priceText">): { text: string; note: string | null } | null {
  if (o.price === null) return null;
  if (!o.currency) return {text: o.priceText ?? "Tutar yazılmamış", note: "Para birimi belirsiz"};
  return {text: money(o.price, o.currency), note: null};
}
/** Toplam yalnızca para birimi biliniyorsa gösterilir; aksi halde null (Eksik veri). */
export function offerTotalText(o: Pick<MarketOffer, "total" | "currency">): string | null {
  return o.total === null || !o.currency ? null : money(o.total, o.currency);
}
export function shippingText(s: ShippingInfo): string {
  if (s.kind === "free") return s.threshold !== null ? "Ücretsiz (eşik karşılanıyor)" : "Ücretsiz";
  if (s.kind === "paid" && s.amount !== null && s.currency) return "+" + money(s.amount, s.currency);
  if (s.kind === "conditional") return s.threshold !== null && s.currency ? money(s.threshold, s.currency) + " üzeri ücretsiz · koşullu" : "Koşullu ücretsiz";
  return "Kargo bilgisi eksik";
}
