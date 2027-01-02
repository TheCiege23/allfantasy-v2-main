import { isDynastyFamilyLeague } from './dynastyFamily'
import { effectiveFaabRolloverRule, faabBalanceAfterRollover, storedFaabRolloverRule } from '@/lib/waiver-wire/faab-rollover'
import { readGamesPerWeek } from '@/lib/schedule-runtime/gamesPerWeek'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { generateSchedule } from '@/lib/redraft/scheduleEngine'
import { seasonScheduleOrder } from './seasonScheduleOrder'
import { scheduleDivisionsForRosters } from '@/lib/league/divisions/leagueDivisions'
import { getGuillotineConfig, isGuillotineLeague } from '@/lib/guillotine/GuillotineLeagueConfig'
import { resolveGuillotineSeasonWeeks } from '@/lib/redraft/createdSeasonLength'
import { noPlayoffBestBallSeasonWeeks } from '@/lib/bestball/noPlayoffSeason'

export type NextRedraftSeasonShell = { id: string; season: number }

/** The client the shell is written through: the global client, or a caller's open transaction. */
export type ShellDb = Pick<Prisma.TransactionClient, 'roster' | 'redraftSeason' | 'league' | 'redraftRoster' | 'redraftMatchup'>

/**
 * Ensures a "next" RedraftSeason exists for a league whose season just
 * completed, so keeper-carryover and next-season flows have somewhere real
 * to write to. Creates one (with RedraftRoster shells preserving ownership,
 * plus a generated schedule) only when nothing newer already exists for the
 * league — matching the exact shape `POST /api/redraft/season` produces, so
 * a league that already created its next season by hand is left untouched.
 */
