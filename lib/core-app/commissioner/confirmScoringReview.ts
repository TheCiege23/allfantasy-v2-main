import 'server-only'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct, commissionerAccess } from '@/lib/league/commissionerAccess'
import { decideSettingsEdit } from '@/lib/league/settingsLifecycleGate'
import { userHasAdvancedScoring } from '@/lib/league/applySportScoring'
import { loadReview } from './readScoringPreview'
import { scoringInUse } from './scoringReceipts'
import { reviewAction } from './scoringReviewVersion'

const common = { version: z.string().regex(/^[a-f0-9]{64}$/), confirmed: z.literal(true) }
const decision = z.discriminatedUnion('choice', [
  z.object({ ...common, choice: z.literal('cancel'), proposalId: z.string().regex(/^score-review-[a-f0-9]{64}$/) }).strict(),
  z.object({ ...common, choice: z.literal('keep') }).strict(),
  z.object({ ...common, choice: z.literal('defer') }).strict(),
  z.object({ ...common, choice: z.literal('propose'), week: z.number().int().min(1).max(18),
    confirmMidSeasonChange: z.literal(true) }).strict(),
])

const stale = { status: 409, code: 'stale' } as const
const denied = { status: 403, code: 'denied' } as const

// A review records intent only. It must never call the rule writer, publish an
// announcement, or cause any resolver to apply future scoring automatically.
export async function confirmScoringReview(leagueId: string, userId: string, body: unknown) {
  const parsed = decision.safeParse(body)
  if (!parsed.success) return { status: 400, code: 'invalid' }
  const input = parsed.data
  if (!await canCommissionerAct(leagueId, userId, 'scoring')) return denied
  if (input.choice === 'propose') {
    const gate = await decideSettingsEdit(leagueId, userId, 'scoring', input)
    if (!gate.ok) return { status: gate.status, code: 'unavailable' }
    if (!await userHasAdvancedScoring(userId)) return { status: 403, code: 'premium' }
  }
  try {
    return await prisma.$transaction(async tx => {
      const access = await commissionerAccess(leagueId, userId, 'scoring', tx)
      if (!access.ok) return denied
      const view = await loadReview(tx, leagueId)
      if (!view?.rows.length || view.version !== input.version) return stale
      if (input.choice === 'cancel') {
        if (view.choice !== 'propose' || input.proposalId !== view.cancelId) return stale
      } else if (view.choice === input.choice || view.choice === 'propose') return stale
      const week = input.choice === 'propose' ? input.week : input.choice === 'cancel' ? view.proposedWeek : null
      const date = view.dates.find(d => d.week === week)
      if (input.choice === 'propose' && view.window &&
        await scoringInUse(tx, leagueId, view.season, input.week, view.window.through)) return stale
      if ((input.choice === 'cancel' || input.choice === 'propose') &&
        (view.locked || !date || Date.parse(date.kickoff) <= Date.now())) return stale

      // Exactly one successor per reviewed version, even when two commissioners
      // submit different choices at once. A conflicting insert rolls back.
      const log = await tx.leagueAuditLog.create({
        data: {
          id: 'score-review-' + input.version, leagueId, userId,
          actionType: reviewAction, entityType: 'nfl_scoring', entityId: view.rules,
          metadata: {
            ...(input.choice === 'cancel' ? { proposalId: input.proposalId } : {}),
            choice: input.choice, scope: view.scope, season: view.season,
            week: date?.week ?? null, kickoff: date?.kickoff ?? null,
            through: date ? view.window?.through ?? null : null,
            teams: view.teams.map(team => team.id),
            differences: view.rows.map(({ field, effective, stored }) => ({ field, effective, stored })),
          },
        },
        select: { id: true },
      })
      return { status: 200, code: 'recorded', id: log.id }
    }, { isolationLevel: 'Serializable', timeout: 10000 })
  } catch (err) {
    const code = (err as { code?: string })?.code
    if (code === 'P2002' || code === 'P2034') return stale
    throw err
  }
}
