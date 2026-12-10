import { processBetaItemUse, usesBeta2025Items } from './beta2025ItemService'
import { SERUMS_TO_REVIVE, serumAwardsOpen, shouldReviveAtWeekEnd } from './hordeTakeover'
import type { ZombieChimmyAction } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getZombieLeagueConfig } from '@/lib/zombie/ZombieLeagueConfig'
import { getZombieRulesForSport } from '@/lib/zombie/zombieRules'
import { loadNativeWeekResults } from '@/lib/zombie/ZombieInfectionEngine'
import { getSerumBalance, useSerumToRevive as spendSerumsToRevive } from '@/lib/zombie/ZombieSerumEngine'
import { notifyCommissioner } from '@/lib/zombie/commissionerNotificationService'
import { validatePreScoringWindow } from '@/lib/zombie/ambushEngine'
import { setRevived } from '@/lib/zombie/ZombieOwnerStatusService'
import { appendZombieAudit } from '@/lib/zombie/ZombieAuditLog'
import { queueAnimation } from '@/lib/zombie/animationEngine'

async function rosterFacedInfectionRisk(leagueId: string, userId: string, week: number, seasonYear: number): Promise<boolean> {
  const season = await prisma.redraftSeason.findFirst({ where: { leagueId, season: seasonYear } })
  if (!season) return false
  const rr = await prisma.redraftRoster.findFirst({ where: { seasonId: season.id, ownerId: userId } })
  if (!rr) return false
  const matchup = await prisma.redraftMatchup.findFirst({
    where: { seasonId: season.id, week, OR: [{ homeRosterId: rr.id }, { awayRosterId: rr.id }] },
  })
  if (!matchup?.awayRosterId) return false
  const lost = matchup.homeRosterId === rr.id
    ? matchup.homeScore < matchup.awayScore
    : matchup.awayScore < matchup.homeScore
  if (!lost) return false
  const opponentId = matchup.homeRosterId === rr.id ? matchup.awayRosterId : matchup.homeRosterId
  const opponent = await prisma.redraftRoster.findUnique({ where: { id: opponentId }, select: { ownerId: true } })
  if (!opponent?.ownerId) return false
  const opponentRoster = await prisma.roster.findFirst({
    where: { leagueId, platformUserId: opponent.ownerId }, select: { id: true },
  })
  if (!opponentRoster) return false
  const status = await prisma.zombieLeagueTeam.findUnique({
    where: { leagueId_rosterId: { leagueId, rosterId: opponentRoster.id } }, select: { status: true },
  })
  const config = await getZombieLeagueConfig(leagueId)
  return (status?.status === 'Zombie' && config?.infectionLossToZombie === true) ||
    (status?.status === 'Whisperer' && config?.infectionLossToWhisperer === true)
}

