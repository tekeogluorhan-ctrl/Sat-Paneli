import { amountText, recordKey, salesNames, storeKey, type Product, type SalesChannel } from "./model";
import { basisNames, categoryFor, commissionAmount, type CategoryMapping, type CommissionBasis, type CommissionRule } from "./commission";
import { netDirectSale } from "./direct-sale";
import { linkedPhysical, physicalCurrency, physicalValue } from "./inventory";
import { compareOffers, listingLink, marketQuery, plainText, safeLink, type MarketResult } from "./market";

export type AnalysisChannel = SalesChannel;
export const analysisNames = salesNames;
export type ProfitInputs = {
  sku: string; name: string; channel: AnalysisChannel; account?:string; currency: string;
  sale: number; purchase: number; shipping: number; extra: number; commissionBp: number; units: number;
};
export type ProfitRecord = ProfitInputs & { id: string; revision: string };
/**
 * Yalnızca bellekteki örnek kayıtlarda bulunan isteğe bağlı alan (#38): kayıtlı komisyon oranının matrahı. Sunucudaki
 * kayıtlarda yoktur; matrah bilinmediği için oran stok satış senaryosunda tek başına kullanılmaz.
 */
export type ProfitCommissionBasis = {
  commissionBasis?: CommissionBasis;
  /** Kargo ve diğer giderin KDV hariç olduğu doğrulanmış (yalnızca örnek kayıtlar). Gerçek kayıtlarda yoktur. */
  expenseBasis?: "net";
};
export type ProfitFilter = "all" | "profit" | "loss" | "even";
export const maxMoney = 999_999_999;
export const maxUnits = 100_000;
export const sameListing = (a: Pick<ProfitInputs,"sku"|"currency"|"channel"|"account">, b:Pick<ProfitInputs,"sku"|"currency"|"channel"|"account">) =>
  a.channel===b.channel && (a.channel==="manual"||(a.account??"")===(b.account??"")) && a.currency===b.currency && a.sku===b.sku;

export function measure(p: Pick<ProfitInputs,"sale"|"purchase"|"shipping"|"extra"|"commissionBp">) {
  const commission = Math.round(p.sale * p.commissionBp / 10_000);
  const cost = p.purchase + p.shipping + p.extra + commission;
  const profit = p.sale - cost;
  return { commission, cost, profit, margin: p.sale > 0 ? 100 * profit / p.sale : null };
}
export const money = (minor: number, currency: string) => amountText(minor / 100,currency,true);
export const percent = (v: number | null) => v === null ? "—" : (v<0?"−":"")+"%"+Math.abs(v).toLocaleString("tr-TR",{minimumFractionDigits:1,maximumFractionDigits:2});
export const signClass = (v:number) => v<0 ? "loss" : v>0 ? "positive" : "even";
export const groupMargin = (g:{sales:number;profit:number}) => g.sales>0?100*g.profit/g.sales:null;

export type ProfitGroup = {
  key:string;sku:string;name:string;currency:string;entries:ProfitRecord[];
  units:number;sales:number;cost:number;profit:number;purchase:number;shipping:number;extra:number;commission:number;
};
export function groupedCosts(records: ProfitRecord[]) {
  const groups = new Map<string,ProfitGroup>();
  for (const record of records) {
    const key = JSON.stringify([record.currency,record.sku]);
    const group = groups.get(key) ?? { key,sku:record.sku,name:record.name,currency:record.currency,entries:[], units:0,
      sales:0,cost:0,profit:0,purchase:0,shipping:0,extra:0,commission:0 };
    const unit = measure(record);
    group.entries.push(record);
    group.units += record.units;
    group.sales += record.sale * record.units;
    group.cost += unit.cost * record.units;
    group.profit += unit.profit * record.units;
    group.purchase += record.purchase * record.units;
    group.shipping += record.shipping * record.units;
    group.extra += record.extra * record.units;
    group.commission += unit.commission * record.units;
    groups.set(key,group);
  }
  return [...groups.values()];
}
export function filteredGroups(records:ProfitRecord[], currency:string, channel:string, filter:ProfitFilter, query:string) {
  const entries=records.filter(r=>r.currency===currency&&(channel==="all"||r.channel===channel));
  const term=query.trim().toLocaleLowerCase("tr");
  return groupedCosts(entries).filter(g=>(filter==="all"||profitStatus(g.profit)===filter)&&
    (!term||g.entries.some(r=>(r.name+" "+r.sku).toLocaleLowerCase("tr").includes(term))));
}
export function summarize(groups: ProfitGroup[]) {
  return groups.reduce((s,g)=>({units:s.units+g.units,sales:s.sales+g.sales,cost:s.cost+g.cost,profit:s.profit+g.profit}),{units:0,sales:0,cost:0,profit:0});
}
export function profitStatus(value:number): Exclude<ProfitFilter,"all"> {
  return value>0?"profit":value<0?"loss":"even";
}
export const statusNames: Record<ProfitFilter,string> = {all:"Tüm sonuçlar",profit:"Kârlı",loss:"Zararda",even:"Başabaş"};

export function parseMinor(input: string, optional = false): number | null {
  const value=input.trim();
  if (!value) return optional ? 0 : null;
  let whole: string, fraction: string;
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(value)) {
    [whole,fraction=""] = value.replace(/\./g,"").split(",");
  } else if (/^\d+(?:[.,]\d{1,2})?$/.test(value)) {
    [whole,fraction=""] = value.split(/[.,]/);
  } else { return null; }
  const result=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  return Number.isSafeInteger(result)&&result<=maxMoney ? result : null;
}
export const inputMinor = (n:number) => (n/100).toLocaleString("tr-TR",{useGrouping:false,maximumFractionDigits:2});

// ── Fiyat ve kâr önerisi (#21) ──────────────────────────────────────────────────────────────────
// Öneri salt okunurdur; mağaza fiyatı değiştirilmez. Tutarlar kuruştur. Piyasa aralığı yalnızca kesin eşleşen,
// fiyatı ve kargosu bilinen, ürünle aynı para birimindeki tekliflerden (kargo dahil toplam) kurulur; benzer teklifler
// (farklı varyant, uyumlu yedek parça…) aralığa ve hesaba girmez. Satıcının kargo maliyeti kârlılık kaydından gelir;
// teklifteki müşteri kargosu satıcı maliyeti sayılmaz.
export type PriceAction = "lower" | "keep" | "raise" | "review";
export const priceActionNames: Record<PriceAction, string> = {lower: "Düşür", keep: "Koru", raise: "Yükselt", review: "İncele"};
/** Önerinin dayandığı en az doğrulanmış teklif sayısı. */
export const minVerifiedOffers = 3;
export type PriceListing = Pick<ProfitInputs, "sku" | "channel" | "account" | "currency"> & { id?: string; name: string; barcode?: string; price: number | null };
export type PriceSource = { store: string; total: number; link: string | null };
export type PriceMarket = { currency: string; checkedAt: number; count: number; min: number | null; median: number | null; sources: PriceSource[] };
export type PriceAdvice = {
  action: PriceAction; current: number | null; suggested: number | null; target: number | null;
  market: PriceMarket; diffMin: number | null; diffMedian: number | null;
  currentProfit: number | null; suggestedProfit: number | null; floor: number | null; reasons: string[];
};
type MarketInput = Pick<import("./market").MarketResult, "currency" | "checkedAt" | "modelCheck" | "offers">;

/** Ürünle aynı kanal, mağaza, para birimi ve SKU'daki kârlılık kaydı; SKU yoksa eşleşme yapılmaz. */
export const findRecord = <T extends ProfitInputs>(records: T[], listing: PriceListing) =>
  listing.sku ? records.find(r => sameListing(r, listing)) ?? null : null;
/**
 * Aynı kanal, mağaza ve para biriminde aynı SKU'yu taşıyan birden çok katalog kaydı (ör. farklı barkodlu varyantlar)
 * varsa kârlılık kaydı hangi varyanta ait bilinemez.
 */
export const sharedSku = (catalog: PriceListing[], listing: PriceListing) =>
  !!listing.sku && catalog.some(p => p.id !== listing.id && sameListing(p, listing));
/** Ürün fiyatı (ana birim) → kuruş. */
export const priceMinor = (price: number | null) => price === null || !Number.isFinite(price) || price < 0 ? null : Math.round(price * 100);

/** Kesin eşleşen ve toplamı doğrulanmış tekliflerden en düşük ve ortanca toplam. */
export function marketRange(result: MarketInput): PriceMarket {
  // Aynı satıcının aynı ilanı bir kez sayılır; en düşük toplamı kalır. Kimlik, doğrudan ilan bağlantısı varsa satıcı +
  // bağlantıdır (Google ürün kimliği değişse de aynı ilan); yoksa satıcı + Google ürün kimliği + Google bağlantısı.
  const unique = new Map<string, MarketInput["offers"][number]>();
  for (const o of result.offers) {
    if (o.group !== "verified" || o.match !== "exact" || o.currency !== result.currency || o.total === null) continue;
    const key = offerKey(o), seen = unique.get(key);
    if (!seen || o.total < seen.total!) unique.set(key, o);
  }
  const verified = [...unique.values()];
  const totals = verified.map(o => o.total!).sort((a, b) => a - b);
  const mid = totals.length >> 1;
  const median = !totals.length ? null : totals.length % 2 ? totals[mid] : Math.round((totals[mid - 1] + totals[mid]) / 2);
  return {currency: result.currency, checkedAt: result.checkedAt, count: totals.length, min: totals[0] ?? null, median,
    sources: verified.map(o => ({store: o.store, total: o.total!, link: o.links.merchant ?? o.links.google})).sort((a, b) => a.total - b.total)};
}

