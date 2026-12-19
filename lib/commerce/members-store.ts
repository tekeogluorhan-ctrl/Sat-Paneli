// Ekip üyeliği (#127): D1 kayıtları. İşlemi yapan kimlik (actor) ile verinin ait olduğu çalışma alanı (owner) ayrı çözülür.
// Bütün yazmalar koşullu tek ifade + aynı batch'te koşullu olay kaydıdır: yinelenen davet ikinci üyelik açmaz, eşzamanlı ilk
// giriş tek bağlama yapar, eski revizyonla yetki düzenleme 409 döner.
import { getD1 } from "@/db";
import { PanelError } from "./provider-http";
import { normalizeEmail, parsePermissions, type Member, type MemberCommand, type MemberEvent, type MemberStatus, type Permissions } from "./access";

type Row = {owner: string; id: string; email: string; userId: string | null; status: MemberStatus; permissions: string; revision: string;
  createdAt: number; updatedAt: number; activatedAt: number | null};
const columns = "owner,id,email,user_id AS userId,status,permissions,revision,created_at AS createdAt,updated_at AS updatedAt,activated_at AS activatedAt";
const toMember = (r: Row): Member => ({id: r.id, email: r.email, status: r.status, permissions: parsePermissions(r.permissions), revision: r.revision,
  createdAt: r.createdAt, updatedAt: r.updatedAt, activatedAt: r.activatedAt});
const snapshot = (r: Pick<Row, "email" | "status" | "permissions">) => JSON.stringify({email: r.email, status: r.status, permissions: parsePermissions(r.permissions)});

export type Resolved =
  | {kind: "owner"}
  | {kind: "member"; owner: string; memberId: string; permissions: Permissions}
  | {kind: "disabled"};

/**
 * Kendi çalışma alanında kaydı olan hesap davetle başka alana bağlanmaz (güvenlik incelemesi): kullanıcının oluşturduğu her
 * kayıt bu kök tablolardan birinde başlar (mağaza, kart, satış, stok/eşitleme, rapor, gider, vade, komisyon, piyasa, satın alma,
 * ürün yapısı, üyelik). Yeni hesap kapsamlı kök tablo eklenirse buraya da eklenmeli (`tests/members-api.mjs` denetler).
 */
export const ownedTables = ["channels", "listing_title_ops", "product_analyses", "management_entries", "commission_rules", "commission_categories", "commission_facts",
  "direct_products", "direct_sales", "stock_balances", "stock_movements", "stock_sync_runs", "order_history", "business_expenses", "payout_terms",
  "market_checks", "price_tolerances", "order_invoices", "order_packages", "suppliers", "purchase_invoices", "product_nodes", "product_units",
  "product_templates", "product_structure_state", "workspace_members"] as const;

/** Olay kaydı yalnız `revision` yeni değerdeyse yazılır (önceki ifade gerçekten değiştirdiyse). */
function eventStatement(owner: string, memberId: string, revision: string, actor: {userId: string; email: string}, at: number,
  action: MemberEvent["action"], before: string | null) {
  return getD1().prepare(`INSERT INTO workspace_member_events (owner,id,member_id,actor,actor_email,at,action,before,after)
    SELECT owner,?,id,?,?,?,?,?,json_object('email',email,'status',status,'permissions',json(permissions))
    FROM workspace_members WHERE owner=? AND id=? AND revision=?`)
    .bind(crypto.randomUUID(), actor.userId, normalizeEmail(actor.email), at, action, before, owner, memberId, revision);
}

/**
 * İsteği yapan doğrulanmış kimliğin erişimi. Kimliğe bağlı üyelik varsa o (etkin → üye, kapalı → reddedilir). Yoksa aynı
 * e-postayla bekleyen davet ilk girişte bu kimliğe bağlanır. Kendi verisi olan hesap (ör. panel sahibi) başka çalışma alanına
 * bağlanmaz; sahip kalır. Hiçbiri yoksa kimlik kendi çalışma alanının sahibidir (mevcut davranış).
 */
