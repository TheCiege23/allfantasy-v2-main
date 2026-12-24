import 'server-only'

/**
 * 11b — per-manager health rows for one league.
 *
 * The league-level snapshot in `commissionerHubHealth.ts` already answers "is
 * this league in trouble". It cannot answer "who", because everything it emits
 * is an aggregate: `inactiveTeams: 2` names nobody, and a commissioner cannot
 * message a count. This module is the missing per-manager breakdown, built from
 * the same real tables that snapshot reads.
 *
 * ⚠ EVERY COLUMN IS A REAL READ OR IT IS NULL. The handoff's table has five data
 * columns and each one below resolves from an actual row:
 *
 *   Lineups     `Roster.playerData` via getNormalizedLineupSections() — the same
 *               normaliser Waiver OS and the exposure engine use, including its
 *               flat-`players[]` fallback for Sleeper-imported rosters that never
 *               ran the lineup_sections migration.
 *   Moves       `WaiverClaim` + `WaiverTransaction` for that roster.
 *   Trades      `AfLeagueTrade` where the roster is either side.
 *   Last action NATIVE leagues: the manager's own last action (`ownerLastAction.ts`) — a lineup save,
 *               claim or trade proposal they made. `Roster.updatedAt` moves on every system write,
 *               autopilot included, so it kept absent managers looking active (fixed 2026-11-20).
 *               IMPORTED leagues: `Roster.updatedAt`, which the sync path touches on every write.
 *   Status      derived from the three above — see `resolveStatus`.
 *
 * ⚠ THE LINEUP DENOMINATOR IS THE LEAGUE'S OWN STARTER COUNT, NOT 11. The
 * screenshot shows `11/11` because that mock league starts eleven; a superflex
 * or a 2QB league does not, and hardcoding 11 would show `11/9` to a real
 * commissioner. `expectedStarters` is the league's own rule (`readRequiredStarterCount`)
 * and falls back to the widest roster's own starter count rather than a constant.
 *
 * ⚠ NULL LINEUP DATA IS `null`, NEVER ZERO. A roster we could not parse and a
 * roster with nobody in it are different facts, and the second one is an
 * accusation. `lineupsSet: null` renders as an em dash and is excluded from the
 * status derivation — an unreadable roster never gets called INACTIVE.
 */

import { prisma } from '@/lib/prisma'
import { commissionerActivityRules, isManagerInactive } from './activityRules'
import { loadOwnerLastActions } from './ownerLastAction'
import { readRequiredStarterCount } from './requiredStarters'
import { readEliminatedTeams } from '@/lib/guillotine/eliminatedTeams'
import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { recordInactiveFlags } from '@/lib/commissioner-hub/inactiveFlagLedger'
import { MANAGER_AT_RISK_DAYS } from '@/lib/league-media/redraftDeck'

export type ManagerHealthStatus = 'active' | 'at_risk' | 'inactive' | 'unknown'

export type ManagerHealthRow = {
  rosterId: string
  /** `@handle`-style display name, from LeagueTeam.ownerName when it resolves. */
  managerName: string | null
  teamName: string | null
  avatarUrl: string | null
  /** Starters currently filled. `null` when the roster's shape could not be read. */
  lineupsSet: number | null
  expectedStarters: number | null
  moves: number
  trades: number
  /** FAAB left to bid, when the league runs FAAB and the team has a balance. */
  faabRemaining: number | null
  lastActionAt: string | null
  status: ManagerHealthStatus
}

export type LeagueManagerHealth = {
  leagueId: string
  rows: ManagerHealthRow[]
  totalManagers: number
  inactiveCount: number
  atRiskCount: number
}

const DAY_MS = 86_400_000

/**
 * ⚠ THESE THRESHOLDS ARE THE SINGLE SOURCE FOR BOTH THE STATUS TAG AND THE
 * COLOUR ON THE LINEUP FRACTION. Handoff build rule 4: if the fraction is tinted
 * from one rule and the tag from another, a row eventually shows a green `11/11`
 * beside a red `INACTIVE` and the whole table stops being believable. The client
 * component reads `status` and derives the fraction's tone from it, rather than
 * re-deciding.
 *
 * ⚠ IDLE TIME IS THE ONLY THING THAT CAN MAKE A MANAGER `inactive`, AND THE
 * WINDOW IS IMPORTED RATHER THAN CHOSEN. An earlier revision of this file also
 * let a thin lineup (<60% of slots filled) mark someone inactive on its own.
 * Rendered against a real preseason league that read `12 managers · 12 inactive`
 * directly beneath an engine abandonment score of 0 — because in week 1 nobody
 * has set a lineup yet, and "has not picked a team before the season starts" is
 * not abandonment. An empty lineup can now only raise a manager to `at_risk`,
 * and only when they are ALSO going quiet.
 */
