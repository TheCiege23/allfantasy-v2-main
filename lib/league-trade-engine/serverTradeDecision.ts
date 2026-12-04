import type { TradeAssetSummary } from '@/lib/decision-os/trade/dco'
import { evaluateTrade, type EvaluateTradeDeps, type TradeEvaluationReceipt } from '@/lib/decision-os/trade/evaluateTrade'
import type { TradeAssetInput } from '@/lib/league-trade-engine/types'
import { createLeagueTradeGrader, gradeDeal, loadNativePlayerNames } from '@/lib/decision-os/trade/leagueTradeGrader'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { gradeInputsFromNativeItems, type NativeNameLookup } from '@/lib/decision-os/trade/tradeGradeInputs'
import { resolveViewerLeagueRoster } from '@/lib/trade-intel/viewerLeagueRoster'
import { loadNhlHistoricalLineups, type NhlHistoricalLineupCoverage } from './nhlHistoricalLineup'
import {
  gradeMultiTeamDeal,
  MAX_TRADE_TEAMS,
  multiTeamSides,
  TOO_MANY_TEAMS_REASON,
  type MultiTeamFairness,
  type MultiTeamTradeGrade,
} from '@/lib/decision-os/trade/multiTeamTradeGrade'

export type ServerTradeParticipantDecision = {
  rosterId: string
  grade: string | null
  action: string
  recommendation: string
  valueGiven: number | null
  valueReceived: number | null
  valueDelta: number | null
  fairnessScore: number | null
  confidenceScore: number
  coverageStatus: 'complete' | 'partial' | 'blocked'
  coveragePct: number
  lineupPointsBefore: number | null
  lineupPointsAfter: number | null
  lineupPointsDelta: number | null
  /** The one grade's label for this side ("Slightly favors you"). Absent on receipts before 2026-09-25. */
  gradeLabel?: string | null
  /** Why this side has no letter, when it has none. */
  gradeWithheld?: string | null
  divisionImpactSummary?: string
}

