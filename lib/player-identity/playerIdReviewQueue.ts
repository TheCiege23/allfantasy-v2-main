import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logStructured } from '@/lib/logging/structured'

/**
 * The review queue for rostered player ids that match no player record (build plan Phase 1:
 * "unmatched players go to a review queue").
 *
 * Before this, an id the app could not match was shown as a bare id (or a name with nothing behind
 * it) and recorded nowhere, so nobody could see which ids to fix. Measured on production 2026-12-12
 * (`scripts/report-player-id-match-rate.ts`): 1,015 unmatched rostered slots across 12 platform/sport
 * pairs, plus 200 that only had a name.
 *
 * ── How it stays cheap on a read path ───────────────────────────────────────────────────────────
 *
 * It is fed by `resolveRosterPlayerIdentities`, which Chimmy and the roster screens call on every
 * read. So:
 *   - only MISSES are written (0.3% of rostered slots today);
 *   - each (platform, sport, id) is written at most once per process every 6 hours;
 *   - one batched INSERT ... ON CONFLICT per call, bounded to 500 rows a statement;
 *   - it never throws and never delays the caller (the resolver does not await it).
 *
 * The table holds one row per distinct id, so its size tracks the number of real gaps, not traffic.
 * That is deliberate: the per-event `player_identity_mismatch_logs` table once reached 73% of the
 * database without ever being read (see `playerMismatchLogger.ts`).
 */

export type ReviewKind = 'player' | 'team_defense'
export type UnmatchedPlayerId = { id: string; name: string | null }

/** Sleeper writes "0" into an empty lineup slot; it is not a player. */
const NOT_A_PLAYER = new Set(['0'])
const MAX_ID_LENGTH = 160
const THROTTLE_MS = 6 * 60 * 60 * 1000
const MAX_TRACKED = 50_000
const CHUNK_ROWS = 500

const recent = new Map<string, number>()

/**
 * Team defenses get their own kind: no platform but Sleeper matches them today, and they need a
 * team-defense id rather than a player link. ESPN writes a defense as a negative id (-16026); native
 * leagues write a team code (`CIN`) or `nfl:def:ARI`.
 */
export function reviewKindFor(platform: string, id: string): ReviewKind {
  if (platform === 'espn' && /^-\d+$/.test(id)) return 'team_defense'
  if (/^(nfl:)?def:/i.test(id)) return 'team_defense'
  if (/^[A-Z]{2,3}$/.test(id)) return 'team_defense'
  return 'player'
}

/** A pasted Yahoo import stores `yahoo-paste:<name>|<pos>|<team>`; the name is the useful part. */
export function reviewDisplayName(id: string, name: string | null | undefined): string | null {
  const given = String(name ?? '').trim()
  if (given) return given.slice(0, MAX_ID_LENGTH)
  const pasted = /^yahoo-paste:([^|]+)\|/i.exec(id)
  return pasted ? pasted[1].trim().slice(0, MAX_ID_LENGTH) : null
}

export function playerIdReviewQueueDisabled(): boolean {
  return process.env.PLAYER_ID_REVIEW_QUEUE === 'off'
}

/**
 * Record ids that matched no player record. Never throws; resolves to what it did.
 * `now` is injectable for tests.
 */
export async function queueUnmatchedPlayerIds(
  platform: string,
  sport: string,
  entries: readonly UnmatchedPlayerId[],
  now: number = Date.now(),
): Promise<{ queued: number; skipped: number; ok: boolean }> {
  const p = String(platform ?? '').trim().toLowerCase().slice(0, 32)
  const s = String(sport ?? '').trim().toUpperCase().slice(0, 16)
  if (playerIdReviewQueueDisabled() || !p || !s) return { queued: 0, skipped: entries.length, ok: true }

  const rows = new Map<string, { id: string; name: string | null; kind: ReviewKind; key: string }>()
  for (const e of entries) {
    const id = String(e?.id ?? '').trim()
    if (!id || NOT_A_PLAYER.has(id) || id.length > MAX_ID_LENGTH || rows.has(id)) continue
    const key = `${p}|${s}|${id}`
    const last = recent.get(key)
    if (last !== undefined && now - last < THROTTLE_MS) continue
    rows.set(id, { id, name: reviewDisplayName(id, e.name), kind: reviewKindFor(p, id), key })
  }
  const list = [...rows.values()]
  if (list.length === 0) return { queued: 0, skipped: entries.length, ok: true }

  if (recent.size + list.length > MAX_TRACKED) recent.clear()
  for (const r of list) recent.set(r.key, now)

  try {
    for (let i = 0; i < list.length; i += CHUNK_ROWS) {
      const chunk = list.slice(i, i + CHUNK_ROWS)
      const values = chunk.map(
        (r) => Prisma.sql`(
          md5(random()::text || clock_timestamp()::text),
          ${p}::varchar(32), ${s}::varchar(16), ${r.id}::varchar(160), ${r.name}::varchar(160),
          ${r.kind}::varchar(24), 1, NOW(), NOW(), NOW(), NOW()
        )`,
      )
      await prisma.$executeRaw`
        INSERT INTO "player_id_review_items" (
          "id", "platform", "sport", "provider_player_id", "display_name", "kind",
          "seen_count", "first_seen_at", "last_seen_at", "created_at", "updated_at"
        )
        VALUES ${Prisma.join(values)}
        ON CONFLICT ("platform", "sport", "provider_player_id") DO UPDATE SET
          "seen_count" = "player_id_review_items"."seen_count" + 1,
          "last_seen_at" = EXCLUDED."last_seen_at",
          -- A later sighting with no name must not erase one seen earlier.
          "display_name" = COALESCE(EXCLUDED."display_name", "player_id_review_items"."display_name"),
          "updated_at" = EXCLUDED."updated_at"
      `
    }
    return { queued: list.length, skipped: entries.length - list.length, ok: true }
  } catch (error) {
    // Let the next read try again rather than hiding these ids for 6 hours.
    for (const r of list) recent.delete(r.key)
    logStructured('warn', 'player_id_review_queue', 'write_failed', {
      platform: p,
      sport: s,
      ids: list.length,
      error: error instanceof Error ? error.message.slice(0, 300) : String(error),
    })
    return { queued: 0, skipped: entries.length, ok: false }
  }
}

export function __resetPlayerIdReviewQueueForTests(): void {
  recent.clear()
}
