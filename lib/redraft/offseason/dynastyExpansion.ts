/**
 * ADDING TEAMS TO A DYNASTY LEAGUE AFTER YEAR ONE (dynasty walkthrough item 5, owner's decisions 2026-12-02).
 *
 * 🛑 A DYNASTY LEAGUE COULD NEVER GROW. The structural lock (lib/league/structuralSettingsLock.ts) refuses a team
 * count change once any season exists, and `resizeNativeLeague` refuses once any draft has started — both right in
 * year one, and permanent after it. Every real dynasty league expands sooner or later.
 *
 * Owner's decisions:
 *   - new teams start EMPTY and pick FIRST in the coming rookie draft (createNextLeagueDraft.ts, `withExpansionFirst`);
 *   - each new team owns its own future picks, as every team does (the native inventory is computed per roster, so a
 *     new roster has its picks from the moment it exists — lib/league-trade-engine/futurePickInventory.ts);
 *   - the commissioner can then run an expansion draft from the free agents (a separate step);
 *   - free, like every dynasty structure setting.
 *
 * WHEN: the offseason only — after the championship, once next season's shell exists (status `setup`, built by
 * ensureNextRedraftSeasonShell.ts), and BEFORE next season's rookie draft is created. The draft seats every team
 * when it is created and consumes traded picks against those seats, so a team added after that would have no slot.
 *
 * WHAT A NEW TEAM IS: exactly the seat league creation makes (createCanonicalLeagueInTransaction.ts, and
 * `resizeNativeLeague`): a `Roster` keyed `open-slot-<leagueId>-<n>`, a `LeagueTeam`, an OPEN `LeagueEntrySlot` —
 * plus, because a season already exists, its `RedraftRoster` in the setup season (owner key `roster:<rosterId>`, the
 * key an unclaimed team carries; `assignLeagueSeat` re-keys it when a manager claims the seat). Next season's
 * schedule is then built again for the new team count.
 *
 * Divisions: each new team joins the division with the fewest teams (./teamCountDivisions.ts), and next season's
 * schedule is built with the divisions, as the shell built it.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { generateSchedule } from '@/lib/redraft/scheduleEngine'
import { readGamesPerWeek } from '@/lib/schedule-runtime/gamesPerWeek'
import { scheduleDivisionsForRosters } from '@/lib/league/divisions/leagueDivisions'
import { CURRENT_TEAMS } from '@/lib/leagues/leagueTeamLifecycle'
import { divisionsAfterTeamCountChange } from './teamCountDivisions'
import { recreateRookieDraft, rookieDraftRedoCheck, undoRookieDraft } from './redoRookieDraft'
import { contractedRosterIds } from './dynastyContractionRecord'
import { MAX_NATIVE_TEAMS } from '@/lib/league/teamCountLimits'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { isDynastyFamilyLeague } from './dynastyFamily'
import { seasonScheduleOrder } from './seasonScheduleOrder'

export { DYNASTY_EXPANSION_KEY, readDynastyExpansion, withExpansionFirst, type DynastyExpansionRecord } from './dynastyExpansionRecord'
import { DYNASTY_EXPANSION_KEY, readDynastyExpansion, type DynastyExpansionRecord } from './dynastyExpansionRecord'

export type DynastyTeamCountWindow =
  | {
      ok: true
      setupSeasonId: string
      setupSeason: number
      teamCount: number
      /** Next season's rookie draft, created but not started: the change undoes it and creates it again (./redoRookieDraft.ts). */
      redoDraftSessionId: string | null
    }
  | { ok: false; reason: string }

type WindowLeague = {
  id: string
  platform: string | null
  leagueType: string | null
  isDynasty: boolean | null
  leagueSize: number | null
  settings: unknown
}

/**
 * Whether this league's team count can change now: a native dynasty-family league, between its championship and
 * next season's rookie draft. Reads only.
 */
