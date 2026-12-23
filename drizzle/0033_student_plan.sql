CREATE TABLE "student_plan_lessons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" uuid NOT NULL,
	"lesson_id" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"turns" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "student_plan_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" uuid NOT NULL,
	"code" text NOT NULL,
	"lessons" integer NOT NULL,
	"club_passes" integer NOT NULL,
	"amount_kzt" integer NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"claimed_at" timestamp with time zone,
	"payment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_plan_orders_code_unique" UNIQUE("code"),
	CONSTRAINT "student_plan_orders_status_ck" CHECK ("student_plan_orders"."status" in ('new','claimed','confirmed','rejected'))
);
--> statement-breakpoint
CREATE TABLE "student_plan_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" uuid NOT NULL,
	"amount_kzt" integer NOT NULL,
	"lessons" integer NOT NULL,
	"club_passes" integer NOT NULL,
	"period_from" timestamp with time zone NOT NULL,
	"period_to" timestamp with time zone NOT NULL,
	"method" text DEFAULT 'manual' NOT NULL,
	"refund_of" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_plan_payments_method_ck" CHECK ("student_plan_payments"."method" in ('manual','trial','refund')),
	CONSTRAINT "student_plan_payments_amount_ck" CHECK ("student_plan_payments"."amount_kzt" >= 0 and "student_plan_payments"."lessons" >= 0 and "student_plan_payments"."club_passes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "student_profiles" ADD COLUMN "plan_paid_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "student_profiles" ADD COLUMN "plan_lessons_left" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "student_profiles" ADD COLUMN "plan_club_passes_left" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "student_profiles" ADD COLUMN "club_pass_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "student_plan_lessons" ADD CONSTRAINT "student_plan_lessons_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_plan_orders" ADD CONSTRAINT "student_plan_orders_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_plan_orders" ADD CONSTRAINT "student_plan_orders_payment_id_student_plan_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."student_plan_payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_plan_payments" ADD CONSTRAINT "student_plan_payments_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "student_plan_lessons_student_ix" ON "student_plan_lessons" USING btree ("student_id","lesson_id","started_at");--> statement-breakpoint
CREATE INDEX "student_plan_orders_student_ix" ON "student_plan_orders" USING btree ("student_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "student_plan_orders_open_uq" ON "student_plan_orders" USING btree ("student_id") WHERE "student_plan_orders"."status" in ('new','claimed');--> statement-breakpoint
CREATE INDEX "student_plan_payments_student_ix" ON "student_plan_payments" USING btree ("student_id","created_at");--> statement-breakpoint
-- Lessons with Асель belong to the paid sets: the seed only adds missing limits, so the existing row is changed here.
UPDATE "tariff_limits" SET "value" = 0 WHERE "tariff_code" = 'free' AND "feature" = 'ai_chat_sessions_per_day' AND "value" = 1;
