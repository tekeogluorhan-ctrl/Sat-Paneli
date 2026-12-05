CREATE TABLE `order_history` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`order_id` text NOT NULL,
	`currency` text NOT NULL,
	`ordered_at` integer NOT NULL,
	`status` text NOT NULL,
	`payload` text NOT NULL,
	`seen_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `channel`, `account`, `order_id`)
);
--> statement-breakpoint
CREATE INDEX `order_history_period` ON `order_history` (`owner`,`ordered_at`);--> statement-breakpoint
CREATE TABLE `order_history_windows` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`synced_at` integer NOT NULL,
	`window_start` integer NOT NULL,
	`partial` integer NOT NULL,
	PRIMARY KEY(`owner`, `channel`, `account`, `synced_at`)
);
