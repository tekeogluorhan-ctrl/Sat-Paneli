CREATE TABLE `stock_balances` (
	`owner` text NOT NULL,
	`product_id` text NOT NULL,
	`units` integer NOT NULL,
	`value_minor` text,
	`cost_state` text NOT NULL,
	`revision` text NOT NULL,
	`seq` integer NOT NULL,
	`cutover_at` integer NOT NULL,
	`valued_since` integer,
	`received_mark` integer DEFAULT 0 NOT NULL,
	`direct_mark` integer DEFAULT 0 NOT NULL,
	`cancel_mark` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`owner`, `product_id`)
);
--> statement-breakpoint
CREATE TABLE `stock_movements` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`product_id` text NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`recorded_at` integer NOT NULL,
	`units` integer NOT NULL,
	`value_minor` text,
	`cost_minor` text,
	`cost_state` text,
	`reason` text,
	`source_type` text NOT NULL,
	`source_channel` text,
	`source_account` text,
	`source_ref` text,
	`lines` text,
	`reverses` text,
	`op_key` text NOT NULL,
	`request_hash` text NOT NULL,
	`units_after` integer NOT NULL,
	`value_after` text,
	`state_after` text NOT NULL,
	`note` text,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stock_movements_seq` ON `stock_movements` (`owner`,`product_id`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `stock_movements_op` ON `stock_movements` (`owner`,`op_key`);--> statement-breakpoint
CREATE INDEX `stock_movements_source` ON `stock_movements` (`owner`,`source_type`,`source_ref`);--> statement-breakpoint
CREATE TABLE `stock_write_guard` (
	`ok` integer NOT NULL,
	CONSTRAINT "stock_write_guard_ok" CHECK("stock_write_guard"."ok" = 1)
);
--> statement-breakpoint
ALTER TABLE `shop_stock_sales` ADD `ledger_units` integer;--> statement-breakpoint
-- #112 açılış geçişi. Tekrar çalıştırılabilir (yukarıdaki şema ifadeleri hariç): yalnız bakiyesi olmayan kartlar açılır.
-- 1) Açılacak kartların pazaryeri tüketimi deftere aktarılmış sayılır (açılış eski hesapla bu adedi içerir). Bakiyesi olan kartın
--    satırlarına dokunulmaz: migration sonrası eski sürümün yazdığı fark yeni kodda ayrıca deftere aktarılır.
UPDATE `shop_stock_sales` SET `ledger_units`=`units`
WHERE `ledger_units` IS NULL AND NOT EXISTS (SELECT 1 FROM `stock_balances` AS b WHERE b.owner=shop_stock_sales.owner AND b.product_id=shop_stock_sales.product_id);
--> statement-breakpoint
-- 2) Her fiziki kart için eski hesapla (alınan − doğrudan satış − pazaryeri tüketimi; stoğa dönüşlü iptal hariç) mutabık net adet.
--    Pozitif adette kayıtlı birim maliyet varsa değer = adet × birim maliyet ("Eski kayıttan açılış"); yoksa maliyet bekler. Sıfır
--    adet temiz başlar; eksi adet (açık) maliyet bekler. Kesim işaretleri: alınan adet ve bu anın en büyük satış/iptal rowid'i.
INSERT INTO `stock_balances` (`owner`,`product_id`,`units`,`value_minor`,`cost_state`,`revision`,`seq`,`cutover_at`,`valued_since`,
  `received_mark`,`direct_mark`,`cancel_mark`)
WITH direct_usage AS (
  SELECT sale.owner AS owner, COALESCE(json_extract(line.value,'$.physicalProductId'),
    CASE WHEN sale.source_channel='manual' THEN json_extract(line.value,'$.productId') END) AS product_id,
    SUM(json_extract(line.value,'$.units')) AS units
  FROM direct_sales AS sale, json_each(sale.lines) AS line
  WHERE NOT EXISTS (SELECT 1 FROM direct_sale_cancellations AS c WHERE c.owner=sale.owner AND c.sale_id=sale.id AND c.restock=1)
  GROUP BY 1,2
), shop_usage AS (
  SELECT owner, product_id, SUM(units) AS units FROM shop_stock_sales GROUP BY 1,2
), legacy AS (
  SELECT p.owner, p.id, p.cost_minor, p.received_units AS received, p.received_units-COALESCE(d.units,0)-COALESCE(s.units,0) AS units,
    lower(hex(randomblob(16))) AS h, CAST(strftime('%s','now') AS INTEGER)*1000 AS now,
    (SELECT COALESCE(MAX(rowid),0) FROM direct_sales) AS direct_mark, (SELECT COALESCE(MAX(rowid),0) FROM direct_sale_cancellations) AS cancel_mark
  FROM direct_products AS p
  LEFT JOIN direct_usage AS d ON d.owner=p.owner AND d.product_id=p.id
  LEFT JOIN shop_usage AS s ON s.owner=p.owner AND s.product_id=p.id
)
SELECT owner, id, units,
  CASE WHEN units=0 THEN '0' WHEN units>0 AND cost_minor IS NOT NULL THEN CAST(units*cost_minor AS TEXT) END,
  CASE WHEN units=0 OR (units>0 AND cost_minor IS NOT NULL) THEN 'known' ELSE 'unknown' END,
  substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12),
  1, now, CASE WHEN units=0 OR (units>0 AND cost_minor IS NOT NULL) THEN now END, received, direct_mark, cancel_mark
FROM legacy WHERE true
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- 3) Kart başına tek açılış hareketi (op_key).
INSERT INTO `stock_movements` (`owner`,`id`,`product_id`,`seq`,`kind`,`occurred_at`,`recorded_at`,`units`,`value_minor`,`cost_minor`,
  `cost_state`,`reason`,`source_type`,`source_channel`,`source_account`,`source_ref`,`lines`,`reverses`,`op_key`,`request_hash`,
  `units_after`,`value_after`,`state_after`,`note`)
SELECT b.owner, substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12), b.product_id, 1,
  'opening', b.cutover_at, b.cutover_at, b.units, b.value_minor, NULL, NULL,
  CASE WHEN b.cost_state='unknown' THEN CASE WHEN b.units<0 THEN 'shortage' ELSE 'unknown-cost' END END,
  'migration', NULL, NULL, NULL, NULL, NULL, 'opening:'||b.product_id, '', b.units, b.value_minor, b.cost_state,
  json_object('legacy',1,'receivedUnits',p.received_units,'unitCost',p.cost_minor)
FROM (SELECT *, lower(hex(randomblob(16))) AS h FROM stock_balances WHERE seq=1) AS b
JOIN direct_products AS p ON p.owner=b.owner AND p.id=b.product_id
WHERE NOT EXISTS (SELECT 1 FROM stock_movements AS m WHERE m.owner=b.owner AND m.product_id=b.product_id)
ON CONFLICT DO NOTHING;
