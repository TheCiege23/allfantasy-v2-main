import { normalizeLeagueTypeKey, resolveLeagueCardTypeKey } from '@/lib/league-media/leagueTypeMedia'
import { readConfirmedLeagueConcept } from '@/lib/league/leagueConceptOptions'
import { readCommissionerTemplatePin } from '@/lib/commissioner-os/profile/templatePin'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'
import { isSurvivorGuillyLeague } from '@/lib/survivor-guillotine/isSurvivorGuillyLeague'

/**
 * AF sport crests — the AF shield with a sport border (football leather, basketball seams, …)
 * and a colored banner naming the league or draft type. Files live in `public/crests/`:
 *
 *   /crests/sports/{sport}.webp              shield + sport border, no banner
 *   /crests/leagues/{sport}/{leagueType}.webp shield + sport border + league-type banner
 *   /crests/drafts/{sport}/{draftType}.webp   shield + sport border + draft-type banner
 *
 * All are 512×512 transparent WebP, square, so they sit in the same `object-cover` slots as
 * the league-type covers without cropping. Client-safe: no Prisma.
 *
 * Every lookup returns null when there is no crest for the sport or type, so callers keep
 * their existing fallback (the league-type cover, then the letter mark).
 */

/** Switch off to return every league card to the league-type covers in one place. */
export const USE_SPORT_CRESTS = true

const SPORT_KEYS: Record<string, string> = {
  nfl: 'nfl',
  football: 'nfl',
  nba: 'nba',
  basketball: 'nba',
  mlb: 'mlb',
  baseball: 'mlb',
  nhl: 'nhl',
  hockey: 'nhl',
  soccer: 'soccer',
  ncaaf: 'ncaaf',
  ncaafb: 'ncaaf',
  cfb: 'ncaaf',
  ncaab: 'ncaab',
  ncaabb: 'ncaab',
  cbb: 'ncaab',
}

/** League types that have a crest, keyed by the value `normalizeLeagueTypeKey` returns. */
const LEAGUE_CREST_KEYS = new Set([
  'redraft',
  'dynasty',
  'keeper',
  'best_ball',
  'devy',
  'c2c',
  'guillotine',
  'survivor',
  'survivor_guillotine',
  'zombie',
  'big_brother',
  'king_of_the_hill',
  'pirate',
  'tournament',
  'salary_cap',
  'idp',
  'merged_devy',
  'efl',
])

/** Spellings seen in the codebase that `normalizeLeagueTypeKey` does not fold. */
const LEAGUE_CREST_ALIASES: Record<string, string> = {
  koth: 'king_of_the_hill',
  'king-of-the-hill': 'king_of_the_hill',
  'survivor-guillotine': 'survivor_guillotine',
  survivor_guilly: 'survivor_guillotine',
  guilly: 'guillotine',
  'best-ball': 'best_ball',
  'big-brother': 'big_brother',
  'salary-cap': 'salary_cap',
  'merged-devy': 'merged_devy',
  efl_dynasty: 'efl',
  'efl-dynasty': 'efl',
}

const DRAFT_CREST_KEYS = new Set(['snake', 'linear', 'auction', 'rookie', 'supplemental', 'mock', 'offline', 'auto'])

const DRAFT_CREST_ALIASES: Record<string, string> = {
  third_round_reversal: 'snake',
  autopick: 'auto',
  auto_draft: 'auto',
  rookie_draft: 'rookie',
  supplemental_draft: 'supplemental',
  mock_draft: 'mock',
}

export function crestSportKey(sport?: string | null): string | null {
  const key = String(sport ?? '').trim().toLowerCase()
  return SPORT_KEYS[key] ?? null
}

function crestLeagueKey(leagueType?: string | null): string | null {
  const raw = String(leagueType ?? '').trim().toLowerCase()
  const key = LEAGUE_CREST_ALIASES[raw] ?? normalizeLeagueTypeKey(raw)
  return LEAGUE_CREST_KEYS.has(key) ? key : null
}

/** The sport crest with no banner — for places that show the sport, not a league. */
export function getSportCrestUrl(sport?: string | null): string | null {
  const s = crestSportKey(sport)
  return s ? `/crests/sports/${s}.webp` : null
}

