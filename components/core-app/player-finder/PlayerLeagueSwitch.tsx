'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ShieldCheck } from 'lucide-react'
import { useMessages } from '@/components/i18n/useMessages'
import { myLeaguesGuideMessages } from '@/lib/core-app/messages/myLeaguesGuide'
import { distinctLeagueLabels } from '@/lib/core-app/leagueNameCollision'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { searchText } from '@/lib/core-app/leagueSearchText'

export type PlayerLeague = {
  id: string
  name: string
  platform: string | null
  sport?: string | null
  isCommissioner?: boolean
}

// This switch lasts for the current search. LeaguePicker owns saved preferences.
export function PlayerLeagueSwitch({ leagues, selected, saved, query, sport, player, vs }: {
  leagues: PlayerLeague[]
  selected?: string | null
  saved?: string[] | null
  query: string
  sport?: string | null
  player?: string | null
  vs?: string | null
}) {
  const g = useMessages(myLeaguesGuideMessages)
  const [filter, setFilter] = useState('')
  const [running, setRunning] = useState(false)
  const labels = useMemo(() => distinctLeagueLabels(leagues), [leagues])
  const current = leagues.find(l => l.id === selected)
  const canSwitch = leagues.some(l => l.id !== selected)
  const scope = saved?.length ? g.savedScope : g.back
  const terms = searchText(filter).split(/\s+/)
  const shown = leagues.filter(l => {
    if (running && !l.isCommissioner) return false
    const text = searchText([labels.get(l.id) ?? l.name, l.sport, platformLabel(l.platform)].join(' '))
    return terms.every(word => text.includes(word))
  })
  function href(league?: string) {
    const params = new URLSearchParams()
    if (query) params.set('q', query)
    if (sport) params.set('sport', sport)
    if (player) params.set('player', player)
    if (player && vs) params.set('vs', vs)
    if (league) params.set('league', league)
    return '/core/players' + (params.size ? '?' + params.toString() : '')
  }
  return <details className="af-finder-context af-player-scope" onKeyDown={e => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    if (filter) { setFilter(''); return }
    e.currentTarget.open = false
    e.currentTarget.querySelector('summary')?.focus()
  }}>
    <summary>
      <span>{current ? labels.get(current.id) ?? current.name : selected ? g.changeScope : scope}</span>
      <ChevronDown size={16} aria-hidden />
    </summary>
    {current && <div className="af-scope-shortcuts">
      <Link href={'/core/my-team?league=' + encodeURIComponent(current.id)}>{g.openTeam}</Link>
      {current.isCommissioner && <Link href={'/core/commissioner?league=' + encodeURIComponent(current.id)}>
        <ShieldCheck size={16} aria-hidden />{g.manage}</Link>}
    </div>}
    {canSwitch && <input type="search" value={filter} placeholder={g.leagueSearch} aria-label={g.leagueSearch}
      onChange={e => setFilter(e.target.value)} />}
    <div className="af-scope-shortcuts">
      <Link href={href()} prefetch={false} aria-current={!selected ? 'page' : undefined}>{scope}</Link>
      {canSwitch && leagues.some(l => l.isCommissioner) && <button type="button" aria-pressed={running}
        onClick={() => setRunning(v => !v)}>{g.leaguesIRun}</button>}
    </div>
    {canSwitch && <div className="af-scope-options">
      {shown.map(l => <Link key={l.id} prefetch={false} href={href(l.id)} aria-current={l.id === selected ? 'page' : undefined}>
        <span>{labels.get(l.id) ?? l.name}<small>{[l.sport, platformLabel(l.platform)].filter(Boolean).join(' · ')}</small></span>
        {l.isCommissioner && <ShieldCheck size={16} aria-label={g.leaguesIRun} />}
      </Link>)}
      {!shown.length && <p role="status">{g.results(0)}</p>}
    </div>}
  </details>
}
