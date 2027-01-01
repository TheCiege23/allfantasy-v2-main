import { retryDraftTransaction } from './retryDraftTransaction'
import { isNonplayer } from './draftInventory'
import { DraftBlocker } from './validateFinalBoard'
import type { Prisma } from '@prisma/client'
import { ANNUAL_C2C_DRAFT } from './annualC2CDraft'
import { isSeasonTournamentDraft } from '@/lib/tournament/seasonDraftMutationGate'
/**
 * Roster assignment: after a pick (or on draft complete), update roster state.
 * Draft picks are stored in DraftPick; this service appends to Roster.playerData or
 * a draft snapshot for "current drafted roster view" and final persist on completion.
 */

import { prisma } from '@/lib/prisma'
import { isDraftPickRowEmpty, isDraftPickSkipped } from '@/lib/live-draft-engine/draftPickEmpty'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { buildLineupSectionsFromPicks } from '@/lib/post-draft/buildStartersFromPicks'
import { buildPlayerDataFromSections } from '@/lib/roster/LineupTemplateValidation'
import { getLeagueDraftTemplatePayload } from '@/lib/league/league-draft-template-payload'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { loadStartupTaxiRounds } from '@/lib/taxi/loadStartupTaxiRounds'

export interface AssignedPlayer {
  playerName: string
  position: string
  team?: string | null
  playerId?: string | null
  byeWeek?: number | null
  assetType?: string | null
  /** Picked in a startup taxi round: placed on the taxi squad (lib/taxi/startupTaxiRounds.ts). */
  taxiRound?: boolean
}

export function hasExistingLineup(playerData: unknown): boolean {
  if (!playerData || typeof playerData !== 'object') return false
  const data = playerData as Record<string, unknown>
  const starters = data.starters
  if (Array.isArray(starters) && starters.some((s) => typeof s === 'string' && s.trim().length > 0)) {
    return true
  }
  const sections = data.lineup_sections
  if (sections && typeof sections === 'object' && !Array.isArray(sections)) {
    const starterList = (sections as Record<string, unknown>).starters
    if (Array.isArray(starterList) && starterList.length > 0) return true
  }
  return false
}

/**
 * Append a single pick to the roster's draft snapshot (in-memory or stored).
 * For "current drafted roster view" the client can derive from picks by rosterId.
 * Optional: persist a draft_roster_snapshot JSON on League or Roster for quick read.
 */
export async function appendPickToRosterDraftSnapshot(
  leagueId: string,
  rosterId: string,
  player: AssignedPlayer
): Promise<void> {
  if (await isSeasonTournamentDraft(leagueId)) return
  const roster = await prisma.roster.findFirst({
    where: { leagueId, id: rosterId },
  })
  if (!roster) return
  const data = (roster.playerData as Record<string, unknown>) ?? {}
  const draftPicks = Array.isArray(data.draftPicks) ? (data.draftPicks as AssignedPlayer[]) : []
  // Completion can materialize the final pick before a caller appends its live snapshot.
  if (draftPicks.some((existing) => playerKey(existing) === playerKey(player))) return
  draftPicks.push(player)
  await prisma.roster.update({
    where: { id: rosterId },
    data: { playerData: toPrismaJsonInput({ ...data, draftPicks }) },
  })
}

/** Roll-up counts from {@link finalizeRosterAssignments} (idempotent sync). */
export type FinalizeRosterAssignmentsSummary = {
  teamsSynced: number
  playersSynced: number
  skippedPlayers: number
  missingRosterRows: number
}

const EMPTY_FINALIZE_SUMMARY: FinalizeRosterAssignmentsSummary = {
  teamsSynced: 0,
  playersSynced: 0,
  skippedPlayers: 0,
  missingRosterRows: 0,
}

/**
 * On draft completion: merge draft picks into each roster's playerData AND
 * materialize a starter/bench lineup using the league's sport-aware roster
 * template. Greedy fill in draft order with FLEX/SUPERFLEX spillover; writes
 * both the legacy `starters` id list and the structured `lineup_sections`
 * block so `lib/scoring/scoring-engine.ts:extractStarterIds` can score week 1.
 *
 * Existing lineups (manual edits, prior materialization) are NOT overwritten —
 * this is safe to re-run idempotently.
 */
