CREATE TABLE "complaints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"against_id" uuid NOT NULL,
	"type" text NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"reply" text,
	"replied_at" timestamp with time zone,
	"resolution" text,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "complaints_type_ck" CHECK ("complaints"."type" in ('lesson_not_held','paid_no_lesson','behaviour','other')),
	CONSTRAINT "complaints_status_ck" CHECK ("complaints"."status" in ('new','in_review','resolved','rejected'))
);
--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_status_ck";--> statement-breakpoint
ALTER TABLE "tutor_subscription_payments" DROP CONSTRAINT "tutor_subscription_payments_method_ck";--> statement-breakpoint
ALTER TABLE "tutor_subscription_payments" DROP CONSTRAINT "tutor_subscription_payments_amount_ck";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "source" text DEFAULT 'catalog' NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "student_joined_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "tutor_joined_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "invite_code" text;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "document_type" text;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "document_last4" text;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "document_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "document_checked_by" uuid;--> statement-breakpoint
ALTER TABLE "tutor_subscription_payments" ADD COLUMN "refund_of" uuid;--> statement-breakpoint
ALTER TABLE "user_consents" ADD COLUMN "subject_hash" text;--> statement-breakpoint
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_against_id_users_id_fk" FOREIGN KEY ("against_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "complaints_booking_author_uq" ON "complaints" USING btree ("booking_id","author_id");--> statement-breakpoint
CREATE INDEX "complaints_status_ix" ON "complaints" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD CONSTRAINT "tutor_profiles_document_checked_by_users_id_fk" FOREIGN KEY ("document_checked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tutor_profiles_invite_uq" ON "tutor_profiles" USING btree ("invite_code");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_source_ck" CHECK ("bookings"."source" in ('catalog','tutor_invite'));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_status_ck" CHECK ("bookings"."status" in ('booked','in_progress','completed','cancelled_by_student','cancelled_by_tutor','no_show_student','no_show_tutor','missed','disputed'));--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD CONSTRAINT "tutor_profiles_document_ck" CHECK ("tutor_profiles"."document_type" is null or ("tutor_profiles"."document_type" in ('id_card','passport','residence_permit') and "tutor_profiles"."document_last4" ~ '^[0-9A-Z]{4}$'));--> statement-breakpoint
ALTER TABLE "tutor_subscription_payments" ADD CONSTRAINT "tutor_subscription_payments_method_ck" CHECK ("tutor_subscription_payments"."method" in ('manual','trial','refund'));--> statement-breakpoint
ALTER TABLE "tutor_subscription_payments" ADD CONSTRAINT "tutor_subscription_payments_amount_ck" CHECK ("tutor_subscription_payments"."amount_kzt" >= 0 and (("tutor_subscription_payments"."method" = 'refund' and "tutor_subscription_payments"."months" = 0) or ("tutor_subscription_payments"."method" <> 'refund' and "tutor_subscription_payments"."months" between 1 and 24)));