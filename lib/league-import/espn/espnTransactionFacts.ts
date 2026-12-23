import type { NormalizedTransaction } from '../types'
import type { EspnImportPayload } from '../adapters/espn/types'
import type { ProviderTransactionFactInput } from '../persistProviderTransactionFacts'

function buildEspnTransactionEntries(transaction: EspnImportPayload['transactions'][number]): Array<{
  type: string
  playerId?: string
  rosterId?: string
  payload: Record<string, unknown>
  createdAt?: Date
}> {
  const entries: Array<{
    type: string
    playerId?: string
    rosterId?: string
    payload: Record<string, unknown>
    createdAt?: Date
  }> = []

  const createdAt = transaction.createdAt ? new Date(transaction.createdAt) : undefined
  for (const [playerId, rosterId] of Object.entries(transaction.adds)) {
    entries.push({
      type: transaction.type === 'trade' ? 'trade' : transaction.type === 'waiver' ? 'waiver_add' : 'add',
      playerId,
      rosterId,
      payload: {
        espnTransactionId: transaction.transactionId,
        status: transaction.status,
        typeDescription: transaction.typeDescription,
        teamIds: transaction.teamIds,
        bidAmount: transaction.bidAmount,
        tradePartnerTeamId: transaction.tradePartnerTeamId,
        messageTypeId: transaction.messageTypeId,
        direction: 'add',
      },
      createdAt,
    })
  }
  for (const [playerId, rosterId] of Object.entries(transaction.drops)) {
    entries.push({
      type: transaction.type === 'trade' ? 'trade' : transaction.type === 'waiver' ? 'waiver_drop' : 'drop',
      playerId,
      rosterId,
      payload: {
        espnTransactionId: transaction.transactionId,
        status: transaction.status,
        typeDescription: transaction.typeDescription,
        teamIds: transaction.teamIds,
        bidAmount: transaction.bidAmount,
        tradePartnerTeamId: transaction.tradePartnerTeamId,
        messageTypeId: transaction.messageTypeId,
        direction: 'drop',
      },
      createdAt,
    })
  }

  if (entries.length === 0) {
    entries.push({
      type: transaction.type,
      payload: {
        espnTransactionId: transaction.transactionId,
        status: transaction.status,
        typeDescription: transaction.typeDescription,
        teamIds: transaction.teamIds,
        bidAmount: transaction.bidAmount,
        tradePartnerTeamId: transaction.tradePartnerTeamId,
        messageTypeId: transaction.messageTypeId,
      },
      createdAt,
    })
  }

  return entries
}

/** Initial import, historical backfill and refresh must derive the same row IDs, including drops. */
export function espnTransactionFactRows(
  leagueId: string,
  payload: Pick<EspnImportPayload, 'transactions'> & { league: Pick<EspnImportPayload['league'], 'sport' | 'season'> },
): ProviderTransactionFactInput[] {
  const season = payload.league.season ?? null
  const sport = payload.league.sport
  /*
   * 🛑 A WHOLE TRADE IS STILL WRITTEN HERE ONE MESSAGE AT A TIME. A fact row's id is derived from the message
   * id, the player and the entry's position, and 590 trade rows were written that way before a trade's
   * messages were joined (`mergeEspnTradeMessages`). Writing the joined trade under its own id would leave
   * every one of those rows beside a second copy. So each message keeps the rows it always had, and gains
   * `espnTradeId`, the trade they belong to.
   */
  const messages = payload.transactions.flatMap((transaction) =>
    transaction.pieces && transaction.pieces.length > 1
      ? transaction.pieces.map((piece) => ({ transaction: piece, espnTradeId: transaction.transactionId as string | null }))
      : [{ transaction, espnTradeId: null as string | null }],
  )
  return messages.flatMap(({ transaction, espnTradeId }) =>
    buildEspnTransactionEntries(transaction).map((entry, entryIndex) => ({
      provider: 'espn',
      upstreamTransactionId: transaction.transactionId,
      entryIndex,
      leagueId,
      sport,
      type: entry.type,
      playerId: entry.playerId ?? null,
      managerId: entry.rosterId ?? null,
      rosterId: entry.rosterId ?? null,
      payload: espnTradeId ? { ...entry.payload, espnTradeId } : entry.payload,
      season,
      weekOrPeriod: null,
      occurredAt: entry.createdAt,
    })),
  )
}

/** Old normalized snapshots without an ESPN message still use the generic import writer. */
export function espnCommitTransactionRows(
  leagueId: string, sport: string, season: number | null, transaction: NormalizedTransaction,
): ProviderTransactionFactInput[] | null {
  if (!transaction.espn_transaction) return null
  return espnTransactionFactRows(leagueId, {
    league: { season, sport },
    transactions: [transaction.espn_transaction],
  })
}
