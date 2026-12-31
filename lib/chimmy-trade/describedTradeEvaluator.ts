import 'server-only'

import { prisma } from '@/lib/prisma'
import { evaluateTrade } from '@/lib/decision-os/trade/evaluateTrade'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import type { GradeInputs } from '@/lib/decision-os/trade/tradeGradeInputs'
import { explainPlayerValue, seasonGamesForValue, type ScoringContext, type ValueBasis } from '@/lib/trade-value/valueEngine'
import { newestProjectionSeason } from '@/lib/af-projections/readAfProjections'
import { footballSlotNames } from '@/lib/core-app/slotEligibility'
import { AF_SNAPSHOT_SCORING_FORMAT } from '@/lib/af-projections/types'
import { normalizePlayerName } from '@/lib/player-identity/playerIdentityResolution'
import { MAX_NAME_CANDIDATES, extractPlayerNameCandidates, splitSides } from './tradeSentence'
import {
  scoringContextFromWorld,
  scoringFormatFromPresetId,
} from '@/lib/decision-os/trade/scoringContextFromWorld'

/** Every projection this module prices is an `AFProjectionSnapshot.rosProjection`. */
const AF_PROJECTION_FORMAT = scoringFormatFromPresetId(AF_SNAPSHOT_SCORING_FORMAT)

/**
 * "IS CHASE FOR GIBBS FAIR?" — grading a trade the user DESCRIBES.
 *
 * ⚠ THIS IS THE TRADE QUESTION PEOPLE ACTUALLY ASK, and it was the only one with
 * no grounded answer. The pending-proposal path reads
 * `redraft_trade_proposals`, which is empty in production; the history path reads
 * settled Sleeper trades. Neither can price a hypothetical. This one needs no
 * proposal row at all — just player values and the league's scoring.
 *
 * ⚠ VALUE NO LONGER COMES FROM ADP ALONE, AND THE REASON IT USED TO IS NOW OBSOLETE.
 *
 * This header used to read: "`fantasy_projections` holds 998 rows keyed by player id, so it
 * cannot answer a question typed as prose." True of that table, and it is why ADP — name-keyed,
 * 94,089 NFL rows over 3,152 distinct names — was the only basis a described trade could use
 * while the Sleeper-id crosswalk resolved 42%.
 *
 * `AFProjectionSnapshot` is a different table: ~19,556 rows carrying `playerName` directly, so a
 * prose question CAN reach it. Same for `allFantasy_market_player_values`. So this path now
 * consults, in the engine's own order of precedence:
 *
 *     rest-of-season projection  →  published market value  →  ADP
 *
 * ⚠ AND IT STILL SAYS WHICH ONE IT USED, PER PLAYER. "Priced off projected points", "priced off
 * the market" and "priced off draft position" are three different claims with three different
 * confidences, and a block that blurred them would be worse than the ADP-only one it replaces —
 * a mixed-basis trade where both sides look equally well-founded is exactly how a bad grade gets
 * believed.
 *
 * 🛑 THE PRECEDENCE IS NOT REIMPLEMENTED HERE. `explainPlayerValue` decides it and reports the
 * basis it chose; this module reads that report. Choosing a basis locally would be a second
 * implementation of the pricing rule, drifting the first time either side changed.
 *
 * ⚠ IT REFUSES RATHER THAN GUESSING THE SIDES. Splitting "A and B for C" wrongly
 * produces a confident grade for a trade nobody proposed. When the message does
 * not clearly separate into two sides, or when one side prices to nothing, this
 * returns what it COULD price and declines to grade.
 */

/** A trade nobody would type: guards the name-candidate scan and the IN clause. */
const MAX_CANDIDATES = MAX_NAME_CANDIDATES
/** Deepest slice in `adp_data`; used when the league's own settings find nothing. */
const FALLBACK_FORMAT = 'redraft'
const FALLBACK_SCORING = 'standard'

type AdpRow = { playerName: string; position: string; team: string; adp: number }

