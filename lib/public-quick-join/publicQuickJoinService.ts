/**
 * Quick-join public chopped (Guilly) leagues — the server half. Rules live in `publicQuickJoinRules.ts`.
 *
 * Nothing here is a parallel league system:
 *   - a league is made by `executeCanonicalLeagueCreation`, the same pipeline as POST /api/leagues,
 *     with the standard Guilly defaults for its sport (no conceptSetup, so every sport default applies);
 *   - it is owned by the existing system account (`ensureSystemLeagueOwner`), whose own seat is
 *     released with `releaseLeagueSeat` so all 12 seats are open to people;
 *   - a person takes a seat with `assignLeagueSeat`, the one seat writer, under the same
 *     `SELECT … FOR UPDATE` on the league row the join route uses;
 *   - the draft is started by the guillotine scheduled starter (`startScheduledSurvivorDrafts`) at
 *     `LeagueSettings.draftDateUtc` with `autostart` on; a short-of-full league is shrunk with
 *     `removeUnclaimedGuillotineSeats`, the guillotine late-start rules' own seat remover.
 *
 * 🛑 FREE. No dues, no entry fee, no prize, no `LeagueFinance` row.
 */
import type { LeagueSport, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ensureSystemLeagueOwner, SYSTEM_LEAGUE_OWNER_ID } from '@/lib/league-import/systemLeagueOwner'
import { assignLeagueSeat, countSeatsHeldByPeople, countSeatsHeldByPeopleByLeague, releaseLeagueSeat } from '@/lib/league/leagueSeats'
import { findExistingLeagueClaim } from '@/lib/identity/linkedAccounts'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { removeUnclaimedGuillotineSeats } from '@/lib/guillotine/lateStartSeats'
import { getAllowedScoringPresetsFromCatalog, getFallbackLeagueCreateOptionsCatalog } from '@/lib/league-creation/options-catalog'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { executeCanonicalLeagueCreation } from '@/lib/league-creation/canonical/executeCanonicalLeagueCreation'
import { resolveQuickJoinSportWindow, type SportWindow } from './seasonWindow'
import {
  computeFillDeadline,
  decidePublicLeagueTick,
  isJoinable,
  isPublicQuickJoinSport,
  pickFullestOpenLeague,
  PUBLIC_LEAGUE_DRAFT_TYPE,
  PUBLIC_LEAGUE_SIZE,
  PUBLIC_QUICK_JOIN_KEY,
  PUBLIC_QUICK_JOIN_SPORTS,
  publicLeagueName,
  readPublicQuickJoinMarker,
  DRAFT_DELAY_AFTER_FILL_MS,
  type OpenPublicLeague,
  type PublicQuickJoinMarker,
  type PublicQuickJoinSport,
} from './publicQuickJoinRules'

type Db = Prisma.TransactionClient

const MARKER_WHERE = { userId: SYSTEM_LEAGUE_OWNER_ID, settings: { path: [PUBLIC_QUICK_JOIN_KEY, 'createdBy'], equals: 'system' } }

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

export type PublicLeagueRow = OpenPublicLeague & { name: string; draftAt: string | null }

