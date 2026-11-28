PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_review_log` (
	`id` text NOT NULL,
	`user_id` text NOT NULL,
	`entity_id` text NOT NULL,
	`card_type` text NOT NULL,
	`rating` integer NOT NULL,
	`prev_state` integer NOT NULL,
	`reviewed_at` integer NOT NULL,
	`duration_ms` integer,
	`answer` text,
	`correct` integer,
	`source` text DEFAULT 'app' NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_review_log`("id", "user_id", "entity_id", "card_type", "rating", "prev_state", "reviewed_at", "duration_ms", "answer", "correct", "source") SELECT "id", "user_id", "entity_id", "card_type", "rating", "prev_state", "reviewed_at", "duration_ms", "answer", "correct", "source" FROM `review_log`;--> statement-breakpoint
DROP TABLE `review_log`;--> statement-breakpoint
ALTER TABLE `__new_review_log` RENAME TO `review_log`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `review_user_time_idx` ON `review_log` (`user_id`,`reviewed_at`);