'use client'

import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useMessages } from '@/components/i18n/useMessages'
import { buildHomeToday, buildOffseason, gameChance, likelyResult, rowLock, type HomeGame, type HomeWaiting } from '@/lib/core-app/homeToday'
import type { HomeGlance, GlanceRow } from '@/lib/core-app/homeGlance'
import { activityHref, type ActivityFeed } from '@/lib/core-app/homeActivity'
import type { LeagueListRanks } from '@/lib/core-app/leagueListRank'
import type { LineupFix, WatchGame } from '@/lib/core-app/lineupFixes'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import { homeTodayMessages, outKind } from '@/lib/core-app/messages/homeToday'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { coverSlotLabel } from '@/lib/core-app/lineupCover'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { weeklyCheck } from '@/lib/core-app/homeReview'
import { LeagueMark } from '../LeagueMark'
import { leagueFactText } from '../LeagueRankParts'
import { PlayoffBrackets } from '../PlayoffPositionLabel'
import { useViewerZone } from '../useViewerZone'
import { Arrow } from './HomeMore'
import { useHomeActivity, useRead } from './useHomeActivity'
import './af-home-today.css'

type Copy = typeof homeTodayMessages.en
type Games = Readonly<Record<string, HomeGame>>

/** How many rows a list shows before the rest folds, or before "See all" takes over. */
const FIXES_SHOWN = 4
const LEAGUES_SHOWN = 4

export type HomeTodayProps = {
  glance: HomeGlance
  feed?: ActivityFeed
  nowMs: number
  /** Leagues this home covers. */
  leagueCount: number
  /** This week's games: the lineups to fix first, every league after (page.tsx starts both). */
  fixGames?: Promise<Record<string, HomeGame>>
  games?: Promise<Record<string, HomeGame>>
  ranks?: LeagueListRanks | null
  championshipWeek?: boolean
  watch?: WatchGame | null
  /** The next game any of these leagues has, when nothing is broken. */
  nextLock?: string | null
  /** The last lineups we hold, not today's: `checking` while today's load, false when that check failed. */
  saved?: { at: string; checking: boolean }
  /** The one offer. Drawn only when there is nothing to fix. */
  pro?: ReactNode
}

/**
 * The /core home (owner's approved design, 2026-12-30): one number, one main button, every league once.
 * What it says and in what order is `lib/core-app/homeToday.ts`; this draws it.
 */
