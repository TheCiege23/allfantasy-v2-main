import 'server-only'

/**
 * Loader and the commissioner's two answers for ./importedLikelyChops.ts ("Mark as chopped?" on the imported
 * Guilly tab). Reached only through app/api/leagues/[leagueId]/guillotine/imported, which gates on the
 * commissioner. Reads Postgres only.
 *
 * Confirm writes `RedraftRoster.isEliminated = true` the same way the provider-chop mirror does
 * (../import-os/collector/applySleeperLeagueSync.ts: `updateMany … isEliminated: false → true`): one-way and
 * idempotent. It is recorded in `LeagueAuditLog`, the trail the other commissioner Guilly decisions use
 * (./commissionerTiebreakStore.ts). "Not chopped" writes ONE key of `League.settings.importedChopDismissals`
 * with `jsonb_set`, so a concurrent settings save is never clobbered.
 */
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { resolveLeagueStage } from '@/lib/league-stage/leagueStage'
import { loadTeamsRunOnAllFantasy } from '@/lib/league/switching/switchedTeamsServer'
import { importedGuillyFormat } from './importedGuillyHealth'
import {
  IMPORTED_CHOP_DISMISSALS_KEY,
  importedChopDismissalKey,
  inferLikelyImportedChops,
  readImportedChopDismissals,
  type LikelyChop,
} from './importedLikelyChops'

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** Null: not an imported Guilly league. */
export async function loadImportedLikelyChops(leagueId: string): Promise<LikelyChop[] | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, platform: true, platformLeagueId: true, season: true, leagueType: true, guillotineMode: true, settings: true, status: true, lifecycleState: true },
  })
  if (!league || isNativePlatform(league.platform) || !importedGuillyFormat(league)) return null
  const inSeason = resolveLeagueStage(league) === 'in_season'
  if (!inSeason || !league.platformLeagueId || league.season == null) return []

  const [rows, teams, rosters, runOnAllFantasy] = await Promise.all([
    prisma.weeklyMatchup.findMany({
      where: { leagueId: league.platformLeagueId, seasonYear: league.season },
      select: { week: true, rosterId: true, pointsFor: true },
    }),
    prisma.leagueTeam.findMany({ where: { leagueId }, select: { externalId: true, teamName: true, platformUserId: true } }),
    prisma.roster.findMany({ where: { leagueId }, select: { platformUserId: true, playerData: true, redraftRosterId: true } }),
    loadTeamsRunOnAllFantasy(leagueId),
  ])
  const redraftIds = rosters.map((r) => r.redraftRosterId).filter((id): id is string => Boolean(id))
  const eliminated = redraftIds.length
    ? await prisma.redraftRoster.findMany({ where: { id: { in: redraftIds }, isEliminated: true }, select: { id: true } })
    : []
  const eliminatedIds = new Set(eliminated.map((r) => r.id))
  const teamByOwner = new Map(teams.filter((t) => t.platformUserId).map((t) => [t.platformUserId!, String(t.externalId)]))

  return inferLikelyImportedChops({
    inSeason,
    rows: rows.map((r) => ({ week: r.week, rosterId: String(r.rosterId), pointsFor: r.pointsFor })),
    rosters: rosters.map((r) => ({
      // The import stamps `source_team_id` (= `LeagueTeam.externalId`); an older row is joined by its owner.
      sourceTeamId: String(asRecord(r.playerData).source_team_id ?? (r.platformUserId ? teamByOwner.get(r.platformUserId) ?? '' : '')),
      redraftRosterId: r.redraftRosterId,
      playerData: r.playerData,
      isEliminated: r.redraftRosterId ? eliminatedIds.has(r.redraftRosterId) : false,
    })),
    teamNames: new Map(teams.map((t) => [String(t.externalId), t.teamName])),
    dismissed: readImportedChopDismissals(league.settings),
    skipSourceTeamIds: runOnAllFantasy.externalIds,
  })
}

