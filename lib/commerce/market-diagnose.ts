/**
 * Piyasa Analizi teşhisi (#30): tek bir SerpApi yanıtını panelin kullandığı adımlardan geçirir
 * (shopping_results → serpOffers → compareOffers) ve yalnızca beyaz listedeki alanları döndürür.
 *
 * Teşhis hesabı (hedef model, kapasite, panel grubu, aşama) özgün metinle yapılır; maskeleme yalnızca çıktıya
 * uygulanır. Çıktıda API anahtarı, URL, bağlantı ve mağaza adı bulunmaz: anahtar ve yanıttaki mağaza adları
 * (`source`) her dinamik alanda (sorgu dahil) maskelenir; ürün kimliği, belirteç ve görsel alanları hiç okunmaz.
 * Salt okunur: kayıt yazmaz, log tutmaz.
 */
import { compareOffers, marketQuery, serpOffers, shippingText, storageOf, type MarketOffer, type OfferGroup } from "./market";
import { serpApiUrl } from "./market-search";

/** Panelin SerpApi'ye gönderdiği gizli olmayan parametreler (market-search.ts → serpApiUrl ile aynı). */
export const sentParameters = {engine: "google_shopping", gl: "tr", hl: "tr", google_domain: "google.com.tr"} as const;
/** serpOffers'ın aldığı en çok öğe (market.ts: slice(0, 60)); testte panelle uyumu denetlenir. */
export const panelOfferLimit = 60;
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
  information: Record<string, string> | "doğrulanamadı";
  status: string;
  /** Yanıttaki her ürün dizisinin uzunluğu; güvenilir şema adları korunur, bilinmeyen adlar "bilinmeyen-dizi-N" olur. */
  lists: Record<string, number>;
  counts: {provider: number; normalized: number; groups: Record<string, number>; targetProvider: number; targetOther: number; targetCompared: number};
  /** Hedef modelin kaybolduğu veya kaldığı aşama. */
  stage: string;
  rows: DiagnosisRow[];
};

const isBag = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Maskelemeden önce metin ve gizli değerler aynı biçime getirilir: Unicode NFKC (bölünemez ve dar boşluk normal
 * boşluğa, ayrışık harfler birleşik biçime döner), biçim karakterleri (sıfır genişlikli boşluk, yön işaretleri)
 * atılır, kontrol karakterleri ve her tür boşluk tek boşluğa iner.
 */
const normalize = (s: string) => s.normalize("NFKC").replace(/\p{Cf}+/gu, "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/gu, " ").trim();

/**
 * s[open] "(" ise bağlantı hedefinin bittiği konumu (kapanış ")" sonrası) döndürür. Parantez derinliği sayılır
 * (hedefte istenen sayıda dengeli parantez olabilir), "\" sonraki karakteri kaçışlar. Parantez kapanmıyorsa hedef
 * ilk boşlukta (yoksa metin sonunda) biter: yol yine çıktıya taşınmaz.
 */
function destinationEnd(s: string, open: number) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "\\") { i++; continue; }
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i + 1;
  }
  const space = s.slice(open).search(/\s/);
  return space < 0 ? s.length : open + space;
}

/**
 * Sağlayıcı metnindeki Markdown ve HTML bağlantılarını düz metne indirir; görünür etiket kalır, bağlantı hedefi
 * (göreli dahil) çıktıya taşınmaz:
 * - [metin](hedef), ![alt](hedef) → metin; hedefte iç içe dengeli parantez olabilir. [metin][ref] → metin.
 * - [ref]: hedef tanımı ve <otomatik-bağlantı> silinir.
 * - HTML etiketleri (<a href="/x">, <img src="...">, </a>) silinir, aradaki metin kalır; kapanmamış etiketteki
 *   href/src/srcset/action değeri de atılır.
 * İç içe bağlantılar için önce bütün hedefler atılır, sonra yalnızca hedefi olan köşeli parantezler açılır.
 */
