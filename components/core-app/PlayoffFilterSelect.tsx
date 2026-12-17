'use client'

import { useMessages } from '@/components/i18n/useMessages'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import type { PlayoffFilter } from '@/lib/core-app/playoffFilter'

export function PlayoffFilterSelect({ value, counts, onChange }: {
  value: PlayoffFilter
  counts: { inside: number; outside: number }
  onChange: (filter: PlayoffFilter) => void
}) {
  const msg = useMessages(railRowMessages)
  if (value === 'all' && !counts.inside && !counts.outside) return null
  return (
    <label className="af-playoff-filter" data-active={value !== 'all'}>
      <span aria-hidden="true">
        {value === 'all' ? msg.playoffs : (value === 'inside' ? msg.playoffIn : msg.playoffOut) + ' · ' + counts[value]}
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </span>
      <select aria-label={msg.playoffFilter} value={value}
        onChange={e => onChange(e.target.value as PlayoffFilter)}>
        <option value="all">{msg.playoffAll}</option>
        <option value="inside" disabled={!counts.inside}>{msg.playoffInside} ({counts.inside})</option>
        <option value="outside" disabled={!counts.outside}>{msg.playoffOutside} ({counts.outside})</option>
      </select>
    </label>
  )
}
