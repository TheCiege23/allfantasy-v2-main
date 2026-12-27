/**
 * The yearly devy draft (Devy) or college draft (C2C): each year's new prospects, drafted after the rookie draft.
 *
 * A league's first season has a college draft (./startupCollegeDraft.ts). Until 2026-12-27 nothing opened another one, so
 * the "devy draft rounds" a commissioner set did nothing and every spot a promoted player left stayed empty for good.
 *
 * WHEN. In the transaction that completes a rookie draft, from a league's second season on. The season waits for this
 * draft the way it waits for the rookie draft: it starts when the draft ends, and week 1 finishes a draft nobody ran
 * (lib/redraft/offseason/finishRookieDraftAtKickoff.ts). The rookies join their teams at once (./followUpBoard.ts), so a
 * team can trade or drop one while this draft is still to come.
 *
 * WHO CAN BE PICKED. Any college player no team in the league holds (lib/devy/heldCollegePlayers.ts).
 *
 * It is a college draft like the startup one: same label, every round college-only. What marks it as a yearly one is the
 * year on its config (`annualSeason`), read by `yearlyCollegeDraftSeason`.
 *
 * Not for a league that drafts rookies and college players together (C2C's combined draft), nor for a sport whose players
 * are all college players. A commissioner who wants no yearly draft sets its rounds to 0.
 */
import type { DraftSession, Prisma } from '@prisma/client'
import { isC2CVariant } from '@/lib/c2c/campusLineup'
import { isDevyWorkspaceLeague } from '@/lib/devy/workspaceTab'
import { pickTimerRulesForNewDraft } from '@/lib/draft-order/pickTimer'
import { readRookieDraftCalendarSettings, rookieDraftAutoStartAt } from '@/lib/dynasty-core/rookieDraftCalendar'
import { nativeLeagueStatusPatch } from '@/lib/league/nativeLeagueStatus'
import type { SlotOrderEntry } from '@/lib/live-draft-engine/types'
import { contractedRosterIds } from '@/lib/redraft/offseason/dynastyContractionRecord'
import { collegeDraftRoundConfig, STARTUP_COLLEGE_DRAFT_LABEL, supportsSeparateStartupDrafts, yearlyCollegeDraftSeason } from './startupCollegeDraft'

/** `League.lifecycleMetadata` key: the yearly college draft the last rookie draft opened. */
export const YEARLY_COLLEGE_DRAFT_METADATA_KEY = 'yearlyCollegeDraftOpened'

export type YearlyCollegeDraftOpened = { seasonId: string; season: number; sessionId: string; format: 'devy' | 'c2c'; rounds: number; startsAt?: string }

/** What members call it. */
export const yearlyCollegeDraftName = (format: 'devy' | 'c2c') => (format === 'devy' ? 'devy draft' : 'college draft')

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

export function readYearlyCollegeDraftOpened(lifecycleMetadata: unknown): YearlyCollegeDraftOpened | null {
  const opened = record(record(lifecycleMetadata)[YEARLY_COLLEGE_DRAFT_METADATA_KEY])
  return typeof opened.sessionId === 'string' && typeof opened.seasonId === 'string' && typeof opened.season === 'number'
    ? (opened as unknown as YearlyCollegeDraftOpened)
    : null
}

/** The commissioner's rounds and order for the yearly draft, or null when the league holds none. */
async function yearlyDraftShape(tx: Prisma.TransactionClient, leagueId: string, format: 'devy' | 'c2c', sport: string) {
  if (format === 'devy') {
    const config = await tx.devyLeagueConfig.findUnique({ where: { leagueId }, select: { devyDraftRounds: true, devyDraftType: true } })
    return { rounds: config?.devyDraftRounds ?? (sport === 'NBA' ? 3 : 4), draftType: config?.devyDraftType }
  }
  const config = await tx.c2CLeagueConfig.findUnique({ where: { leagueId }, select: { collegeDraftRounds: true, collegeDraftType: true, mergedRookieCollegeDraft: true } })
  return config?.mergedRookieCollegeDraft ? null : { rounds: config?.collegeDraftRounds ?? 6, draftType: config?.collegeDraftType }
}

/**
 * Open it when `completed` is the rookie draft of a league that holds one. Returns the new draft's id, or null when this
 * is not that moment. Same order as the rookie draft, without the spots of teams that left the league.
 */
