CREATE TABLE "tutor_availability_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tutor_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"start_min" integer NOT NULL,
	"end_min" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tutor_availability_weekday_ck" CHECK ("tutor_availability_rules"."weekday" between 1 and 7),
	CONSTRAINT "tutor_availability_time_ck" CHECK ("tutor_availability_rules"."start_min" >= 0 and "tutor_availability_rules"."end_min" <= 1440 and "tutor_availability_rules"."start_min" < "tutor_availability_rules"."end_min")
);
--> statement-breakpoint
CREATE TABLE "tutor_time_off" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tutor_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tutor_time_off_time_ck" CHECK ("tutor_time_off"."ends_at" > "tutor_time_off"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "bio" text;--> statement-breakpoint
ALTER TABLE "tutor_availability_rules" ADD CONSTRAINT "tutor_availability_rules_tutor_id_users_id_fk" FOREIGN KEY ("tutor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tutor_time_off" ADD CONSTRAINT "tutor_time_off_tutor_id_users_id_fk" FOREIGN KEY ("tutor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tutor_availability_tutor_ix" ON "tutor_availability_rules" USING btree ("tutor_id");--> statement-breakpoint
CREATE INDEX "tutor_time_off_tutor_ix" ON "tutor_time_off" USING btree ("tutor_id","ends_at");