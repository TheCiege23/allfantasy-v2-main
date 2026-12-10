import 'server-only'

import { readImportedTakeover } from '@/lib/zombie/importedTakeover'
import { prisma } from '@/lib/prisma'
import { readLeaguePair } from './collegePro/pairRecord'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { importWriteAuthority, trackerLeagueMembership } from './competitionTrackerPolicy'
import { competitionStatus, competitionStatusSelect, settingsObject } from './competitionStatus'

const leagueFields = {
  ...competitionStatusSelect, id: true, name: true, sport: true, platform: true, lastSyncedAt: true,
  userId: true, leagueSize: true, syncStatus: true,
}

export async function readCompetitionTracker(leagueId: string, userId: string, canManage: boolean) {
  const [here, zombie, tournament, network] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: leagueFields }),
    prisma.zombieLeague.findUnique({ where: { leagueId }, select: { universeId: true, universe: { select: { name: true } } } }),
    prisma.tournamentLeague.findUnique({ where: { leagueId }, select: { tournamentId: true, tournament: { select: { name: true, rounds: { select: { roundNumber: true, roundLabel: true, roundType: true, status: true }, orderBy: { roundNumber: 'asc' } } } } } }),
    prisma.commissionerNetworkMember.findUnique({ where: { leagueId }, select: { network: { select: { id: true, name: true, members: { select: { leagueId: true } } } } } }),
  ])
  if (!here) return null

  const [zombieRows, tournamentRows, eligibleUniverses, eligibleImports] = await Promise.all([
    zombie?.universeId ? prisma.zombieLeague.findMany({
      where: { universeId: zombie.universeId, season: here.season },
      select: { leagueId: true, status: true, currentWeek: true, teams: { select: { status: true } } },
    }) : [],
    tournament ? prisma.tournamentLeague.findMany({
      where: { tournamentId: tournament.tournamentId },
      select: {
        id: true, name: true, leagueId: true, teamSlots: true, currentTeamCount: true,
        round: { select: { roundNumber: true, roundLabel: true, status: true } },
        participants: { select: { participantId: true, userId: true, advancementStatus: true } },
      },
      orderBy: [{ round: { roundNumber: 'asc' } }, { leagueNumber: 'asc' }],
    }) : [],
    canManage && here.userId === userId && !isNativePlatform(here.platform) && !tournament
      ? prisma.zombieUniverse.findMany({
          where: { OR: [{ commissionedByUserId: userId }, { commissionedByUserId: null, createdByUserId: userId }] },
          select: { id: true, name: true, sport: true }, orderBy: { name: 'asc' },
        })
      : [],
    canManage && here.userId === userId && !isNativePlatform(here.platform) && !zombie?.universeId && !tournament
      ? prisma.league.findMany({
          where: { id: { not: leagueId }, userId, season: here.season, sport: here.sport,
            zombieLeague: null, tournamentShellLeague: null, legacyTournamentLeague: null },
          select: { id: true, name: true, platform: true }, orderBy: { name: 'asc' }, take: 100,
        })
      : [],
  ])
  const pair = readLeaguePair(here.settings)
  const groupIds = trackerLeagueMembership(leagueId, zombieRows, tournamentRows, network?.network.members ?? [])
  const ids = [...new Set(pair && !zombie?.universeId && !tournament ? [...groupIds, pair.otherLeagueId] : groupIds)]
  const leagueRows = await prisma.league.findMany({ where: { id: { in: ids }, season: here.season }, select: leagueFields, orderBy: { name: 'asc' } })
  // Commissioner networks predate the member tracker. Keep unrelated private leagues scoped
  // to the owner or a member there. The format hubs publish their league-level results.
  const networkOnly = !zombie?.universeId && !tournament && Boolean(network)
  const direct = await prisma.leagueTeam.findMany({
    where: { leagueId: { in: ids }, OR: [{ claimedByUserId: userId }, { platformUserId: userId }] },
    select: { leagueId: true }, distinct: ['leagueId'],
  })
  const visibleLeagueIds = new Set([leagueId, ...direct.map(member => member.leagueId)])
  const leagues = networkOnly ? leagueRows.filter(league => league.userId === userId || visibleLeagueIds.has(league.id)
    || (pair?.otherLeagueId === league.id && readLeaguePair(league.settings)?.otherLeagueId === leagueId)) : leagueRows
  // Only format-published aggregates leave the original league. A viewer cannot open another
  // league's private pages unless that destination's usual membership guard admits them.
  const teamRows = await prisma.leagueTeam.findMany({ where: { leagueId, role: { not: 'viewer' }, lifecycleState: { not: 'ARCHIVED' } },
    select: { id: true, leagueId: true, teamName: true, wins: true, losses: true, ties: true, pointsFor: true } })
  const boards = leagues.map(league => {
    const z = zombieRows.find(row => row.leagueId === league.id)
    const t = tournamentRows.find(row => row.leagueId === league.id)
    const source = importWriteAuthority(league.platform, isNativePlatform(league.platform))
    const snapshot = settingsObject(settingsObject(league.settings).externalOutbreakSnapshot)
    const observed = z?.status === 'external' && snapshot.season === league.season
    const tally = z?.status === 'external'
      ? (observed && typeof snapshot.survivors === 'number' && typeof snapshot.zombies === 'number'
        ? { survivors: snapshot.survivors, zombies: snapshot.zombies } : null)
      : z?.teams.length ? { survivors: z.teams.filter(team => /^(survivor|revived)/i.test(team.status)).length, zombies: z.teams.filter(team => team.status === 'Zombie').length } : null
    return {
      id: league.id, name: league.name ?? 'League', sport: league.sport, season: league.season,
      mayOpen: league.userId === userId || visibleLeagueIds.has(league.id),
      source, syncStatus: league.syncStatus, syncedAt: league.lastSyncedAt?.toISOString() ?? null, status: competitionStatus(league),
      pairRole: readLeaguePair(league.settings)?.role ?? null,
      teams: league.leagueSize, week: z?.status === 'external' ? (observed && typeof snapshot.week === 'number' ? snapshot.week : null) : z?.currentWeek ?? null,
      tally, externalOutbreak: z?.status === 'external', phase: t?.round.roundNumber ?? null,
    }
  })
  return {
    name: zombie?.universe?.name ?? tournament?.tournament.name ?? network?.network.name ?? here.name ?? 'League',
    kind: zombie?.universeId ? 'zombie' : tournament ? 'tournament' : (network || pair) ? 'network' : 'league',
    season: here.season, boards, canManage,
    canLinkZombie: canManage && here.userId === userId && !isNativePlatform(here.platform) && !tournament && !zombie?.universeId,
    canEditSnapshot: canManage && here.userId === userId && zombieRows.some(row => row.leagueId === leagueId && row.status === 'external'),
    takeover: canManage && here.userId === userId ? await readImportedTakeover(leagueId, userId) : null,
    standings: teamRows,
    eligibleImports: eligibleImports.filter(league => !isNativePlatform(league.platform)).slice(0, 49),
    eligibleUniverses: eligibleUniverses.filter(universe => universe.sport === here.sport),
    standingsHref: zombie?.universeId ? '/app/zombie-universe/' + encodeURIComponent(zombie.universeId) + '/standings?season=' + here.season
      : tournament ? '/tournament-hub/' + encodeURIComponent(tournament.tournamentId) : null,
    rounds: tournament?.tournament.rounds ?? [],
    phases: tournamentRows.map(row => {
      const next = tournamentRows.filter(slot => slot.round.roundNumber === row.round.roundNumber + 1)
      const advancing = row.participants.filter(participant => participant.advancementStatus === 'advanced')
      const linkedPlaces = new Set(next.filter(slot => slot.leagueId).flatMap(slot => slot.participants.map(participant => participant.participantId)))
      return {
        id: row.id, name: row.name, round: row.round.roundNumber, label: row.round.roundLabel, status: row.round.status,
        linked: row.leagueId != null, seats: row.currentTeamCount, total: row.teamSlots,
        myStatuses: row.participants.filter(participant => participant.userId === userId).map(participant => participant.advancementStatus),
        advancing: advancing.length, awaitingLeague: advancing.filter(participant => !linkedPlaces.has(participant.participantId)).length,
      }
    }),
  }
}
