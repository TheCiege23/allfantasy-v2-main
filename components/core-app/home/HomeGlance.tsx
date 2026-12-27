'use client'

import { ProgressPill, useLeagueProgress } from '@/components/core-app/LeagueProgress'
import '@/components/core-app/home/af-core-overview.css'

import { LeagueNavigation, leagueScope } from '../LeagueScopeChips'
import { clearLeagueFilters } from '@/lib/core-app/leagueView'
import { matchesPlayoffFilter } from '@/lib/core-app/playoffFilter'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { SavedLeagueViews } from '../SavedLeagueViews'
import { useLeagueView } from '../useLeagueView'
import Link from 'next/link'
import { OptionalInfo } from '../OptionalInfo'
import { CoreNavIcon } from '../CoreNavIcon'
import { COMMS_OPEN_EVENT } from '../comms/commsEvents'
import { Fragment, Suspense, use, useContext, useEffect, useState, type ReactNode } from 'react'
import { useHomeActivity } from './useHomeActivity'
import { BriefContext, activityReason } from './BriefActions'
import type { ActivityFeed } from '@/lib/core-app/homeActivity'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import { formatLabelText } from '@/lib/core-app/dashboard3aCopy'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { LeagueMark } from '@/components/core-app/LeagueMark'
import { PlayoffBracketLabel, PlayoffBrackets, PlayoffPositions } from '@/components/core-app/PlayoffPositionLabel'
import { CommissionerBadge } from '@/components/core-app/CommissionerBadge'
import type { GlanceGroup, GlanceReason, GlanceRow, HomeGlance as HomeGlanceData } from '@/lib/core-app/homeGlance'
import '@/components/core-app/home/af-home-glance.css'
import './home-coverage.css'
import { HomeAccess } from './HomeAccess'
import { HomeReviewContext, WeeklyCoverage, LineupStamp } from './HomeReview'

function StreakPill({ days }: { days: number | Promise<number | null> }) {
  const m = useMessages(homeGlanceMessages)
  const count = typeof days === 'number' ? days : use(days)
  if (count == null || count <= 0) return null
  return (
    <span className="af-hgl-streak">
      <span aria-hidden="true">●</span> {m.streak(count)}
    </span>
  )
}

/**
 * The top of the /core home (owner, 2026-12-03, the approved v1 mockup): how many leagues need you,
 * the first action, score summary, discovery links and every league — "Needs you" first, "All set" after. Built by
 * `buildHomeGlance` (lib/core-app/homeGlance.ts) from the summary the home already reads.
 *
 * ⚠ NO WEEK LABEL, on purpose — the summary's `weekLabel` names the next game in ANY sport, so a mostly
 * NFL portfolio read "NHL WK 7" (measured 2026-11-12; see HeadlineCard's note). The top bar carries it.
 */