/** Birim kârı hedefe (yoksa başabaşa) taşıyan en düşük satış fiyatı; komisyon yuvarlaması denetlenir. */
export function requiredSale(costs: Pick<ProfitInputs, "purchase" | "shipping" | "extra" | "commissionBp">, target: number): number | null {
  if (costs.commissionBp >= 10_000) return null;
  const fixed = costs.purchase + costs.shipping + costs.extra + target;
  let sale = Math.max(0, Math.ceil(fixed * 10_000 / (10_000 - costs.commissionBp)));
  while (sale > 0 && measure({...costs, sale: sale - 1}).profit >= target) sale--;
  while (measure({...costs, sale}).profit < target) sale++;
  return sale <= maxMoney ? sale : null;
}

/**
 * Düşür / Koru / Yükselt / İncele önerisi. Hedef, en düşük doğrulanmış teklif toplamıdır; fiyat hedef kârın (girilmediyse
 * başabaşın) altına indirilmez. Maliyet kaydı, mağaza fiyatı, aynı para birimi, doğrulanmış model ve en az
 * `minVerifiedOffers` teklif yoksa sayısal öneri yerine gerekçeli İncele döner.
 */
/**
 * link: aramanın seçili ürüne bağlanamama gerekçesi (`listingLink`, market.ts) ya da null. shared: aynı SKU başka
 * varyantta da var (`sharedSku`). target: "invalid" geçersiz dolu hedef alanıdır; düzeltilene kadar sayısal öneri yok.
 */
export function priceAdvice({listing, record, result, target: rawTarget, link = null, shared = false}: {
  listing: PriceListing; record: ProfitInputs | null; result: MarketInput; target: number | null | "invalid"; link?: string | null; shared?: boolean;
}): PriceAdvice {
  const target = rawTarget === "invalid" ? null : rawTarget;
  // Seçili ürüne bağlanamayan aramanın piyasa değerleri, farkları ve kaynakları karta taşınmaz.
  const range = marketRange(result), current = listing.price, reasons: string[] = [];
  const market: PriceMarket = link ? {currency: range.currency, checkedAt: range.checkedAt, count: 0, min: null, median: null, sources: []} : range;
  const base = {current, target, market, suggested: null, floor: null, suggestedProfit: null,
    diffMin: current !== null && market.min !== null && listing.currency === market.currency ? current - market.min : null,
    diffMedian: current !== null && market.median !== null && listing.currency === market.currency ? current - market.median : null};
  // Aynı SKU başka varyantta da varsa kayıt hiçbir kâr hesabına ve gerekçeye katılmaz.
  const usable = record && !shared && sameListing(record, listing) ? record : null;
  const currentProfit = usable && current !== null ? measure({...usable, sale: current}).profit : null;
  if (!usable && !shared) reasons.push("Maliyet girdisi yok: Fiyat ve maliyet planı ekranında bu mağaza, para birimi ve SKU için alış, kargo, diğer maliyet ve komisyonu kaydedin.");
  if (current === null) reasons.push("Mağazadaki satış fiyatı okunamadı.");
  if (listing.currency !== market.currency) reasons.push(`Piyasa teklifleri ${market.currency}; ürün ${listing.currency}. Para birimleri karıştırılmaz.`);
  if (result.modelCheck !== "verified") reasons.push("Ürün eşleşmesi belirsiz: aramayı tam model adı veya barkodla daraltın.");
  else if (!link && market.count < minVerifiedOffers) reasons.push(`Yeterli doğrulanmış teklif yok: ${market.count} / ${minVerifiedOffers}. Farklı varyant, uyumlu parça ve kargosu bilinmeyen teklifler sayılmaz.`);
  if (link) reasons.push(link);
  if (shared) reasons.push("Bu mağazada aynı SKU'yu taşıyan başka bir ürün veya varyant var; kârlılık kaydı hangi varyanta ait olduğu bilinemediği için kullanılmadı.");
  if (rawTarget === "invalid") reasons.push("Hedef birim kâr geçersiz: tutarı 150,00 biçiminde yazın veya alanı boşaltın.");
  if (usable && current !== null && usable.sale !== current) reasons.push(`Kârlılık kaydındaki satış fiyatı ${money(usable.sale, listing.currency)}; hesapta mağaza fiyatı ${money(current, listing.currency)} kullanıldı.`);
  const blocked = !usable || current === null || listing.currency !== market.currency || result.modelCheck !== "verified" || market.count < minVerifiedOffers
    || !!link || shared || rawTarget === "invalid";
  if (blocked) return {...base, action: "review", currentProfit, reasons};

  const goal = market.min!, floor = requiredSale(usable!, target ?? 0);
  const limit = target === null ? "başabaş" : "hedef kâr (" + money(target, listing.currency) + ")";
  const at = (sale: number) => measure({...usable!, sale}).profit;
  if (target === null) reasons.push("Hedef kâr girilmedi; alt sınır başabaş fiyatıdır.");
  const done = (action: PriceAction, suggested: number | null, why: string) =>
    ({...base, action, suggested, floor, currentProfit, suggestedProfit: suggested === null ? null : at(suggested), reasons: [why, ...reasons]});
  if (floor === null) return done("review", null, "Komisyon oranıyla kâr eden bir satış fiyatı hesaplanamıyor.");
  const goalText = "En düşük doğrulanmış teklif " + money(goal, listing.currency) + " (kargo dahil)";
  const fmt = (n: number) => money(n, listing.currency);
  const Limit = limit[0].toUpperCase() + limit.slice(1);
  // Mevcut fiyatta bile alt sınır karşılanmıyorsa fiyatı piyasanın üstüne taşıyan sayısal öneri verilmez.
  if (floor > current!) {
    return done("review", null, floor > goal
      ? `${Limit} için en az ${fmt(floor)} gerekir; bu, en düşük doğrulanmış teklifin (${fmt(goal)}, kargo dahil) ${fmt(floor - goal)} üzerinde. Mevcut fiyatta birim kâr ${fmt(at(current!))}. Maliyetleri veya hedefi gözden geçirin.`
      : `${goalText}; mevcut fiyatta ${limit} karşılanmıyor. Maliyetleri veya hedefi gözden geçirin.`);
  }
  if (current! > goal) {
    const next = Math.max(goal, floor);
    if (next < current!) {
      return done("lower", next, next === goal
        ? `${goalText}; bu fiyatta birim kâr ${fmt(at(goal))} ve ${limit} karşılanıyor.`
        : `${goalText}; bu fiyatta birim kâr ${fmt(at(goal))} olur ve ${limit} altında kalır. ${Limit} korunarak inilebilecek en düşük fiyat ${fmt(next)}; bu fiyat en düşük doğrulanmış tekliften ${fmt(next - goal)} yüksektir.`);
    }
    return done("keep", current, `${goalText}; fiyatı indirmek ${limit} altına düşürür.`);
  }
  if (current! < goal) {
    // floor ≤ current < goal: en düşük teklife kadar yükseltmek alt sınırı da karşılar.
    return done("raise", goal, `${goalText}; fiyatınız bunun ${fmt(goal - current!)} altında. ${fmt(goal)} fiyatında en düşük doğrulanmış teklifle aynı fiyatta olursunuz.`);
  }
  return done("keep", current, `${goalText}; fiyatınız en düşük doğrulanmış teklifle aynı.`);
}

// ── Piyasa istatistiği ve yeniden alım senaryosu (#27) ─────────────────────────────────────────
// İki ayrı grup: "İlan fiyatı" (kesin eşleşen, aynı para birimindeki geçerli fiyat; kargo boş/koşullu olabilir) ve
// "Kargo dahil toplam" (yalnızca kargosu doğrulanmış toplam). Ortalama, grubun benzersiz tekliflerinin aritmetik
// ortalamasıdır: toplam kuruş teklif sayısına bölünür ve bir kez kuruşa yuvarlanır. Ortanca #21 önerisinin ayrı istatistiğidir.
type Offer = MarketInput["offers"][number];
/** Aynı satıcının aynı ilanı: doğrudan ilan bağlantısı varsa satıcı + bağlantı, yoksa satıcı + Google kimliği + Google bağlantısı. */
export const offerKey = (o: Pick<Offer, "store" | "links" | "productId">) => {
  const store = o.store.trim().toLocaleLowerCase("tr");
  return JSON.stringify(o.links.merchant ? [store, o.links.merchant] : [store, o.productId, o.links.google]);
};
export type MarketStat = { count: number; min: number | null; average: number | null };
/** Yeniden alım referansı: satıcı, ilan fiyatı, kargo, toplam ve bağlantı aynı tekliften gelir. */
export type RebuyReference = { id: string; store: string; price: number; shipping: number; total: number; link: string | null; checkedAt: number };
export type MarketStats = { currency: string; checkedAt: number; listing: MarketStat; delivery: MarketStat; reference: RebuyReference | null };

