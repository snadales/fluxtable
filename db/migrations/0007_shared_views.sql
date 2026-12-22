ALTER TABLE "views" ADD COLUMN "scope" text DEFAULT 'shared' NOT NULL;--> statement-breakpoint
ALTER TABLE "views" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "views" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "views" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "views" ADD COLUMN "is_default" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "views" ADD COLUMN "is_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "views" ADD CONSTRAINT "views_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "views" ADD CONSTRAINT "views_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "views" ADD CONSTRAINT "views_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "views_default_per_table" ON "views" USING btree ("table_id") WHERE "views"."is_default";--> statement-breakpoint
ALTER TABLE "views" ADD CONSTRAINT "views_scope_owner" CHECK (("views"."scope" = 'shared' AND "views"."owner_id" IS NULL)
    OR ("views"."scope" = 'personal' AND "views"."owner_id" IS NOT NULL AND NOT "views"."is_default"));
--> statement-breakpoint
-- Desempatar por id para conservar una única vista inicial incluso con órdenes repetidos.
UPDATE "views" SET "is_default" = true
WHERE "id" IN (
  SELECT DISTINCT ON ("table_id") "id" FROM "views"
  ORDER BY "table_id", "order", "id"
);
