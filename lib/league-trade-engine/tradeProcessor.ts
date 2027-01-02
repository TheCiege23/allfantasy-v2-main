import { exceedsPickHorizon } from '@/lib/league-trade-engine/nativePickYears'
import { seasonSetupBlocked } from '@/lib/tournament/seasonNativeContract'
/**
 * Applies AF league trade items to `Roster.playerData` / `faabRemaining` in a transaction.
 */

import { prisma } from '@/lib/prisma'
import { extractDraftPicksFromPlayerData } from '@/lib/dispersal-draft/assetPoolBuilder'
import {
  addPlayerToRosterData,
  getRosterPlayerIds,
  removePlayerFromRosterData,
} from '@/lib/waiver-wire/roster-utils'
import type { TradeAssetInput } from '@/lib/league-trade-engine/types'
import { parseInventoryPickId, transferNativeFuturePick } from '@/lib/league-trade-engine/nativeFuturePicks'
import { recordSettledPickTerms } from '@/lib/league-trade-engine/pickTermsService'
import {
  CodedTradeError,
  checkRedraftPickAsset,
  parseRedraftPickId,
  transferRedraftDraftPick,
} from '@/lib/league-trade-engine/redraftDraftPicks'
import { settleTradeContracts, type SalarySettlementEvidence } from '@/lib/salary-cap/TradeContractSettlement'
import { isCurrentDraftPickLeague } from '@/lib/league/keeper-policy'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import { withCollegePlayerTraded } from '@/lib/league/collegePro/collegeRosterData'
import { collegeTradeMoves, moveCollegeRights } from '@/lib/devy/tradeRights'
import { currentSeasonRedraftRosters } from '@/lib/league-runtime/seasonRosterLink'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { copyGenericFaabToRedraft } from '@/lib/league/faabMirror'

export type LeagueTradeTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0]

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function pickKey(raw: unknown): string {
  const o = asRecord(raw)
  if (!o) return ''
  return String(o.id ?? o.pick_id ?? o.draft_pick_id ?? o.pickId ?? '')
}

function removePickFromPlayerData(playerData: unknown, pickRef: string): unknown {
  const root = asRecord(playerData) ?? {}
  const out = { ...root }
  for (const key of ['draftPicks', 'futurePicks', 'draft_picks', 'picks']) {
    const v = out[key]
    if (!Array.isArray(v)) continue
    out[key] = v.filter((raw) => pickKey(raw) !== pickRef)
  }
  if (Array.isArray(playerData)) return out.players ?? out
  return out
}

function addPickToPlayerData(playerData: unknown, pick: unknown): unknown {
  const root = asRecord(playerData) ?? {}
  const draftPicks = Array.isArray(root.draftPicks) ? [...root.draftPicks] : []
  draftPicks.push(pick)
  return { ...root, draftPicks }
}

function extractPickObject(fromData: unknown, pickRef: string): unknown | null {
  const root = asRecord(fromData)
  if (!root) return null
  for (const key of ['draftPicks', 'futurePicks', 'draft_picks', 'picks']) {
    const v = root[key]
    if (!Array.isArray(v)) continue
    const found = v.find((raw) => pickKey(raw) === pickRef)
    if (found) return found
  }
  const picks = extractDraftPicksFromPlayerData(fromData, '')
  const hit = picks.find((p) => p.pickId === pickRef)
  return hit ? { id: hit.pickId, season: hit.pickYear, round: hit.pickRound } : null
}

