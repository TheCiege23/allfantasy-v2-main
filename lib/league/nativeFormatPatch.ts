import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { GUILLOTINE_MODE_KEY, readGuillotineMode } from '@/lib/guillotine/wipeout'
import { isBestBallKingOfTheHill, kothBestBallSettings } from '@/lib/king-of-the-hill/bestBall'
import { isKingOfTheHillName } from '@/lib/king-of-the-hill/rules'

/**
 * A native format change must replace the old runtime flags as well as its display label.
 *
 * 2026-12-15: `settings.guillotine_mode` has a second owner. lib/guillotine/wipeout.ts stores the Guilly variant
 * there (`'wipeout'`; anything else is a chop), and this patch used to write a boolean over it, so confirming a
 * Wipeout league's type turned it into a Chop league. A league that STAYS Guilly keeps its `'wipeout'`; a change
 * away from Guilly still writes `false`, and a Chop league still gets `true`, exactly as before.
 *
 * 2026-12-15: `current` is the league as stored. An IDP league keeps `leagueVariant: 'idp'` (the wizard stores the
 * modifier there, and the IDP tab, roster template and scoring format read it), so re-confirming the SAME format no
 * longer replaces it with the format name. A real format change still writes the new format, as before.
 *
 * 2026-12-23: King of the Hill is stored the same way, as `leagueVariant: 'king_of_the_hill'` on a Redraft or Keeper
 * league, and that column is what says the league plays for a crown. So a King of the Hill league whose format stays
 * its own base keeps the variant: confirming "Redraft" on a King of the Hill Redraft league used to write `redraft`
 * over it. A real change to another format still writes that format, and it also takes King of the Hill off the
 * league's alias tags, so a league that became Dynasty does not keep a crown nobody can see.
 *
 * 2026-12-24: best ball lineups go with the crown (lib/king-of-the-hill/bestBall.ts). Without the format, scoring reads the
 * saved lineup again, so the `best_ball` flag is switched off too, or every screen would still say lineups set themselves.
 */
export function nativeFormatPatch(
  type: string,
  settings: unknown,
  current?: { leagueType?: string | null; leagueVariant?: string | null } | null,
) {
  const storedType = typeof current?.leagueType === 'string' ? current.leagueType.trim() : ''
  const storedFormat = storedType ? (normalizeConceptToFormat(storedType)?.formatId ?? storedType) : null
  const storedVariant = typeof current?.leagueVariant === 'string' ? current.leagueVariant : null
  const kingOfTheHill = isKingOfTheHillName(storedVariant)
  // Asked to be "King of the Hill" while it already is: the format is the base it already sits on.
  const format = kingOfTheHill && isKingOfTheHillName(type) && storedFormat ? storedFormat : normalizeConceptToFormat(type)?.formatId ?? type
  const prev = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings as Record<string, unknown> : {}
  const concept = prev.conceptRules && typeof prev.conceptRules === 'object' ? prev.conceptRules as Record<string, unknown> : {}
  const flags = { isDynasty: ['dynasty', 'devy', 'c2c'].includes(format), guillotineMode: format === 'guillotine', survivorMode: format === 'survivor', bestBallMode: format === 'best_ball' }
  const keepsWipeout = flags.guillotineMode && readGuillotineMode(prev) === 'wipeout'
  const keepsIdpVariant = storedVariant != null && /idp/i.test(storedVariant) && storedFormat === format
  const keepsCrown = kingOfTheHill && storedFormat === format
  const leavesCrown = kingOfTheHill && !keepsCrown
  const aliasTags = leavesCrown && Array.isArray(concept.aliasTags)
    ? { aliasTags: concept.aliasTags.filter((tag) => !isKingOfTheHillName(tag)) }
    : {}
  const leavesBestBall = leavesCrown && !flags.bestBallMode && isBestBallKingOfTheHill({ leagueVariant: storedVariant, settings: prev })
  return {
    ...flags,
    leagueVariant: keepsIdpVariant || keepsCrown ? storedVariant : format,
    settings: { ...prev, league_type: format, leagueType: format, ...flags,
      [GUILLOTINE_MODE_KEY]: keepsWipeout ? 'wipeout' : flags.guillotineMode, best_ball_mode: flags.bestBallMode,
      ...(leavesBestBall ? kothBestBallSettings(false) : {}),
      conceptRules: { ...concept, concept: format, ...aliasTags },
    },
  }
}

/** A retained specialty config is history, not authority over a native league's current format. */
export function nativeGuillotineState(league: { platform?: string | null; leagueType?: string | null; leagueVariant?: string | null; guillotineMode?: boolean | null }): boolean | null {
  if (!league.platform || !isNativePlatform(league.platform)) return null
  if (league.guillotineMode || league.leagueType === 'guillotine' || league.leagueVariant === 'guillotine') return true
  if (league.leagueType) return false
  return null
}
