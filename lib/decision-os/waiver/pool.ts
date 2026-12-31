/**
 * The waiver-wire pool for one league — the input `loadWaiverWorldFacts` deliberately does not load.
 *
 * 🛑 THIS IS THE THING THAT MADE `waiverDecision` UNPRODUCIBLE. `packet.ts` recorded the blocker
 * exactly: "`WaiverAIEngineInput` needs `availablePlayers`, the waiver wire pool, which the legacy
 * route already holds and `loadWaiverWorldFacts` does not load." The legacy route holds it because
 * the CLIENT posts it (`availablePlayers: z.array(...).min(1)` on /api/waiver-ai/engine) — there is
 * no server-side assembly there to reuse. This module is that assembly.
 *
 * ⚠ IT IS THE SAME RESOLVER AND THE SAME SUBTRACTION THE OLD WAIVER ASSISTANT USED
 * (`lib/ai/waivers/waiverRecommendationService.ts`, retired 2026-09-30 — /api/ai/waivers/recommend
 * now reads THIS module), reused rather than re-derived. Two answers to
 * "who is available in this league" is the bug; the assistant and the packet must not be able to
 * disagree about it.
 *
 * ── 🛑 A POOL OF NAMES COULD NEVER PRODUCE A RECOMMENDATION ───────────────────────────────────
 * Measured on origin/main 2026-09-17: this module sent `{id, name, position}`, so `suggest.ts` read
 * `value` as 0 and `scoreWaiverCandidates` skipped every candidate (`value < 200`). Every waiver
 * answer — Chimmy's and the Decision OS card's — was therefore "Hold your FAAB/priority", whatever
 * was on the wire. That is the last open gap from the /core league-view brief's item 4.
 *
 * ⚠ AND A PRICE ALONE IS NOT ENOUGH, which is why the rosters are loaded too. Worked through the
 * scorer's own weights with prices but no roster context, a 3,000-value back scores ~33 — "Monitor",
 * never "Add" — because `needFit` falls back to its neutral 20 and no drop can be named. The scorer
 * needs three things: a price, the asker's slotted roster, and every roster in the league (the median
 * behind "your weakest slot"). All three come from the reads this module already made, plus one
 * player-row lookup and one value payload.
 *
 * ⚠ PRICED UNDER THIS LEAGUE'S OWN RULES. `playerValueForLeague` applies the per-position reception
 * weight a flat chart cannot express — the same call the player card and the trade verdict make. A
 * waiver board priced off a generic PPR chart under a "priced for this league" label is the failure
 * `league-view-scoring-audit` recorded twice.
 *
 * ⚠ AN UNPRICED WIRE IS REPORTED, NOT SCORED AS ZERO. `pricing` carries the coverage, the DCO turns
 * it into uncertainty, and the decision says the wire could not be priced rather than "no qualifying
 * targets" — which a reader would take for "nobody is worth adding".
 */
import { prisma } from '@/lib/prisma'
import { usesNflPrices } from '@/lib/trade-intel/nflPrices'
import { rosterIdForPoolRow } from '@/lib/waiver-wire/nflRosterIdForPoolRow'
import { countTowardRosterLimit, leagueRosterLimit } from '@/lib/league/rosterLimit'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { getPlayerPoolForSport } from '@/lib/sport-teams/SportPlayerPoolResolver'
import { sleeperIdWhere } from '@/lib/player-identity/externalIdNamespace'
import { espnSportOf, sleeperReadableRostersWithGaps } from '@/lib/core-app/rosterIdSpace'
import { slotNamesOf } from '@/lib/core-app/slotEligibility'
import { declaredAvailability } from '@/lib/core-app/declaredAvailability'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { computeTeamNeeds, type TeamNeedsMap } from '@/lib/waiver-engine/team-needs'
import type { WaiverRosterPlayer } from '@/lib/waiver-engine/waiver-scoring'

/** One player on the wire, as the scorer consumes him. */
export interface WaiverPoolCandidate {
  id: string
  name: string
  position: string
  team: string | null
  age: number | null
  /** League-adjusted market value. 0 when this league's chart does not carry him. */
  value: number
  /** The week his club is on bye, when the schedule answers. */
  byeWeek: number | null
}

