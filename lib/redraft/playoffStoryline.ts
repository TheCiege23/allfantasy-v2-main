/**
 * The playoff and championship story of a native season: the reader that fills the builder's inputs from the rows
 * the season already keeps, the `LeagueStoryline` write, and the league-chat post.
 *
 * 🛑 THE WEEKLY STORY STOPPED AT THE REGULAR SEASON. `score-sync` hands a season in its playoffs to the bracket
 * scorer and never reaches the week finalizer's storyline step, and a playoff game is a `RedraftPlayoffMatchup`,
 * not a `RedraftMatchup`, so the weekly writer found no games anyway. A league heard nothing from the semifinal to
 * the title but a season-end notification. This is called when a round's scores are sealed
 * (lib/playoff-runtime/playoffRoundScoring.ts) and again when the round is advanced
 * (lib/playoff-runtime/resolveNflRedraftPlayoffRuntime.ts), which also covers a game the commissioner settled.
 *
 * Reads Postgres only. No provider is called and no model writes a word (./playoffStoryBuilder.ts).
 *
 * WHERE THE HISTORY COMES FROM. A native league keeps one `RedraftSeason` per year, with that year's rosters, its
 * playoff seeds and the finished bracket's result (`RedraftPlayoffBracket.structure`). Those are read first. A year
 * with no finished native bracket falls back to the archived `LeagueSeason.teamRecords`, the rows the Record Book
 * and the season history read. A manager is matched across seasons by `ownerId` only, never by name: a second
 * manager with the same display name must not inherit somebody else's titles.
 */
import type { PrismaClient } from '@prisma/client'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { parseTeamRecords } from '@/lib/league/history-aggregates'
import { CHAMPIONSHIP_ROUND_WHERE, CONSOLATION_ROUND_OFFSET, playoffRoundWeeks, readChampionshipLength } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { readPlayoffSeriesLengths, readStoredPlayoffSeries, resolvePlayoffSeries } from '@/lib/playoff-runtime/playoffSeries'
import { consolationPlaysForSetsDraftOrder, readConsolationPickGoesTo, readLowerBracketDraftResult } from '@/lib/playoff-runtime/consolationPlaysFor'
import {
  buildLowerBracketStory,
  buildPlayoffStory,
  CHAMPIONSHIP_STORY_TYPE,
  CONSOLATION_STORY_TYPE,
  type LowerBracketStoryInput,
  PLAYOFF_STORY_TYPE,
  type PlayoffStory,
  type PlayoffStoryGame,
  type PlayoffStoryInput,
  type PlayoffStoryRound,
  type PlayoffStoryTeam,
  type PriorSeasonFinish,
} from './playoffStoryBuilder'
import { storyTeamName } from './weeklyStoryline'
import { matchArchivedOwners, type ManagerIdentityLinks } from './archivedOwnerMatch'

type MatchupRow = {
  id: string
  homeRosterId: string | null
  awayRosterId: string | null
  homeSeed: number | null
  awaySeed: number | null
  homeScore: number | null
  awayScore: number | null
  winnerRosterId: string | null
  nextMatchupId: string | null
  status: string
  metadata: unknown
}
type RoundRow = { roundNumber: number; roundName: string | null; matchups: MatchupRow[] }

const rec = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
const num = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : value == null ? NaN : Number(value)
  return Number.isFinite(n) ? n : null
}

const isThirdPlace = (m: MatchupRow) => rec(m.metadata).bracketType === 'third_place'
const isBye = (m: MatchupRow) => m.status === 'bye' || Boolean(m.homeRosterId) !== Boolean(m.awayRosterId)

/**
 * One stored playoff game as the story reads it, or null when it has no final score. The winner is the stored
 * one when the round has been advanced; before that it is decided exactly as the advance will decide it
 * (`resolveGames` in the runtime): a series by game wins, else the higher score, and a level score by the seed.
 */
export function storyGameOf(m: MatchupRow): PlayoffStoryGame | null {
  if (!m.homeRosterId || !m.awayRosterId || m.status !== 'final' || m.homeScore == null || m.awayScore == null) return null
  const base = { homeId: m.homeRosterId, awayId: m.awayRosterId, homeScore: Number(m.homeScore), awayScore: Number(m.awayScore), thirdPlace: isThirdPlace(m) }
  const stored = readStoredPlayoffSeries(m.metadata)
  if (stored) {
    const series = resolvePlayoffSeries({
      bestOf: stored.bestOf,
      homeRosterId: m.homeRosterId,
      awayRosterId: m.awayRosterId,
      homeSeed: m.homeSeed,
      awaySeed: m.awaySeed,
      games: stored.games.filter((g) => !g.live),
    })
    return { ...base, winnerId: m.winnerRosterId ?? series.winnerRosterId, series: { homeWins: series.homeWins, awayWins: series.awayWins } }
  }
  if (base.homeScore !== base.awayScore) {
    return { ...base, winnerId: m.winnerRosterId ?? (base.homeScore > base.awayScore ? m.homeRosterId : m.awayRosterId) }
  }
  const bySeed = m.homeSeed != null && m.awaySeed != null && m.homeSeed !== m.awaySeed
    ? (m.homeSeed < m.awaySeed ? m.homeRosterId : m.awayRosterId)
    : null
  // A stored winner on a level score that the seeds would not have picked is the commissioner's call, not a seed tiebreak.
  const winnerId = m.winnerRosterId ?? bySeed
  return { ...base, winnerId, decidedBySeed: winnerId != null && winnerId === bySeed }
}

