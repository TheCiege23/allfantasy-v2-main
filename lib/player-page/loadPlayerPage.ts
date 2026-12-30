import 'server-only'

import { byeStatus } from '@/lib/core-app/byeStatus'
import { getPlayerDetail, getRelatedPlayers, type PlayerDetail } from '@/lib/core-app/playerFinder'
import { identityForFinderPlayer } from '@/lib/core-app/playerFinderIdentityBridge'
import { unresolvedClubNames, weekKickoffs } from '@/lib/core-app/playerGame'
import { lookupProjections } from '@/lib/core-app/playerProjections'
import { playerPath } from '@/lib/core-app/playerSlug'
import { resolveSportsWeek } from '@/lib/core-app/sportsWeek'
import { createSwrCache } from '@/lib/core-app/staleWhileRevalidate'
import { resolveInjuryFacts, type InjuryResolution } from '@/lib/injuries/injuryReadPort'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { prisma } from '@/lib/prisma'
import { isGameCancelled } from '@/lib/sports/gameStatus'

import type { PlayerPageFacts } from './answer'
import { isTeamDefense } from './positions'
import { UNKNOWN_SCHEDULE, clubFixtures, resolvePageSchedule, type GameRow, type PageSchedule } from './schedule'
import { currentSeason, gamesPlayed, seasonLines, seasonUnderway, type SeasonLine } from './seasonLine'
import { PLAYER_PAGE_GAME_SPORTS } from './sports'
import { isHurt, standingFor, type Standing } from './standing'
import { clubKey, clubName } from './teams'

/**
 * Everything the public player page says, read from Postgres. No provider is called here.
 *
 * ⚠ A FAILED READ IS "WE DON'T KNOW", NEVER "HE IS FINE". Each read below is caught on its own and turned
 * into the state that makes the page say less: a failed schedule is `unknown`, a failed injury report comes
 * back `feedStale`, and a failed box-score read leaves `hasPlayed` null.
 */
export type PlayerPageIdentity = {
  playerReference: string
  name: string
  sport: string
  sleeperId: string | null
  source: string
  externalId: string
}

export type PlayerPageTeammate = { name: string; href: string; standing: Standing }

export type PlayerPageData = {
  /** The player card with nothing about any league in it: what a signed-out visitor may see. */
  detail: PlayerDetail
  facts: PlayerPageFacts
  /**
   * Well into the season he is not on the injury report, and he has no game row this season or, in football, has
   * never got into a game in any season. Not `hasPlayed === false`, which is about this season alone: a lineman
   * who started all last year and has sat out this one has played. False when we could not tell.
   */
  nothingToSay: boolean
  season: { season: string; current: boolean; lines: SeasonLine[] } | null
  /** `injured`: clubmates on the injury report. `position`: clubmates at his position. */
  teammates: { kind: 'injured' | 'position'; rows: PlayerPageTeammate[] }
}

const DAY = 86_400_000
const HOUR = 3_600_000
const TEAMMATES = 5
/** A week's first kickoff further off than this is a later week, not "this week". */
const THIS_WEEK_MS = 8 * DAY

const GAME_SELECT = {
  homeTeam: true,
  awayTeam: true,
  startTime: true,
  status: true,
  week: true,
  seasonType: true,
  venue: true,
  fetchedAt: true,
} as const

type Slate = { rows: GameRow[]; week: number | null; season: number | null; kickoffs: Record<string, string>; unresolved: number }

/*
 * ⚠ THE KEYS CARRY THE TIME. This cache serves what it has, however old, and refreshes behind the reader. For
 * a player nobody has opened since yesterday that is yesterday's answer, "he plays today" about a game that is
 * over. A key that changes every two minutes means a copy older than that is never found.
 */
const freshKey = (key: string) => `${key}|${Math.floor(Date.now() / 120_000)}`

/** One slate per sport, shared by every player's page. */
const slates = createSwrCache<Slate>({ ttlMs: 60_000, cap: PLAYER_PAGE_GAME_SPORTS.length * 2 })
const pages = createSwrCache<PlayerPageData | null>({ ttlMs: 60_000, cap: 400 })

