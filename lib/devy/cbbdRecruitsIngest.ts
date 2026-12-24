import { prisma } from '@/lib/prisma'
import { getCbbdRecruits, type CbbdRecruit } from '@/lib/cbbd/cbbdFetch'
import { describeCfbdFailure } from '@/lib/cfbd-fetch'
import { cfbdBackgroundAllowed } from '@/lib/cfbd-quota'
import { lastFinalDraftYear } from '@/lib/devy/cbbdDraftHistoryIngest'
import {
  CBBD_RECRUITS_KEY_PREFIX,
  parseStoredRecruitClass,
  type BasketballPosition,
  type StoredBasketballRecruit,
  type StoredBasketballRecruitClass,
} from '@/lib/devy/cbbdRecruitsStore'

/**
 * College basketball recruiting classes, as CBBD reports them: the WRITER of `cbbd:recruits:v1:<classYear>`
 * (`contracts/cbbd/GAPS.md` B-04 step 2). INGESTION: the third module that imports the CBBD adapter.
 *
 * Written from `contracts/cbbd/fixtures/recruiting-2019.json` (captured 2026-12-21, 534 rows) and nothing else:
 *
 *   athleteId  the row's own `athleteId`, the same id `/draft/picks` uses (James Wiseman is 34891 in both).
 *              Null on 102 of the 534 rows; those recruits are stored and counted, and can never join a pick.
 *   ranking    national rank, 1 = best. Unique through 150; recruits with the same rating share a rank below.
 *   position   PG / SG / CG / SF / PF / C on the wire. Stored in the draft feed's G / F / C:
 *              PG, SG, CG -> G; SF, PF -> F; C -> C. Anything else is stored as null, never guessed.
 *
 * ONE CALL PER CLASS. A stored class is skipped unless the run is asked to refresh it: its ranks do not change, but
 * CBBD fills in athlete ids after a class enrolls (0 of 400 on the class of 2026 in December 2026). A refresh never
 * replaces a class with a poorer one (`poorerClassReason`). The weekly refresh is `lib/devy/cbbdRecruitingRefresh.ts`.
 *
 * COST. The quota is CFBD football's (same key, same month): the backfill stops at the shared background
 * reserve (`cfbdBackgroundAllowed`), paces its calls and refuses a range wider than `MAX_RECRUIT_BACKFILL_YEARS`.
 *
 * The key is never in a result or a log: it travels only as the Bearer header inside `cfbdGet`, and every
 * failure is reported through `describeCfbdFailure`.
 */

export const RECRUITS_SOURCE_PATH = '/recruiting/players'
/** The earliest class the backfill accepts. CBBD's coverage before it is unmeasured. */
export const EARLIEST_RECRUIT_CLASS = 2000
/** The default first class: its outcome window (2010-2014) starts at the first stored draft. */
export const DEFAULT_RECRUIT_BACKFILL_FROM = 2009
/** A class is drafted in C+1..C+5, so the newest class whose window has closed is five drafts back. */
export const RECRUIT_OUTCOME_WINDOW_YEARS = 5
export const MAX_RECRUIT_BACKFILL_YEARS = 30
export const DEFAULT_RECRUIT_BACKFILL_DELAY_MS = 2_000
/** A past class does not change, so its row is kept indefinitely. */
export const RECRUITS_EXPIRES_AT = new Date(Date.UTC(2100, 0, 1))

const WIRE_POSITIONS: Record<string, BasketballPosition> = { PG: 'G', SG: 'G', CG: 'G', SF: 'F', PF: 'F', C: 'C' }

/** The wire position in the draft feed's vocabulary, or null when it is not one the capture shows. */
export function recruitPosition(wire: unknown): BasketballPosition | null {
  return typeof wire === 'string' ? WIRE_POSITIONS[wire.trim().toUpperCase()] ?? null : null
}

/** The newest class whose five-draft window has closed. */
export function lastClosedRecruitClass(now: Date): number {
  return lastFinalDraftYear(now) - RECRUIT_OUTCOME_WINDOW_YEARS
}

const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null)

/**
 * Pure: one `/recruiting/players?year=Y` response -> the stored class, or why it must not be stored. Refuses an
 * empty response (it would read as "nobody was recruited"), a row from another class, a row with no name, and an
 * athlete id that appears twice (one of the two would be counted against the wrong recruit).
 */
