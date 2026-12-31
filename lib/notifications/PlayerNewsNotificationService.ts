import { BELL_ONLY, claimPlayerNews, planPlayerNews, markPlayerNewsTold, playerNewsDispatches, releasePlayerNews, rosterNewsPushes, takesAlertBeforeSending, type PlayerNewsPlan, type PlayerNewsSubject } from './playerNewsGate'
import { statusBucket } from './playerNewsStatus'
import { finderPlayerHref } from '@/lib/core-app/finderGuide'
import type { PlayerNewsRelation } from '@/lib/notification-settings/playerNewsLevel'
import { createTeamInjuryNewsBatch } from './teamInjuryNewsBatch'
import { loadClaimedImportedRosters } from './importedRosterAccounts'
import { resolveLineupImpacts } from './lineupImpact'
import { lineupImpactCopy } from './lineupImpactCopy'
import type { DispatchNotificationParams } from './NotificationDispatcher'
/**
 * Player News Notification Service
 *
 * When new player news arrives (injuries, trades, signings, suspensions),
 * this service finds all managers who roster that player across all leagues
 * and dispatches notifications to them.
 *
 * Notification channels:
 * - In-app notification (always)
 * - Push notification (if enabled)
 * - Email digest (if enabled, batched)
 *
 * Deduplication: same player + same category → max 1 notification per 2 hours
 */

import { prisma } from '@/lib/prisma'
import {
  currentTeamForBinding,
  resolveNewsPlayerBinding,
  rosterRowIsBoundPlayer,
  teamNewsSubject,
  type NewsPlayerBinding,
} from '@/lib/notifications/newsPlayerBinding'
import type { RunBudget } from '@/lib/cron/runBudget'
import type { NotificationCategoryId } from '@/lib/notification-settings/types'
import type { NewsCategory } from '@/lib/workers/x-news-ingestion'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { classifyPlayerNewsCategory } from '@/lib/news/player-news-category'
import { isFantasyColumnHeadline } from '@/lib/news/fantasyColumnHeadline'
import { isSportsbookHeadline } from '@/lib/news/sportsbookHeadline'
import { newsDeliveryKey } from '@/lib/news/newsroomFilter'
import { decidePlayerNewsEligibility } from '@/lib/notifications/playerNewsEligibility'
import {
  playerNewsContentHash,
  recordAttempt,
  shouldStampTerminally,
  type DispatchOutcome,
} from '@/lib/notifications/playerNewsAttemptLedger'
import { listFollowerIdsForPlayerIdentity } from '@/lib/follows/playerFollows'
import { listFollowerIdsForTeam } from '@/lib/follows/teamFollows'
import { resolveNewsTeam, withinTeamFollowDailyCap } from '@/lib/follows/teamFollowAlerts'
import { alreadyToldAbout, recordToldAbout, type PlayerNewsIdentity } from '@/lib/notifications/playerNewsRepeatGuard'
import { getTeamInfo } from '@/lib/team-abbrev'
import { isNativePlatform } from '@/lib/league/isNativeLeague'

/**
 * Kept back from the lineup checks so the alerts already queued can still go out. They are all sent at the end
 * of the run, and `teamInjuryNewsBatch` sends nothing once the budget is spent: without this, one slow story
 * would cost every manager the stories before it.
 */
const SEND_RESERVE_MS = 60_000

/** Each check reads one manager's rosters league by league: about 1.7 s a person (worker log, 2026-12-30). */
const LINEUP_CHECKS_AT_ONCE = 4

type OptionalPlayerNewsNotificationModel = {
  findFirst?: (args: unknown) => Promise<unknown>
  create?: (args: unknown) => Promise<unknown>
  findMany?: (args: unknown) => Promise<unknown>
  updateMany?: (args: unknown) => Promise<unknown>
  count?: (args: unknown) => Promise<unknown>
}

function getPlayerNewsNotificationModel(): OptionalPlayerNewsNotificationModel | undefined {
  return (prisma as unknown as { playerNewsNotification?: OptionalPlayerNewsNotificationModel }).playerNewsNotification
}

export type PlayerNewsNotification = {
  userId: string
  leagueId: string
  playerName: string
  team: string | null
  headline: string
  category: NewsCategory
  impact: 'high' | 'medium' | 'low'
  sport: string
  createdAt: Date
}

const CATEGORY_ICONS: Record<string, string> = {
  injury: '🏥',
  suspension: '🚫',
  trade: '🔄',
  signing: '✍️',
  release: '📋',
  roster_move: '📋',
  team_news: '📢',
  player_news: '📰',
  game_update: '🏟️',
  coaching: '🏈',
}

const CATEGORY_LABELS: Record<string, string> = {
  injury: 'Injury Update',
  suspension: 'Suspension',
  trade: 'Trade Alert',
  signing: 'Signing',
  release: 'Released',
  roster_move: 'Roster Move',
  team_news: 'Team News',
  player_news: 'Player News',
  game_update: 'Game Update',
  coaching: 'Coaching News',
}

/**
 * Rostered copies of the ONE player a news row was bound to (lib/notifications/newsPlayerBinding).
 *
 * 🛑 THIS WAS `playerName CONTAINS …` WITH NO SPORT OR CLUB (2026-10-11). A story about the Browns'
 * LB Justin Jefferson pushed "🏥 Injury Update: Justin Jefferson" to every manager of the Vikings WR.
 *
 * 🛑 AND THE FIRST REPAIR GATED ON THE NEWS ROW'S `team` TAG (same day), WHICH IS OFTEN THE OPPONENT.
 * "Burrow throws 4 TDs… Bengals beat Dolphins" is stored as Ja'Marr Chase / MIA, so the gate dropped
 * that story for every manager rostering Chase. The player's team now comes from the registry; the
 * tag only ever chooses between namesakes. A row bound to no single player tells no roster at all.
 *
 * 🛑 `ownerId` ON WHAT THIS RETURNS IS THE ACCOUNT TO TELL. The stored column is an account only in leagues
 * hosted here; in an imported league it is the platform's own id, and 1,292 of 1,327 claimed teams were told
 * nothing (2026-12-30). Those answer to whoever claimed the team (./importedRosterAccounts.ts), and an imported
 * team nobody claimed tells nobody.
 *
 * ⚠ CLAIMED TEAMS HAVE THEIR OWN QUERY, WITH NO LIMIT. A star is on more than a thousand imported teams, so the
 * 500 rows of the first query are mostly teams nobody here owns. It is left as it was for hosted leagues, which
 * means a hosted team can still fall outside those 500 (75 of 779 hosted players had more rows, 2026-12-30).
 */
