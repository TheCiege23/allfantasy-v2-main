'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMessages } from '@/components/i18n/useMessages'
import { homeTodayMessages } from '@/lib/core-app/messages/homeToday'
import { SAMPLE_LEAGUE_LINK } from '@/lib/core-app/connectLeague'
import type { GlanceRow } from '@/lib/core-app/homeGlance'
import type { HomeGame } from '@/lib/core-app/homeToday'
import { Arrow } from './HomeMore'
import { FixCard } from './HomeToday'
import { ResendVerificationButton } from './ResendVerificationButton'

/** Where people play, as they say it. "Not sure" opens the import with every platform on it. */
const PLATFORMS = [
  ['sleeper', 'Sleeper'],
  ['espn', 'ESPN'],
  ['yahoo', 'Yahoo'],
  ['mfl', 'MFL'],
  ['fleaflicker', 'Fleaflicker'],
] as const

/** Made up, and marked as a sample on the screen. */
const SAMPLE: { row: GlanceRow; game: HomeGame } = {
  row: {
    id: 'sample', name: '', platform: 'sleeper', sport: 'NFL', formatLabel: null, imageUrl: null, isCommissioner: false,
    island: false, href: SAMPLE_LEAGUE_LINK.href, reasons: [{ kind: 'out', count: 1 }], score: null, standing: null,
    fixes: [{
      kind: 'out', slot: 'SUPER_FLEX', slide: null, benchEmpty: false, lockAt: null,
      sit: { name: 'Malik Willis', position: 'QB', team: 'MIA', imageUrl: null, status: 'Out' },
      start: { name: 'Darnell Washington', position: 'TE', team: 'PIT', imageUrl: null, points: 9.2 },
    }],
  },
  game: {
    opponent: null, scored: false, week: 1,
    you: { score: 0, spread: { all: { points: 108, variance: 340 }, left: null } },
    them: { score: 0, spread: { all: { points: 111.3, variance: 340 }, left: null } },
  },
}

/**
 * The home for someone with no league: one question, one field, one button, and what they get for it.
 * A plain form to /import, so it works before the page's script has loaded.
 */
export function HomeStart({ sleeperLinked = false, verified = true }: {
  /** Their Sleeper account is on the profile already: the import finds the leagues with nothing typed. */
  sleeperLinked?: boolean
  /** False: a line at the foot asks them to confirm their email. It never stands in front of the league. */
  verified?: boolean
}) {
  const m = useMessages(homeTodayMessages)
  const [platform, setPlatform] = useState<string>('sleeper')
  const name = PLATFORMS.find(([key]) => key === platform)?.[1]
  const asksName = platform === 'sleeper' && !sleeperLinked
  return (
    <section className="af-td" data-phase="none" aria-labelledby="af-td-title" data-testid="home-start">
      <div className="af-td-in">
      <header className="af-td-top">
        <p className="af-td-kicker">{m.welcome}</p>
        <h1 id="af-td-title">{m.findLeagues}</h1>
        <p className="af-td-sub">{m.findBody}</p>
      </header>
      <form className="af-td-main af-td-form" action="/import" method="get">
        <fieldset>
          <legend>{m.wherePlay}</legend>
          <div className="af-td-platforms">
            {[...PLATFORMS, ['', m.notSure] as const].map(([key, label]) => (
              <label key={key || 'other'}>
                <input type="radio" name="provider" value={key} checked={platform === key} onChange={() => setPlatform(key)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {asksName && (
          <label className="af-td-name">
            <b>{m.username}</b>
            <input name="username" type="text" required placeholder={m.usernameHint} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            <small>{m.noPassword}</small>
          </label>
        )}
        <button type="submit" className="af-td-go" data-testid="home-glance-primary">
          {platform === 'sleeper' || !name ? m.find : m.connectTo(name)}
        </button>
      </form>
      <div className="af-td-side">
        <div className="af-td-list">
          <div className="af-td-head"><h2>{m.getBack}</h2><span>{m.sample}</span></div>
          <FixCard sample title={false} now={0} row={SAMPLE.row} game={SAMPLE.game} />
        </div>
      </div>
      <div className="af-td-foot">
        <div>
          {[
            ['/find-league', m.noLeagueYet, m.noLeagueBody],
            [SAMPLE_LEAGUE_LINK.href, m.lookFirst, m.lookFirstBody],
          ].map(([href, title, body]) => (
            <Link key={href} className="af-td-row" href={href} prefetch={false}>
              <span className="af-td-text"><b>{title}</b><small>{body}</small></span>
              <Arrow />
            </Link>
          ))}
        </div>
        {!verified && (
          <div className="af-td-card af-td-ask">
            <p className="af-td-note">{m.confirmEmail}</p>
            <ResendVerificationButton label={m.sendAgain} />
          </div>
        )}
      </div>
      </div>
    </section>
  )
}
