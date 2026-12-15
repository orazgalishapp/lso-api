CREATE TABLE "course_lessons" (
	"id" text PRIMARY KEY NOT NULL,
	"course" text NOT NULL,
	"level" text NOT NULL,
	"module" text NOT NULL,
	"module_title" jsonb NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"objective" jsonb NOT NULL,
	"content" jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_lessons_level_ck" CHECK ("course_lessons"."level" in ('A1','A2','B1','B2','C1'))
);
--> statement-breakpoint
CREATE TABLE "course_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" uuid NOT NULL,
	"tutor_id" uuid,
	"lesson_id" text NOT NULL,
	"booking_id" uuid,
	"status" text NOT NULL,
	"stopped_at" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_steps_status_ck" CHECK ("course_steps"."status" in ('done','partial'))
);
--> statement-breakpoint
ALTER TABLE "course_steps" ADD CONSTRAINT "course_steps_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_steps" ADD CONSTRAINT "course_steps_tutor_id_users_id_fk" FOREIGN KEY ("tutor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_steps" ADD CONSTRAINT "course_steps_lesson_id_course_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."course_lessons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_steps" ADD CONSTRAINT "course_steps_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "course_lessons_position_uq" ON "course_lessons" USING btree ("course","position");--> statement-breakpoint
CREATE INDEX "course_steps_student_ix" ON "course_steps" USING btree ("student_id","created_at");