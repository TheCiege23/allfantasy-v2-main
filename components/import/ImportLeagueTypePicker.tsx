'use client'

/**
 * "League type" on the import confirm screen. We detect the type from what the platform reports and
 * from the league's name, but some platforms cannot say: Sleeper has no devy or C2C type at all, so a
 * C2C league there only looks like dynasty. The commissioner fixes it here, before anything is built.
 *
 * Leaving it on the detected type sends nothing. Picking one sends it with the import, where it is
 * saved as a confirmed type (lib/career/leagueTypeConfirmation.ts) so a re-sync cannot undo it.
 */

import type { ImportReview } from '@/lib/league-import/review/types'
import { LEAGUE_CONCEPT_OPTIONS } from '@/lib/league/leagueConceptOptions'

/** Pirate needs a second answer (its dynasty or redraft base) that this one picker does not ask. */
export const IMPORT_LEAGUE_TYPE_OPTIONS = LEAGUE_CONCEPT_OPTIONS.filter((o) => o.id !== 'pirate')

export function ImportLeagueTypePicker(props: {
  review?: Pick<ImportReview, 'league' | 'scoring' | 'schedule'>
  detectedId: string
  detectedLabel: string
  value: string | null
  onChange: (next: string | null) => void
}) {
  const detected = IMPORT_LEAGUE_TYPE_OPTIONS.find((o) => o.id === props.detectedId)
  const review = props.review
  const scoring = review?.scoring.find(row => row.label === 'Points per catch')?.value
  const playoffTeams = review?.schedule.find(row => row.label === 'Playoff teams')?.value
  const summary = [
    review && (review.league.declaredTeamCount || review.league.importedTeamCount) + ' teams',
    review?.scoring.some(row => row.label === 'Superflex' && row.value === 'Yes') && 'Superflex',
    scoring?.split(' (')[0],
    IMPORT_LEAGUE_TYPE_OPTIONS.find(o => o.id === props.value)?.label ?? props.detectedLabel,
    playoffTeams && /^\d+$/.test(playoffTeams) && playoffTeams + ' playoff teams',
  ].filter(Boolean).join(' · ')
  return (
    <div className="af-im-league-type" data-testid="import-league-type">
      {review && <p aria-live="polite" className="af-im-field-help" data-testid="import-rule-summary">{summary}</p>}
      <label className="af-label" htmlFor="import-league-type-select">
        League type
      </label>
      <select
        id="import-league-type-select"
        value={props.value ?? ''}
        onChange={(e) => props.onChange(e.target.value || null)}
      >
        <option value="">Detected: {detected?.label ?? props.detectedLabel}</option>
        {IMPORT_LEAGUE_TYPE_OPTIONS.filter((o) => o.id !== props.detectedId).map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <p className="af-im-field-help">
        {props.value
          ? 'We’ll set the league up as this type.'
          : 'Read from the platform and the league’s name. Wrong? Pick the right one — Sleeper can’t mark a league as devy or Campus to Canton.'}
      </p>
    </div>
  )
}
