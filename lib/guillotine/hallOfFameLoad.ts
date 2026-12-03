import 'server-only'

/**
 * Gathers a Guilly league's Hall of Fame inputs (./hallOfFame.ts) from rows the chop already wrote. Reads only.
 *
 * Sources, per season:
 *   - `LeagueChampionship`                 the champion (./finishGuillotineSeason.ts writes it at season end);
 *   - `GuillotineSeason` + `GuillotineSurvivalLog`
 *                                          every team's score each chop week, chopped or not, and the engine's
 *                                          danger-zone flag — in season-roster (`RedraftRoster`) id space;
 *   - `GuillotinePeriodScore` + `GuillotineRosterState`
 *                                          the fallback for the league's CURRENT season when it has no survival
 *                                          log (a league from before season shells existed —
 *                                          ./ensureGuillotineSeason.ts). In league-roster (`Roster`) id space.
 *   - `GuillotineEventLog`                 "Who's next?" picks (`next_chop_pick`) and comebacks (`redemption_returned`).
 *
 * ⚠ THE STATE FALLBACK IS THE CURRENT SEASON ONLY. `GuillotineRosterState` is one row per roster, rewritten
 * every season, so its `choppedInPeriod` says nothing reliable about an earlier year. An earlier season with no
 * survival log contributes its champion and nothing else, rather than weeks whose chops would be guessed.
 *
 * Every id is translated to an OWNER key (`managerUserId ?? ownerId`; `managerUserId ?? platformUserId` for a
 * league roster) before it reaches the model, which is what lets one manager's records join up across years.
 * Names come from the manager's profile, then their season roster; a value holding "@" is never shown.
 */
import { prisma } from '@/lib/prisma'
import { resolveRosterDisplayNames } from './rosterDisplayNames'
import { buildHallOfFame, type HallOfFame, type HofComeback, type HofPick, type HofSeasonInput, type HofWeekRow } from './hallOfFame'

const NEXT_CHOP_PICK_EVENT = 'next_chop_pick'
const REDEMPTION_RETURNED_EVENT = 'redemption_returned'

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const clean = (v: string | null | undefined) => {
  const s = v?.trim() ?? ''
  return s && !s.includes('@') ? s : null
}

