"use client";
// Panel ekranlarının veri istemcisi (#48). Ekran bileşenleri ağ adresi bilmez; istekleri bu arayüzle yapar.
// - Üretim: `app/panel-api.ts` (oturuma bağlı `/api/*` uçları). Yalnızca `app/panel.tsx` içe aktarır.
// - Statik demo: `demo/demo-backend.ts` (tarayıcı belleğindeki örnek çalışma alanı; ağ isteği yok).
// Yanıtlar üretimdeki JSON gövdeleriyle aynı biçimdedir; `ok`/`status` HTTP durumunu taşır.
import type { Member, MemberCommand, MemberEvent } from "@/lib/commerce/access";
import { createContext, useContext } from "react";
import type { CategoryMapping, CommissionResult, CommissionRule } from "@/lib/commerce/commission";
import type { DirectCommand, DirectPanel, SaleSyncData } from "@/lib/commerce/direct-sale";
import type { StockMovement } from "@/lib/commerce/stock-plan";
import type { SimulationReply, StockPreviewData } from "./stock-ledger-ui";
import type { BusinessExpense } from "@/lib/commerce/expenses";
import type { PayoutTerm } from "@/lib/commerce/payout";
import type { ReportEntry, Shipment } from "@/lib/commerce/management";
import type { CoverageWindow } from "@/lib/commerce/insights";
import type { Channel, Connected, Credentials, Order } from "@/lib/commerce/model";
import type { OrderDetailData } from "@/lib/commerce/order-detail";
import type { DispatchJob, FulfillmentCommand, FulfillmentData, FulfillmentTarget } from "@/lib/commerce/fulfillment";
import type { OrderProfitReport } from "@/lib/commerce/order-profit";
import type { StructureReply } from "@/lib/commerce/product-structure-memory";
import type { PickQuery, PickReply } from "@/lib/commerce/product-picker";
import type { ListingCommand, ListingReply } from "@/lib/commerce/listing-title";
import type { HistoryRow, Purchase, PurchaseCheck, PurchaseSummary, ReadReply, SearchItem, Supplier } from "@/lib/commerce/purchase";
import type { SupplierAccount } from "@/lib/commerce/payables";
import type { SupplierHistory } from "@/lib/commerce/supplier-history";
import type { PayableCommand } from "@/lib/commerce/panel-commands";
import type { ProfitRecord } from "@/lib/commerce/profit";
import type { SampleRef } from "@/lib/commerce/settlement";
import type { StockSyncStatus } from "@/lib/commerce/stock-sync-model";
import type { ImportResult } from "@/lib/commerce/stock-import";
import type { MarketClient } from "./market-client";
import type { ScenarioData } from "./stock-scenario";

export type Reply<T> = {ok: boolean; status: number; body: T};
export type ChannelReply = {channels?: Connected[]; panel?: DirectPanel; signedIn?: boolean; error?: string};
export type ChannelCommand = {action: "connect"; channel: Channel; values: Credentials} |
  {action: "sync" | "disconnect"; channel: Channel; account: string; revision: string};
/** `revision`: tedarik yazmasının (set-replacement, set-lead-time) kendi ürettiği ürün revizyonu (#86 inceleme). */
/** `imported` (#100): Excel stok yüklemesinin satır sonuçları. */
/** `repeated`: satış iptali (#106) aynı içerikle daha önce kaydedilmişti; durum değişmedi. */
/** `current` (#112): stok önizlemesi değiştiyse güncel bakiye (409). */
export type DirectReply = {panel?: DirectPanel; saleId?: string; revision?: string; syncFrom?: number; imported?: ImportResult[]; repeated?: boolean; error?: string;
  current?: StockPreviewData;
  /** Silinemeyen kartın nedenleri (#145). */
  blockers?: string[]};
export type MovementsReply = {items?: StockMovement[]; next?: number | null; error?: string};
export type SimulationResult = SimulationReply & {error?: string};
export type ManagementReply = {entries?: ReportEntry[]; entry?: ReportEntry; amount?: number; commissions?: CommissionResult[];
  revisions?: Record<string, string>; error?: string} & Partial<OrderProfitReport>;
/** Dönemler (#52): kalıcı geçmiş + son aktarım, salt okunur. */
export type HistoryReply = {orders?: Shipment[]; windows?: CoverageWindow[]; partial?: boolean; entries?: ReportEntry[];
  commissions?: CommissionResult[]; revisions?: Record<string, string>; error?: string};
export type CommissionReply = {rules?: CommissionRule[]; mappings?: CategoryMapping[]; results?: CommissionResult[];
  revisions?: Record<string, string>; saved?: boolean; error?: string};
