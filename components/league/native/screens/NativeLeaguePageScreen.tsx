'use client'

import { useCallback, useEffect, useState } from 'react'
import type { UserLeague } from '@/app/dashboard/types'
import { LeagueActivityTab } from '@/components/league/LeagueActivityTab'
import { fmt1, initialsOf } from '@/lib/league/native/nativeScreenModels'
import type { LeagueWeekCard, LeagueWeekCards, LeagueWeekCardTeam } from '@/server/services/nativeLeagueWeekCards'
import { CrownBonusNote } from './CrownBonusNote'
import { NativeStandingsScreen } from './NativeStandingsScreen'
import { noScheduleYet } from '@/lib/league/scheduleState'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import { LeagueMore } from '@/components/league/LeagueMore'
import { KingOfTheHillHomeCard } from '@/components/league/native/KingOfTheHillHomeCard'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'

/**
 * The League page (owner, 2026-11-27): Sleeper's League tab is three things — every matchup this week,
 * the standings, and the league's activity — and nothing else. History stays one tap away at the
 * bottom; chat is in the bottom bar. The Standings and Activity sections are the existing screens,
 * unchanged, so nothing they already say is lost.
 */
export function NativeLeaguePageScreen(props: {
  league: UserLeague
  isCommissioner: boolean
  onSelectTab: (id: string) => void
  /**
   * Settings > History: the draft, each past season's champion, all-time standings and records. The `legacy` tab
   * this link used to open reads a Sleeper league's chain only, so in a league played here it said that history
   * "isn't synced yet" even with a finished season on file (found on a played-out league, 2026-12-24).
   */
  onOpenRecordBook?: () => void
  /** Every team in the league, so the standings list them all (0-0) before a week is scored. */
  teams?: ReadonlyArray<{ id: string; teamName: string }>
}) {
  const { league, isCommissioner, onSelectTab, onOpenRecordBook, teams } = props
  const dynasty = isDynastyLeague(league)
  const stories = noScheduleYet(league) ? null : <LeagueStories leagueId={league.id} />
  const history = (
    <div className="nls-lp-more">
      <button type="button" className="nls-btn" data-testid="league-page-history" onClick={() => (onOpenRecordBook ? onOpenRecordBook() : onSelectTab('legacy'))}>
        League history
      </button>
    </div>
  )
  return (
    <div className="nls nls-league-page" data-testid="native-league-page">
      {/*
        Who is King, what he must do to keep the crown, and what that means for you. The other formats keep that on a
        tab of their own (Chop, Pirate Deck, Island); King of the Hill has none, and its card was only on the league
        overview, which the League tab stopped opening on 2026-11-27: on a phone nobody could reach it.
      */}
      {isKingOfTheHillLeague(league) ? <KingOfTheHillHomeCard leagueId={league.id} compact /> : null}
      {/*
        Before the draft the section is still there, with its week picker, saying there are no matchups yet (owner,
        2026-11-28: "the matchup portion should be there but not show anything yet til after the draft plus the weeks
        dropdown"). The schedule is generated when the draft ends; nothing is fetched before then.
      */}
      <LeagueWeekMatchups leagueId={league.id} noSchedule={noScheduleYet(league)} startWeek={typeof league.currentWeek === 'number' && league.currentWeek > 0 ? league.currentWeek : 1} />
      {/* Each screen carries its own title ("Standings & playoffs", "Activity"); a second heading here said it twice. */}
      <section aria-label="Standings">
        <NativeStandingsScreen league={league} isCommissioner={isCommissioner} onSelectTab={onSelectTab} teams={teams} />
      </section>
      {/*
        The week's storyline and the draft recap, once there is one (owner, 2026-11-29: free for every member). Below the
        standings, as Sleeper's League tab goes matchups then standings (polish pass, 2026-12-01: two story cards above
        them pushed the standings to the third screen of a phone).
      */}
      {dynasty ? null : stories}
      {/* Nothing has happened before the draft: no Activity section until there is some. */}
      {noScheduleYet(league) ? null : (
        <section aria-label="Activity">
          <LeagueActivityTab leagueId={league.id} />
        </section>
      )}
      <LeagueMore enabled={dynasty} testId="dynasty-league-more" label="More league information">
        {dynasty ? stories : null}
        {history}
      </LeagueMore>
    </div>
  )
}

export { noScheduleYet }

type StoriesPayload = {
  weekly: { week: number | null; title: string; summary: string; body: string | null } | null
  draftRecap: { title: string; summary: string } | null
}

