import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { channelIds, salesChannelIds } from "../lib/commerce/model";
import type { DirectSaleLine } from "../lib/commerce/direct-sale";
import { expenseCategoryIds } from "../lib/commerce/expenses";
import type { StockBatch, StockSyncState } from "../lib/commerce/stock-sync-model";

export const channels = sqliteTable("channels", {
  owner: text("owner").notNull(),
  channel: text("channel").notNull(),
  label: text("label").notNull(),
  secret: text("secret").notNull(),
  snapshot: text("snapshot").notNull(),
  syncedAt: integer("synced_at").notNull(),
  revision: text("revision").notNull(),
  error: text("error"),
}, (table) => [primaryKey({ columns: [table.owner, table.channel, table.label] })]);

export const productAnalyses = sqliteTable("product_analyses", {
  owner: text("owner").notNull(),
  id: text("id").notNull(),
  revision: text("revision").notNull(),
  sku: text("sku").notNull(),
  name: text("name").notNull(),
  channel: text("channel", { enum: ["manual", ...channelIds] }).notNull(),
  account: text("account").notNull().default(""),
  currency: text("currency").notNull(),
  sale: integer("sale_minor").notNull(),
  purchase: integer("purchase_minor").notNull(),
  shipping: integer("shipping_minor").notNull(),
  extra: integer("extra_minor").notNull(),
  commissionBp: integer("commission_bp").notNull(),
  units: integer("units").notNull(),
}, table => [
  primaryKey({ columns: [table.owner, table.id] }),
  uniqueIndex("product_analyses_store_sku").on(table.owner, table.channel, table.account, table.currency, table.sku),
]);

export const managementEntries = sqliteTable("management_entries", {
  owner: text("owner").notNull(),
  channel: text("channel", {enum:channelIds}).notNull(),
  account: text("account").notNull(),
  currency: text("currency").notNull(),
  kind: text("kind", {enum:["cost","cost-line","freight","freight-line","sales-line"]}).notNull(),
  key: text("entry_key").notNull(),
  effective: integer("effective").notNull(),
  amount: integer("amount_minor").notNull(),
  source: text("source").notNull(),
  revision: text("revision").notNull(),
}, t=>[primaryKey({columns:[t.owner,t.channel,t.account,t.currency,t.kind,t.key,t.effective]})]);

export const commissionRules = sqliteTable("commission_rules", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  revision:text("revision").notNull(),
  channel:text("channel",{enum:channelIds}).notNull(),
  account:text("account").notNull(),
  categoryId:text("category_id").notNull(),
  categoryName:text("category_name").notNull(),
  currency:text("currency").notNull(),
  from:integer("starts_at").notNull(),
  until:integer("ends_at"),
  minimum:integer("minimum_minor").notNull(),
  maximum:integer("maximum_minor"),
  basis:text("basis",{enum:["net","gross"]}).notNull(),
  rateBp:integer("rate_bp").notNull(),
  includedVatBp:integer("included_vat_bp").notNull(),
  note:text("note").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  index("commission_rule_selection").on(t.owner,t.channel,t.account,t.categoryId,t.currency,t.from),
]);

export const commissionCategories = sqliteTable("commission_categories", {
  owner:text("owner").notNull(),
  channel:text("channel",{enum:channelIds}).notNull(),
  account:text("account").notNull(),
  productId:text("product_id").notNull(),
  categoryId:text("category_id").notNull(),
  categoryName:text("category_name").notNull(),
}, t=>[primaryKey({columns:[t.owner,t.channel,t.account,t.productId]})]);

export const commissionFacts = sqliteTable("commission_facts", {
  owner:text("owner").notNull(),
  key:text("line_key").notNull(),
  at:integer("order_at").notNull(),
  ruleId:text("rule_id"),
  amount:integer("verified_minor"),
  snapshot:text("verified_snapshot"),
  reference:text("reference"),
  revision:text("revision"),
}, t=>[
  primaryKey({columns:[t.owner,t.key]}),
  index("commission_facts_period").on(t.owner,t.at),
]);

export const directProducts = sqliteTable("direct_products", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  revision:text("revision").notNull(),
  sku:text("sku").notNull(),
  name:text("name").notNull(),
  barcode:text("barcode").notNull(),
  received:integer("received_units").notNull(),
  countedAt:integer("counted_at"),
  price:integer("sale_minor").notNull(),
  unitCost:integer("cost_minor"),
  /** Güncel tedarik fiyatı (#56): yerine koyma maliyeti, KDV hariç TRY; girildiği an `replacement_at`. */
  replacementCost:integer("replacement_cost_minor"),
  replacementAt:integer("replacement_at"),
  /** Tedarik süresi (#71): sipariş verildikten teslime gün (1–180); sipariş önerisi bununla hesaplanır. */
  leadDays:integer("lead_days"),
  /** Varyant bilgisi (#114): renk, boy, hacim gibi; aynı adlı benzer kartları ayırt eder. Boş olabilir. */
  variant:text("variant").notNull().default(""),
  /** Arşivlendiği an (#145); boşsa kart aktiftir. Arşivdeki kart geçmişte görünür, yeni alış ve satış seçimine gelmez. */
  archivedAt:integer("archived_at"),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("direct_products_sku").on(t.owner,t.sku),
]);