/** Every public quick-join league whose draft has not started, newest first. */
export async function loadOpenPublicLeagues(sport?: PublicQuickJoinSport): Promise<PublicLeagueRow[]> {
  const leagues = await prisma.league.findMany({
    where: { ...MARKER_WHERE, ...(sport ? { sport: sport as LeagueSport } : {}) },
    select: { id: true, name: true, sport: true, leagueSize: true, settings: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })
  const marked = leagues
    .map((l) => ({ league: l, marker: readPublicQuickJoinMarker(l.settings) }))
    .filter((x): x is { league: (typeof leagues)[number]; marker: PublicQuickJoinMarker } => x.marker != null)
  if (marked.length === 0) return []
  const ids = marked.map((x) => x.league.id)
  const [sessions, settings, filled] = await Promise.all([
    prisma.draftSession.findMany({
      where: { leagueId: { in: ids } },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { leagueId: true, status: true },
    }),
    prisma.leagueSettings.findMany({ where: { leagueId: { in: ids } }, select: { leagueId: true, draftDateUtc: true } }),
    countSeatsHeldByPeopleByLeague(prisma as unknown as Db, ids),
  ])
  const status = new Map<string, string>()
  for (const s of sessions) if (!status.has(s.leagueId)) status.set(s.leagueId, s.status)
  const draftAt = new Map(settings.map((s) => [s.leagueId, s.draftDateUtc?.toISOString() ?? null]))
  return marked
    .filter(({ league }) => status.get(league.id) === 'pre_draft')
    .map(({ league, marker }) => ({
      leagueId: league.id,
      name: league.name ?? publicLeagueName(marker.sport, 1),
      sport: marker.sport,
      filled: filled.get(league.id) ?? 0,
      size: league.leagueSize ?? marker.size,
      fillDeadline: marker.fillDeadline,
      draftScheduledAt: marker.draftScheduledAt ?? null,
      createdAt: marker.createdAt,
      draftAt: draftAt.get(league.id) ?? null,
    }))
}

/** The league ids among `leagueIds` where this user holds a team. */
async function leaguesHeldBy(userId: string, leagueIds: string[]): Promise<Set<string>> {
  if (leagueIds.length === 0) return new Set()
  const rows = await prisma.roster.findMany({
    where: { leagueId: { in: leagueIds }, OR: [{ platformUserId: userId }, { managerUserId: userId }] },
    select: { leagueId: true },
  })
  return new Set(rows.map((r) => r.leagueId))
}

export type ClaimSeatResult =
  | { ok: true; rosterId: string; filledAfter: number; size: number; alreadyMember: boolean }
  | { ok: false; code: 'not_public' | 'closed' | 'full' | 'duplicate_account' | 'seat_refused'; message: string }

/**
 * Put `userId` in the first open seat of a public league. Run inside a transaction: the league row is
 * locked first, so two people can never both take the last seat.
 */
export async function claimPublicSeat(tx: Db, leagueId: string, userId: string): Promise<ClaimSeatResult> {
  await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
  const league = await tx.league.findUnique({ where: { id: leagueId }, select: { userId: true, settings: true, leagueSize: true } })
  const marker = league ? readPublicQuickJoinMarker(league.settings) : null
  if (!league || !marker || league.userId !== SYSTEM_LEAGUE_OWNER_ID) {
    return { ok: false, code: 'not_public', message: 'That league is not an open public league.' }
  }
  const size = league.leagueSize ?? marker.size
  const held = await tx.roster.findFirst({
    where: { leagueId, OR: [{ platformUserId: userId }, { managerUserId: userId }] },
    select: { id: true },
  })
  if (held) return { ok: true, rosterId: held.id, filledAfter: await countSeatsHeldByPeople(tx, leagueId), size, alreadyMember: true }
  if (marker.draftScheduledAt) return { ok: false, code: 'closed', message: 'That league has closed and is about to draft.' }

  const session = await tx.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, select: { status: true } })
  if (!session || session.status !== 'pre_draft') return { ok: false, code: 'closed', message: 'That league has already drafted.' }

  // One person, one team: a seat held by another of their accounts (a shared platform identity) refuses.
  const other = await findExistingLeagueClaim({ userId, leagueId }, tx)
  if (other?.viaOtherAccount) {
    return { ok: false, code: 'duplicate_account', message: 'One of your other AllFantasy accounts already has a team in this league.' }
  }

  const filled = await countSeatsHeldByPeople(tx, leagueId)
  if (filled >= size) return { ok: false, code: 'full', message: 'That league just filled.' }

  const [rosters, slots] = await Promise.all([
    tx.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } }),
    tx.leagueEntrySlot.findMany({ where: { leagueId }, select: { rosterId: true, slotNumber: true } }),
  ])
  const ownerIds = [...new Set(rosters.map((r) => r.platformUserId).filter(Boolean))]
  const people = new Set(
    ownerIds.length ? (await tx.appUser.findMany({ where: { id: { in: ownerIds } }, select: { id: true } })).map((u) => u.id) : [],
  )
  const slotOf = new Map(slots.filter((s) => s.rosterId).map((s) => [s.rosterId as string, s.slotNumber]))
  const open = rosters
    .filter((r) => !people.has(r.platformUserId))
    .sort((a, b) => (slotOf.get(a.id) ?? Infinity) - (slotOf.get(b.id) ?? Infinity) || a.id.localeCompare(b.id))
  if (open.length === 0) return { ok: false, code: 'full', message: 'That league just filled.' }

  const seat = await assignLeagueSeat(tx, { leagueId, rosterId: open[0]!.id, userId })
  if (!seat.ok) {
    return seat.code === 'ROSTER_TAKEN'
      ? { ok: false, code: 'full', message: 'That seat was just taken.' }
      : { ok: false, code: 'seat_refused', message: seat.message }
  }
  return { ok: true, rosterId: seat.rosterId, filledAfter: filled + 1, size, alreadyMember: false }
}

