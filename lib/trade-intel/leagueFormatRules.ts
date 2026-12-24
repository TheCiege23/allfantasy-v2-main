/**
 * What kind of league this is, and therefore what a trade can even contain.
 *
 * ⚠ FORMAT IS NOT A FLAVOUR, IT DECIDES WHAT EXISTS. A "2027 1st" in a redraft
 * league is not a cheap asset — it is a nonexistent one, and an engine that
 * prices it has invented an asset and then valued a trade around it. In a keeper
 * league the same pick may or may not be tradeable depending on whether the
 * commissioner opens pick trading at all.
 *
 * ⚠ AND IN A KEEPER LEAGUE A PLAYER'S MARKET VALUE IS NOT HIS TRADE VALUE. What
 * you are acquiring is not the player, it is the player MINUS what he costs to
 * keep. A receiver kept at a 2nd is a worse asset than the same receiver kept at
 * a 7th, and they are the same player on every chart in the world. That gap is
 * the whole game in a keeper league and nothing prices it.
 */

import { keeperSettingsConfirmedFrom } from '@/lib/league-contract/keeperProvenance'
import { resolveLeagueConcept } from '@/lib/league/leagueConceptOptions'
import { readConceptAliasTags } from '@/lib/league-contract/conceptAliasTags'
import { IMPOSSIBLE_PICK_MARKER } from './formatNoteBlocking'
import { readPirateRules } from '@/lib/pirate/rules'
import { readKingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { kingOfTheHillFormatNote } from './kingOfTheHill'

export type LeagueConcept =
  | 'redraft'
  | 'keeper'
  | 'dynasty'
  | 'salary_cap'
  | 'guillotine'
  | 'zombie'
  | 'survivor'
  | 'tournament'
  | 'pirate'
  | 'king_of_the_hill'
  /**
   * College assets are held alongside NFL ones. ⚠ These two exist so that a
   * college asset is RECOGNISED rather than silently priced — see
   * lib/trade-intel/devyOutlook.ts: nothing prices college players, so a deal
   * spanning both is refused rather than blended.
   */
  | 'devy'
  | 'c2c'
  | 'other'

/**
 * The formats where a roster holds college players.
 *
 * Kept as a lookup rather than folded into the concept chain below so that
 * chain stays exactly as it was — it is long, it is load-bearing, and every
 * format in it was a separate piece of work.
 */
const COLLEGE_CONCEPTS: Record<string, LeagueConcept> = {
  devy: 'devy',
  c2c: 'c2c',
  campus2canton: 'c2c',
  campus_to_canton: 'c2c',
}

export type FormatRules = {
  concept: LeagueConcept
  /**
   * Whether future rookie/draft picks can be part of a trade at all.
   *
   * ⚠ NULL MEANS UNKNOWN AND MUST NOT BE READ AS "YES". Keeper leagues genuinely
   * differ — some open pick trading before the draft, some never do — and we do
   * not read that setting from any platform. Guessing "yes" prices assets that
   * may not be movable; guessing "no" hides real ones.
   */
  futurePicksTradeable: boolean | null
  /**
   * How a keeper's cost moves each year he is held. Positive means the pick
   * required climbs (an earlier round, more expensive); negative means it falls.
   * Null when this is not a keeper league or the rule is not on file.
   */
  keeperRoundPenalty: number | null
  keeperCostSystem: string | null
  maxKeepers: number | null
  /**
   * Why this league was or was not classified as keeper.
   *
   * Non-null does NOT mean `concept === 'keeper'` — a league that deliberately
   * set `keeperCount: 0` has `configured_value` evidence and is a redraft
   * league. It records that somebody decided, not what they decided.
   */
  keeperEvidence: KeeperEvidence
  /**
   * A specialty that runs on `concept`'s chassis and changes what applies there.
   *
   * `survivor_guillotine` is the one today: `concept` is `guillotine` (that is how
   * it eliminates and how it prices), and this marker is what separates it from a
   * plain guillotine league — the growing lineup, the dated idols, and no trades.
   * Only a human confirmation in `settings.leagueTypeConfirmation` sets it — not
   * the column, not a name — so a guillotine league is never promoted to it on a
   * guess.
   */
  variant: FormatVariant | null
  notes: string[]
}

export type FormatVariant = 'survivor_guillotine'

/**
 * Confirmed concept ids that are LABELS over a format this module already knows,
 * and the format they are read as.
 *
 * `leagueTypeConfirmation.type` can hold ids the column never does — the column
 * receives the base (lib/career/leagueTypeConfirmation.ts `leagueTypeColumnFor`).
 * `pirate` needs no entry: it is a first-class concept below.
 */
const CONFIRMED_CONCEPT_READS_AS: ReadonlyMap<string, string> = new Map([
  ['efl', 'dynasty'],
  ['survivor_guillotine', 'guillotine'],
])

/**
 * Alias tags that NAME A FORMAT, and may therefore override `leagueType`.
 *
 * 🛑 `aliasTags` IS OVERLOADED AND THIS SET IS WHAT SEPARATES ITS TWO MEANINGS. It carries format
 * flavours flattened onto a base shell — `pirate_vampire` and `royal` onto dynasty,
 * `king_of_the_hill` onto redraft, where the alias IS the real format — and it ALSO carries `idp`,
 * which is a scoring configuration that can sit on any format at all.
 *
 * Letting any alias win treats the second kind as the first. Run against the shapes actually stored
 * in production on 2026-09-03 — 183 of 271 leagues carry `['idp']` — `alias[0]` returns:
 *
 *     dynasty    + ['idp']   97 leagues  →  redraft     ← the dynasty destroyed by a scoring flag
 *     guillotine + ['idp']   11 leagues  →  redraft
 *     zombie     + ['idp']    2 leagues  →  redraft
 *
 * 110 of 271, 41%. The 97 are the expensive ones: pricing a dynasty as a redraft switches off the
 * entire future-pick and long-horizon side of the valuation.
 *
 * ⚠ THIS WAS LATENT, NOT LIVE, AND THAT IS THE WHOLE REASON TO FIX IT NOW. No production caller
 * passes `aliasTags` today — `buildFormatNotes`, the one that reaches `/api/trade-value/analyze`,
 * declares a `league` shape with no such field, so this function has only ever seen `undefined`.
 * The bug fires on the NEXT correct change: this module's own header says "⚠ READ THESE OR FOUR
 * FORMATS PRICE AS SOMETHING ELSE", and whoever obeys it wires `aliasTags` through and silently
 * misroutes 110 leagues in the same commit that fixes four. Fixed ahead of that wiring so the
 * instruction is safe to follow.
 *
 * ⚠ THE FIX IS NOT TO STOP WRITING `idp`. It is load-bearing as a modifier in three other places
 * (`runPresetEngine` reads it to pick the IDP variant, `validateCreateLeague` and
 * `createLeagueHandler` to select the catalog concept). Removing it there would break IDP league
 * CREATION to fix league READING. The overload is resolved here, at the one reader that mistook a
 * modifier for a format.
 *
 * ⚠ AN ALLOWLIST, NOT A DENYLIST OF MODIFIERS, DELIBERATELY. An unrecognised alias falls through to
 * `leagueType` — the canonical concept id, which is never wrong, only less specific. That is the
 * honest degrade. A denylist would instead let the NEXT modifier added to `normalizeConcept`
 * silently repeat this exact failure on another hundred leagues.
 */
export const FORMAT_ALIASES: ReadonlySet<string> = new Set([
  'pirate_vampire',
  'pirate',
  'royal',
  'king_of_the_hill',
  'koth',
  // Created from the wizard as a redraft shell (lib/survivor-guillotine/createFit.ts). Read exactly
  // like a confirmed Survivor Guilly league: concept `guillotine`, variant `survivor_guillotine`.
  'survivor_guillotine',
])

/**
 * Alias tags that are real and deliberate but describe SCORING OR ROSTER, not format.
 *
 * Not read by this module — it exists so that `__tests__/trade-intel/aliasClassification.test.ts`
 * can assert every tag `normalizeConcept` is capable of pushing is classified as exactly one of the
 * two. A new tag added there without a decision here fails that test rather than silently choosing
 * the `leagueType` fallback and looking correct.
 */
export const MODIFIER_ALIASES: ReadonlySet<string> = new Set(['idp'])

/**
 * The Prisma column defaults on `League`, verbatim from `prisma/schema.prisma`.
 *
 * 🛑 EVERY LEAGUE ROW CARRIES A KEEPER POLICY WHETHER OR NOT ANYONE CHOSE ONE.
 * `keeperCount @default(3)`, `keeperCostSystem @default("round_based")`,
 * `keeperRoundPenalty @default(1)`. So `keeperCount > 0` is TRUE on essentially
 * every row in the database, including redraft leagues with no keepers at all —
 * which is why the concept chain below cannot use it as evidence on its own.
 *
 * ⚠ ONE DEFINITION SITE. `lib/league-rules/resolveLeagueRules.ts` imports these
 * rather than keeping its own copy: two implementations of one rule is the bug,
 * and a second copy would drift the moment the schema moves.
 *
 * ⚠ MIRRORS THE SCHEMA AND WILL DRIFT IF THE SCHEMA CHANGES.
 * `__tests__/league-rules/conceptCatalog.test.ts` parses `schema.prisma` and
 * fails when they disagree, so the drift is loud rather than silent.
 */
export const LEAGUE_COLUMN_DEFAULTS = {
  keeperCount: 3,
  keeperCostSystem: 'round_based',
  keeperRoundPenalty: 1,
} as const

/**
 * Why a league was — or was not — classified as a keeper league.
 *
 * Returned on `FormatRules` so a consumer can say *why*, and so a test can pin
 * WHICH signal fired rather than only that the answer came out right. A test
 * asserting the concept alone passes with either branch deleted.
 */
export type KeeperEvidence =
  /** `leagueType` (or a format alias) is literally `keeper`. */
  | 'explicit_concept'
  /**
   * A durable keeper column is distinguishable from its schema default, so
   * somebody wrote it: an importer that received the value from the provider, a
   * commissioner, or the create wizard.
   */
  | 'configured_value'
  /**
   * The caller asserted it — a confirmed canonical settings snapshot, or a
   * provider payload that carried the setting explicitly.
   */
  | 'caller_confirmed'
  /** No evidence. NOT a keeper league, whatever `keeperCount` reads. */
  | null

/**
 * Whether this row proves somebody intentionally configured keepers.
 *
 * 🛑 PRODUCT DECISION, 2026-09-09: AN UNTOUCHED `keeperCount = 3` MEANS
 * "UNCONFIRMED", NOT "THREE KEEPERS." Before this, the concept chain read
 * `redraft && keeperCount > 0` as a keeper league — and because the column
 * defaults to 3, every league whose platform reported no `max_keepers` was
 * silently priced as a keeper league. `ImportedLeagueCommitService.setIfNum`
 * only writes the column when the provider sends a number, so "the platform
 * told us nothing" and "the platform told us three" were indistinguishable.
 *
 * ⚠ A LEAGUE SITTING ON ALL THREE DEFAULTS READS AS UNCONFIRMED EVEN IF IT
 * GENUINELY HAS THREE KEEPERS, and that is the accepted cost. From the row
 * alone the two are identical, so the choice is which way to be wrong: pricing
 * a redraft league as keeper corrupts the valuation of every deal in it, while
 * declining to price an unconfirmed keeper league costs a keeper adjustment
 * that the commissioner can restore by setting any keeper field. Callers with
 * better information pass `keeperSettingsConfirmed`.
 */
export function keeperEvidenceFor(league: {
  leagueType?: string | null
  keeperCount?: number | null
  keeperCostSystem?: string | null
  keeperRoundPenalty?: number | null
  keeperSettingsConfirmed?: boolean | null
}): KeeperEvidence {
  if (String(league.leagueType ?? '').trim().toLowerCase() === 'keeper') return 'explicit_concept'
  if (league.keeperSettingsConfirmed === true) return 'caller_confirmed'

  /*
   * 🛑 AN EXPLICIT `false` OUTRANKS THE HEURISTIC BELOW, AND THAT IS THE WHOLE
   * REASON THIS IS THREE-VALUED. "The provider told us this is a redraft
   * league" is stronger information than "this column differs from its
   * default" — Sleeper's `settings.type` is the only signal that separates
   * keeper from redraft, and a league it calls redraft must not be reclassified
   * because someone's `keeperCount` happens to read 5.
   *
   * ⚠ `undefined`/`null` MUST NOT REACH HERE AS `false`. Absent means nobody
   * ever established anything, and the heuristic is the only signal an older
   * row has. `keeperSettingsConfirmedFrom` returns `undefined` for that case
   * precisely so the two stay distinguishable.
   */
  if (league.keeperSettingsConfirmed === false) return null

  /*
   * ⚠ ANY of the three differing is enough, not all three. A commissioner who
   * sets `maxKeepers: 5` and leaves the cost system alone has configured
   * keepers just as deliberately as one who changes all three.
   *
   * ⚠ AND `keeperCount: 0` COUNTS AS EVIDENCE — of the opposite. It differs
   * from the default, so it was chosen; the `keeperCount > 0` test at the call
   * site is what then keeps the league out of the keeper branch. Evidence means
   * "somebody decided", not "somebody decided yes".
   */
  const c = league.keeperCount
  if (typeof c === 'number' && c !== LEAGUE_COLUMN_DEFAULTS.keeperCount) return 'configured_value'
  const cs = league.keeperCostSystem
  if (typeof cs === 'string' && cs.length > 0 && cs !== LEAGUE_COLUMN_DEFAULTS.keeperCostSystem) {
    return 'configured_value'
  }
  const rp = league.keeperRoundPenalty
  if (typeof rp === 'number' && rp !== LEAGUE_COLUMN_DEFAULTS.keeperRoundPenalty) return 'configured_value'

  return null
}

/**
 * Read the format from the league row.
 *
 * Prefers the explicit `leagueType` because it is the canonical concept id.
 * `isDynasty` is the fallback and is deliberately second: a keeper league is
 * frequently imported with `isDynasty` false and a keeper count above zero, and
 * treating that as redraft would switch off the surplus maths that matters most
 * there.
 */
export function readFormatRules(league: {
  leagueType?: string | null
  /** Specialty variant can be more specific than the base lifecycle. */
  leagueVariant?: string | null
  isDynasty?: boolean | null
  keeperCount?: number | null
  keeperCostSystem?: string | null
  keeperRoundPenalty?: number | null
  /**
   * Concept alias tags from `conceptRules`.
   *
   * ⚠ READ THESE OR FOUR FORMATS PRICE AS SOMETHING ELSE.
   * `lib/league-creation/canonical/normalizeConcept.ts` flattens product
   * concepts onto base formats and keeps the original only as an alias tag:
   * `king_of_the_hill` and `idp` become "redraft", `pirate_vampire` and `royal`
   * become "dynasty". A reader that trusts `leagueType` alone sees a plain
   * redraft league and silently drops everything that makes the format itself.
   */
  aliasTags?: string[] | null
  /**
   * The caller has independent proof the keeper settings were intentionally
   * chosen — a confirmed canonical settings snapshot, or a provider payload
   * that carried `max_keepers` explicitly.
   *
   * ⚠ ABSENT MEANS UNCONFIRMED, NOT "ASSUME YES". That default is the whole
   * fix: every existing caller passes nothing, and every existing caller
   * therefore stops pricing an untouched redraft league as a keeper league.
   */
  keeperSettingsConfirmed?: boolean | null
  /**
   * The league's raw `settings` JSON, when the caller has it.
   *
   * 🛑 ACCEPTED HERE SO NO CALLER HAS TO REMEMBER. Keeper provenance lives in
   * `settings.conceptRules.extensions.keeperProvenance`, and threading a derived
   * flag through every call site is a rule that gets forgotten on the next one
   * added — which is how the original defect priced every untouched league as
   * keeper. Handing the blob to the classifier means a caller that already
   * selects `settings` (tradeContextNotes does) is correct without changing.
   *
   * ⚠ AN EXPLICIT `keeperSettingsConfirmed` STILL WINS. This is the fallback,
   * not an override.
   *
   * 🛑 IT ALSO CARRIES THE HUMAN-CONFIRMED CONCEPT (`leagueTypeConfirmation`), AND
   * THAT IS READ FIRST. The column only ever holds a base format — a Pirate
   * league's column says `dynasty` or `redraft`, a Survivor Guillotine league's
   * says `guillotine` — and any importer may rewrite it. Without the settings the
   * specialty is invisible, which is how the pirate trade notes used to vanish
   * on the next re-import.
   */
  settings?: unknown
}): FormatRules {
  const alias = [
    ...readConceptAliasTags(league.settings),
    ...(league.aliasTags ?? []),
  ].map((t) => String(t).trim().toLowerCase())
  /*
   * A FORMAT alias wins when present: it is the more specific statement, and the base format is
   * what the normaliser fell back to rather than what the league is.
   *
   * 🛑 `alias[0]` WAS THE BUG. Position in the array carries no meaning — the import path builds
   * the list as `[...normaliserTags, ...idpTags]`, so which tag lands first is an accident of how
   * the league was created, not a statement about it. `find` over the format allowlist asks the
   * question that was always intended: is any of these actually a format?
   */
  const formatAliasId = alias.find((t) => FORMAT_ALIASES.has(t)) ?? null
  // The same label mapping a confirmation gets: a `survivor_guillotine` tag reads as `guillotine`.
  const formatAlias = formatAliasId == null ? null : (CONFIRMED_CONCEPT_READS_AS.get(formatAliasId) ?? formatAliasId)
  /*
   * The confirmed concept, when a human gave one. `resolveLeagueConcept` with no
   * column returns ONLY the confirmation, so a league without one reads exactly
   * as it did before: format alias, then column.
   *
   * ⚠ A CONFIRMED BARE BASE (`redraft` / `dynasty`) STILL YIELDS TO A FORMAT
   * ALIAS. The picker has no King of the Hill option, so a KOTH commissioner who
   * confirms the base their league was flattened onto is not saying "this is not
   * KOTH" — and `resolveLeagueRules` already saw the alias through the column
   * before confirmations were read here. Any other confirmed concept wins.
   *
   * ⚠ THE LABEL MAPPING APPLIES TO THE CONFIRMATION ONLY. A column that literally
   * says `efl` or `survivor_guillotine` with no confirmation behind it still reads
   * as `other`, exactly as before — nothing writes those to the column now, and a
   * row that has one is not this function's to reinterpret.
   */
  const confirmedId = resolveLeagueConcept(league.settings, null)
  const confirmed =
    confirmedId == null ? null : (CONFIRMED_CONCEPT_READS_AS.get(confirmedId) ?? confirmedId)
  const confirmedIsBareBase = confirmedId === 'redraft' || confirmedId === 'dynasty'
  // The variant follows whichever statement wins below: a confirmation, else a format alias.
  const variant: FormatVariant | null =
    confirmedId === 'survivor_guillotine' ||
    (formatAliasId === 'survivor_guillotine' && (confirmedId == null || confirmedIsBareBase))
      ? 'survivor_guillotine'
      : null
  const leagueVariant = String(league.leagueVariant ?? '').trim().toLowerCase()
  const raw = (
    leagueVariant === 'salary_cap' || leagueVariant === 'contract_dynasty'
      ? 'salary_cap'
      : (confirmedIsBareBase ? (formatAlias ?? confirmed) : (confirmed ?? formatAlias)) ??
        league.leagueType ??
        ''
  )
    .trim()
    .toLowerCase()
  const keeperCount = league.keeperCount ?? 0
  /*
   * Computed off `raw` rather than `league.leagueType` so a format ALIAS of
   * `keeper` would count as an explicit concept too, the same way the chain
   * below reads the alias first and the column second.
   */
  const keeperEvidence = keeperEvidenceFor({
    ...league,
    leagueType: raw,
    // `??` not `||`: `false` is a real answer ("the provider says not keeper").
    keeperSettingsConfirmed:
      league.keeperSettingsConfirmed ?? keeperSettingsConfirmedFrom(league.settings),
  })

  const baseConcept: LeagueConcept =
    raw === 'king_of_the_hill' || raw === 'koth'
      ? 'king_of_the_hill'
      : raw === 'pirate' || raw === 'pirate_vampire'
        ? 'pirate'
      : raw === 'tournament'
          ? 'tournament'
          : raw === 'survivor'
            ? 'survivor'
            : raw === 'zombie'
              ? 'zombie'
              : raw === 'guillotine'
                ? 'guillotine'
                : raw === 'salary_cap' || raw === 'contract_dynasty'
                  ? 'salary_cap'
                : raw === 'dynasty' || raw === 'royal' || (raw === '' && league.isDynasty)
                  ? 'dynasty'
                  : /*
                     * 🛑 `keeperCount > 0` IS NOT EVIDENCE ON ITS OWN — the column
                     * defaults to 3, so it is true of essentially every row in the
                     * database. Requiring `keeperEvidence` is the 2026-09-09 product
                     * decision: an untouched default means UNCONFIRMED, not "three
                     * keepers", and an unconfirmed league must not reach the keeper
                     * branch, because that branch is what activates `keeperSurplus`
                     * (via lib/trade-value/formats/registry.ts, which selects on this
                     * very field) and `keeperDriftNote` (via tradeContextNotes'
                     * `rules.concept !== 'keeper'` gate). Both are pricing, not wording.
                     *
                     * ⚠ `raw === 'keeper'` STILL WINS UNCONDITIONALLY. An explicit
                     * concept is its own evidence, so an AllFantasy-created keeper
                     * league is unaffected however its columns read.
                     */
                    raw === 'keeper' || (raw === 'redraft' && keeperCount > 0 && keeperEvidence !== null)
                    ? 'keeper'
                    : raw === 'redraft' || raw === 'idp' || raw === ''
                      ? 'redraft'
                      : /* Anything still unrecognised is NOT silently treated
                           as redraft — a caller that does not know how to price
                           a format should be able to tell. */
                        'other'

  /*
   * ⚠ UNLIKE KOTH, THESE TWO ARRIVE INTACT. `normalizeConcept.ts` maps them to
   * first-class format ids (`devy: 'devy'`, `c2c: 'c2c'`) rather than flattening
   * them onto a base format the way it does king_of_the_hill, idp, royal and
   * pirate_vampire — so they reach us as `leagueType` and carry no alias tag.
   * They are matched off `raw` anyway, which reads the alias first and the
   * leagueType second, so this keeps working if that ever changes.
   *
   * Before this existed they fell to 'other': safe, in that nothing silently
   * priced them as dynasty, but silent — every college asset in the deal went
   * unremarked.
   */
  const concept: LeagueConcept = COLLEGE_CONCEPTS[raw] ?? baseConcept

  const notes: string[] = []
  let futurePicksTradeable: boolean | null = null

  if (concept === 'dynasty') {
    futurePicksTradeable = true
  } else if (concept === 'salary_cap') {
    futurePicksTradeable = true
    notes.push(
      'Salary-cap contract dynasty: a trade moves the player and his contract. Cap legality, salary, years remaining, dead money, rollover, tags, extensions, and replacement spending power must be priced before raw player value.',
    )
  } else if (concept === 'redraft') {
    futurePicksTradeable = false
    notes.push(
      'Redraft: there are no future picks to trade, so this deal is decided entirely on players. Nothing here carries into next season.',
    )
  } else if (concept === 'guillotine') {
    /*
     * ⚠ SEASONAL FORMAT: there is no next year to trade into. And the whole
     * valuation curve is different — see lib/trade-intel/guillotine.ts, where a
     * trade decays toward zero as the field shrinks and FAAB is the real
     * acquisition currency rather than a tiebreaker.
     */
    futurePicksTradeable = false
    notes.push(
      'Guilly: one team is chopped every week and its whole roster hits waivers. There is no next season to trade into, a trade is worth less every week the field shrinks, and FAAB is the currency that actually converts into starters here.',
    )
  } else if (concept === 'king_of_the_hill') {
    /*
     * ⚠ NORMALISED TO "redraft" UPSTREAM, so this branch is only reachable
     * because `aliasTags` is read above. Without it a KOTH league prices as a
     * plain redraft and loses the crown, the penalty and the waiver shock.
     *
     * Pricing lives in lib/trade-intel/kingOfTheHill.ts.
     */
    /*
     * 🛑 THE LEAGUE'S OWN NUMBERS, NOT "+10" AND "3" (2026-12-23). The bonus, how many players a
     * dethroned King loses, how the crown is defended and what applies in the playoffs are
     * commissioner settings (lib/king-of-the-hill/rules.ts). With no settings on the row this reads
     * the defaults, which is what the old fixed sentence said — except that it no longer claims the
     * format "stops at the playoffs": the crown runs through them.
     *
     * A KEEPER base leaves future picks UNKNOWN, as the keeper branch below does, instead of
     * saying there are none to trade.
     */
    const koth = readKingOfTheHillRules(league.settings)
    const keeperBase = koth.baseFormat === 'keeper' || String(league.leagueType ?? '').trim().toLowerCase() === 'keeper'
    futurePicksTradeable = keeperBase ? null : false
    notes.push(
      kingOfTheHillFormatNote({
        bonus: koth.crownBonus,
        penaltyPlayers: koth.dropCount,
        crownMode: koth.crownMode,
        playoffDrops: koth.playoffDrops,
        playoffBonus: koth.playoffBonus,
        keeperBase,
      }),
    )
  } else if (concept === 'pirate') {
    /*
     * ⚠ THREE PROTECTION SLOTS ARE THE WHOLE SHIELD. Winning a matchup takes a
     * player off the loser, and anyone unprotected — starter, bench or IR — is
     * takeable. So a player's value here depends on whether you can actually
     * keep him, which is a question no value chart asks.
     *
     * Trading follows the commissioner's policy from the first game of the
     * scoring period until it ends, in every sport. See lib/trade-intel/pirate.ts.
     */
    futurePicksTradeable = null
    const locks = readPirateRules(league.settings).protectionLimit
    notes.push(
      `Pirate: winning a matchup takes a player off the loser, and only your ${locks} protected ${locks === 1 ? 'player is' : 'players are'} safe. Anything unprotected — starter, bench, or IR — can be stolen. From the first game of each scoring period until it ends, trades follow the commissioner’s policy (by default only protected-for-protected trades go through), and the tradeable pool shrinks all season because every result moves a player and none come back.`,
    )
  } else if (concept === 'tournament') {
    /*
     * ⚠ MOST TOURNAMENTS FORBID TRADES OUTRIGHT, and the King Buffalo rules bar
     * both trades (rule 3) and draft pick trading (rule 1). The platform spec
     * makes it a setting, so a variant can enable it — but the DEFAULT here is
     * barred, and reporting a tradeable asset in a tournament that forbids
     * trading would imply a deal that cannot happen.
     *
     * Pricing for the enabled case lives in lib/trade-intel/tournament.ts, where
     * the roster expires at the next redraft and single elimination compresses
     * every acquisition to about two games.
     */
    futurePicksTradeable = false
    notes.push(
      'Tournament: rosters dissolve at the next redraft, so nothing you acquire carries forward — and in the bracket, single elimination means a player is worth about two more games however many rounds remain. Most tournaments bar trades entirely; confirm before building a deal around one.',
    )
  } else if (concept === 'survivor') {
    /*
     * ⚠ IDOLS ARE TRADEABLE AND MOSTLY EXPIRE AT THE MERGE. Nine to twelve are
     * seeded from a twenty-power pool after the draft; only two convert rather
     * than expiring. And WHO you trade with decides whether the deal helps —
     * see lib/trade-intel/survivor.ts, where a losing trade with a tribemate can
     * still be correct because your tribe attends Tribal only if it scores
     * lowest.
     */
    futurePicksTradeable = true
    notes.push(
      'Survivor: idols are tradeable and almost all of them expire at the merge, so an idol saved for the perfect moment is how it ends up worth nothing. Pre-merge, who you trade with matters as much as what — your tribe attends Tribal only if it scores lowest.',
    )
  } else if (concept === 'zombie') {
    /*
     * ⚠ PICK TRADING IS EXPLICITLY ENCOURAGED HERE — "allowed, awesome, and
     * encouraged" per the rules document — but only between teams that are not
     * Zombies. The counterparty restriction is the real constraint, not the
     * asset type, and it is reported by lib/trade-intel/zombie.ts.
     */
    futurePicksTradeable = true
    notes.push(
      'Zombie Universe: there are no waivers at all, only free agents you can add at will — even during games. Replacement is close to free, so depth players carry little trade value here. Survivors and Whisperers may trade. Zombies cannot trade; serum revivals can restore eligible partners.',
    )
  } else if (concept === 'devy' || concept === 'c2c') {
    /*
     * ⚠ TWO PICK SPACES WITH NEARLY IDENTICAL LABELS. "A 2027 1st" is the NFL
     * rookie draft; "a 2027 college 1st" is the college league's own draft. They
     * are different assets worth wildly different amounts, and
     * `C2CLeagueConfig` already separates `supportsTradeableRookiePicks` from
     * `supportsTradeableCollegePicks`.
     *
     * ⚠ LEFT UNKNOWN, and unlike keeper this is not merely unread — as of
     * 2026-08-25 `c2c_league_configs` holds ZERO rows, so there is no setting to
     * read even in principle. Claiming either pick type is tradeable would
     * invent an asset class.
     */
    futurePicksTradeable = null
    notes.push(
      concept === 'devy'
        ? 'Devy league: college players are held but do not score, so they are an option on a future NFL contributor rather than a producing asset. No market prices them — see the scale note below before treating any verdict here as covering the whole deal.'
        : 'Campus to Canton: college players DO score here, weighted against the pro side, so a college asset is both a producing player and an option on his NFL future. No market prices the college half.',
    )
    notes.push(
      'This format has two separate pick pools. A "2027 1st" means the NFL rookie draft; a "2027 college 1st" means the college draft. They are different assets — check which one a deal actually contains, because we cannot read which pool your league opens for trading.',
    )
  } else if (concept === 'keeper') {
    /*
     * ⚠ LEFT UNKNOWN ON PURPOSE. Keeper leagues split on this and no platform
     * setting we read records it. Saying "picks are tradeable" would price an
     * asset the commissioner may have frozen.
     */
    futurePicksTradeable = null
    notes.push(
      `Keeper league (${keeperCount} per team). Whether future picks can be traded is a commissioner setting we do not read — check before building a deal around one.`,
    )
  }

  const penalty = league.keeperRoundPenalty ?? null
  if (concept === 'keeper' && penalty != null) {
    notes.push(
      penalty > 0
        ? `Keepers cost ${penalty} round${penalty === 1 ? '' : 's'} earlier each year they are held, so a player you keep gets more expensive the longer you keep him.`
        : penalty < 0
          ? `Keepers cost ${Math.abs(penalty)} round${Math.abs(penalty) === 1 ? '' : 's'} later each year, so holding a player gets cheaper.`
          : 'Keepers cost the same round every year they are held.',
    )
  }

  return {
    concept,
    futurePicksTradeable,
    keeperRoundPenalty: penalty,
    keeperCostSystem: league.keeperCostSystem ?? null,
    maxKeepers: keeperCount > 0 ? keeperCount : null,
    keeperEvidence,
    variant,
    notes,
  }
}

/**
 * A pick in a deal the format says cannot contain one.
 *
 * ⚠ THIS IS A CORRECTNESS PROBLEM, NOT A NOTE. If a redraft trade is graded with
 * a future first on one side, the verdict is arithmetic performed on an asset
 * that does not exist, and it will be confidently wrong in whichever direction
 * the phantom pick points.
 */
export function impossiblePickWarning(args: {
  rules: FormatRules
  pickCount: number
}): string | null {
  if (args.pickCount === 0) return null
  if (args.rules.futurePicksTradeable === false) {
    return `This is a redraft league and there are ${args.pickCount} future pick${
      args.pickCount === 1 ? '' : 's'
    } in this deal. Redraft leagues have no future picks — the verdict below is doing arithmetic on ${IMPOSSIBLE_PICK_MARKER}.`
  }
  if (args.rules.futurePicksTradeable === null && args.rules.concept === 'keeper') {
    return `There ${args.pickCount === 1 ? 'is' : 'are'} ${args.pickCount} future pick${
      args.pickCount === 1 ? '' : 's'
    } in this deal. Many keeper leagues do not allow pick trading at all — confirm yours does before agreeing to it.`
  }
  return null
}

export type KeeperSurplus = {
  /** Market value of the player. */
  marketValue: number
  /** What the pick he consumes is worth. */
  keeperCost: number
  /** Value net of the cost of keeping him. Can be negative. */
  surplus: number
  costRound: number
  basis: string
}

/**
 * What a keeper is actually worth to acquire.
 *
 * ⚠ VALUE MINUS THE PICK HE EATS. Acquiring a player you can keep at a 7th is
 * acquiring a player and giving up a 7th; at a 2nd it is the same player and a
 * 2nd. On every chart in the world those are the same asset. Here they are not,
 * and the difference routinely exceeds the difference between the players
 * managers actually argue about.
 *
 * A NEGATIVE SURPLUS IS A REAL AND USEFUL ANSWER: the player costs more to keep
 * than he is worth, which is exactly the case a manager is about to trade for
 * without noticing.
 *
 * `pickPrice` is supplied by the caller because pricing a pick needs the league
 * size conversion and the market payload, neither of which belong in here.
 */
export function keeperSurplus(args: {
  marketValue: number | null
  /** The round he would cost to keep next season. */
  costRound: number | null
  /** Prices a round in this league, already size-converted. */
  pickPrice: (round: number) => number | null
  playerName?: string
}): KeeperSurplus | null {
  const { marketValue, costRound } = args
  if (marketValue == null || costRound == null) return null

  const keeperCost = args.pickPrice(costRound)
  if (keeperCost == null) return null

  const surplus = marketValue - keeperCost
  const who = args.playerName ? args.playerName : 'He'

  return {
    marketValue,
    keeperCost,
    surplus,
    costRound,
    basis:
      surplus >= 0
        ? `${who} keeps at a ${ordinal(costRound)} and is worth about ${marketValue.toLocaleString()} — that is ${surplus.toLocaleString()} of surplus over what the pick costs you.`
        : `${who} keeps at a ${ordinal(
            costRound,
          )}, which is worth more than he is. You would be paying ${Math.abs(
            surplus,
          ).toLocaleString()} above his value for the right to hold him.`,
  }
}

/**
 * How a player's keeper cost has moved against his value.
 *
 * ⚠ THE DIRECTION IS THE POINT. A player who cost a 2nd last year and is worth a
 * 4th now is a liability being dressed up as an asset; a player who cost a 4th
 * and is worth a 2nd is the best thing on the board and nobody's chart says so,
 * because a chart prices the player and not the contract.
 */
export function keeperDriftNote(args: {
  playerName: string
  /** Round he was originally drafted or last kept at. */
  previousRound: number
  /** The round his CURRENT market value is equivalent to. */
  impliedRoundNow: number
}): string | null {
  const { playerName, previousRound, impliedRoundNow } = args
  const moved = previousRound - impliedRoundNow
  if (Math.abs(moved) < 1) return null

  return moved > 0
    ? `${playerName} cost a ${ordinal(previousRound)} and is now worth roughly a ${ordinal(
        impliedRoundNow,
      )} — he has gained ${moved} round${moved === 1 ? '' : 's'} of value, and his keeper price has not caught up.`
    : `${playerName} cost a ${ordinal(previousRound)} and is now worth roughly a ${ordinal(
        impliedRoundNow,
      )} — he has lost ${Math.abs(moved)} round${
        Math.abs(moved) === 1 ? '' : 's'
      } of value. Trading a ${ordinal(previousRound)} for him would be paying last year's price.`
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`
}
