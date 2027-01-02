import 'server-only'

/**
 * Reads a league's season into `RookieOrderInput` for the live rookie order engine.
 *
 * Two sources, tried in this order:
 *
 *   native   — the league's platform is AllFantasy (`isNativePlatform`): `RedraftSeason` + `RedraftRoster` +
 *              `RedraftPlayoffSeed` + `RedraftPlayoffMatchup`. Team ids are `RedraftRoster.id`.
 *   imported — the league lives on Sleeper: `LeagueTeam` + the winners bracket the history sync
 *              stored in `LeagueDynastySeason.metadata.playoffStructure`. Team ids are
 *              `LeagueTeam.id`, and true Max PF comes from `readMaxPfFreezeStatus`.
 *
 * 🛑 THE SOURCE IS CHOSEN BY PLATFORM, NOT BY WHICH ROWS EXIST. Imported leagues get
 * `RedraftSeason` rows too (`canonicalSeasonMaterialization`, ~240 of ~250 seasons in production),
 * but their playoffs are not played by the native runtime, so those rows hold no bracket.
 *
 * Each result carries `rosterIdForTeam`, the live-draft `Roster.id` for every engine team, so a
 * caller can seat the order without guessing (see `resolveRookieDraftSlotOrderForLeague`).
 *
 * Native leagues get true Max PF from their own weeks (./loadNativeMaxPf.ts): each team's best
 * possible lineup in every finished regular-season week, scored by the league's rules. Missing stats or unsupported limits are explicitly flagged.
 */

import { prisma } from '@/lib/prisma'
import { readMaxPfFreezeStatus } from '@/lib/commissioner-os/efl/maxPfReads'
import { storedBracketGames } from '@/lib/league-import/sleeper/bracketPlacements'
import { buildRosterIdResolver } from '@/lib/league/league-settings-draft-sync'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { REDRAFT_SEASON_STATUS } from '@/lib/redraft/seasonStatus'
import type { RookieOrderInput, RookieOrderTeam } from './rookieOrderEngine'
import { playoffGamesFromRedraftMatchups, playoffGamesFromSleeperBracket } from './playoffGameAdapters'
import {
  consolationPlaysForSetsDraftOrder,
  lowerBracketFinal,
  readConsolationPickGoesTo,
  readLowerBracketDraftResult,
} from '@/lib/playoff-runtime/consolationPlaysFor'
import { CONSOLATION_ROUND_OFFSET } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { loadNativeMaxPf } from './loadNativeMaxPf'
import { nativeMaxPfNote } from './nativeMaxPf'

export type LoadedRookieOrderInput = {
  source: 'native' | 'imported'
  /** The season the results are FROM. The order is for `season + 1`. */
  season: number
  input: Omit<RookieOrderInput, 'config'>
  providerTrades?: import('./pickReview').ReviewTrade[] | null
  providerRounds?: number
  sleeperComplete?: boolean
  rosterIdForTeam: Map<string, string | null>
  notes: string[]
  /**
   * Native leagues: where Max PF came from, for the panel to word in the viewer's language. `note` is
   * the English line that also sits in `notes`.
   */
  maxPfInfo?: MaxPfInfo
}

export type MaxPfInfo =
  | { kind: 'computed'; weeks: number; estimated: number; note: string }
  | { kind: 'best_ball'; note: string }
  | { kind: 'unsupported'; reason: NativeMaxPfUnsupported; note: string }

type NativeMaxPfUnsupported = 'daily_lineups' | 'games_count' | 'devy_engine' | 'no_scoring' | 'no_slots' | 'no_finished_week' | 'read_failed'

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export async function loadRookieOrderInput(leagueId: string, options?: { skipMaxPf?: boolean }): Promise<LoadedRookieOrderInput | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true, season: true, platform: true, platformLeagueId: true, playoffStartWeek: true, settings: true, sport: true, leagueVariant: true,
      leagueType: true, isDynasty: true, bestBallMode: true,
    },
  })
  if (!league) return null

  return isNativePlatform(league.platform) ? loadNative(league.id, league, options?.skipMaxPf) : loadImported(league)
}

/** Why a native league has no true Max PF; the order then uses points for. */
const NATIVE_MAX_PF_UNSUPPORTED: Record<NativeMaxPfUnsupported, string> = {
  daily_lineups: 'Daily game history is incomplete; points for is used.',
  games_count: 'Individual game history is incomplete. Points for is used.',
  devy_engine: 'Official pro scoring is missing; points for is used.',
  no_scoring: 'Max PF needs the league scoring, which could not be read; points for is used.',
  no_slots: 'Max PF needs the league lineup slots, which could not be read; points for is used.',
  no_finished_week: 'No regular-season week is final yet, so there is no Max PF; points for is used.',
  read_failed: 'Max PF could not be read just now; points for is used.',
}

