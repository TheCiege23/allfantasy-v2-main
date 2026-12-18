'use client'

import { useMessages } from '@/components/i18n/useMessages'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { bracketFilters, type playoffCounts, type PlayoffFilter } from '@/lib/core-app/playoffFilter'

export function PlayoffFilterSelect({ value, counts, onChange }: {
  value: PlayoffFilter
  counts: ReturnType<typeof playoffCounts>
  onChange: (filter: PlayoffFilter) => void
}) {
  const msg = useMessages(railRowMessages)
  if (value === 'all' && !Object.values(counts).some(Boolean)) return null
  return (
    <label className="af-playoff-filter" data-active={value !== 'all'}>
      <span aria-hidden="true">
        {value === 'all' ? msg.playoffs : (value === 'inside' ? msg.playoffIn : value === 'outside' ? msg.playoffOut : value === 'active' ? msg.titleShort : msg.bracketShort(value)) + ' · ' + counts[value]}
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </span>
      <select aria-label={msg.playoffFilter} value={value}
        onChange={e => onChange(e.target.value as PlayoffFilter)}>
        <option value="all">{msg.playoffAll}</option>
        <optgroup label={msg.bracketGroup}>
          <option value="active" disabled={!counts.active}>{msg.titleRace} ({counts.active})</option>
          {bracketFilters.map(status => (
            <option key={status} value={status} disabled={!counts[status]}>
              {msg.bracketStatus(status)} ({counts[status]})
            </option>
          ))}
        </optgroup>
        <optgroup label={msg.standingsGroup}>
          <option value="inside" disabled={!counts.inside}>{msg.playoffInside} ({counts.inside})</option>
          <option value="outside" disabled={!counts.outside}>{msg.playoffOutside} ({counts.outside})</option>
        </optgroup>
      </select>
    </label>
  )
}
