import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { PublishLeagueTask } from '@/components/core-app/RoleOverview'
import CoreTradeRefresh from '@/components/core-app/CoreTradeRefresh'
import { Suspense, type ComponentProps, type ReactNode } from 'react'
import CoreCardBoundary from '@/components/core-app/CoreCardBoundary'
import { HomeTradeEvaluatorCard } from '@/components/core-app/home/HomeTradeEvaluatorCard'
import type { StripLeague } from '@/components/core-app/screens/TradeLeagueStrip'
import { CardFreshness } from '@/components/core-app/home/CardFreshness'
import { DecisionQueue } from '@/components/core-app/home/DecisionQueue'
import { HomeActivity, HomePrefetch } from '@/components/core-app/home/HomeClientEffects'
import { freshnessStamp, leagueDataStamp, type CardFreshnessStamp } from '@/lib/core-app/cardFreshness'
import { rankDecisions } from '@/lib/core-app/decisionQueue'
import type { HomeCardOrder } from '@/lib/core-app/homeCardOrder'
import { hiddenHomeCards, type HomeSectionId } from '@/lib/core-app/homeSections'
import { homePrefetchTargets } from '@/lib/core-app/homePrefetchTargets'
import { HomeCustomizeLink, HomeLoading, HomeReadFailure, HomeScopeEmpty, HomeScopeNote } from '@/components/core-app/home/HomePanels'
import { ChimmyBriefing } from './ChimmyBriefing'
import type { HomeTitleOdds } from '@/lib/core-app/homeTitleOdds'
import type { ActivityFeed } from '@/lib/core-app/homeActivity'
import { HomeFoot, HomeTools } from '@/components/core-app/home/HomeMore'
import { HomeToday } from '@/components/core-app/home/HomeToday'
import type { HomeGame } from '@/lib/core-app/homeToday'
import type { LeagueListRanks } from '@/lib/core-app/leagueListRank'
import { buildHomeGlance } from '@/lib/core-app/homeGlance'
import Dashboard3A, {
  Dash3ACareer,
  Dash3AChimmy,
  Dash3AExposure,
  Dash3AFollowing,
  Dash3AMatchups,
  Dash3APortfolioChart,
  Dash3AReceipts,
  Dash3ARivals,
  Dash3ARoutine,
} from '@/components/core-app/screens/Dashboard3A'
import { connectedLeagueCount } from '@/lib/core-app/connectedLeagueCount'
import { Dash3ATriage, type TriageBookRow } from '@/components/core-app/screens/Dash3ATriage'
import { Dash34Carryover, Dash34Coverage } from '@/components/core-app/screens/Dash34Carryover'
import { DashDraftsBand } from '@/components/core-app/screens/DashDraftsBand'
import { DashGameDayBand } from '@/components/core-app/screens/DashGameDayBand'
import { DashScheduleBand } from '@/components/core-app/screens/DashScheduleBand'
import { DashSinceLastVisit } from '@/components/core-app/screens/DashSinceLastVisit'
import { DashTradeBand } from '@/components/core-app/screens/DashTradeBand'
import { DashUserOs } from '@/components/core-app/screens/DashUserOs'
import type { Dash34Result } from '@/lib/core-app/dash34'
import type { CoreDepthAccess } from '@/lib/core-app/coreDepthAccess'
import type { StreakSummary } from '@/lib/core-app/dailyStreak'
import type { PortfolioSummaryMeta, SavedHomePortfolio } from '@/lib/core-app/homePortfolioSummary'
import { platformCountsOf } from '@/components/core-app/screens/dash3aPortfolio'
import { HomeSeasonPulse } from '@/components/core-app/home/HomeSeasonPulse'
import { HomeCommishCard } from '@/components/core-app/home/HomeCommishCard'
import { buildSeasonPulse, foldInjuredStarters, type PulseLeague } from '@/lib/core-app/homeGuide'
import type { CommissionerOverviewData } from '@/lib/core-app/commissionerOverview'
import { HomeFormatGuide } from '@/components/core-app/home/HomeFormatGuide'
import { HomePlatformCalendar, type CalendarDisplayRow } from '@/components/core-app/home/HomePlatformCalendar'
import type { FormatCount } from '@/lib/core-app/homeFormats'

const homeCalendarMessages = defineMessages({
  en: {
    disclosure: "League calendars and formats",
  },
  es: {
    disclosure: "Calendarios y formatos de liga",
  },
})

/**
 * The /core home, one streamed card at a time.
 *
 * WHY. The home used to await every one of its reads before rendering anything: the cross-league
 * summary, then a current-week read, then thirteen reads together, then the "since your last visit"
 * brief, win probabilities, drafts and the tab badges — each in line behind the last. The whole
 * home arrived when its SLOWEST read finished, so a slow receipts query held back the injury triage
 * and a cold matchup pricing held back your career card.
 *
 * Now `page.tsx` STARTS every read and hands the promises here (`HomeLoads`). Each card waits only
 * for the reads it shows, behind its own Suspense boundary and its own error boundary, and streams
 * in the moment those land. The layout is `Dashboard3A`'s, unchanged: its cards render through
 * slots in the same places.
 *
 * ⚠ ONE READ, SHARED — NEVER A READ PER CARD. `dash34` feeds eight cards directly (triage, carryover,
 * issues, matchups, Chimmy, the portfolio chart, my leagues, coverage) and three more through reads
 * that chain on it (routine, the Decision OS card, the tab badges); they all await the SAME promise,
 * so it is fetched once, exactly as before.
 *
 * ⚠ SLICES ACROSS THE CLIENT BOUNDARY, NOT THE SUMMARY. `Dashboard3A`'s cards are client components,
 * so their props are serialized into the page. Each gets only what it shows — the ranked league list,
 * the total, pre-computed platform counts — never the whole summary (every league, the injury book),
 * which would otherwise be sent once per card.
 *
 * ⚠ THE "COULD NOT READ YOUR LEAGUES" RULE SURVIVES, CARD BY CARD. When `dash34` failed, the home
 * used to be replaced by one honest panel, because its cards would otherwise claim "no leagues" or
 * "nothing is waiting on you" about data we never read. Now every card that depends on `dash34`
 * renders NOTHING without it, and the decision queue (card `issues`, the first on the page) shows
 * that same panel. Cards with their own reads (career, rivals, exposure, the bands) still render:
 * they were never about `dash34`, and a failed summary is no reason to hide a correct career record.
 *
 * 2026-09-16 — the general view's brief, in one place:
 *   - the decision queue leads the page (`DecisionQueue`, `lib/core-app/decisionQueue.ts`);
 *   - the page covers the leagues the scope switcher names (`HomeScopeInfo`, `lib/core-app/homeScope.ts`);
 *   - every major card says how old its data is (`CardFreshness`, `lib/core-app/cardFreshness.ts`);
 *   - the bands and columns follow the viewer's order (`lib/core-app/homeCardOrder.ts`);
 *   - likely destinations are prewarmed (`HomeClientEffects`), and the queue's "show more" survives
 *     Back (`homeViewState.ts`). The scroll position already does — see HomeClientEffects' header.
 */