export async function dynastyTeamCountWindow(
  league: WindowLeague,
  db: Pick<Prisma.TransactionClient, 'redraftSeason' | 'draftSession' | 'roster' | 'draftPick' | 'futureDraftPick' | 'league'> = prisma,
): Promise<DynastyTeamCountWindow> {
  if (!isDynastyFamilyLeague(league) || !isNativePlatform(league.platform)) {
    return { ok: false, reason: 'Only a dynasty league run on AllFantasy can change its team count after the first season.' }
  }
  const seasons = await db.redraftSeason.findMany({
    where: { leagueId: league.id },
    orderBy: { season: 'desc' },
    select: { id: true, season: true, status: true, createdAt: true },
  })
  const newest = seasons[0]
  if (!newest || newest.status !== 'setup' || !seasons.some((s) => s.status === 'complete' && s.season < newest.season)) {
    return { ok: false, reason: 'Team count can change in the offseason: after the championship, until next season’s rookie draft starts.' }
  }
  // A rookie draft created since the championship seats every team. Not started and nothing on its board, it is
  // undone and created again with the change (./redoRookieDraft.ts); otherwise the team count is fixed now.
  const redo = await rookieDraftRedoCheck(db, { leagueId: league.id, since: newest.createdAt, season: newest.season, settings: league.settings })
  if (redo && !redo.ok) return { ok: false, reason: redo.reason }
  const removed = contractedRosterIds(league.settings)
  const rosterCount = (await db.roster.findMany({ where: { leagueId: league.id }, select: { id: true } })).filter((r) => !removed.has(r.id)).length
  return {
    ok: true,
    setupSeasonId: newest.id,
    setupSeason: newest.season,
    teamCount: Math.max(removed.size ? 0 : league.leagueSize ?? 0, rosterCount),
    redoDraftSessionId: redo?.sessionId ?? null,
  }
}

/** Delete a season's schedule and build it again for the teams it has now — the way the shell built it. */
export async function rebuildSeasonSchedule(tx: Prisma.TransactionClient, leagueId: string, seasonId: string): Promise<number> {
  const [season, league, rosters, teams] = await Promise.all([
    tx.redraftSeason.findUniqueOrThrow({ where: { id: seasonId }, select: { sport: true, season: true, totalWeeks: true, playoffStartWeek: true, medianGame: true } }),
    tx.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } }),
    tx.redraftRoster.findMany({ where: { seasonId }, orderBy: { id: 'asc' }, select: { id: true, ownerId: true } }),
    tx.leagueTeam.findMany({ where: { leagueId, ...CURRENT_TEAMS }, select: { id: true, externalId: true, claimedByUserId: true, platformUserId: true } }),
  ])
  await tx.redraftMatchup.deleteMany({ where: { seasonId } })
  // The divisions, matched to each team exactly as ensureNextRedraftSeasonShell.ts matches them.
  const divisions = scheduleDivisionsForRosters(
    league.settings,
    teams,
    rosters.map((r) => ({ rosterId: r.id, ids: [r.ownerId, r.ownerId.startsWith('roster:') ? r.ownerId.slice('roster:'.length) : null] })),
  )
  const slots = generateSchedule(
    seasonScheduleOrder(rosters, leagueId, season.season),
    season.totalWeeks,
    season.playoffStartWeek,
    season.sport,
    {
      medianGame: season.medianGame,
      divisionByRoster: divisions?.byRoster ?? null,
      divisionRivalsTwice: divisions?.rivalsTwice === true,
      gamesPerWeek: readGamesPerWeek(league.settings),
    },
  )
  let created = 0
  for (const s of slots) {
    if (s.type === 'median') continue
    await tx.redraftMatchup.create({
      data: { seasonId, leagueId, week: s.week, type: 'regular', homeRosterId: s.home, awayRosterId: s.away, isMedianMatchup: false },
    })
    created += 1
  }
  return created
}

export type ExpandDynastyLeagueResult = {
  addedRosterIds: string[]
  leagueSize: number
  matchups: number
  /** Present when a not-started rookie draft was undone: whether it was created again, and why not. */
  rookieDraftRecreated?: boolean
  rookieDraftMessage?: string
}

/**
 * Add teams to a dynasty league in the offseason (see the header). `patch` is the rest of the settings save (playoff
 * columns fitted to the new size, the odd-count median default), written with the new size; the setup season takes
 * its `playoffStartWeek` and `medianGame` from it so next season's schedule is built with them.
 */
