import 'server-only'

import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { resolveSportWeek } from '@/lib/season-week/seasonWeekService'
import { viewerHasAfIntelligence } from './afIntelligenceViewer'
import { managerArtUrl } from './leagueArt'
import { readLeagueWeekMetadata } from './leagueWeekMetadata'
import { realManagerName } from './managerName'
import { getNativeLineupRows } from './nativeRailMatchups'
import { loadListProjections, type RailMatchup, type RailMatchups } from './railMatchups'
import { leagueWeekFromSettings } from './seasonTimeline'

const IN_SEASON = /^(in|post)[_-]?season$/i

/**
 * What your lineup is projected to score in each league that has no game on file for you this week.
 *
 * Those rows said "Matchup not available yet" and showed no number at all (owner's report, 2026-12-24: "make sure
 * projected points show"). The lineup is stored even when the schedule is not, so its total is still known.
 *
 * ⚠ KEPT APART FROM `getRailMatchups`. A row here is a lineup and not a game, and everything else that reads the
 * rail's games (the War Room, Chimmy's preview, the landing redirect) must not mistake it for one. Only the league
 * list asks for these, after the games it already has.
 */
export async function getRailLineups(
  userId: string,
  leagueIds: readonly string[],
  rail: Pick<RailMatchups, 'byLeague'> | null,
): Promise<Record<string, RailMatchup>> {
  // A failed read says nothing about which leagues have a game.
  if (!rail) return {}
  const ids = leagueIds.filter((id) => !rail.byLeague[id])
  if (ids.length === 0) return {}
  const [imported, native] = await Promise.all([
    importedLineupRows(userId, ids).catch(() => ({})),
    getNativeLineupRows(userId, ids).catch(() => ({})),
  ])
  return { ...imported, ...native }
}

async function importedLineupRows(userId: string, ids: string[]): Promise<Record<string, RailMatchup>> {
  const [meta, claimed] = await Promise.all([
    readLeagueWeekMetadata(ids),
    prisma.leagueTeam.findMany({
      where: { leagueId: { in: ids }, claimedByUserId: userId },
      select: {
        leagueId: true, externalId: true, teamName: true, ownerName: true, avatarUrl: true, platformUserId: true,
        league: { select: { platform: true } },
      },
    }),
  ])
  const teams = claimed.filter((t) => t.externalId && !isNativePlatform(t.league?.platform))
  const playing = meta.filter((l) => l.season != null && IN_SEASON.test(l.status ?? '') && teams.some((t) => t.leagueId === l.id))
  if (playing.length === 0) return {}

  /* The sport's own week first: the week a league last stated can be as old as its last sync. */
  const calendars = new Map<string, Promise<number | null>>()
  const sportWeek = (sport: string, season: number) => {
    const key = `${sport}:${season}`
    if (!calendars.has(key)) calendars.set(key, resolveSportWeek(sport, season).then((w) => !w.ok || w.state === 'played' ? null : w.state === 'between' ? w.nextSportWeek ?? w.sportWeek : w.sportWeek).catch(() => null))
    return calendars.get(key)!
  }
  const fixtures = (await Promise.all(playing.map(async (l) => {
    const week = l.calendarSportWeek ?? (await sportWeek(String(l.sport ?? 'NFL').toUpperCase(), l.season!)) ?? leagueWeekFromSettings(l.settings)
    return week == null ? [] : [{ team: teams.find((t) => t.leagueId === l.id)!, season: l.season!, week }]
  }))).flat()
  if (fixtures.length === 0) return {}

  const priced = await loadListProjections({
    afIntelligence: await viewerHasAfIntelligence(userId),
    fixtures: fixtures.map(({ team, season, week }) => ({ dbLeagueId: team.leagueId, platformLeagueId: team.leagueId, rosterIds: [team.externalId], season, week })),
    teamByKey: new Map(fixtures.map(({ team }) => [`${team.leagueId}:${team.externalId}`, {
      externalId: team.externalId,
      rosterKeys: [team.platformUserId, userId, team.externalId].filter((k): k is string => Boolean(k)),
    }])),
    season: fixtures[0]!.season,
    week: fixtures[0]!.week,
  })
  return Object.fromEntries(fixtures.flatMap(({ team, season, week }) => {
    const side = priced.byLeague.get(team.leagueId)?.sides.get(team.externalId)
    if (!side || !(side.pricedFrom > 0)) return []
    return [[team.leagueId, lineupRow({
      leagueId: team.leagueId, season, week, projection: side,
      name: realManagerName(team.teamName) || realManagerName(team.ownerName) || null,
      avatarUrl: managerArtUrl({ avatarUrl: team.avatarUrl, platform: team.league?.platform ?? null }),
    })]]
  }))
}

/** A row with your side only. */
export function lineupRow(args: {
  leagueId: string; name: string | null; avatarUrl: string | null; season: number; week: number; projection: NonNullable<RailMatchup['yourProjection']>
}): RailMatchup {
  return {
    leagueId: args.leagueId, yourTeam: args.name, yourAvatarUrl: args.avatarUrl, yourScore: 0, yourProjection: args.projection,
    opponentTeam: null, opponentAvatarUrl: null, opponentScore: 0, opponentProjection: null,
    unpaired: false, standing: null, scored: false, freshAt: null, source: 'live_cache', season: args.season, week: args.week, noGame: true,
  }
}
