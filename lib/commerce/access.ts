// Kullanıcılar ve yetkiler (#127): merkezi izin kuralları. Sunucu (sayfa yanıtı, API ve dosya uçları) ve istemci (menü,
// doğrudan sekme bağlantısı, salt okunur uyarısı) aynı tabloyu kullanır; karar her zaman sunucuda verilir.
//
// - Sahip (çalışma alanının kendi hesabı) her sekmede yazabilir; kullanıcı yönetimi, mağaza bağlama/ayırma ve otomasyonlar
//   (MCP, zamanlanmış işler) yalnız sahibindir.
// - Üye sekme başına none / view / write alır; write view'i içerir. Yeni üye yetkisiz başlar.
// - Birden çok sekmeye hizmet eden okuma uçları, sekmelerden herhangi biri görüntülenebiliyorsa açılır ve yalnız o sekmelerin
//   gerektirdiği alanları döndürür (`channelFields`, `directFields`).
import { z } from "zod";

export const sections = [
  {id: "ozet", label: "Genel bakış"}, {id: "siparisler", label: "Siparişler"}, {id: "dogrudan-satis", label: "Doğrudan satış"},
  {id: "satin-alma", label: "Satın alma"}, {id: "cari", label: "Cari İşlemler"}, {id: "urunler", label: "Ürünler ve stok"}, {id: "karlilik", label: "Fiyat ve maliyet planı"},
  {id: "piyasa", label: "Piyasa Analizi"}, {id: "yonetim", label: "Yönetim raporu"}, {id: "komisyonlar", label: "Komisyon oranları"},
  {id: "kanallar", label: "Bağlantılar"},
] as const;
export type Section = (typeof sections)[number]["id"];
export const sectionIds = sections.map(s => s.id) as Section[];
export const levels = ["none", "view", "write"] as const;
export type Level = (typeof levels)[number];
export const levelLabels: Record<Level, string> = {none: "Erişim yok", view: "Görüntüle", write: "Yaz"};
export type Permissions = Record<Section, Level>;
export const noPermissions = (): Permissions => Object.fromEntries(sectionIds.map(id => [id, "none"])) as Permissions;
export const fullPermissions = (): Permissions => Object.fromEntries(sectionIds.map(id => [id, "write"])) as Permissions;

/** Kayıtlı JSON'u güvenle okur: bilinmeyen sekme ve değer yok sayılır, eksik sekme "none". */
export function parsePermissions(raw: unknown): Permissions {
  const out = noPermissions();
  let value = raw;
  if (typeof raw === "string") { try { value = JSON.parse(raw); } catch { return out; } }
  if (!value || typeof value !== "object") return out;
  for (const id of sectionIds) {
    const level = (value as Record<string, unknown>)[id];
    if (typeof level === "string" && (levels as readonly string[]).includes(level)) out[id] = level as Level;
  }
  return out;
}
/** İstemciden gelen yetki tablosu: yalnız bilinen sekmeler ve değerler; eksik sekme "none". */
export const permissionsInput = z.record(z.enum(sectionIds as [Section, ...Section[]]), z.enum(levels)).transform(v => ({...noPermissions(), ...v}));

/** Sunucunun her istekte çözdüğü erişim. `owner`: verinin çalışma alanı; `actor`: işlemi yapan doğrulanmış kimlik. */
export type Access = {
  role: "owner" | "member";
  owner: string;
  actor: {userId: string; email: string};
  memberId: string | null;
  permissions: Permissions;
};
/** İstemciye giden özet (kimlikler yok). */
export type AccessView = {role: "owner" | "member"; permissions: Permissions};
export const accessView = (a: Access): AccessView => ({role: a.role, permissions: a.permissions});
export const ownerView = (): AccessView => ({role: "owner", permissions: fullPermissions()});

const rank: Record<Level, number> = {none: 0, view: 1, write: 2};
export const allows = (a: Pick<Access, "role" | "permissions">, section: Section, level: Exclude<Level, "none"> = "view") =>
  a.role === "owner" || rank[a.permissions[section]] >= rank[level];
