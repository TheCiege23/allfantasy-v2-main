/**
 * REMOVING TEAMS FROM A DYNASTY LEAGUE AFTER YEAR ONE (dynasty walkthrough item 5, owner's decisions 2026-12-02).
 * The other half of ./dynastyExpansion.ts, in the same offseason window (`dynastyTeamCountWindow`).
 *
 * Owner's decisions:
 *   - a removed team's players and the picks it holds go into a DISPERSAL DRAFT among the remaining teams (the
 *     existing engine, lib/dispersal-draft/, worst record first). Unclaimed players become free agents;
 *   - a removed team's OWN future picks that another team holds stay with that team. In each rookie draft the
 *     removed team keeps a "ghost" slot — where it finished its last season — and only the holders of its picks
 *     draft there; every other round in that slot is forfeited, which the draft already skips
 *     (lib/live-draft-engine/forfeitedPickSkips.ts). A season in which nobody holds one of its picks has no ghost
 *     slot at all (`ghostSlotsForDraft`, used by createNextLeagueDraft.ts);
 *   - free, like adding teams.
 *
 * THE STEPS, and why in this order:
 *   1. `contractDynastyLeague`: each removed team's seat is released (`releaseLeagueSeat` — the roster becomes an
 *      `orphan-` team, every season's team row re-keyed to `roster:<id>`, which is what the dispersal pool and the
 *      ghost slot read), its entry slot is deleted so nobody can join it, the league size drops, and the removed
 *      team's ghost slot is fixed from last season's finish. Then the dispersal draft is created.
 *   2. The dispersal draft runs. The removed teams stay in next season's setup shell meanwhile: the pool and every
 *      claim read their players there (nativeDispersal.ts).
 *   3. `finalizeDynastyContraction`, when that draft is completed or cancelled (DispersalDraftEngine.completeDraft
 *      calls it, and createNextLeagueDraft calls it again before seating a draft): the removed teams leave next
 *      season (their team rows, with anyone still on them, who become free agents), their league teams are
 *      archived, and next season's schedule is built again without them.
 *
 * Next season's rookie draft is refused while a removal is still waiting on its dispersal draft.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { CURRENT_TEAMS } from '@/lib/leagues/leagueTeamLifecycle'
import { divisionsAfterTeamCountChange } from './teamCountDivisions'
import { MIN_DYNASTY_TEAMS } from '@/lib/league/teamCountLimits'
import { releaseLeagueSeat } from '@/lib/league/leagueSeats'
import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphanRosterResolver'
import { dynastyTeamCountWindow, rebuildSeasonSchedule } from './dynastyExpansion'

/** `League.settings` key: every removal, oldest first. */
export const DYNASTY_CONTRACTION_KEY = 'dynasty_contraction'

export type DynastyContractionRecord = {
  /** The season the teams were removed before. */
  season: number
  rosterIds: string[]
  /** Each removed team's slot in a rookie draft, from where it finished its last season (1 = first pick). */
  ghostSlots: Record<string, number>
  dispersalDraftId: string | null
  finalizedAt: string | null
}

/** Every removal recorded on the league, oldest first. Pure; malformed entries are dropped. */
export function readDynastyContractions(settings: unknown): DynastyContractionRecord[] {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return []
  const raw = (settings as Record<string, unknown>)[DYNASTY_CONTRACTION_KEY]
  if (!Array.isArray(raw)) return []
  return raw.flatMap((r) => {
    if (!r || typeof r !== 'object') return []
    const o = r as Record<string, unknown>
    const rosterIds = Array.isArray(o.rosterIds) ? o.rosterIds.filter((x): x is string => typeof x === 'string' && x.length > 0) : []
    if (!Number.isInteger(Number(o.season)) || !rosterIds.length) return []
    const slots: Record<string, number> = {}
    if (o.ghostSlots && typeof o.ghostSlots === 'object' && !Array.isArray(o.ghostSlots)) {
      for (const [id, n] of Object.entries(o.ghostSlots as Record<string, unknown>)) {
        if (Number.isInteger(Number(n)) && Number(n) >= 1) slots[id] = Number(n)
      }
    }
    return [{
      season: Number(o.season),
      rosterIds,
      ghostSlots: slots,
      dispersalDraftId: typeof o.dispersalDraftId === 'string' ? o.dispersalDraftId : null,
      finalizedAt: typeof o.finalizedAt === 'string' ? o.finalizedAt : null,
    }]
  })
}

