/**
 * Quick-join public chopped (Guilly) leagues — the pure rules. No Prisma, no clock reads: every
 * function takes `now`. The server half is `publicQuickJoinService.ts`.
 *
 * 🛑 FREE, ALWAYS. AllFantasy does not run paid public contests and never collects entry fees. A
 * public chopped league has no dues, no prize and no finance row; nothing here may add one.
 *
 * The leagues are ordinary native Guilly leagues made by the canonical creation pipeline, owned by
 * the existing system account (`lib/league-import/systemLeagueOwner.ts`), and marked in
 * `League.settings[PUBLIC_QUICK_JOIN_KEY]`. People take seats through `assignLeagueSeat`, the one
 * seat writer; the draft starts through the guillotine scheduled starter like any other.
 */

export const PUBLIC_QUICK_JOIN_KEY = 'public_quick_join' as const

/** Sports a public chopped league may be offered in, when the calendar allows (see the window rules). */
export const PUBLIC_QUICK_JOIN_SPORTS = ['NFL', 'NBA', 'NHL', 'MLB'] as const
export type PublicQuickJoinSport = (typeof PUBLIC_QUICK_JOIN_SPORTS)[number]

/** Seats in every public chopped league. */
export const PUBLIC_LEAGUE_SIZE = 12

/** A full league drafts this long after its last seat is taken. */
export const DRAFT_DELAY_AFTER_FILL_MS = 10 * 60 * 1000

/**
 * The fill deadline sits this long before the sport's next scoring week starts, so a draft scheduled
 * at the deadline (plus the fill delay) finishes before that week's first lineup lock. A 12-team,
 * ~16-round snake draft on the default clock with every manager absent is ~16 x 12 x 90s = 4.8h.
 */
export const FILL_DEADLINE_LEAD_MS = 8 * 60 * 60 * 1000

/** A sport whose season has not begun is offered only when week 1 starts within this window. */
export const ABOUT_TO_START_WINDOW_MS = 21 * 24 * 60 * 60 * 1000

/** Draft type for public leagues: a live snake on the clock; an absent manager is autopicked on expiry. */
export const PUBLIC_LEAGUE_DRAFT_TYPE = 'snake'

/** The smallest league the guillotine starter will draft (mirrors GUILLOTINE_MIN_TEAMS). */
export const PUBLIC_LEAGUE_MIN_TEAMS = 4

export type PublicQuickJoinMarker = {
  sport: PublicQuickJoinSport
  createdBy: 'system'
  size: number
  /** ISO: when the league stops waiting to fill and drafts with whoever joined. */
  fillDeadline: string
  createdAt: string
  /** ISO: set once the draft is scheduled (full, or deadline reached). */
  draftScheduledAt?: string | null
  /** Why it was scheduled. */
  scheduledReason?: 'full' | 'deadline' | null
}

export function isPublicQuickJoinSport(v: unknown): v is PublicQuickJoinSport {
  return typeof v === 'string' && (PUBLIC_QUICK_JOIN_SPORTS as readonly string[]).includes(v.toUpperCase())
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** The marker on a league's settings, or null when the league is not a public quick-join league. */
export function readPublicQuickJoinMarker(settings: unknown): PublicQuickJoinMarker | null {
  const raw = asRecord(asRecord(settings)[PUBLIC_QUICK_JOIN_KEY])
  if (raw.createdBy !== 'system') return null
  const sport = String(raw.sport ?? '').toUpperCase()
  if (!isPublicQuickJoinSport(sport)) return null
  const fillDeadline = typeof raw.fillDeadline === 'string' && !Number.isNaN(Date.parse(raw.fillDeadline)) ? raw.fillDeadline : null
  if (!fillDeadline) return null
  const size = typeof raw.size === 'number' && raw.size > 0 ? Math.floor(raw.size) : PUBLIC_LEAGUE_SIZE
  return {
    sport,
    createdBy: 'system',
    size,
    fillDeadline,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : fillDeadline,
    draftScheduledAt: typeof raw.draftScheduledAt === 'string' ? raw.draftScheduledAt : null,
    scheduledReason: raw.scheduledReason === 'full' || raw.scheduledReason === 'deadline' ? raw.scheduledReason : null,
  }
}

/**
 * The fill deadline for a league made at `now`: `FILL_DEADLINE_LEAD_MS` before the next scoring week
 * starts. When that instant is already past (too close to the week), the week after is the target.
 */
export function computeFillDeadline(nextWeekStart: Date, now: Date): Date {
  const WEEK = 7 * 24 * 60 * 60 * 1000
  let deadline = nextWeekStart.getTime() - FILL_DEADLINE_LEAD_MS
  // Leave at least one hour for people to arrive.
  while (deadline <= now.getTime() + 60 * 60 * 1000) deadline += WEEK
  return new Date(deadline)
}

export type OpenPublicLeague = {
  leagueId: string
  sport: string
  /** Seats held by people. */
  filled: number
  size: number
  fillDeadline: string
  draftScheduledAt: string | null
  createdAt: string
}

/** Joinable: not full, no draft scheduled yet, and its fill deadline not passed. */
export function isJoinable(l: OpenPublicLeague, now: Date): boolean {
  return l.filled < l.size && !l.draftScheduledAt && Date.parse(l.fillDeadline) > now.getTime()
}

/**
 * The league a quick-join should place someone in: the fullest joinable league of the sport (so
 * leagues fill and start rather than spreading people thin), oldest first on a tie. Null = make one.
 */
export function pickFullestOpenLeague(leagues: readonly OpenPublicLeague[], sport: string, now: Date): OpenPublicLeague | null {
  const want = sport.toUpperCase()
  const candidates = leagues.filter((l) => l.sport.toUpperCase() === want && isJoinable(l, now))
  candidates.sort((a, b) => b.filled - a.filled || Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.leagueId.localeCompare(b.leagueId))
  return candidates[0] ?? null
}

export type TickDecision =
  | { action: 'none' }
  /** Every seat is taken: draft at `at`. */
  | { action: 'schedule_full'; at: Date }
  /** The deadline passed with `filled` people: shrink to them, then draft at `at`. */
  | { action: 'schedule_deadline'; at: Date; shrinkTo: number }
  /** The deadline passed with too few people to start a Guilly league: wait another week. */
  | { action: 'extend_deadline'; to: Date }

/** What the minute tick does with one open public league. Pure. */
export function decidePublicLeagueTick(
  l: { filled: number; size: number; fillDeadline: string; draftScheduledAt: string | null },
  now: Date,
): TickDecision {
  if (l.draftScheduledAt) return { action: 'none' }
  const at = new Date(now.getTime() + DRAFT_DELAY_AFTER_FILL_MS)
  if (l.filled >= l.size) return { action: 'schedule_full', at }
  if (Date.parse(l.fillDeadline) > now.getTime()) return { action: 'none' }
  if (l.filled >= PUBLIC_LEAGUE_MIN_TEAMS) return { action: 'schedule_deadline', at, shrinkTo: l.filled }
  return { action: 'extend_deadline', to: new Date(Date.parse(l.fillDeadline) + 7 * 24 * 60 * 60 * 1000) }
}

/** A public league's name: sport and a running number, e.g. "Open Chop NBA #3". */
export function publicLeagueName(sport: string, ordinal: number): string {
  return `Open Chop ${sport.toUpperCase()} #${Math.max(1, Math.floor(ordinal))}`
}