async function rosterRowsForBinding(
  binding: NewsPlayerBinding,
  newsName: string,
  sport: string | null | undefined,
  claimedImportedRosters: () => Promise<Map<string, string>> = loadClaimedImportedRosters,
): Promise<Array<{ slotType?: string | null; roster: { ownerId: string; leagueId: string } | null }> | null> {
  if (binding.kind !== 'resolved') return []
  const sk = String(sport ?? '').trim().toUpperCase()
  const spellings = [...new Set([newsName.trim(), binding.identity.name.trim()].filter(Boolean))]
  if (spellings.length === 0) return []
  const named = {
    OR: spellings.map((s) => ({ playerName: { contains: s, mode: 'insensitive' as const } })),
    droppedAt: null,
  }
  const select = {
    playerId: true, playerName: true, team: true, sport: true, slotType: true, rosterId: true,
    roster: { select: { ownerId: true, leagueId: true, season: { select: { league: { select: { platform: true } } } } } },
  } as const
  try {
    const accounts = await claimedImportedRosters()
    const [stored, imported] = await Promise.all([
      prisma.redraftRosterPlayer.findMany({ where: named, select, take: 500 }),
      accounts.size
        ? prisma.redraftRosterPlayer.findMany({ where: { ...named, rosterId: { in: [...accounts.keys()] } }, select })
        : [],
    ])
    const hosted = stored.filter((r) => isNativePlatform(r.roster?.season?.league?.platform))
    const claimed = imported.flatMap((r) => {
      const ownerId = accounts.get(r.rosterId)
      return ownerId && r.roster ? [{ ...r, roster: { ...r.roster, ownerId } }] : []
    })
    return [...hosted, ...claimed].filter((r) => rosterRowIsBoundPlayer(binding, r, sk))
  } catch {
    // null, not []: a FAILED lookup is an incomplete audience, not an empty one. The pending sweep
    // retries it (`recipients-unavailable`); reporting it as "nobody rosters him" stamped it forever.
    return null
  }
}

/**
 * Dispatch notifications for a new player news item.
 * Finds all managers who roster the player and notifies them.
 */
