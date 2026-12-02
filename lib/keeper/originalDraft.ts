import type { Prisma } from '@prisma/client'
import { keeperPlayerKeys } from '@/lib/keeper/keeperPlayerKey'

type Db = Pick<Prisma.TransactionClient, 'keeperRecord' | 'draftPick' | 'redraftSeason'>

export type OriginalDraft = { round: number | null; year: number }

/**
 * Where a keeper ORIGINALLY came from: the round he was drafted in and the season it was for (owner, 2026-11-30,
 * keeper list: "keeper records should save the original draft round").
 *
 * 🛑 BOTH WRITERS SAVED `originalDraftRound` AS NULL AND `originalDraftYear` AS THE CALENDAR YEAR OF THE SAVE.
 * So a man drafted in round 2 of the 2024 season and kept twice read "round —, 2026": the record could not say
 * what he cost when he arrived, and a December save of a season numbered for the next year was off by one.
 *
 * In order:
 *  1. Kept before in this league → the EARLIEST earlier record's round and year, so the chain keeps pointing at
 *     the draft that started it. Records written before this fix carry a null round; those are skipped for the
 *     round, never copied, and the draft below answers instead.
 *  2. Otherwise his pick in this league's drafts (by id, then name + position — the eligibility engine's keys),
 *     the most recent one, which is the pick his keeper cost is already priced from. Year: the season he was
 *     kept FROM, whose draft put him on that roster.
 *  3. Never drafted (a free-agent or waiver pickup) → round stays null, honestly. The year column is required, and
 *     it gets the season he was on the roster for — the season he joined, not a guess at a draft that never was.
 */
export async function resolveOriginalDrafts(
  db: Db,
  input: {
    leagueId: string
    /** The season the players are being kept FROM (the roster they are on). */
    sourceSeasonId: string
    players: ReadonlyArray<{ playerId: string; playerName?: string | null; position?: string | null }>
  },
): Promise<Map<string, OriginalDraft>> {
  const out = new Map<string, OriginalDraft>()
  if (!input.players.length) return out

  const [source, earlier, picks] = await Promise.all([
    db.redraftSeason.findFirst({ where: { id: input.sourceSeasonId }, select: { season: true } }),
    db.keeperRecord.findMany({
      where: { leagueId: input.leagueId, status: 'locked' },
      select: { playerId: true, playerName: true, position: true, originalDraftRound: true, originalDraftYear: true, lockedAt: true },
      orderBy: [{ originalDraftYear: 'asc' }, { lockedAt: 'asc' }],
    }),
    db.draftPick.findMany({
      where: { session: { leagueId: input.leagueId } },
      select: { playerId: true, playerName: true, position: true, round: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    }),
  ])
  const sourceYear = source?.season ?? new Date().getFullYear()

  // Earliest earlier record WITH a round wins (orderBy above); a pre-fix null round is not an answer.
  const kept = new Map<string, OriginalDraft>()
  for (const r of earlier) {
    if (r.originalDraftRound == null) continue
    for (const key of keeperPlayerKeys(r)) {
      if (!kept.has(key)) kept.set(key, { round: r.originalDraftRound, year: r.originalDraftYear })
    }
  }
  const drafted = new Map<string, number>()
  for (const p of picks) {
    for (const key of keeperPlayerKeys(p)) {
      if (!drafted.has(key)) drafted.set(key, p.round)
    }
  }

  for (const player of input.players) {
    const keys = keeperPlayerKeys(player)
    const fromKeep = keys.map((k) => kept.get(k)).find(Boolean)
    if (fromKeep) {
      out.set(player.playerId, fromKeep)
      continue
    }
    const round = keys.map((k) => drafted.get(k)).find((r) => r != null) ?? null
    out.set(player.playerId, { round, year: sourceYear })
  }
  return out
}
