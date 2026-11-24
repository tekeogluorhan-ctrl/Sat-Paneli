CREATE TABLE `product_analyses` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`revision` text NOT NULL,
	`sku` text NOT NULL,
	`name` text NOT NULL,
	`channel` text NOT NULL,
	`currency` text NOT NULL,
	`sale_minor` integer NOT NULL,
	`purchase_minor` integer NOT NULL,
	`shipping_minor` integer NOT NULL,
	`extra_minor` integer NOT NULL,
	`commission_bp` integer NOT NULL,
	`units` integer NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_analyses_channel_sku` ON `product_analyses` (`owner`,`channel`,`currency`,`sku`);