import "server-only"
import { getCfbdApiKey } from "@/lib/cfbd-env"
import { prisma } from "@/lib/prisma"
import { cfpSeedsCacheKey, readCfpSeeds, validateCfpSeeds } from "./cfpSeeds"
import { applyPlayoffSeedsToChallenges } from "./playoffSeeding"
import { mapOfficialCfpGames } from "./cfpOfficialBracket"
import { readSingleGameSchedule, scheduleCacheKey, validateSingleGameSchedule } from "./singleGameSchedule"
import { syncCfpOfficialResults } from "./syncCfpOfficialResults"

/** CFBD publishes actual playoff seeds separately from its committee rankings. */
export function parseOfficialCfpField(payload: unknown, season: number): string[] | null {
  if (!payload || typeof payload !== "object") return null
  const data = payload as { season?: unknown; competition?: unknown; status?: unknown; teamCount?: unknown; participants?: unknown }
  if (data.season !== season || data.competition !== "cfp" || !["selected", "in_progress", "completed"].includes(String(data.status)) || data.teamCount !== 12 || !Array.isArray(data.participants) || data.participants.length !== 12) return null
  const seeds: string[] = Array(12).fill("")
  for (const item of data.participants) {
    const row = item as { seed?: unknown; team?: { school?: unknown } }
    if (!Number.isInteger(row?.seed) || Number(row.seed) < 1 || Number(row.seed) > 12 || typeof row.team?.school !== "string" || seeds[Number(row.seed) - 1]) return null
    seeds[Number(row.seed) - 1] = row.team.school
  }
  const checked = validateCfpSeeds(seeds)
  return checked.ok ? checked.seeds : null
}

/** A postponed game moves by hours or days. Anything further is more likely bad provider data. */
const MAX_KICKOFF_MOVE_MS = 7 * 24 * 60 * 60 * 1000

