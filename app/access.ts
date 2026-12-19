// Kullanıcılar ve yetkiler (#127): her sunucu isteğinde doğrulanmış Sites kimliğinden (getChatGPTUser) erişimi çözer.
// İşlemi yapan kimlik (`actor`) ile verinin çalışma alanı (`owner`) ayrıdır: sahip kendi kimliğiyle kendi verisine, üye sahibin
// çalışma alanına bağlanır. Sayfa yanıtı, API ve dosya uçları ile işlem komutları aynı `permits` kuralını kullanır.
import { env } from "cloudflare:workers";
import { getChatGPTUser } from "./chatgpt-auth";
import { fullPermissions, permits, type Access, type Need } from "@/lib/commerce/access";
import { resolveMembership } from "@/lib/commerce/members-store";
import { withoutLedgerMaintenance } from "@/lib/commerce/ledger-scope";
import { allows } from "@/lib/commerce/access";

export type AccessResult =
  | {kind: "anon"}
  | {kind: "disabled"}
  | {kind: "ok"; access: Access};

export async function resolveAccess(): Promise<AccessResult> {
  const user = await getChatGPTUser();
  if (!user) return {kind: "anon"};
  const actor = {userId: user.userId, email: user.email};
  const resolved = await resolveMembership(actor, env.PANEL_OWNER_ACCOUNT_ID?.trim() || undefined);
  if (resolved.kind === "disabled") return {kind: "disabled"};
  if (resolved.kind === "member")
    return {kind: "ok", access: {role: "member", owner: resolved.owner, actor, memberId: resolved.memberId, permissions: resolved.permissions}};
  return {kind: "ok", access: {role: "owner", owner: user.userId, actor, memberId: null, permissions: fullPermissions()}};
}

const headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"};
export const disabledMessage = "Bu panele erişiminiz kapatıldı. Çalışma alanı sahibiyle iletişime geçin.";
export const forbiddenMessage = "Bu işlem için yetkiniz yok.";
export const forbidden = (message = forbiddenMessage) => Response.json({error: message}, {status: 403, headers});

/**
 * Uç başında: oturum yoksa `anon` (uç kendi 401 yanıtını verir), erişimi kapalı üye veya gereği karşılamayan erişim 403.
 * Gereği komuta bağlı uçlar `permits` ile komutu ayrıca denetler.
 */
export async function authorize(need?: Need): Promise<{kind: "anon"} | {kind: "denied"; response: Response} | {kind: "ok"; access: Access}> {
  const r = await resolveAccess();
  if (r.kind === "anon") return r;
  if (r.kind === "disabled") return {kind: "denied", response: forbidden(disabledMessage)};
  if (need && !permits(r.access, need)) return {kind: "denied", response: forbidden()};
  return r;
}

/**
 * #127 inceleme 7853058366: okuma isteğini erişime göre çalıştırır. Sahip ve Ürünler'de yazma yetkili üye stok defteri bakımını
 * (eksik bakiye açılışı, eski kayıt aktarımı) eskisi gibi yapar; diğer üyelerin okuması D1'e stok hareketi veya bakiye yazmaz.
 */
export const maintainsLedger = (a: Access) => a.role === "owner" || stockWriters.some(s => allows(a, s, "write"));
/** Stok defterine zaten yazabilen yetkiler (stok işlemi, satış, satın alma onayı, iptal/dönüş): bunların okuması bakımı da yapar. */
const stockWriters = ["urunler", "dogrudan-satis", "satin-alma", "siparisler"] as const;
export const ledgerRead = <T>(a: Access, fn: () => Promise<T>): Promise<T> => maintainsLedger(a) ? fn() : withoutLedgerMaintenance(fn);
