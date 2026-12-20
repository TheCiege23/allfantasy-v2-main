import { nativeFormatPatch } from '@/lib/league/nativeFormatPatch'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { structuralSettingsLockReason } from '@/lib/league/structuralSettingsLock'
import { prisma } from '@/lib/prisma'
import {
  suggestLeagueType,
  type SuggestedType,
  type TypeSuggestion,
} from '@/lib/career/leagueTypeSuggestion'
import {
  isLeagueConceptType,
  isPirateBaseFormat,
  readConfirmedPirateBase,
  readProviderKeeperFact,
  type PirateBaseFormat,
} from '@/lib/league/leagueConceptOptions'
import { leagueTypeBasis, type LeagueTypeBasis } from '@/lib/league/leagueTypeGrading'

/**
 * Read and confirm a league's format.
 *
 * ⚠ CONFIRMATION IS STORED IN `League.settings`, NOT A NEW COLUMN. This database
 * is production, migrations here are applied as direct SQL, and the value of a
 * dedicated column over a JSON key is not worth that operation. `settings` is
 * already the league's own settings blob.
 *
 * ⚠ THE STORED `leagueType` IS NOT EVIDENCE OF ANYTHING. Every guillotine and
 * zombie label in the database was set from the league's NAME. The column tells
 * you what someone guessed, not what anyone verified — so a rank must read the
 * confirmation record, never the column.
 */

const KEY = 'leagueTypeConfirmation'

type LeagueTypeConfirmation = {
  type: SuggestedType
  confirmedByUserId: string
  confirmedAt: string
  /** What the suggester proposed at the time, kept so drift is visible later. */
  suggestedAtConfirmation: SuggestedType | null
  /** Buy-in the user confirmed, if any. Feeds the paid-league bump. */
  buyIn: number | null
  /**
   * Whether rosters carry over — ONLY for a Pirate league, null for every other
   * type. Pirate rules sit on either shell; this answer picks the value book
   * (lib/core-app/valueBook.ts) and is what the `leagueType` column receives
   * (`leagueTypeColumnFor`). Read it through `readConfirmedPirateBase`.
   *
   * ⚠ Rides inside `leagueTypeConfirmation`, which afOwnedLeagueSettings carries
   * across a re-import as a whole key, so this field survives with it.
   */
  baseFormat: PirateBaseFormat | null
}

type LeagueTypeState = {
  leagueId: string
  leagueName: string | null
  /** What the column says. Possibly a guess from a name. */
  storedType: string | null
  /** What we would propose, with reasons to show the user. */
  suggestion: TypeSuggestion
  /** Present only when a human has confirmed. */
  confirmation: LeagueTypeConfirmation | null
  /**
   * ⚠ THE ONLY FIELD A RANKING MAY READ. Null until confirmed, which means an
   * unconfirmed specialty league scores as an ordinary one — understated rather
   * than inflated, which is the right direction to be wrong in.
   */
  rankableType: SuggestedType | null
  /**
   * The type trade grades in this league are priced under right now, and how we know it — the same
   * `leagueTypeBasis` the grade itself carries, so the league-type control shows what the grades use.
   */
  gradedAs: LeagueTypeBasis
}

function readLeagueTypeConfirmation(settings: unknown): LeagueTypeConfirmation | null {
  if (!settings || typeof settings !== 'object') return null
  const raw = (settings as Record<string, unknown>)[KEY]
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  if (!isLeagueConceptType(c.type) || typeof c.confirmedByUserId !== 'string') return null
  return {
    type: c.type,
    confirmedByUserId: c.confirmedByUserId,
    confirmedAt: typeof c.confirmedAt === 'string' ? c.confirmedAt : '',
    suggestedAtConfirmation:
      typeof c.suggestedAtConfirmation === 'string'
        ? (c.suggestedAtConfirmation as SuggestedType)
        : null,
    buyIn: typeof c.buyIn === 'number' ? c.buyIn : null,
    baseFormat: readConfirmedPirateBase(settings),
  }
}

