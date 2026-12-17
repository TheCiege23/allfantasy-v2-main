-- Durable evidence from complete provider responses. It has no cache TTL and
-- cannot be read or written by anonymous/authenticated database roles.
CREATE TABLE sports_stat_coverage (
  sport TEXT NOT NULL,
  source TEXT NOT NULL,
  "periodId" TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('game', 'week')),
  "identitySpace" TEXT NOT NULL CHECK ("identitySpace" IN ('canonical', 'sleeper')),
  season INTEGER NOT NULL,
  week INTEGER,
  "startTime" TIMESTAMPTZ NOT NULL,
  "endTime" TIMESTAMPTZ NOT NULL,
  teams TEXT[] NOT NULL CHECK (cardinality(teams) >= 2),
  "participantIds" TEXT[] NOT NULL CHECK (cardinality("participantIds") > 0),
  "gameKeys" TEXT[] NOT NULL CHECK (cardinality("gameKeys") > 0),
  "recordedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (sport, source, "periodId"),
  CHECK ("endTime" >= "startTime"),
  CHECK ((kind = 'game' AND "identitySpace" = 'canonical' AND source = 'rolling_insights_live')
      OR (kind = 'week' AND "identitySpace" = 'sleeper' AND source = 'sleeper_weekly_stats'))
);
CREATE INDEX sports_stat_coverage_window_idx ON sports_stat_coverage (sport, "startTime");
CREATE INDEX sports_stat_coverage_week_idx ON sports_stat_coverage (sport, season, week);
ALTER TABLE sports_stat_coverage ENABLE ROW LEVEL SECURITY;