export type HomeLoads = ActivityFeed & {
  titleOdds?: Promise<HomeTitleOdds[]>
  /** This week's games in the leagues whose lineup needs fixing, read first so their chances arrive first. Never rejects. */
  fixGames?: Promise<Record<string, HomeGame>>
  /**
   * The loader's own result — it carries `weekLabel` and `valueBasis` beyond the screens' `Dash34Data`.
   * `summary` is present when it was served from the per-user portfolio summary
   * (lib/core-app/homePortfolioSummary.ts) rather than joined for this render.
   */
  dash34: Promise<(Dash34Result & { summary?: PortfolioSummaryMeta }) | null>
  /**
   * The last portfolio we hold, for the headline to show while `dash34` checks today's lineups
   * (`openHomePortfolio`). Never rejects; null when there is none. Absent on a filtered home, which
   * has no stored portfolio. ⚠ For the headline only: nothing may count, store or act on it.
   */
  saved?: Promise<SavedHomePortfolio | null>
  issues: Promise<ComponentProps<typeof DecisionQueue>['issues']>
  career: Promise<ComponentProps<typeof Dash3ACareer>['career']>
  week: Promise<ComponentProps<typeof Dash3AMatchups>['week']>
  winProb: Promise<Record<string, number>>
  exposure: Promise<ComponentProps<typeof Dash3AExposure>['exposure']>
  rivals: Promise<ComponentProps<typeof Dash3ARivals>['rivals']>
  following: Promise<ComponentProps<typeof Dash3AFollowing>['following']>
  receipts: Promise<ComponentProps<typeof Dash3AReceipts>['receipts']>
  /**
   * The /core/decisions lock (AF Pro, AF Supreme — `decision_history`) for the Receipts card's link to
   * the full log (2026-11-28). Absent or null: the plain link; the screen still draws its own lock.
   */
  decisionLogDepth?: Promise<CoreDepthAccess | null>
  routine: Promise<ComponentProps<typeof Dash3ARoutine>['routine']>
  userOs: Promise<{
    snapshot: ComponentProps<typeof DashUserOs>['snapshot']
    league: { id: string; name: string } | null
  }>
  schedule: Promise<ComponentProps<typeof DashScheduleBand>['board']>
  strip: Promise<ComponentProps<typeof DashGameDayBand>['strip']>
  plays: Promise<ComponentProps<typeof DashGameDayBand>['plays']>
  regularSeason: Promise<ComponentProps<typeof DashGameDayBand>['regularSeasonUnderway']>
  trades: Promise<ComponentProps<typeof DashTradeBand>['trades']>
  /** AF Pro's trade depth — gates the band's "why this grade" line. Null when it could not be read. */
  tradeDepth: Promise<CoreDepthAccess | null>
  /**
   * AF Pro's player depth — gates the triage card's best-free-agent button and its Questionable
   * game-time calls (2026-10-17). Absent or null when it could not be read: the card fails OPEN.
   */
  playerDepth?: Promise<CoreDepthAccess | null>
  /** The daily check-in streak (lib/core-app/dailyStreakStore.ts). Null when it could not be read. */
  streak: Promise<StreakSummary | null>
  brief: Promise<ComponentProps<typeof DashSinceLastVisit>['brief']>
  drafts: Promise<ComponentProps<typeof DashDraftsBand>['data']>
  /**
   * Your standing in every league in view (2026-11-12) — the season pulse card. Absent or null hides
   * the card: a failed read is not "no games yet".
   */
  standings?: Promise<PulseLeague[] | null>
  /**
   * The Commissioner Hub's overview over the leagues you run (2026-11-12). Absent or null — not a
   * commissioner, the section hidden, or a failed read — hides the card.
   */
  commish?: Promise<CommissionerOverviewData | null>
  /** The format guide's counts (lib/core-app/homeFormats.ts). Absent or null hides the card. */
  formats?: Promise<FormatCount[] | null>
  /** The platform calendar's rows (lib/core-app/platformCalendar.ts). Absent or null hides the card. */
  calendar?: Promise<CalendarDisplayRow[] | null>
}

/**
 * Every read already settled, empty — for a home that has nothing to read (a scope matching no
 * league). Each value is the one its own loader falls back to on failure, so every card handles it.
 */
export function emptyHomeLoads(): HomeLoads {
  const none = <T,>(value: T) => Promise.resolve(value)
  return {
    dash34: none(null),
    issues: none([]),
    career: none(null),
    week: none(null),
    winProb: none({}),
    exposure: none(null),
    rivals: none(null),
    following: none(null),
    receipts: none(null),
    routine: none(null),
    userOs: none({ snapshot: null, league: null }),
    schedule: none(null),
    strip: none(null) as HomeLoads['strip'],
    plays: none([]) as HomeLoads['plays'],
    regularSeason: none(false),
    trades: none([]) as HomeLoads['trades'],
    tradeDepth: none(null),
    streak: none(null),
    brief: none(null),
    drafts: none(null),
    standings: none(null),
    commish: none(null),
    formats: none(null),
    calendar: none(null),
  }
}

