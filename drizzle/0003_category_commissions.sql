CREATE TABLE `commission_categories` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`product_id` text NOT NULL,
	`category_id` text NOT NULL,
	`category_name` text NOT NULL,
	PRIMARY KEY(`owner`, `channel`, `account`, `product_id`)
);
--> statement-breakpoint
CREATE TABLE `commission_facts` (
	`owner` text NOT NULL,
	`line_key` text NOT NULL,
	`order_at` integer NOT NULL,
	`rule_id` text,
	`verified_minor` integer,
	`verified_snapshot` text,
	`reference` text,
	`revision` text,
	PRIMARY KEY(`owner`, `line_key`)
);
--> statement-breakpoint
CREATE INDEX `commission_facts_period` ON `commission_facts` (`owner`,`order_at`);--> statement-breakpoint
CREATE TABLE `commission_rules` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`revision` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`category_id` text NOT NULL,
	`category_name` text NOT NULL,
	`currency` text NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer,
	`minimum_minor` integer NOT NULL,
	`maximum_minor` integer,
	`basis` text NOT NULL,
	`rate_bp` integer NOT NULL,
	`included_vat_bp` integer NOT NULL,
	`note` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE INDEX `commission_rule_selection` ON `commission_rules` (`owner`,`channel`,`account`,`category_id`,`currency`,`starts_at`);