export async function ensureNextRedraftSeasonShell(
  leagueId: string,
  completedSeasonId: string,
  /**
   * An open transaction to write the shell in. The renewal flow passes its own so the new season,
   * the roster reset and the new draft commit or roll back together; without one the shell gets a
   * transaction of its own, as before.
   */
  db?: ShellDb,
): Promise<NextRedraftSeasonShell | null> {
  const client: ShellDb = db ?? prisma
  const completedSeason = await client.redraftSeason.findUnique({
    where: { id: completedSeasonId, leagueId },
    select: { sport: true, season: true, totalWeeks: true, playoffStartWeek: true, medianGame: true },
  })
  if (!completedSeason) return null

  /*
   * 🛑 "SOMETHING NEWER ALREADY EXISTS" MUST MEAN NEWER. This looked for ANY other season of the
   * league, so it was right exactly once: with a single season on file. The second time a league
   * rolled over (year two into year three), the "other" season it found was YEAR ONE, and that was
   * handed back as the next season. No new season was created, the next draft was attached to the
   * first season, and the league could never start a third year. Found re-walking a dynasty league
   * through a second offseason (2026-11-19); it applies to a redraft league's third season the same
   * way. A later season by year is the only thing that counts as "already created".
   */
  const existing = await client.redraftSeason.findFirst({
    where: { leagueId, NOT: { id: completedSeasonId }, season: { gt: completedSeason.season } },
    orderBy: { season: 'asc' },
    select: { id: true, season: true },
  })
  if (existing) return existing

  const league = await client.league.findFirst({
    where: { id: leagueId },
    include: {
      teams: true,
      waiverSettings: { select: { faabBudget: true, waiverEngineConfig: true } },
    },
  })
  if (!league) return null

  /*
   * 🛑 NEXT SEASON'S TEAMS ARE LAST SEASON'S TEAMS — CLONE THEM, DO NOT REBUILD THEM.
   * This used to rebuild every roster from `LeagueTeam`, sending each unclaimed team to the
   * commissioner. The moment a commissioner who owns a team also had an unclaimed one, that was
   * two rosters for one owner, `@@unique([seasonId, ownerId])` rejected the second, and the whole
   * shell rolled back — no next season, so no keeper window and nowhere for a dynasty roster to
   * go. Cloning keeps each team's identity (`roster:<id>` for an orphan) exactly as the season
   * engine wrote it, which is also what lets carryover match teams across the two seasons.
   */
  const previousRosters = await client.redraftRoster.findMany({
    where: { leagueId, seasonId: completedSeasonId },
    orderBy: { id: 'asc' },
    select: { id: true, faabBalance: true, waiverPriority: true, ownerId: true, managerUserId: true, ownerName: true, teamName: true, avatarUrl: true },
  })
  const shells: Array<{ ownerId: string; managerUserId: string | null; ownerName: string; teamName: string | null; avatarUrl: string | null }> = []
  if (previousRosters.length > 0) {
    shells.push(...previousRosters)
  } else {
    const used = new Set<string>()
    for (const t of league.teams) {
      let ownerId = t.claimedByUserId ?? league.userId
      if (used.has(ownerId)) ownerId = `roster:${t.externalId || t.id}`
      used.add(ownerId)
      shells.push({
        ownerId,
        managerUserId: t.claimedByUserId === ownerId ? null : t.claimedByUserId,
        ownerName: t.ownerName,
        teamName: t.teamName,
        avatarUrl: t.avatarUrl,
      })
    }
  }

  const nextSeasonYear = completedSeason.season + 1

  /*
   * 🛑 A GUILLOTINE SEASON HAS NO OPPONENTS AND NO PLAYOFFS — THE RENEWAL MUST BUILD IT THE WAY THE
   * FIRST SEASON IS BUILT. `ensureScheduleForNewSeason` (finalizeDraftToRedraftSeason.ts) writes no
   * head-to-head schedule for a Guilly or Survivor league, and the first season's playoff week is
   * `totalWeeks + 1`. This renewal used to generate a round-robin for every league, so year two of a
   * Guilly league carried matchups pairing survivors with chopped, emptied teams — matchups that can
   * never go final, which in a daily sport (NBA/NHL/MLB) can hold the week open and stall the chop.
   */
  const isGuillotine = await isGuillotineLeague(leagueId).catch(() => false)
  const noHeadToHead = isGuillotine || league.survivorMode === true

  /*
   * 🛑 A BEST BALL LEAGUE WITH NO PLAYOFFS PLAYS THE SEASON ITS SETTINGS SAY, NOT LAST SEASON'S. Cloning is
   * right while the format is unchanged, but a season-total league switched to no playoffs at renewal
   * (lib/bestball/seasonTotalRenewal.ts) played last season with playoff weeks: a clone gives it a regular
   * season that stops short, a playoff week inside the season, and a no-playoff finish waiting on weeks
   * with no games. Its first season is built the same way (resolveCreatedSeasonWeeks).
   */
  const noPlayoffWeeks = noPlayoffBestBallSeasonWeeks(league)
  /*
   * A Guilly season runs to its last chop week, whatever last season was recorded as (2026-12-24). An imported season
   * keeps the host's length, and 62 of the 63 Sleeper Guilly leagues on production hold a ONE-week season (Sleeper gives
   * them no playoff week to count back from), so a clone made the first season played here one week long. The first
   * season of a league created here reads the same config (finalizeDraftToRedraftSeason.ts).
   */
  const chopEndWeek = isGuillotine ? (await getGuillotineConfig(leagueId).catch(() => null))?.eliminationEndWeek ?? null : null
  const totalWeeks = noPlayoffWeeks ?? (isGuillotine ? resolveGuillotineSeasonWeeks(chopEndWeek, completedSeason.totalWeeks) : completedSeason.totalWeeks)
  const playoffStartWeek = isGuillotine || noPlayoffWeeks != null ? totalWeeks + 1 : completedSeason.playoffStartWeek

  const write = async (tx: ShellDb): Promise<NextRedraftSeasonShell> => {
    // PostgreSQL lets concurrent callers share the committed shell without aborting
    // either transaction. Only the writer that inserted it builds teams and games.
    const inserted = await tx.redraftSeason.createMany({
      skipDuplicates: true,
      data: {
        leagueId,
        sport: completedSeason.sport,
        season: nextSeasonYear,
        status: 'setup',
        totalWeeks,
        playoffStartWeek,
        currentWeek: 0,
        medianGame: completedSeason.medianGame,
      },
    })
    const rs = await tx.redraftSeason.findUniqueOrThrow({
      where: { leagueId_season: { leagueId, season: nextSeasonYear } },
      select: { id: true },
    })
    if (inserted.count === 0) return { id: rs.id, season: nextSeasonYear }

    const rosters: Array<{ id: string; ownerId: string }> = []
    // Only the transaction that won the season insert can issue the new budget.
    // A retry after an offseason claim or trade must leave the new balances alone.
    const dynasty = isDynastyFamilyLeague(league)
    const rule = effectiveFaabRolloverRule(storedFaabRolloverRule(league.waiverSettings?.waiverEngineConfig), 'carry_rosters')
    const budget = league.waiverSettings?.faabBudget ?? league.waiverBudget ?? 100
    const franchises = dynasty ? await tx.roster.findMany({
      where: { leagueId },
      select: { id: true, platformUserId: true, redraftRosterId: true, faabRemaining: true, waiverPriority: true },
    }) : []
    for (const t of shells) {
      const prior = previousRosters.find(p => p.ownerId === t.ownerId)
      const franchise = (prior && franchises.find(r => r.redraftRosterId === prior.id))
        ?? franchises.find(r => r.platformUserId === t.ownerId)
      const faabBalance = faabBalanceAfterRollover(rule, budget, franchise?.faabRemaining ?? prior?.faabBalance)
      const waiverPriority = franchise?.waiverPriority ?? prior?.waiverPriority ?? 0
      if (franchise && (franchise.faabRemaining !== faabBalance || franchise.waiverPriority !== waiverPriority)) {
        const changed = await tx.roster.updateMany({
          where: { leagueId, id: franchise.id, faabRemaining: franchise.faabRemaining, waiverPriority: franchise.waiverPriority },
          data: { faabRemaining: faabBalance, waiverPriority },
        })
        if (!changed.count) throw new Error('Waivers changed during rollover. Refresh and retry.')
      }
      const r = await tx.redraftRoster.create({
        data: {
          seasonId: rs.id,
          leagueId,
          ownerId: t.ownerId,
          managerUserId: t.managerUserId,
          ownerName: t.ownerName,
          teamName: t.teamName,
          avatarUrl: t.avatarUrl,
          ...(dynasty ? { faabBalance, waiverPriority } : {}),
        },
      })
      rosters.push({ id: r.id, ownerId: t.ownerId })
    }

    if (noHeadToHead) {
      await tx.league.update({ where: { id: leagueId }, data: { season: nextSeasonYear } })
      return { id: rs.id, season: nextSeasonYear }
    }

    await writeSeasonRoundRobin(tx, {
      leagueId,
      seasonId: rs.id,
      seasonYear: nextSeasonYear,
      sport: completedSeason.sport,
      totalWeeks,
      playoffStartWeek,
      medianGame: completedSeason.medianGame,
      leagueSettings: league.settings,
      leagueTeams: league.teams,
      rosters,
    })

    await tx.league.update({
      where: { id: leagueId },
      data: { season: nextSeasonYear },
    })

    return { id: rs.id, season: nextSeasonYear }
  }
  return db ? write(db) : prisma.$transaction((tx) => write(tx))
}