/**
 * What to write to the `League.leagueType` COLUMN for a confirmed concept.
 *
 * 🛑 THE COLUMN ALWAYS HOLDS A BASE FORMAT THE REST OF THE APP UNDERSTANDS.
 * It is read directly by ~40 call sites, many as `leagueType === 'dynasty'`
 * (LeagueShell's dynasty tabs, keeper-policy, specialty automation). A concept
 * that is only a label over another format therefore writes its BASE, and the
 * specialty lives in `leagueTypeConfirmation.type` alone (user decision,
 * 2026-09-16):
 *
 *   - `pirate`              → the commissioner's answer, `dynasty` or `redraft`
 *   - `efl`                 → `dynasty`
 *   - `survivor_guillotine` → `guillotine`, its chassis
 *   - everything else       → its own id, as before
 *
 * ⚠ SO NOTHING MAY LEARN A SPECIALTY FROM THE COLUMN. `readFormatRules` reads the
 * confirmation first (`resolveLeagueConcept`), which is how the pirate trade
 * notes switch on — and why they now survive an importer rewriting the column.
 *
 * A Pirate call without an answer cannot reach here (`confirmLeagueType`
 * refuses it); the `dynasty` fallback matches the value book's default.
 */
function leagueTypeColumnFor(
  type: SuggestedType,
  baseFormat: PirateBaseFormat | null,
): string {
  if (type === 'pirate') return baseFormat ?? 'dynasty'
  if (type === 'efl') return 'dynasty'
  if (type === 'survivor_guillotine') return 'guillotine'
  return type
}

/** Current state for one league — what is stored, what we suggest, what is confirmed. */
export async function leagueTypeState(leagueId: string): Promise<LeagueTypeState | null> {
  const league = await prisma.league
    .findUnique({
      where: { id: leagueId },
      select: {
        id: true, name: true, leagueType: true, isDynasty: true,
        guillotineMode: true, settings: true, platform: true,
      },
    })
    .catch(() => null)
  if (!league) return null

  const suggestion = suggestLeagueType({
    name: league.name,
    isDynasty: league.isDynasty,
    isKeeper: readProviderKeeperFact(league.settings),
    guillotineMode: league.guillotineMode,
    currentType: league.leagueType,
  })
  const confirmation = readLeagueTypeConfirmation(league.settings)

  return {
    leagueId: league.id,
    leagueName: league.name,
    storedType: league.leagueType,
    suggestion,
    confirmation,
    rankableType: confirmation?.type ?? null,
    gradedAs: leagueTypeBasis({ settings: league.settings, leagueType: league.leagueType, platform: league.platform }),
  }
}

type ConfirmResult =
  | { ok: true; state: LeagueTypeState }
  | {
      ok: false
      reason: 'not-found' | 'invalid-type' | 'invalid-base-format' | 'write-failed' | 'structure-locked'
    }

/**
 * Record a human's decision about what this league is.
 *
 * ⚠ CALLERS MUST GATE ON LEAGUE ACCESS FIRST. This function does not check who
 * is asking — it is a data operation, and the route that exposes it is
 * responsible for authorisation. Anyone able to call this can change what a
 * league's results are worth in the ranking.
 *
 * The buy-in is accepted from the caller rather than trusted from the name.
 * A "$20" in a league title is good enough to PREFILL a prompt and not good
 * enough to award the paid-league bonus on its own.
 *
 * `baseFormat` is REQUIRED for `pirate` ('dynasty' | 'redraft'); anything else
 * is `invalid-base-format` and nothing is written. For every OTHER type it is
 * IGNORED and stored as null, rather than rejected: the type itself already is
 * the base there, and a stale value from a client that just switched away from
 * Pirate must not leave a contradictory record like `redraft` + `dynasty`.
 */
