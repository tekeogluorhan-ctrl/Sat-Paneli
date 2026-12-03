import { amountText, salesNames, type SalesChannel } from "./model";

export type AnalysisChannel = SalesChannel;
export const analysisNames = salesNames;
export type ProfitInputs = {
  sku: string; name: string; channel: AnalysisChannel; account?:string; currency: string;
  sale: number; purchase: number; shipping: number; extra: number; commissionBp: number; units: number;
};
export type ProfitRecord = ProfitInputs & { id: string; revision: string };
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
  if (!usable && !shared) reasons.push("Maliyet girdisi yok: Ürün kârlılığı ekranında bu mağaza, para birimi ve SKU için alış, kargo, diğer maliyet ve komisyonu kaydedin.");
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

export function marketStats(result: MarketInput): MarketStats {
  const exact = result.offers.filter(o => o.match === "exact" && o.currency === result.currency && o.price !== null
    && (o.group === "verified" || o.group === "missing-shipping"));
  const listing = uniqueBy(exact, o => o.price!);
  const delivery = uniqueBy(exact.filter(o => o.group === "verified" && o.total !== null), o => o.total!);
  const best = delivery.reduce<Offer | null>((a, o) => !a || o.total! < a.total! ? o : a, null);
  return {currency: result.currency, checkedAt: result.checkedAt,
    listing: stat(listing.map(o => o.price!)), delivery: stat(delivery.map(o => o.total!)),
    reference: best && {id: best.id, store: best.store, price: best.price!, shipping: best.total! - best.price!, total: best.total!,
      link: best.links.merchant ?? best.links.google, checkedAt: result.checkedAt}};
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
  if (!usable && !shared) reasons.push("Satış gideri kaydı yok: Ürün kârlılığı ekranında bu mağaza, para birimi ve SKU için satıcı kargosu, diğer gider ve komisyonu kaydedin.");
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