function stat(values: number[]): MarketStat {
  if (!values.length) return {count: 0, min: null, average: null};
  const sum = values.reduce((a, b) => a + b, 0);
  return {count: values.length, min: Math.min(...values), average: Math.round(sum / values.length)};
}
/** Her grupta aynı ilan bir kez sayılır; ilanın en düşük değeri kalır (sıra eşitse sağlayıcı sırası). */
function uniqueBy(offers: Offer[], amount: (o: Offer) => number) {
  const unique = new Map<string, Offer>();
  for (const o of offers) {
    const key = offerKey(o), seen = unique.get(key);
    if (!seen || amount(o) < amount(seen)) unique.set(key, o);
  }
  return [...unique.values()];
}

const exactOffers = (result: MarketInput) => result.offers.filter(o => o.match === "exact" && o.currency === result.currency && o.price !== null
  && (o.group === "verified" || o.group === "missing-shipping"));
/** Kargo dahil toplamı doğrulanmış benzersiz teklifler (sağlayıcı sırasıyla). */
const deliveryOffers = (result: MarketInput) => uniqueBy(exactOffers(result).filter(o => o.group === "verified" && o.total !== null), o => o.total!);

export function marketStats(result: MarketInput): MarketStats {
  const exact = exactOffers(result);
  const listing = uniqueBy(exact, o => o.price!);
  const delivery = deliveryOffers(result);
  const best = delivery.reduce<Offer | null>((a, o) => !a || o.total! < a.total! ? o : a, null);
  return {currency: result.currency, checkedAt: result.checkedAt,
    listing: stat(listing.map(o => o.price!)), delivery: stat(delivery.map(o => o.total!)),
    reference: best && {id: best.id, store: best.store, price: best.price!, shipping: best.total! - best.price!, total: best.total!,
      link: best.links.merchant ?? best.links.google, checkedAt: result.checkedAt}};
}

/**
 * Satış fiyatları (#98): fiziki kartın son piyasa kontrolü. `found`: aynı ürün ve varyantın en düşük doğrulanmış kargo dahil
 * TRY toplamı; `none`: uygun teklif yok (`note` varsa neden sayısal toplam kaydedilmediği). Tutarlar kuruş.
 */
export type MarketCheck = {
  productId: string; status: "found" | "none"; checkedAt: number;
  total: number | null; price: number | null; shipping: number | null; seller: string | null; link: string | null; note: string | null;
  /**
   * Teklif detayları (#100): aynı kontrolün doğrulanmış teklifleri, kargo dahil toplama göre ucuzdan pahalıya (en çok
   * `maxOfferLines`). `null`: kayıt teklif ayrıntıları saklanmadan önce yazılmıştır (yeni kontrolde dolar).
   */
  offers: MarketOfferLine[] | null;
  /**
   * Kontrolün kimliği (#100 inceleme 4886598605): kaydın yazıldığı sunucu anı (`started_at`). Her yazmada kesin artar; aynı
   * toplamlı farklı teklif de yeni kimlik alır. Piyasa fiyatına eşitleme onayı bu kimliğe bağlanır. Saklanmamış özette yok.
   */
  checkRevision?: number;
};
/** Teklif detayı satırı (#100): arındırılmış satıcı adı ve ürün bağlantısı; tutarlar TRY kuruş. */
export type MarketOfferLine = {seller: string | null; price: number; shipping: number; total: number; link: string | null};
export const maxOfferLines = 20;
export type MarketCard = {name: string; barcode: string};

/** Kartın kendi piyasa sorgusu: geçerli barkod (8–14 hane) varsa barkod, yoksa Piyasa Analizi'ndeki gibi ürün adı. */
export function cardMarketQuery(card: MarketCard): {query: string; kind: "text" | "barcode"} | null {
  const code = marketQuery(card.barcode);
  return code?.kind === "barcode" ? code : marketQuery(card.name.trim().slice(0, 120));
}
/** Sorgu kartın kendi barkodu veya adı mı? Değilse (bağımsız arama) sonuç karta yazılmaz. */
export function ownCardQuery(card: MarketCard, query: string): boolean {
  const asked = marketQuery(query);
  if (!asked) return false;
  return asked.kind === "barcode" ? asked.query === card.barcode : asked.query === marketQuery(card.name.trim().slice(0, 120))?.query;
}

// Türkiye telefon numarası: isteğe bağlı 0 veya 90 öneki + 2–5 ile başlayan 10 hane (sabit hat ve mobil).
const phoneDigits = /^(?:90|0)?[2-5]\d{9}$/;
/** Metinde telefon numarası var mı? Rakam grupları tek tek ve en çok üç karakterlik ayraçla (boşluk, nokta, tire, parantez) birleşerek denetlenir. */
function hasPhone(text: string): boolean {
  const parts = text.split(/(\d+)/), tokens: {digits: string; sep: string}[] = [];
  for (let i = 1; i < parts.length; i += 2) tokens.push({digits: parts[i], sep: parts[i - 1]});
  for (let i = 0; i < tokens.length; i++) {
    let joined = "";
    for (let j = i; j < tokens.length && joined.length <= 13; j++) {
      if (j > i && !/^[\s.()+-]{1,3}$/.test(tokens[j].sep)) break;
      joined += tokens[j].digits;
      if (phoneDigits.test(joined)) return true;
    }
  }
  return false;
}
// Fiziki adres ve iletişim sözcükleri (satıcı adının bir bölümünde geçerse o bölüm saklanmaz).
// Karşılaştırma `plainText` üzerinde yapılır (Türkçe büyük harf ve şapkasız yazım dahil: "MAHALLESİ", "Mahallesi", "mahallesi").
const addressWords = /(?<!\p{L})(?:mahalle(?:si)?|mah|mh|cadde(?:si)?|cad|cd|sokak|sokagi|sok|sk|bulvar(?:i)?|blv|apartman(?:i)?|apt|daire|kat|no|numara|posta\s*kodu|koyu?|mevkii?|osb|organize\s+sanayi|is\s*merkezi|blok|tel|telefon|gsm|whatsapp|iletisim|adres(?:i)?|e-?posta|mail|faks|fax)(?!\p{L})|(?<!\d)\d{5}(?!\d)/u;

/**
 * Satıcının görünen adı (#98 inceleme 4873690780, 4874391234). Sağlayıcı metni ayraçlarla (·, |, virgül, noktalı virgül,
 * eğik çizgi, parantez, boşluklu tire) bölümlere ayrılır. Önce e-posta, adres (URL) ve telefon numarası silinir;
 * fiziki adres veya iletişim sözcüğü (Mahallesi, Caddesi, No:, Daire, posta kodu, Tel …) içeren bölüm bütünüyle atılır;
 * kalan bölümler görünen addır.
 * Ad ile adres ayrılamıyorsa (aynı bölümde) bölüm bütünüyle atılır; hiçbir şey kalmazsa null ("Satıcı adı yok").
 */
export function safeSeller(raw: string | null): string | null {
  if (!raw) return null;
  const parts = raw.normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\S*@\S*/g, " ").replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*/gi, " ")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, m => m.replace(/\D/g, "").length >= 10 || hasPhone(m) ? " " : m)
    .split(/[·|•,;/()\[\]]|\s[-–—]\s/)
    .map(part => part.replace(/\s+/g, " ").trim().replace(/^[\s:-]+|[\s:-]+$/g, ""))
    .filter(part => part && !hasPhone(part) && !addressWords.test(plainText(part)) && part.replace(/\D/g, "").length < 10);
  const text = parts.join(" · ");
  return text ? text.slice(0, 120) : null;
}

// Ürün sayfası olmayan yol bölümleri: iletişim, profil, hesap, sepet, arama ve yönlendirme. Çözülmüş bölüm `plainText` ile
// karşılaştırılır ("İLETİŞİM", "%C4%B0LET%C4%B0%C5%9E%C4%B0M", "Iletisim").
const unsafeSegment = /^(?:iletisim|contact(?:-us)?|telefon|tel|phone|whatsapp|wa|adres|address|profil|profile|kullanici|uye|user|users|member|members|hesap|account|login|signin|giris|sepet|cart|checkout|search|url|aclk|redirect|redir|r|out|go|click|track)$/u;

/**
 * Teklif bağlantısı (#98 inceleme 4873690780, 4874391234): yalnız güvenli HTTPS kökü ve ürün yolu saklanır. Sorgu
 * parametreleri ve parça (#) atılır. Yol şu durumlarda güvenli ürün yolu sayılmaz ve bağlantı saklanmaz (null): kök yol;
 * `;` yol parametresi; e-posta benzeri metin; telefon numarası; iletişim, profil, hesap, sepet, arama veya yönlendirme
 * bölümü (`/iletisim/…`); Google'da `/shopping/product/…` dışı yol.
 */
