CREATE TABLE `market_checks` (
	`owner` text NOT NULL,
	`physical_product_id` text NOT NULL,
	`status` text NOT NULL,
	`started_at` integer NOT NULL,
	`checked_at` integer NOT NULL,
	`query` text NOT NULL,
	`total_minor` integer,
	`price_minor` integer,
	`shipping_minor` integer,
	`seller` text,
	`link` text,
	`note` text,
	PRIMARY KEY(`owner`, `physical_product_id`)
);