export async function resolveMembership(user: {userId: string; email: string}, protectedOwner?: string, depth = 0): Promise<Resolved> {
  const d1 = getD1(), email = normalizeEmail(user.email);
  const row = await d1.prepare(`SELECT ${columns} FROM workspace_members
      WHERE user_id=?1 OR (user_id IS NULL AND status IN ('invited','disabled') AND email=?2 AND owner<>?1)
      ORDER BY user_id IS NULL, status='disabled', created_at, id LIMIT 1`).bind(user.userId, email).first<Row>();
  if (!row) return {kind: "owner"};
  if (row.userId === user.userId) return row.status === "active"
    ? {kind: "member", owner: row.owner, memberId: row.id, permissions: parsePermissions(row.permissions)} : {kind: "disabled"};
  // Bekleyen davet: sahibi korunan hesap veya kendi verisi olan hesap bağlanmaz.
  if (user.userId === protectedOwner || depth > 2) return {kind: "owner"};
  const own = await d1.prepare(`SELECT ${ownedTables.map(t => `EXISTS (SELECT 1 FROM ${t} WHERE owner=?1)`).join(" OR ")} AS owns`)
    .bind(user.userId).first<{owns: number}>();
  if (own?.owns) return {kind: "owner"};
  // #127 inceleme 7852694611: ilk girişten önce kapatılan davet bu kimlik için "erişimi kapalı" çözülür (boş kişisel alan
  // açılmaz, kayıt yazılamaz). Yeniden açılınca davet `invited` olur ve sonraki ilk girişte bağlanır. Kendi kaydı olan veya
  // korunan sahip hesabı yukarıda sahip olarak kalır: başkasının kapalı daveti onların erişimini kesmez.
  if (row.status === "disabled") return {kind: "disabled"};
  const now = Date.now(), revision = crypto.randomUUID();
  try {
    await d1.batch([
      d1.prepare(`UPDATE workspace_members SET user_id=?, status='active', activated_at=?, updated_at=?, updated_by=?, revision=?
        WHERE owner=? AND id=? AND user_id IS NULL AND status='invited' AND email=?`)
        .bind(user.userId, now, now, user.userId, revision, row.owner, row.id, email),
      eventStatement(row.owner, row.id, revision, user, now, "activate", snapshot(row)),
    ]);
  } catch { /* eşzamanlı bağlama (tekil kimlik indeksi): güncel durumu yeniden oku */ }
  return resolveMembership(user, protectedOwner, depth + 1);
}

export async function listMembers(owner: string): Promise<{members: Member[]; events: MemberEvent[]}> {
  const d1 = getD1();
  const [members, events] = await d1.batch([
    d1.prepare(`SELECT ${columns} FROM workspace_members WHERE owner=? ORDER BY created_at, id`).bind(owner),
    d1.prepare(`SELECT id,member_id AS memberId,actor_email AS actorEmail,at,action,before,after FROM workspace_member_events
      WHERE owner=? ORDER BY at DESC, id DESC LIMIT 100`).bind(owner),
  ]);
  return {members: (members.results as Row[]).map(toMember), events: events.results as MemberEvent[]};
}

/** Sahibin üyelik komutu. Sahip kendini ekleyemez; üyeler bu uca ulaşamaz (uç sahibe ayrılmıştır). */
export async function runMemberCommand(owner: string, actor: {userId: string; email: string}, command: MemberCommand & {permissions?: Permissions; email?: string}):
  Promise<{member: Member; repeated: boolean}> {
  const d1 = getD1(), now = Date.now(), revision = crypto.randomUUID();
  if (command.action === "invite") {
    const email = normalizeEmail(command.email!);
    if (email === normalizeEmail(actor.email)) throw new PanelError("Kendi e-posta adresinizi üye olarak ekleyemezsiniz.", 422);
    const id = crypto.randomUUID();
    const [insert] = await d1.batch([
      d1.prepare(`INSERT INTO workspace_members (owner,id,email,user_id,status,permissions,revision,created_at,created_by,updated_at,updated_by,activated_at)
        VALUES (?,?,?,NULL,'invited',?,?,?,?,?,?,NULL) ON CONFLICT (owner,email) DO NOTHING`)
        .bind(owner, id, email, JSON.stringify(command.permissions), revision, now, actor.userId, now, actor.userId),
      eventStatement(owner, id, revision, actor, now, "invite", null),
    ]);
    const row = await d1.prepare(`SELECT ${columns} FROM workspace_members WHERE owner=? AND email=?`).bind(owner, email).first<Row>();
    if (!row) throw new PanelError("Üye kaydı okunamadı.", 503);
    return {member: toMember(row), repeated: !insert.meta.changes};
  }
  const current = await d1.prepare(`SELECT ${columns} FROM workspace_members WHERE owner=? AND id=?`).bind(owner, command.id).first<Row>();
  if (!current) throw new PanelError("Üye bulunamadı.", 404);
  if (current.revision !== command.revision) throw new PanelError("Üye kaydı bu arada değişti. Listeyi yenileyip yeniden deneyin.", 409);
  let set: string, binds: unknown[], action: MemberEvent["action"];
  if (command.action === "set-permissions") { set = "permissions=?"; binds = [JSON.stringify(command.permissions)]; action = "permissions"; }
  else if (command.action === "disable") {
    if (current.status === "disabled") return {member: toMember(current), repeated: true};
    set = "status='disabled'"; binds = []; action = "disable";
  } else {
    if (current.status !== "disabled") return {member: toMember(current), repeated: true};
    set = "status=CASE WHEN user_id IS NULL THEN 'invited' ELSE 'active' END"; binds = []; action = "enable";
  }
  const [update] = await d1.batch([
    d1.prepare(`UPDATE workspace_members SET ${set}, revision=?, updated_at=?, updated_by=? WHERE owner=? AND id=? AND revision=?`)
      .bind(...binds, revision, now, actor.userId, owner, command.id, command.revision),
    eventStatement(owner, command.id, revision, actor, now, action, snapshot(current)),
  ]);
  if (!update.meta.changes) throw new PanelError("Üye kaydı bu arada değişti. Listeyi yenileyip yeniden deneyin.", 409);
  const row = await d1.prepare(`SELECT ${columns} FROM workspace_members WHERE owner=? AND id=?`).bind(owner, command.id).first<Row>();
  return {member: toMember(row!), repeated: false};
}