export type ImportedChopAnswer =
  | { ok: true; likelyChops: LikelyChop[] }
  | { ok: false; status: 404 | 409; error: string }

/**
 * The commissioner's Confirm: mark the team eliminated. Only a team the inference currently names, so this
 * cannot knock out a live team that merely has players; asking again once it is marked is a no-op success.
 */
export async function confirmImportedChop(args: { leagueId: string; userId: string; sourceTeamId: string; week: number }): Promise<ImportedChopAnswer> {
  const likely = await loadImportedLikelyChops(args.leagueId)
  if (likely == null) return { ok: false, status: 404, error: 'Not an imported Guilly league' }
  const hit = likely.find((c) => c.sourceTeamId === args.sourceTeamId && c.week === args.week)
  if (!hit) {
    if (await alreadyMarked(args.leagueId, args.sourceTeamId)) return { ok: true, likelyChops: likely }
    return { ok: false, status: 409, error: 'That team no longer looks chopped. Refresh and try again.' }
  }
  const marked = await prisma.redraftRoster.updateMany({ where: { id: hit.redraftRosterId, isEliminated: false }, data: { isEliminated: true } })
  if (marked.count > 0) {
    await prisma.leagueAuditLog
      .create({
        data: {
          leagueId: args.leagueId,
          userId: args.userId,
          actionType: 'imported_chop_confirmed',
          entityType: 'redraft_roster',
          entityId: hit.redraftRosterId,
          beforeState: { isEliminated: false },
          afterState: { isEliminated: true },
          metadata: { sourceTeamId: hit.sourceTeamId, week: hit.week, inferredFrom: 'empty_roster' },
        },
      })
      .catch(() => {})
  }
  return { ok: true, likelyChops: likely.filter((c) => c !== hit) }
}

async function alreadyMarked(leagueId: string, sourceTeamId: string): Promise<boolean> {
  const rosters = await prisma.roster.findMany({ where: { leagueId, redraftRosterId: { not: null } }, select: { playerData: true, redraftRosterId: true } })
  const ids = rosters.filter((r) => String(asRecord(r.playerData).source_team_id ?? '') === sourceTeamId).map((r) => r.redraftRosterId!)
  if (!ids.length) return false
  return (await prisma.redraftRoster.count({ where: { id: { in: ids }, isEliminated: true } })) > 0
}

/** The commissioner's "Not chopped": hide this team for this week. A later week's empty roster asks again. */
export async function dismissImportedChop(args: { leagueId: string; userId: string; sourceTeamId: string; week: number }): Promise<ImportedChopAnswer> {
  const likely = await loadImportedLikelyChops(args.leagueId)
  if (likely == null) return { ok: false, status: 404, error: 'Not an imported Guilly league' }
  const key = importedChopDismissalKey(args.sourceTeamId, args.week)
  const entry = { by: args.userId, at: new Date().toISOString() }
  await prisma.$executeRaw`
    UPDATE leagues SET settings = jsonb_set(
      jsonb_set(CASE WHEN jsonb_typeof(settings) = 'object' THEN settings ELSE '{}'::jsonb END, ARRAY[${IMPORTED_CHOP_DISMISSALS_KEY}]::text[],
        COALESCE(CASE WHEN jsonb_typeof(settings) = 'object' AND jsonb_typeof(settings -> ${IMPORTED_CHOP_DISMISSALS_KEY}) = 'object' THEN settings -> ${IMPORTED_CHOP_DISMISSALS_KEY} END, '{}'::jsonb)),
      ARRAY[${IMPORTED_CHOP_DISMISSALS_KEY}, ${key}]::text[], ${JSON.stringify(entry)}::jsonb)
    WHERE id = ${args.leagueId}`
  return { ok: true, likelyChops: likely.filter((c) => importedChopDismissalKey(c.sourceTeamId, c.week) !== key) }
}
