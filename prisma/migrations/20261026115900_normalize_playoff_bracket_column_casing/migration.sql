-- Let a database be rebuilt from this migration history again.
--
-- WHY
-- 20260511110000_playoff_brackets_nba_nhl creates the four playoff bracket tables with camelCase
-- columns ("challengeId"). Production's tables have the snake_case names schema.prisma maps to
-- (challenge_id), so every later migration is written for snake_case. Replayed on an empty database,
-- 20261026120000_playoff_entry_finalization therefore stopped with
--   ERROR: column "challenge_id" does not exist
-- and nothing after it could be applied. Same defect, and same shape of fix, as
-- 20260507175900_normalize_wc_column_casing. The timestamp puts this immediately before the
-- migration that failed.
--
-- EFFECT
--   Empty database: columns, indexes and foreign keys take the names production already has.
--   Production: checked 2026-12-17, none of these four tables has a name containing a capital
--   letter, so every loop below finds nothing and no table is altered or locked.
--
-- Renames only. No data is read, written or dropped. A column whose snake_case name already exists
-- is left alone rather than guessed at.

DO $$
DECLARE
  bracket_tables CONSTANT text[] := ARRAY[
    'playoff_bracket_challenges',
    'playoff_bracket_entries',
    'playoff_bracket_picks',
    'playoff_bracket_series'
  ];
  item record;
  new_name text;
BEGIN
  FOR item IN
    SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    WHERE c.table_schema = current_schema()
      AND c.table_name = ANY (bracket_tables)
      AND c.column_name ~ '[A-Z]'
  LOOP
    new_name := lower(regexp_replace(item.column_name, '([A-Z])', '_\1', 'g'));
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = current_schema()
        AND c.table_name = item.table_name
        AND c.column_name = new_name
    ) THEN
      EXECUTE format('ALTER TABLE %I RENAME COLUMN %I TO %I', item.table_name, item.column_name, new_name);
    END IF;
  END LOOP;

  -- Foreign keys. Primary keys and unique indexes carry no constraint-only name here.
  FOR item IN
    SELECT t.relname AS table_name, k.conname AS old_name
    FROM pg_constraint k
    JOIN pg_class t ON t.oid = k.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = ANY (bracket_tables)
      AND k.contype = 'f'
      AND k.conname ~ '[A-Z]'
  LOOP
    new_name := lower(regexp_replace(item.old_name, '([A-Z])', '_\1', 'g'));
    EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', item.table_name, item.old_name, new_name);
  END LOOP;

  FOR item IN
    SELECT i.indexname AS old_name
    FROM pg_indexes i
    WHERE i.schemaname = current_schema()
      AND i.tablename = ANY (bracket_tables)
      AND i.indexname ~ '[A-Z]'
  LOOP
    new_name := lower(regexp_replace(item.old_name, '([A-Z])', '_\1', 'g'));
    EXECUTE format('ALTER INDEX %I RENAME TO %I', item.old_name, new_name);
  END LOOP;
END $$;
