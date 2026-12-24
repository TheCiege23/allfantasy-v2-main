import 'server-only'

import { prisma } from '@/lib/prisma'
import { franchiseLeagueIds, franchiseTagsFor, type FranchiseTag } from '@/lib/league/collegePro/franchiseScope'
import type { CoreIssue } from '@/lib/core-app/outstandingIssues'
import { categoryFromMeta } from '@/lib/core-app/notificationMutes'
import { handoffFor } from '@/lib/core-app/platformLinks'
import type { SourceScreen } from '@/lib/league-links/sourceLinkResolver'
import type { NotificationCategoryId } from '@/lib/notification-settings/types'
import { survivorNotificationKind } from '@/lib/core-app/survivorNotificationIcon'
import { isAllowedDeepLink } from '@/lib/routing/DeepLinkHandler'
import { isSafeInternalPath } from '@/lib/auth/auth-intent-resolver'
import { isSportsNewsType, newsStoryLink } from '@/lib/core-app/notificationsGuide'

/**
 * 22c — the notifications centre, and the push suppression rule behind it.
 *
 * ⚠ THE DESIGN PRINCIPLE IS SUPPRESSION, NOT DELIVERY, AND IT IS THE HARD PART.
 * At 61 leagues, sending every event is the same as sending none: the user stops
 * looking. So the engineering problem this file exists to solve is deciding what
 * gets through and what collapses into "N more" — see `selectPushNotifications`.
 * The copy must reinforce it too, which is why `PushSelection.suppressedReason`
 * is a sentence and not a count.
 *
 * ⚠ ONE URGENCY ENGINE, NOT THREE. The "Act today" tier is built from
 * `deriveOutstandingIssues` — the same detectors behind the /core home queue and
 * the Tools hub's live lines. Three surfaces with three notions of "urgent" is
 * how a product ends up telling a user something is critical in one place and
 * routine in another.
 *
 * ⚠ EVERY ACT-TODAY ITEM NAMES ITS DEADLINE OR ITS CAUSE. `CoreIssue.meta`
 * already reads "Sleeper › Lineup · locks in 1h 04m", and it is passed straight
 * through. There is no branch in this file that can emit "you have an update".
 *
 * ⚠ ACTION LABELS ARE VERBS TIED TO THE REAL NEXT STEP — Fix, View, Queue —
 * never a generic "Open". `verbFor` is the only place that decides, so the rule
 * holds everywhere.
 */

export type NotificationFilter =
  | 'all'
  | 'trades'
  | 'waivers'
  | 'mentions'
  | 'lineups'
  | 'drafts'
  | 'commissioner'
  /** Sports news anyone following that sport gets (`sports_news`, `breaking_news`). Not about your team. */
  | 'news'

export type NotificationRow = {
  relatedIds?: string[]
  id: string
  type?: string
  meta?: unknown
  /** Which filter chip this falls under. */
  kind: NotificationFilter
  title: string
  /** The specific reason or deadline. Never generic. */
  detail: string
  /**
   * The notification category the dispatcher stamped, for the row's mute control. Null
   * when there is none (derived "act today" rows, outbox rows, older rows): such a row
   * offers only "everything from this league", never a type mute that would do nothing.
   */
  category?: NotificationCategoryId | null
  leagueId: string | null
  leagueName: string | null
  /**
   * Half of a paired college + pro league (C2C / Devy): the franchise both halves belong to, so the
   * inbox lists and filters the pair as ONE league. Absent for every other league.
   */
  franchiseId?: string
  franchiseName?: string
  platform: string | null
  createdAt: string
  read: boolean
  severity: 'bad' | 'warn' | 'info'
  /** Verb + destination. Null only when there is genuinely nowhere to go. */
  action: { label: string; href: string; external: boolean } | null
  /**
   * "Open in <platform>" — the provider screen this notification is acted on (trade,
   * waivers, lineup, else the league page). Present only for a VERIFIED destination;
   * absent for MFL / Fantrax / Fleaflicker, a native league, or a league without a
   * provider id (user decision 2026-09-14). See platformLinks.handoffFor.
   */
  handoff?: { href: string; label: string; screen: string } | null
  /**
   * The Survivor kind (`idol_found`, `torch_out`, …) when the stored type is `survivor:<kind>`, for
   * the row's island icon (lib/core-app/survivorNotificationIcon.ts). Absent on every other row.
   * Display only: the row's filter, copy and action are decided exactly as before.
   */
  survivorType?: string
}