export interface WaiverPoolPricing {
  /** Available players carrying a value. */
  priced: number
  /** Available players considered. */
  total: number
  /** How they were priced, for the record. Null when no value set resolved at all. */
  basis: string | null
}

export interface WaiverPool {
  /** Live snapshot for the claim preview only. Never replace scoring/receipt keys with transaction IDs. */
  claimContext?: {
    platform: string | null
    rosterId: string
    balance: number | null
    priority: number | null
    held: number
    limit: number | null
    transactionIds: Map<string, string | null>
  } | null
  availablePlayers: WaiverPoolCandidate[]
  /**
   * The asker's own players, slotted and priced.
   *
   * ⚠ WITHOUT THIS THE ENGINE CANNOT NAME A DROP: `findDropCandidate` reads `ctx.rosterPlayers` and
   * returns null on an empty one, so "who do I drop" had no answer to give.
   */
  myRoster: WaiverRosterPlayer[]
  /** Every roster in the league, priced — the league median behind "your weakest slot". */
  leagueRosters: { players: WaiverRosterPlayer[] }[]
  /** The league's own slots, one name each (`slotNamesOf`), for the slot maths. */
  rosterPositions: string[]
  /** The traits the scorer reads, taken from the market context so no predicate is re-derived. */
  leagueTraits: { numTeams: number; isSF: boolean; isTEP: boolean; isDynasty: boolean }
  /** The week the bye-cluster maths is relative to. Null when no projection week is on file. */
  currentWeek: number | null
  /**
   * This season's byes, by club, read from the schedule.
   *
   * 🛑 THE TABLE THIS REPLACES WAS THE 2025 SLATE, hardcoded in `team-needs.ts` and used in 2026, so
   * every bye warning named last year's weeks. Empty here means the schedule could not answer, and
   * no bye cluster is produced at all — a missing warning, never a wrong one.
   */
  byeWeekByClub: Record<string, number>
  /**
   * The asker's needs, depth and bye clusters, computed HERE rather than inside the engine.
   *
   * ⚠ PRECOMPUTED FOR THE REASON `WaiverContextAssembler` ALREADY DOES IT: the engine recomputes this
   * itself only when it is not supplied, so handing it over guarantees the assistant and the scorer
   * see the same needs — and it keeps the season's bye slate a server read, which is where the
   * schedule lives.
   */
  teamNeeds: TeamNeedsMap | null
  /**
   * What the trade market says a hole at each position costs (`learnedInGrades.tradeNeedEvidence`), for the league's
   * own book — only with `TRADE_LEARNED_NEED=on`, NFL only. Evidence for the "fills a need" line; moves no score.
   */
  tradeNeedEvidence?: Readonly<Record<string, string>>
  /**
   * True when the pool is a bounded slice rather than the whole wire.
   *
   * ⚠ REPORTED, NOT HIDDEN. `runWaiverClaimDecision` takes `poolIncomplete` and the decision's
   * honesty depends on it: a recommendation drawn from the top 300 is a recommendation from a
   * SAMPLE, and saying so is the difference between "the best add" and "the best add we looked at".
   */
  poolIncomplete: boolean
  /** Rosters found for this league. Zero means the subtraction below was vacuous. */
  leagueRosterCount: number
  pricing: WaiverPoolPricing
  /**
   * An ESPN league's rostered ids the identity map could not translate, and what became of them.
   * Null for every other league. `unnamed` is the residual: rostered ids we could not even name, so
   * nothing was subtracted for them — a caller that cannot afford a rostered player on the wire must
   * refuse when it is non-zero.
   */
  untranslatedRostered: { ids: number; excludedFromWire: number; unnamed: number } | null
  /**
   * A pasted Yahoo league only (declaredAvailability.ts): rostered players no Sleeper-id read can see.
   * `verified: false` means the league is below the coverage bar and `availablePlayers` is EMPTY — not
   * because the wire is bare, but because nobody can be called available. A caller must say so.
   */
  declaredRostered?: { verified: boolean; unmatched: number } | null
}

/** Matches the assistant's `deep` mode. A larger slice costs one query, not one per player. */
const POOL_LIMIT = 300