export function HomeToday(props: HomeTodayProps) {
  const m = useMessages(homeTodayMessages)
  const savedCopy = useMessages(homeGlanceMessages)
  const { feed, nowMs, saved, ranks } = props
  const [clock, setClock] = useState(nowMs)
  useEffect(() => {
    if (saved) return
    const tick = () => setClock(Date.now())
    tick()
    const timer = window.setInterval(tick, 60_000)
    return () => window.clearInterval(timer)
  }, [saved])
  const now = clock
  const glance = useHomeActivity(props.glance, feed, now) ?? props.glance
  const rows = useMemo(() => [...glance.needs, ...glance.set].flatMap((g) => [g.league, ...g.islands]), [glance])

  const brackets = useContext(PlayoffBrackets)
  const titleGames = useMemo(() => new Set(rows.filter((r) => brackets[r.id] === 'contention').map((r) => r.id)), [brackets, rows])
  const today = buildHomeToday({ glance, leagueCount: props.leagueCount, now, titleGames, ranks })
  const { phase, todo, waiting, fine, over } = today

  const early = useRead(props.fixGames)
  const all = useRead(props.games)
  const games: Games = { ...early, ...all }
  const before = useChanceBefore(todo, games)

  const time = useTimes(m, now)
  const [lead, ...rest] = todo
  // Lineups are fine but something needs an answer: that leads, and the page does not say "All set".
  const next = phase === 'set' ? waiting.find(needsAnswer) : undefined
  const waitingRows = waiting.filter((w) => w !== next)
  // Best chance first, as each number says it. Until they arrive, the list's own order.
  const pct = (r: GlanceRow) => gameChance(games[r.id]).now ?? -1
  const titles = fine.filter((r) => titleGames.has(r.id)).sort((a, b) => pct(b) - pct(a))
  const others = fine.filter((r) => !titleGames.has(r.id))
  // A finished league has no lineup left to check.
  const playing = rows.filter((r) => (r.stage ?? 'season') === 'season' && r.sport === 'NFL' && !over.includes(r))
  const unread = playing.filter((r) => isUnread(r, now)).length
  // Other platforms' lineups are only as fresh as their last sync, so nothing is promised about them.
  const sure = !unread && playing.every((r) => ['sleeper', 'allfantasy'].includes((r.platform ?? 'allfantasy').toLowerCase()))
  const likely = likelyResult(fine, games)
  const withChance = fine.filter((r) => gameChance(games[r.id]).now != null).length
  const withGame = fine.filter((r) => games[r.id]).length

  const heading = phase === 'fix' ? m.toFix(today.count)
    : phase === 'check' ? m.toCheck(today.count)
    : phase === 'offseason' ? m.nextSeason
    : next ? (next.priority.kind === 'draft' ? m.draftLive : m.lineupsSet) : m.allSet
  const nextAt = props.nextLock ? Date.parse(props.nextLock) : NaN
  const sub = phase === 'fix'
    ? [today.lockAt != null ? time.locks(today.lockAt) : null, !waiting.length && !unread && fine.length > 0 ? (sure ? m.othersFine : m.othersSeen)(fine.length) : null].filter(Boolean).join(' ')
    : phase === 'check' ? m.questionable
    : phase === 'offseason' ? m.howToWin
    : [sure ? m.everyStarter : m.starterSeen, nextAt > now ? m.nextLock(time.sentence(nextAt)) : null].filter(Boolean).join(' ')

  const row = (r: GlanceRow) => (
    <LeagueRow key={r.id} row={r} game={games[r.id]} ranks={ranks} over={over.includes(r)} was={before[r.id]} />
  )
  const list = (title: string, items: GlanceRow[], total: number, testId: string, className = '') => items.length > 0 && (
    <section className={`af-td-list ${className}`} data-testid={testId}>
      <div className="af-td-head">
        <h2>{title}</h2>
        {total > items.length && <Link href="/core/leagues" prefetch={false}>{m.seeAll(total)}</Link>}
      </div>
      <ul>{items.map(row)}</ul>
    </section>
  )

  const titleList = list(phase === 'set' ? m.titleChances : m.titles, titles.slice(0, LEAGUES_SHOWN), titles.length, 'home-titles')
  // With title games above it this list is shorter: the screen stays about as long either way.
  const quietRows = [...others, ...over]
  const otherList = list((phase === 'set' && others.length) || unread ? m.otherGames : m.fine,
    quietRows.slice(0, titles.length ? LEAGUES_SHOWN - 1 : LEAGUES_SHOWN + 1), quietRows.length, 'home-glance-set', titles.length ? 'af-td-rest' : '')

  const body = (
      <section className="af-td" data-phase={phase} aria-labelledby="af-td-title" data-testid="home-today">
        <div className="af-td-in">
        <header className="af-td-top">
          <p className="af-td-kicker">
            {saved ? (
              <span role="status" data-checking={saved.checking || undefined} data-testid="home-glance-saved">
                {(saved.checking ? savedCopy.savedChecking : savedCopy.savedUnchecked)(Math.max(0, Math.floor((now - Date.parse(saved.at)) / 60_000)))}
              </span>
            ) : <>{time.date}{props.championshipWeek && titleGames.size > 0 ? `. ${m.championshipWeek}` : ''}</>}
          </p>
          <h1 id="af-td-title" data-set={(phase === 'set' && !next) || undefined}>{heading}</h1>
          {sub && <p className="af-td-sub">{sub}</p>}
          {['fix', 'check', 'set'].includes(phase) && unread > 0 && (
            <p className="af-td-sub">{m.unread(unread)} <Link href="/core/sync" prefetch={false}>{m.refresh}</Link></p>
          )}
        </header>

        <div className="af-td-main">
          {phase === 'fix' && lead && (
            <FixCard row={lead} game={games[lead.id]} title={titleGames.has(lead.id)} now={now} time={time}
              pending={!saved && lead.sport === 'NFL' && early === undefined && all === undefined && props.fixGames !== undefined} />
          )}
          {phase === 'check' && lead && (
            <section className="af-td-card" aria-label={m.fixFirst}>
              <LeagueLine row={lead} title={titleGames.has(lead.id)} />
              <p className="af-td-big">{m.startersMaybe(maybeCount(lead))}</p>
              <Link className="af-td-go" href={lead.href} data-testid="home-glance-primary">{m.checkLineup}</Link>
            </section>
          )}
          {phase === 'offseason' && <Offseason rows={rows} ranks={ranks} />}
          {rest.length > 0 && (
            <Folded limit={FIXES_SHOWN} items={rest.map((r) => (
              <FixRow key={r.id} row={r} game={games[r.id]} title={titleGames.has(r.id)} now={now} time={time} />
            ))} testId="home-glance-needs" />
          )}
          {next && <NextCard item={next} time={time} />}
          {waitingRows.length > 0 && (
            <section className="af-td-list" data-testid="home-waiting">
              <div className="af-td-head"><h2>{waitingRows.some(needsAnswer) ? m.waiting : m.alsoThisWeek}</h2></div>
              <Folded limit={FIXES_SHOWN} items={waitingRows.map((w) => <WaitRow key={w.row.id} item={w} time={time} />)} />
            </section>
          )}
          {phase === 'set' && titleList}
          {phase === 'set' && likely && (
            <p className="af-td-sub">{withChance < withGame ? m.likelyOf(likely.from, likely.to, withChance) : m.likely(likely.from, likely.to)}</p>
          )}
          {phase === 'set' && otherList}
        </div>

        <div className="af-td-side">
          {phase !== 'set' && titleList}
          {phase === 'set' && props.watch && Date.parse(props.watch.startsAt) > now && <Watch game={props.watch} time={time} />}
          {phase === 'offseason'
            ? <AlsoThisWeek rows={rows} fine={others} ranks={ranks}>{others.slice(0, LEAGUES_SHOWN).map(row)}</AlsoThisWeek>
            : phase !== 'set' && otherList}
          {phase === 'set' && !saved && props.pro && <div className="af-td-pro">{props.pro}</div>}
          {phase === 'offseason' && <RunItBack rows={rows} ranks={ranks} />}
        </div>

        </div>
      </section>
  )
  /*
   * ⚠ LINKS WORK, BUTTONS WAIT. While today's lineups are checked this is a Suspense fallback streamed as plain HTML:
   * React does not attach to it, so a button here would look alive and do nothing.
   */
  return saved?.checking ? <fieldset disabled className="af-td-hold">{body}</fieldset> : body
}

