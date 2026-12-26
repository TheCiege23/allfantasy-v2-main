/**
 * THE WEEKLY FUNNEL: how it counts. PURE. The reads are in `./WeeklyFunnelService.ts`.
 *
 *   - One person counts ONCE per step, in the week they first took it.
 *   - A browser that later signed up IS that account, so a visit and the sign-up it led to are one person
 *     with one source: the first real one on file for them, whichever step it was stored on.
 *   - A visit by someone who already has an account is not a new visitor.
 *   - A step that has never been recorded, or was not recorded yet in a given week, is `null` and shown as a
 *     dash. A zero would read as "nobody did it".
 */
import { namesASource, normalizePlatform, SHARED_REPORT_SOURCE } from '@/lib/analytics/attribution'

export const FUNNEL_STEPS = [
  { key: 'landing', label: 'Visited', short: 'Visited' },
  { key: 'username', label: 'Entered a username', short: 'Username' },
  { key: 'report', label: 'Saw a report', short: 'Report' },
  { key: 'signup', label: 'Signed up', short: 'Signed up' },
  { key: 'import', label: 'Imported a league', short: 'Imported' },
  { key: 'returned', label: 'Came back the next week', short: 'Came back' },
  { key: 'shared', label: 'Shared a report', short: 'Shared' },
  { key: 'opened', label: 'Opened a shared report', short: 'Opened' },
  { key: 'subscribed', label: 'Subscribed', short: 'Subscribed' },
] as const

export type StepKey = (typeof FUNNEL_STEPS)[number]['key']
/** Steps taken before there is an account, so nobody can say yet whether it was a commissioner. */
const BEFORE_ACCOUNT: ReadonlySet<StepKey> = new Set(['landing', 'username', 'report'])

export type Role = 'commissioner' | 'player'
export type AppPlatform = 'web' | 'ios_app' | 'android_app'

export type StoredTouch = {
  source: string | null
  medium: string | null
  campaign: string | null
  referralCode: string | null
  referrerHost: string | null
  /** When the visitor first arrived this way. */
  at: string | null
}

/** A step stored as an analytics row. */
export const STORED_STEPS = ['landing', 'username', 'report', 'shared', 'opened'] as const
type StoredStep = (typeof STORED_STEPS)[number]
const isStored = (key: StepKey): key is StoredStep => (STORED_STEPS as readonly string[]).includes(key)
export type StepRow = { step: StoredStep; sessionId: string | null; userId: string | null; at: Date }
export type AccountRow = {
  id: string
  createdAt: Date
  firstImportAt: Date | null
  /** First opened AllFantasy 7 to 13 days after that import. */
  returnedAt: Date | null
  subscribedAt: Date | null
  /** Null until a league says which. */
  role: Role | null
}
type Who = { sessionId: string | null; userId: string | null }

export type WeeklyFunnelInput = {
  rows: readonly StepRow[]
  accounts: readonly AccountRow[]
  /** Browser → account, oldest first. */
  links: readonly { sessionId: string; userId: string }[]
  touches: readonly (Who & { touch: StoredTouch })[]
  platforms: readonly (Who & { platform: AppPlatform; at: Date })[]
  internalUserIds: ReadonlySet<string>
  /** Week keys, oldest first. */
  weeks: readonly string[]
  weekOf: (at: Date) => string
  /** When each stored step was first ever recorded. Absent: never. */
  recordedSince: Partial<Record<StepRow['step'], Date>>
  now: Date
}

export type WeeklyFunnelFilter = { source?: string | null; platform?: AppPlatform | null; role?: Role | null }

type Counts = Record<StepKey, number | null>
export type WeeklyFunnel = {
  steps: { key: StepKey; label: string; total: number | null; weeks: (number | null)[] }[]
  sources: { key: string; label: string; counts: Counts }[]
  /** Commissioners who imported and came back, whatever the filter. */
  goal: { cameBack: number; stillHaveTime: number }
}

const DAY = 86_400_000
export const GOAL_DAYS = 30
export const RETURN_FROM_DAYS = 7
export const RETURN_BEFORE_DAYS = 14