export async function dispatchPlayerNewsNotifications(
  playerName: string,
  team: string | null,
  headline: string,
  category: NewsCategory,
  impact: 'high' | 'medium' | 'low',
  sport: string,
): Promise<number> {
  const playerNewsNotification = getPlayerNewsNotificationModel()
  if (!playerNewsNotification) return 0

  // Skip low-impact notifications unless injury
  if (impact === 'low' && category !== 'injury') return 0

  // Find all rosters containing this player across all leagues
  const binding = await resolveNewsPlayerBinding(sport, playerName, team)
  const rosterPlayers = (await rosterRowsForBinding(binding, playerName, sport)) ?? []

  if (rosterPlayers.length === 0) return 0

  // Deduplicate: same player + category + user → max 1 per 2 hours
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
  let dispatched = 0

  const seen = new Set<string>()
  const icon = CATEGORY_ICONS[category] ?? '📰'
  const label = CATEGORY_LABELS[category] ?? 'News'
  const rowTitle = `${icon} ${label}: ${playerName}`
  const leaguesForFanout = new Set<string>()

  for (const rp of rosterPlayers) {
    const userId = rp.roster?.ownerId
    const leagueId = rp.roster?.leagueId
    if (!userId || !leagueId) continue

    const dedupeKey = `${userId}:${playerName}:${category}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)

    // Check for recent duplicate notification
    const existing = await playerNewsNotification.findFirst?.({
      where: {
        userId,
        playerName,
        category,
        createdAt: { gte: twoHoursAgo },
      },
    }).catch(() => null)

    if (existing) continue

    const body = headline.slice(0, 200)

    await playerNewsNotification.create?.({
      data: {
        userId,
        leagueId,
        playerName,
        team,
        headline: rowTitle,
        body,
        category,
        impact,
        sport,
        isRead: false,
      },
    }).catch(() => {})

    dispatched++
    leaguesForFanout.add(leagueId)
  }

  if (leaguesForFanout.size > 0) {
    const { emitPlayerInjuryOrNewsFanout } = await import('@/lib/realtime-events/realtimeEventService')
    const eventType = category === 'injury' ? 'player_injury_update' : 'player_news_update'
    const fanoutCategory: NotificationCategoryId =
      category === 'injury' ? 'injury_alerts' : 'league_announcements'
    for (const lid of leaguesForFanout) {
      void emitPlayerInjuryOrNewsFanout({
        leagueId: lid,
        eventType,
        title: rowTitle.slice(0, 256),
        message: headline.slice(0, 500),
        category: fanoutCategory,
        meta: { playerName, team, newsCategory: category, sport },
        dedupeKey: `player-news-fanout:${sport}:${playerName}:${category}:${lid}`,
        skipNotifications: true,
      }).catch(() => {})
    }
  }

  return dispatched
}

/**
 * One headline told to one team's fans, however many rows carry it. "Commanders WR Terry McLaurin
 * won't play London game" is stored once for McLaurin and once for "Washington Commanders"; the
 * player-scoped story key differs between them, so without this a Commanders fan heard it twice.
 * Checked and written with `storyOnly` — see playerNewsRepeatGuard's `ToldOptions`.
 */
function teamHeadlineIdentity(sport: string, teamAbbr: string, headline: string, category: string): PlayerNewsIdentity {
  return { sport, playerName: `team:${teamAbbr}`, headline, category }
}

/**
 * Get unread news notifications for a user.
 */
export async function getUnreadNewsNotifications(
  userId: string,
  limit: number = 20,
): Promise<Array<{
  id: string
  playerName: string
  headline: string
  body: string
  category: string
  impact: string
  sport: string
  leagueId: string
  isRead: boolean
  createdAt: Date
}>> {
  const playerNewsNotification = getPlayerNewsNotificationModel()
  if (!playerNewsNotification?.findMany) return []

  return (await playerNewsNotification.findMany({
    where: { userId, isRead: false },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      id: true,
      playerName: true,
      headline: true,
      body: true,
      category: true,
      impact: true,
      sport: true,
      leagueId: true,
      isRead: true,
      createdAt: true,
    },
  }) as Array<{
    id: string
    playerName: string
    headline: string
    body: string
    category: string
    impact: string
    sport: string
    leagueId: string
    isRead: boolean
    createdAt: Date
  }>)
}

/**
 * Mark notifications as read.
 */
export async function markNotificationsRead(
  userId: string,
  notificationIds: string[],
): Promise<void> {
  const playerNewsNotification = getPlayerNewsNotificationModel()
  if (!playerNewsNotification?.updateMany) return

  await playerNewsNotification.updateMany({
    where: { userId, id: { in: notificationIds } },
    data: { isRead: true, readAt: new Date() },
  })
}

/**
 * Mark all news notifications as read for a user.
 */
export async function markAllNotificationsRead(userId: string): Promise<void> {
  const playerNewsNotification = getPlayerNewsNotificationModel()
  if (!playerNewsNotification?.updateMany) return

  await playerNewsNotification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true, readAt: new Date() },
  })
}

/**
 * Get notification count badge for a user.
 */
export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const playerNewsNotification = getPlayerNewsNotificationModel()
  if (!playerNewsNotification?.count) return 0

  const count = await playerNewsNotification.count({
    where: { userId, isRead: false },
  })
  return typeof count === 'number' ? count : 0
}

/* ------------------------------------------------------------------------- *
 * THE PATH THAT ACTUALLY DELIVERS
 *
 * ⚠ EVERYTHING ABOVE IS INERT. It reads `prisma.playerNewsNotification`, and that model
 * exists in NEITHER schema.prisma NOR the production database — verified against prod
 * 2026-08-28, where the notification tables are TradeNotification, notification_outbox,
 * platform_notifications, survivor_notifications and zombie_commissioner_notifications.
 * `getPlayerNewsNotificationModel()` therefore returns undefined and every function above
 * returns 0 on the first line, silently, forever.
 *
 * This one uses what is already deployed instead, which is why it needs no migration:
 *   - `PlayerNewsRecord.notificationDispatchedAt` — a column PURPOSE-BUILT for this, with
 *     the dedupe semantics spelled out in its own schema doc-comment, already present in
 *     production `player_news`.
 *   - `dispatchNotification` — the one wired entry point (live callers in league/chat,
 *     commissioner/broadcast, global-broadcast, cron/alert-sweep). It handles in-app +
 *     email + SMS against each user's category preferences and delivery availability,
 *     which the table-based path above never did.
 * ------------------------------------------------------------------------- */

/**
 * Notify rostering managers about player news that has not been dispatched yet.
 *
 * Source-side dedupe is the `notificationDispatchedAt` stamp; recipient-side dedupe is
 * `dedupePrefix`, which collapses repeat in-app rows for the same story and user.
 */
/** Slots that do not score — a player here is "rostered", not a starter, for the player-news level. */
const NON_STARTER_SLOT = /^(bench|ir|taxi|devy|free_agent|pro_bench|pro_ir|college|reserve|inj|out)$/i

/** What this story says about his availability: the headline first, then the start of the body. */
function storyBucket(category: string, headline: string, body: string | null): PlayerNewsSubject['bucket'] {
  if (category !== 'injury') return `news:${category}`
  const head = statusBucket(headline)
  return head !== 'other' ? head : statusBucket((body ?? '').slice(0, 300))
}

/** The player's latest recorded injury status, so news about a player already on IR can be skipped. */
async function latestInjuryBucket(sport: string, playerName: string): Promise<ReturnType<typeof statusBucket> | null> {
  try {
    const row = await prisma.sportsInjury.findFirst({ where: { sport, playerName: { equals: playerName, mode: 'insensitive' } }, orderBy: { fetchedAt: 'desc' }, select: { status: true } })
    return row?.status ? statusBucket(row.status) : null
  } catch {
    // Unknown is not IR: an unreadable status must not silence the story.
    return null
  }
}

/** Send a gated request as its instant and digest halves. True when every half was handed off. */
async function sendGated(params: DispatchNotificationParams, plan: PlayerNewsPlan, info: Parameters<typeof playerNewsDispatches>[2], starterOf?: (id: string) => boolean): Promise<boolean> {
  let ok = true
  for (const p of playerNewsDispatches(params, plan, info, starterOf)) {
    const r = await dispatchNotification(p).then(res => res.failed === 0, () => false)
    if (!r) ok = false
  }
  return ok
}

export async function dispatchPendingPlayerNewsNotifications(input?: {
  limit?: number
  lookbackHours?: number
  sources?: string[]
  /**
   * Stop before the platform's 300s edge ceiling and leave the rest for the next fire.
   *
   * ⚠ THE COST PER ROW IS NOT A CONSTANT AND IT GREW UNDER US. A notified row costs one roster
   * scan plus one `dispatchNotification` PER LEAGUE that rosters the player, and league count
   * only goes up. Measured across scheduled runs: a quiet run reported 330 recipients and
   * finished in ~50s; once the season started the same limit of 40 rows produced 1,265 and the
   * handler ran to the ceiling. Nothing about the code changed.
   */
  budget?: RunBudget
}): Promise<{
  scanned: number
  notified: number
  recipients: number
  /** Of `recipients`, users told because they FOLLOW the player and roster him nowhere. */
  followerRecipients: number
  /** Of `recipients`, users told because they follow the player's TEAM (and not him, nor roster him). */
  teamFollowerRecipients: number
  /** Team followers not told because they hit today's team-alert cap. */
  teamFollowCapped: number
  /** Rows not sent to team followers because the headline is a fantasy column (fantasyColumnHeadline.ts). */
  teamFollowFantasySkipped: number
  /** Rows not sent to team followers because the headline is sportsbook content (sportsbookHeadline.ts). */
  teamFollowSportsbookSkipped: number
  /** Rows with no rostering manager AND no follower — nobody to tell. Includes `unboundPlayer`. */
  noRoster: number
  /** Rows about ONE team rather than a player (see `teamNewsSubject`), routed to that team's followers. */
  teamNews: number
  /**
   * Of the rows worth sending, those whose name did not bind to ONE registry player — a namesake the
   * row's tag could not settle, or a name that is not a player at all. Nobody is told about these.
   */
  unboundPlayer: number
  /** Rows fetched but never considered because the budget ran out. Zero means the run completed. */
  deferred: number
  /** People not alerted because they were already told this story, or this status, recently. */
  repeatsSuppressed: number
  /**
   * Considered rows left UNSTAMPED so a later sweep retries them: an identity the registry cannot
   * bind yet, a roster lookup that failed, a dispatch that threw. Bounded per row by
   * MAX_DISPATCH_ATTEMPTS (lib/notifications/playerNewsAttemptLedger).
   */
  retryScheduled: number
  /** Rows whose attempt count could not be written. Non-zero means the retry bound is not being enforced. */
  ledgerUnpersisted: number
}> {
  const limit = input?.limit ?? 40
  const lookbackHours = input?.lookbackHours ?? 24
  const since = new Date(Date.now() - lookbackHours * 60 * 60 * 1000)

  const rows = await prisma.playerNewsRecord
    .findMany({
      where: {
        notificationDispatchedAt: null,
        createdAt: { gte: since },
        // Only news worth interrupting someone for. Mirrors the rule the inert path
        // used: skip low impact unless it is an injury, which is classified below.
        ...(input?.sources?.length ? { source: { in: input.sources } } : {}),
      },
      orderBy: { publishedAt: 'desc' },
      take: limit,
      select: {
        id: true, sport: true, playerName: true, team: true, publishedAt: true,
        headline: true, body: true, impact: true,
      },
    })
    .catch(() => [])

  let notified = 0
  let recipients = 0
  let followerRecipients = 0
  let teamFollowerRecipients = 0
  let teamFollowCapped = 0
  let teamFollowFantasySkipped = 0
  let teamFollowSportsbookSkipped = 0
  let noRoster = 0
  let unboundPlayer = 0
  let teamNews = 0
  let deferred = 0
  let repeatsSuppressed = 0
  let considered = 0
  let retryScheduled = 0
  let ledgerUnpersisted = 0
  const stamped: string[] = []
  const injuryBatch = createTeamInjuryNewsBatch(input?.budget)
  // Read once a run, and only when a story has a player to look for. A failed read is tried again by the next story.
  let claimedRead: Promise<Map<string, string>> | null = null
  const claimedImportedRosters = () => (claimedRead ??= loadClaimedImportedRosters().catch((e) => { claimedRead = null; throw e }))

  /*
   * 🛑 "CONSIDERED" AND "DELIVERED" WERE ONE STAMP. Every row looked at was stamped
   * `notificationDispatchedAt`, so a story held because the registry could not bind the athlete yet,
   * a roster lookup that timed out and a dispatch that threw were never reconsidered — the same
   * column that marks a real delivery. Each exit now names its outcome; a TERMINAL one (delivered,
   * policy skip, nobody to tell, everyone already told) is stamped as before, and a RETRYABLE one is
   * left unstamped until it succeeds or hits MAX_DISPATCH_ATTEMPTS. The backlog bound the old comment
   * below defends is kept: retries are capped per row, and the look-back window ages them out anyway.
   */
  const settle = async (row: (typeof rows)[number], outcome: DispatchOutcome): Promise<void> => {
    const { attempts, persisted } = await recordAttempt(row.id, playerNewsContentHash(row.headline, row.body), outcome)
    if (!persisted) ledgerUnpersisted++
    if (shouldStampTerminally(outcome, attempts)) stamped.push(row.id)
    else retryScheduled++
  }

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]
    const deliveryKey = newsDeliveryKey(row.sport, row.headline, row.publishedAt ?? new Date())
    /*
     * ⚠ CHECKED BEFORE THE STAMP, NOT AFTER. `stamped` means "considered", and the updateMany at
     * the end writes `notificationDispatchedAt` for everything in it — so a check placed even one
     * line lower would mark a row considered that this run never looked at, and no later run
     * would ever pick it up. The deferred rows stay unstamped and the next fire finds them.
     */
    if (input?.budget?.exhausted()) {
      deferred = rows.length - i
      break
    }

    /*
     * ⚠ A ROW THAT REACHES NOBODY IS STILL STAMPED, and that is deliberate. `player_news` holds
     * 11,765 rows and gains ~3,400 a week; if unmatched rows stayed unstamped the scan would
     * re-examine the same backlog on every run forever and the cost would grow without bound.
     * Only RETRYABLE outcomes stay unstamped, and only up to MAX_DISPATCH_ATTEMPTS (see `settle`).
     */
    considered++

    const category = classifyPlayerNewsCategory(row.headline, row.body)
    const isInjury = category === 'injury'
    /*
     * Eligibility by EVENT CATEGORY (lib/notifications/playerNewsEligibility). The rule this replaces,
     * `impact !== 'high' && !isInjury`, dropped every signing and extension, because ingestion scores
     * those MEDIUM. Injuries still always qualify; a trade now needs confirming wording, and a
     * negated transaction ("will not be traded", "release rescinded") never goes out.
     */
    const eligibility = decidePlayerNewsEligibility({
      category,
      impact: row.impact,
      headline: row.headline,
      body: row.body,
    })
    if (!eligibility.eligible) {
      await settle(row, 'policy-skipped')
      continue
    }

    /*
     * ONE player, and HIS team, from the registry — never the row's `team` tag, which names whatever
     * club the article mentions (often the opponent). See lib/notifications/newsPlayerBinding.
     *
     * 🛑 A ROW THAT DOES NOT BIND TO ONE PLAYER TELLS NOBODY: no roster, no player follower, and no
     * team follower. "Josh Allen" with no tag, or tagged the opponent, could be the Bills QB or the
     * Jaguars DL; guessing puts one man's injury on the other's managers, and routing it to "the
     * player's team" would need a team we do not have. A missed alert is a gap; a wrong one is a
     * false statement someone acts on.
     *
     * ⚠ A ROW WHOSE "PLAYER" IS A TEAM ("Dallas Cowboys") is not player news: it reaches no roster
     * (it once reached D/ST managers by name — 277 high-impact rows in 30 days) and no player
     * follower. Owner's decision 2026-10-13: it goes to THAT TEAM's followers, but only when
     * `teamNewsSubject` finds the slot, the tag and the headline all naming the same one club.
     */
    const binding = await resolveNewsPlayerBinding(row.sport, row.playerName, row.team)
    if (binding.kind !== 'resolved') {
      const club = binding.kind === 'unresolved' ? teamNewsSubject(row.sport, row.playerName, row.team, row.headline) : null
      // The resolver turns the canonical code into the key follows are stored under (or null).
      const clubAbbr = club ? await resolveNewsTeam(row.sport, club, null).catch(() => null) : null
      if (!club || !clubAbbr) {
        unboundPlayer++
        noRoster++
        // Retryable: an identity sync adding the athlete, or merging a duplicate group, changes the answer.
        await settle(row, binding.kind === 'ambiguous' ? 'ambiguous-identity' : 'no-identity-row')
        continue
      }
      teamNews++
      // A team story's ONLY audience is team followers, and they get news — not fantasy columns, not ads.
      if (isFantasyColumnHeadline(row.headline) || isSportsbookHeadline(row.headline)) {
        if (isFantasyColumnHeadline(row.headline)) teamFollowFantasySkipped++
        else teamFollowSportsbookSkipped++
        await settle(row, 'policy-skipped')
        continue
      }
      const fans = (await listFollowerIdsForTeam(row.sport, clubAbbr).catch(() => null)) ?? []
      if (fans.length === 0) {
        noRoster++
        await settle(row, 'no-roster')
        continue
      }
      const story = teamHeadlineIdentity(row.sport, clubAbbr, row.headline, category)
      const toldFans = await alreadyToldAbout(fans, story, undefined, { storyOnly: true })
      repeatsSuppressed += toldFans.size
      const freshFans = fans.filter((id) => !toldFans.has(id))
      if (freshFans.length === 0) {
        await settle(row, 'all-suppressed')
        continue
      }
      const cappedFans = await withinTeamFollowDailyCap(freshFans)
      teamFollowCapped += freshFans.length - cappedFans.length
      if (cappedFans.length === 0) {
        await settle(row, 'all-suppressed')
        continue
      }
      const teamName = getTeamInfo(club)?.fullName ?? row.playerName
      // The player-news gate: a team story reaches team followers through the daily digest only.
      const teamSubject: PlayerNewsSubject = { playerKey: `team:${row.sport}:${clubAbbr}`, bucket: storyBucket(category, row.headline, row.body) }
      const teamPlan = await planPlayerNews(cappedFans, teamSubject, () => 'team_follower')
      repeatsSuppressed += teamPlan.suppressed.length
      const teamInfo = { playerName: teamName, team: clubAbbr, status: teamSubject.bucket }
      if (teamPlan.instant.length + teamPlan.digest.length === 0) {
        await settle(row, 'all-suppressed')
        continue
      }
      if(isInjury){
        injuryBatch.add(playerNewsDispatches({userIds:cappedFans,category:'followed_teams',type:'player_injury_update',
          title:teamName,body:row.headline,leagueId:null,severity:'high',dedupePrefix:deliveryKey,
          meta:{team:clubAbbr,teamName,followedTeam:clubAbbr,teamNews:true,injuryHeadline:row.headline,sport:row.sport,newsCategory:category}}, teamPlan, teamInfo),async(users,failed)=>{
          recipients+=users.size;teamFollowerRecipients+=users.size
          if(users.size){await recordToldAbout([...users],story,undefined,{storyOnly:true});await markPlayerNewsTold([...users],teamSubject);notified++}
          await settle(row,failed?'dispatch-failed':users.size?'delivered':'all-suppressed')
        })
        continue
      }
      const teamSent = await sendGated({
        userIds: cappedFans,
        category: 'followed_teams',
        type: isInjury ? 'player_injury_update' : 'player_news_update',
        title: `${CATEGORY_ICONS[category] ?? '📰'} ${CATEGORY_LABELS[category] ?? 'News'}: ${teamName}`.slice(0, 256),
        body: row.headline.slice(0, 500),
        leagueId: null,
        severity: isInjury ? 'high' : 'medium',
        dedupePrefix: deliveryKey,
        meta: { teamName, team: clubAbbr, sport: row.sport, newsCategory: category, followedTeam: clubAbbr, teamNews: true },
      }, teamPlan, teamInfo)
      if (!teamSent) {
        // Threw before any handoff: nobody is recorded as told, so the retry reaches the same people.
        await settle(row, 'dispatch-failed')
        continue
      }
      const reachedFans = [...teamPlan.instant, ...teamPlan.digest]
      recipients += reachedFans.length
      teamFollowerRecipients += reachedFans.length
      await recordToldAbout(reachedFans, story, undefined, { storyOnly: true })
      await markPlayerNewsTold(reachedFans, teamSubject)
      notified++
      await settle(row, 'delivered')
      continue
    }
    // His club NOW: the Sleeper row's team, the registry's only as a fallback (currentTeamForBinding).
    const playerTeam = await currentTeamForBinding(binding, row.sport)
    const rosterLookup = await rosterRowsForBinding(binding, row.playerName, row.sport, claimedImportedRosters)
    if (rosterLookup === null) {
      // The roster query FAILED. An incomplete audience, not an empty one — retry rather than stamp.
      await settle(row, 'recipients-unavailable')
      continue
    }
    const rosterPlayers = rosterLookup

    // dispatchNotification takes ONE leagueId, so group recipients by league rather than
    // calling it per user — one call per league instead of one per manager.
    const byLeague = new Map<string, Set<string>>()
    for (const rp of rosterPlayers) {
      const userId = rp.roster?.ownerId
      const leagueId = rp.roster?.leagueId
      if (!userId || !leagueId) continue
      if (!byLeague.has(leagueId)) byLeague.set(leagueId, new Set())
      byLeague.get(leagueId)!.add(userId)
    }

    /*
     * Followers (user decisions, 2026-09-14): anyone who followed this player from a card,
     * rostered or not, under their own `followed_players` switch.
     *
     * ⚠ MINUS EVERYONE ALREADY TOLD THROUGH A ROSTER. The dedupe prefix collapses the in-app
     * ROW, not the push — a manager who both rosters and follows him would otherwise get two
     * buzzes for one story. The roster path wins because it carries the league.
     *
     * `null` is "follows unavailable" (the migration not applied): skipped, not an error.
     */
    const rostered = new Set<string>()
    for (const ids of byLeague.values()) for (const id of ids) rostered.add(id)
    const followers = await listFollowerIdsForPlayerIdentity(row.sport, {
      identity: binding.identity,
      candidates: binding.candidates,
      newsName: row.playerName,
    }).catch(() => null)
    const allFollowersOnly = (followers ?? []).filter((id) => !rostered.has(id))

    /*
     * Team followers (owner's call, 2026-10-03): anyone following this player's TEAM, under their own
     * `followed_teams` switch. Same rule as above, one level wider — minus everyone already told via a
     * roster or a player follow, so one story is one buzz.
     *
     * 🛑 THE TEAM IS THE BOUND PLAYER'S REGISTRY TEAM, NOT THE ROW'S TAG (2026-10-11). Feeding the tag
     * sent "Bengals beat Dolphins" (tagged Chase / MIA) to DOLPHINS followers. `resolveNewsTeam` is
     * unchanged and maps the registry's team text onto a followable team; it is simply fed the right
     * thing now. Only a binding that did not rest on the tag is team-routed (`teamRoutable`): a
     * namesake chosen by the tag (`team_verified`) rests on the very tag measured as wrong, and an
     * unbound row never gets here.
     * Passing no player name keeps resolveNewsTeam from falling back to a name lookup of its own.
     */
    const teamAbbr =
      binding.teamRoutable && playerTeam
        ? await resolveNewsTeam(row.sport, playerTeam, null).catch(() => null)
        : null
    // Team followers get the team's news, not fantasy columns or sportsbook content (2026-11-24).
    const fantasyColumn = isFantasyColumnHeadline(row.headline)
    const sportsbook = !fantasyColumn && isSportsbookHeadline(row.headline)
    const teamFollowers = teamAbbr && !fantasyColumn && !sportsbook ? await listFollowerIdsForTeam(row.sport, teamAbbr).catch(() => null) : null
    if (teamAbbr && fantasyColumn) teamFollowFantasySkipped++
    if (teamAbbr && sportsbook) teamFollowSportsbookSkipped++
    const playerFollowerSet = new Set(allFollowersOnly)
    const allTeamFollowersOnly = (teamFollowers ?? []).filter((id) => !rostered.has(id) && !playerFollowerSet.has(id))

    if (byLeague.size === 0 && allFollowersOnly.length === 0 && allTeamFollowersOnly.length === 0) {
      noRoster++
      await settle(row, 'no-roster')
      continue
    }

    /*
     * ONE ALERT PER PERSON PER STORY. Everyone already told this story (or this player's same status
     * inside a day) is dropped — see playerNewsRepeatGuard.ts for the seven-emails-in-two-days case
     * that made this necessary. And a manager who rosters the player in three leagues is told once,
     * under the first league, not three times: `dedupePrefix` only ever collapsed the bell row.
     */
    const news = { sport: row.sport, playerName: row.playerName, headline: row.headline, category }
    const everyone = [...rostered, ...allFollowersOnly, ...allTeamFollowersOnly]
    const told = await alreadyToldAbout(everyone, news)
    // …and anyone already told this HEADLINE through his team: by this row's team-news twin, or by a
    // teammate's row carrying the same headline (teamHeadlineIdentity).
    const teamHeadline = teamAbbr ? teamHeadlineIdentity(row.sport, teamAbbr, row.headline, category) : null
    if (teamHeadline) {
      for (const id of await alreadyToldAbout(everyone, teamHeadline, undefined, { storyOnly: true })) told.add(id)
    }
    const assigned = new Set<string>(told)
    for (const [leagueId, ids] of byLeague) {
      const fresh = new Set([...ids].filter((id) => !assigned.has(id)))
      for (const id of fresh) assigned.add(id)
      if (fresh.size > 0) byLeague.set(leagueId, fresh)
      else byLeague.delete(leagueId)
    }
    const followersOnly = allFollowersOnly.filter((id) => !told.has(id))
    const uncappedTeamFollowers = allTeamFollowersOnly.filter((id) => !told.has(id))
    repeatsSuppressed += told.size
    if (byLeague.size === 0 && followersOnly.length === 0 && uncappedTeamFollowers.length === 0) {
      await settle(row, 'all-suppressed')
      continue
    }
    // The daily cap is consumed only for people who would otherwise be told THIS story.
    const cappedTeamFollowers = await withinTeamFollowDailyCap(uncappedTeamFollowers)
    teamFollowCapped += uncappedTeamFollowers.length - cappedTeamFollowers.length

    /*
     * THE PLAYER-NEWS GATE (owner's call, 2026-10-22, after 59 emails in one day). Practice-report
     * noise and news about a player already on IR go nowhere; then each person's Player news level
     * decides push-now or the daily digest, and one shared record keeps the same player and status
     * to one alert a day across every sender. See lib/notifications/playerNewsGate.ts.
     */
    const subject: PlayerNewsSubject = { playerKey: binding.identity.id, bucket: storyBucket(category, row.headline, row.body) }
    if (subject.bucket === 'practice') {
      await settle(row, 'policy-skipped')
      continue
    }
    if (isInjury && subject.bucket !== 'active' && (await latestInjuryBucket(row.sport, binding.identity.name)) === 'ir') {
      await settle(row, 'policy-skipped')
      continue
    }
    const starterUsers = new Set(
      rosterPlayers.filter(rp => rp.roster?.ownerId && !NON_STARTER_SLOT.test(String(rp.slotType ?? '').trim())).map(rp => rp.roster!.ownerId),
    )
    const followerSet = new Set(followersOnly)
    const relationOf = (id: string): PlayerNewsRelation =>
      starterUsers.has(id) ? 'starter' : rostered.has(id) ? 'rostered' : followerSet.has(id) ? 'player_follower' : 'team_follower'
    const plan = await planPlayerNews([...new Set([...[...byLeague.values()].flatMap(ids => [...ids]), ...followersOnly, ...cappedTeamFollowers])], subject, relationOf)
    repeatsSuppressed += plan.suppressed.length
    const gone = new Set(plan.suppressed)
    for (const [leagueId, ids] of byLeague) {
      const kept = new Set([...ids].filter(id => !gone.has(id)))
      if (kept.size) byLeague.set(leagueId, kept)
      else byLeague.delete(leagueId)
    }
    const teamFollowersOnly = cappedTeamFollowers.filter(id => !gone.has(id))
    const gatedFollowersOnly = followersOnly.filter(id => !gone.has(id))
    if (byLeague.size === 0 && gatedFollowersOnly.length === 0 && teamFollowersOnly.length === 0) {
      await settle(row, 'all-suppressed')
      continue
    }
    const newsInfo = { playerName: row.playerName, team: playerTeam, position: binding.identity.position, status: subject.bucket }
    const isStarter = (id: string) => starterUsers.has(id)

    if (isInjury) {
      /*
       * Owner's rule (2026-10-25): a manager who rosters him hears about it by push and email ONLY
       * when it changes a starting lineup — a starter ruled out (with the options), questionable
       * (with the backup) or cleared, or a bench player back healthy who out-projects a starter
       * (with the swap). Every other rostered manager gets the in-app bell only, kept out of the
       * daily digest. Followers keep their own routing below. See ./lineupImpactCopy.ts.
       */
      const rosteredNow = new Set([...byLeague.values()].flatMap(ids => [...ids]))
      const leaguesOf = new Map<string, { all: Set<string>; starting: Set<string> }>()
      for (const rp of rosterPlayers) {
        const uid = rp.roster?.ownerId, lid = rp.roster?.leagueId
        if (!uid || !lid || !rosteredNow.has(uid)) continue
        const entry = leaguesOf.get(uid) ?? { all: new Set<string>(), starting: new Set<string>() }
        entry.all.add(lid)
        if (!NON_STARTER_SLOT.test(String(rp.slotType ?? '').trim())) entry.starting.add(lid)
        leaguesOf.set(uid, entry)
      }
      // A story classified "active" (activated, cleared, returns) is itself the recovery.
      const prior = subject.bucket === 'active' ? 'out' as const : null
      // Built here, sent with the team batch at the end of the run, so the scan never waits on a send.
      const lineupRequests: DispatchNotificationParams[] = []
      const finderHref = finderPlayerHref({ sport: row.sport, sleeperId: binding.identity.sleeperId, name: row.playerName })
      const checks: Array<{ uid: string; impacts: Awaited<ReturnType<typeof resolveLineupImpacts>> }> = []
      const managers = [...leaguesOf]
      while (checks.length < managers.length && (!input?.budget || input.budget.remainingMs() > SEND_RESERVE_MS)) {
        checks.push(...await Promise.all(managers.slice(checks.length, checks.length + LINEUP_CHECKS_AT_ONCE).map(async ([uid, entry]) => ({
          uid,
          impacts: await resolveLineupImpacts({ userId: uid, leagueIds: [...entry.all], startingLeagueIds: [...entry.starting], sport: row.sport,
            sleeperId: binding.identity.sleeperId, playerName: row.playerName, team: playerTeam, bucket: statusBucket(subject.bucket), prior }).catch(() => []),
        }))))
      }
      if (checks.length < managers.length) {
        // Out of time part way through the managers. Nobody has been told, so the row waits whole for the next run.
        considered--
        deferred = rows.length - i
        break
      }
      for (const { uid, impacts } of checks) {
        const copy = lineupImpactCopy(row.playerName, impacts)
        if (!copy) continue
        const impactLeagueIds = impacts.filter(i => i.kind !== 'none').map(i => i.leagueId)
        lineupRequests.push({
          userIds: [uid], leagueIds: impactLeagueIds, leagueId: impactLeagueIds[0] ?? null,
          // Same category as before this rule, so the person's Injury alerts switch still governs it.
          category: 'injury_alerts',
          type: copy.kind === 'starter_out' ? 'injured_starter' : copy.kind,
          title: copy.title, body: copy.body + '\n' + row.headline.slice(0, 300),
          // Owner's rule (2026-11-13): the alert opens the Player Finder on him — every league and platform
          // you have him in, each lineup one tap away. The single-league fix link rides in meta.
          actionHref: finderHref, actionLabel: 'See his leagues', severity: 'high',
          dedupePrefix: deliveryKey + ':lineup', skipChannels: { sms: true },
          meta: { team: playerTeam ?? 'Players without a current team', sport: row.sport, newsCategory: category, injuryHeadline: row.headline,
            lineupImpact: copy.kind, lineupPlayerKey: binding.identity.id, ...(copy.fixHref ? { lineupFixHref: copy.fixHref } : {}),
            playerNews: { ...newsInfo, starter: starterUsers.has(uid), delivery: 'instant', digest: false } },
        })
        for (const [lid, ids] of byLeague) { ids.delete(uid); if (!ids.size) byLeague.delete(lid) }
      }
      const requests: DispatchNotificationParams[] = []
      const base = {type:'player_injury_update', title:row.playerName, body:row.playerName+': '+row.headline,
        severity:'high' as const, dedupePrefix:deliveryKey, actionHref:finderHref, actionLabel:'See his leagues',
        meta:{team:playerTeam??'Players without a current team',injuryHeadline:row.headline,sport:row.sport,newsCategory:category}}
      // Rostered, no lineup change: the bell only, and not in the digest.
      for(const [leagueId,userIds] of byLeague) requests.push({...base,userIds:[...userIds],leagueId,category:'injury_alerts',skipChannels:BELL_ONLY,meta:{...base.meta,lineupBellOnly:true}})
      if(gatedFollowersOnly.length)requests.push({...base,userIds:gatedFollowersOnly,leagueId:null,category:'followed_players',meta:{...base.meta,followed:true}})
      if(teamFollowersOnly.length)requests.push({...base,userIds:teamFollowersOnly,leagueId:null,category:'followed_teams',meta:{...base.meta,followedTeam:teamAbbr}})
      const gated = requests.flatMap(r => playerNewsDispatches(r, plan, newsInfo, isStarter)).map(d =>
        d.meta?.lineupBellOnly ? { ...d, skipChannels: BELL_ONLY, meta: { ...d.meta, playerNews: { ...(d.meta.playerNews as object), digest: false } } } : d)
      // `delivery` is left as the gate set it: the team batch groups one headline's rows by it.
      const outgoing = [...lineupRequests, ...gated]
      const importedManagers = new Set((await claimedImportedRosters()).values())
      const takesFirst = (user: string) => takesAlertBeforeSending(row.sport, user, importedManagers)
      if (!outgoing.length) { await settle(row, 'all-suppressed'); continue }
      injuryBatch.add(outgoing,async (users,failed)=>{
        const toldNow=[...users]
        recipients+=users.size
        followerRecipients+=gatedFollowersOnly.filter(id=>users.has(id)).length
        teamFollowerRecipients+=teamFollowersOnly.filter(id=>users.has(id)).length
        if(toldNow.length){
          await markPlayerNewsTold(toldNow,subject)
          await recordToldAbout(toldNow,news)
          if(teamHeadline)await recordToldAbout(toldNow,teamHeadline,undefined,{storyOnly:true})
          notified++
        }
        await settle(row,failed?'dispatch-failed':toldNow.length?'delivered':'all-suppressed')
      }, {
        take: async user => !takesFirst(user) || claimPlayerNews(user, subject, 'news_check'),
        release: async user => { if (takesFirst(user)) await releasePlayerNews(user, subject) },
      })
      continue
    }

    const icon = CATEGORY_ICONS[category] ?? '📰'
    const label = CATEGORY_LABELS[category] ?? 'News'
    const title = `${icon} ${label}: ${row.playerName}`.slice(0, 256)

    /*
     * Told = only the groups whose dispatch did not throw. A group that threw is left untold and the
     * row is retried; on the retry `alreadyToldAbout` above drops everyone a successful group reached,
     * so the retry reaches exactly the people the failure missed and nobody twice.
     */
    const toldNow: string[] = []
    let anyDispatchFailed = false

    // A trade or a signing changes nobody's lineup: the bell only, except as `rosterNewsPushes` says.
    const rosterSends = [...byLeague].flatMap(([leagueId, ids]) => [true, false].map(pushes => ({
      leagueId, pushes, userIds: [...ids].filter(id => rosterNewsPushes(category, isStarter(id)) === pushes),
    }))).filter(send => send.userIds.length > 0)
    for (const { leagueId, userIds, pushes } of rosterSends) {
      const ok = await sendGated({
        userIds,
        ...(pushes ? {} : { skipChannels: BELL_ONLY }),
        category: isInjury ? 'injury_alerts' : 'league_announcements',
        type: isInjury ? 'player_injury_update' : 'player_news_update',
        title,
        body: row.headline.slice(0, 500),
        leagueId,
        severity: isInjury ? 'high' : 'medium',
        dedupePrefix: deliveryKey,
        meta: { playerName: row.playerName, team: playerTeam, sport: row.sport, newsCategory: category },
      }, plan, newsInfo, isStarter)
      if (!ok) { anyDispatchFailed = true; continue }
      recipients += userIds.length
      toldNow.push(...userIds)
    }

    if (gatedFollowersOnly.length > 0) {
      const ok = await sendGated({
        userIds: gatedFollowersOnly,
        category: 'followed_players',
        type: isInjury ? 'player_injury_update' : 'player_news_update',
        title,
        body: row.headline.slice(0, 500),
        // No league: a follow belongs to none, so no league mute applies either.
        leagueId: null,
        severity: isInjury ? 'high' : 'medium',
        dedupePrefix: deliveryKey,
        meta: { playerName: row.playerName, team: playerTeam, sport: row.sport, newsCategory: category, followed: true },
      }, plan, newsInfo)
      if (ok) {
        recipients += gatedFollowersOnly.length
        followerRecipients += gatedFollowersOnly.length
        toldNow.push(...gatedFollowersOnly)
      } else anyDispatchFailed = true
    }
    if (teamFollowersOnly.length > 0) {
      const ok = await sendGated({
        userIds: teamFollowersOnly,
        category: 'followed_teams',
        type: isInjury ? 'player_injury_update' : 'player_news_update',
        title,
        body: row.headline.slice(0, 500),
        // No league: a team follow belongs to none, so no league mute applies either.
        leagueId: null,
        severity: isInjury ? 'high' : 'medium',
        dedupePrefix: deliveryKey,
        meta: { playerName: row.playerName, team: teamAbbr, sport: row.sport, newsCategory: category, followedTeam: teamAbbr },
      }, plan, newsInfo)
      if (ok) {
        recipients += teamFollowersOnly.length
        teamFollowerRecipients += teamFollowersOnly.length
        toldNow.push(...teamFollowersOnly)
      } else anyDispatchFailed = true
    }
    if (toldNow.length > 0) {
      await markPlayerNewsTold(toldNow, subject)
      await recordToldAbout(toldNow, news)
      if (teamHeadline) await recordToldAbout(toldNow, teamHeadline, undefined, { storyOnly: true })
      notified++
    }
    // Every remaining team follower can be capped out, so "nobody sent and nothing failed" is possible.
    await settle(row, anyDispatchFailed ? 'dispatch-failed' : toldNow.length > 0 ? 'delivered' : 'all-suppressed')
  }

  repeatsSuppressed += await injuryBatch.flush()

  if (stamped.length > 0) {
    await prisma.playerNewsRecord
      .updateMany({ where: { id: { in: stamped } }, data: { notificationDispatchedAt: new Date() } })
      .catch(() => {})
  }

  // `scanned` counts rows actually considered, not rows fetched — otherwise a truncated run
  // reports the same number as a complete one and the deferral is invisible in the response.
  return {
    scanned: considered,
    notified,
    recipients,
    followerRecipients,
    teamFollowerRecipients,
    teamFollowCapped,
    teamFollowFantasySkipped,
    teamFollowSportsbookSkipped,
    noRoster,
    unboundPlayer,
    teamNews,
    deferred,
    repeatsSuppressed,
    retryScheduled,
    ledgerUnpersisted,
  }
}
