// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import {
  finishSteps,
  rootingGuide,
  rootingGuideSteps,
  simulateOddsBands,
  simulateOddsBandsSteps,
  simulateSeason,
  simulateSeasonSteps,
  type SimInput,
  type SimSteps,
} from '@/lib/core-app/outlookSim'
import { inTurns } from '@/lib/core-app/simTurns'

const IDS = Array.from({ length: 10 }, (_, i) => String(i + 1))
const REMAINING = Array.from({ length: 6 }, (_, w) =>
  Array.from({ length: 5 }, (_, i) => ({ week: 7 + w, a: IDS[(i + 7 + w) % 10], b: IDS[(i + 12 + w) % 10] })),
).flat()
/** Ten close teams with six weeks left, so every kind of run moves the counts. */
const SIM: SimInput = {
  teams: IDS.map((rosterId, i) => ({
    rosterId,
    wins: 3 + (i % 2),
    losses: 3 - (i % 2),
    pointsFor: 640 - i * 6,
    profile: { mu: 112 - i * 1.5, sigma: 18 + (i % 3), n: 6 },
  })),
  remaining: REMAINING,
  playoffTeams: 6,
  byeTeams: 2,
}
const OPTS = { iterations: 1500, seed: 99 }

/** A pass of the event loop: what a waiting request needs before it can be answered. */
const pass = () => new Promise<void>((resolve) => setImmediate(resolve))

/** Work that holds the thread for `ms` between stopping points, noting each piece it plays. */
function* pieces(name: string, count: number, ms: number, log: string[]): SimSteps<string> {
  for (let i = 0; i < count; i += 1) {
    const until = performance.now() + ms
    while (performance.now() < until);
    log.push(name)
    yield
  }
  return name
}

describe('pausing changes no number', () => {
  /*
   * Taken from the code as it was before it could pause (2026-12-25). A change here changes every
   * manager's odds: if that is meant, bump MODEL_VERSION in seasonOutlookSims.ts and re-pin.
   */
  it.each([
    ['plain', SIM, {}, [[1183, 381, 262], [1343, 804, 356], [1065, 338, 214], [1314, 651, 221]]],
    ['median game', { ...SIM, medianGame: true }, {}, [[1234, 533, 315], [1336, 707, 332], [1092, 379, 223], [1259, 520, 196]]],
    [
      'games under way',
      { ...SIM, remaining: REMAINING.map((g, i) => (i < 5 ? { ...g, live: { a: 55, b: 61.5, restA: 0.5, restB: 0.25 } } : g)) },
      {},
      [[1299, 539, 339], [1407, 984, 374], [900, 188, 163], [1201, 460, 206]],
    ],
    ['a fixed result', SIM, { forced: [{ week: 7, a: '9', b: '4', winner: '4' }] }, [[1188, 354, 265], [1344, 764, 344], [1071, 313, 206], [1415, 838, 264]]],
    ['an adjusted team', SIM, { adjustments: [{ rosterId: '2', points: 9, fromWeek: 8 }] }, [[1186, 330, 215], [1458, 1149, 649], [1072, 272, 170], [1318, 583, 166]]],
    ['a neutral schedule', SIM, { neutralScheduleFor: '3' }, [[1133, 423, 296], [1351, 779, 345], [1043, 226, 200], [1317, 737, 235]]],
  ])('%s: the odds are the ones the page has always shown', (_name, input, extra, expected) => {
    const { counts } = simulateSeason(input, { ...OPTS, ...extra })
    expect(['1', '2', '3', '4'].map((id) => [counts[id].playoff, counts[id].bye, counts[id].title])).toEqual(expected)
  })

  it('the ranges are the ones the page has always shown', () => {
    const { '1': one, '2': two } = simulateOddsBands(SIM, OPTS)
    expect(one.playoff.lo).toBeCloseTo(66.533, 3)
    expect(one.playoff.hi).toBeCloseTo(92.8, 3)
    expect(two.title.lo).toBeCloseTo(1.933, 3)
    expect(two.title.hi).toBeCloseTo(29.733, 3)
  })

  it('a run played in turns equals the same run played at once', async () => {
    const rooting = { ...OPTS, youId: '4', week: 8 }
    const [season, bands, guide] = await Promise.all([
      inTurns(simulateSeasonSteps(SIM, OPTS)),
      inTurns(simulateOddsBandsSteps(SIM, OPTS)),
      inTurns(rootingGuideSteps(SIM, rooting)),
    ])
    expect(season).toEqual(simulateSeason(SIM, OPTS))
    expect(bands).toEqual(simulateOddsBands(SIM, OPTS))
    expect(guide).toEqual(rootingGuide(SIM, rooting))
  })
})