export type ProfitReply = {records?: ProfitRecord[]; record?: ProfitRecord; removed?: string; error?: string};
export type StockSyncReply = StockSyncStatus & {error?: string};
/** İşletme giderleri (#54): her yanıt güncel listeyi taşır. */
export type ExpenseReply = {expenses?: BusinessExpense[]; error?: string};
export type PayoutReply = {terms?: PayoutTerm[]; error?: string};
/** Fatura ve kargo (#104): her yanıt kullanıcının güncel kayıtlarını taşır; gönderim talebinde iş ve tekrar bilgisi. */
export type FulfillmentReply = Partial<FulfillmentData> & {job?: DispatchJob; repeated?: boolean; package?: string; error?: string};
/**
 * Fatura ve kargo istemcisi (#104). Üretim: oturuma bağlı `/api/fulfillment` (D1 + özel R2). Statik demo: bellek içi geçici
 * kayıtlar; ağ isteği ve dosya yüklemesi yoktur. `fileUrl`: PDF'i açacak adres (üretimde her açılışta sahiplik denetlenen uç,
 * demoda bellekteki dosya). `persistent`: kayıtların sunucuda kalıcı olup olmadığı (ekran metni için).
 */
export type FulfillmentClient = {
  persistent: boolean;
  read: (signal?: AbortSignal) => Promise<Reply<FulfillmentReply>>;
  save: (command: FulfillmentCommand) => Promise<Reply<FulfillmentReply>>;
  upload: (target: FulfillmentTarget, revision: string | null, file: File) => Promise<Reply<FulfillmentReply>>;
  fileUrl: (target: FulfillmentTarget) => string | null;
};

/** Satın alma (#114): her yanıt ilgili güncel kaydı taşır. `check`: 409/422'de güncel kontrol. */
/** `terms` (#137): işlenmiş faturanın vade/toplam düzeltme kayıtları (en yeni önce). */
export type TermChangeView = {at: number; actor: string; reason: string; before: Record<string, unknown>; after: Record<string, unknown>};
export type PurchaseReply = {purchase?: Purchase; suppliers?: Supplier[]; supplier?: Supplier; invoices?: PurchaseSummary[]; check?: PurchaseCheck; terms?: TermChangeView[];
  repeated?: boolean; deleted?: string; items?: SearchItem[]; next?: number | null; rows?: HistoryRow[]; read?: ReadReply; error?: string};
export type PurchaseDocKind = "invoice" | "waybill";
/**
 * Satın alma istemcisi (#114). Üretim: oturuma bağlı `/api/purchases` (D1 + özel R2 + PDF okuma). Statik demo: bellek içi
 * geçici kayıtlar, ağ isteği ve PDF okuma yoktur. `fileUrl`: belgeyi açacak adres (üretimde her açılışta sahiplik denetlenir).
 */
export type PurchaseClient = {
  persistent: boolean;
  list: (query: Record<string, string>, signal?: AbortSignal) => Promise<Reply<PurchaseReply>>;
  get: (id: string) => Promise<Reply<PurchaseReply>>;
  check: (id: string) => Promise<Reply<PurchaseReply>>;
  save: (command: unknown) => Promise<Reply<PurchaseReply>>;
  /** Ürün arama yardımı: sunucuda yalnız sahibin fiziki kartları, ilk 20 ve devamı. */
  search: (q: string, offset: number, signal?: AbortSignal) => Promise<Reply<PurchaseReply>>;
  history: (query: Record<string, string>, signal?: AbortSignal) => Promise<Reply<PurchaseReply>>;
  upload: (id: string, kind: PurchaseDocKind, revision: string, file: File) => Promise<Reply<PurchaseReply>>;
  read: (id: string) => Promise<Reply<PurchaseReply>>;
  fileUrl: (id: string, kind: PurchaseDocKind) => string | null;
};

/** Cari İşlemler (#137). Üretim: `/api/payables`; statik demo: Satın alma belleğiyle ortak örnek kayıtlar. */
export type PayablesReply = {accounts?: SupplierAccount[]; today?: string; history?: SupplierHistory; repeated?: boolean; error?: string};
export type PayablesClient = {
  persistent: boolean;
  read: () => Promise<Reply<PayablesReply>>;
  /** Bir carinin alış ve ödeme geçmişi (#138); filtre ve sayfalama sunucudadır. */
  history: (supplierId: string, query: Record<string, string>, signal?: AbortSignal) => Promise<Reply<PayablesReply>>;
  save: (command: PayableCommand) => Promise<Reply<PayablesReply>>;
};

/** Ürün yapısı (#118). `save` gövdesi `structureCommand`; `preview: true` yazmaz, etkileri döndürür. */
/**
 * Shopify ilan başlığı (#120). Üretim: `/api/listing-titles` (canlı Shopify okuması ve yazması sunucuda). Statik demo: bellek
 * içi örnek Shopify mağazası; ağ isteği yoktur. `live`: gerçek mağazaya yazılıp yazılmadığı (ekran metni için).
 */