/* ── Times ─────────────────────────────────────────────────────────────────────────────────── */

type Times = ReturnType<typeof useTimes>

function useTimes(m: Copy, now: number) {
  const zone = useViewerZone()
  return useMemo(() => {
    const format = (at: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(m.clock, { timeZone: zone, ...options }).format(at)
    const day = (at: number) => format(at, { year: 'numeric', month: 'numeric', day: 'numeric' })
    const hour: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
    const near = (at: number) => at - now < 6 * 86_400_000
    const weekday = (at: number) => format(at, near(at) ? { weekday: 'long' } : { month: 'long', day: 'numeric' })
    const isToday = (at: number) => day(at) === day(now)
    /** With the zone's name, for a sentence: "Sunday at 1:00 PM EST". */
    const named = (at: number) => format(at, { ...hour, timeZoneName: 'short' })
    return {
      date: format(now, { weekday: 'long', month: 'long', day: 'numeric' }),
      /** "1:00 PM" today, "Sunday 1:00 PM" later this week. */
      short: (at: number) => (isToday(at) ? format(at, hour) : `${format(at, near(at) ? { weekday: 'short' } : { month: 'short', day: 'numeric' })} ${format(at, hour)}`),
      sentence: (at: number) => (isToday(at) ? m.todayAt(named(at)) : m.dayAt(weekday(at), named(at))),
      locks: (at: number) => {
        const minutes = Math.max(1, Math.round((at - now) / 60_000))
        return isToday(at) ? m.locksToday(named(at), m.hoursLeft(Math.floor(minutes / 60), minutes % 60)) : m.locksOn(m.dayAt(weekday(at), named(at)))
      },
    }
  }, [m, now, zone])
}

/* ── The lineup to fix first ───────────────────────────────────────────────────────────────── */

function LeagueLine({ row, title, lock }: { row: GlanceRow; title: boolean; lock?: string | null }) {
  const m = useMessages(homeTodayMessages)
  return (
    <p className="af-td-league">
      <Link href={row.href} prefetch={false}>{title ? m.titleGame(row.name) : row.name}</Link>
      {lock && <strong>{m.locks(lock)}</strong>}
    </p>
  )
}

const initials = (name: string) => {
  const words = name.trim().split(/\s+/)
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1]![0] : '')).toUpperCase() || '?'
}

