'use client'

/**
 * components/league-settings/MlbScoringSettingsPanel.tsx
 * MLB Commissioner Scoring Settings — full tabbed panel matching NFL/NBA style.
 *
 * Tabs: Batting | Power | Discipline | Base Running | Pitching | Results |
 *       Efficiency | Control | Bonuses | Misc | Advanced (premium)
 *
 * Commissioner = editable. Non-commissioner = read-only.
 * Preset selector, scrollable stat rows, helper text, Save/Reset controls.
 * Advanced (sabermetrics) tab gated behind AF Commissioner Subscription.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ScoringValueInput } from '@/components/league-settings/scoring/ScoringValueInput'
import { AlertTriangle, Info, Lock, RotateCcw } from 'lucide-react'
import { SubscriptionGateModal } from '@/components/subscription/SubscriptionGateModal'
import { ScoringPresetSelect, pickInitialPreset } from '@/components/league-settings/scoring/ScoringPresetSelect'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { translateStat } from '@/lib/i18n/scoring-stats'
import { BASEBALL_STATS_ES } from '@/lib/i18n/scoring-stats/baseball'
import {
  MLB_SCORING_CATEGORIES,
  MLB_PREMIUM_SCORING,
  buildMlbScoringDefaults,
  type MlbScoringCategory,
  type MlbScoringRow,
} from '@/lib/mlb-scoring/MlbScoringCategories'
import { getCategoryPresetDefinitions } from '@/lib/category-scoring'
import { ScoringTypeEditor } from '@/components/league-settings/ScoringTypeEditor'
import type { MlbScoringPresetKey } from '@/lib/mlb-scoring/MlbScoringPresets'
import { useMidSeasonConfirm } from '@/components/league-settings/useMidSeasonConfirm'
import { SettingsSaveRow } from '@/components/league-settings/home/SettingsSaveRow'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface MlbScoringPreset {
  key: MlbScoringPresetKey
  label: string
  description: string
  warning?: string
  rules: Record<string, number>
}

interface MlbScoringConfig {
  presetKey: MlbScoringPresetKey
  presetLabel: string
  source: string
  rules: Record<string, number>
  matchesPreset: boolean
  premiumFeaturesUsed: boolean
}

// ---------------------------------------------------------------------------
// Tab colour map — visually separates hitting / pitching / global / premium
// ---------------------------------------------------------------------------

const TAB_COLORS: Record<string, string> = {
  // Hitting (warm/green palette)
  batting:      'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
  power:        'border-amber-500/40 bg-amber-500/15 text-amber-200',
  discipline:   'border-blue-500/40 bg-blue-500/15 text-blue-200',
  base_running: 'border-violet-500/40 bg-violet-500/15 text-violet-200',
  // Pitching (red/orange palette)
  pitching:     'border-red-500/40 bg-red-500/15 text-red-200',
  results:      'border-orange-500/40 bg-orange-500/15 text-orange-200',
  efficiency:   'border-pink-500/40 bg-pink-500/15 text-pink-200',
  control:      'border-rose-500/40 bg-rose-500/15 text-rose-200',
  // Global
  bonuses:      'border-yellow-500/40 bg-yellow-500/15 text-yellow-200',
  misc:         'border-slate-400/40 bg-slate-400/15 text-slate-200',
  // Premium
  advanced:     'border-cyan-500/40 bg-cyan-500/15 text-cyan-200',
}

const GROUP_DIVIDERS: { label: string; labelKey: string; ids: string[] }[] = [
  { label: 'Hitting', labelKey: 'lsScore.group.hitting', ids: ['batting', 'power', 'discipline', 'base_running'] },
  { label: 'Pitching', labelKey: 'lsScore.group.pitching', ids: ['pitching', 'results', 'efficiency', 'control'] },
  { label: 'Global', labelKey: 'lsScore.group.global', ids: ['bonuses', 'misc'] },
  { label: 'Advanced', labelKey: 'lsScore.group.advanced', ids: ['advanced'] },
]

/** Preset chip labels, as dictionary keys resolved at render. */
const PRESET_LABEL_KEYS: Record<string, string> = {
  af_default:         'lsScore.preset.allFantasy',
  sleeper_compatible: 'lsScore.preset.sleeper',
  espn_default:       'lsScore.preset.espn',
  yahoo_default:      'lsScore.preset.yahoo',
  custom:             'lsScore.preset.custom',
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface Props {
  leagueId: string
  /** true = commissioner (can edit), false = read-only viewer */
  isCommissioner?: boolean
}

export function MlbScoringSettingsPanel({ leagueId, isCommissioner = false }: Props) {
  const { t, language } = useOptionalLanguage()
  const { confirmFetch, dialog: midSeasonDialog } = useMidSeasonConfirm()
  const st = (s: string) => translateStat(s, language, BASEBALL_STATS_ES)
  // ----- state -----
  const [presets, setPresets] = useState<MlbScoringPreset[]>([])
  const [config, setConfig] = useState<MlbScoringConfig | null>(null)
  const [isPremium, setIsPremium] = useState(false)
  const [loading, setLoading] = useState(true)
  const [scoringMode,setScoringMode]=useState('points')
  const [categoryPresetId,setCategoryPresetId]=useState<string|null>(null)
  /** The league's own list (it may have been edited); the preset's when the route does not send it. */
  const [categoryLabels,setCategoryLabels]=useState<string[]|null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [gateOpen, setGateOpen] = useState(false)
  /** Sleeper default staged for a league whose scoring was never saved — Save applies it. */
  const [defaultStaged, setDefaultStaged] = useState(false)

  const [selectedPreset, setSelectedPreset] = useState<MlbScoringPresetKey>('af_default')
  const [editedRules, setEditedRules] = useState<Record<string, number>>({})
  const [activeTab, setActiveTab] = useState<string>('batting')
  /** Bumped when the scoring type changes, so this panel reloads (points table vs categories). */
  const [reloadNonce, setReloadNonce] = useState(0)

  // All categories: 10 standard + premium
  const allCategories: MlbScoringCategory[] = useMemo(
    () => [...MLB_SCORING_CATEGORIES, MLB_PREMIUM_SCORING],
    [],
  )

  // ----- load config from API -----
  useEffect(() => {
    let active = true
    fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/mlb-scoring`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (!active) return
        setScoringMode(data.scoringMode ?? 'points')
        setCategoryPresetId(data.categoryPresetId ?? null)
        setCategoryLabels(Array.isArray(data.categoryLabels) ? data.categoryLabels : null)
        setPresets(data.presets ?? [])
        setConfig(data.config ?? null)
        setIsPremium(data.isPremium ?? false)
        const initialPreset = pickInitialPreset<MlbScoringPresetKey>(data.config, data.presets, 'sleeper_compatible' as MlbScoringPresetKey, 'af_default' as MlbScoringPresetKey, isCommissioner)
        setSelectedPreset(initialPreset.key)
        setDefaultStaged(Boolean(initialPreset.stagedRules))
        // Merge UI defaults with loaded rules so every key has a value
        const defaults = buildMlbScoringDefaults()
        setEditedRules({ ...defaults, ...(data.config?.rules ?? {}), ...(initialPreset.stagedRules ?? {}) })
      })
      .catch(() => { if (active) setError(t('lsScore.err.load')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [leagueId, reloadNonce])

  // ----- derived -----
  const currentPreset = useMemo(
    () => presets.find((p) => p.key === selectedPreset),
    [presets, selectedPreset],
  )
  const activeCategory = useMemo(
    () => allCategories.find((c) => c.id === activeTab),
    [allCategories, activeTab],
  )
  const hasChanges = useMemo(() => {
    if (!config) return false
    return JSON.stringify(editedRules) !== JSON.stringify({ ...buildMlbScoringDefaults(), ...config.rules })
  }, [editedRules, config])

  // ----- handlers -----
  const handlePresetChange = useCallback(
    (key: MlbScoringPresetKey) => {
      if (key === 'custom' && !isPremium && isCommissioner) {
        setGateOpen(true)
        return
      }
      setSelectedPreset(key)
      const preset = presets.find((p) => p.key === key)
      if (preset) {
        const defaults = buildMlbScoringDefaults()
        setEditedRules({ ...defaults, ...preset.rules })
      }
    },
    [presets, isPremium, isCommissioner],
  )

  const handleRuleChange = useCallback(
    (statKey: string, rawValue: string) => {
      if (!isCommissioner) return
      const isPremiumRow = MLB_PREMIUM_SCORING.rows.some((r) => r.key === statKey)
      if (isPremiumRow && !isPremium) {
        setGateOpen(true)
        return
      }
      const value = rawValue === '' || rawValue === '-' ? 0 : (parseFloat(rawValue) || 0)
      setEditedRules((prev) => ({ ...prev, [statKey]: value }))
      setSelectedPreset('custom')
    },
    [isPremium, isCommissioner],
  )

  const save = useCallback(async () => {
    if (!leagueId) return
    setSaving(true)
    setError(null)
    setSuccess(false)
    try {
      const res = await confirmFetch(
        `/api/commissioner/leagues/${encodeURIComponent(leagueId)}/mlb-scoring`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          // Rules only for a custom table. The route treats any `rules` in the body as a premium
          // edit, so sending them with a plain preset switch refused every free commissioner.
          body: JSON.stringify(
            selectedPreset === 'custom'
              ? { presetKey: selectedPreset, rules: editedRules }
              : { presetKey: selectedPreset },
          ),
        },
      )
      const data = await res.json()
      if (data.error === 'premiumRequired') { setGateOpen(true); return }
      if (!res.ok) { setError(data.error ?? t('lsScore.err.save')); return }
      setConfig(data.config)
      setDefaultStaged(false)
      setSuccess(true)
      setTimeout(() => setSuccess(false), 3000)
    } catch {
      setError(t('lsScore.err.request'))
    } finally {
      setSaving(false)
    }
  }, [leagueId, selectedPreset, editedRules, confirmFetch])

  const resetToSaved = useCallback(() => {
    if (config) {
      const defaults = buildMlbScoringDefaults()
      setEditedRules({ ...defaults, ...config.rules })
      setSelectedPreset(config.presetKey)
    }
  }, [config])

  // ----- loading state -----
  if (loading) {
    return (
      <div className="py-10 text-center text-sm text-white/50">
        {t('lsScore.loadingEllipsis').replace('{{sport}}', 'MLB')}
      </div>
    )
  }

  // ----- render -----
  if(scoringMode !== 'points') return <section className="rounded-xl border border-white/10 p-5">
    <h3 className="font-semibold">{scoringMode === 'roto' ? t('lsScore.cat.roto') : t('lsScore.cat.h2h')}</h3>
    <p className="mt-2 text-sm text-white/70">{t('lsScore.cat.list').replace('{{list}}', (categoryLabels ?? (getCategoryPresetDefinitions(categoryPresetId) ?? []).map(c=>c.label)).join(', '))}</p>
    <div className="mt-3"><ScoringTypeEditor leagueId={leagueId} isCommissioner={isCommissioner} onChanged={() => setReloadNonce((n) => n + 1)} /></div>
    <p className="mt-2 text-sm text-white/70">{t('lsScore.cat.rateNote')}</p>
  </section>

  return (
    <>
      {midSeasonDialog}
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h3 className="text-base font-semibold text-white">{t('lsScore.title').replace('{{sport}}', 'MLB')}</h3>
        <p className="mt-0.5 text-xs text-white/50">
          {isCommissioner
            ? t('lsScore.subtitle.commish')
            : t('lsScore.subtitle.readOnly')}
        </p>
      </div>

      <ScoringTypeEditor leagueId={leagueId} isCommissioner={isCommissioner} onChanged={() => setReloadNonce((n) => n + 1)} />

      {/* Rule: one config per league */}
      <div className="rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2 text-[11px] text-white/40">
        {t('lsScore.notice.appliesTo')} <span className="text-white/60 font-medium">{t('lsScore.notice.allTeams')}</span> {t('lsScore.notice.and')}{' '}
        <span className="text-white/60 font-medium">{t('lsScore.notice.allLeagueTypes')}</span> {t('lsScore.notice.specialtyFormats')}
      </div>

      {/* Preset selector — one dropdown of THIS sport's presets, Sleeper-style first (default). */}
      <ScoringPresetSelect<MlbScoringPresetKey>
        presetKeys={['af_default', 'sleeper_compatible', 'espn_default', 'yahoo_default', 'custom'] as MlbScoringPresetKey[]}
        value={selectedPreset}
        onChange={handlePresetChange}
        labelFor={(key) => (PRESET_LABEL_KEYS[key] ? t(PRESET_LABEL_KEYS[key]) : key)}
        defaultKey={'sleeper_compatible' as MlbScoringPresetKey}
        isCommissioner={isCommissioner}
        isPremium={isPremium}
        hint={defaultStaged && isCommissioner && selectedPreset === 'sleeper_compatible' ? t('lsScore2.defaultNotSaved') : null}
        id={`scoring-preset-${leagueId}`}
      />

      {/* Warning banner for external presets */}
      {currentPreset?.warning && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-950/15 px-3 py-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div className="text-[11px] text-amber-200/80">
            <p>{st(currentPreset.warning)}</p>
            <p className="mt-1 text-amber-200/60">
              {t('lsScore.specialtyNote')}
            </p>
          </div>
        </div>
      )}

      {/* Non-commissioner read-only banner */}
      {!isCommissioner && (
        <div className="rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-[11px] text-white/40">
          {t('lsScore.commishOnly')}
        </div>
      )}

      {/* ===== Category tab pills with group dividers ===== */}
      <div className="space-y-1.5">
        {GROUP_DIVIDERS.map(({ label: groupLabel, labelKey, ids }) => {
          const cats = allCategories.filter((c) => ids.includes(c.id))
          if (cats.length === 0) return null
          const isPremiumGroup = groupLabel === 'Advanced'
          return (
            <div key={groupLabel}>
              <p className="mb-1 text-[11px] font-bold uppercase tracking-widest text-white/20">
                {t(labelKey)}
              </p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('lsScore2.categoriesAria')}>
                {cats.map((cat) => {
                  const active = activeTab === cat.id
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
                      {isPremiumGroup && !isPremium && (
                        <Lock className="h-3 w-3 opacity-60" />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      {/* ===== Scoring rows for active tab ===== */}
      {activeCategory && (
        <div className="min-w-0 space-y-0.5 rounded-xl border border-white/10 bg-white/[0.02] p-2 sm:max-h-[52vh] sm:overflow-y-auto sm:p-3">
          {/* Premium lock notice */}
          {activeCategory.id === 'advanced' && !isPremium && (
            <div className="mb-3 flex items-start gap-2 rounded-lg border border-cyan-500/20 bg-cyan-950/20 px-3 py-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div className="text-[11px] text-cyan-200/80">
                <p className="font-medium">{t('lsScore.premiumFeature')}</p>
                <p className="mt-0.5 text-cyan-200/60">
                  {t('lsScore.premium.mlbSabermetrics')}
                </p>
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
            {isCommissioner && activeCategory.id !== 'advanced' && (
              <span className="text-[11px] text-white/25">{t('lsScore.clickToEdit')}</span>
            )}
          </div>

          {/* Stat rows */}
          {activeCategory.rows.map((row: MlbScoringRow) => {
            const value = editedRules[row.key] ?? row.defaultValue
            const isEditable =
              isCommissioner && (activeCategory.id !== 'advanced' || isPremium)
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
                      onCommit={(n) => handleRuleChange(row.key, String(n))}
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
              className="flex-1 rounded-lg bg-cyan-600/80 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-cyan-600 disabled:opacity-50"
            >
              {saving ? t('lsScore.savingEllipsis') : t('lsScore.save')}
            </button>
            {hasChanges && (
              <button
                type="button"
                onClick={resetToSaved}
                className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs text-white/60 transition hover:bg-white/10"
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
        featureLabel={t('lsScore.gateLabel').replace('{{sport}}', 'MLB')}
      />
    </div>
    </>
  )
}
