CREATE TABLE `purchase_file_cleanup` (
	`key` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `purchase_invoices` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`revision` text NOT NULL,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`platform` text,
	`supplier_id` text,
	`invoice_no` text DEFAULT '' NOT NULL,
	`invoice_key` text DEFAULT '' NOT NULL,
	`invoice_date` text,
	`purchase_date` text,
	`delivered_date` text,
	`currency` text DEFAULT 'TRY' NOT NULL,
	`stock_total` text,
	`waybill_no` text,
	`waybill_date` text,
	`file_key` text,
	`file_name` text,
	`file_size` integer,
	`file_sha` text,
	`waybill_key` text,
	`waybill_name` text,
	`waybill_size` integer,
	`external_source` text,
	`external_ref` text,
	`review` text DEFAULT '[]' NOT NULL,
	`read_json` text,
	`read_sha` text,
	`read_at` integer,
	`read_ack` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`posted_at` integer,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_invoices_posted` ON `purchase_invoices` (`owner`,`supplier_id`,`invoice_key`) WHERE status = 'posted';--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_invoices_external` ON `purchase_invoices` (`owner`,`external_source`,`external_ref`) WHERE external_ref IS NOT NULL;--> statement-breakpoint
CREATE INDEX `purchase_invoices_status` ON `purchase_invoices` (`owner`,`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `purchase_lines` (
	`owner` text NOT NULL,
	`invoice_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`doc_name` text NOT NULL,
	`doc_code` text DEFAULT '' NOT NULL,
	`doc_unit` text DEFAULT '' NOT NULL,
	`units` integer,
	`total_minor` text,
	`product_id` text,
	`new_product` text,
	`link_movement` text,
	`movement_id` text,
	`review` text DEFAULT '[]' NOT NULL,
	`external_ref` text,
	PRIMARY KEY(`owner`, `invoice_id`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_lines_movement` ON `purchase_lines` (`owner`,`movement_id`) WHERE movement_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `purchase_lines_product` ON `purchase_lines` (`owner`,`product_id`);--> statement-breakpoint
CREATE TABLE `supplier_product_matches` (
	`owner` text NOT NULL,
	`supplier_id` text NOT NULL,
	`doc_key` text NOT NULL,
	`product_id` text NOT NULL,
	`confirmed_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `supplier_id`, `doc_key`)
);
--> statement-breakpoint
CREATE TABLE `suppliers` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`tax_no` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `suppliers_name` ON `suppliers` (`owner`,`name_key`);--> statement-breakpoint
ALTER TABLE `direct_products` ADD `variant` text DEFAULT '' NOT NULL;