/** A Sleeper id is all digits. Anything else in that column is a provider id and joins nowhere. */
const SLEEPER_ID = /^\d+$/

type RosterRow = { id: string; platformUserId: string; playerData: unknown }

/**
 * The trade market's sentence per position for a hole there, for this league's book — or nothing. NFL only (the need
 * learner reads NFL trades), and only with `TRADE_LEARNED_NEED=on`, the same switch that lets the measured premium into
 * the trade grade. Evidence for the pickup's "fills a need" line; it moves no score and no bid.
 */
async function loadTradeNeedEvidence(sport: string, traits: { isSF: boolean; isDynasty: boolean }): Promise<Record<string, string> | undefined> {
  if (String(sport).trim().toUpperCase() !== 'NFL') return undefined
  const { learnedNeedOn, loadLearnedTables, tradeNeedEvidence } = await import('@/lib/trade-market/learnedInGrades')
  if (!learnedNeedOn()) return undefined
  const { bookKey } = await import('@/lib/trade-market/formatMarkets')
  const book = bookKey({ format: traits.isDynasty ? 'DYNASTY' : 'REDRAFT', qbFormat: traits.isSF ? 'SUPERFLEX' : 'ONE_QB' })
  return tradeNeedEvidence(await loadLearnedTables(prisma), book)
}

/** The slots `Roster.playerData` distinguishes, in the vocabulary the scorer reads. */
function slotsOf(playerData: unknown): Map<string, WaiverRosterPlayer['slot']> {
  const pd = (playerData ?? {}) as Record<string, unknown>
  const out = new Map<string, WaiverRosterPlayer['slot']>()
  const put = (key: string, slot: WaiverRosterPlayer['slot']) => {
    const v = pd[key]
    if (!Array.isArray(v)) return
    for (const raw of v) {
      const id = raw == null ? '' : String(raw)
      /*
       * ⚠ A STORED LINEUP CARRIES NO EMPTY-SLOT MARKER in this codebase, so a falsy entry is an
       * empty slot rather than a player. Counting one would invent a starter.
       */
      if (id && !out.has(id)) out.set(id, slot)
    }
  }
  put('starters', 'starter')
  put('reserve', 'ir')
  put('taxi', 'taxi')
  put('players', 'bench')
  return out
}

