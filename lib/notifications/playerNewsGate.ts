import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { readPlayerNewsLevel, routePlayerNews, type PlayerNewsLevel, type PlayerNewsRelation } from '@/lib/notification-settings/playerNewsLevel'
import { isHostedAlertSport } from './hostedRosterAlerts'
import { isInstantBucket, type StatusBucket } from './playerNewsStatus'
import type { DispatchNotificationParams } from './NotificationDispatcher'

/**
 * The one gate every player-news sender goes through (owner's call, 2026-10-22). It decides, per
 * person, whether a story is pushed now, saved for the daily digest, or not sent at all.
 *
 *   1. LEVEL — the person's Settings › Notifications › Player news choice (playerNewsLevel.ts).
 *   2. ONE ALERT PER PLAYER, PER STATUS, PER DAY, ACROSS EVERY SENDER — the news feed
 *      (PlayerNewsNotificationService), the injury sync (engagement-alerts/injuryAlerts) and the team
 *      workspace alerts all claim the same key: `pn-told:v1:<ET day>:<user>:<player>:<status>`. A
 *      player ruled out by two feeds and in three leagues is one alert; a player going from
 *      questionable to out the same day is still a second, because the status changed.
 *   3. CHANNELS — instant is push + bell and never email; digest is the bell only, and the daily
 *      "Roster news" email (playerNewsDigest.ts) collects it.
 *
 * `plan` reads; `markTold` writes AFTER a successful send, so a failed dispatch retries cleanly.
 * Reads fail OPEN to today's behaviour minus email: unreadable levels read as the default, an
 * unreadable ledger as "nobody told yet".
 */

const TOLD_TTL_MS = 3 * 86_400_000

export type PlayerNewsSubject = {
  /** PlayerIdentityMap.id when known — shared by every sender — else a sender-scoped stable key. */
  playerKey: string
  /** The status bucket for injury news, or `news:<category>` for a trade, signing, release… */
  bucket: StatusBucket | `news:${string}`
}

/** Legacy classification retained for source metadata; all relevant news now uses instant delivery. */
const INSTANT_NEWS = /^news:(trade|release|signing|suspension|roster_move|waiver|retirement)$/

function subjectIsInstantWorthy(subject: PlayerNewsSubject): boolean {
  return subject.bucket.startsWith('news:') ? INSTANT_NEWS.test(subject.bucket) : isInstantBucket(subject.bucket as StatusBucket)
}

export type PlayerNewsPlan = { instant: string[]; digest: string[]; suppressed: string[] }

function easternDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export function toldKey(userId: string, subject: PlayerNewsSubject, now: Date): string {
  return `pn-told:v1:${easternDay(now)}:${userId}:${subject.playerKey}:${subject.bucket}`
}

type Deps = {
  readLevels?: (ids: string[]) => Promise<Map<string, PlayerNewsLevel>>
  readTold?: (keys: string[]) => Promise<Set<string>>
  now?: Date
}

async function readLevels(ids: string[]): Promise<Map<string, PlayerNewsLevel>> {
  const rows = await prisma.userProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true, notificationPreferences: true } })
  return new Map(rows.map(r => [r.userId, readPlayerNewsLevel(r.notificationPreferences)]))
}

async function readTold(keys: string[]): Promise<Set<string>> {
  const rows = await prisma.sportsDataCache.findMany({ where: { cacheKey: { in: keys } }, select: { cacheKey: true } })
  return new Set(rows.map(r => r.cacheKey))
}

/**
 * Which of these people already have this alert today. `planPlayerNews` suppresses them whatever else it
 * finds, so a sender can leave them out before any expensive per-person work. Unreadable = nobody.
 */
export async function alreadyToldPlayerNews(userIds: string[], subject: PlayerNewsSubject, now: Date = new Date()): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter(Boolean))]
  if (!ids.length) return new Set()
  const told = await readTold(ids.map(id => toldKey(id, subject, now))).catch(() => new Set<string>())
  return new Set(ids.filter(id => told.has(toldKey(id, subject, now))))
}

