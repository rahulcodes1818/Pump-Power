ALTER TABLE records ADD COLUMN environment TEXT NOT NULL DEFAULT 'production';
--> statement-breakpoint
ALTER TABLE records ADD COLUMN branch_id TEXT NOT NULL DEFAULT 'main';
--> statement-breakpoint
ALTER TABLE records ADD COLUMN external_key TEXT;
--> statement-breakpoint
ALTER TABLE records ADD COLUMN idempotency_key TEXT;
--> statement-breakpoint
ALTER TABLE records ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE records ADD COLUMN last_mutation_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE records ADD COLUMN deleted_at INTEGER;
--> statement-breakpoint
CREATE TABLE record_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL,
  version INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  snapshot TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
UPDATE records SET environment = 'simulator'
WHERE json_valid(data) AND CAST(COALESCE(json_extract(data, '$.simulated'), 0) AS INTEGER) = 1;
--> statement-breakpoint
UPDATE records SET environment = 'demo'
WHERE environment = 'production'
  AND EXISTS (SELECT 1 FROM settings WHERE key = 'demo' AND value = 'on');
--> statement-breakpoint
UPDATE records SET branch_id = COALESCE(NULLIF(CAST(json_extract(data, '$.branchId') AS TEXT), ''), 'main')
WHERE json_valid(data) AND json_extract(data, '$.branchId') IS NOT NULL;
--> statement-breakpoint
UPDATE records SET external_key = environment || '|' || branch_id || '|' || module || '|' ||
  CASE
    WHEN module = 'upi' AND COALESCE(CAST(json_extract(data, '$.ref') AS TEXT), '') <> '' THEN CAST(json_extract(data, '$.ref') AS TEXT)
    WHEN module = 'bank' AND COALESCE(CAST(json_extract(data, '$.settlementId') AS TEXT), '') <> '' THEN CAST(json_extract(data, '$.settlementId') AS TEXT)
    WHEN module = 'tallyqueue' AND COALESCE(CAST(json_extract(data, '$.guid') AS TEXT), '') <> '' THEN CAST(json_extract(data, '$.guid') AS TEXT)
    WHEN module = 'devices' AND COALESCE(CAST(json_extract(data, '$.code') AS TEXT), '') <> '' THEN CAST(json_extract(data, '$.code') AS TEXT)
    ELSE CAST(json_extract(data, '$.externalId') AS TEXT)
  END
WHERE json_valid(data)
  AND COALESCE(
    CASE
      WHEN module = 'upi' THEN CAST(json_extract(data, '$.ref') AS TEXT)
      WHEN module = 'bank' THEN CAST(json_extract(data, '$.settlementId') AS TEXT)
      WHEN module = 'tallyqueue' THEN CAST(json_extract(data, '$.guid') AS TEXT)
      WHEN module = 'devices' THEN CAST(json_extract(data, '$.code') AS TEXT)
      ELSE CAST(json_extract(data, '$.externalId') AS TEXT)
    END, '') <> ''
  AND id = (
    SELECT MIN(r2.id) FROM records r2
    WHERE r2.environment = records.environment
      AND r2.branch_id = records.branch_id
      AND r2.module = records.module
      AND json_valid(r2.data)
      AND COALESCE(
        CASE
          WHEN r2.module = 'upi' THEN CAST(json_extract(r2.data, '$.ref') AS TEXT)
          WHEN r2.module = 'bank' THEN CAST(json_extract(r2.data, '$.settlementId') AS TEXT)
          WHEN r2.module = 'tallyqueue' THEN CAST(json_extract(r2.data, '$.guid') AS TEXT)
          WHEN r2.module = 'devices' THEN CAST(json_extract(r2.data, '$.code') AS TEXT)
          ELSE CAST(json_extract(r2.data, '$.externalId') AS TEXT)
        END, '') = COALESCE(
        CASE
          WHEN records.module = 'upi' THEN CAST(json_extract(records.data, '$.ref') AS TEXT)
          WHEN records.module = 'bank' THEN CAST(json_extract(records.data, '$.settlementId') AS TEXT)
          WHEN records.module = 'tallyqueue' THEN CAST(json_extract(records.data, '$.guid') AS TEXT)
          WHEN records.module = 'devices' THEN CAST(json_extract(records.data, '$.code') AS TEXT)
          ELSE CAST(json_extract(records.data, '$.externalId') AS TEXT)
        END, '')
  );
--> statement-breakpoint
CREATE UNIQUE INDEX records_external_key_unique
  ON records (external_key)
  WHERE external_key IS NOT NULL AND deleted_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX records_idempotency_key_unique
  ON records (idempotency_key)
  WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX records_cursor_idx ON records (deleted_at, environment, branch_id, module, id);
--> statement-breakpoint
CREATE INDEX records_module_date_idx ON records (module, date, id);
--> statement-breakpoint
CREATE INDEX records_branch_module_idx ON records (branch_id, module, id);
--> statement-breakpoint
CREATE INDEX records_environment_module_idx ON records (environment, module, id);
--> statement-breakpoint
CREATE INDEX record_versions_record_idx ON record_versions (record_id, version);
