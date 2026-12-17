ALTER TABLE redraft_player_state_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE redraft_lineup_history_epochs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION capture_redraft_player_state() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b JSONB; a JSONB; scope_record RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN b := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN a := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' AND
    (b - ARRAY['isLocked','injuryStatus','playerName','byeWeek']) =
    (a - ARRAY['isLocked','injuryStatus','playerName','byeWeek']) THEN RETURN NEW; END IF;
  SELECT "leagueId", "seasonId" INTO scope_record FROM redraft_rosters
  WHERE id = COALESCE(a->>'rosterId', b->>'rosterId');
  -- A roster's ON DELETE CASCADE has already removed the parent row. Recover
  -- its scope from the ledger so deletion closes the ownership interval.
  IF scope_record."leagueId" IS NULL AND TG_OP = 'DELETE' THEN
    SELECT "leagueId", "seasonId" INTO scope_record FROM redraft_player_state_events
    WHERE "sourcePlayerRowId" = OLD.id ORDER BY sequence DESC LIMIT 1;
  END IF;
  IF scope_record."leagueId" IS NULL OR NOT EXISTS (SELECT 1 FROM leagues WHERE id = scope_record."leagueId")
    THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND b->>'rosterId' <> a->>'rosterId' AND NOT EXISTS (
    SELECT 1 FROM redraft_rosters WHERE id = b->>'rosterId'
      AND "leagueId" = scope_record."leagueId" AND "seasonId" = scope_record."seasonId"
  ) THEN RAISE EXCEPTION 'Redraft ownership move must remain within its league and season'; END IF;
  INSERT INTO redraft_lineup_history_epochs ("leagueId") VALUES (scope_record."leagueId") ON CONFLICT DO NOTHING;
  INSERT INTO redraft_player_state_events ("leagueId", "seasonId", "sourcePlayerRowId", "beforeState", "afterState")
  VALUES (scope_record."leagueId", scope_record."seasonId", COALESCE(a->>'id', b->>'id'), b, a);
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE FUNCTION protect_redraft_player_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM leagues WHERE id = OLD."leagueId") THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Redraft player state history is append-only';
END $$;
CREATE TRIGGER redraft_player_history_immutable BEFORE UPDATE OR DELETE ON redraft_player_state_events
FOR EACH ROW EXECUTE FUNCTION protect_redraft_player_history();
