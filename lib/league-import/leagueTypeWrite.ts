import { readConfirmedLeagueColumn, readConfirmedLeagueConcept, readConfirmedPirateBase } from '@/lib/league/leagueConceptOptions'

/**
 * Whether an import may write `League.leagueType`, and what value.
 *
 * 🛑 THE COLUMN CANNOT TELL A CLASSIFICATION FROM A SHRUG. `leagueType` is
 * `@default("redraft")`, and `inferLeagueConceptFromNormalized` also returns `'redraft'`
 * when every signal it has comes up empty — no source-reported type, not dynasty, not best
 * ball, and no name match in `heuristicConceptFromSignals`. Those two `'redraft'`s are the
 * same seven characters, so once written nothing downstream can separate "this is a redraft
 * league" from "we could not tell".
 *
 * That is only a labelling problem on a FIRST import, where the fallback is the best answer
 * available and there is nothing to lose. It is a data-loss problem on a re-import, because
 * the stored value was produced by a run that was at least as informed as this one — and may
 * have been corrected by a human since.
 *
 * ⚠ MEASURED, NOT HYPOTHETICAL. On 2026-09-20 "🪓 Elimination Station 2" was a guillotine
 * league — 18 matchup groups of one roster each, `avg(pointsAgainst) = 0.00` — stored as
 * `redraft`, because its name contains neither "guillotine" nor "survivor" and nothing else
 * in the import says so. Correcting the column by hand would have held only until the next
 * sync of that league overwrote it again.
 *
 * ⚠ AND THE REPAIR IS NOT A BIGGER NAME REGEX, WHICH THE SAME MEASUREMENT RULES OUT. The
 * name heuristic is wrong in BOTH directions on that account: three leagues carrying
 * "Guillotine" in the name play ordinary head-to-head schedules (`avg(pointsAgainst)` 5.93,
 * 6.09, 6.21). Adding `elimination|chopped` would catch a few more and mislabel those three.
 * A name is not evidence about a format; refusing to overwrite is the fix that does not
 * depend on guessing better.
 *
 * Returning `undefined` is deliberate: Prisma omits an `undefined` key entirely, so the
 * stored value is left alone rather than being overwritten with null.
 */
export function leagueTypeForUpdate(args: {
  /**
   * Whether a league row already exists. False on a first import, where there is nothing to
   * protect and the fallback is the best answer we have.
   */
  existing: boolean
  leagueTypeColumn: string | null | undefined
  /** See `CanonicalImportBundle.leagueTypeConfident`. */
  leagueTypeConfident: boolean | undefined
  /**
   * The EXISTING row's settings, when the caller has them. A league whose type a person confirmed
   * keeps the column that confirmation wrote.
   */
  existingSettings?: unknown
}): string | undefined {
  const column =
    typeof args.leagueTypeColumn === 'string' && args.leagueTypeColumn.trim()
      ? args.leagueTypeColumn
      : undefined
  if (!column) return undefined

  /*
   * 🛑 A PERSON'S ANSWER OUTRANKS EVERY IMPORT, CONFIDENT OR NOT (2026-09-25). The rule below
   * protects a stored value from a SHRUG; it let a confident signal through — and Sleeper's
   * `type: 2` is always confident — so re-syncing a league someone had confirmed as `zombie`
   * rewrote the column to `dynasty`. The confirmation itself survives in settings, so the value
   * book (which reads it first) held; every reader of the COLUMN regressed: receipts, badges, the
   * trades screen's format line, the IDP loader.
   */
  if (args.existing && readConfirmedLeagueConcept(args.existingSettings) != null) return undefined

  /*
   * ⚠ `undefined` CONFIDENCE IS TREATED AS UNCONFIDENT, AND ONLY WHEN A LEAGUE EXISTS.
   * A caller that has not been updated to pass the flag would otherwise keep overwriting,
   * which is the bug this exists to stop — so the safe reading is the default. It costs
   * nothing on a first import, where the value is written regardless.
   */
  if (args.existing && args.leagueTypeConfident !== true) return undefined

  return column
}

/** Confirmed concepts whose base format keeps rosters year to year (see `leagueTypeColumnFor`). */
const DYNASTY_BASE_CONCEPTS = new Set(['dynasty', 'devy', 'c2c', 'efl'])