export function toRecruitClass(
  classYear: number,
  response: unknown,
  now: Date,
): { ok: true; row: StoredBasketballRecruitClass } | { ok: false; reason: string } {
  if (!Array.isArray(response)) return { ok: false, reason: 'response is not an array' }
  if (response.length === 0) return { ok: false, reason: 'no recruits published' }
  const recruits: StoredBasketballRecruit[] = []
  const seen = new Set<number>()
  for (const raw of response as Array<Partial<CbbdRecruit>>) {
    if (int(raw?.year) !== classYear) return { ok: false, reason: `a recruit reports class ${String(raw?.year)}, not ${classYear}` }
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!name) return { ok: false, reason: 'a recruit has no name' }
    const athleteId = int(raw.athleteId)
    if (athleteId != null) {
      if (seen.has(athleteId)) return { ok: false, reason: `athlete id ${athleteId} appears twice` }
      seen.add(athleteId)
    }
    const rank = int(raw.ranking)
    const school = (raw.committedTo as { name?: unknown } | null | undefined)?.name
    const committedTo = typeof school === 'string' && school.trim() ? school.trim() : null
    recruits.push({ athleteId, name, position: recruitPosition(raw.position), nationalRank: rank != null && rank >= 1 ? rank : null, committedTo })
  }
  recruits.sort((a, b) => (a.nationalRank ?? Number.MAX_SAFE_INTEGER) - (b.nationalRank ?? Number.MAX_SAFE_INTEGER))
  return { ok: true, row: { classYear, fetchedAt: now.toISOString(), source: `${RECRUITS_SOURCE_PATH}?year=${classYear}`, recruits } }
}

/** A class may lose this share of its rows between two reads: CBBD does drop duplicates and withdrawn recruits. */
const MAX_ROWS_LOST = 0.1

/**
 * Pure: why `next` must not replace `stored`, or null. An id CBBD once gave and no longer does would unlink a
 * prospect who has a rank today, and a short answer would drop recruits from the class.
 */
export function poorerClassReason(stored: StoredBasketballRecruitClass | null, next: StoredBasketballRecruitClass): string | null {
  if (!stored || stored.recruits.length === 0) return null
  const ids = (c: StoredBasketballRecruitClass) => c.recruits.filter((r) => r.athleteId != null).length
  if (next.recruits.length < stored.recruits.length * (1 - MAX_ROWS_LOST)) return `kept the stored class: ${next.recruits.length} recruits now, ${stored.recruits.length} stored`
  if (ids(next) < ids(stored)) return `kept the stored class: ${ids(next)} athlete ids now, ${ids(stored)} stored`
  return null
}

type CacheDb = {
  sportsDataCache: {
    findUnique(args: { where: { cacheKey: string }; select: { data: true } }): Promise<{ data: unknown } | null>
    upsert(args: { where: { cacheKey: string }; create: { cacheKey: string; data: never; expiresAt: Date }; update: { data: never; expiresAt: Date } }): Promise<unknown>
  }
}

/** Write one class. Upsert of that class's key only: no other row is touched. */
export async function writeRecruitClass(row: StoredBasketballRecruitClass, db: CacheDb = prisma as unknown as CacheDb): Promise<void> {
  const cacheKey = `${CBBD_RECRUITS_KEY_PREFIX}${row.classYear}`
  await db.sportsDataCache.upsert({
    where: { cacheKey },
    create: { cacheKey, data: row as never, expiresAt: RECRUITS_EXPIRES_AT },
    update: { data: row as never, expiresAt: RECRUITS_EXPIRES_AT },
  })
}

export type RecruitBackfillYearResult =
  | { year: number; status: 'stored'; recruits: number; withAthleteId: number; ranked: number; withPosition: number }
  | { year: number; status: 'skipped'; reason: string }
  | { year: number; status: 'error'; reason: string }

export type RecruitBackfillResult = {
  from: number
  to: number
  calls: number
  years: RecruitBackfillYearResult[]
  /** Set when the run stopped before the end of its range; the rows already written stand. */
  stoppedEarly: string | null
}

export type RecruitBackfillDeps = {
  db?: CacheDb
  fetchRecruits?: typeof getCbbdRecruits
  quotaAllowed?: () => Promise<{ allowed: boolean; reason: string | null }>
  sleep?: (ms: number) => Promise<void>
}

