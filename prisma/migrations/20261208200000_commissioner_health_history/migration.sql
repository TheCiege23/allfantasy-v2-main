CREATE TABLE "commissioner_health_history" (
  "leagueId" TEXT NOT NULL,
  "day" DATE NOT NULL,
  "score" INTEGER NOT NULL CHECK ("score" BETWEEN 0 AND 100),
  CONSTRAINT "commissioner_health_history_pkey" PRIMARY KEY ("leagueId", "day"),
  CONSTRAINT "commissioner_health_history_leagueId_fkey" FOREIGN KEY ("leagueId")
    REFERENCES "leagues"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