export type ServerTradeDecisionResult = {
  modelVersion: string
  capturedAt: string
  scope: 'market'
  evaluatorSupported: boolean
  reason: string | null
  participants: ServerTradeParticipantDecision[]
  /**
   * The engine's full receipt. NOT saved here: `tradeService` writes it into this trade's own
   * `trade_decision_snapshots` row, in the proposal's transaction — one receipt per trade, one table.
   */
  evaluationReceipt?: TradeEvaluationReceipt | null
  lineupBasis?: 'historical_points_per_game'
  lineupCoverage?: NhlHistoricalLineupCoverage[]
  /** A 3 to 5 team trade: whether the deal is even across every team (`multiTeamTradeGrade.ts`). */
  fairness?: MultiTeamFairness
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function tradeAssetSummary(asset: TradeAssetInput): TradeAssetSummary {
  const metadata = record(asset.metadata)
  const stringValue = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
  const numberValue = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null
  return {
    assetType: asset.itemType,
    itemReference: asset.itemReference ?? null,
    fromRosterId: asset.fromRosterId,
    toRosterId: asset.toRosterId,
    playerId: ['player', 'keeper', 'devy'].includes(asset.itemType.toLowerCase()) ? asset.itemReference ?? null : stringValue(metadata.playerId),
    playerName: stringValue(metadata.playerName ?? metadata.name),
    position: stringValue(metadata.position),
    team: stringValue(metadata.team),
    pickSeason: numberValue(metadata.pickSeason ?? metadata.season),
    pickRound: numberValue(metadata.pickRound ?? metadata.round),
    pickNumber: numberValue(metadata.pickNumber),
    pickOriginalRosterId: stringValue(metadata.originalRosterId),
    pickLabel: stringValue(metadata.pickLabel ?? metadata.label) ?? (asset.itemType.toLowerCase().includes('pick') ? asset.itemReference ?? null : null),
    faabAmount: asset.faabAmount ?? numberValue(metadata.faabAmount ?? metadata.amount),
  }
}

function nativeItems(assets: TradeAssetInput[]) {
  return assets.map((a) => ({ ...a, itemReference: a.itemReference ?? null, metadata: a.metadata ?? null }))
}

/**
 * THE grade for a proposal, from the PROPOSER's side — what the Trade Center told them when they sent
 * it (see `lib/decision-os/trade/tradeGrade.ts`). Roster need is priced only when the proposing user's
 * own roster in this league IS the proposing roster; a commissioner proposing for someone else gets
 * the league's chart and scoring without it.
 */
export async function proposalOneGrade(input: {
  leagueId: string
  proposerRosterId: string
  proposedByUserId?: string | null
  assets: TradeAssetInput[]
  /** Names the caller already loaded (`loadNativePlayerNames`, with its `sleeperIdFor`), so the same items are not queried twice. */
  nameForId?: NativeNameLookup
}): Promise<TradeGradeView> {
  const items = nativeItems(input.assets)
  const [grader, nameForId, viewer] = await Promise.all([
    createLeagueTradeGrader({ leagueId: input.leagueId, userId: input.proposedByUserId ?? null }).catch(() => null),
    input.nameForId ? Promise.resolve(input.nameForId) : loadNativePlayerNames(items, input.leagueId),
    input.proposedByUserId
      ? resolveViewerLeagueRoster(input.leagueId, input.proposedByUserId).catch(() => null)
      : Promise.resolve(null),
  ])
  return gradeDeal(grader, {
    give: gradeInputsFromNativeItems(items.filter((a) => a.fromRosterId === input.proposerRosterId), nameForId),
    get: gradeInputsFromNativeItems(items.filter((a) => a.toRosterId === input.proposerRosterId), nameForId),
    viewerSide: Boolean(viewer?.ok && viewer.roster.id === input.proposerRosterId),
  })
}

/**
 * Every team's grade in a 3 to 5 team proposal (2026-12-02): each on what it sends against what it gets, by the
 * league's one grader. The proposing user's roster need is priced on the proposer's side only, as in a two-team
 * proposal. One grader and one name lookup for the whole deal.
 */
export async function proposalMultiTeamGrades(input: {
  leagueId: string
  proposerRosterId: string
  participantRosterIds: string[]
  proposedByUserId?: string | null
  assets: TradeAssetInput[]
}): Promise<MultiTeamTradeGrade> {
  const items = nativeItems(input.assets)
  const [grader, nameForId, viewer] = await Promise.all([
    createLeagueTradeGrader({ leagueId: input.leagueId, userId: input.proposedByUserId ?? null }).catch(() => null),
    loadNativePlayerNames(items, input.leagueId).catch(() => (): string | null => null),
    input.proposedByUserId
      ? resolveViewerLeagueRoster(input.leagueId, input.proposedByUserId).catch(() => null)
      : Promise.resolve(null),
  ])
  const viewerRosterId = viewer?.ok ? viewer.roster.id : null
  return gradeMultiTeamDeal({
    sides: multiTeamSides(input.participantRosterIds, items, (assets) => gradeInputsFromNativeItems(assets, nameForId)),
    grade: (side) => gradeDeal(grader, {
      give: side.give,
      get: side.get,
      viewerSide: side.rosterId === input.proposerRosterId && viewerRosterId === input.proposerRosterId,
    }),
  })
}

/**
 * Recompute a custom or suggested package entirely on the server. A two-team package goes through the one
 * trade engine (`evaluateTrade`). A 3 to 5 team package gives every team its own grade from what it sends and
 * what it gets (`proposalMultiTeamGrades`) plus one fairness read; more than five teams is refused in plain
 * words. The canonical evaluator (lineup effect, confidence) still covers two sides only.
 */
export async function evaluateServerTradeDecision(input: {
  leagueId: string
  proposerRosterId: string
  receiverRosterId: string
  participantRosterIds: string[]
  assets: TradeAssetInput[]
  season: number | null
  capturedAt?: string
  /** The user sending the offer — lets the proposer's grade count their own roster need. */
  proposedByUserId?: string | null
  /** Injected in tests; defaults to `proposalOneGrade`. */
  gradeProposal?: typeof proposalOneGrade
  /** Injected in tests; defaults to the engine's own dependencies. */
  engineDeps?: Partial<EvaluateTradeDeps>
  /** Read-only stored NHL actuals; injectable for boundary tests. */
  historicalNhl?: typeof loadNhlHistoricalLineups
  /** Injected in tests; defaults to `proposalMultiTeamGrades`. */
  gradeMultiTeam?: typeof proposalMultiTeamGrades
}): Promise<ServerTradeDecisionResult> {
  const capturedAt = input.capturedAt ?? new Date().toISOString()
  const historical = await (input.historicalNhl ?? loadNhlHistoricalLineups)({ ...input, capturedAt })
    .catch(() => null)
  const historicalResult = (market?: TradeEvaluationReceipt): ServerTradeDecisionResult => {
    const reason = 'Market grades withheld: historical NHL lineup evidence does not establish asset values or projections.'
    return { modelVersion: 'nhl-historical-lineup-v1', capturedAt, scope: 'market',
      evaluatorSupported: true, reason: market?.grade.graded ? null : reason,
      evaluationReceipt: market ?? null, lineupBasis: 'historical_points_per_game',
      lineupCoverage: historical!, participants: historical!.map((row) => {
        const grade = row.rosterId === input.proposerRosterId ? market?.grade : market?.partnerGrade
        const base: ServerTradeParticipantDecision = { rosterId: row.rosterId,
        grade: null, gradeWithheld: reason, action: 'review', recommendation: row.reason ?? reason,
        valueGiven: null, valueReceived: null, valueDelta: null, fairnessScore: null,
        confidenceScore: 0, coverageStatus: row.status === 'verified' ? 'partial' as const : 'blocked' as const,
        coveragePct: row.rosterPlayers ? Math.floor(100 * row.scoredPlayers / row.rosterPlayers) : 0,
        lineupPointsBefore: row.before, lineupPointsAfter: row.after, lineupPointsDelta: row.delta,
        }
        return grade?.graded ? { ...base, grade: grade.letter, gradeLabel: grade.label,
          gradeWithheld: null, action: grade.action, recommendation: grade.recommendation,
          valueGiven: grade.giveValue, valueReceived: grade.getValue,
          valueDelta: grade.getValue - grade.giveValue, coverageStatus: 'complete' as const, coveragePct: 100 }
          : base
      }) }
  }
  const malformedHistoryRoster = historical?.some((row) => row.reason === 'Stored roster contains malformed player references.')
  const teamCount = input.participantRosterIds.length
  if (teamCount < 2) {
    return { modelVersion: 'canonical-trade-market-v1', capturedAt, scope: 'market', evaluatorSupported: false, reason: 'A trade needs at least two teams.', participants: [] }
  }
  if (teamCount > MAX_TRADE_TEAMS) {
    return {
      modelVersion: 'multi-team-one-grade-v1', capturedAt, scope: 'market', evaluatorSupported: false,
      reason: TOO_MANY_TEAMS_REASON, participants: [],
    }
  }
  if (teamCount >= 3) {
    const multi = await (input.gradeMultiTeam ?? proposalMultiTeamGrades)({
      leagueId: input.leagueId,
      proposerRosterId: input.proposerRosterId,
      participantRosterIds: input.participantRosterIds,
      proposedByUserId: input.proposedByUserId ?? null,
      assets: input.assets,
    }).catch((): MultiTeamTradeGrade | null => null)
    const anyGraded = Boolean(multi?.teams.some((t) => t.grade.graded))
    if (historical) {
      // Stored NHL lineup evidence stays the receipt's base; each team's grade is laid over its row.
      const base = historicalResult()
      return {
        ...base,
        reason: anyGraded ? null : base.reason,
        ...(multi ? { fairness: multi.fairness } : {}),
        participants: base.participants.map((row) => {
          const g = multi?.teams.find((t) => t.rosterId === row.rosterId)?.grade
          return g?.graded
            ? { ...row, grade: g.letter, gradeLabel: g.label, gradeWithheld: null, action: g.action, recommendation: g.recommendation,
                valueGiven: g.giveValue, valueReceived: g.getValue, valueDelta: g.getValue - g.giveValue,
                coverageStatus: 'complete' as const, coveragePct: 100 }
            : row
        }),
      }
    }
    return {
      modelVersion: 'multi-team-one-grade-v1', capturedAt, scope: 'market',
      evaluatorSupported: true,
      reason: anyGraded ? null : (() => {
        const g = multi?.teams.find((t) => !t.grade.graded)?.grade
        return (g && !g.graded ? g.reason : null) ?? 'The grade could not be computed when this offer was sent.'
      })(),
      ...(multi ? { fairness: multi.fairness } : {}),
      participants: input.participantRosterIds.map((rosterId): ServerTradeParticipantDecision => {
        const g = multi?.teams.find((t) => t.rosterId === rosterId)?.grade
        const withheld = g && !g.graded ? g.reason : 'The grade could not be computed when this offer was sent.'
        return {
          rosterId,
          grade: g?.graded ? g.letter : null,
          action: g?.graded ? g.action : 'review',
          recommendation: g?.graded ? g.recommendation : withheld,
          valueGiven: g?.graded ? g.giveValue : null,
          valueReceived: g?.graded ? g.getValue : null,
          valueDelta: g?.graded ? g.getValue - g.giveValue : null,
          fairnessScore: null,
          confidenceScore: 0,
          coverageStatus: g?.graded ? 'complete' : 'blocked',
          coveragePct: g?.graded ? 100 : 0,
          gradeLabel: g?.graded ? g.label : null,
          gradeWithheld: g?.graded ? null : withheld,
          lineupPointsBefore: null,
          lineupPointsAfter: null,
          lineupPointsDelta: null,
        }
      }),
    }
  }
  if (historical && malformedHistoryRoster) return historicalResult()
  const unavailableHistory = historical?.some((row) => row.reason === 'Stored NHL history is temporarily unavailable.')
  const items = nativeItems(input.assets)
  const nameForId = await loadNativePlayerNames(items, input.leagueId).catch(() => (): string | null => null)
  /*
   * 🛑 THE LETTER ON A RECEIPT IS THE ONE GRADE (2026-09-25). It was `projectedLetterFor` over the
   * canonical engine's values with the gap divided by what was GIVEN — a third rule beside the
   * Trade Center's (divided by the larger side) and the canonical fairness letter — so the frozen
   * "Then" on a card disagreed with the letter the proposer had just been shown. The canonical
   * evaluation still runs, inside `evaluateTrade`: it owns the lineup effect, the confidence and the
   * Decision OS record.
   */
  const receipt = await evaluateTrade(
    {
      surface: 'proposal',
      leagueId: input.leagueId,
      userId: input.proposedByUserId ?? null,
      give: gradeInputsFromNativeItems(items.filter((a) => a.fromRosterId === input.proposerRosterId), nameForId),
      get: gradeInputsFromNativeItems(items.filter((a) => a.toRosterId === input.proposerRosterId), nameForId),
      // Only read by the engine's default grader; the proposal grade below decides need itself.
      viewerSide: false,
      canonical: {
        proposerRosterId: input.proposerRosterId,
        receiverRosterId: input.receiverRosterId,
        participantRosterIds: input.participantRosterIds,
        assets: input.assets.map(tradeAssetSummary),
        currentSeason: input.season,
        includeRosterImpact: true,
      },
      evaluatedAt: capturedAt,
      // Saved in the trade's own snapshot row, not as a second receipt.
      persist: false,
    },
    {
      ...input.engineDeps,
      grade: () =>
        (input.gradeProposal ?? proposalOneGrade)({
          leagueId: input.leagueId,
          proposerRosterId: input.proposerRosterId,
          proposedByUserId: input.proposedByUserId ?? null,
          assets: input.assets,
          nameForId,
        }).catch((): TradeGradeView => ({ graded: false, reason: 'The grade could not be computed when this offer was sent.', basis: null })),
    },
  )
  if (historical && (!receipt.canonical || unavailableHistory)) return historicalResult(receipt)
  return {
    modelVersion: receipt.canonical?.participants[0]?.memoVersion ?? 'canonical-trade-market-v1',
    capturedAt,
    scope: 'market',
    evaluatorSupported: true,
    reason: null,
    evaluationReceipt: receipt,
    ...(historical ? { lineupBasis: 'historical_points_per_game' as const, lineupCoverage: historical } : {}),
    participants: input.participantRosterIds.map((rosterId) => {
      const evaluation = receipt.canonical?.participants.find((participant) => participant.rosterId === rosterId)
      const history = historical?.find((row) => row.rosterId === rosterId)
      // The receiver's letter is the proposer's grade seen from the other side — the exact mirror.
      const g = rosterId === input.proposerRosterId ? receipt.grade : receipt.partnerGrade
      return {
        rosterId,
        grade: g.graded ? g.letter : null,
        action: g.graded ? g.action : evaluation?.action ?? 'review',
        recommendation: g.graded ? g.recommendation : evaluation?.recommendation ?? g.reason,
        valueGiven: g.graded ? g.giveValue : null,
        valueReceived: g.graded ? g.getValue : null,
        valueDelta: g.graded ? g.getValue - g.giveValue : null,
        fairnessScore: evaluation?.fairnessScore ?? null,
        confidenceScore: evaluation?.confidenceScore ?? 0,
        coverageStatus: g.graded ? ('complete' as const) : evaluation?.coverageStatus === 'complete' ? ('partial' as const) : evaluation?.coverageStatus ?? 'blocked',
        coveragePct: g.graded ? 100 : evaluation?.coveragePct ?? 0,
        gradeLabel: g.graded ? g.label : null,
        gradeWithheld: g.graded ? null : g.reason,
        ...(!g.graded && g.divisionImpacts ? { divisionImpactSummary: g.reason } : {}),
        lineupPointsBefore: historical ? history?.before ?? null : evaluation?.rosterImpact?.startingPointsBefore ?? null,
        lineupPointsAfter: historical ? history?.after ?? null : evaluation?.rosterImpact?.startingPointsAfter ?? null,
        lineupPointsDelta: historical ? history?.delta ?? null : evaluation?.rosterImpact?.startingPointsDelta ?? null,
      }
    }),
  }
}