export async function loadWaiverPool(leagueId: string, sport: string, rosterId?: string | null): Promise<WaiverPool> {
  const [league, rosterRows, pool, projectionWeek] = await Promise.all([
    prisma.league
      .findUnique({ where: { id: leagueId }, select: { settings: true, leagueType: true, leagueSize: true, season: true, platform: true, rosterSize: true, irSlots: true, sport: true } })
      .catch(() => null),
    prisma.roster
      .findMany({ where: { leagueId }, select: { id: true, platformUserId: true, playerData: true, waiverPriority: true, faabRemaining: true } })
      .catch(() => []),
    getPlayerPoolForSport(sport, { limit: POOL_LIMIT }),
    import('@/lib/core-app/playerProjections')
      .then((m) => m.latestProjectionWeek())
      .catch(() => null),
  ])
  /*
   * A foreign league's ids (Fleaflicker, MFL, ...) collide with real Sleeper ids; strip them before any
   * lookup. An ESPN league's are translated — read raw, a rostered Stafford (ESPN 12483) was never
   * "rostered" in Sleeper's space, so he was recommended as an add.
   */
  const { rosters: leagueRosters, untranslatedEspnIds } = await sleeperReadableRostersWithGaps(
    rosterRows as RosterRow[],
    league?.platform,
    // An ESPN league of another sport is stripped, never put through the NFL crosswalk; a native one
    // keeps its catalog ids for this sport's pool, as before.
    espnSportOf(league?.platform, sport),
  )

  /*
   * The season's byes. The league's own season decides, falling back to the projection feed's — the
   * schedule is keyed on the season, and asking for the wrong one returns nothing rather than
   * somebody else's slate.
   */
  const season = league?.season ?? Number(projectionWeek?.season ?? NaN)
  const byeWeekByClub = Number.isFinite(season)
    ? await import('@/lib/core-app/byeWeekMap')
        .then((m) => m.resolveByeWeekMap(season, sport))
        .catch(() => ({} as Record<string, number>))
    : {}

  /*
   * ⚠ EVERY ROSTER IN THE LEAGUE, NOT JUST THE ASKER'S. A pool that subtracts only your own players
   * recommends people already rostered by your opponents — confidently, and with a FAAB bid attached.
   * That is worse than no recommendation, because it looks actionable.
   */
  const rosteredIds = new Set<string>()
  const slotsByRoster = new Map<string, Map<string, WaiverRosterPlayer['slot']>>()
  for (const r of leagueRosters) {
    const slots = slotsOf(r.playerData)
    slotsByRoster.set(r.id, slots)
    for (const id of getRosterPlayerIds(r.playerData)) rosteredIds.add(id)
    for (const id of slots.keys()) rosteredIds.add(id)
  }

  /*
   * 🛑 AN ESPN ID THE IDENTITY MAP CANNOT PLACE IS STILL A ROSTERED PLAYER. The translation above
   * drops it — right for naming, since read raw it is somebody else's Sleeper id — but dropped from
   * THIS set it would leave him on the wire. Measured 2026-09-29: 83 of 271 ESPN roster ids do not
   * translate, and beside ~25 team defenses they include Justin Jefferson, Josh Allen, A.J. Brown,
   * Kyler Murray, Marvin Harrison Jr. and Travis Etienne (their canonical birthdays disagree with
   * ESPN's, so the linker refuses them). Every one of them could have been offered as an add.
   * `excludeUntranslatedEspn` takes them off the wire by the ESPN identity row's own name.
   */
  const untranslated = await excludeUntranslatedEspn(untranslatedEspnIds, sport)
  /*
   * 🛑 A PASTED YAHOO LEAGUE'S UNMATCHED PLAYERS ARE ROSTERED TOO. The read above keeps its declared
   * `sleeper:` ids and drops the rest, so below the coverage bar nobody is offered, and above it each
   * unmatched player's own wire row is hidden by the name his paste id carries.
   */
  const declared = declaredAvailability(league?.platform, (rosterRows as RosterRow[]).map((r) => r.playerData))

  const available = declared && !declared.verified ? [] : pool.filter((p) => {
    const ids = [p.player_id, p.external_source_id, rosterIdForPoolRow(sport, p)].filter(Boolean) as string[]
    if (ids.some((id) => rosteredIds.has(id))) return false
    if (declared?.hides({ name: p.full_name, position: p.position, team: p.team_abbreviation })) return false
    return !untranslated.hides(p)
  })

  /*
   * The value set for THIS league. `marketContextFor` is imported lazily for the reason the player
   * card gives: its module also reaches the trade engine, and a waiver read must not drag that in.
   */
  const settings = league?.settings ?? null
  const teams = leagueRosters.length || league?.leagueSize || 12
  const priced = await (async () => {
    const none = { variant: null as null | { superflex: boolean; dynasty: boolean; keeper: boolean }, scoringSettings: {} as Record<string, number>, get: null as null | ((sleeperId: string | null) => number), basis: null as string | null }
    try {
      const [{ marketContextFor }, { getMarketValues, playerValueForLeague }] = await Promise.all([
        import('@/lib/core-app/playerTradeVisual'),
        import('@/lib/trade-intel/marketValueService'),
      ])
      const ctx = marketContextFor(settings, league?.leagueType ?? null, teams)
      const values = usesNflPrices(sport) ? await getMarketValues(ctx) : null
      const shape = { variant: ctx.variant, scoringSettings: ctx.scoring.settings, get: null as null | ((sleeperId: string | null) => number), basis: null as string | null }
      if (!values) return shape
      return {
        ...shape,
        get: (sleeperId: string | null) =>
          sleeperId ? (playerValueForLeague(values, sleeperId, ctx.scoring.settings)?.adjusted ?? 0) : 0,
        basis: `${values.mode}, ${values.numQbs === 2 ? 'superflex' : '1QB'}, ${teams} teams, ${values.ppr} PPR`,
      }
    } catch {
      return none
    }
  })()

  const sleeperIdOf = (raw: string | null | undefined) => {
    const s = String(raw ?? '').trim()
    return SLEEPER_ID.test(s) ? s : null
  }
  const valueOf = (sleeperId: string | null) => (priced.get ? priced.get(sleeperId) : 0)

  /**
   * One row per player, before anything is priced or scored.
   *
   * 🛑 MEASURED ON A REAL LEAGUE: 217 wire rows carried only 141 distinct names. 69 names
   * appeared more than once across 145 of those rows, 26 of the duplicate groups were priced — and
   * THREE OF SIX suggestions handed to the manager were repeats of another suggestion.
   *
   * 🛑 THE CLUB IS IN THE UPSTREAM DEDUP KEY. `SportPlayerPoolResolver` keys on
   * `name|position|team`, and the same man is stored as `Los Angeles Rams` AND as `LAR`, so he
   * survives as two rows carrying one sleeper id and one price.
   *
   * ⚠ FOLDING THE CLUB SPELLING UPSTREAM WOULD NOT HAVE FIXED IT, which is why this collapses
   * here instead. The same player also appears with the club as `FA` and as NULL — "free agent" and
   * "unknown" are not spellings of a club, so no normalisation turns that column into a key. The
   * sleeper id already resolved here to price him IS an identity, so it is the key.
   *
   * ⚠ IT WILL NOT MERGE TWO IDS, AND THAT IS THE POINT. Two rows with different ids are a claim
   * about player IDENTITY, not about spelling; this repo keeps 178 known NFL duplicate groups
   * unmerged on purpose, because a wrong merge hides a real player. A name that survives twice here
   * is that separate, older problem showing through — not something this is entitled to paper over.
   */
  const nameKeyOf = (p: (typeof available)[number]) => {
    const n = String(p.full_name ?? '').trim().toLowerCase()
    return n ? `${n}|${(p.position ?? 'FLEX').toUpperCase()}` : ''
  }

  /*
   * Pass one: the rows that carry an id. One row per id, first wins — they share a price, so which
   * spelling of the club survives does not matter.
   */
  const keptById = new Map<string, (typeof available)[number]>()
  const namesThatHaveAnId = new Set<string>()
  for (const p of available) {
    const sid = sleeperIdOf(p.external_source_id)
    if (!sid) continue
    if (!keptById.has(sid)) keptById.set(sid, p)
    const nk = nameKeyOf(p)
    if (nk) namesThatHaveAnId.add(nk)
  }

  /*
   * Pass two: the rows with no id.
   *
   * ⚠ AN ID-LESS ROW IS DROPPED WHEN AN ID-BEARING TWIN EXISTS, and that costs nothing rather than
   * being a judgement about identity: the value lookup is keyed on the id, so a row without one is
   * priced at zero, and the scorer skips anything under 200. It could never have been recommended.
   * What it could do is occupy one of the six lines the manager reads.
   */
  const keptByName = new Map<string, (typeof available)[number]>()
  for (const p of available) {
    if (sleeperIdOf(p.external_source_id)) continue
    const nk = nameKeyOf(p)
    if (!nk) continue
    if (namesThatHaveAnId.has(nk)) continue
    if (!keptByName.has(nk)) keptByName.set(nk, p)
  }

  /* Emit in the pool's own order, which carries its ADP-relevance ranking. */
  const keep = new Set<(typeof available)[number]>([...keptById.values(), ...keptByName.values()])
  const deduped = available.filter((p) => keep.has(p) || (!sleeperIdOf(p.external_source_id) && !nameKeyOf(p)))

  const availablePlayers: WaiverPoolCandidate[] = deduped.map((p) => ({
    id: p.player_id,
    /*
     * ⚠ THE SAME MAPPING THE ASSISTANT USES, character for character — including the 'FLEX'
     * fallback and the uppercase. A different default here would be a second answer to "what
     * position is this player", and the two surfaces would rank the same wire differently.
     */
    name: p.full_name,
    position: (p.position ?? 'FLEX').toUpperCase(),
    team: p.team_abbreviation ?? p.team ?? null,
    age: p.age ?? null,
    value: valueOf(sleeperIdOf(p.external_source_id)),
    /* His own bye, so the scorer does not offer cover for a week he is also out. */
    byeWeek: byeWeekByClub[String(p.team_abbreviation ?? p.team ?? '').toUpperCase()] ?? null,
  }))

  /* Names, positions and ages for the rostered ids, so both sides of the comparison are priced. */
  const rosteredSleeperIds = [...rosteredIds].filter((id) => SLEEPER_ID.test(id))
  const playerRows = rosteredSleeperIds.length
    ? await prisma.sportsPlayer
        .findMany({
          where: sleeperIdWhere(rosteredSleeperIds, sport),
          distinct: ['sleeperId'],
          orderBy: [{ sleeperId: 'asc' }, { fetchedAt: 'desc' }],
          select: { sleeperId: true, name: true, position: true, team: true, age: true },
        })
        .catch(() => [])
    : []
  const rowBySleeperId = new Map(playerRows.flatMap((r) => (r.sleeperId ? [[r.sleeperId, r] as const] : [])))

  const shapeRoster = (slots: Map<string, WaiverRosterPlayer['slot']>): WaiverRosterPlayer[] => {
    const out: WaiverRosterPlayer[] = []
    for (const [id, slot] of slots) {
      const sid = sleeperIdOf(id)
      const row = sid ? rowBySleeperId.get(sid) : undefined
      out.push({
        id,
        name: row?.name ?? `Player ${id}`,
        position: (row?.position ?? 'FLEX').toUpperCase(),
        team: row?.team ?? null,
        slot,
        age: row?.age ?? null,
        value: valueOf(sid),
      })
    }
    return out
  }

  const myRoster = rosterId ? shapeRoster(slotsByRoster.get(rosterId) ?? new Map()) : []
  const allRosters = [...slotsByRoster.values()].map((slots) => ({ players: shapeRoster(slots) }))

  const rosterPositions = slotNamesOf((settings as { roster_positions?: unknown } | null)?.roster_positions, sport)

  /*
   * ⚠ WITH NO WEEK THERE IS NO BYE SLATE, because "which byes are still ahead" is measured against
   * the current week. Passing a week the feed did not give us would warn about byes already played.
   */
  const week = projectionWeek?.week ?? null
  const teamNeeds =
    myRoster.length && rosterPositions.length
      ? computeTeamNeeds(myRoster, rosterPositions, allRosters, week ?? 1, week == null ? {} : byeWeekByClub)
      : null

  const leagueTraits = {
    numTeams: teams,
    isSF: priced.variant?.superflex ?? false,
    isTEP: Number(priced.scoringSettings.bonus_rec_te ?? 0) > 0,
    isDynasty: Boolean(priced.variant?.dynasty || priced.variant?.keeper),
  }

  const tradeNeedEvidence = await loadTradeNeedEvidence(sport, leagueTraits).catch(() => undefined)

  const mine = rosterRows.find(row => row.id === rosterId)
  const capacity = league && leagueRosterLimit(league, 20)
  return {
    claimContext: mine && league && capacity ? {
      platform: league.platform,
      rosterId: mine.id,
      balance: mine.faabRemaining ?? null,
      priority: mine.waiverPriority ?? null,
      held: countTowardRosterLimit(mine.playerData, capacity.counts),
      limit: league.rosterSize != null || capacity.counts === 'active' ? capacity.limit : null,
      transactionIds: new Map(deduped.map(row => [row.player_id, rosterIdForPoolRow(sport, row)])),
    } : null,
    availablePlayers,
    myRoster,
    leagueRosters: allRosters,
    rosterPositions,
    leagueTraits,
    ...(tradeNeedEvidence && Object.keys(tradeNeedEvidence).length ? { tradeNeedEvidence } : {}),
    currentWeek: projectionWeek?.week ?? null,
    byeWeekByClub,
    teamNeeds,
    /*
     * The pool was capped, so a fuller wire may hold a better target. This is true whenever the
     * resolver returned a full page — the honest reading of a bounded read, not a guess about
     * whether more exists.
     */
    poolIncomplete: pool.length >= POOL_LIMIT,
    leagueRosterCount: leagueRosters.length,
    untranslatedRostered: untranslated.summary(),
    declaredRostered: declared ? { verified: declared.verified, unmatched: declared.unmatched } : null,
    pricing: {
      priced: availablePlayers.filter((p) => p.value > 0).length,
      total: availablePlayers.length,
      basis: priced.basis,
    },
  }
}

