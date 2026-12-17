CREATE TABLE af_import_batches (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('sleeper','fantrax')),
  items jsonb NOT NULL CHECK (jsonb_array_length(items) BETWEEN 1 AND 250),
  outcomes jsonb NOT NULL DEFAULT '[]',
  attempts integer NOT NULL DEFAULT 0,
  lease_token text,
  due_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  dismissed boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX af_import_one_active ON af_import_batches(owner_id) WHERE finished_at IS NULL;
CREATE INDEX af_import_due ON af_import_batches(due_at) WHERE finished_at IS NULL;
CREATE INDEX af_import_recent ON af_import_batches(owner_id, created_at DESC);
CREATE TABLE af_import_worker_health (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  seen_at timestamptz NOT NULL
);