/**
 * A next season's head-to-head schedule: every regular-season week, in a new order each season. The shell
 * above writes it, and so does a season refitted before it is played (lib/bestball/seasonTotalRenewal.ts).
 */
export async function writeSeasonRoundRobin(
  tx: ShellDb,
  p: {
    leagueId: string
    seasonId: string
    seasonYear: number
    sport: string
    totalWeeks: number
    playoffStartWeek: number
    medianGame: boolean
    leagueSettings: unknown
    leagueTeams: Parameters<typeof scheduleDivisionsForRosters>[1]
    /** The season's rosters, in the order they were created. */
    rosters: ReadonlyArray<{ id: string; ownerId: string }>
  },
): Promise<void> {
  // An orphan team's owner id is `roster:<externalId or team id>`; either form names its team.
  const rosterTeam = p.rosters.map((r) => ({
    rosterId: r.id,
    ids: [r.ownerId, r.ownerId.startsWith('roster:') ? r.ownerId.slice('roster:'.length) : null].filter((v): v is string => Boolean(v)),
  }))
  const divisions = scheduleDivisionsForRosters(p.leagueSettings, p.leagueTeams, rosterTeam)
  const slots = generateSchedule(
    // A new order each season (seasonScheduleOrder.ts): the same order made the same schedule every year.
    seasonScheduleOrder(p.rosters.map((r) => ({ id: r.id })), p.leagueId, p.seasonYear),
    p.totalWeeks,
    p.playoffStartWeek,
    p.sport,
    {
      medianGame: p.medianGame,
      divisionByRoster: divisions?.byRoster ?? null,
      divisionRivalsTwice: divisions?.rivalsTwice === true,
      gamesPerWeek: readGamesPerWeek(p.leagueSettings),
    },
  )
  for (const s of slots) {
    if (s.type === 'median') continue
    await tx.redraftMatchup.create({
      data: {
        seasonId: p.seasonId,
        leagueId: p.leagueId,
        week: s.week,
        type: 'regular',
        homeRosterId: s.home,
        awayRosterId: s.away,
        isMedianMatchup: false,
      },
    })
  }
}
