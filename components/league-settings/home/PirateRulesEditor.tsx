'use client'

import { useEffect, useState } from 'react'
import { isPirateNativeBaseFormat, PIRATE_NATIVE_BASE_FORMATS, type PirateNativeBaseFormat } from '@/lib/pirate/creation'
import { isPirateClaimTiming, isPirateProtectionLimit, isPirateTradePolicy, PIRATE_COOLDOWN_CEILING, PIRATE_MAX_STEALS_CEILING, type PirateRules } from '@/lib/pirate/rules'
import { useSaveScopeParticipant } from './SettingsSaveScope'
import '@/components/pirate/pirate-identity.css'

const integerIn = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max

export function PirateRulesEditor({ leagueId, onSaved }: { leagueId: string; onSaved?: (rules: PirateRules) => void }) {
  const [base, setBase] = useState<PirateNativeBaseFormat>('redraft')
  const [savedBase, setSavedBase] = useState<PirateNativeBaseFormat>('redraft')
  const [canChangeBase, setCanChangeBase] = useState(false)
  const [rules, setRules] = useState<PirateRules | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [baseline, setBaseline] = useState('')
  const [playoffNote, setPlayoffNote] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setRules(null)
    setBaseline('')
    setError('')
    setSaved(false)
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/pirate?view=rules`, {
      credentials: 'include', cache: 'no-store', signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || 'Could not load Pirate rules')
        if (!body.rules) throw new Error('Pirate rules are unavailable')
        setRules(body.rules as PirateRules)
        if (isPirateNativeBaseFormat(body.baseFormat)) { setBase(body.baseFormat); setSavedBase(body.baseFormat) }
        setCanChangeBase(body.canChangeBase === true)
        setBaseline(JSON.stringify(body.rules))
        setPlayoffNote(typeof body.playoffStealsNote === 'string' ? body.playoffStealsNote : null)
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load Pirate rules')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [leagueId])

  const valid = Boolean(rules &&
    isPirateProtectionLimit(rules.protectionLimit, baseline ? (JSON.parse(baseline) as PirateRules).protectionLimit : undefined) &&
    integerIn(rules.selectionHours, 1, 72) &&
    integerIn(rules.claimHours, 1, 72) &&
    integerIn(rules.overflowGraceHours, 0, 72) &&
    integerIn(rules.maxStealsPerSeason ?? 0, 0, PIRATE_MAX_STEALS_CEILING) &&
    integerIn(rules.stealCooldownWeeks ?? 0, 0, PIRATE_COOLDOWN_CEILING))

  async function save(): Promise<boolean> {
    if (!rules || !valid || saving) return false
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const response = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/pirate`, {
        method: 'PATCH', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(base !== savedBase ? { ...rules, baseFormat: base } : rules),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Could not save Pirate rules')
      if (!body.rules) throw new Error('The server did not confirm your Pirate rules. Try saving again.')
      setRules(body.rules as PirateRules)
      setBaseline(JSON.stringify(body.rules))
      setPlayoffNote(typeof body.playoffStealsNote === 'string' ? body.playoffStealsNote : null)
      if (isPirateNativeBaseFormat(body.baseFormat)) { setBase(body.baseFormat); setSavedBase(body.baseFormat) }
      onSaved?.(body.rules as PirateRules)
      setSaved(true)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save Pirate rules')
      return false
    } finally {
      setSaving(false)
    }
  }

  const turningOnPlayoffs = Boolean(rules?.playoffClaims && baseline && !(JSON.parse(baseline) as PirateRules).playoffClaims)
  const playoffHelp = turningOnPlayoffs
    ? 'If the playoffs have started, steals begin with the next round, so every team can set locks first.'
    : rules?.playoffClaims ? playoffNote : null

  const inSaveScope = useSaveScopeParticipant(Boolean(rules && baseline && (JSON.stringify(rules) !== baseline || base !== savedBase)), save)

  return (
    <section className="pr pr-card mx-auto max-w-2xl space-y-5 rounded-2xl p-4 sm:p-6" data-testid="pirate-rules-editor">
      <div>
        <p className="pr-gold text-xs font-bold">Pirate League</p>
        {!inSaveScope ? <h2 className="pr-text mt-1 text-2xl font-black">Pirate rules</h2> : null}
        <p className="pr-muted mt-2 text-sm leading-6">Choose how many players each manager can lock and how long each claim stays open.</p>
      </div>
      {loading ? <p role="status" className="pr-muted text-sm">Loading Pirate rules…</p> : null}
      {error ? <p role="alert" className="pr-alert rounded-lg p-3 text-sm">{error}</p> : null}
      {rules ? (
        <>
          {canChangeBase && <label className="pr-text grid gap-2 text-sm font-semibold">
            Pirate format
            <select className="pr-field min-h-[44px] min-w-0 rounded-lg px-3" value={base}
              onChange={(event) => {
                const choice = event.target.value
                if (isPirateNativeBaseFormat(choice)) { setBase(choice); setSaved(false) }
              }}>
              {PIRATE_NATIVE_BASE_FORMATS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>}
          <div className="grid gap-4 sm:grid-cols-2">
            <RuleNumber label="Locks per team" unit="players" description="How many players each manager can lock so they can’t be taken." value={rules.protectionLimit} min={2} max={5} onChange={(protectionLimit) => { setRules({ ...rules, protectionLimit }); setSaved(false) }} />
            <RuleNumber label="Time to pick a player" unit="hours" description="How long the winner has to choose an unlocked player." value={rules.selectionHours} min={1} max={72} onChange={(selectionHours) => { setRules({ ...rules, selectionHours }); setSaved(false) }} />
            <RuleNumber label="Time to answer a claim" unit="hours" description="How long the team that lost has to accept or ask for a player back, before the player moves." value={rules.claimHours} min={1} max={72} onChange={(claimHours) => { setRules({ ...rules, claimHours }); setSaved(false) }} />
            <RuleNumber label="Time to free a roster spot" unit="hours" description="How long a team over its roster limit after a steal has to drop someone. 0 means before its next move." value={rules.overflowGraceHours} min={0} max={72} onChange={(overflowGraceHours) => { setRules({ ...rules, overflowGraceHours }); setSaved(false) }} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="pr-text grid gap-2 text-sm font-semibold">
              When winners pick
              <select className="pr-field min-h-[44px] min-w-0 rounded-lg px-3" value={rules.claimTiming ?? 'after_matchup'}
                onChange={(event) => {
                  const claimTiming = event.target.value
                  if (isPirateClaimTiming(claimTiming)) { setRules({ ...rules, claimTiming }); setSaved(false) }
                }}>
                <option value="after_matchup">After the matchup</option>
                <option value="before_matchup">Rank players before the matchup</option>
              </select>
            </label>
            <label className="pr-text grid gap-2 text-sm font-semibold">
              Voluntary trading
              <select className="pr-field min-h-[44px] min-w-0 rounded-lg px-3" value={rules.tradePolicy ?? 'protected_only'}
                onChange={(event) => {
                  const tradePolicy = event.target.value
                  if (isPirateTradePolicy(tradePolicy)) { setRules({ ...rules, tradePolicy }); setSaved(false) }
                }}>
                <option value="protected_only">Locked players only during games</option>
                <option value="open">Allow normal trading</option>
                <option value="disabled">Disable trading</option>
              </select>
            </label>
          </div>
          {([
            ['keepLastWeekLocks', 'Keep last week’s locks for a manager who doesn’t choose'],
            ['autoReverseCorrections', 'Undo a steal when a scoring correction changes who won'],
            ['recoveryProtection', 'One extra lock in the next open period after a steal, up to five'],
            ['exchangeRequiresConsent', 'Require acceptance before the offered player moves in return'],
            ['forfeitIllegalLineup', 'Forfeit locks when evidence proves a legal lineup was available'],
            ['stolenPlayersCanBeKept', 'Allow stolen players to be kept in Pirate Keeper'],
            ['weeklyCommissionerSummary', 'Weekly claim summary (AF Commissioner)'],
          ] as const).map(([key, label]) => (
            <label key={key} className="pr-well pr-text flex min-h-[52px] items-center gap-3 rounded-xl px-4 text-sm font-semibold">
              <input type="checkbox" className="size-5 shrink-0" style={{ accentColor: 'var(--pr-gold)' }} checked={rules[key] ?? (key === 'forfeitIllegalLineup' || key === 'stolenPlayersCanBeKept')}
                onChange={(event) => { setRules({ ...rules, [key]: event.target.checked }); setSaved(false) }} />
              {label}
            </label>
          ))}
          <label className="pr-well pr-text flex min-h-[52px] items-center gap-3 rounded-xl px-4 text-sm font-semibold">
            <input type="checkbox" aria-describedby="pirate-playoff-help" checked={rules.playoffClaims} onChange={(event) => { setRules({ ...rules, playoffClaims: event.target.checked }); setSaved(false) }} className="size-5 shrink-0" style={{ accentColor: 'var(--pr-gold)' }} />
            Allow steals in playoffs
          </label>
          <div id="pirate-playoff-help" className="space-y-1" aria-live="polite">
            {playoffHelp ? <p className="pr-text text-sm leading-6" data-testid="pirate-playoff-start">{playoffHelp}</p> : null}
            <p className="pr-muted text-xs leading-5">Set the playoff start week in Playoff settings.</p>
          </div>
          <details className="pr-well rounded-xl p-4" data-testid="pirate-balance-rules">
            <summary className="pr-text min-h-[44px] cursor-pointer py-2.5 font-semibold">Keep teams even (AF Commissioner)</summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <RuleNumber label="Most steals per team" unit="steals" description="In one season. 0 means no limit." value={rules.maxStealsPerSeason ?? 0} min={0} max={PIRATE_MAX_STEALS_CEILING} onChange={(maxStealsPerSeason) => { setRules({ ...rules, maxStealsPerSeason }); setSaved(false) }} />
              <RuleNumber label="Wait before robbing the same team" unit="weeks" description="0 means no wait." value={rules.stealCooldownWeeks ?? 0} min={0} max={PIRATE_COOLDOWN_CEILING} onChange={(stealCooldownWeeks) => { setRules({ ...rules, stealCooldownWeeks }); setSaved(false) }} />
            </div>
            <label className="pr-text mt-4 flex min-h-[52px] items-center gap-3 text-sm font-semibold">
              <input type="checkbox" checked={rules.standingsLocks ?? false} className="size-5 shrink-0" style={{ accentColor: 'var(--pr-gold)' }}
                onChange={(event) => { setRules({ ...rules, standingsLocks: event.target.checked }); setSaved(false) }} />
              From week 4, one more lock for the bottom third and one fewer for the top third
            </label>
          </details>
          {!valid ? <p role="alert" className="pr-warn text-sm">Use whole numbers in the ranges under each box.</p> : null}
          {!inSaveScope ? <button type="button" onClick={() => void save()} disabled={!valid || saving} className="pr-btn-gold min-h-[48px] w-full rounded-xl px-4 py-3 text-sm font-black disabled:opacity-45" data-testid="pirate-rules-save">
            {saving ? 'Saving…' : 'Save Pirate rules'}
          </button> : null}
          {saved ? <p role="status" className="pr-good text-sm font-semibold">Pirate rules saved.</p> : null}
          <PirateCommissionerReport leagueId={leagueId} />
        </>
      ) : null}
    </section>
  )
}

