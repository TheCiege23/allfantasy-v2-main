'use client'

/**
 * One FAAB budget box for the settings screens that save on their own (owner, 2026-12-24: any number up to $1,000,000).
 *
 * 🛑 NOTHING IS COMMITTED WHILE A NUMBER IS HALF TYPED. The old boxes saved on every keystroke, so typing 250000 and
 * pausing at 25 saved $25 and took money off every team, and clearing the box to retype saved $0. `onCommit` fires on
 * Enter or on leaving the box, only for a budget that can be saved, and only when it changed. What cannot be saved
 * says why under the box; leaving the box empty puts the budget back, or clears it where that is allowed (`onClear`).
 *
 * `onType` is for a form with its own Save button, which has to know what the box says right now.
 */
import { useEffect, useRef, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { MAX_FAAB_BUDGET, formatFaab, readFaabBudget, type FaabBudgetReading } from '@/lib/waiver-wire/faabBudgetLimit'

const COPY = {
  en: (min: string, max: string) => `Enter a whole number from ${min} to ${max}.`,
  es: (min: string, max: string) => `Escribe un número entero de ${min} a ${max}.`,
} as const

const grouped = (value: number | null) => (value == null ? '' : formatFaab(value).slice(1))

export function FaabBudgetInput({ value, onCommit, onType, onClear, disabled, className, testId, ariaLabel, ariaDescribedBy, min = 0 }: {
  value: number | null
  onCommit?: (value: number) => void
  onType?: (reading: FaabBudgetReading, text: string) => void
  onClear?: () => void
  disabled?: boolean
  className?: string
  testId?: string
  ariaLabel?: string
  ariaDescribedBy?: string
  min?: number
}) {
  const language = useOptionalLanguage()?.language === 'es' ? 'es' : 'en'
  const errorId = useHydrationSafeId()
  /** What is being typed; null while the box just shows the saved budget. */
  const [draft, setDraft] = useState<string | null>(null)
  const before = useRef<number | null>(value)
  const reading = draft == null ? null : readFaabBudget(draft, min)
  const problem = reading != null && !reading.ok && reading.problem !== 'empty'

  const commit = () => {
    if (draft == null || !reading) return
    if (reading.ok) {
      setDraft(null)
      if (reading.value !== before.current) onCommit?.(reading.value)
      before.current = reading.value
    } else if (reading.problem === 'empty') {
      setDraft(null)
      if (onClear) {
        onClear()
        before.current = null
      } else if (before.current != null) onType?.({ ok: true, value: before.current }, grouped(before.current))
    }
  }

  // Closing the panel on a phone does not blur the box first, so what it says is committed on the way out too.
  const commitRef = useRef(commit)
  commitRef.current = commit
  useEffect(() => () => commitRef.current(), [])

  return (
    <>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={20}
        value={draft ?? grouped(value)}
        disabled={disabled}
        className={className}
        aria-label={ariaLabel}
        aria-invalid={problem || undefined}
        aria-describedby={problem ? errorId : ariaDescribedBy}
        data-testid={testId}
        onFocus={() => { if (draft == null) before.current = value }}
        onChange={(e) => {
          if (draft == null) before.current = value
          setDraft(e.target.value)
          onType?.(readFaabBudget(e.target.value, min), e.target.value)
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          commit()
        }}
      />
      {problem ? (
        <span id={errorId} role="alert" className="mt-1 block text-[11px] leading-snug text-rose-300" data-testid={testId ? `${testId}-error` : undefined}>
          {COPY[language](formatFaab(min), formatFaab(MAX_FAAB_BUDGET))}
        </span>
      ) : null}
    </>
  )
}
