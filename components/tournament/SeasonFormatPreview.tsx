'use client'

import { useState } from 'react'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { useRouter } from 'next/navigation'
import type { PlayableSeasonSelection } from '@/lib/tournament/seasonBlueprint'
import {
  buildSeasonFormatPreview,
  MLB_2027_PLANNED_DATES,
  mlbTournamentPlanningWeeks,
  SFB16_PREVIEW_RULES,
  TOURNAMENT_DRAFT_PREVIEWS,
  TOURNAMENT_LEAGUE_SIZE,
  TOURNAMENT_SPORT_FORMATS,
  type TournamentPreviewSport,
  type SeasonFormatPlan,
} from '@/lib/tournament/seasonFormatPreview'

const field = 'min-h-11 w-full rounded-xl border border-white/20 bg-slate-900 px-3 py-2 text-white'

export function SeasonFormatPreview({ initialSport, allowSave, saved, onContinue }: {
  initialSport: TournamentPreviewSport
  allowSave?: boolean
  onContinue?: (selection: PlayableSeasonSelection) => void
  saved?: { tournamentId: string; revision: string; config: SeasonFormatPlan }
}) {
  const router = useRouter()
  const id = useHydrationSafeId()
  const [sport, setSport] = useState(saved?.config.sport ?? initialSport)
  const [openingLeagues, setOpeningLeagues] = useState(saved?.config.openingLeagues ?? 3)
  const [draftType, setDraftType] = useState<keyof typeof TOURNAMENT_DRAFT_PREVIEWS>(saved?.config.draftType ?? 'snake')
  const [name, setName] = useState(saved?.config.name ?? '')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [fishBowl, setFishBowl] = useState(false)
  const format = TOURNAMENT_SPORT_FORMATS[sport]
  const [mlbDates, setMlbDates] = useState(saved?.config.mlbDates ?? MLB_2027_PLANNED_DATES)
  const validMlbDates = sport !== 'MLB' || mlbTournamentPlanningWeeks(mlbDates) >= 5
  const phases = buildSeasonFormatPreview(sport, openingLeagues, sport === 'MLB' ? mlbDates : undefined)
  const usesFishBowl = sport === 'NFL' && fishBowl

  const canSave = (allowSave || saved) && sport !== 'NFL'

  async function save(activate = false) {
    if (sport === 'NFL' || saving || name.trim().length < 3 || !validMlbDates) return
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/tournament/format-plan', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: { name, sport, openingLeagues, draftType, ...(sport === 'MLB' ? { mlbDates } : {}) },
          ...(saved ? { saved: { tournamentId: saved.tournamentId, revision: saved.revision } } : {}), ...(activate ? { activate: true } : {}) }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Could not save the tournament plan.')
      if (saved) { setNotice(activate ? 'Tournament setup opened.' : 'Tournament plan saved.'); router.refresh() }
      else router.push('/tournament-hub/' + result.tournamentId)
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not save the tournament plan.') }
    finally { setSaving(false) }
  }

  return (
    <details open={allowSave || !!saved || !!onContinue} className={onContinue ? 'af-tournament-panel af-tournament-disclosure p-4 sm:p-6' : 'rounded-2xl border border-white/15 bg-slate-900/70 p-4 sm:p-6'}>
      <summary className="cursor-pointer text-lg font-semibold">{allowSave || saved || onContinue ? 'Plan a tournament with 12 managers per league' : 'Preview the 12-manager Tournament format'}</summary>
      {!allowSave && !saved && !onContinue && <p className="mt-2 text-sm text-slate-300">Explore field sizes and scoring weeks before configuring your saved rules.</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <label>
          Sport
          <select className={onContinue ? 'af-tournament-field' : field} value={sport} onChange={event => {
            const nextSport = event.target.value as TournamentPreviewSport
            setSport(nextSport)
            setOpeningLeagues(current => Math.min(TOURNAMENT_SPORT_FORMATS[nextSport].maxOpeningLeagues, current))
          }}>
            {Object.entries(TOURNAMENT_SPORT_FORMATS).filter(([key]) => !saved || key !== 'NFL').map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>
          Opening field
          <select className={onContinue ? 'af-tournament-field' : field} value={openingLeagues} onChange={event => setOpeningLeagues(Number(event.target.value))}>
            {Array.from({ length: format.maxOpeningLeagues }, (_, index) => {
              const leagues = index + 1
              return <option key={leagues} value={leagues}>{leagues * TOURNAMENT_LEAGUE_SIZE} managers · {leagues} {leagues === 1 ? 'league' : 'leagues'}</option>
            })}
          </select>
        </label>
        <label>
          Draft type
          <select className={onContinue ? 'af-tournament-field' : field} value={draftType} onChange={event => setDraftType(event.target.value as typeof draftType)}>
            {Object.entries(TOURNAMENT_DRAFT_PREVIEWS).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
      {sport === 'NFL' && (
        <div className="mt-4">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={fishBowl} aria-controls={id} onChange={event => setFishBowl(event.target.checked)} />
            {onContinue ? 'Use Scott Fish Bowl–inspired rules' : 'Preview Scott Fish Bowl–inspired rules'}
          </label>
          <p id={id} hidden={!usesFishBowl} className="text-sm text-slate-300">{SFB16_PREVIEW_RULES.starters} starters, {SFB16_PREVIEW_RULES.bench} bench spots, a ${SFB16_PREVIEW_RULES.faab} waiver budget and a second matchup against the league median each scoring week.</p>
        </div>
      )}
      {sport === 'MLB' && <fieldset className="mt-4 space-y-2">
        <legend className="text-sm font-semibold">Tentative MLB calendar</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <label>First scoring day<input className={onContinue ? 'af-tournament-field' : field} type="date" value={mlbDates.opensOn}
            onChange={event => setMlbDates(dates => ({ ...dates, opensOn: event.target.value }))} /></label>
          <label>Last available scoring day<input className={onContinue ? 'af-tournament-field' : field} type="date" value={mlbDates.endsOn}
            onChange={event => setMlbDates(dates => ({ ...dates, endsOn: event.target.value }))} /></label>
        </div>
        {validMlbDates ? <p className="text-sm text-slate-300">Changing the dates adjusts scoring weeks and keeps both redraft weeks.</p>
          : <p role="alert" className="text-sm text-red-300">Choose a span of at least five full weeks.</p>}
      </fieldset>}
      {onContinue && <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-[var(--muted)]">{phases.map(phase => phase.managers).join(' → ')} managers</p>
        <button type="button" className="af-tournament-action af-tournament-action--primary" disabled={!validMlbDates}
          onClick={() => onContinue({ sport, openingLeagues, draftType, fishBowl: usesFishBowl, ...(sport === 'MLB' ? { mlbDates } : {}) })}>Continue to tournament settings</button>
      </div>}
      <details open={!onContinue} className="af-tournament-disclosure mt-3">
        <summary>Scoring weeks and advancement</summary>
        <ol className="mt-4 grid gap-3 sm:grid-cols-3">
          {phases.map(phase => (
            <li key={phase.draft} className="rounded-xl border border-white/15 p-3">
              <h3 className="font-semibold">{phase.name}</h3>
              <p className="mt-1 text-sm text-slate-300">
                {phase.managers} managers · {phase.leagues} {phase.leagues === 1 ? 'league' : 'leagues'}
              </p>
              <p className="mt-1 text-sm text-slate-300">Scoring weeks {phase.startWeek}–{phase.endWeek}{phase.dates && ' · ' + phase.dates.startsOn + ' to ' + phase.dates.endsOn}</p>
              {phase.dates?.redraftStartsOn && <p className="text-sm text-slate-300">Redraft week starts {phase.dates.redraftStartsOn}</p>}
              <p className="mt-1 text-sm text-slate-300">{phase.redraftWeek === null ? 'Draft 1 before scoring begins' : 'Draft ' + phase.draft + ' · week ' + phase.redraftWeek + ' bye'}</p>
              {phase.redraftWeek !== null && <p className="mt-1 text-sm text-slate-300">{phase.eliminated ? phase.eliminated + ' managers cut at the prior stage' : 'All managers advance from the prior stage'}</p>}
            </li>
          ))}
        </ol>
        <p className="mt-4 text-sm text-slate-300">Trading is off. The commissioner sets the opening order preference. {TOURNAMENT_DRAFT_PREVIEWS[draftType].order} The final ranks teams by points scored in the final stage.</p>
        <p className="mt-2 text-sm text-slate-300">For redrafts, rank teams by their prior league finish, then win rate, points for and points against. Spread seeds across rooms in alternating rows. With {phases[1]!.leagues} qualifier {phases[1]!.leagues === 1 ? 'room' : 'rooms'}, the first {phases[1]!.leagues} seeds get the first {draftType === 'auction' ? 'nomination' : 'pick'} in their room.</p>
        {sport === 'NFL' && openingLeagues === TOURNAMENT_SPORT_FORMATS.NFL.maxOpeningLeagues && (
          <p className="mt-2 text-sm text-slate-300">
            Suggested Black and Gold setup for 240 managers. Start with 10 leagues per division and advance 60 managers from each division.
            Spots 55–60 go into a points bubble with the six highest scorers below the cut. Six managers from that bubble advance.
            The final has six managers from each division.
          </p>
        )}
        {sport === 'SOCCER' && <p className="mt-2 text-sm text-slate-300">Use playable matchweeks for your chosen competition and account for fixture breaks.</p>}
      </details>
      {canSave && <div className="mt-4 space-y-2">
        <p className="text-sm text-slate-300">This saves a private setup. Registration and competitive play require a verified calendar and scoring feed.</p>
        <label className="block">Tournament name<input className={onContinue ? 'af-tournament-field' : field} value={name} maxLength={120}
          onChange={event => { setName(event.target.value); setNotice('') }} /></label>
        <button type="button" className="min-h-11 rounded-xl bg-amber-400 px-4 font-semibold text-slate-950 disabled:opacity-50"
          disabled={saving || name.trim().length < 3 || !validMlbDates} onClick={() => void save()}>{saving ? 'Saving…' : 'Save tournament plan'}</button>
        {saved && <button type="button" className="ml-2 min-h-11 rounded-xl border border-cyan-300/50 px-4 font-semibold text-cyan-200 disabled:opacity-40"
          disabled={saving || name.trim().length < 3 || !validMlbDates} onClick={() => void save(true)}>Open playable tournament setup</button>}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert" className="text-red-300">{error}</p>}
      </div>}
    </details>
  )
}
