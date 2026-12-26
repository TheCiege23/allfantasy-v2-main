import 'server-only'

/**
 * Loads the imported Guilly check (./importedGuillyHealth.ts) for the league's Sync screen
 * (lib/core-app/leagueSync.ts). Null for a native league or a league that is not Guilly.
 *
 * Every id here is the PROVIDER's: `WeeklyMatchup` is keyed by the provider's league id and roster
 * id, and `LeagueTeam.externalId` is that roster id (the slot number, for Sleeper). A roster's player
 * count comes from our `Roster` row, joined to its team by the shared resolver (lib/leagues/rosterTeamIdentity.ts), so a
 * team nobody runs any more is counted too.
 */
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { resolveRostersForTeams } from '@/lib/leagues/rosterTeamIdentity'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { assessImportedGuilly, importedGuillyFormat, importedGuillyInSeason, importedGuillyWeek, type ImportedGuillyHealth } from './importedGuillyHealth'
import { buildImportedGuillyView, type ImportedGuillyViewData } from './importedGuillyView'

export type ImportedGuillyHealthView = ImportedGuillyHealth & {
  /** Provider roster id → team name, for the card. */
  teamNames: Record<string, string>
}

type ImportedGuillyLeague = {
  id: string
  platform: string | null
  platformLeagueId: string | null
  season: number | null
  leagueType: string | null
  guillotineMode: boolean | null
  settings: unknown
  status: string | null
  lifecycleState: string | null
}

/** The rows both the check and the tab read, so the two can never disagree about a chop. */
async function readImportedGuillyData(league: ImportedGuillyLeague) {
  const [rows, teams, rosters] = await Promise.all([
    league.platformLeagueId && league.season != null
      ? prisma.weeklyMatchup.findMany({
          where: { leagueId: league.platformLeagueId, seasonYear: league.season },
          select: { week: true, rosterId: true, pointsFor: true, matchupId: true },
        })
      : Promise.resolve([]),
    prisma.leagueTeam.findMany({ where: { leagueId: league.id }, select: { externalId: true, teamName: true, platformUserId: true } }),
    prisma.roster.findMany({ where: { leagueId: league.id }, select: { id: true, platformUserId: true, playerData: true } }),
  ])
  const wanted = teams.map((t) => ({ externalId: String(t.externalId), platformUserId: t.platformUserId }))
  const rowOf = resolveRostersForTeams(wanted, rosters)
  return {
    rows: rows.map((r) => ({ week: r.week, rosterId: String(r.rosterId), pointsFor: r.pointsFor, matchupId: r.matchupId })),
    teams: teams.map((t) => ({ rosterId: String(t.externalId), name: t.teamName })),
    rosterSizes: wanted.flatMap((t) => {
      const row = rowOf.get(t.externalId)
      return row ? [{ rosterId: t.externalId, players: getRosterPlayerIds(row.playerData).length }] : []
    }),
  }
}

function assess(league: ImportedGuillyLeague, data: Awaited<ReturnType<typeof readImportedGuillyData>>, lastReadAt: Date | null, now: Date): ImportedGuillyHealthView | null {
  const health = assessImportedGuilly({
    leagueType: league.leagueType,
    guillotineMode: league.guillotineMode,
    settings: league.settings,
    rows: data.rows,
    rosters: data.rosterSizes,
    // The same week the tab shows. Chopped teams post zeros every week, so "the first unplayed week" would stop
    // at the first chop.
    currentWeek: importedGuillyWeek(data.rows, league),
    lastReadAt,
    inSeason: importedGuillyInSeason(league),
    now,
  })
  return health ? { ...health, teamNames: Object.fromEntries(data.teams.map((t) => [t.rosterId, t.name])) } : null
}

export async function loadImportedGuillyHealth(league: ImportedGuillyLeague, lastReadAt: Date | null, now: Date = new Date()): Promise<ImportedGuillyHealthView | null> {
  if (isNativePlatform(league.platform)) return null
  if (!importedGuillyFormat(league)) return null
  return assess(league, await readImportedGuillyData(league), lastReadAt, now)
}

export type ImportedGuillyTabData = {
  platform: string
  view: ImportedGuillyViewData
  /** The reliability check's verdict, so the tab can point at the Sync screen when it is in doubt. */
  check: { status: ImportedGuillyHealthView['status']; attention: number; format: ImportedGuillyHealthView['format'] }
  lastReadAt: Date | null
}

/** The imported Guilly tab (app/league/[leagueId]/tabs/ImportedGuillyTab.tsx). Null: not an imported Guilly league. */
export async function loadImportedGuillyTab(leagueId: string, now: Date = new Date()): Promise<ImportedGuillyTabData | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, platform: true, platformLeagueId: true, season: true, leagueType: true, guillotineMode: true, settings: true, status: true, lifecycleState: true, lastSyncedAt: true },
  })
  if (!league || isNativePlatform(league.platform) || !importedGuillyFormat(league)) return null
  const data = await readImportedGuillyData(league)
  const health = assess(league, data, league.lastSyncedAt, now)
  if (!health) return null
  return {
    platform: String(league.platform ?? '').toLowerCase(),
    view: buildImportedGuillyView({ rows: data.rows, teams: data.teams, currentWeek: importedGuillyWeek(data.rows, league) }),
    check: { status: health.status, attention: health.findings.filter((f) => f.severity === 'attention').length, format: health.format },
    lastReadAt: league.lastSyncedAt,
  }
}