const PLATFORM_NAMES: Record<string, string> = {
  tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', x: 'X', youtube: 'YouTube', discord: 'Discord', reddit: 'Reddit', email: 'Email',
}
const PAID_MEDIUM = /^(?:cpc|ppc|cpm|cpv|paid|display)|paid/i
const SEARCH_HOST = /(?:^|\.)(?:google|bing|duckduckgo|ecosia|brave|yandex|baidu)\.|search\.yahoo\.|googlequicksearchbox/i

/** How rows stored before 2026-12-24 name the Android app: as if it were a site that referred the visitor. */
const ANDROID_APP_HOST = 'ai.allfantasy.app'

/** The group a touch belongs to. Read from its raw fields, so rows stored under older rules group the same way. */
export function sourceGroup(touch: StoredTouch | null, platform: AppPlatform = 'web'): { key: string; label: string } {
  if (!touch || !namesASource(touch)) {
    // A store does not say what sent someone to it, but the store is where they came from.
    if (platform === 'ios_app') return { key: 'app_store', label: 'App Store' }
    if (platform === 'android_app') return { key: 'google_play', label: 'Google Play' }
    return { key: 'direct', label: 'Direct or unknown' }
  }
  return siteGroup(touch)
}

function siteGroup(touch: StoredTouch): { key: string; label: string } {
  // Before the site it was posted on: a link shared in Discord is a share, whoever hosts the chat.
  if (touch.source === SHARED_REPORT_SOURCE) return { key: SHARED_REPORT_SOURCE, label: 'Shared report' }
  const platform = normalizePlatform(touch.source, touch.referrerHost)
  const name = PLATFORM_NAMES[platform]
  const paid = PAID_MEDIUM.test(touch.medium ?? '')
  if (name) return paid ? { key: `${platform}_ads`, label: `${name} ads` } : { key: platform, label: name }
  if (paid) return { key: 'other_ads', label: 'Other ads' }
  if (!touch.source && touch.referralCode) return { key: 'referral', label: 'Referral link' }
  if (!touch.source && SEARCH_HOST.test(touch.referrerHost ?? '')) return { key: 'search', label: 'Search' }
  return { key: 'other', label: 'Other sites' }
}

type Person = {
  steps: Partial<Record<StepKey, Date>>
  role: Role | null
  touch: StoredTouch | null
  platforms: { platform: AppPlatform; at: Date }[]
}

/**
 * Where someone first used us. The Android app looks like an ordinary browser until its own daily ping says
 * otherwise, so an app seen within a day of the first sign of them beats "web".
 */
function firstPlatform(seen: Person['platforms']): AppPlatform {
  if (seen.length === 0) return 'web'
  const first = Math.min(...seen.map((s) => s.at.getTime()))
  return seen.find((s) => s.platform !== 'web' && s.at.getTime() - first < DAY)?.platform ?? 'web'
}

function resolvePeople(input: WeeklyFunnelInput): Person[] {
  const accountOf = new Map<string, string>()
  const ours = new Set<string>()
  for (const { sessionId, userId } of input.links) {
    if (input.internalUserIds.has(userId)) ours.add(sessionId)
    if (!accountOf.has(sessionId)) accountOf.set(sessionId, userId)
  }

  const people = new Map<string, Person>()
  const accountCreated = new Map<string, Date>()
  for (const a of input.accounts) {
    if (input.internalUserIds.has(a.id)) continue
    accountCreated.set(a.id, a.createdAt)
    people.set(a.id, {
      role: a.role,
      touch: null,
      platforms: [],
      steps: {
        signup: a.createdAt,
        ...(a.firstImportAt ? { import: a.firstImportAt } : {}),
        ...(a.returnedAt ? { returned: a.returnedAt } : {}),
        ...(a.subscribedAt ? { subscribed: a.subscribedAt } : {}),
      },
    })
  }

  /** Null for our own accounts and browsers. */
  const idOf = ({ sessionId, userId }: Who): string | null => {
    if ((userId && input.internalUserIds.has(userId)) || (sessionId && ours.has(sessionId))) return null
    return userId ?? (sessionId ? (accountOf.get(sessionId) ?? `browser:${sessionId}`) : null)
  }

  for (const row of input.rows) {
    const id = idOf(row)
    if (!id) continue
    const signedUp = accountCreated.get(id)
    if (signedUp && BEFORE_ACCOUNT.has(row.step) && row.at > signedUp) continue
    const person = people.get(id) ?? { steps: {}, role: null, touch: null, platforms: [] }
    const earlier = person.steps[row.step]
    if (!earlier || row.at < earlier) person.steps[row.step] = row.at
    people.set(id, person)
  }
  for (const { touch, ...who } of input.touches) {
    const person = people.get(idOf(who) ?? '')
    if (!person) continue
    if (touch.referrerHost === ANDROID_APP_HOST && touch.at) person.platforms.push({ platform: 'android_app', at: new Date(touch.at) })
    if (!namesASource(touch)) continue
    if (!person.touch || (touch.at ?? '~') < (person.touch.at ?? '~')) person.touch = touch
  }
  for (const { platform, at, ...who } of input.platforms) people.get(idOf(who) ?? '')?.platforms.push({ platform, at })
  return [...people.values()]
}