export async function planPlayerNews(
  userIds: string[],
  subject: PlayerNewsSubject,
  relationOf: (userId: string) => PlayerNewsRelation,
  deps: Deps = {},
): Promise<PlayerNewsPlan> {
  const plan: PlayerNewsPlan = { instant: [], digest: [], suppressed: [] }
  const ids = [...new Set(userIds.filter(Boolean))]
  if (!ids.length) return plan
  const now = deps.now ?? new Date()
  const keys = new Map(ids.map(id => [id, toldKey(id, subject, now)]))
  const [levels, told] = await Promise.all([
    (deps.readLevels ?? readLevels)(ids).catch(() => new Map<string, PlayerNewsLevel>()),
    (deps.readTold ?? readTold)([...keys.values()]).catch(() => new Set<string>()),
  ])
  const instantWorthy = subjectIsInstantWorthy(subject)
  for (const id of ids) {
    if (told.has(keys.get(id)!)) { plan.suppressed.push(id); continue }
    const route = routePlayerNews(levels.get(id) ?? readPlayerNewsLevel(null), relationOf(id), { instantWorthy })
    if (route === 'drop') plan.suppressed.push(id)
    else plan[route].push(id)
  }
  return plan
}

/** Record that these people were told. Best effort: a lost write costs at most one repeat. */
export async function markPlayerNewsTold(userIds: string[], subject: PlayerNewsSubject, now: Date = new Date()): Promise<void> {
  const ids = [...new Set(userIds.filter(Boolean))]
  if (!ids.length) return
  try {
    await prisma.sportsDataCache.createMany({
      data: ids.map(id => ({ cacheKey: toldKey(id, subject, now), expiresAt: new Date(now.getTime() + TOLD_TTL_MS), data: { at: now.toISOString() } as Prisma.InputJsonValue })),
      skipDuplicates: true,
    })
  } catch {
    // Best effort, as documented above.
  }
}

/** Every status a story can state clearly. A headline that states none of them is 'other'. */
const CLEAR_STATUSES: readonly StatusBucket[] = ['ir', 'suspended', 'out', 'doubtful', 'questionable', 'active']

/**
 * News about a player on your own team that changes no lineup: the in-app bell, nothing that buzzes
 * (owner, 2026-10-25, and again 2026-12-31 after pushes had been switched on for all of it). Every sender
 * uses this one value. People who only FOLLOW the player or his team asked to hear, and keep their push.
 */
export const BELL_ONLY = { sms: true, email: true, push: true } as const

/** Not injuries, but he cannot play: for a manager starting him, a suspension or a release still pushes. */
const CANNOT_PLAY = new Set(['suspension', 'release'])

/** Does a story other than an injury still reach the phone of a manager who has him? */
export function rosterNewsPushes(category: string, starter: boolean): boolean {
  return starter && CANNOT_PLAY.has(category)
}

/** The two senders that can reach the same manager about the same injury. */
export type InjuryNewsSender = 'injury_sync' | 'news_check'

/**
 * Must this person's alert be taken (`claimPlayerNews`) before it is sent? Both senders ask here, so they agree.
 *
 * Yes where both of them can reach the same person: everybody in the sports of ./hostedRosterAlerts.ts, and in
 * any sport everybody in `managers`: whoever has this player on a team, hosted or imported, or claimed any
 * imported team. Somebody who only follows him hears from the news check alone and keeps plan-then-mark.
 */
export function takesAlertBeforeSending(sport: string, userId: string, managers: ReadonlySet<string>): boolean {
  return isHostedAlertSport(sport) || managers.has(userId)
}

/** The told record starts over at midnight Eastern, while west coast games are still being played. */
const OVERNIGHT_MS = 3 * 3_600_000

/**
 * Take this alert for one person, right before sending it. False = they already have it; send nothing.
 *
 * `planPlayerNews` reads the told record well before the news check sends, and the injury sync runs every
 * two minutes beside it, so both could find a manager untold and both send. Here the record is written
 * first, and the row's primary key lets exactly one sender win. A failed send must give it back
 * (`releasePlayerNews`), or the retry finds it taken.
 *
 * It also refuses what the OTHER sender already covered under a different key:
 *   - the same status, told just before midnight;
 *   - a headline that states no clear status, about a player whose status they were told today ("Out" from
 *     the sync, then "Smith to miss Wednesday's game" from the feed).
 *
 * Who is asked for is `takesAlertBeforeSending`. An unreadable record reads as "not told", as everywhere in
 * this file.
 */
