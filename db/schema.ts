import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const channels = sqliteTable("channels", {
  owner: text("owner").notNull(),
  channel: text("channel").notNull(),
  label: text("label").notNull(),
  secret: text("secret").notNull(),
  snapshot: text("snapshot").notNull(),
  syncedAt: integer("synced_at").notNull(),
  revision: text("revision").notNull(),
  error: text("error"),
}, (table) => [primaryKey({ columns: [table.owner, table.channel] })]);
