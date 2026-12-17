import { withApiUsage } from "@/lib/telemetry/usage"
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { validateRequestOrigin, forbiddenResponse } from '@/lib/api-auth'
import { requireLegacySleeperIdentity } from '@/lib/legacy/requireLegacySleeperIdentity'
import { evaluateAction, logGuardianIntervention } from '@/lib/analytics/decision-guardian'
import type { TradeActionInput, DropActionInput, FaabActionInput } from '@/lib/analytics/decision-guardian'

const tradeSchema = z.object({
  actionType: z.literal('trade'),
  sideAPlayers: z.array(z.string()),
  sideBPlayers: z.array(z.string()),
  sideAValues: z.array(z.number()).optional(),
  sideBValues: z.array(z.number()).optional(),
  tradeGrade: z.string().optional(),
  verdict: z.string().optional(),
  fairnessScore: z.number().optional(),
  netDelta: z.number().optional(),
  winProbShift: z.number().optional(),
  confidenceRisk: z.any().optional(),
  format: z.enum(['redraft', 'dynasty']).optional(),
  totalAssets: z.number().int().min(0).optional(),
})

const dropSchema = z.object({
  actionType: z.literal('player_drop'),
  playerToDrop: z.string(),
  playerToAdd: z.string().optional(),
  dropPlayerValue: z.number().optional(),
  addPlayerValue: z.number().optional(),
  aiRecommendedDrop: z.string().optional(),
  aiRecommendedDropValue: z.number().optional(),
  rosterContext: z.object({
    positionDepth: z.record(z.string(), z.number()).optional(),
    totalRosterValue: z.number().optional(),
  }).optional(),
})

const faabSchema = z.object({
  actionType: z.literal('faab_bid'),
  playerName: z.string(),
  userBidAmount: z.number(),
  aiRecommendedBid: z.number().optional(),
  playerValue: z.number().optional(),
  remainingBudget: z.number().optional(),
  totalBudget: z.number().optional(),
  weekNumber: z.number().optional(),
})

const requestSchema = z.object({
  action: z.discriminatedUnion('actionType', [tradeSchema, dropSchema, faabSchema]),
  userId: z.string().optional(),
  leagueId: z.string().optional(),
  logIntervention: z.boolean().optional(),
})

type TradeTier = 'YOU_WIN' | 'EVEN' | 'THEY_WIN'

function determineTradeTier(action: z.infer<typeof tradeSchema>): TradeTier {
  const verdict = (action.verdict || '').toLowerCase()
  const netDelta = action.netDelta ?? 0
  const grade = action.tradeGrade || ''

  if (verdict.includes('strongly favors a') || verdict.includes('you win')) return 'YOU_WIN'
  if (verdict.includes('strongly favors b') || verdict.includes('they win')) return 'THEY_WIN'
  if (verdict.includes('favors a')) return 'YOU_WIN'
  if (verdict.includes('favors b')) return 'THEY_WIN'

  if (netDelta >= 1500) return 'YOU_WIN'
  if (netDelta <= -1500) return 'THEY_WIN'
  if (netDelta >= 500) return 'YOU_WIN'
  if (netDelta <= -500) return 'THEY_WIN'

  const gradeChar = grade.replace(/[+-]/g, '')[0]
  if (gradeChar === 'A') return 'YOU_WIN'
  if (gradeChar === 'D' || gradeChar === 'F') return 'THEY_WIN'

  return 'EVEN'
}

/**
 * What to say about a trade, from which side its grade and value favour.
 *
 * This used to show an "Acceptance Probability" built from hand-picked numbers, a confidence badge that was that
 * same number again, and a "League Culture" factor that was really the trade's own grade. Nothing measured any of
 * it: we hold completed trades and almost no rejected ones, so no acceptance chance can be checked yet.
 */
export function describeTrade(tier: TradeTier, action: z.infer<typeof tradeSchema>) {
  const giving = action.sideAPlayers.join(', ')
  const getting = action.sideBPlayers.join(', ')
  if (tier === 'THEY_WIN') {
    return {
      title: "You're giving up more than you get",
      body: `${getting} may not replace the value of ${giving}${action.tradeGrade ? ` (graded ${action.tradeGrade})` : ''}.`,
      recommendedActionLabel: 'Adjust Trade',
    }
  }
  if (tier === 'YOU_WIN') {
    return {
      title: 'This could be a hard sell',
      body: `The deal favors your side, so the other manager may want more for ${getting}.`,
      recommendedActionLabel: 'Adjust Trade',
    }
  }
  return null
}

export const POST = withApiUsage({ endpoint: "/api/legacy/decision-guardian/evaluate", tool: "LegacyDecisionGuardianEvaluate" })(async (req: NextRequest) => {
  /*
   * The evaluation itself is a stateless computation over the action in the body, so it keeps
   * only the CSRF origin check. What was wrong was treating that check as authentication for
   * the WRITE below: `logIntervention` + `userId` recorded a GuardianIntervention under any
   * username the caller named, via `requireAuthOrOrigin` — which passes anonymous callers.
   */
  if (!validateRequestOrigin(req)) return forbiddenResponse('Invalid request origin')

  try {
    const body = await req.json()
    const parsed = requestSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request', details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const { action, leagueId, logIntervention } = parsed.data

    // Logging writes a row owned by `userId` — that needs a real identity, and the named user
    // must be the caller. The caller's value is only compared, never used as the key.
    let userId: string | undefined
    if (logIntervention && parsed.data.userId) {
      const gate = await requireLegacySleeperIdentity(req, {
        allowGuest: true,
        requestedUsername: parsed.data.userId,
      })
      if (!gate.ok) return gate.response
      userId = gate.identity.sleeperUsername
    }

    const evaluation = evaluateAction(action as TradeActionInput | DropActionInput | FaabActionInput)

    let described: ReturnType<typeof describeTrade> = null

    if (action.actionType === 'trade') {
      const tier = determineTradeTier(action)
      described = describeTrade(tier, action)
      const severe = evaluation.severity === 'high' || evaluation.severity === 'critical'
      const strongVerdict = evaluation.verdict === 'warn' || evaluation.verdict === 'danger'
      const losingDeal = tier === 'THEY_WIN' && evaluation.severity === 'medium'

      evaluation.shouldIntervene = evaluation.shouldIntervene && (severe || strongVerdict || losingDeal)
      if (!evaluation.shouldIntervene) described = null
    }

    const showModal = evaluation.shouldIntervene

    let interventionId: string | null = null

    if (logIntervention && userId && showModal) {
      try {
        const intervention = await logGuardianIntervention({
          userId,
          leagueId,
          actionType: action.actionType,
          evaluation,
          userAction: action as unknown as Record<string, unknown>,
          aiRecommendation: {
            recommendation: evaluation.aiRecommendation,
            riskFactors: evaluation.riskFactors,
            expectedValueLoss: evaluation.expectedValueLoss,
          },
        })
        interventionId = intervention.id
      } catch (err) {
        console.error('[GUARDIAN] Failed to log intervention:', err)
      }
    }

    return NextResponse.json({
      success: true,
      showModal,
      evaluation: {
        ...evaluation,
        ...described,
      },
      interventionId,
    })
  } catch (err: any) {
    console.error('[GUARDIAN] Evaluate error:', err)
    return NextResponse.json(
      { error: 'Guardian evaluation failed' },
      { status: 500 }
    )
  }
})
