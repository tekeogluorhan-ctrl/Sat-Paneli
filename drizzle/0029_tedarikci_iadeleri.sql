CREATE TABLE `supplier_returns` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`request_hash` text NOT NULL,
	`supplier_id` text NOT NULL,
	`kind` text NOT NULL,
	`currency` text NOT NULL,
	`amount` text NOT NULL,
	`method` text,
	`returned_on` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`reference` text DEFAULT '' NOT NULL,
	`invoice_id` text,
	`payment_id` text,
	`reverses` text,
	`created_at` integer NOT NULL,
	`actor` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `supplier_returns_reverses` ON `supplier_returns` (`owner`,`reverses`) WHERE reverses IS NOT NULL;--> statement-breakpoint
CREATE INDEX `supplier_returns_supplier` ON `supplier_returns` (`owner`,`supplier_id`,`returned_on`);