export type NotificationsCenterData = {
  /** Authenticated owner of this server snapshot; prevents rendering it after account switches. */
  viewerId?: string
  /** Urgent, deadline-bound. Rendered first, with a direct action per item. */
  actToday: NotificationRow[]
  /** Everything else, newest first. */
  rest: NotificationRow[]
  /** Live counts per chip. Never static. */
  counts: Record<NotificationFilter, number>
  /**
   * How many notifications are ACTUALLY waiting, counted in the database.
   *
   * ⚠ NOT DERIVED FROM `rest`, AND THAT IS THE WHOLE POINT. `rest` is capped
   * at the newest 60, so counting unread inside it answers "unread among the
   * ones we happened to load" while reading like a statement about the account.
   * Once more than 60 exist and the newest 60 are read, that count is 0 while
   * the nav badge - an uncapped count on the same table - says 55. Both were
   * on screen at once, contradicting each other, which is how this was found.
   */
  unread: number
  /** Stored rows this feed actually lists: the size of the `take` window. */
  listed: number
  /** Stored rows that exist beyond the window. 0 when nothing is truncated. */
  olderNotListed: number
  /** What the phone would have shown, and what it held back. */
  push: PushSelection
  /** The league this feed is scoped to, or null for the account-wide feed. */
  leagueId: string | null
  /**
   * Whether a mention could ever appear here.
   *
   * False for a league with no Discord bridge: platform chat is never read, so
   * there is no other source a mention could come from. The screen omits the
   * chip entirely rather than showing one that is permanently empty.
   */
  mentionsAvailable: boolean
}

// ── Push selection ─────────────────────────────────────────────────────

/**
 * How many notifications may reach a lock screen at once before the rest
 * collapse. Three is the handoff's number and it is a product decision, not a
 * platform limit: past three, a stack stops being read and starts being swiped.
 */
const PUSH_SLOTS = 3

type PushNotification = {
  id: string
  /** League name always leads — a reason with no league is unactionable. */
  leagueName: string | null
  title: string
  /** The specific deadline or cause. */
  detail: string
  action: { label: string; href: string } | null
  /** Higher surfaces first. See `priorityOf`. */
  priority: number
}

export type PushSelection = {
  /** What actually gets sent to the device. */
  delivered: PushNotification[]
  /** How many were held back. */
  suppressedCount: number
  /** Distinct leagues those suppressed items came from. */
  suppressedLeagues: number
  /**
   * The collapsed summary line, phrased to reinforce that suppression is
   * deliberate — never "you have 14 unread".
   */
  suppressedReason: string | null
}

/**
 * Priority score for a candidate push.
 *
 * The ordering is: how soon it locks, then how bad it is if you miss it. A lock
 * timer beats a severity flag because a severity flag with no clock can wait
 * until the user next opens the app, and a clock cannot.
 *
 * Returns a number where higher wins. Deliberately a pure function of the issue
 * so the same input always produces the same slate.
 */
function priorityOf(issue: CoreIssue, now: Date): number {
  let score = 0

  if (issue.deadline) {
    const minutes = (issue.deadline.getTime() - now.getTime()) / 60_000
    if (minutes <= 0) score += 0 // already passed — nothing to act on
    else if (minutes <= 60) score += 1000
    else if (minutes <= 6 * 60) score += 700
    else if (minutes <= 24 * 60) score += 400
    else score += 100
  }

  // Severity is the tiebreak, not the driver.
  score += issue.severity === 'bad' ? 60 : issue.severity === 'warn' ? 30 : 0

  // An item with somewhere to go outranks one that is only informational —
  // a push the user cannot act on is a push that should have waited.
  if (issue.action) score += 15

  return score
}

/**
 * Decide the lock-screen slate.
 *
 * ⚠ NOTHING WITHOUT A LIVE DEADLINE REACHES THE LOCK SCREEN. That is the whole
 * suppression rule: the stack is for things that lock today. Everything else is
 * counted into the collapsed line and waits in the in-app centre, which is a
 * different surface with different economics.
 */
