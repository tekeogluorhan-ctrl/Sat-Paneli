/**
 * Piyasa Analizi teşhisi (#30): tek bir SerpApi yanıtını panelin kullandığı adımlardan geçirir
 * (shopping_results → serpOffers → compareOffers) ve yalnızca beyaz listedeki alanları döndürür.
 *
 * Çıktıda API anahtarı, istek URL'si, satıcı/Google bağlantısı, ürün kimliği, sayfa belirteci, görsel veya
 * mağaza adı bulunmaz. Metin alanlarında geçen bağlantılar ve verilen gizli değerler maskelenir.
 * Salt okunur: kayıt yazmaz, log tutmaz; ağ çağrısı scripts/market-diagnose.ts içindedir.
 */
import { compareOffers, marketQuery, serpOffers, shippingText, storageOf, type OfferGroup } from "./market";

/** Panelin SerpApi'ye gönderdiği gizli olmayan parametreler (market-search.ts → serpApiUrl ile aynı). */
export const sentParameters = {engine: "google_shopping", gl: "tr", hl: "tr", google_domain: "google.com.tr"} as const;
/** Sağlayıcının yankıladığı parametrelerden gösterilebilenler (anahtar, URL ve belirteç içermez). */
const echoedKeys = ["engine", "q", "gl", "hl", "google_domain", "device", "location_requested", "location_used"] as const;
const informationKeys = ["query_displayed", "total_results", "shopping_results_state", "organic_results_state"] as const;

export const groupNames: Record<OfferGroup, string> = {
  verified: "Karşılaştırılabilir", "missing-shipping": "Karşılaştırılabilir (kargo eksik)", "other-currency": "Başka para birimi",
  "unknown-currency": "Para birimi belirsiz", similar: "Benzer", "no-price": "Fiyatsız",
};

export type DiagnosisRow = {
  /** Yanıttaki dizi (panel yalnızca shopping_results okur). */
  list: string; position: number | null; title: string; price: string | null;
  /** Sağlayıcının kargo metni (delivery); panelin kargo yorumu ayrı. */
  delivery: string | null; shipping: string | null;
  /** Panel grubu ve gerekçesi; panelin okumadığı dizilerde null. */
  group: string | null; reason: string | null;
  /** Hedef model (ör. "TKM 3341") başlıkta geçiyor mu; aranan kapasite (ör. 128GB) başlıkta yazıyor mu. */
  target: boolean; capacity: "yes" | "missing" | "different" | null;
};
export type Diagnosis = {
  query: string; target: string; sent: typeof sentParameters & {q: string};
  echoed: Record<string, string> | "doğrulanamadı";
  information: Record<string, string | number> | "doğrulanamadı";
  status: string | "doğrulanamadı";
  /** Yanıttaki her ürün dizisinin uzunluğu (adlar gizli değildir). */
  lists: Record<string, number>;
  counts: {provider: number; normalized: number; groups: Record<string, number>; targetProvider: number; targetOther: number; targetCompared: number};
  /** Hedef modelin kaybolduğu aşama. */
  stage: string;
  rows: DiagnosisRow[];
};

const isBag = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null;

/** Bağlantıları ve verilen gizli değerleri maskeler, kontrol karakterlerini ve aşırı uzunluğu temizler. */
export function scrub(value: unknown, secrets: string[] = [], max = 200): string | null {
  let s = text(value);
  if (s === null) return null;
  for (const secret of secrets) if (secret && secret.length >= 6) s = s.split(secret).join("[gizli]");
  s = s.replace(/\b(?:https?|ftp):\/\/\S+/gi, "[bağlantı]").replace(/\bwww\.\S+/gi, "[bağlantı]")
    .replace(/\b(?:api_key|apikey|token|session|sid)=\S+/gi, "[gizli]")
    .replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
}