export function safeOfferLink(raw: string | null): string | null {
  const href = safeLink(raw);
  if (!href) return null;
  const url = new URL(href), path = url.pathname;
  let decoded: string;
  try { decoded = decodeURIComponent(path); } catch { return null; }
  if (path === "/" || /[@;]/.test(decoded) || hasPhone(decoded)) return null;
  if (decoded.split("/").some(segment => unsafeSegment.test(plainText(segment)))) return null;
  if (/(?:^|\.)google\.[a-z.]+$/i.test(url.hostname) && !/^\/shopping\/product\/[\w-]+\/?$/.test(path)) return null;
  return url.origin + path;
}

/**
 * Arama sonucundan kartın piyasa özeti (#98). Teklifler genel sonuçtaki sınıflandırmayla değil, fiziki kartın kendi
 * varyantıyla yeniden karşılaştırılır (`compareOffers(..., card)`): paket adedi, kapasite, durum ve ölçüler kartın adından
 * gelir; kartta yazan ölçü teklifte eşdeğer değerle doğrulanmalıdır. Barkod/model doğrulaması (`modelCheck: "verified"`),
 * kartın kendi sorgusu (`listingLink`) ve kargo/TRY kuralları (`marketStats`) aynıdır. Genel Piyasa Analizi sonucu
 * değişmez. Satır yenilemesi ve Kendi ürünüm araması bu kuralı birlikte kullanır. Ham sorgu saklanmaz; satıcı adı ve
 * bağlantı kişisel veri ve kimlik bilgisinden arındırılır (`safeSeller`, `safeOfferLink`).
 */
export function marketCheckOf(card: MarketCard & {id: string}, result: MarketResult): MarketCheck {
  const base = {productId: card.id, checkedAt: result.checkedAt, total: null, price: null, shipping: null, seller: null, link: null, offers: []};
  const own: MarketResult = {...result, ...compareOffers(result.query, result.kind, result.offers, card)};
  const linkReason = listingLink(card, own);
  if (linkReason) return {...base, status: "none", note: linkReason};
  if (own.modelCheck !== "verified") return {...base, status: "none", note: "Ürün eşleşmesi belirsiz: model kodu veya barkod tekliflerde doğrulanamadı."};
  // Teklif detayları (#100): özetle aynı küme (aynı ürün ve varyant, kargosu bilinen TRY), toplam artan; eşitlikte sağlayıcı
  // sırası. İlk satır özetin en düşük toplamıdır.
  const offers = deliveryOffers(own).sort((a, b) => a.total! - b.total!).slice(0, maxOfferLines).map((o): MarketOfferLine =>
    ({seller: safeSeller(o.store), price: o.price!, shipping: o.total! - o.price!, total: o.total!, link: offerLink(o)}));
  const best = marketStats(own).reference;
  if (!best) return {...base, status: "none", note: null};
  const offer = own.offers.find(o => o.id === best.id)!;
  return {...base, status: "found", total: best.total, price: best.price, shipping: best.shipping, seller: safeSeller(best.store),
    link: offerLink(offer), note: null, offers};
}
const offerLink = (o: Pick<Offer, "links">) => safeOfferLink(o.links.merchant) ?? safeOfferLink(o.links.google);

/**
 * Kayıttan okunan teklif detayları (#100): yalnız beklenen alanlar, geçerli kuruş tutarları ve yeniden arındırılmış
 * bağlantılar; toplam artan sırada. Geçersiz kayıt `null` (ayrıntı yok) sayılır.
 */
export function storedOffers(raw: unknown): MarketOfferLine[] | null {
  if (!Array.isArray(raw)) return null;
  const amount = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
  const lines: MarketOfferLine[] = [];
  for (const item of raw.slice(0, maxOfferLines)) {
    const o = item && typeof item === "object" ? item as Record<string, unknown> : null;
    const price = amount(o?.price), shipping = amount(o?.shipping), total = amount(o?.total);
    if (price === null || shipping === null || total === null || price + shipping !== total) return null;
    lines.push({seller: typeof o!.seller === "string" ? safeSeller(o!.seller) : null, price, shipping, total,
      link: typeof o!.link === "string" ? safeOfferLink(o!.link) : null});
  }
  return lines.sort((a, b) => a.total - b.total);
}

/**
 * 1 satış birimi için geçici yeniden alım senaryosu. cost: kullanıcının girdiği, tedarik kargosu dahil ve kâr kaydıyla aynı
 * para birimi/vergi esasındaki edinim tutarı ("invalid": dolu ama geçersiz). Satış kargosu, diğer gider ve komisyon
 * aynı mağaza/para birimi/SKU kârlılık kaydından gelir; satış fiyatı mağazanın mevcut fiyatıdır. Hiçbir kayıt yazılmaz.
 * physicalCost: kesin bağlı fiziki kaydın birim alış maliyeti (#26, TRY); yalnızca para birimi uyuşursa farkı hesaplanır.
 */
export type RebuyScenario = {
  current: number | null; currentProfit: number | null; cost: number | null;
  profit: number | null; breakEven: number | null; physicalCost: number | null; physicalDiff: number | null; reasons: string[];
};
export function rebuyScenario({listing, record, result, cost: rawCost, link = null, shared = false, physicalCost = null, physicalCurrency = "TRY"}: {
  listing: PriceListing; record: ProfitInputs | null; result: Pick<MarketInput, "currency" | "modelCheck">; cost: number | null | "invalid";
  link?: string | null; shared?: boolean; physicalCost?: number | null; physicalCurrency?: string;
}): RebuyScenario {
  const usable = record && !shared && sameListing(record, listing) ? record : null, current = listing.price, reasons: string[] = [];
  const cost = rawCost === "invalid" ? null : rawCost;
  const physical = physicalCost !== null && physicalCurrency === listing.currency ? physicalCost : null;
  const currentProfit = usable && current !== null ? measure({...usable, sale: current}).profit : null;
  if (rawCost === "invalid") reasons.push("Senaryo maliyeti geçersiz: tutarı 750,00 biçiminde yazın.");
  else if (rawCost === null) reasons.push("Senaryo alış maliyetini girin (1 satış birimi, tedarik kargosu dahil).");
  if (!usable && !shared) reasons.push("Satış gideri kaydı yok: Fiyat ve maliyet planı ekranında bu mağaza, para birimi ve SKU için satıcı kargosu, diğer gider ve komisyonu kaydedin.");
  if (shared) reasons.push("Bu mağazada aynı SKU'yu taşıyan başka bir ürün veya varyant var; giderlerin hangi varyanta ait olduğu bilinemiyor.");
  if (current === null) reasons.push("Mağazadaki satış fiyatı okunamadı.");
  if (listing.currency !== result.currency) reasons.push(`Piyasa teklifleri ${result.currency}; ürün ${listing.currency}. Para birimleri karıştırılmaz.`);
  if (result.modelCheck !== "verified") reasons.push("Ürün eşleşmesi belirsiz: aramayı tam model adı veya barkodla daraltın.");
  if (link) reasons.push(link);
  if (physicalCost !== null && physical === null) reasons.push(`Fiziki alış maliyeti ${physicalCurrency}; ürün ${listing.currency}. Maliyet farkı hesaplanmadı.`);
  const blocked = cost === null || !usable || current === null || listing.currency !== result.currency || result.modelCheck !== "verified" || !!link;
  if (blocked) return {current, currentProfit, cost, profit: null, breakEven: null, physicalCost: physical, physicalDiff: null, reasons};
  const costs = {...usable!, purchase: cost!};
  const breakEven = requiredSale(costs, 0);
  if (breakEven === null) reasons.push("Komisyon oranıyla başabaş fiyatı hesaplanamıyor.");
  if (usable!.sale !== current) reasons.push(`Kârlılık kaydındaki satış fiyatı ${money(usable!.sale, listing.currency)}; hesapta mağaza fiyatı ${money(current!, listing.currency)} kullanıldı.`);
  return {current, currentProfit, cost, profit: measure({...costs, sale: current!}).profit, breakEven,
    physicalCost: physical, physicalDiff: physical === null ? null : cost! - physical, reasons};
}

// ── Stok satış senaryosu (#38) ───────────────────────────────────────────────────────────────────
// Salt okunur tahmin: hiçbir kayıt yazılmaz. Adet her zaman bağlı fiziki kartın güncel, sayılmış adedidir; mağaza
// ilanının adedi ve kârlılık kaydındaki fiyat, alış maliyeti ve analiz adedi kullanılmaz. Fiyat ilanın güncel katalog
// kaydından (kendi KDV esasıyla), alış maliyeti fiziki karttan (KDV hariç, TRY) gelir. Kargo ve diğer gider aynı
// kanal/mağaza/para birimi/SKU kârlılık kaydından ya da kullanıcının geçici girişinden gelir; bir adet için bir birim
// satıcı kargosu varsayılır. Komisyon önce mağaza, kategori, tarih, fiyat kademesi ve matraha uyan kuraldan; kural yoksa
// kayıtlı oran, matrahı açıkça belirlenmişse. Birim komisyon kuruşa yuvarlanır, sonra adetle çarpılır. Toplamlar BigInt.
// Kur veya KDV oranı varsayılmaz; eksik veriyle kâr hesaplanmaz, açıkça girilmiş sıfır kabul edilir.

