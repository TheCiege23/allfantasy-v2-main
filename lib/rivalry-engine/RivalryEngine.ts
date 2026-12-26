/**
 * RivalryEngine — orchestrates detection, scoring, tier resolution, and persistence of rivalries.
 * Uses HeadToHeadAggregator, RivalryScoreCalculator, RivalryTierResolver; upserts RivalryRecord and RivalryEvent.
 */

import { prisma } from '@/lib/prisma'
import { aggregateHeadToHeadForLeague } from './HeadToHeadAggregator'
import { calculateRivalryScore } from './RivalryScoreCalculator'
import { resolveRivalryTier } from './RivalryTierResolver'
import { normalizeSportForRivalry, isSupportedRivalrySport } from './SportRivalryResolver'
import type { RivalryScoreInput, RivalryEventType } from './types'

export interface RivalryEngineInput {
  leagueId: string
  sport: string
  /** Season(s) to aggregate; if multiple, H2H is merged across seasons. */
  seasons: number[]
  /** Optional: trade count per canonical pair key "managerAId|managerBId" (managerAId <= managerBId). */
  tradeCountByPair?: Map<string, number>
  /** Optional: playoff/elimination/championship counts per canonical pair key. */
  playoffMeetingsByPair?: Map<string, number>
  eliminationEventsByPair?: Map<string, number>
  championshipMeetingsByPair?: Map<string, number>
  /** Optional: drama event count per pair. */
  dramaEventsByPair?: Map<string, number>
  /** Optional: contention overlap score 0–100 per pair. */
  contentionOverlapByPair?: Map<string, number>
}

export interface RivalryEngineResult {
  processed: number
  created: number
  updated: number
  rivalryIds: string[]
}

function pairKey(managerAId: string, managerBId: string): string {
  return managerAId <= managerBId ? `${managerAId}|${managerBId}` : `${managerBId}|${managerAId}`
}

interface StoredEvent {
  rivalryId: string
  eventType: string
  season: number | null
  description: string | null
}

const eventKey = (e: StoredEvent) => JSON.stringify([e.rivalryId, e.eventType, e.season, e.description])
/** Rows per insert. The largest league has 4,320 pairs and up to ten events each. */
const EVENT_INSERT_ROWS = 1_000

/**
 * Run the rivalry engine for a league/sport/season(s): aggregate H2H, compute score, resolve tier,
 * upsert RivalryRecord, and create RivalryEvent entries for key events.
 */
