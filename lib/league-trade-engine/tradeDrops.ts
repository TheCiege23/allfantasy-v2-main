/**
 * DROPS THAT ARE PART OF A TRADE (dynasty walkthrough item 6, 2026-12-02).
 *
 * Since #4467 a trade that would put a team over the roster limit is refused at the offer, at acceptance and at
 * execution — and the only way past it was to leave, drop a player on the roster page, and come back. Sleeper,
 * ESPN and Yahoo let the team name its drops in the trade itself. Now each team names its own:
 *
 *   - the proposer with the offer (`proposerDrops` on create / counter),
 *   - every other team when it accepts (`drops` on accept).
 *
 * They are stored on the trade as `metadata.tradeDrops[rosterId]`, counted by the roster-limit check
 * (`tradeRosterLimitCheck`) at every step, and carried out INSIDE the trade's own transaction, right after the
 * assets move — never before, so a trade that is rejected, vetoed or expires costs nobody a player. A dropped
 * player goes on waivers, as any drop does (the same release record a commissioner's drop writes).
 *
 * 🛑 A TEAM NAMES ONLY ITS OWN DROPS. `metadata` arrives from the client on create, so `tradeDrops` in it is
 * discarded and rebuilt from the validated `proposerDrops`; an acceptance writes only the accepting roster's entry.
 *
 * ⚠ A named drop that is no longer on the roster when the trade executes (dropped meanwhile, or traded away) is
 * skipped, and the roster-limit check — which only credits drops still on the roster — refuses the trade if
 * skipping it leaves the team over. Nobody is dropped who was not named.
 */
import type { Prisma } from '@prisma/client'
import { getRosterPlayerIds, removePlayerFromRosterData } from '@/lib/waiver-wire/roster-utils'

export const TRADE_DROPS_KEY = 'tradeDrops'
/** More than any roster-limit overage a single trade can produce; a bound on what a request can name. */
export const MAX_DROPS_PER_TEAM = 10

export type TradeDrops = Record<string, string[]>

/** Player ids from a request body: strings only, trimmed, de-duplicated, at most `MAX_DROPS_PER_TEAM`. Pure. */
export function normalizeDropIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const v of raw) {
    const id = typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : ''
    if (id && !out.includes(id)) out.push(id)
  }
  return out.slice(0, MAX_DROPS_PER_TEAM)
}

/** The drops stored on a trade, by roster. Pure; anything malformed reads as no drops. */
export function readTradeDrops(metadata: unknown): TradeDrops {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {}
  const raw = (metadata as Record<string, unknown>)[TRADE_DROPS_KEY]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: TradeDrops = {}
  for (const [rosterId, ids] of Object.entries(raw as Record<string, unknown>)) {
    const list = normalizeDropIds(ids)
    if (list.length) out[rosterId] = list
  }
  return out
}

/** `drops` with one roster's entry replaced (removed when empty). Pure. */
export function withRosterDrops(drops: TradeDrops, rosterId: string, ids: readonly string[]): TradeDrops {
  const next = { ...drops }
  if (ids.length) next[rosterId] = [...ids]
  else delete next[rosterId]
  return next
}

type TradeItemLike = { itemType: string; itemReference?: string | null; fromRosterId: string; toRosterId: string }

/**
 * Why a team cannot drop these players, or null when it can: each must be on the team's roster now, and must not
 * be one the team is sending in this trade (that player leaves anyway). Pure.
 */
export function tradeDropsRefusal(input: {
  rosterId: string
  playerData: unknown
  dropIds: readonly string[]
  items: ReadonlyArray<TradeItemLike>
}): string | null {
  if (!input.dropIds.length) return null
  const onRoster = new Set(getRosterPlayerIds(input.playerData))
  const sending = new Set(
    input.items
      .filter((i) => i.itemType === 'player' && i.fromRosterId === input.rosterId && i.itemReference)
      .map((i) => String(i.itemReference)),
  )
  for (const id of input.dropIds) {
    if (sending.has(id)) return 'A player you are trading away cannot also be dropped.'
    if (!onRoster.has(id)) return 'A player you chose to drop is not on your roster.'
  }
  return null
}

/** The players a team may name as drops: on its roster and not leaving in this trade. Pure. */
export function tradeDropCandidateIds(rosterId: string, playerData: unknown, items: ReadonlyArray<TradeItemLike>): string[] {
  const sending = new Set(
    items.filter((i) => i.itemType === 'player' && i.fromRosterId === rosterId && i.itemReference).map((i) => String(i.itemReference)),
  )
  return getRosterPlayerIds(playerData).filter((id) => !sending.has(id))
}

