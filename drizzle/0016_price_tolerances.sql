CREATE TABLE `price_tolerances` (
	`owner` text NOT NULL,
	`physical_product_id` text NOT NULL,
	`lower_bp` integer NOT NULL,
	`upper_bp` integer NOT NULL,
	`revision` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `physical_product_id`)
);