/** "ARI D/ST" — ESPN's team-defense identity rows, which have no athlete counterpart anywhere. */
const ESPN_DST_NAME = /^([A-Za-z]{2,4})\s+D\/ST$/
const DEFENSE_POSITIONS = new Set(['DEF', 'DST', 'D/ST'])

type WireRow = { full_name?: string | null; position?: string | null; team_abbreviation?: string | null }

/**
 * Take an ESPN league's UNTRANSLATED rostered players off the wire, by the name their own ESPN
 * identity row carries (`sports_core_player_provider_identities`, provider 'espn' — every ESPN roster
 * id has one: 0 of 83 untranslated lacked a row, 2026-09-29).
 *
 *   - A team defense ("ARI D/ST") hides the wire's defense of that club, by team abbreviation.
 *   - Anyone else hides the wire player whose name matches under `normalizeMatchName`, which strips
 *     generational suffixes — ESPN writes "Travis Etienne Jr.", the wire "Travis Etienne".
 *
 * ⚠ A NAME HERE ONLY EVER HIDES; IT NEVER NAMES, PRICES OR BINDS. That is why a name is acceptable
 * where it is refused everywhere else in this codebase (`normalizeMatchName`'s own header: "do not
 * treat a matching key as an identity"). The worst a coincidence can do is hide a genuine free agent
 * who shares a rostered player's name — the safe direction for a list of who is available.
 *
 * ⚠ RESIDUAL, STATED: a nickname defeats it. ESPN's "Hollywood Brown" is the wire's "Marquise Brown",
 * and no name rule joins them; such a player can still surface. The real fix is upstream — the ESPN
 * linker refuses these rows because the canonical birthday it corroborates against is wrong for them
 * (Jefferson 1999-01-16 against ESPN's 1999-06-16), and a fixed link removes the id from this set.
 *
 * Exported for Chimmy's available-players tool, which subtracts rosters the same way and must hide the
 * same players — one rule, not a second copy of it.
 */
