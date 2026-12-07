'use client'

import { DraftBoard } from '@/components/draft/DraftBoard'
import type { DraftSessionSnapshot } from '@/lib/live-draft-engine/types'
import { FIXTURE_LEAGUE_ID, type FixtureSport } from './fixtures'

/** Mirrors /drafts/[draftId]'s wrapper for a redraft snake room, with the fixture snapshot. */
export default function DraftRoomFixtureHarnessClient({
  initialSnapshot,
  poolCount,
  auction = false,
  linear = false,
  isCommissioner = false,
  sport = 'NFL',
  dynasty = false,
}: {
  sport?: FixtureSport
  dynasty?: boolean
  auction?: boolean
  /** `?draft=linear`: the same redraft room (a linear draft routes as snake), every round 1 → N. */
  linear?: boolean
  isCommissioner?: boolean
  initialSnapshot: DraftSessionSnapshot
  poolCount: number
}) {
  return (
    <div
      className="min-h-screen bg-[radial-gradient(ellipse_100%_60%_at_50%_0%,rgba(34,211,238,0.08),transparent_50%)]"
      data-testid="e2e-draft-room-fixture"
    >
      <DraftBoard
        kind="live"
        draftId={FIXTURE_LEAGUE_ID}
        leagueId={FIXTURE_LEAGUE_ID}
        leagueName={dynasty ? 'Sample Dynasty League' : auction ? 'Sample Auction League' : linear ? 'Sample Linear League' : 'Sample Snake League'}
        sport={sport}
        isDynasty={dynasty}
        isCommissioner={isCommissioner}
        presentationVariant={auction || dynasty ? 'default' : 'redraft_snake'}
        draftType={auction ? 'auction' : linear ? 'linear' : 'snake'}
        leagueType={dynasty ? 'dynasty' : 'redraft'}
        initialSnapshot={initialSnapshot}
        initialPoolReadiness={{ ready: true, entryCount: poolCount, source: 'db-cache', syncedAt: initialSnapshot.updatedAt }}
      />
    </div>
  )
}