/**
 * The `League.isDynasty` value an import or a scheduled sync should write.
 *
 * 🛑 A PERSON'S "THIS IS A DYNASTY LEAGUE" MUST NOT BE UNDONE BY A PROVIDER THAT CANNOT SAY.
 * Fantrax's league info carries no dynasty or keeper flag (contracts/fantrax/GAPS.md F-06), so its
 * mapper always reports `isDynasty: false`. Confirming the league type wrote `leagueType: 'dynasty'`
 * but left this column alone, and the sync rewrote `false` every 30 minutes. Measured 2026-11-19:
 * all 9 Fantrax leagues a person had confirmed as dynasty had `isDynasty = false` — so trade grades
 * priced them as redraft and Chimmy refused to grade any trade with a pick in it.
 *
 * It only ever turns the flag ON. A provider that says dynasty keeps saying it; a confirmed redraft
 * answer does not override a provider's dynasty fact here, because the column has readers (pick
 * values, historical backfill) that should follow the host platform when the two disagree that way.
 */
export function isDynastyForWrite<T extends boolean | null | undefined>(args: {
  providerIsDynasty: T
  existingSettings: unknown
}): T | true {
  if (args.providerIsDynasty === true) return true
  const confirmed = readConfirmedLeagueConcept(args.existingSettings)
  if (confirmed == null) return args.providerIsDynasty
  if (confirmed === 'pirate') {
    // Same fallback as `leagueTypeColumnFor`: a Pirate league with no stated base is dynasty.
    return (readConfirmedPirateBase(args.existingSettings) ?? 'dynasty') === 'dynasty' ? true : args.providerIsDynasty
  }
  return DYNASTY_BASE_CONCEPTS.has(confirmed) ? true : args.providerIsDynasty
}

/**
 * Keep the STORED `settings.conceptRules.concept` whenever the import may not reclassify the league.
 *
 * 🛑 THE COLUMN WAS PROTECTED AND ITS TWIN IN SETTINGS WAS NOT (2026-11-29). `leagueTypeForUpdate`
 * stops an unconfident import, or any import over a person's confirmation, from rewriting
 * `League.leagueType`. But every write path also replaces `settings.conceptRules` wholesale from the
 * bundle — the scheduled refresh (`republishCanonicalSettingsForRefresh`, every ~30 minutes), a
 * re-import and an import-to-existing — so `conceptRules.concept` went back to the import's guess on
 * every tick. Measured in production: 23 Sleeper Chopped leagues hand-repaired to `guillotine`, four
 * of them back to `redraft` within minutes; and "🪓 KBI Commish Chopped", which a person CONFIRMED as
 * guillotine, still carried `concept: 'redraft'`.
 *
 * Same rule as the column, so the two cannot disagree in a new way: if the column may be written, so
 * may the concept; otherwise the stored concept stands. Only `concept` is held — the rest of the
 * block (`keeperProvenance`, alias tags, import metadata) is provider-derived and still tracks the
 * host league. With no stored concept there is nothing to protect and the fresh one is written.
 */
export function holdStoredConceptWhenUnconfident(args: {
  existing: boolean
  merged: Record<string, unknown>
  existingSettings: unknown
  leagueTypeConfident: boolean | undefined
}): Record<string, unknown> {
  const mayReclassify =
    leagueTypeForUpdate({
      existing: args.existing,
      leagueTypeColumn: 'reclassify',
      leagueTypeConfident: args.leagueTypeConfident,
      existingSettings: args.existingSettings,
    }) !== undefined
  if (mayReclassify) return args.merged

  /*
   * 🛑 WHAT IS HELD FOR A CONFIRMED LEAGUE IS THE PERSON'S ANSWER, NOT THE OLD STORED GUESS (2026-12-22).
   * Confirming an imported league wrote the column and left `conceptRules.concept` alone, so this function
   * then protected the import's first guess for good: an 18-team ESPN knockout league confirmed as
   * guillotine still said `redraft`, with 53 others like it. The held value is now what the confirmation
   * wrote to the column, so every refresh pulls the two back together, in either direction.
   */
  const stored = readConfirmedLeagueColumn(args.existingSettings) ?? asObject(asObject(args.existingSettings)?.conceptRules)?.concept
  if (typeof stored !== 'string' || !stored.trim()) return args.merged

  const fresh = asObject(args.merged.conceptRules)
  if (fresh?.concept === stored) return args.merged
  return { ...args.merged, conceptRules: { ...(fresh ?? asObject(asObject(args.existingSettings)?.conceptRules)), concept: stored } }
}

function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}