/** Names and positions for a team's drop candidates, for the picker. Never throws; an unknown player shows his id. */
export async function describeDropCandidates(
  leagueId: string,
  ids: readonly string[],
): Promise<Array<{ id: string; name: string; position: string | null; team: string | null }>> {
  if (!ids.length) return []
  let named: Array<{ playerId: string; playerName: string | null; position: string | null; team: string | null }> = []
  try {
    const { prisma } = await import('@/lib/prisma')
    named = await prisma.redraftRosterPlayer.findMany({
      where: { playerId: { in: [...ids] }, droppedAt: null, roster: { leagueId } },
      select: { playerId: true, playerName: true, position: true, team: true },
    })
  } catch {
    named = []
  }
  const byId = new Map(named.map((p) => [p.playerId, p]))
  return ids.map((id) => {
    const p = byId.get(id)
    return { id, name: p?.playerName ?? id, position: p?.position ?? null, team: p?.team ?? null }
  })
}

/**
 * Carry out the trade's drops, inside the trade's transaction and AFTER its assets moved. A named player no longer
 * on the roster is skipped (see the header). Returns what was dropped, by roster.
 */
export async function applyTradeDropsInTransaction(
  tx: Prisma.TransactionClient,
  input: { leagueId: string; drops: TradeDrops; now?: Date },
): Promise<TradeDrops> {
  const dropped: TradeDrops = {}
  const rosterIds = Object.keys(input.drops)
  if (!rosterIds.length) return dropped
  const { applyRedraftRosterMoves } = await import('@/lib/league-runtime/redraftRosterMoveSync')
  const { recordCommissionerDropRelease } = await import('@/lib/waiver-wire/commissionerDropReleases')
  const at = (input.now ?? new Date()).toISOString()
  for (const rosterId of rosterIds) {
    const row = await tx.roster.findFirst({ where: { id: rosterId, leagueId: input.leagueId }, select: { playerData: true } })
    if (!row) continue
    let data: unknown = row.playerData
    const removed: string[] = []
    for (const playerId of input.drops[rosterId] ?? []) {
      if (!getRosterPlayerIds(data).includes(playerId)) continue
      data = removePlayerFromRosterData(data, playerId)
      removed.push(playerId)
    }
    if (!removed.length) continue
    await tx.roster.update({ where: { id: rosterId }, data: { playerData: data as Prisma.InputJsonValue } })
    await applyRedraftRosterMoves(tx, {
      leagueId: input.leagueId,
      acquisitionType: 'free_agent',
      moves: removed.map((playerId) => ({ playerId, fromRosterId: rosterId, toRosterId: null })),
      playerDataByRoster: new Map([[rosterId, data]]),
    })
    // On waivers, as any drop is.
    for (const playerId of removed) await recordCommissionerDropRelease(tx, input.leagueId, { playerId, rosterId, at })
    dropped[rosterId] = removed
  }
  return dropped
}

/**
 * The trade would put the ACTING team over the roster limit: it has to name `dropsNeeded` players to drop. Routes
 * turn this into `{ code: 'DROPS_NEEDED', dropsNeeded, candidates }` (`dropsNeededResponseBody`), and the trade
 * screens show the picker and send the choice back.
 */
export class TradeDropsNeededError extends Error {
  readonly code = 'DROPS_NEEDED'
  constructor(
    readonly rosterId: string,
    readonly dropsNeeded: number,
    readonly limit: number,
    readonly candidateIds: readonly string[],
  ) {
    super(
      `This trade would put your team over the league's roster limit (${limit}). Choose ${dropsNeeded} player${dropsNeeded === 1 ? '' : 's'} to drop.`,
    )
    this.name = 'TradeDropsNeededError'
  }
}

/** The JSON a route returns for `TradeDropsNeededError` (status 409), or null for any other error. */
export async function dropsNeededResponseBody(e: unknown, leagueId: string): Promise<Record<string, unknown> | null> {
  if (!(e instanceof TradeDropsNeededError)) return null
  return {
    error: e.message,
    code: e.code,
    rosterId: e.rosterId,
    dropsNeeded: e.dropsNeeded,
    rosterLimit: e.limit,
    candidates: await describeDropCandidates(leagueId, e.candidateIds),
  }
}
