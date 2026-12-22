// Minimal Prisma fixture for the specialty handoff. Real competing writes run in phase-one-full.
function pending(leagueId: string) {
  return {
    leagueId, sessionId: 'board', state: 'pending', step: 'board', attempt: 0, gradeAttempts: 0,
    nextAttempt: new Date(0) as Date | null, readyAt: null as Date | null, gradedAt: null as Date | null,
    issue: null as string | null, seasonId: null as string | null,
  }
}
export const journal = pending('')
export function resetJournal(leagueId: string) { Object.assign(journal, pending(leagueId)) }
export function due() { journal.nextAttempt = new Date(0) }
const snapshot = async () => ({ ...journal })
type Mutation = {
  where: { OR?: unknown[], nextAttempt?: { lte: Date }, attempt?: number, state?: string }
  data: Record<string, unknown>
}
async function update({ data }: Mutation) {
  for (const [field, value] of Object.entries(data)) {
    const current = journal[field as keyof typeof journal]
    Object.assign(journal, { [field]: typeof current === 'number' && typeof value === 'object' &&
      value && 'increment' in value ? current + Number(value.increment) : value })
  }
  return snapshot()
}
const models = {
  draftSession: { findFirst: async () => ({
    leagueId: journal.leagueId, id: 'board', sessionKind: 'live', status: 'completed', version: 1,
    teamCount: 1, rounds: 1, draftType: 'snake', slotOrder: [{ slot: 1, rosterId: 'r' }],
    picks: [{ sessionId: 'board', overall: 1, slot: 1, round: 1, playerName: 'Fixture', playerId: 'p', position: 'QB', rosterId: 'r' }],
    finalization: await snapshot(),
  }) },
  league: { findUniqueOrThrow: async () => ({ season: 2026 }) },
  roster: { findMany: async () => [{ id: 'r', redraftRosterId: 'team' }] },
  redraftSeason: { findFirst: async () => ({ id: 's1', season: 2026, status: 'active' }) },
  redraftRoster: { findMany: async () => [{ id: 'team' }] },
  redraftRosterPlayer: { findMany: async () => [{ playerId: 'p', rosterId: 'team' }] },
  salaryCapLeagueConfig: { findUnique: async () => null },
  draftFinalization: {
    findUniqueOrThrow: snapshot, findFirstOrThrow: snapshot, findFirst: snapshot, update,
    async updateMany(input: Mutation) {
      const { where } = input
      if (where.OR && (journal.readyAt || !journal.nextAttempt || journal.nextAttempt > new Date())) return { count: 0 }
      if (where.nextAttempt && (!journal.nextAttempt || journal.nextAttempt > where.nextAttempt.lte)) return { count: 0 }
      if (where.state && where.state !== journal.state) return { count: 0 }
      if (where.attempt !== undefined && where.attempt !== journal.attempt) return { count: 0 }
      await update(input)
      return { count: 1 }
    },
  },
}
export const fixtureDb = { ...models, $transaction: (work: (tx: typeof models) => unknown) => work(models) }