function Person({ name, line, side, sideNote, tone, imageUrl, photoOf }: {
  name: string; line: string; side?: string | null; sideNote?: string; tone: 'bad' | 'good'; imageUrl: string | null; photoOf: string
}) {
  return (
    <div className="af-td-person" data-tone={tone}>
      <span className="af-td-face" aria-hidden="true"><LeagueMark src={imageUrl} letter={initials(photoOf)} className="af-td-photo" /></span>
      <span className="af-td-who"><b>{name}</b><small>{line}</small></span>
      {side && <span className="af-td-fig"><b>{side}</b><small>{sideNote}</small></span>}
    </div>
  )
}

const line = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(', ')

function Swap({ fix }: { fix: LineupFix }) {
  const m = useMessages(homeTodayMessages)
  const { sit, start, slide } = fix
  const kind = outKind(sit?.status ?? '')
  return (
    <>
      {sit ? (
        <Person tone="bad" photoOf={sit.name} name={m.sit(sit.name)} imageUrl={sit.imageUrl}
          line={`${line(sit.position, sit.team)}. ${m.outThisWeek(kind)}`} side={m.outTag(kind)} sideNote={m.starting} />
      ) : (
        <Person tone="bad" photoOf={fix.slot ?? ''} name={m.emptySpot(spotName(fix.slot))} imageUrl={null} line={m.emptyHint} side={m.zero} sideNote={m.projected} />
      )}
      {start ? (
        <Person tone="good" photoOf={start.name} name={m.start(start.name)} imageUrl={start.imageUrl}
          line={`${line(start.position, start.team)}. ${start.points != null ? m.onBench : m.onBenchNoProjection}`} side={start.points != null ? start.points.toFixed(1) : null} sideNote={m.projected} />
      ) : <p className="af-td-note">{fix.benchEmpty ? m.noBench : m.pickOne}</p>}
      {slide && <p className="af-td-note">{m.slideFirst(slide.name, coverSlotLabel(slide.fromSlot), coverSlotLabel(slide.toSlot))}</p>}
      {fix.then?.map((move) => <p key={move.name} className="af-td-note">{m.slideThen(move.name, coverSlotLabel(move.fromSlot), coverSlotLabel(move.toSlot))}</p>)}
    </>
  )
}

