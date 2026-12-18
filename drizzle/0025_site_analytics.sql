CREATE TABLE "platform_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"amount_kzt" integer NOT NULL,
	"period" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_expenses_period_ck" CHECK ("platform_expenses"."period" in ('monthly','yearly','once')),
	CONSTRAINT "platform_expenses_amount_ck" CHECK ("platform_expenses"."amount_kzt" >= 0)
);
--> statement-breakpoint
CREATE TABLE "site_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "site_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"visitor_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid,
	"type" text NOT NULL,
	"path" text NOT NULL,
	"lang" text,
	"referrer" text,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"device" text,
	"browser" text,
	"os" text,
	"screen_w" integer,
	"duration_ms" integer,
	"scroll_pct" integer,
	"label" text,
	"target" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_events_type_ck" CHECK ("site_events"."type" in ('view','leave','click'))
);
--> statement-breakpoint
ALTER TABLE "platform_expenses" ADD CONSTRAINT "platform_expenses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_events" ADD CONSTRAINT "site_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_events_created_ix" ON "site_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "site_events_session_ix" ON "site_events" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "site_events_user_ix" ON "site_events" USING btree ("user_id","created_at");--> statement-breakpoint
INSERT INTO "platform_expenses" ("name", "category", "amount_kzt", "period", "starts_on", "note") VALUES ('Сервер PS Cloud uilearn-1 (2 ядра, 8 ГБ, 40 ГБ)', 'server', 29430, 'monthly', '2026-12-09', 'Алматы');