const storyRoundOf = (r: RoundRow): PlayoffStoryRound => ({
  roundNumber: r.roundNumber,
  roundName: r.roundName?.trim() || `Round ${r.roundNumber}`,
  games: r.matchups.map(storyGameOf).filter((g): g is PlayoffStoryGame => g != null),
  byes: r.matchups.filter((m) => isBye(m) && !isThirdPlace(m)).map((m) => m.homeRosterId ?? m.awayRosterId).filter((id): id is string => Boolean(id)),
})

type TableRow = { id: string; wins: number; losses: number; ties: number; pointsFor: number }
/** A regular-season table, best first: wins, then fewer losses, then points. */
const tableOrder = <T extends TableRow>(rows: T[]): T[] =>
  [...rows].sort((a, b) => b.wins - a.wins || a.losses - b.losses || b.pointsFor - a.pointsFor || a.id.localeCompare(b.id))

/**
 * Each team's worst standing over the regular season, from its final games. Counted from week 3 (two weeks of
 * results do not make a standing) and only when every team is in the table.
 */
export function worstStandings(
  rosterIds: string[],
  games: Array<{ week: number; homeRosterId: string; awayRosterId: string | null; homeScore: number | null; awayScore: number | null }>,
): Map<string, NonNullable<PlayoffStoryTeam['lowPoint']>> {
  const out = new Map<string, NonNullable<PlayoffStoryTeam['lowPoint']>>()
  const table = new Map<string, TableRow>(rosterIds.map((id) => [id, { id, wins: 0, losses: 0, ties: 0, pointsFor: 0 }]))
  const weeks = [...new Set(games.map((g) => g.week))].sort((a, b) => a - b)
  for (const week of weeks) {
    for (const g of games.filter((x) => x.week === week)) {
      const home = table.get(g.homeRosterId)
      const away = g.awayRosterId ? table.get(g.awayRosterId) : undefined
      if (!home || !away) continue
      const hs = Number(g.homeScore ?? 0)
      const as = Number(g.awayScore ?? 0)
      home.pointsFor += hs
      away.pointsFor += as
      if (hs > as) { home.wins += 1; away.losses += 1 }
      else if (as > hs) { away.wins += 1; home.losses += 1 }
      else { home.ties += 1; away.ties += 1 }
    }
    if (week < 3) continue
    tableOrder([...table.values()]).forEach((row, index) => {
      const rank = index + 1
      const prev = out.get(row.id)
      // The latest week at the worst rank: "last place after Week 8" is the more recent low.
      if (!prev || rank >= prev.rank) out.set(row.id, { rank, teams: table.size, week, wins: row.wins, losses: row.losses, ties: row.ties })
    })
  }
  return out
}

/** `RedraftPlayoffBracket.structure` once a season is finalized: who won it and who lost the final. */
function bracketTopTwo(structure: unknown): { championRosterId: string; runnerUpRosterId: string | null } | null {
  const s = rec(structure)
  const championRosterId = typeof s.championRosterId === 'string' && s.championRosterId ? s.championRosterId : null
  if (!championRosterId) return null
  return { championRosterId, runnerUpRosterId: typeof s.runnerUpRosterId === 'string' && s.runnerUpRosterId ? s.runnerUpRosterId : null }
}

type LeagueHistory = { byOwner: Map<string, PriorSeasonFinish[]>; lastCompletedSeason: number | null; inaugural: boolean }

/**
 * The stored manager links an imported season's provider owner ids are matched through (`./archivedOwnerMatch.ts`).
 * Each read is best-effort: a link that cannot be read is simply not used.
 */
async function loadManagerLinks(
  prisma: PrismaClient,
  leagueId: string,
  providerIds: string[],
  currentTeams: ManagerIdentityLinks['currentTeams'],
): Promise<ManagerIdentityLinks> {
  const ids = [...new Set(providerIds)]
  const safe = async <T,>(read: () => Promise<T[]>): Promise<T[]> => {
    try {
      return (await read()) ?? []
    } catch {
      return []
    }
  }
  if (ids.length === 0) return { currentTeams, leagueTeams: [], platformIdentities: [], profiles: [] }
  const [leagueTeams, platformIdentities, profiles] = await Promise.all([
    safe(() => prisma.leagueTeam.findMany({ where: { leagueId }, select: { platformUserId: true, claimedByUserId: true } })),
    safe(() => prisma.platformIdentity.findMany({ where: { platformUserId: { in: ids } }, select: { platformUserId: true, userId: true } })),
    safe(() => prisma.userProfile.findMany({ where: { sleeperUserId: { in: ids } }, select: { sleeperUserId: true, userId: true } })),
  ])
  return { currentTeams, leagueTeams, platformIdentities, profiles }
}