export async function finalizeRosterAssignments(
  leagueId: string,
  draftId?: string,
  job?: { attempt: number; seats: string[] },
): Promise<FinalizeRosterAssignmentsSummary> {
  if (await isSeasonTournamentDraft(leagueId)) return EMPTY_FINALIZE_SUMMARY
  // A league can hold several drafts; without an order this took whichever row Postgres returned.
  const session = await prisma.draftSession.findFirst({
    where: { leagueId, ...(draftId ? { id: draftId } : {}) },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { finalization: true, picks: { orderBy: { overall: 'asc' } } },
  })
  if (!session || session.status !== 'completed') return EMPTY_FINALIZE_SUMMARY

  if ((!job && session.finalization) || session.sleeperDraftId || session.sessionKind === 'mock') return EMPTY_FINALIZE_SUMMARY
  const rosterPayload = await getLeagueDraftTemplatePayload(leagueId).catch(() => null)
  const rosterTemplate = rosterPayload?.template ?? null
  // Startup taxi rounds (lib/taxi/startupTaxiRounds.ts): those picks go straight to the taxi squad.
  const taxiRounds = await loadStartupTaxiRounds(leagueId, session)

  if (job) {
    if (!rosterPayload || !rosterTemplate) throw new Error('template')
    const { getDraftEligiblePositionsFromPayload } = await import('@/lib/league/league-draft-template-payload')
    const { draftPoolRowMatchesEligiblePositions, normalizedPlayerPositionForDraftFilter } = await import('@/lib/draft-room/draft-pool-eligible-positions')
    const eligible = getDraftEligiblePositionsFromPayload(rosterPayload)
    for (const token of [...eligible]) eligible.add(normalizedPlayerPositionForDraftFilter(token))
    for (const pick of session.picks) {
      if (isNonplayer(pick) || isDraftPickSkipped(pick) || isCollegePick(pick)) continue
      if (!draftPoolRowMatchesEligiblePositions(pick.position, eligible, rosterPayload.sport)) {
        throw new DraftBlocker('eligibility', pick.rosterId)
      }
    }
  }
  const persist = async (db: Prisma.TransactionClient) => {
    let skippedPlayers = 0
    const byRoster = new Map<string, AssignedPlayer[]>()
    for (const id of job?.seats ?? []) byRoster.set(id, [])
    for (const p of session.picks) {
      if (isNonplayer(p)) continue
      if (
        isDraftPickSkipped(p) ||
        isDraftPickRowEmpty({
          playerName: p.playerName,
          position: p.position,
          pickMetadata: (p as { pickMetadata?: unknown | null }).pickMetadata ?? null,
        })
      ) {
        skippedPlayers += 1
        continue
      }
      const list = byRoster.get(p.rosterId) ?? []
      list.push({
        playerName: p.playerName,
        position: p.position,
        team: p.team,
        playerId: p.playerId,
        byeWeek: p.byeWeek,
        assetType: p.assetType,
        ...(taxiRounds.includes(p.round) ? { taxiRound: true } : {}),
      })
      byRoster.set(p.rosterId, list)
    }

    const playersSynced = [...byRoster.values()].reduce((acc, list) => acc + list.length, 0)
    let teamsSynced = 0
    let missingRosterRows = 0

    /*
     * 🛑 A LEAGUE'S SECOND DRAFT IS NOT A RE-RUN OF ITS FIRST.
     * "Keep an existing lineup" protects manual edits when this same draft is finalized again — but
     * it also kept LAST YEAR's lineup through a keeper league's year-two draft, and a rookie
     * draft's picks replaced `draftPicks` (the roster fallback) with four rookies. So:
     *   - a follow-up draft (rookie / supplemental / dispersal) ADDS its players to the roster;
     *   - a full draft rebuilds the lineup when it is a different draft from the one that built it.
     */
    const annualCombined = session.draftModeLabel === ANNUAL_C2C_DRAFT
    const followUp = annualCombined || FOLLOW_UP_DRAFT_LABELS.has(String(session.draftModeLabel ?? '').toLowerCase())
    let hasEarlierDraft = false
    try {
      hasEarlierDraft =
        (await db.draftSession.count({
          where: { leagueId, status: 'completed', createdAt: { lt: session.createdAt } },
        })) > 0
    } catch {
      if (job) throw new Error('draft history')
      // Unknown: keep the long-standing behaviour (an existing lineup is kept).
    }

    let recovered: Map<AssignedPlayer, string> | undefined
    for (const [rosterId, players] of byRoster) {
      const roster = await db.roster.findFirst({
        where: { leagueId, id: rosterId },
      })
      if (!roster) {
        if (job) throw new DraftBlocker('membership', rosterId)
        missingRosterRows += 1
        continue
      }
      const data = (roster.playerData as Record<string, unknown>) ?? {}

      if (job && players.length > rosterPayload!.totalRosterSlots) throw new DraftBlocker('capacity', rosterId)
      if (followUp) {
        await db.roster.update({
          where: { id: rosterId },
          data: { playerData: toPrismaJsonInput(addFollowUpDraftPlayers(data, players, rosterTemplate, annualCombined)) },
        })
        teamsSynced += 1
        continue
      }

      const collegePlayers = players.filter(isCollegePick)
      const proPlayers = players.filter((p) => !isCollegePick(p))
      // Always refresh the flat draftPicks audit trail.
      let nextPlayerData: Record<string, unknown> = { ...data, draftPicks: players }

      // Only materialize a starter lineup when the roster doesn't already have
      // one from THIS draft — commissioner manual edits or a re-run of
      // finalization must not clobber user-configured lineups.
      const builtBy = typeof data.lineup_draft_session_id === 'string' ? data.lineup_draft_session_id : null
      const lineupFromAnotherDraft = builtBy ? builtBy !== session.id : hasEarlierDraft
      // An empty lineup from this draft may be intentional (for example, after a chop).
      // Only an uninitialized lineup or a different draft may materialize the board again.
      if (rosterTemplate && ((!hasExistingLineup(data) && builtBy !== session.id) || lineupFromAnotherDraft)) {
        // Scoring can resolve a name-only pick. Without its ID here the generic
        // lineup would skip that pick and the scoring roster would bench it.
        if (!recovered && session.sessionKind === 'live' && session.sportType === rosterPayload?.sport &&
            proPlayers.some(p => !p.playerId?.trim())) {
          const { resolveDraftLineupIds } = await import('./resolveDraftLineupIds')
          recovered = await resolveDraftLineupIds(session.sportType, [...byRoster.values()].flat())
        }
        const sections = buildLineupSectionsFromPicks(
          proPlayers.map((p) => ({
            playerId: recovered?.get(p) ?? p.playerId ?? null,
            playerName: p.playerName,
            position: p.position,
            team: p.team ?? null,
            ...(p.taxiRound ? { taxi: true } : {}),
          })),
          rosterTemplate,
        )
        nextPlayerData = {
          ...buildPlayerDataFromSections(nextPlayerData, sections),
          draftPicks: players,
          lineup_draft_session_id: session.id,
        }
      }

      nextPlayerData = mergeNbaCollegeDraftPlayers(nextPlayerData, collegePlayers)
      await db.roster.update({
        where: { id: rosterId },
        data: { playerData: toPrismaJsonInput(nextPlayerData) },
      })
      teamsSynced += 1
    }

    if (job) {
      const written = await db.roster.findMany({ where: { leagueId, id: { in: job.seats } }, select: { id: true, playerData: true } })
      for (const [id, expected] of byRoster) {
        const data = written.find(r => r.id === id)?.playerData as Record<string, unknown> | undefined
        const ids = Array.isArray(data?.players) ? data.players.map(String) : []
        if (!data || expected.some(p => !ids.includes(String(p.playerId)))) throw new DraftBlocker('roster_write', id)
      }
      await db.draftFinalization.update({
        where: { sessionId: session.id, attempt: job.attempt, state: 'processing', step: 'rosters' },
        data: { step: 'season' },
      })
    }
    return { teamsSynced, playersSynced, skippedPlayers, missingRosterRows }
  }
  if (!job) return persist(prisma)
  return retryDraftTransaction(() => prisma.$transaction(async tx => {
    const latest = await tx.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    if (latest?.id !== session.id || latest.version !== session.version) throw new DraftBlocker('superseded')
    return persist(tx)
  }, { isolationLevel: 'Serializable', timeout: 15000 }))
}