const SEASON_OVER: readonly string[] = [
  REDRAFT_SEASON_STATUS.REGULAR_SEASON_COMPLETE,
  REDRAFT_SEASON_STATUS.PLAYOFFS,
  REDRAFT_SEASON_STATUS.COMPLETE,
]

async function loadNative(
  leagueId: string,
  league: { settings: unknown; sport: string | null; leagueVariant: string | null; leagueType: string | null; isDynasty: boolean; bestBallMode: boolean | null },
  skipMaxPf = false,
): Promise<LoadedRookieOrderInput | null> {
  // The most recent season that has started. After rollover the new season sits in `setup`, and
  // the order it needs comes from the season before it.
  const redraftSeason = await prisma.redraftSeason.findFirst({
    where: { leagueId, status: { not: REDRAFT_SEASON_STATUS.SETUP } },
    orderBy: { season: 'desc' },
    select: {
      id: true, season: true, currentWeek: true, playoffStartWeek: true, status: true,
      playoffBracket: { select: { structure: true } },
    },
  })
  if (!redraftSeason) return null
  const season = redraftSeason.season

  const [rosters, seeds, rounds] = await Promise.all([
    prisma.redraftRoster.findMany({
      where: { seasonId: redraftSeason.id },
      select: { id: true, teamName: true, ownerName: true, wins: true, losses: true, ties: true, pointsFor: true, playoffSeed: true },
    }),
    prisma.redraftPlayoffSeed.findMany({ where: { seasonId: redraftSeason.id }, select: { rosterId: true, seed: true } }),
    prisma.redraftPlayoffRound.findMany({
      where: { seasonId: redraftSeason.id },
      select: {
        roundNumber: true,
        matchups: { select: { homeRosterId: true, awayRosterId: true, winnerRosterId: true, metadata: true } },
      },
    }),
  ])
  if (rosters.length === 0) return null

  const seedByRoster = new Map(seeds.map((s) => [s.rosterId, s.seed]))
  // A failed Max PF read must not take the whole order down: points for, with a note that says so.
  const maxPf = skipMaxPf ? { kind: 'unsupported' as const, reason: 'no_scoring' as const } : await loadNativeMaxPf({
    leagueId,
    league,
    seasonId: redraftSeason.id,
    season,
    playoffStartWeek: redraftSeason.playoffStartWeek,
    teamIds: rosters.map((r) => r.id),
  }).catch((e: unknown) => {
    console.warn('[rookie-order] native max PF read failed', leagueId, e instanceof Error ? e.message : e)
    return { kind: 'unsupported' as const, reason: 'read_failed' as const }
  })
  const maxPfOf = (r: { id: string; pointsFor: number }): number | null =>
    maxPf.kind === 'best_ball' ? r.pointsFor : maxPf.kind === 'computed' ? maxPf.result.maxPfByTeam.get(r.id) ?? null : null
  const maxPfInfo: MaxPfInfo =
    maxPf.kind === 'computed'
      ? { kind: 'computed', weeks: maxPf.result.weeks.length, estimated: maxPf.result.carried + maxPf.result.fromCurrent, note: nativeMaxPfNote(maxPf.result) }
      : maxPf.kind === 'best_ball'
        ? { kind: 'best_ball', note: 'Best ball: every week already scores the best possible lineup, so Max PF is points for.' }
        : { kind: 'unsupported', reason: maxPf.reason, note: NATIVE_MAX_PF_UNSUPPORTED[maxPf.reason] }
  const teams: RookieOrderTeam[] = rosters.map((r) => ({
    teamId: r.id,
    name: r.teamName || r.ownerName,
    wins: r.wins,
    losses: r.losses,
    ties: r.ties,
    pointsFor: r.pointsFor,
    maxPf: maxPfOf(r),
    playoffSeed: seedByRoster.get(r.id) ?? r.playoffSeed ?? null,
  }))

  let playoffGames = playoffGamesFromRedraftMatchups(
    rounds.flatMap((round) => round.matchups.map((m) => ({ ...m, roundNumber: round.roundNumber }))),
  )

  // The host played the outgoing playoffs. Native rounds begin next season.
  // Use the conversion-time identities even if an orphan has since been claimed.
  const switchInfo = asRecord(asRecord(league.settings).nativeConversion)
  if (switchInfo.playedOnHostThrough === season && switchInfo.sleeperSeasonRosters && !playoffGames.length) {
    const stored = await prisma.leagueDynastySeason.findUnique({
      where: { uniq_league_dynasty_season_league_season: { leagueId, season } },
      select: { metadata: true },
    })
    const structure = asRecord(asRecord(stored?.metadata).playoffStructure)
    const mapped = asRecord(switchInfo.sleeperSeasonRosters)
    const seeds = asRecord(structure.playoffSeedsByRosterId)
    const idFor = (slot: number) => {
      const id = mapped[String(slot)]
      return typeof id === 'string' && teams.some(t => t.teamId === id) ? id : null
    }
    playoffGames = playoffGamesFromSleeperBracket(storedBracketGames(structure), idFor)
    const field = new Set(playoffGames.flatMap(g => [g.teamA, g.teamB]))
    const ranked = teams.filter(t => field.has(t.teamId)).sort((a, b) =>
      2 * (b.wins - a.wins) + b.ties - a.ties || b.pointsFor - a.pointsFor)
    for (const [index, team] of ranked.entries()) {
      const slot = Object.keys(mapped).find(key => mapped[key] === team.teamId)
      const seed = Number(slot && seeds[slot])
      team.playoffSeed = Number.isInteger(seed) && seed > 0 ? seed : team.playoffSeed ?? index + 1
    }
  }

  // The consolation bracket / toilet bowl, when it plays for the pick (lib/playoff-runtime/consolationPlaysFor.ts).
  // A redraft league's bracket is still read — it never plays for the pick, so the order is left alone.
  const lowerResult = readLowerBracketDraftResult(
    redraftSeason.playoffBracket?.structure,
    rounds.some((round) => round.roundNumber >= CONSOLATION_ROUND_OFFSET && round.matchups.length > 0),
  )
  const lowerBracket = lowerResult
    ? {
        ...lowerResult,
        playsForPick: consolationPlaysForSetsDraftOrder(league.settings, league.sport, league.leagueVariant, league),
        pickGoesTo: readConsolationPickGoesTo(league.settings),
        final: lowerBracketFinal(rounds, CONSOLATION_ROUND_OFFSET),
      }
    : null

  // Seeds are written when the bracket is generated, which is when the regular season is over.
  const regularSeasonComplete = seeds.length > 0 || SEASON_OVER.includes(redraftSeason.status)

  const linked = await prisma.roster.findMany({
    where: { redraftRosterId: { in: rosters.map((r) => r.id) } },
    select: { id: true, redraftRosterId: true },
  })
  const rosterByRedraft = new Map(linked.map((r) => [r.redraftRosterId as string, r.id]))

  return {
    source: 'native',
    season,
    input: { teams, regularSeasonComplete, playoffGames, lowerBracket },
    rosterIdForTeam: new Map(rosters.map((r) => [r.id, rosterByRedraft.get(r.id) ?? null])),
    notes: [maxPfInfo.note],
    maxPfInfo,
  }
}