/** Every team ever removed from the league. Pure. */
export function contractedRosterIds(settings: unknown): Set<string> {
  return new Set(readDynastyContractions(settings).flatMap((r) => r.rosterIds))
}

/** The removal still waiting on its dispersal draft, if any. Pure. */
export function pendingContraction(settings: unknown): DynastyContractionRecord | null {
  return readDynastyContractions(settings).find((r) => !r.finalizedAt) ?? null
}

function withContractions(settings: unknown, records: DynastyContractionRecord[]): Record<string, unknown> {
  const base = settings && typeof settings === 'object' && !Array.isArray(settings) ? { ...(settings as Record<string, unknown>) } : {}
  base[DYNASTY_CONTRACTION_KEY] = records
  return base
}

/**
 * A draft order with removed teams taken out, then put back — each at its ghost slot — only where another team
 * holds one of its picks in this draft (`heldBy` lists the removed teams that applies to). Slots are renumbered.
 * Pure.
 */
export function withGhostSlots<T extends { slot: number; rosterId: string; displayName: string }>(
  order: readonly T[],
  ghosts: ReadonlyArray<{ rosterId: string; slot: number; displayName: string }>,
  heldBy: ReadonlySet<string>,
): T[] {
  const ghostIds = new Set(ghosts.map((g) => g.rosterId))
  const out: T[] = order.filter((o) => !ghostIds.has(o.rosterId))
  for (const g of [...ghosts].filter((g) => heldBy.has(g.rosterId)).sort((a, b) => a.slot - b.slot)) {
    const at = Math.min(Math.max(g.slot, 1), out.length + 1) - 1
    out.splice(at, 0, { slot: 0, rosterId: g.rosterId, displayName: g.displayName } as T)
  }
  return out.map((o, i) => ({ ...o, slot: i + 1 }))
}

export class DynastyContractionError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'DynastyContractionError'
  }
}

export type ContractDynastyLeagueResult = { removedRosterIds: string[]; leagueSize: number; dispersalDraftId: string | null; finalized: boolean }

