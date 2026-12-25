import { chooseBestValueKeepers, type BestValueCandidate } from './missedDeadline'
import type { KeeperRules } from './keeperRules'

/**
 * Who to keep for next year's draft, for one team (the Keepers screen, /core/keepers).
 *
 * Two bases, and the screen says which one it used:
 *
 *   cost    the league's drafts and keeper rules price every player, so the picks are the ones worth more than
 *           the round they cost, best bargain first. The same choice AF makes for a team that misses the
 *           deadline (`chooseBestValueKeepers`), so the two never name different players.
 *   value   no draft on file, or keeping costs no round: the most valuable players.
 *
 * PURE. The reads are in ./keeperAdviceLoader.
 */

export type KeeperCandidate = BestValueCandidate & { position: string | null }

export type KeeperPick = {
  playerId: string
  name: string
  position: string | null
  /** The round he costs. Null on the `value` basis, or when this viewer's plan does not show costs. */
  costRound: number | null
  /** The round his market value is worth. */
  worthRound: number | null
}

export type KeeperAdvice =
  | {
      state: 'ready'
      basis: 'cost' | 'value'
      /** How many the league lets a team keep. Null: not on file, so the first few are shown. */
      limit: number | null
      keep: KeeperPick[]
      /** The next best, in case plans change. */
      next: KeeperPick[]
      /** Costs were worked out and this viewer's plan leaves them out. */
      costsHidden: boolean
    }
  | { state: 'none'; why: 'no_team' | 'no_players' | 'no_values' }

/** How many to name when the league's own limit is not on file. */
const DEFAULT_SHOWN = 3
const NEXT_SHOWN = 3

const worth = (rank: number, teams: number) => Math.max(1, Math.ceil(rank / Math.max(1, teams)))

export function keeperAdvice(input: {
  candidates: readonly KeeperCandidate[]
  basis: 'cost' | 'value'
  limit: number | null
  teams: number
  rules: KeeperRules
  totalRounds: number
  waiverStack: boolean
  showCosts: boolean
}): KeeperAdvice {
  const { candidates, basis, limit, teams, showCosts } = input
  if (candidates.length === 0) return { state: 'none', why: 'no_players' }
  const ranked = candidates
    .filter((c): c is KeeperCandidate & { marketRank: number } => c.marketRank != null)
    .sort((a, b) => a.marketRank - b.marketRank || a.name.localeCompare(b.name))
  if (ranked.length === 0) return { state: 'none', why: 'no_values' }

  const max = limit ?? DEFAULT_SHOWN
  const position = new Map(candidates.map((c) => [c.playerId, c.position]))
  const best = (maxKeepers: number) =>
    chooseBestValueKeepers({ candidates, maxKeepers, teams, rules: input.rules, totalRounds: input.totalRounds, waiverStack: input.waiverStack })
  const pick = (k: { playerId: string; name: string; marketRank: number; pickRound?: number }): KeeperPick => ({
    playerId: k.playerId,
    name: k.name,
    position: position.get(k.playerId) ?? null,
    costRound: showCosts ? k.pickRound ?? null : null,
    worthRound: showCosts ? worth(k.marketRank, teams) : null,
  })

  // The keep set is chosen on its own: a longer list can move the rounds of the players already in it.
  const keep = basis === 'cost' ? best(max) : ranked.slice(0, max)
  const kept = new Set(keep.map((k) => k.playerId))
  const next = (basis === 'cost' ? best(max + NEXT_SHOWN) : ranked).filter((k) => !kept.has(k.playerId)).slice(0, NEXT_SHOWN)
  return { state: 'ready', basis, limit, keep: keep.map(pick), next: next.map(pick), costsHidden: basis === 'cost' && !showCosts }
}
