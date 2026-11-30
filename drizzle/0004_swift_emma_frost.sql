DROP INDEX `product_analyses_channel_sku`;--> statement-breakpoint
ALTER TABLE `product_analyses` ADD `account` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `product_analyses_store_sku` ON `product_analyses` (`owner`,`channel`,`account`,`currency`,`sku`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_channels` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`label` text NOT NULL,
	`secret` text NOT NULL,
	`snapshot` text NOT NULL,
	`synced_at` integer NOT NULL,
	`revision` text NOT NULL,
	`error` text,
	PRIMARY KEY(`owner`, `channel`, `label`)
);
--> statement-breakpoint
INSERT INTO `__new_channels`("owner", "channel", "label", "secret", "snapshot", "synced_at", "revision", "error") SELECT "owner", "channel", "label", "secret", "snapshot", "synced_at", "revision", "error" FROM `channels`;--> statement-breakpoint
DROP TABLE `channels`;--> statement-breakpoint
ALTER TABLE `__new_channels` RENAME TO `channels`;--> statement-breakpoint
PRAGMA foreign_keys=ON;