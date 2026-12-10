import type { Prisma } from '@prisma/client'
import { readLeaguePair } from './collegePro/pairRecord'

export const competitionStatusSelect = {
  season: true,
  settings: true,
  zombieLeague: { select: { season: true, hordeTakeoverWeek: true, status: true, correctionHoldFromWeek: true } },
  tournamentShellLeague: { select: { status: true, round: { select: { status: true, roundNumber: true, weekEnd: true } } } },
  commissionerNetworkMembers: { select: { networkId: true }, take: 1 },
} satisfies Prisma.LeagueSelect

type CompetitionInput = Prisma.LeagueGetPayload<{ select: typeof competitionStatusSelect }>

export function settingsObject(value: unknown): Record<string, unknown> {
  return value != null && !Array.isArray(value) && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function isClosed(status: string) {
  return ['complete', 'completed', 'archived'].includes(status.toLowerCase())
}

export function competitionStatus(league: CompetitionInput) {
  const zombie = league.zombieLeague?.season === league.season ? league.zombieLeague : null
  const tournament = league.tournamentShellLeague
  const manual = settingsObject(settingsObject(league.settings).competitionClosure)
  const correctionHeld = zombie?.correctionHoldFromWeek != null
  const linked = Boolean(zombie || tournament || league.commissionerNetworkMembers?.length || readLeaguePair(league.settings))
  const preview = {
    linked, correctionHeld,
    canClose: linked && !correctionHeld && !tournament,
    suppressed: false,
  }
  if (zombie?.hordeTakeoverWeek != null) return { ...preview, state: 'closed', cause: 'horde', week: zombie.hordeTakeoverWeek, suppressed: true, canClose: false } as const
  if (zombie && isClosed(zombie.status)) return { ...preview, state: 'closed', cause: 'season', week: null, suppressed: true, canClose: false } as const
  if (tournament && (isClosed(tournament.status) || isClosed(tournament.round.status))) {
    return { ...preview, state: 'closed', cause: 'phase', week: tournament.round.weekEnd, suppressed: true, canClose: false } as const
  }
  if (linked && manual.season === league.season && typeof manual.closedAt === 'string') {
    return { ...preview, state: 'closed', cause: 'commissioner', week: null, suppressed: true, canClose: false } as const
  }
  return { ...preview, state: correctionHeld ? 'review' : 'active', cause: null, week: null } as const
}

/** Keep settlement, correction, financial and renewal work available in closed competitions. */
export function taskAllowedAfterCompetition(sourceKey: string): boolean {
  return !/^(inactive-managers:|inactive-manager-mode-suggestion:|orphan-teams:|daily-waiver-game-day-conflict:|operational:(lineup|lineup-integrity|coverage|deadline):)/.test(sourceKey)
}
