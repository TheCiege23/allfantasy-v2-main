import 'server-only'

import { prisma } from '@/lib/prisma'
import { DEVY_RIGHTS_NOT_HELD_STATES } from '@/lib/decision-os/trade/leagueAssetPolicy'
import { resolveRostersForTeams } from '@/lib/leagues/rosterTeamIdentity'
import { managedRosterWhere } from '@/lib/league/rosterManager'
import { recordDraftedDevyRights } from '@/lib/devy/rightsWriter'
import {
  devyNameKey,
  parseDevyRightsCsv,
  planDevyRightsImport,
  type DevyCandidate,
  type ImportPlan,
  type ImportTeam,
} from '@/lib/devy/importedDevyRights'

/**
 * Reads and writes for the imported-league devy import. What it decides, and why, is in
 * `importedDevyRights.ts`; this file only gathers the facts and commits the rows marked `ready`.
 *
 * DB-first by construction: every read here is Postgres, and the one write goes through
 * `recordDraftedDevyRights`, the same writer the live draft uses — so an imported prospect is the
 * same row, in the same state (NCAA_DEVY_ACTIVE), as one drafted here.
 */

export type DevyRightsImportResult = {
  ok: true
  committed: boolean
  parseErrors: string[]
  plan: ImportPlan
  /** Rows written on a commit; 0 on a preview. */
  written: number
  /** Rows that were `ready` but the writer refused (already written by a concurrent import, or a missing team row). */
  failed: Array<{ line: number; player: string; reason: string }>
}

const SPORT = 'NCAAF'

async function loadTeams(leagueId: string): Promise<ImportTeam[]> {
  const [teams, rosters] = await Promise.all([
    prisma.leagueTeam.findMany({
      where: { leagueId },
      select: { id: true, externalId: true, platformUserId: true, claimedByUserId: true, ownerName: true, teamName: true },
    }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, playerData: true } }),
  ])
  const byExternal = resolveRostersForTeams(teams, rosters)
  const out: ImportTeam[] = []
  for (const t of teams) {
    const roster = t.externalId ? byExternal.get(t.externalId) : undefined
    if (roster?.id) out.push({ rosterId: roster.id, ownerName: t.ownerName ?? null, teamName: t.teamName ?? null })
  }
  return out
}

/** Preview (commit=false) or apply (commit=true) a pasted devy sheet for one league. */
export async function runDevyRightsImport(args: {
  leagueId: string
  userId: string
  isCommissioner: boolean
  csv: string
  commit: boolean
}): Promise<DevyRightsImportResult> {
  const parsed = parseDevyRightsCsv(args.csv)
  const names = [...new Set(parsed.rows.map((r) => devyNameKey(r.player)).filter(Boolean))]

  const [candidates, teams, held, viewerRosters] = await Promise.all([
    names.length === 0
      ? Promise.resolve([] as DevyCandidate[])
      : prisma.devyPlayer.findMany({
          where: { sport: SPORT, normalizedName: { in: names } },
          select: { id: true, name: true, normalizedName: true, position: true, school: true, graduatedToNFL: true },
          take: 5000,
        }),
    loadTeams(args.leagueId),
    prisma.devyRights.findMany({
      where: { leagueId: args.leagueId, state: { notIn: [...DEVY_RIGHTS_NOT_HELD_STATES] } },
      select: { devyPlayerId: true, rosterId: true },
    }),
    prisma.roster.findMany({ where: managedRosterWhere(args.leagueId, args.userId), select: { id: true } }),
  ])

  const plan = planDevyRightsImport({
    rows: parsed.rows,
    candidates,
    teams,
    heldBy: new Map(held.map((h) => [h.devyPlayerId, h.rosterId])),
    isCommissioner: args.isCommissioner,
    viewerRosterIds: viewerRosters.map((r) => r.id),
  })

  if (!args.commit) return { ok: true, committed: false, parseErrors: parsed.errors, plan, written: 0, failed: [] }

  let written = 0
  const failed: DevyRightsImportResult['failed'] = []
  for (const row of plan.rows) {
    if (row.status !== 'ready' || !row.devyPlayerId || !row.rosterId) continue
    const res = await recordDraftedDevyRights({
      leagueId: args.leagueId,
      rosterId: row.rosterId,
      devyPlayerId: row.devyPlayerId,
      playerName: row.player,
      assetType: 'devy_pick',
      source: 'sheet_import',
    }).catch((e: unknown) => ({ ok: false, created: false, reason: e instanceof Error ? e.message.slice(0, 120) : 'write failed' }))
    if (res.ok && res.created) written += 1
    else failed.push({ line: row.line, player: row.player, reason: res.ok ? 'already recorded' : String(res.reason ?? 'write failed') })
  }
  return { ok: true, committed: true, parseErrors: parsed.errors, plan, written, failed }
}
