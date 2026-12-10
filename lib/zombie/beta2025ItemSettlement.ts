import type { Prisma } from '@prisma/client'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { queueAnimationIn } from './animationEngine'
import { queueItemMoments, zombieTeamNames } from './beta2025Moments'
import { planItemNotices, writeItemNotices } from './itemNotices'
import { parseZombieSettlementSnapshot } from './weeklySettlementSnapshot'
import { itemTransaction, lockItemLeague, usesBeta2025Items } from './beta2025ItemService'
import { SERUMS_TO_REVIVE, serumAwardsOpen, shouldReviveAtWeekEnd } from './hordeTakeover'
import { weaponScaleForSport } from './zombieItemPolicy'
import { planBetaItemSettlement, WEAPON_LABELS, type ItemPlan, type ItemWeekMatchup } from './beta2025Items'

type Tx = Prisma.TransactionClient
export async function reviveBetaTeamInTransaction(tx: Tx, teamId: string, week: number): Promise<boolean> {
  const team = await tx.zombieLeagueTeam.findUnique({ where: { id: teamId }, include: { items: true } })
  if (!team) return false
  const ready = team.items.filter(i => i.itemType.includes('serum') && !i.isUsed && !i.isExpired && i.activationState === 'ready').sort((a, b) => a.id.localeCompare(b.id))
  if (!shouldReviveAtWeekEnd(team, ready.length, week)) return false
  const serums = ready.slice(0, SERUMS_TO_REVIVE)
  const spent = await tx.zombieTeamItem.updateMany({ where: { id: { in: serums.map(i => i.id) }, teamStatusId: team.id, isUsed: false, isExpired: false }, data: { isUsed: true, usedAtWeek: week, usedEffect: 'beta2025_revive' } })
  if (spent.count !== 2) throw new Error('ZOMBIE_ITEMS_REVIVE_BALANCE_CHANGED')
  const changed = await tx.zombieLeagueTeam.updateMany({ where: { id: team.id, status: 'Zombie' }, data: { status: 'Survivor', revivedAt: new Date(), weekBecameZombie: null, killedByRosterId: null, isWhisperer: false } })
  if (changed.count !== 1) throw new Error('ZOMBIE_ITEMS_REVIVE_ROLE_CHANGED')
  await tx.zombieAuditLog.create({ data: { leagueId: team.leagueId, zombieLeagueId: team.zombieLeagueId, eventType: 'revive', metadata: { policy: 'beta_2025', rosterId: team.rosterId, week, itemIds: serums.map(i => i.id) } } })
  // The zombie-to-human video, in this transaction so it never plays for a revival that rolled back.
  // An unclaimed roster has no AllFantasy user to name, so it revives without one.
  const owner = await tx.roster.findUnique({ where: { id: team.rosterId }, select: { platformUserId: true } })
  if (owner?.platformUserId) {
    await queueAnimationIn(tx, team.leagueId, week, 'player_revived', owner.platformUserId,
      { revive: true, policy: 'beta_2025', serumsUsed: serums.length,
        detail: `${team.fantasyTeamName || team.displayName || 'A team'} used ${serums.length} serums and is human again.` })
  }
  return true
}
/*
 * Revival happens only at END OF WEEK, inside `settleBetaItems` (weekly resolution). The old manual
 * (`reviveBetaZombie`) and 5-minute automation (`autoReviveBetaZombies`) paths revived mid-week and
 * were removed: a zombie holding two serums waits for the week to resolve.
 */
