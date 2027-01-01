import { importedNflScoring } from '@/lib/league-creation/canonical/importedNflScoring'

const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}

/** A connected league's provider rules. Never replace explicit commissioner edits or native rules. */
export function sleeperHostScoring(league: { platform?: string | null; sport: unknown; settings: unknown }) {
  if (league.platform !== 'sleeper' || league.sport !== 'NFL') return null
  const s = object(league.settings)
  const saved = object(s.nfl_scoring_config)
  if (s.nativeConversion || (saved.lastUpdatedBy && saved.source !== 'IMPORTED_MAPPED')) return null
  const raw = object(s.scoring_settings)
  const rules = Object.keys(raw).length ? raw : object(object(s.scoringSettings).rules)
  if (!Object.keys(rules).length) return null
  const mapped = importedNflScoring({ scoringSettings: { format: 'points', rules } })
  if (!mapped) return null
  const exact = !mapped.notScored.length && !mapped.approximated.length && mapped.convertedCount === Object.keys(rules).length
  return { ...mapped, sourceRules: rules, exact }
}
