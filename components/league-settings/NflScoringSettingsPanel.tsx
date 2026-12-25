'use client'

/**
 * components/league-settings/NflScoringSettingsPanel.tsx
 * NFL Commissioner Scoring Settings — full tabbed UI.
 * 9 category tabs (Passing, Rushing, Receiving, Kicking, Team Defense, Special Teams, Misc, Bonus, IDP)
 * + premium Air Yards section. Commissioner editable, non-commissioner read-only.
 * Preset selector, scrollable stat rows, helper text, Save/Reset controls.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ScoringValueInput } from '@/components/league-settings/scoring/ScoringValueInput'
import { Lock, AlertTriangle, Info, RotateCcw } from 'lucide-react'
import { SubscriptionGateModal } from '@/components/subscription/SubscriptionGateModal'
import { ScoringPresetSelect, pickInitialPreset } from '@/components/league-settings/scoring/ScoringPresetSelect'
import { ScoringLabel } from '@/components/league-labels/ScoringLabel'
import { scoringLabelIdForNflPreset } from '@/lib/league-labels/liveValues'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { translateStat } from '@/lib/i18n/scoring-stats'
import { FOOTBALL_STATS_ES } from '@/lib/i18n/scoring-stats/football'
import {
  NFL_SCORING_CATEGORIES,
  NFL_PREMIUM_SCORING,
  type ScoringCategory,
  type ScoringRow,
} from '@/lib/nfl-scoring/NflScoringCategories'
import { useMidSeasonConfirm } from '@/components/league-settings/useMidSeasonConfirm'
import { SettingsSaveRow } from '@/components/league-settings/home/SettingsSaveRow'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type PresetKey = 'af_default' | 'af_ppr' | 'af_standard' | 'sleeper_default' | 'espn_standard' | 'espn_ppr' | 'yahoo_default' | 'custom'

interface NflScoringPreset {
  key: PresetKey
  label: string
  description: string
  warning?: string
  rules: Record<string, number>
}

interface NflScoringConfig {
  presetKey: PresetKey
  presetLabel: string
  source: string
  rules: Record<string, number>
  matchesPreset: boolean
  premiumFeaturesUsed: boolean
  importNotScored?: string[]
  importApproximated?: string[]
}

// ---------------------------------------------------------------------------
// Tab pill colour map — visually distinguishes categories
// ---------------------------------------------------------------------------

/** Copy for the imported-scoring note, kept beside it so the shared table is not a merge point. */
const IMPORT_NOTE_COPY = {
  en: {
    intro: 'This scoring was carried over from your imported league as closely as AllFantasy can score it.',
    notScored: 'Not scored yet:',
    approximated: 'Set to one value where your old league used several:',
  },
  es: {
    intro: 'Esta puntuación se trajo de tu liga importada lo más fiel que AllFantasy puede puntuarla.',
    notScored: 'Aún sin puntuar:',
    approximated: 'Con un solo valor donde tu liga anterior usaba varios:',
  },
} as const

const TAB_COLORS: Record<string, string> = {
  passing:       'border-blue-500/40 bg-blue-500/15 text-blue-200',
  rushing:       'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
  receiving:     'border-violet-500/40 bg-violet-500/15 text-violet-200',
  kicking:       'border-amber-500/40 bg-amber-500/15 text-amber-200',
  team_defense:  'border-red-500/40 bg-red-500/15 text-red-200',
  special_teams: 'border-pink-500/40 bg-pink-500/15 text-pink-200',
  misc:          'border-slate-400/40 bg-slate-400/15 text-slate-200',
  bonus:         'border-yellow-500/40 bg-yellow-500/15 text-yellow-200',
  idp:           'border-orange-500/40 bg-orange-500/15 text-orange-200',
  premium:       'border-cyan-500/40 bg-cyan-500/15 text-cyan-200',
}