/** The default scoring preset for a Guilly league in this sport (the catalog's first). */
function standardScoringPreset(sport: PublicQuickJoinSport): string {
  const preset = getAllowedScoringPresetsFromCatalog(getFallbackLeagueCreateOptionsCatalog(), 'guillotine', sport as never)[0]
  if (!preset) throw new Error(`No Guilly scoring preset for ${sport}`)
  return preset
}

/** The creation body for a public league: standard Guilly defaults, nothing chosen. */
export function buildPublicLeagueCreateBody(sport: PublicQuickJoinSport, ordinal: number) {
  return {
    concept: 'guillotine',
    sport,
    teamCount: PUBLIC_LEAGUE_SIZE,
    draftType: PUBLIC_LEAGUE_DRAFT_TYPE,
    scoringPreset: standardScoringPreset(sport),
    leagueName: publicLeagueName(sport, ordinal),
    language: 'en' as const,
    // Strangers share these leagues and the system account reviews nothing, so the league votes.
    tradeReviewMode: 'league_vote' as const,
    timezone: 'America/New_York',
  }
}

/**
 * Make a new public league for `sport` from the template: canonical creation as the system account,
 * then the system account's own seat is released and the league is marked.
 */
export async function createPublicChoppedLeague(
  sport: PublicQuickJoinSport,
  window: Extract<SportWindow, { available: true }>,
  now: Date = new Date(),
): Promise<string> {
  const ownerId = await ensureSystemLeagueOwner()
  const ordinal = (await prisma.league.count({ where: { ...MARKER_WHERE, sport: sport as LeagueSport } })) + 1
  const validated = validateCreatePayload(buildPublicLeagueCreateBody(sport, ordinal))
  if (!validated.ok) throw new Error(`public league body refused: ${validated.error}`)
  const exec = await executeCanonicalLeagueCreation({ appUserId: ownerId, body: validated.data })
  if (!exec.ok) throw new Error(`public league creation failed: ${exec.response.error}`)
  const leagueId = exec.response.league.id

  const marker: PublicQuickJoinMarker = {
    sport,
    createdBy: 'system',
    size: PUBLIC_LEAGUE_SIZE,
    fillDeadline: computeFillDeadline(window.nextWeekStart, now).toISOString(),
    createdAt: now.toISOString(),
    draftScheduledAt: null,
    scheduledReason: null,
  }
  await prisma.$transaction(async (tx: Db) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    // Creation seats the creator in seat 1; the system account plays no team, so that seat opens.
    const own = await tx.roster.findMany({ where: { leagueId, OR: [{ platformUserId: ownerId }, { managerUserId: ownerId }] }, select: { id: true } })
    for (const r of own) await releaseLeagueSeat(tx, { leagueId, rosterId: r.id })
    const league = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    await tx.league.update({
      where: { id: leagueId },
      data: { settings: { ...asRecord(league?.settings), [PUBLIC_QUICK_JOIN_KEY]: marker } as Prisma.InputJsonValue },
    })
  })
  return leagueId
}

