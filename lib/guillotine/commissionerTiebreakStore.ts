import { prisma } from '@/lib/prisma'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import {
  COMMISSIONER_TIEBREAKS_KEY,
  decisionDeadline,
  readCommissionerTiebreak,
  tiebreakReminderDue,
  type CommissionerTiebreakEntry,
} from './commissionerTiebreak'
import { easternClock } from './chopClaimRoute'
import { tiebreakLabel } from './guillotineRules'

/**
 * Storage and alerts for "Commissioner decides" (./commissionerTiebreak.ts holds the rules).
 *
 * Every write touches ONE key of `League.settings.guillotine_commissioner_tiebreaks` with `jsonb_set`, so a
 * concurrent settings save is never clobbered. The parent object is made first: `jsonb_set` creates only the last
 * key of a path.
 */

export const AWAITING_COMMISSIONER_TIEBREAK_REASON = 'awaiting commissioner tiebreak'

async function writeEntry(leagueId: string, key: string, entry: CommissionerTiebreakEntry): Promise<void> {
  await prisma.$executeRaw`
    UPDATE leagues SET settings = jsonb_set(
      jsonb_set(CASE WHEN jsonb_typeof(settings) = 'object' THEN settings ELSE '{}'::jsonb END, ARRAY[${COMMISSIONER_TIEBREAKS_KEY}]::text[],
        COALESCE(CASE WHEN jsonb_typeof(settings) = 'object' AND jsonb_typeof(settings -> ${COMMISSIONER_TIEBREAKS_KEY}) = 'object' THEN settings -> ${COMMISSIONER_TIEBREAKS_KEY} END, '{}'::jsonb)),
      ARRAY[${COMMISSIONER_TIEBREAKS_KEY}, ${key}]::text[], ${JSON.stringify(entry)}::jsonb)
    WHERE id = ${leagueId}`
}

/** The league owner and the source platform's head commissioner (lib/commissioner/permissions.ts). */
export async function commissionerUserIds(leagueId: string, ownerId: string | null | undefined): Promise<string[]> {
  const heads = await prisma.leagueTeam.findMany({
    where: { leagueId, isCommissioner: true, role: { not: 'viewer' }, claimedByUserId: { not: null } },
    select: { claimedByUserId: true },
  })
  return [...new Set([ownerId, ...heads.map((t) => t.claimedByUserId)].filter((id): id is string => typeof id === 'string' && id.length > 0))]
}

/**
 * Hold this week's chop for the commissioner: store the tie (once — a later run that sees a different tie updates
 * the teams but keeps the original clock), ask the commissioner once, and remind them once when the window is about to
 * close. Never throws: a failed write or alert must not stop the score sync, and the chop simply asks again on its
 * next run.
 */