export const directSales = sqliteTable("direct_sales", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  requestHash:text("request_hash").notNull(),
  sourceChannel:text("source_channel",{enum:salesChannelIds}).notNull(),
  sourceAccount:text("source_account").notNull(),
  currency:text("currency").notNull(),
  at:integer("sold_at").notNull(),
  lines:text("lines",{mode:"json"}).$type<DirectSaleLine[]>().notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  index("direct_sales_stock_source").on(t.owner,t.sourceChannel,t.sourceAccount),
]);

/**
 * Doğrudan satış iptali (#106): kullanıcı + satış kimliği başına tek kayıt. Satışın orijinal satırları `direct_sales` içinde
 * değişmeden kalır. `restock` 1 ise satışın fiziki tüketimi stok hesabından çıkar (stoğa dönüş); 0 ise stok değişmez.
 * Neden ve zaman sunucuda yazılır; aynı satışa ikinci iptal yazılmaz.
 */
export const directSaleCancellations = sqliteTable("direct_sale_cancellations", {
  owner:text("owner").notNull(),
  saleId:text("sale_id").notNull(),
  reason:text("reason").notNull(),
  restock:integer("restock",{mode:"boolean"}).notNull(),
  cancelledAt:integer("cancelled_at").notNull(),
}, t=>[primaryKey({columns:[t.owner,t.saleId]})]);

export const shopStockSales = sqliteTable("shop_stock_sales", {
  owner:text("owner").notNull(),
  channel:text("channel",{enum:channelIds}).notNull(),
  account:text("account").notNull(),
  orderNumber:text("order_number").notNull(),
  productId:text("product_id").notNull(),
  units:integer("units").notNull(),
  /** #112: stok defterine aktarılmış adet. Eski sürümün yazdığı fark (`units` > `ledger_units`) yeni kodda deftere aktarılır. */
  ledgerUnits:integer("ledger_units"),
}, t=>[
  primaryKey({columns:[t.owner,t.channel,t.account,t.orderNumber,t.productId]}),
  index("shop_stock_sales_product").on(t.owner,t.productId),
]);

/**
 * Fiziki stok bakiyesi (#112): oturum sahibi + fiziki ürün başına tek havuz. Doğrudan satış ve bütün pazaryerleri aynı
 * havuzu kullanır. `value_minor` kalan stokun kesin toplam değeridir (KDV hariç TRY, kanonik kuruş metni; bilinmiyorsa
 * NULL); görünen ortalama bundan türetilir. `cost_state`: known | unknown (maliyetsiz açılış, açık, belirsiz artı sayım) |
 * review (geç gelen çıkış kronolojik düzeltme bekliyor). Her stok yazması `revision` ile koşullanır ve hareket defteriyle
 * aynı D1 batch'inde yazılır. `cutover_at`: bu kart için yeni tek yazıcının etkinleştiği an (açılış).
 */
export const stockBalances = sqliteTable("stock_balances", {
  owner:text("owner").notNull(),
  productId:text("product_id").notNull(),
  units:integer("units").notNull(),
  value:text("value_minor"),
  costState:text("cost_state",{enum:["known","unknown","review"]}).notNull(),
  revision:text("revision").notNull(),
  seq:integer("seq").notNull(),
  cutoverAt:integer("cutover_at").notNull(),
  valuedSince:integer("valued_since"),
  /**
   * Eski sürüm yazımlarının kesim işaretleri (#112 inceleme 4899727151): deftere aktarılmış `received_units`, ve defterin
   * kapsadığı en büyük `direct_sales` / `direct_sale_cancellations` rowid'i. Migration ile yayın arasında veya geri dönüşte
   * eski sürümün yazdığı alım/sayım, satış, iptal ve pazaryeri tüketimi bu işaretlerle bulunup deftere aktarılır.
   */
  receivedMark:integer("received_mark").notNull().default(0),
  directMark:integer("direct_mark").notNull().default(0),
  cancelMark:integer("cancel_mark").notNull().default(0),
}, t=>[primaryKey({columns:[t.owner,t.productId]})]);

/**
 * Değişmez stok hareket defteri (#112). Giriş, çıkış (satış tahsisi), sayım farkı, fiziki dönüş, stok kaybı, değer
 * mutabakatı ve maliyet düzeltmesi. `units`/`value_minor` havuza etkidir (işaretli; değer bilinmiyorsa NULL). Çıkışta
 * `cost_minor` satılan miktara ayrılan maliyettir; `cost_state` final | pending | review. `lines` doğrudan satışta aynı
 * çıkışın satırlara bölünmüş tutarlarıdır. `op_key` tekrar güvenliği sağlar (aynı işlem ikinci hareket yazmaz).
 */
export const stockMovements = sqliteTable("stock_movements", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  productId:text("product_id").notNull(),
  seq:integer("seq").notNull(),
  kind:text("kind",{enum:["opening","receipt","sale","count","return","loss","revalue","cost-fix"]}).notNull(),
  occurredAt:integer("occurred_at").notNull(),
  recordedAt:integer("recorded_at").notNull(),
  units:integer("units").notNull(),
  value:text("value_minor"),
  cost:text("cost_minor"),
  costState:text("cost_state",{enum:["final","pending","review"]}),
  reason:text("reason"),
  sourceType:text("source_type").notNull(),
  sourceChannel:text("source_channel"),
  sourceAccount:text("source_account"),
  sourceRef:text("source_ref"),
  lines:text("lines"),
  reverses:text("reverses"),
  opKey:text("op_key").notNull(),
  requestHash:text("request_hash").notNull(),
  unitsAfter:integer("units_after").notNull(),
  valueAfter:text("value_after"),
  stateAfter:text("state_after").notNull(),
  note:text("note"),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("stock_movements_seq").on(t.owner,t.productId,t.seq),
  uniqueIndex("stock_movements_op").on(t.owner,t.opKey),
  index("stock_movements_source").on(t.owner,t.sourceType,t.sourceRef),
]);