/**
 * Every earlier season this league has on record, as one finish per manager per year. `currentTeams` (this
 * season's teams by user id and name) lets an IMPORTED season's provider owner ids be matched to them
 * (`matchArchivedOwners`); without it an archived row keeps the owner id it was stored with.
 */
export async function loadLeagueHistory(
  prisma: PrismaClient,
  leagueId: string,
  season: number,
  currentTeams?: ManagerIdentityLinks['currentTeams'],
): Promise<LeagueHistory> {
  const byOwner = new Map<string, PriorSeasonFinish[]>()
  const years = new Set<number>()
  const push = (ownerId: string, finish: PriorSeasonFinish) => {
    const list = byOwner.get(ownerId) ?? []
    if (!list.some((f) => f.year === finish.year)) list.push(finish)
    byOwner.set(ownerId, list)
  }

  const priorSeasons = await prisma.redraftSeason.findMany({
    where: { leagueId, season: { lt: season } },
    select: {
      season: true,
      rosters: { select: { id: true, ownerId: true, wins: true, losses: true, ties: true, pointsFor: true } },
      playoffSeeds: { select: { rosterId: true } },
      playoffBracket: { select: { structure: true } },
    },
  })
  for (const prior of priorSeasons) {
    const result = bracketTopTwo(prior.playoffBracket?.structure)
    // No finished bracket: the season did not crown a champion here. The archive below may still know it.
    if (!result) continue
    years.add(prior.season)
    const seeded = new Set(prior.playoffSeeds.map((s) => s.rosterId))
    const table = tableOrder(prior.rosters.map((r) => ({ ...r, wins: r.wins ?? 0, losses: r.losses ?? 0, ties: r.ties ?? 0, pointsFor: Number(r.pointsFor ?? 0) })))
    const lastId = table.length >= 4 ? table[table.length - 1].id : null
    for (const r of table) {
      const champion = r.id === result.championRosterId
      const runnerUp = r.id === result.runnerUpRosterId
      push(r.ownerId, {
        year: prior.season,
        champion,
        runnerUp,
        madePlayoffs: champion || runnerUp ? true : seeded.size > 0 ? seeded.has(r.id) : null,
        lastPlace: r.id === lastId && !champion && !runnerUp,
        wins: r.wins,
        losses: r.losses,
        ties: r.ties,
      })
    }
  }

  const archived = await prisma.leagueSeason.findMany({
    where: { leagueId, season: { lt: season } },
    select: { season: true, teamRecords: true },
  })
  const archivedRecords = archived
    .filter((row) => !years.has(row.season))
    .map((row) => ({ season: row.season, records: parseTeamRecords(row.teamRecords) }))
  const providerIds = archivedRecords.flatMap((a) => a.records.map((r) => (typeof r.ownerId === 'string' ? r.ownerId.trim() : '')).filter(Boolean))
  const links = currentTeams?.length
    ? await loadManagerLinks(prisma, leagueId, providerIds, currentTeams)
    : null
  for (const row of archivedRecords) {
    if (years.has(row.season)) continue
    // An imported season's provider owner id, matched to this season's manager where a stored link says who he is.
    const matched = links ? matchArchivedOwners(row.records, links) : row.records.map(() => null)
    const records = row.records.flatMap((r, i) => {
      const ownerId = matched[i] ?? (typeof r.ownerId === 'string' && r.ownerId ? r.ownerId : null)
      return ownerId ? [{ r, ownerId }] : []
    })
    // An archive with no champion marked is not a finished season the story can lean on.
    if (!records.some((x) => x.r.isChampion === true)) continue
    years.add(row.season)
    const table = tableOrder(records.map((x) => ({ id: x.ownerId, wins: num(x.r.wins) ?? 0, losses: num(x.r.losses) ?? 0, ties: num(x.r.ties) ?? 0, pointsFor: num(x.r.pointsFor) ?? 0 })))
    const lastId = table.length >= 4 ? table[table.length - 1].id : null
    for (const x of records) {
      const champion = x.r.isChampion === true
      const runnerUp = x.r.isRunnerUp === true
      push(x.ownerId, {
        year: row.season,
        champion,
        runnerUp,
        // The archive does not say who made the field, only who reached the final.
        madePlayoffs: champion || runnerUp ? true : null,
        lastPlace: x.ownerId === lastId && !champion && !runnerUp,
        wins: num(x.r.wins),
        losses: num(x.r.losses),
        ties: num(x.r.ties),
      })
    }
  }

  return {
    byOwner,
    lastCompletedSeason: years.size ? Math.max(...years) : null,
    inaugural: priorSeasons.length === 0 && archived.length === 0,
  }
}