/*
 * The sentence splitter and name scan moved to `tradeSentence.ts`, a module with no imports, so the
 * price shortcut that runs on every chat message can use them without loading this one. Re-exported
 * so `tradeScenarioGrounding.ts`, `lineupScenarioGrounding.ts` and the tests keep their import path.
 */
export { extractPlayerNameCandidates, splitSides }

export interface DescribedTradeLeague {
  scoring: string | null
  leagueVariant: string | null
  /** `roster_positions`. When present the real shape is used and the label is not consulted. */
  starters?: unknown
  settings?: unknown
  rosterSize?: number | null
  irSlots?: number | null
  taxiSlots?: number | null
  teamCount?: number | null
}

/** The ONE reading of "is this a dynasty league" in this module — ADP slice and market concept share it. */
function isDynastyVariant(league: DescribedTradeLeague | null): boolean {
  return Boolean(league?.leagueVariant?.toLowerCase().includes('dynasty'))
}

/**
 * The league's scarcity context, from ROSTER SLOTS when they exist and from the scoring LABEL only
 * when they do not.
 *
 * 🛑 THE LABEL PATH IS A FALLBACK, NOT THE DESIGN, AND IT IS MEASURABLY LOSSY. It asked
 * `s.includes('2qb')`, so a league became 2QB if and only if somebody had typed that exact
 * substring. Measured against eleven plausible spellings it missed five — "Two QB Dynasty",
 * "TWO-QB", "QB2 Required", "2-QB", "startTwoQb" — and each miss priced that league's quarterbacks
 * at the 1-QB multiplier (0.85) instead of ~1.53. Roster slots cannot be misspelled.
 *
 * ⚠ AND THE LABEL PATH CANNOT SEE A 4-QB LEAGUE AT ALL. `is2QB` is a boolean; the shape carries the
 * count. That is why the fallback is kept narrow rather than improved.
 */
export function scoringContextFor(league: DescribedTradeLeague): ScoringContext {
  const starterSlots = Array.isArray(league.starters)
    ? footballSlotNames((league.starters as unknown[]).filter((x) => typeof x === 'string'))
    : null

  if (starterSlots && starterSlots.length > 0 && league.teamCount && league.teamCount >= 2) {
    const fromShape = scoringContextFromWorld({
      teams: league.teamCount,
      starterSlots,
      rosterSize: league.rosterSize ?? null,
      irSlots: league.irSlots ?? null,
      taxiSlots: league.taxiSlots ?? null,
      scoringSettings: league.settings,
    })
    if (fromShape?.shape) {
      /*
       * The label still supplies scoring facts the settings blob may not carry — a league imported
       * without `scoring_settings` can still be named "…PPR TEP". Shape wins for structure; the
       * label fills only what the settings left null.
       */
      const s = (league.scoring ?? '').toLowerCase()
      return {
        ...fromShape,
        scoringFormat:
          fromShape.scoringFormat ??
          (s.includes('half') ? 'half_ppr' : s.includes('ppr') ? 'ppr' : null),
        tePremium:
          fromShape.tePremium ?? (s.includes('te_premium') || s.includes('tep') ? 0.5 : null),
      }
    }
  }

  /*
   * No shape — but the RULEBOOK can still be read, and it outranks the label here exactly as it
   * does above. Only the structural booleans are label-only on this path.
   */
  const fromSettings = scoringContextFromWorld({ teams: 0, starterSlots: null, scoringSettings: league.settings })
  const s = (league.scoring ?? '').toLowerCase()
  return {
    isSuperflex: s.includes('superflex') || s.includes('sflex'),
    is2QB: s.includes('2qb'),
    tePremium: fromSettings?.tePremium ?? (s.includes('te_premium') || s.includes('tep') ? 0.5 : null),
    /*
     * 🛑 UNKNOWN IS null, NOT 'standard'. This used to default a league with no rulebook and no
     * label to 'standard', which cost nothing while the PPR lift was absolute (standard = no lift).
     * Once the engine converts a full-PPR projection DOWN to the league's format, that guess would
     * cut every receiver in an unlabelled league by up to ~9% on no evidence at all.
     */
    scoringFormat:
      fromSettings?.scoringFormat ?? (s.includes('half') ? 'half_ppr' : s.includes('ppr') ? 'ppr' : null),
  }
}

