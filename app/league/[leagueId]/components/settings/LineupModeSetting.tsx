'use client'

import { useEffect, useState } from 'react'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { lineupModesForSport, type LineupMode } from '@/lib/redraft/lineupModeSwitch'
import { SettingsHelper, SettingsRadioGroup, SettingsSectionLabel } from './settings-ui'

/** The words for each mode, the same ones the create screen uses. */
const MODE_KEY: Record<LineupMode, string> = { daily: 'daily', weekly: 'weekly', lock_in: 'lockIn' }

/** Server refusal codes (lib/redraft/lineupModeSwitch.ts) → the reader's language. */
const REFUSAL_KEYS: Record<string, string> = {
  lineup_mode_season_in_progress: 'lineupMode.err.seasonInProgress',
  lineup_mode_unavailable: 'lineupMode.err.unavailable',
  lineup_mode_sport_unsupported: 'lineupMode.err.sport',
  lineup_mode_lock_in_unsupported: 'lineupMode.err.lockInSport',
}

/**
 * "Lineups: Daily / Weekly / Lock-In" for NBA, NHL and MLB leagues (college basketball: daily or weekly). Saves
 * immediately through the settings PATCH (`lineupMode`), which writes every field of the mode together and refuses
 * the switch while a season is under way; the refusal is shown here and the choice reverts. Renders nothing for
 * other sports.
 */
export function LineupModeSetting({
  leagueId,
  sport,
  initialMode,
  canEdit,
}: {
  leagueId: string
  sport: string | null | undefined
  initialMode: LineupMode | null | undefined
  canEdit: boolean
}) {
  const { t } = useLanguage()
  const [mode, setMode] = useState<LineupMode>(initialMode ?? 'weekly')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setMode(initialMode ?? 'weekly')
  }, [initialMode])

  const modes = lineupModesForSport(sport)
  if (!modes.length) return null

  const choose = async (next: LineupMode) => {
    if (next === mode || saving) return
    const previous = mode
    setMode(next)
    setError(null)
    setSaving(true)
    try {
      const res = await fetch('/api/league/settings', {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, lineupMode: next }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { code?: string }
        setMode(previous)
        setError(t(REFUSAL_KEYS[data.code ?? ''] ?? 'lineupMode.err.failed'))
      }
    } catch {
      setMode(previous)
      setError(t('lineupMode.err.failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="px-6 pt-6 text-[13px] text-white/85" data-testid="settings-lineup-mode">
      <SettingsSectionLabel>{t('lineupMode.title')}</SettingsSectionLabel>
      <SettingsRadioGroup<LineupMode>
        name="lineup-mode"
        value={mode}
        disabled={!canEdit || saving}
        onChange={(v) => void choose(v)}
        options={modes.map((id) => ({
          id,
          title: t(`lineupMode.${MODE_KEY[id]}`),
          description: t(`lineupMode.${MODE_KEY[id]}Desc`),
        }))}
      />
      <SettingsHelper>{t('lineupMode.helper')}</SettingsHelper>
      {error ? (
        <p className="mt-2 text-[12px] text-red-400" role="alert" data-testid="settings-lineup-mode-error">
          {error}
        </p>
      ) : null}
    </div>
  )
}
