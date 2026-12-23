// Statik demonun bellek içi örnek çalışma alanı (#48). Üretim panelinin istemci arayüzünü (`PanelClient`) uygular;
// yanıtlar üretim uçlarının JSON gövdeleriyle aynı biçimdedir. Ağ isteği, kimlik bilgisi veya kalıcı kayıt yoktur:
// durum yalnızca bu sayfa açıkken bellekte tutulur, sayfa yenilenince başlangıç örnekleri geri gelir.
// Doğrulamalar (`lib/commerce/panel-commands.ts`), stok, komisyon, sipariş kârı ve rapor hesapları üretimle ortaktır.
import { atlasMatrah, atlasPurchase, atlasSku, atlasUnits } from "./sample-cari";
import type { PanelClient, PayablesClient, PurchaseClient, Reply, SimulationResult } from "@/app/panel-client";
import type { ScenarioData } from "@/app/stock-scenario";
import {
  commissionCandidates, commissionKey, commissionOutcomes, commissionShipments, commissionSnapshot, sampleCommissionRules,
  type CategoryMapping, type CommissionFact, type CommissionRule,
} from "@/lib/commerce/commission";
import { exampleListings, exampleMarket, exampleText, demoData, examplePhysicalSpec } from "@/lib/commerce/demo";
import {
  checkCancelReason, directAccount, directSaleOrder, maxDirectStock, type DirectPanel, type DirectProduct, type DirectSaleLine, type DirectSaleRecord,
  saleSyncData,
} from "@/lib/commerce/direct-sale";
import { dateFloor, istanbulDate, lineKey, type ReportEntry, type SalesLine, type Shipment } from "@/lib/commerce/management";
import { day, names, recordKey, startOfDay, storeKey, type Channel, type Connected, type Product, type Snapshot, type Status } from "@/lib/commerce/model";
import { calculateOrderCharges, calculateOrderProfits } from "@/lib/commerce/order-profit";
import { channelCommand, commissionCommand, directCommand, expenseCommand, managementCommand, payableCommand, payoutCommand, profitCommand, purchaseCommand } from "@/lib/commerce/panel-commands";
import { cardMarketQuery, marketCheckOf, ownCardQuery, type MarketCheck, type PriceBasis, type ProfitCommissionBasis, type ProfitRecord, type ScenarioProduct } from "@/lib/commerce/profit";
import { salesLinesDemo, storeRevisions } from "@/lib/commerce/sales-lines";
import type { StockSyncStatus } from "@/lib/commerce/stock-sync-model";
import { importMessages, type ImportResult, type ImportRow } from "@/lib/commerce/stock-import";
import { monthOf, shiftMonth, type CoverageWindow as HistoryWindow } from "@/lib/commerce/insights";
import type { BusinessExpense } from "@/lib/commerce/expenses";
import type { PayoutTerm } from "@/lib/commerce/payout";
import { orderRef } from "@/lib/commerce/fulfillment";
import { createMemoryFulfillment } from "@/lib/commerce/fulfillment-memory";
import { createMemoryPurchases } from "@/lib/commerce/purchase-memory";
import { createMemoryStructure } from "@/lib/commerce/product-structure-memory";
import { createMemoryListing, sampleShopProducts } from "@/lib/commerce/listing-title-memory";
import { cardContext } from "@/lib/commerce/listing-title";
import { archivedCard, cardChanged, cardNotDeletable, deleteBlockers } from "@/lib/commerce/product-archive";
import { sampleStructure } from "@/lib/commerce/product-samples-nalburiye";
import { averageCost, moneyText, parseMoney } from "@/lib/commerce/stock-ledger";
import { newBalance, poolOf, StockPlan, type StockBalance, type StockMovement } from "@/lib/commerce/stock-plan";
import { allocationShare, simulateMovements, stockSummary } from "@/lib/commerce/stock-view";

// ── Örnek veriler ─────────────────────────────────────────────────────────────────────────────────────────────
/** Komut gövdesinden `action` alanını çıkarır (kayıt yalnızca veri alanlarını tutar). */
function withoutAction<T extends {action: unknown}>(command: T): Omit<T, "action"> {
  const copy: Partial<T> = {...command};
  delete copy.action;
  return copy as Omit<T, "action">;
}
const cup = {id: "demo-cups", name: "Kupa ve fincan"}, board = {id: "demo-boards", name: "Sunum ve servis"},
  home = {id: "demo-home", name: "Ev tekstili ve dekor"};
const categoryOf: Record<string, typeof cup> = {"EV-207": cup, "EV-405": cup, "EV-118": cup, "MT-132": board, "MT-306": board, "MT-218": board};
export const demoAccounts = {trendyol: "Örnek mağaza", hepsiburada: "Örnek HB mağazası", shopify: "Örnek Shopify", n11: "Örnek n11 mağazası"} as const;
/** Bağlantı formunda hatalı anahtar örneği: üretimdeki doğrulama mesajı gösterilir, kayıt yapılmaz. */
export const failingSample = "Örnek: hatalı anahtar";
const credentialErrors: Record<Channel, string> = {
  trendyol: "Sayısal satıcı ID’sini ve Trendyol API bilgilerini kontrol edin.",
  hepsiburada: "Hepsiburada satıcı ID, servis anahtarı ve entegratör adını kontrol edin.",
  n11: "n11 sayısal satıcı ID, AppKey ve AppSecret bilgilerini kontrol edin.",
  shopify: "Mağazanızın magaza.myshopify.com biçimindeki Shopify adresini girin.",
};
/** Belirlenimci UUID biçimli kimlik (örnek kayıtlar); yeni kayıtlar tarayıcıda rastgele kimlik alır. */
const seedId = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const newId = () => crypto.randomUUID();

/** priceBasis: yalnızca örnek kartlarda (fiyatlar KDV hariç); kullanıcının eklediği kartta yoktur, senaryo üretimdeki gibi KDV esası ister. */
type Physical = {id: string; sku: string; name: string; barcode: string; variant?: string; price: number; unitCost: number | null; received: number; countedAt: number | null; revision: string;
  priceBasis?: PriceBasis; replacementCost?: number | null; replacementAt?: number | null; leadDays?: number | null;
  /** Tolerans aralığı (#102): özel ayar; yoksa varsayılan −%5 / +%5. Yalnız bu bellekte. */
  tolerance?: {lowerBp: number; upperBp: number; revision: string} | null;
  /** Arşivlendiği an (#145). */
  archivedAt?: number | null};
type Sale = DirectSaleRecord & {hash: string};
type Store = Connected;
type Sample = {channel: Channel; account: string; snapshot: () => Snapshot};

function line(id: string, sku: string, name: string, units: number, sales: number, extra: Partial<SalesLine> = {}): SalesLine {
  return {id, sku, name, variant: undefined, ordered: units, units, sales, shippedValue: sales, category: categoryOf[sku] ?? home, ...extra};
}

