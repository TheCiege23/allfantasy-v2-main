import "server-only"

// PRIVACY BOUNDARY: This module never reads chat data.
// Monitoring is based solely on on-field actions and trade data.

import type { Prisma } from "@prisma/client"

import { prisma } from "@/lib/prisma"
import { explainTrade } from "@/lib/decision-os/trade/explainTrade"
import { reviewStoredTrade, type StoredTradeReview } from "@/lib/decision-os/trade/tradeReviewContext"
import type { ReviewCheck, ReviewSeverity } from "@/lib/decision-os/trade/tradeReview"
import { ELIMINATED_PLAYOFF_PCT } from "@/lib/decision-os/trade/tradeReview"

import { notifyCommissionerOfFlag } from "./integrityNotifier"
import { collusionFlagsAtSensitivity, normalizeSensitivity } from "./sensitivity"
import { auditRowFromReview, recordTradeValueAudit } from "./tradeValueAudit"
import { checkRepeatTradingPairs } from "./pairFrequencyCheck"
import { recordCollusionValuation, type CollusionValuation } from "./collusionValuationCoverage"

/**
 * The post-trade collusion scan — commissioner review mode, run by the integrity worker once a trade
 * settles (Guap, 2026-09-27: "convert it").
 *
 * It used to be a second trade engine: its own value scale (a curve over ADP), its own flags, and its
 * own AI verdict ("clean" / "suspicious" / "likely_collusion") from a direct Anthropic call, over a
 * legacy mirror table that only redraft trades were ever copied into. Now:
 *
 *   - the trade is the REAL trade (`AfLeagueTrade`, `RedraftTradeProposal`, or an imported Sleeper
 *     league's `ProviderTradeOffer`), read by `loadTrade`;
 *   - the values are the one grade, and the flags are the review's six checks, computed in code by
 *     `buildTradeReview` — exactly what a commissioner sees in the trade's review panel;
 *   - the commissioner's sensitivity picks which of those flags open an integrity flag
 *     (`collusionFlagsAtSensitivity`); it never moves a threshold, so the panel and the scan agree;
 *   - the AI only writes the neutral note (`explainTrade`, through the provider router and the spend
 *     guard), held to the same validator as the panel's note; with no model, the template writes it.
 *
 * Nothing here decides anything. A flag asks a commissioner to look.
 */

export type ScanTradeRef =
  | { kind: "af"; tradeId: string }
  | { kind: "redraft"; proposalId: string }
  /** A completed trade in an imported Sleeper league, from the stored trade ledger (`ProviderTradeOffer`). */
  | { kind: "provider"; provider: "sleeper" | "yahoo"; providerTradeId: string; completed?: true }

type TradeAsset = { name: string; position: string; estimatedValue: number | null }

export type CollusionEvidence = {
  tradeTransactionId: string
  team1: { rosterId: string; teamName: string; managerName?: string }
  team2: { rosterId: string; teamName: string; managerName?: string }
  assetsTeam1Gave: TradeAsset[]
  assetsTeam2Gave: TradeAsset[]
  team1TotalValue: number | null
  team2TotalValue: number | null
  valueDifferential: number | null
  valueDifferentialPct: number | null
  valuation: CollusionValuation
  /** Earlier trades between the pair this season; absent when history could not be read. */
  priorTradesBetweenPair?: number
  /** Only when a current season forecast exists: false means eliminated. */
  isPlayoffContender?: { team1: boolean; team2: boolean }
  /** The raised review checks, in the review's own words. */
  redFlags: string[]
  /** What made this flag: the review, not a model. */
  reviewModel: string
  receiptId: string | null
  recommendation: string
  flags: Array<{ code: string; severity: ReviewSeverity; explanation: string }>
  notComputed: Array<{ code: string; reason: string }>
}

export type CollusionScanResult = {
  leagueId: string
  flags: {
    severity: ReviewSeverity
    summary: string
    evidence: CollusionEvidence
  }[]
  scannedAt: string
  valuation?: CollusionValuation
  valuationCoverage?: { priced: number; unavailable: number }
}

export type CollusionScanDeps = {
  review: typeof reviewStoredTrade
  explain: typeof explainTrade
  notify: typeof notifyCommissionerOfFlag
  /** Records the trade's values as priced now — at completion, for a trade the scan reaches as it settles. */
  audit: typeof recordTradeValueAudit
  /** League-wide: pairs trading far more often than the league's volume predicts (./pairFrequencyCheck.ts). */
  pairCheck: (leagueId: string) => Promise<unknown>
  now: () => Date
}

const defaultDeps: CollusionScanDeps = {
  review: reviewStoredTrade,
  explain: explainTrade,
  notify: notifyCommissionerOfFlag,
  audit: recordTradeValueAudit,
  pairCheck: (leagueId) => checkRepeatTradingPairs(leagueId),
  now: () => new Date(),
}