/** Remove teams in the offseason (see the header). */
export async function contractDynastyLeague(input: {
  leagueId: string
  rosterIds: readonly string[]
  actorUserId: string
  /**
   * A league with divisions: teams the commissioner moves (`LeagueTeam.id` → division index) so the divisions stay
   * within one team of each other once the removed teams leave (./teamCountDivisions.ts).
   */
  divisionMoves?: Readonly<Record<string, number>>
}): Promise<ContractDynastyLeagueResult> {
  const { leagueId, actorUserId } = input
  const removing = [...new Set(input.rosterIds.map(String).filter(Boolean))]
  if (!removing.length) throw new DynastyContractionError('NO_TEAMS', 'Choose at least one team to remove.')

  const { DispersalDraftEngine } = await import('@/lib/dispersal-draft/DispersalDraftEngine')
  // A removal whose dispersal draft has ended (or was cancelled) is finished before another starts.
  await finalizeDynastyContraction(leagueId)
  if (await DispersalDraftEngine.getActiveDraftForLeague(leagueId)) {
    throw new DynastyContractionError('DRAFT_RUNNING', 'A dispersal or supplemental draft is already running in this league. Finish it first.')
  }

  const { remaining, size } = await prisma.$transaction(async (tx) => {
    const league = await tx.league.findUniqueOrThrow({
      where: { id: leagueId },
      select: { id: true, platform: true, leagueType: true, isDynasty: true, leagueSize: true, settings: true },
    })
    const window = await dynastyTeamCountWindow(league, tx)
    if (!window.ok) throw new DynastyContractionError('OUT_OF_WINDOW', window.reason)
    if (pendingContraction(league.settings)) {
      throw new DynastyContractionError('PENDING', 'Teams removed earlier are still waiting on their dispersal draft. Finish it first.')
    }
    const gone = contractedRosterIds(league.settings)
    const rosters = (await tx.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } })).filter((r) => !gone.has(r.id))
    const active = new Set(rosters.map((r) => r.id))
    const unknown = removing.filter((id) => !active.has(id))
    if (unknown.length) throw new DynastyContractionError('NOT_IN_LEAGUE', 'A team you chose is not in this league.')
    const left = rosters.filter((r) => !removing.includes(r.id))
    if (left.length < MIN_DYNASTY_TEAMS) {
      throw new DynastyContractionError('TOO_FEW', `A dynasty league needs at least ${MIN_DYNASTY_TEAMS} teams.`)
    }
    // Divisions: the removed teams leave theirs; the commissioner's moves keep the rest within one of each other.
    const leagueTeams = await tx.leagueTeam.findMany({ where: { leagueId, ...CURRENT_TEAMS }, select: { id: true, externalId: true } })
    const removedTeamIds = leagueTeams.filter((t) => t.externalId && removing.includes(t.externalId)).map((t) => t.id)
    const divisionChange = divisionsAfterTeamCountChange({
      settings: league.settings,
      teamIds: leagueTeams.filter((t) => !removedTeamIds.includes(t.id)).map((t) => t.id),
      removed: removedTeamIds,
      moves: input.divisionMoves,
    })
    if (!divisionChange.ok) throw new DynastyContractionError('DIVISIONS', divisionChange.error)

    // The ghost slot: where each removed team finished last season, in the rookie order's own sense (non-playoff
    // teams worst first, then the playoff field by finish). Read before the seats move.
    const ghostSlots: Record<string, number> = {}
    const lastSeason = await tx.redraftSeason.findFirst({
      where: { leagueId, status: 'complete' },
      orderBy: { season: 'desc' },
      select: { id: true },
    })
    if (lastSeason) {
      const { championAndRunnerUp, draftRosterIdForOwner, rookieOrderFromStandings } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
      const standings = await tx.redraftRoster.findMany({
        where: { seasonId: lastSeason.id },
        select: { id: true, ownerId: true, wins: true, losses: true, ties: true, pointsFor: true, playoffSeed: true },
      })
      const order = rookieOrderFromStandings(
        standings.map((s) => ({ ...s, pointsFor: Number(s.pointsFor ?? 0) })),
        { method: 'reverse_standings', ...(await championAndRunnerUp(lastSeason.id)) },
      )
      const byId = new Map(standings.map((s) => [s.id, s]))
      order.forEach((seasonRosterId, i) => {
        const rosterId = draftRosterIdForOwner(byId.get(seasonRosterId)!.ownerId, rosters)
        if (rosterId && removing.includes(rosterId)) ghostSlots[rosterId] = i + 1
      })
    }

    for (const rosterId of removing) {
      const released = await releaseLeagueSeat(tx, { leagueId, rosterId })
      if (!released.ok) throw new DynastyContractionError('NOT_IN_LEAGUE', 'A team you chose is not in this league.')
      // Nobody can join a removed team.
      await tx.leagueEntrySlot.deleteMany({ where: { leagueId, rosterId } })
    }

    const records = readDynastyContractions(league.settings)
    records.push({ season: window.setupSeason, rosterIds: removing, ghostSlots, dispersalDraftId: null, finalizedAt: null })
    const settings = withContractions(divisionChange.settings ?? league.settings, records)
    await tx.league.update({ where: { id: leagueId }, data: { leagueSize: left.length, settings: settings as Prisma.InputJsonValue } })
    return { remaining: left, size: left.length }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 })

  // The dispersal draft: the remaining teams with a manager draft the removed teams' players and picks.
  const participants = remaining.filter((r) => !isOrphanPlatformUserId(r.platformUserId) && !r.platformUserId.startsWith('open-slot-')).map((r) => r.id)
  let dispersalDraftId: string | null = null
  if (participants.length >= 2) {
    try {
      const draft = await DispersalDraftEngine.createDraft(
        {
          leagueId,
          scenario: 'league_downsizing',
          sourceRosterIds: removing,
          participantRosterIds: participants,
          orderMode: 'worst_first',
          pickTimeSeconds: 120,
          autoPickOnTimeout: true,
          draftType: 'linear',
        },
        actorUserId,
      )
      dispersalDraftId = draft.id
    } catch (e) {
      // An empty pool (the removed teams held nothing) has nothing to draft: finish the removal now.
      console.warn('[dynasty-contraction] dispersal draft not created', { leagueId, error: e instanceof Error ? e.message : String(e) })
    }
  }
  if (dispersalDraftId) {
    await updatePendingContraction(leagueId, (r) => ({ ...r, dispersalDraftId }))
    return { removedRosterIds: removing, leagueSize: size, dispersalDraftId, finalized: false }
  }
  await finalizeDynastyContraction(leagueId, { force: true })
  return { removedRosterIds: removing, leagueSize: size, dispersalDraftId: null, finalized: true }
}

