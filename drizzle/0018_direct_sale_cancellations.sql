CREATE TABLE `direct_sale_cancellations` (
	`owner` text NOT NULL,
	`sale_id` text NOT NULL,
	`reason` text NOT NULL,
	`restock` integer NOT NULL,
	`cancelled_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `sale_id`)
);
