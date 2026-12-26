ALTER TABLE "OrderItem" ADD COLUMN "perishable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "pickupAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN "perishable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- The delay of a location is now in minutes.
UPDATE "Location"
  SET "pickup" = "pickup" - 'readyHours' || jsonb_build_object('readyMinutes', ("pickup"->>'readyHours')::int * 60)
  WHERE "pickup" ? 'readyHours';--> statement-breakpoint
ALTER TABLE "Location" DROP CONSTRAINT "Location_pickup_check", ADD CONSTRAINT "Location_pickup_check" CHECK ("pickup" is null or ("address" is not null and "hours" is not null and "pickup" ? 'readyMinutes'));--> statement-breakpoint
-- An order placed before customers chose a time was promised within a number of hours.
UPDATE "Order"
  SET "pickupAt" = "Order"."createdAt" + make_interval(hours => ("Order"."pickup"->>'readyHours')::int),
      "pickup" = "Order"."pickup" - 'readyHours' || jsonb_build_object('readyMinutes', ("Order"."pickup"->>'readyHours')::int * 60, 'timeZone', coalesce(
        (SELECT "Location"."hours"->>'timeZone' FROM "Location" WHERE "Location"."id" = ("Order"."pickup"->>'locationId')::uuid),
        'Europe/Paris'
      ))
  WHERE "Order"."delivery" = 'PICKUP';--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_pickupAt_check" CHECK (("delivery" = 'PICKUP') = ("pickupAt" is not null));
