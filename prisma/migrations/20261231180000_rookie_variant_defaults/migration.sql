-- Preserve saved league choices. Only new rows inherit these defaults.
ALTER TABLE "devy_league_configs"
  ALTER COLUMN "rookieDraftType" SET DEFAULT 'linear',
  ALTER COLUMN "rookiePickOrderMethod" SET DEFAULT 'max_pf';

ALTER TABLE "c2c_league_configs"
  ALTER COLUMN "rookieDraftType" SET DEFAULT 'linear',
  ALTER COLUMN "rookiePickOrderMethod" SET DEFAULT 'max_pf';