export async function processSerumAction(
  leagueId: string,
  userId: string,
  rawMessage: string,
  week: number,
  requestId?: string,
): Promise<ZombieChimmyAction> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId } })
  if (!z) throw new Error('Zombie league not found')
  if (z.hordeTakeoverWeek != null && week > z.hordeTakeoverWeek) throw new Error('The Horde has taken over. Regular matchups continue.')
  if (usesBeta2025Items(z)) return processBetaItemUse(leagueId, userId, rawMessage, week, 'serum', requestId)

  const timing = await validatePreScoringWindow(leagueId, week, z.season)
  const log = await prisma.zombieChimmyAction.create({
    data: {
      leagueId,
      userId,
      week,
      actionType: 'serum_use',
      rawMessage,
      isValid: timing.valid,
      validationError: timing.valid ? null : timing.reason ?? 'timing',
      privateResponse: timing.valid
        ? undefined
        : '⚠️ That action cannot be used at this time.',
    },
  })
  if (!timing.valid) return log

  const roster = await prisma.roster.findFirst({ where: { leagueId, platformUserId: userId } })
  if (!roster) throw new Error('Not in league')
  const team = await prisma.zombieLeagueTeam.findUnique({
    where: { leagueId_rosterId: { leagueId, rosterId: roster.id } },
    include: { items: true },
  })
  if (team?.status !== 'Survivor' || team.items.some((i) => i.activationState === 'pending_activation' && i.activatesAtWeek === week)) {
    await prisma.zombieChimmyAction.update({ where: { id: log.id }, data: {
      isValid: false, validationError: 'already_protected',
      privateResponse: '⚠️ Only an unprotected Survivor can register one serum for the week.',
    } })
    return prisma.zombieChimmyAction.findUniqueOrThrow({ where: { id: log.id } })
  }
  const serum = team.items.find(
    (i) => i.itemType.includes('serum') && !i.isUsed && i.activationState === 'ready',
  )
  if (!serum) {
    await prisma.zombieChimmyAction.update({
      where: { id: log.id },
      data: {
        isValid: false,
        validationError: 'no_serum',
        privateResponse: "⚠️ You don't have an unused serum.",
      },
    })
    return prisma.zombieChimmyAction.findUniqueOrThrow({ where: { id: log.id } })
  }

  try {
    await prisma.$transaction(async (tx) => {
      const alreadyProtected = await tx.zombieTeamItem.count({
        where: { teamStatusId: team.id, activationState: 'pending_activation', activatesAtWeek: week },
      })
      if (alreadyProtected > 0) throw new Error('A serum or weapon is already armed for this week.')
      const armed = await tx.zombieTeamItem.updateMany({
        where: { id: serum.id, isUsed: false, isExpired: false, activationState: 'ready' },
        data: { activationState: 'pending_activation', activatesAtWeek: week },
      })
      if (armed.count !== 1) throw new Error('That serum is no longer available.')
      await tx.zombieChimmyAction.update({
        where: { id: log.id },
        data: {
          isValid: true,
          publicResponse: '🧪 A serum has been registered. The infection may yet be stopped.',
          privateResponse: `Your serum is registered for Week ${week}. It is spent only if it prevents infection.`,
          effect: { itemId: serum.id },
        },
      })
    }, { isolationLevel: 'Serializable' })
  } catch (error) {
    return prisma.zombieChimmyAction.update({
      where: { id: log.id },
      data: { isValid: false, validationError: 'serum_arm_failed',
        privateResponse: error instanceof Error ? error.message : 'Serum could not be armed.' },
    })
  }
  await notifyCommissioner(leagueId, 'serum_used', 'Serum registered', `Week ${week} — a player registered serum use.`, {
    week, relatedUserId: userId,
  }).catch(() => {})

  return prisma.zombieChimmyAction.findUniqueOrThrow({ where: { id: log.id } })
}

export const REVIVE_AT_WEEK_END_MESSAGE =
  `Revival is automatic: a Zombie holding ${SERUMS_TO_REVIVE} serums turns back into a Survivor when the week is resolved.`

/**
 * Manual "revive" requests no longer revive mid-week. They report where the zombie stands; the
 * revival itself happens in weekly resolution (`settleBetaItems` / `autoReviveEligibleZombies`).
 */
export async function processRevive(leagueId: string, userId: string, week: number): Promise<{ message: string; eligible: boolean }> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId } })
  if (!z) throw new Error('Zombie league not found')
  if (z.hordeTakeoverWeek != null && week > z.hordeTakeoverWeek) throw new Error('The Horde has taken over. Regular matchups continue.')
  const roster = await prisma.roster.findFirst({ where: { leagueId, platformUserId: userId } })
  if (!roster) throw new Error('Not in league')
  const team = await prisma.zombieLeagueTeam.findUnique({ where: { leagueId_rosterId: { leagueId, rosterId: roster.id } } })
  if (team?.status !== 'Zombie') throw new Error('Revive only for zombies')
  const ready = await prisma.zombieTeamItem.count({
    where: { teamStatusId: team.id, itemType: { contains: 'serum' }, isUsed: false, isExpired: false, activationState: 'ready' },
  })
  const eligible = shouldReviveAtWeekEnd(team, ready, week)
  return {
    eligible,
    message: eligible
      ? `🧪 You hold ${ready} serums. You will turn back into a Survivor when Week ${week} is resolved.`
      : `${REVIVE_AT_WEEK_END_MESSAGE} You have ${ready}.`,
  }
}

