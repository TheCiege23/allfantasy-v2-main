'use client'

import { LeagueProgress } from '@/components/core-app/LeagueProgress'

import Link from 'next/link'
import { useEffect } from 'react'
import { hapticOnce } from '@/lib/platform/haptics'
import { buildCareerFeed, type CareerFeedItem } from '@/lib/core-app/careerFeed'
import { readAgo, type CareerWireData, type PlatformHealth, type WireLeague } from '@/lib/core-app/careerWireModel'
import { careerWireMessages } from '@/lib/core-app/messages/careerWire'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { askChimmyAboutCareer } from './CareerAskChimmy'
import { PushOptInPrompt } from '@/components/notifications/PushOptInPrompt'
import { TopicTip } from '@/components/core-app/TopicTip'

/**
 * Career Wire — what moved since your last Career visit and what to do about it, every platform at
 * a glance, and this season's board. Data from `lib/core-app/careerWire.ts`; the feed's items come
 * from `lib/core-app/careerFeed.ts`. The shell's own "Sync now" sits in the topbar on this screen,
 * so this card links to a league's Sync screen rather than adding a second button that does the
 * same thing.
 *
 * The feed LEADS: it is the reason to open the tab. Each item carries one action into the screen
 * that acts on it (Sync, My Team, Matchup) and, where Chimmy has something to add, an unsent
 * question for it.
 *
 * ⚠ `nowIso` COMES FROM THE SERVER. Ages are rendered from the server's clock so the first client
 * paint matches and hydration does not warn; a stale age on a long-open tab is the honest failure.
 */

const MAX_BOARD_ROWS = 12

function syncHref(leagueId: string): string {
  return `/core/sync?league=${encodeURIComponent(leagueId)}`
}

function standingsHref(leagueId: string): string {
  return `/core/standings?league=${encodeURIComponent(leagueId)}`
}

function platformLine(p: PlatformHealth, now: Date, m: typeof careerWireMessages.en, language: string): string {
  const n = m.leagues(p.leagues)
  if (p.native) return `${n} · ${m.live}`
  if (p.status === 'paused') return `${n} · ${m.paused}`
  if (p.status === 'never' || !p.lastReadAt) return `${n} · ${m.notReadYet}`
  return `${n} · ${m.read(readAgo(p.lastReadAt, now, language))}`
}

