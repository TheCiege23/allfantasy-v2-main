import 'server-only'

import { randomInt } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'
import { buildRosterIdResolver } from '@/lib/league/league-settings-draft-sync'
import { contractedRosterIds } from '@/lib/redraft/offseason/dynastyContractionRecord'
import { readDynastyExpansion } from '@/lib/redraft/offseason/dynastyExpansionRecord'
import { loadRookieOrderInput } from './loadRookieOrderInput'
import { computeRookieOrder } from './rookieOrderEngine'
import { drawRookieBalls, rookieBallOdds, rookieLotteryBallCount } from './rookieBallLottery'
import { activeSpecialRookieOrder, consolationFinishOrder, rotateDraftWheel, type DraftWheel, type SpecialRookieOrderMode } from './specialRookieOrder'

type StoredOrder = {
  wheel?: DraftWheel
  ballLotteries?: Record<string, WeightedLotteryResult>
  ballLotterySchedules?: Record<string, string>
}
type Team = { rosterId: string; displayName: string; ownerName: string; avatarUrl: string | null; playoffFinish: string | null; isPlayoffTeam: boolean }
type Preview = {
  season: number
  slots: (Team & { slot: number; orderLabel: string })[]
  warning: string | null
  lottery: WeightedLotteryResult | null
  scheduledAt: string | null
  ballCount: number
  seasonComplete: boolean
  odds: { rosterId: string; displayName: string; oddsPercent: number; weight: number }[]
  ready: boolean
}

export function storedSpecialRookieOrder(settings: unknown): StoredOrder {
  return (settings as { rookie_draft_order?: StoredOrder } | null)?.rookie_draft_order ?? {}
}

async function readDraftField(leagueId: string) {
  return prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      season: true, settings: true,
      rosters: { select: { id: true, platformUserId: true } },
      teams: { select: { id: true, externalId: true, claimedByUserId: true, platformUserId: true, teamName: true, ownerName: true, avatarUrl: true } },
    },
  })
}

async function nextRookieSeason(leagueId: string, leagueSeason: number) {
  const played = await prisma.redraftSeason.findFirst({
    where: { leagueId, status: { not: 'setup' } },
    orderBy: { season: 'desc' },
    select: { season: true, status: true },
  })
  const baseSeason = played?.season ?? leagueSeason
  return { season: baseSeason + 1, complete: played?.status === 'complete' }
}

export async function initialDraftWheel(leagueId: string): Promise<DraftWheel | null> {
  const field = await readDraftField(leagueId)
  if (!field) return null
  const saved = storedSpecialRookieOrder(field.settings).wheel
  if (saved) return saved
  const { season } = await nextRookieSeason(leagueId, field.season)
  const removed = contractedRosterIds(field.settings)
  return { firstSeason: season, franchises: field.rosters.map((r) => r.id).filter((id) => !removed.has(id)).sort() }
}

export function previewSpecialRookieOrder(leagueId: string, mode: SpecialRookieOrderMode, targetSeason?: number): Promise<Preview> {
  return buildSpecialRookieOrder(leagueId, mode, targetSeason)
}

/** Called only by the commissioner's explicit Draw action. */
export function drawSpecialRookieLottery(leagueId: string): Promise<Preview> {
  return buildSpecialRookieOrder(leagueId, 'nba_lottery', undefined, true)
}