/**
 * Schedule the draft at `at`, once. With `shrinkTo`, the league first drops its unclaimed seats to that
 * many (the deadline path). Returns false when another tick already scheduled it or the shrink refused.
 */
export async function schedulePublicDraft(
  leagueId: string,
  at: Date,
  reason: 'full' | 'deadline',
  shrinkTo?: number,
): Promise<boolean> {
  const scheduled = await prisma.$transaction(async (tx: Db) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const league = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const marker = readPublicQuickJoinMarker(league?.settings)
    if (!league || !marker || marker.draftScheduledAt) return false
    if (shrinkTo != null) {
      const removed = await removeUnclaimedGuillotineSeats(tx, leagueId, shrinkTo)
      if (!removed.ok) {
        console.warn('[public-quick-join] seats not reduced', JSON.stringify({ leagueId, reason: removed.reason }))
        return false
      }
    }
    await tx.leagueSettings.update({ where: { leagueId }, data: { draftDateUtc: at, autostart: true } })
    const next: PublicQuickJoinMarker = { ...marker, draftScheduledAt: at.toISOString(), scheduledReason: reason }
    await tx.league.update({
      where: { id: leagueId },
      data: { settings: { ...asRecord(league.settings), [PUBLIC_QUICK_JOIN_KEY]: next } as Prisma.InputJsonValue },
    })
    return true
  })
  if (scheduled) {
    await import('@/lib/draft-notifications')
      .then((m) => m.notifyDraftTimeSet(leagueId, at))
      .catch((e) => console.warn('[public-quick-join] draft time notification failed', e))
  }
  return scheduled
}

export type QuickJoinResult =
  | { ok: true; leagueId: string; alreadyMember: boolean; created: boolean; filled: number; size: number; draftScheduled: boolean }
  | { ok: false; status: number; code: string; error: string }

/**
 * Put the user in the fullest open public league of `sport`, or a new one when every league is full or
 * closed. Idempotent: someone already in an open public league of the sport is returned to it.
 */
export async function quickJoinPublicChoppedLeague(args: {
  userId: string
  sport: string
  /** A specific league the user tapped Join on; used when it is still joinable, else the fullest. */
  leagueId?: string | null
  now?: Date
}): Promise<QuickJoinResult> {
  const now = args.now ?? new Date()
  const sport = String(args.sport ?? '').toUpperCase()
  if (!isPublicQuickJoinSport(sport)) {
    return { ok: false, status: 400, code: 'unsupported_sport', error: `Public chopped leagues are offered in ${PUBLIC_QUICK_JOIN_SPORTS.join(', ')}.` }
  }

  let open = await loadOpenPublicLeagues(sport)
  const mine = await leaguesHeldBy(args.userId, open.map((l) => l.leagueId))
  const already = open.find((l) => mine.has(l.leagueId))
  if (already) {
    return { ok: true, leagueId: already.leagueId, alreadyMember: true, created: false, filled: already.filled, size: already.size, draftScheduled: Boolean(already.draftScheduledAt) }
  }

  const window = await resolveQuickJoinSportWindow(sport, now)
  if (!window.available) {
    return { ok: false, status: 409, code: 'sport_unavailable', error: `No public ${sport} chopped league can start right now: ${window.reason.replace(/_/g, ' ')}.` }
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const preferred = args.leagueId ? open.find((l) => l.leagueId === args.leagueId && isJoinable(l, now)) : undefined
    const target = preferred ?? pickFullestOpenLeague(open, sport, now)
    let leagueId: string
    let created = false
    if (target) {
      leagueId = target.leagueId
    } else {
      leagueId = await createPublicChoppedLeague(sport, window, now)
      created = true
    }
    const claim = await prisma.$transaction((tx: Db) => claimPublicSeat(tx, leagueId, args.userId), { maxWait: 10_000, timeout: 30_000 })
    if (claim.ok) {
      let draftScheduled = false
      if (claim.filledAfter >= claim.size) {
        draftScheduled = await schedulePublicDraft(leagueId, new Date(now.getTime() + DRAFT_DELAY_AFTER_FILL_MS), 'full')
      }
      return { ok: true, leagueId, alreadyMember: claim.alreadyMember, created, filled: claim.filledAfter, size: claim.size, draftScheduled }
    }
    if (claim.code !== 'full' && claim.code !== 'closed') {
      return { ok: false, status: claim.code === 'duplicate_account' ? 409 : 400, code: claim.code, error: claim.message }
    }
    // Raced to a full or closed league: try the next one.
    open = open.filter((l) => l.leagueId !== leagueId)
  }
  return { ok: false, status: 409, code: 'busy', error: 'Every open league filled while we looked. Try again.' }
}

