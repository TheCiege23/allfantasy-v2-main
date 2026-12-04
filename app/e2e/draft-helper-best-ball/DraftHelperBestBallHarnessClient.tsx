'use client'

import { useSearchParams } from 'next/navigation'
import { DraftHelperPanel } from '@/components/app/draft-room/DraftHelperPanel'
import type { BestBallDraftNotes } from '@/lib/bestball/ai/draftAssistant'

const NOTES: Record<string, BestBallDraftNotes | null> = {
  early: { short: 'QB 1 of 2, RB 2 of 4, WR 1 of 5, TE 0 of 2, K 0 of 1', urgent: null },
  late: {
    short: 'TE 0 of 2, K 0 of 1',
    urgent: 'Only 2 picks left and no TE or K yet. Take a K now: Cole Ramsey is the top one left (ADP 152).',
  },
  met: { short: null, urgent: null },
  before: null,
}

/** Wrapped in `af-draft-dark` as the room shell (DraftRoomShell) is, so the room is dark in every mode, light included. */
export function DraftHelperBestBallHarnessClient() {
  const params = useSearchParams()
  const variant = params.get('variant') === 'default' ? 'default' : 'redraft_snake'
  const state = params.get('state') ?? 'early'
  const notes = NOTES[state] ?? null
  const late = state === 'late'
  return (
    <main className="af-draft-dark min-h-screen bg-[#050915] p-3 text-white sm:p-6" data-testid="draft-helper-best-ball-harness">
      <div className="mx-auto max-w-sm">
        <DraftHelperPanel
          presentationVariant={variant}
          loading={false}
          error={null}
          recommendation={{
            player: late ? { name: 'Cole Ramsey', position: 'K', team: 'BAL', adp: 152 } : { name: 'Atlas Runner', position: 'RB', team: 'NYJ', adp: 14.2 },
            reason: late ? 'Fills an empty lineup spot before the draft ends.' : 'Best value left once roster need is counted.',
            confidence: 78,
          }}
          alternatives={[{ player: { name: 'Blaze Catcher', position: 'WR', team: 'DAL' }, reason: 'Next best value at a needed position.', confidence: 72 }]}
          reachWarning={null}
          valueWarning={null}
          scarcityInsight={null}
          stackInsight={null}
          correlationInsight={null}
          formatInsight={null}
          byeNote={state === 'before' ? 'Bye week 9; you already have 2 players on that bye, so add coverage depth.' : null}
          bestBallNotes={notes}
          explanation=""
          evidence={[]}
          caveats={[]}
          uncertainty={null}
          sport="NFL"
          round={late ? 17 : 4}
          pick={late ? 6 : 6}
          leagueId="e2e-best-ball"
          leagueName="Spike Week Society"
          rosterSlots={['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'K']}
          onRefresh={() => {}}
          onPlayerClick={() => {}}
          userOnTheClock
          canCommitRecommendedPick
          onDraftRecommendedPlayer={() => {}}
          onQueueRecommendedPlayer={() => {}}
        />
      </div>
    </main>
  )
}