export function selectPushNotifications(issues: CoreIssue[], now: Date): PushSelection {
  const candidates = issues
    .map((i) => ({ issue: i, priority: priorityOf(i, now) }))
    .filter((c) => c.issue.deadline != null && c.issue.deadline.getTime() > now.getTime())
    .sort((a, b) => b.priority - a.priority)

  const delivered = candidates.slice(0, PUSH_SLOTS).map(({ issue, priority }) => ({
    id: issue.id,
    leagueName: issue.leagueName,
    title: issue.title,
    detail: issue.meta,
    action: issue.action ? { label: issue.action.label, href: issue.action.href } : null,
    priority,
  }))

  // Everything not delivered — including the items with no deadline at all,
  // because from the user's side those are still notifications that did not ring.
  const suppressed = [
    ...candidates.slice(PUSH_SLOTS).map((c) => c.issue),
    ...issues.filter((i) => i.deadline == null || i.deadline.getTime() <= now.getTime()),
  ]

  const leagues = new Set(
    suppressed.map((i) => i.leagueId).filter((v): v is string => typeof v === 'string'),
  )

  return {
    delivered,
    suppressedCount: suppressed.length,
    suppressedLeagues: leagues.size,
    suppressedReason:
      suppressed.length > 0
        ? `Only ${delivered.length} got through. The other ${suppressed.length} are stacked ` +
          `because nothing in ${leagues.size === 1 ? 'that league' : `those ${leagues.size} leagues`} locks today.`
        : null,
  }
}

// ── In-app centre ──────────────────────────────────────────────────────

/**
 * The action verb. Never "Open".
 *
 * Each branch names the actual next step, which is what makes the label useful
 * on a lock screen where there is no surrounding context to explain it.
 */
function verbFor(kind: NotificationFilter): string {
  switch (kind) {
    case 'lineups':
      return 'Fix'
    case 'waivers':
      return 'Queue'
    case 'drafts':
      return 'Draft'
    case 'trades':
      return 'Review'
    case 'mentions':
      return 'Reply'
    default:
      return 'View'
  }
}

/** Classify a stored notification, or a derived issue, into a filter chip. */
function classify(text: string): NotificationFilter {
  const t = text.toLowerCase()
  /*
   * ⚠ COMMISSIONER IS TESTED FIRST AND THAT ORDER IS LOAD-BEARING. "Commissioner
   * confirmed the trade deadline" contains the word "trade" and was classified
   * as a trade notification — filed under a chip where a manager looks for
   * offers, not for league announcements.
   */
  if (/commissioner|league rule|league setting|deadline confirmed|scoring chang/.test(t)) {
    return 'commissioner'
  }
  if (/trade/.test(t)) return 'trades'
  if (/waiver|faab|claim/.test(t)) return 'waivers'
  if (/mention|@|chat|message/.test(t)) return 'mentions'
  if (/lineup|start|bench|slot|flex|inactive|questionable|out\b/.test(t)) return 'lineups'
  if (/draft|pick|clock/.test(t)) return 'drafts'
  return 'all'
}

/** Prefer structured categories; a news headline mentioning picks is not a draft alert. */
function classifyStored(type: string, title: string, body: string | null, meta: unknown): NotificationFilter {
  const category = categoryFromMeta(meta)
  if (category) {
    if (['lineup_reminders', 'lineup_alerts', 'injury_alerts', 'imported_lineup'].includes(category)) return 'lineups'
    if (['trade_proposals', 'trade_accept_reject', 'imported_trade'].includes(category)) return 'trades'
    if (category === 'waiver_processing') return 'waivers'
    if (['chat_mentions', 'direct_messages', 'league_chat'].includes(category)) return 'mentions'
    if (['league_announcements', 'commissioner_alerts'].includes(category)) return 'commissioner'
    if (['draft_alerts', 'draft_intel_alerts', 'imported_draft'].includes(category)) return 'drafts'
    if (category === 'breaking_news' || category === 'wrestling') return 'news'
    return 'all'
  }
  if (isSportsNewsType(type)) return 'news'
  if (/news/i.test(type)) return 'all'
  const typed = classify(type)
  return typed !== 'all' ? typed : classify(`${title} ${body ?? ''}`)
}

function severityOf(raw: string | null | undefined): 'bad' | 'warn' | 'info' {
  const s = (raw ?? '').toLowerCase()
  if (s === 'high' || s === 'critical' || s === 'bad') return 'bad'
  if (s === 'medium' || s === 'warn') return 'warn'
  return 'info'
}