export async function claimPlayerNews(userId: string, subject: PlayerNewsSubject, sender: InjuryNewsSender, now: Date = new Date()): Promise<boolean> {
  const buckets = subject.bucket === 'other' ? [subject.bucket, ...CLEAR_STATUSES] : [subject.bucket]
  const covering = [now, new Date(now.getTime() - OVERNIGHT_MS)].flatMap(at => buckets.map(bucket => toldKey(userId, { ...subject, bucket }, at)))
  try {
    const rows = await prisma.sportsDataCache.findMany({ where: { cacheKey: { in: [...new Set(covering)] } }, select: { data: true } })
    const toldByOther = rows.some(row => {
      const by = (row.data as { by?: unknown } | null)?.by
      return typeof by === 'string' && by !== sender
    })
    if (toldByOther) return false
    const taken = await prisma.sportsDataCache.createMany({
      data: [{ cacheKey: toldKey(userId, subject, now), expiresAt: new Date(now.getTime() + TOLD_TTL_MS), data: { at: now.toISOString(), by: sender } as Prisma.InputJsonValue }],
      skipDuplicates: true,
    })
    return taken.count > 0
  } catch {
    return true
  }
}

/** Give a claim back after a failed send, so the next run can try again. */
export async function releasePlayerNews(userId: string, subject: PlayerNewsSubject, now: Date = new Date()): Promise<void> {
  try {
    await prisma.sportsDataCache.deleteMany({ where: { cacheKey: toldKey(userId, subject, now) } })
  } catch {
    // Best effort: a claim that cannot be given back costs this alert, never a repeat.
  }
}

/** What the daily digest needs to group a bell row by league, team and position. */
type PlayerNewsDigestInfo = { playerName: string; team?: string | null; position?: string | null; status?: string | null; starter?: boolean }

/**
 * The two dispatches a plan becomes. Instant: push + bell, never email. Digest: bell only.
 * `params.skipChannels` can only quieten the instant half: pass `BELL_ONLY` for news that changes no lineup.
 * Both bell rows carry `meta.playerNews`, which is what the daily digest email reads.
 */
export function playerNewsDispatches(
  params: DispatchNotificationParams,
  plan: PlayerNewsPlan,
  info: PlayerNewsDigestInfo,
  starterOf: (userId: string) => boolean = () => info.starter === true,
): DispatchNotificationParams[] {
  const out: DispatchNotificationParams[] = []
  const skip = {
    instant: { ...params.skipChannels, sms: params.skipChannels?.sms ?? true, email: true },
    digest: { ...params.skipChannels, sms: true, email: true, push: true },
  }
  for (const delivery of ['instant', 'digest'] as const) {
    const ids = params.userIds.filter(id => plan[delivery].includes(id))
    for (const starter of [true, false]) {
      const group = ids.filter(id => starterOf(id) === starter)
      if (group.length) out.push({ ...params, userIds: group, meta: { ...(params.meta ?? {}), playerNews: { ...info, starter, delivery } }, skipChannels: skip[delivery] })
    }
  }
  return out
}

/** One person's player-news level; the default when it cannot be read. */
export async function readPlayerNewsLevelFor(userId: string): Promise<PlayerNewsLevel> {
  try {
    return (await readLevels([userId])).get(userId) ?? readPlayerNewsLevel(null)
  } catch {
    return readPlayerNewsLevel(null)
  }
}

/**
 * Claim today's one designed player-news email for this person (Eastern day). True = this caller may
 * send it. A claim that cannot be written reads as already used: an extra email is the failure this
 * exists to prevent.
 */
export async function claimPlayerNewsEmailToday(userId: string, now: Date = new Date()): Promise<boolean> {
  try {
    await prisma.sportsDataCache.create({ data: { cacheKey: `pn-email:v1:${easternDay(now)}:${userId}`, expiresAt: new Date(now.getTime() + TOLD_TTL_MS), data: { at: now.toISOString() } as Prisma.InputJsonValue } })
    return true
  } catch {
    return false
  }
}
