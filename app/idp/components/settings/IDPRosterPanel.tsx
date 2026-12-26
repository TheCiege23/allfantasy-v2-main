'use client'

/**
 * IDP defensive roster: position mode and roster preset, saved to the league's IDP config (2026-11-15).
 *
 * 🛑 THIS PANEL WAS A MOCK-UP THAT SAVED NOTHING. It held its own DL / LB / DB counts in local state, took no league,
 * and said "UI preview". Its tab looked like the place to set defensive slots. It now edits the IDP config through
 * `/api/leagues/[leagueId]/idp/config`. The route keeps its own rules: the settings lock, IDP's position lock, preset
 * validation, and the league log.
 *
 * 🛑 AND THE CONFIG WAS NOT THE LINEUP EITHER (2026-12-25). Nothing copied the preset to the roster the league plays, so this
 * page showed defensive starters in leagues that had none. The route now saves the lineup itself and sends back the real one, so
 * a preset is only marked as chosen when the league plays it, and a league with no defensive spots is told so.
 */
import { useCallback, useEffect, useState } from 'react'
import { SettingsSection, SettingsRow } from '@/app/league/[leagueId]/components/settings/ui'
import { useMidSeasonConfirm } from '@/components/league-settings/useMidSeasonConfirm'
import { idpStarterSlotsOf } from '@/lib/idp/idpLineup'

const POSITION_MODES: Array<{ id: string; label: string }> = [
  { id: 'standard', label: 'Standard (DL, LB, DB)' },
  { id: 'advanced', label: 'Advanced (DE, DT, LB, CB, S)' },
  { id: 'hybrid', label: 'Hybrid (grouped + split)' },
]
const ROSTER_PRESETS: Array<{ id: string; label: string }> = [
  { id: 'beginner', label: 'Beginner IDP' },
  { id: 'standard', label: 'Standard IDP' },
  { id: 'advanced', label: 'Advanced IDP' },
]

/** One choice: thumb-sized, and readable when it is not the chosen one. */
const choiceClass = (chosen: boolean) =>
  `min-h-[44px] rounded-lg border px-3.5 text-xs disabled:opacity-60 ${
    chosen ? 'border-cyan-400/60 bg-cyan-950/50 font-semibold text-cyan-100' : 'border-white/25 text-white/80'
  }`

type Loaded = {
  positionMode: string
  rosterPreset: string
  settingsLockedAt: string | null
  starterSlots: Record<string, number> | null
  matchesPreset: boolean
}

export function IDPRosterPanel({ leagueId, canEdit }: { leagueId: string; canEdit: boolean }) {
  const [state, setState] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { confirmFetch, dialog } = useMidSeasonConfirm()

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/idp/config`, { cache: 'no-store' })
      const data = (await res.json().catch(() => ({}))) as {
        config?: { positionMode?: string; rosterPreset?: string; settingsLockedAt?: string | null } | null
        rosterPreview?: { starterSlots?: Record<string, number>; matchesPreset?: boolean } | null
        error?: string
      }
      if (!res.ok || !data.config) {
        setError(data.error ?? 'Could not load the IDP roster.')
        return
      }
      setState({
        positionMode: data.config.positionMode ?? 'standard',
        rosterPreset: data.config.rosterPreset ?? 'standard',
        settingsLockedAt: data.config.settingsLockedAt ?? null,
        starterSlots: data.rosterPreview?.starterSlots ?? null,
        matchesPreset: data.rosterPreview?.matchesPreset !== false,
      })
    } catch {
      setError('Could not load the IDP roster.')
    }
  }, [leagueId])

  useEffect(() => {
    void load()
  }, [load])

  const saveField = async (patch: { positionMode?: string; rosterPreset?: string }) => {
    setSaving(true)
    setError(null)
    try {
      const res = await confirmFetch(`/api/leagues/${encodeURIComponent(leagueId)}/idp/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? 'Could not save the IDP roster.')
        return
      }
      await load()
    } catch {
      setError('Could not save the IDP roster.')
    } finally {
      setSaving(false)
    }
  }

  if (!state) {
    return (
      <div className="space-y-6" data-testid="idp-roster-panel">
        <p className="text-xs text-white/55">{error ?? 'Loading…'}</p>
      </div>
    )
  }

  const locked = Boolean(state.settingsLockedAt)
  const disabled = !canEdit || saving || locked
  const hasDefenders = Object.keys(idpStarterSlotsOf(state.starterSlots)).length > 0
  // The preset the league really plays: none once its spots were changed somewhere else.
  const preset = state.matchesPreset ? state.rosterPreset : null
  const presetIsCustom = hasDefenders && !ROSTER_PRESETS.some((p) => p.id === preset)

  return (
    <div className="space-y-6" data-testid="idp-roster-panel">
      <SettingsSection title="Defensive slots" description="Sets the defensive starters every lineup in this league uses.">
        {locked ? (
          <p className="text-[11px] text-amber-300/80" data-testid="idp-roster-locked">
            IDP positions are locked for the season, so the defensive layout can no longer change.
          </p>
        ) : null}
        {state.starterSlots && !hasDefenders ? (
          <p className="text-xs text-amber-200" data-testid="idp-roster-none">
            This league has no defensive spots yet, so nobody can start a defender. Pick a roster preset to add them.
          </p>
        ) : null}
        <SettingsRow label="Position mode">
          <div className="flex flex-wrap gap-2">
            {POSITION_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={disabled}
                aria-pressed={state.positionMode === m.id}
                onClick={() => state.positionMode !== m.id && void saveField({ positionMode: m.id })}
                className={choiceClass(state.positionMode === m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </SettingsRow>
        <SettingsRow label="Roster preset">
          <div className="flex flex-wrap gap-2">
            {ROSTER_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={disabled}
                aria-pressed={preset === p.id}
                onClick={() => preset !== p.id && void saveField({ rosterPreset: p.id })}
                className={choiceClass(preset === p.id)}
              >
                {p.label}
              </button>
            ))}
            {presetIsCustom ? <span className="self-center text-[11px] text-white/45">Custom layout in use</span> : null}
          </div>
        </SettingsRow>
        {state.starterSlots ? (
          <SettingsRow label="Starters now">
            <p className="text-xs text-white/70" data-testid="idp-roster-preview">
              {Object.entries(state.starterSlots)
                .filter(([, n]) => Number(n) > 0)
                .map(([slot, n]) => `${slot === 'IDP_FLEX' ? 'IDP flex' : slot} ${n}`)
                .join(' · ')}
            </p>
          </SettingsRow>
        ) : null}
        {error ? (
          <p className="text-[11px] text-red-300" role="alert">
            {error}
          </p>
        ) : null}
      </SettingsSection>
      {dialog}
    </div>
  )
}
