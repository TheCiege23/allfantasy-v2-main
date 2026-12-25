import 'server-only'

import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { findMyRoster } from '@/lib/core-app/myRoster'
import { playerIdSpaceFor, resolveTradePlayers, rosteredIdsOf } from '@/lib/decision-os/trade/tradePlayers'
import { buildKeeperWarRoomContext } from '@/lib/keeper-war-room/keeperWarRoomContext'
import { buildKeeperGrid, historyByPlayer } from '@/lib/import-assist/keeperGrid'
import { keeperPickFromFact, measureKeeperCostRule } from './importedKeeperCost'
import { commissionerHasKeeperAutomation } from './keeperCommissionerPlan'
import { loadKeeperMarketRanks } from './keeperMarketValues'
import { isWaiverCostLabel, readWaiverStack, resolveKeeperRules } from './keeperRules'
import { keeperAdvice, type KeeperAdvice, type KeeperCandidate } from './keeperAdvice'

/**
 * The players `userId` should keep in a keeper league, hosted here or imported. DB-first: the stored roster,
 * the league's drafts on file and the stored market values. No provider is called.
 *
 * ⚠ THE CALLER HAS CHECKED MEMBERSHIP. `findMyRoster` reads the caller's own team only.
 *
 * WHO SEES THE ROUNDS. In an imported league the keeper cost is AF Commissioner's (the player card's keeper
 * line, the keeper grid), so the rounds are shown when the commissioner or this viewer holds that plan. The
 * recommendation itself is for everyone. A hosted league's War Room already shows every member these rounds.
 */
export async function loadKeeperAdvice(leagueId: string, userId: string): Promise<KeeperAdvice | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true, userId: true, sport: true, platform: true, season: true, settings: true, leagueSize: true, scoringPresetId: true,
      keeperCount: true, keeperCostSystem: true, keeperRoundPenalty: true, keeperInflationRate: true, keeperConflictRule: true,
      keeperWaiverAllowed: true, keeperMaxYears: true,
    },
  })
  if (!league) return null
  const teams = league.leagueSize ?? (await prisma.leagueTeam.count({ where: { leagueId } }))
  const native = isNativePlatform(league.platform)
  const [team, rankOf] = await Promise.all([
    native ? hostedTeam(leagueId, userId) : importedTeam(league, userId),
    loadKeeperMarketRanks(league, teams, { includeBoardSports: true }).catch(() => null),
  ])
  if (!team) return { state: 'none', why: 'no_team' }

  return keeperAdvice({
    candidates: team.players.map(({ valueId, ...p }) => ({
      ...p,
      marketRank: rankOf?.({ playerId: valueId, name: p.name, position: p.position }) ?? null,
    })),
    basis: team.priced ? 'cost' : 'value',
    limit: native ? league.keeperCount : importedKeeperLimit(league.settings),
    teams: teams || 12,
    rules: resolveKeeperRules(league),
    totalRounds: team.totalRounds,
    waiverStack: readWaiverStack(league.settings),
    showCosts: native || (await hasKeeperPlan([league.userId, userId])),
  })
}

type Team = {
  players: Array<Omit<KeeperCandidate, 'marketRank'> & { valueId: string }>
  /** The league's drafts and rules say what each player costs. */
  priced: boolean
  totalRounds: number
}

type LeagueRow = {
  id: string; sport: string; platform: string | null; season: number | null; settings: unknown
  keeperCostSystem: string | null; keeperRoundPenalty: number | null; keeperInflationRate: number | null; keeperConflictRule: string | null
  keeperWaiverAllowed: boolean | null; keeperMaxYears: number | null
}

