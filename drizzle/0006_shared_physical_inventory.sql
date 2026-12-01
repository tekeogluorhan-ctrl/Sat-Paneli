CREATE TABLE `shop_stock_sales` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`order_number` text NOT NULL,
	`product_id` text NOT NULL,
	`units` integer NOT NULL,
	PRIMARY KEY(`owner`, `channel`, `account`, `order_number`, `product_id`)
);
--> statement-breakpoint
CREATE INDEX `shop_stock_sales_product` ON `shop_stock_sales` (`owner`,`product_id`);--> statement-breakpoint
ALTER TABLE `direct_products` ADD `counted_at` integer;