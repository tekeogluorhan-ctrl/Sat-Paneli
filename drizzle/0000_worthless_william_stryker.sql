CREATE TABLE `channels` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`label` text NOT NULL,
	`secret` text NOT NULL,
	`snapshot` text NOT NULL,
	`synced_at` integer NOT NULL,
	`revision` text NOT NULL,
	`error` text,
	PRIMARY KEY(`owner`, `channel`)
);