async function hasKeeperPlan(userIds: ReadonlyArray<string | null>): Promise<boolean> {
  for (const id of new Set(userIds)) if (await commissionerHasKeeperAutomation(id)) return true
  return false
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/**
 * How many players an imported league keeps. Sleeper puts `max_keepers` on every league, so it only counts on
 * one Sleeper itself calls a keeper league (type 1). `League.keeperCount` defaults to 3 on every row and is
 * never evidence here.
 */
export function importedKeeperLimit(settings: unknown): number | null {
  const s = record(settings)
  const raw = record(s.raw_settings ?? s.settings)
  const type = s.sleeper_league_type ?? raw.type
  const count = (type != null && String(type) === '1' ? s.max_keepers ?? raw.max_keepers : null) ?? s.keeper_max_keepers ?? s.keeperMaxKeepers
  const n = Number(count)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** An imported team: the platform's stored roster, priced by the keeper grid from the drafts on file. */
async function importedTeam(league: LeagueRow, userId: string): Promise<Team | null> {
  const mine = await findMyRoster(prisma, league.id, userId)
  if (!mine.found) return null
  const ids = rosteredIdsOf(mine.playerData)
  const [people, facts] = await Promise.all([
    resolveTradePlayers(ids, { space: playerIdSpaceFor(league), sport: league.sport, membershipCheckedLeagueId: league.id }),
    prisma.draftFact.findMany({ where: { leagueId: league.id, season: { not: null } }, select: { playerId: true, season: true, round: true, metadata: true } }),
  ])
  const picks = facts.flatMap((f) => keeperPickFromFact(f) ?? [])
  const history = historyByPlayer(picks)
  const rules = resolveKeeperRules(league)
  /*
   * Priced only when the latest draft on file is this season's or last season's. Outside Sleeper the draft
   * history and the roster can use different ids, and a player missing from the history would then read as a
   * waiver pickup; so most of the roster must be in it before any cost is believed.
   */
  const current = history.season != null && (league.season == null || history.season >= league.season - 1)
  const sleeper = league.platform?.trim().toLowerCase() === 'sleeper'
  const known = ids.filter((id) => history.last.has(id)).length
  const byRound = rules.costSystem === 'round_based' || rules.costSystem === 'inflation'
  const auction = picks.some((p) => p.season === history.season && p.price)
  const priced = current && byRound && !auction && (sleeper ? known > 0 : known > 0 && known * 2 >= ids.length)
  const grid = priced
    ? buildKeeperGrid({
        rules, picks, measured: measureKeeperCostRule(picks),
        teams: [{ teamId: 'mine', name: '', playerIds: ids }], names: new Map(),
        waiverPickupsAllowed: league.keeperWaiverAllowed !== false,
        maxYears: league.keeperMaxYears != null && league.keeperMaxYears > 0 ? league.keeperMaxYears : null,
      })
    : null
  const costs = new Map(grid?.teams[0]?.players.map((p) => [p.playerId, p]))
  return {
    priced: grid != null,
    totalRounds: history.totalRounds,
    players: ids.flatMap((id) => {
      const person = people.get(id)
      // A player nobody can name cannot be recommended.
      if (!person?.ok) return []
      const cost = costs.get(id)
      return [{
        playerId: id,
        valueId: league.sport === 'NFL' ? person.sleeperId ?? id.replace(/^sleeper:/, '') : id,
        name: person.name,
        position: person.position,
        costRound: cost?.costRound ?? null,
        waiver: cost?.basis === 'waiver',
      }]
    }),
  }
}

/** A hosted team: the keeper War Room's own read, so both screens price a keeper the same way. */
async function hostedTeam(leagueId: string, userId: string): Promise<Team | null> {
  const r = await buildKeeperWarRoomContext({ leagueId, userId })
  if (!r.ok) return null
  const team = r.context.teams.find((t) => t.rosterId === r.context.userRosterId)
  if (!team) return null
  const players = team.players.filter((p) => p.isEligible !== false)
  return {
    priced: players.some((p) => p.keeperCostRound != null),
    totalRounds: r.context.keeper.draftRounds,
    players: players.map((p) => ({
      playerId: p.playerId, valueId: p.playerId, name: p.playerName, position: p.position || null,
      costRound: p.keeperCostRound, waiver: isWaiverCostLabel(p.keeperCostLabel),
    })),
  }
}