export type PlayoffStoryContext = { leagueId: string; season: number; week: number; input: PlayoffStoryInput }

/**
 * Everything the builder needs for one round of a native season's title bracket, or null when there is nothing to
 * tell: an imported league, no bracket, or a round with no final score yet.
 */
export async function loadPlayoffStoryContext(prisma: PrismaClient, seasonId: string, roundNumber: number): Promise<PlayoffStoryContext | null> {
  const season = await prisma.redraftSeason.findUnique({
    where: { id: seasonId },
    select: {
      leagueId: true, season: true, playoffStartWeek: true,
      league: { select: { name: true, platform: true, playoffWeeksPerRound: true, settings: true } },
    },
  })
  // An import's results are its provider's story.
  if (!season?.league || !isNativePlatform(season.league.platform)) return null

  const rounds = (await prisma.redraftPlayoffRound.findMany({
    where: { seasonId, roundNumber: CHAMPIONSHIP_ROUND_WHERE },
    orderBy: { roundNumber: 'asc' },
    select: {
      roundNumber: true, roundName: true,
      matchups: {
        orderBy: { matchupNumber: 'asc' },
        select: {
          id: true, homeRosterId: true, awayRosterId: true, homeSeed: true, awaySeed: true, homeScore: true, awayScore: true,
          winnerRosterId: true, nextMatchupId: true, status: true, metadata: true,
        },
      },
    },
  })) as RoundRow[]
  const current = rounds.find((r) => r.roundNumber === roundNumber)
  if (!current) return null
  const round = storyRoundOf(current)
  if (!round.games.some((g) => !g.thirdPlace)) return null
  // Every championship round is generated up front, so the highest one is the final.
  const finalRoundNumber = rounds[rounds.length - 1].roundNumber
  const isFinal = roundNumber === finalRoundNumber
  if (isFinal && !round.roundName.toLowerCase().includes('champ')) round.roundName = 'Championship'

  const rosters = await prisma.redraftRoster.findMany({
    where: { seasonId },
    select: { id: true, ownerId: true, teamName: true, ownerName: true, wins: true, losses: true, ties: true, pointsFor: true, playoffSeed: true },
  })
  const seeds = await prisma.redraftPlayoffSeed.findMany({ where: { seasonId }, select: { rosterId: true, seed: true } })
  const seedOf = new Map(seeds.map((s) => [s.rosterId, s.seed]))
  // The bracket's own seed for a team that has played: what the matchup rows carry.
  for (const r of rounds) for (const m of r.matchups) {
    if (m.homeRosterId && m.homeSeed != null && !seedOf.has(m.homeRosterId)) seedOf.set(m.homeRosterId, m.homeSeed)
    if (m.awayRosterId && m.awaySeed != null && !seedOf.has(m.awayRosterId)) seedOf.set(m.awayRosterId, m.awaySeed)
  }

  // Best-effort extras: a story without history or a low point is still a story.
  let lowPoints = new Map<string, NonNullable<PlayoffStoryTeam['lowPoint']>>()
  try {
    const games = await prisma.redraftMatchup.findMany({
      where: { seasonId, status: 'final', isMedianMatchup: false, awayRosterId: { not: null }, week: { lt: season.playoffStartWeek }, NOT: { type: 'pre_league' } },
      select: { week: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true },
    })
    lowPoints = worstStandings(rosters.map((r) => r.id), games)
  } catch (error) {
    console.warn('[playoffStoryline] regular-season standings unavailable', { error: error instanceof Error ? error.name : typeof error })
  }
  let history: LeagueHistory = { byOwner: new Map(), lastCompletedSeason: null, inaugural: false }
  try {
    history = await loadLeagueHistory(prisma, season.leagueId, season.season, rosters.map((r) => ({ ownerId: r.ownerId, teamName: r.teamName ?? null })))
  } catch (error) {
    console.warn('[playoffStoryline] league history unavailable', { error: error instanceof Error ? error.name : typeof error })
  }

  const teams: PlayoffStoryTeam[] = rosters.map((r) => ({
    id: r.id,
    name: storyTeamName(r),
    seed: seedOf.get(r.id) ?? null,
    wins: r.wins ?? 0,
    losses: r.losses ?? 0,
    ties: r.ties ?? 0,
    pointsFor: Number(r.pointsFor ?? 0),
    lowPoint: lowPoints.get(r.id) ?? null,
    history: history.byOwner.get(r.ownerId) ?? [],
  }))

  // Who meets next: the teams already placed in a next-round game, plus this round's winners and byes that feed it.
  const nextRow = rounds.find((r) => r.roundNumber === roundNumber + 1)
  let next: PlayoffStoryInput['next'] = null
  if (nextRow) {
    const pairings: Array<[string, string]> = []
    for (const target of nextRow.matchups.filter((m) => !isThirdPlace(m))) {
      const ids = new Set<string>()
      if (target.homeRosterId) ids.add(target.homeRosterId)
      if (target.awayRosterId) ids.add(target.awayRosterId)
      for (const m of current.matchups) {
        if (m.nextMatchupId !== target.id || isThirdPlace(m)) continue
        const through = isBye(m) ? m.homeRosterId ?? m.awayRosterId : storyGameOf(m)?.winnerId
        if (through) ids.add(through)
      }
      if (ids.size === 2) pairings.push([...ids] as [string, string])
    }
    const nextIsFinal = nextRow.roundNumber === finalRoundNumber
    next = { roundName: nextIsFinal ? 'Championship' : nextRow.roundName?.trim() || `Round ${nextRow.roundNumber}`, isFinal: nextIsFinal, pairings }
  }

  const weeks = playoffRoundWeeks({
    playoffStartWeek: season.playoffStartWeek,
    roundNumber,
    weeksPerRound: season.league.playoffWeeksPerRound,
    finalRoundNumber,
    championshipLength: readChampionshipLength(season.league.settings),
    seriesLengths: readPlayoffSeriesLengths(season.league.settings),
  })

  return {
    leagueId: season.leagueId,
    season: season.season,
    // The round's last week, so the League page orders it after every regular-season story.
    week: weeks[weeks.length - 1],
    input: {
      leagueName: season.league.name ?? 'the league',
      season: season.season,
      round,
      isFinal,
      earlierRounds: rounds.filter((r) => r.roundNumber < roundNumber).map(storyRoundOf),
      next,
      teams,
      fieldSize: seeds.length || null,
      lastCompletedSeason: history.lastCompletedSeason,
      inauguralSeason: history.inaugural,
    },
  }
}