/** The render-failure boundaries' names (the `af.card` tag on a reported card failure). */
export type HomeCardName =
  | 'headline'
  | 'season-pulse'
  | 'commish'
  | 'calendar'
  | 'formats'
  | 'since-last-visit'
  | 'game-day'
  | 'drafts'
  | 'triage'
  | 'trade-band'
  | 'carryover'
  | 'user-os'
  | 'schedule'
  | 'trade-evaluator'
  | 'routine'
  | 'issues'
  | 'streak'
  | 'matchups'
  | 'chimmy'
  | 'career'
  | 'rivals'
  | 'portfolio-chart'
  | 'exposure'
  | 'following'
  | 'receipts'
  | 'leagues'
  | 'coverage'

/** Holds a card's place while it streams, so the cards around it do not jump when it lands. */
function CardSkeleton({ height }: { height: number }) {
  return <div className="af-sk-block" aria-hidden="true" style={{ height, borderRadius: 14, marginBottom: 12 }} />
}

/**
 * What the home knows before any card streams: which leagues it covers, and when their data was
 * last read. Built once in `page.tsx`.
 */
export type HomeScopeInfo = {
  /** "All leagues", "NFL leagues"… */
  label: string
  /** The scope's URL value, or 'all' — keys the remembered disclosures. */
  key: string
  scoped: boolean
  /** Leagues in scope, and in the whole portfolio. */
  count: number
  /** Only played leagues in this Home scope, never the account-wide commissioner total. */
  managed?: number
  total: number
}

/** What the headline shows beside the league summary. Read by the shell already, or after every card (`games`). */
export type HomeExtras = {
  /**
   * Every league's game this week, from the rail's own read. ⚠ Never put it in `HomeLoads`: that read waits for every
   * one of those (railAfterCards.ts), so it would wait for itself.
   */
  games?: Promise<Record<string, HomeGame>>
  /** Where each league stands, and the next pick (leagueListRank.ts). */
  ranks?: LeagueListRanks | null
  championshipWeek?: boolean
}

/** Collection success time, distinct from the report date on each player. */
function injuriesAt(data: Dash34Result | null): string | null {
  return data?.injuryCheckedAt ?? null
}

/**
 * "Summary updated 2m ago" — only when the queue was served from the stored portfolio summary. A
 * summary built for this very render is not worth a line. One served past its TTL while it rebuilds
 * (`last-known`) is marked stale, whatever its age: its rows may already be out of date.
 */
function summaryStamp(data: { summary?: PortfolioSummaryMeta } | null, now: Date): CardFreshnessStamp | null {
  const meta = data?.summary
  if (!meta || meta.source === 'live') return null
  return { ...freshnessStamp('Summary', meta.builtAt, now, { parts: { kind: 'summary' } }), stale: meta.source === 'last-known' }
}

/**
 * Whether the injury report (`Dash3ATriage`, "Starters in doubt") will draw an injured starter — only
 * then may the queue's per-league injury rows fold into one row pointing at it. A summary pointing at
 * nothing is worse than the rows it replaced.
 */
function injuryReportRenders(data: Dash34Result): boolean {
  const book = (data.book ?? []) as unknown as TriageBookRow[]
  return book.some((p) => (p.startingIn ?? 0) > 0)
}

function Stamps({ stamps }: { stamps: CardFreshnessStamp[] }) {
  return <CardFreshness stamps={stamps} />
}

/* ── The cards. Each awaits only what it shows. ───────────────────────────────────────────── */

/**
 * The decision queue — the home's first card. Also decides what to prewarm, because the queue is
 * what the reader is most likely to act on (lib/core-app/homePrefetchTargets.ts).
 */
function activityFeed(loads: HomeLoads): ActivityFeed {
  const { pendingOffers, nativeActivity, waiverWindows } = loads
  return { pendingOffers, nativeActivity, waiverWindows }
}

async function DecisionsCard({
  feed,
  dash34,
  issues,
  trades,
  now,
  scope,
  rostersStamp,
  prefetch,
  injuryReportOn,
}: Pick<HomeLoads, 'dash34' | 'issues' | 'trades'> & {
  feed: ActivityFeed
  now: Date
  scope: HomeScopeInfo
  rostersStamp: CardFreshnessStamp
  prefetch: { unreadNotifications: number; gameDayActive: boolean }
  /** The injury report section is switched on — its rows then fold into one (homeGuide.ts). */
  injuryReportOn: boolean
}) {
  const [data, raw] = await Promise.all([dash34, issues])
  const eliminated = new Set((data?.allLeagues ?? data?.leagues ?? []).filter(l => l.survival?.eliminated).map(l => l.id))
  const active = raw.filter(issue => !issue.leagueId || !eliminated.has(issue.leagueId))
  const list = data ? foldInjuredStarters(active, injuryReportOn && injuryReportRenders(data)) : active
  if (!data) {
    // The panel that used to replace the whole home when this read failed — see the header. Its
    // words are said in the reader's language by a client panel (HomePanels.tsx).
    return <HomeReadFailure />
  }
  return (
    <DecisionQueue
      feed={feed}
      base={buildHomeGlance(data.allLeagues ?? data.leagues ?? [], now.getTime())}
      issues={list}
      // The headline above says the count; the queue does not say it a second time.
      showCount={false}
      noLeagues={scope.total === 0}
      scopeLabel={scope.label}
      scopeKey={scope.key}
      nowIso={now.toISOString()}
      freshness={
        <Stamps
          stamps={[
            rostersStamp,
            freshnessStamp('Injury feed checked', injuriesAt(data), now, { staleRule: 'injuries', parts: { kind: 'injuries' } }),
            ...(summaryStamp(data, now) ? [summaryStamp(data, now)!] : []),
          ]}
        />
      }
    >
      {/*
        Streamed on its own: the trade scan is the slowest read on the home, and prewarming is idle
        work that must never hold the queue back. Renders nothing visible.
      */}
      <Suspense fallback={null}>
        <PrefetchTargets decisions={rankDecisions(list)} trades={trades} prefetch={prefetch} />
      </Suspense>
    </DecisionQueue>
  )
}