export async function getNotificationsCenter(input: {
  userId: string
  /** From deriveOutstandingIssues — the shared urgency engine. */
  issues: CoreIssue[]
  now?: Date
  /**
   * Scope every tier to one league. Null keeps the cross-league feed.
   *
   * Filtering here rather than in the screen is deliberate: `counts` and
   * `unread` are computed from the rows, so filtering after the fact would show
   * one league's rows under the whole account's numbers.
   */
  leagueId?: string | null
}): Promise<NotificationsCenterData> {
  const now = input.now ?? new Date()
  const scope = input.leagueId ?? null
  /*
   * A league scope covers its whole franchise: opening Peach Bowl's notifications shows Cream Bowl's
   * too, because the two are one league to the people in them (lib/league/collegePro/franchiseScope.ts).
   */
  const scopeIds = scope ? await franchiseLeagueIds(scope).catch(() => [scope]) : null
  // One league keeps the plain id; a franchise lists both halves.
  const leagueWhere = scopeIds ? (scopeIds.length === 1 ? scopeIds[0]! : { in: scopeIds }) : null

  /*
   * ⚠ THE ACT-TODAY TIER IS DERIVED, NOT STORED. PlatformNotification rows are a
   * log of things that already happened; an unmet deadline is a thing that has
   * NOT happened yet, and nothing writes a row for it. Building this tier from
   * the table would silently produce an empty "Act today" on an account with a
   * lineup locking in an hour.
   */
  const actToday: NotificationRow[] = input.issues
    .filter((i) => i.deadline != null && i.deadline.getTime() > now.getTime())
    .map((i) => {
      const kind = classify(`${i.title} ${i.meta}`)
      return {
        id: `issue:${i.id}`,
        kind,
        title: i.title,
        detail: i.meta,
        leagueId: i.leagueId,
        leagueName: i.leagueName,
        platform: i.platform,
        createdAt: now.toISOString(),
        read: false,
        severity: i.severity,
        action: i.action
          ? {
              // The stored label may be "Open in Sleeper", which is correct for a
              // platform hand-off. Anything else gets the specific verb.
              label: i.action.external ? i.action.label : `${verbFor(kind)} it`,
              href: i.action.href,
              external: i.action.external,
            }
          : null,
      }
    })

  const stored = await prisma.platformNotification
    .findMany({
      where: leagueWhere ? { userId: input.userId, leagueId: leagueWhere } : { userId: input.userId },
      orderBy: { createdAt: 'desc' },
      take: 60,
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        severity: true,
        createdAt: true,
        readAt: true,
        leagueId: true,
        // For the row's mute control: the dispatcher stamps meta.notificationCategory.
        meta: true,
        // platformLeagueId + season build the provider handoff link.
        league: { select: { name: true, platform: true, platformLeagueId: true, season: true, sport: true } },
      },
    })
    .catch(() => [])

  /*
   * The user's own team id per league, for the provider screens that need one: ESPN
   * and Yahoo lineups, and Yahoo's trade screen. Read ONLY when such a league is in the
   * list — Sleeper's verified screens open on the signed-in user's own team and need no
   * id, so an all-Sleeper feed costs nothing extra. A league with two claimed teams is
   * ambiguous and gets no team-specific link; it falls back to the league page.
   */
  const teamIdByLeague = new Map<string, string>()
  const needTeam = [
    ...new Set(
      stored
        .filter((n) => n.leagueId && ['espn', 'yahoo'].includes(String(n.league?.platform ?? '').toLowerCase()))
        .map((n) => n.leagueId as string),
    ),
  ]
  if (needTeam.length > 0) {
    try {
      const teams = await prisma.leagueTeam.findMany({
        where: { leagueId: { in: needTeam }, claimedByUserId: input.userId },
        select: { leagueId: true, externalId: true },
      })
      const ambiguous = new Set<string>()
      for (const t of teams) {
        if (teamIdByLeague.has(t.leagueId)) ambiguous.add(t.leagueId)
        if (t.externalId) teamIdByLeague.set(t.leagueId, String(t.externalId))
      }
      for (const id of ambiguous) teamIdByLeague.delete(id)
    } catch {
      /* No team ids: those rows fall back to the verified league page. */
    }
  }

  /* The provider screen a notification of this kind is acted on. */
  const screenFor = (kind: NotificationFilter): SourceScreen =>
    kind === 'trades' ? 'trade' : kind === 'waivers' ? 'waivers' : kind === 'lineups' ? 'lineup' : 'league'

  const rest: NotificationRow[] = stored.map((n) => {
    const kind = classifyStored(n.type, n.title, n.body, n.meta)
    const metadata = n.meta && typeof n.meta === 'object' ? n.meta as Record<string, unknown> : null
    const storedHref = metadata?.actionHref
    // Rebuild this action from the notification's own league. Only the exact saved-board variant can change the tab.
    const mockHref = n.type === 'chimmy_mock_weekly' && n.leagueId
      ? '/mock-draft?leagueId=' + encodeURIComponent(n.leagueId)
      : null
    const opensSavedMock = mockHref !== null && storedHref === mockHref + '&weekly=1'
    const isTournamentRoomAlert = n.type === 'tournament_draft_overdue' || n.type === 'tournament_scoring_blocker'
    const tournamentRoomHref = isTournamentRoomAlert && typeof storedHref === 'string' &&
      /^\/tournament-hub\/[a-z0-9_-]+\?room=(stage-[1-3]-league-[1-9][0-9]?)#room-\1$/i.test(storedHref) ? storedHref : null
    const tournamentStageLink = n.type === 'tournament_scoring_cleared' && typeof storedHref === 'string'
      ? /^\/tournament-hub\/[a-z0-9_-]+\?stage=([23])#room-operations$/i.exec(storedHref) : null
    const isChat = ['mention', 'league_chat_message', 'at_all', 'direct_message', 'huddle_message'].includes(n.type)
    const chatHref = isChat && isSafeInternalPath(storedHref) && isAllowedDeepLink(storedHref)
      ? storedHref.trim()
      : null
    const gameHref = n.type.startsWith('game_') || n.type === 'postgame_recap'
      ? typeof storedHref === 'string' && /^\/core\/live(?:\?|$)/.test(storedHref) ? storedHref : '/core/live'
      : null
    /*
     * A sports-news alert carries the story's URL (breakingNewsAlerts writes it as both
     * actionHref and sourceUrl) and has no league, so it rendered as a row nobody could
     * open (2026-11-14). It now links to the story itself.
     */
    const storyLink = kind === 'news' ? newsStoryLink(n.meta) : null
    const survivorType = survivorNotificationKind(n.type)
    const handoff =
      !tournamentRoomHref && n.leagueId && n.league
        ? handoffFor(
            {
              id: n.leagueId,
              platform: n.league.platform,
              sport: n.league.sport,
              platformLeagueId: n.league.platformLeagueId,
              season: n.league.season,
              name: n.league.name,
              teamId: teamIdByLeague.get(n.leagueId) ?? null,
            },
            screenFor(kind),
          )
        : null
    return {
      ...(handoff ? { handoff: { href: handoff.href, label: handoff.label, screen: handoff.screen } } : {}),
      ...(survivorType ? { survivorType } : {}),
      id: n.id,
      type: n.type,
      meta: n.meta,
      kind,
      title: n.title,
      /*
       * A stored notification with no body still names its type rather than
       * rendering an empty line — "Trade" is thinner than we would like but it
       * is true, and a blank detail is the generic message this screen forbids.
       */
      detail: n.body?.trim() || n.type,
      category: categoryFromMeta(n.meta),
      leagueId: n.leagueId,
      leagueName: n.league?.name ?? null,
      platform: n.league?.platform ? String(n.league.platform).toLowerCase() : null,
      createdAt: n.createdAt.toISOString(),
      read: n.readAt != null,
      severity: severityOf(n.severity),
      action: tournamentRoomHref
        ? { label: 'Open affected room', href: tournamentRoomHref, external: false }
        : tournamentStageLink
        ? { label: 'Open Stage ' + tournamentStageLink[1] + ' rooms', href: tournamentStageLink[0], external: false }
        : chatHref
        ? { label: 'Open chat', href: chatHref, external: false }
        : storyLink
        ? { label: storyLink.label, href: storyLink.href, external: true }
        : mockHref
        ? { label: opensSavedMock ? 'View weekly board' : 'Open mock draft', href: opensSavedMock ? mockHref + '&weekly=1' : mockHref, external: false }
        : n.leagueId
        ? {
            label: n.type === 'trade_offer_reminder' || n.type === 'trade_offer_expiring' ? 'Respond to offer' : kind === 'lineups' ? 'Review lineup' : kind === 'trades' ? 'Review trade' : kind === 'waivers' ? 'Review waivers' : kind === 'drafts' ? 'Open Draft HQ' : 'Open league',
            href: n.type === 'trade_offer_reminder' || n.type === 'trade_offer_expiring'
              ? `/league/${encodeURIComponent(n.leagueId)}?view=trades`
              : `/core${kind === 'lineups' ? '/my-team' : kind === 'trades' ? '/trades' : kind === 'waivers' ? '/waivers' : kind === 'drafts' ? '/draft-hq' : ''}?league=${encodeURIComponent(n.leagueId)}`,
            external: false,
          }
        : gameHref ? { label: 'Open game', href: gameHref, external: false } : null,
    }
  })

  /*
   * The derived tier is filtered in memory because it comes from `issues`, which
   * the caller already holds for the whole account. The stored tier is filtered
   * in the query above instead — `take: 60` runs before any predicate, so
   * filtering it here would return whichever slice of this league happened to
   * fall inside the account's newest sixty rows.
   */
  const scopedActToday = scopeIds ? actToday.filter((r) => r.leagueId != null && scopeIds.includes(r.leagueId)) : actToday

  const all = [...scopedActToday, ...rest]
  const counts: Record<NotificationFilter, number> = {
    all: all.length,
    trades: all.filter((r) => r.kind === 'trades').length,
    waivers: all.filter((r) => r.kind === 'waivers').length,
    mentions: all.filter((r) => r.kind === 'mentions').length,
    lineups: all.filter((r) => r.kind === 'lineups').length,
    drafts: all.filter((r) => r.kind === 'drafts').length,
    commissioner: all.filter((r) => r.kind === 'commissioner').length,
    news: all.filter((r) => r.kind === 'news').length,
  }

  /*
   * ⚠ THE MENTIONS CHIP CANNOT BE FED FROM PLATFORM CHAT, AND SAYING SO IS THE
   * POINT. League chat is never read, synced or stored — that is a stated
   * product promise, repeated on the Sync screen — so the only real source of a
   * mention is a configured Discord bridge. Shipping the chip regardless would
   * contradict the promise one tab away and give a filter that can never fill.
   */
  const mentionsSource = scope
    ? await prisma.discordLeagueChannel
        .findFirst({ where: { leagueId: scope }, select: { id: true } })
        .catch(() => null)
    : null

  /*
   * Counted in the database rather than in the window above. Both are cheap:
   * the model carries @@index([userId, readAt]) and @@index([userId, createdAt]),
   * which is exactly why the nav badge can already afford an uncapped count on
   * every screen. There was never a performance reason for the screen to
   * estimate from its own page of rows.
   *
   * Falls back to the windowed figure rather than 0 if the count fails: a
   * number that is too low is still better than confidently claiming nothing
   * is waiting, which is the exact failure being fixed here.
   */
  const storedWhere = leagueWhere
    ? { userId: input.userId, leagueId: leagueWhere }
    : { userId: input.userId }
  const [storedUnread, storedTotal] = await Promise.all([
    prisma.platformNotification
      .count({ where: { ...storedWhere, readAt: null } })
      .catch(() => rest.filter((r) => !r.read).length),
    prisma.platformNotification.count({ where: storedWhere }).catch(() => rest.length),
  ])

  // Both halves of a paired league carry the franchise they belong to, for one inbox entry per pair.
  const tags = await franchiseTagsFor([...scopedActToday, ...rest].map((r) => r.leagueId).filter((v): v is string => !!v)).catch(
    () => new Map<string, FranchiseTag>(),
  )
  const tagged = (r: NotificationRow): NotificationRow => {
    const tag = r.leagueId ? tags.get(r.leagueId) : undefined
    return tag ? { ...r, franchiseId: tag.franchiseId, franchiseName: tag.franchiseName } : r
  }

  return {
    viewerId: input.userId,
    actToday: scopedActToday.map(tagged),
    rest: rest.map(tagged),
    counts,
    unread: storedUnread + scopedActToday.length,
    listed: rest.length,
    olderNotListed: Math.max(0, storedTotal - rest.length),
    push: selectPushNotifications(input.issues, now),
    leagueId: scope,
    mentionsAvailable: scope ? mentionsSource != null : true,
  }
}