const STORY_TYPES = [PLAYOFF_STORY_TYPE, CHAMPIONSHIP_STORY_TYPE]

type StoredStory = { id: string; storyType: string; title: string; summary: string; body: string | null; metadata: unknown }

/** The stored story for one round of one season, if there is one. One row per season and round. */
async function findRoundStory(prisma: PrismaClient, leagueId: string, season: number, roundNumber: number): Promise<StoredStory | null> {
  const rows = await prisma.leagueStoryline.findMany({
    where: { leagueId, season, storyType: { in: STORY_TYPES } },
    select: { id: true, storyType: true, title: true, summary: true, body: true, metadata: true },
  })
  return (rows as StoredStory[]).find((r) => rec(r.metadata).round === roundNumber) ?? null
}

export type PlayoffStoryPost = (input: { leagueId: string; kind: 'playoff_story'; dedupeKey: string; text: string }) => Promise<{ posted: boolean; reason?: string }>

export type PublishPlayoffStoryOptions = {
  /** Leave a story that is already stored as it is (the round was told when it was sealed). */
  onlyIfMissing?: boolean
  /** False keeps it off the league chat: a caller working on a database other than the app's own. */
  postToChat?: boolean
  /** Test seam for the chat post. */
  post?: PlayoffStoryPost
  /** Test seam for the reader. */
  load?: typeof loadPlayoffStoryContext
}

export type PublishPlayoffStoryResult = { written: boolean; posted: boolean; storyType?: PlayoffStory['storyType']; reason?: string }

/** A chat outcome that will not change on a retry, so the round is not offered to the chat again. */
const SETTLED_POST_REASONS = new Set(['duplicate', 'disabled', 'daily_cap', 'invalid'])

/**
 * Write the story of one sealed round (the championship story when it is the final) and send it to the league
 * chat, once.
 *
 * IDEMPOTENT PER SEASON AND ROUND. The row is found by `metadata.round` and rewritten in place, so a re-run of the
 * scorer never makes a second one. The chat post goes through `postChimmyMoment` with the key
 * `playoff-story:<season>:<round>`, so it is sent once and obeys the commissioner's "Chimmy speaks up" switch; a
 * settled post is also noted on the row (`metadata.chatSettled`), so later runs do not even ask.
 */
