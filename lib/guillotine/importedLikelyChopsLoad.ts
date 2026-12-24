import 'server-only'

/**
 * Loader and the commissioner's two answers for ./importedLikelyChops.ts ("Mark as chopped?" on the imported
 * Guilly tab), reached through app/api/leagues/[leagueId]/guillotine/imported, which gates on the commissioner;
 * and `markProvenImportedChops`, which the league sync runs. Reads Postgres only.
 *
 * Confirm writes `RedraftRoster.isEliminated = true` the same way the provider-chop mirror does
 * (../import-os/collector/applySleeperLeagueSync.ts: `updateMany … isEliminated: false → true`): one-way and
 * idempotent. It is recorded in `LeagueAuditLog`, the trail the other commissioner Guilly decisions use
 * (./commissionerTiebreakStore.ts). "Not chopped" writes ONE key of `League.settings.importedChopDismissals`
 * with `jsonb_set`, so a concurrent settings save is never clobbered.
 */
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { loadTeamsRunOnAllFantasy } from '@/lib/league/switching/switchedTeamsServer'
import { importedGuillyFormat, importedGuillyInSeason, importedGuillyWeek } from './importedGuillyHealth'
import {
  IMPORTED_CHOP_DISMISSALS_KEY,
  importedChopDismissalKey,
  inferLikelyImportedChops,
  provenChops,
  readImportedChopDismissals,
  type LikelyChop,
} from './importedLikelyChops'

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** Null: not an imported Guilly league. */
export async function loadImportedLikelyChops(leagueId: string): Promise<LikelyChop[] | null> {
  return (await loadChops(leagueId))?.likely ?? null
}

/** Null: not an imported Guilly league. `proven` is the part of `likely` the scores settle on their own. */
async function loadChops(leagueId: string): Promise<{ likely: LikelyChop[]; proven: LikelyChop[] } | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, platform: true, platformLeagueId: true, season: true, leagueType: true, guillotineMode: true, settings: true, status: true, lifecycleState: true },
  })
  if (!league || isNativePlatform(league.platform) || !importedGuillyFormat(league)) return null
  const inSeason = importedGuillyInSeason(league)
  if (!inSeason || !league.platformLeagueId || league.season == null) return { likely: [], proven: [] }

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

  const scores = rows.map((r) => ({ week: r.week, rosterId: String(r.rosterId), pointsFor: r.pointsFor }))
  const likely = inferLikelyImportedChops({
    inSeason,
    rows: scores,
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
  return { likely, proven: provenChops({ likely, rows: scores, currentWeek: importedGuillyWeek(scores, league) }) }
}

/**
 * The league sync's half: mark the chops the scores prove (./importedLikelyChops.ts `provenChops`), and take back one
 * it marked when that team has players again (a league that lets a chopped team return). A chop the commissioner
 * confirmed or Sleeper reported is never taken back. Every write is in `LeagueAuditLog`, with no user on it.
 */
export async function markProvenImportedChops(leagueId: string): Promise<{ marked: number; returned: number }> {
  const chops = await loadChops(leagueId)
  if (!chops) return { marked: 0, returned: 0 }
  let marked = 0
  for (const chop of chops.proven) {
    if (await setEliminated(leagueId, chop.redraftRosterId, true, { sourceTeamId: chop.sourceTeamId, week: chop.week, inferredFrom: 'empty_roster_and_lowest_score' })) marked += 1
  }
  return { marked, returned: await takeBackReturnedTeams(leagueId) }
}

const PROVEN_ACTION = 'imported_chop_proven'
const RETURNED_ACTION = 'imported_chop_returned'

async function setEliminated(leagueId: string, redraftRosterId: string, isEliminated: boolean, metadata: { sourceTeamId: string; week?: number; inferredFrom: string }): Promise<boolean> {
  const { count } = await prisma.redraftRoster.updateMany({ where: { id: redraftRosterId, isEliminated: !isEliminated }, data: { isEliminated } })
  if (count === 0) return false
  await prisma.leagueAuditLog.create({
    data: {
      leagueId,
      actionType: isEliminated ? PROVEN_ACTION : RETURNED_ACTION,
      entityType: 'redraft_roster',
      entityId: redraftRosterId,
      beforeState: { isEliminated: !isEliminated },
      afterState: { isEliminated },
      metadata,
    },
  })
  return true
}

async function takeBackReturnedTeams(leagueId: string): Promise<number> {
  const log = await prisma.leagueAuditLog.findMany({
    where: { leagueId, actionType: { in: [PROVEN_ACTION, RETURNED_ACTION, 'imported_chop_confirmed'] } },
    orderBy: { createdAt: 'desc' },
    select: { actionType: true, entityId: true },
  })
  // Newest entry per team: only one this file marked, and nobody has since confirmed or taken back.
  const latest = new Map<string, string>()
  for (const entry of log) if (entry.entityId && !latest.has(entry.entityId)) latest.set(entry.entityId, entry.actionType)
  const ours = [...latest].filter(([, action]) => action === PROVEN_ACTION).map(([id]) => id)
  if (ours.length === 0) return 0
  const rosters = await prisma.roster.findMany({ where: { leagueId, redraftRosterId: { in: ours } }, select: { playerData: true, redraftRosterId: true } })
  let returned = 0
  for (const r of rosters) {
    if (!getRosterPlayerIds(r.playerData).some((id) => id !== '0')) continue
    if (await setEliminated(leagueId, r.redraftRosterId!, false, { sourceTeamId: String(asRecord(r.playerData).source_team_id ?? ''), inferredFrom: 'roster_filled_again' })) returned += 1
  }
  return returned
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
