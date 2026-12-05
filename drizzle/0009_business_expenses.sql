CREATE TABLE `business_expenses` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`revision` text NOT NULL,
	`month` text NOT NULL,
	`category` text NOT NULL,
	`channel` text,
	`account` text,
	`sku` text,
	`currency` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE INDEX `business_expenses_month` ON `business_expenses` (`owner`,`month`);