import { expect, it, vi } from 'vitest'
import { answerCurrentCapBalance, buildSalaryCapContextForChimmy } from '@/lib/salary-cap/ai/salaryCapContextForChimmy'
import { sharedTradeReviewLines } from '@/lib/chimmy/sharedTradeReviewText'
import type { ReadyTradeScenario } from '@/lib/chimmy/tradeScenarioTypes'

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { playerContract: { findMany: mocks.findMany } } }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ getCurrentUserRosterIdForLeague: vi.fn(async () => 'mine') }))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({
  getSalaryCapConfig: vi.fn(async () => ({ configId: 'config', season: 2025, startupCap: 250,
    capGrowthPercent: 5, deadMoneyEnabled: true, deadMoneyPercentPerYear: 25 })),
}))
vi.mock('@/lib/salary-cap/CapCalculationService', () => ({
  getEffectiveCap: vi.fn(() => 250),
  getOrCreateLedger: vi.fn(async () => ({ totalCapHit: 250, deadMoneyHit: 10, capSpace: -10 })),
}))

it('reports a current deficit without treating future trade questions as balance requests', async () => {
  expect(await answerCurrentCapBalance('league', 'manager', 'How much cap space do I have?')).toContain('You are $10 over the cap for 2025')
  expect(await answerCurrentCapBalance('league', 'manager', 'How much cap space do I have after trading Smith?')).toBeNull()
  expect(await answerCurrentCapBalance('league', 'manager', 'What is my cap room next year?')).toBeNull()
})

it('uses the selected league season and stored player term for a named contract question', async () => {
  mocks.findMany.mockResolvedValue([
    { playerId: 'p', playerName: 'Sample Player', rosterId: 'other', salary: 30, yearSigned: 2024, yearsTotal: 3, status: 'active' },
  ])
  const text = await buildSalaryCapContextForChimmy('league', 'manager', 'How many years does Sample Player have left under contract?')
  expect(text).toContain('League cap year: 2025')
  expect(text).toContain('"seasonsLeftIncludingCurrent":2')
  expect(text).toContain('"lastSeason":2026')
  expect(text).toContain('You are over the cap by $10')
  expect(text).toContain('cannot settle')
  expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ leagueId: 'league' }) }))
})

it('passes the shared Trade Center cap result through to Chimmy', () => {
  const scenario = { leagueAdvice: {
    reasons: [],
    contracts: { legal: false, players: [], years: [{ year: 2026, yourBefore: 240, yourAfter: 257,
      yourLimit: 250, yourLegal: false, theirBefore: 238, theirAfter: 221, theirLimit: 250, theirLegal: true }] },
  } } as unknown as ReadyTradeScenario
  const text = sharedTradeReviewLines(scenario).join(' ')
  expect(text).toContain('cannot settle')
  expect(text).toContain('from $240 to $257 against a $250 limit')
})
