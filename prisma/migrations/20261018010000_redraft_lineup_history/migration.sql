-- Capture ownership and lineup changes in the same transaction as every writer
-- (draft, trade, waiver, commissioner and lineup API). Existing lineups are a
-- baseline at deployment time, never fabricated historical lineups.
CREATE TABLE "redraft_lineup_history_epochs" (
  "leagueId" TEXT PRIMARY KEY REFERENCES "leagues"("id") ON DELETE CASCADE,
  "coveredFrom" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  "legacyBaseline" BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE "redraft_player_state_events" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "sequence" BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  "leagueId" TEXT NOT NULL REFERENCES "leagues"("id") ON DELETE CASCADE,
  "seasonId" TEXT NOT NULL,
  "sourcePlayerRowId" TEXT NOT NULL,
  "effectiveAt" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  "beforeState" JSONB,
  "afterState" JSONB
);
CREATE INDEX "redraft_state_scope_time_idx" ON "redraft_player_state_events" ("leagueId", "seasonId", "effectiveAt", "sequence");
CREATE INDEX "redraft_state_player_time_idx" ON "redraft_player_state_events" ("leagueId", "seasonId", "sourcePlayerRowId", "effectiveAt" DESC, "sequence" DESC);

INSERT INTO "redraft_lineup_history_epochs" ("leagueId", "legacyBaseline")
SELECT DISTINCT "leagueId", true FROM "redraft_rosters";
INSERT INTO "redraft_player_state_events" ("leagueId", "seasonId", "sourcePlayerRowId", "effectiveAt", "afterState")
SELECT r."leagueId", r."seasonId", p.id, e."coveredFrom", to_jsonb(p)
FROM "redraft_roster_players" p JOIN "redraft_rosters" r ON r.id = p."rosterId"
JOIN "redraft_lineup_history_epochs" e ON e."leagueId" = r."leagueId"
WHERE p."droppedAt" IS NULL;

UPDATE "leagues" l SET settings = COALESCE(l.settings, '{}'::jsonb) || '{"lineup_history_version":1}'::jsonb
WHERE EXISTS (SELECT 1 FROM "redraft_rosters" r WHERE r."leagueId" = l.id)
  AND l.sport::text IN ('NFL','NBA','NHL','MLB') AND lower(COALESCE(l."leagueType", 'redraft')) = 'redraft';

CREATE FUNCTION capture_redraft_player_state() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b JSONB; a JSONB; scope_record RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN b := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN a := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' AND
    (b - ARRAY['isLocked','injuryStatus','playerName','byeWeek']) =
    (a - ARRAY['isLocked','injuryStatus','playerName','byeWeek']) THEN RETURN NEW; END IF;
  SELECT "leagueId", "seasonId" INTO scope_record FROM "redraft_rosters"
  WHERE id = COALESCE(a->>'rosterId', b->>'rosterId');
  -- Parent cascade deletion removes its history as well.
  IF scope_record."leagueId" IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND b->>'rosterId' <> a->>'rosterId' AND NOT EXISTS (
    SELECT 1 FROM "redraft_rosters" WHERE id = b->>'rosterId'
      AND "leagueId" = scope_record."leagueId" AND "seasonId" = scope_record."seasonId"
  ) THEN RAISE EXCEPTION 'Redraft ownership move must remain within its league and season'; END IF;
  INSERT INTO "redraft_lineup_history_epochs" ("leagueId") VALUES (scope_record."leagueId") ON CONFLICT DO NOTHING;
  INSERT INTO "redraft_player_state_events" ("leagueId", "seasonId", "sourcePlayerRowId", "beforeState", "afterState")
  VALUES (scope_record."leagueId", scope_record."seasonId", COALESCE(a->>'id', b->>'id'), b, a);
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER "redraft_player_state_capture" AFTER INSERT OR UPDATE OR DELETE
ON "redraft_roster_players" FOR EACH ROW EXECUTE FUNCTION capture_redraft_player_state();
