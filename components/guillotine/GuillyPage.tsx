'use client'

import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { GuillyRig, GuillySceneBox } from './GuillyStage'
import './guillotine-identity.css'
import './guilly-page.css'

/**
 * The frame for a Guilly screen that is its own page and not a tab of the league (the chop-night auction, deciding a
 * tied chop): the way back, the night square with the guillotine in it, and the page's one headline. The cards under
 * it use the hub's `gl-*` tokens, so they follow light and dark like the rest of the league.
 */
export function GuillyPage({ leagueId, backLabel, title, intro, aside, children, testId }: {
  leagueId: string
  backLabel: string
  title: string
  intro?: ReactNode
  /** In the scene under the headline: the auction's player on the block. */
  aside?: ReactNode
  children: ReactNode
  testId?: string
}) {
  return (
    <main className="gl gpg" data-testid={testId}>
      <div className="gpg-col">
        <Link href={`/league/${encodeURIComponent(leagueId)}?tab=guillotine`} className="gpg-back">
          <ArrowLeft aria-hidden /> {backLabel}
        </Link>
        <GuillySceneBox scene="square-night" className="gpg-scene">
          <div className="gpg-words">
            <h1>{title}</h1>
            {intro ? <p>{intro}</p> : null}
          </div>
          {/* Nobody under the blade: these pages do not know the league's sport, and the head is its ball. */}
          <GuillyRig sport={null} state="idle" className="gpg-rig" />
          {aside ? <div className="gpg-aside">{aside}</div> : null}
        </GuillySceneBox>
        {children}
      </div>
    </main>
  )
}