export async function openYearlyCollegeDraftInTransaction(
  tx: Prisma.TransactionClient,
  leagueId: string,
  completed: DraftSession,
  now: Date = new Date(),
): Promise<string | null> {
  if (String(completed.draftModeLabel ?? '').toLowerCase() !== 'rookie') return null
  const league = await tx.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, platform: true, leagueType: true, leagueVariant: true, settings: true, lifecycleState: true, lifecycleMetadata: true },
  })
  if (String(league?.platform ?? '').trim().toLowerCase() !== 'manual') return null
  const format = isDevyWorkspaceLeague(league) ? 'devy' : league?.leagueType === 'c2c' || isC2CVariant(league?.leagueVariant) ? 'c2c' : null
  if (!league || !format || !supportsSeparateStartupDrafts(format, league.sport)) return null

  // From the second season on: this rookie draft filled a season that follows a finished one.
  const [incoming, outgoing] = await tx.redraftSeason.findMany({
    where: { leagueId },
    orderBy: [{ createdAt: 'desc' }, { season: 'desc' }],
    take: 2,
    select: { id: true, season: true, status: true },
  })
  if (incoming?.status !== 'setup' || outgoing?.status !== 'complete') return null

  const shape = await yearlyDraftShape(tx, leagueId, format, String(league.sport))
  const rounds = Math.min(50, Math.round(Number(shape?.rounds)) || 0)
  if (rounds < 1) return null
  const held = await tx.draftSession.findMany({
    where: { leagueId, draftModeLabel: STARTUP_COLLEGE_DRAFT_LABEL },
    select: { draftModeLabel: true, devyConfig: true, c2cConfig: true },
  })
  if (held.some((draft) => yearlyCollegeDraftSeason(draft) === incoming.season)) return null

  const gone = contractedRosterIds(league.settings)
  const slotOrder = (Array.isArray(completed.slotOrder) ? (completed.slotOrder as unknown as SlotOrderEntry[]) : [])
    .filter((entry) => !gone.has(entry.rosterId))
    .map((entry, i) => ({ ...entry, slot: i + 1 }))
  const restrict = collegeDraftRoundConfig(format, rounds, { annualSeason: incoming.season })
  const created = await tx.draftSession.create({
    data: {
      leagueId,
      sportType: completed.sportType,
      status: 'pre_draft',
      sessionKind: 'live',
      draftModeLabel: STARTUP_COLLEGE_DRAFT_LABEL,
      draftType: shape?.draftType === 'snake' ? 'snake' : 'linear',
      rounds,
      teamCount: slotOrder.length || completed.teamCount,
      slotOrder: slotOrder as unknown as Prisma.InputJsonValue,
      timerSeconds: completed.timerSeconds,
      timerRules: pickTimerRulesForNewDraft(league.settings, completed.timerRules, rounds) as unknown as Prisma.InputJsonValue,
      aiAutoPick: completed.aiAutoPick,
      cpuAutoPick: completed.cpuAutoPick,
      alphabeticalSort: completed.alphabeticalSort,
      onClockTradeTimerBehavior: completed.onClockTradeTimerBehavior,
      inDraftPlayerTradesEnabled: completed.inDraftPlayerTradesEnabled,
      customRankingsEnabled: completed.customRankingsEnabled,
      ...(restrict.devyConfig ? { devyConfig: restrict.devyConfig as Prisma.InputJsonValue } : {}),
      ...(restrict.c2cConfig ? { c2cConfig: restrict.c2cConfig as Prisma.InputJsonValue } : {}),
    },
    select: { id: true },
  })

  /*
   * The stored draft date was the rookie draft's. Left in place it would start this draft the minute it opened, with
   * nobody there. A commissioner who has drafts start by themselves N days after they open gets the same for this one.
   */
  const days = readRookieDraftCalendarSettings(league.settings).autoStartDays
  const startsAt = days ? rookieDraftAutoStartAt(now, days) : null
  await tx.leagueSettings.updateMany({ where: { leagueId }, data: startsAt ? { draftDateUtc: startsAt, autostart: true } : { draftDateUtc: null } })

  // Back to `pre_draft`, as for any new draft: its settings can be edited, and the league can trade until it starts.
  const opened: YearlyCollegeDraftOpened = {
    seasonId: incoming.id, season: incoming.season, sessionId: created.id, format, rounds,
    ...(startsAt ? { startsAt: startsAt.toISOString() } : {}),
  }
  await tx.league.update({
    where: { id: leagueId },
    data: {
      lifecycleState: 'pre_draft',
      ...nativeLeagueStatusPatch(league.platform, 'pre_draft'),
      lifecycleMetadata: {
        ...record(league.lifecycleMetadata),
        lastTransitionAt: now.toISOString(),
        lastTransitionFrom: league.lifecycleState,
        [YEARLY_COLLEGE_DRAFT_METADATA_KEY]: opened,
      } as unknown as Prisma.InputJsonValue,
    },
  })
  return created.id
}
