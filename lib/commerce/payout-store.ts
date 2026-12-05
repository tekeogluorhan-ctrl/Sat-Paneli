// Mağaza ödeme vadesi deposu (#58). Her sorgu oturumdaki kullanıcının kimliğiyle sınırlanır; değişiklikler revizyonludur.
import { and, asc, eq } from "drizzle-orm";
import type { z } from "zod";
import { getDb } from "@/db";
import { channels, payoutTerms as table } from "@/db/schema";
import type { PayoutTerm } from "./payout";
import type { payoutCommand } from "./panel-commands";
import { PanelError } from "./provider-http";

type Save = Extract<z.infer<typeof payoutCommand>, {action: "save"}>;
const stale = () => new PanelError("Bu mağazanın vadesi başka bir oturumda değişti veya kaldırıldı. Listeyi yenileyip tekrar deneyin.", 409);
const missing = () => new PanelError("Mağaza vadesi bulunamadı.", 404);
const identity = (owner: string, channel: PayoutTerm["channel"], account: string) =>
  and(eq(table.owner, owner), eq(table.channel, channel), eq(table.account, account));

export async function listPayoutTerms(owner: string): Promise<PayoutTerm[]> {
  const rows = await getDb().select().from(table).where(eq(table.owner, owner)).orderBy(asc(table.channel), asc(table.account));
  return rows.map(r => ({channel: r.channel, account: r.account, days: r.days, revision: r.revision, updatedAt: r.updatedAt}));
}

export async function savePayoutTerm(owner: string, m: Save) {
  const db = getDb(), where = identity(owner, m.channel, m.account);
  const previous = await db.select().from(table).where(where).get();
  if (m.revision && !previous) throw missing();
  if (!m.revision && previous) {
    // Aynı formun yeniden gönderimi: vade zaten aynıysa sonuç değişmez.
    if (previous.days === m.days) return;
    throw stale();
  }
  if (!previous) {
    // Yeni vade yalnız kullanıcının bağlı mağazasına girilir; bağlantısı sonradan kaldırılan mağazanın vadesi düzenlenebilir.
    const connected = await db.select({label: channels.label}).from(channels)
      .where(and(eq(channels.owner, owner), eq(channels.channel, m.channel), eq(channels.label, m.account))).get();
    if (!connected) throw new PanelError("Vade girilen mağaza bulunamadı.", 422);
  }
  const revision = crypto.randomUUID(), updatedAt = Date.now();
  const saved = m.revision
    ? await db.update(table).set({days: m.days, revision, updatedAt}).where(and(where, eq(table.revision, m.revision))).returning({days: table.days}).get()
    : await db.insert(table).values({owner, channel: m.channel, account: m.account, days: m.days, revision, updatedAt}).onConflictDoNothing()
      .returning({days: table.days}).get();
  if (!saved) throw stale();
}

export async function removePayoutTerm(owner: string, channel: PayoutTerm["channel"], account: string, revision: string) {
  const db = getDb(), where = identity(owner, channel, account);
  const deleted = await db.delete(table).where(and(where, eq(table.revision, revision))).returning({days: table.days}).get();
  if (deleted) return;
  throw await db.select({days: table.days}).from(table).where(where).get() ? stale() : missing();
}
