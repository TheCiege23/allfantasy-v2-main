import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { GUILLOTINE_MODE_KEY, readGuillotineMode } from '@/lib/guillotine/wipeout'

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
 */
export function nativeFormatPatch(
  type: string,
  settings: unknown,
  current?: { leagueType?: string | null; leagueVariant?: string | null } | null,
) {
  const format = normalizeConceptToFormat(type)?.formatId ?? type
  const prev = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings as Record<string, unknown> : {}
  const concept = prev.conceptRules && typeof prev.conceptRules === 'object' ? prev.conceptRules as Record<string, unknown> : {}
  const flags = { isDynasty: ['dynasty', 'devy', 'c2c', 'salary_cap'].includes(format), guillotineMode: format === 'guillotine', survivorMode: format === 'survivor', bestBallMode: format === 'best_ball' }
  const keepsWipeout = flags.guillotineMode && readGuillotineMode(prev) === 'wipeout'
  const storedType = typeof current?.leagueType === 'string' ? current.leagueType.trim() : ''
  const storedFormat = storedType ? (normalizeConceptToFormat(storedType)?.formatId ?? storedType) : null
  const storedVariant = typeof current?.leagueVariant === 'string' ? current.leagueVariant : null
  const keepsIdpVariant = storedVariant != null && /idp/i.test(storedVariant) && storedFormat === format
  return {
    ...flags,
    leagueVariant: keepsIdpVariant ? storedVariant : format,
    settings: { ...prev, league_type: format, leagueType: format, ...flags,
      [GUILLOTINE_MODE_KEY]: keepsWipeout ? 'wipeout' : flags.guillotineMode, best_ball_mode: flags.bestBallMode,
      conceptRules: { ...concept, concept: format },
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