async function loadSlate(sport: string): Promise<Slate> {
  const now = new Date()
  const [rows, resolved] = await Promise.all([
    prisma.sportsGame.findMany({
      where: { sport, startTime: { gte: new Date(now.getTime() - 7 * DAY), lte: new Date(now.getTime() + (sport === 'NFL' ? 24 : 14) * DAY) } },
      orderBy: { startTime: 'asc' },
      take: 2000,
      select: GAME_SELECT,
    }),
    sport === 'NFL' ? resolveSportsWeek(sport, now).catch(() => null) : null,
  ])
  const on = resolved && resolved.firstKickoff.getTime() - now.getTime() <= THIS_WEEK_MS ? resolved : null
  const slate = on ? rows.filter((r) => r.week === on.week && !isGameCancelled(r.status)) : []
  return {
    rows,
    week: on?.week ?? null,
    season: on?.season ?? null,
    kickoffs: weekKickoffs(slate),
    unresolved: unresolvedClubNames(slate).length,
  }
}

async function loadSchedule(sport: string, team: string | null, now: Date): Promise<PageSchedule & { season: number | null }> {
  const key = clubKey(sport, team)
  if (!key || !PLAYER_PAGE_GAME_SPORTS.includes(sport)) return { ...UNKNOWN_SCHEDULE, season: null }
  const slate = await slates.get(freshKey(sport), () => loadSlate(sport))

  let rows = slate.rows
  if (!clubFixtures(rows, sport, key, now).some((f) => !f.over)) {
    // Between seasons the next game is weeks away. The first few days of the new slate hold every club.
    const later = await prisma.sportsGame.findMany({
      where: { sport, startTime: { gt: now } },
      orderBy: { startTime: 'asc' },
      take: 200,
      select: GAME_SELECT,
    })
    rows = [...rows, ...later]
  }
  const onBye = byeStatus(key, slate.kickoffs, slate.week, slate.unresolved) === 'bye'
  return { ...resolvePageSchedule({ sport, team: key, rows, week: slate.week, onBye, now }), season: slate.season }
}

/** Counting stats with anything in them. The live feeds write a row of zeros before a player has done a thing. */
function didSomething(map: unknown): boolean {
  const top = (map ?? {}) as Record<string, unknown>
  if (Number(top.gp) > 0) return true
  const stats = (top.stats ?? {}) as Record<string, unknown>
  return Object.entries(stats).some(([key, value]) => key !== 'player_id' && !/percentage/.test(key) && Number(value) !== 0 && Number.isFinite(Number(value)))
}

type BoxScores = { latest: { day: string; week: number }[]; any: boolean; neverPlayed: boolean } | null

/**
 * His games this season, newest first: all of them in football, the last few in the daily sports. Null when
 * we could not look.
 *
 * ⚠ NOT "THE LAST TWELVE" IN FOOTBALL. A man who played in September and has watched since has twelve newer
 * rows with nothing in them, and his page could say we had no game on record for him. 38 were in that spot
 * on 2026-12-30.
 */
async function loadBoxScores(identity: PlayerPageIdentity, position: string | null, now: Date): Promise<BoxScores> {
  const { sport } = identity
  const playerId =
    sport === 'NFL'
      ? identity.sleeperId
      : (await identityForFinderPlayer({ sport, source: identity.source, externalId: identity.externalId, name: identity.name, position }))?.id
  if (!playerId) return null
  const rows = await prisma.playerGameStat.findMany({
    where: { playerId, sportType: sport, season: currentSeason(sport, now), gameDate: { not: null } },
    orderBy: { gameDate: 'desc' },
    take: sport === 'NFL' ? 30 : 12,
    select: { gameDate: true, weekOrRound: true, normalizedStatMap: true },
  })
  const latest = rows
    .filter((r) => r.gameDate && didSomething(r.normalizedStatMap))
    .map((r) => ({ day: r.gameDate!.toISOString().slice(0, 10), week: r.weekOrRound }))
  const any = latest.length > 0
  const neverPlayed = !any && (rows.length === 0 || (sport === 'NFL' && !(await everGotIn(playerId))))
  return { latest, any, neverPlayed }
}

/** Has he got into an NFL game in any season we hold? "We could not look" is a yes: unknown is not empty. */
async function everGotIn(playerId: string): Promise<boolean> {
  return prisma.playerGameStat
    .findFirst({ where: { playerId, sportType: 'NFL', normalizedStatMap: { path: ['gp'], gt: 0 } }, select: { id: true } })
    .then(Boolean)
    .catch(() => true)
}

/** Sleeper's own word for a football player: Active or Inactive. */
async function loadRosterStatus(sleeperId: string | null): Promise<string | null> {
  if (!sleeperId) return null
  const row = await prisma.sportsPlayer.findFirst({ where: { sport: 'NFL', source: 'sleeper', sleeperId }, select: { status: true } })
  return row?.status ?? null
}

function easternDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
}

type Candidate = { name: string; position: string | null; href: string; sleeperId: string | null; externalId: string | null }