export function FixCard({ row, game, title, now, time, pending, sample }: {
  row: GlanceRow; game?: HomeGame; title: boolean; now: number; time?: Times; pending?: boolean
  /** The example shown to someone with no league: nothing in it can be pressed. */
  sample?: boolean
}) {
  const m = useMessages(homeTodayMessages)
  const fixes = row.fixes ?? []
  const lock = rowLock(row, now)
  const chance = gameChance(game, row)
  const offers = row.reasons.find((r) => r.kind === 'trade')
  const freeAgent = fixes.length > 0 && fixes.every((f) => !f.start && f.benchEmpty)
  const outside = row.fixHref && !row.fixHref.startsWith('/') ? row.fixHref : null
  const out = row.reasons.reduce((n, r) => n + (r.kind === 'out' || r.kind === 'empty' ? r.count : 0), 0)
  return (
    <section className="af-td-card af-td-fix" aria-label={sample ? m.sample : m.fixFirst} data-testid={sample ? 'home-sample' : 'home-fix'}>
      <div className="af-td-swap">
        {!sample && <LeagueLine row={row} title={title} lock={lock != null && time ? time.short(lock) : null} />}
        {fixes.length ? fixes.slice(0, 2).map((f, i) => <Swap key={i} fix={f} />) : <p className="af-td-big">{m.startersOut(out)}</p>}
        {fixes.length > 2 && <p className="af-td-note">{m.moreSpots(fixes.length - 2)}</p>}
        {offers?.kind === 'trade' && <p className="af-td-note"><Link href={activityHref('trade', row.id)} prefetch={false}>{m.alsoOffers(offers.count)}</Link></p>}
      </div>
      <div className="af-td-act">
        {chance.now != null ? <Field now={chance.now} after={chance.after} /> : pending ? <div className="af-td-field" data-pending="" aria-hidden="true"><span className="af-td-turf" /></div> : null}
        {!sample && (
          freeAgent ? <Link className="af-td-go" href={activityHref('waiver', row.id)} data-testid="home-glance-primary">{m.findFreeAgent}</Link>
          : outside ? <a className="af-td-go" href={outside} target="_blank" rel="noopener noreferrer" data-testid="home-glance-primary">{m.setIn(platformLabel(row.platform))}</a>
          : <Link className="af-td-go" href={row.fixHref ?? row.href} data-testid="home-glance-primary">{m.setLineup}</Link>
        )}
      </div>
    </section>
  )
}

/** Where you stand on the field: midfield is even, your own end is losing. */
function Field({ now, after }: { now: number; after: number | null }) {
  const m = useMessages(homeTodayMessages)
  const at = (pct: number) => `${Math.min(95, Math.max(5, pct))}%`
  return (
    <div className="af-td-field" role="img" aria-label={after != null ? m.chanceMoves(now, after) : m.chanceIs(now)}>
      <span className="af-td-marks" style={{ gridTemplateColumns: `minmax(max-content, ${at(now)}) minmax(max-content, 1fr)` }}>
        <span>{m.now(now)}</span>
        {after != null && <b>{m.after(after)}</b>}
      </span>
      <span className="af-td-turf">
        {after != null && <i className="af-td-run" style={{ left: at(now), right: `calc(100% - ${at(after)})` }} />}
        <i className="af-td-spot" style={{ left: at(now) }} />
        {after != null && <i className="af-td-ball" style={{ left: at(after) }}><svg viewBox="0 0 24 16" width="24" height="16"><ellipse cx="12" cy="8" rx="12" ry="8" /><path d="M7 8h10M10 5.5v5M14 5.5v5" /></svg></i>}
      </span>
      <span className="af-td-ends"><span>{m.losing}</span><span>{m.even}</span><span>{m.winning}</span></span>
    </div>
  )
}

/* ── Rows ──────────────────────────────────────────────────────────────────────────────────── */