export async function expandDynastyLeague(
  leagueId: string,
  newSize: number,
  patch: Prisma.LeagueUpdateInput = {},
  /** Who made the change: the rookie draft, when one is redone, is created again in their name. */
  opts: { actorUserId?: string } = {},
): Promise<ExpandDynastyLeagueResult> {
  if (!Number.isInteger(newSize) || newSize > MAX_NATIVE_TEAMS) throw new Error(`Team count must be at most ${MAX_NATIVE_TEAMS}.`)
  const out = await prisma.$transaction(async (tx) => {
    const league = await tx.league.findUniqueOrThrow({
      where: { id: leagueId },
      select: { id: true, platform: true, leagueType: true, isDynasty: true, leagueSize: true, settings: true, userId: true },
    })
    const window = await dynastyTeamCountWindow(league, tx)
    if (!window.ok) throw new Error(window.reason)
    if (newSize <= window.teamCount) throw new Error(`The league has ${window.teamCount} teams. Choose more to add teams.`)
    if (window.redoDraftSessionId) await undoRookieDraft(tx, { leagueId, sessionId: window.redoDraftSessionId })

    const slots = await tx.leagueEntrySlot.findMany({ where: { leagueId }, orderBy: { slotNumber: 'asc' }, select: { slotNumber: true } })
    let nextSlot = Math.max(window.teamCount, slots.at(-1)?.slotNumber ?? 0)
    const added: string[] = []
    const addedTeamIds: string[] = []
    for (let i = window.teamCount; i < newSize; i++) {
      nextSlot += 1
      const name = `Open Team ${nextSlot}`
      const roster = await tx.roster.create({
        data: {
          leagueId,
          platformUserId: `open-slot-${leagueId}-${nextSlot}`,
          playerData: { draftPicks: [], foundation: { slotNumber: nextSlot, openTeam: true, label: name, createdBy: 'dynasty_expansion' } },
          settings: { openSlot: true, aiManaged: false, expansionSeason: window.setupSeason },
        },
      })
      const team = await tx.leagueTeam.create({
        data: { leagueId, externalId: roster.id, platformUserId: roster.platformUserId, ownerName: name, teamName: name, isOrphan: true, claimedByUserId: null, role: 'member' },
      })
      addedTeamIds.push(team.id)
      await tx.leagueEntrySlot.create({ data: { leagueId, slotNumber: nextSlot, rosterId: roster.id, status: 'OPEN' } })
      await tx.redraftRoster.create({
        data: { seasonId: window.setupSeasonId, leagueId, ownerId: `roster:${roster.id}`, ownerName: name, teamName: name },
      })
      added.push(roster.id)
    }

    // Divisions: the new teams join the smallest divisions.
    const currentTeams = await tx.leagueTeam.findMany({ where: { leagueId, ...CURRENT_TEAMS }, select: { id: true } })
    const divisionChange = divisionsAfterTeamCountChange({ settings: league.settings, teamIds: currentTeams.map((t) => t.id), added: addedTeamIds })
    if (!divisionChange.ok) throw new Error(divisionChange.error)
    const startFrom = divisionChange.settings ?? league.settings
    const settings = startFrom && typeof startFrom === 'object' && !Array.isArray(startFrom) ? { ...(startFrom as Record<string, unknown>) } : {}
    const record: DynastyExpansionRecord = {
      season: window.setupSeason,
      rosterIds: [...readDynastyExpansion(settings, window.setupSeason), ...added],
    }
    settings[DYNASTY_EXPANSION_KEY] = record
    const updated = await tx.league.update({
      where: { id: leagueId },
      data: { ...patch, leagueSize: newSize, settings: settings as Prisma.InputJsonValue },
      select: { playoffStartWeek: true, medianGame: true },
    })
    // Next season is built with the league's playoff start and median game as this save leaves them.
    await tx.redraftSeason.update({
      where: { id: window.setupSeasonId },
      data: {
        ...(updated.playoffStartWeek != null ? { playoffStartWeek: updated.playoffStartWeek } : {}),
        medianGame: updated.medianGame === true,
      },
    })
    const matchups = await rebuildSeasonSchedule(tx, leagueId, window.setupSeasonId)
    return { addedRosterIds: added, leagueSize: newSize, matchups, redoneDraft: Boolean(window.redoDraftSessionId), userId: league.userId }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 })
  // The rookie draft the change undid, created again with the new teams in it (first).
  const recreated = out.redoneDraft ? await recreateRookieDraft(leagueId, opts.actorUserId ?? out.userId ?? 'system') : null
  return {
    addedRosterIds: out.addedRosterIds,
    leagueSize: out.leagueSize,
    matchups: out.matchups,
    ...(recreated ? { rookieDraftRecreated: recreated.ok, ...(recreated.message ? { rookieDraftMessage: recreated.message } : {}) } : {}),
  }
}