async function updatePendingContraction(leagueId: string, change: (r: DynastyContractionRecord) => DynastyContractionRecord): Promise<void> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const records = readDynastyContractions(league?.settings)
  const i = records.findIndex((r) => !r.finalizedAt)
  if (i < 0) return
  records[i] = change(records[i]!)
  await prisma.league.update({ where: { id: leagueId }, data: { settings: withContractions(league?.settings, records) as Prisma.InputJsonValue } })
}

/**
 * Finish a removal once its dispersal draft is over (completed or cancelled) — or at once with `force`. Idempotent:
 * returns false when nothing was waiting, or its draft is still to run.
 */
export async function finalizeDynastyContraction(leagueId: string, opts: { force?: boolean } = {}): Promise<boolean> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const pending = pendingContraction(league?.settings)
  if (!pending) return false
  if (!opts.force && pending.dispersalDraftId) {
    const { DispersalDraftEngine } = await import('@/lib/dispersal-draft/DispersalDraftEngine')
    const draft = await DispersalDraftEngine.getDraftState(pending.dispersalDraftId)
    if (draft && !['completed', 'cancelled'].includes(String(draft.status))) return false
  }

  await prisma.$transaction(async (tx) => {
    const setup = await tx.redraftSeason.findFirst({ where: { leagueId, status: 'setup' }, orderBy: { season: 'desc' }, select: { id: true } })
    const keys = pending.rosterIds.map((id) => `roster:${id}`)
    if (setup) {
      // The schedule first: a removed team's away games would otherwise be left as byes.
      await tx.redraftMatchup.deleteMany({ where: { seasonId: setup.id } })
      const rows = await tx.redraftRoster.findMany({ where: { seasonId: setup.id, ownerId: { in: keys } }, select: { id: true } })
      if (rows.length) {
        // Anyone still on a removed team becomes a free agent.
        await tx.redraftRosterPlayer.deleteMany({ where: { rosterId: { in: rows.map((r) => r.id) } } })
        await tx.redraftRoster.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } })
      }
      await rebuildSeasonSchedule(tx, leagueId, setup.id)
    }
    await tx.leagueTeam.updateMany({ where: { leagueId, externalId: { in: pending.rosterIds } }, data: { lifecycleState: 'ARCHIVED' } })
    for (const id of pending.rosterIds) {
      await tx.roster.updateMany({ where: { id, leagueId }, data: { playerData: { players: [], removedFromLeague: { season: pending.season } } as Prisma.InputJsonValue } })
    }
    const fresh = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const records = readDynastyContractions(fresh?.settings).map((r) =>
      !r.finalizedAt && r.season === pending.season ? { ...r, finalizedAt: new Date().toISOString() } : r,
    )
    await tx.league.update({ where: { id: leagueId }, data: { settings: withContractions(fresh?.settings, records) as Prisma.InputJsonValue } })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 })
  return true
}