/** İlan fiyatının KDV esası. Mağaza kataloglarında bilinmez (null); örnek ilanlar KDV hariç işaretlidir. */
export type PriceBasis = CommissionBasis;
export type ScenarioProduct = Product & { priceBasis?: PriceBasis };
/** Yalnızca tarayıcı belleğindeki geçici senaryo girişi (kuruş / baz puan). null: girilmedi. */
export type ScenarioOverride = {
  /** KDV hariç birim satış fiyatı (KDV oranıyla birlikte girilemez). */ net?: number | null;
  /** İlan fiyatı KDV dahilse KDV oranı (0 açıkça girilebilir; KDV hariç fiyatla birlikte girilemez). */ vatBp?: number | null;
  /** KDV hariç birim gider; kayıttaki tutarın yerine geçer. */ shipping?: number | null; extra?: number | null;
  /** Kayıttaki kargo ve diğer giderin (sıfırlar dahil) KDV hariç olduğu bu senaryo için onaylandı. */ confirmRecordNet?: boolean;
  /** Kayıtlı komisyon oranının matrahı (kural yoksa). */ commissionBasis?: CommissionBasis | null;
};
export type ScenarioGap = "listing" | "price" | "vat" | "commission" | "expense" | "link" | "variant" | "currency" | "count" | "cost";
export const scenarioGapNames: Record<ScenarioGap, string> = {
  listing: "İlan yok", price: "Fiyat eksik", vat: "KDV esası belirsiz", commission: "Komisyon eksik", expense: "Gider eksik",
  link: "Fiziki bağ doğrulanmadı", variant: "Belirsiz varyant", currency: "Farklı para birimi", count: "Sayım bekliyor", cost: "Alış maliyeti eksik",
};
export type ScenarioAmount = { unit: number; total: bigint; source: string };
export type ScenarioCommission = ScenarioAmount & { rateBp: number; basis: CommissionBasis; includedVatBp: number };
export type StockScenario = {
  key: string; store: string; channel: SalesChannel; account?: string; currency: string; name: string; sku: string;
  physicalId: string | null; quantity: number | null;
  /** İlan fiyatı (kendi esasıyla) ve fiziki adetle çarpımı. */ unitPrice: number | null; priceBasis: PriceBasis | null; sales: bigint | null;
  netUnit: number | null; netSales: bigint | null; unitCost: number | null; purchase: bigint | null;
  commission: ScenarioCommission | null; shipping: ScenarioAmount | null; extra: ScenarioAmount | null;
  unitProfit: number | null; profit: bigint | null;
  gaps: ScenarioGap[]; reasons: string[];
  /** Geçici giriş gerekebilecek alanlar. */ needs: { price: boolean; shipping: boolean; extra: boolean; commissionBasis: boolean };
  /** Komisyon kayıtlı orandan geliyorsa oran (matrah seçimi için). */ recordRateBp: number | null;
  /** KDV esası doğrulanmamış kayıttaki giderler (onay için gösterilir); yoksa null. */ recordExpenses: { shipping: number; extra: number } | null;
};
const big = (n: number) => BigInt(n);
const basisText = (b: PriceBasis | null) => b === null ? "KDV esası belirsiz" : basisNames[b];
const grossFromNet = (net: number, vatBp: number) => Number((big(net) * big(10_000 + vatBp) + big(5_000)) / big(10_000));
const byListing = (a: Product, b: Product) => a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : recordKey(a) < recordKey(b) ? -1 : recordKey(a) > recordKey(b) ? 1 : 0;

/**
 * Bir mağazada fiziki kartın SKU'sunu taşıyan ilanlardan, katalog sırasından bağımsız seçim. Alış maliyetiyle aynı para
 * birimindeki (TRY) ilan önceliklidir; diğer para birimindeki ilanlar ayrı ele alınır ve TRY hesabını etkilemez. Aynı
 * mağaza ve para biriminde birden çok aday varsa birincil aday yine belirlenimci seçilir ve senaryoda belirsiz varyant
 * olarak işaretlenir. TRY ilan yoksa ve adaylar farklı para birimlerindeyse `mixed` döner.
 */
export function storeListingsFor(card: Product, storeCatalog: Product[]) {
  const candidates = storeCatalog.filter(p => p.channel !== "manual" && !!card.sku && p.sku === card.sku).sort(byListing);
  const local = candidates.filter(p => p.currency === physicalCurrency);
  const primary = local[0] ?? candidates[0] ?? null;
  // Her para biriminden belirlenimci bir aday (aynı para birimindeki ikinci aday senaryoda belirsiz varyant olur).
  const alternatives = candidates.filter((p, i) => i === 0 || candidates[i - 1].currency !== p.currency);
  return {primary, others: candidates.filter(p => primary && p.currency !== primary.currency), alternatives,
    mixed: !local.length && new Set(candidates.map(p => p.currency)).size > 1};
}

/**
 * Bir ilanın (veya doğrudan satışta fiziki kartın) stok satış senaryosu. physical: fiziki kartlar; storeCatalog: ilanın
 * mağazasındaki bütün katalog kayıtları (aynı SKU'lu varyant denetimi); records: kârlılık kayıtları; rules/mappings:
 * komisyon kuralları ve kategori eşlemeleri; at: kural tarihi.
 */