export const allowsAny = (a: Pick<Access, "role" | "permissions">, any: readonly Section[], level: Exclude<Level, "none"> = "view") =>
  any.some(s => allows(a, s, level));
export const visibleSections = (a: Pick<Access, "role" | "permissions">) => sectionIds.filter(s => allows(a, s));

/** Bir isteğin gereği: sahibe ayrılmış işlem ya da sekmelerden herhangi birinde görüntüleme/yazma. */
export type Need = "owner" | {any: readonly Section[]; level: Exclude<Level, "none">};
export const permits = (a: Pick<Access, "role" | "permissions">, need: Need) =>
  need === "owner" ? a.role === "owner" : allowsAny(a, need.any, need.level);
const ownerOnly: Need = "owner";
const view = (...any: Section[]): Need => ({any, level: "view"});
const write = (...any: Section[]): Need => ({any, level: "write"});

/**
 * Uç ve komut → gerekli yetki. Okuma uçları hangi sekmelerin verisini taşıdığına göre; POST ile çalışan salt okuma
 * (önizleme, rapor, kontrol) görüntüleme; kayıt, yükleme, onay, iptal, fiyat ve stok değişikliği yazma ister.
 */
export const needs = {
  channels: {read: view("ozet", "siparisler", "urunler", "karlilik", "piyasa", "yonetim", "komisyonlar", "kanallar"),
    connect: ownerOnly, disconnect: ownerOnly, sync: write("kanallar")},
  direct: {read: view("ozet", "siparisler", "dogrudan-satis", "satin-alma", "urunler", "karlilik", "piyasa", "yonetim"),
    movements: view("urunler", "siparisler"), simulate: view("urunler"),
    /** #141: satış makbuzundaki mağaza teyidi; yalnız o satışın bağlı ilanları (genel mağaza okuma yetkisi vermez). */
    saleSync: view("dogrudan-satis")},
  directActions: {
    sell: write("dogrudan-satis"), "cancel-sale": write("siparisler"), "return-stock": write("siparisler"),
    "add-product": write("urunler"), "add-stock": write("urunler"), "count-stock": write("urunler"), "revalue-stock": write("urunler"),
    "resolve-stock": write("urunler"), "set-replacement": write("urunler"), "set-lead-time": write("urunler"), "set-price": write("urunler"),
    "delete-product": write("urunler"), "archive-product": write("urunler"),
    "match-market": write("urunler"), "import-stock": write("urunler"), "set-tolerance": write("urunler"), "reset-tolerance": write("urunler"),
  } as Record<string, Need>,
  stockSync: {read: view("urunler", "kanallar"), run: write("urunler")},
  management: {history: view("ozet", "siparisler", "urunler", "yonetim"), cockpit: view("ozet", "yonetim"), read: view("yonetim"),
    orderProfits: view("siparisler", "yonetim"), invoice: view("yonetim"), save: write("yonetim")},
  expenses: {read: view("ozet", "yonetim"), save: write("yonetim")},
  payoutTerms: {read: view("ozet", "yonetim"), save: write("yonetim")},
  commissions: {read: view("komisyonlar", "karlilik", "urunler"), report: view("komisyonlar"), save: write("komisyonlar")},
  /**
   * Kârlılık kayıtları (#127 inceleme 7853058366): uç Piyasa Analizi için de açılır ama ham kayıtlar (alış, kargo, ek gider,
   * komisyon) yalnız Fiyat ve maliyet planı veya Ürünler (stok senaryosu) yetkisiyle döner; yalnız Piyasa yetkili üyeye kayıt
   * gitmez, yanıt `restricted` taşır ve fiyat önerisi maliyetsiz kalır (piyasa karşılaştırması aynıdır).
   */
  profits: {read: view("karlilik", "piyasa", "urunler"), records: view("karlilik", "urunler"), save: write("karlilik")},
  market: {read: view("piyasa", "urunler"), run: write("piyasa", "urunler")},
  orders: {read: view("siparisler")},
  fulfillment: {read: view("siparisler"), save: write("siparisler")},
  /** Cari İşlemler (#137): kart, bakiye ve ödeme geçmişi görüntüleme; kart düzenleme, ödeme ve ters kayıt yazma. */
  payables: {read: view("cari"), save: write("cari")},
  purchases: {read: view("satin-alma"), search: view("satin-alma", "urunler"), history: view("satin-alma", "urunler"), save: write("satin-alma")},
  structure: {read: view("urunler"), pick: view("urunler", "satin-alma"), preview: view("urunler"), apply: write("urunler")},
  /** Shopify ilan başlığı (#120): önizleme mağazadan canlı okur, uygulama Shopify'a yazar; ikisi de Ürünler yazma yetkisi ister. */
  listingTitles: {read: view("urunler"), preview: write("urunler"), apply: write("urunler")},
  members: ownerOnly,
} satisfies Record<string, unknown>;