/** Preset chip labels, as dictionary keys resolved at render. */
const PRESET_LABEL_KEYS: Record<string, string> = {
  af_default: 'lsScore.preset.afHalfPpr',
  af_ppr: 'lsScore.preset.afPpr',
  af_standard: 'lsScore.preset.afStandard',
  sleeper_default: 'lsScore.preset.sleeper',
  espn_standard: 'lsScore.preset.espnStd',
  espn_ppr: 'lsScore.preset.espnPpr',
  yahoo_default: 'lsScore.preset.yahoo',
  custom: 'lsScore.preset.custom',
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface Props {
  leagueId: string
  /** true = commissioner (can edit), false = read-only viewer */
  isCommissioner?: boolean
}

export function NflScoringSettingsPanel({ leagueId, isCommissioner = false }: Props) {
  const { t, language } = useOptionalLanguage()
  const { confirmFetch, dialog: midSeasonDialog } = useMidSeasonConfirm()
  const st = (s: string) => translateStat(s, language, FOOTBALL_STATS_ES)
  // ----- state -----
  const [presets, setPresets] = useState<NflScoringPreset[]>([])
  const [config, setConfig] = useState<NflScoringConfig | null>(null)
  const [isPremium, setIsPremium] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [gateOpen, setGateOpen] = useState(false)
  /** Sleeper default staged for a league whose scoring was never saved — Save applies it. */
  const [defaultStaged, setDefaultStaged] = useState(false)

  const [selectedPreset, setSelectedPreset] = useState<PresetKey>('af_default')
  const [editedRules, setEditedRules] = useState<Record<string, number>>({})
  const [activeTab, setActiveTab] = useState<string>('passing')

  // All categories: 9 standard + premium
  const allCategories: ScoringCategory[] = useMemo(
    () => [...NFL_SCORING_CATEGORIES, NFL_PREMIUM_SCORING],
    [],
  )

  // ----- load config from API -----
  useEffect(() => {
    let active = true
    fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/nfl-scoring`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (!active) return
        setPresets(data.presets ?? [])
        setConfig(data.config ?? null)
        setIsPremium(data.isPremium ?? false)
        const initialPreset = pickInitialPreset<PresetKey>(data.config, data.presets, 'sleeper_default' as PresetKey, 'af_default' as PresetKey, isCommissioner)
        setSelectedPreset(initialPreset.key)
        setDefaultStaged(Boolean(initialPreset.stagedRules))
        // Merge loaded rules with defaults so every key has a value
        const defaults: Record<string, number> = {}
        for (const cat of allCategories) for (const r of cat.rows) defaults[r.key] = r.defaultValue
        setEditedRules({ ...defaults, ...(data.config?.rules ?? {}), ...(initialPreset.stagedRules ?? {}) })
      })
      .catch(() => { if (active) setError(t('lsScore.err.load')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [leagueId, allCategories])

  // ----- derived -----
  const currentPreset = useMemo(() => presets.find((p) => p.key === selectedPreset), [presets, selectedPreset])
  const activeCategory = useMemo(() => allCategories.find((c) => c.id === activeTab), [allCategories, activeTab])

  // The plate for the current choice: an edited table always reads CUSTOM.
  const scoringLabelId = useMemo(() => scoringLabelIdForNflPreset({
    presetKey: selectedPreset,
    rulesMatchPreset: !currentPreset || Object.entries(currentPreset.rules).every(([k, v]) => (editedRules[k] ?? 0) === v),
    tePremiumPoints: editedRules.te_premium ?? null,
  }), [selectedPreset, currentPreset, editedRules])

  const hasChanges = useMemo(() => {
    if (!config) return false
    return JSON.stringify(editedRules) !== JSON.stringify(config.rules)
  }, [editedRules, config])

  // ----- handlers -----
  const handlePresetChange = useCallback((key: PresetKey) => {
    if (key === 'custom' && !isPremium && isCommissioner) {
      setGateOpen(true)
      return
    }
    setSelectedPreset(key)
    const preset = presets.find((p) => p.key === key)
    if (preset) {
      // Merge preset rules with current edited rules (preset overrides known keys)
      setEditedRules((prev) => ({ ...prev, ...preset.rules }))
    }
  }, [presets, isPremium, isCommissioner])

  const handleRuleChange = useCallback((statKey: string, value: number) => {
    if (!isCommissioner) return
    if (!isPremium) {
      // Check if this is a premium row
      const isPremiumRow = NFL_PREMIUM_SCORING.rows.some((r) => r.key === statKey)
      if (isPremiumRow) { setGateOpen(true); return }
    }
    setEditedRules((prev) => {
      const next = { ...prev, [statKey]: value }
      setSelectedPreset('custom')
      return next
    })
  }, [isPremium, isCommissioner])

  const save = useCallback(async () => {
    if (!leagueId) return
    setSaving(true); setError(null); setSuccess(false)
    try {
      const res = await confirmFetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/nfl-scoring`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // Rules only for a custom table. The route treats any `rules` in the body as a premium
        // edit, so sending them with a plain preset switch refused every free commissioner.
        body: JSON.stringify(
          selectedPreset === 'custom'
            ? { presetKey: selectedPreset, rules: editedRules }
            : { presetKey: selectedPreset },
        ),
      })
      const data = await res.json()
      if (data.error === 'premiumRequired') { setGateOpen(true); return }
      if (!res.ok) { setError(data.error ?? t('lsScore.err.save')); return }
      setConfig(data.config)
      window.dispatchEvent(new CustomEvent('af:league-settings-saved', { detail: { leagueId, scoringLabel: data.config?.presetLabel } }))
      setDefaultStaged(false)
      setSuccess(true)
      setTimeout(() => setSuccess(false), 3000)
    } catch { setError(t('lsScore.err.request')) }
    finally { setSaving(false) }
  }, [leagueId, selectedPreset, editedRules, confirmFetch])

  const resetToSaved = useCallback(() => {
    if (config) {
      setEditedRules(config.rules)
      setSelectedPreset(config.presetKey)
    }
  }, [config])

  // ----- loading state -----
  if (loading) {
    return (
      <div className="py-10 text-center text-sm text-white/50">
        {t('lsScore.loading').replace('{{sport}}', 'NFL')}
      </div>
    )
  }

  // ----- render -----
  return (
    <>
      {midSeasonDialog}
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h3 className="text-base font-semibold text-white">{t('lsScore.title').replace('{{sport}}', 'NFL')}</h3>
        <p className="mt-0.5 text-xs text-white/50">
          {isCommissioner
            ? t('lsScore.subtitle.commish')
            : t('lsScore.subtitle.readOnly')}
        </p>
      </div>

      {/* Plate only: the translated preset select below names the option. */}
      <ScoringLabel id={scoringLabelId} size="md" showText={false} />

      {/* Preset selector — one dropdown of THIS sport's presets, Sleeper-style first (default). */}
      <ScoringPresetSelect<PresetKey>
        presetKeys={['af_default', 'af_ppr', 'af_standard', 'sleeper_default', 'espn_standard', 'espn_ppr', 'yahoo_default', 'custom'] as PresetKey[]}
        value={selectedPreset}
        onChange={handlePresetChange}
        labelFor={(key) => (PRESET_LABEL_KEYS[key] ? t(PRESET_LABEL_KEYS[key]) : key)}
        defaultKey={'sleeper_default' as PresetKey}
        isCommissioner={isCommissioner}
        isPremium={isPremium}
        hint={defaultStaged && isCommissioner && selectedPreset === 'sleeper_default' ? t('lsScore2.defaultNotSaved') : null}
        id={`scoring-preset-${leagueId}`}
      />

      {/* Warning banner for external presets */}
      {currentPreset?.warning && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-950/15 px-3 py-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div className="text-[11px] text-amber-200/80">
            <p>{st(currentPreset.warning)}</p>
            <p className="mt-1 text-amber-200/60">{t('lsScore.specialtyNote')}</p>
          </div>
        </div>
      )}

      {/* Imported rules that could not be carried over exactly */}
      {config?.source === 'IMPORTED_MAPPED' && ((config.importNotScored?.length ?? 0) > 0 || (config.importApproximated?.length ?? 0) > 0) && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-950/15 px-3 py-2.5" data-testid="nfl-scoring-import-notes">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div className="space-y-1 text-[11px] text-amber-200/80">
            <p>{IMPORT_NOTE_COPY[language === 'es' ? 'es' : 'en'].intro}</p>
            {(config.importNotScored?.length ?? 0) > 0 && (
              <p>{IMPORT_NOTE_COPY[language === 'es' ? 'es' : 'en'].notScored} {config.importNotScored!.map(st).join(', ')}</p>
            )}
            {(config.importApproximated?.length ?? 0) > 0 && (
              <p>{IMPORT_NOTE_COPY[language === 'es' ? 'es' : 'en'].approximated} {config.importApproximated!.map(st).join(', ')}</p>
            )}
          </div>
        </div>
      )}

      {/* Non-commissioner read-only banner */}
      {!isCommissioner && (
        <div className="rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-[11px] text-white/40">
          {t('lsScore.commishOnly')}
        </div>
      )}

      {/* ===== Category tab pills ===== */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('lsScore2.categoriesAria')}>
        {allCategories.map((cat) => {
          const active = activeTab === cat.id
          const isPremiumTab = cat.id === 'premium'
          const colorClass = active
            ? TAB_COLORS[cat.id] ?? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
            : 'border-transparent bg-white/[0.04] text-white/45 hover:bg-white/[0.07] hover:text-white/60'

          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveTab(cat.id)}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wide transition ${colorClass}`}
            >
              {st(cat.label)}
              {isPremiumTab && !isPremium && <Lock className="h-3 w-3 opacity-60" />}
            </button>
          )
        })}
      </div>

      {/* ===== Scoring rows for active tab ===== */}
      {activeCategory && (
        <div className="min-w-0 space-y-0.5 rounded-xl border border-white/10 bg-white/[0.02] p-2 sm:max-h-[52vh] sm:overflow-y-auto sm:p-3">
          {/* Premium lock overlay */}
          {activeCategory.id === 'premium' && !isPremium && (
            <div className="mb-3 flex items-start gap-2 rounded-lg border border-cyan-500/20 bg-cyan-950/20 px-3 py-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div className="text-[11px] text-cyan-200/80">
                <p className="font-medium">{t('lsScore.premiumFeature')}</p>
                <p className="mt-0.5 text-cyan-200/60">{t('lsScore.premium.nflAirYards')}</p>
                <button
                  type="button"
                  onClick={() => setGateOpen(true)}
                  className="mt-1.5 rounded-md bg-cyan-600/60 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-600/80"
                >
                  {t('lsScore.upgrade')}
                </button>
              </div>
            </div>
          )}

          {/* Category stat count */}
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-white/30">
              {t('lsScore.statCount').replace('{{label}}', st(activeCategory.label)).replace('{{count}}', String(activeCategory.rows.length))}
            </span>
            {isCommissioner && activeCategory.id !== 'premium' && (
              <span className="text-[11px] text-white/25">{t('lsScore.clickToEdit')}</span>
            )}
          </div>

          {/* Stat rows */}
          {activeCategory.rows.map((row: ScoringRow) => {
            const value = editedRules[row.key] ?? row.defaultValue
            const isEditable =
              isCommissioner &&
              (activeCategory.id !== 'premium' || isPremium)
            const isNonZero = value !== 0

            return (
              <div
                key={row.key}
                className="group flex min-w-0 items-center justify-between gap-2 rounded-lg px-2 py-2 hover:bg-white/[0.03]"
              >
                {/* Label + helper */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="break-words text-[12px] text-white/80">{st(row.label)}</span>
                    {row.premium && <Lock className="h-3 w-3 text-cyan-400/60" />}
                  </div>
                  {row.helper && (
                    <p className="mt-0.5 text-[11px] text-white/30">{st(row.helper)}</p>
                  )}
                </div>

                {/* Value input / display */}
                <div className="shrink-0">
                  {isEditable ? (
                    <ScoringValueInput
                      value={Number(value)}
                      ariaLabel={st(row.label)}
                      onCommit={(n) => handleRuleChange(row.key, n)}
                      className={`w-[4.5rem] rounded-md border bg-white/5 px-2 py-1.5 text-right font-mono text-[12px] transition focus:border-cyan-500/50 focus:outline-none focus:ring-1 focus:ring-cyan-500/30 ${
                        isNonZero
                          ? 'border-white/15 text-white'
                          : 'border-white/10 text-white/30'
                      }`}
                    />
                  ) : (
                    <span
                      className={`inline-block w-[4.5rem] rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-right font-mono text-[12px] ${
                        isNonZero ? 'text-white' : 'text-white/30'
                      }`}
                    >
                      {value}
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Preset description */}
      {currentPreset?.description && (
        <div className="flex items-start gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/30" />
          <p className="text-[11px] text-white/40">{st(currentPreset.description)}</p>
        </div>
      )}

      {/* ===== Save controls (commissioner only) ===== */}
      {isCommissioner && (
        <SettingsSaveRow className="space-y-2" active={hasChanges || saving || success || Boolean(error)}>
          {error && (
            <div className="rounded-lg border border-red-500/20 bg-red-950/20 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-950/20 px-3 py-2 text-xs text-emerald-300">
              {t('lsScore.saved')}
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving || !hasChanges}
              onClick={save}
              className="flex-1 rounded-lg bg-cyan-600/80 px-4 py-2.5 text-sm font-medium text-white hover:bg-cyan-600 disabled:opacity-50 transition"
            >
              {saving ? t('lsScore.saving') : t('lsScore.save')}
            </button>
            {hasChanges && (
              <button
                type="button"
                onClick={resetToSaved}
                className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs text-white/60 hover:bg-white/10 transition"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t('lsScore.reset')}
              </button>
            )}
          </div>
        </SettingsSaveRow>
      )}

      <SubscriptionGateModal
        isOpen={gateOpen}
        onClose={() => setGateOpen(false)}
        featureId="advanced_scoring"
        featureLabel={t('lsScore.gateLabel').replace('{{sport}}', 'NFL')}
      />
    </div>
    </>
  )
}