export type ListingClient = {
  live: boolean;
  read: (product: string) => Promise<Reply<ListingReply>>;
  act: (command: ListingCommand) => Promise<Reply<ListingReply>>;
};
export type StructureClient = {
  persistent: boolean;
  read: () => Promise<Reply<StructureReply>>;
  save: (command: unknown) => Promise<Reply<StructureReply>>;
  /** Ortak ürün seçici (#119): adım önerileri, eşleşen kartlar, kartın seçimi. */
  pick: (query: PickQuery, signal?: AbortSignal) => Promise<Reply<PickReply>>;
};

/** Kullanıcılar ve yetkiler (#127): yalnız üretimde ve sahibe; sunucu her komutta sahipliği denetler. */
export type MembersReply = {members?: Member[]; events?: MemberEvent[]; member?: Member; repeated?: boolean; error?: string};
export type MembersClient = {list: () => Promise<Reply<MembersReply>>; act: (command: MemberCommand) => Promise<Reply<MembersReply>>};
export type PanelClient = {
  channels: {list: () => Promise<Reply<ChannelReply>>; act: (command: ChannelCommand) => Promise<Reply<ChannelReply>>};
  direct: {read: () => Promise<Reply<DirectReply>>; save: (command: DirectCommand) => Promise<Reply<DirectReply>>;
    /** Stok hareketleri (#112), yeniden eskiye sayfalı; kronolojik düzeltme önizlemesi (yazmaz). */
    movements?: (productId: string, before: number | null) => Promise<Reply<MovementsReply>>;
    simulate?: (productId: string, opening: string | null) => Promise<Reply<SimulationResult>>;
    /** #141: satış makbuzundaki mağaza teyidi (yalnız o satışın bağlı ilanları; Doğrudan satış görüntüleme yetkisi yeter). */
    saleSync?: (saleId: string, signal?: AbortSignal) => Promise<Reply<{sync?: SaleSyncData; error?: string}>>};
  stockSync: {read: (signal: AbortSignal) => Promise<Reply<StockSyncReply>>; run: () => Promise<Reply<StockSyncReply>>};
  /** `view: "cockpit"` salt okunur kokpit okuması; gövde varsa POST (kayıt, fatura, sipariş kârı). */
  management: (request: {view?: "cockpit"; body?: unknown; signal?: AbortSignal}) => Promise<Reply<ManagementReply>>;
  /** Dönemler (#52): `start`/`end` `YYYY-MM-DD`, bitiş dahil. Yazma yapmaz. */
  /** Sipariş geçmişi (#52). `scope: "orders"` Siparişler arşivi (#144): Siparişler görüntüleme yetkisiyle sipariş alanları tam gelir. */
  history: (range: {start: string; end: string}, signal?: AbortSignal, scope?: "orders") => Promise<Reply<HistoryReply>>;
  commissions: (body?: unknown) => Promise<Reply<CommissionReply>>;
  profits: (body?: unknown) => Promise<Reply<ProfitReply>>;
  /** İşletme giderleri (#54): gövdesiz liste, gövdeyle `save`/`remove`. */
  expenses: (body?: unknown) => Promise<Reply<ExpenseReply>>;
  payoutTerms: (body?: unknown) => Promise<Reply<PayoutReply>>;
  /** Kanaldan canlı sipariş ayrıntısı. Verilmezse ayrıntı penceresi paneldeki kayıtla açılır (statik demo). */
  orderDetail?: (order: Pick<Order, "channel" | "account" | "id">, signal: AbortSignal) => Promise<Reply<{detail?: OrderDetailData; error?: string}>>;
  /** Sipariş faturası ve paket kargosu (#104). */
  fulfillment?: FulfillmentClient;
  /** Satın alma (#114). */
  purchases?: PurchaseClient;
  /** Cari İşlemler (#137). */
  payables?: PayablesClient;
  /** Ürün yapısı bakımı (#118). */
  structure?: StructureClient;
  /** Shopify ilan başlığı (#120). */
  listingTitles?: ListingClient;
  /** Kullanıcılar ve yetkiler (#127). Statik demo vermez. */
  members?: MembersClient;
  market: MarketClient;
  scenario: (signal: AbortSignal) => Promise<ScenarioData>;
  /**
   * Hakediş örnek dosyasının bağlanacağı sipariş/paket numaraları (#50). Yalnızca statik demo verir (örnek siparişler);
   * üretimde örnek dosya panelde bulunmayan temsili numaralar kullanır. Ağ isteği yoktur.
   */
  settlementSample?: (store: Pick<Connected, "label" | "orders">) => SampleRef[];
};

const PanelClientContext = createContext<PanelClient | null>(null);
export const PanelClientProvider = PanelClientContext.Provider;
export function usePanelClient(): PanelClient {
  const client = useContext(PanelClientContext);
  if (!client) throw new Error("Panel istemcisi verilmedi.");
  return client;
}

/** Komisyon isteği: hata yanıtında sunucu mesajıyla reddeder. */
export async function commissionRequest(client: PanelClient, body?: unknown) {
  const {ok, body: data} = await client.commissions(body);
  if (!ok) throw new Error(data.error || "Komisyon işlemi tamamlanamadı.");
  return data;
}
