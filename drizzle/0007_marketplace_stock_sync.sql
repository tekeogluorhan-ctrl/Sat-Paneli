CREATE TABLE `stock_sync_runs` (
	`owner` text PRIMARY KEY NOT NULL,
	`lease` text,
	`lease_until` integer NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer
);
--> statement-breakpoint
CREATE TABLE `stock_sync_stores` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`state` text NOT NULL,
	`detail` text NOT NULL,
	`updated_at` integer NOT NULL,
	`retry_at` integer NOT NULL,
	`batch` text,
	PRIMARY KEY(`owner`, `channel`, `account`)
);
