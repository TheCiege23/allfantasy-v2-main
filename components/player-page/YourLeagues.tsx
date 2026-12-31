'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { CoreDepthLock, FreeUntilNote } from '@/components/core-app/CoreDepthLock'
import { focusOnMount, SwapNow } from '@/components/core-app/player-finder/SwapNow'
import type { CoreDepthAccess } from '@/lib/core-app/coreDepthAccess'
import { messagesFor } from '@/lib/i18n/messages'
import { playerPageMessages, type PlayerPageMessages } from '@/lib/i18n/player-page-copy'
import type { LeagueAdvice, YourLeagueRow, YourLeagues as View } from '@/lib/player-page/yourLeagues'

/**
 * His place in the visitor's own leagues, right under the answer: one line of advice and at most one button for
 * each league, the ones that need something first. The rules are in lib/player-page/yourLeagues.ts.
 *
 * ⚠ NO "ASK CHIMMY" HERE. That button opens the chat drawer, and the drawer lives in the /core shell, not on this
 * page, so the one the old league screen brought along did nothing when it was pressed. The Player Finder has it.
 */

/** More than this many leagues, or other managers' leagues, start folded. */
const SHOWN = 4

const PLACE = { start: 'placeStart', bench: 'placeBench', ir: 'placeIr', taxi: 'placeTaxi' } as const

export function adviceText(advice: LeagueAdvice, team: boolean, m: PlayerPageMessages): string {
  switch (advice.kind) {
    case 'takeOut':
      return m.adviceTakeOut(team, advice.start)
    case 'takeOutNobody':
      return m.adviceNobody(team)
    case 'pickUp':
      return m.advicePickUp(team, advice.name)
    case 'startOther':
      return m.adviceStartOther(advice.start, advice.gain)
    case 'startHim':
      return m.adviceStartHim(team, advice.over, advice.gain, advice.ifPlays)
    case 'offIr':
      return m.adviceOffIr
    case 'keepReady':
      return m.adviceKeepReady(advice.start)
    case 'keepAlone':
      return m.adviceKeepAlone
    case 'keep':
      return m.adviceKeep(team)
    case 'stayBench':
      return m.adviceStayBench(team)
    case 'stayIr':
      return m.adviceStayIr
    case 'started':
      return m.adviceStarted(team)
    case 'locked':
      return m.adviceLocked(advice.until)
    case 'partnerStarted':
      return m.advicePartnerStarted(advice.name)
    case 'bestBall':
      return m.adviceBestBall
    case 'taxi':
      return m.adviceTaxi
    case 'noCompare':
      return m.adviceNoCompare
  }
}

function linkLabel(row: YourLeagueRow, m: PlayerPageMessages): string {
  const { link, advice } = row
  if (!link) return ''
  if (link.opens === 'add' && advice?.kind === 'pickUp') return m.addPlayer(advice.name, link.platform)
  if (link.opens === 'league') return m.openLeague(link.platform)
  return row.act ? m.fixLineup(link.platform) : m.openLineup(link.platform)
}

const home = (leagueId: string) => `/core?league=${encodeURIComponent(leagueId)}`

function Meta({ row, m }: { row: YourLeagueRow; m: PlayerPageMessages }) {
  return <>{[row.platform, m[PLACE[row.place]], row.idle ? m.noGameHere(row.idle) : row.points ? m.pointsHere(row.points) : null].filter(Boolean).join(' · ')}</>
}

/** A league with nothing to do: the whole row opens it. */
function QuietRow({ row, team, m }: { row: YourLeagueRow; team: boolean; m: PlayerPageMessages }) {
  return (
    <li>
      <Link href={home(row.leagueId)} className="af-pp-row" prefetch={false}>
        <span className="af-pp-league-text">
          <span className="af-pp-row-name">{row.leagueName}</span>
          <span className="af-pp-league-meta">
            <Meta row={row} m={m} />
          </span>
          {row.advice ? <span className="af-pp-row-say">{adviceText(row.advice, team, m)}</span> : null}
          {row.doubt ? <span className="af-pp-doubt">{m.adviceDoubt(row.doubt)}</span> : null}
        </span>
      </Link>
    </li>
  )
}

/** A swap saved on this page: what was said, and the swap it answers. */
type Saved = { text: string; swap: string }

