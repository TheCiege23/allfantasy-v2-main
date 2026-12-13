import 'server-only'

import { prisma } from '@/lib/prisma'
import { normalizePlayerName } from '@/lib/team-abbrev'

/**
 * The admin side of the player-id review queue (`player_id_review_items`, written by
 * `playerIdReviewQueue.ts`): list what the matcher could not tie to a player, link an id to the
 * player it belongs to, or ignore it.
 *
 * 🛑 A LINK WRITES THE PROVIDER'S ID ONTO A `PlayerIdentityMap` ROW, AND THAT IS WHAT EVERY READER
 * THEN TRUSTS. So it refuses rather than overwrites:
 *  - only a platform whose ids live in one registry column can be linked (Fantrax, Fleaflicker,
 *    ESPN, MFL). Sleeper and native ids are already Sleeper's; a pasted Yahoo id is not an id at all.
 *  - the player must be in the same sport, and must not already carry a DIFFERENT id in that column.
 *  - no other player in that sport may already hold the id. `fantraxId` is not unique on that table,
 *    and two rows sharing one id are refused by `resolveFantraxIdentities` — a second link would not
 *    name the player, it would stop the first one being named.
 * The checks run inside the UPDATE itself, so two admins clicking at once cannot both win.
 */

export type ReviewStatus = 'open' | 'linked' | 'ignored'

const LINK_COLUMN = {
  fantrax: 'fantraxId',
  fleaflicker: 'fleaflickerId',
  espn: 'espnId',
  mfl: 'mflId',
} as const
type LinkColumn = (typeof LINK_COLUMN)[keyof typeof LINK_COLUMN]

export function linkColumnFor(platform: string): LinkColumn | null {
  return (LINK_COLUMN as Record<string, LinkColumn>)[platform.trim().toLowerCase()] ?? null
}

export type ReviewItemView = {
  id: string
  platform: string
  sport: string
  providerPlayerId: string
  displayName: string | null
  kind: string
  status: string
  seenCount: number
  firstSeenAt: string
  lastSeenAt: string
  linkedIdentityId: string | null
  resolvedAt: string | null
  note: string | null
  canLink: boolean
}

export type ReviewSummaryRow = { platform: string; sport: string; status: string; count: number }

function view(row: {
  id: string; platform: string; sport: string; providerPlayerId: string; displayName: string | null; kind: string
  status: string; seenCount: number; firstSeenAt: Date; lastSeenAt: Date; linkedIdentityId: string | null
  resolvedAt: Date | null; note: string | null
}): ReviewItemView {
  return {
    ...row,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    canLink: row.kind === 'player' && linkColumnFor(row.platform) !== null,
  }
}

export async function listReviewItems(filter: {
  status?: ReviewStatus
  platform?: string | null
  sport?: string | null
  q?: string | null
  limit?: number
}): Promise<{ summary: ReviewSummaryRow[]; items: ReviewItemView[] }> {
  const q = filter.q?.trim()
  const where = {
    status: filter.status ?? 'open',
    ...(filter.platform ? { platform: filter.platform.trim().toLowerCase() } : {}),
    ...(filter.sport ? { sport: filter.sport.trim().toUpperCase() } : {}),
    ...(q
      ? { OR: [
          { displayName: { contains: q, mode: 'insensitive' as const } },
          { providerPlayerId: { contains: q } },
        ] }
      : {}),
  }
  const [grouped, rows] = await Promise.all([
    prisma.playerIdReviewItem.groupBy({ by: ['platform', 'sport', 'status'], _count: { _all: true } }),
    prisma.playerIdReviewItem.findMany({
      where,
      orderBy: [{ seenCount: 'desc' }, { lastSeenAt: 'desc' }],
      take: Math.min(Math.max(filter.limit ?? 50, 1), 200),
    }),
  ])
  const summary = grouped
    .map((g) => ({ platform: g.platform, sport: g.sport, status: g.status, count: g._count._all }))
    .sort((a, b) => b.count - a.count)
  return { summary, items: rows.map(view) }
}