export async function syncCfpOfficialField(input: { season: number; apply: boolean; now?: Date }) {
  const now = input.now ?? new Date()
  // The selection is in December. Avoid polling the paid feed throughout the regular season.
  if (input.season === now.getUTCFullYear() && now.getUTCMonth() < 11) return { status: "before-selection-window" as const, ok: true }
  const key = getCfbdApiKey()
  if (!key) return { status: "provider-not-configured" as const, ok: false }
  let response: Response
  try {
    response = await fetch(`https://api.collegefootballdata.com/playoffs/cfp?year=${input.season}`, {
      headers: { Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(8000),
    })
  } catch {
    return { status: "provider-unavailable" as const, ok: false }
  }
  if (response.status === 404) return { status: "not-selected" as const, ok: true }
  // A 5xx, a rate limit or a request timeout is the provider having a bad moment, the same
  // as not answering at all: nothing was written and the next run asks again. Only a reply
  // the provider will keep giving (a rejected key, a bad request) is an error for a person.
  if (response.status >= 500 || response.status === 429 || response.status === 408) {
    return { status: "provider-unavailable" as const, ok: false, httpStatus: response.status }
  }
  if (!response.ok) return { status: "provider-error" as const, ok: false, httpStatus: response.status }
  const payload = await response.json().catch(() => null) as { status?: unknown } | null
  if (payload?.status === "scheduled") return { status: "not-selected" as const, ok: true }
  const seeds = parseOfficialCfpField(payload, input.season)
  if (!seeds) return { status: "invalid-provider-field" as const, ok: false }
  // CFP can change its bracket paths. Never seed our fixed board unless the
  // provider's actual first-round, bye and feeder links match our topology.
  const games = mapOfficialCfpGames(payload)
  const checkedSchedule = validateSingleGameSchedule("ncaaf", games)
  if (!games || !checkedSchedule.ok) return { status: "unsupported-or-incomplete-bracket" as const, ok: false }
  const prior = await readCfpSeeds(input.season)
  if (prior && prior.seeds.some((name, index) => name !== seeds[index])) {
    // Existing fields may have picks and results. Corrections require an explicit admin decision.
    return { status: "field-conflict" as const, ok: false }
  }
  if (!input.apply) return { status: "verified-preview" as const, ok: true }
  const previousSchedule = await readSingleGameSchedule("ncaaf", input.season)
  // A postponed game keeps its teams and its place in the bracket and only changes its kickoff,
  // so follow the provider for a schedule this job published itself. Refusing would also stop
  // every other game's result below. An admin's schedule is never changed.
  const moved = (previousSchedule?.games ?? []).flatMap((row, i) => {
    const to = checkedSchedule.games[i]?.startsAt ?? ""
    return row.startsAt === to ? [] : [{ seriesNumber: row.seriesNumber, from: row.startsAt, to }]
  })
  if (previousSchedule && moved.length) {
    const firstKickoffPassed = (rows: Array<{ startsAt: string }>) => Math.min(...rows.map(row => Date.parse(row.startsAt))) <= Date.now()
    // Picks lock at the first kickoff. A move may never reopen them, or lock them on its own.
    const changesLock = firstKickoffPassed(previousSchedule.games) !== firstKickoffPassed(checkedSchedule.games)
    const tooFar = moved.some(game => Math.abs(Date.parse(game.to) - Date.parse(game.from)) > MAX_KICKOFF_MOVE_MS)
    if (previousSchedule.enteredByUserId !== null || changesLock || tooFar) {
      return { status: "schedule-conflict" as const, ok: false, moved }
    }
  }
  const pools = await prisma.playoffBracketChallenge.findMany({ where: { sport: "ncaaf", seasonYear: input.season, isTestMode: false }, select: { id: true } })
  const poolIds = pools.map(pool => pool.id)
  const existing = poolIds.length ? await prisma.playoffBracketSeries.findMany({
    where: { challengeId: { in: poolIds } }, select: { seriesNumber: true, startsAt: true, status: true, homeTeamName: true, awayTeamName: true },
  }) : []
  const fixedSeeds: Record<number, [number, number | null]> = { 1: [8, 9], 2: [5, 12], 3: [7, 10], 4: [6, 11], 5: [1, null], 6: [4, null], 7: [2, null], 8: [3, null] }
  const matchesSeed = (value: string, seed: number) => [seeds[seed - 1], `CFP${seed}`].some(expected => expected.toLowerCase() === value.trim().toLowerCase())
  if (existing.some(row => {
    const game = checkedSchedule.games.find(item => item.seriesNumber === row.seriesNumber)
    const fixed = fixedSeeds[row.seriesNumber]
    if (fixed && (!matchesSeed(row.homeTeamName, fixed[0]) || (fixed[1] && !matchesSeed(row.awayTeamName, fixed[1])))) return true
    const move = moved.find(item => item.seriesNumber === row.seriesNumber)
    if (move && row.status === "final" && Date.parse(move.to) > Date.now()) return true
    return !game || (row.startsAt && row.startsAt.toISOString() !== game.startsAt && row.startsAt.toISOString() !== move?.from) ||
      (!previousSchedule && (row.status !== "scheduled" || (row.startsAt && row.startsAt.getTime() <= Date.now())))
  })) return { status: "schedule-conflict" as const, ok: false }
  if (!previousSchedule && checkedSchedule.games.some(game => Date.parse(game.startsAt) <= Date.now())) {
    return { status: "schedule-already-started" as const, ok: false }
  }
  await prisma.$transaction(async tx => {
    if (!previousSchedule) {
      const record = { sport: "ncaaf", season: input.season, games: checkedSchedule.games, enteredAt: new Date().toISOString(), enteredByUserId: null }
      // Create-only: never replace an admin's concurrently published schedule.
      await tx.sportsDataCache.create({ data: { cacheKey: scheduleCacheKey("ncaaf", input.season), data: record, expiresAt: new Date(Date.UTC(input.season + 3, 0, 1)) } })
    } else if (previousSchedule.enteredByUserId === null) {
      // Keep provider kickoff, bowl and venue details current without replacing an admin's schedule.
      const merged = previousSchedule.games.map((old, i) => ({ ...old,
        startsAt: checkedSchedule.games[i].startsAt,
        label: checkedSchedule.games[i].label || old.label,
        venue: checkedSchedule.games[i].venue === "Venue TBA" ? old.venue : checkedSchedule.games[i].venue,
      }))
      if (JSON.stringify(merged) !== JSON.stringify(previousSchedule.games)) {
        const updated = await tx.sportsDataCache.updateMany({
          where: { cacheKey: scheduleCacheKey("ncaaf", input.season), data: { equals: previousSchedule as any } },
          data: { data: { ...previousSchedule, games: merged, enteredAt: new Date().toISOString() } as any },
        })
        if (updated.count !== 1) throw new Error("CFP schedule changed concurrently")
      }
    }
    if (!prior) {
      // Create-only: a concurrent manual field must never be overwritten by automation.
      const record = { season: input.season, seeds, enteredAt: new Date().toISOString(), enteredByUserId: null }
      await tx.sportsDataCache.create({ data: { cacheKey: cfpSeedsCacheKey(input.season), data: record, expiresAt: new Date(Date.UTC(input.season + 3, 0, 1)) } })
    }
    for (const game of moved) {
      await tx.playoffBracketSeries.updateMany({ where: { challengeId: { in: poolIds }, seriesNumber: game.seriesNumber, startsAt: new Date(game.from) }, data: { startsAt: new Date(game.to) } })
    }
    for (const game of checkedSchedule.games) {
      await tx.playoffBracketSeries.updateMany({ where: { challengeId: { in: poolIds }, seriesNumber: game.seriesNumber, startsAt: null, status: "scheduled" }, data: { startsAt: new Date(game.startsAt) } })
    }
  })
  if (moved.length) console.info("[cfp-schedule] followed the provider's new kickoff", JSON.stringify(moved))
  // Retry any pools missed by a previous partial sweep; already seeded pools are idempotent.
  const sweep = await applyPlayoffSeedsToChallenges(poolIds)
  if (sweep.errors.length) return { status: "publish-failed" as const, ok: false }
  const results = poolIds.length ? await syncCfpOfficialResults({ season: input.season, payload, games }) : { published: 0, failures: 0 }
  return results.failures ? { status: "results-failed" as const, ok: false, results } : { status: prior ? "current" as const : "published" as const, ok: true, results }
}
