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
/** measures: karşılaştırılan ölçüler (ör. "55 inç"); sorgudan veya teklifler çeliştiğinde en sık değerden. */
export type MarketReference = { storage: string | null; measures: string[]; pack: number; condition: OfferCondition; productId: string | null };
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
  /** example: yerel, sabit örnek teklifler (#33); sağlayıcıya istek gönderilmez. */
  provider: "serpapi-google-shopping" | "example";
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
const moneyPattern = /([₺$€£])\s*(\d[\d.,]*)|(\d[\d.,]*)\s*(₺|(?:tl|try|usd|eur|gbp)(?![\p{L}\p{N}]))/giu;
/** Para birimi işaretiyle birlikte yazılmış bütün tutarlar; "3 gün" gibi işaretsiz sayılar tutar sayılmaz. */
function moneysIn(text: string): Money[] {
  return [...text.matchAll(moneyPattern)].flatMap(m => {
    const amount = parseAmount(m[2] ?? m[3]), currency = currencyOf(m[1] ?? m[4]);
    return amount === null || !currency ? [] : [{amount, currency}];
  });
}
/** Metni ifadelere böler: ";", "·", "|", "•", satır sonu, ", " ve " - ". "1.050,00" içindeki virgül bölünmez. */
const clausesOf = (text: string) => text.split(/\s*(?:[;·|•\n]|,\s|\s[-–—]\s)\s*/).map(c => c.trim()).filter(Boolean);
const freeWords = /(ücretsiz|bedava)\s*(kargo|teslimat|gönderim)|(kargo|teslimat|gönderim)\s*(ücretsiz|bedava)|free\s+(delivery|shipping)/i;
const shippingWords = /kargo|teslimat|gönderim|delivery|shipping/i;
// "+₺29,99" ücret yazımıdır; "500 TL+" gibi sonda kalan artı eşik sayılır.
const thresholdWords = /(üzeri|üstü|over|above|orders?\s+(of|over)|minimum|en\s+az|\+(?!\s*[₺$€£\d]))/i;
// Üyelik, kupon veya kampanya şartı satıcıdan doğrulanamaz.
const conditionWords = /üye|plus|premium|prime|elite|kupon|kod\s*ile|ilk\s+sipariş|seçili|kampanya|koşul|member|subscription|abone|uygulama|(?<!\p{L})app(?!\p{L})/iu;
// Aynı ifadede ürün fiyatı veya toplam geçiyorsa tutarın kargoya ait olduğu doğrulanamaz.
const priceWords = /fiyat|price|toplam|total|ürün|sepet|dahil|includ/i;

/**
 * Kargo metnini yorumlar. Ücret, kargo kelimesiyle aynı ifadede para birimiyle yazılmış tek tutardır ve teklifle aynı
 * para birimindedir. Süre ("3 gün içinde teslimat"), işaretsiz sayı, aynı ifadede birden çok tutar veya ürün fiyatı
 * ("Ürün fiyatı 1.050 TL kargo 90 TL") ve birbirini tutmayan ücretler bilinmiyor sayılır. Eşikli ücretsiz kargo, metindeki
 * tek eşik ürün fiyatıyla aynı para biriminde karşılanıyorsa ücretsizdir. Üyelik, kupon gibi şartlar koşullu kalır.
 */