export function stockScenario({listing, physical, storeCatalog, records, rules, mappings, at, override = {}}: {
  listing: ScenarioProduct; physical: Product[]; storeCatalog: Product[]; records: (ProfitRecord & ProfitCommissionBasis)[];
  rules: CommissionRule[]; mappings: CategoryMapping[]; at: number; override?: ScenarioOverride;
}): StockScenario {
  const gaps = new Set<ScenarioGap>(), reasons: string[] = [];
  const gap = (g: ScenarioGap, why: string) => { if (!reasons.includes(why)) reasons.push(why); gaps.add(g); };
  const direct = listing.channel === "manual";
  const card = linkedPhysical(listing, physical);
  const value = card ? physicalValue([card]) : null;
  const counted = value !== null && value.status !== "uncounted" && value.status !== "no-physical";
  const quantity = counted ? value!.quantity : null;
  const unitCost = value && value.status !== "no-physical" ? value.unitCost : null;
  if (!card) gap("link", direct ? "Fiziki kart bulunamadı." : listing.physicalLinked !== true
    ? "İlan fiziki stoğa doğrulanmış bir bağla eşleşmedi; kâr hesaplanmadı."
    : "Aynı SKU'lu fiziki kart bulunamadı veya birden fazla; kâr hesaplanmadı.");
  else if (!counted) gap("count", "Fiziki sayım yapılmadı; adet bilinmiyor.");
  if (card && unitCost === null) gap("cost", "Fiziki kartta birim alış maliyeti yok.");
  const shared = !direct && !!listing.sku && storeCatalog.some(p => recordKey(p) !== recordKey(listing) && p.sku === listing.sku
    && p.channel === listing.channel && (p.account ?? "") === (listing.account ?? "") && p.currency === listing.currency);
  if (shared) gap("variant", "Bu mağazada aynı SKU ve para biriminde başka bir ilan veya varyant var; hangi fiyatın geçerli olduğu bilinemiyor.");
  if (listing.currency !== physicalCurrency) gap("currency", `İlan ${listing.currency}, alış maliyeti ${physicalCurrency}. Kur varsayılmaz; kâr hesaplanmadı.`);

  // Fiyat ve KDV esası. KDV hariç fiyat ile KDV oranı birbirini dışlar; çelişen girişle kâr hesaplanmaz.
  const unitPrice = priceMinor(listing.price);
  const listed: PriceBasis | null = listing.priceBasis ?? null;
  const ovNet = override.net ?? null, ovVat = override.vatBp ?? null;
  let priceBasis: PriceBasis | null = listed, netUnit: number | null = null, grossUnit: number | null = null;
  const conflict = (why: string) => { netUnit = null; grossUnit = listed === "gross" ? unitPrice : null; gap("vat", why); };
  if (unitPrice === null) gap("price", "İlanda güncel satış fiyatı yok.");
  else if (listed === null) {
    if (ovNet !== null && ovVat !== null) conflict("Hem KDV hariç birim fiyat hem KDV oranı girildi; ikisi birlikte kullanılamaz. Yalnızca birini girin.");
    else if (ovVat !== null) { priceBasis = "gross"; grossUnit = unitPrice; netUnit = netDirectSale(unitPrice, ovVat); }
    else if (ovNet !== null && ovNet > unitPrice) conflict(`Girilen KDV hariç fiyat (${money(ovNet, listing.currency)}) ilan fiyatını (${money(unitPrice, listing.currency)}) aşıyor; KDV hariç tutar ilan fiyatından büyük olamaz.`);
    else if (ovNet !== null) netUnit = ovNet;
    else gap("vat", "İlan fiyatının KDV esası belirsiz: KDV hariç birim fiyatı veya KDV oranını geçici olarak girin.");
  } else if (listed === "net") {
    netUnit = unitPrice;
    if (ovVat !== null) grossUnit = grossFromNet(unitPrice, ovVat);
    if (ovNet !== null && ovNet !== unitPrice) conflict(`İlan fiyatı zaten KDV hariç (${money(unitPrice, listing.currency)}); girilen KDV hariç fiyat bununla çelişiyor.`);
  } else {
    grossUnit = unitPrice;
    const fromVat = ovVat !== null ? netDirectSale(unitPrice, ovVat) : null;
    if (ovNet !== null && ovNet > unitPrice) conflict(`Girilen KDV hariç fiyat (${money(ovNet, listing.currency)}) KDV dahil ilan fiyatını (${money(unitPrice, listing.currency)}) aşıyor; KDV hariç tutar KDV dahil tutardan büyük olamaz.`);
    else if (ovNet !== null && fromVat !== null && ovNet !== fromVat) conflict("Girilen KDV hariç fiyat, KDV dahil ilan fiyatı ve KDV oranıyla tutarlı değil.");
    else { netUnit = fromVat ?? ovNet; if (netUnit === null) gap("vat", "İlan fiyatı KDV dahil; KDV oranını veya KDV hariç birim fiyatı girin."); }
  }

  // Kârlılık kaydı: yalnızca kargo, diğer gider ve (kural yoksa) komisyon oranı. Belirsiz varyantta kullanılmaz. Kayıtlar
  // giderlerin KDV esasını tutmaz ve boş isteğe bağlı gideri 0 saklar; bu yüzden yalnızca doğrulanmış (örnek) kayıttaki
  // giderler doğrudan kullanılır. Gerçek kayıttaki tutar kaynak olarak gösterilir, senaryoya KDV hariç onayıyla veya
  // geçici KDV hariç girişle alınır. Kayıt değiştirilmez.
  const record = !shared && listing.sku ? records.find(r => sameListing(r, {sku: listing.sku, channel: listing.channel, account: listing.account, currency: listing.currency})) ?? null : null;
  const verified = record?.expenseBasis === "net", confirmed = override.confirmRecordNet === true;
  const expense = (field: "shipping" | "extra", label: string): ScenarioAmount | null => {
    const temp = override[field] ?? null;
    const amount = (unit: number, source: string) => ({unit, total: big(unit) * big(quantity ?? 0), source});
    if (temp !== null) return amount(temp, "Geçici giriş · KDV hariç");
    if (record && verified) return amount(record[field], "Kârlılık kaydı · KDV hariç (doğrulanmış örnek)");
    if (record && confirmed) return amount(record[field], "Kârlılık kaydı · KDV hariç onaylandı (geçici)");
    if (record) gap("expense", `Kârlılık kaydındaki ${label.toLocaleLowerCase("tr")} ${money(record[field], listing.currency)}${record[field] === 0 ? " (boş bırakılmış olabilir)" : ""}; kayıt giderin KDV esasını tutmuyor. KDV hariç olduğunu onaylayın veya KDV hariç tutarı girin.`);
    else gap("expense", `${label} yok: bu mağaza, para birimi ve SKU için kârlılık kaydı bulunamadı; KDV hariç tutarı geçici olarak girin (yoksa 0).`);
    return null;
  };
  const shipping = expense("shipping", "Satıcı kargosu"), extra = expense("extra", "Diğer gider");

  // Komisyon.
  let commission: ScenarioCommission | null = null, recordRateBp: number | null = null;
  const at1 = (unit: number, rateBp: number, basis: CommissionBasis, includedVatBp: number, source: string): ScenarioCommission =>
    ({unit, total: big(unit) * big(quantity ?? 0), rateBp, basis, includedVatBp, source});
  if (direct) commission = at1(0, 0, "net", 0, "Doğrudan satış: komisyon yok");
  else {
    const shop = {channel: listing.channel, account: listing.account ?? ""};
    const category = categoryFor(listing, shop, mappings);
    const candidates = category ? rules.filter(r => r.channel === shop.channel && r.account === shop.account && r.currency === listing.currency
      && r.categoryId === category.id && at >= r.from && (r.until === null || at < r.until)) : [];
    const amountFor = (b: CommissionBasis) => b === "net" ? netUnit : grossUnit;
    const rule = candidates.find(r => { const a = amountFor(r.basis); return a !== null && a >= r.minimum && (r.maximum === null || a < r.maximum); });
    if (rule) commission = at1(commissionAmount(amountFor(rule.basis)!, rule.rateBp, rule.includedVatBp), rule.rateBp, rule.basis, rule.includedVatBp,
      `Komisyon kuralı · ${rule.categoryName} · ${basisNames[rule.basis]}${rule.note ? " · " + rule.note : ""}`);
    else if (candidates.some(r => amountFor(r.basis) === null)) gap("commission", "Bu kategori için komisyon kuralı var ama matrahı (KDV hariç/dahil fiyat) bilinmiyor; fiyat kademesi seçilemedi.");
    else if (record) {
      recordRateBp = record.commissionBp;
      const basis = override.commissionBasis ?? record.commissionBasis ?? null;
      if (basis === null) gap("commission", `Uyan komisyon kuralı yok. Kayıtlı oran %${(record.commissionBp / 100).toLocaleString("tr-TR")}; matrahını (KDV hariç/dahil) seçin.`);
      else if (amountFor(basis) === null) gap("commission", `Kayıtlı oranın matrahı ${basisNames[basis]}; bu tutar bilinmiyor.`);
      else commission = at1(commissionAmount(amountFor(basis)!, record.commissionBp, 0), record.commissionBp, basis, 0, `Kârlılık kaydındaki oran · ${basisNames[basis]}`);
    } else gap("commission", category ? "Mağaza, kategori, tarih ve fiyat kademesine uyan komisyon kuralı veya kayıtlı oran yok."
      : "Ürün kategorisi ve kayıtlı komisyon oranı yok.");
  }

  const q = quantity === null ? null : big(quantity);
  const computable = gaps.size === 0 && netUnit !== null && unitCost !== null && commission && shipping && extra && q !== null;
  const unitProfit = computable ? netUnit! - unitCost! - commission!.unit - shipping!.unit - extra!.unit : null;
  if (quantity === 0) reasons.push("Fiziki stok 0 adet; tutarlar sıfırdır.");
  if (record && unitPrice !== null && record.sale !== unitPrice) reasons.push(`Kârlılık kaydındaki satış fiyatı (${money(record.sale, listing.currency)}) kullanılmadı; ilanın güncel fiyatı esas alındı.`);
  const n: number | null = netUnit;
  return {
    key: recordKey(listing), store: storeKey(listing.channel, direct ? undefined : listing.account), channel: listing.channel,
    ...(direct ? {} : {account: listing.account}), currency: listing.currency, name: listing.name, sku: listing.sku,
    physicalId: card ? recordKey(card) : null, quantity,
    unitPrice, priceBasis, sales: unitPrice !== null && q !== null ? big(unitPrice) * q : null,
    netUnit: n, netSales: n !== null && q !== null ? big(n) * q : null,
    unitCost, purchase: unitCost !== null && q !== null ? big(unitCost) * q : null,
    commission, shipping, extra, unitProfit, profit: unitProfit !== null ? big(unitProfit) * q! : null,
    gaps: [...gaps], reasons,
    needs: {price: unitPrice !== null && listed !== "net", shipping: !shared && !verified, extra: !shared && !verified,
      commissionBasis: recordRateBp !== null && !record?.commissionBasis},
    recordRateBp, recordExpenses: record && !verified ? {shipping: record.shipping, extra: record.extra} : null,
  };
}
export const scenarioBasisText = basisText;

export type ScenarioStore = { key: string; channel: SalesChannel; account?: string; label: string };
/** Fiziki adedi ve ilan fiyatı bilinen satış; kendi para birimi ve KDV esasıyla, kâr kapsamından bağımsız. */
export type ScenarioSalesTotal = { currency: string; basis: PriceBasis | null; amount: bigint; skus: number; units: number };
export type StoreScenarioSummary = ScenarioStore & {
  /** Bilinen satış toplamları (para birimi + KDV esası başına). */ sales: ScenarioSalesTotal[];
  /** Kâr kapsamı: kârı hesaplanan ürünler (TRY, KDV hariç). */
  currency: string; skus: number; units: number; netSales: bigint; purchase: bigint; commission: bigint; shipping: bigint; extra: bigint; profit: bigint;
  gaps: Partial<Record<ScenarioGap, {skus: number; units: number}>>; complete: boolean; signature: string; best: boolean;
};
/**
 * Fiziki envanter özeti: filtreye uyan bütün fiziki kartlar (tüm sayfalar) her mağaza senaryosunda bir kez sayılır.
 * Mağazada aynı SKU'lu ilan yoksa "İlan yok". Mağaza toplamları birbirine eklenmez. Bilinen satış (fiziki adet × ilan
 * fiyatı) kâr hesaplanamasa da kendi para birimi ve KDV esasıyla toplanır; aynı mağazada farklı para birimli ilanlar ayrı
 * satış alternatifleri olarak ayrı satırlarda görünür. Kâr toplamı yalnızca kâr kapsamını (TRY ilan, fiziki kayıt başına bir kez) içerir.
 * "En yüksek tahmini kâr" yalnızca kapsamı tam, aynı stok kümesi (fiziki kayıt + adet), aynı para birimi ve aynı (KDV
 * hariç) esastaki mağazalar arasında tek bir en yüksek değer varsa verilir.
 */
