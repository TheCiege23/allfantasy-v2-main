'use client'

import { DraftBoard } from '@/components/draft/DraftBoard'
import type { DraftSessionSnapshot } from '@/lib/live-draft-engine/types'
import { FIXTURE_LEAGUE_ID, type FixtureDynastyPhase, type FixtureSport } from './fixtures'

/** Mirrors the live room wrapper with the DB-free snapshot. */
export default function DraftRoomFixtureHarnessClient({
  initialSnapshot,
  poolCount,
  auction = false,
  salaryCap = false,
  collegeLeague,
  linear = false,
  isCommissioner = false,
  sport = 'NFL',
  dynastyPhase,
}: {
  sport?: FixtureSport
  auction?: boolean
  salaryCap?: boolean
  /** A Devy or C2C startup auction (./auctionSidesFixture.ts). */
  collegeLeague?: 'devy' | 'c2c'
  /** `?draft=linear`: the same redraft room (a linear draft routes as snake), every round 1 → N. */
  linear?: boolean
  isCommissioner?: boolean
  dynastyPhase?: FixtureDynastyPhase
  initialSnapshot: DraftSessionSnapshot
  poolCount: number
}) {
  const isDynasty = Boolean(dynastyPhase || collegeLeague)
  return (
    <div
      className="min-h-screen bg-[radial-gradient(ellipse_100%_60%_at_50%_0%,rgba(34,211,238,0.08),transparent_50%)]"
      data-testid="e2e-draft-room-fixture"
    >
      <DraftBoard
        kind="live"
        draftId={FIXTURE_LEAGUE_ID}
        leagueId={FIXTURE_LEAGUE_ID}
        leagueName={collegeLeague ? (collegeLeague === 'c2c' ? 'Sample C2C League' : 'Sample Devy League') : isDynasty ? 'Sample Dynasty League' : auction ? 'Sample Auction League' : linear ? 'Sample Linear League' : 'Sample Snake League'}
        sport={sport}
        isDynasty={isDynasty}
        isCommissioner={isCommissioner}
        presentationVariant={auction || isDynasty ? 'default' : 'redraft_snake'}
        draftType={auction ? 'auction' : linear ? 'linear' : 'snake'}
        leagueType={collegeLeague ? collegeLeague : salaryCap ? 'salary_cap' : isDynasty ? 'dynasty' : 'redraft'}
        initialSnapshot={initialSnapshot}
        initialPoolReadiness={{ ready: true, entryCount: poolCount, source: 'db-cache', syncedAt: initialSnapshot.updatedAt }}
      />
    </div>
  )
}
