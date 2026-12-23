/**
 * What keeping a player costs in an IMPORTED keeper league — read from the league's own drafts. PURE.
 *
 * 🛑 NOTHING PRICED KEEPER COST (2026-09-28). The six native keeper tables hold no rows in production,
 * and the 19 keeper leagues we grade are all Sleeper imports — whose draft sync fetched Sleeper's
 * `is_keeper` flag for years and threw it away. So a receiver kept at a 2nd and the same receiver
 * kept at a 12th graded identically. The sync now keeps the flag (`dw_draft_facts.metadata.isKeeper`).
 *
 * 🛑 THE COST RULE IS MEASURED PER LEAGUE, NEVER ASSUMED. Sleeper does not publish a league's keeper
 * rule, and leagues differ: "kept at the round he was drafted", "one round earlier", "last round".
 * The draft history says most of these leagues keep at the SAME round (542 of 1,368 same-owner
 * repeats; 105 of 156 in one league) — but two keep 9 and 19 players and behave like dynasty drafts.
 * So a league earns a cost only when its OWN flagged keepers show the same-round rule: each keeper
 * slotted this season at the round he went in the season before. Anything else, or too few keepers
 * to tell, prices nothing and says so. A guessed rule would print a confident wrong round.
 *
 * Next season's cost under that rule is the round the player occupies in THIS season's draft —
 * drafted or kept. A player nobody drafted this season (a waiver pickup) has no cost on file: leagues
 * price those by rules we cannot see.
 */

/** One pick from `dw_draft_facts`. */
export type KeeperDraftPick = {
  playerId: string
  season: number
  round: number
  isKeeper: boolean
  /** What he cost in an auction draft. Absent or 0 in a snake draft. */
  price?: number | null
}

/** Flagged keepers needed before a league's rule counts as measured. */
export const MIN_MEASURED_KEEPERS = 5
/**
 * Share of them that must sit at their previous round for the same-round rule.
 *
 * Two thirds since 2026-11-20 (owner's decision; it was 0.7). Measured on the eight keeper leagues in
 * production: three clear it easily (31/35, 27/33, 18/18) and one sat at 24 of 35, 69%, a single
 * keeper short. Its other eleven are scattered one to seven rounds LATER, which is what keepers
 * bumped by a same-round clash look like, not a different rule. No league sits between 50% and 66%.
 */
const SAME_ROUND_SHARE = 2 / 3

/** How many drafts back a rule may be measured when the latest one flags too few keepers. */
const RULE_LOOKBACK_SEASONS = 2

export type KeeperCostRule =
  /** `measuredIn`: the earlier draft the rule was read from, when the latest one flags too few keepers. */
  | { rule: 'same_round'; season: number; measured: number; agreeing: number; measuredIn?: number }
  | { rule: null; season: number | null; measured: number; agreeing: number; reason: string }

/**
 * The league's keeper cost rule, measured on its latest drafted season: every flagged keeper there
 * that was also drafted the season before, and whether he sits at that same round.
 *
 * A platform does not always flag this season's keepers (one production league flagged 22 a year for three
 * years, then none in 2026). Too few flags says nothing about the rule, so the newest earlier draft that does
 * show it is used. A draft that shows a DIFFERENT rule ends the search.
 */
export function measureKeeperCostRule(picks: readonly KeeperDraftPick[]): KeeperCostRule {
  const latest = [...new Set(picks.map((p) => p.season))].sort((a, b) => b - a)[0]
  if (latest == null) {
    return { rule: null, season: null, measured: 0, agreeing: 0, reason: 'No draft on file for this league yet' }
  }
  const now = ruleInSeason(picks, latest)
  if (now.rule || now.measured >= MIN_MEASURED_KEEPERS) return now
  for (let season = latest - 1; season >= latest - RULE_LOOKBACK_SEASONS; season--) {
    const before = ruleInSeason(picks, season)
    if (before.rule) return { ...before, season: latest, measuredIn: season }
    if (before.measured >= MIN_MEASURED_KEEPERS) return now
  }
  return now
}

function ruleInSeason(picks: readonly KeeperDraftPick[], season: number): KeeperCostRule {
  const previousRound = new Map<string, number>()
  for (const p of picks) if (p.season === season - 1) previousRound.set(p.playerId, p.round)

  let measured = 0
  let agreeing = 0
  for (const p of picks) {
    if (p.season !== season || !p.isKeeper) continue
    const before = previousRound.get(p.playerId)
    if (before == null) continue
    measured += 1
    if (before === p.round) agreeing += 1
  }

  if (measured < MIN_MEASURED_KEEPERS) {
    return {
      rule: null,
      season,
      measured,
      agreeing,
      reason:
        measured === 0
          ? `No keepers are flagged in this league's ${season} draft, so its keeper cost rule is not measured`
          : `Only ${measured} flagged keeper${measured === 1 ? '' : 's'} in the ${season} draft — too few to measure this league's keeper cost rule`,
    }
  }
  if (agreeing / measured < SAME_ROUND_SHARE) {
    return {
      rule: null,
      season,
      measured,
      agreeing,
      reason: `This league does not keep players at the round they were drafted (${agreeing} of ${measured} keepers in ${season}), so keeper cost is not priced`,
    }
  }
  return { rule: 'same_round', season, measured, agreeing }
}

type PlayerKeeperCost = {
  /** The round keeping him costs next season. */
  costRound: number
  /** He was himself kept this season (slotted as a keeper), not freshly drafted. */
  keptThisSeason: boolean
}

/**
 * Next season's cost for each Sleeper player id, under a measured same-round rule. A player absent
 * from this season's draft has no entry — his cost is not on file, and null is never a round.
 */