function FixRow({ row, game, title, now, time }: { row: GlanceRow; game?: HomeGame; title: boolean; now: number; time: Times }) {
  const m = useMessages(homeTodayMessages)
  const fixes = row.fixes ?? []
  const first = fixes[0]
  const lock = rowLock(row, now)
  const chance = gameChance(game, row)
  const count = row.reasons.reduce((n, r) => n + (r.kind === 'out' || r.kind === 'empty' ? r.count : 0), 0)
  const what = maybeCount(row) > 0 && count === 0 ? m.startersMaybe(maybeCount(row))
    : fixes.length > 1 ? m.spotsToFix(fixes.length)
    : first?.sit ? m.playerOut(first.sit.name, outKind(first.sit.status))
    : first ? m.emptySpot(spotName(first.slot)) : m.startersOut(count)
  const how = fixes.length > 1
    ? fixes.flatMap((f) => (f.sit ? m.playerOut(f.sit.name, outKind(f.sit.status)) : m.emptySpot(spotName(f.slot)))).slice(0, 2).join('. ')
    : first?.start ? (first.start.points != null ? m.swapGain(first.start.name, first.start.points.toFixed(1)) : m.start(first.start.name))
    : first ? (first.benchEmpty ? m.noBench : m.pickOne) : null
  return (
    <li>
      <Link className="af-td-row" href={row.href} data-league-id={row.id} prefetch={false}>
        <span className="af-td-text">
          <b>{what}</b>
          {how && <span>{how}</span>}
          <small>{[`${title ? m.titleGame(row.name) : row.name}${row.sport && row.sport !== 'NFL' ? `, ${row.sport}` : ''}`, lock != null ? m.locks(time.short(lock)) : null].filter(Boolean).join('. ')}</small>
        </span>
        {chance.now != null && chance.after != null && (
          <span className="af-td-pair" role="img" aria-label={m.chanceShort(chance.now, chance.after)}><span>{chance.now}%</span><b>{chance.after}%</b></span>
        )}
        <Arrow />
      </Link>
    </li>
  )
}

/** "SUPERFLEX", not a platform's "SUPER_FLEX". */
const spotName = (slot: string | null) => (slot ? coverSlotLabel(slot) : null)

const maybeCount = (row: GlanceRow) => row.reasons.reduce((n, r) => n + (r.kind === 'questionable' ? r.count : 0), 0)

const waiverGap = (row: GlanceRow) => row.reasons.find((r) => r.kind === 'waiver')

/** Waiver claims already in are news. Everything else here wants something from you. */
const needsAnswer = ({ row, priority }: HomeWaiting) => priority.kind !== 'waiver' || waiverGap(row) != null

function waitText(m: Copy, time: Times, { row, priority }: HomeWaiting): [what: string, how: string] {
  const gap = waiverGap(row)
  const at = priority.at
  return priority.kind === 'draft' ? [m.drafting, m.draftingHint]
    : priority.kind === 'trade' ? [m.offers(priority.impact), at != null ? m.answerBy(time.sentence(at)) : m.answer]
    : priority.kind === 'waiver' ? (gap?.kind === 'waiver' ? [m.needs(gap.missing.join(', ')), m.needsHint] : [m.claims(priority.impact), at != null ? m.runs(time.sentence(at)) : m.runsSoon])
    : [m.startersMaybe(priority.impact), m.checkHint]
}

/** The one thing to do when every lineup is fine: be at your draft, answer an offer, fill a hole. */
function NextCard({ item, time }: { item: HomeWaiting; time: Times }) {
  const m = useMessages(homeTodayMessages)
  const { row, priority } = item
  const [what, how] = waitText(m, time, item)
  return (
    <section className="af-td-card" data-testid="home-next">
      <p className="af-td-league"><span>{row.name}</span></p>
      <p className="af-td-big">{priority.kind === 'draft' ? how : what}</p>
      {priority.kind !== 'draft' && <p className="af-td-note">{how}</p>}
      <Link className="af-td-go" href={row.href} data-testid="home-glance-primary">
        {priority.kind === 'draft' ? m.goToDraft : priority.kind === 'trade' ? m.seeOffer(priority.impact) : priority.kind === 'waiver' ? m.findFreeAgent : m.checkLineup}
      </Link>
    </section>
  )
}

function WaitRow({ item, time }: { item: HomeWaiting; time: Times }) {
  const m = useMessages(homeTodayMessages)
  const [what, how] = waitText(m, time, item)
  return (
    <li>
      <Link className="af-td-row" href={item.row.href} data-league-id={item.row.id} prefetch={false}>
        <span className="af-td-text"><b>{what}</b><span>{how}</span><small>{item.row.name}</small></span>
        <Arrow />
      </Link>
    </li>
  )
}

