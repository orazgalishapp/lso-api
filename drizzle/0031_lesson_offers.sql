CREATE TABLE "lesson_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tutor_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"booking_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_offers_status_ck" CHECK ("lesson_offers"."status" in ('pending','accepted','declined','withdrawn','expired'))
);
--> statement-breakpoint
ALTER TABLE "lesson_offers" ADD CONSTRAINT "lesson_offers_tutor_id_users_id_fk" FOREIGN KEY ("tutor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_offers" ADD CONSTRAINT "lesson_offers_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_offers" ADD CONSTRAINT "lesson_offers_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lesson_offers_open_uq" ON "lesson_offers" USING btree ("tutor_id","student_id","starts_at") WHERE "lesson_offers"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "lesson_offers_student_ix" ON "lesson_offers" USING btree ("student_id","status");