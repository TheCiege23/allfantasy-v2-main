-- Phase 1: review queue of rostered player ids that match no player record.
-- Additive only: one new table, nothing existing is altered.
-- CreateTable
CREATE TABLE "player_id_review_items" (
    "id" TEXT NOT NULL,
    "platform" VARCHAR(32) NOT NULL,
    "sport" VARCHAR(16) NOT NULL,
    "provider_player_id" VARCHAR(160) NOT NULL,
    "display_name" VARCHAR(160),
    "kind" VARCHAR(24) NOT NULL DEFAULT 'player',
    "status" VARCHAR(16) NOT NULL DEFAULT 'open',
    "seen_count" INTEGER NOT NULL DEFAULT 1,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "linked_identity_id" TEXT,
    "resolved_at" TIMESTAMP(3),
    "resolved_by_user_id" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "player_id_review_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "player_id_review_items_status_sport_platform_idx" ON "player_id_review_items"("status", "sport", "platform");

-- CreateIndex
CREATE INDEX "player_id_review_items_last_seen_at_idx" ON "player_id_review_items"("last_seen_at");

-- CreateIndex
CREATE UNIQUE INDEX "player_id_review_items_platform_sport_provider_player_id_key" ON "player_id_review_items"("platform", "sport", "provider_player_id");

