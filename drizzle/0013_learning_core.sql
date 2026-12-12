CREATE TABLE "daily_activity" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"minutes" integer DEFAULT 0 NOT NULL,
	"speaking_minutes" integer DEFAULT 0 NOT NULL,
	"activities" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_activity_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE "test_answers" (
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"level" text NOT NULL,
	"answer" jsonb,
	"is_correct" boolean NOT NULL,
	"skipped" boolean DEFAULT false NOT NULL,
	"listens" integer DEFAULT 0 NOT NULL,
	"ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "test_answers_attempt_id_question_id_pk" PRIMARY KEY("attempt_id","question_id")
);
--> statement-breakpoint
CREATE TABLE "test_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text DEFAULT 'placement' NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"current_level" text NOT NULL,
	"result_level" text,
	"scores" jsonb,
	"weak_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"algo_version" integer DEFAULT 1 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "test_attempts_status_ck" CHECK ("test_attempts"."status" in ('in_progress','finished','expired'))
);
--> statement-breakpoint
CREATE TABLE "test_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"kind" text DEFAULT 'placement' NOT NULL,
	"section" text NOT NULL,
	"level" text NOT NULL,
	"type" text NOT NULL,
	"body" jsonb NOT NULL,
	"grammar_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"times_answered" integer DEFAULT 0 NOT NULL,
	"times_correct" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "test_questions_code_unique" UNIQUE("code"),
	CONSTRAINT "test_questions_section_ck" CHECK ("test_questions"."section" in ('vocab','grammar','listening')),
	CONSTRAINT "test_questions_level_ck" CHECK ("test_questions"."level" in ('A1','A2','B1','B2','C1')),
	CONSTRAINT "test_questions_type_ck" CHECK ("test_questions"."type" in ('choice','gap')),
	CONSTRAINT "test_questions_status_ck" CHECK ("test_questions"."status" in ('draft','active','disabled'))
);
--> statement-breakpoint
CREATE TABLE "user_mistakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"tag" text NOT NULL,
	"source" text NOT NULL,
	"source_id" uuid,
	"wrong" text NOT NULL,
	"right" text NOT NULL,
	"explain" jsonb,
	"marked_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_words" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"en" text NOT NULL,
	"en_key" text NOT NULL,
	"tr" text NOT NULL,
	"example" text,
	"source" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"interval_days" real DEFAULT 0 NOT NULL,
	"ease" real DEFAULT 2.5 NOT NULL,
	"reps" integer DEFAULT 0 NOT NULL,
	"lapses" integer DEFAULT 0 NOT NULL,
	"last_grade" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "daily_activity" ADD CONSTRAINT "daily_activity_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_answers" ADD CONSTRAINT "test_answers_attempt_id_test_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."test_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_answers" ADD CONSTRAINT "test_answers_question_id_test_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."test_questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_attempts" ADD CONSTRAINT "test_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_mistakes" ADD CONSTRAINT "user_mistakes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_words" ADD CONSTRAINT "user_words_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "test_answers_seq_ux" ON "test_answers" USING btree ("attempt_id","seq");--> statement-breakpoint
CREATE INDEX "test_attempts_user_ix" ON "test_attempts" USING btree ("user_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "test_questions_pick_ix" ON "test_questions" USING btree ("kind","status","level","section");--> statement-breakpoint
CREATE INDEX "user_mistakes_user_ix" ON "user_mistakes" USING btree ("user_id","tag","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "user_words_key_ux" ON "user_words" USING btree ("user_id","en_key");--> statement-breakpoint
CREATE INDEX "user_words_due_ix" ON "user_words" USING btree ("user_id","due_at");