/**
 * The League page's story section: the latest weekly storyline (written when a week's games are all final,
 * lib/redraft/weeklyStoryline.ts) and the draft recap. Shows nothing until there is one of them.
 */
function LeagueStories({ leagueId }: { leagueId: string }) {
  const [data, setData] = useState<StoriesPayload | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let alive = true
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/stories`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<StoriesPayload>) : null))
      .then((d) => { if (alive) setData(d) })
      .catch(() => { if (alive) setData(null) })
    return () => { alive = false }
  }, [leagueId])
  if (!data || (!data.weekly && !data.draftRecap)) return null
  const lines = data.weekly?.body ? data.weekly.body.split('\n').filter(Boolean) : []
  return (
    <section aria-labelledby="nls-lp-stories" data-testid="league-page-stories">
      <div className="nls-lp-headrow">
        <h2 id="nls-lp-stories" className="nls-lp-head">League story</h2>
      </div>
      {data.weekly ? (
        <article className="nls-card" data-tone="accent" data-testid="league-page-weekly-story">
          {/* The title already names the week. */}
          <div className="nls-label">Weekly story</div>
          <h3 className="nls-lp-story-title">{data.weekly.title}</h3>
          <p>{data.weekly.summary}</p>
          {lines.length > 0 ? (
            <>
              {open ? (
                <ul className="nls-lp-story-lines">
                  {lines.map((l) => <li key={l}>{l}</li>)}
                </ul>
              ) : null}
              <button type="button" className="nls-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                {open ? 'Less' : 'The week in full'}
              </button>
            </>
          ) : null}
        </article>
      ) : null}
      {/* Once the season has a weekly story, the draft recap folds away (polish pass, 2026-12-02: it still filled a
          card in Week 9). Before the first story it stays open: then it is the league's news. */}
      {data.draftRecap && data.weekly ? (
        <details className="nls-card" data-testid="league-page-draft-recap">
          <summary className="nls-label nls-fold-summary">Draft recap</summary>
          <h3 className="nls-lp-story-title">{data.draftRecap.title}</h3>
          <p>{data.draftRecap.summary}</p>
        </details>
      ) : data.draftRecap ? (
        <article className="nls-card" data-testid="league-page-draft-recap">
          <div className="nls-label">Draft recap</div>
          <h3 className="nls-lp-story-title">{data.draftRecap.title}</h3>
          <p>{data.draftRecap.summary}</p>
        </article>
      ) : null}
    </section>
  )
}

function LeagueWeekMatchups({ leagueId, noSchedule = false, startWeek = 1 }: { leagueId: string; noSchedule?: boolean; startWeek?: number }) {
  const [data, setData] = useState<LeagueWeekCards | null>(null)
  const [week, setWeek] = useState<number | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'none'>('loading')

  const load = useCallback(async () => {
    if (noSchedule) return
    setState('loading')
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/week-cards${week != null ? `?week=${week}` : ''}`, { cache: 'no-store' })
      if (!res.ok) {
        setData(null)
        setState('none')
        return
      }
      setData((await res.json()) as LeagueWeekCards)
      setState('ready')
    } catch {
      setData(null)
      setState('none')
    }
  }, [leagueId, week, noSchedule])
  useEffect(() => {
    void load()
  }, [load])

  if (noSchedule) {
    const shownWeek = week ?? startWeek
    return (
      <section aria-labelledby="nls-lp-matchups" data-testid="league-page-matchups">
        <div className="nls-lp-headrow">
          <h2 id="nls-lp-matchups" className="nls-lp-head">Matchups</h2>
          <div className="nls-lp-week" role="group" aria-label="Week">
            <button type="button" className="nls-btn" aria-label="Previous week" disabled={shownWeek <= 1} onClick={() => setWeek(Math.max(1, shownWeek - 1))}>‹</button>
            <span data-testid="league-page-week">Week {shownWeek}</span>
            <button type="button" className="nls-btn" aria-label="Next week" onClick={() => setWeek(shownWeek + 1)}>›</button>
          </div>
        </div>
        <p className="nls-muted" data-testid="league-page-no-matchups">No matchups this week. The schedule is made when the draft ends.</p>
      </section>
    )
  }

  // A league with no head-to-head week (no season yet, rotisserie, a chop league) shows no Matchups section.
  if (state === 'none' || (state === 'ready' && !data?.cards.length)) return null
  const shown = data?.week ?? week
  return (
    <section aria-labelledby="nls-lp-matchups" data-testid="league-page-matchups">
      <div className="nls-lp-headrow">
        <h2 id="nls-lp-matchups" className="nls-lp-head">Matchups</h2>
        {shown != null ? (
          <div className="nls-lp-week" role="group" aria-label="Week">
            <button type="button" className="nls-btn" aria-label="Previous week" disabled={shown <= 1} onClick={() => setWeek(Math.max(1, shown - 1))}>‹</button>
            <span data-testid="league-page-week">Week {shown}</span>
            <button type="button" className="nls-btn" aria-label="Next week" onClick={() => setWeek(shown + 1)}>›</button>
          </div>
        ) : null}
      </div>
      {state === 'loading' && !data ? (
        <p className="nls-muted">Loading this week&apos;s matchups…</p>
      ) : (
        <ul className="nls-lp-cards">
          {data?.cards.map((c) => <MatchupCard key={c.id} card={c} />)}
        </ul>
      )}
    </section>
  )
}