/** Validate a requested range against today. Returns the reason it is refused, or null. */
export function recruitBackfillRangeError(from: number, to: number, now: Date, maxYears = MAX_RECRUIT_BACKFILL_YEARS): string | null {
  const newest = now.getUTCFullYear()
  if (!Number.isInteger(from) || !Number.isInteger(to)) return 'years must be whole numbers'
  if (from < EARLIEST_RECRUIT_CLASS) return `from must be ${EARLIEST_RECRUIT_CLASS} or later`
  if (to > newest) return `to must be ${newest} or earlier`
  if (from > to) return 'from is after to'
  if (to - from + 1 > maxYears) return `${to - from + 1} years is more than the ${maxYears} one run may cover`
  return null
}

/**
 * Store every recruiting class in [from, to] not already stored. Idempotent: a second run over the same range
 * makes no call. With `refresh`, stored classes are fetched again too. Bounded: refuses a range outside `recruitBackfillRangeError`, and stops, keeping what it
 * wrote, on the first failed call or when the shared quota reserve is reached. Paced: `delayMs` between calls.
 */
export async function backfillCbbdRecruits(opts: {
  from?: number
  to?: number
  now?: Date
  delayMs?: number
  maxYears?: number
  dryRun?: boolean
  /** Fetch classes already stored as well, and replace each unless the answer is poorer. */
  refresh?: boolean
  deps?: RecruitBackfillDeps
} = {}): Promise<RecruitBackfillResult> {
  const now = opts.now ?? new Date()
  const from = opts.from ?? DEFAULT_RECRUIT_BACKFILL_FROM
  const to = opts.to ?? lastClosedRecruitClass(now)
  const delayMs = Math.max(0, opts.delayMs ?? DEFAULT_RECRUIT_BACKFILL_DELAY_MS)
  const db = opts.deps?.db ?? (prisma as unknown as CacheDb)
  const fetchRecruits = opts.deps?.fetchRecruits ?? getCbbdRecruits
  const quotaAllowed = opts.deps?.quotaAllowed ?? (() => cfbdBackgroundAllowed(now))
  const sleep = opts.deps?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))

  const refused = recruitBackfillRangeError(from, to, now, opts.maxYears ?? MAX_RECRUIT_BACKFILL_YEARS)
  if (refused) throw new Error(`recruiting backfill refused: ${refused}`)

  const years: RecruitBackfillYearResult[] = []
  let calls = 0
  for (let year = from; year <= to; year++) {
    const key = `${CBBD_RECRUITS_KEY_PREFIX}${year}`
    const existing = parseStoredRecruitClass((await db.sportsDataCache.findUnique({ where: { cacheKey: key }, select: { data: true } }))?.data)
    if (existing && existing.recruits.length > 0 && !opts.refresh) {
      years.push({ year, status: 'skipped', reason: 'already stored' })
      continue
    }
    if (opts.dryRun) {
      years.push({ year, status: 'skipped', reason: 'dry run: would fetch' })
      continue
    }
    const gate = await quotaAllowed()
    if (!gate.allowed) return { from, to, calls, years, stoppedEarly: gate.reason ?? 'CFBD quota reserve' }
    if (calls > 0 && delayMs > 0) await sleep(delayMs)
    calls++
    const res = await fetchRecruits(year)
    if (!res.ok) {
      years.push({ year, status: 'error', reason: describeCfbdFailure(res.failure) })
      return { from, to, calls, years, stoppedEarly: `${year}: ${res.failure.kind}` }
    }
    const built = toRecruitClass(year, res.data, now)
    if (!built.ok) {
      years.push({ year, status: 'skipped', reason: built.reason })
      continue
    }
    const poorer = poorerClassReason(existing, built.row)
    if (poorer) {
      years.push({ year, status: 'skipped', reason: poorer })
      continue
    }
    await writeRecruitClass(built.row, db)
    const r = built.row.recruits
    years.push({
      year,
      status: 'stored',
      recruits: r.length,
      withAthleteId: r.filter((x) => x.athleteId != null).length,
      ranked: r.filter((x) => x.nationalRank != null).length,
      withPosition: r.filter((x) => x.position != null).length,
    })
  }
  return { from, to, calls, years, stoppedEarly: null }
}