export async function loadHallOfFame(leagueId: string): Promise<HallOfFame> {
  const [league, championships, gSeasons, leagueRosters, events] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { season: true } }),
    prisma.leagueChampionship.findMany({ where: { leagueId }, select: { season: true, championUserId: true, pointsFor: true } }),
    prisma.guillotineSeason.findMany({ where: { leagueId }, select: { id: true, season: true, status: true, redraftSeasonId: true } }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, managerUserId: true, redraftRosterId: true } }),
    prisma.guillotineEventLog.findMany({
      where: { leagueId, eventType: { in: [NEXT_CHOP_PICK_EVENT, REDEMPTION_RETURNED_EVENT] } },
      select: { eventType: true, metadata: true, createdAt: true },
    }),
  ])
  const currentSeason = typeof league?.season === 'number' ? league.season : null

  const redraftSeasonIds = gSeasons.map((g) => g.redraftSeasonId).filter((id): id is string => !!id)
  const gSeasonIds = gSeasons.map((g) => g.id)
  const [seasonRosters, logs] = await Promise.all([
    redraftSeasonIds.length
      ? prisma.redraftRoster.findMany({
          where: { seasonId: { in: redraftSeasonIds } },
          select: { id: true, seasonId: true, ownerId: true, managerUserId: true, ownerName: true, teamName: true },
        })
      : Promise.resolve([]),
    gSeasonIds.length
      ? prisma.guillotineSurvivalLog.findMany({
          where: { seasonId: { in: gSeasonIds } },
          select: { seasonId: true, rosterId: true, scoringPeriod: true, totalScore: true, survivalStatus: true, wasInDangerZone: true },
        })
      : Promise.resolve([]),
  ])

  // Owner keys. A season roster's is `managerUserId ?? ownerId`; a league roster borrows its season roster's.
  const keyOfSeasonRoster = new Map(seasonRosters.map((r) => [r.id, r.managerUserId ?? r.ownerId]))
  const keyOfLeagueRoster = new Map(
    leagueRosters.map((r) => [r.id, (r.redraftRosterId && keyOfSeasonRoster.get(r.redraftRosterId)) || r.managerUserId || r.platformUserId]),
  )
  const seasonOfRedraft = new Map(gSeasons.map((g) => [g.redraftSeasonId, g.season]))
  const seasonOfGuillotine = new Map(gSeasons.map((g) => [g.id, g.season]))

  const seasons = new Map<number, HofSeasonInput>()
  const seasonEntry = (season: number): HofSeasonInput => {
    const s = seasons.get(season) ?? { season, finished: false, champion: null, weeks: [] }
    seasons.set(season, s)
    return s
  }

  for (const g of gSeasons) {
    const s = seasonEntry(g.season)
    if (g.status === 'complete') s.finished = true
  }
  for (const log of logs) {
    const season = seasonOfGuillotine.get(log.seasonId)
    const ownerKey = keyOfSeasonRoster.get(log.rosterId)
    if (season == null || !ownerKey) continue
    seasonEntry(season).weeks.push({
      ownerKey,
      period: log.scoringPeriod,
      score: log.totalScore,
      chopped: log.survivalStatus === 'eliminated',
      inDangerZone: log.wasInDangerZone,
    })
  }

  // The current season with no survival log: its period scores and this season's chops.
  if (currentSeason != null && !(seasons.get(currentSeason)?.weeks.length)) {
    const [scores, states] = await Promise.all([
      prisma.guillotinePeriodScore.findMany({
        where: { leagueId, season: currentSeason },
        select: { rosterId: true, weekOrPeriod: true, periodPoints: true },
      }),
      prisma.guillotineRosterState.findMany({
        where: { leagueId, choppedInPeriod: { not: null }, choppedAt: { not: null } },
        select: { rosterId: true, choppedInPeriod: true },
      }),
    ])
    const choppedIn = new Map(states.map((s) => [s.rosterId, s.choppedInPeriod as number]))
    const weeks: HofWeekRow[] = []
    for (const p of scores) {
      const ownerKey = keyOfLeagueRoster.get(p.rosterId)
      const chopWeek = choppedIn.get(p.rosterId)
      // A chopped team's scores after its chop week are not weeks it was alive.
      if (!ownerKey || (chopWeek != null && p.weekOrPeriod > chopWeek)) continue
      weeks.push({ ownerKey, period: p.weekOrPeriod, score: p.periodPoints, chopped: chopWeek === p.weekOrPeriod, inDangerZone: null })
    }
    if (weeks.length) seasonEntry(currentSeason).weeks = weeks
  }

  // Champions, in owner keys: the record holds the season roster's ownerId.
  for (const c of championships) {
    const s = seasonEntry(c.season)
    const roster = seasonRosters.find((r) => seasonOfRedraft.get(r.seasonId) === c.season && r.ownerId === c.championUserId)
    s.champion = { ownerKey: roster ? roster.managerUserId ?? roster.ownerId : c.championUserId, pointsFor: c.pointsFor }
    s.finished = true
  }

  const picks: HofPick[] = []
  const comebacks: HofComeback[] = []
  for (const e of events) {
    const m = obj(e.metadata)
    if (e.eventType === NEXT_CHOP_PICK_EVENT) {
      const season = typeof m.season === 'number' ? m.season : currentSeason
      const pickerKey = typeof m.pickerRosterId === 'string' ? keyOfLeagueRoster.get(m.pickerRosterId) ?? (typeof m.userId === 'string' ? m.userId : null) : null
      const pickedKey = typeof m.pickedRosterId === 'string' ? keyOfLeagueRoster.get(m.pickedRosterId) : null
      if (season != null && pickerKey && pickedKey && typeof m.week === 'number') {
        picks.push({ season, week: m.week, pickerKey, pickedKey, at: e.createdAt.toISOString() })
      }
    } else if (e.eventType === REDEMPTION_RETURNED_EVENT && typeof m.week === 'number') {
      // The deleted elimination rows ride in the event; their season row names the year.
      const elim = Array.isArray(m.eliminations) ? obj(m.eliminations[0]) : {}
      const season = typeof elim.seasonId === 'string' ? seasonOfGuillotine.get(elim.seasonId) ?? null : null
      const rosterIds = Array.isArray(m.rosterIds) ? m.rosterIds.filter((x): x is string => typeof x === 'string') : []
      for (const id of rosterIds) {
        const ownerKey = keyOfLeagueRoster.get(id)
        if (ownerKey) comebacks.push({ ownerKey, season: season ?? currentSeason, week: m.week })
      }
    }
  }

  const oldestFirst = [...seasonRosters].sort((a, b) => (seasonOfRedraft.get(a.seasonId) ?? 0) - (seasonOfRedraft.get(b.seasonId) ?? 0))
  const names = await managerNames(leagueId, [...seasons.values()], picks, comebacks, oldestFirst, leagueRosters, keyOfLeagueRoster)
  return buildHallOfFame({ seasons: [...seasons.values()], picks, comebacks, names })
}

/** Profile name first (it is the person's across years), then their latest season roster, then the league roster. */
async function managerNames(
  leagueId: string,
  seasons: HofSeasonInput[],
  picks: HofPick[],
  comebacks: HofComeback[],
  seasonRosters: Array<{ id: string; seasonId: string; ownerId: string; managerUserId: string | null; ownerName: string; teamName: string | null }>,
  leagueRosters: Array<{ id: string }>,
  keyOfLeagueRoster: Map<string, string>,
): Promise<Map<string, string>> {
  const keys = new Set<string>()
  for (const s of seasons) {
    if (s.champion) keys.add(s.champion.ownerKey)
    for (const w of s.weeks) keys.add(w.ownerKey)
  }
  for (const p of picks) keys.add(p.pickerKey).add(p.pickedKey)
  for (const c of comebacks) keys.add(c.ownerKey)
  const names = new Map<string, string>()
  if (keys.size === 0) return names

  const users = await prisma.appUser
    .findMany({ where: { id: { in: [...keys] } }, select: { id: true, displayName: true, username: true } })
    .catch(() => [] as Array<{ id: string; displayName: string | null; username: string | null }>)
  for (const u of users) {
    const name = clean(u.displayName) ?? (clean(u.username) ? `@${clean(u.username)}` : null)
    if (name) names.set(u.id, name)
  }
  // Later rows win, so a manager is named by their most recent season roster.
  for (const r of seasonRosters) {
    const key = r.managerUserId ?? r.ownerId
    if (names.has(key) && users.some((u) => u.id === key)) continue
    const name = clean(r.ownerName) ?? clean(r.teamName)
    if (name) names.set(key, name)
  }
  const unnamed = leagueRosters.filter((r) => {
    const key = keyOfLeagueRoster.get(r.id)
    return key && keys.has(key) && !names.has(key)
  })
  if (unnamed.length) {
    const byRoster = await resolveRosterDisplayNames(leagueId, unnamed.map((r) => r.id)).catch(() => new Map<string, string>())
    for (const [id, name] of byRoster) names.set(keyOfLeagueRoster.get(id)!, name)
  }
  return names
}
