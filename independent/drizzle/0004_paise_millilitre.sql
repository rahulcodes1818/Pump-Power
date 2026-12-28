-- Financial precision: integer paise + integer millilitres become the
-- source of truth. Existing REAL values are backfilled with rounding;
-- no record is deleted or rewritten beyond these two new columns.
ALTER TABLE records ADD COLUMN amount_paise INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE records ADD COLUMN qty_milli INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE records SET amount_paise = CAST(ROUND(amount * 100) AS INTEGER), qty_milli = CAST(ROUND(qty * 1000) AS INTEGER);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS records_module_env_branch_idx ON records (module, environment, branch_id);