/** Atomic, sealed item loot + awards + revival. The receipt is committed with the inventory changes. */
export async function settleBetaItems(zombieLeagueId: string, week: number) {
  return itemTransaction(async tx => {
    const z = await tx.zombieLeague.findUnique({ where: { id: zombieLeagueId } })
    if (!z || !usesBeta2025Items(z)) return null
    await lockItemLeague(tx, z.leagueId)
    const resolution = await tx.zombieWeeklyResolution.findUnique({ where: { zombieLeagueId_week: { zombieLeagueId, week } } })
    const snapshot = parseZombieSettlementSnapshot(resolution?.settlementSnapshot)
    if (snapshot?.itemsPolicy !== 'beta_2025' || !snapshot.itemMatchups || !snapshot.winnings) throw new Error('ZOMBIE_ITEMS_MISSING_SNAPSHOT')
    const previous = resolution?.itemEvents as { policy?: string; complete?: boolean } | null
    if (previous?.policy === 'beta_2025' && previous.complete) return previous
    // Horde victory gate: statuses here are live (after this week's infections ran).
    const live = await Promise.all(snapshot.teams.map(t => tx.zombieLeagueTeam.findUnique({ where: { id: t.id }, include: { items: true } })))
    const pendingRevivals = live.filter(t => t && shouldReviveAtWeekEnd(t, t.items.filter(i => i.itemType.includes('serum') && !i.isUsed && !i.isExpired && i.activationState === 'ready').length, week)).length
    const serumsOpen = serumAwardsOpen({ takeoverWeek: z.hordeTakeoverWeek, week, statuses: live.map(t => t?.status ?? 'Zombie'), pendingRevivals })
    const fullPlan = planBetaItemSettlement({ week, matchups: snapshot.itemMatchups, teams: snapshot.teams, items: snapshot.items,
      openingByRoster: snapshot.winnings.openingByRoster, ...snapshot.rules,
      weaponsEnabled: snapshot.itemWeaponsEnabled === true, weaponScale: weaponScaleForSport(z.sport), highScoreEnabled: serumsOpen && snapshot.config?.serumAwardHighScore !== false,
      combatSerumsEnabled: serumsOpen && snapshot.config?.serumAwardOnBashMaul !== false })
    const plan = serumsOpen ? fullPlan : withoutSerumGains(fullPlan, snapshot.items)
    for (const transfer of plan.transfers) {
      const from = snapshot.teams.find(t => t.rosterId === transfer.fromRosterId)!
      const to = snapshot.teams.find(t => t.rosterId === transfer.toRosterId)!
      const owner = snapshot.owners.find(o => o.rosterId === to.rosterId)?.userId
      if (!owner) throw new Error('ZOMBIE_ITEMS_MISSING_OWNER')
      const moved = await tx.zombieTeamItem.updateMany({ where: { id: transfer.itemId, teamStatusId: from.id, isUsed: false, isExpired: false }, data: { teamStatusId: to.id, userId: owner, acquiredReason: `loot_week_${week}`, activationState: 'ready', activatesAtWeek: week + 1 } })
      if (moved.count !== 1) throw new Error('ZOMBIE_ITEMS_LOOT_CHANGED')
    }
    for (const award of plan.awards) {
      const team = snapshot.teams.find(t => t.rosterId === award.rosterId)!
      const owner = snapshot.owners.find(o => o.rosterId === team.rosterId)?.userId
      if (!owner) throw new Error('ZOMBIE_ITEMS_MISSING_OWNER')
      const awardKey = `item2025:${z.id}:${week}:${award.reason}:${team.rosterId}`
      await tx.zombieTeamItem.upsert({ where: { awardKey }, create: { awardKey, teamStatusId: team.id, zombieLeagueId: z.id, userId: owner, itemType: award.itemType, itemLabel: WEAPON_LABELS[award.itemType] ?? '🧪 Serum', acquiredAtWeek: week, acquiredReason: award.reason, activatesAtWeek: week + 1 }, update: {} })
    }
    const revivedRosterIds: string[] = []
    for (const team of snapshot.teams) if (await reviveBetaTeamInTransaction(tx, team.id, week)) revivedRosterIds.push(team.rosterId)
    // Bombs, deciding weapons and stolen weapons — the week's moments with no video (lib/zombie/beta2025Moments.ts).
    await queueItemMoments(tx, { leagueId: z.leagueId, week, matchups: snapshot.itemMatchups, teams: snapshot.teams,
      owners: snapshot.owners, items: snapshot.items, transfers: plan.transfers })
    // One-time award / loot / lost notices for the managers' next visit (same transaction).
    await writeItemNotices(tx, planItemNotices({ zombieLeagueId: z.id, leagueId: z.leagueId, week, awards: plan.awards, transfers: plan.transfers,
      items: snapshot.items, owners: snapshot.owners, names: await zombieTeamNames(tx, z.leagueId) }))
    const receipt = { policy: 'beta_2025', complete: true, ...plan, revivedRosterIds, serumAwardsOpen: serumsOpen }
    await tx.zombieWeeklyResolution.update({ where: { zombieLeagueId_week: { zombieLeagueId, week } }, data: { itemEvents: toPrismaJsonInput(receipt), serumAwards: toPrismaJsonInput(plan.awards.filter(a => a.itemType === 'serum')), weaponAwards: toPrismaJsonInput(plan.awards.filter(a => a.itemType.startsWith('weapon_'))) } })
    return receipt
  })
}

/** After horde victory no serum can be won: drop serum awards and serum loot, keep weapons. */
export function withoutSerumGains(plan: ItemPlan, items: ReadonlyArray<{ id: string; itemType: string }>): ItemPlan {
  const serumIds = new Set(items.filter(i => i.itemType.includes('serum')).map(i => i.id))
  return { awards: plan.awards.filter(a => a.itemType !== 'serum'), transfers: plan.transfers.filter(t => !serumIds.has(t.itemId)) }
}

export function readBetaItemMatchup(input: { matchupId: string; homeRosterId: string; awayRosterId: string; homeScore: number; awayScore: number; lineupSnapshots: unknown }): ItemWeekMatchup {
  const scoring = (input.lineupSnapshots as { zombieItems?: { policy?: string; homeBaseScore?: number; awayBaseScore?: number; home?: { bonus?: number; weaponBonus?: number }; away?: { bonus?: number; weaponBonus?: number } } } | null)?.zombieItems
  if (scoring?.policy !== 'beta_2025' || [scoring.homeBaseScore, scoring.awayBaseScore, scoring.home?.bonus, scoring.away?.bonus, scoring.home?.weaponBonus, scoring.away?.weaponBonus].some(n => typeof n !== 'number' || !Number.isFinite(n))) throw new Error('ZOMBIE_ITEMS_MISSING_SCORE_RECEIPT')
  if (Math.abs(input.homeScore - scoring.homeBaseScore! - scoring.home!.bonus!) > 0.005 || Math.abs(input.awayScore - scoring.awayBaseScore! - scoring.away!.bonus!) > 0.005) throw new Error('ZOMBIE_ITEMS_SCORE_RECEIPT_MISMATCH')
  return { matchupId: input.matchupId, homeRosterId: input.homeRosterId, awayRosterId: input.awayRosterId, homeScore: input.homeScore, awayScore: input.awayScore, homeBaseScore: scoring.homeBaseScore!, awayBaseScore: scoring.awayBaseScore!, homeWeaponBonus: scoring.home!.weaponBonus!, awayWeaponBonus: scoring.away!.weaponBonus! }
}
