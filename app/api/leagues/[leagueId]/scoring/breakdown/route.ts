import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveLeagueAccess } from '@/lib/league-access'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { attachPlayerMediaBatch } from '@/lib/player-media'
import { resolveStoredHeadshotsBatch } from '@/lib/draft-room/storedPickHeadshot'
import { getStoredTeamLogoResolver } from '@/lib/sport-teams/storedTeamLogos'
import { liveLogoOrNull } from '@/lib/sport-teams/knownDeadLogoGuess'
import { formatStoredPlayerSeasonStats } from '@/lib/player-data/adapters/waiverPlayerAdapter'
import type { PlayerScoreRowProps } from '@/components/matchups/PlayerScoreRow'

function readText(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null
}

export async function GET(req: NextRequest, props: { params: Promise<{ leagueId: string }> }) {
  const params = await props.params
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const leagueId = params.leagueId
  const league = await prisma.league.findFirst({
    where: { id: leagueId },
    select: { season: true, sport: true, platform: true },
  })
  if (!league) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // Canonical membership predicate. Was gating on the nullable `LeagueTeam.platformUserId`,
  // which 403'd real members of imported leagues (their membership lives in `Roster`).
  const access = await resolveLeagueAccess(leagueId, session.user.id)
  if (!access?.isMember) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const sp = req.nextUrl.searchParams
  const rosterId = sp.get('rosterId')
  if (!rosterId) return NextResponse.json({ error: 'rosterId required' }, { status: 400 })
  const season = Math.max(2000, Math.min(2100, Number(sp.get('season')) || league.season))
  const week = Math.max(1, Math.min(40, Number(sp.get('week')) || 1))

  const [rows, roster] = await Promise.all([
    prisma.weeklyScore.findMany({
      where: { leagueId, season, week, rosterId },
      orderBy: [{ isStarter: 'desc' }, { points: 'desc' }],
    }),
    prisma.roster.findFirst({
      where: { id: rosterId, leagueId },
      select: { redraftRosterId: true, playerData: true },
    }),
  ])

  const sport = normalizeToSupportedSport(league.sport)
  const playerIds = rows.map((row) => row.playerId)
  const matchingIds = new Set(playerIds)
  const playersById = new Map<string, { name: string; team: string | null; position: string | null }>()
  for (const row of Object.values(getNormalizedLineupSections(roster?.playerData)).flat()) {
    const playerId = readText(row.id)
    const name = readText(row.name ?? row.playerName ?? row.full_name)
    if (playerId && name && matchingIds.has(playerId)) {
      playersById.set(playerId, { name, team: readText(row.team), position: readText(row.position) })
    }
  }

  if (roster?.redraftRosterId && playerIds.length) {
    const nativeRows = await prisma.redraftRosterPlayer.findMany({
      where: { rosterId: roster.redraftRosterId, playerId: { in: playerIds } },
      select: { playerId: true, playerName: true, team: true, position: true },
      orderBy: { addedAt: 'asc' },
    })
    for (const player of nativeRows) {
      playersById.set(player.playerId, { name: player.playerName, team: player.team, position: player.position })
    }
  }

  const unresolved = playerIds.filter((id) => !playersById.has(id))
  if (sport && unresolved.length) {
    const sleeper = sport === 'NFL' || league.platform?.toLowerCase() === 'sleeper'
    const providerMatch = sleeper
      ? { sleeperId: { in: unresolved } }
      : { externalId: { in: unresolved }, source: 'rolling_insights' as const }
    const catalogue = await prisma.sportsPlayer.findMany({
      where: { sport, OR: [{ id: { in: unresolved } }, providerMatch] },
      select: { id: true, externalId: true, sleeperId: true, name: true, team: true, position: true },
      orderBy: { fetchedAt: 'desc' },
    }).catch(() => [])
    const fallbackIds = new Set(unresolved)
    for (const player of catalogue) {
      const id = fallbackIds.has(player.id) ? player.id : sleeper ? player.sleeperId : player.externalId
      if (id && fallbackIds.delete(id)) {
        playersById.set(id, { name: player.name, team: player.team, position: player.position })
      }
    }
  }

  const knownPlayers = [...playersById].map(([playerId, player]) => ({
    playerId, playerName: player.name, team: player.team,
  }))
  const [media, storedHeadshots, resolveCrest] = await Promise.all([
    sport ? attachPlayerMediaBatch(knownPlayers.map(({ playerId, team }) => ({
      playerId, teamAbbr: team, sport,
    }))).catch(() => new Map()) : new Map(),
    sport && sport !== 'NFL' ? resolveStoredHeadshotsBatch(sport, knownPlayers) : new Map<string, string>(),
    sport !== 'NFL' && knownPlayers.length ? getStoredTeamLogoResolver(sport) : null,
  ])

  return NextResponse.json({
    season,
    week,
    rosterId,
    players: rows.map((row): PlayerScoreRowProps & { statLine: typeof row.statLine } => {
      const player = playersById.get(row.playerId)
      const identityMedia = media.get(row.playerId)
      const team = player?.team ?? identityMedia?.teamAbbr ?? null
      const matchedClub = team && identityMedia?.teamAbbr?.trim().toUpperCase() === team.trim().toUpperCase()
      return {
        ...player,
        playerId: row.playerId,
        points: row.points,
        isStarter: row.isStarter,
        statLine: row.statLine,
        sport,
        team,
        headshotUrl: sport === 'NFL' ? identityMedia?.media.headshotUrl : storedHeadshots.get(row.playerId),
        teamLogoUrl: liveLogoOrNull(resolveCrest?.(team)) ?? (matchedClub ? liveLogoOrNull(identityMedia?.media.teamLogoUrl) : null),
        statsSummary: sport ? formatStoredPlayerSeasonStats(sport, row.statLine, 2) : [],
      }
    }),
  })
}
