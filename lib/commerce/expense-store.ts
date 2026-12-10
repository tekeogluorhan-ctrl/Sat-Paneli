// İşletme giderleri deposu (#54). Her sorgu oturumdaki kullanıcının kimliğiyle sınırlanır; değişiklikler revizyonludur.
import { and, asc, desc, eq } from "drizzle-orm";
import type { z } from "zod";
import { getDb } from "@/db";
import { businessExpenses as table, channels } from "@/db/schema";
import type { BusinessExpense } from "./expenses";
import type { expenseCommand } from "./panel-commands";
import { PanelError } from "./provider-http";

type Save = Extract<z.infer<typeof expenseCommand>, {action: "save"}>;
const stale = () => new PanelError("Bu gider başka bir oturumda değişti veya silindi. Listeyi yenileyip tekrar deneyin.", 409);
const missing = () => new PanelError("Gider bulunamadı.", 404);

function publicExpense(row: typeof table.$inferSelect): BusinessExpense {
  return {id: row.id, revision: row.revision, month: row.month, category: row.category, channel: row.channel, account: row.account,
    sku: row.sku, currency: row.currency, amount: row.amount, note: row.note, recurring: row.recurring};
}

export async function listExpenses(owner: string) {
  const rows = await getDb().select().from(table).where(eq(table.owner, owner)).orderBy(desc(table.month), asc(table.category), asc(table.id));
  return rows.map(publicExpense);
}

export async function saveExpense(owner: string, m: Save) {
  const db = getDb(), identity = and(eq(table.owner, owner), eq(table.id, m.id)), fields = m.entry;
  const previous = await db.select().from(table).where(identity).get();
  if (m.revision && !previous) throw missing();
  // Aynı formun veya planın gerçekleşmesinin yeniden gönderimi (#70): kayıt zaten aynıysa sonuç değişmez.
  const same = (row: typeof previous) => !!row && Object.entries(fields).every(([key, value]) => row[key as keyof typeof fields] === value);
  if (!m.revision && previous) {
    if (same(previous)) return;
    throw stale();
  }
  if (fields.channel && fields.account && !(previous && previous.channel === fields.channel && previous.account === fields.account)) {
    // Yeni veya değişen mağaza bağlı olmalıdır; bağlantısı sonradan kaldırılan mağazanın eski gideri düzenlenebilir.
    const connected = await db.select({label: channels.label}).from(channels)
      .where(and(eq(channels.owner, owner), eq(channels.channel, fields.channel), eq(channels.label, fields.account))).get();
    if (!connected) throw new PanelError("Reklam için seçilen mağaza bulunamadı.", 422);
  }
  const revision = crypto.randomUUID();
  const saved = m.revision
    ? await db.update(table).set({...fields, revision}).where(and(identity, eq(table.revision, m.revision))).returning({id: table.id}).get()
    : await db.insert(table).values({...fields, owner, id: m.id, revision}).onConflictDoNothing().returning({id: table.id}).get();
  if (saved) return;
  // Eşzamanlı aynı yeni kayıt: diğer istek önce yazdıysa ve alanlar aynıysa ikinci istek de başarılıdır.
  if (!m.revision && same(await db.select().from(table).where(identity).get())) return;
  throw stale();
}

export async function removeExpense(owner: string, id: string, revision: string) {
  const db = getDb(), identity = and(eq(table.owner, owner), eq(table.id, id));
  const deleted = await db.delete(table).where(and(identity, eq(table.revision, revision))).returning({id: table.id}).get();
  if (deleted) return;
  throw await db.select({id: table.id}).from(table).where(identity).get() ? stale() : missing();
}