export function CareerWire({
  data,
  nowIso,
  compact = false,
}: {
  data: CareerWireData
  nowIso: string
  /**
   * The phone overview: two feed items, and every platform's sync state plus the season board
   * folded behind one tap. Diagnostic detail, not career — at full size it pushed the career itself
   * more than two phone screens down (peer review, measured at 375px, 2026-10-01).
   */
  compact?: boolean
}) {
  const now = new Date(nowIso)
  const m = useMessages(careerWireMessages)
  const { language } = useOptionalLanguage()

  /*
   * Phase 6: one success haptic when the Wire opens on good news — a win or a climb since the last
   * Career visit. Once per window (`sinceAt`), so a refresh does not buzz again. Never for a loss:
   * a phone that celebrates a drop to #7 is worse than one that stays still.
   */
  const goodNews = data.changes.some(
    (c) => c.won > 0 || (c.rank != null && c.previousRank != null && c.rank < c.previousRank),
  )
  useEffect(() => {
    if (goodNews) hapticOnce(`career-wire:${data.sinceAt}`, 'success')
  }, [goodNews, data.sinceAt])

  if (data.leagues.length === 0) return null

  const firstProblem = (platform: string): WireLeague | undefined =>
    data.leagues.find((l) => l.platform === platform && (l.status === 'attention' || l.status === 'gone' || l.status === 'never'))

  const board = [...data.leagues]
    .filter((l) => l.status !== 'gone')
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || a.leagueName.localeCompare(b.leagueName))
    .slice(0, MAX_BOARD_ROWS)

  const problemCount = data.leagues.filter((l) => l.status === 'attention' || l.status === 'gone' || l.status === 'never').length

  /* ── 2. Is each platform current? ─────────────────────────────── */
  const platformsEl = (
    <ul className="af-crw-plats" aria-label={m.platformSync}>
      {data.platforms.map((p) => {
        const problem = firstProblem(p.platform)
        const body = (
          <>
            {/* The status word used to live on the row's `title`, which no phone shows; the dot now
                names it for a screen reader, and the "?" on the Career Wire heading explains the states. */}
            <span className="af-crw-dot" data-status={p.status} role="img" aria-label={m[`status_${p.status}`]} />
            <span className="af-crw-plat">{p.label}</span>
            <span className="af-crw-platline">{platformLine(p, now, m, language)}</span>
            {p.needsAttention > 0 ? (
              <span className="af-crw-flag">
                {m.needAttention(p.needsAttention)}
              </span>
            ) : p.status === 'delayed' ? (
              <span className="af-crw-flag af-crw-flag--soft">{m.delayed}</span>
            ) : null}
          </>
        )
        return (
          <li key={p.platform} className="af-crw-platrow">
            {problem ? (
              <Link className="af-crw-platlink" href={syncHref(problem.leagueId)}>
                {body}
              </Link>
            ) : (
              <span className="af-crw-platlink">{body}</span>
            )}
          </li>
        )
      })}
    </ul>
  )

  /* ── 3. This season, every league ─────────────────────────────── */
  const boardEl = (
    <div className="af-crw-block">
      <p className="af-crw-label">{m.thisSeason}</p>
      <table className="af-crw-board">
        <thead>
          <tr>
            <th scope="col">{m.colLeague}</th>
            <th scope="col">{m.colRecord}</th>
            <th scope="col">{m.colRank}</th>
            <th scope="col">{m.colRead}</th>
          </tr>
        </thead>
        <tbody>
          {board.map((l) => (
            <tr key={l.leagueId}>
              <td>
                <Link href={standingsHref(l.leagueId)} className="af-crw-link">
                  {l.leagueName}
                </Link>
                <LeagueProgress id={l.leagueId} />
                <span className="af-crl-plat">{l.platform}</span>
              </td>
              <td className="af-num">{l.record ?? '—'}</td>
              <td className="af-num">{l.rank != null ? `#${l.rank}` : '—'}</td>
              <td>
                <span className="af-crw-dot" data-status={l.status} aria-hidden />
                {l.status === 'native' ? m.live : l.status === 'paused' ? m.paused : readAgo(l.lastReadAt, now, language)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.leagues.length > board.length ? (
        <p className="af-crl-foot">
          {m.showingSome(board.length, data.leagues.length)}
        </p>
      ) : null}
      <p className="af-crl-foot">
        {m.boardNote}
      </p>
    </div>
  )

  return (
    // The host is the container the two-pane layout queries (af-career-devices.css): it follows
    // the Wire's OWN width, which inside the /core shell is far narrower than the viewport.
    <div className="af-crw-host">
    <section className="af-crw" aria-label={m.wire} data-compact={compact ? 'true' : undefined}>
      <header className="af-crw-top">
        <p className="af-crl-head">
          {m.wire} <TopicTip topic="careerWireSync" />
          <span className="af-crl-sp" />
          <span className="af-crw-sub">{m.acrossPlatforms}</span>
        </p>
      </header>

      {/* ── 1. Since your last visit — what to do about it ──────────── */}
      <CareerFeed data={data} now={now} visible={compact ? FEED_VISIBLE_COMPACT : FEED_VISIBLE} />

      {/*
        Compact (the phone overview): sync state and the season board are diagnostics, not career,
        so they fold behind one tap — and the summary still says when something needs attention.
      */}
      {compact ? (
        <details className="af-crw-fold">
          <summary>
            {m.everyPlatform}
            <span className="af-crw-fold-n">
              {m.leagues(data.leagues.length)}
              {problemCount > 0 ? ` · ${m.needAttention(problemCount)}` : ''}
            </span>
          </summary>
          {platformsEl}
          {boardEl}
        </details>
      ) : (
        <>
          {platformsEl}
          {boardEl}
        </>
      )}
    </section>
    </div>
  )
}

/** Desktop and tablet: five, the rest behind one tap rather than a scroll. */
const FEED_VISIBLE = 5
/**
 * The phone overview: two. At five, with each item ~160px tall, the feed alone was most of a phone
 * screen and the career began two screens down (measured at 375px, peer review 2026-10-01).
 */
const FEED_VISIBLE_COMPACT = 2

function CareerFeed({ data, now, visible }: { data: CareerWireData; now: Date; visible: number }) {
  const m = useMessages(careerWireMessages)
  const { language } = useOptionalLanguage()
  const items = buildCareerFeed({ wire: data, now }, language)
  const shown = items.slice(0, visible)
  const rest = items.slice(visible)
  const resultCount = items.filter((i) => i.kind === 'result').length

  return (
    <div className="af-crw-block af-crf">
      <p className="af-crw-label">
        {m.sinceVisit}
        {!data.comparisonPending ? <span className="af-crf-since"> · {readAgo(data.sinceAt, now, language)}</span> : null}
      </p>
      {items.length > 0 ? (
        <>
          <ul className="af-crf-list">
            {shown.map((item) => (
              <FeedRow key={item.key} item={item} />
            ))}
          </ul>
          {rest.length > 0 ? (
            <details className="af-crf-more">
              <summary>
                {m.moreItems(rest.length)}
              </summary>
              <ul className="af-crf-list">
                {rest.map((item) => (
                  <FeedRow key={item.key} item={item} />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
      {data.comparisonPending ? (
        <p className="af-crl-foot">
          {m.firstVisit}
        </p>
      ) : resultCount === 0 ? (
        <p className="af-crl-foot">{m.nothingSince(readAgo(data.sinceAt, now, language))}</p>
      ) : null}
      {/*
        The phone-alerts ask, right where "what changed" is on screen. It renders nothing for anyone
        who has already answered, snoozed it, can't receive web push, or is in the iOS app.
      */}
      <PushOptInPrompt variant="career" className="af-crf-pushask" />
    </div>
  )
}

function FeedRow({ item }: { item: CareerFeedItem }) {
  const m = useMessages(careerWireMessages)
  return (
    <li className="af-crf-row" data-tone={item.tone}>
      <span className="af-crf-dot" aria-hidden />
      <div className="af-crl-text">
        <span className="af-crl-title">
          {item.title}
          <span className="af-crl-plat">{item.platform}</span>
        </span>
        <span className="af-crl-detail">
          <Link href={standingsHref(item.leagueId)} className="af-crw-link af-crf-league">
            {item.leagueName}
          </Link>
          {' · '}
          {item.detail}
        </span>
      </div>
      <div className="af-crf-acts">
        <Link className="af-crf-go" href={item.action.href}>
          {item.action.label}
        </Link>
        {item.ask ? (
          <button
            type="button"
            className="af-crl-askbtn"
            aria-label={m.askAbout(item.leagueName)}
            title={m.askChimmy}
            onClick={() => askChimmyAboutCareer(item.ask as string, item.leagueId)}
          >
            ✦
          </button>
        ) : null}
      </div>
    </li>
  )
}
