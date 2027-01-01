'use client'

/**
 * "League type" on the import confirm screen. We detect the type from what the platform reports and
 * from the league's name, but some platforms cannot say: Sleeper has no devy or C2C type at all, so a
 * C2C league there only looks like dynasty. The commissioner fixes it here, before anything is built.
 *
 * Leaving it on the detected type sends nothing. Picking one sends it with the import, where it is
 * saved as a confirmed type (lib/career/leagueTypeConfirmation.ts) so a re-sync cannot undo it.
 */

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { importReviewTerm, reviewText } from '@/lib/i18n/import-review-copy'
import { importReviewStep } from '@/lib/i18n/import-review-step-copy'
import { messagesFor } from '@/lib/i18n/messages'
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
  const { language } = useOptionalLanguage()
  const m = messagesFor(importReviewStep, language)
  const name = (label: string) => importReviewTerm(label, language)
  const detected = IMPORT_LEAGUE_TYPE_OPTIONS.find((o) => o.id === props.detectedId)
  const review = props.review
  // Rows are found by their English label, which the server always sends, and shown in the reader's language.
  const catches = review?.scoring.find(row => row.label === 'Points per catch')
  const scoring = catches && reviewText(catches, language).value
  const playoffTeams = review?.schedule.find(row => row.label === 'Playoff teams')?.value
  const summary = [
    review && m.teamCount(review.league.declaredTeamCount || review.league.importedTeamCount),
    review?.scoring.some(row => row.label === 'Superflex' && row.value === 'Yes') && 'Superflex',
    scoring?.split(' (')[0],
    name(IMPORT_LEAGUE_TYPE_OPTIONS.find(o => o.id === props.value)?.label ?? props.detectedLabel),
    playoffTeams && /^\d+$/.test(playoffTeams) && m.playoffTeamCount(playoffTeams),
  ].filter(Boolean).join(' · ')
  return (
    <div className="af-im-league-type" data-testid="import-league-type">
      {review && <p aria-live="polite" className="af-im-field-help" data-testid="import-rule-summary">{summary}</p>}
      <label className="af-label" htmlFor="import-league-type-select">
        {m.leagueType}
      </label>
      <select
        id="import-league-type-select"
        value={props.value ?? ''}
        onChange={(e) => props.onChange(e.target.value || null)}
      >
        <option value="">{m.detected(name(detected?.label ?? props.detectedLabel))}</option>
        {IMPORT_LEAGUE_TYPE_OPTIONS.filter((o) => o.id !== props.detectedId).map((o) => (
          <option key={o.id} value={o.id}>
            {name(o.label)}
          </option>
        ))}
      </select>
      <p className="af-im-field-help">
        {props.value ? m.typeChosen : m.typeHelp}
      </p>
    </div>
  )
}
