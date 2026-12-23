/**
 * Start a native zombie league's season once its draft has produced one.
 *
 * 🛑 NOTHING EVER SET `ZombieLeague.status = 'active'`. The wizard creates the row as `setup`, the
 * scheduled resolver (score-sync) only picks up `active`, and every helper that seeds the league's
 * teams or picks the Whisperer had no caller. So a native zombie league never ran a single week:
 * no infections, no serums, no bashings, nothing — while its head-to-head season played on.
 *
 * It belongs here, after the draft, for the same reason the guillotine season shell does: the
 * teams it seeds are the league's rosters and the season it copies is the one the draft sync just
 * created. Idempotent, because post-draft artifacts re-run on polls:
 *   - team rows are create-only;
 *   - the Whisperer is picked ONLY if none has been (re-picking resets ambushes and re-rolls it);
 *   - the status flips only from `setup` / `registering`, so a paused or finished league stays so.
 */
import { prisma } from '@/lib/prisma'
import { ensureLeagueTeamRows } from '@/lib/zombie/ZombieOwnerStatusService'
import { selectSecondWhisperer, selectWhisperer } from '@/lib/zombie/whispererEngine'
import { getZombieLeagueConfig } from '@/lib/zombie/ZombieLeagueConfig'
import { getFirstScheduledWeek, getFirstUnplayedWeek, getLastScheduledWeek } from '@/lib/zombie/matchupCompletion'
import { startBetaWhispererOffers } from './beta2025RoleWorkflows'
import { isZombiePolicySport } from './zombieItemPolicy'
import { applyVeteranHistory } from './whispererVeteranHistory'

export type ZombieActivationResult =
  | { ok: true; activated: boolean; whispererPicked: boolean; zombieLeagueId: string }
  | { ok: false; reason: 'NOT_ZOMBIE' | 'REDRAFT_SEASON_NOT_FOUND' | 'NOT_STARTABLE' }

const STARTABLE = ['setup', 'registering']

export async function ensureZombieSeasonActivated(input: {
  leagueId: string
  redraftSeasonId: string
}): Promise<ZombieActivationResult> {
  const z = await prisma.zombieLeague.findUnique({
    where: { leagueId: input.leagueId },
    select: { id: true, leagueId: true, universeId: true, season: true, status: true, sport: true, experienceMode: true, whispererAmbushCount: true, whispererSelectionMode: true, whispererCount: true },
  })
  if (!z) return { ok: false, reason: 'NOT_ZOMBIE' }
  if (z.status !== 'active' && !STARTABLE.includes(z.status)) return { ok: false, reason: 'NOT_STARTABLE' }

  const season = await prisma.redraftSeason.findFirst({
    where: { id: input.redraftSeasonId, leagueId: input.leagueId },
    select: { season: true, totalWeeks: true },
  })
  if (!season) return { ok: false, reason: 'REDRAFT_SEASON_NOT_FOUND' }
  // A worker can exit between activation and the specialty checkpoint.
  if (z.status === 'active') {
    if (z.season !== season.season) return { ok: false, reason: 'NOT_STARTABLE' }
    return { ok: true, activated: false, whispererPicked: false, zombieLeagueId: z.id }
  }
  // The zombie season is the weeks that have head-to-head matchups, not `totalWeeks` (which runs into
  // the playoffs, where there are none). See `getLastScheduledWeek`.
  const lastScheduledWeek = await getLastScheduledWeek(input.redraftSeasonId)
  const totalWeeks =
    lastScheduledWeek != null ? Math.min(season.totalWeeks ?? lastScheduledWeek, lastScheduledWeek) : season.totalWeeks
  // A league drafted mid-season has a schedule that starts at the sport's current week. Starting the
  // zombie league at week 1 pointed it at a week with no matchups, where it waited forever.
  // And a week already played before activation is not part of it: start at the first unplayed week.
  const currentWeek =
    (await getFirstUnplayedWeek(input.redraftSeasonId)) ?? (await getFirstScheduledWeek(input.redraftSeasonId)) ?? 1

  await ensureLeagueTeamRows(input.leagueId, z.id)

  let whispererPicked = false
  const cfg = await getZombieLeagueConfig(input.leagueId).catch(() => null)
  const existing = await prisma.whispererRecord.findUnique({ where: { zombieLeagueId: z.id }, select: { id: true } })
  if (!existing) {
    const mode = cfg?.whispererSelection === 'veteran_priority' ? 'veteran_priority' : 'random'
    // Every Zombie sport OFFERS the role, 24 hours a manager (until 2026-12-12 only NFL did; the others assigned it).
    if (isZombiePolicySport(z.sport)) await startBetaWhispererOffers(input.leagueId, undefined, season.season)
    else {
      // "Veteran priority" reads `isVeteran`, which nothing set, so it was a plain random pick. Mark the
      // veterans from the league's history first (the owner's own review, if any, is kept). Measured against
      // the season being started, not the row's stored season, which is only corrected below.
      if (mode === 'veteran_priority') await applyVeteranHistory(prisma, { ...z, season: season.season })
      await selectWhisperer(z.id, mode)
      whispererPicked = true
    }
  }

  // A second seat is offered once the first Whisperer accepts (beta2025RoleWorkflows). This picks one only for a league
  // whose first Whisperer was assigned before offers ran in its sport.
  if (z.whispererCount === 2 && existing) {
    const co = await prisma.zombieCoWhisperer.findFirst({ where: { zombieLeagueId: z.id }, select: { id: true } })
    const offered = await prisma.zombieRoleWorkflow.findFirst({ where: { zombieLeagueId: z.id, kind: 'second_offer' }, select: { id: true } })
    if (!co && !offered) {
      await selectSecondWhisperer(z.id, cfg?.whispererSelection === 'veteran_priority' ? 'veteran_priority' : 'random')
      whispererPicked = true
    }
  }

  // The resolver matches matchups by season YEAR, so the zombie league must carry the draft's.
  const flipped = await prisma.zombieLeague.updateMany({
    where: { id: z.id, status: { in: STARTABLE } },
    data: {
      status: 'active', season: season.season, totalWeeks, currentWeek,
      ...(z.sport === 'NFL' && !existing ? { whispererAmbushCount: 2 } : {}),
      rulesSnapshot: {
        version: 1,
        experienceMode: z.experienceMode,
        whispererCount: z.whispererCount,
        whispererSelectionMode: z.whispererSelectionMode,
        whispererAmbushCount: z.sport === 'NFL' && !existing ? 2 : z.whispererAmbushCount,
        serumReviveCount: cfg?.serumReviveCount ?? 2,
        autoSerumRevive: cfg?.autoSerumRevive ?? false,
        serumAwardHighScore: cfg?.serumAwardHighScore ?? true,
        serumAwardOnBashMaul: cfg?.serumAwardOnBashMaul ?? true,
        weaponTopTwoActive: cfg?.weaponTopTwoActive ?? true,
        ambushCountPerWeek: cfg?.ambushCountPerWeek ?? 1,
        ambushRemapMatchup: cfg?.ambushRemapMatchup ?? true,
      },
    },
  })
  return { ok: true, activated: flipped.count > 0, whispererPicked, zombieLeagueId: z.id }
}