/**
 * Atomik stok yazma koruması (#112): batch'in ilk ifadesi beklenen bütün bakiye revizyonlarını denetler; tutmazsa CHECK
 * ihlali bütün batch'i geri alır (sıfır satır güncelleyen sessiz yazma olmaz). Satır kalıcı değildir; aynı batch siler.
 */
export const stockWriteGuard = sqliteTable("stock_write_guard", {
  ok:integer("ok").notNull(),
}, t=>[check("stock_write_guard_ok",sql`${t.ok} = 1`)]);

export const stockSyncRuns = sqliteTable("stock_sync_runs", {
  owner:text("owner").primaryKey(),
  lease:text("lease"),
  leaseUntil:integer("lease_until").notNull(),
  startedAt:integer("started_at").notNull(),
  finishedAt:integer("finished_at"),
});

export const stockSyncStores = sqliteTable("stock_sync_stores", {
  owner:text("owner").notNull(),
  channel:text("channel",{enum:channelIds}).notNull(),
  account:text("account").notNull(),
  state:text("state").$type<StockSyncState>().notNull(),
  detail:text("detail").notNull(),
  updatedAt:integer("updated_at").notNull(),
  retryAt:integer("retry_at").notNull(),
  batch:text("batch",{mode:"json"}).$type<StockBatch>(),
}, t=>[primaryKey({columns:[t.owner,t.channel,t.account]})]);

/**
 * Kalıcı sipariş geçmişi (#52). Her başarılı bağlantı/yenilemede son aktarımdaki paketler yazılır; yeni aktarım aynı
 * paketin önceki kaydının yerine geçer. `payload` hesap alanı (account) olmadan aktarımdaki `Order` JSON'udur.
 */
export const orderHistory = sqliteTable("order_history", {
  owner:text("owner").notNull(),
  channel:text("channel",{enum:channelIds}).notNull(),
  account:text("account").notNull(),
  orderId:text("order_id").notNull(),
  currency:text("currency").notNull(),
  at:integer("ordered_at").notNull(),
  status:text("status").notNull(),
  payload:text("payload").notNull(),
  seenAt:integer("seen_at").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.channel,t.account,t.orderId]}),
  index("order_history_period").on(t.owner,t.at),
]);

/** Geçmişin kapsadığı aktarım pencereleri (#52): her başarılı aktarım bir satır; boşluklar ve başlangıç bunlardan hesaplanır. */
export const orderHistoryWindows = sqliteTable("order_history_windows", {
  owner:text("owner").notNull(),
  channel:text("channel",{enum:channelIds}).notNull(),
  account:text("account").notNull(),
  syncedAt:integer("synced_at").notNull(),
  from:integer("window_start").notNull(),
  partial:integer("partial",{mode:"boolean"}).notNull(),
}, t=>[primaryKey({columns:[t.owner,t.channel,t.account,t.syncedAt]})]);

/**
 * İşletme giderleri (#54): siparişe bağlı olmayan aylık giderler (kira, personel, reklam…). Tutar KDV hariç, kuruş.
 * Reklamda isteğe bağlı kanal + mağaza ve SKU; diğer kategorilerde bu alanlar boştur.
 */
export const businessExpenses = sqliteTable("business_expenses", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  revision:text("revision").notNull(),
  month:text("month").notNull(),
  category:text("category",{enum:expenseCategoryIds}).notNull(),
  channel:text("channel",{enum:channelIds}),
  account:text("account"),
  sku:text("sku"),
  currency:text("currency").notNull(),
  amount:integer("amount_minor").notNull(),
  note:text("note").notNull().default(""),
  /** Her ay tekrar eder (#70); plan kaydı yazılmaz, sonraki aylarda hesapla gösterilir. */
  recurring:integer("recurring",{mode:"boolean"}).notNull().default(false),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  index("business_expenses_month").on(t.owner,t.month),
]);

// Mağaza ödeme vadesi (#58): sipariş tarihinden sonra gün (0–120); revizyonlu, kullanıcıya sınırlı.
export const payoutTerms = sqliteTable("payout_terms", {
  owner:text("owner").notNull(),
  channel:text("channel",{enum:channelIds}).notNull(),
  account:text("account").notNull(),
  days:integer("days").notNull(),
  revision:text("revision").notNull(),
  updatedAt:integer("updated_at").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.channel,t.account]}),
]);

/**
 * Satış fiyatları (#98): fiziki ürünün son piyasa kontrolü. Kullanıcı + fiziki kart başına tek özet; ham sağlayıcı yanıtı,
 * anahtar veya kişisel veri tutulmaz. `status`: "found" doğrulanmış kargo dahil TRY toplamı var, "none" yok (`note` gerekçe).
 * `startedAt` sunucunun isteği aldığı an: geç gelen eski istek daha yeni kontrolün üzerine yazmaz.
 */
