CREATE TABLE "telegram_lesson_messages" (
	"user_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"message_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "telegram_lesson_messages_user_id_booking_id_pk" PRIMARY KEY("user_id","booking_id")
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "student_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "telegram_lesson_messages" ADD CONSTRAINT "telegram_lesson_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_lesson_messages" ADD CONSTRAINT "telegram_lesson_messages_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;