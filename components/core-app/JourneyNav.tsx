'use client'

import Link from 'next/link'
import { useRef, useState, type Ref } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { journeyMessages } from '@/lib/core-app/messages/coreJourney'
import { leagueSections } from '@/lib/core-app/coreJourney'
import { CoreNavIcon } from './CoreNavIcon'
import { ScopeResetLink } from './ScopeSwitcher'
import { COMMS_OPEN_EVENT } from './comms/commsEvents'
import type { CoreNavKey } from './AfCoreShell'

type Item = { key: CoreNavKey; href: string; label: string; badge?: { text: string; tone: string } }
type Sections = { id: string; items: Item[] }[]

export function JourneyPrimary({ active, sections, inLeague, mobile, moreOpen, toggle, moreRef }: {
  active: CoreNavKey; sections: Sections; inLeague: boolean
  mobile?: boolean; moreOpen: boolean; toggle: () => void; moreRef?: Ref<HTMLButtonElement>
}) {
  const m = useMessages(journeyMessages)
  const items = sections.flatMap(s => s.items)
  const scoped = inLeague && leagueSections(sections).some(s => s.links.some(l => l.key === active))
  const selected = moreOpen ? 'more' : active === 'players' ? 'players' :
    scoped || active === 'my-leagues' ? 'my-leagues' : active === 'home' ? 'home' : 'more'
  const destinations = [
    ['home', m.home], ['my-leagues', m.leagues], ['players', m.players], ['chimmy', 'Chimmy'], ['more', m.more],
  ] as const
  return (
    <nav className={mobile ? 'af-tabbar af-journey-primary' : 'af-journey-primary'} aria-label={m.primary}>
      {destinations.map(([key, label]) => {
        const on = selected === key
        const content = <><CoreNavIcon navKey={key} size={19} /><span>{label}</span></>
        const cls = 'af-journey-link' + (on ? ' is-current' : '')
        if (key === 'home') return <ScopeResetLink key={key} className={cls} current={on}>{content}</ScopeResetLink>
        if (key === 'more') return <button key={key} type="button" className={cls} ref={moreRef}
          aria-expanded={moreOpen} aria-controls="af-mobile-more" onClick={toggle}>{content}</button>
        if (key === 'chimmy') return <button key={key} type="button" className={cls}
          onClick={() => window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'chimmy' } }))}>{content}</button>
        const item = items.find(i => i.key === key)
        return <Link key={key} className={cls} data-core-nav="" aria-current={on ? 'page' : undefined}
          prefetch={false} href={item?.href ?? (key === 'players' ? '/core/players' : '/core/leagues')}>{content}</Link>
      })}
    </nav>
  )
}

export function LeagueAreas({ sections, active, copy }: {
  sections: Sections; active: CoreNavKey; copy: (s: string) => string
}) {
  const m = useMessages(journeyMessages)
  const groups = leagueSections(sections)
  const [expanded, setExpanded] = useState<string | null>(null)
  const panel = groups.find(g => g.id === expanded)
  const trigger = useRef<HTMLButtonElement | null>(null)
  return (
    <nav className="af-areas" aria-label={m.areas} onKeyDown={e => {
      if (e.key === 'Escape' && panel) { setExpanded(null); trigger.current?.focus() }
    }}>
      <div className="af-areas-row">
        {groups.map(g => {
          const current = g.links.some(l => l.key === active)
          const open = expanded === g.id
          const flagged = g.links.some(l => l.badge)
          const content = <>{m[g.id]}{flagged && <span className="af-area-dot" aria-hidden />}</>
          if (g.links.length === 1) return <Link key={g.id} href={g.links[0].href}
            prefetch={false} data-core-nav="" aria-current={current ? 'page' : undefined}>{content}</Link>
          return <button key={g.id} type="button" aria-expanded={open} aria-current={current ? 'location' : undefined}
            aria-controls={open ? 'af-area-links' : undefined} onClick={e => {
              trigger.current = e.currentTarget
              setExpanded(open ? null : g.id)
            }}>{content}</button>
        })}
      </div>
      {panel && <div className="af-area-links" id="af-area-links">
        {panel.links.map(l => <Link key={l.key} href={l.href} data-core-nav="" prefetch={false}
          aria-current={l.key === active ? 'page' : undefined} onClick={() => setExpanded(null)}>
          <CoreNavIcon navKey={l.key} size={17} />{copy(l.label)}
          {l.badge && <b>{l.badge.text}</b>}
        </Link>)}
      </div>}
    </nav>
  )
}