export const marketChecks = sqliteTable("market_checks", {
  owner:text("owner").notNull(),
  productId:text("physical_product_id").notNull(),
  status:text("status",{enum:["found","none"]}).notNull(),
  startedAt:integer("started_at").notNull(),
  checkedAt:integer("checked_at").notNull(),
  totalMinor:integer("total_minor"),
  priceMinor:integer("price_minor"),
  shippingMinor:integer("shipping_minor"),
  seller:text("seller"),
  link:text("link"),
  note:text("note"),
  /** Teklif detayları (#100): aynı kontrolün doğrulanmış teklifleri (JSON); sütundan önce yazılmış kayıtta NULL. */
  offers:text("offers",{mode:"json"}),
}, t=>[
  primaryKey({columns:[t.owner,t.productId]}),
]);

/**
 * Satış fiyatı tolerans aralığı (#102): kullanıcı ve fiziki kart başına özel alt/üst yüzde (baz puan). Kayıt yoksa
 * varsayılan −%5 / +%5 geçerlidir; "Varsayılana dön" satırı siler. Satış fiyatına yazmaz.
 */
export const priceTolerances = sqliteTable("price_tolerances", {
  owner:text("owner").notNull(),
  productId:text("physical_product_id").notNull(),
  lowerBp:integer("lower_bp").notNull(),
  upperBp:integer("upper_bp").notNull(),
  revision:text("revision").notNull(),
  updatedAt:integer("updated_at").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.productId]}),
]);

/**
 * Sipariş faturası (#104): kullanıcı + kanal + bağlı mağaza + kararlı sipariş kimliği başına tek etkin kayıt. Doğrudan satışta
 * `account` boş, `order_ref` satış kimliğidir. Numara ve PDF bağımsızdır. `file_key` özel R2 nesnesidir; istemciye verilmez.
 * Kanal aktarımı bu tabloya yazmaz.
 */
export const orderInvoices = sqliteTable("order_invoices", {
  owner:text("owner").notNull(),
  channel:text("channel",{enum:salesChannelIds}).notNull(),
  account:text("account").notNull(),
  orderRef:text("order_ref").notNull(),
  number:text("invoice_number"),
  fileKey:text("file_key"),
  fileName:text("file_name"),
  fileSize:integer("file_size"),
  fileAt:integer("file_uploaded_at"),
  revision:text("revision").notNull(),
  updatedAt:integer("updated_at").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.channel,t.account,t.orderRef]}),
]);

/**
 * Paket kargo kaydı (#104): kanal paketi (`ch:<paket kimliği>`) veya panel içi paket (`pn:<uuid>`). Elden teslimde firma
 * ve takip numarası boştur. Kanal aktarımı bu tabloya yazmaz.
 */
export const orderPackages = sqliteTable("order_packages", {
  owner:text("owner").notNull(),
  channel:text("channel",{enum:salesChannelIds}).notNull(),
  account:text("account").notNull(),
  orderRef:text("order_ref").notNull(),
  packageRef:text("package_ref").notNull(),
  source:text("source",{enum:["channel","panel"]}).notNull(),
  delivery:text("delivery",{enum:["cargo","handover"]}).notNull(),
  carrier:text("carrier"),
  tracking:text("tracking_number"),
  revision:text("revision").notNull(),
  updatedAt:integer("updated_at").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.channel,t.account,t.orderRef,t.packageRef]}),
]);

/**
 * Ortak gönderim kuyruğu (#104): kullanıcının açıkça istediği kanal gönderimi. Kullanıcı, mağaza, işlem türü, sipariş,
 * paket (fatura işinde boş) ve kayıt revizyonu başına tek iş. Bu aşamada yürütücü yoktur; yeni kayıt revizyonu aynı hedefin
 * sıradaki eski işini "superseded" yapar.
 */
export const dispatchJobs = sqliteTable("dispatch_jobs", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  channel:text("channel",{enum:channelIds}).notNull(),
  account:text("account").notNull(),
  kind:text("kind",{enum:["invoice","tracking"]}).notNull(),
  orderRef:text("order_ref").notNull(),
  packageRef:text("package_ref").notNull(),
  recordRevision:text("record_revision").notNull(),
  status:text("status",{enum:["queued","superseded"]}).notNull(),
  createdAt:integer("created_at").notNull(),
  updatedAt:integer("updated_at").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("dispatch_jobs_target").on(t.owner,t.channel,t.account,t.kind,t.orderRef,t.packageRef,t.recordRevision),
]);

/**
 * Temizlenecek fatura nesneleri (#104): yüklemesi yarım kalan (`pending`) veya yerine yenisi geçen (`replaced`) R2
 * anahtarları. Temizlik yalnız hiçbir `order_invoices.file_key` tarafından gösterilmeyen anahtarı siler.
 */
export const invoiceFileCleanup = sqliteTable("invoice_file_cleanup", {
  key:text("key").primaryKey(),
  owner:text("owner").notNull(),
  reason:text("reason",{enum:["pending","replaced"]}).notNull(),
  createdAt:integer("created_at").notNull(),
});

/**
 * Satın alma (#114): tedarikçi/satıcı. Ad zorunlu, vergi numarası isteğe bağlı. `name_key` Türkçe küçük harfe
 * normalize edilmiş addır; aynı sahipte aynı adlı ikinci satıcı açılmaz.
 */