/** What every source found for one named player, plus the engine's verdict on it. */
type PricedPlayer = {
  playerName: string
  position: string
  team: string | null
  adp: number | null
  /** REST OF SEASON points. Never the per-game figure — see the lookup. */
  rosProjection: number | null
  marketValue: number | null
  value: number
  basis: ValueBasis
}

/** Positions this path cannot price honestly: IDP values need a league AND a sleeperId. */
const IDP_POSITIONS = new Set(['LB', 'DL', 'DE', 'DT', 'DB', 'CB', 'S', 'SS', 'FS', 'ILB', 'OLB'])

/** How each basis is described to the model. The wording carries the confidence. */
const BASIS_PHRASE: Record<ValueBasis, string> = {
  projection: 'projected points',
  market: 'published market value',
  none: 'draft position only',
  idp: 'defensive scarcity',
}

/**
 * Grade a trade described in the message. Returns null when the message is not
 * about a trade at all, so the prompt gains no empty section.
 */
type DescribedGrade = (args: {
  leagueId: string
  userId: string
  give: GradeInputs
  get: GradeInputs
}) => Promise<TradeGradeView & { receiptId?: string | null }>

/*
 * Through the one trade engine (design step 7, 2026-09-27): the same letter `gradeDeal` gave, now saved
 * as a receipt the answer can name. Not the viewer's side — a prose trade does not say whose it is.
 */
const defaultDescribedGrade: DescribedGrade = async ({ leagueId, userId, give, get }) => {
  const receipt = await evaluateTrade({ surface: 'chimmy-described', leagueId, userId, give, get, viewerSide: false })
  return { ...receipt.grade, receiptId: receipt.receiptId }
}