export function storeScenarioSummaries({cards, stores, catalog, physical, records, rules, mappings, at, overrides}: {
  cards: Product[]; stores: ScenarioStore[]; catalog: ScenarioProduct[]; physical: Product[]; records: (ProfitRecord & ProfitCommissionBasis)[];
  rules: CommissionRule[]; mappings: CategoryMapping[]; at: number; overrides: Record<string, ScenarioOverride>;
}): StoreScenarioSummary[] {
  const unique = new Map<string, Product>();
  for (const c of cards) if (c.channel === "manual" && !unique.has(recordKey(c))) unique.set(recordKey(c), c);
  const zero = big(0);
  const out = stores.map(store => {
    const s: StoreScenarioSummary = {...store, sales: [], currency: physicalCurrency, skus: 0, units: 0, netSales: zero, purchase: zero, commission: zero,
      shipping: zero, extra: zero, profit: zero, gaps: {}, complete: true, signature: "", best: false};
    const parts: string[] = [];
    const addGap = (g: ScenarioGap, units: number) => { const v = s.gaps[g] ?? {skus: 0, units: 0}; v.skus++; v.units += units; s.gaps[g] = v; };
    const storeCatalog = catalog.filter(p => storeKey(p.channel, p.account) === store.key);
    for (const card of unique.values()) {
      const units = Math.max(0, card.quantity ?? 0);
      const pick = store.channel === "manual" ? {primary: card, alternatives: [card], mixed: false} : storeListingsFor(card, storeCatalog);
      if (!pick.primary) { addGap("listing", units); continue; }
      // Bilinen satış: her para birimindeki aday ayrı bir satış alternatifidir (kendi satırında; para birimleri toplanmaz).
      // Aynı para biriminde birden çok aday (belirsiz varyant) satışa da kâra da girmez.
      const scenarios = pick.alternatives.map(l => stockScenario({listing: l, physical, storeCatalog, records, rules, mappings, at, override: overrides[recordKey(l)]}));
      for (const alt of scenarios) if (alt.sales !== null && !alt.gaps.includes("variant")) {
        const total = s.sales.find(t => t.currency === alt.currency && t.basis === alt.priceBasis)
          ?? s.sales[s.sales.push({currency: alt.currency, basis: alt.priceBasis, amount: zero, skus: 0, units: 0}) - 1];
        total.amount += alt.sales; total.skus++; total.units += alt.quantity!;
      }
      // Kâr ve eksik kapsam: fiziki kayıt başına bir kez, yalnızca birincil (TRY öncelikli) adaydan.
      if (pick.mixed) { addGap("currency", units); continue; }
      const sc = scenarios[pick.alternatives.indexOf(pick.primary)];
      if (sc.profit === null) { addGap(sc.gaps[0] ?? "price", units); continue; }
      s.skus++; s.units += sc.quantity!; parts.push(recordKey(card) + ":" + sc.quantity);
      s.netSales += sc.netSales!; s.purchase += sc.purchase!; s.commission += sc.commission!.total;
      s.shipping += sc.shipping!.total; s.extra += sc.extra!.total; s.profit += sc.profit;
    }
    s.sales.sort((a, b) => a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : String(a.basis) < String(b.basis) ? -1 : 1);
    s.complete = Object.keys(s.gaps).length === 0 && s.skus > 0;
    s.signature = JSON.stringify([s.currency, "net", parts.sort()]);
    return s;
  });
  const comparable = out.filter(s => s.complete);
  const sameSet = comparable.length >= 2 && comparable.every(s => s.signature === comparable[0].signature);
  if (sameSet) {
    const max = comparable.reduce((m, s) => s.profit > m ? s.profit : m, comparable[0].profit);
    const top = comparable.filter(s => s.profit === max);
    if (top.length === 1) top[0].best = true;
  }
  return out;
}

// ── Yerine koyma maliyeti (#56) ─────────────────────────────────────────────────────────────────────────────────
// Fiziki kartın güncel tedarik fiyatı (KDV hariç, TRY) ile kayıtlı birim alış maliyeti karşılaştırılır. Satış fiyatı
// mağazanın mevcut fiyatıdır; satıcı kargosu, diğer gider ve komisyon aynı mağaza/para birimi/SKU kârlılık kaydından
// (`measure`) gelir — yeniden alım senaryosuyla (#27) aynı kural. Eksik kayıtla kâr hesaplanmaz, gerekçe yazılır.
// Hiçbir kayıt yazılmaz; kur dönüşümü yapılmaz.
export type ReplacementCard = {id: string; sku: string; name: string; quantity: number; price: number | null; unitCost: number | null; replacementCost?: number | null;
  /** #127: "pending" kartın adedi doğrulanmayı bekliyor; stok değeri hesaplanmaz. */
  ledger?: "opening" | "pending"};
export type ReplacementListing = {
  key: string; channel: SalesChannel; account?: string; currency: string; name: string;
  /** Mağazanın mevcut satış fiyatı (kuruş). */
  price: number | null;
  /** Birim kâr: kayıtlı alış maliyetiyle ve yerine koyma maliyetiyle. */
  recorded: number | null; replacement: number | null;
  /** Yerine koyma maliyetiyle zarar ediyor. */
  loss: boolean;
  reasons: string[];
};
export type ReplacementResult = {
  card: ReplacementCard;
  /** Tedarik fiyatı − kayıtlı maliyet ve kayıtlı maliyete göre yüzde. */
  diff: number | null; percent: number | null;
  /** Stok değeri iki esasla (adet × birim) ve farkı; kuruş, BigInt. */
  value: {recorded: bigint | null; replacement: bigint | null; diff: bigint | null};
  listings: ReplacementListing[];
};
/**
 * Fiziki kart için yerine koyma kârı. `catalog`: mağaza ilanları (aynı SKU'lu ve fiziki karta bağlı olanlar kullanılır);
 * kartın kendisi doğrudan satış ilanı olarak eklenir (fiyatı kartın KDV hariç fiyatı).
 */
export function replacementProfit({card, catalog, records}: {card: ReplacementCard; catalog: Product[]; records: ProfitInputs[]}): ReplacementResult {
  const replacement = card.replacementCost ?? null, unitCost = card.unitCost;
  const diff = replacement !== null && unitCost !== null ? replacement - unitCost : null;
  const units = BigInt(Math.max(0, card.quantity));
  const pending = card.ledger === "pending";
  const recordedValue = pending || unitCost === null ? null : units * BigInt(unitCost), replacementValue = pending || replacement === null ? null : units * BigInt(replacement);
  const listingOf = (p: Pick<Product, "id" | "sku" | "name" | "channel" | "account" | "currency" | "price">): PriceListing =>
    ({id: recordKey(p), sku: p.sku, name: p.name, channel: p.channel, account: p.channel === "manual" ? undefined : p.account, currency: p.currency, price: priceMinor(p.price)});
  const linked = catalog.filter(p => p.channel !== "manual" && p.physicalLinked === true && p.sku === card.sku);
  const own = {id: card.id, sku: card.sku, name: card.name, channel: "manual" as const, account: undefined, currency: "TRY", price: card.price};
  const listings = [...linked, own].map((p): ReplacementListing => {
    const listing = listingOf(p), reasons: string[] = [];
    const shared = p.channel !== "manual" && sharedSku(catalog.filter(x => x.channel === p.channel && x.account === p.account).map(listingOf), listing);
    const record = shared ? null : findRecord(records, listing);
    if (listing.currency !== "TRY") reasons.push(`Ürün ${listing.currency}; tedarik fiyatı TRY. Para birimleri karıştırılmaz.`);
    if (listing.price === null) reasons.push("Mağazadaki satış fiyatı okunamadı.");
    if (shared) reasons.push("Bu mağazada aynı SKU'yu taşıyan başka bir ürün var; giderlerin hangi varyanta ait olduğu bilinemiyor.");
    else if (!record) reasons.push("Satış gideri kaydı yok: Fiyat ve maliyet planı ekranında bu mağaza, para birimi ve SKU için satıcı kargosu, diğer gider ve komisyonu kaydedin.");
    const usable = record && listing.currency === "TRY" && listing.price !== null;
    if (usable && unitCost === null) reasons.push("Kayıtlı birim alış maliyeti girilmedi.");
    const profit = (purchase: number | null) => usable && purchase !== null ? measure({...record!, purchase, sale: listing.price!}).profit : null;
    const result = {recorded: profit(unitCost), replacement: profit(replacement)};
    return {key: listing.id!, channel: p.channel, account: listing.account, currency: listing.currency, name: p.name, price: listing.price,
      ...result, loss: result.replacement !== null && result.replacement < 0, reasons};
  });
  return {card, diff, percent: diff !== null && unitCost ? 100 * diff / unitCost : null,
    value: {recorded: recordedValue, replacement: replacementValue, diff: recordedValue !== null && replacementValue !== null ? replacementValue - recordedValue : null}, listings};
}
/** Tedarik fiyatı girilmiş kartların stok değeri iki esasla; kayıtlı maliyeti olmayan kart toplama girmez, sayılır. */
export function replacementTotals(results: ReplacementResult[]) {
  const priced = results.filter(r => r.value.recorded !== null && r.value.replacement !== null);
  const sum = (pick: (r: ReplacementResult) => bigint) => priced.reduce((n, r) => n + pick(r), BigInt(0));
  return {cards: priced.length, missingCost: results.filter(r => r.card.replacementCost != null && r.card.unitCost === null).length,
    recorded: sum(r => r.value.recorded!), replacement: sum(r => r.value.replacement!), diff: sum(r => r.value.diff!),
    losses: results.flatMap(r => r.listings.filter(l => l.loss).map(l => ({card: r.card, listing: l})))};
}

