import { integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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

export const productAnalyses = sqliteTable("product_analyses", {
  owner: text("owner").notNull(),
  id: text("id").notNull(),
  revision: text("revision").notNull(),
  sku: text("sku").notNull(),
  name: text("name").notNull(),
  channel: text("channel", { enum: ["manual", "trendyol", "shopify"] }).notNull(),
  currency: text("currency").notNull(),
  sale: integer("sale_minor").notNull(),
  purchase: integer("purchase_minor").notNull(),
  shipping: integer("shipping_minor").notNull(),
  extra: integer("extra_minor").notNull(),
  commissionBp: integer("commission_bp").notNull(),
  units: integer("units").notNull(),
}, table => [
  primaryKey({ columns: [table.owner, table.id] }),
  uniqueIndex("product_analyses_channel_sku").on(table.owner, table.channel, table.currency, table.sku),
]);

export const managementEntries = sqliteTable("management_entries", {
  owner: text("owner").notNull(),
  channel: text("channel", {enum:["trendyol","shopify"]}).notNull(),
  account: text("account").notNull(),
  currency: text("currency").notNull(),
  kind: text("kind", {enum:["cost","cost-line","freight","freight-line","sales-line"]}).notNull(),
  key: text("entry_key").notNull(),
  effective: integer("effective").notNull(),
  amount: integer("amount_minor").notNull(),
  source: text("source").notNull(),
  revision: text("revision").notNull(),
}, t=>[primaryKey({columns:[t.owner,t.channel,t.account,t.currency,t.kind,t.key,t.effective]})]);
