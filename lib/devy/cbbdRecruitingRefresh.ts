import { prisma } from '@/lib/prisma'
import { getCbbdRecruits, getCbbdTeamRoster } from '@/lib/cbbd/cbbdFetch'
import { describeCfbdFailure, type CfbdFailureKind } from '@/lib/cfbd-fetch'
import { cfbdBackgroundAllowed } from '@/lib/cfbd-quota'
import { OUTCOME_WINDOW_YEARS } from '@/lib/devy/basketballDraftRates'
import { CBBD_ATHLETE_ESPN_KEY_PREFIX, parseStoredAthleteEspnLinks, type StoredAthleteEspnLinks } from '@/lib/devy/cbbdAthleteEspnLinkStore'
import { linkPairsFromRoster, linksFromPairs, MAX_LINK_SCHOOLS, MAX_UNREAD_SCHOOL_SHARE, readSchoolRoster, writeAthleteEspnLinks } from '@/lib/devy/cbbdAthleteEspnLinkIngest'
import { poorerClassReason, toRecruitClass, writeRecruitClass } from '@/lib/devy/cbbdRecruitsIngest'
import { CBBD_RECRUITS_KEY_PREFIX, parseStoredRecruitClass, type StoredBasketballRecruitClass } from '@/lib/devy/cbbdRecruitsStore'
import { currentNcaabSeasonYear } from '@/lib/espn/ncaabRosterSnapshot'

/**
 * Keeps college basketball recruiting ranks current with nobody running a script (`contracts/cbbd/GAPS.md` B-07
 * limits 1 and 2, B-14). INGESTION: it calls CBBD through the adapter. Run by the import-players intel tick.
 *
 *   1. THE CLASSES. A class still in its draft window is asked for again once a week while it is missing, or while
 *      fewer than `ENOUGH_ATHLETE_IDS` of its recruits carry an athlete id. That is what the class of 2026 waits
 *      for: 0 of its 400 recruits had one on 2026-12-21, and a rank can only be joined by id. One call a class.
 *   2. THE LINKS. The season's athlete id -> ESPN id row, one roster per school (~290 calls), read in slices
 *      across ticks. Started when the season has no row, or when most of its new class is not in the row it has.
 *
 * The prospects themselves are filled by `refreshNcaabProspectProfiles` on the same tick, from the stored rows.
 *
 * ⚠ A CLASS IS NEVER REPLACED BY A POORER ONE (`poorerClassReason`), and a links row is written only when a pass
 * has read its schools, so a CBBD bad day cannot take ranks away.
 *
 * COST. The quota is CFBD football's. Every call is behind the shared background reserve. A normal week is one
 * call; a season's first links pass is about 290, once. The key is never in a result or a log.
 */

/** What has been asked and when, plus a links pass that is part way through. One row, ours alone. */
export const RECRUITING_REFRESH_STATE_KEY = 'cbbd:recruiting-refresh:v1'
export const RECHECK_EVERY_MS = 7 * 24 * 60 * 60 * 1000
/** Classes 2022-2025 settled at 83-88% (measured 2026-12-21); the rest were never linked by CBBD at all. */
export const ENOUGH_ATHLETE_IDS = 0.8
/** The links row is read again when it holds under this share of the newest class's recruits who have an id. */
export const ENOUGH_LINKED = 0.6
export const LINKS_MIN_AGE_MS = 30 * 24 * 60 * 60 * 1000
/** This many schools in a row with no roster at the start of a pass: the season's rosters are not out yet. */
export const NO_ROSTERS_YET_AFTER = 5
/** A pass this old mixes rosters from too far apart to trust its "one id, one player" check. Start again. */
export const MAX_PASS_AGE_MS = 14 * 24 * 60 * 60 * 1000
const CALL_DELAY_MS = 300
/** A call that starts inside this much of the deadline could outlive it. */
const CALL_RUNWAY_MS = 3_000
const EXPIRES_AT = new Date(Date.UTC(2100, 0, 1))