/** Mağaza kayıtlarından istemciye gidecek alanlar: siparişler ve ilanlar yalnız onları gösteren sekmeler açıksa. */
export const channelFields = (a: Pick<Access, "role" | "permissions">) => ({
  orders: allowsAny(a, ["ozet", "siparisler", "yonetim", "karlilik", "komisyonlar"]),
  products: allowsAny(a, ["ozet", "urunler", "karlilik", "piyasa", "komisyonlar"]),
});
/** Fiziki envanter/doğrudan satış yanıtından istemciye gidecek alanlar (kart maliyetleri, satışlar, stok defteri özeti). */
export const directFields = (a: Pick<Access, "role" | "permissions">) => ({
  products: allowsAny(a, ["ozet", "dogrudan-satis", "satin-alma", "urunler", "karlilik", "piyasa", "yonetim"]),
  orders: allowsAny(a, ["ozet", "siparisler", "dogrudan-satis", "yonetim", "karlilik"]),
  stock: allowsAny(a, ["urunler", "siparisler", "yonetim"]),
  /** Kart maliyetleri (ortalama alış, stok değeri, tedarik fiyatı/süresi, tolerans) yalnız onları gösteren sekmelerle. */
  costs: allowsAny(a, ["ozet", "urunler", "satin-alma", "karlilik", "yonetim"]),
});

/** E-posta: kırpılır, küçük harfe indirilir; basit biçim denetimi (doğrulamayı Sites girişi yapar). */
export const normalizeEmail = (value: string) => value.trim().toLowerCase();
export const memberEmail = z.string().trim().min(3).max(254).transform(normalizeEmail)
  .refine(v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "E-posta adresi geçersiz.");

export type MemberStatus = "invited" | "active" | "disabled";
export const memberStatusLabels: Record<MemberStatus, string> = {invited: "Davet bekliyor", active: "Aktif", disabled: "Erişimi kapalı"};
export type Member = {id: string; email: string; status: MemberStatus; permissions: Permissions; revision: string; createdAt: number;
  updatedAt: number; activatedAt: number | null};
export type MemberEvent = {id: string; memberId: string; actorEmail: string; at: number; action: "invite" | "permissions" | "disable" | "enable" | "activate";
  before: string | null; after: string};

export const memberCommand = z.discriminatedUnion("action", [
  z.object({action: z.literal("invite"), email: memberEmail, permissions: permissionsInput}).strict(),
  z.object({action: z.literal("set-permissions"), id: z.string().uuid(), revision: z.string().uuid(), permissions: permissionsInput}).strict(),
  z.object({action: z.literal("disable"), id: z.string().uuid(), revision: z.string().uuid()}).strict(),
  z.object({action: z.literal("enable"), id: z.string().uuid(), revision: z.string().uuid()}).strict(),
]);
export type MemberCommand = z.input<typeof memberCommand>;
