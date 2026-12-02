'use client'

import { useEffect, useState } from 'react'

/**
 * One scoring stat's points box, shared by every sport's scoring panel.
 *
 * Focusing selects the current number, so typing REPLACES it (owner, 2026-12-01: "it adds the total" —
 * typing after the old value appended to it, 4 then 6 read as 46). The box may be empty while typing;
 * nothing is sent until the text is a number, and leaving it empty puts the saved value back.
 */
export function ScoringValueInput({
  value,
  onCommit,
  className,
  ariaLabel,
}: {
  value: number
  onCommit: (next: number) => void
  className?: string
  ariaLabel?: string
}) {
  const [text, setText] = useState(String(value))
  const [focused, setFocused] = useState(false)
  // Another edit (a preset, a reset) moved the value: show it, unless this box is being typed in.
  useEffect(() => {
    if (!focused) setText(String(value))
  }, [value, focused])

  return (
    <input
      type="number"
      step="any"
      inputMode="decimal"
      value={text}
      aria-label={ariaLabel}
      data-testid="scoring-value-input"
      onFocus={(e) => {
        setFocused(true)
        e.currentTarget.select()
      }}
      onChange={(e) => {
        const next = e.target.value
        setText(next)
        const n = Number(next)
        if (next.trim() !== '' && Number.isFinite(n)) onCommit(n)
      }}
      onBlur={() => {
        setFocused(false)
        const n = Number(text)
        if (text.trim() === '' || !Number.isFinite(n)) setText(String(value))
      }}
      className={className}
    />
  )
}
