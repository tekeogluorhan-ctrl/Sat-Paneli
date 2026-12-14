CREATE TABLE `product_fields` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`scope_id` text NOT NULL,
	`label` text NOT NULL,
	`label_key` text NOT NULL,
	`kind` text NOT NULL,
	`unit` text DEFAULT '' NOT NULL,
	`required` integer DEFAULT 0 NOT NULL,
	`show_when` text,
	`sort` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`revision` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_fields_label` ON `product_fields` (`owner`,`scope_id`,`label_key`);--> statement-breakpoint
CREATE TABLE `product_models` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`node_id` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`attrs` text DEFAULT '{}' NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`revision` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_models_code` ON `product_models` (`owner`,`code`);--> statement-breakpoint
CREATE INDEX `product_models_node` ON `product_models` (`owner`,`node_id`);--> statement-breakpoint
CREATE TABLE `product_nodes` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`level` text NOT NULL,
	`parent_id` text,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`class_code` text DEFAULT '' NOT NULL,
	`axis_note` text DEFAULT '' NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`revision` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_nodes_code` ON `product_nodes` (`owner`,`level`,`code`);--> statement-breakpoint
CREATE INDEX `product_nodes_parent` ON `product_nodes` (`owner`,`parent_id`);--> statement-breakpoint
CREATE TABLE `product_options` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`field_id` text NOT NULL,
	`label` text NOT NULL,
	`label_key` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`revision` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_options_label` ON `product_options` (`owner`,`field_id`,`label_key`);--> statement-breakpoint
CREATE TABLE `product_skus` (
	`owner` text NOT NULL,
	`product_id` text NOT NULL,
	`model_id` text NOT NULL,
	`variant_key` text NOT NULL,
	`axis_values` text DEFAULT '{}' NOT NULL,
	`unit` text NOT NULL,
	`content` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'ok' NOT NULL,
	`revision` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `product_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_skus_combo` ON `product_skus` (`owner`,`model_id`,`variant_key`,`unit`,`content`);--> statement-breakpoint
CREATE INDEX `product_skus_model` ON `product_skus` (`owner`,`model_id`);--> statement-breakpoint
CREATE TABLE `product_templates` (
	`owner` text NOT NULL,
	`template` text NOT NULL,
	`version` text NOT NULL,
	`loaded_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `template`, `version`)
);
--> statement-breakpoint
CREATE TABLE `product_units` (
	`owner` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`packaged` integer DEFAULT 0 NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`revision` text NOT NULL,
	PRIMARY KEY(`owner`, `code`)
);