function LeagueRow({ row, game, ranks, over, was }: {
  row: GlanceRow; game?: HomeGame; ranks?: LeagueListRanks | null; over: boolean; was?: number
}) {
  const m = useMessages(homeTodayMessages)
  const facts = useMessages(railRowMessages)
  const fact = ranks?.byLeague[row.id]?.fact ?? null
  const { now: pct } = gameChance(over ? undefined : game)
  const place = fact?.kind === 'place' && fact.final ? m.finished(fact.best) : fact ? leagueFactText(fact, facts) : null
  const scores = !over && game?.scored && pct == null ? { you: game.you.score, them: game.them.score } : null
  const under = over ? (row.standing === 'chopped' || row.standing === 'out' ? m.knockedOut : row.stage === 'over' || place ? m.seasonOver : null)
    : game?.opponent ? [m.vs(game.opponent), was != null && pct != null && was < pct ? m.was(was) : null].filter(Boolean).join('. ')
    : row.stage === 'before' ? m.notStarted : [row.sport, platformLabel(row.platform)].filter(Boolean).join(', ')
  const right = pct != null || scores ? null : over ? place
    : row.standing === 'alive' ? m.stillIn : place
  return (
    <li>
      <Link className="af-td-row af-td-row--league" href={row.href} data-league-id={row.id} prefetch={false}>
        <span className="af-td-text"><b>{row.name}</b>{under && <small>{under}</small>}</span>
        {pct != null ? (
          <span className="af-td-chance" role="img" aria-label={m.chance(pct)} data-ahead={pct >= 50 || undefined}><i><i style={{ width: `${pct}%` }} /></i><b>{pct}%</b></span>
        ) : scores ? (
          <span className="af-td-right"><b>{scores.you.toFixed(1)} – {scores.them.toFixed(1)}</b><small>{scores.you > scores.them ? m.ahead : scores.you < scores.them ? m.behind : m.tied}</small></span>
        ) : right ? <span className="af-td-right">{right}</span> : null}
      </Link>
    </li>
  )
}

/** The first rows, then the rest behind one tap. A native fold, so the browser's own search still finds them. */
function Folded({ items, limit, testId }: { items: ReactNode[]; limit: number; testId?: string }) {
  const m = useMessages(homeTodayMessages)
  // Folding a single row costs the same tap as the row.
  const cut = items.length > limit + 1 ? limit : items.length
  return (
    <div className="af-td-rows" data-testid={testId}>
      <ul>{items.slice(0, cut)}</ul>
      {items.length > cut && (
        <details>
          <summary><span className="af-td-closed">{m.showMore(items.length - cut)}</span><span className="af-td-open">{m.showLess}</span></summary>
          <ul>{items.slice(cut)}</ul>
        </details>
      )}
    </div>
  )
}

/* ── Cards ─────────────────────────────────────────────────────────────────────────────────── */

function Watch({ game, time }: { game: WatchGame; time: Times }) {
  const m = useMessages(homeTodayMessages)
  return (
    <section className="af-td-card" data-testid="home-watch">
      <div className="af-td-head"><h2>{m.watchThis}</h2><span>{time.short(Date.parse(game.startsAt))}</span></div>
      <p className="af-td-big">{m.at(game.away, game.home)}</p>
      <p className="af-td-note">{m.inIt(game.players, game.leagues)}</p>
    </section>
  )
}

function Offseason({ rows, ranks }: { rows: readonly GlanceRow[]; ranks?: LeagueListRanks | null }) {
  const m = useMessages(homeTodayMessages)
  const { pick } = buildOffseason(rows, ranks)
  if (!pick) return null
  return (
    <section className="af-td-card" data-testid="home-offseason">
      <p className="af-td-league"><span>{m.rookieDraft(pick.row.name)}</span></p>
      <p className="af-td-big">{m.bestPick(pick.pick.round, pick.pick.slot)}</p>
      <p className="af-td-note">{m.pickBody(pick.pick.season)}</p>
      <Link className="af-td-go" href={`/core/draft-hq?league=${encodeURIComponent(pick.row.id)}`} data-testid="home-glance-primary">{m.seePicks}</Link>
    </section>
  )
}

