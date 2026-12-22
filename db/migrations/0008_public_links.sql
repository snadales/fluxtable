CREATE TABLE IF NOT EXISTS "public_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"settings" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"hits" integer DEFAULT 0 NOT NULL,
	"csv_downloads" integer DEFAULT 0 NOT NULL,
	"attachment_downloads" integer DEFAULT 0 NOT NULL,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL,
	"window_hits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "public_links_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "public_links_kind" CHECK ("public_links"."kind" IN ('view','dashboard','ical')),
	CONSTRAINT "public_links_hash_size" CHECK (octet_length("public_links"."token_hash") = 32)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "public_links" ADD CONSTRAINT "public_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "public_links_resource_idx" ON "public_links" USING btree ("kind","resource_id");--> statement-breakpoint
ALTER TABLE "views" DROP COLUMN IF EXISTS "is_public";--> statement-breakpoint
ALTER TABLE "views" DROP COLUMN IF EXISTS "public_token";