async function PrefetchTargets({
  decisions,
  trades,
  prefetch,
}: {
  decisions: ReturnType<typeof rankDecisions>
  trades: HomeLoads['trades']
  prefetch: { unreadNotifications: number; gameDayActive: boolean }
}) {
  const recent = await trades.catch(() => [])
  const targets = homePrefetchTargets({
    decisions,
    unreadNotifications: prefetch.unreadNotifications,
    gameDayActive: prefetch.gameDayActive,
    hasRecentTrades: Array.isArray(recent) && recent.length > 0,
  })
  return <HomePrefetch targets={targets} />
}

async function SinceLastVisitCard({ brief, now }: { brief: HomeLoads['brief']; now: Date }) {
  return <DashSinceLastVisit brief={await brief} now={now} />
}

async function GameDayCard({
  strip,
  plays,
  regularSeason,
  now,
}: Pick<HomeLoads, 'strip' | 'plays' | 'regularSeason'> & { now: Date }) {
  const [stripData, playFeed, underway] = await Promise.all([strip, plays, regularSeason])
  return <DashGameDayBand strip={stripData} plays={playFeed} now={now} regularSeasonUnderway={underway} />
}

async function DraftsCard({ drafts, now }: { drafts: HomeLoads['drafts']; now: Date }) {
  return <DashDraftsBand data={await drafts} now={now} />
}

async function TriageCard({ dash34, playerDepth, now }: { dash34: HomeLoads['dash34']; playerDepth?: HomeLoads['playerDepth']; now: Date }) {
  const [data, depth] = await Promise.all([dash34, (playerDepth ?? Promise.resolve(null)).catch(() => null)])
  if (!data) return null
  return (
    <Dash3ATriage
      book={(data.book ?? null) as unknown as TriageBookRow[] | null}
      now={now}
      pro={depth ? { unlocked: depth.unlocked, upgradePath: depth.upgradePath } : null}
      valueBasis={data.valueBasis ?? null}
      depthAlerts={data.depthAlerts ?? []}
      freshness={
        <Stamps stamps={[freshnessStamp('Injury feed checked', injuriesAt(data), now, { staleRule: 'injuries', parts: { kind: 'injuries' } })]} />
      }
    />
  )
}

/**
 * The home itself (owner's approved design, 2026-12-30): one number, one main button, and every league once. Built from
 * `allLeagues`, every league in scope (lib/core-app/homeGlance.ts), and drawn by HomeToday.tsx.
 *
 * ⚠ IT CARRIES THE "COULD NOT READ YOUR LEAGUES" PANEL. The decision queue used to, and it sits inside "More" now, so
 * without this the top of a failed home would say nothing at all, or worse, "All set".
 */
async function GlanceCard({
  loads,
  scope,
  now,
  extras,
  upgrade,
  onDrawn,
}: {
  loads: HomeLoads
  scope: HomeScopeInfo
  now: Date
  extras: HomeExtras
  upgrade?: ReactNode
  /** The other cards' reads wait for this (lib/core-app/headlineFirst.ts). */
  onDrawn?: () => void
}) {
  // Only the league summary gates the headline. Everything else streams into it.
  const data = await loads.dash34.catch(() => null)
  onDrawn?.()
  if (!data) {
    // The check failed. Lineups we already showed stay, marked unchecked, rather than vanish.
    const kept = await savedGlance({ saved: loads.saved, scope, now, checking: false, extras })
    return kept ?? <HomeReadFailure />
  }
  return (
    <HomeToday
      feed={activityFeed(loads)}
      nowMs={now.getTime()}
      glance={buildHomeGlance(data.allLeagues ?? data.leagues ?? [], now.getTime())}
      leagueCount={scope.count}
      fixGames={loads.fixGames}
      games={extras.games}
      ranks={extras.ranks}
      championshipWeek={extras.championshipWeek}
      watch={data.watch}
      nextLock={data.firstLock?.countdownTo ?? null}
      pro={upgrade}
    />
  )
}

/** First in the fold: Chimmy's briefing, the streak, the shortcuts, what the plan includes, and when lineups were read. */
async function ToolsCard({ loads, viewerId, now, language, isHidden, showStreak }: {
  loads: HomeLoads
  viewerId?: string | null
  now: Date
  language: string
  isHidden: (key: string) => boolean
  showStreak: boolean
}) {
  const data = await loads.dash34.catch(() => null)
  if (!data) return null
  const leagues = data.allLeagues ?? data.leagues ?? []
  return (
    <HomeTools
      viewerId={viewerId}
      feed={activityFeed(loads)}
      nowMs={now.getTime()}
      glance={buildHomeGlance(leagues, now.getTime())}
      briefing={
        <ChimmyBriefing
          loads={loads}
          names={new Map(leagues.filter(l => !l.survival?.eliminated).map(l => [l.id, l.name]))}
          now={now}
          language={language}
          isHidden={isHidden}
        />
      }
      streakDays={showStreak ? loads.streak.then(value => value?.current ?? null).catch(() => null) : null}
    />
  )
}

/** The headline drawn from the last portfolio we hold, or null when there is none to draw. */
async function savedGlance({
  saved,
  scope,
  now,
  checking,
  extras,
}: {
  saved: HomeLoads['saved']
  scope: HomeScopeInfo
  now: Date
  checking: boolean
  extras: HomeExtras
}): Promise<ReactNode> {
  const record = await (saved ?? Promise.resolve(null)).catch(() => null)
  if (!record) return null
  return (
    <HomeToday
      nowMs={now.getTime()}
      glance={buildHomeGlance(record.data.allLeagues ?? [], now.getTime())}
      leagueCount={scope.count}
      ranks={extras.ranks}
      championshipWeek={extras.championshipWeek}
      saved={{ at: record.savedAt, checking }}
    />
  )
}

