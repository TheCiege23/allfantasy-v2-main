import 'server-only'

import { prisma } from '@/lib/prisma'
import { OPEN_DRAFT_SESSION_STATUSES, CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { ANNUAL_C2C_DRAFT, annualC2CDraftSeason } from '@/lib/live-draft-engine/annualC2CDraft'
import { reversalRoundFrom, slotForRoundPick } from '@/lib/draft-order/pickOrder'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'

type Pick = Extract<TradeAssetInput, { kind: 'pick' }>

export function savedSpecialtyDraftSlot(pick: Pick, draft: {
  year: number; teams: number; rounds: number; order: ReadonlyMap<string, number>; snake: boolean; reversalRound: number | null
} | null): Pick {
  if (!draft || draft.year !== pick.year || pick.round < 1 || pick.round > draft.rounds ||
    pick.overall != null || pick.roundPick != null || !pick.originalRosterId) return pick
  const seat = draft.order.get(pick.originalRosterId)
  if (!seat) return pick
  const roundPick = slotForRoundPick(pick.round, seat, draft.teams, draft)
  return { ...pick, roundPick }
}

export function completeSpecialtyDraftOrder(raw: unknown, teams: number): Map<string, number> {
  if (!Array.isArray(raw) || !Number.isInteger(teams) || teams < 2 || raw.length !== teams) return new Map()
  const slots = new Set<number>()
  const order = new Map<string, number>()
  for (const row of raw) {
    if (!row || typeof row !== 'object' || typeof row.rosterId !== 'string' || !row.rosterId.trim() ||
      !Number.isInteger(row.slot) || row.slot < 1 || row.slot > teams || slots.has(row.slot) || order.has(row.rosterId)) return new Map()
    slots.add(row.slot)
    order.set(row.rosterId, row.slot)
  }
  return order
}

export async function readOpenAnnualC2CDraft(leagueId: string) {
  const draft = await prisma.draftSession.findFirst({
    where: { leagueId, sessionKind: 'live', status: { in: [...OPEN_DRAFT_SESSION_STATUSES] }, draftModeLabel: ANNUAL_C2C_DRAFT },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { draftModeLabel: true, c2cConfig: true, rounds: true, teamCount: true, draftType: true, slotOrder: true,
      reversalRound: true, thirdRoundReversal: true },
  })
  const year = annualC2CDraftSeason(draft)
  return draft && year != null ? { year, rounds: draft.rounds, teams: draft.teamCount,
    order: draft.draftType === 'snake' || draft.draftType === 'linear' ? completeSpecialtyDraftOrder(draft.slotOrder, draft.teamCount) : new Map<string, number>(),
    snake: draft.draftType === 'snake', reversalRound: reversalRoundFrom(draft),
  } : null
}

/** A devy phase must actually carry its own year and order before a named franchise gives us a slot. */
export async function readOpenDevyDraft(leagueId: string) {
  const candidates = await prisma.draftSession.findMany({
    where: { leagueId, sessionKind: 'live', status: { in: [...OPEN_DRAFT_SESSION_STATUSES] },
      devyConfig: { path: ['phase'], equals: 'devy' } },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { devyConfig: true, rounds: true, teamCount: true, draftType: true, slotOrder: true,
      reversalRound: true, thirdRoundReversal: true },
    take: 8,
  })
  return candidates.flatMap((draft) => {
    const config = draft.devyConfig as { year?: unknown } | null
    const year = config?.year
    if (typeof year !== 'number' || !Number.isInteger(year) || year < 1990 || year > 2100 ||
      (draft.draftType !== 'snake' && draft.draftType !== 'linear')) return []
    return [{ year, rounds: draft.rounds, teams: draft.teamCount, order: completeSpecialtyDraftOrder(draft.slotOrder, draft.teamCount),
      snake: draft.draftType === 'snake', reversalRound: reversalRoundFrom(draft) }]
  })
}