export const suppliers = sqliteTable("suppliers", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  name:text("name").notNull(),
  nameKey:text("name_key").notNull(),
  taxNo:text("tax_no"),
  createdAt:integer("created_at").notNull(),
  /** Cari kart (#137): iletişim, not ve sonraki faturalara önerilen varsayılan vade günü; `revision` kart düzenlemesinin sürümü. */
  phone:text("phone"),
  email:text("email"),
  note:text("note").notNull().default(""),
  dueDays:integer("due_days"),
  revision:text("revision"),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("suppliers_name").on(t.owner,t.nameKey),
]);

/**
 * Satın alma faturası (#114). `draft` taslağın stok etkisi yoktur; `posted` stoğa dahil edilmiştir ve tutarları doğrudan
 * değişmez. Aynı satıcının aynı normalize fatura numarası (`invoice_key`) ve aynı haricî belge kimliği yalnız bir kez stoğa
 * dahil edilebilir (kısmi benzersiz dizinler). Fatura ve irsaliye PDF'leri özel R2'dedir (`purchases/…`); `*_sha` belgenin
 * SHA-256 özetidir, okuma sonucu (`read_json`) yalnız aynı özetteki belge için geçerlidir.
 */
export const purchaseInvoices = sqliteTable("purchase_invoices", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  revision:text("revision").notNull(),
  status:text("status",{enum:["draft","posted"]}).notNull(),
  source:text("source",{enum:["online","offline"]}).notNull(),
  platform:text("platform"),
  supplierId:text("supplier_id"),
  invoiceNo:text("invoice_no").notNull().default(""),
  invoiceKey:text("invoice_key").notNull().default(""),
  invoiceDate:text("invoice_date"),
  purchaseDate:text("purchase_date"),
  deliveredDate:text("delivered_date"),
  currency:text("currency").notNull().default("TRY"),
  /** Faturadaki stok ürünlerinin KDV hariç toplam matrahı (kuruş metni); satır toplamıyla karşılaştırılır. */
  stockTotal:text("stock_total"),
  waybillNo:text("waybill_no"),
  waybillDate:text("waybill_date"),
  fileKey:text("file_key"),
  fileName:text("file_name"),
  fileSize:integer("file_size"),
  fileSha:text("file_sha"),
  waybillKey:text("waybill_key"),
  waybillName:text("waybill_name"),
  waybillSize:integer("waybill_size"),
  /** İleride otomatik aktarım: kaynak (örn. pazaryeri) ve o kaynaktaki belge/sipariş kimliği. */
  externalSource:text("external_source"),
  externalRef:text("external_ref"),
  /** Taslağın açık kontrol işaretleri (JSON dizi): okuma veya kurallardan gelen, kullanıcı doğrulayınca kalkan başlık işaretleri. */
  review:text("review").notNull().default("[]"),
  readJson:text("read_json"),
  readSha:text("read_sha"),
  readAt:integer("read_at"),
  /** Taslak ile okunan PDF arasındaki farkları kullanıcının doğruladığı parmak izi (PDF özeti + farklar); farklar değişince geçersiz. */
  readAck:text("read_ack"),
  /**
   * Cari (#137): KDV dahil ödenecek toplam (kuruş metni; `stock_total` KDV hariç stok matrahıdır, borç değildir) ve vade.
   * `due_basis` son düzenlenen alandır (gün veya tarih); diğeri fatura tarihinden türetilmiş olarak saklanır.
   */
  payableTotal:text("payable_total"),
  dueBasis:text("due_basis",{enum:["days","date"]}),
  dueDays:integer("due_days"),
  dueDate:text("due_date"),
  /** Faturayla birlikte girilen ödeme (#148, JSON). Yalnız taslakta durur; kesinleşince cari ödemeye dönüşür ve silinir. */
  paymentDraft:text("payment_draft"),
  createdAt:integer("created_at").notNull(),
  updatedAt:integer("updated_at").notNull(),
  postedAt:integer("posted_at"),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("purchase_invoices_posted").on(t.owner,t.supplierId,t.invoiceKey).where(sql`status = 'posted'`),
  uniqueIndex("purchase_invoices_external").on(t.owner,t.externalSource,t.externalRef).where(sql`external_ref IS NOT NULL`),
  index("purchase_invoices_status").on(t.owner,t.status,t.updatedAt),
]);

/**
 * Fatura satırı (#114). Faturadaki ad/kod/birim saklanır. Eşleşme: `product_id` (mevcut kart) veya `new_product` (JSON;
 * kart stok onayında açılır). `link_movement`: aynı ürün/adet/tutardaki önceki elle stok girişine bağlama (ikinci giriş
 * yazılmaz). Onayda `movement_id` stok hareketini gösterir; bir hareket yalnız bir satıra bağlanır.
 */
export const purchaseLines = sqliteTable("purchase_lines", {
  owner:text("owner").notNull(),
  invoiceId:text("invoice_id").notNull(),
  id:text("id").notNull(),
  position:integer("position").notNull(),
  docName:text("doc_name").notNull(),
  docCode:text("doc_code").notNull().default(""),
  docUnit:text("doc_unit").notNull().default(""),
  units:integer("units"),
  total:text("total_minor"),
  productId:text("product_id"),
  newProduct:text("new_product"),
  linkMovement:text("link_movement"),
  movementId:text("movement_id"),
  review:text("review").notNull().default("[]"),
  externalRef:text("external_ref"),
}, t=>[
  primaryKey({columns:[t.owner,t.invoiceId,t.id]}),
  uniqueIndex("purchase_lines_movement").on(t.owner,t.movementId).where(sql`movement_id IS NOT NULL`),
  index("purchase_lines_product").on(t.owner,t.productId),
]);

