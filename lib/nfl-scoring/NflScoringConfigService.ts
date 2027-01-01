import { sleeperHostScoring } from '@/lib/nfl-scoring/sleeperHost'
/**
 * [NEW] lib/nfl-scoring/NflScoringConfigService.ts
 * Read/write NFL scoring configuration from League.settings JSON.
 */

import { readNflPointRules, type NflPointRule } from './nflPointRules'
import { prisma } from '@/lib/prisma'
import { getNflScoringPreset, detectNflPresetMatch, buildFullNflScoringConfig, type NflScoringPresetKey, type NflScoringSource } from './NflScoringPresets'

const PREFIX = 'nfl_scoring_'

export interface LeagueNflScoringConfig {
  presetKey: NflScoringPresetKey
  presetLabel: string
  source: NflScoringSource
  rules: Record<string, number>
  matchesPreset: boolean
  premiumFeaturesUsed: boolean
  lastUpdatedAt: string | null
  lastUpdatedBy: string | null
  warningFlags: string[]
  /** Set by an import carry-over (`importedNflScoring`): source rules AllFantasy cannot score yet. */
  pointRules?: NflPointRule[]
  importNotScored?: string[]
  /** Set by an import carry-over: rules several source rules fed with different values. */
  importApproximated?: string[]
  sourceRules?: Record<string, unknown>
}

export async function getLeagueNflScoringConfig(leagueId: string): Promise<LeagueNflScoringConfig> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, sport: true, platform: true } })
  if (!league || league.sport !== 'NFL') {
    const af = getNflScoringPreset('af_default')
    return { presetKey: 'af_default', presetLabel: af.label, source: 'AF_DEFAULT', rules: buildFullNflScoringConfig('af_default'), matchesPreset: true, premiumFeaturesUsed: false, lastUpdatedAt: null, lastUpdatedBy: null, warningFlags: [] }
  }
  const settings = (league.settings as Record<string, unknown>) ?? {}
  const host = sleeperHostScoring(league)
  if (host) return {
    presetKey: 'custom', presetLabel: 'Sleeper', source: host.exact ? 'IMPORTED_EXACT' : 'IMPORTED_MAPPED',
    rules: host.rules, sourceRules: host.sourceRules, matchesPreset: false, premiumFeaturesUsed: false,
    lastUpdatedAt: null, lastUpdatedBy: null, warningFlags: host.exact ? [] : ['imported_rules_not_exact'],
    importNotScored: host.notScored, importApproximated: host.approximated,
  }
  const raw = settings[`${PREFIX}config`] as Record<string, unknown> | undefined
  if (!raw) {
    const af = getNflScoringPreset('af_default')
    return { presetKey: 'af_default', presetLabel: af.label, source: 'AF_DEFAULT', rules: buildFullNflScoringConfig('af_default'), matchesPreset: true, premiumFeaturesUsed: false, lastUpdatedAt: null, lastUpdatedBy: null, warningFlags: [] }
  }
  const rules = (raw.rules as Record<string, number>) ?? buildFullNflScoringConfig('af_default')
  const presetKey = (raw.presetKey as NflScoringPresetKey) ?? 'af_default'
  return {
    presetKey, presetLabel: getNflScoringPreset(presetKey).label,
    source: (raw.source as NflScoringSource) ?? 'AF_DEFAULT', rules,
    matchesPreset: detectNflPresetMatch(rules) === presetKey,
    premiumFeaturesUsed: Boolean(raw.premiumFeaturesUsed),
    lastUpdatedAt: (raw.lastUpdatedAt as string) ?? null, lastUpdatedBy: (raw.lastUpdatedBy as string) ?? null,
    warningFlags: Array.isArray(raw.warningFlags) ? raw.warningFlags as string[] : [],
    ...(Array.isArray(raw.pointRules) ? { pointRules: readNflPointRules(raw) } : {}),
    ...(raw.source === 'IMPORTED_MAPPED' ? { importNotScored: strings(raw.importNotScored), importApproximated: strings(raw.importApproximated) } : {}),
  }
}

export async function saveLeagueNflScoringConfig(leagueId: string, config: { presetKey: NflScoringPresetKey; rules: Record<string, number>; source?: NflScoringSource; userId?: string; premiumFeaturesUsed?: boolean }): Promise<void> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const currentSettings = (league?.settings as Record<string, unknown>) ?? {}
  const preset = getNflScoringPreset(config.presetKey)
  const warningFlags: string[] = []; if (preset.warning) warningFlags.push('external_preset')
  /*
   * 🛑 THE TE PREMIUM IS SCORED ONLY WITH THE ENGINE'S TOGGLE ON (`sportConfig.enableTEPremium`), and this
   * store never set it. Creation and import both derive the toggle from the rules
   * (`nflScoringSeedForCreate`, `importedNflScoring`); a commissioner's later edit on the scoring panel
   * did not, so a TE premium saved there scored nothing — a TE's catch worth the same as a WR's
   * (dynasty simulation, 2026-11-08). Same rule as the import: on exactly when the rules carry a
   * non-zero `te_premium`, so removing it here switches it off too.
   */
  const sportConfig = currentSettings.sportConfig && typeof currentSettings.sportConfig === 'object' && !Array.isArray(currentSettings.sportConfig) ? (currentSettings.sportConfig as Record<string, unknown>) : {}
  const preserved = config.presetKey === 'custom' ? readNflPointRules(currentSettings.nfl_scoring_config) : []
  const enableTEPremium = Number(config.rules.te_premium ?? 0) !== 0
  await prisma.league.update({ where: { id: leagueId }, data: { settings: { ...currentSettings, sportConfig: { ...sportConfig, enableTEPremium }, [`${PREFIX}config`]: { presetKey: config.presetKey, source: config.source ?? (config.presetKey === 'af_default' ? 'AF_DEFAULT' : config.presetKey === 'custom' ? 'CUSTOM' : 'PLATFORM_PRESET'), rules: config.rules, ...(preserved.length ? { pointRules: preserved } : {}), matchesPreset: detectNflPresetMatch(config.rules) === config.presetKey, premiumFeaturesUsed: config.premiumFeaturesUsed ?? false, lastUpdatedAt: new Date().toISOString(), lastUpdatedBy: config.userId ?? null, warningFlags } } } })
}

/**
 * Seed the league's scoring store at create. `presetKey` must follow the preset the manager
 * picked — this store is what the live scorer reads, so seeding `af_default` regardless turned
 * every Full PPR and Standard league into a half-PPR one.
 */
export async function applyDefaultNflScoringOnCreate(
  leagueId: string,
  presetKey: NflScoringPresetKey = 'af_default',
  rules?: Record<string, number>,
): Promise<void> {
  // `rules` carries the wizard's own additions (TE premium) on top of the preset.
  const source: NflScoringSource = presetKey.startsWith('af_') ? 'AF_DEFAULT' : 'PLATFORM_PRESET'
  await saveLeagueNflScoringConfig(leagueId, { presetKey, rules: rules ?? buildFullNflScoringConfig(presetKey), source })
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}
