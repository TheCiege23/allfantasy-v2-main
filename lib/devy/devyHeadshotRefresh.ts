import { prisma } from '@/lib/prisma'
import type { RunBudget } from '@/lib/cron/runBudget'
import { isPlaceholderHeadshot } from '@/lib/player-assets/apiSportsPlaceholder'
import { writeCanonicalHeadshot } from '@/lib/player-assets/canonicalHeadshotWrite'
import { isServedImage } from '@/lib/player-assets/servedImage'
import { DEFENSE_POSITIONS } from '@/lib/player-match/verifiedNameMatch'

/**
 * Headshots for devy players, derived from the id we already hold.
 *
 * WHY THIS IS POSSIBLE AT ALL. `DevyPlayer.cfbdId` is not a CFBD-private key —
 * CFBD sources its athlete ids from ESPN, so the value is an ESPN athlete id and
 * addresses ESPN's public headshot CDN directly. Measured 2026-08-28 against the
 * ten highest-projected prospects: 9 of 10 returned a real PNG (Jeremiah Smith
 * 271 KB, Arch Manning 220 KB); one 404'd. No new provider, no key, no quota.
 *
 * WHY IT WAS EMPTY. `DevyPlayer.headshotUrl` was 0 of 1,718, and
 * `SportsPlayer` NCAAF was 66 of 73,883 — 68,637 of those rows come from Rolling
 * Insights, which carries no images at all. The existing `sync-player-images`
 * cron does cover NCAAF, but it rotates one sport per day and caps at 500, so
 * college would take centuries to drain. Nothing was broken; nothing could ever
 * finish.
 *
 * 🛑 ONLY A VERIFIED URL IS EVER WRITTEN. A derived URL that 404s is worse than
 * no URL: it looks like data, passes every null check, and renders a broken
 * image. So each candidate is HEAD-checked and stored only on a 200 that is
 * actually an image with real bytes. A miss leaves NULL, which is the honest
 * value and is what the UI already knows how to handle.
 *
 * ⚠ MISSES ARE RE-CHECKED ON PURPOSE, and that is not waste. ESPN adds headshots
 * through the season — a true freshman with no photo in August often has one by
 * October. Because the drain selects on `headshotUrl IS NULL`, those ~10% come
 * back around naturally. Recording a permanent "no photo" sentinel would freeze
 * a temporary absence into a fact.
 */

/** ESPN's public college-football headshot CDN, keyed by athlete id. */
const ESPN_CFB_HEADSHOT_BASE = 'https://a.espncdn.com/i/headshots/college-football/players/full/'
const ESPN_CFB_HEADSHOT = (athleteId: string) => `${ESPN_CFB_HEADSHOT_BASE}${athleteId}.png`

/** Concurrency. Enough to drain 1,718 inside a cron budget, gentle on a CDN. */
const CONCURRENCY = 8
const REQUEST_TIMEOUT_MS = 10_000

/** Leave room to finish the writes rather than being killed mid-batch. */
const MIN_RUNWAY_MS = 20_000

export interface DevyHeadshotRefreshResult {
  checked: number
  written: number
  missing: number
  errors: number
  deferred: boolean
  skipped?: string
  /** Photos a `SportsPlayer` row already held, copied to the player it is linked to. */
  carried?: number
}

async function resolveHeadshot(athleteId: string): Promise<string | null> {
  const url = ESPN_CFB_HEADSHOT(athleteId)
  // A network failure reads as a miss here, which leaves the row as it was and the next
  // run tries again — a transient blip is not recorded as a permanent absence.
  return (await isServedImage(url, { timeoutMs: REQUEST_TIMEOUT_MS })) ? url : null
}

/**
 * Resolve headshots for players that do not have one yet.
 *
 * Drains oldest-first and resumes: each run takes the next slice, so the whole
 * pool fills over a few ticks without any run needing to hold all of it.
 */
