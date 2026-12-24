import 'server-only'

import { prisma } from '@/lib/prisma'
import { resolveViewerLeagueRoster } from '@/lib/trade-intel/viewerLeagueRoster'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { allowedPositionsForSlot, cannotStart, isNonStarterSlot, normalizeToken } from '@/lib/redraft/lineupValidation'
import { leagueWeekFromSettings, tradeDeadlineWeek } from '@/lib/core-app/seasonTimeline'
import { nativeWeeklyLeague, weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { SALARY_CAP_VARIANT } from '@/lib/salary-cap/constants'
import { readGamesLimits } from '@/lib/redraft/gamesLimits'
import { readLineupLockSettings } from '@/lib/redraft/lineupLock'
import { isScoringDevyLeague } from '@/lib/c2c/collegeLineupLeague'
import { campusStarterIds, collegePlayerIds as collegeIds } from '@/lib/c2c/campusLineup'
import type { SeasonSample } from './nativeTradeSeasonSim'
import { getTradeManagerStrategy } from '@/lib/league-trade-engine/managerStrategy'
import { leagueTypeBasis } from '@/lib/league/leagueTypeGrading'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import { loadNativePlayerNames } from './leagueTradeGrader'
import { countTowardRosterLimit, leagueRosterLimit, uncountedPlayerIds } from '@/lib/league/rosterLimit'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { leagueWeekBasis, isLeagueWeekRefusal, priceLeagueWeek } from './leagueWeekPricing'
import { loadNcaafRedraftBase } from './ncaafRedraftContext'
import { loadSportPointsBase } from './sportPointsContext'
import { isPointsGradedSport, meetsSampleBar, replacementForBoardPlayer } from './sportPointsValue'
import { isEarlyCareerPlayer, missingAgeAssumption, playerDynastyValue } from './sportDynastyValue'
import type { ScheduledTradePlayer } from './dailyTradeSchedule'
import { fillLineup, type SlotEligibility } from './rosterImpact'
import { rosteredIdsOf } from './tradePlayers'
import { readImportedPlayerMetadata } from '@/lib/league-import/importedPlayerMetadata'
import type { TradeGradeView } from './tradeGrade'
import type { TradeGoal, TradeOptionPlayer, TradeOptions } from './tradeAlternatives'
import { tradeAdviceFor, type TradeAdviceLineup, type TradeAdviceTeam, type TradeCounterPlan } from './tradeAdvice'
import { tradeOfferRules } from './tradeOfferRules'
import { adviceTeamSelect, loadTradeSeasonOutlook, teamForTradeRoster } from './tradeSeasonOutlook'
import { loadTradablePicks, type TradablePick } from './tradablePicks'
import { importedTradeProjectionPeriod, importedTradeRosterSlots, importedTradeSlotPositions, normalizeImportedTradeSlot, providerTradeNames } from './importedPlayoffRules'
import { extractScoringSettings, hasScoringRules } from '@/lib/projections/leagueScoring'

const leagueSelect = {
  id: true, season: true, sport: true, status: true, settings: true, leagueType: true, leagueVariant: true,
  platform: true, platformLeagueId: true, starters: true, leagueSize: true, playoffTeams: true, rosterSize: true, lockAllMoves: true, guillotineEndgame: true,
  playoffStartWeek: true, playoffWeeksPerRound: true, medianGame: true, guillotineMode: true, isDynasty: true,
  tradeDeadlineWeek: true, tradeReviewHours: true, bestBallMode: true, draftPickTrading: true,
  salaryCapConfig: { select: { id: true } }, waiverType: true,
} as const

type Roster = {
  id: string; platformUserId: string; redraftRosterId: string | null; playerData: unknown; faabRemaining: number | null
  activeIds?: string[]
}
type PlayerAsset = Extract<TradeAssetInput, { kind: 'player' }>
type AdvicePlayer = ScheduledTradePlayer & { name: string | null; categories?: Record<string, number> }
const playerAssets = (assets: TradeAssetInput[]): PlayerAsset[] => assets.filter((asset): asset is PlayerAsset => asset.kind === 'player')
const faabOf = (assets: TradeAssetInput[]) => assets.reduce((sum, asset) => sum + (asset.kind === 'faab' ? asset.amount : 0), 0)
const round = (value: number) => Math.round(value * 100) / 100

function activeIds(roster: Roster, allIds: string[]) {
  if (roster.activeIds) return roster.activeIds
  const data = roster.playerData as Record<string, unknown> | null
  const ids = new Set(allIds)
  for (const key of ['reserve', 'taxi', 'ir', 'il', 'minors', 'devy']) {
    const entries = data?.[key]
    if (!Array.isArray(entries)) continue
    for (const raw of entries) ids.delete(String(raw && typeof raw === 'object' ? raw.id ?? raw.player_id ?? '' : raw))
  }
  return [...ids]
}

function categoryDelta(before: AdvicePlayer[], after: AdvicePlayer[]) {
  const totals: Record<string, number> = {}
  for (const [players, sign] of [[before, -1], [after, 1]] as const) {
    for (const player of players) for (const [key, value] of Object.entries(player.categories ?? {})) {
      totals[key] = (totals[key] ?? 0) + sign * value
    }
  }
  return Object.entries(totals).map(([label, delta]) => ({ label, delta: round(delta) }))
    .filter((entry) => entry.delta !== 0).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
}

export function compareLegalTradeLineups(args: {
  before: AdvicePlayer[]; after: AdvicePlayer[]; slots: string[]; eligibility: SlotEligibility; unit: string; period: string;
}): TradeAdviceLineup | null {
  const { before, after, slots, eligibility, unit, period } = args
  if (!slots.length || !before.length || !after.length) return null
  const missing = new Set([...before, ...after].filter((player) => player.projectedPoints == null || !Number.isFinite(player.projectedPoints))
    .map((player) => player.playerId)).size
  const a = fillLineup(before, slots, eligibility)
  const b = fillLineup(after, slots, eligibility)
  if (a.unknownSlots.length || b.unknownSlots.length) return null
  const unfilled = [...a.unfilledSlots, ...b.unfilledSlots]
  const observedSlots = new Set([...a.assignments, ...b.assignments].map(({ slot }) => slot))
  // An open roster spot has zero production only when the slot is understood and the players were priced.
  if (unfilled.length && (missing || unfilled.some((slot) => !observedSlots.has(slot)))) return null
  const first = before.filter((player) => a.starterIds.includes(player.playerId))
  const second = after.filter((player) => b.starterIds.includes(player.playerId))
  const namesAtSlot = (slot: string, assignments: typeof a.assignments, starters: AdvicePlayer[]) =>
    assignments.filter((entry) => entry.slot === slot).map(({ playerId }) => starters.find((player) => player.playerId === playerId)?.name ?? playerId).sort()
  const slotChanges = [...new Set(slots.map((slot) => slot.toUpperCase()))].flatMap((slot) => {
    const oldNames = namesAtSlot(slot, a.assignments, first)
    const newNames = namesAtSlot(slot, b.assignments, second)
    const vacanciesBefore = a.unfilledSlots.filter((entry) => entry === slot).length
    const vacanciesAfter = b.unfilledSlots.filter((entry) => entry === slot).length
    if (vacanciesBefore === vacanciesAfter && oldNames.length === newNames.length && oldNames.every((name, index) => name === newNames[index])) return []
    return [{ slot, before: oldNames, after: newNames, vacanciesBefore, vacanciesAfter }]
  })
  return {
    before: round(a.points), after: round(b.points), delta: round(b.points - a.points), unit, period,
    starts: second.filter((player) => !a.starterIds.includes(player.playerId)).map((player) => player.name ?? player.playerId),
    leaves: first.filter((player) => !b.starterIds.includes(player.playerId)).map((player) => player.name ?? player.playerId),
    ...(slotChanges.length ? { slotChanges } : {}),
    ...(missing ? { missingProjectionCount: missing } : {}),
    ...(unit === 'category index units per game' ? { categories: categoryDelta(first, second) } : {}),
  }
}

/** The caller verifies league access. Advice is always taken from the participant's own side. */
export async function loadTradeAdvice(input: {
  leagueId: string
  userId: string
  give: TradeAssetInput[]
  get: TradeAssetInput[]
  grade: TradeGradeView
  drops?: { viewer: TradeAssetInput[]; partner: TradeAssetInput[] }
  viewerRosterId?: string | null
  opponentRosterId?: string | null
  opponentTeamExternalId?: string | null
  /** Supplied only after the stored native trade verifies the viewer is on the giving side. */
  redraftSides?: { give: string; get: string }
  stale?: boolean
  capLegal?: boolean | null
  capApplicable?: boolean
  alternatives?: { goal?: TradeGoal; injuryOnly?: boolean; injuredPlayerName?: string }
  /**
   * What to suggest changing. `answer` is the default beside `alternatives`: counters to an offer the reader received.
   * `build` is for a deal the reader is putting together, so it can also be what they add for the other team.
   */
  counters?: 'answer' | 'build' | 'none'
  /** Stop once the changes are planned: no forecasts, and no search of the rest of the league. */
  countersOnly?: boolean
  /**
   * Plan for this team instead of the one the user claimed. The caller has ALREADY checked they may act for it: a
   * co-owner's team, one of several they run, or a team Chimmy plays.
   */
  actingRosterId?: string
  /** A team Chimmy plays: only bench players and picks are asked for, it never has to drop anyone, and it wants `margin` extra value. */
  chimmy?: { margin: number }
}) {
  const grade = input.grade
  const review = (reason: string) => tradeAdviceFor({ grade, you: null, partner: null, canBuild: false, blockers: [reason] })
  const [savedLeague, savedRosters, standings, viewer] = await Promise.all([
    prisma.league.findUnique({ where: { id: input.leagueId }, select: leagueSelect }),
    prisma.roster.findMany({ where: { leagueId: input.leagueId },
      select: { id: true, platformUserId: true, redraftRosterId: true, playerData: true, faabRemaining: true } }),
    prisma.leagueTeam.findMany({ where: { leagueId: input.leagueId, lifecycleState: { not: 'ARCHIVED' } }, select: adviceTeamSelect }),
    input.redraftSides ? null : resolveViewerLeagueRoster(input.leagueId, input.userId, input.actingRosterId ? null : input.viewerRosterId),
  ])
  if (!savedLeague) return review('The league rules could not be loaded.')
  const canReadUpload = ['MLB', 'NHL', 'NBA'].includes(savedLeague.sport) && ['fantrax', 'espn', 'yahoo'].includes(savedLeague.platform)
  const upload = canReadUpload && viewer?.ok ? await import('./importedCategoryUploadStore').then(({ readCategoryUpload }) =>
    readCategoryUpload(input.userId, savedLeague)).catch(() => null) : null
  const league = upload ? { ...savedLeague, settings: { ...(savedLeague.settings as Record<string, unknown>), category_trade_upload: upload } } : savedLeague
  let rosters: Roster[] = savedRosters
  const redraftNames = new Map<string, string>()
  const redraftPositions = new Map<string, string>()
  const nativeInjuries: TradeOptions['injuries'] = []
  const waiverPlayers: TradeOptionPlayer[] = []
  const unavailable = new Set<string>()
  const young = new Set<string>()
  const marketRanks = new Map<string, NonNullable<ReturnType<typeof tradeAdviceFor>['rankEvidence']>[number]>()
  const dynastyHorizons = new Map<string, { now: number; future: number }>()
  const teamLineups = new Map<string, { before: AdvicePlayer[]; after: AdvicePlayer[] }>()
  const projectedLineups = new Map<string, { before: AdvicePlayer[]; after: AdvicePlayer[] }>()
  if (input.redraftSides) {
    const nativeRows = await prisma.redraftRoster.findMany({
      where: { leagueId: league.id, season: { season: league.season } },
      select: { id: true, ownerId: true, faabBalance: true,
        players: { where: { droppedAt: null }, select: { playerId: true, playerName: true, slotType: true, injuryStatus: true, position: true } } },
    })
    rosters = nativeRows.map((row) => {
      const saved = savedRosters.find((entry) => entry.redraftRosterId === row.id)
      for (const player of row.players) {
        redraftNames.set(player.playerId, player.playerName)
        redraftPositions.set(player.playerId, normalizeToken(player.position))
        if (cannotStart(player)) {
          unavailable.add(player.playerId)
          if (player.injuryStatus) nativeInjuries.push({ id: player.playerId, name: player.playerName, position: normalizeToken(player.position), status: player.injuryStatus })
        }
      }
      const active = row.players.filter((player) => !cannotStart(player) &&
        !/^(IR|IL|IR\+|IL\+|TAXI|RESERVE|MINORS|DEVY)$/i.test(player.slotType))
      return { id: saved?.id ?? row.id, platformUserId: saved?.platformUserId ?? row.ownerId, redraftRosterId: row.id,
        playerData: { players: row.players.map((player) => player.playerId), lineup_sections: {
          devy: row.players.filter((player) => player.slotType.toUpperCase() === 'DEVY').map((player) => player.playerId),
          campus: campusStarterIds(saved?.playerData),
        } },
        activeIds: active.map((player) => player.playerId), faabRemaining: row.faabBalance }
    })
  } else if (!viewer?.ok && !input.actingRosterId) {
    return review('Claim your team or link your fantasy account to evaluate this offer against your roster.')
  }
  const mine = input.redraftSides ? rosters.find((row) => row.redraftRosterId === input.redraftSides?.give)
    : rosters.find((row) => row.id === (input.actingRosterId ?? (viewer?.ok ? viewer.roster.id : null)))
  if (!mine || (input.viewerRosterId && mine.id !== input.viewerRosterId)) return review('The roster giving up these assets could not be verified as yours.')

  const { sport, settings, platform } = league
  const imported = !nativeWeeklyLeague(league)
  const format = weeklyFormat(league)
  const provider = providerTradeNames[platform] ?? 'Your provider'
  let forecastGaps: string[] = []
  let rotoGap: string | undefined
  const leagueType = leagueTypeBasis(league).type
  const capApplies = leagueType === 'salary_cap' || league.leagueVariant === SALARY_CAP_VARIANT ||
    Boolean(league.salaryCapConfig || input.capApplicable)
  const canBuild = Boolean(capApplies || league.isDynasty || ['dynasty', 'keeper', 'devy', 'c2c'].includes(leagueType))
  const ownership = new Map(rosters.map((roster) => [roster.id, rosteredIdsOf(roster.playerData)]))
  const allIds = [...new Set([...ownership.values()].flat())]
  const providerEligibility = new Map<string, NonNullable<ReturnType<typeof readImportedPlayerMetadata>>>()
  if (imported && ['yahoo', 'espn', 'fantrax'].includes(platform) && ['MLB', 'NHL', 'NBA'].includes(sport)) {
    for (const roster of rosters) for (const id of ownership.get(roster.id) ?? []) {
      const evidence = readImportedPlayerMetadata(roster.playerData, platform, id)
      if (evidence) providerEligibility.set(id, evidence)
    }
  }
  const reasons: string[] = []
  if (input.stale) reasons.push('The saved rosters are out of date. Refresh the league before deciding.')
  const outlookPromise = loadTradeSeasonOutlook(league, standings, rosters).catch(() => new Map())
  const strategyPromise = getTradeManagerStrategy(league.id, input.userId).catch(() => null)
  const catalog = new Map<string, AdvicePlayer>()
  const config = resolveRedraftRosterConfig(sport, settings)
  const slots = [...config.starterCapacities].flatMap(([slot, count]) => Array<string>(count).fill(slot))
  const eligibility = Object.fromEntries([...config.starterCapacities.keys()].map((slot) => [slot, allowedPositionsForSlot(sport, slot)]))
  let unit = 'fantasy points per game'
  let period = 'League-scored per-game projections'
  let lineupGap: string | null = null
  let lineupWeek: number | null = null
  let lineupProjectionSeason: number | null = null
  const explicitSlots = imported ? importedTradeRosterSlots(sport, settings, league.starters)
    : Array.isArray(league.starters) && league.starters.every((slot) => typeof slot === 'string')
      ? (league.starters as string[]).map(normalizeToken) : []
  const explicitStarters = explicitSlots.filter((slot) => !isNonStarterSlot(slot))
  if ((imported || config.source === 'defaults') && explicitStarters.length) {
    slots.splice(0, slots.length, ...explicitStarters)
    for (const slot of slots) {
      const positions = imported ? importedTradeSlotPositions(sport, slot) : allowedPositionsForSlot(sport, slot)
      eligibility[slot] = platform === 'fantrax' ? [...new Set([slot, ...positions])] : positions
    }
  }
  if ((imported || config.source === 'defaults') && !explicitStarters.length) lineupGap = 'The saved league starting positions are unavailable.'
  const isC2C = leagueType === 'c2c'
  const separateC2C = isC2C && sport === 'NFL' && !imported &&
    await import('@/lib/merged-devy-c2c/C2CLeagueConfig').then(({ getC2CConfig }) => getC2CConfig(league.id))
      .then((config) => config?.standingsModel === 'separate').catch(() => false)
  if (isC2C && !nativeWeeklyLeague(league)) lineupGap = 'Campus and Canton lineup changes require linked division rosters.'

  if (!lineupGap && isPointsGradedSport(sport)) {
    const base = await loadSportPointsBase({ sport, league, includeScheduleEvidence: ['MLB', 'NHL', 'NBA', 'SOCCER', 'NCAAB'].includes(sport) }).catch(() => null)
    if (base?.ok && base.ctx.scoringBasis === 'league') {
      lineupProjectionSeason = base.ctx.window?.season ?? null
      for (const id of allIds) {
        const row = base.ctx.rosterIndex?.get(id) ?? (platform === 'sleeper' ? base.ctx.rosterIndex?.get(id.replace(/^sleeper:/, '')) : null)
        if (!row) continue
        const dynasty = base.ctx.dynasty
        const prospectAdp = dynasty?.prospectAdp?.get(id.startsWith('fantrax:') ? id : 'fantrax:' + id)
        const nbaRank = dynasty?.nbaProspectRanks?.get(id)
        if (prospectAdp && platform === 'fantrax') marketRanks.set(id, { ...prospectAdp, source: 'Fantrax prospect ADP rank', asOf: null })
        if (nbaRank) marketRanks.set(id, { name: nbaRank.name, rank: nbaRank.rank, source: 'NBA prospect rank', asOf: nbaRank.publishedAt })
        const age = dynasty?.ages.get(row.id)
        const collegeYear = dynasty?.classYears?.get(row.id)
        if (dynasty && isEarlyCareerPlayer(sport, age, collegeYear)) young.add(id)
        const replacement = dynasty ? replacementForBoardPlayer(base.ctx, row) : null
        if (dynasty && replacement && meetsSampleBar(row) && (sport !== 'NCAAB' || collegeYear != null)) {
          const gamesRemaining = base.ctx.window.gamesRemaining
          const collegeSeasons = collegeYear != null ? Math.max(1, 5 - collegeYear) : undefined
          const now = Math.max(0, row.perGame - replacement.perGame) * Math.max(0, gamesRemaining)
          const total = playerDynastyValue({ sport, player: row, gamesRemaining, replacementPerGame: replacement.perGame,
            age: sport === 'NCAAB' ? undefined : age ?? missingAgeAssumption(sport, row.position), collegeSeasons })
          dynastyHorizons.set(id, { now, future: total - now })
        }
        const evidence = providerEligibility.get(id)
        catalog.set(id, { name: row.name, playerId: row.id, position: row.position,
          statsPerTeamGame: row.statsPerTeamGame, appearanceShare: row.appearanceShare,
          eligiblePositions: (evidence?.eligiblePositions ?? row.position.split(/[,/]/)).map(normalizeToken),
          ...(evidence?.eligibleSlots ? { eligibleSlots: evidence.eligibleSlots.map((slot) => normalizeImportedTradeSlot(sport, slot)) } : {}),
          projectedPoints: meetsSampleBar(row) ? row.perGame : null, categories: row.categoryContributions })
      }
      if (input.alternatives && base.ctx.rosterIndex) {
        const held = new Set(allIds)
        const heldProjectionIds = new Set([...catalog.values()].map((player) => player.playerId))
        const rows = [...base.ctx.rosterIndex.entries()].filter(([id, row]) =>
          !held.has(id) && !heldProjectionIds.has(row.id) && meetsSampleBar(row))
          .sort((a, b) => b[1].perGame - a[1].perGame)
        const picked = new Set<string>()
        for (const [id, row] of rows) {
          if (picked.has(row.id)) continue
          picked.add(row.id)
          const positions = row.position.split(/[,/]/).map(normalizeToken)
          waiverPlayers.push({ id, playerId: row.id, name: row.name, position: positions[0] ?? '', eligiblePositions: positions, projectedPoints: row.perGame })
          if (waiverPlayers.length === 80) break
        }
      }
      if (base.ctx.valueKind === 'categories') {
        unit = 'category index units per game'
        period = 'Standardized category contributions per game. This measures category direction and omits matchup win odds.'
      }
    } else lineupGap = base && !base.ok ? base.reason : 'Comparable projections under the league scoring are unavailable.'
  } else if (!lineupGap && sport === 'NCAAF') {
    const base = await loadNcaafRedraftBase(league).catch(() => null)
    if (base?.ok && base.base.window.season === league.season) {
      lineupProjectionSeason = base.base.window.season
      for (const row of base.base.rostered) {
        const line = base.base.perGameByRosterId.get(row.rosterPlayerId)
        catalog.set(row.rosterPlayerId, { playerId: row.rosterPlayerId, name: row.name,
          position: line?.position ?? row.position ?? '', projectedPoints: line?.perGame ?? null })
      }
    } else lineupGap = base && !base.ok ? base.reason : 'College football projections are unavailable.'
  }

  // Use the identity reader where a projection board has no names. The roster still owns the ID.
  const missingNames = allIds.filter((id) => !catalog.has(id))
  const names = missingNames.length
    ? await loadNativePlayerNames(missingNames.map((id) => ({ itemType: 'player', itemReference: id })), league.id).catch(() => null)
    : null
  for (const id of missingNames) {
    const identity = names?.identityFor?.(id)
    catalog.set(id, { playerId: id, name: names?.(id) ?? redraftNames.get(id) ?? null,
      position: normalizeToken(identity?.ok ? identity.position : redraftPositions.get(id)), projectedPoints: null })
  }
  if (!lineupGap && sport === 'NFL' && (format === 'head-to-head' || format === 'elimination')) {
    const basis = await leagueWeekBasis({ sport, scoringSettings: settings })
    if (isLeagueWeekRefusal(basis) || String(league.season) !== basis.week.season ||
      (leagueWeekFromSettings(settings) != null && leagueWeekFromSettings(settings) !== basis.week.week)) {
      lineupGap = isLeagueWeekRefusal(basis) ? basis.detail : 'The available NFL projection period differs from the league’s current period.'
    } else {
      lineupWeek = basis.week.week
      unit = 'fantasy points this week'
      period = `Week ${basis.week.week} league-scored projections`
      const sleeperById = new Map(allIds.flatMap((id) => {
        const sleeper = names?.sleeperIdFor?.(id) ?? (platform === 'sleeper' ? id.replace(/^sleeper:/, '') : null)
        return sleeper ? [[id, sleeper] as const] : []
      }))
      const positions = new Map([...sleeperById].map(([id, sleeper]) => [sleeper, catalog.get(id)?.position || null]))
      const priced = await priceLeagueWeek(basis, [...sleeperById.values()], positions)
      for (const [id, sleeper] of sleeperById) {
        const line = priced.get(sleeper)
        if (line) catalog.set(id, { ...line, position: normalizeToken(line.position), name: catalog.get(id)?.name ?? null })
      }
    }
  }

  const match = (asset: PlayerAsset, roster: Roster) => {
    const held = ownership.get(roster.id) ?? []
    if (asset.rosterPlayerId) {
      const key = platform === 'sleeper' ? asset.rosterPlayerId.replace(/^sleeper:/, '') : asset.rosterPlayerId
      const id = held.find((entry) => entry === asset.rosterPlayerId || (platform === 'sleeper' && entry.replace(/^sleeper:/, '') === key))
      if (!id) return null
      const known = catalog.get(id)?.name
      return !asset.name || !known || normalizeMatchName(known) === normalizeMatchName(asset.name) ? id : null
    }
    const key = normalizeMatchName(asset.name)
    if (!key) return null
    const hits = held.filter((id) => normalizeMatchName(catalog.get(id)?.name) === key)
    return hits.length === 1 ? hits[0]! : null
  }

  const outgoing = playerAssets(input.give)
  const incoming = playerAssets(input.get)
  const idsOut = outgoing.map((asset) => match(asset, mine))
  if (idsOut.some((id) => id == null) || new Set(idsOut).size !== idsOut.length) {
    reasons.push('One or more players on the giving side could not be verified on your roster. Check the sides and player names.')
  }
  if (faabOf(input.give) > 0 && (mine.faabRemaining == null || faabOf(input.give) > mine.faabRemaining)) {
    reasons.push('Your saved FAAB balance could not cover or verify the amount you would send.')
  }
  const candidates = rosters.filter((roster) => {
    if (roster.id === mine.id) return false
    if (input.redraftSides) return roster.redraftRosterId === input.redraftSides.get
    if (input.opponentRosterId) return roster.id === input.opponentRosterId
    if (input.opponentTeamExternalId) return teamForTradeRoster(roster, standings)?.externalId === input.opponentTeamExternalId
    return incoming.length > 0 && incoming.every((asset) => match(asset, roster))
  })
  const theirs = candidates.length === 1 ? candidates[0]! : null
  const idsIn = theirs ? incoming.map((asset) => match(asset, theirs)) : incoming.map(() => null)
  const myCuts = playerAssets(input.drops?.viewer ?? []).map((asset) => match(asset, mine))
  const theirCuts = playerAssets(input.drops?.partner ?? []).map((asset) => theirs ? match(asset, theirs) : null)
  if (myCuts.some((id) => id == null) || theirCuts.some((id) => id == null) ||
    new Set([...idsOut, ...myCuts]).size !== idsOut.length + myCuts.length ||
    new Set([...idsIn, ...theirCuts]).size !== idsIn.length + theirCuts.length) {
    reasons.push('A player listed as a conditional drop could not be verified on the releasing team.')
  }
  if (idsIn.some((id) => id == null) || new Set(idsIn).size !== idsIn.length) {
    reasons.push('The players you would receive could not be verified on a single opponent roster.')
  }
  if (faabOf(input.get) > 0 && (!theirs || theirs.faabRemaining == null || faabOf(input.get) > theirs.faabRemaining)) {
    reasons.push('The other team’s saved FAAB balance could not cover or verify the amount in the offer.')
  }

  const prepareCapFor = (opponent: Roster, includeMarketSalary = false) =>
    import('@/lib/trade-value-console/proposalCap').then(({ prepareProposalCap }) => prepareProposalCap({
      leagueId: league.id, userId: input.userId, viewerRosterId: mine.id, opponentRosterId: opponent.id,
      opponentTeamExternalId: teamForTradeRoster(opponent, standings)?.externalId, requiresCap: true, includeMarketSalary,
      ...(input.actingRosterId ? { rosterVerified: true } : {}),
    }))
  const capPromise = capApplies && theirs && !reasons.length
    ? prepareCapFor(theirs, true).then((evaluate) => evaluate(input.give, input.get)).catch(() => null) : null
  const [outlook, strategy, cap] = await Promise.all([outlookPromise, strategyPromise, capPromise])
  const capLegal = cap?.status === 'evaluated' ? cap.legal : input.capLegal
  if (capLegal === false) reasons.push('This offer fails the configured cap or salary floor.')
  else if (capApplies && capLegal !== true) reasons.push(cap?.status === 'unavailable' ? cap.reason : 'Cap affordability needs verification before you make this trade.')
  const collegeHoldings = new Set(isC2C || leagueType === 'devy' ? rosters.flatMap((row) => [...collegeIds(row.playerData)]) : [])
  let picksRead: Promise<TradablePick[]> | null = null
  /** Every team's picks for drafts still ahead, read at most once and only when something needs them. */
  const tradablePicks = () => (picksRead ??= loadTradablePicks({ league, rosters, teams: standings }).catch(() => []))
  /** The league's own rules on one deal: the offer as made, and again on every counter to it. */
  const offerRules = (deal: { give: TradeAssetInput[]; get: TradeAssetInput[]; sends: (string | null)[]; receives: (string | null)[];
    myDrops?: (string | null)[]; theirDrops?: (string | null)[] }) => tradeOfferRules({ league: savedLeague, leagueType, college: collegeHoldings, week: lineupWeek, tradablePicks,
    sides: [{ team: mine, gives: deal.give, sends: [...deal.sends, ...(deal.myDrops ?? [])], receives: deal.receives },
      ...(theirs ? [{ team: theirs, gives: deal.get, sends: [...deal.receives, ...(deal.theirDrops ?? [])], receives: deal.sends }] : [])]
      .map(({ team, gives, sends, receives }) => {
        const saved = teamForTradeRoster(team, standings)
        return { name: saved?.teamName ?? 'League team', id: team.id, playerData: team.playerData,
          aliases: [team.id, team.redraftRosterId, saved?.externalId].filter((id): id is string => Boolean(id)),
          gives, sends, receives }
      }),
  })
  const rules = await offerRules({ give: input.give, get: input.get, sends: idsOut, receives: idsIn, myDrops: myCuts, theirDrops: theirCuts })
    .catch(() => ({ blocked: [], missing: ['League trade rules could not be verified just now.'], notes: [], collegeHoldings: [] }))
  reasons.push(...rules.blocked)

  // What to change in the deal. Needs both sides verified on the saved rosters; a conditional drop is left to the manager.
  const knockout = Boolean(league.guillotineMode || weeklyFormat(league) === 'elimination')
  // Set by either search when the league has no saved contracts to check a suggestion against.
  let capUnchecked = false
  /** A check that ran must pass. With no contracts saved at all, the idea stays and says the cap was not checked. */
  const capAllows = (check: Awaited<ReturnType<Awaited<ReturnType<typeof prepareCapFor>>>>): boolean | 'unchecked' => {
    if (check.status === 'evaluated') return check.legal
    if (check.status !== 'unavailable' || !check.noContracts) return false
    capUnchecked = true
    return 'unchecked'
  }
  const planCounters = async () => {
    if (!theirs || input.stale || input.drops || league.lockAllMoves || (knockout && outlook.get(mine.id)?.eliminated) ||
      [...idsOut, ...idsIn].some((id) => id == null)) return null
    // A deal with nothing in it is only refused when no trade can be sent at all: a passed deadline, or trading switched off.
    if (await offerRules({ give: [], get: [], sends: [], receives: [] }).then((check) => check.blocked.length > 0)) return null
    const capacity = leagueRosterLimit(league, config.maxRosterSize)
    const limitKnown = league.rosterSize != null || config.source === 'commissioner'
    /** Players a team would have to drop. With no known limit, every player more than it has now counts as one. */
    const overflow = (team: Roster, sends: string[], receives: string[]) => {
      const uncounted = uncountedPlayerIds(team.playerData, capacity.counts)
      const before = countTowardRosterLimit(team.playerData, capacity.counts)
      const after = before - sends.filter((id) => !uncounted.has(id) && !collegeHoldings.has(id)).length +
        receives.filter((id) => !collegeHoldings.has(id)).length
      return Math.max(0, after - Math.max(before, limitKnown ? capacity.limit : 0))
    }
    const offered = { mine: overflow(mine, idsOut as string[], idsIn as string[]), theirs: overflow(theirs, idsIn as string[], idsOut as string[]) }
    const counterCap = capApplies ? prepareCapFor(theirs) : null
    const picks = await tradablePicks()
    const picksOf = (team: Roster) => picks.filter((pick) => pick.rosterId === team.id)
    const benchOf = (team: Roster) => new Set(getNormalizedLineupSections(team.playerData).bench.map((row) => String(row.id ?? '')))
    return import('./loadCounterPlan').then(({ loadCounterPlan }) => loadCounterPlan({
      league, userId: input.userId, partnerRosterId: theirs.id, partner: teamForTradeRoster(theirs, standings)?.teamName ?? 'League team',
      give: input.give, get: input.get, giveIds: idsOut as string[], getIds: idsIn as string[],
      theirPicks: picksOf(theirs),
      ...(() => {
        const movable = (team: Roster) => activeIds(team, ownership.get(team.id) ?? [])
          .filter((id) => !collegeHoldings.has(id) && !unavailable.has(id) && (!input.chimmy || benchOf(team).has(id)))
          .flatMap((id) => {
            const player = catalog.get(id)
            return player?.name ? [{ id, name: player.name, position: player.position || null, projectedPoints: player.projectedPoints }] : []
          })
        return { mine: movable(mine), theirs: movable(theirs) }
      })(),
      theirFaab: theirs.faabRemaining,
      ...(input.counters === 'build' ? { bothWays: { yourPicks: picksOf(mine), yourFaab: mine.faabRemaining } } : {}),
      // The user's own team is graded with the goal they saved. Any other team is graded on its roster and standing alone.
      ...(input.actingRosterId && (input.chimmy || !(viewer?.ok && viewer.roster.id === mine.id)) ? { asTeam: mine.id } : {}),
      ...(input.chimmy ? { margin: input.chimmy.margin } : {}),
      allowed: async ({ give, get, sends, receives, helped }) => {
        // Real rosters are full, so the team a change helps may have to drop one player to take one more. The other never is.
        const need = { mine: overflow(mine, sends, receives), theirs: overflow(theirs, receives, sends) }
        const [taker, giver] = helped === 'you' ? ['mine', 'theirs'] as const : ['theirs', 'mine'] as const
        const drops = need[taker]
        if (drops > (input.chimmy ? 0 : Math.max(limitKnown ? 1 : 0, offered[taker])) || need[giver] > offered[giver]) return false
        const check = await offerRules({ give, get, sends, receives })
        // A gap the offer already had is on screen beside it; a counter must not add one.
        if (check.blocked.length || check.missing.some((line) => !rules.missing.includes(line))) return false
        const fits = { drops: limitKnown ? drops : 0 }
        if (!counterCap) return fits
        return capAllows(await (await counterCap)(give, get)) ? fits : false
      },
    }))
  }
  const wantsCounters = input.counters ? input.counters !== 'none' : Boolean(input.alternatives)
  // Runs beside the forecasts and the search of the rest of the league: none of them needs another.
  const countering = wantsCounters ? planCounters().catch(() => null) : null
  const withCounters = <T extends object>(advice: T, plan: Awaited<typeof countering>) =>
    ({ ...advice, ...(plan ? { counterPlan: { ...plan, ...(capUnchecked ? { capUnchecked } : {}) } } : {}) })
  if (input.countersOnly) {
    return withCounters(tradeAdviceFor({ grade, you: null, partner: null, canBuild, blockers: reasons }), await countering)
  }

  const buildTeam = (team: Roster, sends: (string | null)[], receives: (string | null)[], give: TradeAssetInput[], get: TradeAssetInput[]): TradeAdviceTeam => {
    const held = ownership.get(team.id) ?? []
    const active = activeIds(team, held).filter((id) => !collegeHoldings.has(id))
    const withoutProjection = (id: string): AdvicePlayer => ({ playerId: id, name: providerEligibility.get(id)?.name ?? null,
      position: providerEligibility.get(id)?.position ?? '', projectedPoints: null })
    const includeMissing = imported && ['MLB', 'NHL', 'NBA'].includes(sport)
    const before = active.flatMap((id) => catalog.get(id) ?? (includeMissing ? withoutProjection(id) : []))
    const afterIds = [...active.filter((id) => !sends.includes(id)), ...receives.flatMap((id) => id == null || unavailable.has(id) || collegeHoldings.has(id) ? [] : [id])]
    const after = afterIds.flatMap((id) => catalog.get(id) ?? (includeMissing ? withoutProjection(id) : []))
    const bench = !imported && config.source === 'commissioner' ? config.benchSlots : explicitSlots.filter((slot) => ['BN', 'BE', 'BENCH'].includes(slot)).length
    const possibleCuts = (config.source === 'commissioner' || explicitStarters.length > 0) && after.length > slots.length + bench && after.length > before.length
    const rosterGap = possibleCuts ? 'This offer may require a roster cut. A lineup estimate needs the player you would drop.' : lineupGap
    const unresolvedAsset = [...sends, ...receives].some((id) => id == null ||
      (catalog.get(id)?.projectedPoints == null && (active.includes(id) || afterIds.includes(id))))
    const lineup = !rosterGap && !unresolvedAsset
      ? compareLegalTradeLineups({ before, after, slots, eligibility, unit, period }) : null
    if (lineup && !lineup.missingProjectionCount) teamLineups.set(team.id, { before, after })
    else if (lineup && includeMissing) projectedLineups.set(team.id, {
      before: before.filter(({ projectedPoints }) => projectedPoints != null && Number.isFinite(projectedPoints)),
      after: after.filter(({ projectedPoints }) => projectedPoints != null && Number.isFinite(projectedPoints)),
    })
    const unprojected = new Set([...before, ...after].filter((player) => player.projectedPoints == null).map((player) => player.playerId)).size
    return {
      name: teamForTradeRoster(team, standings)?.teamName ?? 'League team',
      lineup,
      season: outlook.get(team.id) ?? null,
      futureAssets: get.filter((asset) => asset.kind === 'pick').length - give.filter((asset) => asset.kind === 'pick').length,
      earlyCareerPlayers: receives.filter((id) => id != null && (young.has(id) || (leagueType === 'devy' && collegeHoldings.has(id)))).length -
        sends.filter((id) => id != null && (young.has(id) || (leagueType === 'devy' && collegeHoldings.has(id)))).length,
      faabChange: faabOf(get) - faabOf(give),
      rosterGap: rosterGap ?? (lineup ? null : unprojected > 0
        ? `League-scored projections are missing for ${unprojected} rostered ${unprojected === 1 ? 'player' : 'players'}.` :
          'There is insufficient projection or position data to compare both eligible lineups.'),
    }
  }
  const you = buildTeam(mine, [...idsOut, ...myCuts], idsIn, input.give, input.get)
  if (you.season?.eliminated && (league.guillotineMode || weeklyFormat(league) === 'elimination')) {
    reasons.push('Your team is eliminated under the league rules.')
  }
  const partner = theirs ? buildTeam(theirs, [...idsIn, ...theirCuts], idsOut, input.get, input.give) : null
  const lockLineupForWindow = readLineupLockSettings(settings, sport).mode !== 'daily'
  const projectPeriod = async (week: number, teams: Roster[]) => {
    if (lineupProjectionSeason !== league.season) return null
    const groups = teams.map((team) => teamLineups.get(team.id))
    if (groups.some((group) => !group) || you.lineup?.categories || partner?.lineup?.categories) return null
    const sides = groups.filter((group) => group != null)
    if (sport === 'NCAAF') {
      const { loadCollegeFootballTradeWeek } = await import('./collegeTradeWeek')
      return loadCollegeFootballTradeWeek({ league, week, groups: sides, slots, eligibility })
    }
    const window = resolveDailySportWeekWindow(sport, league.season, week)
    if (!window) return null
    const { readDailyTradeProjections, tradeEasternDay } = await import('./dailyTradeSchedule')
    if (window.end.toISOString().slice(0, 10) <= tradeEasternDay(new Date())) return null
    const result = await readDailyTradeProjections({ league, sides, categories: false, slots, eligibility, window,
      requireUnstarted: true, lockLineupForWindow })
    return result?.scored.every(({ before, after }) => before && after)
      ? result.scored.map(({ before, after }) => ({ before: before!.points, after: after!.points })) : null
  }
  const fullPeriodSupported = nativeWeeklyLeague(league) && !readGamesLimits(settings, sport)
  if (!reasons.length && theirs && partner && (!isC2C || separateC2C) && leagueType !== 'zombie' && !league.guillotineMode &&
    nativeWeeklyLeague(league) && (format === 'head-to-head' || format === 'categories') && mine.redraftRosterId && theirs.redraftRosterId) {
    const pair = [[mine, you], [theirs, partner]] as const
    const outcome = await import('./nativeTradeSeason').then(({ loadNativeTradeForecast }) => loadNativeTradeForecast({
      league, categoryMode: format === 'categories',
      project: async (week, scoring) => {
        if (!fullPeriodSupported) return null
        const shifts = (values: SeasonSample[]) => new Map(pair.map(([team], index) => [team.redraftRosterId!, values[index]!]))
        if (sport === 'NFL') {
          if (week !== lineupWeek || pair.some(([, team]) => !team.lineup || team.lineup.missingProjectionCount)) return null
          const { readWeekGames } = await import('@/lib/redraft/weekGames')
          const fixtures = await readWeekGames(prisma, { sport, season: league.season, week, seasonType: 'regular' })
          if (!fixtures.length || fixtures.some((game) => !game.startTime || game.startTime.getTime() <= Date.now())) return null
          return shifts(pair.map(([, team]) => team.lineup!.delta))
        }
        if (!scoring) {
          const scores = await projectPeriod(week, [mine, theirs])
          return scores ? shifts(scores.map(({ before, after }) => after - before)) : null
        }
        const window = resolveDailySportWeekWindow(sport, league.season, week)
        const groups = pair.map(([team]) => teamLineups.get(team.id)).filter((row) => row != null)
        if (!window || groups.length !== pair.length || lineupProjectionSeason !== league.season) return null
        const { readDailyTradeProjections } = await import('./dailyTradeSchedule')
        const projection = await readDailyTradeProjections({ league, sides: groups, slots, eligibility, window,
          categories: true, requireUnstarted: true, lockLineupForWindow })
        if (!projection || projection.scored.some(({ before, after }) => !before || !after)) return null
        return shifts(projection.scored.map(({ before, after }) => {
          const keys = new Set([...Object.keys(before!.totals), ...Object.keys(after!.totals)])
          return Object.fromEntries([...keys].map((key) => [key, (after!.totals[key] ?? 0) - (before!.totals[key] ?? 0)]))
        }))
      },
    })).catch(() => null)
    if (outcome) for (const [roster, team] of pair) {
      const modeled = outcome.odds.get(roster.redraftRosterId!)
      if (modeled) team.season = { label: 'Playoff outlook', detail: 'Based on this league’s regular season and championship bracket.',
        eliminated: false, ...team.season, ...modeled, forecastBasis: outcome.basis }
    }
  }
  const importedTeams = imported ? rosters.flatMap((roster) => teamForTradeRoster(roster, standings) ?? []) : []
  if (imported && (format === 'head-to-head' || format === 'categories' || format === 'elimination')) {
    if (isC2C) forecastGaps = [`Separate Campus and Canton odds need both divisions’ schedules, scores and rules from ${provider}.`]
    else if (leagueType === 'zombie' || league.guillotineMode || format === 'elimination') {
      forecastGaps = [`This forecast needs ${provider}’s elimination or specialty rules and settled results.`]
    } else if (rosters.length !== league.leagueSize || importedTeams.length !== rosters.length ||
      new Set(importedTeams.map((team) => team.externalId)).size !== rosters.length) {
      forecastGaps = [`The full set of saved ${provider} rosters and standings could not be matched.`]
    } else {
      const myTeam = teamForTradeRoster(mine, standings)
      const otherTeam = theirs ? teamForTradeRoster(theirs, standings) : null
      const outcome = await import('./importedTradeSeason').then(({ loadImportedTradeForecast }) => loadImportedTradeForecast({
        league, userId: input.userId, teams: importedTeams,
        project: async (week, scoring) => {
          if (input.stale) return { gap: 'Refresh the league rosters to model the offer’s impact.' }
          if (reasons.length || !partner || !myTeam || !otherTeam) return { gap: 'Both sides of the offer must be verified before its playoff impact can be modeled.' }
          if (!explicitStarters.length) return { gap: `The ${provider} starting slots are missing.` }
          if (!scoring && sport === 'NFL' && !hasScoringRules(extractScoringSettings(settings))) {
            return { gap: `The ${provider} scoring weights are missing or unsupported for projections.` }
          }
          if (scoring || ['MLB', 'NHL', 'NBA'].includes(sport)) {
            const full = [teamLineups.get(mine.id), theirs && teamLineups.get(theirs.id)]
            const groups = sport === 'NHL' && theirs && (!full[0] || !full[1])
              ? [full[0] ?? projectedLineups.get(mine.id), full[1] ?? projectedLineups.get(theirs.id)] : full
            if (lineupProjectionSeason !== league.season || !groups[0] || !groups[1]) {
              return { gap: `Trade-adjusted odds need complete player projections and eligible ${provider} lineups for both teams.` }
            }
            const sides = [{ ...groups[0], redraftRosterId: myTeam.externalId }, { ...groups[1], redraftRosterId: otherTeam.externalId }]
            const { projectImportedCategoryPeriod, projectImportedPointsPeriod } = await import('./importedCategoryProjection')
            const project = scoring ? projectImportedCategoryPeriod : projectImportedPointsPeriod
            const projected = await project({ league, sides, slots, eligibility }, week)
            return 'deltas' in projected && groups !== full ? { ...projected, coverageLimited: true } : projected
          }
          if (sport !== 'NFL' || !importedTradeProjectionPeriod(league, week)) {
            return { gap: `A supported ${provider} scoring period and lineup rules are needed to align the offer with upcoming games.` }
          }
          if (lineupWeek !== week || [you, partner].some((team) => !team.lineup || team.lineup.missingProjectionCount)) {
            return { gap: `Complete projections under the ${provider} scoring and eligible starting slots are needed for both teams.` }
          }
          const { readWeekGames } = await import('@/lib/redraft/weekGames')
          const fixtures = await readWeekGames(prisma, { sport, season: league.season, week, seasonType: 'regular' })
          if (!fixtures.length || fixtures.some((game) => !game.startTime || game.startTime.getTime() <= Date.now())) {
            return { gap: 'The offer needs a verified scoring period with no games underway.' }
          }
          return { deltas: new Map([[myTeam.externalId, you.lineup!.delta], [otherTeam.externalId, partner.lineup!.delta]]) }
        },
      })).catch(() => ({ odds: null, gaps: [`The saved ${provider} playoff inputs could not be read.`] }))
      forecastGaps = outcome.gaps
      if (outcome.odds && 'basis' in outcome) {
        const pair = [[myTeam, you], [otherTeam, partner]] as const
        for (const [entry, team] of pair) {
          const modeled = entry && outcome.odds.get(entry.externalId)
          if (modeled && team) team.season = { ...team.season, label: 'Playoff outlook',
            detail: `Uses your saved ${provider} league settings.`, eliminated: team.season?.eliminated ?? false,
            ...modeled, forecastBasis: outcome.basis }
        }
      }
    }
  }
  if (league.guillotineMode && leagueType === 'guillotine' && fullPeriodSupported && !reasons.length &&
    theirs && you.season && partner?.season && outlook.size === rosters.length) {
    const alive = rosters.filter((row) => outlook.get(row.id)?.eliminated === false)
    const lineups = alive.map((row) => row.id === mine.id ? you.lineup : row.id === theirs.id ? partner.lineup : buildTeam(row, [], [], [], []).lineup)
    const scenarios = await import('./tradeChopScenario').then(({ loadTradeChopScenario }) => loadTradeChopScenario({
      league, activeIds: alive.map((row) => row.id), project: async (weeks) => {
        if (lineups.some((lineup) => !lineup || lineup.missingProjectionCount || lineup.categories)) return null
        const periods = await Promise.all(weeks.map((week) => sport === 'NFL'
          ? week === lineupWeek ? lineups : null
          : projectPeriod(week, alive)))
        if (!periods.length || periods.some((scores) => scores == null || scores.length !== alive.length)) return null
        return new Map(alive.map((row, index) => [row.id, {
          before: periods.reduce((sum, scores) => sum + scores![index]!.before, 0),
          after: periods.reduce((sum, scores) => sum + scores![index]!.after, 0),
        }]))
      },
    })).catch(() => null)
    you.season.chopMargin = scenarios?.get(mine.id)
    partner.season.chopMargin = scenarios?.get(theirs.id)
  }
  if (!reasons.length && lineupProjectionSeason === league.season && ['NHL', 'MLB', 'NBA', 'SOCCER', 'NCAAB'].includes(sport) && theirs && partner?.lineup && you.lineup) {
    const mineLineup = teamLineups.get(mine.id) ?? projectedLineups.get(mine.id)
    const partnerLineup = teamLineups.get(theirs.id) ?? projectedLineups.get(theirs.id)
    if (mineLineup && partnerLineup) {
      const sides = [{ ...mineLineup, redraftRosterId: mine.redraftRosterId }, { ...partnerLineup, redraftRosterId: theirs.redraftRosterId }]
      const categories = Boolean(you.lineup.categories)
      const scheduleArgs = imported && ['MLB', 'NHL', 'NBA'].includes(sport)
        ? await import('./importedCategoryProjection').then(({ importedTradeScheduleArgs }) =>
          importedTradeScheduleArgs(league, slots, format === 'roto' ? 'roto' : categories ? 'categories' : 'points')) : null
      if (scheduleArgs?.gap) forecastGaps.push(scheduleArgs.gap)
      else {
        const [mineSchedule, partnerSchedule] = await import('./dailyTradeSchedule').then(({ loadDailyTradeSchedule }) =>
          loadDailyTradeSchedule({ league, sides, slots, eligibility, categories, ...scheduleArgs })).catch(() => [])
        for (const [lineup, schedule] of [[you.lineup, mineSchedule], [partner.lineup, partnerSchedule]] as const) {
          if (!schedule) continue
          const missing = lineup.missingProjectionCount ?? 0
          lineup.schedule = missing ? { ...schedule, basis: `${schedule.basis} This estimate uses the players with projections. Coverage is missing for ${missing} rostered ${missing === 1 ? 'player' : 'players'}.` } : schedule
        }
        if (imported && (!mineSchedule || !partnerSchedule)) {
          forecastGaps.push(`Scoring-period lineup impact needs a complete unplayed schedule and eligible player projections for both ${provider} teams.`)
        }
      }
    }
  }
  if (format === 'roto') {
    const mineLineup = teamLineups.get(mine.id)
    const partnerLineup = theirs && teamLineups.get(theirs.id)
    if (imported) {
      const { readImportedCategoryRules } = await import('./importedCategoryRules')
      const category = readImportedCategoryRules(league)
      const own = teamForTradeRoster(mine, standings)?.externalId
      const other = theirs && teamForTradeRoster(theirs, standings)?.externalId
      if (['complete', 'completed'].includes(league.status ?? '')) {
        rotoGap = `${provider} reports that this roto season is complete. A trade needs an active season and current raw totals for every team to project changes in the standings.`
      } else if (!category.value) rotoGap = `Roto trade value needs ${provider}’s scoring categories (${category.missing.join(', ')}) and season totals for every team.`
      else if (!partner || !mineLineup || !partnerLineup || !own || !other || !explicitStarters.length || reasons.length || lineupProjectionSeason !== league.season) {
        rotoGap = `Roto trade value needs verified rosters, starting slots and current player projections for both ${provider} teams.`
      } else {
        const sides = rosters.map((row) => {
          const group = row.id === mine.id ? mineLineup : row.id === theirs?.id ? partnerLineup : null
          const players = group?.before ?? activeIds(row, ownership.get(row.id) ?? []).flatMap((id) => catalog.get(id) ?? [])
          return { before: players, after: group?.after ?? players, redraftRosterId: teamForTradeRoster(row, standings)?.externalId }
        })
        const result = await import('./importedCategoryProjection').then(({ loadImportedRotoTradeValue }) =>
          loadImportedRotoTradeValue({ league, sides, slots, eligibility })).catch(() => null)
        rotoGap = result?.gap ?? (result ? undefined : `The saved ${provider} rotisserie inputs could not be read.`)
        if (result?.impact && 'throughWeek' in result) {
          const ownImpact = result.impact.get(own)
          const otherImpact = result.impact.get(other)
          const window = { throughWeek: result.throughWeek, tradeWeek: result.tradeWeek, basis: result.basis }
          if (ownImpact) you.roto = { ...ownImpact, ...window }
          if (otherImpact) partner.roto = { ...otherImpact, ...window }
        }
      }
    } else if (reasons.length || !theirs || !partner || !mineLineup || !partnerLineup || !mine.redraftRosterId || !theirs.redraftRosterId ||
      lineupProjectionSeason !== league.season) {
      rotoGap = 'Verified assets and eligible player projections for both sides are needed to calculate roto standings impact.'
    } else {
      const sides = rosters.map((row) => {
        const group = row.id === mine.id ? mineLineup : row.id === theirs.id ? partnerLineup : null
        const active = group?.before ?? activeIds(row, ownership.get(row.id) ?? []).flatMap((id) => catalog.get(id) ?? [])
        return { before: active, after: group?.after ?? active, redraftRosterId: row.redraftRosterId }
      })
      const result = await import('./loadRotoTradeValue').then(({ loadRotoTradeValue }) =>
        loadRotoTradeValue({ league, sides, slots, eligibility, lockLineupForWindow })).catch(() => null)
      rotoGap = result?.gap ?? (result ? undefined : 'The league’s saved rotisserie season could not be read.')
      if (result?.impact && 'throughWeek' in result) {
        const ownImpact = result.impact.get(mine.redraftRosterId)
        const otherImpact = result.impact.get(theirs.redraftRosterId)
        if (ownImpact) you.roto = { ...ownImpact, throughWeek: result.throughWeek, tradeWeek: result.tradeWeek }
        if (otherImpact) partner.roto = { ...otherImpact, throughWeek: result.throughWeek, tradeWeek: result.tradeWeek }
      }
    }
  }
  const hasCollegeSeason = isC2C || isScoringDevyLeague(league)
  const campusTrade = hasCollegeSeason && [...idsOut, ...idsIn].some((id) => id != null && collegeHoldings.has(id))
  if (hasCollegeSeason && nativeWeeklyLeague(league) && !reasons.length && theirs && partner && mine.redraftRosterId && theirs.redraftRosterId) {
    const give = idsOut.filter((id): id is string => id != null)
    const get = idsIn.filter((id): id is string => id != null)
    const projections = await import('./loadC2CTradeSeason').then(({ loadC2CTradeSeason }) => loadC2CTradeSeason({
      league,
      trade: [
        { redraftRosterId: mine.redraftRosterId!, playerData: mine.playerData, give, get },
        { redraftRosterId: theirs.redraftRosterId!, playerData: theirs.playerData, give: get, get: give },
      ],
      projectCanton: async (week) => {
        if (sport === 'NFL') return week === lineupWeek && you.lineup && partner.lineup &&
          !you.lineup.missingProjectionCount && !partner.lineup.missingProjectionCount
          ? [you.lineup.delta, partner.lineup.delta] : null
        const totals = await projectPeriod(week, [mine, theirs])
        return totals?.map(({ before, after }) => after - before) ?? null
      },
    })).catch(() => null)
    you.divisionForecasts = projections?.get(mine.redraftRosterId)
    partner.divisionForecasts = projections?.get(theirs.redraftRosterId)
  }
  if (campusTrade && nativeWeeklyLeague(league) && (you.divisionForecasts?.filter((row) => row.afterPoints != null).length ?? 0) < 2) {
    forecastGaps.push('A complete college-and-pro outlook needs the saved division scoring rules, settled scores, upcoming schedules, and eligible lineups for both sides.')
  }
  const contracts = cap?.status === 'evaluated' ? {
    legal: cap.legal,
    players: cap.contracts.map((line) => ({ ...line,
      annualBidGap: line.marketSalary == null ? null : round(line.marketSalary - line.salary),
    })),
    years: (cap.impact.years ?? []).map((row) => {
      const delta = cap.contracts.filter((line) => line.expires >= row.capYear)
        .reduce((sum, line) => sum + (line.side === 'get' ? line.salary : -line.salary), 0)
      return { year: row.capYear, yourBefore: row.fromCapHit - delta, yourAfter: row.fromCapHit, yourLimit: row.fromCap, yourLegal: row.fromLegal,
        theirBefore: row.toCapHit + delta, theirAfter: row.toCapHit, theirLimit: row.toCap, theirLegal: row.toLegal }
    }),
  } : undefined
  const savedGoal = strategy && (strategy.rosterId == null || strategy.rosterId === mine.id) ? strategy.active : undefined
  const contractPlayersOnly = input.give.length > 0 && input.give.length === input.get.length &&
    [...input.give, ...input.get].every((asset) => asset.kind === 'player')
  const advice = tradeAdviceFor({ grade, canBuild, you, partner, blockers: reasons, contracts, contractPlayersOnly, campusTrade,
    strategy: input.alternatives?.goal ?? savedGoal, rotisserie: format === 'roto',
    rotoPlayersOnly: outgoing.length > 0 && incoming.length > 0 && outgoing.length === input.give.length && incoming.length === input.get.length })
  const ruleNotes = [...rules.blocked, ...rules.missing, ...rules.notes]
  for (const [team, cuts] of [[you, myCuts], [partner, theirCuts]] as const) {
    const named = cuts.flatMap((id) => id && catalog.get(id)?.name ? [catalog.get(id)!.name] : [])
    if (team && named.length) ruleNotes.push(`${team.name} releases ${named.join(', ')} as part of the offer. The lineup review includes those releases.`)
  }
  const rosterCuts = [you, partner].flatMap((team) => team?.rosterGap?.includes('require a roster cut') ? [team] : [])
  for (const team of rosterCuts) ruleNotes.push(`${team.name} may need a roster cut before the offer can execute.`)
  if (ruleNotes.length) advice.eligibility = { status: rules.blocked.length || capLegal === false ? 'blocked'
    : rules.missing.length || rosterCuts.length ? 'partial' : 'checked', notes: ruleNotes }
  if (rules.collegeHoldings.length) advice.collegeHoldings = rules.collegeHoldings
  if (advice.action === 'accept' && (rules.missing.length || rosterCuts.length)) {
    advice.action = 'review'
    advice.headline = 'Verify the offer before accepting'
  }
  if (forecastGaps.length) advice.forecastGaps = forecastGaps
  if (rotoGap) advice.rotoGap = rotoGap
  const movedPlayerIds = [...idsOut, ...idsIn]
  const rankEvidence = movedPlayerIds.flatMap((id) => id ? marketRanks.get(id) ?? [] : [])
  if (!reasons.length && movedPlayerIds.some(Boolean)) {
    const { loadFantasyProsRankings, matchFantasyProsRank } = await import('./fantasyProsMarket')
    const external = await loadFantasyProsRankings(sport, league.season)
    advice.fantasyProsStatus = external.status
    if (external.status === 'available') {
      for (const id of new Set(movedPlayerIds)) {
        const player = id ? catalog.get(id) : null
        if (!player?.name) continue
        const row = matchFantasyProsRank(external.rows, { name: player.name, position: player.position })
        if (row?.adp != null) rankEvidence.push({ name: row.name, rank: row.adp, source: 'FantasyPros ADP', asOf: null })
        if (row?.consensus != null) rankEvidence.push({ name: row.name, rank: row.consensus, source: 'FantasyPros consensus rank', asOf: null })
      }
    }
  }
  if (rankEvidence.length) advice.rankEvidence = rankEvidence
  if (!reasons.length && movedPlayerIds.length && movedPlayerIds.every((id) => id != null && dynastyHorizons.has(id))) {
    const sum = (ids: (string | null)[], term: 'now' | 'future') => round(ids.reduce((total, id) => total + dynastyHorizons.get(id!)![term], 0))
    advice.horizon = { giveNow: sum(idsOut, 'now'), getNow: sum(idsIn, 'now'),
      giveFuture: sum(idsOut, 'future'), getFuture: sum(idsIn, 'future'),
      unit: you.lineup?.categories ? 'Category value above replacement' : 'Projected fantasy points above replacement' }
  }
  const search = input.alternatives
  if (!search) return advice
  if (!rules.blocked.length && [...input.give, ...input.get].some((asset) => asset.kind === 'pick')) {
    const scenarios = await import('./tradePickScenarios').then(({ reviewPickScenarios }) => reviewPickScenarios(input)).catch(() => null)
    if (scenarios) advice.pickScenarios = scenarios
  }

  const goal = search.goal ?? savedGoal ?? (canBuild && you.season?.eliminated ? 'rebuild' : 'balanced')
  const optionPlayer = (id: string) => {
    const entry = catalog.get(id)
    return entry?.name ? { ...entry, id, name: entry.name, position: entry.eligiblePositions?.[0] ?? normalizeToken(entry.position), young: young.has(id) } : null
  }
  const asTeam = (roster: Roster) => {
    const team = teamForTradeRoster(roster, standings)
    return { id: roster.id, name: team?.teamName ?? (roster.id === mine.id ? 'Your team' : 'League team'),
      rebuilding: canBuild && outlook.get(roster.id)?.eliminated === true,
      players: activeIds(roster, ownership.get(roster.id) ?? []).filter((id) => !collegeHoldings.has(id))
        .flatMap((id) => optionPlayer(id) ?? []) }
  }
  const cutoff = tradeDeadlineWeek(settings)
  const currentWeek = leagueWeekFromSettings(settings) ?? lineupWeek
  // Survivor: another tribe is not somebody you can trade with. Unreadable groups suggest nobody rather than the wrong team.
  const survivor = await import('@/lib/trade-intel/leagueFormatRules').then(({ readFormatRules }) => readFormatRules({ leagueType: league.leagueType,
    leagueVariant: league.leagueVariant, isDynasty: Boolean(league.isDynasty), settings }).concept === 'survivor').catch(() => false)
  const tribes = survivor ? await import('./tradeAgent').then(({ readSurvivorTradeGroups }) => readSurvivorTradeGroups(league.id)).catch(() => new Map<string, string>()) : null
  const tribeOf = (row: Roster) => {
    const owner = teamForTradeRoster(row, standings)?.claimedByUserId
    return owner ? tribes?.get(owner) ?? null : null
  }
  const canTradeWith = (row: Roster) => !tribes || (tribeOf(mine) != null && tribeOf(row) === tribeOf(mine))
  const allMyPlayers = (ownership.get(mine.id) ?? []).flatMap((id) => optionPlayer(id) ?? [])
  const unavailableReason = input.stale ? 'Refresh the saved rosters to compare trade partners.'
    : league.lockAllMoves ? 'League roster moves are locked.'
    : cutoff != null && currentWeek != null && currentWeek > cutoff ? 'The configured trade deadline has passed.'
    : goal === 'rebuild' && !canBuild ? 'This league does not carry rosters into a future season.'
    : you.season?.eliminated && goal !== 'rebuild' ? 'This team is out of contention. Use the rebuild goal in formats with future assets.'
    : format === 'roto' && !you.roto ? (rotoGap ?? 'Roto trade alternatives need verified standings and projections for every team.')
    : lineupGap
  const compareRoto = format === 'roto' && you.roto ? async (teamId: string, giveId: string, getId: string) => {
    const opponent = rosters.find(({ id }) => id === teamId)
    const give = catalog.get(giveId)
    const get = catalog.get(getId)
    if (!opponent || !give || !get) return null
    const keyOf = (row: Roster) => imported ? teamForTradeRoster(row, standings)?.externalId : row.redraftRosterId
    const complete = rosters.every((row) => activeIds(row, ownership.get(row.id) ?? []).every((id) => catalog.get(id)?.projectedPoints != null))
    if (!complete) return null
    const teams = rosters.map((row) => {
      const before = activeIds(row, ownership.get(row.id) ?? []).flatMap((id) => catalog.get(id) ?? [])
      const after = row.id === mine.id ? [...before.filter((p) => p.playerId !== give.playerId), get]
        : row.id === teamId ? [...before.filter((p) => p.playerId !== get.playerId), give] : before
      return { before, after, redraftRosterId: keyOf(row) }
    })
    const yourKey = keyOf(mine), theirKey = keyOf(opponent)
    if (!yourKey || !theirKey) return null
    const result = imported ? await import('./importedCategoryProjection').then(({ loadImportedRotoTradeValue }) =>
      loadImportedRotoTradeValue({ league, sides: teams, slots, eligibility }))
      : await import('./loadRotoTradeValue').then(({ loadRotoTradeValue }) =>
        loadRotoTradeValue({ league, sides: teams, slots, eligibility, lockLineupForWindow }))
    const own = result.impact?.get(yourKey), other = result.impact?.get(theirKey)
    return own && other ? { yours: own.delta, theirs: other.delta } : null
  } : undefined
  const capByTeam = new Map<string, ReturnType<typeof prepareCapFor>>()
  const picks = goal === 'rebuild' ? await tradablePicks() : []
  const [counterPlan, found] = await Promise.all([countering,
    import('./loadTradeOptions').then(({ loadTradeOptions }) => loadTradeOptions({
      leagueId: league.id, platform, sport, picks, userId: input.userId, goal, unit, period, slots, eligibility, mine: asTeam(mine),
      teams: rosters.filter((row) => row.id !== mine.id && teamForTradeRoster(row, standings) && canTradeWith(row) &&
        (!(league.guillotineMode || weeklyFormat(league) === 'elimination') || !outlook.get(row.id)?.eliminated)).map(asTeam),
      allMyPlayers, nativeInjuries, injuryOnly: Boolean(search.injuryOnly), opponentId: theirs?.id,
      injuredPlayerName: search.injuredPlayerName,
      offeredGiveIds: new Set(idsOut.filter((id): id is string => id != null)),
      focusPositions: idsIn.flatMap((id) => id == null ? [] : catalog.get(id)?.eligiblePositions ?? [normalizeToken(catalog.get(id)?.position)]).filter(Boolean),
      offerLineup: reasons.length || input.give.length !== 1 || input.get.length !== 1 ? null : you.lineup,
      offerGrade: grade, unavailableReason, compareRoto, offerRotoDelta: you.roto?.delta,
      checkCap: capApplies ? async (teamId, give, get) => {
        const team = rosters.find((roster) => roster.id === teamId)
        if (!team) return false
        const pending = capByTeam.get(teamId) ?? prepareCapFor(team)
        capByTeam.set(teamId, pending)
        return capAllows(await (await pending)(give, get))
      } : undefined,
      waiverPlayers, rosterSpace: league.rosterSize != null && (ownership.get(mine.id)?.length ?? 0) < league.rosterSize,
    })).catch(() => ({ goal, unit, period, injuries: [], alternatives: [], waiver: null,
      note: 'The rest of the league could not be evaluated just now.' })),
  ])
  return { ...withCounters(advice, counterPlan), options: found }
}

/** Only the changes worth making to a deal, for a caller that shows or sends nothing else. Null when they could not be planned. */
export async function loadTradeChanges(input: Omit<Parameters<typeof loadTradeAdvice>[0], 'grade' | 'countersOnly' | 'alternatives'>): Promise<TradeCounterPlan | null> {
  const advice = await loadTradeAdvice({ ...input, countersOnly: true, grade: { graded: false, reason: 'Not asked for.', basis: null } })
  return advice.counterPlan ?? null
}
