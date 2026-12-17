import type { IExternalHistoryMapper } from '../../mappers/ExternalHistoryMapper'
import type { NormalizedDraftPick, NormalizedTransaction, NormalizedStandingsEntry } from '../../types'
import { sleeperTradeWaiverBudget, type SleeperImportPayload } from './types'
import { sleeperPointsAgainst } from './SleeperPointsAgainst'

export const SleeperHistoryMapper: IExternalHistoryMapper<SleeperImportPayload> = {
  map(source) {
    const draft_picks: NormalizedDraftPick[] = (source.draftPicks ?? []).map((p) => ({
      season: p.season ? Number.parseInt(p.season, 10) || null : null,
      source_draft_id: p.draft_id ?? null,
      round: p.round,
      pick_no: p.pick_no,
      source_roster_id: String(p.roster_id),
      source_player_id: p.player_id,
      player_name: p.metadata
        ? `${p.metadata.first_name ?? ''} ${p.metadata.last_name ?? ''}`.trim() || undefined
        : undefined,
      position: p.metadata?.position,
      team: p.metadata?.team,
    }))

    const transactions: NormalizedTransaction[] = (source.transactions ?? []).map((t) => ({
      source_transaction_id: t.transaction_id,
      // A commissioner adjustment is not a voluntary pickup by the receiving manager.
      type: t.type === 'trade' || t.type === 'waiver' || t.type === 'commissioner' || t.type === 'drop'
        ? t.type
        : 'free_agent',
      status: t.status,
      created_at: new Date(t.created).toISOString(),
      completed_at: t.status === 'complete' && typeof t.status_updated === 'number' && t.status_updated > 0 ? new Date(t.status_updated).toISOString() : undefined,
      ...(typeof t.status_updated === 'number' && Number.isFinite(t.status_updated)
        ? { status_updated_at: new Date(t.status_updated).toISOString() } : {}),
      adds: t.adds,
      drops: t.drops,
      roster_ids: (t.roster_ids ?? []).map(String),
      draft_picks: t.draft_picks,
      week: t.week,
      // A trade's FAAB transfers, when Sleeper stated them — absent stays absent (never read ≠ none moved).
      ...(t.type === 'trade' && sleeperTradeWaiverBudget(t.waiver_budget) ? { waiver_budget: sleeperTradeWaiverBudget(t.waiver_budget)! } : {}),
    }))

    const rosters = source.rosters ?? []
    const standings: NormalizedStandingsEntry[] = rosters
      .map((r) => ({
        source_team_id: String(r.roster_id),
        wins: r.settings?.wins ?? 0,
        losses: r.settings?.losses ?? 0,
        ties: r.settings?.ties ?? 0,
        points_for: (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100,
        points_against: sleeperPointsAgainst(r.settings),
      }))
      .sort((a, b) => b.wins - a.wins || b.points_for - a.points_for)
      .map((s, i) => ({ ...s, rank: i + 1 }))

    return { draft_picks, transactions, standings }
  },
}
