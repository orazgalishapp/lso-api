CREATE TABLE "auth_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"kind" text DEFAULT 'user' NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"absolute_expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "b2b_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_name" text NOT NULL,
	"contact_name" text NOT NULL,
	"contact_role" text,
	"email" text,
	"phone" text,
	"team_size" text NOT NULL,
	"goal" text,
	"lang" text NOT NULL,
	"consent_document_id" uuid NOT NULL,
	"consented_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"assigned_to" uuid,
	"notes" text,
	"utm" jsonb,
	"ip_hash" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "b2b_leads_contact_ck" CHECK ("b2b_leads"."email" is not null or "b2b_leads"."phone" is not null),
	CONSTRAINT "b2b_leads_team_size_ck" CHECK ("b2b_leads"."team_size" in ('5-20','21-50','51-200','200+'))
);
--> statement-breakpoint
CREATE TABLE "consent_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"version" text NOT NULL,
	"title" jsonb NOT NULL,
	"url" jsonb NOT NULL,
	"text_hash" text,
	"required_for_signup" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "otp_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"challenge_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"purpose" text NOT NULL,
	"destination_hash" text NOT NULL,
	"user_id" uuid,
	"status" text NOT NULL,
	"ip" text,
	"provider_message_id" text,
	"cost_tiyn" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "student_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"explain_lang" text NOT NULL,
	"goals" text[] DEFAULT '{}'::text[] NOT NULL,
	"minutes_per_day" integer,
	"reminder_time" time,
	"past_obstacles" text[] DEFAULT '{}'::text[] NOT NULL,
	"level" text,
	"level_source" text,
	"ai_strictness" text DEFAULT 'balanced' NOT NULL,
	"ai_persona" text,
	"share_mistakes_with_tutor" boolean DEFAULT true NOT NULL,
	"allow_lesson_recording" boolean DEFAULT false NOT NULL,
	"onboarding_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_profiles_explain_lang_ck" CHECK ("student_profiles"."explain_lang" in ('kk','ru')),
	CONSTRAINT "student_profiles_level_ck" CHECK ("student_profiles"."level" is null or "student_profiles"."level" in ('A1','A2','B1'))
);
--> statement-breakpoint
CREATE TABLE "tariff_limits" (
	"tariff_code" text NOT NULL,
	"feature" text NOT NULL,
	"value" integer,
	CONSTRAINT "tariff_limits_tariff_code_feature_pk" PRIMARY KEY("tariff_code","feature")
);
--> statement-breakpoint
CREATE TABLE "tariff_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tariff_code" text NOT NULL,
	"period" text NOT NULL,
	"months" integer NOT NULL,
	"pack_size" integer,
	"price_tenge" integer NOT NULL,
	"discount_percent" integer DEFAULT 0 NOT NULL,
	"per_seat" boolean DEFAULT false NOT NULL,
	"min_seats" integer,
	"sort" integer DEFAULT 0 NOT NULL,
	"valid_from" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_to" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tariff_prices_period_ck" CHECK ("tariff_prices"."period" in ('month','3_months','year','pack')),
	CONSTRAINT "tariff_prices_price_ck" CHECK ("tariff_prices"."price_tenge" >= 0),
	CONSTRAINT "tariff_prices_discount_ck" CHECK ("tariff_prices"."discount_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "tariffs" (
	"code" text PRIMARY KEY NOT NULL,
	"audience" text NOT NULL,
	"kind" text NOT NULL,
	"title" jsonb NOT NULL,
	"description" jsonb,
	"active" boolean DEFAULT true NOT NULL,
	"public" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"highlighted" boolean DEFAULT false NOT NULL,
	"price_on_request" boolean DEFAULT false NOT NULL,
	"min_seats" integer,
	"included_tutor_lessons_per_month" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tariffs_audience_ck" CHECK ("tariffs"."audience" in ('individual','business')),
	CONSTRAINT "tariffs_kind_ck" CHECK ("tariffs"."kind" in ('subscription','lesson_pack','seat_subscription'))
);
--> statement-breakpoint
CREATE TABLE "tutor_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'applicant' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tutor_profiles_status_ck" CHECK ("tutor_profiles"."status" in ('applicant','approved','suspended','disabled'))
);
--> statement-breakpoint
CREATE TABLE "user_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"granted" boolean NOT NULL,
	"source" text NOT NULL,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"granted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_roles_user_id_role_pk" PRIMARY KEY("user_id","role"),
	CONSTRAINT "user_roles_role_ck" CHECK ("user_roles"."role" in ('student','tutor','methodist','admin','company_hr'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"phone_e164" text,
	"phone_verified_at" timestamp with time zone,
	"email" text,
	"email_verified_at" timestamp with time zone,
	"password_hash" text,
	"birth_date" date NOT NULL,
	"age_check_method" text DEFAULT 'self_declared' NOT NULL,
	"display_name" text NOT NULL,
	"ui_lang" text NOT NULL,
	"timezone" text DEFAULT 'Asia/Almaty' NOT NULL,
	"ai_pseudonym" uuid DEFAULT gen_random_uuid() NOT NULL,
	"signup_source" jsonb,
	"last_login_at" timestamp with time zone,
	"blocked_reason" text,
	"deletion_scheduled_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_contact_ck" CHECK ("users"."phone_e164" is not null or "users"."email" is not null),
	CONSTRAINT "users_email_lower_ck" CHECK ("users"."email" = lower("users"."email")),
	CONSTRAINT "users_status_ck" CHECK ("users"."status" in ('active','blocked','deleting','deleted')),
	CONSTRAINT "users_ui_lang_ck" CHECK ("users"."ui_lang" in ('kk','ru'))
);
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_leads" ADD CONSTRAINT "b2b_leads_consent_document_id_consent_documents_id_fk" FOREIGN KEY ("consent_document_id") REFERENCES "public"."consent_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_leads" ADD CONSTRAINT "b2b_leads_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "otp_requests" ADD CONSTRAINT "otp_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tariff_limits" ADD CONSTRAINT "tariff_limits_tariff_code_tariffs_code_fk" FOREIGN KEY ("tariff_code") REFERENCES "public"."tariffs"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tariff_prices" ADD CONSTRAINT "tariff_prices_tariff_code_tariffs_code_fk" FOREIGN KEY ("tariff_code") REFERENCES "public"."tariffs"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tutor_profiles" ADD CONSTRAINT "tutor_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_consents" ADD CONSTRAINT "user_consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_consents" ADD CONSTRAINT "user_consents_document_id_consent_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."consent_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "auth_sessions_token_uq" ON "auth_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "auth_sessions_user_ix" ON "auth_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_sessions_expires_ix" ON "auth_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "b2b_leads_status_ix" ON "b2b_leads" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "consent_documents_kind_version_uq" ON "consent_documents" USING btree ("kind","version");--> statement-breakpoint
CREATE INDEX "otp_requests_dest_ix" ON "otp_requests" USING btree ("destination_hash","created_at");--> statement-breakpoint
CREATE INDEX "otp_requests_challenge_ix" ON "otp_requests" USING btree ("challenge_id");--> statement-breakpoint
CREATE INDEX "otp_requests_created_ix" ON "otp_requests" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "tariff_prices_tariff_ix" ON "tariff_prices" USING btree ("tariff_code");--> statement-breakpoint
CREATE INDEX "user_consents_user_doc_ix" ON "user_consents" USING btree ("user_id","document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_phone_uq" ON "users" USING btree ("phone_e164");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "users_ai_pseudonym_uq" ON "users" USING btree ("ai_pseudonym");