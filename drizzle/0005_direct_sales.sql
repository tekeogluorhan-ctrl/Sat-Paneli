CREATE TABLE `direct_products` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`revision` text NOT NULL,
	`sku` text NOT NULL,
	`name` text NOT NULL,
	`barcode` text NOT NULL,
	`received_units` integer NOT NULL,
	`sale_minor` integer NOT NULL,
	`cost_minor` integer,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `direct_products_sku` ON `direct_products` (`owner`,`sku`);--> statement-breakpoint
CREATE TABLE `direct_sales` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`request_hash` text NOT NULL,
	`source_channel` text NOT NULL,
	`source_account` text NOT NULL,
	`currency` text NOT NULL,
	`sold_at` integer NOT NULL,
	`lines` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE INDEX `direct_sales_stock_source` ON `direct_sales` (`owner`,`source_channel`,`source_account`);