export async function holdChopForCommissioner(args: {
  leagueId: string
  key: string
  week: number
  existing: CommissionerTiebreakEntry | null
  tiedRosterIds: string[]
  needed: number
  now: Date
}): Promise<void> {
  const { leagueId, key, existing, now } = args
  try {
    const entry: CommissionerTiebreakEntry = {
      ...(existing ?? {}),
      tiedRosterIds: args.tiedRosterIds,
      needed: args.needed,
      requestedAt: existing?.requestedAt ?? now.toISOString(),
    }
    const changed = !existing || existing.needed !== entry.needed || existing.tiedRosterIds.join('|') !== entry.tiedRosterIds.join('|')
    if (changed) await writeEntry(leagueId, key, entry)
    const reminder = tiebreakReminderDue(entry, now)
    if (entry.notifiedAt && !reminder) return

    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { name: true, userId: true } })
    const userIds = await commissionerUserIds(leagueId, league?.userId)
    if (userIds.length) {
      const leagueName = league?.name?.trim() || 'your league'
      const teams = entry.tiedRosterIds.length
      const deadline = easternClock(decisionDeadline(entry))
      await dispatchNotification({
        userIds,
        category: 'commissioner_alerts',
        type: 'guillotine_commissioner_tiebreak',
        title: reminder ? `Time is running out to pick the chop in ${leagueName}` : `You decide this week's chop in ${leagueName}`,
        body: `${teams} teams are ${reminder ? 'still ' : ''}tied for the chop in week ${args.week}. Pick who goes by ${deadline}, or your league's next tiebreak rule decides.`,
        actionHref: `/league/${leagueId}/guillotine-tiebreak`,
        actionLabel: 'Decide the chop',
        leagueId,
        meta: { week: args.week, key, tiedRosterIds: entry.tiedRosterIds, needed: entry.needed },
        // High: this is time-boxed, so it may reach a commissioner who opted in to texts.
        severity: 'high',
        dedupePrefix: `guillotine-tiebreak${reminder ? '-reminder' : ''}:${leagueId}:${key}`,
      })
    }
    await writeEntry(leagueId, key, { ...entry, ...(reminder ? { remindedAt: now.toISOString() } : { notifiedAt: now.toISOString() }) })
  } catch (error) {
    console.warn('[guillotine] commissioner tiebreak hold could not be recorded; the next run asks again', {
      leagueId,
      key,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * The window closed with no pick and the next rule made the chop: tell the commissioner once who went and why. Never
 * throws — the chop is already recorded.
 */
export async function noteCommissionerTiebreakLapsed(args: {
  leagueId: string
  key: string
  week: number
  entry: CommissionerTiebreakEntry
  stepUsed: string | null
  periodWeeks?: number
  choppedNames: string[]
  now: Date
}): Promise<void> {
  const { leagueId, key, entry, now } = args
  if (entry.lapsedNoticeAt) return
  try {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { name: true, userId: true } })
    const userIds = await commissionerUserIds(leagueId, league?.userId)
    if (userIds.length) {
      const leagueName = league?.name?.trim() || 'your league'
      const rule = args.stepUsed ? ` (${tiebreakLabel(args.stepUsed, args.periodWeeks)})` : ''
      const gone = args.choppedNames.length ? ` ${args.choppedNames.join(', ')} ${args.choppedNames.length === 1 ? 'was' : 'were'} chopped.` : ''
      await dispatchNotification({
        userIds,
        category: 'commissioner_alerts',
        type: 'guillotine_commissioner_tiebreak_lapsed',
        title: `The week ${args.week} tie in ${leagueName} was decided without you`,
        body: `The 12 hours to pick ran out, so your league's next tiebreak rule decided it${rule}.${gone}`,
        actionHref: `/league/${leagueId}/guillotine-tiebreak`,
        actionLabel: 'See the tie',
        leagueId,
        meta: { week: args.week, key, tiebreakStepUsed: args.stepUsed },
        severity: 'medium',
        dedupePrefix: `guillotine-tiebreak-lapsed:${leagueId}:${key}`,
      })
    }
    await writeEntry(leagueId, key, { ...entry, lapsedNoticeAt: now.toISOString() })
  } catch (error) {
    console.warn('[guillotine] lapsed commissioner tiebreak could not be announced', {
      leagueId,
      key,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * Save the commissioner's pick under the league row's lock, so two commissioners (or a double tap) cannot both
 * decide. `check` re-validates against the entry as it is NOW, inside the lock.
 */
type Refusal = { ok: false; error: string; status: number }

export async function saveCommissionerDecision(args: {
  leagueId: string
  key: string
  userId: string
  now: Date
  check: (entry: CommissionerTiebreakEntry | null) => { ok: true; rosterIds: string[] } | Refusal
}): Promise<{ ok: true; entry: CommissionerTiebreakEntry } | Refusal> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ settings: unknown }>>`SELECT settings FROM leagues WHERE id = ${args.leagueId} FOR UPDATE`
    const entry = readCommissionerTiebreak(rows[0]?.settings, args.key)
    const verdict = args.check(entry)
    if (!verdict.ok) return verdict
    const decided: CommissionerTiebreakEntry = {
      ...entry!,
      decidedRosterIds: verdict.rosterIds,
      decidedAt: args.now.toISOString(),
      decidedBy: args.userId,
    }
    await tx.$executeRaw`
      UPDATE leagues SET settings = jsonb_set(settings, ARRAY[${COMMISSIONER_TIEBREAKS_KEY}, ${args.key}]::text[], ${JSON.stringify(decided)}::jsonb)
      WHERE id = ${args.leagueId}`
    await tx.leagueAuditLog.create({
      data: {
        leagueId: args.leagueId,
        userId: args.userId,
        actionType: 'guillotine_tiebreak_decided',
        entityType: 'league',
        entityId: args.leagueId,
        metadata: { key: args.key },
        afterState: { tiedRosterIds: decided.tiedRosterIds, choppedRosterIds: decided.decidedRosterIds },
      },
    })
    return { ok: true as const, entry: decided }
  })
}