/**
 * The removed teams' ghost slots for a rookie draft of `season`, and which of them another team holds a pick of —
 * read before the draft is created (createNextLeagueDraft.ts).
 */
export async function ghostSlotsForDraft(
  db: Pick<Prisma.TransactionClient, 'futureDraftPick' | 'leagueTeam'>,
  input: { leagueId: string; settings: unknown; season: number },
): Promise<{ ghosts: Array<{ rosterId: string; slot: number; displayName: string }>; heldBy: Set<string> }> {
  const records = readDynastyContractions(input.settings)
  if (!records.length) return { ghosts: [], heldBy: new Set() }
  const removed = [...new Set(records.flatMap((r) => r.rosterIds))]
  const slotOf = new Map(records.flatMap((r) => Object.entries(r.ghostSlots)))
  const [held, teams] = await Promise.all([
    db.futureDraftPick.findMany({
      where: { leagueId: input.leagueId, pickSeason: input.season, status: 'active', originalRosterId: { in: removed } },
      select: { originalRosterId: true, currentOwnerId: true },
    }),
    db.leagueTeam.findMany({ where: { leagueId: input.leagueId, externalId: { in: removed } }, select: { externalId: true, teamName: true } }),
  ])
  const removedSet = new Set(removed)
  const heldBy = new Set(held.filter((p) => !removedSet.has(p.currentOwnerId)).map((p) => p.originalRosterId))
  return {
    ghosts: removed.map((id) => ({
      rosterId: id,
      slot: slotOf.get(id) ?? Number.MAX_SAFE_INTEGER,
      displayName: `${teams.find((t) => t.externalId === id)?.teamName ?? 'Removed team'} (removed)`,
    })),
    heldBy,
  }
}

/**
 * Inside the draft's transaction, before its traded picks are applied: every round of a ghost slot that no other
 * team holds is forfeited (and so skipped), and a removed team's picks it still holds itself go with them.
 */
export async function forfeitGhostRounds(
  tx: Pick<Prisma.TransactionClient, 'futureDraftPick'>,
  input: { leagueId: string; season: number; rounds: number; ghostRosterIds: readonly string[]; removedRosterIds: ReadonlySet<string> },
): Promise<number> {
  let forfeited = 0
  for (const ghost of input.ghostRosterIds) {
    const rows = await tx.futureDraftPick.findMany({
      where: { leagueId: input.leagueId, pickSeason: input.season, originalRosterId: ghost },
      select: { round: true, status: true, currentOwnerId: true },
    })
    for (let round = 1; round <= input.rounds; round++) {
      const row = rows.find((r) => r.round === round)
      const heldElsewhere = row && row.status === 'active' && !input.removedRosterIds.has(row.currentOwnerId)
      if (heldElsewhere) continue
      const data = { status: 'forfeited' as const, currentOwnerId: ghost, forfeitedAt: new Date(), forfeitReason: 'team removed from the league', usedInDraftSessionId: null }
      await tx.futureDraftPick.upsert({
        where: { leagueId_pickSeason_round_originalRosterId: { leagueId: input.leagueId, pickSeason: input.season, round, originalRosterId: ghost } },
        create: { leagueId: input.leagueId, pickSeason: input.season, round, originalRosterId: ghost, ...data },
        update: data,
      })
      forfeited += 1
    }
  }
  return forfeited
}
