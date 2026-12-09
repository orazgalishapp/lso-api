CREATE TABLE "lesson_recordings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"booking_id" uuid NOT NULL,
	"egress_id" text NOT NULL,
	"status" text DEFAULT 'recording' NOT NULL,
	"file_key" text NOT NULL,
	"duration_sec" integer,
	"size_bytes" bigint,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"delete_after" timestamp with time zone NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_recordings_egress_id_unique" UNIQUE("egress_id"),
	CONSTRAINT "lesson_recordings_status_ck" CHECK ("lesson_recordings"."status" in ('recording','processing','ready','failed'))
);
--> statement-breakpoint
ALTER TABLE "lesson_recordings" ADD CONSTRAINT "lesson_recordings_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lesson_recordings_booking_idx" ON "lesson_recordings" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "lesson_recordings_delete_after_idx" ON "lesson_recordings" USING btree ("delete_after");