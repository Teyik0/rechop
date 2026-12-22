ALTER TABLE "Order" ADD COLUMN "refundedAmount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "disputed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "lostAmount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- A refunded order was refunded in full: partial refunds left no trace so far.
UPDATE "Order" SET "refundedAmount" = "totalAmount" WHERE "status" = 'REFUNDED';--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_returned_check" CHECK ("refundedAmount" >= 0 and "lostAmount" >= 0 and "refundedAmount" + "lostAmount" <= "totalAmount");