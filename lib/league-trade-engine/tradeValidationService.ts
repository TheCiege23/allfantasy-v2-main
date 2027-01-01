import { exceedsPickHorizon } from '@/lib/league-trade-engine/nativePickYears'
/**
 * Validates AF league trade proposals against rosters, settings, and concept rules.
 */

import type { League, Roster } from '@prisma/client'
import { extractDraftPicksFromPlayerData } from '@/lib/dispersal-draft/assetPoolBuilder'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { countTowardRosterLimit, leagueRosterLimit, uncountedPlayerIds, type LimitLeague } from '@/lib/league/rosterLimit'
import { isPastTradeDeadline, type ResolvedLeagueTradeSettings } from '@/lib/league-trade-engine/tradeSettingsResolver'
import type { TradeAssetInput } from '@/lib/league-trade-engine/types'
import { TRADE_ITEM_TYPES, type TradeItemType } from '@/lib/league-trade-engine/types'
import {
  checkRedraftPickAsset,
  futurePicksReasonFor,
  parseRedraftPickId,
  type RedraftPickBook,
} from '@/lib/league-trade-engine/redraftDraftPicks'
import { isCurrentDraftPickLeague } from '@/lib/league/keeper-policy'

export type TradeValidationResult =
  | { ok: true; settings: ResolvedLeagueTradeSettings }
  | { ok: false; code: string; message: string; /** ROSTER_ILLEGAL: how many players over the proposer would be, and the limit. */ overBy?: number; limit?: number }

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function pickKeyFromRaw(raw: unknown): string {
  const o = asRecord(raw)
  if (!o) return ''
  return String(o.id ?? o.pick_id ?? o.draft_pick_id ?? o.pickId ?? '')
}

/** A pick that can be named in a proposal, because it has an id to name it by. */
export type ProposablePick = {
  /** The exact string `validateTradeAssets` will look for as `itemReference`. */
  pickId: string
  season: number | null
  round: number | null
  label: string
}

/**
 * The picks on a roster that a trade proposal can actually reference.
 *
 * ⚠ A PICK WITHOUT A STORED ID IS NOT PROPOSABLE, AND THAT IS NOT A BUG HERE.
 * `validateTradeAssets` matches `itemReference` against these same keys, so a
 * pick whose raw record carries no `id` / `pick_id` / `draft_pick_id` / `pickId`
 * has nothing an offer could point at. `extractDraftPicksFromPlayerData` mints a
 * random pool id for those, which is right for a dispersal draft and wrong here
 * — a reference generated on read cannot be matched on write. They are dropped
 * rather than offered with an id that will fail validation a second later.
 *
 * ⚠ ONE DEFINITION, USED BY BOTH SIDES. The validator below calls this for its
 * ownership check and the rosters API calls it to build the picker, so a UI can
 * never offer a pick the engine would then refuse. Two copies of this parsing
 * would drift apart the first time a platform spelled a key differently.
 */
export function listProposablePicks(playerData: unknown): ProposablePick[] {
  const root = asRecord(playerData)
  if (!root) return []

  const raws: unknown[] = []
  for (const key of ['draftPicks', 'futurePicks', 'draft_picks', 'picks']) {
    const v = root[key]
    if (Array.isArray(v)) raws.push(...v)
  }

  const seen = new Set<string>()
  const out: ProposablePick[] = []
  for (const raw of raws) {
    const pickId = pickKeyFromRaw(raw)
    if (!pickId || seen.has(pickId)) continue
    seen.add(pickId)

    const o = asRecord(raw) ?? {}
    const seasonRaw = o.season ?? o.year ?? o.pickYear
    const season = Number(seasonRaw)
    const roundRaw = o.round
    const round = Number(roundRaw)

    out.push({
      pickId,
      season: Number.isFinite(season) && season > 0 ? season : null,
      round: Number.isFinite(round) && round > 0 ? round : null,
      label:
        typeof o.label === 'string' && o.label.trim()
          ? o.label.trim()
          : [Number.isFinite(season) ? season : null, Number.isFinite(round) ? `round ${round}` : null]
              .filter(Boolean)
              .join(' ') || 'Draft pick',
    })
  }
  return out
}