async function buildSpecialRookieOrder(
  leagueId: string, mode: SpecialRookieOrderMode, targetSeason?: number, drawLottery = false,
): Promise<Preview> {
  const field = await readDraftField(leagueId)
  const timing = field ? await nextRookieSeason(leagueId, field.season) : { season: 0, complete: false }
  const season = targetSeason ?? timing.season
  const result: Preview = { season, slots: [], warning: null, lottery: null, scheduledAt: null, ballCount: 14, seasonComplete: timing.complete, odds: [], ready: false }
  const pending = (warning: string): Preview => ({ ...result, warning })
  if (!field) return pending('League could not be found.')

  const removed = contractedRosterIds(field.settings)
  const rosters = field.rosters.filter((r) => !removed.has(r.id))
  const rosterIds = new Set(rosters.map((r) => r.id))
  const expansion = readDynastyExpansion(field.settings, season).filter((id) => rosterIds.has(id))
  const expansionIds = new Set(expansion)
  const incumbent = rosters.filter((r) => !expansionIds.has(r.id))
  const resolveRosterId = buildRosterIdResolver(rosters, field.teams)
  const teams = new Map<string, Team>()
  for (const roster of rosters) {
    teams.set(roster.id, { rosterId: roster.id, displayName: 'Open team', ownerName: '', avatarUrl: null, playoffFinish: null, isPlayoffTeam: false })
  }
  for (const team of field.teams) {
    const rosterId = resolveRosterId(team.id)
    if (!rosterId || !teams.has(rosterId)) continue
    teams.set(rosterId, {
      rosterId, displayName: team.teamName || team.ownerName || 'Open team', ownerName: team.ownerName,
      avatarUrl: team.avatarUrl, playoffFinish: null, isPlayoffTeam: false,
    })
  }

  const stored = storedSpecialRookieOrder(field.settings)
  result.scheduledAt = stored.ballLotterySchedules?.[String(season)] ?? null
  const seats = (ids: readonly string[], label: (id: string, index: number) => string, ready: boolean) => {
    result.slots = [...expansion, ...ids].map((id, index) => ({
      ...teams.get(id)!, slot: index + 1,
      orderLabel: expansionIds.has(id) ? 'Expansion' : label(id, index - expansion.length),
    }))
    result.ready = ready
    return result
  }

  if (mode === 'draft_wheel') {
    if (incumbent.length < 2) return pending('At least two franchises are needed to preview the draft wheel.')
    const ids = incumbent.map((r) => r.id)
    const wheel = stored.wheel ?? { firstSeason: season, franchises: [...ids].sort() }
    return seats(rotateDraftWheel(wheel, ids, season), () => 'Draft wheel', true)
  }

  if (season !== timing.season) return pending('The season used to set this draft order could not be found.')
  const loaded = await loadRookieOrderInput(leagueId, { skipMaxPf: true })
  if (!loaded || loaded.season !== season - 1 || !loaded.input.regularSeasonComplete) {
    return pending('The order will be available after the regular season ends.')
  }
  const engine = computeRookieOrder({
    ...loaded.input, lowerBracket: null,
    config: { nonPlayoff: 'reverse_record', playoff: 'finish_then_seed', withinRound: 'worse_seed' },
  })
  const preceding = await prisma.redraftRoster.findMany({
    where: { leagueId, season: { season: loaded.season } },
    select: { id: true, ownerId: true },
  })
  const byOwner = new Map(incumbent.map((r) => [r.platformUserId, r.id]))
  const bySeasonTeam = new Map(preceding.map((r) => [
    r.id, r.ownerId.startsWith('roster:') ? r.ownerId.slice('roster:'.length) : byOwner.get(r.ownerId),
  ]))
  const uniqueIds = new Set<string>()
  const engineToDraft = new Map<string, string>()
  const nonPlayoff: Team[] = []
  const playoff: Team[] = []
  for (const slot of engine.slots) {
    const rosterId = loaded.rosterIdForTeam.get(slot.teamId) ?? bySeasonTeam.get(slot.teamId)
    if (!rosterId || !rosterIds.has(rosterId) || expansionIds.has(rosterId) || uniqueIds.has(rosterId)) continue
    const team = {
      ...teams.get(rosterId)!, displayName: slot.name, playoffFinish: slot.finish, isPlayoffTeam: slot.group === 'playoff',
    }
    teams.set(rosterId, team)
    uniqueIds.add(rosterId)
    engineToDraft.set(slot.teamId, rosterId)
    const group = team.isPlayoffTeam ? playoff : nonPlayoff
    group.push(team)
  }
  if (uniqueIds.size !== incumbent.length) return pending('One or more franchises could not be matched to last season’s results.')

  if (mode === 'consolation_finish') {
    const lower = loaded.input.lowerBracket
    if (nonPlayoff.length < 2) {
      return seats([...nonPlayoff, ...playoff].map((team) => team.rosterId), () => 'Season finish', timing.complete)
    }
    if (lower?.mode !== 'consolation') return pending('A winners-advance consolation bracket is required. Check the lower bracket under Playoff Settings.')
    if (!timing.complete || !lower.finishOrder || (!lower.final && lower.finishOrder.length < 2)) {
      return pending('The order will be available after the consolation bracket and playoffs finish.')
    }
    const resolve = (id: string) => engineToDraft.get(id) ?? ''
    const finalists = lower.final ? [resolve(lower.final.winner), resolve(lower.final.loser)] : []
    const ordered = consolationFinishOrder(nonPlayoff.map((t) => t.rosterId), lower.finishOrder.map(resolve), finalists)
    const positions = new Map(ordered.map((id, index) => [id, index + 1]))
    return seats([...ordered, ...playoff.map((team) => team.rosterId)], (id) =>
      positions.has(id) ? `Consolation #${positions.get(id)}` : 'Playoff finish', true)
  }

  let lottery = stored.ballLotteries?.[String(season)]
  const odds = lottery?.oddsSnapshot ?? rookieBallOdds(nonPlayoff)
  result.ballCount = lottery?.ballCount ?? rookieLotteryBallCount(odds.length)
  result.odds = odds.map((entry) => ({ ...entry, displayName: teams.get(entry.rosterId)?.displayName ?? 'Open team' }))
  if (!timing.complete) return pending('The commissioner can draw the lottery balls after the playoffs finish.')
  if (!lottery && result.scheduledAt && Date.parse(result.scheduledAt) > Date.now()) {
    return pending('The commissioner can start the draw at the scheduled time.')
  }
  if (!lottery && drawLottery) {
    lottery = await saveBallLottery(leagueId, season, nonPlayoff, playoff)
  }
  if (!lottery) return { ...result, ready: true, warning: 'The lottery is ready for the commissioner to draw.' }
  const order = lottery.slotOrder.map((slot) => slot.rosterId).filter((id) => rosterIds.has(id) && !expansionIds.has(id))
  if (order.length !== incumbent.length || new Set(order).size !== incumbent.length) {
    return pending('The saved draw does not cover the current franchises. Review the league’s offseason team changes.')
  }
  const winners = new Map(lottery.lotteryDraws.map((draw) => [draw.rosterId, draw]))
  seats(order, (id) => winners.has(id) ? 'Lottery pick' : 'Season finish', true)
  const revealSlots = result.slots.map(({ slot, rosterId, displayName }) => ({ slot, rosterId, displayName }))
  const currentById = new Map(revealSlots.map((slot) => [slot.rosterId, slot]))
  result.lottery = {
    ...lottery,
    slotOrder: revealSlots,
    lotteryDraws: lottery.lotteryDraws.flatMap((draw) => {
      const current = currentById.get(draw.rosterId)
      return current ? [{ ...draw, pickSlot: current.slot, displayName: current.displayName }] : []
    }),
    fallbackOrder: revealSlots.filter((slot) => !winners.has(slot.rosterId)),
  }
  return result
}