/** Clubmates to check in the same read as him: the whole club for the daily sports, his position in football. */
async function loadClubmates(identity: PlayerPageIdentity, team: string | null, position: string | null): Promise<Candidate[]> {
  if (!team) return []
  const { sport } = identity
  if (!PLAYER_PAGE_GAME_SPORTS.includes(sport)) return []
  const rows =
    sport === 'NFL'
      ? await getRelatedPlayers(sport, team, position, identity.sleeperId ?? '', 24)
      : await prisma.sportsPlayer.findMany({
          where: { sport, source: 'rolling_insights', team, NOT: { externalId: identity.externalId } },
          orderBy: { name: 'asc' },
          take: 80,
          select: { name: true, sport: true, sleeperId: true, source: true, externalId: true, position: true },
        })
  return rows.flatMap((r) => {
    const href = playerPath(r)
    return href ? [{ name: r.name, position: r.position, href, sleeperId: r.sleeperId, externalId: r.externalId ?? null }] : []
  })
}

/**
 * Which of these men have played this season or last, with how many games this season.
 *
 * ⚠ A CLUB'S ROWS NEVER LET GO OF ANYONE. The 49ers still hold Glen Coffee, whose last game was in 2009, and
 * the Oilers a goalie who retired in 2023. Without this they were offered as "other running backs".
 */
async function gamesByMate(sport: string, mates: readonly Candidate[], now: Date): Promise<ReadonlyMap<Candidate, number>> {
  const season = currentSeason(sport, now)
  const idOf = (c: Candidate) => (sport === 'NFL' ? c.sleeperId : c.externalId)
  const ids = mates.map(idOf).filter((id): id is string => Boolean(id))
  if (ids.length === 0) return new Map()
  const rows =
    sport === 'NFL'
      ? (await prisma.playerGameStat.groupBy({ by: ['playerId', 'season'], where: { playerId: { in: ids }, sportType: sport, season: { in: [season, season - 1] } }, _count: { _all: true } })).map(
          (r) => ({ id: r.playerId, season: r.season, games: r._count._all }),
        )
      : (
          await prisma.playerSeasonStats.findMany({
            where: { sport, source: 'rolling_insights', seasonType: 'regular', playerId: { in: ids }, season: { in: [String(season), String(season - 1)] }, gamesPlayed: { gt: 0 } },
            select: { playerId: true, season: true, gamesPlayed: true },
          })
        ).map((r) => ({ id: r.playerId, season: Number(r.season), games: r.gamesPlayed ?? 0 }))
  const out = new Map<Candidate, number>()
  for (const mate of mates) {
    const own = rows.filter((r) => r.id === idOf(mate))
    if (own.length > 0) out.set(mate, own.find((r) => r.season === season)?.games ?? 0)
  }
  return out
}

/** Worst news first, then the ones to watch. */
const BY_WEIGHT: Standing['kind'][] = ['questionable', 'doubtful', 'out', 'suspended', 'ir']