/** Başlangıç örnek çalışma alanı. Saat `start` anına göre kurulur; aynı `start` aynı veriyi verir. */
export function demoSeed(start: number) {
  const today = startOfDay(start), at = (days: number, hour: number) => Math.min(start - 60_000, today - days * day + hour * 3600000);
  const catalog = exampleListings(demoData(start).products.filter(p => p.channel === "trendyol"));
  const item = (sku: string) => catalog.find(p => p.sku === sku)!;
  // Örnek ilan fiyatları KDV hariçtir (#38): stok satış senaryosu bu esasla giriş istemeden hesaplanır. Gerçek mağaza
  // kataloglarında esas bilinmez; bu işaret yalnızca örnek ilanlardadır.
  const listing = (channel: Channel, prefix: string, sku: string, quantity: number, price: number, currency = "TRY"): Product => {
    const base = item(sku);
    const product: ScenarioProduct = {id: prefix + sku, channel, account: demoAccounts[channel], name: base.name, sku, barcode: base.barcode, quantity, price, currency,
      category: categoryOf[sku] ?? home, priceBasis: "net"};
    return product;
  };
  const lines = salesLinesDemo(start);
  const shipment = (channel: Channel, id: string, number: string, when: number, status: Status, items: SalesLine[], currency = "TRY", extra: Partial<Shipment> = {}): Shipment =>
    ({id, number, channel, account: demoAccounts[channel], at: when, status, currency, raw: "", amount: items.reduce((s, l) => s + (l.shippedValue ?? 0), 0) / 100,
      title: items[0]?.name ?? "", sku: items[0]?.sku ?? "", lines: items, ...extra});
  // Trendyol: Yönetim Raporu örneğinin paketleri (#44, #46) ve 12 ürünlük örnek katalog.
  const trendyolOrders = lines.shipments.filter(s => s.channel === "trendyol").map(s => ({...s, amount: (s.lines ?? []).reduce((n, l) => n + (l.shippedValue ?? 0), 0) / 100}));
  const trendyol: Snapshot = {partial: false, orders: trendyolOrders,
    products: catalog.map(p => listing("trendyol", "v-", p.sku, p.quantity ?? 0, p.price ?? 0))};
  // Hepsiburada: aynı SKU'lar (EV-405, EV-207), farklı komisyon oranları.
  const hepsiburada: Snapshot = {partial: false, products: [
    listing("hepsiburada", "hb-", "EV-405", 34, 479), listing("hepsiburada", "hb-", "EV-207", 16, 379),
    listing("hepsiburada", "hb-", "MT-132", 20, 710), listing("hepsiburada", "hb-", "EV-104", 30, 869),
  ], orders: [
    shipment("hepsiburada", "hb-3001", "HB-3001", at(1, 14), "delivered", [line("1", "EV-405", "Amber kokulu mum", 1, 40000, {variant: "hb-EV-405"})]),
    shipment("hepsiburada", "hb-3002", "HB-3002", at(2, 10), "shipped", [line("1", "EV-207", "Taş seramik kupa · Adaçayı", 2, 62000, {variant: "hb-EV-207"})]),
    shipment("hepsiburada", "hb-3003", "HB-3003", start - 2 * 3600000, "preparing", [line("1", "EV-104", "Keten masa örtüsü · Kum", 1, 72000, {variant: "hb-EV-104"})]),
  ]};
  // Shopify: USD mağaza; toplamlar TRY ile birleşmez.
  const usd = lines.shipments.find(s => s.channel === "shopify")!;
  const shopify: Snapshot = {partial: false, products: [listing("shopify", "sh-", "EV-405", 34, 12, "USD"), listing("shopify", "sh-", "EV-104", 30, 22, "USD")],
    orders: [{...usd, account: demoAccounts.shopify, amount: 48, lines: usd.lines!.map(l => ({...l, variant: "sh-EV-405"})),
      // #104: Shopify gönderisi (gerçek fulfillment kimliği biçiminde) ve kanalın takip numarası.
      shipments: [{id: "gid://shopify/Fulfillment/1901001", trackingNumber: "ÖRNSHP1901", carrier: "UPS"}]}]};
  // n11: başlangıçta bağlı değil; Bağlantılar'dan örnek mağaza olarak eklenebilir.
  const n11: Snapshot = {partial: false, products: [listing("n11", "n11-", "EV-502", 40, 549), listing("n11", "n11-", "EV-118", 26, 339)],
    orders: [shipment("n11", "n11-4001", "N11-4001", at(1, 16), "delivered", [line("1", "EV-502", "Bambu düzenleyici", 1, 45000, {variant: "n11-EV-502"})])]};
  const snapshots: Record<Channel, Snapshot> = {trendyol, hepsiburada, shopify, n11};
  const samples: Sample[] = (Object.keys(demoAccounts) as Channel[]).map(channel => ({channel, account: demoAccounts[channel], snapshot: () => structuredClone(snapshots[channel])}));
  const stores: Store[] = (["hepsiburada", "shopify", "trendyol"] as const).map((channel, i) => ({...structuredClone(snapshots[channel]),
    channel, label: demoAccounts[channel], syncedAt: start - (i + 1) * 900_000, revision: seedId(100 + i), error: null}));

  // Kalıcı sipariş geçmişi (#52): son aktarım penceresinden (14 gün) önceki 120 güne deterministik örnek paketler ve
  // haftalık aktarım pencereleri. Maliyetler mevcut örnek kayıtlardan (etkinlik 0), kargo yalnız geçmiş girdilerinde.
  const historySkus = {trendyol: ["EV-207", "MT-132", "EV-405"], hepsiburada: ["EV-405", "EV-207"]} as const;
  const history: Shipment[] = [], historyEntries: ReportEntry[] = [], windows: HistoryWindow[] = [];
  for (const channel of ["trendyol", "hepsiburada"] as const) {
    const prefix = channel === "trendyol" ? "v-" : "hb-", skus = historySkus[channel];
    for (let d = 14; d < 134; d++) {
      // Yakın dönem daha yoğun: son 45 günde her gün, öncesinde iki günde bir paket.
      if (d > 45 && d % 2) continue;
      const sku = skus[d % skus.length], base = item(sku), units = 1 + (d * 7 + (channel === "trendyol" ? 1 : 2)) % 3;
      const price = Math.round((base.price ?? 0) * 100) * units, returned = d % 17 === 0;
      const id = (channel === "trendyol" ? "h-ty-" : "h-hb-") + d, number = (channel === "trendyol" ? "GEÇ-" : "HBG-") + (5000 + d);
      history.push(shipment(channel, id, number, today - d * day + (10 + d % 8) * 3600000, returned ? "returned" : "delivered",
        [line("1", sku, base.name, returned ? 0 : units, returned ? 0 : price, {variant: prefix + sku, ordered: units, shippedValue: price})]));
      historyEntries.push({channel, account: demoAccounts[channel], currency: "TRY", source: "Örnek kayıt", revision: seedId(5000 + history.length),
        kind: "freight", key: id, effective: 0, amount: channel === "trendyol" ? 4500 : 4900});
    }
  }
  // Haftalık aktarımlar üç örnek mağazada da yapılmış sayılır; Shopify'ın geçmiş penceresinde (USD) örnek satış yoktur.
  for (const channel of ["trendyol", "hepsiburada", "shopify"] as const)
    for (let d = 133; d >= 7; d -= 7) windows.push({channel, account: demoAccounts[channel], syncedAt: today - d * day + 20 * 3600000,
      from: today - (d + 13) * day, partial: false});
  for (const st of stores) windows.push({channel: st.channel, account: st.label, syncedAt: st.syncedAt, from: today - 13 * day, partial: false});

  const physical: Physical[] = Object.entries(examplePhysicalSpec).map(([sku, spec], i) => ({id: seedId(200 + i), sku, name: item(sku).name,
    barcode: item(sku).barcode ?? "", price: Math.round((item(sku).price ?? 0) * 100), unitCost: spec.unitCost, received: spec.quantity,
    countedAt: start - 3600000, revision: seedId(300 + i), priceBasis: "net" as const}));
  // Güncel tedarik fiyatları (#56): üç örnek kartta yerine koyma maliyeti; biri bir ilanı zarara çevirir.
  for (const [sku, cost] of [["EV-405", 26500], ["EV-207", 36000], ["MT-132", 41000]] as const)
    Object.assign(physical.find(p => p.sku === sku)!, {replacementCost: cost, replacementAt: start - 2 * day});
  // Tedarik süreleri (#71): EV-207 14 gün (2 gün içinde sipariş), MT-132 45 gün (hemen sipariş); diğerlerinde girilmemiş.
  for (const [sku, days] of [["EV-207", 14], ["MT-132", 45]] as const) Object.assign(physical.find(p => p.sku === sku)!, {leadDays: days});
  // Tolerans (#102): EV-207'de örnek özel aralık −%3 / +%10; diğer kartlar varsayılan.
  physical.find(p => p.sku === "EV-207")!.tolerance = {lowerBp: 300, upperBp: 1000, revision: seedId(310)};
  const board132 = physical.find(p => p.sku === "MT-132")!;
  const sales: Sale[] = [{id: seedId(400), sourceChannel: "manual", sourceAccount: directAccount, currency: "TRY", at: at(2, 18), hash: "seed",
    lines: [{productId: board132.id, physicalProductId: board132.id, units: 1, price: 62400, vatBp: 2000, unitCost: 38000, name: board132.name, sku: "MT-132", barcode: board132.barcode}]}];
  // Fiziki stok: satıştan önceki sayım (MT-132'de örnek satış düşülür).
  board132.received += 1;

  const e = (channel: Channel, currency = "TRY") => ({channel, account: demoAccounts[channel], currency, source: "Örnek kayıt", revision: seedId(500)});
  let entryNo = 500;
  const entries: ReportEntry[] = [
    ...lines.entries.map(x => ({...x, revision: seedId(++entryNo)})),
    {...e("hepsiburada"), kind: "cost", key: "EV-405", effective: 0, amount: 22000}, {...e("hepsiburada"), kind: "cost", key: "EV-207", effective: 0, amount: 21000},
    {...e("hepsiburada"), kind: "cost", key: "EV-104", effective: 0, amount: 46000},
    {...e("hepsiburada"), kind: "freight", key: "hb-3001", effective: 0, amount: 4900}, {...e("hepsiburada"), kind: "freight", key: "hb-3002", effective: 0, amount: 4900},
    {...e("shopify", "USD"), kind: "cost", key: "EV-405", effective: 0, amount: 520}, {...e("shopify", "USD"), kind: "freight", key: usd.id, effective: 0, amount: 600},
  ].map(x => ({...x, revision: x.revision === seedId(500) ? seedId(++entryNo) : x.revision}) as ReportEntry);

  let ruleNo = 600;
  const rule = (channel: Channel, c: {id: string; name: string}, rateBp: number, currency = "TRY", extra: Partial<CommissionRule> = {}): CommissionRule => ({
    id: seedId(++ruleNo), revision: seedId(700 + ruleNo), channel, account: demoAccounts[channel], categoryId: c.id, categoryName: c.name, currency,
    from: 0, until: null, minimum: 0, maximum: null, basis: "net", rateBp, includedVatBp: 0, note: "Temsili oran", ...extra});
  const rules: CommissionRule[] = [
    ...sampleCommissionRules(demoAccounts.trendyol).map(r => ({...r, id: seedId(++ruleNo), revision: seedId(700 + ruleNo)})),
    rule("trendyol", home, 1000),
    rule("hepsiburada", cup, 1500), rule("hepsiburada", board, 1400), rule("hepsiburada", home, 1300),
    rule("shopify", cup, 200, "USD"), rule("shopify", home, 200, "USD"),
    rule("n11", home, 1100), rule("n11", cup, 1150),
  ];
  // Doğrulanmış örnek hakediş kesintileri (Yönetim Raporu örneğiyle aynı).
  const facts = new Map<string, CommissionFact & {at: number}>();
  for (const [index, amount] of [[0, 9600], [3, 4560]] as const) {
    const s = trendyolOrders[index], l = s.lines![0];
    facts.set(commissionKey(s, l), {key: commissionKey(s, l), at: s.at, amount, reference: "Örnek hakediş", snapshot: commissionSnapshot(s, l), revision: seedId(800 + index)});
  }
  const profits: ProfitRecord[] = [
    {id: seedId(900), revision: seedId(901), sku: "EV-405", name: "Amber kokulu mum", channel: "trendyol", account: demoAccounts.trendyol, currency: "TRY",
      sale: 46500, purchase: 22000, shipping: 4500, extra: 1500, commissionBp: 1200, units: 10},
    {id: seedId(902), revision: seedId(903), sku: "EV-405", name: "Amber kokulu mum", channel: "hepsiburada", account: demoAccounts.hepsiburada, currency: "TRY",
      sale: 47900, purchase: 22000, shipping: 4900, extra: 1500, commissionBp: 1500, units: 10},
    // Fiziki kartın doğrudan satışı (mağaza yok, komisyon yok): stok satış senaryosu ve Piyasa'dan yeniden alım aynı kaydı okur.
    {id: seedId(904), revision: seedId(905), sku: "EV-405", name: "Amber kokulu mum", channel: "manual", currency: "TRY",
      sale: 46500, purchase: 22000, shipping: 6000, extra: 1900, commissionBp: 0, units: 34},
  ];
  // Diğer örnek ilanlar ve fiziki kartlar için kanalın örnek gideri (kuruş, KDV hariç) ve kayıtlı oran (kural yoksa).
  // Kapsam: bağlı mağazaların bütün TRY ilanları (Trendyol 12, Hepsiburada 4) ve bütün fiziki kartlar. USD ilanlar ve
  // ilanı olmayan SKU'lar için kayıt yoktur; senaryoda kendi kapsamlarıyla (Farklı para birimi / İlan yok) ayrı kalırlar.
  const sampleCosts = {trendyol: {shipping: 4500, extra: 1500, commissionBp: 1200}, hepsiburada: {shipping: 4900, extra: 1500, commissionBp: 1500},
    manual: {shipping: 6000, extra: 1900, commissionBp: 0}} as const;
  let profitNo = 910;
  const sampleRecord = (channel: keyof typeof sampleCosts, sku: string, name: string, sale: number, units: number) => {
    const account = channel === "manual" ? undefined : demoAccounts[channel];
    if (profits.some(r => r.sku === sku && r.channel === channel && r.account === account && r.currency === "TRY")) return;
    const id = seedId(profitNo++), revision = seedId(profitNo++);
    profits.push({id, revision, sku, name, channel, ...(account ? {account} : {}), currency: "TRY", sale,
      purchase: examplePhysicalSpec[sku].unitCost, ...sampleCosts[channel], units: Math.max(1, units)});
  };
  for (const store of stores) if (store.channel === "trendyol" || store.channel === "hepsiburada")
    for (const p of store.products) if (p.currency === "TRY" && examplePhysicalSpec[p.sku] && p.price !== null)
      sampleRecord(store.channel, p.sku, p.name, Math.round(p.price * 100), p.quantity ?? 0);
  for (const p of physical) sampleRecord("manual", p.sku, p.name, p.price, examplePhysicalSpec[p.sku].quantity);
  // Örnek kayıtların giderleri ve oran matrahı KDV hariç doğrulanmıştır. Yalnızca değişmemiş örnek kayıt (aynı kimlik ve
  // revizyon) bu işareti taşır; kullanıcının eklediği veya düzenlediği kayıt üretimdeki gibi onay ya da KDV hariç giriş ister.
  const verified = new Map(profits.map(r => [r.id, r.revision]));
  // İşletme giderleri (#54): bu ay ve geçen ay örnek giderler; reklamın biri mağazaya, biri mağazadaki SKU'ya bağlı, biri USD.
  const month = monthOf(start), prior = shiftMonth(month, -1), next = shiftMonth(month, 1);
  const expense = (n: number, month: string, category: BusinessExpense["category"], amount: number, extra: Partial<BusinessExpense> = {}): BusinessExpense =>
    ({id: seedId(6000 + n), revision: seedId(6100 + n), month, category, channel: null, account: null, sku: null, currency: "TRY", amount, note: "", recurring: false, ...extra});
  const expenses: BusinessExpense[] = [
    // Tekrar eden giderler (#70): kira ve yazılım her ay; gelecek ay İşletme'de ve Nakit'te "Planlı" görünür.
    expense(1, month, "rent", 400_000, {note: "Depo kirası", recurring: true}), expense(2, month, "packaging", 50_000),
    expense(3, month, "ads", 150_000, {channel: "trendyol", account: demoAccounts.trendyol, note: "Mağaza reklamı"}),
    expense(4, month, "ads", 60_000, {channel: "hepsiburada", account: demoAccounts.hepsiburada, sku: "EV-405"}),
    expense(5, month, "software", 35_000, {recurring: true}), expense(6, month, "ads", 2_000, {currency: "USD", channel: "shopify", account: demoAccounts.shopify}),
    expense(7, prior, "rent", 400_000, {note: "Depo kirası", recurring: true}), expense(8, prior, "packaging", 45_000),
    expense(9, prior, "ads", 120_000, {channel: "trendyol", account: demoAccounts.trendyol}), expense(10, prior, "accounting", 75_000),
    // Gelecek ayın girilmiş gideri (#58): nakit akışı takviminde ayın ilk haftasına düşer; kira ve yazılım tekrardan planlanır (#70).
    expense(12, next, "packaging", 50_000),
  ];
  // Ödeme vadeleri (#58): Trendyol 28 gün, Shopify 7 gün; Hepsiburada'da vade girilmemiş (tahmine girmez, uyarı).
  const payoutTerms: PayoutTerm[] = [
    {channel: "trendyol", account: demoAccounts.trendyol, days: 28, revision: seedId(6200), updatedAt: start - 5 * day},
    {channel: "shopify", account: demoAccounts.shopify, days: 7, revision: seedId(6201), updatedAt: start - 5 * day},
  ];
  // Satış fiyatları (#98): iki kartta önceden yapılmış örnek piyasa kontrolü (biri teklifli, biri doğrulanmış teklifsiz);
  // diğerleri "Henüz kontrol edilmedi". Teklifler örnek ilandan türetilir, ağ isteği yoktur.
  const marketChecks = new Map<string, MarketCheck>(), marketStarted = new Map<string, number>();
  for (const sku of ["EV-207", "MT-132"]) {
    const card = physical.find(p => p.sku === sku)!, result = exampleMarket(item(sku), start - 5 * 3600000)!;
    marketChecks.set(card.id, marketCheckOf(card, result));
    marketStarted.set(card.id, result.checkedAt);
  }
  const quiet = physical.find(p => p.sku === "MT-411")!;
  marketChecks.set(quiet.id, {productId: quiet.id, status: "none", checkedAt: start - 26 * 3600000, total: null, price: null,
    shipping: null, seller: null, link: null, note: null, offers: []});
  marketStarted.set(quiet.id, start - 26 * 3600000);
  return {start, stores, samples, physical, sales, entries, history, historyEntries, windows, rules, mappings: [] as CategoryMapping[], facts, profits, verified, expenses, payoutTerms, marketChecks, marketStarted,
    sync: {running: false, finishedAt: null, stores: []} as StockSyncStatus};
}