async function saveBallLottery(
  leagueId: string, season: number, nonPlayoff: Team[], playoff: Team[],
): Promise<WeightedLotteryResult> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const league = await tx.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
    if (activeSpecialRookieOrder(league.settings) !== 'nba_lottery') throw new Error('Save NBA-style Ball Lottery as the active rule before drawing.')
    const settings = (league.settings ?? {}) as Prisma.JsonObject
    const config = (settings.rookie_draft_order ?? {}) as Prisma.JsonObject
    const previous = storedSpecialRookieOrder(settings)
    const existing = previous.ballLotteries ?? {}
    const official = existing[String(season)]
    if (official) return official
    const scheduledAt = previous.ballLotterySchedules?.[String(season)]
    if (scheduledAt && Date.parse(scheduledAt) > Date.now()) throw new Error('The scheduled lottery has not started.')

    const result = drawRookieBalls(nonPlayoff, playoff, randomInt, new Date().toISOString())
    await tx.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...settings, rookie_draft_order: {
            ...config, ballLotteries: { ...existing, [String(season)]: result },
          },
        } as unknown as Prisma.InputJsonValue,
      },
    })
    return result
  })
}

/** Schedule the broadcast for the next rookie season without starting a draw. */
export async function setRookieLotterySchedule(leagueId: string, scheduledAt: string | null) {
  const field = await readDraftField(leagueId)
  if (!field) return null
  const { season } = await nextRookieSeason(leagueId, field.season)
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const league = await tx.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
    if (activeSpecialRookieOrder(league.settings) !== 'nba_lottery') return null
    const stored = storedSpecialRookieOrder(league.settings)
    if (stored.ballLotteries?.[String(season)]) return null
    const ballLotterySchedules = { ...stored.ballLotterySchedules }
    const changed = (ballLotterySchedules[String(season)] ?? null) !== scheduledAt
    if (!changed) return { season, changed }
    if (scheduledAt) ballLotterySchedules[String(season)] = scheduledAt
    else delete ballLotterySchedules[String(season)]
    const settings = (league.settings ?? {}) as Prisma.JsonObject
    const config = (settings.rookie_draft_order ?? {}) as Prisma.JsonObject
    await tx.league.update({
      where: { id: leagueId },
      data: { settings: { ...settings, rookie_draft_order: { ...config, ballLotterySchedules } } },
    })
    return { season, changed }
  })
}