export type LinkCandidate = {
  id: string
  name: string
  position: string | null
  team: string | null
  /** What the player already holds in the column this link would write, if anything. */
  currentId: string | null
}

/** Players in the item's sport whose name matches `q` (default: the item's own name). */
export async function findLinkCandidates(itemId: string, q?: string | null): Promise<LinkCandidate[]> {
  const item = await prisma.playerIdReviewItem.findUnique({ where: { id: itemId } })
  if (!item) return []
  const column = linkColumnFor(item.platform)
  if (!column) return []
  const search = (q?.trim() || item.displayName || '').trim()
  if (search.length < 2) return []
  const normalized = normalizePlayerName(search)
  const rows = await prisma.playerIdentityMap.findMany({
    where: {
      sport: item.sport,
      OR: [
        ...(normalized ? [{ normalizedName: normalized }, { normalizedName: { contains: normalized } }] : []),
        { canonicalName: { contains: search, mode: 'insensitive' as const } },
      ],
    },
    select: { id: true, canonicalName: true, position: true, currentTeam: true, fantraxId: true, fleaflickerId: true, espnId: true, mflId: true },
    take: 25,
  })
  return rows.map((r) => ({
    id: r.id,
    name: r.canonicalName,
    position: r.position,
    team: r.currentTeam,
    currentId: r[column] ?? null,
  }))
}

export type ReviewActionResult =
  | { ok: true; item: ReviewItemView }
  | { ok: false; status: 400 | 404 | 409; error: string }

export async function linkReviewItem(itemId: string, identityId: string, adminUserId: string | null): Promise<ReviewActionResult> {
  const item = await prisma.playerIdReviewItem.findUnique({ where: { id: itemId } })
  if (!item) return { ok: false, status: 404, error: 'That entry no longer exists.' }
  if (item.status !== 'open') return { ok: false, status: 409, error: `Already ${item.status}.` }
  const column = linkColumnFor(item.platform)
  if (!column || item.kind !== 'player') {
    return { ok: false, status: 400, error: `${item.platform} ids cannot be linked to a player; ignore it instead.` }
  }

  const done = await prisma.$transaction(async (tx) => {
    // Column name comes from the fixed LINK_COLUMN map above, never from input.
    const updated = await tx.$executeRawUnsafe(
      `UPDATE "PlayerIdentityMap" p SET "${column}" = $1, "updatedAt" = NOW()
        WHERE p.id = $2 AND p.sport = $3
          AND (p."${column}" IS NULL OR p."${column}" = $1)
          AND NOT EXISTS (SELECT 1 FROM "PlayerIdentityMap" o
                           WHERE o.sport = $3 AND o."${column}" = $1 AND o.id <> p.id)`,
      item.providerPlayerId, identityId, item.sport,
    )
    if (updated !== 1) return null
    return tx.playerIdReviewItem.update({
      where: { id: item.id },
      data: { status: 'linked', linkedIdentityId: identityId, resolvedAt: new Date(), resolvedByUserId: adminUserId },
    })
  })
  if (!done) {
    return {
      ok: false,
      status: 409,
      error: 'Not linked: that player is in another sport, already has a different id, or another player already holds this one.',
    }
  }
  return { ok: true, item: view(done) }
}

export async function setReviewItemStatus(
  itemId: string,
  status: 'ignored' | 'open',
  adminUserId: string | null,
  note?: string | null,
): Promise<ReviewActionResult> {
  const item = await prisma.playerIdReviewItem.findUnique({ where: { id: itemId } })
  if (!item) return { ok: false, status: 404, error: 'That entry no longer exists.' }
  if (status === 'open' && item.status === 'linked') {
    return { ok: false, status: 409, error: 'A linked entry is reopened by removing the id from the player, not here.' }
  }
  const updated = await prisma.playerIdReviewItem.update({
    where: { id: item.id },
    data: status === 'ignored'
      ? { status, resolvedAt: new Date(), resolvedByUserId: adminUserId, note: note?.trim().slice(0, 500) || item.note }
      : { status, resolvedAt: null, resolvedByUserId: null },
  })
  return { ok: true, item: view(updated) }
}