export function validateTradeAssets(params: {
  league: League
  settings: ResolvedLeagueTradeSettings
  proposer: Roster
  receiver: Roster
  /** Every roster named by a multi-team asset graph. Defaults to proposer + receiver. */
  participants?: Roster[]
  assets: TradeAssetInput[]
  /** Current fantasy week for deadline checks */
  currentWeek: number | null
  /**
   * A native dynasty league's future picks: `fdp:` id → the roster holding it
   * (`loadNativeFuturePicks`). Those picks live in `future_draft_picks`, not in
   * `playerData`, so without this an offer of one is refused as not owned.
   */
  nativeFuturePickOwners?: ReadonlyMap<string, string> | null
  /**
   * A REDRAFT league's current-draft picks (`loadRedraftPickBook`). Required for an `rdp:` pick to
   * pass: absent, such a pick is refused rather than waved through. Whether the league is redraft is
   * read from `league` itself, so the future-pick refusal holds even when no book was passed.
   */
  redraftDraftPicks?: RedraftPickBook | null
  /** Players each team drops as part of the trade (./tradeDrops.ts); only the proposer's count at the offer. */
  drops?: Readonly<Record<string, readonly string[]>>
}): TradeValidationResult {
  const { league, settings, proposer, receiver, assets, currentWeek } = params

  if (!settings.tradesAllowed) {
    return { ok: false, code: 'TRADES_DISABLED', message: 'Trades are disabled for this league format or settings.' }
  }

  if (isPastTradeDeadline(league, currentWeek)) {
    return { ok: false, code: 'TRADE_DEADLINE', message: 'Trade deadline has passed.' }
  }

  if (assets.length === 0) {
    return { ok: false, code: 'NO_ASSETS', message: 'At least one asset is required.' }
  }

  const participants = params.participants?.length ? params.participants : [proposer, receiver]
  const rosterById = new Map(participants.map((r) => [r.id, r]))
  const rosterIds = new Set(rosterById.keys())
  if (rosterIds.size < 2) return { ok: false, code: 'PARTICIPANTS_REQUIRED', message: 'A trade requires at least two rosters.' }
  const seen = new Set<string>()
  const faabOut = new Map<string, number>()

  for (const a of assets) {
    if (!rosterIds.has(a.fromRosterId) || !rosterIds.has(a.toRosterId)) {
      return { ok: false, code: 'INVALID_ROSTER', message: 'Each asset must move between participating rosters.' }
    }
    if (a.fromRosterId === a.toRosterId) {
      return { ok: false, code: 'INVALID_DIRECTION', message: 'fromRosterId and toRosterId must differ.' }
    }

    const t = a.itemType as TradeItemType
    if (!TRADE_ITEM_TYPES.includes(t)) {
      return { ok: false, code: 'INVALID_ITEM_TYPE', message: `Unknown itemType: ${a.itemType}` }
    }

    if (t === 'faab') {
      if (!settings.faabTradingAllowed) {
        return { ok: false, code: 'FAAB_TRADE_BLOCKED', message: 'FAAB trading is not allowed in this league.' }
      }
      const amt = Number(a.faabAmount ?? a.metadata?.amount ?? 0)
      if (!Number.isFinite(amt) || amt <= 0) {
        return { ok: false, code: 'INVALID_FAAB', message: 'FAAB amount must be positive.' }
      }
      const from = rosterById.get(a.fromRosterId)!
      const nextOut = (faabOut.get(from.id) ?? 0) + amt
      faabOut.set(from.id, nextOut)
      const cur = from.faabRemaining ?? 0
      if (nextOut > cur) {
        return { ok: false, code: 'FAAB_INSUFFICIENT', message: 'Insufficient FAAB for this trade.' }
      }
    }

    if (t === 'player') {
      const pid = String(a.itemReference ?? '').trim()
      if (!pid) {
        return { ok: false, code: 'PLAYER_ID_REQUIRED', message: 'Player trades require itemReference (player id).' }
      }
      const from = rosterById.get(a.fromRosterId)!
      if (!getRosterPlayerIds(from.playerData).includes(pid)) {
        return { ok: false, code: 'PLAYER_NOT_ON_ROSTER', message: `Player ${pid} is not on the sending roster.` }
      }
      const key = `player:${pid}`
      if (seen.has(key)) return { ok: false, code: 'DUPLICATE_ASSET', message: 'Duplicate asset in trade bundle.' }
      seen.add(key)
    }

    if (t === 'rookie_pick' || t === 'future_pick' || t === 'devy_pick') {
      if (!settings.draftPickTradingAllowed && t !== 'devy_pick') {
        return { ok: false, code: 'PICK_TRADING_BLOCKED', message: 'Draft pick trading is disabled.' }
      }
      if (t === 'devy_pick' && !settings.devyTradingAllowed) {
        return { ok: false, code: 'DEVY_TRADE_BLOCKED', message: 'Devy asset trading is not allowed.' }
      }
      /*
       * 🛑 THIS BRANCH WAS AN EMPTY BLOCK — `{ /* c2c flag also used for cross-layer picks *\/ }`.
       *
       * The condition was evaluated and nothing happened, so a league with C2C trading switched OFF
       * still accepted `future_pick` assets. Its two siblings immediately above (draft picks, devy)
       * both refuse; this one read as a guard, passed review as a guard, and was not one. Nothing
       * type-checks an empty block and no test covered the branch.
       *
       * The refusal below is the author's stated intent from that comment, implemented — not a new
       * rule: when the C2C (cross-layer) flag is off, a cross-layer pick is not tradeable.
       *
       * ⚠ REACHABILITY, MEASURED RATHER THAN ASSUMED, because it decides the blast radius:
       * `c2cTradingAllowed` resolves as `leagueType.includes('c2c') || Boolean(ext.c2cTrading ?? true)`.
       * The default is TRUE, and the first clause means a C2C-TYPE LEAGUE CAN NEVER TURN IT OFF.
       * So this refusal fires in exactly one case: a non-C2C league that explicitly set
       * `c2cTrading: false`. Every other league is unaffected by filling the block in.
       *
       * ⚠ THAT `||` IS LEFT ALONE DELIBERATELY. `devyTradingAllowed` has the identical shape, so
       * "a devy league always permits devy assets, a C2C league always permits cross-layer picks"
       * is a consistent product reading rather than a slip — and changing it would silently start
       * blocking assets in leagues built around them. It is reported, not rewritten.
       */
      if (t === 'future_pick' && !settings.c2cTradingAllowed) {
        return {
          ok: false,
          code: 'C2C_TRADE_BLOCKED',
          message: 'Cross-layer (C2C) pick trading is not allowed in this league.',
        }
      }
      const ref = String(a.itemReference ?? '').trim()
      if (!ref) {
        return { ok: false, code: 'PICK_REF_REQUIRED', message: 'Pick trades require itemReference (pick id).' }
      }
      const from = rosterById.get(a.fromRosterId)!
      const pickSeason = /^fdp:(\d+):/.exec(ref)?.[1] ??
        listProposablePicks(from.playerData).find(p => p.pickId === ref)?.season ??
        extractDraftPicksFromPlayerData(from.playerData, from.id).find(p => p.pickId === ref)?.pickYear
      if (!isCurrentDraftPickLeague(league) && exceedsPickHorizon(league.season, pickSeason)) {
        return { ok: false, code: 'PICK_HORIZON', message: 'Picks can only be traded three seasons ahead.' }
      }
      /*
       * A REDRAFT league trades its current draft's picks and nothing later
       * (`redraftDraftPicks.ts`). Checked before the C2C gate below so a future pick is refused with
       * the redraft code, which says why, rather than a cross-layer one, which does not apply.
       */
      // A keeper league trades the same way, and a dynasty-family league's OPEN draft is read from the
      // same book (an `rdp:` pick), so its picks trade before the draft starts as well as during it.
      if (t !== 'devy_pick' && (isCurrentDraftPickLeague(league) || parseRedraftPickId(ref) != null)) {
        const rosterPickSeason =
          listProposablePicks(from.playerData).find((p) => p.pickId === ref)?.season ??
          extractDraftPicksFromPlayerData(from.playerData, from.id).find((p) => p.pickId === ref)?.pickYear ??
          null
        const redraft = checkRedraftPickAsset(a, {
          book: params.redraftDraftPicks ?? null,
          currentSeason: params.redraftDraftPicks?.season ?? (Number(league.season) || null),
          rosterPickSeason,
          futurePicksReason: futurePicksReasonFor(league),
        })
        if (!redraft.ok) return { ok: false, code: redraft.code, message: redraft.message }
        if (redraft.kind === 'current_draft') {
          const key = `pick:${ref}`
          if (seen.has(key)) return { ok: false, code: 'DUPLICATE_ASSET', message: 'Duplicate pick in trade bundle.' }
          seen.add(key)
          continue
        }
      }
      const picks = extractDraftPicksFromPlayerData(from.playerData, from.id)
      /*
       * Two ways a reference can be legitimate. `extractDraftPicksFromPlayerData`
       * mints a pool id when the raw record has none, so its ids only match for
       * picks that carried one; `listProposablePicks` reads the stored key
       * directly, and is what the rosters API offers the picker. Both are
       * checked so an id from either path is honoured. A native dynasty
       * league's `fdp:` pick is checked against its inventory instead.
       */
      const nativeHolder = params.nativeFuturePickOwners?.get(ref)
      const hasPick =
        nativeHolder != null
          ? nativeHolder === from.id
          : picks.some((p) => p.pickId === ref) ||
            listProposablePicks(from.playerData).some((p) => p.pickId === ref)
      if (!hasPick) {
        return { ok: false, code: 'PICK_NOT_OWNED', message: 'Pick is not on the sending roster.' }
      }
      const key = `pick:${ref}`
      if (seen.has(key)) return { ok: false, code: 'DUPLICATE_ASSET', message: 'Duplicate pick in trade bundle.' }
      seen.add(key)
    }

    if (t === 'specialty_asset') {
      const key = `spec:${String(a.itemReference ?? JSON.stringify(a.metadata ?? {})).slice(0, 200)}`
      if (seen.has(key)) return { ok: false, code: 'DUPLICATE_ASSET', message: 'Duplicate specialty asset.' }
      seen.add(key)
    }
  }

  /*
   * The roster limit, for the PROPOSER only. Every other team names its own drops when it accepts
   * (./tradeDrops.ts), so an offer that would put the other team over is no longer refused here — it is
   * checked at acceptance, against that team's drops, and again at execution.
   */
  const over = tradeRosterLimitCheck(league, participants, assets, params.drops ?? {})
  if (over?.overRosterIds.includes(proposer.id)) {
    return { ok: false, code: 'ROSTER_ILLEGAL', message: `Roster would exceed league limit (${over.limit}).`, overBy: over.overBy[proposer.id] ?? 1, limit: over.limit }
  }

  return { ok: true, settings }
}