export async function publishPlayoffRoundStory(
  prisma: PrismaClient,
  seasonId: string,
  roundNumber: number,
  options: PublishPlayoffStoryOptions = {},
): Promise<PublishPlayoffStoryResult> {
  if (options.onlyIfMissing) {
    // The common case on a re-run: the round is told and the chat has it. Two small reads, then nothing.
    const season = await prisma.redraftSeason.findUnique({ where: { id: seasonId }, select: { leagueId: true, season: true } })
    const told = season ? await findRoundStory(prisma, season.leagueId, season.season, roundNumber) : null
    if (told && (rec(told.metadata).chatSettled === true || options.postToChat === false)) {
      return { written: false, posted: false, storyType: told.storyType as PlayoffStory['storyType'], reason: 'already_told' }
    }
  }
  const context = await (options.load ?? loadPlayoffStoryContext)(prisma, seasonId, roundNumber)
  if (!context) return { written: false, posted: false, reason: 'no_story' }
  const existing = await findRoundStory(prisma, context.leagueId, context.season, roundNumber)
  let chatSettled = rec(existing?.metadata).chatSettled === true
  let stored: { id: string; title: string; summary: string; body: string | null; metadata: Record<string, unknown> } | null =
    existing ? { id: existing.id, title: existing.title, summary: existing.summary, body: existing.body, metadata: rec(existing.metadata) } : null
  let written = false
  let storyType = (existing?.storyType as PlayoffStory['storyType'] | undefined) ?? undefined

  if (!existing || !options.onlyIfMissing) {
    const story = buildPlayoffStory(context.input)
    if (!story) return { written: false, posted: false, reason: 'no_story' }
    storyType = story.storyType
    const metadata = { ...story.metadata, ...(chatSettled ? { chatSettled: true } : {}) }
    const data = { storyType: story.storyType, week: context.week, title: story.title, summary: story.summary, body: story.body, metadata: metadata as never, source: 'deterministic' }
    if (existing) {
      await prisma.leagueStoryline.update({ where: { id: existing.id }, data })
      stored = { id: existing.id, title: story.title, summary: story.summary, body: story.body, metadata }
    } else {
      const created = await prisma.leagueStoryline.create({ data: { leagueId: context.leagueId, season: context.season, ...data } })
      stored = { id: created.id, title: story.title, summary: story.summary, body: story.body, metadata }
    }
    written = true
  }

  if (!stored || chatSettled || options.postToChat === false) return { written, posted: false, storyType }
  const post: PlayoffStoryPost = options.post ?? (await import('@/lib/league-chat/chimmyMoments')).postChimmyMoment
  const result = await post({
    leagueId: context.leagueId,
    kind: 'playoff_story',
    dedupeKey: `playoff-story:${context.season}:${roundNumber}`,
    text: [stored.title, stored.summary, stored.body].filter(Boolean).join('\n'),
  })
  chatSettled = result.posted || SETTLED_POST_REASONS.has(String(result.reason ?? ''))
  if (chatSettled && stored.id) {
    await prisma.leagueStoryline
      .update({ where: { id: stored.id }, data: { metadata: { ...stored.metadata, chatSettled: true } as never } })
      .catch(() => undefined)
  }
  return { written, posted: result.posted, storyType }
}

/**
 * The call the scorer and the advance make. Never throws: a story must not fail a round's scores or its advance.
 * Logs the error's name only.
 */
export async function publishPlayoffRoundStorySafely(
  prisma: PrismaClient,
  seasonId: string,
  roundNumber: number,
  options: PublishPlayoffStoryOptions = {},
): Promise<PublishPlayoffStoryResult> {
  try {
    return await publishPlayoffRoundStory(prisma, seasonId, roundNumber, options)
  } catch (error) {
    console.error('[playoffStoryline] Unable to publish the playoff story', {
      seasonId,
      roundNumber,
      error: error instanceof Error ? error.message : String(error),
    })
    return { written: false, posted: false, reason: 'error' }
  }
}

/*
 * ── THE LOWER BRACKET'S STORY (owner, 2026-12-03) ────────────────────────────────────────────────────
 *
 * One short `consolation_storyline` per championship round `n`: the lower bracket's round `100 + n` and the
 * third-place game in round `n` (./playoffStoryBuilder.ts, `buildLowerBracketStory`). Same rules as the title
 * story: Postgres only, native leagues only, one row per season and round, one chat post through
 * `postChimmyMoment` (`consolation-story:<season>:<round>`).
 *
 * 🛑 IT NEVER GOES OUT BEFORE THE TITLE BRACKET'S STORY OF THE SAME ROUND. Nothing is written until round `n`'s
 * playoff or championship story is stored, and nothing is posted until that story's chat post is settled. A
 * lower story that waits is picked up on the scorer's next run (the round is `already_scored`) or by the advance.
 */

export type LowerBracketStoryContext = { leagueId: string; season: number; week: number; input: LowerBracketStoryInput }

const ROUND_SELECT = {
  roundNumber: true, roundName: true,
  matchups: {
    orderBy: { matchupNumber: 'asc' as const },
    select: {
      id: true, homeRosterId: true, awayRosterId: true, homeSeed: true, awaySeed: true, homeScore: true, awayScore: true,
      winnerRosterId: true, nextMatchupId: true, status: true, metadata: true,
    },
  },
}

