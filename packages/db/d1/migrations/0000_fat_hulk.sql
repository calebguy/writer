CREATE TABLE `chunk` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entry_id` integer NOT NULL,
	`index` integer NOT NULL,
	`content` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`created_at_transaction_id` text,
	FOREIGN KEY (`created_at_transaction_id`) REFERENCES `relay_tx`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chunk_createdAtTransactionId_unique` ON `chunk` (`created_at_transaction_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `entry_index_idx` ON `chunk` (`entry_id`,`index`);--> statement-breakpoint
CREATE TABLE `entry` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`exists` integer NOT NULL,
	`on_chain_id` text,
	`author` text NOT NULL,
	`created_at_hash` text,
	`created_at_block` text,
	`created_at_block_datetime` integer,
	`deleted_at_hash` text,
	`deleted_at_block` text,
	`deleted_at_block_datetime` integer,
	`updated_at_hash` text,
	`updated_at_block` text,
	`updated_at_block_datetime` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`storage_address` text NOT NULL,
	`storage_id` text NOT NULL,
	`created_at_transaction_id` text,
	`deleted_at_transaction_id` text,
	`updated_at_transaction_id` text,
	FOREIGN KEY (`created_at_transaction_id`) REFERENCES `relay_tx`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`deleted_at_transaction_id`) REFERENCES `relay_tx`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_at_transaction_id`) REFERENCES `relay_tx`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entry_createdAtTransactionId_unique` ON `entry` (`created_at_transaction_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `entry_deletedAtTransactionId_unique` ON `entry` (`deleted_at_transaction_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `entry_updatedAtTransactionId_unique` ON `entry` (`updated_at_transaction_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `storage_address_on_chain_id_idx` ON `entry` (`storage_address`,`on_chain_id`);--> statement-breakpoint
CREATE INDEX `storage_address_idx` ON `entry` (`storage_address`);--> statement-breakpoint
CREATE TABLE `ingestor_cursor` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`last_block` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `relay_tx` (
	`id` text PRIMARY KEY NOT NULL,
	`wallet` text,
	`nonce` integer,
	`chain_id` text NOT NULL,
	`block_number` text,
	`hash` text,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`source` text,
	`function_signature` text NOT NULL,
	`args` text NOT NULL,
	`target_address` text,
	`error` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `relay_tx_target_address_idx` ON `relay_tx` (`target_address`);--> statement-breakpoint
CREATE TABLE `saved_entry` (
	`user_address` text NOT NULL,
	`entry_id` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`user_address`, `entry_id`),
	FOREIGN KEY (`entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `saved_entry_user_address_idx` ON `saved_entry` (`user_address`);--> statement-breakpoint
CREATE TABLE `saved_writer` (
	`user_address` text NOT NULL,
	`writer_address` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`user_address`, `writer_address`),
	FOREIGN KEY (`writer_address`) REFERENCES `writer`(`address`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `saved_writer_user_address_idx` ON `saved_writer` (`user_address`);--> statement-breakpoint
CREATE TABLE `user` (
	`address` text PRIMARY KEY NOT NULL,
	`color` text,
	`custom_background_color` text,
	`home_writer_order` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `writer` (
	`address` text PRIMARY KEY NOT NULL,
	`storage_address` text NOT NULL,
	`storage_id` text NOT NULL,
	`public_writable` integer DEFAULT false NOT NULL,
	`legacy_domain` integer DEFAULT true NOT NULL,
	`title` text NOT NULL,
	`admin` text NOT NULL,
	`managers` text NOT NULL,
	`created_at_hash` text,
	`created_at_block` text,
	`created_at_block_datetime` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`transaction_id` text,
	FOREIGN KEY (`transaction_id`) REFERENCES `relay_tx`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `writer_storageAddress_unique` ON `writer` (`storage_address`);--> statement-breakpoint
CREATE UNIQUE INDEX `writer_transactionId_unique` ON `writer` (`transaction_id`);