export async function confirmLeagueType(input: {
  leagueId: string
  type: string
  userId: string
  buyIn?: number | null
  baseFormat?: unknown
}): Promise<ConfirmResult> {
  if (!isLeagueConceptType(input.type)) return { ok: false, reason: 'invalid-type' }
  const baseFormat: PirateBaseFormat | null =
    input.type === 'pirate' && isPirateBaseFormat(input.baseFormat) ? input.baseFormat : null
  if (input.type === 'pirate' && baseFormat === null) {
    return { ok: false, reason: 'invalid-base-format' }
  }

  const before = await leagueTypeState(input.leagueId)
  if (!before) return { ok: false, reason: 'not-found' }

  const confirmation: LeagueTypeConfirmation = {
    type: input.type,
    confirmedByUserId: input.userId,
    confirmedAt: new Date().toISOString(),
    // Kept so a later disagreement between suggester and human is visible
    // rather than silently overwritten.
    suggestedAtConfirmation: before.suggestion.suggested,
    buyIn:
      typeof input.buyIn === 'number' && Number.isFinite(input.buyIn) && input.buyIn > 0
        ? input.buyIn
        : null,
    baseFormat,
  }

  try {
    const existing = await prisma.league.findUnique({
      where: { id: input.leagueId },
      select: { season: true, settings: true, platform: true, leagueType: true, leagueVariant: true, isDynasty: true, guillotineMode: true, survivorMode: true, bestBallMode: true },
    })
    const nextType = leagueTypeColumnFor(input.type, baseFormat)
    const native = existing?.platform != null && isNativePlatform(existing.platform)
    // 2026-12-15: the stored type and variant go in too, so re-confirming the same format keeps an IDP league's
    // `leagueVariant: 'idp'` (and a Wipeout league's mode, read from its settings) instead of replacing them.
    const runtime = native ? nativeFormatPatch(nextType, existing?.settings, existing) : null
    if (native && existing && ((existing.leagueType === 'salary_cap' || existing.leagueVariant === 'salary_cap') !== (input.type === 'salary_cap'))) {
      return { ok: false, reason: 'structure-locked' }
    }
    const changesRuntime = runtime && existing && (existing.leagueType !== nextType ||
      existing.leagueVariant !== runtime.leagueVariant || existing.isDynasty !== runtime.isDynasty ||
      existing.guillotineMode !== runtime.guillotineMode || existing.survivorMode !== runtime.survivorMode ||
      existing.bestBallMode !== runtime.bestBallMode)
    if (changesRuntime && await structuralSettingsLockReason(input.leagueId)) {
      return { ok: false, reason: 'structure-locked' }
    }
    const merged = {
      ...((existing?.settings as Record<string, unknown> | null) ?? {}),
      ...(runtime?.settings ?? {}),
      [KEY]: confirmation,
    }
    /*
     * `leagueType` is updated too, so the rest of the app sees the corrected
     * format. But the confirmation record stays the authority for ranking —
     * the column can be overwritten by any future importer that guesses again.
     * See `leagueTypeColumnFor`: specialty labels write their base format.
     */
    await prisma.league.update({
      where: { id: input.leagueId },
      data: {
        ...runtime, settings: merged as never, leagueType: nextType,
        auditLogs: { create: {
          actionType: 'league_type_confirmed', entityType: 'league', userId: input.userId,
          beforeState: { type: existing?.leagueType ?? null },
          afterState: { type: input.type, column: nextType, season: existing?.season ?? null },
        } },
      },
    })
  } catch {
    return { ok: false, reason: 'write-failed' }
  }

  /*
   * A league confirmed as Salary Cap needs its cap config, or every cap feature stays off: the cap
   * page answers "Not a salary cap league" (`isSalaryCapLeague` reads the config row or a
   * `salary_cap` variant, and an imported league has neither). Only league creation used to write
   * one, so all 12 imported Salary Cap leagues in production had none (2026-11).
   *
   * `upsertSalaryCapConfig(id, {})` creates the sport defaults the creation wizard uses, and its
   * update half changes nothing when a config exists — a commissioner's settings are never reset.
   * A failure is logged, never fatal: the person's confirmation stands either way.
   */
  if (input.type === 'salary_cap') {
    try {
      const { upsertSalaryCapConfig } = await import('@/lib/salary-cap/SalaryCapLeagueConfig')
      await upsertSalaryCapConfig(input.leagueId, {})
    } catch (err) {
      console.warn('[leagueTypeConfirmation] salary cap config bootstrap failed (non-fatal)', err)
    }
  }

  const after = await leagueTypeState(input.leagueId)
  return after ? { ok: true, state: after } : { ok: false, reason: 'write-failed' }
}

/**
 * Leagues a user should be asked about — a specialty format we suspect but
 * nobody has confirmed.
 *
 * Deliberately excludes low-confidence and non-competitive matches, so the
 * prompt is short and every row in it is worth a person's attention.
 */
export async function pendingTypeConfirmations(leagueIds: string[]): Promise<LeagueTypeState[]> {
  const out: LeagueTypeState[] = []
  for (const id of leagueIds) {
    const state = await leagueTypeState(id)
    if (!state || state.confirmation) continue
    const s = state.suggestion
    if (!s.suggested || s.suggested === 'redraft') continue
    if (s.looksNonCompetitive) continue
    out.push(state)
  }
  return out
}
