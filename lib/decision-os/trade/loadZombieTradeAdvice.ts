import 'server-only'

import { prisma } from '@/lib/prisma'
import { assertLeagueMember } from '@/lib/league/league-access'
import { resolveViewerLeagueRoster } from '@/lib/trade-intel/viewerLeagueRoster'
import { createZombieNativeItemGrader } from './zombieNativeItemGrader'
import type { TradeAdvice } from './tradeAdvice'

export async function loadZombieTradeAdvice(leagueId: string, proposalId: string, userId: string): Promise<TradeAdvice | null> {
  const zombie = await prisma.zombieLeague.findUnique({ where: { leagueId }, select: { sport: true } })
  if (zombie?.sport.toUpperCase() !== 'NFL') return null
  const access = await assertLeagueMember(leagueId, userId)
  if (!access.ok || access.league.sport !== 'NFL') return null
  const viewer = await resolveViewerLeagueRoster(leagueId, userId).catch(() => null)
  const link = viewer?.ok ? await prisma.roster.findFirst({ where: { id: viewer.roster.id, leagueId },
    select: { redraftRosterId: true } }) : null
  const linkedRosterId = link?.redraftRosterId
  const owner = { OR: [{ ownerId: userId }, { managerUserId: userId },
    ...(linkedRosterId ? [{ id: linkedRosterId }] : [])] }
  const proposal = await prisma.redraftTradeProposal.findFirst({
    where: { leagueId, id: proposalId, status: 'pending', acceptedAt: null, cancelledAt: null,
      additionalRosterIds: { isEmpty: true },
      AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        { OR: [{ proposerRoster: owner }, { receiverRoster: owner }] }] },
    select: { seasonId: true, proposerRosterId: true, receiverRosterId: true, status: true,
      proposerRoster: { select: { id: true, ownerId: true, managerUserId: true } },
      receiverRoster: { select: { id: true, ownerId: true, managerUserId: true } },
      assets: { select: { assetType: true, fromRosterId: true, toRosterId: true, playerId: true, playerName: true, metadata: true } } },
  })
  if (!proposal?.assets.length) return null
  const owned = [proposal.proposerRoster, proposal.receiverRoster].map((roster) =>
    roster.ownerId === userId || roster.managerUserId === userId || linkedRosterId === roster.id)
  if (owned[0] === owned[1]) return null
  const receiver = Boolean(owned[1])
  const grader = await createZombieNativeItemGrader(leagueId, proposal.seasonId)
  const estimate = await grader.grade(proposal)
  const grade = estimate.graded && receiver ? estimate.receiverGrade : estimate
  const leagueValuePct = grade?.graded ? grade.market?.percentDiff ?? grade.percentDiff : null
  const forecast = estimate.zombieForecast
  const you = forecast?.teams[receiver ? 1 : 0]
  const other = forecast?.teams[receiver ? 0 : 1]
  const reasons: string[] = []
  if (access.league.lockAllMoves) reasons.push('League roster moves are locked.')
  if (grade && !grade.graded) reasons.push(grade.reason)
  if (leagueValuePct != null) reasons.push(leagueValuePct === 0 ? 'Both sides have equal estimated future scoring value.'
    : `The league-scoring value gap is ${Math.abs(leagueValuePct).toFixed(1)}% ${leagueValuePct > 0 ? 'in your favor' : 'in the other team’s favor'}.`)
  if (!you) reasons.push('A Zombie outcome needs a verified future slate and settled choices in the public game state.')
  else if (!you.before.infected && you.after.infected) reasons.push(`The projected Week ${forecast?.week} outcome adds an infection, which also closes your trade window.`)
  else if (you.before.infected && !you.after.infected) reasons.push(`The offer avoids your projected Week ${forecast?.week} infection and preserves access to trade partners.`)
  const infectionAdded = Boolean(you && !you.before.infected && you.after.infected)
  const losesLeagueValue = leagueValuePct != null && leagueValuePct < -10
  const counter = !access.league.lockAllMoves && estimate.zombieEligibility?.status === 'eligible' && (losesLeagueValue || infectionAdded)
  return { action: counter ? 'counter' : 'review', headline: counter ? 'Counter the offer' : 'Review the Zombie outcome',
    reasons, leagueValuePct, you: null, partner: null,
    ...(forecast && you && other ? { zombieOutcome: { week: forecast.week, you, other } } : {}) }
}
