import { beforeEach, describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ config: vi.fn(), viewer: vi.fn(), team: vi.fn(), roster: vi.fn(), teamRoster: vi.fn(), named: vi.fn(), contracts: vi.fn(), count: vi.fn(), validate: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: { leagueTeam: { findFirst: m.team }, roster: { findFirst: m.roster }, playerContract: { findMany: m.contracts, count: m.count } } }))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({ getSalaryCapConfig: m.config }))
vi.mock('@/lib/salary-cap/SalaryCapTradeValidator', () => ({ validateTradeCap: m.validate }))
vi.mock('@/lib/trade-intel/viewerLeagueRoster', () => ({ resolveViewerLeagueRoster: m.viewer, rosterInLeague: m.named }))
vi.mock('@/lib/leagues/rosterForTeam', () => ({ findRosterForTeam: m.teamRoster }))
import { prepareProposalCap, proposalCapNote } from '@/lib/trade-value-console/proposalCap'
const args = { leagueId: 'league', userId: 'user', opponentTeamExternalId: '2' }
const give = [{ kind: 'player' as const, name: 'Player One', playerId: 'other-provider-id' }]
const contract = { id: 'contract', rosterId: 'roster-one', playerId: 'stored-player', playerName: 'Player One', salary: 30, yearsTotal: 2, yearSigned: 2026, status: 'active' }
const impact = { fromFutureLegal: true, toFutureLegal: true, errors: [], years: [{ capYear: 2026, fromLegal: true, toLegal: true }] }
beforeEach(() => {
  vi.clearAllMocks()
  m.config.mockResolvedValue({ configId: 'config', season: 2026 })
  m.viewer.mockResolvedValue({ ok: true, team: { platformUserId: 'platform-one', externalId: '1' }, roster: { id: 'roster-one' } })
  m.team.mockImplementation(async ({ where }) => where.externalId === '2'
    ? { id: 'team-two', externalId: '2', platformUserId: 'platform-two' }
    : { id: 'team-one', externalId: '1', platformUserId: 'platform-one' })
  m.roster.mockImplementation(async ({ where }) => ({ id: where.platformUserId === 'user' ? 'roster-one' : 'roster-two', platformUserId: where.platformUserId }))
  m.teamRoster.mockResolvedValue({ id: 'roster-two', matchedBy: 'source_manager_id', playerData: {} })
  m.contracts.mockResolvedValue([contract])
  m.count.mockResolvedValue(0)
  m.validate.mockResolvedValue(impact)
})
describe('proposal affordability', () => {
  it('uses the durable opponent-roster join when that manager has linked an AllFantasy account', async () => {
    m.teamRoster.mockResolvedValue({ id: 'linked-opponent-roster', matchedBy: 'source_manager_id', playerData: {} })
    m.contracts.mockResolvedValue([contract, { ...contract, id: 'other-contract', rosterId: 'linked-opponent-roster', playerId: 'p2', playerName: 'Incoming Player' }])
    expect(await (await prepareProposalCap(args))(give, [{ kind: 'player', name: 'Incoming Player' }])).toMatchObject({ status: 'evaluated', legal: true })
    expect(m.teamRoster).toHaveBeenCalledWith('league', 'platform-two')
    expect(m.validate.mock.calls[0][1].toRosterId).toBe('linked-opponent-roster')
  })
  it('resolves provider IDs by an exact owned name and uses stored contract terms', async () => {
    const evaluate = await prepareProposalCap(args)
    const result = await evaluate(give, [])
    expect(result).toMatchObject({ status: 'evaluated', legal: true, contracts: [{ salary: 30, expires: 2027 }] })
    expect(proposalCapNote(result)).toBeNull()
    expect(m.validate).toHaveBeenCalledWith('league', { fromRosterId: 'roster-one', toRosterId: 'roster-two',
      movingToReceiver: [{ contractId: 'contract', playerId: 'stored-player', salary: 30 }], movingToSender: [] })
  })
  it('uses an earlier paid league bid as a reference without changing legal cap calculations', async () => {
    m.contracts.mockResolvedValueOnce([contract]).mockResolvedValueOnce([{ playerId: 'stored-player', salary: 45, yearSigned: 2025 }])
    const evaluate = await prepareProposalCap({ ...args, viewerRosterId: 'roster-one', includeMarketSalary: true })
    expect(await evaluate(give, [])).toMatchObject({ status: 'evaluated', legal: true,
      contracts: [{ salary: 30, marketSalary: 45, marketYear: 2025 }] })
    expect(m.contracts.mock.calls[1]?.[0].where).toMatchObject({
      id: { notIn: ['contract'] }, source: { in: ['startup_auction', 'waiver_bid'] }, yearSigned: { gte: 2025, lte: 2026 },
    })
    expect(m.validate.mock.calls[0]?.[1].movingToReceiver).toEqual([{ contractId: 'contract', playerId: 'stored-player', salary: 30 }])
  })
  // A co-owner's team, or one Chimmy plays: the caller has checked permission, and the user's own team is somebody else's.
  it('checks the named roster without a claim only when the caller has verified it', async () => {
    m.viewer.mockResolvedValue({ ok: true, team: { platformUserId: 'platform-nine', externalId: '9' }, roster: { id: 'roster-nine' } })
    m.named.mockResolvedValue({ ok: true, team: { platformUserId: 'platform-one', externalId: '1' }, roster: { id: 'roster-one' } })
    const named = { ...args, viewerRosterId: 'roster-one' }
    expect(await (await prepareProposalCap(named))(give, [])).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('could not be verified') })
    expect(m.named).not.toHaveBeenCalled()
    expect(await (await prepareProposalCap({ ...named, rosterVerified: true }))(give, [])).toMatchObject({ status: 'evaluated', legal: true })
    expect(m.named).toHaveBeenCalledWith('league', 'roster-one')
    m.named.mockResolvedValue({ ok: false })
    expect(await (await prepareProposalCap({ ...named, rosterVerified: true }))(give, [])).toMatchObject({ status: 'unavailable' })
  })
  it.each(['expired', 'foreign', 'ambiguous'])('withholds a %s player contract', async kind => {
    m.contracts.mockResolvedValue(kind === 'expired' ? [{ ...contract, yearsTotal: 1, yearSigned: 2025 }]
      : kind === 'foreign' ? [{ ...contract, rosterId: 'roster-two' }] : [contract, { ...contract, id: 'duplicate' }])
    expect(await (await prepareProposalCap(args))(give, [])).toMatchObject({ status: 'unavailable' })
    expect(m.validate).not.toHaveBeenCalled()
  })
  it('says the league has no contracts saved, instead of blaming one player', async () => {
    m.contracts.mockResolvedValue([])
    expect(await (await prepareProposalCap(args))(give, [])).toEqual({ status: 'unavailable', noContracts: true,
      reason: 'This league’s player contracts are not saved here, so the salary cap could not be checked.' })
    // Contracts elsewhere in the league mean these two teams did not match theirs: a repair, not a league without any.
    m.count.mockResolvedValue(40)
    const unmatched = await (await prepareProposalCap(args))([{ ...give[0], name: 'Player One Jr.' }], [])
    expect(unmatched).toEqual({ status: 'unavailable', reason: 'Cannot identify one owned, unexpired contract for Player One Jr.' })
  })
  it('does not guess across multiple contract roster namespaces', async () => {
    m.contracts.mockResolvedValue([contract, { ...contract, rosterId: 'team-one', id: 'duplicate' }])
    expect(await (await prepareProposalCap(args))(give, [])).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('ambiguous roster') })
  })
  it('reports the first failed commitment year', async () => {
    m.validate.mockResolvedValue({ ...impact, toFutureLegal: false, years: [...impact.years, { capYear: 2027, fromLegal: true, toLegal: false }] })
    const result = await (await prepareProposalCap(args))(give, [])
    expect(result).toMatchObject({ status: 'evaluated', legal: false })
    expect(proposalCapNote(result)).toContain('2027 for the other team')
  })
  it('leaves ordinary leagues unaffected', async () => {
    m.config.mockResolvedValue(null)
    expect(await (await prepareProposalCap(args))(give, [])).toEqual({ status: 'not_applicable' })
    expect(m.contracts).not.toHaveBeenCalled()
  })
  it('does not treat a labeled salary-cap league with missing rules as an ordinary league', async () => {
    m.config.mockResolvedValue(null)
    expect(await (await prepareProposalCap({ ...args, requiresCap: true }))(give, []))
      .toMatchObject({ status: 'unavailable', reason: expect.stringContaining('marked Salary Cap') })
  })
  it('requires a counterparty and does not treat FAAB as salary cash', async () => {
    expect(await (await prepareProposalCap({ ...args, opponentTeamExternalId: null }))(give, [])).toMatchObject({ status: 'unavailable' })
    expect(await (await prepareProposalCap(args))([{ kind: 'faab', amount: 10 }], [])).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('FAAB') })
  })
  it('withholds the check when the validator or data load fails', async () => {
    m.validate.mockRejectedValue(new Error('database'))
    expect(await (await prepareProposalCap(args))(give, [])).toMatchObject({ status: 'unavailable' })
    m.config.mockRejectedValue(new Error('database'))
    expect(await (await prepareProposalCap(args))(give, [])).toMatchObject({ status: 'unavailable' })
  })
})
