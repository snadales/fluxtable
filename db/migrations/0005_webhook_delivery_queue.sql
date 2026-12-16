ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS secret_env text;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS watch_fields jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS webhooks_secret_env_unique
  ON webhooks (secret_env) WHERE secret_env IS NOT NULL;

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id uuid NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  payload text NOT NULL,
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_id uuid,
  dead_at timestamptz,
  last_error text
);

CREATE INDEX IF NOT EXISTS webhook_deliveries_due_idx
  ON webhook_deliveries (available_at) WHERE dead_at IS NULL;