export function parseShipping(texts: (string | null)[], price: number | null, currency: string | null): ShippingInfo {
  const candidates = texts.filter((t): t is string => !!t && shippingWords.test(t));
  const text = candidates[0] ?? null;
  for (const t of candidates) {
    if (!freeWords.test(t)) continue;
    const amounts = thresholdWords.test(t) ? moneysIn(t) : [];
    // Eşik yalnızca metinde tek tutar varsa okunur; ürün fiyatı gibi ikinci tutar eşiği belirsiz yapar.
    const limit = amounts.length === 1 ? amounts[0] : null;
    const threshold = limit?.amount ?? null, limitCurrency = limit?.currency ?? null;
    if (conditionWords.test(t)) return {kind: "conditional", amount: null, threshold, currency: limitCurrency, text: t};
    if (thresholdWords.test(t) && /\d/.test(t)) {
      if (limit && price !== null && limit.currency === currency && price >= limit.amount) return {kind: "free", amount: 0, threshold, currency, text: t};
      return {kind: "conditional", amount: null, threshold, currency: limitCurrency, text: t};
    }
    return {kind: "free", amount: 0, threshold: null, currency, text: t};
  }
  const fees: { fee: Money; text: string }[] = [];
  let ambiguous = false;
  for (const t of candidates) {
    // Eşiğe veya şarta bağlı ücret doğrulanamaz.
    if (thresholdWords.test(t) || conditionWords.test(t)) continue;
    for (const clause of clausesOf(t)) {
      const amounts = moneysIn(clause);
      if (!amounts.length) continue;
      if (!shippingWords.test(clause) || priceWords.test(clause) || amounts.length > 1) { if (shippingWords.test(clause)) ambiguous = true; continue; }
      fees.push({fee: amounts[0], text: t});
    }
  }
  const distinct = new Set(fees.map(f => f.fee.currency + ":" + f.fee.amount));
  if (!ambiguous && distinct.size === 1 && currency && fees[0].fee.currency === currency) {
    const {fee, text: t} = fees[0];
    return fee.amount === 0 ? {kind: "free", amount: 0, threshold: null, currency, text: t} : {kind: "paid", amount: fee.amount, threshold: null, currency, text: t};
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
const specPattern = /\d+(?:[.,]\d+)?\s*(?:mb|mp|mah|wh|w|watt|hz|khz|ghz|inç|inc|inch|"|''|″|”|cm|mm|m|km|g|gr|gram|kg|mg|ml|cl|l|lt|litre|v|volt|bar|rpm|dpi|yıl|ay|gün|saat|dk|parça|°c?|derece)(?![\p{L}\p{N}])|%\s*\d+/giu;
// Çözünürlük ve ekran sınıfı (4K, 1080p, Ultra HD, "139 Ekran") model kodu veya varyant değildir.
const displayPattern = /(?<![\p{L}\p{N}])(?:\d{1,2}\s?k|\d{3,4}\s?p|\d{2,3}(?:[.,]\d)?\s*(?:cm\s*)?ekran|(?:ultra|full)\s*hd|hd\s*ready)(?![\p{L}\p{N}])/giu;
const fold: Record<string, string> = {ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u"};
// Model/varyant kelimeleri: sorguda yoksa başlıktaki varlığı farklı ürün demektir (iPhone 15 ≠ iPhone 15 Pro).
const variantWords = new Set(["pro", "max", "plus", "ultra", "mini", "lite", "air", "se", "fe", "neo", "slim", "xl", "fold", "flip", "edge"]);
const isCode = (token: string) => /^\p{N}+$/u.test(token);
/** Harf ve rakam sınırında bölünmüş, Türkçe karakterleri sadeleştirilmiş model kelimeleri: "EP2220" → ep, 2220. */
export function modelTokens(text: string): string[] {
  return lower(text).normalize("NFC").replace(displayPattern, " ").replace(storagePattern, " ").replace(packPattern, " ").replace(specPattern, " ")
    .replace(/[çğıöşü]/g, c => fold[c]).replace(/(\p{L})(?=\p{N})|(\p{N})(?=\p{L})/gu, "$1$2 ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(Boolean);
}
/**
 * key: karşılaştırma anahtarı. value: ortak ölçekte değer; ekran sınıfı doğrulanamayan "125 Ekran" için null (anahtar "cm125").
 */
type Measure = { dim: string; key: string; value: number | null; raw: string; text: string };
// Varyantı belirleyen ölçüler; aynı boyuttaki birimler ortak ölçeğe çevrilir (cm → mm, kg → g, L → ml). İnç ile cm çevrilmez.
// Sayı bir sözcüğün parçası olmamalı: "S24 Ekran", "QE55 inç" içindeki sayılar model kodudur, ölçü değildir.
const measurePattern = /(?<![\p{L}\p{N}.,])(\d+(?:[.,]\d+)?)\s*(mb|mp|mah|wh|w|watt|hz|khz|ghz|inç|inc|inch|"|''|″|”|cm|mm|m|km|g|gr|gram|kg|mg|ml|cl|l|lt|litre|v|volt|bar|rpm|dpi)(?![\p{L}\p{N}])/gu;
const measureUnits: Record<string, [string, number]> = {
  mb: ["mb", 1], mp: ["mp", 1], mah: ["mah", 1], wh: ["wh", 1], w: ["w", 1], watt: ["w", 1], hz: ["hz", 1], khz: ["hz", 1e3], ghz: ["hz", 1e9],
  inç: ["inç", 1], inc: ["inç", 1], inch: ["inç", 1], '"': ["inç", 1], "''": ["inç", 1], "″": ["inç", 1], "”": ["inç", 1],
  mm: ["mm", 1], cm: ["mm", 10], m: ["mm", 1000], km: ["mm", 1e6], mg: ["g", 0.001], g: ["g", 1], gr: ["g", 1], gram: ["g", 1], kg: ["g", 1000],
  ml: ["ml", 1], cl: ["ml", 10], l: ["ml", 1000], lt: ["ml", 1000], litre: ["ml", 1000], v: ["v", 1], volt: ["v", 1], bar: ["bar", 1], rpm: ["rpm", 1], dpi: ["dpi", 1],
};
/**
 * TV ekranı Türkiye'de "139 Ekran" gibi cm ile de yazılır (55 inç = 139,7 cm; üreticiler 139 veya 140 yazar).
 * Bir ekran sınıfı için kabul edilen cm aralığı [⌊2,54·inç⌋ − 2, ⌈2,54·inç⌉]. İki sınıfa birden düşen değerler
 * (107, 122, 125, 216) belirsizdir ve dönüştürülmez; böyle bir teklif inç teklifiyle eşleşmiş sayılmaz.
 */
const screenClasses = [24, 28, 32, 40, 42, 43, 48, 49, 50, 55, 58, 60, 65, 70, 75, 77, 83, 85, 86, 98, 100];
const screenByCm = new Map<number, number | null>();
for (const inch of screenClasses) {
  for (let cm = Math.floor(inch * 2.54) - 2; cm <= Math.ceil(inch * 2.54); cm++) screenByCm.set(cm, screenByCm.has(cm) ? null : inch);
}
/** cm ile yazılmış ekranın inç sınıfı; aralık dışında veya iki sınıfa düşüyorsa null. */
export const screenClass = (cm: number) => screenByCm.get(Math.round(cm)) ?? null;
const screenPattern = /(?<![\p{L}\p{N}.,])(\d{2,3}(?:[.,]\d)?)\s*(?:cm\s*)?ekran(?![\p{L}\p{N}])/gu;
const decimal = (raw: string) => Number(raw.replace(",", "."));
/**
 * Büyük ekran eşiği için yaklaşık inç: sınıfı belirsiz cm ölçüsünde ham değer / 2,54 ("25,4 cm Ekran" → 10 inç;
 * yuvarlanmış anahtar cm25 kullanılmaz). Yalnızca eşik içindir; eşleşme anahtarı korunur, inç sınıfına atanmaz.
 */
const screenInches = (m: Measure) => m.value ?? (m.key.startsWith("cm") ? decimal(m.raw) / 2.54 : 0);
// Kayan nokta payı: 25,4 / 2,54 tam 10 sayılır.
const largeScreen = (m: Measure) => screenInches(m) >= 10 - 1e-9;
/** Metindeki ölçüler: "55 inç", "65\"", "139 Ekran" (→ 55 inç), "1,5 L", "750 g". 4G/5G gibi ağ adları ölçü sayılmaz. */
export function measuresOf(text: string): Measure[] {
  // Eşleşmeler küçük harfli metinde aranır; değiştirmeler aynı uzunlukta yapılır ki gösterim özgün yazımdan alınabilsin.
  const blank = (m: string) => " ".repeat(m.length);
  let t = lower(text).replace(/ı/g, "i").replace(/(?<![\p{N}.,])[2-5]g(?![\p{L}\p{N}])/gu, blank);
  const shown = (m: RegExpMatchArray) => (t.length === text.length ? text.slice(m.index!, m.index! + m[0].length) : m[0]).trim();
  const screens = [...t.matchAll(screenPattern)].map((m): Measure => {
    const inch = screenClass(decimal(m[1]));
    return {dim: "inç", key: inch === null ? "cm" + Math.round(decimal(m[1])) : String(inch), value: inch, raw: m[1], text: shown(m)};
  });
  t = t.replace(screenPattern, blank);
  return [...screens, ...[...t.matchAll(measurePattern)].flatMap((m): Measure[] => {
    const [dim, factor] = measureUnits[m[2]];
    const value = Math.round(decimal(m[1]) * factor * 1000) / 1000;
    return Number.isFinite(value) && value > 0 ? [{dim, key: String(value), value, raw: m[1], text: shown(m)}] : [];
  })];
}
const byDimension = (measures: Measure[]) => {
  const map = new Map<string, Measure[]>();
  for (const m of measures) map.set(m.dim, [...(map.get(m.dim) ?? []), m]);
  return map;
};
/**
 * Başlıkta olup sorguda olmayan model kodları (sayılar) ve varyant kelimeleri. Başlıktaki bir ölçüyle aynı sayı
 * (QE55Q60C içindeki 55, başlıkta "55 inç" de varsa) model kodu sayılmaz; ölçü ayrıca denetlenir.
 */
function extraModel(query: Set<string>, title: string[], measured: Set<string>) {
  const extra = (test: (t: string) => boolean) => [...new Set(title.filter(t => test(t) && !query.has(t) && !measured.has(t)))];
  return {codes: extra(isCode), variants: extra(t => variantWords.has(t))};
}
/** Ek model kodlarını veya varyantı başlıktaki özgün yazımıyla verir (ör. "Pro", "EP2220/10"). */
function modelLabel(title: string, extras: Set<string>) {
  const words = title.split(/\s+/).map(trimWord).filter(w => w && modelTokens(w).some(t => extras.has(t)));
  return [...new Set(words)].slice(0, 3).join(" ");
}
const trimWord = (w: string) => w.replace(/^[()[\],;:]+|[()[\],;:]+$/g, "");
/**
 * Barkodu doğrulanamayan teklifin başlığından model adıyla arama: ilk kelime (marka), model kodu içeren kelimeler
 * (yalnız sayıysa önündeki ad da: "iPhone 15") ve ardından gelen varyant kelimeleri. Model kodu yoksa null.
 */
function modelQueryOf(title: string): string | null {
  const words = title.replace(displayPattern, " ").replace(storagePattern, " ").replace(packPattern, " ").replace(specPattern, " ").split(/\s+/).map(trimWord).filter(Boolean);
  const picked = new Set<number>();
  words.forEach((word, i) => {
    const tokens = modelTokens(word);
    if (tokens.some(t => isCode(t) && t.length < 8)) {
      picked.add(i);
      if (/^\p{N}+$/u.test(word) && i > 0) picked.add(i - 1);
    } else if (picked.size && tokens.some(t => variantWords.has(t))) picked.add(i);
  });
  if (!picked.size) return null;
  picked.add(0);
  const query = marketQuery([...picked].sort((a, b) => a - b).map(i => words[i]).join(" "));
  return query && query.kind === "text" ? query.query : null;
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

/** Kartta yazan her ölçü boyutu teklif başlığında tek değerle ve eşdeğer anahtarla geçmeli. */
function cardMeasureReason(d: Draft, wanted: Map<string, Measure[]>): string | null {
  const own = byDimension(measuresOf(d.title));
  for (const [dim, values] of wanted) {
    const found = own.get(dim) ?? [], keys = new Set(found.map(m => m.key));
    if (keys.size === 1 && values.some(w => keys.has(w.key))) continue;
    return keys.size === 1 && !values.some(w => w.value === null) && !found.some(m => m.value === null) ? "Farklı ölçü" : "Ölçü doğrulanamadı";
  }
  return null;
}
function variantReason(d: Draft, reference: MarketReference): string | null {
  if (reference.storage && d.storage !== reference.storage) return d.storage ? "Farklı depolama kapasitesi" : "Depolama kapasitesi doğrulanamadı";
  if (!reference.storage && d.storage) return "Depolama kapasitesi doğrulanamadı";
  if (d.pack !== reference.pack) return "Farklı paket adedi";
  if (d.condition !== reference.condition) return "Farklı ürün durumu";
  return null;
}
// Ürün türü: satılan kalem ana ürün mü, uyumlu yedek parça veya aksesuar mı? Karar teklifin kendi başlığından verilir.
// - "yedek", "yedek parça", "aksesuar" kalemi parça yapar.
// - "uyumlu", "için" ancak önünde sorgudaki model kodu varsa ve model ile işaret arasındaki ifade bir ürün adıysa
//   ("TKM 3341 uyumlu cezve", "TKM 3341 Kahve Makinesi İçin Cezve Seti", "M185 Kablosuz Mouse Uyumlu Mouse Pad")
//   parça kanıtıdır. Arada yalnızca platform veya kullanım yeri varsa ("M185 Windows Uyumlu Kablosuz Mouse") özelliktir.
// - "cezve dahil", "hediyeli", "ile birlikte", "+ cezve" kutu içeriğidir.
// Satılan kalemin adı, ilgili ifadenin son ad sözcüğüdür (renk, adet gibi niteleyiciler atlanır): "Uyumlu Kablosuz
// Mouse Pad" → pad, "Cezve Sapı Yedek Parça" → sap, "İçin Cezve Seti" → set. Baştaki sıfat veya ortak ürün sözcüğü
// ("kablosuz", "kahve") türü kanıtlamaz. Model kodunun başlıkta geçmesi tür kanıtı değildir.
const foldText = (text: string) => lower(text).normalize("NFC").replace(/[çğıöşü]/g, c => fold[c]);
/**
 * Karşılaştırma metni: Türkçe büyük/küçük harf kurallarıyla küçültülür (İ → i, I → ı), Türkçe harfler sadeleştirilir
 * (ı → i, ş → s …) ve kalan birleşik işaretler atılır. "İLETİŞİM", "ILETISIM" ve "iletişim" aynı metne iner.
 */
export const plainText = (text: string) => foldText(text.normalize("NFC")).normalize("NFD").replace(/\p{M}/gu, "");
const partMarkers = new Set(["yedek", "yedegi", "aksesuar", "aksesuari", "aksesuarlari", "spare", "replacement"]);
const compatMarkers = new Set(["uyumlu", "compatible", "icin"]);
const partFillers = new Set(["parca", "parcasi", "parcalari", "part", "parts", "ile"]);
// Uyumluluğun ürün değil platform veya kullanım yeri olduğu ifadeler: kalemi parça yapmaz.
const featureTargets = new Set(["windows", "mac", "macos", "ios", "ipados", "android", "linux", "chromeos", "chromebook", "bluetooth",
  "usb", "wifi", "hdmi", "alexa", "homekit", "google", "asistan", "ev", "ofis", "mutfak", "kamp", "seyahat", "tum", "her"]);
// Satılan kalemin adı aranırken atlanan niteleyiciler.
const descriptors = new Set(["siyah", "beyaz", "kirmizi", "mavi", "gri", "yesil", "sari", "pembe", "mor", "turuncu", "lacivert", "bordo",
  "krem", "gumus", "altin", "seffaf", "renkli", "inox", "metal", "adet", "paket", "orijinal", "yeni", "garantili", "dahil", "hediyeli",
  "hediye", "model", "renk", "li", "lu", "set", "takim", "kit"]);
// "+ Yedek Cezve", "ve Yedek Cezve": cihazla birlikte verilen kalem; ifade virgül, parantez veya satır sonuna kadar sürer.
// Bitişik "+" model adının parçasıdır ("Roborock Q7 Max+ Yedek Filtre"); yalnızca önünde boşluk olan "+" kutu içeriğidir.
const inclusionPattern = /(?:\p{L}+\s+)?\p{L}+\s+(?:dahil|dahildir|hediyeli|hediye|ile\s+birlikte)(?!\p{L})|(?<=\s)\+[^,;|()]*|(?<!\p{L})(?:ve|ile)\s+yedek(?!\p{L})[^,;|()]*/gu;
/**
 * Parça adının kökü: "cezvesi" → cezve, "sapı" → sap, "kapağı" → kapak, "kartuşu" → kartuş. Ek, Türkçe harfler
 * sadeleştirilmeden atılır ("kartuşu" ile "cezvesi" ayrılsın), sonra sadeleştirilir.
 */
export function partStem(word: string): string {
  let w = lower(word).normalize("NFC");
  if (/[aeıioöuü]s[ıiuü]$/.test(w) && w.length > 4) w = w.slice(0, -2);
  else if (/[^aeıioöuü][ıiuü]$/.test(w) && w.length > 3) w = w.slice(0, -1);
  return foldText(w).replace(/g$/, "k");
}
// Bir cihazın bileşeni olan ve kendi model koduyla tek başına satılmayan parça adları (kökleriyle). Parça ifadesi
// olmayan bir teklifin satılan kalemi bunlardan biriyse ("Arçelik TKM 3341 Cezve", "Philips FC9332 Filtre") başlıktaki
// model kodu büyük olasılıkla uyumlu cihazındır; tür doğrulanamaz. Karar yalnızca teklifin kendi başlığına bakar; aynı
// aramada cihaz teklifinin olup olmaması sonucu değiştirmez. Kablo ve cihaza takılan aksesuarlar (kılıf, ekran koruyucu,
// kordon) listededir: "Philips FC9332 Güç Kablosu", "Samsung Galaxy S24 Silikon Kılıf" başlığındaki kod cihazındır.
// Kendi model koduyla satılan bağımsız ürünler (pil, kartuş, toner, ampul, adaptör: "HP 305 Siyah Kartuş", "Samsung
// EP-TA800 25W Şarj Adaptörü") listede yoktur.
// Aranan ad sorguda geçiyorsa ("Philips FC9332 filtre") etkilenmez.
const componentParts = new Set(["cezve", "filtre", "hazne", "kapak", "conta", "sap", "kulp", "kablo", "kilif", "koruyucu", "kordon", "kayis", "firca", "torba", "hortum",
  "bicak", "rezistans", "kumanda", "tekerlek", "aparat", "pervane", "surahi", "tepsi"].map(partStem));
// Liste, başlıktan çıkarılan adla aynı biçimde (kökle) karşılaştırılır: "koruyucu" → koruyuc.
// Platform ifadelerini bağlayan sözcükler ("Windows ve Mac Uyumlu").
const conjunctions = new Set(["ve", "veya", "ya", "da", "and", "or"]);
type ProductType = { part: boolean; head: string | null };
const letters = (w: string | undefined): w is string => !!w && /^\p{L}{2,}$/u.test(w);
/** codes: sorgudaki model kodları. head: satılan kalemin adı (kök). */
function productType(title: string, codes: Set<string>): ProductType {
  // Sözcükler Türkçe harfleriyle (kök için) ve sadeleştirilmiş biçimleriyle (işaret ve liste karşılaştırması için) tutulur.
  // Sadeleştirme harf sayısını değiştirmez; kutu içeriği aynı uzunlukta boşlukla örtülür. Parantez içi tür bilgisi
  // ("(Yedek Cezve)") işlenir; ana ürün adı ararken parantez dışı sözcükler önceliklidir ("(Apple Türkiye Garantili)").
  const raw = lower(title).normalize("NFC");
  const masked = foldText(raw).replace(inclusionPattern, m => " ".repeat(m.length));
  const matches = [...masked.matchAll(/[\p{L}\p{N}]+/gu)];
  const words = matches.map(m => raw.slice(m.index!, m.index! + m[0].length)), folded = matches.map(m => m[0]);
  const group = matches.map(m => {
    const open = raw.lastIndexOf("(", m.index!), close = raw.lastIndexOf(")", m.index!);
    return open > close ? open : -1;
  });
  const skip = (i: number) => partMarkers.has(folded[i]) || compatMarkers.has(folded[i]) || partFillers.has(folded[i])
    || conjunctions.has(folded[i]) || descriptors.has(folded[i]) || descriptors.has(partStem(words[i]));
  const lastName = (from: number, to: number, outside = false): string | null => {
    for (let j = to - 1; j >= from; j--) if (letters(folded[j]) && !skip(j) && (!outside || group[j] < 0)) return partStem(words[j]);
    return outside ? lastName(from, to) : null;
  };
  // Parantez içindeki işaretin adı aynı parantezin içinde aranır.
  const groupEnd = (i: number) => { let j = i; while (j + 1 < folded.length && group[j + 1] === group[i]) j++; return j + 1; };
  const hasCode = (w: string) => modelTokens(w).some(t => isCode(t) && codes.has(t));
  for (let i = 0; i < folded.length; i++) {
    const w = folded[i], end = group[i] >= 0 ? groupEnd(i) : folded.length;
    if (partMarkers.has(w)) {
      // "cezve sapı yedek parça" / "cezve yedeği": ad öncedir; "yedek cezve sapı": sonradır.
      const before = w === "yedegi" || (w === "yedek" && (i === end - 1 || /^parca/.test(folded[i + 1])));
      return {part: true, head: before ? lastName(Math.max(0, i - 1), i) : lastName(i + 1, end)};
    }
    if (!compatMarkers.has(w)) continue;
    let code = -1;
    for (let k = i - 1; k >= 0; k--) if (hasCode(folded[k])) { code = k; break; }
    if (code < 0) continue;
    const between = folded.slice(code + 1, i).filter(x => !partFillers.has(x) && !conjunctions.has(x) && !hasCode(x));
    if (between.length && between.every(x => featureTargets.has(x) || !letters(x))) continue;
    return {part: true, head: lastName(i + 1, end)};
  }
  return {part: false, head: lastName(0, folded.length, true)};
}

const sameBarcode = (a: string, b: string) => a.replace(/^0+/, "") === b.replace(/^0+/, "");

/**
 * Teklifleri eşleştirir ve sıralar. Kesin eşleşme: aynı model ve varyant, ölçü, depolama, paket adedi ve ürün durumu.
 * Metin aramasında sorgunun bütün model kelimeleri başlıkta geçmeli ve başlıkta sorguda olmayan model kodu veya varyant
 * (Pro, Max, Plus…) bulunmamalı; sorguda model kodu yoksa (ör. "Kahve makinesi") hiçbir teklif aynı ürün sayılmaz.
 * Sorgudaki ölçü (ör. "55 inç" veya "139 Ekran") teklifte aynı değerle veya doğrulanabilen eşdeğer ekran sınıfıyla
 * geçmeli. Sorguda olmayan varyant ölçülerinde kaynakta bulunan en kalabalık ölçü grubu karşılaştırılır; diğer gruplar
 * seçenek olarak sunulur, ölçüsü yazmayan teklif doğrulanmış gruba girmez.
 * Barkod aramasında barkod teklifin başlığında veya eklerinde geçmeli; aynı Google ürün kaydındaki teklifler buna bağlanır.
 * Barkod doğrulanamazsa açık model kodu olan başlıklar, barkod doğrulanmış sayılmadan model adıyla arama olarak sunulur.
 * Referans kapasite önce sorgudan, yoksa doğrulanmış tekliflerin en sık değerinden gelir. Kazanan yalnızca kesin
 * eşleşen, TRY, fiyatı ve kargosu bilinen tekliflerden seçilir.
 */
/**
 * Karşılaştırma referansı fiziki karttan (#98 piyasa özeti): paket adedi, depolama kapasitesi, ürün durumu ve ölçüler
 * tekliflerin çoğunluğundan değil kartın adından gelir (adda yoksa tek adet, kapasitesiz, yeni). Kartta yazan her ölçü
 * boyutu teklifte tek ve eşdeğer değerle (500 ml = 0,5 L) yazılmalıdır; ölçüsü eksik, farklı veya çelişkili teklif
 * kesin eşleşme sayılmaz. Barkod/model, para birimi ve kargo kuralları değişmez.
 */
export type CardReference = { name: string };
export function compareOffers(query: string, kind: "text" | "barcode", drafts: Draft[], card?: CardReference): {
  offers: MarketOffer[]; winnerId: string | null; reference: MarketReference; modelCheck: ModelCheck; alternatives: MarketAlternative[];
} {
  // Sorgudaki parça ifadesi ("yedek", "aksesuar", "uyumlu") aramanın parça araması olduğunu söyler; parça ifadesi
  // ve aranan parça adı ("cezve") kelime eşleşmesinde aranmaz, parça adı teklifin satılan kalemiyle karşılaştırılır.
  const plainTokens = modelTokens(query);
  const queryType = kind === "text" ? productType(query, new Set(plainTokens.filter(isCode))) : null;
  const queryPart = queryType?.part ?? false;
  const queryHead = queryPart ? queryType!.head : null;
  const queryTokens = plainTokens.filter(t => !queryPart || !(partMarkers.has(t) || compatMarkers.has(t) || partFillers.has(t) || partStem(t) === queryHead));
  const querySet = new Set(queryTokens), queryStems = new Set(plainTokens.map(partStem));
  // Parça adı seçilmemiş aramada ("yedek parça") farklı parça türleri aynı karşılaştırmaya girmez; türler seçenek olur.
  const partQuery = (stem: string) => marketQuery(query.replace(/(?<!\p{L})(?:yedek\s+parça\p{L}*|yedek|aksesuar\p{L}*|uyumlu)(?!\p{L})/giu, " ") + " yedek " + stem)?.query ?? null;
  const types = new Map<Draft, ProductType>();
  const generic = kind === "text" && !queryTokens.some(isCode);
  const queryMeasures = byDimension(kind === "text" ? measuresOf(query) : []);
  const hits = kind === "barcode" ? drafts.filter(d => d.barcodes.some(b => sameBarcode(b, query))) : [];
  const anchored = new Set(hits.map(d => d.productId).filter((id): id is string => !!id));
  const alternatives = new Map<string, number>();
  const suggest = (q: string | null, count = 1) => { if (q) alternatives.set(q, (alternatives.get(q) ?? 0) + count); };
  const modelReason = (d: Draft): string | null => {
    if (kind === "barcode") {
      if (hits.includes(d)) return null;
      if (d.barcodes.length) return "Farklı barkod";
      if (d.productId && anchored.has(d.productId)) return null;
      // Barkod doğrulanmış sayılmaz; yalnızca model adıyla yeni arama önerilir.
      if (!hits.length) suggest(modelQueryOf(d.title));
      return "Barkod teklifte doğrulanamadı";
    }
    const title = modelTokens(d.title), titleSet = new Set(title), titleStems = new Set(title.map(partStem));
    // Sorgu sözcüğü başlıkta aynen ya da Türkçe ekiyle geçebilir ("filtre" ↔ "filtresi").
    const inTitle = (t: string) => titleSet.has(t) || (/^\p{L}{3,}$/u.test(t) && titleStems.has(partStem(t)));
    const type = productType(d.title, new Set(queryTokens.filter(isCode)));
    types.set(d, type);
    if (!queryTokens.length || !queryTokens.every(inTitle)) return "Model eşleşmesi doğrulanamadı";
    if (queryPart) {
      // Parça aramasında tam ürün ve türü belirsiz kalem karşılaştırmaya girmez; parça teklifin kendi adına göre eşleşir.
      if (!type.part) return queryHead && type.head === queryHead ? "Ürün türü doğrulanamadı" : "Tam ürün; aranan yedek parça değil";
      if (!type.head) return "Parça türü doğrulanamadı";
      if (queryHead && type.head !== queryHead) return "Farklı yedek parça";
    } else if (type.part && !(type.head && queryStems.has(type.head))) {
      // Ana ürün aramasında uyumlu parça veya aksesuar, aynı model kodunu ve ortak kelimeleri taşısa da ayrılır.
      // Satılan kalemin adı bulunamazsa da ayrılır.
      if (type.head) suggest(partQuery(type.head));
      return "Uyumlu yedek parça veya aksesuar";
    }
    const own = byDimension(measuresOf(d.title));
    const extra = extraModel(querySet, title, new Set([...own.values()].flat().map(m => m.raw)));
    const label = modelLabel(d.title, new Set([...extra.codes, ...extra.variants]));
    if (label && (generic || extra.codes.length || extra.variants.length)) suggest(marketQuery(query + " " + label)?.query ?? null);
    if (generic) return "Genel ürün adı; model doğrulanamadı";
    if (extra.variants.length) return "Farklı model veya varyant";
    if (extra.codes.length) return "Ek model kodu doğrulanamadı";
    for (const [dim, wanted] of queryMeasures) {
      const keys = new Set((own.get(dim) ?? []).map(m => m.key));
      if (keys.size === 1 && wanted.some(w => keys.has(w.key))) continue;
      // Ölçü yoksa, başlıkta çelişen değerler varsa veya eşdeğerlik (cm ↔ inç) doğrulanamıyorsa farklı boyut kazanamaz.
      const unverifiable = keys.size !== 1 || wanted.some(w => w.value === null) || (own.get(dim) ?? []).some(m => m.value === null);
      return unverifiable ? "Ölçü doğrulanamadı" : "Farklı ölçü";
    }
    return null;
  };
  const reasons = new Map(drafts.map(d => [d, modelReason(d)]));
  // Parça ifadesi olmayan teklifin satılan kalemi bir cihaz bileşeniyse tür doğrulanamaz (yalnızca kendi başlığı).
  if (kind === "text" && !queryPart) {
    for (const d of drafts) {
      const type = types.get(d);
      if (reasons.get(d) === null && type && !type.part && type.head && componentParts.has(type.head) && !queryStems.has(type.head)) {
        reasons.set(d, "Ürün türü doğrulanamadı");
      }
    }
  }
  // Parça adı yazılmamış parça aramasında birden çok parça türü varsa kullanıcı türü seçene kadar kazanan seçilmez.
  if (queryPart && !queryHead) {
    const heads = new Set(drafts.filter(d => reasons.get(d) === null).map(d => types.get(d)!.head!));
    if (heads.size > 1) {
      for (const d of drafts) if (reasons.get(d) === null) { suggest(partQuery(types.get(d)!.head!)); reasons.set(d, "Parça türü seçilmedi"); }
    }
  }
  // Sorguda olmayan ölçüler: aynı modelin teklifleri bir ölçüde çelişiyorsa (43/55/65 inç) ya da ekran 10 inç ve
  // üzeriyse (TV, monitör, dizüstü, tablet aynı adla farklı boyutta satılır) bu ölçüler varyanttır. Varyant ölçülerinin
  // hepsi tek değerle yazılmış teklifler aynı imzada toplanır; kaynakta gerçekten bulunan en kalabalık imza (eşitlikte
  // sağlayıcı sırasında ilk) karşılaştırılır. Böylece "55 inç/120 Hz" gibi hiçbir teklifte olmayan bir birleşim seçilmez.
  // Ölçüsü yazmayan veya çelişen teklif doğrulanmış gruba girmez. Uzunluk (cm, mm, m) varyant sayılmaz.
  const matched = drafts.filter(d => reasons.get(d) === null);
  const measured = new Map(matched.map(d => [d, byDimension(measuresOf(d.title))]));
  const referenceMeasures = [...queryMeasures.values()].map(list => list[0].text);
  const variantDims = [...new Set(matched.flatMap(d => [...measured.get(d)!.keys()]))].filter(dim => !queryMeasures.has(dim) && dim !== "mm" &&
    (new Set(matched.flatMap(d => (measured.get(d)!.get(dim) ?? []).map(m => m.key))).size > 1 ||
      (dim === "inç" && matched.some(d => (measured.get(d)!.get(dim) ?? []).some(largeScreen)))))
    .sort((a, b) => Number(b === "inç") - Number(a === "inç") || a.localeCompare(b));
  // Kart referansında varyant tekliflerin çoğunluğundan seçilmez; ölçüler aşağıda karta göre denetlenir.
  const cardMeasures = card ? byDimension(measuresOf(card.name)) : null;
  // Kart referansında, kartın adında yazmayan bir varyant ölçüsü tekliflerde çelişiyorsa (55 ve 43 inç) hangisinin
  // kartın ürünü olduğu doğrulanamaz: o ölçüyü taşıyan hiçbir teklif kesin eşleşme sayılmaz. Tekliflerin hepsi aynı
  // ölçüdeyse kabul edilir. Tek teklifte birden çok değer ("55 inç / 43 inç") de çelişki sayılır. Kartta yazan ölçü ayrıca
  // denetlenir.
  if (variantDims.length && cardMeasures) {
    for (const dim of variantDims.filter(dim => !cardMeasures.has(dim))) {
      const keys = new Set(matched.flatMap(d => (measured.get(d)!.get(dim) ?? []).map(m => m.key)));
      if (keys.size > 1) for (const d of matched) reasons.set(d, "Ölçü ürün kaydında yok; teklifler farklı ölçüde");
    }
  }
  if (variantDims.length && !card) {
    const groups = new Map<string, { offers: Draft[]; measures: Measure[] }>();
    for (const d of matched) {
      const picked = variantDims.map(dim => measured.get(d)!.get(dim) ?? []);
      if (picked.some(list => new Set(list.map(m => m.key)).size !== 1)) { reasons.set(d, "Ölçü doğrulanamadı"); continue; }
      const key = picked.map(list => list[0].key).join("|");
      const group = groups.get(key) ?? {offers: [], measures: picked.map(list => list[0])};
      group.offers.push(d);
      groups.set(key, group);
    }
    // Map ekleme sırası sağlayıcı sırasıdır; eşit sayıda ilk görülen grup seçilir.
    const chosen = [...groups.values()].reduce<{ offers: Draft[]; measures: Measure[] } | null>((best, g) => !best || g.offers.length > best.offers.length ? g : best, null);
    for (const group of groups.values()) {
      if (groups.size > 1) suggest(marketQuery(query + " " + group.measures.map(m => m.text).join(" "))?.query ?? null, group.offers.length);
      if (group !== chosen) for (const d of group.offers) reasons.set(d, "Farklı ölçü");
    }
    if (chosen) referenceMeasures.push(...chosen.measures.map(m => m.text));
  }
  const candidates = drafts.filter(d => reasons.get(d) === null);
  const reference: MarketReference = card && cardMeasures ? {
    storage: storageOf(card.name), measures: [...cardMeasures!.values()].flat().map(m => m.text), pack: packOf(card.name),
    condition: conditionOf(card.name), productId: kind === "barcode" ? mostCommon(hits.map(d => d.productId).filter((id): id is string => !!id)) : null,
  } : {
    storage: storageOf(query) ?? mostCommon(candidates.map(d => d.storage)) ?? null,
    measures: referenceMeasures,
    // Sorguda paket adedi yoksa tek adet karşılaştırılır; tek adet teklif yoksa en sık paket adedi.
    pack: /\d\s*['’]?\s*(li|lı|lu|lü|adet|paket)(?![\p{L}\p{N}])/iu.test(query) ? packOf(query)
      : candidates.some(d => d.pack === 1) ? 1 : mostCommon(candidates.map(d => d.pack)) ?? 1,
    condition: conditionOf(query),
    productId: kind === "barcode" ? mostCommon(hits.map(d => d.productId).filter((id): id is string => !!id)) : null,
  };
  const offers = drafts.map((d): MarketOffer => {
    // Önce model/barkod/ölçü gerekçesi; yoksa varyant (kapasite, paket, durum) denetlenir.
    const reason = reasons.get(d) ?? (cardMeasures && cardMeasureReason(d, cardMeasures)) ?? variantReason(d, reference);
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

/**
 * Arama sonucunun seçili ürüne bağlı olup olmadığını denetler; bağlanamıyorsa gerekçeyi, bağlıysa null döner (#21).
 * - Barkod araması: sorgu ürünün barkodu olmalı ve barkod tekliflerde doğrulanmış olmalı.
 * - Metin araması: sorgu ürünün adı olmalı (kullanıcının yazdığı başka sorgu veya model seçeneği bağımsız aramadır).
 *   Karşılaştırılan varyant (kapasite, ölçü, paket adedi) ürün adından gelmeli; ad bunları içermiyorsa ve arama
 *   tekliflerden bir varyant seçtiyse ürünün varyantı doğrulanamaz.
 */
export function listingLink(listing: { name: string; barcode?: string },
  result: Pick<MarketResult, "query" | "kind" | "modelCheck" | "reference">): string | null {
  if (result.kind === "barcode") {
    if (!listing.barcode || listing.barcode !== result.query) return "Bu arama seçili ürünün barkoduyla yapılmadı; öneri seçili ürüne bağlanamıyor.";
    return result.modelCheck === "verified" ? null : "Ürünün barkodu tekliflerde doğrulanamadı.";
  }
  const own = marketQuery(listing.name.trim().slice(0, 120));
  if (!own || own.query !== result.query) return "Bu arama seçili ürünün adıyla yapılmadı; bağımsız arama sonuçları öneriye kullanılmaz. Ürünü yeniden seçin.";
  const storage = storageOf(listing.name), measures = new Set(measuresOf(listing.name).map(m => m.dim + ":" + m.key));
  const missing: string[] = [];
  if (result.reference.storage && result.reference.storage !== storage) missing.push(result.reference.storage.replaceAll("+", " · "));
  for (const m of measuresOf(result.reference.measures.join(" "))) if (!measures.has(m.dim + ":" + m.key)) missing.push(m.text);
  if (result.reference.pack !== packOf(listing.name)) missing.push(result.reference.pack + " adet");
  return missing.length ? `Ürün adında varyant bilgisi yok veya farklı: arama ${missing.join(", ")} tekliflerini karşılaştırdı. Ürün adına kapasite, ölçü veya paket adedini ekleyin ya da barkodla arayın.` : null;
}
