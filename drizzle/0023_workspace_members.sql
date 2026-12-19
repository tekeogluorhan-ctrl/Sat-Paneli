CREATE TABLE `workspace_member_events` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`member_id` text NOT NULL,
	`actor` text NOT NULL,
	`actor_email` text NOT NULL,
	`at` integer NOT NULL,
	`action` text NOT NULL,
	`before` text,
	`after` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE INDEX `workspace_member_events_member` ON `workspace_member_events` (`owner`,`member_id`,`at`);--> statement-breakpoint
CREATE TABLE `workspace_members` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`email` text NOT NULL,
	`user_id` text,
	`status` text NOT NULL,
	`permissions` text DEFAULT '{}' NOT NULL,
	`revision` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	`activated_at` integer,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_members_email` ON `workspace_members` (`owner`,`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_members_user` ON `workspace_members` (`user_id`);--> statement-breakpoint
CREATE INDEX `workspace_members_invite` ON `workspace_members` (`email`,`status`);