type LinksPass = {
  season: number
  startedAt: string
  schools: string[]
  /** How many of `schools` have been read. */
  next: number
  schoolsRead: number
  unread: string[]
  pairs: Array<[number, string]>
}
type State = { classes: Record<string, string>; linksCheckedAt: { season: number; at: string } | null; pass: LinksPass | null }

type Db = {
  sportsDataCache: {
    findMany(args: { where: { cacheKey: { in: string[] } }; select: { cacheKey: true; data: true } }): Promise<Array<{ cacheKey: string; data: unknown }>>
    findUnique(args: { where: { cacheKey: string }; select: { data: true } }): Promise<{ data: unknown } | null>
    upsert(args: { where: { cacheKey: string }; create: { cacheKey: string; data: never; expiresAt: Date }; update: { data: never; expiresAt: Date } }): Promise<unknown>
  }
}

export type RecruitingRefreshResult = {
  season: number
  calls: number
  classes: Array<{ year: number; outcome: string; recruits?: number; withAthleteId?: number }>
  links: { outcome: 'not due' | 'in progress' | 'no rosters yet' | 'stored' | 'refused' | 'waiting'; schools?: number; read?: number; links?: number; reason?: string }
  /** Why the run ended before its work did. The next tick carries on. */
  stopped: string | null
  errors: string[]
}

const isText = (v: unknown): v is string => typeof v === 'string'
const at = (iso: unknown): number => (isText(iso) && Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : 0)

/** The stored state, or a fresh one. A pass that is not this shape is dropped: it starts again and costs calls, not truth. */
export function parseRefreshState(data: unknown): State {
  const d = (data ?? {}) as Partial<State>
  const classes = Object.fromEntries(Object.entries(d.classes ?? {}).filter(([, v]) => at(v) > 0))
  const c = d.linksCheckedAt
  const p = d.pass
  const passOk =
    !!p && Number.isInteger(p.season) && at(p.startedAt) > 0 && Array.isArray(p.schools) && p.schools.every(isText) &&
    Number.isInteger(p.next) && p.next >= 0 && p.next <= p.schools.length && Number.isInteger(p.schoolsRead) &&
    Array.isArray(p.unread) && p.unread.every(isText) &&
    Array.isArray(p.pairs) && p.pairs.every((x) => Array.isArray(x) && Number.isInteger(x[0]) && isText(x[1]))
  return {
    classes,
    linksCheckedAt: c && Number.isInteger(c.season) && at(c.at) > 0 ? { season: c.season, at: c.at } : null,
    pass: passOk ? p! : null,
  }
}

const withId = (c: StoredBasketballRecruitClass) => c.recruits.filter((r) => r.athleteId != null)

/** Pure: the classes to ask for now, newest first. */
export function classesDue(args: { season: number; now: Date; stored: ReadonlyMap<number, StoredBasketballRecruitClass>; checked: Record<string, string> }): number[] {
  const window = OUTCOME_WINDOW_YEARS.length
  return Array.from({ length: window }, (_, i) => args.season - 1 - i).filter((year) => {
    const row = args.stored.get(year)
    if (args.now.getTime() - Math.max(at(args.checked[year]), at(row?.fetchedAt)) < RECHECK_EVERY_MS) return false
    return !row || row.recruits.length === 0 || withId(row).length < row.recruits.length * ENOUGH_ATHLETE_IDS
  })
}

/** Pure: why the season's links should be read now, or null. */
export function linksDue(args: { season: number; now: Date; row: StoredAthleteEspnLinks | null; newest: StoredBasketballRecruitClass | null; checkedAt: State['linksCheckedAt'] }): string | null {
  const now = args.now.getTime()
  if (args.checkedAt?.season === args.season && now - at(args.checkedAt.at) < RECHECK_EVERY_MS) return null
  if (args.row?.season !== args.season || args.row.links.length === 0) return 'the season has no links'
  if (now - at(args.row.fetchedAt) < LINKS_MIN_AGE_MS) return null
  const ids = args.newest ? withId(args.newest) : []
  if (ids.length === 0) return null
  const linked = new Set(args.row.links.map(([id]) => id))
  const found = ids.filter((r) => linked.has(r.athleteId!)).length
  return found < ids.length * ENOUGH_LINKED ? `${found} of ${ids.length} new recruits are linked` : null
}

