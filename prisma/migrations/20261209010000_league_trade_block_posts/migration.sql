CREATE TABLE "league_trade_block_posts" (
  "roster_id" TEXT NOT NULL,
  "published_by" TEXT NOT NULL,
  "details" JSONB NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "league_trade_block_posts_pkey" PRIMARY KEY ("roster_id"),
  CONSTRAINT "league_trade_block_posts_roster_id_fkey"
    FOREIGN KEY ("roster_id") REFERENCES "rosters" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