// ── Fiyat simülasyonu (#59) ─────────────────────────────────────────────────────────────────────────────────────
// Bir SKU'nun bütün kanal/mağaza kayıtlarına aynı değişiklik uygulanır; girdi kaydedilmez, kayıt ve mağaza fiyatı
// değişmez. Tutarlar kaydın para biriminde kuruştur; yüzde ve komisyon puanı on binde birdir (500 = %5, 100 = 1 puan).
export type SimulationShift = {kind: "percent" | "amount"; value: number};
export type SimulationChange = {price: SimulationShift; purchase: SimulationShift; shipping: number; commissionPoints: number};
export const noSimulationChange: SimulationChange = {price: {kind: "percent", value: 0}, purchase: {kind: "percent", value: 0}, shipping: 0, commissionPoints: 0};
type Unit = ReturnType<typeof measure>;
export type SimulationResult = {
  record: ProfitRecord;
  before: Unit & {sale: number; total: number};
  /** Yeni değerler; değişiklik geçersiz bir tutar üretiyorsa (ör. eksi fiyat) null. */
  after: (Unit & {sale: number; purchase: number; shipping: number; commissionBp: number; total: number}) | null;
  /** Yeni giderlerle başabaş satış fiyatı (`requiredSale`, hedef 0). */
  breakEven: number | null;
  /** Kayıttaki toplam kârı yeni birim kârla korumak için gereken adet (yukarı yuvarlanır). */
  units: number | null;
  note: string | null;
};

/** "−5", "+2,5", "10" → işaretli yüzde/tutar (yüzlerde bir); boş girdi değişiklik yok (0); geçersiz girdi null. */
export function parseSigned(input: string): number | null {
  const value = input.trim().replace(/^[−–]/, "-");
  if (!value) return 0;
  const sign = value.startsWith("-") ? -1 : 1, body = value.replace(/^[+-]\s*/, "");
  if (!body) return null;
  const n = parseMinor(body);
  return n === null ? null : sign * n;
}
const shifted = (base: number, s: SimulationShift) => s.kind === "percent" ? Math.round(base * (10_000 + s.value) / 10_000) : base + s.value;

export function simulate(record: ProfitRecord, change: SimulationChange): SimulationResult {
  const unit = measure(record);
  const before = {...unit, sale: record.sale, total: unit.profit * record.units};
  const sale = shifted(record.sale, change.price), purchase = shifted(record.purchase, change.purchase);
  const shipping = record.shipping + change.shipping, commissionBp = record.commissionBp + change.commissionPoints;
  const invalid = sale <= 0 ? "Yeni satış fiyatı sıfır veya altında" : purchase < 0 ? "Yeni alış fiyatı sıfırın altında"
    : shipping < 0 ? "Yeni kargo sıfırın altında" : commissionBp < 0 || commissionBp > 10_000 ? "Yeni komisyon oranı %0–%100 dışında"
    : [sale, purchase, shipping].some(n => n > maxMoney) ? "Tutar sınırı aşıldı" : null;
  if (invalid) return {record, before, after: null, breakEven: null, units: null, note: invalid};
  const costs = {purchase, shipping, extra: record.extra, commissionBp};
  const next = measure({...costs, sale});
  const after = {...next, sale, purchase, shipping, commissionBp, total: next.profit * record.units};
  const units = next.profit > 0 && before.total > 0 ? Math.floor((before.total + next.profit - 1) / next.profit) : null;
  return {record, before, after, breakEven: requiredSale(costs, 0), units,
    note: next.profit <= 0 ? "Kârla korunamaz" : before.total <= 0 ? "Kayıtta toplam kâr yok" : null};
}

/** Simülasyona seçilebilecek SKU'lar: para birimi + SKU (para birimleri ayrı seçenektir). */
export function simulationSkus(records: ProfitRecord[]) {
  const groups = new Map<string, {key: string; sku: string; name: string; currency: string; count: number}>();
  for (const r of records) {
    const key = JSON.stringify([r.currency, r.sku]), g = groups.get(key);
    if (g) g.count++; else groups.set(key, {key, sku: r.sku, name: r.name, currency: r.currency, count: 1});
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.sku.localeCompare(b.sku, "tr") || a.currency.localeCompare(b.currency));
}

/** Seçili SKU'nun (aynı para birimi) her kanal/mağaza kaydı ayrı satır; toplamlar yalnız bütün satırlar geçerliyse. */
export function simulateSku(records: ProfitRecord[], key: string, change: SimulationChange) {
  const rows = records.filter(r => JSON.stringify([r.currency, r.sku]) === key)
    .sort((a, b) => a.channel.localeCompare(b.channel) || (a.account ?? "").localeCompare(b.account ?? "", "tr") || a.id.localeCompare(b.id))
    .map(r => simulate(r, change));
  const before = rows.reduce((n, r) => n + r.before.total, 0);
  const after = rows.every(r => r.after) ? rows.reduce((n, r) => n + r.after!.total, 0) : null;
  return {rows, before, after};
}

// ── Satış fiyatı ile piyasa farkı ve ürün bazlı tolerans (#102) ─────────────────────────────────────────────────────
// Fark = kayıtlı KDV dahil TRY satış fiyatı − aynı ürünün doğrulanmış en düşük kargo dahil TRY piyasa toplamı (kuruş).
// Yüzde paydası piyasa toplamıdır; gösterim iki ondalık (baz puan), tolerans denetimi yuvarlamasız tam karşılaştırmadır.
/** Tolerans yüzdeleri baz puan (1 bp = %0,01). Alt 0–%100, üst 0–%1.000. */
export type PriceTolerance = {lowerBp: number; upperBp: number};
export const defaultTolerance: PriceTolerance = {lowerBp: 500, upperBp: 500};
export const maxLowerBp = 10_000, maxUpperBp = 100_000;

/** Yüzde girişi: "5", "5,5", "5.25", "%3" (en çok iki ondalık; virgül ve nokta eşdeğer, binlik ayracı yok). */
export function parsePercentBp(input: string, max: number): number | null {
  const text = input.trim().replace(/^%\s*/, "").replace(/\s*%$/, "");
  const m = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(text);
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return bp <= max ? bp : null;
}
/** Baz puandan "%5" / "%5,25" metni. */
export const percentText = (bp: number) => "%" + (bp / 100).toLocaleString("tr-TR", {minimumFractionDigits: bp % 100 ? 2 : 0, maximumFractionDigits: 2});
export const toleranceText = (t: PriceTolerance) => "−" + percentText(t.lowerBp) + " / +" + percentText(t.upperBp);

export type GapAmounts = {price: number; market: number; diff: number; pctBp: number};
export type PriceGap = {status: "no-price"} | {status: "no-offer"} | ({status: "equal"} & GapAmounts) | ({status: "above"} & GapAmounts) | ({status: "below"} & GapAmounts);

/** Kayıtlı fiyat (kuruş) ile piyasa özeti karşılaştırması. Fiyat yoksa veya ≤ 0, teklif yoksa ya da toplam ≤ 0 ise fark yok. */
export function priceGap(price: number | null, check: Pick<MarketCheck, "status" | "total"> | undefined): PriceGap {
  if (price === null || !Number.isSafeInteger(price) || price <= 0) return {status: "no-price"};
  if (check?.status !== "found" || check.total === null || !Number.isSafeInteger(check.total) || check.total <= 0) return {status: "no-offer"};
  const market = check.total, diff = Math.abs(price - market);
  // |fark| / piyasa × 10.000, en yakın baz puana (yarım yukarı); tam sayı aritmetiği.
  const pctBp = Number((BigInt(diff) * BigInt(20_000) + BigInt(market)) / BigInt(2 * market));
  const amounts: GapAmounts = {price, market, diff, pctBp};
  return price === market ? {status: "equal", ...amounts} : price > market ? {status: "above", ...amounts} : {status: "below", ...amounts};
}

/** Tolerans aralığı (kuruş, tam sınırlar dahil) yalnız gösterim içindir; denetim `priceReview` ile yuvarlamasız yapılır. */
export function toleranceRange(market: number, t: PriceTolerance) {
  return {min: Math.ceil(market * (10_000 - t.lowerBp) / 10_000), max: Math.floor(market * (10_000 + t.upperBp) / 10_000)};
}

/**
 * Gözden geçirme: fiyat × 10.000 < piyasa × (10.000 − alt) → altında; > piyasa × (10.000 + üst) → üstünde; sınırlar dahil.
 * Fiyat veya geçerli teklif yoksa `none` (tolerans dışı sayılmaz).
 */
export function priceReview(gap: PriceGap, t: PriceTolerance): "none" | "in" | "below" | "above" {
  if (gap.status === "no-price" || gap.status === "no-offer") return "none";
  const price = BigInt(gap.price) * BigInt(10_000), market = BigInt(gap.market);
  if (price < market * BigInt(10_000 - t.lowerBp)) return "below";
  if (price > market * BigInt(10_000 + t.upperBp)) return "above";
  return "in";
}
