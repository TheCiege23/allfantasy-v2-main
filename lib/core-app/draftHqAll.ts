import 'server-only'

import { prisma } from '@/lib/prisma'
import { draftPickOwner, draftNextPick, latestDraftsByLeague, realManagerName } from './draftHqState'

/**
 * Draft Season HQ, across every league — the cross-league aggregator.
 *
 * ⚠ THIS EXISTS BECAUSE THE PER-LEAGUE LOADER CANNOT BACK A CROSS-LEAGUE MODULE.
 * `getDraftHqData(leagueId, userId)` answers for one league. Calling it in a loop
 * over 60 leagues is the exact N+1 fan-out that was removed from the signed-in
 * home — dozens of sequential round-trips per page load. This reads the same
 * tables in bounded set-based queries regardless of how many leagues the user has:
 *
 *   1. draftSession WHERE leagueId IN (…) — then retain the newest session per league
 *   2. leagueTeam    WHERE leagueId IN (…) AND claimedByUserId = user
 *   3. draftPick     groupBy sessionId          — pick counts, one pass
 *
 * ⚠ THE STATUS VOCABULARY IS NOT ONE VOCABULARY. Grepping the draft code turns up
 * `pre_draft`, `scheduled`, `in_progress`, `paused`, `active`, `drafting`, `live`,
 * `running`, `on_clock`, `post_draft`, `complete`, `completed`, `expired` and
 * `none` — some ours, some a provider's, and both `complete` AND `completed` are
 * real. So the mapping below is deliberately generous, and anything it does not
 * recognise is reported as `unknown` WITH its raw value rather than being
 * bucketed into a guess. A draft silently filed as "upcoming" when it is actually
 * finished is worse than one labelled with a status the reader can look up.
 */

import { leagueArtUrl } from './leagueArt'

export type DraftPhase = 'live' | 'upcoming' | 'done' | 'unknown'

export type DraftHqAllRow = {
  leagueId: string
  leagueName: string
  platform: string | null
  /**
   * Platform league avatar, so a draft card is recognisable at a glance.
   *
   * ⚠ EXPANDED HERE, NOT AT THE CALL SITE. Both callers pass `League.avatarUrl`
   * straight through, and on Sleeper that column holds an avatar *id* rather
   * than a link — so every Sleeper draft card rendered a broken image until this
   * ran the value through `leagueArtUrl`. Null when there is no artwork, which
   * the surfaces draw as a monogram.
   */
  imageUrl: string | null
  /** Normalised bucket for grouping and ordering. */
  phase: DraftPhase
  /** The value straight from the row — shown when `phase` is 'unknown'. */
  rawStatus: string
  draftType: string | null
  rounds: number | null
  teamCount: number | null
  /** Your slot in the order, when your team is in it. */
  yourSlot: number | null
  /** Picks recorded for this draft. Null when none are stored. */
  picksMade: number | null
  /** When status is in_progress, when the current pick expires. */
  pickExpiresAt: string | null
  /**
   * Whose turn it is, by the display name the draft order carries.
   *
   * Null off a live draft, and null on a live one whose `slotOrder` does not
   * name the slot at `nextOverallPick` — a snake order can be shorter than the
   * pick number implies, and inventing "team 7" for an unnamed roster is a
   * fabricated manager on a screen people act on.
   */
  onClockName: string | null
  /** True when the name above is yours. Drives the urgent tone. */
  yoursOnClock: boolean
  /** Display round, 1-based. */
  currentRound: number | null
  /** Next overall pick number, 1-based. */
  nextOverallPick: number | null
  /**
   * How many players YOU have queued for this draft.
   *
   * ⚠ ZERO IS A REAL ANSWER AND IT IS THE COMMON ONE. The queue tables are
   * AllFantasy's own; a draft that runs on Sleeper keeps its queue on Sleeper,
   * so an imported draft reports 0 because there is nothing HERE, not because
   * the manager is unprepared. Surfaces must say "no queue built here", never
   * "no queue".
   */
  queuedCount: number
  /** rookie | startup | supplemental | dispersal | standard, when the draft declares one. */
  modeLabel: string | null
  /** First transition to in_progress, ISO. Null for a draft that has never run. */
  startedAt: string | null
  /**
   * Your next pick in a live draft (2026-11-13 follow-up): the number you wait for while someone else
   * is on the clock. `away` counts the picks before yours (0 = you are up). Null when your team is not
   * in the order, the draft is not live, or no later pick in it is yours.
   */
  yourNextPick?: { overall: number; round: number; inRound: number; away: number } | null
  /**
   * When the draft is scheduled, ISO — `LeagueSettings.draftDateUtc`.
   *
   * ⚠ ONLY AN ALLFANTASY LEAGUE HAS ONE. Sleeper's fetch carries `start_time` and the importer drops it
   * (commissioner/calendar.ts), so an imported draft's date lives on its platform, and the board says so
   * rather than "no date set".
   */
  draftAt?: string | null
}