async function build(identity: PlayerPageIdentity): Promise<PlayerPageData | null> {
  const now = new Date()
  const { sport } = identity
  const detail = await getPlayerDetail(identity.playerReference, [], null)
  if (!detail) return null

  const { position } = detail.player
  const rawTeam = detail.player.team?.trim() || null
  const isTeam = isTeamDefense(sport, position)
  const unread: InjuryResolution = {
    byPlayer: new Map(),
    ambiguous: [],
    newestFetchedAt: null,
    feedStale: true,
    coverage: { sourceAvailable: true, reason: null },
  }

  const [schedule, clubmates, boxes, rosterStatus] = await Promise.all([
    loadSchedule(sport, rawTeam, now).catch(() => ({ ...UNKNOWN_SCHEDULE, season: null })),
    loadClubmates(identity, rawTeam, position).catch(() => [] as Candidate[]),
    isTeam || !PLAYER_PAGE_GAME_SPORTS.includes(sport) ? null : loadBoxScores(identity, position, now).catch(() => null),
    sport === 'NFL' && !isTeam ? loadRosterStatus(identity.sleeperId).catch(() => null) : null,
  ])

  const people = [{ name: identity.name, position, team: rawTeam }, ...clubmates.map((c) => ({ name: c.name, position: c.position, team: rawTeam }))]
  const canProject = sport === 'NFL' && schedule.state === 'upcoming' && schedule.week !== null && schedule.season !== null
  const [injuries, projections] = await Promise.all([
    resolveInjuryFacts({ sport, players: people, now }).catch(() => unread),
    canProject
      ? lookupProjections(
          [identity.sleeperId, ...clubmates.map((c) => c.sleeperId)].filter((id): id is string => Boolean(id)),
          { season: String(schedule.season), week: schedule.week! },
          undefined,
          'NFL',
        ).catch(() => new Map<string, { projectedPoints: number }>())
      : new Map<string, { projectedPoints: number }>(),
  ])
  const pointsFor = (id: string | null) => (id ? projections.get(id)?.projectedPoints ?? null : null)

  // No row in a feed that has stopped is not "healthy", so an unread feed answers nobody.
  const feedStale = injuries.feedStale || injuries.newestFetchedAt === null
  const standingOf = (name: string, roster?: string | null): Standing =>
    standingFor({
      sport,
      sourceAvailable: injuries.coverage.sourceAvailable,
      feedStale,
      fact: injuries.byPlayer.get(normalizeMatchName(name)) ?? null,
      ambiguous: injuries.ambiguous.some((n) => normalizeMatchName(n) === normalizeMatchName(name)),
      rosterStatus: roster,
      now,
    })

  const seasons = detail.seasonStats.available ? detail.seasonStats.data : []
  const season = currentSeason(sport, now)
  const thisSeason = seasons.find((s) => s.season === String(season))
  const own = pointsFor(identity.sleeperId)

  const played = Boolean(boxes?.any) || (thisSeason ? (gamesPlayed(thisSeason.stats) ?? 0) > 0 : false) || (own ?? 0) > 0
  const game = schedule.game
  const inThisGame =
    game !== null &&
    (schedule.state === 'live' || schedule.state === 'done') &&
    (boxes?.latest.some((b) => (sport === 'NFL' ? schedule.week !== null && b.week === schedule.week : b.day === easternDay(game.at))) ?? false)

  const standing = isTeam ? standingFor({ sport, sourceAvailable: true, feedStale: false, fact: null, ambiguous: false, now }) : standingOf(identity.name, rosterStatus)
  const { season: _season, ...pageSchedule } = schedule
  const facts: PlayerPageFacts = {
    name: isTeam ? clubName(sport, rawTeam) ?? identity.name : identity.name,
    sport,
    position,
    team: clubName(sport, rawTeam) ?? rawTeam,
    isTeam,
    standing,
    schedule: pageSchedule,
    hasPlayed: isTeam ? null : played ? true : seasonUnderway(sport, now) && boxes !== null ? false : null,
    inThisGame,
    projection: own !== null && own > 0 ? { points: own, perCatch: /^(RB|HB|FB|WR|TE)$/i.test(position ?? '') } : null,
    lastPlayedOn: boxes?.latest[0]?.day ?? null,
    checkedAt: injuries.newestFetchedAt?.toISOString() ?? null,
  }

  const newest = thisSeason ?? [...seasons].sort((a, b) => Number(b.season) - Number(a.season))[0]
  const lines = newest ? seasonLines(sport, position, newest.stats) : []

  const atHisPosition = clubmates.filter((c) => c.position === position)
  const games = await gamesByMate(sport, atHisPosition, now).catch(() => new Map<Candidate, number>())
  const mates = clubmates.map((c) => ({ ...c, standing: standingOf(c.name), points: pointsFor(c.sleeperId), games: games.get(c) ?? null }))
  const injured =
    sport === 'NFL'
      ? []
      : mates.filter((c) => isHurt(c.standing)).sort((a, b) => BY_WEIGHT.indexOf(a.standing.kind) - BY_WEIGHT.indexOf(b.standing.kind))
  // The ones expected to do the most come first: by projection in football, then by games played.
  const atPosition = mates.filter((c) => c.position === position && c.games !== null).sort((a, b) => (b.points ?? -1) - (a.points ?? -1) || b.games! - a.games!)
  const chosen = injured.length > 0 ? injured : atPosition

  return {
    // Sleeper has no headshot for a club, only an address that leads nowhere.
    detail: isTeam ? { ...detail, player: { ...detail.player, imageUrl: null } } : detail,
    facts,
    nothingToSay: !isTeam && !played && boxes?.neverPlayed === true && seasonUnderway(sport, now) && !isHurt(standing) && standing.kind !== 'unsure',
    season: newest && lines.length > 0 ? { season: newest.season, current: newest.season === String(season), lines } : null,
    teammates: {
      kind: injured.length > 0 ? 'injured' : 'position',
      rows: chosen.slice(0, TEAMMATES).map(({ name, href, standing: s }) => ({ name, href, standing: s })),
    },
  }
}

/** Read once a minute per player and shared by everyone who opens the page, the title and the body included. */
export async function loadPlayerPage(identity: PlayerPageIdentity): Promise<PlayerPageData | null> {
  return pages.get(freshKey(identity.playerReference), () => build(identity))
}