/**
 * İşlenmiş faturanın vade/ödenecek toplam düzeltmesi (#137): kim, ne zaman, önce ve sonra (JSON) ve neden. Kayıt silinmez.
 */
export const purchaseTermChanges = sqliteTable("purchase_term_changes", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  invoiceId:text("invoice_id").notNull(),
  at:integer("at").notNull(),
  actor:text("actor").notNull(),
  before:text("before").notNull(),
  after:text("after").notNull(),
  reason:text("reason").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  index("purchase_term_changes_invoice").on(t.owner,t.invoiceId,t.at),
]);

/**
 * Satıcı ödemesi (#137): gerçekleşmiş ödeme (tarih, tutar, para birimi, yöntem). `request_hash` aynı kimlikli tekrarın aynı
 * içerik olduğunu doğrular. Hatalı kayıt silinmez; `reverses` dolu satır o ödemenin ters kaydıdır ve bir ödeme yalnız bir kez
 * ters kayıtla düzeltilir. Tutarlar kuruş metni.
 */
export const supplierPayments = sqliteTable("supplier_payments", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  requestHash:text("request_hash").notNull(),
  supplierId:text("supplier_id").notNull(),
  currency:text("currency").notNull(),
  amount:text("amount").notNull(),
  method:text("method",{enum:["card","cash","transfer"]}).notNull(),
  paidOn:text("paid_on").notNull(),
  note:text("note").notNull().default(""),
  reference:text("reference").notNull().default(""),
  reverses:text("reverses"),
  createdAt:integer("created_at").notNull(),
  actor:text("actor").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("supplier_payments_reverses").on(t.owner,t.reverses).where(sql`reverses IS NOT NULL`),
  index("supplier_payments_supplier").on(t.owner,t.supplierId,t.paidOn),
]);

/**
 * Tedarikçi iadeleri (#147). `goods`: mal iadesi, borçtan düşer (yöntem istenmez); `refund`: tedarikçinin gerçekten geri ödediği
 * para (yöntem zorunlu). İkisi ayrı harekettir. Fatura veya ödeme bağı isteğe bağlıdır. Kayıt silinmez; hata tek ters kayıtla
 * (`reverses`) düzeltilir. Stok hareketi üretmez.
 */
export const supplierReturns = sqliteTable("supplier_returns", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  requestHash:text("request_hash").notNull(),
  supplierId:text("supplier_id").notNull(),
  kind:text("kind",{enum:["goods","refund"]}).notNull(),
  currency:text("currency").notNull(),
  amount:text("amount").notNull(),
  method:text("method",{enum:["card","cash","transfer"]}),
  returnedOn:text("returned_on").notNull(),
  note:text("note").notNull().default(""),
  reference:text("reference").notNull().default(""),
  invoiceId:text("invoice_id"),
  paymentId:text("payment_id"),
  reverses:text("reverses"),
  createdAt:integer("created_at").notNull(),
  actor:text("actor").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("supplier_returns_reverses").on(t.owner,t.reverses).where(sql`reverses IS NOT NULL`),
  index("supplier_returns_supplier").on(t.owner,t.supplierId,t.returnedOn),
]);

/** Ödemenin faturaya dağıtımı (#137): tam veya kısmi; dağıtılmayan kısım avanstır. */
export const paymentAllocations = sqliteTable("payment_allocations", {
  owner:text("owner").notNull(),
  paymentId:text("payment_id").notNull(),
  invoiceId:text("invoice_id").notNull(),
  amount:text("amount").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.paymentId,t.invoiceId]}),
  index("payment_allocations_invoice").on(t.owner,t.invoiceId),
]);

/** Tedarikçi ürün eşleşmesi (#114): stoğa dahil edilen satırın faturadaki kodu/adı → panel ürünü. Okuma önerisinde öncelikli. */
export const supplierProductMatches = sqliteTable("supplier_product_matches", {
  owner:text("owner").notNull(),
  supplierId:text("supplier_id").notNull(),
  docKey:text("doc_key").notNull(),
  productId:text("product_id").notNull(),
  confirmedAt:integer("confirmed_at").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.supplierId,t.docKey]}),
]);

/** Temizlenecek satın alma belgeleri (#114): yarım kalan veya yerine yenisi geçen R2 anahtarları (#104 ile aynı kural). */
export const purchaseFileCleanup = sqliteTable("purchase_file_cleanup", {
  key:text("key").primaryKey(),
  owner:text("owner").notNull(),
  reason:text("reason",{enum:["pending","replaced"]}).notNull(),
  createdAt:integer("created_at").notNull(),
});

// ── Ürün yapısı (#118) ─────────────────────────────────────────────────────────────────────────────────────────
// Oturum sahibine özel kategori ağacı, alan tanımları, izinli seçenekler, satış birimleri, modeller ve fiziki karta bağlı
// SKU sınıflandırması. Kart kimliği, SKU kodu, bakiye ve hareketler `direct_products` / `stock_*` tablolarında kalır; burada
// yalnız sınıflandırma tutulur. `active=0`: pasif; yeni seçimlerde çıkmaz, eski kayıtlarda görünür.