/**
 * The teams this trade would put over the league's roster limit, or null when none.
 *
 * The same limit waivers and the draft use (lib/league/rosterLimit.ts): a player in an uncounted spot (IR / taxi;
 * IR too on an import) is not counted — he arrives on the bench, and leaving from one of those spots frees nothing,
 * so the sender's count only drops for a player who counted.
 *
 * 🛑 READ AGAINST THE ROSTERS AS THEY ARE NOW, AT EVERY STEP. This ran only when the offer was made. A team that
 * then added a player from waivers could still accept, and the trade settled with that team over the limit
 * (dynasty walkthrough, 2026-12-01). It now also runs at acceptance and at execution (tradeService.ts).
 */
export function tradeRosterLimitCheck(
  league: LimitLeague,
  participants: ReadonlyArray<Pick<Roster, 'id' | 'playerData'>>,
  assets: ReadonlyArray<Pick<TradeAssetInput, 'itemType' | 'itemReference' | 'fromRosterId' | 'toRosterId'>>,
  /**
   * Players each team drops as part of the trade (./tradeDrops.ts). A drop frees a spot only when the player is on
   * that roster now, counts toward the limit, and is not one the team is sending anyway.
   */
  drops: Readonly<Record<string, readonly string[]>> = {},
): { limit: number; overRosterIds: string[]; overBy: Record<string, number> } | null {
  const { limit: max, counts: rosterCounts } = leagueRosterLimit(league, 999)
  const counts = new Map(participants.map((r) => [r.id, countTowardRosterLimit(r.playerData, rosterCounts)]))
  const uncountedByRoster = new Map(participants.map((r) => [r.id, uncountedPlayerIds(r.playerData, rosterCounts)]))
  const sending = new Set<string>()
  for (const a of assets) {
    if (a.itemType === 'player' && a.itemReference) {
      sending.add(`${a.fromRosterId}:${String(a.itemReference)}`)
      const leavesUncounted = uncountedByRoster.get(a.fromRosterId)?.has(String(a.itemReference))
      if (!leavesUncounted) counts.set(a.fromRosterId, (counts.get(a.fromRosterId) ?? 0) - 1)
      counts.set(a.toRosterId, (counts.get(a.toRosterId) ?? 0) + 1)
    }
  }
  for (const r of participants) {
    const onRoster = new Set(getRosterPlayerIds(r.playerData))
    for (const id of new Set(drops[r.id] ?? [])) {
      if (!onRoster.has(id) || sending.has(`${r.id}:${id}`) || uncountedByRoster.get(r.id)?.has(id)) continue
      counts.set(r.id, (counts.get(r.id) ?? 0) - 1)
    }
  }
  const over = [...counts.entries()].filter(([, count]) => count > max)
  return over.length
    ? { limit: max, overRosterIds: over.map(([id]) => id), overBy: Object.fromEntries(over.map(([id, count]) => [id, count - max])) }
    : null
}