/** Drafts that add to rosters a league already has, rather than building them. */
// `college`: a Devy / C2C league's second startup draft (lib/draft-defaults/startupCollegeDraft.ts).
const FOLLOW_UP_DRAFT_LABELS = new Set(['rookie', 'supplemental', 'dispersal', 'college'])

function isNbaCollegePick(player: AssignedPlayer): boolean {
  return /^espn:ncaab:\d+$/.test(String(player.playerId ?? '')) && (player.assetType === 'c2c_college' || player.assetType === 'devy_pick')
}

/**
 * Any drafted college asset, in any sport: it belongs in the devy section, where the C2C and devy college
 * lineup reads its players (lib/c2c/campusLineup.ts). Before 2026-11-24 only an NBA college pick went there;
 * an NFL league's startup college draft put every CFBD pick on the PRO bench, so a C2C or devy team had no
 * college player to start and its college players filled pro bench seats.
 */
function isCollegePick(player: AssignedPlayer): boolean {
  return isNbaCollegePick(player) || player.assetType === 'c2c_college' || player.assetType === 'devy_pick'
}

/** Keep drafted college assets in the devy section, never in pro starter or bench slots. */
export function mergeNbaCollegeDraftPlayers(data: Record<string, unknown>, players: AssignedPlayer[]): Record<string, unknown> {
  return mergeDraftCollegePlayers(data, players.filter(isCollegePick))
}