/** Kategori düğümü: `main` ana grup, `group` mal grubu, `external` harici mal grubu. Kodlar metin (baştaki sıfırlar korunur). */
export const productNodes = sqliteTable("product_nodes", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  level:text("level",{enum:["main","group","external"]}).notNull(),
  parentId:text("parent_id"),
  code:text("code").notNull(),
  name:text("name").notNull(),
  /** Şablondaki sınıf (örn. KL_KESICI) ve varyant ekseni notu; yalnız referans. */
  classCode:text("class_code").notNull().default(""),
  axisNote:text("axis_note").notNull().default(""),
  sort:integer("sort").notNull().default(0),
  active:integer("active").notNull().default(1),
  revision:text("revision").notNull(),
  createdAt:integer("created_at").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("product_nodes_code").on(t.owner,t.level,t.code),
  index("product_nodes_parent").on(t.owner,t.parentId),
]);

/**
 * Alan tanımı. Kapsam ana grupsa model özelliğidir; harici mal grubuysa varyant eksenidir (SKU anahtarına girer).
 * `kind`: number (sayısal ölçü + birim), option (izinli seçenek), bool (evet/hayır), text (metin).
 * `showWhen`: görünme koşulu (satış birimi kodları veya başka bir seçenek alanının seçenekleri).
 */
export const productFields = sqliteTable("product_fields", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  scopeId:text("scope_id").notNull(),
  label:text("label").notNull(),
  labelKey:text("label_key").notNull(),
  kind:text("kind",{enum:["number","option","bool","text"]}).notNull(),
  unit:text("unit").notNull().default(""),
  required:integer("required").notNull().default(0),
  showWhen:text("show_when"),
  sort:integer("sort").notNull().default(0),
  active:integer("active").notNull().default(1),
  revision:text("revision").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("product_fields_label").on(t.owner,t.scopeId,t.labelKey),
]);

export const productOptions = sqliteTable("product_options", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  fieldId:text("field_id").notNull(),
  label:text("label").notNull(),
  labelKey:text("label_key").notNull(),
  sort:integer("sort").notNull().default(0),
  active:integer("active").notNull().default(1),
  revision:text("revision").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("product_options_label").on(t.owner,t.fieldId,t.labelKey),
]);

/** Satış birimi (ADT, PAK…). `packaged=1`: birim içeriği (kaç adet) zorunlu ve SKU'yu ayırır. Kesirli miktar yok. */
export const productUnits = sqliteTable("product_units", {
  owner:text("owner").notNull(),
  code:text("code").notNull(),
  name:text("name").notNull(),
  packaged:integer("packaged").notNull().default(0),
  sort:integer("sort").notNull().default(0),
  active:integer("active").notNull().default(1),
  revision:text("revision").notNull(),
}, t=>[primaryKey({columns:[t.owner,t.code]})]);

export const productModels = sqliteTable("product_models", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  nodeId:text("node_id").notNull(),
  code:text("code").notNull(),
  name:text("name").notNull(),
  /** Ana grup alanlarının değerleri (alan kimliği → değer). */
  attrs:text("attrs").notNull().default("{}"),
  sort:integer("sort").notNull().default(0),
  active:integer("active").notNull().default(1),
  revision:text("revision").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("product_models_code").on(t.owner,t.code),
  index("product_models_node").on(t.owner,t.nodeId),
]);

/**
 * Fiziki kartın sınıflandırması: kart başına tek satır. Aynı model + normalleştirilmiş varyant anahtarı + satış birimi +
 * içerik (paketsiz birimde 0) tek karta aittir (`product_skus_combo`); eşzamanlı ikinci kayıt bu kuralla reddedilir.
 * `status=review`: tanım değişikliğinden sonra anlamı belirsizleşti, kullanıcı incelemesi bekliyor.
 */
export const productSkus = sqliteTable("product_skus", {
  owner:text("owner").notNull(),
  productId:text("product_id").notNull(),
  modelId:text("model_id").notNull(),
  variantKey:text("variant_key").notNull(),
  values:text("axis_values").notNull().default("{}"),
  unit:text("unit").notNull(),
  content:integer("content").notNull().default(0),
  status:text("status",{enum:["ok","review"]}).notNull().default("ok"),
  revision:text("revision").notNull(),
  createdAt:integer("created_at").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.productId]}),
  uniqueIndex("product_skus_combo").on(t.owner,t.modelId,t.variantKey,t.unit,t.content),
  index("product_skus_model").on(t.owner,t.modelId),
]);

/** Yüklenen kategori şablonu sürümleri (yükleme zamanı; tekrar yükleme ağacı çoğaltmaz). */
export const productTemplates = sqliteTable("product_templates", {
  owner:text("owner").notNull(),
  template:text("template").notNull(),
  version:text("version").notNull(),
  loadedAt:integer("loaded_at").notNull(),
}, t=>[primaryKey({columns:[t.owner,t.template,t.version]})]);

/**
 * Ürün yapısı sürümü (#118 inceleme): sahibin yapısına yapılan her yazma bu satırı yeni revizyona taşır. Yazma batch'i,
 * planın okunduğu revizyonu koşul olarak bekler; arada başka bir yazma (seçenek silme, pasife alma, yeni SKU) olduysa bütün
 * batch geri alınır ve kullanıcı yeniden önizler.
 */
