/**
 * Serves `lib/core-app/weeklyResultRows.ts` from a suite's own `weeklyMatchup` / `matchupFact` prisma mocks.
 *
 * The real reader asks Postgres for packed columns, which a mocked client cannot answer. Suites about what is built
 * FROM those rows keep describing them as records; the reader itself is covered in
 * `__tests__/core-app/weekly-result-rows.test.ts`.
 *
 *   vi.mock('@/lib/core-app/weeklyResultRows', async () =>
 *     (await import('@/__tests__/helpers/weeklyResultRowsMock')).weeklyResultRowsFromPrisma())
 */
type Delegate = { findMany: (args: unknown) => Promise<unknown[]> }

export async function weeklyResultRowsFromPrisma() {
  const { prisma } = (await import('@/lib/prisma')) as unknown as {
    prisma: { weeklyMatchup: Delegate; matchupFact: Delegate }
  }
  // `select` too: some suites' mocks project through it, as Prisma does.
  const read = (delegate: Delegate, ids: readonly string[], columns: readonly string[]) =>
    delegate.findMany({
      where: { leagueId: { in: [...ids] } },
      select: Object.fromEntries(columns.map((c) => [c, true])),
    })
  return {
    readWeeklyResults: async (ids: readonly string[]) =>
      read(prisma.weeklyMatchup, ids, [
        'leagueId', 'seasonYear', 'week', 'rosterId', 'matchupId', 'pointsFor', 'pointsAgainst', 'win',
      ]),
    readMatchupFacts: async (ids: readonly string[]) =>
      read(prisma.matchupFact, ids, ['leagueId', 'season', 'weekOrPeriod', 'teamA', 'teamB', 'scoreA', 'scoreB']),
  }
}