async function loadImported(league: {
  platform?: string | null
  sport?: string | null
  id: string
  season: number
  platformLeagueId: string
  playoffStartWeek: number | null
  settings: unknown
}): Promise<LoadedRookieOrderInput | null> {
  const [teamRows, rosters, dynastySeason] = await Promise.all([
    prisma.leagueTeam.findMany({
      // Same team set the Max PF reader uses, so every team can be matched to a Max PF row.
      where: { leagueId: league.id, isOrphan: false },
      select: {
        id: true, externalId: true, teamName: true, ownerName: true, wins: true, losses: true, ties: true,
        pointsFor: true, claimedByUserId: true, platformUserId: true,
      },
    }),
    prisma.roster.findMany({ where: { leagueId: league.id }, select: { id: true, platformUserId: true } }),
    prisma.leagueDynastySeason.findUnique({
      where: { uniq_league_dynasty_season_league_season: { leagueId: league.id, season: league.season } },
      select: { metadata: true },
    }),
  ])
  if (teamRows.length === 0) return null

  const notes: string[] = []
  const season = league.season
  const teamByExternal = new Map(teamRows.map((t) => [t.externalId, t.id]))
  const resolveRosterId = buildRosterIdResolver(rosters, teamRows)
  if (league.platform?.toLowerCase()==='sleeper' && /^\d+$/.test(league.platformLeagueId)) {
    const { liveLeagueRosters, liveLeagueUsers, liveRookieFeed } = await import('@/lib/sleeper/liveLeagueFeed')
    const { sleeperSeason } = await import('./sleeperBoard')
    type Data = Parameters<typeof import('./sleeperBoard').sleeperBoard>[0]
    const id = league.platformLeagueId
    const [source, rows, users, games, trades] = await Promise.all([
      liveRookieFeed<Data['league']>(id,'league'),liveLeagueRosters(id),liveLeagueUsers(id),
      liveRookieFeed<Data['games']>(id,'winners_bracket'),liveRookieFeed<Data['trades']>(id,'traded_picks'),
    ])
    if (source && Number(source.season)===season && rows?.length && users && games &&
      (games.length || (source.settings.playoff_teams===0 && source.status==='complete'))) {
      try {
        const field = sleeperSeason(source, rows as Data['rosters'], users.map(u=>({...u,display_name:u.display_name??'',metadata:u.metadata??undefined})),games)
        const teams = field.teams.map(t=>({...t,teamId:teamByExternal.get(t.teamId)??''}))
        if (teams.every(t=>t.teamId) && teams.length===teamRows.length) return {
          source:'imported',season,notes:[],providerRounds:source.settings.draft_rounds,
          sleeperComplete:source.settings.playoff_teams===0 ? source.status==='complete' :
            games.some(g=>g.p===1 && !!g.w && (g.w===g.t1 || g.w===g.t2)),
          providerTrades:trades?.filter(t=>Number(t.season)===season+1).map(t=>({
            original:teamByExternal.get(String(t.roster_id))??'',owner:teamByExternal.get(String(t.owner_id))??'',round:t.round,
          })) ?? null,
          rosterIdForTeam:new Map(teamRows.map(t=>[t.id,resolveRosterId(t.id)])),
          input:{teams,regularSeasonComplete:true,playoffGames:playoffGamesFromSleeperBracket(games,i=>teamByExternal.get(String(i))??null)},
        }
      } catch { notes.push('Waiting for the full playoff field.') }
    }
  }
  const bracket = storedBracketGames(asRecord(dynastySeason?.metadata).playoffStructure)
  const playoffGames = playoffGamesFromSleeperBracket(bracket, (rosterId) => teamByExternal.get(String(rosterId)) ?? null)

  // Playoff teams are the teams in the winners bracket. Sleeper does not store seeds there, so
  // they are re-derived the way Sleeper's default seeding does it: record, then points for.
  const inBracket = new Set(playoffGames.flatMap((g) => [g.teamA, g.teamB]).filter((t): t is string => t != null))
  const seedOrder = teamRows
    .filter((t) => inBracket.has(t.id))
    .sort((a, b) => 2 * (b.wins - a.wins) + (b.ties ?? 0) - (a.ties ?? 0) || (b.pointsFor ?? 0) - (a.pointsFor ?? 0))
  const seedByTeam = new Map(seedOrder.map((t, i) => [t.id, i + 1]))
  if (inBracket.size > 0) notes.push('Seeds are re-derived from record, then points for (Sleeper default seeding).')

  const settings = asRecord(league.settings)
  const startWeek = Number(settings.playoff_week_start ?? league.playoffStartWeek)
  const finalWeek = Number.isFinite(startWeek) && startWeek > 1 ? startWeek - 1 : null
  const maxPfByTeam = new Map<string, number>()
  if (finalWeek != null) {
    const status = await readMaxPfFreezeStatus({ leagueId: league.id, season, regularSeasonFinalWeek: finalWeek })
    for (const row of status.snapshot?.rows ?? []) {
      if (row.weeksCounted > 0) maxPfByTeam.set(row.teamId, row.value)
    }
    if (status.state === 'ready') notes.push('Max PF is computed live and is not frozen yet; stat corrections can still move it.')
  } else {
    notes.push('The playoff start week is unknown, so Max PF could not be computed.')
  }

  const teams: RookieOrderTeam[] = teamRows.map((t) => ({
    teamId: t.id,
    name: t.teamName || t.ownerName,
    wins: t.wins,
    losses: t.losses,
    ties: t.ties,
    pointsFor: t.pointsFor ?? 0,
    maxPf: maxPfByTeam.get(t.id) ?? null,
    playoffSeed: seedByTeam.get(t.id) ?? null,
  }))

  return {
    source: 'imported',
    season,
    input: { teams, regularSeasonComplete: inBracket.size > 0, playoffGames },
    rosterIdForTeam: new Map(teamRows.map((t) => [t.id, resolveRosterId(t.id)])),
    notes,
  }
}
