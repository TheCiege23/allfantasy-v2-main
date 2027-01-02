import 'server-only'

import { currentProjectionSeason } from '@/lib/af-projections/currentProjectionSeason'
import { sharedRead } from '@/lib/af-projections/sharedReadCache'
import { matchKnownPlayers, type KnownPlayer } from '@/lib/player-search/matchKnownPlayers'
import { prisma } from '@/lib/prisma'

/**
 * The players people are most likely to be typing for, in every sport: each sport's best season projections.
 *
 * `/api/players/search` reads names in A-to-Z order and stops after a hundred rows. That works for a rare surname
 * and fails for a common one: on 2027-01-01 "curry" came back without Stephen Curry, "james" without LeBron James
 * and "allen" without Josh Allen, because they sort after the cut. These players are looked up by id instead, so the
 * alphabet cannot drop them.
 *
 * DB-first: our own projection rows, which the nightly run writes. No provider call.
 */
const PLAYERS_PER_SPORT: Record<string, number> = { NFL: 1000, NBA: 500, NHL: 700, MLB: 900, NCAAF: 400, NCAAB: 400, SOCCER: 400 }

/** Projections are rebuilt once a night, so an hour-old order is the same order. */
const TTL_MS = 60 * 60 * 1000

/** A first read slower than this is not worth holding a search for. It carries on, and the next search has it. */
const WAIT_MS = 1_200

async function loadSport(sport: string, take: number): Promise<KnownPlayer[]> {
  const season = await currentProjectionSeason(prisma, sport)
  if (season == null) return []
  const top = await prisma.aFProjectionSnapshot.findMany({
    where: { sport, season, week: null },
    orderBy: [{ afProjection: 'desc' }, { playerId: 'asc' }],
    take,
    select: { playerId: true, playerName: true },
  })
  // College football's projections are keyed on the school feed's own id. Every other sport's are on ours.
  if (sport === 'NCAAF') return top.map((p, rank) => ({ sport, name: p.playerName, rank, externalId: p.playerId, source: 'cfbd', sleeperId: null }))
  const ids = await prisma.playerIdentityMap.findMany({
    where: { id: { in: top.map((p) => p.playerId) } },
    select: { id: true, rollingInsightsId: true, sleeperId: true },
  })
  const byId = new Map(ids.map((i) => [i.id, i]))
  return top.flatMap((p, rank): KnownPlayer[] => {
    const id = byId.get(p.playerId)
    // An NFL player's page is addressed by his Sleeper id, so a row without one could not be opened.
    if (sport === 'NFL') return id?.sleeperId ? [{ sport, name: p.playerName, rank, externalId: null, source: null, sleeperId: id.sleeperId }] : []
    return id?.rollingInsightsId ? [{ sport, name: p.playerName, rank, externalId: id.rollingInsightsId, source: 'rolling_insights', sleeperId: null }] : []
  })
}

async function playersOf(sport: string): Promise<KnownPlayer[]> {
  const read = sharedRead('known-players', sport, TTL_MS, () => loadSport(sport, PLAYERS_PER_SPORT[sport]!))
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<KnownPlayer[]>((resolve) => {
    timer = setTimeout(() => resolve([]), WAIT_MS)
  })
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}

/** The known players whose name has a word starting with `term`, best first. Empty on any failure: the search goes on without them. */
export async function findKnownPlayers(term: string, sport: string | null, limit: number): Promise<KnownPlayer[]> {
  const sports = Object.keys(PLAYERS_PER_SPORT).filter((s) => !sport || s === sport)
  const lists = await Promise.all(sports.map((s) => playersOf(s).catch(() => [] as KnownPlayer[])))
  return matchKnownPlayers(lists.flat(), term, limit)
}