/** Hedef model: sorgudaki marka sonrası ilk model kodunu taşıyan kelimeler ("TKM 3341", "iPhone 15", "M17"). */
export function targetOf(query: string): string {
  const words = query.split(/\s+/).filter(Boolean);
  const code = words.findIndex(w => /\d/.test(w) && !/^\d+(?:[.,]\d+)?\s*(?:gb|tb)$/i.test(w));
  if (code < 0) return query;
  const start = code > 0 && /^\d+$/.test(words[code]) ? code - 1 : code;
  return words.slice(start, code + 1).join(" ");
}
const words = (s: string) => s.toLocaleLowerCase("tr-TR").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Başlıkta hedef model geçiyor mu: kelimeler arasında boşluk/tire olabilir veya bitişik yazılabilir ("TKM3341");
 * hedef kelime ortasında başlamaz ve ardından rakam gelmez (M17 ≠ M170, iPhone 15 ≠ iPhone 150).
 */
export function hasTarget(title: string, target: string) {
  const parts = words(target);
  if (!parts.length) return false;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${parts.map(escape).join("[^\\p{L}\\p{N}]*")}(?!\\p{N})`, "u");
  return pattern.test(title.toLocaleLowerCase("tr-TR"));
}
function capacityOf(title: string, query: string): DiagnosisRow["capacity"] {
  const want = storageOf(query);
  if (!want) return null;
  const has = storageOf(title);
  if (!has) return "missing";
  return has.split("+").includes(want) ? "yes" : "different";
}

/** Yanıttaki ürün öğesi içeren diziler: üst düzey diziler ve categorized_shopping_results[].shopping_results. */
function productLists(body: Record<string, unknown>) {
  const lists: [string, Record<string, unknown>[]][] = [];
  for (const [key, value] of Object.entries(body)) {
    if (!Array.isArray(value)) continue;
    const items = value.filter(isBag);
    if (key === "categorized_shopping_results") {
      items.forEach((group, i) => {
        if (Array.isArray(group.shopping_results)) lists.push([`${key}[${i}].shopping_results`, group.shopping_results.filter(isBag)]);
      });
    } else if (items.some(item => typeof item.title === "string" && ("price" in item || "extracted_price" in item))) lists.push([key, items]);
  }
  return lists;
}

/**
 * Tek sorgunun teşhisi. body: SerpApi'nin ham JSON yanıtı (yalnızca bellekte işlenir). secrets: çıktıda
 * kesinlikle geçmemesi gereken değerler (API anahtarı).
 */
export function diagnoseMarket(rawQuery: string, body: unknown, secrets: string[] = [], target?: string): Diagnosis {
  const parsed = marketQuery(rawQuery);
  if (!parsed) throw new Error("Geçersiz sorgu.");
  const query = parsed.query, wanted = target ?? targetOf(query);
  const bag = isBag(body) ? body : {};
  const pick = (source: unknown, keys: readonly string[]) => {
    if (!isBag(source)) return "doğrulanamadı" as const;
    const out: Record<string, string> = {};
    for (const key of keys) { const v = scrub(source[key], secrets, 120); if (v !== null) out[key] = v; }
    return out;
  };
  const metadata = isBag(bag.search_metadata) ? bag.search_metadata : null;
  const lists = productLists(bag);
  const shopping = lists.find(([name]) => name === "shopping_results")?.[1] ?? [];
  // Panelle aynı adımlar: aynı sorgu, aynı tür, aynı dönüştürme ve karşılaştırma.
  const compared = compareOffers(query, parsed.kind, serpOffers(shopping));
  const byPosition = new Map(compared.offers.map(o => [o.position, o]));
  const rows: DiagnosisRow[] = [];
  for (const [name, items] of lists) {
    items.forEach((item, i) => {
      const title = scrub(item.title, secrets) ?? "";
      const position = typeof item.position === "number" ? item.position : i + 1;
      const offer = name === "shopping_results" ? byPosition.get(position) ?? null : null;
      rows.push({list: name, position, title, price: scrub(item.price, secrets, 60), delivery: scrub(item.delivery, secrets, 120),
        shipping: offer ? shippingText(offer.shipping) : null,
        group: offer ? groupNames[offer.group] : null, reason: offer ? scrub(offer.reason, secrets, 120) : null,
        target: hasTarget(title, wanted), capacity: capacityOf(title, query)});
    });
  }
  const groups: Record<string, number> = {};
  for (const o of compared.offers) groups[groupNames[o.group]] = (groups[groupNames[o.group]] ?? 0) + 1;
  const panelRows = rows.filter(r => r.list === "shopping_results");
  const targetProvider = panelRows.filter(r => r.target).length;
  const targetOther = rows.filter(r => r.list !== "shopping_results" && r.target).length;
  const targetCompared = panelRows.filter(r => r.target && r.group === "Karşılaştırılabilir").length;
  const capacityKnown = storageOf(query) !== null;
  const stage = !Array.isArray(bag.shopping_results) ? "Sağlayıcı yanıtında shopping_results yok"
    : targetProvider === 0 ? (targetOther ? "Hedef model yalnızca panelin okumadığı dizide" : "Hedef model sağlayıcı yanıtında yok")
    : panelRows.filter(r => r.target).length > compared.offers.filter(o => hasTarget(o.title, wanted)).length ? "Hedef model dönüştürmede kayboluyor"
    : capacityKnown && panelRows.every(r => !r.target || r.capacity !== "yes") ? "Hedef model var; aranan kapasite başlıkta yok veya farklı"
    : targetCompared === 0 ? "Hedef model ve kapasite var; eşleşme kuralı eliyor (gerekçeye bakın)"
    : "Hedef model karşılaştırmaya girdi";
  return {
    query, target: wanted, sent: {...sentParameters, q: query},
    echoed: pick(bag.search_parameters, echoedKeys), information: pick(bag.search_information, informationKeys),
    status: scrub(metadata?.status, secrets, 40) ?? "doğrulanamadı",
    lists: Object.fromEntries(lists.map(([name, items]) => [name, items.length])),
    counts: {provider: shopping.length, normalized: compared.offers.length, groups, targetProvider, targetOther, targetCompared},
    stage, rows,
  };
}

const cell = (v: string | number | boolean | null) => v === null ? "—" : typeof v === "boolean" ? (v ? "evet" : "hayır") : String(v).replace(/\|/g, "/");
/** İnsan okunur Markdown raporu; yalnızca Diagnosis alanlarından üretilir. */
export function diagnosisMarkdown(d: Diagnosis): string {
  const kv = (o: Record<string, string | number> | string) => typeof o === "string" ? o : Object.entries(o).map(([k, v]) => `${k}=${v}`).join(", ") || "—";
  const lines = [
    `## ${cell(d.query)}`, "",
    `- Gönderilen: ${kv(d.sent)}`,
    `- Sağlayıcının yankıladığı: ${kv(d.echoed)}`,
    `- Arama bilgisi: ${kv(d.information)} · durum: ${d.status}`,
    `- Yanıttaki ürün dizileri: ${kv(d.lists)}`,
    `- shopping_results: ${d.counts.provider} · panel teklifi: ${d.counts.normalized} · gruplar: ${kv(d.counts.groups)}`,
    `- Hedef "${cell(d.target)}": shopping_results içinde ${d.counts.targetProvider}, diğer dizilerde ${d.counts.targetOther}, karşılaştırılabilir ${d.counts.targetCompared}`,
    `- **Aşama:** ${d.stage}`, "",
    "| Dizi | # | Başlık | Fiyat metni | Kargo metni (sağlayıcı) | Kargo (panel) | Grup | Gerekçe | Hedef | Kapasite |",
    "|---|---:|---|---|---|---|---|---|---|---|",
    ...d.rows.map(r => `| ${cell(r.list)} | ${cell(r.position)} | ${cell(r.title)} | ${cell(r.price)} | ${cell(r.delivery)} | ${cell(r.shipping)} | ${cell(r.group)} | ${cell(r.reason)} | ${cell(r.target)} | ${cell(r.capacity)} |`),
  ];
  return lines.join("\n");
}
