'use client'

/**
 * "Have you had your 2026 rookie draft?" on the import confirm screen, for a dynasty, C2C or devy league.
 *
 * Only ASKED when the platform cannot say (ESPN, MFL, Yahoo, Fantrax): those report a league as in season
 * all year, so this season's picks would read as already used. Sleeper reports it, so there the screen
 * states what Sleeper said in one line and asks nothing. Unanswered sends nothing — exactly as before.
 * The rule that uses the answer is lib/dynasty-core/rookieDraftDone.ts.
 */

import { useMessages } from '@/components/i18n/useMessages'
import { importReviewStep } from '@/lib/i18n/import-review-step-copy'

export function ImportRookieDraftQuestion(props: {
  season: number | null
  /** What the platform reported, or null when it does not say. */
  fromPlatform: 'done' | 'not_done' | null | undefined
  platformLabel: string
  value: boolean | null
  onChange: (next: boolean | null) => void
}) {
  const m = useMessages(importReviewStep)

  if (props.fromPlatform) {
    return (
      <p className="af-im-field-help af-im-rookie-known" data-testid="import-rookie-draft-known">
        {props.fromPlatform === 'done'
          ? m.rookieDone(props.platformLabel, props.season)
          : m.rookieNotDone(props.platformLabel, props.season)}
      </p>
    )
  }

  const choice = (done: boolean, label: string) => (
    <button
      type="button"
      className="af-im-rookie-choice"
      aria-pressed={props.value === done}
      data-selected={props.value === done ? 'true' : undefined}
      onClick={() => props.onChange(props.value === done ? null : done)}
    >
      {label}
    </button>
  )

  return (
    <div className="af-im-rookie" role="group" aria-labelledby="import-rookie-draft-q" data-testid="import-rookie-draft">
      <p className="af-label" id="import-rookie-draft-q">
        {m.rookieQuestion(props.season)}
      </p>
      <div className="af-im-rookie-choices">
        {choice(true, m.rookieYes)}
        {choice(false, m.rookieNo)}
      </div>
      <p className="af-im-field-help">
        {props.value === true
          ? m.rookieYesHelp
          : props.value === false
            ? m.rookieNoHelp
            : m.rookieAskHelp(props.platformLabel)}
      </p>
    </div>
  )
}