function LeagueRow({
  row,
  team,
  main,
  m,
  saved,
  onSaved,
}: {
  row: YourLeagueRow
  team: boolean
  main: boolean
  m: PlayerPageMessages
  saved: Saved | undefined
  onSaved: (saved: Saved) => void
}) {
  const router = useRouter()
  const swapKey = row.swap ? `${row.swap.startId}>${row.swap.benchId}` : ''
  // The page still shows the old lineup until it is read again, so the button just used must not come back with it.
  const settled = saved !== undefined && (row.swap === null || saved.swap === swapKey)
  const label = linkLabel(row, m)
  return (
    <li className="af-pp-league" data-tone={row.act ? (row.advice?.kind.startsWith('takeOut') || row.advice?.kind === 'pickUp' ? 'bad' : 'warn') : undefined} data-main={main} data-testid="your-league">
      <Link href={home(row.leagueId)} className="af-pp-league-name" prefetch={false}>
        {row.leagueName}
      </Link>
      <p className="af-pp-league-meta">
        <Meta row={row} m={m} />
      </p>
      {saved ? (
        <p ref={focusOnMount} className="af-swapnow-done" role="status" tabIndex={-1}>
          {saved.text}
        </p>
      ) : null}
      {!settled && row.advice ? <p className="af-pp-league-say">{adviceText(row.advice, team, m)}</p> : null}
      {!settled && row.doubt ? <p className="af-pp-doubt">{m.adviceDoubt(row.doubt)}</p> : null}
      {settled ? null : row.swap ? (
        <SwapNow
          key={swapKey}
          leagueId={row.leagueId}
          rosterId={row.swap.rosterId}
          startId={row.swap.startId}
          benchId={row.swap.benchId}
          onSaved={(text) => {
            onSaved({ text, swap: swapKey })
            router.refresh()
          }}
          onStale={() => router.refresh()}
        />
      ) : row.link ? (
        <a
          href={row.link.href}
          className="af-pp-act"
          data-main={main}
          // Two leagues on one platform have the same words on their buttons, so a screen reader hears which is which.
          aria-label={m.inLeague(label, row.leagueName)}
          {...(row.link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        >
          {label}
        </a>
      ) : null}
    </li>
  )
}

export function YourLeagues({
  view,
  name,
  team,
  lang,
  path,
  depthAccess,
}: {
  view: View
  name: string
  /** A football defense: a club, not a man. */
  team: boolean
  lang: 'en' | 'es'
  /** This page's own address, for "Try again". */
  path: string
  depthAccess: CoreDepthAccess | null
}) {
  const m = messagesFor(playerPageMessages, lang)
  const [all, setAll] = useState(false)
  const [saved, setSaved] = useState<Record<string, Saved>>({})

  if (view.state !== 'ready') {
    return (
      <section className="af-pp-card" aria-labelledby="af-pp-mine" data-testid="your-leagues">
        <h2 id="af-pp-mine">{m.leaguesTitle}</h2>
        <div className="af-pp-body">
          <p>{view.state === 'unread' ? m.leaguesUnread : view.state === 'none' ? m.leaguesNone : m.leaguesNoMatch(name)}</p>
          {view.state === 'unread' ? (
            // A plain link: the page has to be read again from the start, not from what the router kept.
            <a href={path} className="af-pp-act" data-main="true">
              {m.leaguesRetry}
            </a>
          ) : view.state === 'none' ? (
            <Link href="/import" className="af-pp-act" data-main="true">
              {m.leaguesAdd}
            </Link>
          ) : null}
        </div>
      </section>
    )
  }

  const { rows, others, unread, of } = view
  const shown = all ? rows : rows.slice(0, SHOWN)
  const first = rows.findIndex((r) => r.act)
  return (
    <section className="af-pp-card" aria-labelledby="af-pp-mine" data-testid="your-leagues">
      <h2 id="af-pp-mine">{rows.length > 0 ? m.leaguesOn(rows.length, of) : m.leaguesOff(of, unread.length > 0)}</h2>
      {rows.length > 0 && view.quiet ? <p className="af-pp-note">{m.leaguesQuiet}</p> : null}
      {rows.length === 0 && view.maybeFree ? (
        <div className="af-pp-body">
          <Link href={view.finderHref} className="af-pp-act" data-main="true">
            {m.seeFree(team)}
          </Link>
        </div>
      ) : null}

      {rows.length > 0 ? (
        <ul className="af-pp-rows">
          {shown.map((row, i) =>
            row.act || row.link || saved[row.leagueId] ? (
              <LeagueRow
                key={row.leagueId}
                row={row}
                team={team}
                main={i === first}
                m={m}
                saved={saved[row.leagueId]}
                onSaved={(done) => setSaved((before) => ({ ...before, [row.leagueId]: done }))}
              />
            ) : (
              <QuietRow key={row.leagueId} row={row} team={team} m={m} />
            ),
          )}
        </ul>
      ) : null}
      {shown.length < rows.length ? (
        <button type="button" className="af-pp-rest" onClick={() => setAll(true)}>
          {m.leaguesShowAll(rows.length)}
        </button>
      ) : null}

      {depthAccess && view.locked ? (
        <div className="af-pp-lock">
          <CoreDepthLock access={depthAccess} what={m.lockedSubject} example={m.lockedExample} lang={lang} />
        </div>
      ) : depthAccess?.preLaunchFree ? (
        <div className="af-pp-lock">
          <FreeUntilNote access={depthAccess} lang={lang} />
        </div>
      ) : null}

      {others.length > 0 ? (
        <details className="af-pp-fold" open={rows.length === 0 && others.length <= SHOWN}>
          <summary>{m.othersTitle(others.length)}</summary>
          <ul className="af-pp-rows">
            {others.map((o) => (
              <li key={o.leagueId} className="af-pp-other">
                <span className="af-pp-league-text">
                  <span className="af-pp-other-name">{o.leagueName}</span>
                  <span className="af-pp-league-meta">{m.ownerHas(o.owner)}</span>
                </span>
                <Link href={o.href} className="af-pp-act" prefetch={false} aria-label={m.inLeague(m.tradeFor(team), o.leagueName)}>
                  {m.tradeFor(team)}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {unread.length > 0 ? <p className="af-pp-note">{m.notChecked(unread.slice(0, 3).join(', '), Math.max(0, unread.length - 3))}</p> : null}
    </section>
  )
}
