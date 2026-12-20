CREATE TABLE `payment_allocations` (
	`owner` text NOT NULL,
	`payment_id` text NOT NULL,
	`invoice_id` text NOT NULL,
	`amount` text NOT NULL,
	PRIMARY KEY(`owner`, `payment_id`, `invoice_id`)
);
--> statement-breakpoint
CREATE INDEX `payment_allocations_invoice` ON `payment_allocations` (`owner`,`invoice_id`);--> statement-breakpoint
CREATE TABLE `purchase_term_changes` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`invoice_id` text NOT NULL,
	`at` integer NOT NULL,
	`actor` text NOT NULL,
	`before` text NOT NULL,
	`after` text NOT NULL,
	`reason` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE INDEX `purchase_term_changes_invoice` ON `purchase_term_changes` (`owner`,`invoice_id`,`at`);--> statement-breakpoint
CREATE TABLE `supplier_payments` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`request_hash` text NOT NULL,
	`supplier_id` text NOT NULL,
	`currency` text NOT NULL,
	`amount` text NOT NULL,
	`method` text NOT NULL,
	`paid_on` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`reference` text DEFAULT '' NOT NULL,
	`reverses` text,
	`created_at` integer NOT NULL,
	`actor` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `supplier_payments_reverses` ON `supplier_payments` (`owner`,`reverses`) WHERE reverses IS NOT NULL;--> statement-breakpoint
CREATE INDEX `supplier_payments_supplier` ON `supplier_payments` (`owner`,`supplier_id`,`paid_on`);--> statement-breakpoint
ALTER TABLE `purchase_invoices` ADD `payable_total` text;--> statement-breakpoint
ALTER TABLE `purchase_invoices` ADD `due_basis` text;--> statement-breakpoint
ALTER TABLE `purchase_invoices` ADD `due_days` integer;--> statement-breakpoint
ALTER TABLE `purchase_invoices` ADD `due_date` text;--> statement-breakpoint
ALTER TABLE `suppliers` ADD `phone` text;--> statement-breakpoint
ALTER TABLE `suppliers` ADD `email` text;--> statement-breakpoint
ALTER TABLE `suppliers` ADD `note` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `suppliers` ADD `due_days` integer;--> statement-breakpoint
ALTER TABLE `suppliers` ADD `revision` text;