/**
 * A failure that is about CBBD and not about the one thing asked: the key, the quota, throttling, no connection. The
 * run ends and the next tick asks again. Only an HTTP error on one class or school is counted against it.
 */
const endsRun = (kind: CfbdFailureKind) => kind !== 'http'

export async function refreshCbbdRecruiting(opts: {
  now?: Date
  /** Epoch ms. No call starts within a few seconds of it. */
  deadlineAt: number
  deps?: {
    db?: Db
    fetchRecruits?: typeof getCbbdRecruits
    fetchRoster?: typeof getCbbdTeamRoster
    quotaAllowed?: () => Promise<{ allowed: boolean; reason: string | null }>
    sleep?: (ms: number) => Promise<void>
    clock?: () => number
  }
}): Promise<RecruitingRefreshResult> {
  const now = opts.now ?? new Date()
  const db = opts.deps?.db ?? (prisma as unknown as Db)
  const fetchRecruits = opts.deps?.fetchRecruits ?? getCbbdRecruits
  const quotaAllowed = opts.deps?.quotaAllowed ?? (() => cfbdBackgroundAllowed(now))
  const sleep = opts.deps?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const clock = opts.deps?.clock ?? Date.now

  const season = currentNcaabSeasonYear(now)
  const result: RecruitingRefreshResult = { season, calls: 0, classes: [], links: { outcome: 'not due' }, stopped: null, errors: [] }
  const years = OUTCOME_WINDOW_YEARS.map((_, i) => season - 1 - i)
  const linksKey = `${CBBD_ATHLETE_ESPN_KEY_PREFIX}${season}`
  const rows = await db.sportsDataCache.findMany({
    where: { cacheKey: { in: [...years.map((y) => `${CBBD_RECRUITS_KEY_PREFIX}${y}`), linksKey, RECRUITING_REFRESH_STATE_KEY] } },
    select: { cacheKey: true, data: true },
  })
  const byKey = new Map(rows.map((r) => [r.cacheKey, r.data]))
  const state = parseRefreshState(byKey.get(RECRUITING_REFRESH_STATE_KEY))
  const before = JSON.stringify(state)
  const stored = new Map<number, StoredBasketballRecruitClass>()
  for (const year of years) {
    const row = parseStoredRecruitClass(byKey.get(`${CBBD_RECRUITS_KEY_PREFIX}${year}`))
    if (row?.classYear === year) stored.set(year, row)
  }

  /** Room and permission for one more call, or why not. */
  const mayCall = async (): Promise<boolean> => {
    if (clock() >= opts.deadlineAt - CALL_RUNWAY_MS) result.stopped = 'time limit'
    else {
      const gate = await quotaAllowed()
      if (!gate.allowed) result.stopped = gate.reason ?? 'CFBD quota reserve'
    }
    if (result.stopped) return false
    if (result.calls > 0) await sleep(CALL_DELAY_MS)
    result.calls++
    return true
  }

  // ── 1. Classes ───────────────────────────────────────────────────────────────────────────────────────
  for (const year of classesDue({ season, now, stored, checked: state.classes })) {
    if (!(await mayCall())) break
    const res = await fetchRecruits(year)
    if (!res.ok) {
      result.errors.push(`class ${year}: ${describeCfbdFailure(res.failure)}`)
      if (endsRun(res.failure.kind)) { result.stopped = `class ${year}: ${res.failure.kind}`; break }
      continue
    }
    // Answered, whatever it said: ask again in a week, not in six hours.
    state.classes[year] = now.toISOString()
    const built = toRecruitClass(year, res.data, now)
    const refused = built.ok ? poorerClassReason(stored.get(year) ?? null, built.row) : built.reason
    if (!built.ok || refused) {
      result.classes.push({ year, outcome: refused ?? 'refused' })
      continue
    }
    await writeRecruitClass(built.row, db)
    stored.set(year, built.row)
    result.classes.push({ year, outcome: 'stored', recruits: built.row.recruits.length, withAthleteId: withId(built.row).length })
  }

  // ── 2. Links ─────────────────────────────────────────────────────────────────────────────────────────
  if (state.pass && (state.pass.season !== season || now.getTime() - at(state.pass.startedAt) > MAX_PASS_AGE_MS)) state.pass = null
  if (!state.pass) {
    const why = linksDue({ season, now, row: parseStoredAthleteEspnLinks(byKey.get(linksKey)), newest: stored.get(season - 1) ?? null, checkedAt: state.linksCheckedAt })
    if (why) {
      const schools = [...new Set([...stored.values()].flatMap((c) => c.recruits.map((r) => r.committedTo?.trim() ?? '')).filter(Boolean))].sort()
      if (schools.length === 0 || schools.length > MAX_LINK_SCHOOLS) result.links = { outcome: 'refused', reason: `${schools.length} schools to read` }
      else state.pass = { season, startedAt: now.toISOString(), schools, next: 0, schoolsRead: 0, unread: [], pairs: [] }
    }
  }
  const pass = state.pass
  if (pass) {
    const finish = (links: RecruitingRefreshResult['links']) => {
      state.pass = null
      state.linksCheckedAt = { season, at: now.toISOString() }
      result.links = { schools: pass.schools.length, read: pass.schoolsRead, ...links }
    }
    while (!result.stopped && pass.next < pass.schools.length) {
      if (!(await mayCall())) break
      const school = pass.schools[pass.next]!
      const read = await readSchoolRoster(season, school, opts.deps?.fetchRoster ?? getCbbdTeamRoster)
      if (!read.ok && read.failure && endsRun(read.failure.kind)) {
        result.errors.push(`${school}: ${describeCfbdFailure(read.failure)}`)
        result.stopped = `roster: ${read.failure.kind}`
        break
      }
      pass.next++
      if (read.ok) {
        pass.schoolsRead++
        pass.pairs.push(...linkPairsFromRoster(read.team))
      } else pass.unread.push(school)
      if (pass.schoolsRead === 0 && pass.unread.length >= NO_ROSTERS_YET_AFTER) break
    }
    if (pass.schoolsRead === 0 && pass.unread.length >= Math.min(NO_ROSTERS_YET_AFTER, pass.schools.length)) {
      finish({ outcome: 'no rosters yet' })
    } else if (pass.next < pass.schools.length) {
      result.links = { outcome: pass.next === 0 ? 'waiting' : 'in progress', schools: pass.schools.length, read: pass.schoolsRead }
    } else if (pass.unread.length > pass.schools.length * MAX_UNREAD_SCHOOL_SHARE) {
      finish({ outcome: 'refused', reason: `${pass.unread.length} of ${pass.schools.length} schools could not be read; nothing was stored` })
    } else {
      const { links, conflicts } = linksFromPairs(pass.pairs)
      await writeAthleteEspnLinks({ season, fetchedAt: now.toISOString(), schoolsRead: pass.schoolsRead, schoolsUnread: pass.unread, links, conflicts }, db)
      finish({ outcome: 'stored', links: links.length })
    }
  }

  if (JSON.stringify(state) !== before) {
    await db.sportsDataCache.upsert({
      where: { cacheKey: RECRUITING_REFRESH_STATE_KEY },
      create: { cacheKey: RECRUITING_REFRESH_STATE_KEY, data: state as never, expiresAt: EXPIRES_AT },
      update: { data: state as never, expiresAt: EXPIRES_AT },
    })
  }
  return result
}
