-- FT-6: la regla de unicidad se declara con options.unique = true al crear el campo.
-- Cada campo opt-in tiene un índice PostgreSQL que cubre solo las filas activas de su tabla.
-- Los identificadores de campos son UUID y sus valores en records.data usan ese UUID.
CREATE OR REPLACE FUNCTION fluxtable_sync_unique_field_index()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  was_unique boolean := false;
  is_unique boolean := false;
  index_name text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    was_unique := OLD.deleted_at IS NULL AND coalesce(OLD.options -> 'unique' = 'true'::jsonb, false);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    is_unique := NEW.deleted_at IS NULL AND coalesce(NEW.options -> 'unique' = 'true'::jsonb, false);
  END IF;

  IF was_unique AND (NOT is_unique OR OLD.id IS DISTINCT FROM NEW.id
      OR OLD.table_id IS DISTINCT FROM NEW.table_id) THEN
    index_name := 'ft_row_unique_' || replace(OLD.id::text, '-', '');
    -- El nombre se califica con el esquema del trigger, sin depender del search_path del cliente.
    EXECUTE format('DROP INDEX IF EXISTS %I.%I', TG_TABLE_SCHEMA, index_name);
  END IF;

  IF is_unique AND (NOT was_unique OR OLD.id IS DISTINCT FROM NEW.id
      OR OLD.table_id IS DISTINCT FROM NEW.table_id) THEN
    index_name := 'ft_row_unique_' || replace(NEW.id::text, '-', '');
    EXECUTE format(
      'CREATE UNIQUE INDEX %I ON %I.records ((data ->> %L)) WHERE table_id = %L::uuid AND deleted_at IS NULL',
      index_name, TG_TABLE_SCHEMA, NEW.id::text, NEW.table_id::text
    );
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS fluxtable_unique_field_index ON fields;
--> statement-breakpoint
CREATE TRIGGER fluxtable_unique_field_index
AFTER INSERT OR UPDATE OF options, deleted_at, table_id, id OR DELETE ON fields
FOR EACH ROW EXECUTE FUNCTION fluxtable_sync_unique_field_index();
--> statement-breakpoint
-- Si ya se había declarado el metadato, construir el índice sin alterar filas.
-- Los duplicados previos detienen la migración: el dueño decide cómo resolverlos.
DO $$
DECLARE
  field record;
BEGIN
  FOR field IN SELECT id, table_id FROM fields
    WHERE deleted_at IS NULL AND options -> 'unique' = 'true'::jsonb
    ORDER BY id
  LOOP
    EXECUTE format(
      'CREATE UNIQUE INDEX IF NOT EXISTS %I ON records ((data ->> %L)) WHERE table_id = %L::uuid AND deleted_at IS NULL',
      'ft_row_unique_' || replace(field.id::text, '-', ''), field.id::text, field.table_id::text
    );
  END LOOP;
END;
$$;