// ── Çalışma alanı ─────────────────────────────────────────────────────────────────────────────────────────────
type Fail = {status: number; error: string};
class DemoError extends Error { constructor(public status: number, message: string) { super(message); } }
const reply = <T>(body: T, status = 200): Reply<T> => ({ok: status < 300, status, body: structuredClone(body)});
const failure = <T>(e: unknown, fallback: Fail): Reply<T> => {
  const f = e instanceof DemoError ? {status: e.status, error: e.message} : fallback;
  // Stok önizlemesi değiştiyse (#112) güncel bakiye de döner (üretimdeki 409 yanıtı gibi).
  const current = e instanceof DemoError ? (e as DemoError & {current?: unknown}).current : undefined;
  const blockers = e instanceof DemoError ? (e as DemoError & {blockers?: string[]}).blockers : undefined;
  return {ok: false, status: f.status, body: {error: f.error, ...(current ? {current} : {}), ...(blockers ? {blockers} : {})} as T};
};
/** İstek gövdesi üretimdeki gibi JSON'a çevrilip doğrulanır (bellekteki nesne paylaşılmaz). */
const json = (body: unknown) => JSON.parse(JSON.stringify(body ?? null)) as unknown;

export type DemoBackend = ReturnType<typeof createDemoBackend>;
/**
 * Örnek çalışma alanını ve onu okuyan/yazan istemciyi kurar. `clock` işlem anıdır (testte sabitlenir).
 * Durum yalnızca dönen nesnede tutulur: sayfa yenilenince `createDemoBackend` yeniden çağrılır ve örnekler sıfırlanır.
 */
