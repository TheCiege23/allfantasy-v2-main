import 'server-only'

import { prisma } from '@/lib/prisma'
import { rosterSourceTeamId } from '@/lib/league-import/importedRosterIdentity'
import { isOfficialOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import { platformOnlyAuthority, resolveWriteAuthority } from '@/lib/league/write-authority'
import { newSeasonRosterFields, planSeasonRosterCompletion } from './seasonRosterPlan'

export interface SeasonRosterCompletion {
  /** Season rosters given back to their own team: its key, name and record. */
  adopted: number
  /** Season rosters added for teams that had none. */
  created: number
  /** Teams still without one, because a leftover row might be theirs and nothing says which. */
  unresolved: number
}

const NOTHING: SeasonRosterCompletion = { adopted: 0, created: 0, unresolved: 0 }

/**
 * Finish an imported league's season: one season roster per current team, each under its own team.
 *
 * `seasonRosterPlan.ts` has the failure this repairs and the rule it follows. This is the IO around it.
 *
 * ⚠ IMPORTED LEAGUES ONLY, AND ONLY WHILE THE PLATFORM RUNS THEM. A native league's season belongs to
 * the redraft engines, and so does an imported league's once it is official on AllFantasy: a team
 * missing there is a decision somebody made, not a write that failed.
 *
 * ⚠ IT NEVER DELETES. A row it cannot place is left where it is and counted.
 *
 * Read, planned and written under one advisory lock, because the import (web) and the sync (worker)
 * can reach the same new league within seconds of each other, and two runs planning from the same
 * picture would each add the missing teams.
 */
export async function completeImportedSeasonRosters(leagueId: string): Promise<SeasonRosterCompletion> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { platform: true, season: true, settings: true },
  })
  if (!league || resolveWriteAuthority(platformOnlyAuthority(league.platform)) === 'NATIVE') return NOTHING
  if (isOfficialOnAllFantasy(league.settings)) return NOTHING

  const season = await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season: league.season ?? new Date().getFullYear() } },
    select: { id: true },
  })
  if (!season) return NOTHING

  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`season-rosters:${leagueId}`}))`

      const teams = await tx.leagueTeam.findMany({
        // Archived is the only lifecycle state that means "no longer a team of this league".
        where: { leagueId, lifecycleState: { not: 'ARCHIVED' } },
        select: {
          id: true, externalId: true, ownerName: true, teamName: true, avatarUrl: true,
          platformUserId: true, claimedByUserId: true,
          wins: true, losses: true, ties: true, pointsFor: true, currentRank: true,
        },
      })
      const rosters = await tx.roster.findMany({
        where: { leagueId },
        select: { id: true, platformUserId: true, redraftRosterId: true, playerData: true },
      })
      const seasonRosters = await tx.redraftRoster.findMany({
        where: { leagueId, seasonId: season.id },
        select: { id: true, ownerId: true, teamName: true, ownerName: true },
      })

      const plan = planSeasonRosterCompletion({
        teams,
        leagueRosters: rosters.map((r) => ({
          id: r.id,
          platformUserId: r.platformUserId,
          redraftRosterId: r.redraftRosterId,
          sourceTeamId: rosterSourceTeamId(r.playerData),
        })),
        seasonRosters,
      })
      if (plan.adopt.length === 0 && plan.create.length === 0) return { ...NOTHING, unresolved: plan.unresolved }

      const teamById = new Map(teams.map((t) => [t.id, t]))
      for (const a of plan.adopt) {
        // The record as well as the name: the row was written from another team's standing, or an old one.
        await tx.redraftRoster.update({
          where: { id: a.seasonRosterId },
          data: { ownerId: a.ownerId, ...newSeasonRosterFields(teamById.get(a.teamId)!) },
        })
      }

      const created = plan.create.length
        ? await tx.redraftRoster.createMany({
            data: plan.create.map((c) => ({
              seasonId: season.id,
              leagueId,
              ownerId: c.ownerId,
              ...newSeasonRosterFields(teamById.get(c.teamId)!),
            })),
            skipDuplicates: true,
          })
        : { count: 0 }

      return { adopted: plan.adopt.length, created: created.count, unresolved: plan.unresolved }
    },
    { timeout: 20_000, maxWait: 10_000 },
  )
}
