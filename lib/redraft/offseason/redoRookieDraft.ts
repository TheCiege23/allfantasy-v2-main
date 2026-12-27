/**
 * REDOING A ROOKIE DRAFT THAT HAS NOT STARTED, so a dynasty league can still change its team count
 * (owner, 2026-12-02: "do both" — the second of the two limits on ./dynastyExpansion.ts and ./dynastyContraction.ts).
 *
 * The rookie draft seats every team when it is created, and every league's opens itself on its calendar date
 * (openRookieDraftsOnCalendar.ts), so the offseason window for changing the team count used to close on its own.
 * Now, while next season's rookie draft has not started and no pick is on its board, a team count change undoes it
 * and creates it again for the new teams:
 *
 *   undo     the future-pick rows it consumed go back to active, and the forfeits it tagged are untagged (both are
 *            exactly what `consumeNativeFuturePicksForDraft` wrote); the draft session is deleted (its own rows go
 *            with it); the league goes back to the lifecycle state the draft moved it from.
 *   redo     `createNextLeagueDraft` again, right after the change — for a removal, once its dispersal draft is
 *            over (the removal's record carries `recreateDraft`).
 *
 * Refused, with the reason, when it cannot be undone cleanly:
 *   - the draft has started, or a pick is on its board;
 *   - it settled a protected or conditional pick (pickTermsService.ts), whose outcome is recorded on the trade's
 *     terms and may have moved next season's pick;
 *   - it is an auction, whose budgets and nominations are its own;
 *   - more than one draft was created since the championship.
 */
import type { Prisma } from '@prisma/client'
import { readPickTermsRecords } from '@/lib/league-trade-engine/pickTerms'
import { parseInventoryPickId } from '@/lib/league-trade-engine/nativeFuturePicks'
import { nativeLeagueStatusPatch } from '@/lib/league/nativeLeagueStatus'
import { yearlyCollegeDraftSeason } from '@/lib/draft-defaults/startupCollegeDraft'

const NOT_STARTED = ['pre_draft', 'configuring', 'configured']

type Db = Pick<Prisma.TransactionClient, 'draftSession' | 'draftPick' | 'futureDraftPick' | 'league'>

export type RookieDraftRedo = { ok: true; sessionId: string } | { ok: false; reason: string }

/** Whether the drafts created since `since` (the setup season's creation) can be undone. Reads only. */
export async function rookieDraftRedoCheck(db: Db, input: { leagueId: string; since: Date; season: number; settings: unknown }): Promise<RookieDraftRedo | null> {
  const sessions = await db.draftSession.findMany({
    where: { leagueId: input.leagueId, createdAt: { gte: input.since } },
    select: { id: true, status: true, draftType: true, draftModeLabel: true, devyConfig: true, c2cConfig: true },
  })
  if (!sessions.length) return null
  const refuse = (why: string): RookieDraftRedo => ({ ok: false, reason: `Next season’s rookie draft ${why}, so the team count can no longer change this offseason.` })
  // The yearly devy draft opens when the rookie draft ends.
  if (sessions.some((s) => yearlyCollegeDraftSeason(s) !== null)) return refuse('is over')
  if (sessions.length > 1) return refuse('has been created more than once')
  const session = sessions[0]!
  if (!NOT_STARTED.includes(session.status)) return refuse('has started')
  if (session.draftType === 'auction') return refuse('is an auction')
  if ((await db.draftPick.count({ where: { sessionId: session.id } })) > 0) return refuse('already has a pick on its board')
  const settled = Object.entries(readPickTermsRecords(input.settings)).some(
    ([pickId, rec]) => rec.result != null && parseInventoryPickId(pickId)?.season === input.season,
  )
  if (settled) return refuse('settled a protected or conditional pick')
  return { ok: true, sessionId: session.id }
}

/** Undo a not-started rookie draft (see the header). Call inside the team count change's transaction. */
export async function undoRookieDraft(tx: Db, input: { leagueId: string; sessionId: string }): Promise<void> {
  await tx.futureDraftPick.updateMany({
    where: { leagueId: input.leagueId, usedInDraftSessionId: input.sessionId, status: 'used' },
    data: { status: 'active', usedInDraftSessionId: null, usedAt: null },
  })
  await tx.futureDraftPick.updateMany({
    where: { leagueId: input.leagueId, usedInDraftSessionId: input.sessionId, status: 'forfeited' },
    data: { usedInDraftSessionId: null },
  })
  await tx.draftSession.delete({ where: { id: input.sessionId } })

  const league = await tx.league.findUnique({ where: { id: input.leagueId }, select: { platform: true, lifecycleState: true, lifecycleMetadata: true } })
  const meta = league?.lifecycleMetadata && typeof league.lifecycleMetadata === 'object' && !Array.isArray(league.lifecycleMetadata)
    ? { ...(league.lifecycleMetadata as Record<string, unknown>) }
    : {}
  if (meta.nextDraftCreated === input.sessionId && typeof meta.lastTransitionFrom === 'string' && league?.lifecycleState === 'pre_draft') {
    const back = meta.lastTransitionFrom
    delete meta.nextDraftCreated
    await tx.league.update({
      where: { id: input.leagueId },
      data: {
        lifecycleState: back as never,
        ...nativeLeagueStatusPatch(league.platform, back),
        lifecycleMetadata: { ...meta, lastTransitionAt: new Date().toISOString(), lastTransitionFrom: 'pre_draft' } as Prisma.InputJsonValue,
      },
    })
  }
}

/** Create next season's rookie draft again after a team count change. Never throws; says why when it could not. */
export async function recreateRookieDraft(leagueId: string, actorUserId: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const out = await createNextLeagueDraft(leagueId, actorUserId)
    return out.ok ? { ok: true } : { ok: false, message: out.message }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
}
