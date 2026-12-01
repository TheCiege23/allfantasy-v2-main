import { prisma } from '@/lib/prisma'
import { startupTaxiRoundsForDraft } from './startupTaxiRounds'

type SessionLike = {
  draftModeLabel?: string | null
  rounds: number
  devyConfig?: unknown
  c2cConfig?: unknown
}

const configOn = (c: unknown) => Boolean(c && typeof c === 'object' && (c as { enabled?: unknown }).enabled === true)

/**
 * The taxi rounds of a league's draft (lib/taxi/startupTaxiRounds.ts), read from the league. Here, not in its
 * callers, so a format-agnostic path (draft finalization) asks "which rounds are taxi rounds" without branching on
 * the league's format itself. Never throws: an unreadable league has no taxi rounds.
 */
export async function loadStartupTaxiRounds(leagueId: string, session: SessionLike): Promise<number[]> {
  let league: { settings: unknown; leagueType: string | null; isDynasty: boolean | null; taxiSlots: number | null } | null = null
  try {
    league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, leagueType: true, isDynasty: true, taxiSlots: true } })
  } catch {
    return []
  }
  if (!league) return []
  return startupTaxiRoundsForDraft({
    settings: league.settings,
    leagueType: league.leagueType,
    isDynasty: league.isDynasty,
    taxiSlots: league.taxiSlots,
    draftModeLabel: session.draftModeLabel,
    rounds: session.rounds,
    collegeRoundsEnabled: configOn(session.devyConfig) || configOn(session.c2cConfig),
  })
}
