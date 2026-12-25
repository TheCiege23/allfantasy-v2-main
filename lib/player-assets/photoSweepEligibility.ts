import { prisma } from '@/lib/prisma'

/**
 * Who the scheduled photo sweep looks up: everyone except FORMER players.
 *
 * On 2026-12-25 the nightly run spent its four minutes on baseball and found 132 photos, 123 of them of
 * players the source lists as inactive, while current players in other sports waited for their turn.
 *
 * NEITHER OBVIOUS SIGNAL IS SAFE ALONE, so a player is former only when every one of them agrees
 * (measured on production, 2026-12-25):
 *   - `Player.active` is a copy, mostly from 2026-07-21. It calls 307 MLB, 175 NHL and 480 soccer players
 *     former whom the source lists as active today.
 *   - `SportsPlayer.status` changes daily but says INACT for injured and scratched players too.
 *   - College football: the flag is true for all 44,887 players, and the source says INACT for 87% of the
 *     players on a current FBS roster (4,204 of 4,834). There a CFBD roster row is what proves "current".
 *   - Someone on a user's team is never skipped, whatever the rest says.
 * A player no source has a status for is unknown, not former, so he is kept.
 */
const NOT_PLAYING = ['INACTIVE', 'INACT', 'RETIRED', 'RET', 'NA', 'FREE AGENT', 'FA', 'COACHING']

/**
 * Canonical ids of the sport's current players, or null when that cannot be worked out. Null means
 * "do not filter": a failed query costs a less focused run, never a player.
 */
export async function loadCurrentPlayerIds(sport: string): Promise<Set<string> | null> {
  // The canonical flag says nothing in college football; see above.
  const flagCounts = sport !== 'NCAAF'
  try {
    // Every step joins whole per-sport sets, so Postgres hashes them instead of probing row by row.
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      WITH people AS MATERIALIZED (
        SELECT id, active,
               CASE WHEN jsonb_typeof(provider_ids::jsonb) = 'object' THEN provider_ids::jsonb ELSE '{}'::jsonb END AS ids
        FROM "Player" WHERE sport = ${sport}
      ),
      source_rows AS MATERIALIZED (
        SELECT source, "externalId" AS xid, upper(coalesce(status, '')) AS status
        FROM "SportsPlayer" WHERE sport = ${sport}
      ),
      listed AS (
        SELECT people.id, bool_or(s.status <> ALL (${NOT_PLAYING}::text[])) AS playing
        FROM people
        CROSS JOIN LATERAL jsonb_each_text(people.ids) AS k(source, xid)
        JOIN source_rows s ON s.source = k.source AND s.xid = k.xid
        GROUP BY people.id
      ),
      rostered AS MATERIALIZED (
        SELECT DISTINCT "playerId" AS pid FROM redraft_roster_players
        WHERE "droppedAt" IS NULL AND upper(sport) = ${sport}
      ),
      identities AS MATERIALIZED (
        SELECT "rollingInsightsId" AS ri, "cfbdId" AS cfbd, "fantraxId" AS fantrax, "sleeperId" AS sleeper
        FROM "PlayerIdentityMap" WHERE sport = ${sport} AND "rollingInsightsId" IS NOT NULL
      ),
      kept_ri AS (
        SELECT pid AS ri FROM rostered
        UNION SELECT i.ri FROM identities i JOIN rostered r ON r.pid = i.fantrax
        UNION SELECT i.ri FROM identities i JOIN rostered r ON r.pid = i.sleeper
        UNION SELECT i.ri FROM identities i JOIN source_rows s ON s.source = 'cfbd' AND s.xid = i.cfbd
      )
      SELECT people.id FROM people
      LEFT JOIN listed ON listed.id = people.id
      WHERE (${flagCounts} AND people.active)
         OR listed.id IS NULL
         OR listed.playing
         OR (people.ids ->> 'rolling_insights') IN (SELECT ri FROM kept_ri)
         OR regexp_replace(people.ids ->> 'sleeper', '^sleeper[-_:]', '') IN (SELECT pid FROM rostered)`
    // No current players at all is a broken read, not a sport that ended.
    return rows.length > 0 ? new Set(rows.map((row) => row.id)) : null
  } catch (err) {
    console.warn('[photo-sweep] current-player list failed, sweeping everyone:', err instanceof Error ? err.message : String(err))
    return null
  }
}