/**
 * The crest for a league of this sport and type, or null when either is unknown.
 * Pass the key from `resolveLeagueCardTypeKey` so the crest agrees with the rest of the app, and
 * the league's `settings` so a confirmed EFL, Pirate or Survivor Guilly league gets its own crest.
 * `leagueVariant` is what names a Survivor Guilly league made on AllFantasy: nothing in its settings does.
 */
export function getLeagueCrestUrl(
  leagueType?: string | null,
  sport?: string | null,
  settings?: unknown,
  leagueVariant?: string | null,
): string | null {
  if (!USE_SPORT_CRESTS) return null
  const s = crestSportKey(sport)
  const t = crestConceptKey(settings, leagueVariant) ?? crestLeagueKey(leagueType)
  return s && t ? `/crests/leagues/${s}/${t}.webp` : null
}

const EFL_TEMPLATE_ID = 'efl_promotion_relegation_dynasty'

/**
 * The crest a league's SETTINGS name, ahead of its `leagueType` column.
 *
 * ⚠ THE COLUMN ONLY EVER HOLDS THE BASE FORMAT. A commissioner who confirms `efl`, `pirate` or
 * `survivor_guillotine` gets `leagueType: 'dynasty'` (or the base they chose) — see
 * `leagueTypeColumnFor` in lib/career/leagueTypeConfirmation.ts — so a crest keyed on the column
 * alone shows EFL leagues the Dynasty crest and never shows the Pirate or Survivor Guilly ones.
 * The confirmed concept wins, then the EFL Commissioner OS template pin (the EFL hub's own test).
 */
function crestConceptKey(settings: unknown, leagueVariant?: string | null): string | null {
  /*
   * King of the Hill first (2026-12-23). The column holds its Redraft or Keeper base and the crown is not a type
   * a commissioner confirms, so nothing else here would ever name it: a King of the Hill league wore the plain
   * Redraft crest while its own crest sat unused for all seven sports. The settings say so for as long as the
   * league plays for a crown — a real change of format takes the tag off (lib/league/nativeFormatPatch.ts) — and
   * confirming the league as its own base keeps the crown, so this is read ahead of that confirmation.
   */
  if (isKingOfTheHillLeague({ settings })) return 'king_of_the_hill'
  // The same story: a Survivor Guilly league made here is saved as Redraft, and only its variant says what it plays.
  if (isSurvivorGuillyLeague({ leagueVariant, settings })) return 'survivor_guillotine'
  const confirmed = readConfirmedLeagueConcept(settings)
  const fromConfirmed = confirmed ? crestLeagueKey(confirmed) : null
  if (fromConfirmed) return fromConfirmed
  return readCommissionerTemplatePin(settings)?.id === EFL_TEMPLATE_ID ? 'efl' : null
}

/**
 * The crest for a league ROW — the same type resolution league cards use, then the sport — for a
 * caller that has the league's columns rather than a resolved type key. Null when the sport or type
 * has no crest. Columns a caller did not select are simply absent: without `settings` an EFL league
 * falls back to its base-format (Dynasty) crest rather than to nothing.
 */
export function getLeagueCrestUrlFor(league: {
  sport?: string | null
  leagueType?: string | null
  leagueVariant?: string | null
  settings?: unknown
  isDynasty?: boolean | null
  guillotineMode?: boolean | null
  bestBallMode?: boolean | null
}): string | null {
  if (!USE_SPORT_CRESTS) return null
  const settings =
    league.settings && typeof league.settings === 'object' && !Array.isArray(league.settings)
      ? (league.settings as Record<string, unknown>)
      : undefined
  const typeKey = resolveLeagueCardTypeKey({
    leagueType: league.leagueType,
    leagueVariant: league.leagueVariant,
    settings,
    isDynasty: league.isDynasty,
    guillotineMode: league.guillotineMode,
    bestBallMode: league.bestBallMode,
  })
  return getLeagueCrestUrl(typeKey, league.sport == null ? null : String(league.sport), settings, league.leagueVariant)
}

/** The crest for a draft of this sport and draft type (`snake`, `auction`, …), or null. */
export function getDraftCrestUrl(draftType?: string | null, sport?: string | null): string | null {
  if (!USE_SPORT_CRESTS) return null
  const s = crestSportKey(sport)
  const raw = String(draftType ?? '').trim().toLowerCase()
  const t = DRAFT_CREST_ALIASES[raw] ?? raw
  return s && DRAFT_CREST_KEYS.has(t) ? `/crests/drafts/${s}/${t}.webp` : null
}