function PirateCommissionerReport({ leagueId }: { leagueId: string }) {
  const [count, setCount] = useState(3)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState<{
    protectionLimit: number; completed: number; passed: number
    teams: { id: string; name: string; gained: number; lost: number; eligibleAtFullProtection: number }[]
  } | null>(null)

  async function loadReport() {
    setLoading(true)
    setError('')
    try {
      const result = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/pirate?view=commissioner_report&protections=${count}`)
      const body = await result.json()
      if (!result.ok) throw new Error(body.error || 'The report is unavailable.')
      setReport(body)
    } catch (cause) {
      setReport(null)
      setError(cause instanceof Error ? cause.message : 'The report is unavailable.')
    } finally {
      setLoading(false)
    }
  }

  return <details className="pr-well rounded-xl p-4">
    <summary className="pr-text min-h-[44px] cursor-pointer py-2.5 font-semibold">Parity report and rules preview</summary>
    <label className="pr-text mt-3 grid gap-2 text-sm">
      Locks to preview
      <select className="pr-field min-h-[44px] max-w-36 rounded-lg px-3" value={count}
        onChange={(event) => setCount(Number(event.target.value))}>
        {[2, 3, 4, 5].map((value) => <option key={value}>{value}</option>)}
      </select>
    </label>
    <button type="button" className="pr-btn mt-3 min-h-[44px] rounded-lg px-3" onClick={() => void loadReport()} disabled={loading}>
      {loading ? 'Loading…' : 'Preview with AF Commissioner'}
    </button>
    {error && <p className="pr-alert mt-3 rounded-lg p-2 text-sm" role="alert">{error}</p>}
    {report && <div className="pr-text mt-3 space-y-2 text-sm" aria-live="polite">
      <p>{report.completed} resolved steals · {report.passed} passes</p>
      <p>Potential claim targets if each team uses all {report.protectionLimit} locks.</p>
      <ul className="space-y-2">
        {report.teams.map((team) => <li key={team.id} className="break-words">
          <strong>{team.name}</strong> · {team.gained} gained · {team.lost} lost · {team.eligibleAtFullProtection} exposed
        </li>)}
      </ul>
    </div>}
  </details>
}

function RuleNumber({ label, unit, description, value, min, max, onChange }: { label: string; unit: string; description: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <label className="pr-text text-sm font-semibold">
      {label}
      <span className="mt-2 flex items-center gap-2">
        <input aria-label={label} type="number" inputMode="numeric" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} className="pr-field min-h-[48px] w-24 rounded-xl px-3 text-base" />
        <span className="pr-muted text-sm font-normal">{unit}</span>
      </span>
      <span className="pr-muted mt-1 block text-xs font-normal leading-5">{description} {min} to {max} {unit}.</span>
    </label>
  )
}
