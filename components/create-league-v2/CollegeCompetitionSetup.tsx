'use client'

import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { getEffectiveLeagueType, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { CAMPUS_PLAYOFF_TEAMS_KEY, CAMPUS_REGULAR_WEEKS_KEY, MAX_BASKETBALL_CAMPUS_WEEKS, MAX_FOOTBALL_CAMPUS_WEEKS, readCampusSeasonShape } from '@/lib/c2c/campusSeason/campusSeasonRules'

function useCompetition(state: CreateLeagueV2State) {
  const { language } = useLanguage()
  const es = language === 'es'
  const format = getEffectiveLeagueType(state)
  if ((format !== 'c2c' && format !== 'devy') || (state.sport !== 'NFL' && state.sport !== 'NBA')) return null
  const football = state.sport === 'NFL'
  const combined = format === 'c2c' && (football ? state.dynasty?.collegeScoring === 'combined' : state.dynasty?.collegeScoring !== 'separate')
  const shape = readCampusSeasonShape({
    [CAMPUS_PLAYOFF_TEAMS_KEY]: state.dynasty?.collegePlayoffTeams,
    [CAMPUS_REGULAR_WEEKS_KEY]: state.dynasty?.collegeRegularSeasonWeeks,
  }, state.teamCount, !football)
  const stash = format === 'devy' && (!football || state.dynasty?.collegeScoring === 'stash')
  return {
    es,
    format,
    football,
    mode: combined ? 'combined' : stash ? 'stash' : 'separate',
    weeks: shape.regularSeasonWeeks,
    playoffTeams: shape.playoffTeams,
    maxWeeks: Math.min(football ? 14 : 23, (football ? MAX_FOOTBALL_CAMPUS_WEEKS : MAX_BASKETBALL_CAMPUS_WEEKS) - shape.playoffRounds),
  } as const
}

function outcome(mode: 'combined' | 'stash' | 'separate', es: boolean): string {
  if (mode === 'combined') return es ? 'Los puntos profesionales y universitarios cuentan para el mismo partido y un solo campeonato.' : 'College and Pro points count toward one weekly matchup and one championship.'
  if (mode === 'stash') return es ? 'Conserva los derechos universitarios mientras tu equipo profesional compite.' : 'Keep college player rights while your Pro lineup competes for the championship.'
  return es ? 'Cada equipo juega su propio calendario, playoffs y campeonato.' : 'College and Pro play their own schedules and crown their own champions.'
}

const card = 'min-w-0 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)] p-4'
const selectClass = 'mt-2 min-h-11 w-full min-w-0 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-card)] px-2 text-sm'

export function CollegeCompetitionOptions({ state, onChange }: { state: CreateLeagueV2State; onChange: (patch: Partial<CreateLeagueV2State>) => void }) {
  const competition = useCompetition(state)
  if (!competition || !state.dynasty) return null
  const { es, format, football, mode, weeks, playoffTeams, maxWeeks } = competition
  const patch = (values: Partial<NonNullable<CreateLeagueV2State['dynasty']>>) => onChange({ dynasty: { ...state.dynasty!, ...values } })
  const maxPlayoffTeams = Math.min(32, state.teamCount)
  return (
    <section className={card} data-testid="college-competition-options">
      <h3 className="text-sm font-bold">{es ? 'Competencia universitaria' : 'College competition'}</h3>
      {football || format === 'c2c' ? (
        <label className="mt-3 block text-sm font-semibold">
          {es ? 'Cómo se cuentan los puntos' : 'How College points count'}
          <select className={selectClass} value={mode} onChange={(e) => patch({ collegeScoring: e.target.value as typeof mode })}>
            <option value="separate">{es ? 'Temporadas separadas' : 'Separate seasons'}</option>
            {format === 'c2c'
              ? <option value="combined">{es ? 'Puntuación combinada' : 'Combined weekly scoring'}</option>
              : <option value="stash">{es ? 'Solo derechos Devy' : 'Devy rights only'}</option>}
          </select>
        </label>
      ) : null}
      <p className="mt-2 text-xs leading-5 text-[color:var(--text-secondary)]">{outcome(mode, es)}</p>
      {mode === 'separate' ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 text-sm font-semibold">
            {es ? 'Semanas de temporada regular' : 'College regular-season weeks'}
            <select className={selectClass} value={weeks} onChange={(e) => patch({ collegeRegularSeasonWeeks: Number(e.target.value) })}>
              {Array.from({ length: maxWeeks }, (_, index) => index + 1).map((week) => <option key={week} value={week}>{week}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-sm font-semibold">
            {es ? 'Equipos en playoffs' : 'College playoff teams'}
            <select className={selectClass} value={playoffTeams} onChange={(e) => patch({ collegePlayoffTeams: Number(e.target.value) })}>
              <option value={0}>{es ? 'Sin playoffs' : 'No playoffs'}</option>
              {Array.from({ length: maxPlayoffTeams - 1 }, (_, index) => index + 2).map((count) => <option key={count} value={count}>{count}</option>)}
            </select>
          </label>
        </div>
      ) : null}
    </section>
  )
}

export function CollegeCompetitionReview({ state, onEdit }: { state: CreateLeagueV2State; onEdit?: () => void }) {
  const competition = useCompetition(state)
  if (!competition) return null
  const { es, mode, weeks, playoffTeams } = competition
  return (
    <section className={card} data-testid="college-competition-review">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h3 className="text-sm font-bold">{es ? 'Universitario y profesional' : 'College and Pro'}</h3>
        {onEdit ? <button type="button" className="min-h-11 px-2 text-sm font-semibold underline" onClick={onEdit}>{es ? 'Editar borradores y competencia' : 'Edit drafts and competition'}</button> : null}
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="font-semibold">{es ? 'Borrador inicial' : 'Startup draft'}</dt><dd className="mt-1 text-[color:var(--text-secondary)]">
          {state.dynasty?.mergedCollegeDraft === true
            ? es ? 'Un borrador para ambos grupos' : 'One draft for both player pools'
            : es ? 'Primero el profesional, luego el universitario' : 'Pro draft first, then College'}
        </dd></div>
        <div><dt className="font-semibold">{es ? 'Temporada' : 'Competition'}</dt><dd className="mt-1 text-[color:var(--text-secondary)]">
          {outcome(mode, es)}
          {mode === 'separate' ? <span className="mt-1 block">{es ? `${weeks} semanas universitarias · ${playoffTeams} equipos en playoffs` : `${weeks} College weeks · ${playoffTeams ? `${playoffTeams} playoff teams` : 'regular-season champion'}`}</span> : null}
        </dd></div>
      </dl>
    </section>
  )
}
