CREATE TABLE `listing_title_ops` (
	`owner` text NOT NULL,
	`request_id` text NOT NULL,
	`kind` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`product_id` text NOT NULL,
	`sku` text NOT NULL,
	`handle` text,
	`old_title` text,
	`new_title` text NOT NULL,
	`shopify_product_id` text,
	`shopify_variant_id` text,
	`state` text NOT NULL,
	`message` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `request_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `listing_title_ops_open` ON `listing_title_ops` (`owner`,`channel`,`account`,`product_id`) WHERE "listing_title_ops"."kind"='create' AND "listing_title_ops"."state" IN ('sending','uncertain','partial');--> statement-breakpoint
CREATE INDEX `listing_title_ops_product` ON `listing_title_ops` (`owner`,`product_id`,`updated_at`);