/**
 * What the top of the home shows while today's lineups are checked: the last ones we hold, dated
 * (owner, 2026-12-27). It is the headline's Suspense FALLBACK, so the checked headline replaces it in
 * place the moment it lands, on the same visit, and a headline that is ready at once never shows it.
 */
async function SavedGlanceCard({
  pending,
  onDrawn,
  ...props
}: Omit<Parameters<typeof savedGlance>[0], 'checking'> & { pending: ReactNode; onDrawn?: () => void }) {
  const drawn = await savedGlance({ ...props, checking: true })
  if (drawn) onDrawn?.()
  return drawn ?? pending
}

/** "How your season is going" — HomeSeasonPulse.tsx. Renders nothing when the read failed or is empty. */
async function SeasonPulseCard({ standings }: { standings: HomeLoads['standings'] }) {
  const rows = await (standings ?? Promise.resolve(null)).catch(() => null)
  if (!rows || rows.length === 0) return null
  return <HomeSeasonPulse pulse={buildSeasonPulse(rows)} />
}

/**
 * "Leagues you run" — HomeCommishCard.tsx. Only the slice it draws crosses to the client: the hub's
 * headline figures and its worst three tasks.
 */
async function CommishCard({ commish }: { commish: HomeLoads['commish'] }) {
  const data = await (commish ?? Promise.resolve(null)).catch(() => null)
  if (!data || data.runCount === 0) return null
  return (
    <>
      {data.queue.slice(0, 1).map(({ id, leagueId, leagueName, title, severity, action }) => (
        <PublishLeagueTask key={id} task={{ leagueId, leagueName, title, severity, action }} />
      ))}
      <HomeCommishCard
        runCount={data.runCount}
        stats={data.stats.map((s) => ({ value: s.value, label: s.label, tone: s.tone }))}
        risks={data.queue.slice(0, 3).map((q) => ({
          id: q.id,
          severity: q.severity,
          title: q.title,
          detail: q.detail,
          leagueName: q.leagueName,
          action: q.action,
        }))}
        partial={data.partial}
        // Null when no in-season league's activity was read — "not measured", never "everyone active".
        ladder={
          (data.ladderLeagues ?? 0) > 0
            ? (data.ladder ?? [])
            : data.activityChecked > 0
              ? 'off-season'
              : null
        }
      />
    </>
  )
}

/** "When things happen" — HomePlatformCalendar.tsx. The next kickoff is the summary's first lineup lock. */
async function CalendarCard({ calendar, dash34 }: { calendar: HomeLoads['calendar']; dash34: HomeLoads['dash34'] }) {
  const [rows, data] = await Promise.all([(calendar ?? Promise.resolve(null)).catch(() => null), dash34.catch(() => null)])
  if (!rows) return null
  return <HomePlatformCalendar rows={rows} nextKickoffIso={data?.firstLock?.countdownTo ?? null} />
}

/** "Your league formats" — HomeFormatGuide.tsx. Renders nothing when the read failed or found no league. */
async function FormatsCard({ formats }: { formats: HomeLoads['formats'] }) {
  const counts = await (formats ?? Promise.resolve(null)).catch(() => null)
  if (!counts || counts.length === 0) return null
  return <HomeFormatGuide formats={counts} />
}

async function TradeBandCard({ trades, tradeDepth, now }: { trades: HomeLoads['trades']; tradeDepth: HomeLoads['tradeDepth']; now: Date }) {
  const [rows, depth] = await Promise.all([trades, tradeDepth.catch(() => null)])
  return <><CoreTradeRefresh /><DashTradeBand trades={rows} now={now} depth={depth} /></>
}

async function CarryoverCard({ dash34 }: { dash34: HomeLoads['dash34'] }) {
  return <Dash34Carryover data={await dash34} />
}

async function UserOsCard({ userOs }: { userOs: HomeLoads['userOs'] }) {
  const { snapshot, league } = await userOs
  return <DashUserOs snapshot={snapshot} leagueId={league?.id ?? null} leagueName={league?.name ?? null} />
}

async function ScheduleCard({ schedule, syncLabel }: { schedule: HomeLoads['schedule']; syncLabel: string | null }) {
  return <DashScheduleBand board={await schedule} syncLabel={syncLabel} />
}

async function RoutineCard({ routine }: { routine: HomeLoads['routine'] }) {
  return <Dash3ARoutine routine={await routine} />
}

async function MatchupsCard({
  dash34,
  week,
  winProb,
  now,
}: Pick<HomeLoads, 'dash34' | 'week' | 'winProb'> & { now: Date }) {
  const [data, weekAll, probabilities] = await Promise.all([dash34, week, winProb])
  if (!data) return null
  return (
    <Dash3AMatchups
      leagues={data.leagues ?? []}
      week={weekAll}
      winProb={probabilities}
      weekLabel={data.weekLabel ?? null}
      freshness={
        <Stamps stamps={[freshnessStamp('Scores', weekAll?.scoresAt ?? null, now, { missing: 'none-yet', parts: { kind: 'scores' } })]} />
      }
    />
  )
}

async function ChimmyCard({ dash34, issues }: Pick<HomeLoads, 'dash34' | 'issues'>) {
  const [data, list] = await Promise.all([dash34, issues])
  if (!data) return null
  return <Dash3AChimmy openCount={list.length} leagueCount={connectedLeagueCount(data)} />
}

/*
 * The cards below are all built from what the league syncs wrote — rosters, weekly results, league
 * history — so they carry the same "League data" stamp: the newest sync among the leagues in view.
 */
type LeagueStamp = { leagueStamp: CardFreshnessStamp }

