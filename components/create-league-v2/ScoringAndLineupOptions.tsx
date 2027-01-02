'use client'

import { HelpTip } from '@/components/create-league-v2/WizardControls'
import type { LineupChoice, ScoringKind } from '@/lib/create-league-v2/scoringAndLineups'
import type { LineupMode } from '@/lib/redraft/lineupModeSwitch'

/** One choice of a small group: the whole tile is the tap target and the radio says which one is on. */
function ChoiceTile({
  group,
  value,
  checked,
  title,
  body,
  onSelect,
}: {
  group: string
  value: string
  checked: boolean
  title: string
  body: string
  onSelect: () => void
}) {
  return (
    <label
      className={`flex min-h-12 cursor-pointer touch-manipulation items-start gap-3 rounded-xl border px-4 py-3 text-sm transition ${
        checked ? 'border-violet-500 bg-violet-600/10' : 'border-[color:var(--border-subtle)] bg-[color:var(--surface-card-soft)]'
      }`}
      data-testid={`${group}-${value}`}
    >
      <input
        type="radio"
        name={group}
        value={value}
        checked={checked}
        onChange={onSelect}
        className="mt-0.5 h-4 w-4 shrink-0 accent-violet-600"
      />
      <span className="min-w-0">
        <span className="block font-bold">{title}</span>
        <span className="block text-xs leading-5 text-[color:var(--text-secondary)]">{body}</span>
      </span>
    </label>
  )
}

const GROUP_LABEL = 'text-xs font-black uppercase tracking-wide text-[color:var(--text-tertiary)]'
const TILES = 'grid grid-cols-1 gap-2.5 md:grid-cols-3'

/** Points, categories or roto. Choosing one narrows the scoring list below it to that kind. */
export function ScoringKindPicker({
  kinds,
  value,
  onChange,
  t,
}: {
  kinds: readonly ScoringKind[]
  value: ScoringKind
  onChange: (kind: ScoringKind) => void
  t: (key: string) => string
}) {
  return (
    <div className="space-y-2" role="radiogroup" aria-labelledby="g30-scoring-kind-label" data-testid="g30-scoring-kind">
      <p id="g30-scoring-kind-label" className={GROUP_LABEL}>
        {t('createLeague.g30.scoringKind.label')}
      </p>
      <div className={TILES}>
        {kinds.map((kind) => (
          <ChoiceTile
            key={kind}
            group="g30-scoring-kind"
            value={kind}
            checked={kind === value}
            title={t(`createLeague.g30.scoringKind.${kind}`)}
            body={t(`createLeague.g30.scoringKind.${kind}.body`)}
            onSelect={() => onChange(kind)}
          />
        ))}
      </div>
    </div>
  )
}

const MODE_KEY: Record<LineupMode, string> = { daily: 'daily', weekly: 'weekly', lock_in: 'lockIn' }

export function lineupModeLabel(t: (key: string) => string, mode: LineupMode): string {
  return t(`lineupMode.${MODE_KEY[mode]}`)
}

/** Daily, weekly or Lock-In lineups; the same words the league's settings use (`lineupMode.*`). */
export function LineupModePicker({
  choice,
  onChange,
  t,
}: {
  choice: LineupChoice
  onChange: (mode: LineupMode) => void
  t: (key: string) => string
}) {
  return (
    <div className="space-y-2" role="radiogroup" aria-labelledby="g30-lineup-mode-label" data-testid="g30-lineup-mode">
      <p id="g30-lineup-mode-label" className={GROUP_LABEL}>
        {t('lineupMode.title')}
        <HelpTip label={t('lineupMode.title')} testId="g30-help-lineup-mode">{t('lineupMode.helper')}</HelpTip>
      </p>
      <div className={TILES}>
        {choice.modes.map((mode) => (
          <ChoiceTile
            key={mode}
            group="g30-lineup-mode"
            value={mode}
            checked={mode === choice.mode}
            title={lineupModeLabel(t, mode)}
            body={t(`lineupMode.${MODE_KEY[mode]}Desc`)}
            onSelect={() => onChange(mode)}
          />
        ))}
      </div>
    </div>
  )
}
