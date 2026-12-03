CREATE TABLE "data_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"scheduled_for" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_requests_kind_ck" CHECK ("data_requests"."kind" in ('export','delete')),
	CONSTRAINT "data_requests_status_ck" CHECK ("data_requests"."status" in ('scheduled','cancelled','completed'))
);
--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_contact_ck";--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "birth_date" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "data_requests_user_ix" ON "data_requests" USING btree ("user_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "data_requests_due_ix" ON "data_requests" USING btree ("kind","status","scheduled_for");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_birth_date_ck" CHECK ("users"."birth_date" is not null or "users"."status" = 'deleted');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_contact_ck" CHECK ("users"."phone_e164" is not null or "users"."email" is not null or "users"."status" = 'deleted');