async function CareerCard({ career, leagueStamp }: { career: HomeLoads['career'] } & LeagueStamp) {
  return <Dash3ACareer career={await career} freshness={<Stamps stamps={[leagueStamp]} />} />
}

async function RivalsCard({ rivals, leagueStamp }: { rivals: HomeLoads['rivals'] } & LeagueStamp) {
  return <Dash3ARivals rivals={await rivals} freshness={<Stamps stamps={[leagueStamp]} />} />
}

async function PortfolioChartCard({
  dash34,
  leagueStamp,
  scope,
}: { dash34: HomeLoads['dash34']; scope: HomeScopeInfo } & LeagueStamp) {
  const data = await dash34
  if (!data) return null
  return (
    <Dash3APortfolioChart
      platformCounts={platformCountsOf(data.allLeagues ?? data.leagues ?? [])}
      // The chart counts what the summary read — on a filtered home, only the leagues in view.
      subtitle={scope.scoped ? `${scope.label} in Core` : undefined}
      freshness={<Stamps stamps={[leagueStamp]} />}
    />
  )
}

async function ExposureCard({ exposure, leagueStamp }: { exposure: HomeLoads['exposure'] } & LeagueStamp) {
  return <Dash3AExposure exposure={await exposure} freshness={<Stamps stamps={[leagueStamp]} />} />
}

async function FollowingCardSlot({ following }: { following: HomeLoads['following'] }) {
  return <Dash3AFollowing following={await following} />
}

async function ReceiptsCardSlot({ receipts, decisionLogDepth }: { receipts: HomeLoads['receipts']; decisionLogDepth?: HomeLoads['decisionLogDepth'] }) {
  const [data, depth] = await Promise.all([receipts, (decisionLogDepth ?? Promise.resolve(null)).catch(() => null)])
  return <Dash3AReceipts receipts={data} fullLog={depth ? { unlocked: depth.unlocked, planName: depth.planName } : null} />
}

async function CoverageCard({ dash34 }: { dash34: HomeLoads['dash34'] }) {
  return <Dash34Coverage data={await dash34} />
}

/* ── The home ─────────────────────────────────────────────────────────────────────────────── */

/** A filtered home says so above everything, with the way back to every league (HomePanels.tsx). */
function ScopeNote({ scope }: { scope: HomeScopeInfo }) {
  return <HomeScopeNote label={scope.label} count={scope.count} total={scope.total} />
}

