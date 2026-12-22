CREATE TABLE "tutor_photos" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"mime" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"size" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "headline" text;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "experience_years" integer;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "english_level" text;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "specialties" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "certificates" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "education" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "work_history" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "lesson_style" text;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD COLUMN "photo_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tutor_photos" ADD CONSTRAINT "tutor_photos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD CONSTRAINT "tutor_profiles_experience_ck" CHECK ("tutor_profiles"."experience_years" is null or "tutor_profiles"."experience_years" between 0 and 60);--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD CONSTRAINT "tutor_profiles_english_ck" CHECK ("tutor_profiles"."english_level" is null or "tutor_profiles"."english_level" in ('b2','c1','c2','native'));