export function keeperCostsBySleeperId(
  picks: readonly KeeperDraftPick[],
  rule: KeeperCostRule,
): Map<string, PlayerKeeperCost> {
  const out = new Map<string, PlayerKeeperCost>()
  if (rule.rule !== 'same_round') return out
  for (const p of picks) {
    if (p.season !== rule.season) continue
    out.set(p.playerId, { costRound: p.round, keptThisSeason: p.isKeeper })
  }
  return out
}

/**
 * The one id among this league's drafted players that a typed name can mean — or null when the
 * name matches none of them, or more than one (the stranger who shares his name is not him).
 */
export function draftedIdForName(candidateIds: readonly string[], drafted: ReadonlyMap<string, unknown>): string | null {
  const hits = [...new Set(candidateIds)].filter((id) => drafted.has(id))
  return hits.length === 1 ? hits[0]! : null
}

/** Auction buys, keepers left out, needed before a league's dollars can be priced in players. */
const MIN_OPEN_BUYS = 20

export type KeeperPriceRule = {
  /** The latest auction: next season's price is this one plus `raise`. */
  season: number
  /** Dollars added to a kept player's price each season. */
  raise: number
  measured: number
  agreeing: number
}

/**
 * An AUCTION league's keeper rule: last season's price plus a fixed raise, measured from its own flagged keepers.
 *
 * Two of the leagues we grade keep this way and every price was already on file, unread (measured 2026-12-22): one
 * adds $5 (120 of 123 keepers in 2026, 118 of 118 in 2025) and one adds $2. Their "rounds" mean nothing in an
 * auction, so the round rule found no agreement and every keeper deal there was refused.
 *
 * The same bar as the round rule: at least MIN_MEASURED_KEEPERS keepers, two thirds of them moved by one amount.
 */
export function measureKeeperPriceRule(picks: readonly KeeperDraftPick[]): KeeperPriceRule | null {
  const season = picks.reduce((max, p) => Math.max(max, p.season), -Infinity)
  if (!Number.isFinite(season)) return null
  const inSeason = (s: number) => picks.filter((p) => p.season === s)
  const priced = (rows: readonly KeeperDraftPick[]) => rows.filter((p) => (p.price ?? 0) > 0)
  const latest = inSeason(season)
  if (priced(latest).length * 2 < latest.length) return null

  for (let s = season; s >= season - RULE_LOOKBACK_SEASONS; s--) {
    const before = new Map(priced(inSeason(s - 1)).map((p) => [p.playerId, p.price!]))
    const raises = new Map<number, number>()
    let measured = 0
    for (const p of priced(inSeason(s))) {
      const last = p.isKeeper ? before.get(p.playerId) : undefined
      if (last == null) continue
      measured += 1
      raises.set(p.price! - last, (raises.get(p.price! - last) ?? 0) + 1)
    }
    if (measured < MIN_MEASURED_KEEPERS) continue
    const [raise, agreeing] = [...raises].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]!
    return raise >= 0 && agreeing / measured >= SAME_ROUND_SHARE ? { season, raise, measured, agreeing } : null
  }
  return null
}

/** What next season's right to keep each player costs, in the league's own terms. */
export type DraftKeeperCosts =
  | { ok: true; by: 'round'; season: number; byId: Map<string, { round: number }> }
  | {
      ok: true
      by: 'price'
      season: number
      raise: number
      /** Next season's price: what he went for, plus the raise. */
      byId: Map<string, { price: number }>
      /** What everyone else went for in that auction: the league's own price of a player. */
      openBuys: Array<{ playerId: string; price: number }>
    }
  | { ok: false; reason: string }

/** Every cost the league's drafts can prove, by whichever rule they show. `season` is the draft they must include. */
export function keeperCostsFromDrafts(picks: readonly KeeperDraftPick[], season: number): DraftKeeperCosts {
  const usable = picks.filter((p) => p.season <= season)
  const notOnFile = { ok: false as const, reason: `This league’s ${season} draft is not on file, so next season’s keeper costs are unknown` }
  const price = measureKeeperPriceRule(usable)
  if (!price) {
    const rule = measureKeeperCostRule(usable)
    if (rule.rule !== 'same_round') return { ok: false, reason: rule.reason }
    if (rule.season !== season) return notOnFile
    return { ok: true, by: 'round', season, byId: new Map([...keeperCostsBySleeperId(usable, rule)].map(([id, c]) => [id, { round: c.costRound }])) }
  }
  if (price.season !== season) return notOnFile
  const rows = usable.filter((p) => p.season === season && (p.price ?? 0) > 0)
  const openBuys = rows.filter((p) => !p.isKeeper).map((p) => ({ playerId: p.playerId, price: p.price! }))
  if (openBuys.length < MIN_OPEN_BUYS) return { ok: false, reason: `Too few players were bought in this league’s ${season} auction to price its dollars` }
  return { ok: true, by: 'price', season, raise: price.raise, byId: new Map(rows.map((p) => [p.playerId, { price: p.price! + price.raise }])), openBuys }
}

/** One `dw_draft_facts` row as a keeper pick. Null without a season. */
export function keeperPickFromFact(row: { playerId: string; season: number | null; round: number; metadata: unknown }): KeeperDraftPick | null {
  if (row.season == null) return null
  const meta = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {}
  const price = Number(meta.auctionAmount)
  return {
    playerId: row.playerId,
    season: row.season,
    round: row.round,
    isKeeper: meta.isKeeper === true,
    ...(Number.isFinite(price) && price > 0 ? { price } : {}),
  }
}