export function HomeGlance({
  glance: base,
  feed,
  nowMs,
  leagueCount,
  streakDays,
  briefing,
  viewerId,
  saved,
}: {
  /**
   * Set when these are the last lineups we hold, not today's (`openHomePortfolio`): `checking` while
   * today's load, false when that check failed. The kicker says which, and how old they are.
   */
  saved?: { at: string; checking: boolean }
  viewerId?: string | null
  briefing?: ReactNode
  glance: HomeGlanceData
  feed?: ActivityFeed
  nowMs?: number
  /** Leagues in scope — zero says "bring in your first league" instead of "every league is set". */
  leagueCount: number
  /** The daily check-in streak, when its section is on and the read succeeded. */
  streakDays: number | null | Promise<number | null>
}) {
  const m = useMessages(homeGlanceMessages)
  const large = leagueCount > 10
  const [clock, setClock] = useState(nowMs)
  useEffect(() => {
    if (!feed) return
    const tick = () => setClock(Date.now())
    tick()
    const timer = window.setInterval(tick, 60_000)
    return () => window.clearInterval(timer)
  }, [feed])
  const now = clock ?? nowMs ?? 0
  const glance = useHomeActivity(base, feed, now) ?? base
  const { needs, set, needCount, primary, firstReason } = glance
  const kickoff = firstReason?.kickoff == null ? null : new Intl.DateTimeFormat(m.clockLocale, {
    weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
  }).format(firstReason.kickoff)
  const reason = !firstReason ? null : firstReason.kind === 'lineup'
    ? m.lineupImpact(firstReason.impact) + ' ' + (kickoff ? m.nextGame(kickoff) : m.noGame)
    : firstReason.kind === 'draft' ? m.draftImpact
    : firstReason.kind === 'check' ? m.checkImpact
    : activityReason(firstReason, m, firstReason.kind === 'waiver' && needs[0] != null &&
      [needs[0].league, ...needs[0].islands].some(row => row.href === primary?.href && row.reasons.some(r => r.kind === 'waiver')))
  const rows = [...needs, ...set].flatMap(({ league, islands }) => [league, ...islands])
  const runsLeague = rows.some((row) => row.isCommissioner)
  // Keep urgent account-wide actions visible. Only narrow the two league lists below them.
  const { favorites, live } = useContext(LeagueNavigation)
  const brackets = useContext(PlayoffBrackets)
  const positions = useContext(PlayoffPositions)
  const labels = useMessages(railRowMessages)
  const { view, chooseView, update } = useLeagueView(viewerId)
  const focused = large && !view.full
  const scope = leagueScope(view, favorites)
  const rail = (view.rail === 'commissioner' && !runsLeague) || (view.rail === 'live' && !live.size) ? 'all' : view.rail
  const filtering = scope.active || rail !== 'all' || view.playoffs !== 'all'
  function visible(groups: GlanceGroup[]) {
    if (!filtering) return groups
    return groups.flatMap(group => {
      const [league, ...islands] = [group.league, ...group.islands].filter(row =>
        scope.matches(row) && (rail !== 'commissioner' || row.isCommissioner) &&
        (rail !== 'live' || live.has(row.id)) && matchesPlayoffFilter(view.playoffs, positions[row.id], brackets[row.id]))
      return league ? [{ league, islands }] : []
    })
  }
  const visibleNeeds = visible(needs)
  const visibleSet = rail === 'needs' ? [] : visible(set)
  const matches = [...visibleNeeds, ...visibleSet].flatMap(group => [group.league, ...group.islands])
  const shown = matches.length
  // A Survivor family can include quiet siblings. Count only rows with their own alerts.
  const inView = matches.filter(row => row.reasons.length > 0).length
  const outside = filtering && primary && !matches.some(row => row.href === primary.href && row.reasons.length > 0)
  const scores = rows.map((row) => row.score)
    .filter((score) => score !== null && score !== undefined)
  const ahead = scores.filter((score) => score.you > score.opponent).length
  const tied = scores.filter(score => score.you === score.opponent).length
  const behind = scores.length - ahead - tied
  const destinations = [
    ['live', '/core/live', m.live, m.liveHint],
    ['players', '/core/players', m.players, m.playersHint],
    leagueCount ? ['portfolio', '/core/portfolio', m.portfolio, m.portfolioHint] as const
      : ['my-leagues', '/find-league', m.find, m.findHint] as const,
    leagueCount ? ['career', '/core/career', m.career, m.careerHint] as const
      : ['draft-hq', '/core/draft-hq', m.draft, m.draftHint] as const,
  ] as const
  const title = needCount > 0 ? m.needYou(needCount) : leagueCount === 0 ? m.noLeaguesTitle : m.allSetTitle
  const extras = (
    <>
      {leagueCount > 0 ? <BriefContext.Provider value={{ glance, now }}>{briefing}</BriefContext.Provider> : null}
      <nav className="af-hgl-explore" aria-label={m.explore}>
        {destinations.map(([icon, href, label, hint]) => (
          <Link href={href} key={href} data-core-nav="">
            <CoreNavIcon navKey={icon} size={21} />
            <b>{label}</b>
            <span>{hint}</span>
          </Link>
        ))}
      </nav>
    </>
  )
  const commissionerLink = runsLeague && (
    <Link className="af-hgl-commissioner" href="/core/commissioner">
      <CoreNavIcon navKey="commissioner" />
      <b>{m.commissioner}</b>{' '}
      <span>{m.runLeagues} →</span>
    </Link>
  )
  const sub = leagueCount === 0 ? m.noLeaguesSub : null
  const savedMinutes = saved ? Math.max(0, Math.floor((now - Date.parse(saved.at)) / 60_000)) : 0
  const body = (
    <HomeReviewContext.Provider value={{ rows: matches, now }}>
    <section className="af-hgl" aria-labelledby="af-hgl-title" data-testid="home-glance" data-focus={focused || undefined}>
      {viewerId && rows.length > 0 && <SavedLeagueViews key={viewerId} view={view} update={update}
        commissioner={rows.filter(row => row.isCommissioner).length} needs={rowCount(needs)}
        contenders={rows.filter(row => matchesPlayoffFilter('active', null, brackets[row.id])).length} />}
      {large && (
        <div className="af-hgl-view" role="group" aria-label={m.homeView}>
          <button type="button" aria-pressed={focused} onClick={() => chooseView(false)}>{m.focusView}</button>
          <button type="button" aria-pressed={!focused} onClick={() => chooseView(true)}>{m.fullView}</button>
          <Link href="/core/leagues">{m.manage} · {leagueCount} ↗</Link>
        </div>
      )}
      <OptionalInfo
        storageKey={`af-home-summary:${viewerId ?? 'local'}`}
        fallback={
          <div className="af-hgl-compact">
            <h1 id="af-hgl-title">{m.headquarters}</h1>
            <Link href={leagueCount ? '/core/leagues' : '/import'}>{leagueCount ? m.manage : m.createOrImport} →</Link>
          </div>
        }
      >
        <header className="af-hgl-head">
          <div className="af-hgl-kicker">
            {/* In the scope line's place, so nothing moves when the checked lineups land. */}
            {saved ? (
              <span className="af-hgl-saved" role="status" data-checking={saved.checking || undefined} data-testid="home-glance-saved">
                {saved.checking ? m.savedChecking(savedMinutes) : m.savedUnchecked(savedMinutes)}
              </span>
            ) : <span>{rows.length ? m.teamScope(rows.length) : m.headquarters}</span>}
            {streakDays != null ? (
              <Suspense fallback={null}><StreakPill days={streakDays} /></Suspense>
            ) : null}
          </div>
          <h1 id="af-hgl-title" className="af-hgl-title">{title}</h1>
          {sub ? <p className="af-hgl-sub">{sub}</p> : null}
          {reason && primary && (
            <p className="af-hgl-sub af-hgl-priority"><b>{outside ? m.outsideView : m.firstUp}</b> {reason}</p>
          )}
          <div className="af-hgl-actions">
            {primary ? (
              <Link href={primary.href} className="af-hgl-primary" data-testid="home-glance-primary">
                {/* At most two lines, however long the league's name — the button never takes over a small screen. */}
                <span>
                  {primary.kind === 'lineup'
                    ? m.fixLineupIn(primary.leagueName)
                    : primary.kind === 'check'
                      ? m.checkLineupIn(primary.leagueName)
                      : primary.kind === 'trade' ? m.tradeIn(primary.leagueName)
                      : primary.kind === 'waiver' ? m.waiverIn(primary.leagueName) : m.goToDraftIn(primary.leagueName)}
                </span>
              </Link>
            ) : leagueCount === 0 ? (
              <Link href="/import" className="af-hgl-primary" data-testid="home-glance-primary">
                {m.createOrImport}
              </Link>
            ) : null}
            <button type="button" className="af-hgl-chimmy"
              onClick={() => window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'chimmy' } }))}>
              <CoreNavIcon navKey="chimmy" size={20} /> {m.ask}
            </button>
          </div>
          {leagueCount > 0 && (!large || scores.length > 0) && (
            <div className="af-hgl-totals">
              {!large && <Link href="/core/leagues">{m.manage} <span aria-hidden>↗</span></Link>}
              {scores.length > 0 && (
                <div className="home-scores">
                  <b>{m.scoreCoverage(scores.length, rows.length)}</b>
                  <div className="home-score-bar" aria-hidden="true">
                    <i style={{ flex: ahead }} /><i style={{ flex: tied }} /><i style={{ flex: behind }} />
                  </div>
                  <div className="home-score-key">
                    <span>{m.ahead} {ahead}</span><span>{m.tied} {tied}</span><span>{m.behind} {behind}</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </header>
      </OptionalInfo>
      {viewerId ? (
        <HomeAccess key={'access:' + viewerId} runIds={rows.filter(row => row.isCommissioner).map(row => row.id)}>
          {commissionerLink}
        </HomeAccess>
      ) : commissionerLink}
      {!focused && extras}
      {filtering && <div className="af-hgl-view">
        <div className="home-match-count" role="status">
          <b>{rail === 'commissioner' ? m.runFilter : labels.filterGroupAria} · {m.matching(shown, rows.length)}</b>
          {!shown && <span>{m.noMatches}</span>}
          {needCount > 0 && shown < rows.length && (
            <>
              <span>{m.inView(inView)} · {m.outsideCount(needCount - inView)}</span>
              <div className="home-alert-bar" aria-hidden="true">
                <i style={{ flex: inView }} /><i style={{ flex: needCount - inView }} />
              </div>
            </>
          )}
        </div>
        <button type="button" onClick={() => update(clearLeagueFilters)}>{labels.filterLabel('all')}</button>
      </div>}
      <WeeklyCoverage />
      {visibleNeeds.length > 0 ? (
        <GlanceList title={m.needsYouList} count={rowCount(visibleNeeds)} groups={visibleNeeds} testId="home-glance-needs" limit={focused ? 3 : NEEDS_SHOWN} />
      ) : null}
      {visibleSet.length > 0 ? (
        <GlanceList
          title={m.allSetList}
          count={rowCount(visibleSet)}
          groups={visibleSet}
          testId="home-glance-set"
          link={{ href: '/import', label: m.createOrImport }}
          folded={focused ? 'always' : true}
        />
      ) : null}
      {focused && (
        <details className="af-hgl-tools">
          <summary>{briefing ? m.moreTools : m.explore}</summary>
          {extras}
        </details>
      )}
    </section>
    </HomeReviewContext.Provider>
  )
  /*
   * ⚠ LINKS WORK, BUTTONS WAIT. While the check runs this is a Suspense fallback streamed as plain
   * HTML: React does not attach to it, so a button here would look alive and do nothing. A disabled
   * fieldset turns every button off with no script, and leaves the links (the lineup to fix) alone.
   */
  return saved?.checking ? <fieldset disabled className="af-hgl-hold">{body}</fieldset> : body
}

/**
 * How many "Needs you" rows show before the rest fold away (2026-12-14 audit). A 94-league account
 * rendered every league inline — 23 "Needs you" rows and 71 "All set" rows, a 9,272px home on desktop —
 * repeating the Leagues directory a tap away. The most urgent rows lead (the list is already sorted);
 * the remainder stays in the DOM inside a native <details>, so find-in-page and screen readers still
 * reach every league, and no row is dropped.
 */
const NEEDS_SHOWN = 5
/** In full view, avoid folding a single row: "Show 1 more" costs the same tap as the row itself. */
const FOLD_AT = 7

function rowCount(groups: GlanceGroup[]): number {
  return groups.reduce((n, g) => n + 1 + g.islands.length, 0)
}

/** Split at a league boundary, so an Exile Island row always stays under its main league. */
function splitGroups(groups: GlanceGroup[], limit: number): [GlanceGroup[], GlanceGroup[]] {
  if (limit === NEEDS_SHOWN && rowCount(groups) < FOLD_AT) return [groups, []]
  const shown: GlanceGroup[] = []
  let rows = 0
  for (const group of groups) {
    if (rows >= limit) break
    shown.push(group)
    rows += 1 + group.islands.length
  }
  return [shown, groups.slice(shown.length)]
}

function GlanceRows({ groups, className = 'af-hgl-list' }: { groups: GlanceGroup[]; className?: string }) {
  return (
    <ul className={className}>
      {groups.map(({ league, islands }) => (
        <Fragment key={league.id}>
          <li><GlanceRowView row={league} /></li>
          {islands.map((island) => (
            <li key={island.id} data-exile="true"><GlanceRowView row={island} /></li>
          ))}
        </Fragment>
      ))}
    </ul>
  )
}

function GlanceList({
  title,
  count,
  groups,
  testId,
  link,
  limit,
  folded = false,
}: {
  title: string
  count: number
  groups: GlanceGroup[]
  testId: string
  link?: { href: string; label: string }
  /** Show this many rows, then fold the rest behind "Show all". */
  limit?: number
  /** Fold the whole list behind its heading — for rows that need nothing ("All set"). */
  folded?: boolean | 'always'
}) {
  const m = useMessages(homeGlanceMessages)
  const linkEl = link ? <Link href={link.href} className="af-hgl-block-link">{link.label}</Link> : null
  if (folded === 'always' || (folded && rowCount(groups) >= FOLD_AT)) {
    return (
      <details className="af-hgl-block af-hgl-fold" data-testid={testId}>
        <summary className="af-hgl-block-head">
          <h2>
            {title} <span>{count}</span>
          </h2>
          <span className="af-hgl-fold-hint">
            <span className="af-hgl-when-closed">{m.showAll}</span>
            <span className="af-hgl-when-open">{m.showFewer}</span>
            <i aria-hidden="true">›</i>
          </span>
        </summary>
        <GlanceRows groups={groups} />
        {linkEl ? <div className="af-hgl-fold-foot">{linkEl}</div> : null}
      </details>
    )
  }
  const [shown, rest] = limit ? splitGroups(groups, limit) : [groups, []]
  return (
    <div className="af-hgl-block" data-testid={testId}>
      <div className="af-hgl-block-head">
        <h2>
          {title} <span>{count}</span>
        </h2>
        {linkEl}
      </div>
      <GlanceRows groups={shown} className={rest.length ? 'af-hgl-list af-hgl-list--head' : 'af-hgl-list'} />
      {rest.length ? (
        <details className="af-hgl-more">
          <summary>
            <span className="af-hgl-when-closed">{m.showMore(rowCount(rest))}</span>
            <span className="af-hgl-when-open">{m.showFewer}</span>
            <i aria-hidden="true">›</i>
          </summary>
          <GlanceRows groups={rest} className="af-hgl-list af-hgl-list--tail" />
        </details>
      ) : null}
    </div>
  )
}

/** One colour per meaning, as on /leagues: red = act now, cyan = drafting, amber = check. */
function pillTone(r: GlanceReason): 'bad' | 'warn' | 'info' {
  return r.kind === 'drafting' ? 'info' : r.kind === 'questionable' || r.kind === 'trade' || r.kind === 'claims' ? 'warn' : 'bad'
}

function reasonTone(reasons: GlanceReason[]): 'bad' | 'warn' | 'info' | null {
  const tones = reasons.map(pillTone)
  return tones.includes('bad') ? 'bad' : tones.includes('info') ? 'info' : tones.includes('warn') ? 'warn' : null
}

function GlanceRowView({ row }: { row: GlanceRow }) {
  const resolved = useLeagueProgress(row.id)
  // A week badge belongs beside the name but does not replace standings or a bracket label.
  const result = resolved?.state === 'active' && resolved.label.startsWith('Week ') ? undefined : resolved
  const preDraft = result?.label === 'Pre-Draft'
  const compact = preDraft || result && ['bye', 'out', 'won', 'advanced'].includes(result.state)
  const bracket = useContext(PlayoffBrackets)[row.id]
  const m = useMessages(homeGlanceMessages)
  const { language } = useOptionalLanguage()
  const reasons = preDraft ? row.reasons.filter(r => r.kind === 'trade' || r.kind === 'claims') : row.reasons
  const tone = reasonTone(reasons)
  const name = row.island ? m.exileIsland : row.name
  const meta = [
    row.sport,
    // "Sleeper", "ESPN", "AllFantasy" — never the raw key.
    platformLabel(row.platform),
    row.formatLabel ? formatLabelText(row.formatLabel, language) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const reasonText = (r: GlanceReason) =>
    r.kind === 'out'
      ? m.startersOut(r.count)
      : r.kind === 'empty'
        ? m.emptySlots(r.count)
        : r.kind === 'questionable'
          ? m.startersQuestionable(r.count)
          : r.kind === 'trade' ? m.offers(r.count)
          : r.kind === 'claims' ? m.claims(r.count)
          : r.kind === 'waiver' ? m.waiverGap(r.missing.join(', ')) : m.drafting
  return (
    <Link href={row.href} className="af-hgl-row" data-tone={tone ?? undefined} data-league-id={row.id} aria-label={row.island ? `${m.exileIsland} · ${row.name}` : undefined}>
      <span className="af-hgl-mark" aria-hidden="true">
        <LeagueMark src={row.imageUrl} letter={Array.from(row.name.trim() || 'L')[0]!} className="af-hgl-mark-img" />
      </span>
      <span className="af-hgl-body">
        <b>
          {/* The name gives way, never the badge: a long name ends in "…" and the C stays on screen. */}
          <span className="af-hgl-name">{name}</span>
          <ProgressPill value={resolved} />
          {row.isCommissioner ? <CommissionerBadge /> : null}
        </b>
        {meta ? <em>{meta}</em> : null}
        {!compact && <LineupStamp row={row} />}
        {!result && bracket && !row.island ? <PlayoffBracketLabel status={bracket} /> : null}
        {reasons.length > 0 ? (
          <span className="af-hgl-reasons">
            {reasons.map((r) => (
              <span key={r.kind} className="af-hgl-reason" data-tone={pillTone(r)}>
                {reasonText(r)}
              </span>
            ))}
          </span>
        ) : !result && row.standing ? (
          <span className="af-hgl-reasons">
            <span className="af-hgl-reason" data-tone={row.standing === 'alive' ? 'good' : 'muted'}>
              {m[row.standing]}
            </span>
          </span>
        ) : null}
      </span>
      {!compact && row.score ? (
        <span className="af-hgl-score" data-winning={row.score.you > row.score.opponent ? 'true' : 'false'}>
          <strong>
            {row.score.you.toFixed(1)}–{row.score.opponent.toFixed(1)}
          </strong>
          <small>{m.vs(row.score.opponentName)}</small>
        </span>
      ) : (
        <span className="af-hgl-arrow" aria-hidden="true">›</span>
      )}
    </Link>
  )
}

/**
 * "Around your leagues" (owner, 2026-12-03): every other home card, one tap away. A plain <details>,
 * so its cards still render and stream while it is closed, and the browser's find-in-page opens it.
 */
export function HomeAround({ children }: { children: ReactNode }) {
  const m = useMessages(homeGlanceMessages)
  return (
    <details className="af-hgl-around" data-testid="home-around">
      <summary>
        <b>{m.aroundTitle}</b>
        <span>{m.aroundSub}</span>
        <i aria-hidden="true">›</i>
      </summary>
      {children}
    </details>
  )
}
