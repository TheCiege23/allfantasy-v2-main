import { sleeperHostScoring } from '@/lib/nfl-scoring/sleeperHost'
/**
 * A league's scoring rules — the categories it scores and the per-category point values — resolved
 * from `League.settings` exactly once, for every scorer that has to agree.
 *
 * Moved out of `buildLeagueStatScorer` (scoringEngine.ts) unchanged, 2026-10-19. The NFL redraft
 * live-scoring runtime (`recalculate_week` / `apply_correction` / stat ingest) used to resolve its own
 * point values from the scoring template + `LeagueScoringOverride` rows + `sportConfig.categoryPoints`,
 * and never read `settings.nfl_scoring_config` — the store the commissioner's NFL scoring panel saves.
 * A recalculation could therefore rescore a week on rules the panel does not show. Both paths now read
 * this one resolution.
 *
 * Kept free of `@/lib/prisma` and `@/lib/scoring-runtime` imports on purpose: the scoring runtime
 * imports it, and `scoringEngine.ts` imports the scoring runtime.
 */
import {
  expandSportConfigToggles,
  getScoringCategories,
  resolveSportConfigKey,
  tryGetSportConfig,
} from '@/lib/sportConfig'
import type { ScoringCategory } from '@/lib/sportConfig/types'
import { commissionerScoringForSeason } from './commissionerScoringHistory'
import { readPositionPremium, type PositionPremium } from '@/lib/scoring/positionPremium'
import { readNflPointRules } from '@/lib/nfl-scoring/nflPointRules'
import { bridgeUiRulesToEngineCategoryPoints } from '@/lib/nfl-scoring/scoringKeyBridge'
import { importedNcaafScoring } from './importedNcaafScoring'
import { hostProScoring, importedProScoring, isHostScoredProLeague } from './importedProScoring'
import { parseFantraxSoccerScoring, type FantraxSoccerScoring } from '@/lib/league-import/fantrax/fantraxScoring'
import { storeSavedByPerson, bridgeSportUiScoringStore } from '@/lib/redraft/uiScoringStoreBridge'
import { leagueStartsDefenders } from '@/lib/idp/defenderScoring'

export function applyScoringPresetToRecPoints(
  categories: ScoringCategory[],
  preset: string,
  overrides: Record<string, number>,
): ScoringCategory[] {
  if (overrides.rec != null) return categories
  if (preset === 'CUSTOM') return categories
  const recPts =
    preset === 'PPR' ? 1 : preset === 'HALF_PPR' ? 0.5 : preset === 'STANDARD' ? 0 : null
  if (recPts === null) return categories
  return categories.map((c) => (c.key === 'rec' ? { ...c, defaultPoints: recPts } : c))
}

type SportConfigBlob = Record<string, unknown>

function readSportConfig(league: { settings: unknown }): SportConfigBlob {
  const s = league.settings as Record<string, unknown> | null | undefined
  const raw = s?.sportConfig
  return raw && typeof raw === 'object' && raw !== null ? (raw as SportConfigBlob) : {}
}

/**
 * Legacy fallback (R1): derive engine overrides from `settings.nfl_scoring_config`
 * (the UI store) when the canonical `sportConfig.categoryPoints` is absent — so
 * leagues last saved before the UI→engine bridge still score their commissioner
 * settings. Only fires when categoryPoints is empty.
 */
function bridgeLegacyNflScoringConfig(league: { settings: unknown }): Record<string, number> {
  const s = league.settings as Record<string, unknown> | null | undefined
  const legacy = s?.nfl_scoring_config as Record<string, unknown> | undefined
  const rules = legacy?.rules as Record<string, number> | undefined
  if (!rules || typeof rules !== 'object') return {}
  return bridgeUiRulesToEngineCategoryPoints(rules)
}

function togglesFromSportConfig(sc: SportConfigBlob, startsDefenders: boolean): string[] {
  const t: string[] = []
  if (sc.enableIDP === true || startsDefenders) t.push('IDP')
  if (sc.enableSuperflex === true) t.push('SUPERFLEX')
  if (sc.enableTEPremium === true) t.push('TE_PREMIUM')
  return t
}

export type LeagueScoringRules = {
  /** Categories scored, with the preset's reception value already folded into `rec`. */
  categories: ScoringCategory[]
  /** Per-category point overrides; a category absent here scores its `defaultPoints`. */
  overrides: Record<string, number>
  fantraxSoccer?: FantraxSoccerScoring
  positionPremium?: PositionPremium
  /**
   * Present when an imported pro league is scored by its host's own rules (`./importedProScoring.ts`): the rules our game
   * data cannot count, in plain words. Empty when every rule is counted.
   */
  rulesLeftOut?: string[]
}