/** End-of-week revival for leagues without the 2025 item policy. Called only from weekly resolution. */
export async function reviveNativeZombieAtWeekEnd(leagueId: string, userId: string, week: number): Promise<void> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId } })
  if (!z) throw new Error('Zombie league not found')
  const config = await getZombieLeagueConfig(leagueId)
  const cost = config?.serumReviveCount ?? 2
  const roster = await prisma.roster.findFirst({ where: { leagueId, platformUserId: userId } })
  if (!roster) throw new Error('Not in league')
  const team = await prisma.zombieLeagueTeam.findUnique({
    where: { leagueId_rosterId: { leagueId, rosterId: roster.id } },
  })
  if (team?.status !== 'Zombie') throw new Error('Revive only for zombies')

  // Native leagues keep inventory as individual items; imported leagues may still use the resource ledger.
  // Never add the two stores together: some migration paths mirror the same award in both.
  const available = await prisma.zombieTeamItem.count({
    where: { teamStatusId: team.id, itemType: { contains: 'serum' }, isUsed: false, isExpired: false, activationState: 'ready' },
  })
  const spentNativeItems = available >= cost
  if (spentNativeItems) {
    await prisma.$transaction(async (tx) => {
      const items = await tx.zombieTeamItem.findMany({
        where: { teamStatusId: team.id, itemType: { contains: 'serum' }, isUsed: false, isExpired: false, activationState: 'ready' },
        orderBy: { id: 'asc' },
        take: cost,
        select: { id: true },
      })
      if (items.length !== cost) throw new Error('Serum balance changed during revival')
      const spent = await tx.zombieTeamItem.updateMany({
        where: { id: { in: items.map((item) => item.id) }, isUsed: false },
        data: { isUsed: true, usedAtWeek: week, usedEffect: 'revive' },
      })
      if (spent.count !== cost) throw new Error('Serum balance changed during revival')
      const revived = await tx.zombieLeagueTeam.updateMany({
        where: { id: team.id, status: 'Zombie' },
        data: { status: 'Survivor', revivedAt: new Date(), weekBecameZombie: null, killedByRosterId: null },
      })
      if (revived.count !== 1) throw new Error('Zombie status changed during revival')
    })
  } else {
    const ledgerBalance = await getSerumBalance(leagueId, roster.id)
    if (ledgerBalance < cost) throw new Error(`You need ${cost} serums to revive. You have ${Math.max(available, ledgerBalance)}.`)
    if (!(await spendSerumsToRevive(leagueId, roster.id, z.id))) throw new Error('Serum balance changed during revival')
  }

  await queueAnimation(leagueId, week, 'player_revived', userId, { revive: true }).catch(() => {})
  await notifyCommissioner(leagueId, 'revive_occurred', 'Zombie revived', `Week ${week} — player returned as revived survivor.`, {
    urgency: 'high', week, relatedUserId: userId,
  }).catch(() => {})
  if (spentNativeItems) await appendZombieAudit({
    leagueId, zombieLeagueId: z.id, universeId: z.universeId,
    eventType: 'revive', metadata: { userId, week, serumCount: cost },
  }).catch(() => {})
}

export async function autoReviveEligibleZombies(leagueId: string, week: number): Promise<number> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId } })
  // 2025 item leagues revive inside settleBetaItems, in the same transaction as the week's items.
  if (!z || usesBeta2025Items(z)) return 0
  // Revival is automatic at week end for every league (user rule), so `autoSerumRevive` no longer gates it.
  const config = await getZombieLeagueConfig(leagueId)
  const required = config?.serumReviveCount ?? SERUMS_TO_REVIVE
  const teams = await prisma.zombieLeagueTeam.findMany({
    where: { leagueId, status: 'Zombie' },
    select: { id: true, rosterId: true, status: true, weekBecameZombie: true, killedAtWeek: true },
  })
  let revived = 0
  for (const team of teams) {
    const items = await prisma.zombieTeamItem.count({
      where: { teamStatusId: team.id, itemType: { contains: 'serum' }, isUsed: false, isExpired: false, activationState: 'ready' },
    })
    const ledger = items >= required ? 0 : await getSerumBalance(leagueId, team.rosterId)
    if (!shouldReviveAtWeekEnd(team, Math.max(items, ledger), week, required)) continue
    const roster = await prisma.roster.findUnique({ where: { id: team.rosterId }, select: { platformUserId: true } })
    if (!roster?.platformUserId) continue
    await reviveNativeZombieAtWeekEnd(leagueId, roster.platformUserId, week)
    revived++
  }
  return revived
}

