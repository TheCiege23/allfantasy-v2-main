// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({ findMany: vi.fn(), upsert: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsDataCache: { findMany: h.findMany, upsert: h.upsert } } }))

import { finishSteps, rootingGuide, simulateSeason, type SimInput } from '@/lib/core-app/outlookSim'
import { __resetSimShareForTests } from '@/lib/core-app/simShare'
import { readSwingRuns, sharedSwingRun, swingRunCacheKey, swingRunMatches, swingRunSteps, writeSwingRuns } from '@/lib/core-app/seasonOutlookSwing'
import { PURGEABLE_KEY_PREFIXES } from '@/lib/enrichment-cache'

const IDS = ['1', '2', '3', '4', '5', '6']
const SIM: SimInput = {
  teams: IDS.map((rosterId, i) => ({ rosterId, wins: 3, losses: 3, pointsFor: 600 - i, profile: { mu: 110 - i, sigma: 20, n: 6 } })),
  remaining: [7, 8, 9].flatMap((week) => [
    { week, a: '1', b: IDS[(week % 5) + 1] },
    ...(() => {
      const rest = IDS.slice(1).filter((id) => id !== IDS[(week % 5) + 1])
      return [{ week, a: rest[0], b: rest[1] }, { week, a: rest[2], b: rest[3] }]
    })(),
  ]),
  playoffTeams: 3,
  byeTeams: 1,
}
const GAME = { week: 7, you: '1', opponent: '4' }
const ARGS = { sim: SIM, seed: 5, hash: 'h1', iterations: 600, game: GAME }

beforeEach(() => {
  vi.clearAllMocks()
  __resetSimShareForTests()
})

describe('swingRunSteps', () => {
  it('is the win run, the lose run and the rooting guide of the same league', () => {
    const run = finishSteps(swingRunSteps(ARGS))
    const fixed = (winner: string) => simulateSeason(SIM, { iterations: 600, seed: 5, forced: [{ week: 7, a: '1', b: '4', winner }] })
    expect(run.winIn).toBe(fixed('1').counts['1'].playoff)
    expect(run.loseIn).toBe(fixed('4').counts['1'].playoff)
    expect(run.winIn).toBeGreaterThan(run.loseIn)
    expect(run.rooting).toEqual(rootingGuide(SIM, { iterations: 600, seed: 5, youId: '1', week: 7 }))
    /* Every rival's misses, counted in the lose run. */
    const lose = fixed('4')
    for (const id of IDS.slice(1)) expect(run.rivals[id][0]).toBe(600 - lose.counts[id].playoff)
    expect(run.rivals['1']).toBeUndefined()
    for (const [missed, withYouIn] of Object.values(run.rivals)) expect(withYouIn).toBeLessThanOrEqual(missed)
  })
})

describe('sharedSwingRun', () => {
  it('🛑 shares only between pages asking exactly the same question', async () => {
    const asks = [
      ARGS,
      { ...ARGS, hash: 'h2' },
      { ...ARGS, iterations: 800 },
      { ...ARGS, game: { ...GAME, week: 8 } },
      { ...ARGS, game: { ...GAME, you: '2' } },
      { ...ARGS, game: { ...GAME, opponent: '5' } },
    ]
    const runs = await Promise.all(asks.map((ask) => sharedSwingRun(ask)))
    expect(new Set(runs).size).toBe(asks.length)
    runs.forEach((run, i) => expect(run).toEqual(finishSteps(swingRunSteps(asks[i]))))
    /* The same question again is the same run, not an equal one. */
    expect(await sharedSwingRun({ ...ARGS, game: { ...GAME } })).toBe(runs[0])
  })
})

describe('stored runs', () => {
  const run = finishSteps(swingRunSteps(ARGS))

  it('🛑 answers only the exact question it was run for', () => {
    const want = { hash: 'h1', iterations: 600, game: GAME }
    /* As it comes back from the database. */
    const held = JSON.parse(JSON.stringify(run))
    expect(swingRunMatches(held, want)).toBe(true)
    expect(swingRunMatches(held, { ...want, hash: 'h2' })).toBe(false)
    expect(swingRunMatches(held, { ...want, iterations: 2000 })).toBe(false)
    expect(swingRunMatches(held, { ...want, game: { ...GAME, week: 8 } })).toBe(false)
    expect(swingRunMatches(held, { ...want, game: { ...GAME, opponent: '5' } })).toBe(false)
    expect(swingRunMatches(held, { ...want, game: { ...GAME, you: '2' } })).toBe(false)
  })

  it('refuses a row it cannot read', () => {
    const want = { hash: 'h1', iterations: 600, game: GAME }
    for (const bad of [null, undefined, 'x', [], {}, { ...run, winIn: undefined }, { ...run, loseIn: '3' }, { ...run, rivals: null }, { ...run, rooting: null }]) {
      expect(swingRunMatches(bad, want)).toBe(false)
    }
  })

  it('keeps one row per league and manager, reads only live rows, and is cleared out once it expires', async () => {
    const now = new Date('2026-12-25T17:00:00Z')
    const key = swingRunCacheKey('sleeper:1', '4')
    h.upsert.mockResolvedValue({})
    await writeSwingRuns([[key, run]], now)
    expect(h.upsert).toHaveBeenCalledTimes(1)
    expect(h.upsert.mock.calls[0][0]).toMatchObject({ where: { cacheKey: key }, update: { data: run } })
    expect(h.upsert.mock.calls[0][0].create.expiresAt.getTime()).toBe(now.getTime() + 7 * 24 * 3600 * 1000)

    h.findMany.mockResolvedValue([{ cacheKey: key, data: run }])
    expect((await readSwingRuns([key], now)).get(key)).toEqual(run)
    expect(h.findMany.mock.calls[0][0].where).toEqual({ cacheKey: { in: [key] }, expiresAt: { gt: now } })
    expect(PURGEABLE_KEY_PREFIXES.some((p) => key.startsWith(p))).toBe(true)
    /* The league's own run is not cleared with it. */
    expect(PURGEABLE_KEY_PREFIXES.some((p) => 'core-outlook:league:v1:sleeper:1'.startsWith(p))).toBe(false)
  })

  it('never throws: a database problem means the run is simply done again', async () => {
    h.findMany.mockRejectedValue(new Error('db down'))
    h.upsert.mockRejectedValue(new Error('db down'))
    await expect(readSwingRuns(['k'])).resolves.toEqual(new Map())
    await expect(writeSwingRuns([['k', run]])).resolves.toBeUndefined()
    h.findMany.mockClear()
    await readSwingRuns([])
    expect(h.findMany).not.toHaveBeenCalled()
  })
})