export async function applyTradeAssetsInTransaction(
  tx: LeagueTradeTx,
  input: {
    leagueId: string
    proposerRosterId: string
    receiverRosterId: string
    participantRosterIds?: string[]
    assets: TradeAssetInput[]
    /** Recorded on a native future pick's row as the trade that last moved it. */
    tradeId?: string | null
  },
): Promise<SalarySettlementEvidence | undefined> {
  const tournamentLeague = await tx.league.findUnique({
    where: { id: input.leagueId },
    select: { settings: true, leagueType: true, isDynasty: true, season: true, sport: true },
  })
  // Redraft and keeper: this season's draft only, so a dated future pick never moves.
  const redraftLeague = Boolean(tournamentLeague) && isCurrentDraftPickLeague(tournamentLeague ?? {})
  if (seasonSetupBlocked(tournamentLeague?.settings)) throw new Error('Tournament player moves remain locked until season activation.')
  const participantIds = [...new Set([
    input.proposerRosterId,
    input.receiverRosterId,
    ...(input.participantRosterIds ?? []),
    ...input.assets.flatMap((a) => [a.fromRosterId, a.toRosterId]),
  ])]
  const rosters = await tx.roster.findMany({ where: { id: { in: participantIds }, leagueId: input.leagueId } })
  if (rosters.length !== participantIds.length) throw new Error('Roster league mismatch')
  const dataByRoster = new Map<string, unknown>(rosters.map((r) => [r.id, r.playerData]))
  const faabByRoster = new Map<string, number>(rosters.map((r) => [r.id, r.faabRemaining ?? 0]))
  const playerMoves = input.assets
    .filter((a) => a.itemType === 'player' && a.itemReference)
    .map((a) => ({ playerId: String(a.itemReference), fromRosterId: a.fromRosterId, toRosterId: a.toRosterId }))
  // Before anyone moves: the team giving him up is the one whose roster says he is a college player.
  const collegeMoves = collegeTradeMoves(playerMoves, {
    sport: tournamentLeague?.sport,
    holdingData: (move) => dataByRoster.get(move.fromRosterId),
  })

  const salaryEvidence = await settleTradeContracts(tx, input.leagueId, participantIds,
    input.assets.filter(a => a.itemType === 'player').map(a => ({
      playerId: a.itemReference ?? '', fromRosterId: a.fromRosterId, toRosterId: a.toRosterId,
    })))
  await moveCollegeRights(tx, { leagueId: input.leagueId, moves: collegeMoves, reason: 'trade', tradeId: input.tradeId })

  for (const a of input.assets) {
    const fromId = a.fromRosterId
    const toId = a.toRosterId

    if (a.itemType === 'player' && a.itemReference) {
      const pid = a.itemReference
      const fromData = dataByRoster.get(fromId)
      const toData = dataByRoster.get(toId)
      if (!getRosterPlayerIds(fromData).includes(pid)) throw new Error(`Player ${pid} not on sending roster`)
      const college = withCollegePlayerTraded(fromData, toData, pid)
      dataByRoster.set(fromId, college ? college.from : removePlayerFromRosterData(fromData, pid))
      dataByRoster.set(toId, college ? college.to : addPlayerToRosterData(toData, pid))
    }

    if (a.itemType === 'faab') {
      const amt = Number(a.faabAmount ?? 0)
      if (!Number.isSafeInteger(amt) || amt <= 0) throw new Error('Invalid FAAB')
      const fromFaab = faabByRoster.get(fromId) ?? 0
      if (fromFaab < amt) throw new Error('Insufficient FAAB (sending roster)')
      faabByRoster.set(fromId, fromFaab - amt)
      faabByRoster.set(toId, (faabByRoster.get(toId) ?? 0) + amt)
    }

    if (a.itemType === 'rookie_pick' || a.itemType === 'future_pick' || a.itemType === 'devy_pick') {
      const ref = String(a.itemReference ?? '')
      if (!ref) throw new Error('Pick ref required')
      // A current-draft pick (redraft, keeper, or a dynasty league's open draft) lives in the draft session's `tradedPicks`.
      if (parseRedraftPickId(ref)) {
        await transferRedraftDraftPick(tx, {
          leagueId: input.leagueId,
          ref,
          fromRosterId: fromId,
          toRosterId: toId,
          tradeId: input.tradeId ?? null,
        })
        continue
      }
      // A native dynasty league's future pick lives in `future_draft_picks`, not in `playerData`.
      if (exceedsPickHorizon(tournamentLeague?.season, parseInventoryPickId(ref)?.season)) {
        throw new CodedTradeError('PICK_HORIZON', 'Picks can only be traded three seasons ahead.')
      }
      if (parseInventoryPickId(ref)) {
        await transferNativeFuturePick(tx, {
          leagueId: input.leagueId,
          ref,
          fromRosterId: fromId,
          toRosterId: toId,
          tradeId: input.tradeId ?? null,
        })
        // Terms the offer gave this pick (./pickTerms.ts) are recorded with the move, in this transaction.
        await recordSettledPickTerms(tx, { leagueId: input.leagueId, assets: [a], tradeId: input.tradeId ?? null })
        continue
      }
      const fromData = dataByRoster.get(fromId)
      const toData = dataByRoster.get(toId)
      const pickObj = extractPickObject(fromData, ref)
      if (!pickObj) throw new Error('Pick not found on roster')
      // An offer made before the redraft rule, or by any path that skipped validation, still cannot
      // move a future pick in a redraft league.
      const storedPick = asRecord(pickObj)
      if (!redraftLeague && exceedsPickHorizon(tournamentLeague?.season, storedPick?.season ?? storedPick?.year ?? storedPick?.pickYear)) {
        throw new CodedTradeError('PICK_HORIZON', 'Picks can only be traded three seasons ahead.')
      }
      if (redraftLeague) {
        const season = Number((asRecord(pickObj) ?? {}).season ?? (asRecord(pickObj) ?? {}).year)
        const check = checkRedraftPickAsset(a, {
          book: null,
          currentSeason: Number(tournamentLeague?.season) || null,
          rosterPickSeason: Number.isFinite(season) && season > 0 ? season : null,
        })
        if (!check.ok) throw new CodedTradeError(check.code, check.message)
      }
      const nextFrom = removePickFromPlayerData(fromData, ref)
      const nextTo = addPickToPlayerData(toData, pickObj)
      dataByRoster.set(fromId, nextFrom)
      dataByRoster.set(toId, nextTo)
    }

    if (a.itemType === 'specialty_asset') {
      const fromData = dataByRoster.get(fromId)
      const toData = dataByRoster.get(toId)
      const fromRoot = asRecord(fromData) ?? {}
      const spec = Array.isArray(fromRoot.specialtyAssets) ? [...fromRoot.specialtyAssets] : []
      const key = String(a.itemReference ?? '')
      const idx = spec.findIndex((x) => asRecord(x)?.id === key || JSON.stringify(x) === key)
      if (idx < 0) throw new Error('Specialty asset not found on sending roster')
      const [row] = spec.splice(idx, 1)
      const toRoot = asRecord(toData) ?? {}
      const toSpec = Array.isArray(toRoot.specialtyAssets) ? [...toRoot.specialtyAssets] : []
      toSpec.push(row)
      const nextFrom = { ...fromRoot, specialtyAssets: spec }
      const nextTo = { ...toRoot, specialtyAssets: toSpec }
      dataByRoster.set(fromId, nextFrom)
      dataByRoster.set(toId, nextTo)
    }
  }

  for (const roster of rosters) {
    await tx.roster.update({
      where: { id: roster.id },
      data: {
        playerData: dataByRoster.get(roster.id) as import('@prisma/client').Prisma.InputJsonValue,
        faabRemaining: faabByRoster.get(roster.id) ?? 0,
      },
    })
  }
  // Only rosters that traded FAAB: the loop above writes 0 for a null budget, which must not reach faabBalance.
  const faabParties = input.assets.filter((a) => a.itemType === 'faab').flatMap((a) => [a.fromRosterId, a.toRosterId])
  if (faabParties.length && tournamentLeague && isDynastyFamilyLeague(tournamentLeague)) {
    const parties = rosters.filter(r => faabParties.includes(r.id) && r.redraftRosterId)
    const targets = await currentSeasonRedraftRosters(tx, input.leagueId, parties.map(r => r.redraftRosterId!))
    for (const r of parties) {
      const id = targets.get(r.redraftRosterId!) ?? r.redraftRosterId!
      await tx.redraftRoster.updateMany({
        where: { id, leagueId: input.leagueId, season: { status: { not: 'complete' } } },
        data: { faabBalance: faabByRoster.get(r.id)! },
      })
    }
  } else {
    await copyGenericFaabToRedraft(tx, faabParties.filter((id): id is string => typeof id === 'string'))
  }
  // Native scoring reads `RedraftRosterPlayer`; without this a traded player scores for his old team.
  await applyRedraftRosterMoves(tx, {
    leagueId: input.leagueId,
    acquisitionType: 'trade',
    moves: playerMoves,
    playerDataByRoster: dataByRoster,
  })
  return salaryEvidence
}
