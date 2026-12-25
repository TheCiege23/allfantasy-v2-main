'use client'

import { useLeagueResults } from '@/components/core-app/LeagueProgress'
import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { useMessages } from '@/components/i18n/useMessages'
import { chatWindowMessages } from '@/lib/core-app/messages/chatActivity'
import type { CommsLeague } from './CommsDrawer'
import { distinctLeagueLabels } from '@/lib/core-app/leagueNameCollision'

/**
 * The filter box earns its space only when the dropdown is long. It exists for the 60-league
 * account (the chips it replaced dropped every league past the sixth); beside a two-league
 * dropdown it was a half-width box reading "Find a lea" that filtered nothing.
 */
export const SEARCH_FROM_LEAGUES = 9

export function LeagueScopePicker({ leagues, value, onChange, allowGlobal = false }: {
  leagues: CommsLeague[]; value: string | null; onChange: (id: string | null) => void; allowGlobal?: boolean
}) {
  const m = useMessages(chatWindowMessages)
  const [query, setQuery] = useState('')
  const results = useLeagueResults(leagues.map(l => l.id))
  const showSearch = leagues.length >= SEARCH_FROM_LEAGUES
  /*
   * Two leagues sharing a name read as one option (measured 2026-09-28: two "…8-Team NFL Redraft
   * League (manual)" and four "…12-Team…" on one account). The app's one rule tells them apart.
   * Computed over every league this picker offers, not over the filtered `visible` subset, so an
   * option's label does not change under the reader as they type, and typing the suffix finds it.
   */
  const labels = useMemo(() => distinctLeagueLabels(leagues), [leagues])
  const labelOf = (l: CommsLeague) => labels.get(l.id) ?? l.name
  const visible = leagues.filter(l => l.id === value || `${labelOf(l)} ${l.platform}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="af-cm-league-picker" data-search={showSearch}>
    {showSearch ? <label className="af-cm-league-search"><Search size={16} aria-hidden /><input type="search" aria-label={m.filterLeagues} placeholder={m.searchLeagues} value={query} onChange={e => setQuery(e.target.value)} /></label> : null}
    <select aria-label={m.leagueScope} value={value ?? ''} onChange={e => onChange(e.target.value || null)}>
      <option value="">{allowGlobal ? m.allLeagues : m.selectLeague}</option>
      {/*
        No "(sleeper)" tail (2026-11-05: it read as "Dynasty Bros '26 (sleeper)" at the top of every chat).
        Same-named leagues are already told apart by `labels`; the filter still matches the platform.
      */}
      {visible.map(l => <option key={l.id} value={l.id}>{labelOf(l)}{results.has(l.id) ? ' · ' + results.get(l.id)?.label : ''}</option>)}
    </select>
  </div>
}
