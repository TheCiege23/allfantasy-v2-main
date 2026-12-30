'use client'

import { Suspense, use, type ReactNode } from 'react'
import Link from 'next/link'
import { useMessages } from '@/components/i18n/useMessages'
import type { HomeGlance } from '@/lib/core-app/homeGlance'
import type { ActivityFeed } from '@/lib/core-app/homeActivity'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import { homeTodayMessages } from '@/lib/core-app/messages/homeToday'
import { GameDayAlertsBanner } from '@/components/notifications/GameDayAlertsBanner'
import { CoreNavIcon } from '../CoreNavIcon'
import { BriefContext } from './BriefActions'
import { HomeAccess } from './HomeAccess'
import { HomeReviewContext, WeeklyCoverage } from './HomeReview'
import { useHomeActivity } from './useHomeActivity'
import './af-core-overview.css'
import './af-home-glance.css'
import './home-coverage.css'
import './af-home-today.css'

export const Arrow = () => (
  <svg className="af-td-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
)

/**
 * Under today's work: the offer to turn alerts on, the cards the reader pinned, the leagues they run, and "More", which
 * holds every other card. The cards inside still load while it is closed, each on its own.
 */
export function HomeFoot({ run, pinned, children }: { /** Leagues you run. */ run: number; pinned?: ReactNode; children?: ReactNode }) {
  const m = useMessages(homeTodayMessages)
  return (
    <div className="af-td af-td-foot">
      <GameDayAlertsBanner />
      {pinned && <div>{pinned}</div>}
      <div>
        {run > 0 && (
          <Link className="af-td-row" href="/core/commissioner" prefetch={false} data-testid="home-run">
            <span className="af-td-text"><b>{m.runThese}</b><small>{m.runTheseBody(run)}</small></span>
            <Arrow />
          </Link>
        )}
        {children && (
          <details className="af-td-more" data-testid="home-around">
            <summary className="af-td-row">
              <span className="af-td-text"><b>{m.more}</b><small>{m.moreBody}</small></span>
              <Arrow />
            </summary>
            <div className="af-td-inside">{children}</div>
          </details>
        )}
      </div>
    </div>
  )
}

function Streak({ days }: { days: Promise<number | null> }) {
  const m = useMessages(homeGlanceMessages)
  const count = use(days)
  return count ? <p className="af-hgl-kicker"><span className="af-hgl-streak"><span aria-hidden="true">●</span> {m.streak(count)}</span></p> : null
}

/** First inside "More": Chimmy's briefing, the shortcuts, what your plan includes, and when lineups were last read. */
export function HomeTools({ glance: base, feed, nowMs, briefing, streakDays, viewerId }: {
  glance: HomeGlance
  feed?: ActivityFeed
  nowMs: number
  briefing: ReactNode
  /** Null when the streak section is switched off. */
  streakDays: Promise<number | null> | null
  viewerId?: string | null
}) {
  const m = useMessages(homeGlanceMessages)
  const glance = useHomeActivity(base, feed, nowMs) ?? base
  const rows = [...glance.needs, ...glance.set].flatMap((g) => [g.league, ...g.islands])
  const shortcuts = [
    ['live', '/core/live', m.live, m.liveHint],
    ['players', '/core/players', m.players, m.playersHint],
    ['portfolio', '/core/portfolio', m.portfolio, m.portfolioHint],
    ['career', '/core/career', m.career, m.careerHint],
  ] as const
  return (
    <BriefContext.Provider value={{ glance, now: nowMs }}>
      <HomeReviewContext.Provider value={{ rows, now: nowMs }}>
        <section className="af-hgl" data-testid="home-tools">
          {streakDays && <Suspense fallback={null}><Streak days={streakDays} /></Suspense>}
          {briefing}
          <nav className="af-hgl-explore" aria-label={m.explore}>
            {shortcuts.map(([icon, href, label, hint]) => (
              <Link href={href} key={href} data-core-nav="">
                <CoreNavIcon navKey={icon} size={21} />
                <b>{label}</b>
                <span>{hint}</span>
              </Link>
            ))}
          </nav>
          {viewerId && <HomeAccess runIds={rows.filter((r) => r.isCommissioner).map((r) => r.id)} />}
          <WeeklyCoverage />
        </section>
      </HomeReviewContext.Provider>
    </BriefContext.Provider>
  )
}