export function buildWeeklyFunnel(input: WeeklyFunnelInput, filter: WeeklyFunnelFilter = {}): WeeklyFunnel {
  const column = new Map(input.weeks.map((w, i) => [w, i]))
  const people = resolvePeople(input)

  /** The first column with data for a step, or null when the step has none to show. */
  const firstColumn = (key: StepKey): number | null => {
    if (filter.role && BEFORE_ACCOUNT.has(key)) return null
    if (!isStored(key)) return 0
    const since = input.recordedSince[key]
    if (!since) return null
    const week = input.weekOf(since)
    if (week <= input.weeks[0]!) return 0
    return column.get(week) ?? null
  }
  const starts = Object.fromEntries(FUNNEL_STEPS.map((s) => [s.key, firstColumn(s.key)])) as Record<StepKey, number | null>
  const emptyCounts = () => Object.fromEntries(FUNNEL_STEPS.map((s) => [s.key, starts[s.key] === null ? null : 0])) as Counts

  const byWeek = Object.fromEntries(FUNNEL_STEPS.map((s) => [s.key, input.weeks.map(() => 0)])) as Record<StepKey, number[]>
  const bySource = new Map<string, WeeklyFunnel['sources'][number]>()
  const goal = { cameBack: 0, stillHaveTime: 0 }
  const now = input.now.getTime()

  for (const person of people) {
    if (person.role === 'commissioner' && person.steps.import) {
      const { returned } = person.steps
      if (returned && now - returned.getTime() < GOAL_DAYS * DAY) goal.cameBack++
      if (!returned && now - person.steps.import.getTime() < RETURN_BEFORE_DAYS * DAY) goal.stillHaveTime++
    }
    if (filter.role && person.role !== filter.role) continue
    const platform = firstPlatform(person.platforms)
    if (filter.platform && platform !== filter.platform) continue

    const group = sourceGroup(person.touch, platform)
    for (const { key } of FUNNEL_STEPS) {
      const at = person.steps[key]
      const col = at ? column.get(input.weekOf(at)) : undefined
      if (col === undefined || starts[key] === null) continue
      const source = bySource.get(group.key) ?? { ...group, counts: emptyCounts() }
      source.counts[key] = (source.counts[key] ?? 0) + 1
      bySource.set(group.key, source)
      if (!filter.source || filter.source === group.key) byWeek[key][col]!++
    }
  }

  const size = (s: { counts: Counts }) => FUNNEL_STEPS.reduce((sum, { key }) => sum + (s.counts[key] ?? 0), 0)
  return {
    steps: FUNNEL_STEPS.map(({ key, label }) => {
      const start = starts[key]
      return {
        key,
        label,
        total: start === null ? null : byWeek[key].reduce((a, b) => a + b, 0),
        weeks: byWeek[key].map((n, i) => (start === null || i < start ? null : n)),
      }
    }),
    sources: [...bySource.values()].sort((a, b) => size(b) - size(a) || a.label.localeCompare(b.label)),
    goal,
  }
}
