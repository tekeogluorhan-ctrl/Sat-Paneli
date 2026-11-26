CREATE TABLE `management_entries` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`currency` text NOT NULL,
	`kind` text NOT NULL,
	`entry_key` text NOT NULL,
	`effective` integer NOT NULL,
	`amount_minor` integer NOT NULL,
	`source` text NOT NULL,
	`revision` text NOT NULL,
	PRIMARY KEY(`owner`, `channel`, `account`, `currency`, `kind`, `entry_key`, `effective`)
);
