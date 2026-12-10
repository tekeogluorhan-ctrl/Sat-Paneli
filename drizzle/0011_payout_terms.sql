CREATE TABLE `payout_terms` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`days` integer NOT NULL,
	`revision` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `channel`, `account`)
);