/** What the lower-bracket builder needs for championship round `n`, or null when there is nothing to tell. */
export async function loadLowerBracketStoryContext(prisma: PrismaClient, seasonId: string, roundNumber: number): Promise<LowerBracketStoryContext | null> {
  if (!Number.isInteger(roundNumber) || roundNumber < 1 || roundNumber >= CONSOLATION_ROUND_OFFSET) return null
  const season = await prisma.redraftSeason.findUnique({
    where: { id: seasonId },
    select: {
      leagueId: true, season: true, playoffStartWeek: true,
      league: { select: { name: true, platform: true, playoffWeeksPerRound: true, settings: true, sport: true, leagueType: true, isDynasty: true } },
      playoffBracket: { select: { structure: true } },
    },
  })
  if (!season?.league || !isNativePlatform(season.league.platform)) return null

  const rounds = (await prisma.redraftPlayoffRound.findMany({
    where: { seasonId },
    orderBy: { roundNumber: 'asc' },
    select: ROUND_SELECT,
  })) as RoundRow[]
  const titleRounds = rounds.filter((r) => r.roundNumber < CONSOLATION_ROUND_OFFSET)
  const lowerRounds = rounds.filter((r) => r.roundNumber >= CONSOLATION_ROUND_OFFSET)
  const titleRound = titleRounds.find((r) => r.roundNumber === roundNumber)
  if (!titleRound) return null
  const lowerRound = lowerRounds.find((r) => r.roundNumber === CONSOLATION_ROUND_OFFSET + roundNumber)
  const games = (lowerRound?.matchups ?? []).filter((m) => !isBye(m)).map(storyGameOf).filter((g): g is PlayoffStoryGame => g != null)
  const thirdRow = titleRound.matchups.find(isThirdPlace)
  const thirdPlace = thirdRow ? storyGameOf(thirdRow) : null
  if (games.length === 0 && !thirdPlace) return null

  const lastLower = lowerRounds.length ? lowerRounds[lowerRounds.length - 1].roundNumber : null
  const isLowerFinal = lowerRound != null && lowerRound.roundNumber === lastLower
  const mode = readLowerBracketDraftResult(season.playoffBracket?.structure, lowerRounds.length > 0)?.mode ?? null
  const { settings, sport, leagueType, isDynasty } = season.league
  // A No. 1 pick is named only when the league's own setting moves next season's draft order.
  const firstPickTo = isLowerFinal && mode && consolationPlaysForSetsDraftOrder(settings, String(sport ?? 'NFL'), null, { leagueType, isDynasty })
    ? (mode === 'toilet_bowl' ? readConsolationPickGoesTo(settings) : 'winner')
    : null

  const rosters = await prisma.redraftRoster.findMany({
    where: { seasonId },
    select: { id: true, ownerId: true, teamName: true, ownerName: true, wins: true, losses: true, ties: true, pointsFor: true, playoffSeed: true },
  })
  const seeds = await prisma.redraftPlayoffSeed.findMany({ where: { seasonId }, select: { rosterId: true, seed: true } })
  const seedOf = new Map(seeds.map((s) => [s.rosterId, s.seed]))
  // Only the TITLE bracket's seeds: a lower bracket's own seed numbers are not a playoff seed.
  for (const r of titleRounds) for (const m of r.matchups) {
    if (m.homeRosterId && m.homeSeed != null && !seedOf.has(m.homeRosterId)) seedOf.set(m.homeRosterId, m.homeSeed)
    if (m.awayRosterId && m.awaySeed != null && !seedOf.has(m.awayRosterId)) seedOf.set(m.awayRosterId, m.awaySeed)
  }
  const teams: PlayoffStoryTeam[] = rosters.map((r) => ({
    id: r.id, name: storyTeamName(r), seed: seedOf.get(r.id) ?? null,
    wins: r.wins ?? 0, losses: r.losses ?? 0, ties: r.ties ?? 0, pointsFor: Number(r.pointsFor ?? 0),
  }))

  const finalRoundNumber = titleRounds[titleRounds.length - 1].roundNumber
  const weeks = playoffRoundWeeks({
    playoffStartWeek: season.playoffStartWeek,
    roundNumber,
    weeksPerRound: season.league.playoffWeeksPerRound,
    finalRoundNumber,
    championshipLength: readChampionshipLength(settings),
    seriesLengths: readPlayoffSeriesLengths(settings),
  })
  return {
    leagueId: season.leagueId,
    season: season.season,
    week: weeks[weeks.length - 1],
    input: {
      leagueName: season.league.name ?? 'the league',
      season: season.season,
      roundNumber,
      roundName: lowerRound?.roundName ?? null,
      mode,
      games,
      isLowerFinal,
      thirdPlace,
      teams,
      firstPickTo,
    },
  }
}