const SEVERITY_RANK: Record<ReviewSeverity, number> = { low: 1, medium: 2, high: 3 }

function topSeverity(checks: readonly Pick<ReviewCheck, "severity">[]): ReviewSeverity {
  return checks.reduce<ReviewSeverity>((top, c) => (SEVERITY_RANK[c.severity] > SEVERITY_RANK[top] ? c.severity : top), "low")
}

function valuationOf(r: StoredTradeReview): CollusionValuation {
  if (!r.ok) return { status: 'unavailable', reason: r.refusal.reason, ...(r.refusal.code === 'unresolved_player' ? { gap: 'unresolved_player' } : {}) }
  const g = r.receipt.grade
  if (r.facts.gapPct?.ok) return { status: 'priced', percentDiff: r.facts.gapPct.value }
  return g.graded ? { status: 'priced', percentDiff: g.market?.percentDiff ?? g.percentDiff }
    : { status: 'unavailable', reason: g.reason, ...(g.valuationGap ? { gap: g.valuationGap } : {}) }
}

/** The evidence the integrity flag card renders, taken from the review and its receipt — nothing estimated. */
export function collusionEvidence(tradeTransactionId: string, r: Extract<StoredTradeReview, { ok: true }>): CollusionEvidence {
  const { receipt, review, sides, sideNames, sideManagers, facts } = r
  const manager = (i: 0 | 1) => (sideManagers?.[i] ? { managerName: sideManagers[i]! } : {})
  const positionOf = (name: string) => {
    for (const s of sides) for (const g of s.gives) if (g.kind === "player" && g.name === name) return g.position ?? "UNK"
    return "UNK"
  }
  const lines = (side: "give" | "get"): TradeAsset[] =>
    receipt.assets
      .filter((l) => l.side === side)
      .map((l) => ({
        name: l.name,
        position: l.kind === "player" ? positionOf(l.name) : l.kind.toUpperCase(),
        estimatedValue: l.leagueValue,
      }))
  const g = receipt.grade
  const give = g.graded ? g.giveValue : null
  const get = g.graded ? g.getValue : null
  const valuation = valuationOf(r)
  const eliminated = (pct: number) => pct < ELIMINATED_PLAYOFF_PCT
  return {
    tradeTransactionId,
    team1: { rosterId: sides[0].rosterId ?? sides[0].teamId, teamName: sideNames[0], ...manager(0) },
    team2: { rosterId: sides[1].rosterId ?? sides[1].teamId, teamName: sideNames[1], ...manager(1) },
    // Side A gives what the receipt calls `give`; side B gives what side A gets.
    assetsTeam1Gave: lines("give"),
    assetsTeam2Gave: lines("get"),
    team1TotalValue: give,
    team2TotalValue: get,
    valueDifferential: give == null || get == null ? null : Math.abs(give - get),
    // The review's gap: priced when the trade happened where that is on record (lib/integrity/tradeValueAudit.ts).
    valueDifferentialPct: valuation.status === 'priced' ? Math.abs(valuation.percentDiff) : null,
    valuation,
    ...(facts.history.ok ? { priorTradesBetweenPair: Math.max(0, facts.history.value.length - 1) } : {}),
    ...(facts.playoffPct.ok
      ? { isPlayoffContender: { team1: !eliminated(facts.playoffPct.value[0]), team2: !eliminated(facts.playoffPct.value[1]) } }
      : {}),
    redFlags: review.flags.map((f) => f.explanation),
    reviewModel: review.model,
    receiptId: receipt.receiptId,
    recommendation: review.recommendation,
    flags: review.flags.map((f) => ({ code: f.code, severity: f.severity, explanation: f.explanation })),
    notComputed: review.checks.filter((c) => c.status === "not_computed").map((c) => ({ code: c.code, reason: c.explanation })),
  }
}

