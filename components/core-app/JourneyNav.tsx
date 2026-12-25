'use client'

import Link from 'next/link'
import { type ReactNode, type Ref } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { journeyMessages } from '@/lib/core-app/messages/coreJourney'
import { CoreNavIcon } from './CoreNavIcon'
import { ScopeResetLink } from './ScopeSwitcher'
import { COMMS_OPEN_EVENT } from './comms/commsEvents'
import type { CoreNavKey } from './AfCoreShell'

type Item = { key: CoreNavKey; href: string; label: string; badge?: { text: string; tone: string } }
type Sections = { id: string; items: Item[] }[]
/** One of a league's tabs (lib/core-app/leagueDestinations.ts LEAGUE_TABS), ready to draw. */
export type LeagueTabLink = { id: string; label: string; href: string; icon: CoreNavKey; current: boolean; flagged: boolean }

/** How many league tabs fit a phone's bar beside More. The rest are the first rows of the More sheet. */
export const PHONE_LEAGUE_TABS = 4

/**
 * The main navigation. With no league open: Home, Leagues, Players, Chimmy, More. INSIDE a league it is that
 * league's own tabs, Matchup first and then Team (owner, 2026-12-15: "I'm in a league, why does the tab say
 * 'leagues'?") — the account-wide places are one step out, behind All leagues and More.
 */
export function JourneyPrimary({ active, sections, tabs, leagueName, mobile, moreOpen, toggle, moreRef }: {
  active: CoreNavKey; sections: Sections
  tabs?: LeagueTabLink[] | null; leagueName?: string | null
  mobile?: boolean; moreOpen: boolean; toggle: () => void; moreRef?: Ref<HTMLButtonElement>
}) {
  const m = useMessages(journeyMessages)
  const cls = (on: boolean) => 'af-journey-link' + (on ? ' is-current' : '')
  const face = (icon: CoreNavKey | 'more' | 'chimmy', label: ReactNode, flagged = false) => (
    <>
      <CoreNavIcon navKey={icon} size={19} />
      <span>{label}</span>
      {flagged ? <><span className="af-journey-dot" aria-hidden /><span className="sr-only">{m.flagged}</span></> : null}
    </>
  )
  const chimmy = (
    <button type="button" className={cls(false)}
      onClick={() => window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'chimmy' } }))}>{face('chimmy', 'Chimmy')}</button>
  )
  const more = (on: boolean) => (
    <button type="button" className={cls(on)} ref={moreRef} aria-expanded={moreOpen} aria-controls="af-mobile-more" onClick={toggle}>{face('more', m.more)}</button>
  )
  const nav = mobile ? 'af-tabbar af-journey-primary' : 'af-journey-primary'

  if (tabs?.length) {
    /** Tabs whose full name in some language is too long for a phone's bar. */
    const short: Record<string, string> = { matchup: m.matchupShort, keepers: m.keepersShort }
    const shown = mobile ? tabs.slice(0, PHONE_LEAGUE_TABS) : tabs
    return (
      <nav className={nav} aria-label={m.areas} data-league-tabs="">
        {!mobile && leagueName ? <p className="af-journey-league" title={leagueName}>{leagueName}</p> : null}
        {shown.map((tab) => (
          <Link key={tab.id} className={cls(tab.current && !moreOpen)} data-core-nav="" data-league-tab={tab.id} prefetch={false}
            aria-current={tab.current ? 'page' : undefined} href={tab.href}>{face(tab.icon, (mobile && short[tab.id]) || tab.label, tab.flagged)}</Link>
        ))}
        {mobile ? null : chimmy}
        {more(moreOpen || !shown.some((tab) => tab.current))}
        {mobile ? null : <ScopeResetLink className={cls(false) + ' af-journey-exit'}>{face('my-leagues', m.allLeagues)}</ScopeResetLink>}
      </nav>
    )
  }

  const items = sections.flatMap((section) => section.items)
  const on = moreOpen ? 'more' : active === 'players' || active === 'my-leagues' || active === 'home' ? active : 'more'
  const link = (key: 'my-leagues' | 'players', href: string, label: string) => (
    <Link className={cls(on === key)} data-core-nav="" aria-current={on === key ? 'page' : undefined}
      prefetch={false} href={items.find((item) => item.key === key)?.href ?? href}>{face(key, label)}</Link>
  )
  return (
    <nav className={nav} aria-label={m.primary}>
      <ScopeResetLink className={cls(on === 'home')} current={on === 'home'}>{face('home', m.home)}</ScopeResetLink>
      {link('my-leagues', '/core/leagues', m.leagues)}
      {link('players', '/core/players', m.players)}
      {chimmy}
      {more(on === 'more')}
    </nav>
  )
}
