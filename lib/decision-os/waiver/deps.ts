/**
 * Decision OS — production dependency wiring for `manager.waiver.claim` (Slice 2).
 *
 * The ONLY place the real engines are referenced for the production path. The decision layer never
 * imports these directly (architecture rule) — they are injected here. Tests use fakes instead, so
 * this file is never exercised by unit tests.
 */
import { reviewClaim } from './claimReview'
import type { WaiverPool } from './pool'
import { runWaiverAIService } from '@/lib/waiver-ai-engine'
import { assertWaiverClaimEligibility } from '@/lib/waiver-wire/transaction-eligibility'
import type { WaiverAIServiceOutput } from '@/lib/waiver-ai-engine'
import type { WaiverWorldFacts } from './loader'
import type { WaiverDecisionDeps } from './decision'
import type { WaiverRuleDeps } from './rules'
import type { WaiverCalibration } from './calibration'

function newId(): string {
  return (
    (globalThis.crypto?.randomUUID?.() as string | undefined) ??
    `dec_${Date.now()}_${Math.random().toString(36).slice(2)}`
  )
}

/**
 * Wire the canonical eligibility gate (assertWaiverClaimEligibility — THROWS, does prisma) into the
 * Rule Framework, closed over the loaded league/roster. Read-only. Never rewritten.
 */
export function buildProductionWaiverRuleDeps(facts: WaiverWorldFacts): WaiverRuleDeps {
  return {
    assertEligibility: async (claim) => {
      await assertWaiverClaimEligibility({
        leagueId: facts.leagueId,
        rosterId: facts.rosterId,
        addPlayerId: claim.addPlayerId,
        dropPlayerId: claim.dropPlayerId,
        faabBid: claim.faabBid,
      })
    },
    // validateCanonical seam (second validator for parity) is wired in a later step — composed,
    // never retired. Left undefined here so the active gate stays primary-only.
  }
}

/**
 * Production decision deps. In SHADOW the recommender is fed the already-computed legacy engine
 * output (`memo`) so parity proves wrapper fidelity (the recommender is wrapped, not recomputed).
 * For a non-shadow live run, pass the real recommender instead.
 */
export function buildProductionWaiverDecisionDeps(facts: WaiverWorldFacts, memo: WaiverAIServiceOutput): WaiverDecisionDeps {
  return {
    recommend: async () => memo, // wrap-fidelity: reuse the legacy engine output, no second run
    ruleDeps: buildProductionWaiverRuleDeps(facts),
    newId,
  }
}

/** The real recommender, for a future live (non-shadow) run. Exposed but unused in Slice 2 shadow. */
export function productionWaiverRecommend(): WaiverDecisionDeps['recommend'] {
  return runWaiverAIService
}

/**
 * LIVE decision deps — the recommender actually RUNS instead of replaying a legacy memo.
 *
 * 🛑 THIS EXISTS BECAUSE THE SHADOW BUILDER CANNOT BE REUSED FOR A LIVE RUN, and the reason is
 * worth stating rather than rediscovering. `buildProductionWaiverDecisionDeps` requires a
 * `WaiverAIServiceOutput` memo purely to hand straight back from `recommend`. A caller with no
 * legacy output would have to FABRICATE one — inventing `ScoredWaiverTarget` dimensions, drivers
 * and composite scores it does not have — to satisfy a parameter it never wanted. That is the same
 * class of mistake as manufacturing agreement out of missing data, and this repo already refuses it
 * elsewhere.
 *
 * ⚠ `newId` stays module-private. Exporting it to let callers assemble deps by hand is how a second
 * spelling of "how a waiver decision is constructed" gets created.
 */
export function buildLiveWaiverDecisionDeps(facts: WaiverWorldFacts, calibration: WaiverCalibration | null = null, pool?: WaiverPool, userId?: string): WaiverDecisionDeps {
  return {
    recommend: productionWaiverRecommend(),
    review: pool && userId ? async top => {
      const { leagueId, rosterId } = facts
      const { prisma } = await import('@/lib/prisma')
      return reviewClaim(facts, pool, top, {
        pending: async () => {
          const { resolveActingRoster } = await import('@/lib/league/viewerTeams')
          const acting = await resolveActingRoster(leagueId, userId, rosterId)
          if (!acting.ok || acting.rosterId !== rosterId) throw new Error('Roster unavailable')
          return prisma.waiverClaim.findMany({
            where: { leagueId, rosterId, status: 'pending' },
            select: { addPlayerId: true, dropPlayerId: true, faabBid: true, status: true },
          })
        },
        check: async claim => {
          const { checkClaimSubmission } = await import('@/lib/waiver-wire/claim-service')
          const checked = await checkClaimSubmission(leagueId, rosterId, claim)
          if (checked.waiverType !== facts.settings.normalizedWaiverType) {
            throw new Error('Waiver settings changed. Refresh the league before submitting.')
          }
        },
      })
    } : undefined,
    ruleDeps: buildProductionWaiverRuleDeps(facts),
    newId,
    // The engine's graded record for this league, when the ledger can measure it (calibrationStore.ts).
    calibration,
  }
}