export type DraftHqAllData = {
  rows: DraftHqAllRow[]
  counts: { live: number; upcoming: number; done: number; unknown: number }
  /** Leagues with no draftSession row at all — not an error, just not set up. */
  withoutDraft: number
}

const LIVE = new Set(['in_progress', 'paused', 'active', 'drafting', 'live', 'running', 'on_clock'])
const UPCOMING = new Set(['pre_draft', 'scheduled', 'configuring', 'configured'])
const DONE = new Set(['complete', 'completed', 'post_draft'])

export function phaseOf(status: string | null | undefined): DraftPhase {
  const s = (status ?? '').trim().toLowerCase()
  if (!s || s === 'none') return 'unknown'
  if (LIVE.has(s)) return 'live'
  if (UPCOMING.has(s)) return 'upcoming'
  if (DONE.has(s)) return 'done'
  return 'unknown'
}

/** Live first, then upcoming, then unknown, then done. Within a phase, by name. */
const PHASE_RANK: Record<DraftPhase, number> = { live: 0, upcoming: 1, unknown: 2, done: 3 }

export async function getDraftHqAll(
  userId: string,
  leagues: Array<{
    id: string
    name?: string | null
    platform?: string | null
    imageUrl?: string | null
    /** The league's AF crest, shown when it has no artwork (`getLeagueCrestUrlFor`). */
    crestUrl?: string | null
  }>,
): Promise<DraftHqAllData> {
  const empty: DraftHqAllData = {
    rows: [],
    counts: { live: 0, upcoming: 0, done: 0, unknown: 0 },
    withoutDraft: 0,
  }
  if (leagues.length === 0) return empty

  const leagueIds = leagues.map((l) => l.id)

  const [allSessions, myTeams, draftDates] = await Promise.all([
    prisma.draftSession.findMany({
      where: { leagueId: { in: leagueIds } },
      select: {
        id: true,
        leagueId: true,
        status: true,
        draftType: true,
        rounds: true,
        teamCount: true,
        slotOrder: true,
        timerEndAt: true,
        nextOverallPick: true,
        currentRoundNum: true,
        draftModeLabel: true,
        startedAt: true,
        createdAt: true,
        thirdRoundReversal: true,
        reversalRound: true,
        tradedPicks: true,
      },
    }),
    prisma.leagueTeam.findMany({
      where: { leagueId: { in: leagueIds }, claimedByUserId: userId },
      select: { leagueId: true, externalId: true },
    }),
    // Soft: a missing date only means the row says where its date lives.
    Promise.resolve()
      .then(() =>
        prisma.leagueSettings.findMany({ where: { leagueId: { in: leagueIds }, draftDateUtc: { not: null } }, select: { leagueId: true, draftDateUtc: true } }),
      )
      .catch(() => [] as Array<{ leagueId: string; draftDateUtc: Date | null }>),
  ])
  const draftAtByLeague = new Map(
    (draftDates ?? []).flatMap((d) => (d.draftDateUtc ? [[d.leagueId, d.draftDateUtc.toISOString()] as const] : [])),
  )

  const sessions = latestDraftsByLeague(allSessions)
  if (sessions.length === 0) {
    return { ...empty, withoutDraft: leagues.length }
  }

  /*
   * Pick counts and the caller's queue depth, one pass each rather than a query
   * per draft — the whole reason this aggregator exists.
   *
   * ⚠ THE QUEUE IS READ FROM BOTH TABLES BECAUSE BOTH ARE LIVE. `DraftQueue`
   * holds one JSON array per (session, user); `DraftQueueEntry` is the newer
   * per-player row and the schema's own comment says the two COEXIST. Reading
   * only the newer one reports an empty queue for every draft built in the older
   * room, which is most of them.
   */
  const sessionIds = sessions.map((s) => s.id)
  const [pickCounts, queueEntryCounts, legacyQueues] = await Promise.all([
    prisma.draftPick
      .groupBy({
        by: ['sessionId'],
        where: { sessionId: { in: sessionIds } },
        _count: { _all: true },
      })
      .catch(() => [] as Array<{ sessionId: string; _count: { _all: number } }>),
    prisma.draftQueueEntry
      .groupBy({
        by: ['draftSessionId'],
        where: { draftSessionId: { in: sessionIds }, userId },
        _count: { _all: true },
      })
      .catch(() => [] as Array<{ draftSessionId: string; _count: { _all: number } }>),
    prisma.draftQueue
      .findMany({
        where: { sessionId: { in: sessionIds }, userId },
        select: { sessionId: true, order: true },
      })
      .catch(() => [] as Array<{ sessionId: string; order: unknown }>),
  ])

  const queuedBySession = new Map<string, number>()
  for (const q of queueEntryCounts) queuedBySession.set(q.draftSessionId, q._count._all)
  for (const q of legacyQueues) {
    const n = Array.isArray(q.order) ? q.order.length : 0
    /* Whichever room the manager actually used holds the longer list. */
    queuedBySession.set(q.sessionId, Math.max(queuedBySession.get(q.sessionId) ?? 0, n))
  }

  const picksBySession = new Map(pickCounts.map((p) => [p.sessionId, p._count._all]))
  const teamByLeague = new Map(myTeams.map((t) => [t.leagueId, t.externalId]))
  const metaById = new Map(leagues.map((l) => [l.id, l]))

  const rows: DraftHqAllRow[] = sessions.map((session) => {
    const meta = metaById.get(session.leagueId)
    const phase = phaseOf(session.status)

    /*
     * Same slot resolution as the per-league loader, deliberately — the two must
     * not disagree about which pick is yours. slotOrder is untyped JSON, so it is
     * narrowed rather than trusted.
     */
    const order = Array.isArray(session.slotOrder)
      ? (session.slotOrder as Array<{ slot?: number; rosterId?: string; displayName?: string }>)
      : []
    const externalId = teamByLeague.get(session.leagueId)
    const entry = externalId
      ? order.find((o) => String(o.rosterId) === String(externalId))
      : undefined

    /*
     * Whose pick it is.
     *
     * ⚠ DERIVED FROM `nextOverallPick` AGAINST THE ORDER LENGTH, NOT FROM
     * `DraftPick.slot`. `slot` is the roster's draft slot, so using it collapses
     * every column of a snake draft onto one team — the mistake that shipped in
     * Draft HQ's made-pick labels once already, and which warRoom.ts carries a
     * standing note about.
     */
    let onClockName: string | null = null
    let yoursOnClock = false
    const nextPick = draftNextPick(session.status, session.nextOverallPick, session.rounds * session.teamCount)
    if (phase === 'live' && nextPick != null) {
      const onClock = draftPickOwner({ overall: nextPick, teamCount: session.teamCount,
        draftType: session.draftType, thirdRoundReversal: session.thirdRoundReversal, reversalRound: session?.reversalRound ?? null,
        slotOrder: order, tradedPicks: session.tradedPicks })
      if (onClock) {
        // A stored 'Unknown' (an orphaned roster) is not a name — see realManagerName.
        onClockName = realManagerName(onClock.displayName)
        yoursOnClock =
          externalId != null && String(onClock.rosterId ?? '') === String(externalId)
      }
    }

    /*
     * Your next pick: walk the order from the pick on the clock to the first one your roster owns,
     * through the same owner resolver (traded picks included) — at most rounds × teams steps.
     */
    let yourNextPick: DraftHqAllRow['yourNextPick'] = null
    if (phase === 'live' && nextPick != null && externalId != null && session.teamCount > 0) {
      const total = session.rounds * session.teamCount
      for (let overall = nextPick; overall <= total; overall += 1) {
        const owner = draftPickOwner({ overall, teamCount: session.teamCount, draftType: session.draftType,
          thirdRoundReversal: session.thirdRoundReversal, reversalRound: session?.reversalRound ?? null, slotOrder: order, tradedPicks: session.tradedPicks })
        if (!owner) break
        if (String(owner.rosterId ?? '') === String(externalId)) {
          const round = Math.ceil(overall / session.teamCount)
          yourNextPick = { overall, round, inRound: overall - (round - 1) * session.teamCount, away: overall - nextPick }
          break
        }
      }
    }

    return {
      leagueId: session.leagueId,
      leagueName: meta?.name?.trim() || 'League',
      platform: meta?.platform ?? null,
      imageUrl:
        leagueArtUrl({ avatarUrl: meta?.imageUrl ?? null, platform: meta?.platform ?? null }) ?? meta?.crestUrl ?? null,
      phase,
      rawStatus: session.status,
      draftType: session.draftType ?? null,
      rounds: session.rounds ?? null,
      teamCount: session.teamCount ?? null,
      yourSlot: typeof entry?.slot === 'number' ? entry.slot : null,
      picksMade: picksBySession.get(session.id) ?? null,
      // Only meaningful while a pick is actually running.
      pickExpiresAt:
        phase === 'live' && session.status !== 'paused' && nextPick != null && session.timerEndAt ? session.timerEndAt.toISOString() : null,
      onClockName,
      yoursOnClock,
      currentRound: nextPick != null ? Math.ceil(nextPick / session.teamCount) : null,
      nextOverallPick: nextPick,
      queuedCount: queuedBySession.get(session.id) ?? 0,
      modeLabel: session.draftModeLabel?.trim() || null,
      startedAt: session.startedAt ? session.startedAt.toISOString() : null,
      yourNextPick,
      draftAt: draftAtByLeague.get(session.leagueId) ?? null,
    }
  })

  rows.sort(
    (a, b) => PHASE_RANK[a.phase] - PHASE_RANK[b.phase] || a.leagueName.localeCompare(b.leagueName),
  )

  const counts = { live: 0, upcoming: 0, done: 0, unknown: 0 }
  for (const row of rows) counts[row.phase] += 1

  return { rows, counts, withoutDraft: leagues.length - sessions.length }
}
