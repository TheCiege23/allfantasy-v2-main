import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

/**
 * One-time item notices: "You won a Serum", "You took a Gun from X", "X took your Gun".
 * Written in the item settlement's own transaction (lib/zombie/beta2025ItemSettlement.ts) and shown
 * once on the manager's next visit (ZombieItemAwardToast), then marked seen.
 */
export type ItemNoticeKind = 'award' | 'taken' | 'lost'

export type ItemNoticeRow = {
  noticeKey: string
  zombieLeagueId: string
  leagueId: string
  userId: string
  week: number
  kind: ItemNoticeKind
  itemType: string
  reason: string | null
  otherUserId: string | null
  otherTeamName: string | null
}

type PlanInput = {
  zombieLeagueId: string
  leagueId: string
  week: number
  awards: ReadonlyArray<{ rosterId: string; itemType: string; reason: string }>
  transfers: ReadonlyArray<{ itemId: string; fromRosterId: string; toRosterId: string }>
  items: ReadonlyArray<{ id: string; itemType: string }>
  owners: ReadonlyArray<{ rosterId: string; userId: string | null }>
  names: ReadonlyMap<string, string>
}

/** Pure: the notices a settled week produces. Keys make a retried settlement write nothing new. */
export function planItemNotices(input: PlanInput): ItemNoticeRow[] {
  const owner = (rosterId: string) => input.owners.find(o => o.rosterId === rosterId)?.userId ?? null
  const name = (rosterId: string) => input.names.get(rosterId) ?? 'A team'
  const base = { zombieLeagueId: input.zombieLeagueId, leagueId: input.leagueId, week: input.week }
  const rows: ItemNoticeRow[] = []
  for (const a of input.awards) {
    const userId = owner(a.rosterId)
    if (!userId) continue
    rows.push({ ...base, noticeKey: `award:${input.zombieLeagueId}:${input.week}:${a.reason}:${a.rosterId}:${a.itemType}`, userId,
      kind: 'award', itemType: a.itemType, reason: a.reason, otherUserId: null, otherTeamName: null })
  }
  for (const t of input.transfers) {
    const itemType = input.items.find(i => i.id === t.itemId)?.itemType ?? 'serum'
    const winner = owner(t.toRosterId)
    const loser = owner(t.fromRosterId)
    if (winner) rows.push({ ...base, noticeKey: `taken:${input.zombieLeagueId}:${input.week}:${t.itemId}`, userId: winner,
      kind: 'taken', itemType, reason: 'loot', otherUserId: loser, otherTeamName: name(t.fromRosterId) })
    if (loser) rows.push({ ...base, noticeKey: `lost:${input.zombieLeagueId}:${input.week}:${t.itemId}`, userId: loser,
      kind: 'lost', itemType, reason: 'loot', otherUserId: winner, otherTeamName: name(t.toRosterId) })
  }
  return rows
}

export async function writeItemNotices(tx: Prisma.TransactionClient, rows: ItemNoticeRow[]): Promise<number> {
  if (!rows.length) return 0
  const r = await tx.zombieItemNotice.createMany({ data: rows, skipDuplicates: true })
  return r.count
}

export async function listUnseenItemNotices(leagueId: string, userId: string) {
  return prisma.zombieItemNotice.findMany({
    where: { leagueId, userId, seenAt: null },
    orderBy: { createdAt: 'asc' },
    take: 20,
  })
}

/** Marks only the caller's own notices; ids belonging to someone else are ignored. */
export async function markItemNoticesSeen(leagueId: string, userId: string, ids: readonly string[]) {
  if (!ids.length) return 0
  const r = await prisma.zombieItemNotice.updateMany({
    where: { id: { in: [...ids].slice(0, 50) }, leagueId, userId, seenAt: null },
    data: { seenAt: new Date() },
  })
  return r.count
}

const ITEM_NAME: Record<string, string> = { serum: 'Serum', weapon_knife: 'Knife', weapon_axe: 'Axe', weapon_bow: 'Bow', weapon_gun: 'Gun', weapon_bomb: 'Bomb' }
const REASON: Record<string, string> = { weekly_high_score: 'for the week’s high score', score_band: 'for your score', bashing: 'for a Bashing', mauling: 'for a Mauling' }

/** Headline + detail copy for a notice (shared by the pop-up and tests). */
export function itemNoticeCopy(n: Pick<ItemNoticeRow, 'kind' | 'itemType' | 'reason' | 'otherTeamName' | 'week'>) {
  const item = ITEM_NAME[n.itemType] ?? 'item'
  if (n.kind === 'lost') return { title: `${n.otherTeamName ?? 'A rival'} took your ${item}`, detail: `Week ${n.week}: it moved to their inventory. Win it back next week.` }
  if (n.kind === 'taken') return { title: `You took a ${item}!`, detail: `Week ${n.week}: looted from ${n.otherTeamName ?? 'your opponent'}. Ready next week.` }
  return { title: `You earned a ${item}!`, detail: `Week ${n.week}: ${REASON[n.reason ?? ''] ?? 'weekly award'}. Ready next week.` }
}