export type PublishLowerBracketStoryOptions = Omit<PublishPlayoffStoryOptions, 'load'> & { load?: typeof loadLowerBracketStoryContext }
export type PublishLowerBracketStoryResult = { written: boolean; posted: boolean; reason?: string }

async function findLowerStory(prisma: PrismaClient, leagueId: string, season: number, roundNumber: number): Promise<StoredStory | null> {
  const rows = await prisma.leagueStoryline.findMany({
    where: { leagueId, season, storyType: CONSOLATION_STORY_TYPE },
    select: { id: true, storyType: true, title: true, summary: true, body: true, metadata: true },
  })
  return (rows as StoredStory[]).find((r) => rec(r.metadata).round === roundNumber) ?? null
}

/**
 * Write the lower bracket's story for championship round `n` and post it to the league chat once, after the title
 * bracket's story of the same round. Idempotent per season and round, exactly as `publishPlayoffRoundStory`.
 */
export async function publishLowerBracketStory(
  prisma: PrismaClient,
  seasonId: string,
  roundNumber: number,
  options: PublishLowerBracketStoryOptions = {},
): Promise<PublishLowerBracketStoryResult> {
  if (options.onlyIfMissing) {
    const season = await prisma.redraftSeason.findUnique({ where: { id: seasonId }, select: { leagueId: true, season: true } })
    const told = season ? await findLowerStory(prisma, season.leagueId, season.season, roundNumber) : null
    if (told && (rec(told.metadata).chatSettled === true || options.postToChat === false)) {
      return { written: false, posted: false, reason: 'already_told' }
    }
  }
  const context = await (options.load ?? loadLowerBracketStoryContext)(prisma, seasonId, roundNumber)
  if (!context) return { written: false, posted: false, reason: 'no_story' }
  // The headline goes first: no lower story before the title bracket's story of the same round.
  const title = await findRoundStory(prisma, context.leagueId, context.season, roundNumber)
  if (!title) return { written: false, posted: false, reason: 'waiting_for_title_story' }

  const existing = await findLowerStory(prisma, context.leagueId, context.season, roundNumber)
  let chatSettled = rec(existing?.metadata).chatSettled === true
  let stored: { id: string; title: string; summary: string; body: string | null; metadata: Record<string, unknown> } | null =
    existing ? { id: existing.id, title: existing.title, summary: existing.summary, body: existing.body, metadata: rec(existing.metadata) } : null
  let written = false
  if (!existing || !options.onlyIfMissing) {
    const story = buildLowerBracketStory(context.input)
    if (!story) return { written: false, posted: false, reason: 'no_story' }
    const metadata = { ...story.metadata, ...(chatSettled ? { chatSettled: true } : {}) }
    const data = { storyType: story.storyType, week: context.week, title: story.title, summary: story.summary, body: story.body, metadata: metadata as never, source: 'deterministic' }
    if (existing) {
      await prisma.leagueStoryline.update({ where: { id: existing.id }, data })
      stored = { id: existing.id, title: story.title, summary: story.summary, body: story.body, metadata }
    } else {
      const created = await prisma.leagueStoryline.create({ data: { leagueId: context.leagueId, season: context.season, ...data } })
      stored = { id: created.id, title: story.title, summary: story.summary, body: story.body, metadata }
    }
    written = true
  }

  if (!stored || chatSettled || options.postToChat === false) return { written, posted: false }
  if (rec(title.metadata).chatSettled !== true) return { written, posted: false, reason: 'waiting_for_title_post' }
  const post: PlayoffStoryPost = options.post ?? (await import('@/lib/league-chat/chimmyMoments')).postChimmyMoment
  const result = await post({
    leagueId: context.leagueId,
    kind: 'playoff_story',
    dedupeKey: `consolation-story:${context.season}:${roundNumber}`,
    text: [stored.title, stored.summary, stored.body].filter(Boolean).join('\n'),
  })
  chatSettled = result.posted || SETTLED_POST_REASONS.has(String(result.reason ?? ''))
  if (chatSettled && stored.id) {
    await prisma.leagueStoryline
      .update({ where: { id: stored.id }, data: { metadata: { ...stored.metadata, chatSettled: true } as never } })
      .catch(() => undefined)
  }
  return { written, posted: result.posted }
}

/** The call the scorer and the advance make. Never throws, and logs a warning only: it is the minor story. */
export async function publishLowerBracketStorySafely(
  prisma: PrismaClient,
  seasonId: string,
  roundNumber: number,
  options: PublishLowerBracketStoryOptions = {},
): Promise<PublishLowerBracketStoryResult> {
  try {
    return await publishLowerBracketStory(prisma, seasonId, roundNumber, options)
  } catch (error) {
    console.warn('[playoffStoryline] Unable to publish the lower-bracket story', {
      seasonId,
      roundNumber,
      error: error instanceof Error ? error.name : typeof error,
    })
    return { written: false, posted: false, reason: 'error' }
  }
}
