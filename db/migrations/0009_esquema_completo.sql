-- #83: completa el esquema que las migraciones 0000-0008 no creaban. Escrita a mano.
-- Aditiva y repetible: solo crea lo que falta o relaja restricciones; no borra ni transforma datos.
CREATE TABLE IF NOT EXISTS "comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_type" varchar(32) NOT NULL,
	"target_id" text NOT NULL,
	"user_id" uuid,
	"author_name" varchar(255) DEFAULT 'Sebastián Nadales' NOT NULL,
	"author_email" varchar(255),
	"content" text NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bi_dashboard_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dashboard_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"tab_id" uuid,
	"grid_pos_json" jsonb DEFAULT '{"x":0,"y":0,"w":6,"h":4}'::jsonb NOT NULL,
	"parameter_mappings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bases"
	ADD COLUMN IF NOT EXISTS "description" text,
	ADD COLUMN IF NOT EXISTS "category" text DEFAULT 'Operaciones',
	ADD COLUMN IF NOT EXISTS "tags" jsonb DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "tables"
	ADD COLUMN IF NOT EXISTS "description" text,
	ADD COLUMN IF NOT EXISTS "icon" text DEFAULT 'table',
	ADD COLUMN IF NOT EXISTS "color" text DEFAULT 'blue',
	ADD COLUMN IF NOT EXISTS "tags" jsonb DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "records" ADD COLUMN IF NOT EXISTS "actor_lineage" jsonb DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN IF NOT EXISTS "agent_client" text DEFAULT 'external_script';
--> statement-breakpoint
ALTER TABLE "bi_folders"
	ADD COLUMN IF NOT EXISTS "base_id" uuid,
	ADD COLUMN IF NOT EXISTS "code" text,
	ADD COLUMN IF NOT EXISTS "icon" text DEFAULT 'folder' NOT NULL,
	ADD COLUMN IF NOT EXISTS "color" text DEFAULT 'blue' NOT NULL;
--> statement-breakpoint
ALTER TABLE "bi_cards" ADD COLUMN IF NOT EXISTS "folder_id" uuid;
--> statement-breakpoint
ALTER TABLE "bi_cards" ALTER COLUMN "dashboard_id" DROP NOT NULL;
--> statement-breakpoint
-- Claves foráneas: se buscan por columna, no por nombre. Los nombres son los de producción.
DO $$
DECLARE fk record;
BEGIN
	FOR fk IN SELECT * FROM (VALUES
		('bi_folders', 'base_id', 'bases', 'CASCADE'),
		('bi_cards', 'folder_id', 'bi_folders', 'SET NULL'),
		('bi_dashboard_cards', 'dashboard_id', 'bi_dashboards', 'CASCADE'),
		('bi_dashboard_cards', 'card_id', 'bi_cards', 'CASCADE'),
		('bi_dashboard_cards', 'tab_id', 'bi_dashboard_tabs', 'SET NULL')
	) AS v(tbl, col, ref, on_delete) LOOP
		IF NOT EXISTS (
			SELECT 1 FROM pg_constraint c
			JOIN pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
			WHERE c.contype = 'f' AND c.conrelid = fk.tbl::regclass AND a.attname = fk.col
		) THEN
			EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I(id) ON DELETE %s',
				fk.tbl, fk.tbl || '_' || fk.col || '_fkey', fk.col, fk.ref, fk.on_delete);
		END IF;
	END LOOP;
END $$;
--> statement-breakpoint
-- Unicidad de miembros: solo si no hay ya una equivalente. Con duplicados falla sin borrar nada.
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_index i
		WHERE i.indrelid = 'workspace_members'::regclass AND i.indisunique
			AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts = 2
			AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a
				WHERE a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)) = ARRAY['user_id', 'workspace_id']
	) THEN
		ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_ws_user_unique" UNIQUE ("workspace_id", "user_id");
	END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "comments_target_idx" ON "comments" ("target_type", "target_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "comments_resolved_idx" ON "comments" ("resolved");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bi_dash_cards_dash_idx" ON "bi_dashboard_cards" ("dashboard_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bi_dash_cards_card_idx" ON "bi_dashboard_cards" ("card_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bi_cards_folder_idx" ON "bi_cards" ("folder_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bi_folders_base_idx" ON "bi_folders" ("base_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "records_data_gin_idx" ON "records" USING gin ("data");
