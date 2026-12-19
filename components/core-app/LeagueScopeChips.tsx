'use client'

import { createContext } from 'react'
import { leagueSportKey, leagueSportLabel } from '@/lib/core-app/leagueSports'
import { platformLabel, platformOf, type ScopeLeague } from '@/lib/core-app/homeScope'
import type { LeagueView } from '@/lib/core-app/leagueView'
import { useMessages } from '@/components/i18n/useMessages'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import { railRowMessages } from '@/lib/core-app/messages/railRow'

export const LeagueNavigation = createContext<{ favorites: ReadonlySet<string>; live: ReadonlySet<string> }>({
  favorites: new Set(), live: new Set(),
})

export function leagueScope(view: LeagueView, favorites: ReadonlySet<string>) {
  const fav = view.favorites && favorites.size > 0
  return {
    active: Boolean(view.source !== 'all' || view.sport || view.platform || fav),
    matches: (row: ScopeLeague) =>
      (view.source === 'all' || (platformOf(row) === 'allfantasy') === (view.source === 'hosted')) &&
      (!fav || favorites.has(row.id)) &&
      (!view.sport || (leagueSportKey(row.sport) ?? 'other') === view.sport) &&
      (!view.platform || platformOf(row) === view.platform),
  }
}

export function LeagueViewToggle({ full, chooseView }: { full: boolean; chooseView: (full: boolean) => void }) {
  const m = useMessages(homeGlanceMessages)
  return <div className="af-league-view-toggle" role="group" aria-label={m.homeView}>
    <button type="button" aria-pressed={!full} onClick={() => chooseView(false)}>{m.focusView}</button>
    <button type="button" aria-pressed={full} onClick={() => chooseView(true)}>{m.fullView}</button>
  </div>
}

export function LeagueScopeChips({ view, favorites, update }: {
  view: LeagueView
  favorites: ReadonlySet<string>
  update: (patch: Partial<LeagueView>) => void
}) {
  const m = useMessages(railRowMessages)
  return <>
    {view.source !== 'all' && <button type="button" className="af-rail-filter" aria-pressed="true"
      onClick={() => update({ source: 'all' })}>{view.source === 'hosted' ? m.hostedSource : m.syncedSource} ×</button>}
    {view.sport && <button type="button" className="af-rail-filter" aria-pressed="true"
      onClick={() => update({ sport: null })}>{leagueSportLabel(view.sport === 'other' ? null : view.sport)} ×</button>}
    {view.platform && <button type="button" className="af-rail-filter" aria-pressed="true"
      onClick={() => update({ platform: null })}>{platformLabel(view.platform)} ×</button>}
    {view.favorites && favorites.size > 0 && <button type="button" className="af-rail-filter" aria-pressed="true"
      onClick={() => update({ favorites: false })}>{m.favoritesHeading} ×</button>}
  </>
}
