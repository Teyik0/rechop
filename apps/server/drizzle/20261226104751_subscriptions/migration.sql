CREATE TYPE "Plan" AS ENUM('FREE', 'PRO', 'MAX');--> statement-breakpoint
CREATE TYPE "SubscriptionStatus" AS ENUM('INACTIVE', 'ACTIVE', 'PAST_DUE');--> statement-breakpoint
CREATE TABLE "Subscription" (
	"organizationId" text PRIMARY KEY DEFAULT nullif(current_setting('app.organization_id', true), ''),
	"stripeCustomerId" text NOT NULL,
	"stripeSubscriptionId" text,
	"plan" "Plan" DEFAULT 'FREE'::"Plan" NOT NULL,
	"status" "SubscriptionStatus" DEFAULT 'INACTIVE'::"SubscriptionStatus" NOT NULL,
	"periodEnd" timestamp(3) with time zone,
	"cancelsAt" timestamp(3) with time zone,
	"nextPlan" "Plan",
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "Subscription_paid_check" CHECK (case when "status" = 'INACTIVE' then "plan" = 'FREE' and num_nonnulls("periodEnd", "cancelsAt", "nextPlan") = 0 else "plan" <> 'FREE' and num_nonnulls("periodEnd", "stripeSubscriptionId") = 2 end)
);
--> statement-breakpoint
ALTER TABLE "Subscription" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "Subscription_stripeCustomerId_key" ON "Subscription" ("stripeCustomerId");--> statement-breakpoint
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
CREATE POLICY "tenant" ON "Subscription" AS PERMISSIVE FOR ALL TO public USING ("Subscription"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE FUNCTION subscription_tenant(customer text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "organizationId" FROM "Subscription" WHERE "stripeCustomerId" = customer $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION subscription_tenant(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION subscription_tenant(text) TO rechop_app;