describe('stopping points', () => {
  const count = (steps: SimSteps<unknown>) => {
    let n = 0
    while (!steps.next().done) n += 1
    return n
  }

  it('comes about every 5,000 simulated games, then once a team, however big the league', () => {
    /* 30 games × 2,000 seasons = 60,000 games, and ten teams' totals to sort. */
    expect(count(simulateSeasonSteps(SIM, { iterations: 2000, seed: 1 }))).toBe(12 + 10)
    const wide = { ...SIM, remaining: Array.from({ length: 20 }, () => REMAINING).flat() }
    expect(count(simulateSeasonSteps(wide, { iterations: 200, seed: 1 }))).toBe(25 + 10)
    expect(count(simulateOddsBandsSteps(SIM, { iterations: 3320, seed: 1 }))).toBe(20)
    expect(count(rootingGuideSteps(SIM, { iterations: 2000, seed: 1, youId: '4', week: 8 }))).toBe(12 + 10)
  })

  it('still stops when one season alone is more games than that, and ends with no games left', () => {
    const huge = { ...SIM, remaining: Array.from({ length: 200 }, () => REMAINING).flat() }
    expect(count(simulateSeasonSteps(huge, { iterations: 3, seed: 1 }))).toBe(3 + 10)
    expect(finishSteps(simulateSeasonSteps({ ...SIM, remaining: [] }, { iterations: 10, seed: 1 })).iterations).toBe(10)
  })
})

describe('taking turns', () => {
  it('🛑 lets waiting work in while a simulation runs', async () => {
    const log: string[] = []
    let served = 0
    let running = true
    const visitors = (async () => {
      while (running) {
        await pass()
        served += 1
      }
    })()
    await inTurns(pieces('sim', 20, 5, log))
    running = false
    await visitors
    /* 100 ms of work in turns of about 10 ms. Run at once, it would let nobody in. */
    expect(log).toHaveLength(20)
    expect(served).toBeGreaterThanOrEqual(6)
  })

  it('🛑 pages simulating at the same time share one turn per pass, not one each', async () => {
    const log: string[] = []
    let running = true
    let most = 0
    const visitors = (async () => {
      while (running) {
        const before = log.length
        await pass()
        most = Math.max(most, log.length - before)
      }
    })()
    /* Every piece outlasts a turn, so one turn is exactly one piece. */
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((name) => inTurns(pieces(name, 3, 12, log))))
    running = false
    await visitors
    expect(most).toBe(1)
    /* In rotation: nobody waits for another page to finish. */
    expect(log.slice(0, 10)).toEqual(['a', 'b', 'c', 'd', 'e', 'a', 'b', 'c', 'd', 'e'])
  })

  it('does not start in the caller’s own turn, and hands back the result', async () => {
    const log: string[] = []
    const done = inTurns(pieces('x', 1, 0, log))
    expect(log).toEqual([])
    await expect(done).resolves.toBe('x')
  })

  it('a failing simulation rejects, and the ones beside it still finish', async () => {
    const log: string[] = []
    function* broken(): SimSteps<never> {
      yield
      throw new Error('bad league')
    }
    const [bad, good] = await Promise.allSettled([inTurns(broken()), inTurns(pieces('ok', 3, 12, log))])
    expect(bad).toMatchObject({ status: 'rejected', reason: expect.objectContaining({ message: 'bad league' }) })
    expect(good).toEqual({ status: 'fulfilled', value: 'ok' })
    await expect(inTurns(pieces('later', 1, 0, log))).resolves.toBe('later')
  })
})