export async function buildDescribedTradeContext(args: {
  message: string
  leagueId: string | null
  sport: string
  /** The signed-in user — the one grader needs it. Without one there is no letter. */
  userId?: string | null
  /** Injected in tests; defaults to the one grader. */
  gradeDeal?: DescribedGrade
}): Promise<string | null> {
  const { message, leagueId, sport } = args
  if (!message?.trim()) return null

  const sides = splitSides(message)
  const candidates = extractPlayerNameCandidates(message)
  if (candidates.length === 0) return null
  // One name and no separator is a player question, not a trade.
  if (!sides && candidates.length < 2) return null

  let league: DescribedTradeLeague | null = null
  if (leagueId) {
    const row = await prisma.league
      .findUnique({
        where: { id: leagueId },
        select: {
          scoring: true, leagueVariant: true,
          starters: true, settings: true, rosterSize: true, irSlots: true, taxiSlots: true,
          _count: { select: { teams: true } },
        },
      })
      .catch(() => null)
    if (row) {
      league = {
        scoring: row.scoring, leagueVariant: row.leagueVariant,
        starters: row.starters, settings: row.settings, rosterSize: row.rosterSize,
        irSlots: row.irSlots, taxiSlots: row.taxiSlots,
        teamCount: row._count?.teams ?? null,
      }
    }
  }

  let rows: AdpRow[] = []
  try {
    const found = await prisma.adpDataRecord.findMany({
      where: { playerName: { in: candidates }, sport: { equals: sport, mode: 'insensitive' } },
      select: { playerName: true, position: true, team: true, adp: true, format: true, scoring: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_CANDIDATES * 8,
    })
    /*
     * A player carries a row per format/scoring combination. Prefer the slice
     * matching this league, then the deepest general slice — never mix bases
     * across the two sides of one trade, which would price them on different
     * scales and call the result fair.
     */
    const preferredFormat = isDynastyVariant(league) ? 'dynasty' : FALLBACK_FORMAT
    const preferredScoring = (league?.scoring ?? '').toLowerCase().includes('ppr')
      ? 'ppr'
      : FALLBACK_SCORING
    const best = new Map<string, AdpRow>()
    for (const pass of [
      (r: (typeof found)[number]) => r.format === preferredFormat && r.scoring === preferredScoring,
      (r: (typeof found)[number]) => r.format === preferredFormat,
      () => true,
    ]) {
      for (const r of found) {
        if (best.has(r.playerName)) continue
        if (!pass(r)) continue
        best.set(r.playerName, {
          playerName: r.playerName,
          position: r.position,
          team: r.team,
          adp: r.adp,
        })
      }
    }
    rows = [...best.values()]
  } catch {
    return null
  }

  /*
   * ── The two sources that were unreachable when this module was written ──────────────────
   *
   * Both are name-keyed, so a prose question reaches them; both are best-effort, so a failure
   * degrades to the ADP-only behaviour this path has always had rather than losing the answer.
   *
   * ⚠ ONLY `rosProjection` IS TAKEN, NEVER `afProjection`. The engine expects a REST-OF-SEASON
   * total and `afProjection` is PER GAME — substituting it understates a player by roughly the
   * weeks remaining, and it would look entirely plausible.
   */
  const byName = <T extends { playerName: string | null }>(list: T[]) => {
    const m = new Map<string, T>()
    for (const r of list) {
      const k = normalizePlayerName(String(r.playerName ?? ''))
      if (k && !m.has(k)) m.set(k, r)
    }
    return m
  }

  /*
   * 🛑 THE MARKET ROW WAS THE HIGHEST PRICE ACROSS EVERY FORMAT. One player holds a row per
   * `leagueConcept` (dynasty and redraft at genuinely different numbers), and this read took all of
   * them `orderBy marketValue desc` and kept the first per name — so a redraft trade was priced off
   * a rookie's DYNASTY value, and vice versa, whichever was larger. Now only the league's own
   * concept is read. With no league there is no concept to read, so no market value is used at all:
   * guessing one is the bug, and the projection / ADP bases below still apply.
   */
  const marketConcept = league ? (isDynastyVariant(league) ? 'dynasty' : 'redraft') : null
  const projSeason = await newestProjectionSeason(sport).catch(() => null)
  const [projRows, marketRows] = await Promise.all([
    projSeason == null
      ? Promise.resolve([])
      : prisma.aFProjectionSnapshot
          .findMany({
            where: { sport, season: projSeason, playerName: { in: candidates } },
            select: { playerName: true, position: true, rosProjection: true, week: true, computedAt: true },
            orderBy: [{ week: { sort: 'desc', nulls: 'last' } }, { computedAt: 'desc' }],
            take: MAX_CANDIDATES * 6,
          })
          .catch(() => []),
    marketConcept == null
      ? Promise.resolve([])
      : prisma.allFantasyMarketPlayerValue
          .findMany({
            where: { published: true, sport, leagueConcept: marketConcept, playerName: { in: candidates } },
            select: { playerName: true, position: true, marketValue: true },
            orderBy: { marketValue: 'desc' },
            take: MAX_CANDIDATES * 4,
          })
          .catch(() => []),
  ])

  const projByName = byName(projRows)
  const marketByName = byName(marketRows)

  /*
   * ⚠ THE UNION, NOT THE ADP LIST. A player with a projection but no ADP row used to be
   * "no value on file" — which was true of ADP and false of us.
   */
  const merged = new Map<string, { playerName: string; position: string; team: string | null }>()
  for (const r of rows) {
    merged.set(normalizePlayerName(r.playerName), { playerName: r.playerName, position: r.position, team: r.team })
  }
  for (const [k, r] of projByName) {
    if (!merged.has(k)) merged.set(k, { playerName: r.playerName ?? '', position: r.position ?? '', team: null })
  }
  for (const [k, r] of marketByName) {
    if (!merged.has(k)) merged.set(k, { playerName: r.playerName ?? '', position: r.position ?? '', team: null })
  }
  if (merged.size === 0) return null

  const adpByName = byName(rows)
  const scoring = league ? scoringContextFor(league) : null

  const priced: PricedPlayer[] = [...merged.entries()].map(([k, base]) => {
    const adp = adpByName.get(k)?.adp ?? null
    const ros = projByName.get(k)?.rosProjection ?? null
    const market = marketByName.get(k)?.marketValue ?? null
    const d = explainPlayerValue({
      projection: ros,
      adp,
      position: base.position,
      marketValue: market,
      idpValue: null,
      scoring,
      projectionScoringFormat: ros != null ? AF_PROJECTION_FORMAT : null,
      projectionSeasonGames: ros != null ? seasonGamesForValue(sport) : null,
    })
    return {
      playerName: base.playerName,
      position: base.position,
      team: base.team,
      adp,
      rosProjection: ros,
      marketValue: market,
      value: d.value,
      basis: d.basis,
    }
  })

  const unresolved = candidates.filter((c) => !merged.has(normalizePlayerName(c)))

  /*
   * ⚠ THE HEADLINE NAMES THE MIX. Every player priced off projections is a different claim from
   * every player priced off draft position, and a trade spanning both is weaker than either.
   */
  const bases = [...new Set(priced.map((p) => p.basis))]
  const headline =
    bases.length === 1
      ? `DESCRIBED TRADE — every player priced from ${BASIS_PHRASE[bases[0]]}.`
      : `DESCRIBED TRADE — MIXED BASES: ${bases.map((b) => BASIS_PHRASE[b]).join(' and ')}. Say so; the sides are not equally well-founded.`
  const lines: string[] = [headline]

  for (const p of priced) {
    const detail: string[] = []
    if (p.rosProjection != null) detail.push(`${p.rosProjection.toFixed(1)} projected points (rest of season)`)
    if (p.marketValue != null) detail.push(`market ${p.marketValue.toLocaleString()}`)
    if (p.adp != null) detail.push(`ADP ${p.adp.toFixed(1)}`)
    lines.push(
      `- ${p.playerName} (${p.position}${p.team ? `, ${p.team}` : ''}): trade value ${p.value}, from ${BASIS_PHRASE[p.basis]}${detail.length ? ` — ${detail.join(', ')}` : ''}.`,
    )
  }

  /*
   * 🛑 DEFENDERS ARE NOT PRICED HERE, AND SILENCE ABOUT THAT IS THE DANGEROUS PART. An IDP value
   * needs the league's own defensive slots AND a sleeperId, neither of which a prose question
   * reliably carries. Without this line a linebacker priced off his ADP looks exactly like a
   * receiver priced off his projection, and the grade reads as sound.
   */
  const idpNames = priced.filter((p) => IDP_POSITIONS.has(p.position.toUpperCase())).map((p) => p.playerName)
  if (idpNames.length > 0) {
    lines.push(
      `⚠ ${idpNames.join(', ')} ${idpNames.length === 1 ? 'is a defensive player' : 'are defensive players'}, and this path cannot price defenders properly — an IDP value needs the league's own defensive starting slots. Any number above for ${idpNames.length === 1 ? 'him' : 'them'} is borrowed from a different basis. Say that plainly before giving a verdict.`,
    )
  }

  const left = sides ? priced.filter((p) => sides.left.includes(p.playerName)) : []
  const right = sides ? priced.filter((p) => sides.right.includes(p.playerName)) : []

  if (left.length === 0 || right.length === 0) {
    /*
     * Either no separator, or everything landed on one side. Both mean the two
     * halves of the deal are not established, and a grade would be invented.
     */
    lines.push(
      'NOT GRADED: the two sides of this trade could not be separated with confidence. Give the values above, say you could not tell which players are going which way, and ask the user to phrase it as "X for Y". Do NOT compute a fairness verdict yourself.',
    )
    if (unresolved.length > 0) {
      lines.push(`No value on file for: ${unresolved.join(', ')}. Never invent one.`)
    }
    return lines.join('\n')
  }

  /*
   * 🛑 THE ONE GRADE, OR NO LETTER (2026-09-24). This used to grade the deal itself — its own
   * ADP/projection prices into the canonical fairness grader, ONE letter for both sides — so the same
   * trade typed into Chimmy and built in the Trade Center got different letters. Now:
   *   - in a league, the letter is the one every trade surface shows (`leagueTradeGrader`), taken on
   *     this league's values, from side 1's point of view (it sends the left of "X for Y");
   *   - with no league there is no letter, which is the Trade Center's rule too: a grade is taken on
   *     a league's own values and rules. The values above still stand as context.
   * Roster need is not priced here: a prose trade does not say whose roster either side is.
   */
  const sideNames = (ps: PricedPlayer[]) => ps.map((p) => p.playerName).join(', ')
  const oneGrade =
    args.leagueId && args.userId
      ? await (args.gradeDeal ?? defaultDescribedGrade)({
          leagueId: args.leagueId,
          userId: args.userId,
          give: { assets: left.map((p) => ({ kind: 'player' as const, name: p.playerName })), unpriceable: [] },
          get: { assets: right.map((p) => ({ kind: 'player' as const, name: p.playerName })), unpriceable: [] },
        }).catch((): TradeGradeView & { receiptId?: string | null } => ({ graded: false, reason: 'the trade could not be graded just now.', basis: null }))
      : null

  if (!oneGrade) {
    lines.push(
      `Side 1 (${sideNames(left)}). Side 2 (${sideNames(right)}).`,
      `NOT GRADED: ${args.leagueId ? 'no signed-in manager to read this league as' : 'no league is in context'}. AllFantasy grades a trade on a league’s own values and rules and gives the same grade on every screen, so there is no letter without one. Give the values above as context, and offer to grade it in one of the user’s leagues. Do NOT assign a letter yourself.`,
    )
  } else if (!oneGrade.graded) {
    lines.push(
      `Side 1 (${sideNames(left)}). Side 2 (${sideNames(right)}).`,
      `NOT GRADED: ${oneGrade.reason} Do NOT assign a letter yourself.`,
    )
  } else {
    const valueOf = (side: 'give' | 'get') =>
      oneGrade.lines
        .filter((l) => l.side === side)
        .map((l) => `${l.name} ${l.leagueValue == null ? 'unpriced' : l.leagueValue.toLocaleString()}`)
        .join(', ')
    lines.push(
      `GRADE — the one AllFantasy grade, the same the Trade Center gives this trade, taken on this league's values (${oneGrade.basis}):`,
      `- Side 1 (${sideNames(left)}) gets ${oneGrade.letter} — ${oneGrade.label} for side 1. Side 2 (${sideNames(right)}) gets ${oneGrade.partnerLetter}.`,
      `- League value: side 1 sends ${oneGrade.giveValue.toLocaleString()} (${valueOf('give')}); side 2 sends ${oneGrade.getValue.toLocaleString()} (${valueOf('get')}).`,
      ...oneGrade.moves.map((m) => `- ${m.name}: ${m.base.toLocaleString()} market → ${m.leagueValue.toLocaleString()} here, because ${m.reasons.join('; ')}.`),
      '- The per-player values listed earlier are context on a different basis. Quote these league values and this letter as the verdict; state no other grade.',
      ...(oneGrade.receiptId ? [`- Evaluation receipt: ${oneGrade.receiptId}.`] : []),
    )
  }

  if (unresolved.length > 0) {
    lines.push(
      `No value on file for: ${unresolved.join(', ')}. They are NOT included in the totals above — say so, and never invent a value for them.`,
    )
  }

  lines.push(
    'RULES: this is an opinion on value, not an instruction. AllFantasy never accepts or rejects a trade; point the user to their platform to act.',
  )

  return lines.join('\n')
}