function AlsoThisWeek({ rows, fine, ranks, children }: { rows: readonly GlanceRow[]; fine: readonly GlanceRow[]; ranks?: LeagueListRanks | null; children: ReactNode }) {
  const m = useMessages(homeTodayMessages)
  const { titles, finishes } = buildOffseason(rows, ranks)
  if (!fine.length && !finishes) return null
  return (
    <section className="af-td-list" data-testid="home-also">
      <div className="af-td-head"><h2>{m.alsoThisWeek}</h2></div>
      <ul>
        {children}
        {finishes > 0 && (
          <li>
            <Link className="af-td-row" href="/core/career" prefetch={false}>
              <span className="af-td-text"><b>{m.yourSeason}</b><small>{m.titlesWon(titles, finishes)}</small></span>
              <Arrow />
            </Link>
          </li>
        )}
      </ul>
    </section>
  )
}

function RunItBack({ rows, ranks }: { rows: readonly GlanceRow[]; ranks?: LeagueListRanks | null }) {
  const m = useMessages(homeTodayMessages)
  const [league] = buildOffseason(rows, ranks).renew
  const key = league ? `af-home-renew:${league.id}` : null
  const [hidden, setHidden] = useState(true)
  useEffect(() => {
    try { setHidden(!key || window.localStorage.getItem(key) === '1') } catch { setHidden(!key) }
  }, [key])
  if (!league || hidden) return null
  return (
    <section className="af-td-card af-td-ask" data-testid="home-renew">
      <h2>{m.runBack}</h2>
      <p className="af-td-note">{m.runBackBody(league.name)}</p>
      <div className="af-td-choices">
        <Link className="af-td-second" href={`/core/commissioner?league=${encodeURIComponent(league.id)}`}>{m.renew}</Link>
        <button type="button" onClick={() => {
          setHidden(true)
          try { if (key) window.localStorage.setItem(key, '1') } catch { /* It comes back next visit. */ }
        }}>{m.notNow}</button>
      </div>
    </section>
  )
}

/* ── Memory ────────────────────────────────────────────────────────────────────────────────── */

/** Sleeper lineups carry when they were read. One we have not read in a day cannot be called fine. */
function isUnread(row: GlanceRow, now: number): boolean {
  if ((row.platform ?? '').toLowerCase() !== 'sleeper') return false
  const check = weeklyCheck(row, now)
  return !check || check.stale
}

const CHANCE_KEY = 'af-home-chance'

/**
 * The chance each lineup had while it was broken, kept on this device, so that once it is fixed the row can say
 * "Was 45%". Forgotten when the league's next week starts.
 */
function useChanceBefore(todo: readonly GlanceRow[], games: Games): Record<string, number> {
  const [kept, setKept] = useState<Record<string, { week: number; pct: number }>>({})
  useEffect(() => {
    try { setKept(JSON.parse(window.localStorage.getItem(CHANCE_KEY) ?? '{}')) } catch { /* Nothing kept. */ }
  }, [])
  const broken = todo.flatMap((r) => {
    const pct = gameChance(games[r.id]).now
    return pct != null && r.fixes?.length ? [[r.id, { week: games[r.id]!.week, pct }] as const] : []
  })
  const seen = JSON.stringify(broken)
  useEffect(() => {
    const entries = JSON.parse(seen) as typeof broken
    if (!entries.length) return
    try {
      const old = JSON.parse(window.localStorage.getItem(CHANCE_KEY) ?? '{}') as typeof kept
      // The first number of the week stays: a second fix must not hide what the first one gained.
      const next = { ...Object.fromEntries(Object.entries(old).slice(-200)), ...Object.fromEntries(entries.filter(([id, v]) => old[id]?.week !== v.week)) }
      window.localStorage.setItem(CHANCE_KEY, JSON.stringify(next))
    } catch { /* Private mode: the row just does not say it. */ }
  }, [seen])
  return Object.fromEntries(Object.entries(kept).flatMap(([id, v]) => (v && games[id]?.week === v.week ? [[id, v.pct]] : [])))
}
