-- Keep one self-study «done» step per lesson (the oldest) before the unique index.
DELETE FROM "course_steps" a USING "course_steps" b
WHERE a."tutor_id" IS NULL AND b."tutor_id" IS NULL AND a."status" = 'done' AND b."status" = 'done'
  AND a."student_id" = b."student_id" AND a."lesson_id" = b."lesson_id"
  AND (a."created_at", a."id") > (b."created_at", b."id");--> statement-breakpoint
CREATE UNIQUE INDEX "course_steps_self_done_ux" ON "course_steps" USING btree ("student_id","lesson_id") WHERE "course_steps"."tutor_id" is null and "course_steps"."status" = 'done';