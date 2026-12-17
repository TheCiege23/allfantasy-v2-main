/**
 * Post-draft recap service.
 * Deterministic recap cards + optional AI rewrite layer can consume this payload.
 */

import { sportDisplayName } from '@/lib/league-settings-hub/sportProfile'
import { buildPostDraftSummary } from './PostDraftAutomationService'
import { getDraftResults } from '@/lib/post-draft-manager-ranking'
import { bestBallRecapForLeague } from './bestBallRecapLoader'
import type { PostDraftRecapSections, TeamGradeExplanationEntry } from './types'

function ordinal(n: number): string {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  const mod10 = n % 10
  if (mod10 === 1) return `${n}st`
  if (mod10 === 2) return `${n}nd`
  if (mod10 === 3) return `${n}rd`
  return `${n}th`
}

function buildTeamGradeExplanations(leagueId: string, rankings: Awaited<ReturnType<typeof getDraftResults>>): TeamGradeExplanationEntry[] {
  if (!rankings?.managerRankings?.length) return []
  return rankings.managerRankings.map((entry) => {
    const valueDirection = rankings.draftType === 'auction'
      ? 'was graded on roster build only because nomination order does not measure auction value'
      : !entry.picks.some((pick) => pick.adpSource !== 'none')
      ? 'was graded on roster build only, because no ADP matched these picks'
      : entry.totalValueScore >= 10
        ? 'got more value against ADP than the league did'
        : entry.totalValueScore <= -10
          ? 'picked earlier than the league did relative to ADP'
          : 'matched the league for value against ADP'
    const best = entry.bestPick
    const reach = entry.worstReach
    const highlights = [
      best && `${best.playerName} fell ${best.valueScore} spots past ADP.`,
      reach && `${reach.playerName} went ${Math.abs(reach.valueScore)} spots before ADP.`,
    ].filter(Boolean).join(' ')
    return {
      rank: entry.rank,
      rosterId: entry.rosterId,
      displayName: entry.displayName,
      grade: entry.grade,
      score: entry.score,
      explanation: `${entry.displayName} finished ${ordinal(entry.rank)} with grade ${entry.grade}. The roster ${valueDirection}. ${highlights}`.trim(),
    }
  })
}

function buildStrategyRecap(
  pickCount: number,
  teamCount: number,
  byPosition: Record<string, number>,
  devyRounds: number[],
  c2cCollegeRounds: number[],
  draftType: string,
  hasKeeperOutcome: boolean
): string {
  const sortedPositions = Object.entries(byPosition).sort((a, b) => b[1] - a[1])
  const topPositions = sortedPositions.slice(0, 3).map(([position, count]) => `${position} (${count})`).join(', ')
  const earlyWindowSize = Math.min(pickCount, teamCount * 2)
  const earlyFocusThreshold = Math.max(2, Math.ceil(teamCount * 0.6))
  const earlyFocusPositions = sortedPositions
    .filter(([, count]) => count >= earlyFocusThreshold)
    .slice(0, 2)
    .map(([position]) => position)
  const earlyFocusLine =
    earlyFocusPositions.length > 0
      ? `Early board pressure concentrated on ${earlyFocusPositions.join(' and ')}.`
      : 'Early board pressure stayed balanced across positions.'
  const variantNotes: string[] = []
  if (draftType === 'auction') variantNotes.push('Auction budgets shaped pacing and nomination pressure.')
  if (hasKeeperOutcome) variantNotes.push('Keeper carryover influenced opening round pricing and scarcity.')
  if (devyRounds.length > 0) variantNotes.push(`Devy rounds (${devyRounds.join(', ')}) shifted long-term upside decisions.`)
  if (c2cCollegeRounds.length > 0) variantNotes.push(`C2C college rounds (${c2cCollegeRounds.join(', ')}) split immediate vs developmental value.`)
  return [
    `Top drafted positions were ${topPositions || 'balanced across the board'}.`,
    `First ${earlyWindowSize} picks established the league build trend.`,
    earlyFocusLine,
    ...variantNotes,
  ].join(' ')
}

export interface DeterministicPostDraftRecapPayload {
  leagueId: string
  leagueName: string | null
  sport: string
  sections: PostDraftRecapSections
}

export async function buildDeterministicPostDraftRecap(
  leagueId: string
): Promise<DeterministicPostDraftRecapPayload | null> {
  const summary = await buildPostDraftSummary(leagueId)
  if (!summary) return null
  // Best ball notes (audit item H): read beside the grades; null for every other league, and on any failure.
  const [draftResults, bestBallRecap] = await Promise.all([
    getDraftResults(leagueId).catch(() => null),
    bestBallRecapForLeague(
      leagueId,
      summary.teamResults.map((t) => ({
        rosterId: t.rosterId,
        displayName: t.displayName,
        picks: t.picks.map((p) => ({ playerName: p.playerName, position: p.position, team: p.team })),
      })),
    ),
  ])
  const gradeExplanations = buildTeamGradeExplanations(leagueId, draftResults)

  const bestPick = draftResults?.bestPickOfDraft
  const worstPick = draftResults?.worstReachOfDraft
  const bestWorstValueExplanation =
    bestPick || worstPick
      ? [
          bestPick
            ? `${bestPick.playerName} (#${bestPick.overall}) fell ${bestPick.valueScore.toFixed(1)} spots past ADP to ${bestPick.displayName ?? 'its manager'}.`
            : null,
          worstPick
            ? `${worstPick.playerName} (#${worstPick.overall}) went ${Math.abs(worstPick.valueScore).toFixed(1)} spots before ADP.`
            : null,
        ]
          .filter(Boolean)
          .join(' ')
      : !draftResults ? 'Draft grades are unavailable.'
      : draftResults.draftType === 'auction' ? 'Auction grades reflect roster build only.'
      : draftResults.managerRankings.some(m => m.picks.some(p => p.adpSource !== 'none'))
        ? 'Every matched pick was within three spots of ADP.'
        : 'No ADP matched these picks.'

  const topGrade = gradeExplanations[0]
  const chimmyDraftDebrief = [
    'Chimmy debrief:',
    topGrade
      ? `${topGrade.displayName} set the pace with a ${topGrade.grade} build.`
      : 'Draft grades are still syncing, but the board is finalized.',
    'Next step: review your bench-value spots and queue waiver contingency targets before Week 1 lock.',
  ].join(' ')

  const leagueNarrativeRecap = [
    // "a 13-round College Basketball draft", not "NCAAB" (2026-11-29: the recap now shows on the League page).
    `${summary.leagueName ?? 'League'} completed a ${summary.rounds}-round ${sportDisplayName(summary.sport) ?? summary.sport} draft with ${summary.pickCount} picks.`,
    `Draft format: ${summary.draftType}.`,
    `Position distribution: ${Object.entries(summary.byPosition)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([position, count]) => `${position} (${count})`)
      .join(', ')}.`,
  ].join(' ')

  const strategyRecap = buildStrategyRecap(
    summary.pickCount,
    summary.teamCount,
    summary.byPosition,
    summary.devyRounds ?? [],
    summary.c2cCollegeRounds ?? [],
    summary.draftType,
    Boolean(summary.keeperOutcome?.length)
  )

  return {
    leagueId: summary.leagueId,
    leagueName: summary.leagueName,
    sport: summary.sport,
    sections: {
      leagueNarrativeRecap,
      strategyRecap,
      bestWorstValueExplanation,
      chimmyDraftDebrief,
      teamGradeExplanations: gradeExplanations,
      ...(bestBallRecap ? { bestBallRecap } : {}),
    },
  }
}