function mergeDraftCollegePlayers(data: Record<string, unknown>, college: AssignedPlayer[]): Record<string, unknown> {
  if (!college.length) return data
  const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const sections = { ...record(data.lineup_sections) }
  const idOf = (item: unknown) => typeof item === 'string' ? item : String(record(item).id ?? record(item).player_id ?? '')
  const ids = new Set(college.map((p) => String(p.playerId)))
  for (const section of ['starters', 'bench', 'ir', 'taxi']) {
    if (Array.isArray(sections[section])) sections[section] = (sections[section] as unknown[]).filter((item) => !ids.has(idOf(item)))
  }
  const devy = Array.isArray(sections.devy) ? [...sections.devy] : []
  const existing = new Set(devy.map(idOf))
  for (const p of college) if (!existing.has(String(p.playerId))) {
    devy.push({ id: p.playerId, name: p.playerName, position: p.position, team: p.team ?? null })
    existing.add(String(p.playerId))
  }
  sections.devy = devy
  const allPlayers = Array.isArray(data.players) ? data.players.map(String) : []
  const oldDevy = Array.isArray(data.devy) ? data.devy.map(String) : []
  const starters = Array.isArray(data.starters) ? data.starters.filter((item) => !ids.has(idOf(item))) : data.starters
  return { ...data, lineup_sections: sections, players: [...new Set([...allPlayers, ...ids])], devy: [...new Set([...oldDevy, ...ids])], ...(starters === undefined ? {} : { starters }) }
}

function playerKey(p: { playerId?: string | null; playerName?: string | null; position?: string | null }): string {
  const id = String(p.playerId ?? '').trim()
  if (id) return `id:${id}`
  return `name:${String(p.playerName ?? '').trim().toLowerCase()}|${String(p.position ?? '').trim().toUpperCase()}`
}

/**
 * 🛑 `draftPicks` KEPT EVERY PLAYER A TEAM HAD EVER DRAFTED (2026-11-15). A rookie or supplemental draft appended to
 * last season's list, so players since dropped or traded stayed in it — and `draftPicks` is the roster fallback, so a
 * team with no saved lineup had those players rebuilt onto its roster. Before a follow-up draft's picks are added,
 * the list keeps only players still on the roster (its player list or lineup). A pick with no player id cannot be
 * checked and is kept; a roster with no player list or lineup to check against is left as it was.
 */
export function stillRosteredDraftPicks(playerData: Record<string, unknown>, picks: AssignedPlayer[]): AssignedPlayer[] {
  const current = new Set<string>()
  if (Array.isArray(playerData.players)) for (const id of playerData.players as unknown[]) if (id != null) current.add(String(id))
  const raw = playerData.lineup_sections
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const entries of Object.values(raw as Record<string, unknown>)) {
      if (!Array.isArray(entries)) continue
      for (const entry of entries) {
        const id = entry && typeof entry === 'object' ? (entry as { id?: unknown }).id : null
        if (id != null) current.add(String(id))
      }
    }
  }
  if (current.size === 0) return picks
  return picks.filter((p) => {
    const id = String(p.playerId ?? '').trim()
    return !id || current.has(id)
  })
}