export function createDemoBackend(start: number, clock: () => number = () => Date.now()) {
  const s = demoSeed(start);
  // Eski fiziki hesap (#106): stoğa dönüşlü iptal satışın tüketimini geri alır. #112'de yalnız açılış ve mutabakat kaynağıdır.
  const legacyUnits = (p: Physical) => p.received - s.sales.filter(sale => !sale.cancellation?.restock).reduce((sum, sale) => sum + sale.lines
    .filter(l => (l.physicalProductId ?? (sale.sourceChannel === "manual" ? l.productId : undefined)) === p.id).reduce((n, l) => n + l.units, 0), 0);
  // Stok defteri (#112, üretimdeki stock_balances / stock_movements): bellek içi; aynı StockPlan kurallarıyla yazılır.
  const ledger = {balances: new Map<string, StockBalance>(), movements: [] as StockMovement[]};
  for (const p of s.physical) {
    const count = legacyUnits(p), atlas = p.sku === atlasSku;
    // Örnek fatura, mevcut açılış bakiyesinin bir bölümünü açıklar; ilk ekranın adet ve değeri korunur.
    const units = count - (atlas ? atlasUnits : 0);
    const value = p.unitCost === null ? null : BigInt(count) * BigInt(p.unitCost) - (atlas ? BigInt(atlasMatrah) : BigInt(0));
    if (atlas) p.received -= atlasUnits;
    const plan = new StockPlan(new Map([[p.id, newBalance(p.id, start, newId())]]), start, newId);
    if (units > 0) plan.receipt(p.id, units, value, {type: "migration"}, "opening:" + p.id,
      {kind: "opening", note: JSON.stringify({sample: 1, receivedUnits: p.received, unitCost: p.unitCost})});
    commitPlan(plan, true);
  }
  function commitPlan(plan: StockPlan, inserted = false) {
    const writes = plan.writes(newId);
    for (const w of writes) {
      const current = ledger.balances.get(w.next.productId);
      if (!inserted && current?.revision !== w.expected) throw new DemoError(409, "Stok başka bir işlemde değişti. Güncel stok ve maliyeti kontrol edip yeniden onaylayın.");
    }
    for (const w of writes) ledger.balances.set(w.next.productId, w.next);
    if (inserted) for (const id of new Set(plan.movements.map(m => m.productId)))
      if (!ledger.balances.has(id)) ledger.balances.set(id, newBalance(id, plan.now, newId()));
    ledger.movements.push(...plan.movements);
  }
  const balancesOf = (ids: string[]) => new Map(ids.flatMap(id => { const b = ledger.balances.get(id); return b ? [[id, b] as const] : []; }));
  const balance = (p: Physical) => ledger.balances.get(p.id)?.units ?? legacyUnits(p);
  const stockConflict = (b: StockBalance) => {
    const a = averageCost(poolOf(b));
    return Object.assign(new DemoError(409, "Stok bu arada değişti (satış, sayım veya başka bir giriş). Güncel önizlemeyi kontrol edip yeniden onaylayın."),
      {current: {revision: b.revision, units: b.units, value: b.costState === "known" ? b.value : null, costState: b.costState, average: a === null ? null : moneyText(a)}});
  };
  const counted = (sku: string) => s.physical.find(p => p.sku === sku && p.countedAt !== null);
  const available = (product: Product) => {
    const p = counted(product.sku);
    return {quantity: product.quantity !== null && p ? Math.max(0, balance(p)) : null, physical: p};
  };
  function channels(): Connected[] {
    return [...s.stores].sort((a, b) => a.channel.localeCompare(b.channel) || a.label.localeCompare(b.label))
      .map(c => ({...c, orders: c.orders.map(o => ({...o, account: c.label})), products: c.products.map(p => ({...p, account: c.label}))}));
  }
  function panel(): DirectPanel {
    const used = new Map<string, number>();
    for (const sale of s.sales) {
      if (sale.sourceChannel === "manual" || sale.cancellation?.restock) continue;
      for (const l of sale.lines) {
        const key = recordKey({channel: sale.sourceChannel, account: sale.sourceAccount, id: l.productId});
        used.set(key, (used.get(key) ?? 0) + l.units);
      }
    }
    const products: DirectProduct[] = [...s.physical].sort((a, b) => a.name.localeCompare(b.name)).map(p => {
      const b = balance(p), book = ledger.balances.get(p.id);
      const average = book ? averageCost(poolOf(book)) : null;
      return {id: p.id, channel: "manual", account: directAccount, currency: "TRY", sku: p.sku, name: p.name, barcode: p.barcode,
        revision: p.revision, countedAt: p.countedAt, quantity: Math.max(0, b), shortage: Math.max(0, -b), price: p.price / 100,
        unitCost: average === null ? null : Number(average),
        stock: book ? {value: book.costState === "known" ? book.value : null, costState: book.costState, revision: book.revision, cutoverAt: book.cutoverAt,
          valuedSince: book.valuedSince, legacyOpening: false} : undefined,
        replacementCost: p.replacementCost ?? null, replacementAt: p.replacementAt ?? null, leadDays: p.leadDays ?? null, tolerance: p.tolerance ?? null,
        pack: structure.packOf(p.id), archivedAt: p.archivedAt ?? null,
        ...(p.priceBasis ? {priceBasis: p.priceBasis} : {})};
    });
    const storeStock = Object.fromEntries(s.stores.flatMap(c => c.products.map(product => {
      const {quantity, physical} = available(product);
      return [recordKey({channel: c.channel, account: c.label, id: product.id}), {quantity, linked: !!physical}];
    })));
    return {products, orders: [...s.sales].sort((a, b) => b.at - a.at || b.id.localeCompare(a.id)).map(directSaleOrder),
      deductions: Object.fromEntries(used), storeStock,
      stock: stockSummary(ledger.movements, new Map(s.physical.map(p => [p.id, p.sku])),
        Object.fromEntries([...ledger.balances.values()].map(b => [b.productId, b.cutoverAt])))};
  }
  function report(pin: boolean) {
    const stores = channels(), shipments = commissionShipments(stores);
    const candidates = commissionCandidates(shipments, s.rules, s.mappings, s.facts);
    if (pin) for (const c of candidates) if (c.rule) {
      const fact = s.facts.get(c.key);
      if (!fact?.ruleId) s.facts.set(c.key, {...fact, key: c.key, at: c.shipment.at, ruleId: c.rule.id});
    }
    return commissionOutcomes(candidates, s.facts, s.rules, pin);
  }
  const store = (channel: string, account: string) => s.stores.find(c => c.channel === channel && c.label === account);
  const changed = () => new DemoError(409, "Bu bağlantı başka bir işlemde değişti. Paneli yenileyip tekrar deneyin.");

  function sell(input: Extract<ReturnType<typeof directCommand.parse>, {action: "sell"}>): string {
    const hash = JSON.stringify([input.source, input.currency, input.date, input.lines]);
    const prior = s.sales.find(sale => sale.id === input.id);
    if (prior) {
      if (prior.hash !== hash) throw new DemoError(409, "Bu işlem numarasıyla bir satış kaydedilmiş. Siparişler listesini kontrol edin.");
      return input.id;
    }
    const now = clock(), today = istanbulDate(now), dateAt = dateFloor(input.date);
    if (!Number.isFinite(dateAt) || input.date > today || istanbulDate(dateAt) !== input.date) throw new DemoError(422, "Bugün veya daha önceki bir satış tarihi girin.");
    // #136 (üretimdeki `recordDirectSale`): yeni satış yalnız fiziki envanterden; ürün fiziki kart kimliğiyle seçilir.
    if (input.source.channel !== "manual") throw new DemoError(422, "Yeni satış yalnız fiziki envanterden kaydedilir. Ürünü fiziki envanterden seçin.");
    if (input.source.account !== directAccount || input.currency !== "TRY") throw new DemoError(422, "Fiziki envanteri ve para birimini kontrol edin.");
    const items: DirectSaleLine[] = input.lines.map(l => {
      const physical = s.physical.find(p => p.id === l.productId);
      if (!physical) throw new DemoError(422, "Ürün fiziki envanterde bulunamadı. Listeyi yenileyip yeniden seçin.");
      if (physical.archivedAt) throw new DemoError(422, archivedCard(physical.name));
      return {...l, name: physical.name, sku: physical.sku, barcode: physical.barcode, physicalProductId: physical.id};
    });
    // Aynı fiziki ürüne düşen adetler birlikte denetlenir (üretimdeki tek yazımlı stok denetimiyle aynı kural).
    const need = new Map<string, number>();
    for (const l of items) need.set(l.physicalProductId!, (need.get(l.physicalProductId!) ?? 0) + l.units);
    for (const [id, units] of need)
      if (balance(s.physical.find(x => x.id === id)!) < units) throw new DemoError(409, "Fiziki stok yetersiz. Güncel stoğu kontrol edin.");
    // #112: maliyet stoktan ayrılır (formdaki birim maliyet yok sayılır); aynı ürüne bağlı satırlar tek çıkıştır.
    const at = input.date === today ? now : dateAt;
    const plan = new StockPlan(balancesOf([...need.keys()]), now, newId, hash);
    for (const [id, units] of need) plan.exit(id, units, at, {type: "direct-sale", channel: input.source.channel, account: input.source.account, ref: input.id},
      "sale:" + input.id + ":" + id, items.filter(l => l.physicalProductId === id).map(l => ({line: l.productId, units: l.units})));
    commitPlan(plan);
    s.sales.push({id: input.id, hash, sourceChannel: input.source.channel, sourceAccount: input.source.account, currency: input.currency,
      at, lines: items.map(l => ({...l, unitCost: null}))});
    return input.id;
  }

  /**
   * Örnek piyasa araması (ağ yok). Teklifler aynı SKU'lu örnek mağaza ilanının fiyatından türetilir; "Satış fiyatım"
   * düzenlemesi örnek piyasa toplamını değiştirmez. productId verilip sorgu kartın kendi barkodu veya adıysa özet yazılır.
   */
  /** Saklanan özet ve kimliği (üretimdeki `started_at`, #100 inceleme 4886598605). */
  const savedCheck = (id: string): MarketCheck | null => {
    const c = s.marketChecks.get(id);
    return c ? {...c, checkRevision: s.marketStarted.get(id)} : null;
  };
  function marketSearch(query: string, productId?: string, refresh = false) {
    const startedAt = clock();
    const card = productId ? s.physical.find(p => p.id === productId) : undefined;
    const target = card && ownCardQuery(card, query) ? card : undefined;
    const text = exampleText(query);
    // Fiyatı olmayan kayıt (ör. Excel'den yeni açılmış ₺0,00 kart, #100) örnek teklif üretmez.
    const product = text ? channels().flatMap(c => c.products).concat(panel().products)
      .find(p => (p.price ?? 0) > 0 && (exampleText(p.name) === text || !!p.barcode && p.barcode === text)) : undefined;
    const result = product ? exampleMarket({...product, example: true, priceBasis: "net"} as Product, clock()) : null;
    if (!result) return {ok: false, reply: {error: "Bu arama için örnek teklif yok. Örnek katalogdaki bir ürünün adını veya barkodunu arayın.", code: "no_example",
      ...(target ? {check: structuredClone(savedCheck(target.id))} : {})}};
    if (!target) return {ok: true, reply: structuredClone({result})};
    const prior = s.marketStarted.get(target.id) ?? -Infinity;
    // Üretimdeki kural: satır yenilemesi her sonucu, Kendi ürünüm araması yalnız doğrulanmış bağla yazar.
    const summary = marketCheckOf(target, result);
    if (startedAt > prior && (refresh || summary.note === null)) { s.marketChecks.set(target.id, summary); s.marketStarted.set(target.id, startedAt); }
    return {ok: true, reply: structuredClone({result, check: savedCheck(target.id)})};
  }
  /** Örnek mağaza stok eşitlemesi: bağlı ilanlar fiziki adede eşitlenir (üretimdeki SKU eşitleme akışının bellek içi karşılığı). */
  function syncStores() {
    const finishedAt = clock();
    s.sync = {running: false, finishedAt, stores: s.stores.map(c => {
      let linked = 0, sent = 0;
      for (const product of c.products) {
        const {quantity, physical} = available(product);
        if (!physical || quantity === null) continue;
        linked++;
        if (product.quantity !== quantity) { product.quantity = quantity; sent++; }
      }
      if (sent) Object.assign(c, {revision: newId(), syncedAt: finishedAt});
      const detail = sent ? sent + " ilan gönderildi." : linked ? linked + " ilanın stoğu fiziki adetle eşleşiyor." : "Fiziki sayımı girilmiş eşleşen SKU bekleniyor.";
      return {channel: c.channel, account: c.label, state: sent || linked ? "matched" as const : "waiting" as const, detail, updatedAt: finishedAt};
    })};
  }
  /** Excel'den stok yükleme (#100): üretimdeki `importStockRows` kuralı, bellekte. */
  function importStock(rows: ImportRow[]): ImportResult[] {
    return rows.map((r): ImportResult => {
      const base = {row: r.row, sku: r.sku};
      if (r.kind === "count") {
        const p = s.physical.find(x => x.id === r.id);
        if (!p || p.sku !== r.sku) return {...base, status: "error", message: importMessages.missing};
        if (ledger.movements.some(m => m.opKey === "excel:" + r.next) || p.revision === r.next) return {...base, status: "counted", repeated: true};
        const b = ledger.balances.get(p.id);
        if (!b || b.revision !== r.revision || b.units !== r.balance) return {...base, status: "conflict", message: importMessages.conflict};
        // #112: Excel satırı hedef fiziki adettir (sayım kuralı): azalış ortalamayla stok farkı, artış maliyet bekler.
        const plan = new StockPlan(balancesOf([p.id]), clock(), newId);
        plan.count(p.id, r.quantity, {type: "excel"}, "excel:" + r.next);
        commitPlan(plan);
        Object.assign(p, {received: p.received + r.quantity - r.balance, revision: r.next, countedAt: clock()});
        return {...base, status: "counted"};
      }
      const prior = s.physical.find(x => x.id === r.id || x.sku === r.sku);
      if (prior) return prior.id === r.id && prior.sku === r.sku && prior.name === r.name && prior.barcode === r.barcode
        ? {...base, status: "created", repeated: true} : {...base, status: "conflict", message: importMessages.skuTaken};
      // Üretimdeki tek INSERT kuralı: barkod önizlemeden sonra başka karta bağlandıysa kart açılmaz (#100 inceleme 4886598593).
      const holder = r.barcode ? s.physical.find(x => x.barcode === r.barcode) : undefined;
      if (holder) return {...base, status: "conflict", message: importMessages.barcodeTaken(holder.sku)};
      const plan = new StockPlan(new Map([[r.id, newBalance(r.id, clock(), newId())]]), clock(), newId);
      if (r.quantity > 0) plan.receipt(r.id, r.quantity, null, {type: "excel"}, "create:" + r.id, {kind: "opening", note: "Excel'den kart açılışı; maliyet bekliyor"});
      commitPlan(plan, true);
      s.physical.push({id: r.id, sku: r.sku, name: r.name, barcode: r.barcode, price: 0, unitCost: null, received: r.quantity, countedAt: clock(), revision: newId()});
      return {...base, status: "created"};
    });
  }
  // Fatura ve kargo (#104): geçici bellek kayıtları; sipariş sahipliği bu çalışma alanının mağaza ve satış kayıtlarından.
  const fulfillment = createMemoryFulfillment({now: clock, newId,
    locked: t => t.channel === "manual" && !!s.sales.find(sale => sale.id === t.order)?.cancellation,
    orders: t => t.channel === "manual"
    ? (t.account === "" ? s.sales.filter(sale => sale.id === t.order).map(sale => ({channel: "manual" as const, id: sale.id})) : [])
    : (s.stores.find(c => c.channel === t.channel && c.label === t.account)?.orders ?? [])
      .filter(o => orderRef({...o, channel: t.channel}) === t.order).map(o => ({channel: t.channel, id: o.id, shipments: o.shipments}))});
  // Ürün yapısı (#118): bellek içi; Nalburiye şablonu ve iki örnek model hazır, SKU yok. Yeni SKU stoksuz demo kartı açar.
  const structure = createMemoryStructure({now: clock, newId, seed: c => sampleStructure(c).s,
    cards: () => s.physical.map(p => ({id: p.id, sku: p.sku, name: p.name, barcode: p.barcode, variant: p.variant ?? "", revision: p.revision,
      ...(p.archivedAt ? {archived: true} : {})})),
    addCard: card => {
      if (s.physical.some(p => p.id === card.id || p.sku === card.sku)) throw new DemoError(409, "SKU kodu veya kart başka bir kayıtta kullanılıyor.");
      s.physical.push({id: card.id, sku: card.sku, name: card.name, barcode: card.barcode, variant: card.variant, price: 0, unitCost: null, received: 0,
        countedAt: clock(), revision: card.revision});
      // #123: üretimdeki ensureBalances gibi yeni karta boş stok bakiyesi; aynı oturumdaki Stok ekle bu revizyonla kaydeder.
      ledger.balances.set(card.id, newBalance(card.id, clock(), newId()));
    },
    renameCard: (id, name, variant) => { const p = s.physical.find(x => x.id === id); if (p) Object.assign(p, {name, variant, revision: newId()}); }});
  // Satın alma (#114): bellek içi; aynı StockPlan ve kontrol kurallarıyla. Yeni kartlar onayda açılır.
  const purchaseMemory = createMemoryPurchases({now: clock, newId,
    cards: () => s.physical.map(p => ({id: p.id, sku: p.sku, name: p.name, barcode: p.barcode, variant: p.variant ?? "", units: balance(p), archived: !!p.archivedAt,
      unit: structure.packOf(p.id)?.unit ?? null, content: structure.packOf(p.id)?.content ?? 0})),
    balances: () => new Map(ledger.balances),
    movements: () => ledger.movements,
    commit: (plan, cards, received) => {
      const fresh = new Set(cards.map(c => c.id));
      for (const c of cards) if (s.physical.some(p => p.id === c.id || p.sku === c.sku))
        throw new DemoError(409, "Yeni ürünün SKU'su veya kimliği başka bir kartta kullanılıyor. Fatura taslak kaldı; satırı düzeltin.");
      const writes = plan.writes(newId);
      for (const w of writes) if (!fresh.has(w.next.productId) && ledger.balances.get(w.next.productId)?.revision !== w.expected)
        throw new DemoError(409, "Stok bu arada değişti. Güncel önizlemeyi kontrol edip yeniden onaylayın.");
      for (const w of writes) ledger.balances.set(w.next.productId, w.next);
      ledger.movements.push(...plan.movements);
      for (const c of cards) s.physical.push({id: c.id, sku: c.sku, name: c.name, barcode: c.barcode, variant: c.variant, price: 0, unitCost: null,
        received: received.get(c.id) ?? 0, countedAt: clock(), revision: newId()});
      for (const [id, units] of received) if (!fresh.has(id)) { const p = s.physical.find(x => x.id === id); if (p) p.received += units; }
    }}, atlasPurchase(start, seedId, s.physical.find(p => p.sku === atlasSku)!));
  const purchases: PurchaseClient = {...purchaseMemory, save: async command => {
    const input = purchaseCommand.safeParse(json(command));
    if (!input.success) return reply({error: "Fatura bilgileri geçersiz. Tarih, tutar, adet ve kodları kontrol edin."}, 400);
    return purchaseMemory.save(input.data);
  }};
  // Shopify ilan başlığı (#120): örnek Shopify mağazası bellekte; aynı önizleme ve onay kuralı, ağ isteği yok.
  const listing = createMemoryListing({newId, seed: sampleShopProducts,
    stores: () => s.stores.filter(c => c.channel === "shopify").map(c => c.label),
    card: async id => { const r = await structure.read(); return r.body.structure ? cardContext(r.body.structure, id) : null; }});
  // Cari İşlemler (#137): Satın alma belleğindeki satıcı ve işlenmiş faturalarla; üretimdeki komut doğrulamasıyla.
  const payables: PayablesClient = {persistent: false, read: purchaseMemory.payables.read, history: purchaseMemory.payables.history, save: async command => {
    const input = payableCommand.safeParse(json(command));
    if (!input.success) return reply({error: "Cari bilgileri geçersiz. Tarih, tutar, yöntem ve e-postayı kontrol edin."}, 400);
    return purchaseMemory.payables.save(input.data);
  }};
  const client: PanelClient = {
    listingTitles: {live: false, read: listing.read, act: listing.act},
    fulfillment,
    purchases,
    payables,
    structure: {persistent: false, read: structure.read, save: structure.save, pick: structure.pick},
    channels: {
      list: async () => reply({signedIn: true, channels: channels()}),
      async act(command) {
        const input = channelCommand.safeParse(json(command));
        if (!input.success) return reply({error: "Bağlantı formu geçersiz."}, 400);
        try {
          const {action, channel} = input.data;
          if (action === "connect") {
            const account = (input.data.values as {account?: unknown} | undefined)?.account;
            if (typeof account !== "string" || account === failingSample) throw new DemoError(422, credentialErrors[channel]);
            if (store(channel, account)) throw new DemoError(409, "Bu mağaza zaten bağlı. Güncel kayıtları almak için verileri yenileyin.");
            const sample = s.samples.find(x => x.channel === channel && x.account === account);
            if (!sample) throw new DemoError(422, credentialErrors[channel]);
            const syncedAt = clock(), snapshot = sample.snapshot();
            s.stores.push({...snapshot, channel, label: account, syncedAt, revision: newId(), error: null});
            s.windows.push({channel, account, syncedAt, from: startOfDay(syncedAt) - 13 * day, partial: snapshot.partial});
          } else {
            const shop = input.data.revision ? s.stores.find(c => c.channel === channel && c.label === input.data.account && c.revision === input.data.revision) : undefined;
            if (!input.data.revision) return reply({error: "Paneli yenileyip tekrar deneyin."}, 409);
            if (!shop) throw changed();
            if (action === "disconnect") {
              // Bağlantı kaldırılınca mağazanın geçmişi de silinir (#52).
              s.stores.splice(s.stores.indexOf(shop), 1);
              s.history = s.history.filter(o => o.channel !== channel || o.account !== shop.label);
              s.windows = s.windows.filter(w => w.channel !== channel || w.account !== shop.label);
            } else {
              const syncedAt = clock();
              Object.assign(shop, {revision: newId(), syncedAt, error: null});
              s.windows.push({channel, account: shop.label, syncedAt, from: startOfDay(syncedAt) - 13 * day, partial: shop.partial});
            }
          }
          return reply({signedIn: true, channels: channels(), panel: panel()});
        } catch (e) { return failure(e, {status: 503, error: "Panel verilerine erişilemedi. Biraz sonra yeniden deneyin."}); }
      },
    },
    direct: {
      read: async () => reply({panel: panel()}),
      // #141: üretimdeki `?saleSync=` ile aynı özet (yalnız bu satışın bağlı ilanları ve mağaza sonucu).
      saleSync: async (saleId: string) => {
        const sale = s.sales.find(x => x.id === saleId);
        if (!sale) return reply({error: "Satış bulunamadı."}, 404);
        return reply({sync: saleSyncData(sale.lines.map(l => l.sku), channels(), panel().storeStock, s.sync)});
      },
      // #112: kartın stok hareketleri (yeniden eskiye, 25'erli) ve kronolojik düzeltme önizlemesi (yazmaz).
      movements: async (productId, before) => {
        const items = ledger.movements.filter(m => m.productId === productId && (before === null || m.seq < before)).sort((a, b) => b.seq - a.seq);
        const page = items.slice(0, 25);
        return reply({items: page, next: items.length > 25 ? page.at(-1)!.seq : null});
      },
      simulate: async (productId, opening) => {
        const b = ledger.balances.get(productId);
        if (!b) return reply<SimulationResult>({error: "Fiziki ürün bulunamadı."} as SimulationResult, 404);
        const {simulation, pending} = simulateMovements(ledger.movements.filter(m => m.productId === productId), parseMoney(opening));
        const text = (v: bigint | null) => v === null ? null : moneyText(v);
        return reply<SimulationResult>({revision: b.revision, units: b.units, resolvable: simulation.resolvable && simulation.pool.units === BigInt(b.units), pending: pending.length,
          pool: {units: Number(simulation.pool.units), value: text(simulation.pool.value), state: simulation.pool.state}, current: {value: b.value, state: b.costState},
          exits: simulation.exits.map(x => ({id: x.id, state: x.state, recorded: text(x.recorded), simulated: text(x.simulated), difference: text(x.difference)}))});
      },
      async save(command) {
        const input = directCommand.safeParse(json(command));
        if (!input.success) return reply({error: "Ürün kodu, satış tutarı, tarih veya adet geçersiz."}, 400);
        try {
          const c = input.data;
          let saleId: string | undefined, revision: string | undefined, imported: ImportResult[] | undefined, syncFrom: number | undefined;
          const own = (id: string, revision: string, message: string) => {
            const p = s.physical.find(x => x.id === id && x.revision === revision);
            if (!p) throw new DemoError(409, message);
            return p;
          };
          // #136: satıştan sonra bağlı örnek ilanlar fiziki bakiyeye eşitlenir (üretimde SKU eşitlemesi arka planda tetiklenir).
          if (c.action === "sell") { syncFrom = clock(); saleId = sell(c); syncStores(); }
          else if (c.action === "cancel-sale") {
            // Üretimdeki `cancelDirectSale` kuralı: satış başına tek iptal; stoğa dönüşte bütün kalemlerin fiziki bağı doğrulanır.
            const sale = s.sales.find(x => x.id === c.id);
            if (!sale) throw new DemoError(404, "Satış bulunamadı.");
            const checked = checkCancelReason(c.reason);
            if (checked.error !== undefined) throw new DemoError(400, checked.error);
            if (sale.cancellation) {
              if (sale.cancellation.reason !== checked.value || sale.cancellation.restock !== c.restock)
                throw new DemoError(409, "Bu satış daha önce " + (sale.cancellation.restock ? "stoğa geri eklenerek" : "stoğa geri eklenmeden") +
                  " iptal edildi. Kayıtlı iptal değiştirilmedi; güncel durumu kontrol edin.");
              return reply({panel: panel(), saleId: c.id, repeated: true});
            }
            const linked = (l: DirectSaleLine) => l.physicalProductId ?? (sale.sourceChannel === "manual" ? l.productId : undefined);
            if (c.restock && sale.lines.some(l => !s.physical.some(p => p.id === linked(l))))
              throw new DemoError(422, "Satıştaki bazı ürünlerin fiziki stok bağı doğrulanamadı; stoğa hiçbir kalem eklenmedi. " +
                "Satışı “Stoğa geri ekleme” seçeneğiyle iptal edebilir veya fiziki envanteri kontrol edebilirsiniz.");
            // #112: stoğa dönüşte orijinal tahsis maliyetiyle dönüş; dönüşsüz iptalde stok kaybı (üretimdeki cancelDirectSale).
            const exits = ledger.movements.filter(m => m.kind === "sale" && m.sourceType === "direct-sale" && m.sourceRef === sale.id);
            const legacy = exits.length ? [] : sale.lines.map(l => ({product: linked(l), units: l.units,
              cost: l.unitCost == null ? null : BigInt(l.unitCost) * BigInt(l.units)}));
            const plan = new StockPlan(balancesOf([...new Set([...exits.map(m => m.productId), ...legacy.flatMap(l => l.product ? [l.product] : [])])]), clock(), newId);
            const src = {type: "cancel" as const, channel: sale.sourceChannel, account: sale.sourceAccount, ref: sale.id};
            for (const m of exits) {
              const fixed = ledger.movements.filter(x => x.kind === "cost-fix" && x.reverses === m.id).at(-1);
              const cost = parseMoney(fixed?.cost ?? (m.costState === "final" ? m.cost : null));
              if (c.restock) plan.restore(m.productId, -m.units, cost, src, "cancel:" + sale.id + ":" + m.productId, m.id);
              else plan.loss(m.productId, -m.units, cost, src, "cancel:" + sale.id + ":" + m.productId, m.id);
            }
            legacy.forEach((l, i) => {
              if (!l.product || !ledger.balances.has(l.product)) return;
              if (c.restock) plan.restore(l.product, l.units, l.cost, src, "cancel:" + sale.id + ":" + i, null, "Geçiş öncesi satış");
              else plan.loss(l.product, l.units, l.cost, src, "cancel:" + sale.id + ":" + i, null, JSON.stringify({lostUnits: l.units, legacy: true}));
            });
            commitPlan(plan);
            sale.cancellation = {reason: checked.value, at: clock(), restock: c.restock};
            // Stok eşitlemesi yalnız stoğa dönüşte (üretimde mevcut SKU eşitleme akışı).
            if (c.restock) syncStores();
            return reply({panel: panel(), saleId: c.id, repeated: false});
          }
          else if (c.action === "add-stock") {
            // #112: toplam adet + toplam KDV hariç tutar; önizlenen stok revizyonu değiştiyse güncel önizlemeyle 409.
            const opKey = "receipt:" + c.requestId, hash = JSON.stringify([c.id, c.units, c.totalCost]);
            const prior = ledger.movements.find(m => m.opKey === opKey);
            if (prior) { if (prior.requestHash !== hash) throw new DemoError(409, "Bu işlem numarasıyla farklı bir stok girişi kaydedilmiş."); }
            else {
              const p = s.physical.find(x => x.id === c.id), b = ledger.balances.get(c.id);
              if (!p || !b) throw new DemoError(404, "Fiziki ürün bulunamadı.");
              if (p.archivedAt) throw new DemoError(422, archivedCard(p.name));
              if (b.revision !== c.revision) throw stockConflict(b);
              if (b.units + c.units > maxDirectStock) throw new DemoError(422, "Fiziki stok üst sınırı aşılıyor.");
              const plan = new StockPlan(balancesOf([c.id]), clock(), newId, hash);
              plan.receipt(c.id, c.units, parseMoney(c.totalCost), {type: "form"}, opKey);
              commitPlan(plan);
              p.received += c.units;
            }
          } else if (c.action === "count-stock") {
            const p = s.physical.find(x => x.id === c.id), b = ledger.balances.get(c.id);
            if (!p || !b || b.revision !== c.revision || b.units !== c.balance) throw new DemoError(409, "Sayım sırasında stok değişti. Güncel adedi kontrol edip sayım penceresini yeniden açın.");
            const plan = new StockPlan(balancesOf([c.id]), clock(), newId);
            plan.count(c.id, c.quantity, {type: "form"}, "count:" + c.revision);
            commitPlan(plan);
            Object.assign(p, {received: p.received + c.quantity - c.balance, revision: newId(), countedAt: clock()});
          } else if (c.action === "revalue-stock") {
            const b = ledger.balances.get(c.id);
            if (!b) throw new DemoError(404, "Fiziki ürün bulunamadı.");
            if (b.revision !== c.revision) throw stockConflict(b);
            if (b.units <= 0) throw new DemoError(422, "Değer mutabakatı için önce sayımla pozitif fiziki adedi doğrulayın.");
            if (b.costState === "review") throw new DemoError(422, "Geç gelen satış doğrulama bekliyor; kronolojik düzeltmeyi kullanın.");
            const plan = new StockPlan(balancesOf([c.id]), clock(), newId);
            plan.revalue(c.id, parseMoney(c.value)!, {type: "reconcile"}, "revalue:" + c.revision, c.note);
            commitPlan(plan);
          } else if (c.action === "resolve-stock") {
            const b = ledger.balances.get(c.id);
            if (!b) throw new DemoError(404, "Fiziki ürün bulunamadı.");
            if (b.revision !== c.revision) throw stockConflict(b);
            const {simulation, pending} = simulateMovements(ledger.movements.filter(m => m.productId === c.id), parseMoney(c.openingValue));
            if (!simulation.resolvable || simulation.pool.units !== BigInt(b.units))
              throw new DemoError(422, "Hareketler bilinen tutarla yeniden hesaplanamıyor (maliyetsiz açılış, stok açığı veya kaynağı belirsiz artı sayım). Açılış değerini girin veya önce değer mutabakatı yapın.");
            if (!pending.length && b.costState === "known") throw new DemoError(422, "Doğrulama bekleyen tahsis yok.");
            const plan = new StockPlan(balancesOf([c.id]), clock(), newId);
            for (const x of simulation.exits) if (x.state !== "final" && x.simulated !== null)
              plan.costFix(c.id, x.id, x.simulated, {type: "review"}, "fix:" + c.revision + ":" + x.id, c.note);
            const differences = simulation.exits.filter(x => x.difference !== null && x.difference !== BigInt(0)).map(x => ({movement: x.id, difference: moneyText(x.difference!)}));
            plan.revalue(c.id, simulation.pool.value!, {type: "review"}, "resolve:" + c.revision, JSON.stringify({note: c.note, openingValue: c.openingValue, differences}));
            commitPlan(plan);
          } else if (c.action === "return-stock") {
            const summary = stockSummary(ledger.movements, new Map(s.physical.map(p => [p.id, p.sku])));
            const a = summary.allocations.find(x => x.key === c.allocation);
            if (!a) throw new DemoError(404, "Stok tahsisi bulunamadı.");
            if (a.source === "direct") throw new DemoError(422, "Doğrudan satışın stok dönüşü iptal işlemiyle yapılır.");
            const open = a.units - a.returnedUnits - a.lostUnits;
            if (c.units > open) throw new DemoError(422, "Dönüş adedi tahsisin açık adedini (" + open + ") aşıyor.");
            const plan = new StockPlan(balancesOf([a.productId]), clock(), newId, JSON.stringify([c.allocation, c.units, c.sellable]));
            const src = {type: "stock-return" as const, channel: a.channel, account: a.account, ref: a.ref};
            if (c.sellable) plan.restore(a.productId, c.units, allocationShare(a, c.units), src, "return:" + c.requestId, a.movements[0], c.note);
            else plan.loss(a.productId, c.units, allocationShare(a, c.units), src, "return:" + c.requestId, a.movements[0], JSON.stringify({lostUnits: c.units, note: c.note}));
            commitPlan(plan);
          } else if (c.action === "set-replacement") {
            Object.assign(own(c.id, c.revision, "Ürün kaydı değişti veya bulunamadı. Güncel tedarik fiyatını kontrol edip yeniden kaydedin."),
              {replacementCost: c.replacementCost, replacementAt: c.replacementCost === null ? null : clock(), revision: revision = newId()});
          } else if (c.action === "set-lead-time") {
            Object.assign(own(c.id, c.revision, "Ürün kaydı değişti veya bulunamadı. Güncel tedarik süresini kontrol edip yeniden kaydedin."), {leadDays: c.leadDays, revision: revision = newId()});
          } else if (c.action === "set-price") {
            Object.assign(own(c.id, c.revision, "Ürün kaydı başka bir oturumda değişti veya bulunamadı. Güncel satış fiyatını kontrol edip yeniden kaydedin."), {price: c.price, revision: revision = newId()});
          } else if (c.action === "match-market") {
            // Üretimdeki `matchMarketPrice` kuralı: tutar kayıtlı son kontrolün doğrulanmış toplamı olmalı.
            const p = s.physical.find(x => x.id === c.id);
            if (!p) throw new DemoError(404, "Fiziki ürün bulunamadı.");
            const check = savedCheck(c.id);
            if (check?.status !== "found" || check.total !== c.total || check.checkRevision !== c.check)
              throw new DemoError(409, "Piyasa teklifi değişti veya artık doğrulanmış teklif yok. Güncel tutarı kontrol edip yeniden onaylayın.");
            if (p.revision !== c.revision) throw new DemoError(409, "Ürün kaydı başka bir oturumda değişti. Güncel satış fiyatını kontrol edip yeniden onaylayın.");
            if (p.price === c.total) throw new DemoError(409, "Satış fiyatı zaten piyasa fiyatına eşit.");
            Object.assign(p, {price: c.total, revision: revision = newId()});
          } else if (c.action === "set-tolerance" || c.action === "reset-tolerance") {
            // Üretimdeki `setPriceTolerance` / `resetPriceTolerance` kuralı: tolerans revizyonu; fiyat ve stok değişmez.
            const p = s.physical.find(x => x.id === c.id);
            if (!p) throw new DemoError(404, "Fiziki ürün bulunamadı.");
            const conflict = "Tolerans başka bir oturumda değişti. Güncel aralığı kontrol edip yeniden kaydedin.";
            if ((p.tolerance?.revision ?? null) !== c.revision) throw new DemoError(409, conflict);
            if (c.action === "reset-tolerance") { revision = c.revision; p.tolerance = null; }
            else p.tolerance = {lowerBp: c.lowerBp, upperBp: c.upperBp, revision: revision = newId()};
          } else if (c.action === "delete-product") {
            // #145: üretimdeki `deleteProduct` koşulları, bellekte. Mağaza ilanı ve stok bakiyesi değişmez.
            const p = own(c.id, c.revision, cardChanged);
            const usesSku = (o: {lines?: {sku?: string}[]}) => (o.lines ?? []).some(l => l.sku === p.sku);
            const blockers = deleteBlockers({units: balance(p), movements: ledger.movements.filter(m => m.productId === p.id).length,
              directSales: s.sales.filter(x => x.lines.some(l => (l.physicalProductId ?? (x.sourceChannel === "manual" ? l.productId : undefined)) === p.id)).length,
              shopSales: 0, ...purchaseMemory.cardUse(p.id), listings: s.stores.flatMap(x => x.products).filter(x => x.sku === p.sku).length,
              listingOps: 0, orders: s.stores.flatMap(x => x.orders).filter(usesSku).length + s.history.filter(usesSku).length});
            if (blockers.length) throw Object.assign(new DemoError(409, cardNotDeletable + " " + blockers.join(" ")), {blockers});
            s.physical.splice(s.physical.indexOf(p), 1);
            ledger.balances.delete(p.id);
            s.marketChecks.delete(p.id); s.marketStarted.delete(p.id);
            structure.forget(p.id);
          } else if (c.action === "archive-product") {
            Object.assign(own(c.id, c.revision, cardChanged), {archivedAt: c.archived ? clock() : null, revision: revision = newId()});
          } else if (c.action === "import-stock") {
            imported = importStock(c.rows);
            // Üretimde en az bir satır yazılınca SKU eşitlemesi tetiklenir; demoda örnek ilanlar hemen eşitlenir.
            if (imported.some(r => (r.status === "counted" || r.status === "created") && !r.repeated)) syncStores();
          } else {
            // #112: ilk stoklu kartta toplam alış maliyeti zorunlu (üretimdeki checkNewCard).
            if (c.quantity > 0 && c.totalCost === null) throw new DemoError(422, "Gelen toplam adet için toplam alış maliyetini (KDV hariç, TL) girin. Ücretsiz girişte 0,00 yazın.");
            const prior = s.physical.find(p => p.id === c.id || p.sku === c.sku);
            if (prior) {
              if (!(prior.id === c.id && prior.sku === c.sku && prior.name === c.name && prior.barcode === c.barcode && prior.price === c.price))
                throw new DemoError(409, prior.archivedAt ? "Bu ürün kodu arşivdeki " + prior.name + " kartında. Yeni kart açmak yerine kartı arşivden çıkarın."
                  : "Fiziki envanterde bu ürün kodu zaten kullanılıyor.");
            } else {
              const plan = new StockPlan(new Map([[c.id, newBalance(c.id, clock(), newId())]]), clock(), newId);
              if (c.quantity > 0) plan.receipt(c.id, c.quantity, parseMoney(c.totalCost), {type: "form"}, "create:" + c.id, {kind: "opening", note: "Kart açılışı"});
              commitPlan(plan, true);
              s.physical.push({id: c.id, sku: c.sku, name: c.name, barcode: c.barcode, price: c.price, unitCost: null,
                received: c.quantity, countedAt: clock(), revision: newId()});
            }
          }
          return reply({panel: panel(), saleId, revision, imported, syncFrom});
        } catch (e) { return failure(e, {status: 503, error: "Kayıt doğrulanamadı. Aynı formu tekrar gönderin."}); }
      },
    },
    stockSync: {
      read: async () => reply(s.sync),
      async run() { syncStores(); return reply(s.sync); },
    },
    async history(range) {
      const start = /^\d{4}-\d{2}-\d{2}$/.test(range.start) ? dateFloor(range.start) : NaN;
      const end = /^\d{4}-\d{2}-\d{2}$/.test(range.end) ? dateFloor(range.end) + day : NaN;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 400 * day)
        return reply({error: "Tarih aralığı geçersiz (en çok 400 gün)."}, 400);
      const stores = channels(), byKey = new Map<string, Shipment>();
      const connected = new Set(stores.map(st => storeKey(st.channel, st.label)));
      for (const o of s.history) if (o.at >= start && o.at < end && connected.has(storeKey(o.channel, o.account)))
        byKey.set(recordKey(o), structuredClone(o));
      for (const st of stores) for (const o of st.orders) if (o.at >= start && o.at < end) byKey.set(recordKey(o), {...o, account: st.label});
      const orders = [...byKey.values()].sort((a, b) => b.at - a.at);
      const scoped = stores.map(st => ({...st, orders: orders.filter(o => o.channel === st.channel && o.account === st.label)}));
      const commissions = commissionOutcomes(commissionCandidates(commissionShipments(scoped), s.rules, s.mappings, s.facts), s.facts, s.rules, false);
      return reply({orders, windows: s.windows.filter(w => connected.has(storeKey(w.channel, w.account))), partial: false,
        entries: [...s.entries, ...s.historyEntries], commissions, revisions: storeRevisions(stores)});
    },
    async management({view, body}) {
      if (body === undefined) {
        if (view === "cockpit") return reply({entries: s.entries, commissions: report(false), revisions: storeRevisions(channels())});
        return reply({entries: s.entries});
      }
      const input = managementCommand.safeParse(json(body));
      if (!input.success) return reply({error: "Tutar veya rapor alanları geçersiz."}, 400);
      const c = input.data;
      if (c.action === "order-profits") {
        const stores = channels(), shipments = stores.flatMap(st => st.orders.map(o => ({...o, account: st.label})));
        const revisions = storeRevisions(stores);
        if (!shipments.length) return reply({profits: {}, revisions, charges: {}});
        const commissions = report(true), products = stores.flatMap(st => st.products);
        return reply({profits: calculateOrderProfits(shipments, products, s.entries, commissions), revisions,
          charges: calculateOrderCharges(shipments, products, s.entries, commissions)});
      }
      const shop = store(c.channel, c.account);
      if (!shop) return reply({error: "Bağlı mağaza bulunamadı."}, 404);
      if (c.action === "invoice" || c.invoice) return reply({error: "Örnek çalışma alanında kargo faturası sorgulanmaz. Doğrulanmış tutarı elle girin."}, 422);
      const {orders, products} = shop, order = orders.find(o => o.id === c.key && o.currency === c.currency);
      if (c.kind === "cost") {
        if (c.effective !== startOfDay(c.effective) || !products.some(p => p.sku === c.key && p.currency === c.currency) &&
          !orders.some(o => o.currency === c.currency && o.lines?.some(l => l.sku === c.key)))
          return reply({error: "Ürün kodu, para birimi veya maliyet tarihi doğrulanamadı."}, 422);
      } else if (c.effective !== 0 || (c.kind === "freight" ? !order : !orders.some(o => o.currency === c.currency &&
        o.lines?.some(l => lineKey(o.id, l.id) === c.key && (c.kind !== "sales-line" || l.sales === null && l.units !== null))))) {
        return reply({error: "Gönderi veya ürün satırı bulunamadı."}, 422);
      }
      const same = (x: ReportEntry) => x.channel === c.channel && x.account === c.account && x.currency === c.currency && x.kind === c.kind && x.key === c.key && x.effective === c.effective;
      const prior = s.entries.find(same);
      if (c.revision ? prior?.revision !== c.revision : prior) return reply({error: "Bu kayıt zaten mevcut veya başka oturumda değişti. Listeyi yenileyin."}, 409);
      const entry: ReportEntry = {channel: c.channel, account: c.account, currency: c.currency, kind: c.kind, key: c.key, effective: c.effective,
        amount: c.amount, source: "Elle doğrulandı", revision: newId()};
      s.entries = [...s.entries.filter(x => !same(x)), entry];
      return reply({entry});
    },
    async commissions(body) {
      if (body === undefined) return reply({rules: [...s.rules].sort((a, b) => b.from - a.from), mappings: s.mappings});
      const input = commissionCommand.safeParse(json(body));
      if (!input.success) return reply({error: "Komisyon formundaki alanları kontrol edin."}, 400);
      const c = input.data;
      if (c.action === "close") {
        const r = s.rules.find(x => x.id === c.id && x.revision === c.revision && x.from < c.until && (x.until === null || c.until < x.until));
        if (!r) return reply({error: "Bitiş tarihini ve kaydın hâlâ güncel olduğunu kontrol edin."}, 409);
        Object.assign(r, {until: c.until, revision: newId()});
        return reply({saved: true});
      }
      const stores = channels();
      if (c.action === "report") return reply({results: report(true), revisions: storeRevisions(stores)});
      if (c.action === "verify") {
        for (const st of stores) for (const o of st.orders) {
          const shipment = {...o, account: st.label}, l = o.lines?.find(x => commissionKey(shipment, x) === c.key);
          if (!l) continue;
          if (o.status === "pending" || l.currency && l.currency !== o.currency) return reply({error: "Sipariş satırı doğrulanamadı."}, 422);
          if (commissionSnapshot(shipment, l) !== c.snapshot) return reply({error: "Sipariş satırı değişti. Raporu yenileyin."}, 409);
          const fact = s.facts.get(c.key);
          if ((fact?.revision ?? null) !== c.revision) return reply({error: "Kesinti kaydı başka bir oturumda değişti. Raporu yenileyin."}, 409);
          s.facts.set(c.key, {...fact, key: c.key, at: shipment.at, amount: c.amount, reference: c.reference, snapshot: c.snapshot, revision: newId()});
          return reply({saved: true});
        }
        return reply({error: "Sipariş satırı bulunamadı."}, 404);
      }
      const shop = stores.find(st => st.channel === c.channel && st.label === c.account);
      if (!shop) return reply({error: "Bağlı mağaza bulunamadı."}, 404);
      if (c.action === "map") {
        if (!shop.products.some(p => p.id === c.productId)) return reply({error: "Ürün mağaza kataloğunda bulunamadı."}, 404);
        const mapping = withoutAction(c);
        s.mappings = [...s.mappings.filter(m => !(m.channel === c.channel && m.account === c.account && m.productId === c.productId)), mapping];
        return reply({saved: true});
      }
      if (c.until !== null && c.until <= c.from || c.maximum !== null && c.maximum <= c.minimum)
        return reply({error: "Bitiş, başlangıçtan ve üst fiyat, alt fiyattan büyük olmalı."}, 422);
      const overlap = s.rules.some(x => x.channel === c.channel && x.account === c.account && x.categoryId === c.categoryId && x.currency === c.currency &&
        (x.until === null || c.from < x.until) && (c.until === null || x.from < c.until) &&
        (x.basis !== c.basis || (x.maximum === null || c.minimum < x.maximum) && (c.maximum === null || x.minimum < c.maximum)));
      if (overlap) return reply({error: "Aynı mağaza, kategori ve para biriminde çakışan bir dönem veya fiyat aralığı var."}, 409);
      const rule = withoutAction(c);
      s.rules.push({...rule, id: newId(), revision: newId()});
      return reply({saved: true}, 201);
    },
    async profits(body) {
      if (body === undefined) return reply({records: [...s.profits].sort((a, b) => a.sku.localeCompare(b.sku) || a.channel.localeCompare(b.channel))});
      const input = profitCommand.safeParse(json(body));
      if (!input.success) return reply({error: "Ürün, tutar, oran veya adet geçersiz. Girdiğiniz değerleri kontrol edin."}, 400);
      const m = input.data, prior = s.profits.find(r => r.id === m.id);
      const stale = () => reply({error: "Bu analiz başka bir oturumda değişti. Güncel kaydı yeniden açın."}, 409);
      if (m.action === "remove") {
        if (prior && prior.revision !== m.revision) return stale();
        s.profits = s.profits.filter(r => r.id !== m.id);
        return reply({removed: m.id});
      }
      const entry = {...m.entry, account: m.entry.account || undefined};
      if (entry.account && (entry.channel === "manual" || !store(entry.channel, entry.account)) &&
        (!m.revision || prior?.account !== entry.account || prior?.channel !== entry.channel)) return reply({error: "Analiz için seçilen mağaza bulunamadı."}, 422);
      if (m.revision ? prior?.revision !== m.revision : prior) return stale();
      if (s.profits.some(r => r.id !== m.id && r.sku === entry.sku && r.channel === entry.channel && (r.account ?? "") === (entry.account ?? "") && r.currency === entry.currency))
        return reply({error: "Bu ürün kodu, mağaza ve para birimi için bir analiz zaten var. Rapordaki mevcut kaydı düzenleyin."}, 409);
      const record: ProfitRecord = {...entry, id: m.id, revision: newId()};
      s.profits = [...s.profits.filter(r => r.id !== m.id), record];
      return reply({record});
    },
    async expenses(body) {
      const list = () => reply({expenses: [...s.expenses].sort((a, b) => b.month.localeCompare(a.month) || a.category.localeCompare(b.category) || a.id.localeCompare(b.id))});
      if (body === undefined) return list();
      const input = expenseCommand.safeParse(json(body));
      if (!input.success) return reply({error: "Ay, kategori, tutar veya mağaza geçersiz. Girdiğiniz değerleri kontrol edin."}, 400);
      const m = input.data, prior = s.expenses.find(e => e.id === m.id);
      const stale = () => reply({error: "Bu gider başka bir oturumda değişti veya silindi. Listeyi yenileyip tekrar deneyin."}, 409);
      if (m.action === "remove") {
        if (!prior) return reply({error: "Gider bulunamadı."}, 404);
        if (prior.revision !== m.revision) return stale();
        s.expenses = s.expenses.filter(e => e.id !== m.id);
        return list();
      }
      if (m.revision && !prior) return reply({error: "Gider bulunamadı."}, 404);
      if (m.revision ? prior!.revision !== m.revision : prior) return stale();
      const e = m.entry;
      if (e.channel && e.account && !(prior?.channel === e.channel && prior.account === e.account) && !store(e.channel, e.account))
        return reply({error: "Reklam için seçilen mağaza bulunamadı."}, 422);
      s.expenses = [...s.expenses.filter(x => x.id !== m.id), {...e, id: m.id, revision: newId()}];
      return list();
    },
    async payoutTerms(body) {
      const list = () => reply({terms: [...s.payoutTerms].sort((a, b) => a.channel.localeCompare(b.channel) || a.account.localeCompare(b.account))});
      if (body === undefined) return list();
      const input = payoutCommand.safeParse(json(body));
      if (!input.success) return reply({error: "Mağaza veya vade geçersiz. Vade 0 ile 120 gün arasında tam sayı olmalı."}, 400);
      const m = input.data, prior = s.payoutTerms.find(t => t.channel === m.channel && t.account === m.account);
      const stale = () => reply({error: "Bu mağazanın vadesi başka bir oturumda değişti veya kaldırıldı. Listeyi yenileyip tekrar deneyin."}, 409);
      const others = () => s.payoutTerms.filter(t => t !== prior);
      if (m.action === "remove") {
        if (!prior) return reply({error: "Mağaza vadesi bulunamadı."}, 404);
        if (prior.revision !== m.revision) return stale();
        s.payoutTerms = others();
        return list();
      }
      if (m.revision && !prior) return reply({error: "Mağaza vadesi bulunamadı."}, 404);
      if (!m.revision && prior) return prior.days === m.days ? list() : stale();
      if (m.revision && prior!.revision !== m.revision) return stale();
      if (!prior && !store(m.channel, m.account)) return reply({error: "Vade girilen mağaza bulunamadı."}, 422);
      s.payoutTerms = [...others(), {channel: m.channel, account: m.account, days: m.days, revision: newId(), updatedAt: clock()}];
      return list();
    },
    market: {
      search: async (query, _signal, productId) => marketSearch(query, productId),
      // Satış fiyatları (#98): kartın kendi sorgusu (barkod, yoksa ad) örnek tekliflerle; özet yalnız bu bellekte tutulur.
      async refresh(productId) {
        const card = s.physical.find(p => p.id === productId);
        if (!card) return {ok: false, reply: {error: "Fiziki ürün bulunamadı.", code: "not_found"}};
        const query = cardMarketQuery(card);
        if (!query) return {ok: false, reply: {error: "Bu ürünün barkodu veya adı piyasa araması için uygun değil.", code: "invalid_query"}};
        return marketSearch(query.query, productId, true);
      },
      checks: async () => structuredClone([...s.marketChecks.keys()].filter(id => s.physical.some(p => p.id === id)).map(id => savedCheck(id)!)),
      records: async () => structuredClone(s.profits),
    },
    // Hakediş örnek dosyası (#50): örnek Trendyol siparişlerinden tek paketli üçüne bağlanır (temsili; kişisel veri yok).
    settlementSample(shop) {
      const orders = shop.orders.filter(o => o.channel === "trendyol" && o.currency === "TRY");
      return orders.filter(o => orders.filter(x => x.number === o.number).length === 1).slice(0, 3).map(o => ({order: o.number, package: o.id}));
    },
    async scenario() {
      const records = s.profits.map((r): ProfitRecord & ProfitCommissionBasis =>
        s.verified.get(r.id) === r.revision ? {...r, commissionBasis: "net", expenseBasis: "net"} : r);
      const data: ScenarioData = {records: structuredClone(records), rules: structuredClone(s.rules), mappings: structuredClone(s.mappings)};
      return data;
    },
  };
  const samples = Object.fromEntries((Object.keys(names) as Channel[]).map(channel => [channel, [
    ...s.samples.filter(x => x.channel === channel).map(x => ({account: x.account, label: x.account})),
    {account: failingSample, label: failingSample + " (hata örneği)"},
  ]])) as Record<Channel, {account: string; label: string}[]>;
  return {client, samples, initialTime: start, initial: {channels: channels(), panel: panel()},
    /** Test ve hata ayıklama için anlık görüntü (kopya). */
    peek: () => structuredClone({channels: channels(), panel: panel(), rules: s.rules, entries: s.entries}),
    stores: () => s.stores.map(c => storeKey(c.channel, c.label))};
}
