ALTER TABLE "DiscountAttempt" RENAME TO "RateLimit";--> statement-breakpoint
ALTER TABLE "RateLimit" RENAME CONSTRAINT "DiscountAttempt_count_check" TO "RateLimit_count_check";--> statement-breakpoint
ALTER INDEX "DiscountAttempt_resetAt_idx" RENAME TO "RateLimit_resetAt_idx";--> statement-breakpoint
ALTER INDEX "DiscountAttempt_pkey" RENAME TO "RateLimit_pkey";