CREATE TABLE "lesson_quiz_results" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"student_id" uuid NOT NULL,
	"score" integer NOT NULL,
	"total" integer NOT NULL,
	"best_score" integer NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"missed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_quiz_results_score_ck" CHECK ("lesson_quiz_results"."score" between 0 and "lesson_quiz_results"."total")
);
--> statement-breakpoint
ALTER TABLE "lesson_quiz_results" ADD CONSTRAINT "lesson_quiz_results_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_quiz_results" ADD CONSTRAINT "lesson_quiz_results_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lesson_quiz_results_student_ix" ON "lesson_quiz_results" USING btree ("student_id");