export async function refreshDevyHeadshots(
  budget: RunBudget,
  limit = 400,
): Promise<DevyHeadshotRefreshResult> {
  const result: DevyHeadshotRefreshResult = {
    checked: 0,
    written: 0,
    missing: 0,
    errors: 0,
    deferred: false,
  }

  if (budget.exhausted() || budget.remainingMs() < MIN_RUNWAY_MS) {
    return { ...result, deferred: true, skipped: 'no runway' }
  }

  const candidates = await prisma.devyPlayer.findMany({
    where: { cfbdId: { not: null }, headshotUrl: null },
    select: { id: true, cfbdId: true },
    orderBy: { updatedAt: 'asc' },
    take: limit,
  })

  if (candidates.length === 0) return result

  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor++
      if (index >= candidates.length) return
      if (budget.exhausted() || budget.remainingMs() < MIN_RUNWAY_MS) {
        result.deferred = true
        return
      }
      const player = candidates[index]
      const athleteId = player.cfbdId
      if (!athleteId) continue

      result.checked += 1
      const url = await resolveHeadshot(athleteId)
      if (!url) {
        result.missing += 1
        continue
      }
      try {
        await prisma.devyPlayer.update({
          where: { id: player.id },
          data: { headshotUrl: url },
        })
        result.written += 1
      } catch {
        result.errors += 1
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
  return result
}

/**
 * Carry a verified ESPN headshot onto the canonical player, so
 * `/api/player/resolve-headshot` stops serving the api-sports picture from its
 * `PlayerImage` cache (and `Player.imageUrl` stops disagreeing with `SportsPlayer`).
 *
 * Linked through `PlayerProviderIdentity` (provider `cfbd`) — the FK-backed identity
 * row, never a name match, for the reason in the doc comment below.
 *
 * `Player.imageUrl` is only overwritten when it is empty, an api-sports URL, or
 * the exact URL this row held before: a different, non-api-sports image came from
 * somewhere else and is not ours to replace. Best-effort — the `SportsPlayer` write
 * already landed, and a failure here must not count that row as an error.
 */
async function writeCanonicalCollegeHeadshot(
  athleteId: string,
  url: string,
  previousUrl: string | null,
): Promise<void> {
  try {
    const identity = await prisma.playerProviderIdentity.findFirst({
      where: { provider: 'cfbd', sportKey: 'NCAAF', providerPlayerId: athleteId, playerId: { not: null } },
      select: { playerId: true },
    })
    const playerId = identity?.playerId
    if (!playerId) return
    await writeCanonicalHeadshot({
      playerId,
      sportKey: 'NCAAF',
      url,
      previousUrl,
      provider: 'espn',
      logTag: 'devyHeadshotRefresh',
    })
  } catch (err) {
    console.warn('[devyHeadshotRefresh] canonical write failed:', err instanceof Error ? err.message : String(err))
  }
}

/** Photos to carry over in one run. Production had 427 waiting on 2026-12-24. */
const CARRY_LIMIT = 500

/**
 * Copy photos already verified onto `SportsPlayer` to players that still have none.
 *
 * `writeCanonicalCollegeHeadshot` runs only when a row FIRST gets its photo. A row that had one before its
 * player was linked, or before that write existed, holds an ESPN URL and so is never a candidate again:
 * 427 college players had a photo on file and showed none. The nightly name search cannot place them
 * either, because it refuses a player whose school differs, which is every transfer.
 *
 * Same identity rule as the write it catches up on: the `cfbd` identity row links the two, and the URL
 * must be the one that id addresses. The player's own `providerIds` must name the same id, because one
 * player is linked to two. Never a name match. Random order, so photos ESPN has since dropped
 * cannot hold the front of the queue.
 */
async function carryCollegeHeadshotsToPlayers(budget: RunBudget): Promise<number> {
  let carried = 0
  try {
    const waiting = await prisma.$queryRaw<Array<{ playerId: string; athleteId: string }>>`
      SELECT i.player_id AS "playerId", i.provider_player_id AS "athleteId"
      FROM sports_core_player_provider_identities i
      JOIN "Player" p ON p.id = i.player_id AND p.sport = 'NCAAF' AND p.image_url IS NULL
      JOIN "SportsPlayer" s ON s.sport = 'NCAAF' AND s.source = 'cfbd' AND s."externalId" = i.provider_player_id
      WHERE i.provider = 'cfbd' AND i.sport_key = 'NCAAF'
        AND p.provider_ids->>'cfbd' = i.provider_player_id
        AND s."imageUrl" = ${ESPN_CFB_HEADSHOT_BASE}::text || i.provider_player_id || '.png'
      ORDER BY random()
      LIMIT ${CARRY_LIMIT}
    `
    let cursor = 0
    const worker = async (): Promise<void> => {
      while (cursor < waiting.length && budget.remainingMs() >= MIN_RUNWAY_MS) {
        const { playerId, athleteId } = waiting[cursor++]!
        const url = await resolveHeadshot(athleteId)
        if (url && await writeCanonicalHeadshot({
          playerId, sportKey: 'NCAAF', url, previousUrl: null, provider: 'espn', logTag: 'devyHeadshotRefresh',
        })) carried += 1
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
  } catch (err) {
    console.warn('[devyHeadshotRefresh] carry-over failed:', err instanceof Error ? err.message : String(err))
  }
  return carried
}

/**
 * The same derivation for `SportsPlayer`, which is the table the player cards
 * and search actually read — the devy pool is only 1,718 of 73,883 NCAAF rows.
 *
 * ⚠ CFBD-SOURCED ROWS ONLY, AND THAT LIMIT IS THE POINT. `SportsPlayer.externalId`
 * means different things per `source`: CFBD rows carry the ESPN athlete id
 * (7 digits, verified 12/12 against the CDN), while the 68,637 Rolling Insights
 * rows carry RI's own internal id (2-5 digits, e.g. `340`). Feeding an RI id to
 * this URL either 404s or — far worse — resolves to a DIFFERENT person who
 * happens to own that ESPN id.
 *
 * 🛑 DO NOT "FIX" THE RI ROWS BY MATCHING ON NAME. This repo already learned
 * that from the player dedupe: same name is not a safe key. The live example is
 * the card that prompted this work — `Josh Allen`, CB, Temple, an RI row. Name
 * matching would hand him Buffalo's quarterback's headshot with total
 * confidence. An empty card is honest; a confidently wrong face is not.
 */
export async function refreshCollegeSportsPlayerHeadshots(
  budget: RunBudget,
  limit = 400,
): Promise<DevyHeadshotRefreshResult> {
  const result: DevyHeadshotRefreshResult = {
    checked: 0,
    written: 0,
    missing: 0,
    errors: 0,
    deferred: false,
  }

  if (budget.exhausted() || budget.remainingMs() < MIN_RUNWAY_MS) {
    return { ...result, deferred: true, skipped: 'no runway' }
  }

  result.carried = await carryCollegeHeadshotsToPlayers(budget)

  // ⚠ AN api-sports URL IS A CANDIDATE TOO, NOT A FINISHED ROW. Selecting only
  // `imageUrl: null` left 4,728 of 5,226 CFBD rows (measured 2026-10-01) holding an
  // api-sports URL that the headshot cron had mirrored in from a NAME match — and 58
  // of 60 sampled were api-sports' stock "image not available" picture. Those rows
  // were never NULL, so this drain never saw them. ESPN keyed by the row's own
  // athlete id beats a name-matched api-sports image whether or not that image is a
  // placeholder, so a verified ESPN hit replaces it unconditionally.
  //
  // Ordered by `updatedAt`, and every checked row is touched (below), so the batch
  // ROTATES. Ordered by `fetchedAt` with misses left untouched, the ~10% of players
  // ESPN has no photo of would sit at the head of the queue forever once they
  // outnumber `limit` — which 4,728 candidates guarantee.
  const candidates = await prisma.sportsPlayer.findMany({
    where: {
      sport: 'NCAAF',
      source: 'cfbd',
      OR: [{ imageUrl: null }, { imageUrl: { startsWith: 'https://media.api-sports.io/' } }],
    },
    select: { id: true, externalId: true, imageUrl: true },
    orderBy: { updatedAt: 'asc' },
    take: limit,
  })

  if (candidates.length === 0) return result

  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor++
      if (index >= candidates.length) return
      if (budget.exhausted() || budget.remainingMs() < MIN_RUNWAY_MS) {
        result.deferred = true
        return
      }
      const player = candidates[index]
      if (!player.externalId) continue

      result.checked += 1
      const url = await resolveHeadshot(player.externalId)
      try {
        if (!url) {
          result.missing += 1
          // No ESPN photo. Drop a CONFIRMED placeholder — initials are honest, a stock
          // picture is not — and otherwise rewrite the same value, which only moves
          // `updatedAt` so the row goes to the back of the queue. `null` from the
          // placeholder check means "could not tell": keep the URL.
          const fake = player.imageUrl ? (await isPlaceholderHeadshot(player.imageUrl)) === true : false
          await prisma.sportsPlayer.update({
            where: { id: player.id },
            data: { imageUrl: fake ? null : player.imageUrl },
          })
          continue
        }
        await prisma.sportsPlayer.update({ where: { id: player.id }, data: { imageUrl: url } })
        await writeCanonicalCollegeHeadshot(player.externalId, url, player.imageUrl)
        result.written += 1
      } catch {
        result.errors += 1
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
  return result
}

/** Where the linked-defender pass stopped. A cursor, because `updatedAt` cannot order these rows. */
export const LINKED_DEFENDER_HEADSHOT_STATE_KEY = 'espn:ncaaf:linked-defender-headshots:v1'
const LINKED_DEFENDER_STATE_TTL_MS = 365 * 24 * 60 * 60 * 1000

/**
 * ESPN headshots for the college defenders whose row is ROLLING INSIGHTS', reached by identity.
 *
 * The pass above reads CFBD rows only, and defenders have none, so 48 of the 2,129 on users' rosters
 * had a photo (2026-12-24) against 2,857 of 3,041 offensive players. This does not break its rule
 * against RI rows: the ESPN id comes from `PlayerIdentityMap.cfbdId` on the identity that holds this
 * row's own RI id (unique per sport), never from the RI id itself and never from a name.
 *
 * It walks identities by id and remembers where it stopped. The nightly RI sync stamps `updatedAt` on
 * every row, so the rotation used above would re-check the same first players each day; the sync does
 * keep a stored photo (`COALESCE`), so what is written here stays.
 */
export async function refreshLinkedCollegeDefenderHeadshots({
  deadlineAt,
  limit = 800,
}: {
  deadlineAt: number
  limit?: number
}): Promise<DevyHeadshotRefreshResult> {
  const result: DevyHeadshotRefreshResult = { checked: 0, written: 0, missing: 0, errors: 0, deferred: false }
  const state = await prisma.sportsDataCache.findUnique({
    where: { cacheKey: LINKED_DEFENDER_HEADSHOT_STATE_KEY },
    select: { data: true },
  })
  const stored = (state?.data as { after?: unknown } | null | undefined)?.after
  const after = typeof stored === 'string' ? stored : null

  const identities = await prisma.playerIdentityMap.findMany({
    where: {
      sport: 'NCAAF',
      position: { in: [...DEFENSE_POSITIONS] },
      cfbdId: { not: null },
      rollingInsightsId: { not: null },
      ...(after ? { id: { gt: after } } : {}),
    },
    select: { id: true, cfbdId: true, rollingInsightsId: true },
    orderBy: { id: 'asc' },
    take: limit,
  })
  const rows = identities.length
    ? await prisma.sportsPlayer.findMany({
        where: {
          sport: 'NCAAF',
          source: 'rolling_insights',
          externalId: { in: identities.map((i) => i.rollingInsightsId!) },
          OR: [{ imageUrl: null }, { imageUrl: { startsWith: 'https://media.api-sports.io/' } }],
        },
        select: { id: true, externalId: true, imageUrl: true },
      })
    : []
  const rowByRiId = new Map(rows.map((row) => [row.externalId, row]))

  let next = 0
  let stoppedAt = identities.length
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++
      if (index >= identities.length) return
      if (Date.now() >= deadlineAt) {
        result.deferred = true
        stoppedAt = Math.min(stoppedAt, index)
        return
      }
      const identity = identities[index]!
      const row = rowByRiId.get(identity.rollingInsightsId!)
      if (!row) continue

      result.checked += 1
      const url = await resolveHeadshot(identity.cfbdId!)
      if (!url) {
        result.missing += 1
        continue
      }
      try {
        await prisma.sportsPlayer.update({ where: { id: row.id }, data: { imageUrl: url } })
        await writeCanonicalCollegeHeadshot(identity.cfbdId!, url, row.imageUrl)
        result.written += 1
      } catch {
        result.errors += 1
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))

  // A short page that was finished is the end of the list: start over next time.
  const finished = stoppedAt === identities.length && identities.length < limit
  const data = { after: finished ? null : stoppedAt > 0 ? identities[stoppedAt - 1]!.id : after }
  const expiresAt = new Date(Date.now() + LINKED_DEFENDER_STATE_TTL_MS)
  await prisma.sportsDataCache.upsert({
    where: { cacheKey: LINKED_DEFENDER_HEADSHOT_STATE_KEY },
    create: { cacheKey: LINKED_DEFENDER_HEADSHOT_STATE_KEY, data, expiresAt },
    update: { data, expiresAt },
  })
  return result
}