export function CoreHomeCards({
  loads,
  now,
  language = 'en',
  resetKey,
  planName,
  commissionerCount,
  syncLabel,
  scope,
  leagueData,
  order,
  prefetch,
  lead,
  upgrade,
  hiddenSections,
  pinnedSections,
  tradeLeagues,
  viewerId,
  extras = {},
  start,
  onHeadline,
}: {
  loads: HomeLoads
  /** Called as the headline is drawn, saved or checked: the other cards' reads start then (lib/core-app/headlineFirst.ts). */
  onHeadline?: () => void
  extras?: HomeExtras
  /** The whole home for someone with no league (HomeStart.tsx). */
  start?: ReactNode
  now: Date
  language?: string
  /** The URL key the screen's error boundary uses — a card's failure clears on navigation too. */
  resetKey: string
  planName: string | null
  commissionerCount: number
  /** "synced 4m ago" when fresh; null when stale or unknown. */
  syncLabel: string | null
  scope: HomeScopeInfo
  /**
   * The "League data" stamp's inputs, over the syncable leagues in scope: the OLDEST sync, and how
   * many have never synced at all. See `leagueDataStamp` (lib/core-app/cardFreshness.ts).
   */
  leagueData: { oldestAt: string | null; neverSynced: number; syncable: number; paused?: number }
  /** Per-viewer card order — lib/core-app/homeCardOrder.ts. */
  order: HomeCardOrder
  /** What the prewarm needs beyond the queue itself. */
  prefetch: { unreadNotifications: number; gameDayActive: boolean }
  /**
   * Rendered above everything, in the all-leagues view — the "connect your league" card for someone
   * whose team we do not know yet (ConnectLeagueCard). It renders nothing for everyone else.
   */
  lead?: ReactNode
  /**
   * The ONE upgrade ask (HomeUpgradeAsk), drawn only on a day with nothing to fix — or nothing, for a viewer with a plan
   * or whose plan could not be read. It replaced the sale and launch strips stacked above everything.
   */
  upgrade?: ReactNode
  /**
   * Sections the viewer pinned in Settings → Home page (lib/core-app/homeSections.ts). Their cards stay
   * on top, under the league lists, instead of behind "Around your leagues".
   */
  pinnedSections?: ReadonlySet<HomeSectionId>
  /**
   * Sections the viewer switched off in Settings → Home page (lib/core-app/homeSections.ts). Their
   * cards are not rendered at all — not drawn and collapsed — so they also stream nothing.
   */
  hiddenSections?: ReadonlySet<HomeSectionId>
  /**
   * The leagues in scope, for the folded "Evaluate a trade" card. Absent or empty, the card is not
   * drawn. Not part of `order` and not a Settings section: it is one closed row, never news.
   */
  tradeLeagues?: StripLeague[]
  viewerId?: string | null
}) {
  const hidden = hiddenSections ? hiddenHomeCards(hiddenSections) : null
  const isHidden = (name: string) => hidden?.has(name) ?? false
  // `hiddenHomeCards` maps any set of sections to its cards; here, the pinned ones.
  const pinned = pinnedSections ? hiddenHomeCards(pinnedSections) : null
  const isPinned = (name: string) => !isHidden(name) && (pinned?.has(name) ?? false)
  const leagueStamp = leagueDataStamp(leagueData, now)
  const headlinePending = (
    <HomeLoading count={scope.count} scoped={scope.scoped}
      stale={leagueStamp.stale} paused={Boolean(leagueData.paused)} />
  )
  const card = (name: HomeCardName, content: ReactNode, placeholderHeight?: number) => {
    if (isHidden(name)) return null
    return (
    /*
     * `data-home-card` is what the usage counts read (HomeActivity). `display: contents` keeps the
     * wrapper out of the layout, so the grid and flex rules around each card are unchanged.
     */
    <div key={name} data-home-card={name} style={{ display: 'contents' }}>
      <CoreCardBoundary card={name} resetKey={resetKey}>
        <Suspense fallback={name === 'headline' ? (
          loads.saved ? (
            <Suspense fallback={headlinePending}>
              <SavedGlanceCard saved={loads.saved} scope={scope} now={now} extras={extras} pending={headlinePending} onDrawn={onHeadline} />
            </Suspense>
          ) : headlinePending
        ) : placeholderHeight ? <CardSkeleton height={placeholderHeight} /> : null}>
          {content}
        </Suspense>
      </CoreCardBoundary>
    </div>
    )
  }
  // A key left out of a column is not rendered there (Dashboard3A), so hidden cards leave the order too.
  const shown = <T extends string>(keys: T[]) => keys.filter((k) => !isHidden(k))

  /*
   * ⚠ ONLY CARDS THAT ALWAYS RENDER GET A PLACEHOLDER. The bands above the dashboard and the
   * following and receipts cards render NOTHING on a quiet day — a placeholder there would paint a
   * grey block that then vanishes, which is worse than the space arriving late. The routine card
   * always renders (`buildWeeklyRoutine` never returns null), and so does the decision queue.
   *
   * ⚠ THE BANDS CAN STILL PUSH THE DASHBOARD DOWN when one with content lands after it. That is
   * the trade for not holding the whole home behind the slowest band; measure it (CLS by screen in
   * the browser traces) before reserving space for bands that are empty most days.
   *
   * WHY EACH BAND SITS WHERE IT DOES BY DEFAULT — `order.bands` is this list unless a live slate, a
   * live draft or the reader's own habits move a band up (lib/core-app/homeCardOrder.ts):
   *   since-last-visit  news, leads the bands by the user's decision (2026-09-14); nothing on a quiet day.
   *   game-day          only inside a game window; a running game outranks a countdown.
   *   drafts            any league's draft live right now; capped at 4 with a Draft HQ link.
   *   triage            an injured STARTER — the founder's ask. Value-aware, so a first-round back
   *                     outranks a bench stash. Renders nothing when no lineup decision is pending.
   *   trade-band        a trade landing is news the moment it lands; a fact, not a deadline.
   *   carryover         34a's first-lock band, honesty notice, Chimmy brief (see Dash34Carryover).
   *   user-os           the Decision OS card for the most urgent league; nothing on any gap.
   *   schedule          WHO you play, above the section that can only show scores — before a week
   *                     is scored the matchup grid is empty on purpose.
   */
  const bands: Record<HomeCardOrder['bands'][number], ReactNode> = {
    'since-last-visit': card('since-last-visit', <SinceLastVisitCard brief={loads.brief} now={now} />),
    'game-day': card(
      'game-day',
      <GameDayCard strip={loads.strip} plays={loads.plays} regularSeason={loads.regularSeason} now={now} />,
    ),
    drafts: card('drafts', <DraftsCard drafts={loads.drafts} now={now} />),
    triage: card('triage', <TriageCard dash34={loads.dash34} playerDepth={loads.playerDepth} now={now} />),
    'trade-band': card('trade-band', <TradeBandCard trades={loads.trades} tradeDepth={loads.tradeDepth} now={now} />),
    carryover: card('carryover', <CarryoverCard dash34={loads.dash34} />),
    'user-os': card('user-os', <UserOsCard userOs={loads.userOs} />),
    schedule: card('schedule', <ScheduleCard schedule={loads.schedule} syncLabel={syncLabel} />),
  }

  /*
   * Every card below the league lists, in page order. A pinned one is drawn on top instead of in the fold.
   */
  const slots: ComponentProps<typeof Dashboard3A>['slots'] = {
    routine: card('routine', <RoutineCard routine={loads.routine} />, 150),
    // Rendered at the top of the fold instead — `order.main` leaves it out.
    issues: null,
    matchups: card(
      'matchups',
      <MatchupsCard dash34={loads.dash34} week={loads.week} winProb={loads.winProb} now={now} />,
      160,
    ),
    chimmy: card('chimmy', <ChimmyCard dash34={loads.dash34} issues={loads.issues} />, 140),
    career: card('career', <CareerCard career={loads.career} leagueStamp={leagueStamp} />, 150),
    rivals: card('rivals', <RivalsCard rivals={loads.rivals} leagueStamp={leagueStamp} />, 150),
    portfolioChart: card(
      'portfolio-chart',
      <PortfolioChartCard dash34={loads.dash34} leagueStamp={leagueStamp} scope={scope} />,
      200,
    ),
    exposure: card('exposure', <ExposureCard exposure={loads.exposure} leagueStamp={leagueStamp} />, 180),
    following: card('following', <FollowingCardSlot following={loads.following} />),
    receipts: card('receipts', <ReceiptsCardSlot receipts={loads.receipts} decisionLogDepth={loads.decisionLogDepth} />),
    // The league lists at the top of the home replaced this card (2026-12-03).
    leagues: null,
  }
  // The slot keys are camelCase where the card names are not.
  const slotName = (key: string) => (key === 'portfolioChart' ? 'portfolio-chart' : key)
  const inFold = <T extends string>(keys: T[]) => shown(keys).filter((k) => !isPinned(slotName(k)))
  const dashOrder = { main: inFold(order.main), side: inFold(order.side), stack: inFold(order.stack) }
  const slotOf = (k: string) => (slots as Record<string, ReactNode>)[k] ?? null
  // The portfolio chart has a fixed place in 3a rather than a place in the order; it can be pinned too.
  const dashKeys = [...new Set<string>([...order.main, ...order.side, ...order.stack, 'portfolioChart'])]
  const pinnedKeys = dashKeys.filter((k) => isPinned(slotName(k)) && slotOf(k))
  const pinnedDash = pinnedKeys.map((k) => slotOf(k))
  // ⚠ The fold's 3a gets a copy with the pinned slots emptied — the same card must never render twice.
  const foldSlots = { ...slots, ...Object.fromEntries(pinnedKeys.map((k) => [k, null])) } as typeof slots
  const dashHasCards = [...dashOrder.main, ...dashOrder.side, ...dashOrder.stack, 'portfolioChart'].some((k) => (foldSlots as Record<string, ReactNode>)[k])

  const ordered: Array<[string, ReactNode]> = [
    [
      'issues',
      card(
        'issues',
        <DecisionsCard
          feed={activityFeed(loads)}
          dash34={loads.dash34}
          issues={loads.issues}
          trades={loads.trades}
          now={now}
          scope={scope}
          rostersStamp={leagueStamp}
          prefetch={prefetch}
          injuryReportOn={!isHidden('triage')}
        />,
        220,
      ),
    ],
    ...shown(order.bands).map((name) => [name, bands[name]] as [string, ReactNode]),
    // The leagues you run — tasks, so first of the guide cards.
    ['commish', card('commish', <CommishCard commish={loads.commish} />)],
    /*
     * 3a, mounted inside the fold. It ships its own rail/nav/topbar for the standalone render it was
     * built for; af-core-shell.css suppresses that chrome under .af-content. Its cards arrive through slots.
     */
    [
      'dashboard',
      dashHasCards ? (
        <Dashboard3A
          key="dashboard"
          planName={planName}
          commissionerCount={commissionerCount}
          nowLabel={syncLabel}
          order={dashOrder}
          slots={foldSlots}
        />
      ) : null,
    ],
    ['season-pulse', card('season-pulse', <SeasonPulseCard standings={loads.standings} />)],
    // The teaching cards (2026-11-12): when things happen on each platform, and what each format means.
    ['calendar', card('calendar', <CalendarCard calendar={loads.calendar} dash34={loads.dash34} />)],
    ['formats', card('formats', <FormatsCard formats={loads.formats} />)],
    /*
     * The league trade evaluator, folded to one row (owner, 2026-11-06). A Settings switch, off by
     * default, and never part of the per-viewer card ORDER — so no `data-home-card`.
     */
    [
      'trade-evaluator',
      isHidden('trade-evaluator') ? null : (
        <CoreCardBoundary key="trade-evaluator" card="trade-evaluator" resetKey={resetKey}>
          <Suspense fallback={null}><HomeTradeEvaluatorCard leagues={tradeLeagues ?? []} viewerId={viewerId} /></Suspense>
        </CoreCardBoundary>
      ),
    ],
    // The coverage disclosure, last, where a footnote belongs.
    ['coverage', card('coverage', <CoverageCard dash34={loads.dash34} />)],
  ]
  // A pinned draft only renders when live. Give its room link a stable place
  // above the pending summary and keep it there when the league lists arrive.
  const pinnedDraft = isPinned('drafts') && order.bands.includes('drafts')
  const topCards: ReactNode[] = []
  const foldCards: ReactNode[] = []
  for (const [name, node] of ordered) {
    if (!node || (pinnedDraft && name === 'drafts')) continue
    if (isPinned(name)) topCards.push(node)
    else foldCards.push(node)
  }
  // Pinned dashboard cards sit after the other pinned cards, in the dashboard's own order.
  topCards.push(...pinnedDash)

  return (
    <HomeActivity>
      {scope.scoped ? <ScopeNote scope={scope} /> : null}

      {scope.scoped && scope.count === 0 ? (
        /*
         * A scope that matches nothing — a sport or platform you no longer play, favorites on a new
         * device. Said plainly, rather than rendering a home of cards that each claim "nothing here"
         * about leagues that were simply filtered out.
         */
        <HomeScopeEmpty label={scope.label} scopeKey={scope.key} />
      ) : scope.total === 0 && start ? (
        <CoreCardBoundary card="connect" resetKey={resetKey}>
          <Suspense fallback={headlinePending}>{start}</Suspense>
        </CoreCardBoundary>
      ) : (
        <>
          {/* No `data-home-card`: that feeds the per-viewer card ORDER, and this card is not one of them. */}
          {lead && !scope.scoped ? (
            <CoreCardBoundary card="connect" resetKey={resetKey}>
              <Suspense fallback={null}>{lead}</Suspense>
            </CoreCardBoundary>
          ) : null}
          {/*
            What needs you today (HomeToday.tsx). The upgrade ask is inside it, and only on a day with nothing to fix.
          */}
          {pinnedDraft && bands.drafts}
          {card('headline', <GlanceCard loads={loads} scope={scope} now={now} extras={extras} upgrade={upgrade} onDrawn={onHeadline} />)}

          {/*
            "More" (owner, 2026-12-30): every other card, unchanged, one tap away. Each keeps its own boundary, card name
            and Settings switch, and a closed <details> still renders its children, so nothing streams differently. Cards
            pinned in Settings → Home page stay above it, in page order.
          */}
          <HomeFoot run={scope.managed ?? 0} pinned={topCards.length ? topCards : null}>
            <CoreCardBoundary card="tools" resetKey={resetKey}>
              <Suspense fallback={null}>
                <ToolsCard loads={loads} viewerId={viewerId} now={now} language={language} isHidden={isHidden} showStreak={!isHidden('streak')} />
              </Suspense>
            </CoreCardBoundary>
            {foldCards}
            {/*
              The way to a quieter page — a user found the home "way too much information" (2026-10-24). It says how many
              sections are off, so a hidden card is never a mystery: the reader chose it, and this is where to bring it back.
            */}
            <HomeCustomizeLink hiddenCount={hiddenSections?.size ?? 0} />
          </HomeFoot>
        </>
      )}
    </HomeActivity>
  )
}