/**
 * A follow-up draft's picks join the roster: appended to `draftPicks` (the roster fallback) and
 * to the bench of an existing lineup. Idempotent — a player already there is not added twice, so
 * finalizing the same draft again changes nothing.
 */
export function addFollowUpDraftPlayers(
  playerData: Record<string, unknown>,
  players: AssignedPlayer[],
  rosterTemplate: Parameters<typeof buildLineupSectionsFromPicks>[1] | null,
  annualCombined = false,
): Record<string, unknown> {
  const collegePick = (p: AssignedPlayer) => isCollegePick(p) || (annualCombined && p.assetType === 'c2c_college')
  const previousPicks = stillRosteredDraftPicks(
    playerData,
    Array.isArray(playerData.draftPicks) ? (playerData.draftPicks as AssignedPlayer[]) : [],
  )
  const known = new Set(previousPicks.map(playerKey))
  const added = players.filter((p) => !known.has(playerKey(p)))
  const finalizedByKey = annualCombined ? new Map(players.map(player => [playerKey(player), player])) : null
  const draftPicks = [...previousPicks.map(player => finalizedByKey?.get(playerKey(player)) ?? player), ...added]
  // The live roster snapshot can already have a name and ID without the final asset type.
  const college = (annualCombined ? players : added).filter(collegePick)
  const next: Record<string, unknown> = { ...playerData, draftPicks }

  // A cleared starting lineup is still an owned roster. Keep explicit sections
  // first, then recover legacy slots and unsectioned waiver acquisitions.
  const raw = (playerData.lineup_sections ?? {}) as Record<string, unknown>
  const listed = new Set<string>()
  const take = (rows: unknown) => (Array.isArray(rows) ? rows : []).flatMap(value => {
    const row = value && typeof value === 'object' ? value : { id: value }
    const id = String(row.id ?? row.player_id ?? row.playerId ?? '').trim()
    if (!id || id === '0' || listed.has(id)) return []
    listed.add(id)
    return [{ ...row, id }]
  })
  const sections = {
    starters: take(raw.starters), ir: take(raw.ir), taxi: take(raw.taxi),
    devy: take(raw.devy), bench: take(raw.bench),
  }
  // A drop updates structured sections and players. Flat slot mirrors may still
  // name the former owner’s prospect, so only use them for absent sections.
  if (!Array.isArray(raw.starters)) sections.starters.push(...take(playerData.starters))
  if (!Array.isArray(raw.ir)) sections.ir.push(...take(playerData.reserve))
  if (!Array.isArray(raw.taxi)) sections.taxi.push(...take(playerData.taxi))
  if (!Array.isArray(raw.devy)) sections.devy.push(...take(playerData.devy))
  if (!Array.isArray(raw.bench)) sections.bench.push(...take(playerData.bench))
  sections.bench.push(...take(playerData.players))
  if (listed.size || (!rosterTemplate && Array.isArray(playerData.players))) {
    const bench = sections.bench
    // A live snapshot may already contain the pick before completion; it still needs a lineup slot.
    for (const p of players.filter(p => !collegePick(p))) {
      const id = String(p.playerId ?? '').trim()
      if (!id || listed.has(id)) continue
      bench.push({ id, name: p.playerName, position: String(p.position || 'UTIL').toUpperCase(), team: p.team ?? null })
      listed.add(id)
    }
    const merged = mergeDraftCollegePlayers({
      ...buildPlayerDataFromSections(next, {
        starters: sections.starters ?? [],
        bench,
        ir: sections.ir ?? [],
        taxi: sections.taxi ?? [],
        devy: sections.devy ?? [],
      }),
      draftPicks,
    }, college)
    const saved = new Set(Array.isArray(merged.players) ? merged.players.map(String) : [])
    for (const id of listed) {
      if (!saved.has(id)) throw new Error('Follow-up draft would remove an owned player')
    }
    return merged
  }

  if (rosterTemplate) {
    const sections = buildLineupSectionsFromPicks(
      draftPicks.filter(p => !collegePick(p)).map((p) => ({
        playerId: p.playerId ?? null,
        playerName: p.playerName,
        position: p.position,
        team: p.team ?? null,
      })),
      rosterTemplate,
    )
    return mergeDraftCollegePlayers({ ...buildPlayerDataFromSections(next, sections), draftPicks }, college)
  }
  return mergeDraftCollegePlayers(next, college)
}