export async function excludeUntranslatedEspn(
  espnIds: readonly string[],
  sport: string,
): Promise<{ hides: (row: WireRow) => boolean; summary: () => WaiverPool['untranslatedRostered'] }> {
  if (espnIds.length === 0) return { hides: () => false, summary: () => null }

  const rows = await prisma.playerProviderIdentity
    .findMany({
      where: { provider: 'espn', providerPlayerId: { in: [...espnIds] } },
      select: { providerPlayerId: true, displayName: true },
    })
    .catch(() => [] as Array<{ providerPlayerId: string; displayName: string | null }>)
  const nameById = new Map<string, string>()
  for (const r of rows) if (r.displayName?.trim() && !nameById.has(r.providerPlayerId)) nameById.set(r.providerPlayerId, r.displayName.trim())

  const defenseTeams = new Set<string>()
  const names = new Set<string>()
  for (const id of espnIds) {
    const name = nameById.get(id)
    if (!name) continue
    const dst = ESPN_DST_NAME.exec(name)
    if (dst) {
      const abbr = normalizeTeamAbbrev(dst[1])
      if (abbr) defenseTeams.add(abbr)
    } else {
      const key = normalizeMatchName(name)
      if (key) names.add(key)
    }
  }

  let excluded = 0
  const hides = (row: WireRow): boolean => {
    const isDefense = DEFENSE_POSITIONS.has(String(row.position ?? '').trim().toUpperCase())
    const hit = isDefense
      ? defenseTeams.has(normalizeTeamAbbrev(row.team_abbreviation) ?? '')
      : names.has(normalizeMatchName(row.full_name))
    if (hit) excluded += 1
    return hit
  }

  const unnamed = espnIds.filter((id) => !nameById.has(id)).length
  // Read after the wire has been filtered, so `excludedFromWire` counts what was actually hidden.
  return { hides, summary: () => ({ ids: espnIds.length, excludedFromWire: excluded, unnamed }) }
}