export const productStructureState = sqliteTable("product_structure_state", {
  owner:text("owner").primaryKey(),
  revision:text("revision").notNull(),
});

/**
 * Ekip üyeliği (#127). `owner`: verinin ait olduğu çalışma alanı sahibinin kimliği (mevcut hesap kapsamlı satırların `owner`
 * değeri; anahtarlar değişmez). `email` küçük harfe indirilmiş ve kırpılmış adres; aynı çalışma alanında tektir. `userId`:
 * davet, bu adresle doğrulanmış ilk girişte bu Sites kimliğine bağlanır; bir kimlik en çok bir üyeliğe bağlanır (tekil indeks).
 * `status`: invited (bağlanmadı) / active / disabled (erişimi kapalı; sonraki her istek reddedilir). `permissions`: sekme →
 * none/view/write (JSON). Yetki değişiklikleri `revision` ile koşullanır; eski revizyonla yazma 409 döner.
 */
export const workspaceMembers = sqliteTable("workspace_members", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  email:text("email").notNull(),
  userId:text("user_id"),
  status:text("status",{enum:["invited","active","disabled"]}).notNull(),
  permissions:text("permissions").notNull().default("{}"),
  revision:text("revision").notNull(),
  createdAt:integer("created_at").notNull(),
  createdBy:text("created_by").notNull(),
  updatedAt:integer("updated_at").notNull(),
  updatedBy:text("updated_by").notNull(),
  activatedAt:integer("activated_at"),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  uniqueIndex("workspace_members_email").on(t.owner,t.email),
  uniqueIndex("workspace_members_user").on(t.userId),
  index("workspace_members_invite").on(t.email,t.status),
]);

/** Üyelik ve yetki değişikliği kaydı (#127): kim (`actor`, `actorEmail`), ne zaman, hangi işlem; önceki ve sonraki durum JSON. */
export const workspaceMemberEvents = sqliteTable("workspace_member_events", {
  owner:text("owner").notNull(),
  id:text("id").notNull(),
  memberId:text("member_id").notNull(),
  actor:text("actor").notNull(),
  actorEmail:text("actor_email").notNull(),
  at:integer("at").notNull(),
  action:text("action",{enum:["invite","permissions","disable","enable","activate"]}).notNull(),
  before:text("before"),
  after:text("after").notNull(),
}, t=>[
  primaryKey({columns:[t.owner,t.id]}),
  index("workspace_member_events_member").on(t.owner,t.memberId,t.at),
]);

/**
 * Shopify ilan başlığı işlemleri (#120): istek kimliği başına bir kayıt. Tekrar güvenliği: aynı istek kimliği önceki sonucu
 * döner; yeni taslak oluşturmada (`kind = create`) aynı mağaza + kart için çözülmemiş (`sending`, `uncertain`, `partial`)
 * kayıt varken ikinci gönderim yapılmaz (`listing_title_ops_open` kısmi tekil indeks). Belirsiz yanıt, taslağın kararlı
 * adresi (`handle`) ile Shopify'dan doğrulanır. Stok defteri, maliyet ve fiyat tablolarına yazılmaz.
 */
export const listingTitleOps = sqliteTable("listing_title_ops", {
  owner:text("owner").notNull(),
  requestId:text("request_id").notNull(),
  kind:text("kind",{enum:["update","create"]}).notNull(),
  channel:text("channel",{enum:["shopify"]}).notNull(),
  account:text("account").notNull(),
  productId:text("product_id").notNull(),
  sku:text("sku").notNull(),
  handle:text("handle"),
  oldTitle:text("old_title"),
  newTitle:text("new_title").notNull(),
  shopifyProductId:text("shopify_product_id"),
  shopifyVariantId:text("shopify_variant_id"),
  state:text("state",{enum:["sending","uncertain","partial","done","failed"]}).notNull(),
  message:text("message"),
  createdAt:integer("created_at").notNull(),
  updatedAt:integer("updated_at").notNull(),
  /**
   * #120 inceleme 7864932475: taslak işleminin o an sahibi olan isteğin kimliği. Gönderim, tamamlama ve kapatma önce bu alanı
   * koşullu geçişle alır; sonraki her durum değişikliği aynı sahiplik koşuluyla yazılır (sahipliği kaybeden istek ilerletemez).
   */
  claim:text("claim"),
  /** Kayıtlı Shopify ürünü ilk kez bulunamadığı an; kapatma için ikinci bir boş okuma ve bekleme gerekir. */
  missingSince:integer("missing_since"),
}, t=>[
  primaryKey({columns:[t.owner,t.requestId]}),
  uniqueIndex("listing_title_ops_open").on(t.owner,t.channel,t.account,t.productId)
    .where(sql`${t.kind}='create' AND ${t.state} IN ('sending','uncertain','partial')`),
  index("listing_title_ops_product").on(t.owner,t.productId,t.updatedAt),
  // #120 inceleme 7864670778: aynı Shopify ürününe yazılan başlık güncellemeleri sıralanır (yazım sürerken ikinci yazım yok).
  uniqueIndex("listing_title_ops_writing").on(t.owner,t.channel,t.account,t.shopifyProductId)
    .where(sql`${t.kind}='update' AND ${t.state}='sending'`),
]);
