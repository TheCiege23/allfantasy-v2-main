import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'
import { leftOutRulesNote } from './leftOutRulesNote'
import { describeScoringDifferences } from './scoringNotes'

/**
 * What a league's scoring does to the numbers on screen, in sentences. `describeScoringDifferences` compares with standard
 * PPR football, and an NBA rulebook trips it: a flagrant foul (`ff`) read as a forced fumble, so the league was told it
 * scores defensive players. An NBA league gets the one note that is about it: the rules its numbers leave out.
 */
export function leagueScoringNotes(
  league: { sport: string | null | undefined; settings: unknown; platform?: string | null },
  scoring: Record<string, unknown> | null,
): string[] {
  if (String(league.sport ?? '').trim().toUpperCase() !== 'NBA') return describeScoringDifferences(scoring)
  const note = leftOutRulesNote(resolveLeagueScoringRules({ sport: 'NBA', settings: league.settings, platform: league.platform })?.rulesLeftOut)
  return note ? [note] : []
}
