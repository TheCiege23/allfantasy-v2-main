import 'server-only'

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { receiptScoringRules } from './evaluationReceipt'
import { nativeCategoryScoringContext } from '@/lib/category-scoring/nativeCategoryScoringContext'
import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'
import type { TradeRef } from './tradeRecord'
import { leagueTypeBasis } from '@/lib/league/leagueTypeGrading'
import { readPlayoffFormat } from '@/lib/core-app/outlookFormat'
import { nativeWeeklyLeague } from '@/lib/core-app/weeklyCapabilities'
import { leagueWeekFromSettings } from '@/lib/core-app/seasonTimeline'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { createLeagueTradeGrader, gradeDeal, loadNativePlayerNames } from './leagueTradeGrader'
import { gradeInputsFromNativeItems, type GradeInputs } from './tradeGradeInputs'

export async function quoteSettlementTrade(leagueId: string, give: GradeInputs, get: GradeInputs) {
  if (!give.assets.length || !get.assets.length) return null
  const grader = await createLeagueTradeGrader({ leagueId })
  const grade = await gradeDeal(grader, { give, get, viewerSide: false })
  const asOf = new Date().toISOString()
  return grade.graded
    ? { asOf, grade: grade.letter, partnerGrade: grade.partnerLetter, basis: grade.basis,
        lines: grade.lines.map(({ side, name, leagueValue, marketValue, valueSource, valueAsOf }) => ({
          side, name, leagueValue, marketValue, valueSource: valueSource ?? null, valueAsOf: valueAsOf ?? null,
        })) }
    : { asOf, grade: null, partnerGrade: null, basis: grade.reason, lines: [] }
}

export type SettlementTradeQuote = Awaited<ReturnType<typeof quoteSettlementTrade>>

export async function quoteSettlementAssets(leagueId: string, proposerId: string, receiverId: string,
  items: { itemType: string; itemReference: string | null; faabAmount?: number | null; metadata?: unknown; fromRosterId: string }[],
): Promise<SettlementTradeQuote> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      (async () => {
        const names = await loadNativePlayerNames(items, leagueId)
        return quoteSettlementTrade(leagueId,
          gradeInputsFromNativeItems(items.filter((item) => item.fromRosterId === proposerId), names),
          gradeInputsFromNativeItems(items.filter((item) => item.fromRosterId === receiverId), names))
      })().catch(() => null),
      new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), 2500) }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

/** Captured inside the settlement transaction. Keep the prices' own as-of time beside the settlement time. */
export async function captureSettlementTradeContext(tx: Prisma.TransactionClient, args: {
  leagueId: string; seasonId: string | null; quote?: SettlementTradeQuote;
}) {
  if (!args.quote?.grade) return null
  const league = await tx.league.findUnique({
    where: { id: args.leagueId },
    select: { id: true, sport: true, season: true, leagueType: true, leagueVariant: true, leagueSize: true, isDynasty: true,
      platform: true, platformLeagueId: true, settings: true, starters: true, playoffTeams: true, playoffStartWeek: true },
  })
  if (!league) return null
  const native = nativeWeeklyLeague(league)
  const nativeSeason = native ? await tx.redraftSeason.findFirst({
    where: args.seasonId ? { id: args.seasonId, leagueId: args.leagueId } : { leagueId: args.leagueId, season: league.season },
    select: { id: true, currentWeek: true, playoffStartWeek: true, medianGame: true },
  }) : null
  const standings = nativeSeason ? await tx.redraftRoster.findMany({
    where: { seasonId: nativeSeason.id }, orderBy: [{ wins: 'desc' }, { pointsFor: 'desc' }, { id: 'asc' }],
    select: { id: true, teamName: true, wins: true, losses: true, ties: true, pointsFor: true, isEliminated: true },
  }) : await tx.leagueTeam.findMany({
    where: { leagueId: args.leagueId, lifecycleState: { not: 'ARCHIVED' } },
    orderBy: [{ currentRank: 'asc' }, { wins: 'desc' }, { pointsFor: 'desc' }, { id: 'asc' }],
    select: { id: true, externalId: true, legacyRosterId: true, teamName: true, wins: true, losses: true, ties: true,
      pointsFor: true, currentRank: true, divisionId: true },
  })
  const format = readPlayoffFormat(league.settings, standings.length, native ? league.playoffTeams : null)
  const roster = resolveRedraftRosterConfig(league.sport, league.settings)
  const starters = roster.source === 'commissioner' ? Object.fromEntries(roster.starterCapacities) : league.starters
  const categoryScoring = nativeCategoryScoringContext(league.settings, league.sport)
  const points = categoryScoring ? null : resolveLeagueScoringRules(league)
  return {
    version: 1,
    league: {
      sport: league.sport, season: league.season, type: leagueTypeBasis(league),
      scoring: receiptScoringRules(league.settings), categoryScoring,
      pointsScoring: points ? { overrides: points.overrides, fantraxSoccer: points.fantraxSoccer ?? null,
        categories: points.categories.map(({ key, defaultPoints }) => ({ key, defaultPoints })) } : null,
      starters, rosterSource: roster.source,
      benchSlots: roster.source === 'commissioner' ? roster.benchSlots : null,
      playoffTeams: format.playoffTeamsSource === 'league' ? format.playoffTeams : null,
      playoffStartWeek: nativeSeason?.playoffStartWeek ?? (native ? league.playoffStartWeek :
        format.regularSeasonEndWeek == null ? null : format.regularSeasonEndWeek + 1),
      week: nativeSeason?.currentWeek ?? leagueWeekFromSettings(league.settings), medianGame: nativeSeason?.medianGame ?? null,
    },
    standings,
    quote: args.quote ?? null,
  }
}

/** Member-facing summary of the immutable native execution row. Raw roster blobs stay private. */
export async function readSettlementTradeContext(leagueId: string, ref: Exclude<TradeRef, { kind: 'provider' }>) {
  const row = await prisma.tradeExecutionSnapshot.findFirst({
    where: { leagueId, ...(ref.kind === 'af' ? { genericTradeId: ref.tradeId } : { nativeTradeId: ref.proposalId }) },
    select: { executedAt: true, assetSummary: true },
  })
  const assets = row?.assetSummary as { decisionContext?: Awaited<ReturnType<typeof captureSettlementTradeContext>> } | null
  if (!row || !assets?.decisionContext || assets.decisionContext.version !== 1) return null
  return { executedAt: row.executedAt.toISOString(), ...assets.decisionContext }
}