// One threshold for the per-manager status and the hub's "managers to check" (lib/league-media/redraftDeck).
const AT_RISK_DAYS = MANAGER_AT_RISK_DAYS
/** Below this share of startable slots filled, the lineup is worth a look. */
const AT_RISK_LINEUP_RATIO = 0.9

function resolveStatus(input: {
  lastActionAt: Date | null
  lineupRatio: number | null
  moves: number
  idleDays: number
  now: number
}): ManagerHealthStatus {
  const { lastActionAt, lineupRatio, moves, now } = input
  const msIdle = lastActionAt ? now - lastActionAt.getTime() : null
  const daysIdle = msIdle == null ? null : msIdle / DAY_MS

  /*
   * No timestamp AND no readable lineup means we know nothing about this
   * manager. `unknown` renders as a neutral dash — the same "no guessed score"
   * rule 11a applies to a failed sync. Calling them inactive would be a guess
   * dressed as a finding.
   */
  if (msIdle == null) return 'unknown'

  // Same window the league-level snapshot counts `inactiveTeams` with.
  if (isManagerInactive(lastActionAt, new Date(now), input.idleDays)) return 'inactive'

  const goingQuiet = daysIdle != null && daysIdle >= AT_RISK_DAYS
  const thinLineup = lineupRatio != null && lineupRatio < AT_RISK_LINEUP_RATIO
  // `moves === 0` alone is normal in a quiet week; it only counts alongside silence.
  if (goingQuiet || (thinLineup && (goingQuiet || moves === 0))) return 'at_risk'
  return 'active'
}

function countStarters(playerData: unknown): { filled: number; slots: number } | null {
  const sections = getNormalizedLineupSections(playerData)
  const starters = Array.isArray(sections.starters) ? sections.starters : []
  if (starters.length === 0) return null
  /*
   * An empty-string id is a real, common shape: platforms write `"0"` or `""`
   * into a starter slot the manager left blank. That is exactly the signal this
   * column exists to surface, so the slot counts toward the denominator and not
   * the numerator.
   */
  const filled = starters.filter((row) => {
    const id = String((row as Record<string, unknown>)?.id ?? '').trim()
    return id !== '' && id !== '0'
  }).length
  return { filled, slots: starters.length }
}

function resolveExpectedStarters(league: { starters: unknown; settings?: unknown }, rosterSlotCounts: number[]): number | null {
  const leagueStarters = league.starters
  if (typeof leagueStarters === 'number' && Number.isFinite(leagueStarters) && leagueStarters > 0) {
    return Math.round(leagueStarters)
  }
  // Not the list's length: an import stores its bench in it (a nine-man lineup read 9/15), or `RB:2` (9/7).
  const required = readRequiredStarterCount(league)
  if (required > 0) return required
  // Fall back to the widest roster actually observed, never to a constant.
  const widest = rosterSlotCounts.filter((n) => n > 0).sort((a, b) => b - a)[0]
  return widest ?? null
}

