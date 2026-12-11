CREATE TABLE "tutor_subscription_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tutor_id" uuid NOT NULL,
	"amount_kzt" integer NOT NULL,
	"months" integer NOT NULL,
	"period_from" timestamp with time zone NOT NULL,
	"period_to" timestamp with time zone NOT NULL,
	"method" text DEFAULT 'manual' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tutor_subscription_payments_method_ck" CHECK ("tutor_subscription_payments"."method" in ('manual','trial')),
	CONSTRAINT "tutor_subscription_payments_amount_ck" CHECK ("tutor_subscription_payments"."amount_kzt" >= 0 and "tutor_subscription_payments"."months" between 1 and 24)
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "student_paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "tutor_received_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "lesson_price_kzt" integer;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "kaspi_phone" text;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "kaspi_pay_url" text;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "subscription_paid_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tutor_subscription_payments" ADD CONSTRAINT "tutor_subscription_payments_tutor_id_users_id_fk" FOREIGN KEY ("tutor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tutor_subscription_payments_tutor_ix" ON "tutor_subscription_payments" USING btree ("tutor_id","created_at");--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD CONSTRAINT "tutor_profiles_price_ck" CHECK ("tutor_profiles"."lesson_price_kzt" is null or "tutor_profiles"."lesson_price_kzt" between 0 and 1000000);