export type PublicChoppedOverview = {
  sports: Array<{ sport: PublicQuickJoinSport; available: boolean; reason: string | null }>
  leagues: Array<PublicLeagueRow & { joinable: boolean; mine: boolean }>
}

/** What the "Open chopped leagues" list shows. */
export async function getPublicChoppedOverview(userId: string | null, now: Date = new Date()): Promise<PublicChoppedOverview> {
  const [windows, open] = await Promise.all([
    Promise.all(PUBLIC_QUICK_JOIN_SPORTS.map((s) => resolveQuickJoinSportWindow(s, now).catch(() => ({ available: false as const, sport: s, reason: 'calendar_unknown' as const })))),
    loadOpenPublicLeagues(),
  ])
  const mine = userId ? await leaguesHeldBy(userId, open.map((l) => l.leagueId)) : new Set<string>()
  const offered = new Set(windows.filter((w) => w.available).map((w) => w.sport as string))
  // Joinable only while its sport is still offered: quick join refuses a sport the calendar has closed.
  const joinable = (l: PublicLeagueRow) => offered.has(l.sport) && isJoinable(l, now)
  return {
    sports: windows.map((w) => ({ sport: w.sport, available: w.available, reason: w.available ? null : w.reason })),
    leagues: open
      .filter((l) => joinable(l) || mine.has(l.leagueId) || l.draftScheduledAt)
      .map((l) => ({ ...l, joinable: joinable(l), mine: mine.has(l.leagueId) })),
  }
}

export type PublicQuickJoinTickSummary = { scanned: number; scheduled: number; extended: number; errors: Array<{ leagueId: string; error: string }> }

/**
 * The minute tick (`/api/cron/draft-tick`): schedule the draft of every full league, and at the fill
 * deadline either shrink to the people who joined and draft, or (under 4 people) wait another week.
 */
export async function runPublicQuickJoinTick(now: Date = new Date()): Promise<PublicQuickJoinTickSummary> {
  const open = await loadOpenPublicLeagues()
  const summary: PublicQuickJoinTickSummary = { scanned: open.length, scheduled: 0, extended: 0, errors: [] }
  for (const l of open) {
    try {
      const decision = decidePublicLeagueTick(l, now)
      if (decision.action === 'schedule_full') {
        if (await schedulePublicDraft(l.leagueId, decision.at, 'full')) summary.scheduled++
      } else if (decision.action === 'schedule_deadline') {
        if (await schedulePublicDraft(l.leagueId, decision.at, 'deadline', decision.shrinkTo)) summary.scheduled++
      } else if (decision.action === 'extend_deadline') {
        const moved = await prisma.$transaction(async (tx: Db) => {
          await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${l.leagueId} FOR UPDATE`
          const league = await tx.league.findUnique({ where: { id: l.leagueId }, select: { settings: true } })
          const marker = readPublicQuickJoinMarker(league?.settings)
          // Conditional on the deadline we read: two ticks extend it once.
          if (!league || !marker || marker.fillDeadline !== l.fillDeadline || marker.draftScheduledAt) return false
          await tx.league.update({
            where: { id: l.leagueId },
            data: { settings: { ...asRecord(league.settings), [PUBLIC_QUICK_JOIN_KEY]: { ...marker, fillDeadline: decision.to.toISOString() } } as Prisma.InputJsonValue },
          })
          return true
        })
        if (moved) summary.extended++
      }
    } catch (error) {
      summary.errors.push({ leagueId: l.leagueId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return summary
}