function stripLinks(s: string) {
  s = s.replace(/<\/?[a-z][^<>]*>/gi, " ").replace(/<[^<>\s]+>/g, "")
    .replace(/\b(?:href|src|srcset|action|formaction)\s*=\s*(?:"[^"]*"?|'[^']*'?|[^\s>]+)>?/gi, " ").replace(/<\/?[a-z]+\b/gi, " ");
  // Hedefi olan köşeli parantezler işaretlenir; işaretli olanlar en içten dışa doğru açılır.
  const mark = "\u0000";
  let out = "", from = 0;
  for (let i = s.indexOf("]"); i >= 0; i = s.indexOf("]", from)) {
    const after = s.slice(i + 1);
    const ref = /^\s?\[[^[\]]*\]/.exec(after);
    const open = after[0] === "(" ? i + 1 : /^\s\(/.test(after) ? i + 2 : -1;
    if (open >= 0) { out += s.slice(from, i) + mark + "]"; from = destinationEnd(s, open); }
    else if (ref) { out += s.slice(from, i) + mark + "]"; from = i + 1 + ref[0].length; }
    else { out += s.slice(from, i + 1); from = i + 1; }
  }
  s = out + s.slice(from);
  for (let i = 0; i < 20; i++) {
    const next = s.replace(/!?\[([^[\]]*)\u0000\]/g, "$1");
    if (next === s) break;
    s = next;
  }
  return s.replace(/\u0000/g, "").replace(/\[[^[\]]+\]:\s*\S+/g, "").replace(/\s+/g, " ").trim();
}

/**
 * "mailto:" bağlantısının bittiği konum: boşluk, <, >, [ veya ] gelene kadar sürer; parametre değerlerindeki dengeli
 * parantezler (ör. ?subject=Takip(No(5))) bağlantıya dahildir, eşi olmayan ")" (ör. "(mailto:x@y.com)") dahil değildir.
 * Sondaki noktalama (. , ; : ! ? tırnak) bağlantı dışındaki metin sayılır.
 */
function mailtoEnd(s: string, start: number) {
  let i = start, depth = 0;
  for (; i < s.length && !/[\s<>[\]]/.test(s[i]); i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && depth-- === 0) break;
  }
  while (i > start && /[.,;:!?'"’]/.test(s[i - 1])) i--;
  return i;
}

/** Düz e-posta adresi: harf/rakamla başlayan yerel kısım (kesme işareti ve RFC 5322 işaretleri dahil) ve noktalı alan adı. */
const emailPattern = /[\p{L}\p{N}][\p{L}\p{N}._%+'’!#$&*=?^`{|}~-]*@[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)+/gu;

/**
 * E-posta adreslerini "[e-posta]" yapar: önce "mailto:" bağlantısının tamamı (adres ve parantezli değerler dahil bütün
 * parametreler), sonra düz adresin tamamı (kesme işaretli yerel kısım ve noktalı alan adı birlikte; Unicode dahil).
 * Mağaza adı ve alan adı maskelemesinden önce çalışır; böylece adresin bir parçası açıkta kalmaz. Noktasız alanlı
 * ürün kodları (AB-12@2x) e-posta sayılmaz.
 */
function maskEmails(s: string) {
  let out = "", from = 0;
  for (const m of s.matchAll(/\bmailto:/giu)) {
    if (m.index < from) continue;
    out += s.slice(from, m.index) + "[e-posta]";
    from = mailtoEnd(s, m.index + m[0].length);
  }
  return (out + s.slice(from)).replace(emailPattern, "[e-posta]");
}

/**
 * Bağlantıları (Markdown bağlantı hedefi, şemalı adres, www., alan adı), e-posta adreslerini, anahtar/belirteç parametrelerini ve verilen
 * gizli değerleri (anahtar, mağaza adları; büyük/küçük harf duyarsız) maskeler; kontrol karakterlerini ve aşırı
 * uzunluğu temizler. Metin ve gizli değerler önce aynı Unicode/boşluk biçimine getirilir (normalize).
 * secrets içindeki değerler (anahtar) "[gizli]", stores içindekiler (mağaza adları) "[mağaza]" olur.
 */
export function scrub(value: unknown, secrets: string[] = [], max = 200, stores: string[] = []): string | null {
  const raw = text(value);
  if (raw === null) return null;
  // Bağlantılar maskelemeden önce düz metne iner: "[Örnek Mağaza](/x)" içindeki ad da maskelenir.
  let s = maskEmails(stripLinks(normalize(raw)));
  const hidden = [...secrets.map(v => [v, "[gizli]"] as const), ...stores.map(v => [v, "[mağaza]"] as const)]
    .map(([v, label]) => [normalize(v), label] as const)
    // Anahtar en az 3 karakter; harf/rakam içeren kısa mağaza adı (3 karakterden az) yalnızca bağımsız kelime olarak.
    .filter(([v, label]) => v.length >= 3 || label === "[mağaza]" && /[\p{L}\p{N}]/u.test(v))
    // Uzun değer önce: "Gizli Mağaza A.Ş." ondan kısa "Gizli Mağaza"dan önce maskelenir.
    .sort((a, b) => b[0].length - a[0].length);
  for (const [secret, label] of hidden) s = secret.length >= 3 ? maskAll(s, secret, label) : maskWord(s, secret, label);
  s = s.replace(/\b(?:https?|ftp):\/\/\S+/gi, "[bağlantı]").replace(/\bwww\.\S+/gi, "[bağlantı]")
    .replace(/(?<![\p{L}\p{N}@])(?:[\p{L}\p{N}-]+\.)+(?:com|net|org|info|biz|io|co|shop|store|app|example|tr|de|it|uk|fr|es|nl|eu)(?![\p{L}\p{N}-])(?:\/\S*)?/giu, "[bağlantı]")
    .replace(/\b(?:api_key|apikey|key|token|session|sid)=\S+/gi, "[gizli]")
    .replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
}

/**
 * Değerin bütün geçişlerini maskeler: Türkçe (İ/ı) ve genel küçük harf karşılaştırması, ardından harf duyarsız düzenli ifade.
 * Türkçe küçük harfe çevirme bu harflerde uzunluğu korur; korumazsa yalnızca düzenli ifade kullanılır.
 */
function maskAll(s: string, secret: string, label: string) {
  for (const lower of [(v: string) => v.toLocaleLowerCase("tr-TR"), (v: string) => v.toLowerCase()]) {
    const hay = lower(s), needle = lower(secret);
    if (hay.length !== s.length || !needle) continue;
    let out = "", from = 0;
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) { out += s.slice(from, i) + label; from = i + needle.length; }
    s = out + s.slice(from);
  }
  return s.replace(new RegExp(escape(secret), "giu"), label);
}

/**
 * Kısa değeri yalnızca bağımsız kelime olarak maskeler (Türkçe ve genel harf duyarsız). Önünde/arkasında harf veya
 * rakam, ya da ürün kodu bağlacıyla (- _ / . + ve ardından harf/rakam) devam eden bir kod parçası varsa dokunmaz:
 * "XY" maskelenir; "XYZ", "aXY", "XY-200", "AB/XY", "XY.5" korunur. Cümle sonundaki "XY." maskelenir.
 */
function maskWord(s: string, word: string, label: string) {
  const pattern = (w: string) => new RegExp(
    `(?<![\\p{L}\\p{N}])(?<![\\p{L}\\p{N}][-_/.+])${escape(w)}(?![\\p{L}\\p{N}])(?![-_/.+][\\p{L}\\p{N}])`, "gu");
  for (const lower of [(v: string) => v.toLocaleLowerCase("tr-TR"), (v: string) => v.toLowerCase()]) {
    const hay = lower(s), needle = lower(word);
    if (hay.length !== s.length || !needle) continue;
    let out = "", from = 0;
    for (const m of hay.matchAll(pattern(needle))) { out += s.slice(from, m.index) + label; from = m.index + needle.length; }
    s = out + s.slice(from);
  }
  return s;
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

/** Rapora adıyla yazılan güvenilir şema dizileri; categorized_shopping_results[i].shopping_results indeksiyle yazılır. */
const knownLists = new Set(["shopping_results", "inline_shopping_results"]);
/** Sağlayıcının bilinmeyen dizi adı rapora yazılmaz (anahtar, mağaza adı veya bağlantı taşıyabilir); yanıttaki sırayla numaralanır. */
export const unknownListName = (n: number) => `bilinmeyen-dizi-${n}`;

/**
 * Yanıttaki ürün dizileri, rapor adlarıyla. shopping_results panelin okuduğu dizidir ve öğelerinde fiyat olmasa da her
 * zaman alınır; diğer üst düzey diziler ve categorized_shopping_results[].shopping_results başlıklı ürün öğesi taşıyorsa
 * alınır. Dizi özeti ve teklif tablosu bu adı kullanır.
 */
function productLists(body: Record<string, unknown>) {
  const lists: [string, Record<string, unknown>[]][] = [];
  const product = (item: Record<string, unknown>) => typeof item.title === "string" && ["price", "extracted_price", "product_id", "source"].some(k => k in item);
  let unknown = 0;
  for (const [key, value] of Object.entries(body)) {
    if (!Array.isArray(value)) continue;
    const items = value.filter(isBag);
    if (key === "shopping_results") lists.unshift([key, items]);
    else if (key === "categorized_shopping_results") {
      items.forEach((group, i) => {
        if (Array.isArray(group.shopping_results)) lists.push([`${key}[${i}].shopping_results`, group.shopping_results.filter(isBag)]);
      });
    } else if (items.some(product)) lists.push([knownLists.has(key) ? key : unknownListName(++unknown), items]);
  }
  return lists;
}

/** Teklif ile kaynak satır: serpOffers sırasını izleyen, kurallara katılmayan iç alan. */
type Tagged = MarketOffer & {diagnosticRow?: number};
type Evaluated = {list: string; row: DiagnosisRow; offer: Tagged | null};

/** Hedef modelin aşaması; panelin kendi kararına (match, group) ve hedef/kapasite işaretlerine dayanır. */
function stageOf(hasMain: boolean, main: Evaluated[], targetOther: number, capacityKnown: boolean) {
  const targets = main.filter(e => e.row.target);
  if (!targets.length) {
    if (targetOther) return "Hedef model yalnızca panelin okumadığı dizide";
    return hasMain ? "Hedef model sağlayıcı yanıtında yok" : "Sağlayıcı yanıtında shopping_results yok";
  }
  const offers = targets.map(e => e.offer).filter((o): o is Tagged => !!o);
  if (!offers.length) return "Hedef model dönüştürmede kayboluyor";
  const exact = offers.filter(o => o.match === "exact");
  if (exact.length) {
    // Panel eşleşmeyi kabul etti; kalan sorun fiyat, para birimi veya kargodur (kural reddi değil).
    const has = (g: OfferGroup) => exact.some(o => o.group === g);
    if (has("verified")) return "Hedef model karşılaştırmaya girdi";
    if (has("missing-shipping")) return "Hedef model eşleşti; kargo bilgisi eksik (ilan fiyatı karşılaştırılabilir)";
    if (has("other-currency")) return "Hedef model eşleşti; teklif başka para biriminde";
    if (has("unknown-currency")) return "Hedef model eşleşti; para birimi belirsiz";
    return "Hedef model eşleşti; teklif fiyatsız";
  }
  // Panel eşleşmeyi reddetti (match = similar): kapasite hiçbir hedef başlıkta yoksa varyant bilgisi eksiktir.
  if (capacityKnown && targets.every(e => e.row.capacity !== "yes")) return "Hedef model var; aranan kapasite başlıkta yok veya farklı";
  return "Hedef model ve kapasite var; eşleşme kuralı eliyor (gerekçeye bakın)";
}

/**
 * Tek sorgunun teşhisi. body: SerpApi'nin ham JSON yanıtı (yalnızca bellekte işlenir). secrets: çıktıda
 * kesinlikle geçmemesi gereken değerler (API anahtarı); yanıttaki mağaza adları ayrıca maskelenir.
 */
export function diagnoseMarket(rawQuery: string, body: unknown, secrets: string[] = [], target?: string): Diagnosis {
  const parsed = marketQuery(rawQuery);
  if (!parsed) throw new Error("Geçersiz sorgu.");
  const query = parsed.query, wanted = target ?? targetOf(query);
  const bag = isBag(body) ? body : {};
  const lists = productLists(bag);
  const hasMain = Array.isArray(bag.shopping_results);
  const mainItems: unknown[] = hasMain ? bag.shopping_results as unknown[] : [];
  // Panelle aynı adımlar, özgün veriyle. Taslağa eklenen kaynak satır numarası compareOffers'ın {...d} kopyasında kalır.
  const drafts = serpOffers(mainItems).map((d, i) => Object.assign(d, {diagnosticRow: i}));
  const compared = compareOffers(query, parsed.kind, drafts).offers as Tagged[];
  const byRow = new Map(compared.map(o => [o.diagnosticRow, o]));
  // serpOffers yalnızca nesne öğeleri alır ve sınırdan sonrasını bırakır: ham öğe → taslak sırası.
  const draftIndex = new Map<Record<string, unknown>, number>();
  mainItems.filter(isBag).slice(0, panelOfferLimit).forEach((item, i) => draftIndex.set(item, i));

  const evaluated: Evaluated[] = [];
  for (const [name, items] of lists) {
    items.forEach((item, i) => {
      const title = text(item.title) ?? "";
      const index = name === "shopping_results" ? draftIndex.get(item) : undefined;
      const offer = index === undefined ? null : byRow.get(index) ?? null;
      evaluated.push({list: name, offer, row: {
        list: name, position: typeof item.position === "number" ? item.position : i + 1, title,
        price: text(item.price), delivery: text(item.delivery),
        shipping: offer ? shippingText(offer.shipping) : null,
        group: offer ? groupNames[offer.group] : null, reason: offer?.reason ?? null,
        target: hasTarget(title, wanted), capacity: capacityOf(title, query),
      }});
    });
  }
  const main = evaluated.filter(e => e.list === "shopping_results");
  const groups: Record<string, number> = {};
  for (const o of compared) groups[groupNames[o.group]] = (groups[groupNames[o.group]] ?? 0) + 1;
  const targetOther = evaluated.filter(e => e.list !== "shopping_results" && e.row.target).length;
  const stage = stageOf(hasMain, main, targetOther, storageOf(query) !== null);

  // Maskeleme yalnızca çıktıya: anahtar ve yanıttaki bütün mağaza adları, her dinamik alanda.
  const stores = lists.flatMap(([, items]) => items.map(item => text(item.source))).filter((s): s is string => !!s);
  const out = (v: unknown, max?: number) => scrub(v, secrets, max, stores);
  const pick = (source: unknown, keys: readonly string[]) => {
    if (!isBag(source)) return "doğrulanamadı" as const;
    const picked: Record<string, string> = {};
    for (const key of keys) {
      // Gönderilen sabit alan adı (google.com.tr) gizli değildir; yalnızca birebir aynıysa maskesiz gösterilir.
      const v = key === "google_domain" && source[key] === sentParameters.google_domain ? sentParameters.google_domain : out(source[key], 120);
      if (v !== null) picked[key] = v;
    }
    return picked;
  };
  const metadata = isBag(bag.search_metadata) ? bag.search_metadata : null;
  const shownQuery = out(query) ?? "";
  return {
    query: shownQuery, target: out(wanted) ?? "", sent: {...sentParameters, q: shownQuery},
    echoed: pick(bag.search_parameters, echoedKeys), information: pick(bag.search_information, informationKeys),
    status: out(metadata?.status, 40) ?? "doğrulanamadı",
    lists: Object.fromEntries(lists.map(([name, items]) => [name, items.length])),
    counts: {provider: mainItems.length, normalized: compared.length, groups,
      targetProvider: main.filter(e => e.row.target).length, targetOther,
      targetCompared: main.filter(e => e.row.target && e.offer?.match === "exact" && (e.offer.group === "verified" || e.offer.group === "missing-shipping")).length},
    stage,
    rows: evaluated.map(({row}) => ({...row, title: out(row.title) ?? "", price: out(row.price, 60), delivery: out(row.delivery, 120), reason: out(row.reason, 120)})),
  };
}

/**
 * Raporlanan değer Markdown'da düz metin olarak yazılır: tablo ayıracı "/" olur, bağlantı, vurgu, HTML ve kod
 * oluşturabilen işaretler kaçışlanır (bağlantı hedefleri scrub'da zaten atılır).
 */
const cell = (v: string | number | boolean | null) => v === null ? "—" : typeof v === "boolean" ? (v ? "evet" : "hayır")
  : String(v).replace(/\|/g, "/").replace(/[\\`*_[\]()<>!#&~]/g, "\\$&");
/** İnsan okunur Markdown raporu; yalnızca maskelenmiş Diagnosis alanlarından, düz metin olarak üretilir. */
export function diagnosisMarkdown(d: Diagnosis): string {
  const kv = (o: Record<string, string | number> | string) => typeof o === "string" ? cell(o) : Object.entries(o).map(([k, v]) => `${cell(k)}=${cell(v)}`).join(", ") || "—";
  return [
    `## ${cell(d.query)}`, "",
    `- Gönderilen: ${kv(d.sent)}`,
    `- Sağlayıcının yankıladığı: ${kv(d.echoed)}`,
    `- Arama bilgisi: ${kv(d.information)} · durum: ${cell(d.status)}`,
    `- Yanıttaki ürün dizileri: ${kv(d.lists)}`,
    `- shopping_results: ${d.counts.provider} · panel teklifi: ${d.counts.normalized} · gruplar: ${kv(d.counts.groups)}`,
    `- Hedef "${cell(d.target)}": shopping_results içinde ${d.counts.targetProvider}, diğer dizilerde ${d.counts.targetOther}, karşılaştırılabilir ${d.counts.targetCompared}`,
    `- **Aşama:** ${d.stage}`, "",
    "| Dizi | # | Başlık | Fiyat metni | Kargo metni (sağlayıcı) | Kargo (panel) | Grup | Gerekçe | Hedef | Kapasite |",
    "|---|---:|---|---|---|---|---|---|---|---|",
    ...d.rows.map(r => `| ${cell(r.list)} | ${cell(r.position)} | ${cell(r.title)} | ${cell(r.price)} | ${cell(r.delivery)} | ${cell(r.shipping)} | ${cell(r.group)} | ${cell(r.reason)} | ${cell(r.target)} | ${cell(r.capacity)} |`),
  ].join("\n");
}

/**
 * CLI'nin sağlayıcı hata satırı: sorgunun sırası ve HTTP durum kodu. Hata yanıtında mağaza adları bilinemediği için
 * sorgu metni yazılmaz (operatör sırayı bilir); hata gövdesi okunmaz.
 */
export const httpFailureMarkdown = (index: number, total: number, status: number) =>
  `## Sorgu ${index + 1}/${total}\n\n- Sağlayıcı HTTP ${status} döndürdü; teşhis yapılamadı.`;

/**
 * Canlı teşhis: her sorgu için panelle aynı istek (serpApiUrl) ve teşhis. fetch dışarıdan verilir (testte ağsız).
 * Ham yanıt yalnızca bellekte; çıktı maskelenmiş Markdown.
 */
export async function diagnoseLive(queries: string[], key: string, request: typeof fetch = fetch, timeoutMs = 20_000): Promise<string[]> {
  const out: string[] = [];
  for (const [i, query] of queries.entries()) {
    const response = await request(serpApiUrl(query, key), {headers: {Accept: "application/json"}, signal: AbortSignal.timeout(timeoutMs)});
    if (!response.ok) { out.push(httpFailureMarkdown(i, queries.length, response.status)); continue; }
    out.push(diagnosisMarkdown(diagnoseMarket(query, await response.json(), [key])));
  }
  return out;
}
