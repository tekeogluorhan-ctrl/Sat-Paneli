CREATE TABLE `dispatch_jobs` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`kind` text NOT NULL,
	`order_ref` text NOT NULL,
	`package_ref` text NOT NULL,
	`record_revision` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dispatch_jobs_target` ON `dispatch_jobs` (`owner`,`channel`,`account`,`kind`,`order_ref`,`package_ref`,`record_revision`);--> statement-breakpoint
CREATE TABLE `invoice_file_cleanup` (
	`key` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `order_invoices` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`order_ref` text NOT NULL,
	`invoice_number` text,
	`file_key` text,
	`file_name` text,
	`file_size` integer,
	`file_uploaded_at` integer,
	`revision` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `channel`, `account`, `order_ref`)
);
--> statement-breakpoint
CREATE TABLE `order_packages` (
	`owner` text NOT NULL,
	`channel` text NOT NULL,
	`account` text NOT NULL,
	`order_ref` text NOT NULL,
	`package_ref` text NOT NULL,
	`source` text NOT NULL,
	`delivery` text NOT NULL,
	`carrier` text,
	`tracking_number` text,
	`revision` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `channel`, `account`, `order_ref`, `package_ref`)
);