/**
 * The scoring `buildLeagueStatScorer` applies. Null when the sport has no config.
 * `settings: null` resolves the sport's defaults (no league).
 *
 * `platform` is for a reader that shows a member a number: a basketball, baseball or hockey league hosted by Yahoo,
 * ESPN or Fantrax then scores by ITS rules, and is null when they are categories or cannot all be read
 * (./importedProScoring.ts). The native engine passes only the sport and settings.
 */
export function resolveLeagueScoringRules(league: {
  sport: string
  settings: unknown
  /** The league's host. Without it an imported Sleeper league is recognised by the source its import stamped. */
  platform?: string | null
  leagueType?: string | null
  leagueVariant?: string | null
  verifiedSoccerOwnGoals?: boolean
  season?: number
}): LeagueScoringRules | null {
  league = { ...league, settings: commissionerScoringForSeason(league.settings, league.season) }
  const sport = resolveSportConfigKey(String(league.sport))
  const cfg = tryGetSportConfig(sport)
  if (!cfg) return null
  if (isHostScoredProLeague(league)) return hostProScoring(league, cfg.scoringCategories)

  const host = sleeperHostScoring(league)
  if (host?.exact) {
    const settings = league.settings as Record<string, unknown>
    league = { ...league, settings: { ...settings, nfl_scoring_config: { rules: host.rules },
      sportConfig: { ...readSportConfig(league), categoryPoints: {}, enableTEPremium: host.enableTEPremium } } }
  }
  const sc = readSportConfig(league)
  const toggles = togglesFromSportConfig(sc, leagueStartsDefenders(cfg.sport, league.settings))
  const expanded = expandSportConfigToggles(toggles)
  let categories = getScoringCategories(cfg.sport, expanded)
  const preset = String(sc.scoringPreset ?? 'PPR')
  // R1 precedence: the canonical engine store wins. For legacy leagues that only
  // have the UI store (`nfl_scoring_config`, written before the bridge existed),
  // derive engine overrides from it so their commissioner scoring is honored too.
  let overrides =
    typeof sc.categoryPoints === 'object' && sc.categoryPoints !== null
      ? (sc.categoryPoints as Record<string, number>)
      : {}
  let rulesLeftOut: string[] | undefined
  if (Object.keys(overrides).length === 0) {
    const settings = league.settings as Record<string, unknown> | null
    const fantrax = settings?.fantrax_settings as { scoringSystem?: Record<string, unknown> | null } | undefined
    if (cfg.sport === 'SOCCER' && fantrax && !storeSavedByPerson(settings?.soccer_scoring_config)) {
      const scoring = parseFantraxSoccerScoring(fantrax.scoringSystem, league.verifiedSoccerOwnGoals)
      if (scoring) {
        const groups = Object.values(scoring.positionWeights)
        categories = categories.filter(({ key }) => groups.some((weights) => weights[key] !== undefined))
        // Any stat absent from a Fantrax position group scores zero, regardless of native defaults.
        const zeroes = Object.fromEntries(categories.map(({ key }) => [key, 0]))
        return { categories, overrides: zeroes, fantraxSoccer: scoring }
      }
    }
    const savedPanel = storeSavedByPerson(settings?.ncaaf_scoring_config)
    const pro = cfg.sport === 'NBA' && !storeSavedByPerson(settings?.nba_scoring_config)
      ? importedProScoring(cfg.sport, settings, cfg.scoringCategories, league.platform) : null
    rulesLeftOut = pro?.leftOut
    const imported = pro ?? (savedPanel ? null : importedNcaafScoring(cfg.sport, settings, cfg.scoringCategories))
    // Explicit commissioner edits retain precedence. Untouched seeded panel defaults cannot
    // override the actual source weights or reintroduce penalties the source never awards.
    if (imported) {
      categories = imported.categories
      overrides = imported.overrides
    } else {
      overrides = bridgeSportUiScoringStore(cfg.sport, league.settings) ?? bridgeLegacyNflScoringConfig(league)
      if (cfg.sport === 'NFL') {
        const rules = readNflPointRules(settings?.nfl_scoring_config)
        if (rules.length) {
          // A provider rulebook is complete. Never add a preset's awards to its own tiers.
          overrides = { ...Object.fromEntries(categories.map(c => [c.key, 0])), ...overrides }
          categories = [...categories, ...rules.map((rule, index) => ({
            key: 'native_' + index, label: rule.label, defaultPoints: rule.points, isToggleable: false,
            group: 'imported', sport: 'NFL', nflRule: rule,
          }))]
        }
      }
    }
  }
  categories = applyScoringPresetToRecPoints(categories, preset, overrides)

  if (cfg.sport === 'NCAAF' && overrides.te_premium !== undefined && !categories.some(c => c.key === 'te_premium')) {
    categories = [...categories, cfg.scoringCategories.find(c => c.key === 'te_premium')!]
  }
  const positionPremium = readPositionPremium(league.settings)
  return { categories, overrides, ...(positionPremium ? { positionPremium } : {}), ...(rulesLeftOut ? { rulesLeftOut } : {}) }
}