export async function scanTradeForCollusion(
  leagueId: string,
  tradeTransactionId: string,
  ref?: ScanTradeRef,
  deps: Partial<CollusionScanDeps> = {},
): Promise<CollusionScanResult> {
  const d = { ...defaultDeps, ...deps }
  const scannedAt = d.now().toISOString()
  if (!ref) {
    // A job queued before the scan read real trades names only a legacy mirror row. Nothing to review.
    console.warn(`[integrity] collusion scan for ${tradeTransactionId} carries no trade reference — skipped`)
    return { leagueId, flags: [], scannedAt }
  }

  const [league, settings] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } }),
    prisma.leagueIntegritySettings.findUnique({ where: { leagueId } }),
  ])
  if (!league?.userId) return { leagueId, flags: [], scannedAt }

  // Reviewed as the league's commissioner — the one viewer every trade in the league is visible to.
  const r = await d.review({ leagueId, ref, userId: league.userId, surface: "integrity-scan" })
  const flags: CollusionScanResult["flags"] = []

  /*
   * Record what the trade is worth NOW, once. A trade reaches this scan as it settles, so for almost
   * every trade "now" is the trade date; one reached later says so (`basis: first_audited`). Write-once,
   * so a re-scan weeks later never re-prices it. Failure-contained: the scan does not depend on it.
   */
  const auditRow = auditRowFromReview(r, ref, d.now())
  if (auditRow) {
    await d.audit(leagueId, auditRow).catch((e) => console.warn("[integrity] trade value audit write failed", { leagueId, error: String(e) }))
  }

  if (r.ok) {
    const raised = collusionFlagsAtSensitivity(r.review.flags, normalizeSensitivity(settings?.collusionSensitivity))
    if (raised.length > 0) {
      const evidence = collusionEvidence(tradeTransactionId, r)
      const severity = topSeverity(raised)
      const explained = await d
        .explain({ receipt: r.receipt, teamNames: { teamA: r.sideNames[0], teamB: r.sideNames[1] }, commissionerReview: r.review })
        .catch(() => null)
      const summary =
        explained?.verdict.commissioner?.noteToLeague?.trim() ||
        `Flagged for the commissioner: ${raised.map((f) => f.explanation).join(" ")}`
      const existing = await prisma.integrityFlag.findFirst({
        where: { leagueId, tradeTransactionId, status: "open" },
      })
      if (!existing) {
        const row = await prisma.integrityFlag.create({
          data: {
            leagueId,
            flagType: "collusion",
            severity,
            status: "open",
            affectedRosterIds: [evidence.team1.rosterId, evidence.team2.rosterId],
            affectedTeamNames: [evidence.team1.teamName, evidence.team2.teamName],
            summary,
            evidenceJson: evidence as unknown as Prisma.InputJsonValue,
            // The review has no confidence of its own; the card reads `reviewModel` and hides this.
            aiConfidence: 0,
            tradeTransactionId,
          },
        })
        await d.notify(row.id)
      }
      flags.push({ severity, summary, evidence })
    }
  } else {
    console.warn(`[integrity] collusion scan could not review ${tradeTransactionId}: ${r.refusal.reason}`)
  }

  await d.pairCheck(leagueId).catch((e) => console.warn("[integrity] repeat-pair check failed", { leagueId, error: String(e) }))

  const at = d.now()
  const valuation = valuationOf(r)
  await recordCollusionValuation(leagueId, valuation, at).catch(() => undefined)
  await prisma.leagueIntegritySettings.upsert({
    where: { leagueId },
    create: { leagueId, lastCollusionScanAt: at },
    update: { lastCollusionScanAt: at },
  })

  return { leagueId, flags, scannedAt, valuation }
}

/** Every trade settled in the league in the last 30 days that has not been flagged already. */
export async function fullLeagueCollusionScan(leagueId: string, deps: Partial<CollusionScanDeps> = {}): Promise<CollusionScanResult> {
  const d = { ...defaultDeps, ...deps }
  const since = new Date(d.now().getTime() - 30 * 24 * 60 * 60 * 1000)
  const [native, redraft, imported] = await Promise.all([
    prisma.afLeagueTrade.findMany({ where: { leagueId, status: "processed", updatedAt: { gte: since } }, select: { id: true } }),
    prisma.redraftTradeProposal.findMany({ where: { leagueId, status: "accepted", updatedAt: { gte: since } }, select: { id: true } }),
    // An imported Sleeper league's completed trades, as the trade sweep recorded them.
    prisma.providerTradeOffer.findMany({
      where: { leagueId, provider: "sleeper", status: "accepted", lastSeenAt: { gte: since } },
      select: { providerTradeId: true },
    }),
  ])
  const refs: Array<{ id: string; ref: ScanTradeRef }> = [
    ...native.map((t) => ({ id: t.id, ref: { kind: "af" as const, tradeId: t.id } })),
    ...redraft.map((t) => ({ id: t.id, ref: { kind: "redraft" as const, proposalId: t.id } })),
    ...imported.map((t) => ({
      id: t.providerTradeId,
      ref: { kind: "provider" as const, provider: "sleeper" as const, providerTradeId: t.providerTradeId },
    })),
  ]

  const flags: CollusionScanResult["flags"] = []
  let scannedAt = d.now().toISOString()
  const valuationCoverage = { priced: 0, unavailable: 0 }
  for (const { id, ref } of refs) {
    const dup = await prisma.integrityFlag.findFirst({ where: { leagueId, tradeTransactionId: id } })
    if (dup) continue
    const r = await scanTradeForCollusion(leagueId, id, ref, deps)
    scannedAt = r.scannedAt
    flags.push(...r.flags)
    if (r.valuation) valuationCoverage[r.valuation.status]++
  }
  return { leagueId, flags, scannedAt, valuationCoverage }
}
