import { Prisma } from '@prisma/client'
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** Archive provider facts without turning them into live native matchups or transactions. */
export async function copyImportedHistory(tx: Prisma.TransactionClient, sourceLeagueId: string, targetLeagueId: string, teamIds: Map<string, string>, rosterIds = new Map<string, string>()) {
  const [seasons, matchups, drafts, transactions, standings, dynastySeasons, rosterSnapshots, results] = await Promise.all([
    tx.leagueSeason.findMany({ where: { leagueId: sourceLeagueId } }),
    tx.matchupFact.findMany({ where: { leagueId: sourceLeagueId } }),
    tx.draftFact.findMany({ where: { leagueId: sourceLeagueId } }),
    tx.transactionFact.findMany({ where: { leagueId: sourceLeagueId } }),
    tx.seasonStandingFact.findMany({ where: { leagueId: sourceLeagueId } }),
    tx.leagueDynastySeason.findMany({ where: { leagueId: sourceLeagueId } }),
    tx.rosterSnapshot.findMany({ where: { leagueId: sourceLeagueId } }),
    tx.seasonResult.findMany({ where: { leagueId: sourceLeagueId } }),
  ])
  const team = (id: string) => teamIds.get(id) ?? id
  const remapRecords = (value: unknown): Prisma.InputJsonValue => {
    if (!Array.isArray(value)) return value as Prisma.InputJsonValue
    return value.map((entry) => {
      const row = record(entry)
      if (!Object.keys(row).length) return entry
      const next = { ...row }
      // These fields have distinct namespaces: a LeagueTeam ID is not a Roster ID.
      for (const key of ['teamId', 'team_id']) {
        const mapped = row[key] != null ? teamIds.get(String(row[key])) : undefined
        if (mapped) next[key] = mapped
      }
      const mapped = row.rosterId != null ? rosterIds.get(String(row.rosterId)) : undefined
      if (mapped) { next.rosterId = mapped; next.sourceRosterId = row.rosterId }
      return next
    }) as Prisma.InputJsonValue
  }
  if (seasons.length) await tx.leagueSeason.createMany({ data: seasons.map(({ id: _id, leagueId: _leagueId, championTeamId, teamRecords, ...row }) => ({
    ...row, leagueId: targetLeagueId,
    championTeamId: championTeamId ? teamIds.get(championTeamId) ?? null : null,
    teamRecords: teamRecords == null ? Prisma.JsonNull : remapRecords(teamRecords),
  })) })
  if (matchups.length) await tx.matchupFact.createMany({ data: matchups.map(({ matchupId: _id, ...row }) => ({
    ...row, leagueId: targetLeagueId, teamA: team(row.teamA), teamB: team(row.teamB), winnerTeamId: row.winnerTeamId ? team(row.winnerTeamId) : null,
  })) })
  // Historical player IDs keep their provider namespace; they are never live roster IDs.
  if (drafts.length) await tx.draftFact.createMany({ data: drafts.map(({ draftId: _id, metadata, ...row }) => ({
    ...row, leagueId: targetLeagueId, metadata: { ...record(metadata), sourceLeagueId, sourcePlayerId: row.playerId, importedHistory: true } as Prisma.InputJsonValue,
  })) })
  if (transactions.length) await tx.transactionFact.createMany({ data: transactions.map(({ transactionId: _id, payload, ...row }) => ({
    ...row, leagueId: targetLeagueId, payload: { ...record(payload), sourceLeagueId, importedHistory: true } as Prisma.InputJsonValue,
  })) })
  if (standings.length) await tx.seasonStandingFact.createMany({ data: standings.map(({ standingId: _id, ...row }) => ({ ...row, leagueId: targetLeagueId, teamId: team(row.teamId) })) })
  if (dynastySeasons.length) await tx.leagueDynastySeason.createMany({ data: dynastySeasons.map(({ id: _id, metadata, ...row }) => ({ ...row, leagueId: targetLeagueId, metadata: { ...record(metadata), sourceLeagueId, importedHistory: true } as Prisma.InputJsonValue })) })
  const missingSeasons = dynastySeasons.filter(row => !seasons.some(season => season.season === row.season))
  if (missingSeasons.length) await tx.leagueSeason.createMany({ data: missingSeasons.map(row => ({
    leagueId: targetLeagueId, season: row.season, platformLeagueId: row.platformLeagueId,
    status: record(record(row.metadata).league).isFinished === true || record(row.metadata).isFinished === true ? 'complete' : 'imported',
    teamCount: typeof record(row.metadata).size === 'number' ? Number(record(row.metadata).size) : null,
  })) })
  if (results.length) await tx.seasonResult.createMany({ data: results.map(({ id: _id, ...row }) => ({ ...row, leagueId: targetLeagueId, rosterId: rosterIds.get(row.rosterId) ?? row.rosterId })) })
  if (rosterSnapshots.length) await tx.rosterSnapshot.createMany({ data: rosterSnapshots.map(({ snapshotId: _id, rosterPlayers, lineupPlayers, benchPlayers, ...row }) => ({ ...row, leagueId: targetLeagueId, teamId: team(row.teamId), rosterPlayers: rosterPlayers as Prisma.InputJsonValue, lineupPlayers: lineupPlayers as Prisma.InputJsonValue, benchPlayers: benchPlayers as Prisma.InputJsonValue })) })
  // Verify the actual destination before the caller commits the copy. An in-place
  // switch keeps the same league ID and does not need a second archive.
  if (dynastySeasons.some(row => row.provider === 'sleeper')) {
    const [savedRosters, savedTrades] = await Promise.all([
      tx.rosterSnapshot.findMany({ where: { leagueId: targetLeagueId } }),
      tx.transactionFact.findMany({ where: { leagueId: targetLeagueId, type: 'trade' } }),
    ])
    const fingerprint = (r: typeof rosterSnapshots[number], id: string) =>
      JSON.stringify([r.season, r.weekOrPeriod, id, r.rosterPlayers, r.lineupPlayers, r.benchPlayers])
    const receipt = (r: typeof transactions[number]) =>
      JSON.stringify([r.season, r.weekOrPeriod, record(r.payload).sleeperTransactionId])
    const same = (a: string[], b: string[]) => a.length === b.length && JSON.stringify(a.sort()) === JSON.stringify(b.sort())
    if (!same(rosterSnapshots.map(r => fingerprint(r, team(r.teamId))), savedRosters.map(r => fingerprint(r, r.teamId))) ||
        !same(transactions.filter(r => r.type === 'trade').map(receipt), savedTrades.map(receipt))) {
      throw new Error('Sleeper roster or trade history did not reconcile. The league copy was cancelled.')
    }
  }
  return { seasons: seasons.length + missingSeasons.length, matchups: matchups.length, drafts: drafts.length, transactions: transactions.length, standings: standings.length, dynastySeasons: dynastySeasons.length, rosterSnapshots: rosterSnapshots.length, results: results.length }
}
