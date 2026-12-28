CREATE TABLE "gift_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"lessons" integer NOT NULL,
	"club_passes" integer DEFAULT 0 NOT NULL,
	"valid_days" integer NOT NULL,
	"audience" jsonb NOT NULL,
	"auto" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"max_gifts" integer NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gift_campaigns_status_ck" CHECK ("gift_campaigns"."status" in ('active','paused','finished')),
	CONSTRAINT "gift_campaigns_amount_ck" CHECK ("gift_campaigns"."lessons" > 0 and "gift_campaigns"."club_passes" >= 0 and "gift_campaigns"."valid_days" > 0 and "gift_campaigns"."max_gifts" > 0)
);
--> statement-breakpoint
CREATE TABLE "gift_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"period" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "student_tags" (
	"student_id" uuid NOT NULL,
	"tag" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_tags_student_id_tag_pk" PRIMARY KEY("student_id","tag")
);
--> statement-breakpoint
CREATE TABLE "trial_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"days" integer NOT NULL,
	"since" timestamp with time zone NOT NULL,
	"created_by" uuid,
	CONSTRAINT "trial_settings_days_ck" CHECK ("trial_settings"."days" between 0 and 60)
);
--> statement-breakpoint
ALTER TABLE "gift_campaigns" ADD CONSTRAINT "gift_campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_grants" ADD CONSTRAINT "gift_grants_campaign_id_gift_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."gift_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_grants" ADD CONSTRAINT "gift_grants_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_tags" ADD CONSTRAINT "student_tags_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trial_settings" ADD CONSTRAINT "trial_settings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gift_grants_once_uq" ON "gift_grants" USING btree ("campaign_id","student_id","period");--> statement-breakpoint
CREATE INDEX "gift_grants_student_ix" ON "gift_grants" USING btree ("student_id","created_at");--> statement-breakpoint
CREATE INDEX "student_tags_tag_ix" ON "student_tags" USING btree ("tag");--> statement-breakpoint
CREATE INDEX "trial_settings_since_ix" ON "trial_settings" USING btree ("since");