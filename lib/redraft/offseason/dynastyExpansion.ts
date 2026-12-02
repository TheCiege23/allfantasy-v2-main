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
 * ⚠ Divisions: a league with divisions on is refused — the new teams belong to no division and the schedule would
 * not know where to put them. The commissioner turns divisions off or sets them again after the change.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { generateSchedule } from '@/lib/redraft/scheduleEngine'
import { readGamesPerWeek } from '@/lib/schedule-runtime/gamesPerWeek'
import { parseActiveLeagueDivisions } from '@/lib/league/divisions/leagueDivisions'
import { MAX_NATIVE_TEAMS } from '@/lib/league/teamCountLimits'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { isDynastyFamilyLeague } from './dynastyFamily'
import { seasonScheduleOrder } from './seasonScheduleOrder'

/** `League.settings` key: the teams added for a season — they pick first in that season's rookie draft. */
export const DYNASTY_EXPANSION_KEY = 'dynasty_expansion'

export type DynastyExpansionRecord = { season: number; rosterIds: string[] }

/** The expansion teams recorded for `season`, or none. Pure. */
export function readDynastyExpansion(settings: unknown, season: number): string[] {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return []
  const raw = (settings as Record<string, unknown>)[DYNASTY_EXPANSION_KEY]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const r = raw as Record<string, unknown>
  if (Number(r.season) !== season || !Array.isArray(r.rosterIds)) return []
  return r.rosterIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
}

/**
 * A draft order with the season's expansion teams put first, in the order they were added — or the order
 * unchanged when there are none. An expansion team already in the order is moved to the front; one missing from it
 * (a lottery, a saved live order or last season's standings never knew it) is added. Slots are renumbered. Pure.
 */
export function withExpansionFirst<T extends { slot: number; rosterId: string; displayName: string }>(
  order: readonly T[] | null,
  expansion: ReadonlyArray<{ rosterId: string; displayName: string }>,
): T[] | null {
  if (!order) return null
  if (!expansion.length) return [...order]
  const ids = new Set(expansion.map((e) => e.rosterId))
  const front = expansion.map((e) => order.find((o) => o.rosterId === e.rosterId) ?? ({ slot: 0, rosterId: e.rosterId, displayName: e.displayName } as T))
  const rest = order.filter((o) => !ids.has(o.rosterId))
  return [...front, ...rest].map((o, i) => ({ ...o, slot: i + 1 }))
}

export type DynastyTeamCountWindow =
  | { ok: true; setupSeasonId: string; setupSeason: number; teamCount: number }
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
export async function dynastyTeamCountWindow(league: WindowLeague, db: Pick<Prisma.TransactionClient, 'redraftSeason' | 'draftSession' | 'roster'> = prisma): Promise<DynastyTeamCountWindow> {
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
    return { ok: false, reason: 'Team count can change in the offseason: after the championship, before next season’s rookie draft is created.' }
  }
  const draftSinceRollover = await db.draftSession.findFirst({
    where: { leagueId: league.id, createdAt: { gte: newest.createdAt } },
    select: { id: true },
  })
  if (draftSinceRollover) {
    return { ok: false, reason: 'Next season’s rookie draft has already been created, and it seats every team. Team count can change only before it is created.' }
  }
  const rosterCount = await db.roster.count({ where: { leagueId: league.id } })
  return { ok: true, setupSeasonId: newest.id, setupSeason: newest.season, teamCount: Math.max(league.leagueSize ?? 0, rosterCount) }
}

/** Delete a season's schedule and build it again for the teams it has now — the way the shell built it. */
export async function rebuildSeasonSchedule(tx: Prisma.TransactionClient, leagueId: string, seasonId: string): Promise<number> {
  const [season, league, rosters] = await Promise.all([
    tx.redraftSeason.findUniqueOrThrow({ where: { id: seasonId }, select: { sport: true, season: true, totalWeeks: true, playoffStartWeek: true, medianGame: true } }),
    tx.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } }),
    tx.redraftRoster.findMany({ where: { seasonId }, orderBy: { id: 'asc' }, select: { id: true } }),
  ])
  await tx.redraftMatchup.deleteMany({ where: { seasonId } })
  const slots = generateSchedule(
    seasonScheduleOrder(rosters, leagueId, season.season),
    season.totalWeeks,
    season.playoffStartWeek,
    season.sport,
    { medianGame: season.medianGame, divisionByRoster: null, divisionRivalsTwice: false, gamesPerWeek: readGamesPerWeek(league.settings) },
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

export type ExpandDynastyLeagueResult = { addedRosterIds: string[]; leagueSize: number; matchups: number }

/**
 * Add teams to a dynasty league in the offseason (see the header). `patch` is the rest of the settings save (playoff
 * columns fitted to the new size, the odd-count median default), written with the new size; the setup season takes
 * its `playoffStartWeek` and `medianGame` from it so next season's schedule is built with them.
 */
export async function expandDynastyLeague(
  leagueId: string,
  newSize: number,
  patch: Prisma.LeagueUpdateInput = {},
): Promise<ExpandDynastyLeagueResult> {
  if (!Number.isInteger(newSize) || newSize > MAX_NATIVE_TEAMS) throw new Error(`Team count must be at most ${MAX_NATIVE_TEAMS}.`)
  return prisma.$transaction(async (tx) => {
    const league = await tx.league.findUniqueOrThrow({
      where: { id: leagueId },
      select: { id: true, platform: true, leagueType: true, isDynasty: true, leagueSize: true, settings: true },
    })
    const window = await dynastyTeamCountWindow(league, tx)
    if (!window.ok) throw new Error(window.reason)
    if (newSize <= window.teamCount) throw new Error(`The league has ${window.teamCount} teams. Choose more to add teams.`)
    if (parseActiveLeagueDivisions(league.settings)) {
      throw new Error('This league uses divisions. Turn divisions off before adding teams, then set them up again for the new team count.')
    }

    const slots = await tx.leagueEntrySlot.findMany({ where: { leagueId }, orderBy: { slotNumber: 'asc' }, select: { slotNumber: true } })
    let nextSlot = Math.max(window.teamCount, slots.at(-1)?.slotNumber ?? 0)
    const added: string[] = []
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
      await tx.leagueTeam.create({
        data: { leagueId, externalId: roster.id, platformUserId: roster.platformUserId, ownerName: name, teamName: name, isOrphan: true, claimedByUserId: null, role: 'member' },
      })
      await tx.leagueEntrySlot.create({ data: { leagueId, slotNumber: nextSlot, rosterId: roster.id, status: 'OPEN' } })
      await tx.redraftRoster.create({
        data: { seasonId: window.setupSeasonId, leagueId, ownerId: `roster:${roster.id}`, ownerName: name, teamName: name },
      })
      added.push(roster.id)
    }

    const settings = league.settings && typeof league.settings === 'object' && !Array.isArray(league.settings) ? { ...(league.settings as Record<string, unknown>) } : {}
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
    return { addedRosterIds: added, leagueSize: newSize, matchups }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 })
}