/** Deterministic native-week awards. Award keys prevent stat replays from duplicating inventory. */
export async function awardNativeSerumsForWeek(leagueId: string, week: number, seasonYear: number): Promise<number> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId } })
  const config = await getZombieLeagueConfig(leagueId)
  if (!z || !config || (z.hordeTakeoverWeek != null && week > z.hordeTakeoverWeek)) return 0
  // Horde victory (every Survivor turned) closes serum awards, including in the takeover week itself.
  const liveTeams = await prisma.zombieLeagueTeam.findMany({
    where: { leagueId },
    select: { status: true, weekBecameZombie: true, killedAtWeek: true,
      items: { where: { itemType: { contains: 'serum' }, isUsed: false, isExpired: false, activationState: 'ready' }, select: { id: true } } },
  })
  const pendingRevivals = liveTeams.filter((t) => shouldReviveAtWeekEnd(t, t.items.length, week, config.serumReviveCount ?? SERUMS_TO_REVIVE)).length
  if (!serumAwardsOpen({ takeoverWeek: z.hordeTakeoverWeek, week, statuses: liveTeams.map((t) => t.status), pendingRevivals })) return 0
  const results = await loadNativeWeekResults(leagueId, week, seasonYear)
  if (!results) return 0
  const final = results.filter((r) => r.final && r.homeRosterId && r.awayRosterId)
  if (!final.length) return 0
  const rules = await getZombieRulesForSport(z.sport)
  const awards = new Map<string, Set<string>>()
  const add = (rosterId: string, reason: string) => {
    const reasons = awards.get(rosterId) ?? new Set<string>()
    reasons.add(reason)
    awards.set(rosterId, reasons)
  }
  if (config.serumAwardHighScore) {
    const high = Math.max(...final.flatMap((r) => [r.homeScore, r.awayScore]))
    for (const matchup of final) {
      if (matchup.homeScore === high) add(matchup.homeRosterId!, 'weekly_high_score')
      if (matchup.awayScore === high) add(matchup.awayRosterId!, 'weekly_high_score')
    }
  }
  if (config.serumAwardOnBashMaul) {
    for (const matchup of final) {
      const margin = Math.abs(matchup.homeScore - matchup.awayScore)
      if (margin < rules.bashingThreshold || matchup.homeScore === matchup.awayScore) continue
      const winner = matchup.homeScore > matchup.awayScore ? matchup.homeRosterId! : matchup.awayRosterId!
      add(winner, margin >= rules.maulingThreshold ? 'mauling' : 'bashing')
    }
  }
  let recorded = 0
  for (const [rosterId, reasons] of awards) {
    const team = await prisma.zombieLeagueTeam.findUnique({
      where: { leagueId_rosterId: { leagueId, rosterId } },
      select: { id: true, status: true },
    })
    if (!team || team.status === 'Whisperer') continue
    const owner = await prisma.roster.findUnique({ where: { id: rosterId }, select: { platformUserId: true } })
    if (!owner?.platformUserId) continue
    for (const reason of reasons) {
      const awardKey = `serum:${z.id}:${week}:${reason}:${rosterId}`
      await prisma.zombieTeamItem.upsert({
        where: { awardKey },
        create: {
          teamStatusId: team.id, zombieLeagueId: z.id, userId: owner.platformUserId,
          itemType: 'serum', itemLabel: '🧪 Serum', acquiredReason: reason,
          acquiredAtWeek: week, awardKey,
        },
        update: {},
      })
      recorded++
    }
  }
  return recorded
}

/** After infections run: consume/refund pending serums for the scoring week. */
export async function finalizePendingSerumsForWeek(leagueId: string, week: number, seasonYear: number): Promise<void> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId } })
  if (!z) return

  const pending = await prisma.zombieTeamItem.findMany({
    where: {
      itemType: { contains: 'serum' },
      isUsed: false,
      isExpired: false,
      activationState: 'pending_activation',
      activatesAtWeek: week,
      team: { zombieLeagueId: z.id },
    },
    include: { team: true },
  })

  for (const item of pending) {
    const uid =
      item.userId ||
      (
        await prisma.roster.findUnique({
          where: { id: item.team.rosterId },
          select: { platformUserId: true },
        })
      )?.platformUserId
    if (!uid) continue
    const threatened = await rosterFacedInfectionRisk(leagueId, uid, week, seasonYear)
    if (threatened) {
      await prisma.zombieTeamItem.update({
        where: { id: item.id },
        data: { isUsed: true, usedAtWeek: week, activationState: 'ready' },
      })
      const roster = await prisma.roster.findFirst({ where: { leagueId, platformUserId: uid } })
      if (roster) {
        const t = await prisma.zombieLeagueTeam.findUnique({
          where: { leagueId_rosterId: { leagueId, rosterId: roster.id } },
        })
        if (t?.status === 'Zombie') {
          await setRevived(leagueId, roster.id)
        }
      }
      await queueAnimation(leagueId, week, 'serum_used', uid, { serum: true })
    } else {
      await prisma.zombieTeamItem.update({
        where: { id: item.id },
        data: { activationState: 'ready', activatesAtWeek: null },
      })
    }
  }
}