export async function runRivalryEngine(input: RivalryEngineInput): Promise<RivalryEngineResult> {
  const sportNorm = normalizeSportForRivalry(input.sport)
  if (!isSupportedRivalrySport(sportNorm)) {
    return { processed: 0, created: 0, updated: 0, rivalryIds: [] }
  }

  const summariesByPair = new Map<string, Awaited<ReturnType<typeof aggregateHeadToHeadForLeague>>[0]>()
  for (const season of input.seasons) {
    const summaries = await aggregateHeadToHeadForLeague(input.leagueId, season, { useTeamIds: true })
    for (const s of summaries) {
      const key = pairKey(s.managerAId, s.managerBId)
      const existing = summariesByPair.get(key)
      if (!existing) {
        summariesByPair.set(key, { ...s, matchups: [...s.matchups] })
      } else {
        existing.totalMatchups += s.totalMatchups
        existing.winsA += s.winsA
        existing.winsB += s.winsB
        existing.closeGameCount += s.closeGameCount
        existing.upsetWins += s.upsetWins
        existing.matchups.push(...s.matchups)
      }
    }
  }

  let created = 0
  let updated = 0
  const rivalryIds: string[] = []

  /*
   * What is stored, read once for the league. Until 2026-12-25 every pair looked up its own record and
   * every event looked up itself: about a dozen queries a pair, 3 to 12 seconds a league, on a scheduled
   * refresh with 1,150 leagues waiting.
   */
  const latestSeason = Math.max(...input.seasons)
  const storedRecords = await prisma.rivalryRecord.findMany({
    where: { leagueId: input.leagueId },
    select: { id: true, managerAId: true, managerBId: true },
  })
  // Keyed as stored, not by `pairKey`: the unique index is on (managerAId, managerBId) in that order.
  const recordIds = new Map(storedRecords.map((r) => [`${r.managerAId}|${r.managerBId}`, r.id]))
  const storedEvents = storedRecords.length
    ? await prisma.rivalryEvent.findMany({
        where: { rivalry: { leagueId: input.leagueId }, season: latestSeason, matchupId: null, tradeId: null },
        select: { rivalryId: true, eventType: true, season: true, description: true },
      })
    : []
  const knownEvents = new Set(storedEvents.map(eventKey))
  const newEvents: StoredEvent[] = []
  const ensureRivalryEvent = (
    rivalryId: string,
    event: { eventType: RivalryEventType; season: number; description: string },
  ) => {
    const row: StoredEvent = { rivalryId, ...event }
    const key = eventKey(row)
    if (knownEvents.has(key)) return
    knownEvents.add(key)
    newEvents.push(row)
  }

  for (const [, summary] of summariesByPair) {
    const key = pairKey(summary.managerAId, summary.managerBId)
    const scoreInput: RivalryScoreInput = {
      totalMatchups: summary.totalMatchups,
      closeGameCount: summary.closeGameCount,
      playoffMeetings: input.playoffMeetingsByPair?.get(key) ?? 0,
      eliminationEvents: input.eliminationEventsByPair?.get(key) ?? 0,
      championshipMeetings: input.championshipMeetingsByPair?.get(key) ?? 0,
      upsetWins: summary.upsetWins,
      tradeCount: input.tradeCountByPair?.get(key) ?? 0,
      contentionOverlapScore: input.contentionOverlapByPair?.get(key) ?? 0,
      dramaEventCount: input.dramaEventsByPair?.get(key) ?? 0,
    }

    const score = calculateRivalryScore(scoreInput)
    const tier = resolveRivalryTier(score)

    const existingId = recordIds.get(`${summary.managerAId}|${summary.managerBId}`)

    let rivalryId: string
    if (existingId) {
      rivalryId = existingId
      await prisma.rivalryRecord.update({
        where: { id: existingId },
        data: {
          rivalryScore: score,
          rivalryTier: tier,
          ...(sportNorm != null && { sport: sportNorm }),
          updatedAt: new Date(),
        },
      })
      updated++
    } else {
      const createdRecord = await prisma.rivalryRecord.create({
        data: {
          leagueId: input.leagueId,
          sport: sportNorm!,
          managerAId: summary.managerAId,
          managerBId: summary.managerBId,
          rivalryScore: score,
          rivalryTier: tier,
        },
      })
      rivalryId = createdRecord.id
      created++
    }
    rivalryIds.push(rivalryId)

    // Timeline events are maintained on each run; duplicates are prevented by lookup.
    const tradeCount = input.tradeCountByPair?.get(key) ?? 0
    const playoffMeetings = input.playoffMeetingsByPair?.get(key) ?? 0
    const eliminationEvents = input.eliminationEventsByPair?.get(key) ?? 0
    const championshipMeetings = input.championshipMeetingsByPair?.get(key) ?? 0
    const dramaEvents = input.dramaEventsByPair?.get(key) ?? 0
    const contentionOverlap = input.contentionOverlapByPair?.get(key) ?? 0

    if (summary.totalMatchups > 0) {
      ensureRivalryEvent(rivalryId, {
        eventType: 'h2h_matchup',
        season: latestSeason,
        description: `${summary.totalMatchups} total head-to-head matchups`,
      })
    }
    if (summary.closeGameCount > 0) {
      ensureRivalryEvent(rivalryId, {
        eventType: 'close_game',
        season: latestSeason,
        description: `${summary.closeGameCount} close contests`,
      })
    }
    if (summary.upsetWins > 0) {
      ensureRivalryEvent(rivalryId, {
        eventType: 'upset_win',
        season: latestSeason,
        description: `${summary.upsetWins} upset wins`,
      })
    }
    if (playoffMeetings > 0) {
      ensureRivalryEvent(rivalryId, {
        eventType: 'playoff_matchup',
        season: latestSeason,
        description: `${playoffMeetings} playoff meetings`,
      })
    }
    if (eliminationEvents > 0) {
      ensureRivalryEvent(rivalryId, {
        eventType: 'elimination',
        season: latestSeason,
        description: `${eliminationEvents} elimination events`,
      })
    }
    if (championshipMeetings > 0) {
      ensureRivalryEvent(rivalryId, {
        eventType: 'championship_clash',
        season: latestSeason,
        description: `${championshipMeetings} championship clashes`,
      })
    }
    if (tradeCount > 0) {
      ensureRivalryEvent(rivalryId, {
        eventType: 'trade',
        season: latestSeason,
        description: `${tradeCount} trade interactions`,
      })
    }
    if (dramaEvents > 0) {
      ensureRivalryEvent(rivalryId, {
        eventType: 'drama',
        season: latestSeason,
        description: `${dramaEvents} drama event flags`,
      })
    }
    if (Math.abs(summary.winsA - summary.winsB) >= 3) {
      const streakSide = summary.winsA > summary.winsB ? summary.managerAId : summary.managerBId
      ensureRivalryEvent(rivalryId, {
        eventType: 'streak',
        season: latestSeason,
        description: `${streakSide} holds an H2H win advantage (${summary.winsA}-${summary.winsB})`,
      })
    }
    if (contentionOverlap > 0) {
      ensureRivalryEvent(rivalryId, {
        eventType: 'drama',
        season: latestSeason,
        description: `Contention overlap score ${Math.round(contentionOverlap)}`,
      })
    }
  }

  for (let i = 0; i < newEvents.length; i += EVENT_INSERT_ROWS) {
    await prisma.rivalryEvent.createMany({ data: newEvents.slice(i, i + EVENT_INSERT_ROWS) })
  }

  return {
    processed: summariesByPair.size,
    created,
    updated,
    rivalryIds,
  }
}