export async function getLeagueManagerHealth(leagueId: string): Promise<LeagueManagerHealth> {
  const empty: LeagueManagerHealth = { leagueId, rows: [], totalManagers: 0, inactiveCount: 0, atRiskCount: 0 }
  if (!leagueId) return empty

  const league = await prisma.league
    .findUnique({ where: { id: leagueId }, select: {
      starters: true, platform: true, status: true, lifecycleState: true, leagueType: true,
      leagueVariant: true, settings: true, bestBallMode: true, isDynasty: true, guillotineMode: true,
      bbWaiversEnabled: true, bbFaEnabled: true, lockAllMoves: true,
    } })
  if (!league) return empty
  const rules = commissionerActivityRules(league)

  const [storedRosters, eliminated] = await Promise.all([
    prisma.roster.findMany({
      where: { leagueId },
      select: { id: true, leagueId: true, platformUserId: true, managerUserId: true, playerData: true, redraftRosterId: true, faabRemaining: true },
    }),
    readEliminatedTeams(leagueId),
  ])
  const eligibilityKnown = eliminated.eligibilityKnown !== false
  const rosters = storedRosters.filter((roster) => !eliminated.rosterIds.has(roster.id) && !eliminated.rosterIds.has(roster.redraftRosterId ?? ''))

  if (rosters.length === 0) return empty

  const rosterIds = rosters.map((r) => r.id)
  // NFL-redraft claims and trades are keyed on the season's RedraftRoster, linked from the generic roster.
  const redraftIds = rosters.map((r) => r.redraftRosterId).filter((id): id is string => Boolean(id))

  /*
   * Identity comes from LeagueTeam, joined on platformUserId — the same join the
   * rest of the commissioner surfaces use. ⚠ Never gate on this being present:
   * `LeagueTeam.platformUserId` is nullable and an unclaimed/orphan team legally
   * has none, so a missing row means "no display name", not "no manager".
   */
  const [teams, waiverClaims, waiverTx, tradesProposed, tradesReceived, redraftClaims, redraftProposed, redraftReceived] = await Promise.all([
    prisma.leagueTeam
      .findMany({
        where: { leagueId },
        select: { platformUserId: true, ownerName: true, teamName: true, avatarUrl: true, externalId: true },
      })
      .catch(() => [] as Array<{ platformUserId: string | null; ownerName: string; teamName: string; avatarUrl: string | null; externalId: string }>),
    prisma.waiverClaim
      .groupBy({ by: ['rosterId'], where: { rosterId: { in: rosterIds } }, _count: { _all: true } })
      .catch(() => [] as Array<{ rosterId: string; _count: { _all: number } }>),
    // A processed claim also writes a transaction; count only the transactions no claim produced (free-agent adds),
    // so one claim is one move, not two.
    prisma.waiverTransaction
      .groupBy({ by: ['rosterId'], where: { rosterId: { in: rosterIds }, claimId: null }, _count: { _all: true } })
      .catch(() => [] as Array<{ rosterId: string; _count: { _all: number } }>),
    prisma.afLeagueTrade
      .groupBy({ by: ['proposerRosterId'], where: { proposerRosterId: { in: rosterIds } }, _count: { _all: true } })
      .catch(() => [] as Array<{ proposerRosterId: string; _count: { _all: number } }>),
    prisma.afLeagueTrade
      .groupBy({ by: ['receiverRosterId'], where: { receiverRosterId: { in: rosterIds } }, _count: { _all: true } })
      .catch(() => [] as Array<{ receiverRosterId: string; _count: { _all: number } }>),
    prisma.redraftWaiverClaim
      .groupBy({ by: ['rosterId'], where: { rosterId: { in: redraftIds } }, _count: { _all: true } })
      .catch(() => [] as Array<{ rosterId: string; _count: { _all: number } }>),
    prisma.redraftTradeProposal
      .groupBy({ by: ['proposerRosterId'], where: { proposerRosterId: { in: redraftIds } }, _count: { _all: true } })
      .catch(() => [] as Array<{ proposerRosterId: string; _count: { _all: number } }>),
    prisma.redraftTradeProposal
      .groupBy({ by: ['receiverRosterId'], where: { receiverRosterId: { in: redraftIds } }, _count: { _all: true } })
      .catch(() => [] as Array<{ receiverRosterId: string; _count: { _all: number } }>),
  ])

  /*
   * 🛑 THE FALLBACK JOIN COULD NEVER MATCH (2026-11-15). It joined `LeagueTeam.legacyRosterId` to `Roster.id`, but
   * `legacyRosterId` points at the LegacyRoster table, so an unclaimed team showed no name. A team's roster is
   * `LeagueTeam.externalId`, the join every other commissioner surface uses.
   */
  const teamByPlatformId = new Map<string, (typeof teams)[number]>()
  const teamByRosterId = new Map<string, (typeof teams)[number]>()
  for (const t of teams) {
    if (t.platformUserId) teamByPlatformId.set(t.platformUserId, t)
    if (t.externalId) teamByRosterId.set(t.externalId, t)
  }

  const countBy = <K extends string>(rows: Array<Record<string, unknown>>, key: K): Map<string, number> => {
    const m = new Map<string, number>()
    for (const row of rows) {
      const id = String(row[key] ?? '')
      if (!id) continue
      const n = Number((row as { _count?: { _all?: number } })._count?._all ?? 0)
      m.set(id, (m.get(id) ?? 0) + n)
    }
    return m
  }

  const claimCounts = countBy(waiverClaims as unknown as Array<Record<string, unknown>>, 'rosterId')
  const txCounts = countBy(waiverTx as unknown as Array<Record<string, unknown>>, 'rosterId')
  const proposedCounts = countBy(tradesProposed as unknown as Array<Record<string, unknown>>, 'proposerRosterId')
  const receivedCounts = countBy(tradesReceived as unknown as Array<Record<string, unknown>>, 'receiverRosterId')
  const redraftClaimCounts = countBy(redraftClaims as unknown as Array<Record<string, unknown>>, 'rosterId')
  const redraftProposedCounts = countBy(redraftProposed as unknown as Array<Record<string, unknown>>, 'proposerRosterId')
  const redraftReceivedCounts = countBy(redraftReceived as unknown as Array<Record<string, unknown>>, 'receiverRosterId')

  const starterShapes = rosters.map((r) => countStarters(r.playerData))
  const expectedStarters = resolveExpectedStarters(
    league,
    starterShapes.map((s) => s?.slots ?? 0),
  )

  const native = isNativePlatform(league.platform)
  const ownActions = native ? await loadOwnerLastActions(rosters, { strict: true }) : new Map<string, Date | null>()
  const now = Date.now()
  const rows: ManagerHealthRow[] = rosters.map((roster, i) => {
    const shape = rules.lineupsExpected ? starterShapes[i] : null
    const team = teamByPlatformId.get(roster.platformUserId) ?? teamByRosterId.get(roster.id) ?? null
    const rr = roster.redraftRosterId ?? ''
    const moves = (claimCounts.get(roster.id) ?? 0) + (txCounts.get(roster.id) ?? 0) + (rr ? redraftClaimCounts.get(rr) ?? 0 : 0)
    const trades =
      (proposedCounts.get(roster.id) ?? 0) + (receivedCounts.get(roster.id) ?? 0) +
      (rr ? (redraftProposedCounts.get(rr) ?? 0) + (redraftReceivedCounts.get(rr) ?? 0) : 0)
    const denominator = rules.lineupsExpected ? expectedStarters ?? shape?.slots ?? null : null
    const lastActionAt = ownActions.get(roster.id) ?? null
    const hasManager = Boolean(roster.managerUserId || (roster.platformUserId && !isOrphanPlatformUserId(roster.platformUserId)))
    const lineupRatio = shape && denominator && denominator > 0 ? shape.filled / denominator : null

    return {
      rosterId: roster.id,
      managerName: team?.ownerName?.trim() || null,
      teamName: team?.teamName?.trim() || null,
      avatarUrl: team?.avatarUrl ?? null,
      lineupsSet: shape ? shape.filled : null,
      expectedStarters: denominator,
      moves,
      trades,
      faabRemaining: typeof roster.faabRemaining === 'number' ? roster.faabRemaining : null,
      lastActionAt: lastActionAt?.toISOString() ?? null,
      status: rules.inactivityExpected && eligibilityKnown && hasManager ? resolveStatus({ lastActionAt, lineupRatio, moves, idleDays: rules.inactivityDays, now }) : 'unknown',
    }
  })

  /*
   * Worst first. A commissioner opens this table to find who needs a message,
   * and burying the two inactive managers alphabetically among twelve is how a
   * table becomes something nobody reads.
   */
  const order: Record<ManagerHealthStatus, number> = { inactive: 0, at_risk: 1, unknown: 2, active: 3 }
  rows.sort((a, b) => {
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status]
    const at = a.lastActionAt ? Date.parse(a.lastActionAt) : 0
    const bt = b.lastActionAt ? Date.parse(b.lastActionAt) : 0
    return at - bt
  })

  // Native only: record each inactive stretch shown, so the flag can be graded two weeks on. Best effort and
  // not awaited — the table never waits on, or fails for, its own record.
  if (native) void recordInactiveFlags(leagueId, rows).catch(() => {})

  return {
    leagueId,
    rows,
    totalManagers: rows.length,
    inactiveCount: rows.filter((r) => r.status === 'inactive').length,
    atRiskCount: rows.filter((r) => r.status === 'at_risk').length,
  }
}