function Avatar({ team }: { team: LeagueWeekCardTeam }) {
  const [broken, setBroken] = useState(false)
  return team.avatarUrl && !broken ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="nls-lp-avatar" src={team.avatarUrl} alt="" onError={() => setBroken(true)} />
  ) : (
    <span className="nls-lp-avatar" aria-hidden>{initialsOf(team.name)}</span>
  )
}

/** One side of a card. `pct` is this side's win chance (0–100) before the game is final. */
function Side({ team, pct, status, won, align }: { team: LeagueWeekCardTeam; pct: number | null; status: LeagueWeekCard['status']; won: boolean | null; align: 'left' | 'right' }) {
  const score = status === 'upcoming' ? null : team.points
  const leading = pct != null && pct >= 50
  return (
    <div className="nls-lp-side" data-align={align} data-you={team.isYou || undefined} data-won={won ?? undefined}>
      <div className="nls-lp-top">
        <Avatar team={team} />
        <div className="nls-lp-score">
          <strong data-testid={`league-page-score-${team.rosterId}`}>{score != null ? fmt1(score) : '—'}</strong>
          {team.projected != null ? <small>proj {fmt1(team.projected)}</small> : null}
        </div>
      </div>
      {pct != null ? (
        <div className="nls-lp-win" data-lead={leading || undefined}>
          <span className="nls-lp-bar"><span style={{ width: `${pct}%` }} /></span>
          <span className="nls-lp-pct" data-testid={`league-page-win-${team.rosterId}`}>{pct}% win</span>
        </div>
      ) : null}
      <div className="nls-lp-name">
        <span>{team.name}{team.isYou ? <span className="nls-sr"> (your team)</span> : null}</span>
        {team.record ? <small>{team.record}</small> : null}
      </div>
      <CrownBonusNote crown={team.crown} testId={`league-page-crown-${team.rosterId}`} />
    </div>
  )
}

function MatchupCard({ card }: { card: LeagueWeekCard }) {
  // The chance is shown before the games start, as Sleeper's league list does. It is priced from the week's
  // projections only, so once a game is live the score is the honest number and a pre-game split beside it reads
  // wrong (polish pass, 2026-12-01: "51% / 49%" beside a 66.8–59.2 score).
  const homePct = card.homeWinProbability == null || card.status !== 'upcoming' ? null : Math.round(card.homeWinProbability * 100)
  const final = card.status === 'final'
  const hp = card.home.points ?? 0
  const ap = card.away?.points ?? 0
  const homeWon = final && card.away ? (hp === ap ? null : hp > ap) : null
  return (
    <li className="nls-lp-card" data-mine={card.mine || undefined} data-testid={`league-page-card-${card.id}`}>
      {card.label ? <div className="nls-lp-label">{card.label}</div> : null}
      <div className="nls-lp-row">
        <Side team={card.home} pct={homePct} status={card.status} won={homeWon} align="left" />
        <span className="nls-lp-vs">
          {/* data-status: a phone hides "Live" on every card of a live week (polish pass, 2026-12-02). */}
          <span aria-hidden data-status={card.status}>{final ? 'Final' : card.status === 'live' ? 'Live' : 'vs'}</span>
          {card.games > 1 ? <small data-testid={`league-page-games-${card.id}`}>{card.games} games</small> : null}
        </span>
        {card.away ? (
          <Side team={card.away} pct={homePct == null ? null : 100 - homePct} status={card.status} won={homeWon == null ? null : !homeWon} align="right" />
        ) : (
          <div className="nls-lp-side nls-lp-bye" data-align="right"><span className="nls-muted">Bye</span></div>
        )}
      </div>
    </li>
  )
}
