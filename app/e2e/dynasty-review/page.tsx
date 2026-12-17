import { notFound } from 'next/navigation'
import DynastyReviewHarnessClient, { type ReviewView } from './DynastyReviewHarnessClient'
import type { SampleStage } from './samples'

/**
 * DB-free render of a dynasty league's Matchup, Schedule and War Room tabs (owner's visual pass,
 * 2026-12-15). SAMPLE data only; production is refused here and by app/e2e/layout.tsx.
 *
 *   /e2e/dynasty-review                              Matchup: week 15, before kickoff
 *   /e2e/dynasty-review?view=schedule&stage=missed   both brackets, yours is consolation
 *   /e2e/dynasty-review?view=war-room&stage=playoffs the plan when you are in
 *
 * stage: missed | playoffs | bye | season | won. The league page's version of the same matchup is
 * /e2e/redraft-league/screens/matchups?sport=NFL&leagueType=dynasty&review=1.
 */
const VIEWS: ReviewView[] = ['matchup', 'schedule', 'war-room']
const STAGES: SampleStage[] = ['missed', 'playoffs', 'bye', 'season', 'won']

export default async function DynastyReviewHarnessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const sp = await searchParams
  const view = VIEWS.find((v) => v === sp.view) ?? 'matchup'
  const stage = STAGES.find((s) => s === sp.stage) ?? 'missed'
  return <DynastyReviewHarnessClient view={view} stage={stage} />
}
