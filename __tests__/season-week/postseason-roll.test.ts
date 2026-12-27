/**
 * The postseason roller.
 *
 * 🛑 EVERY STEP IT DRIVES ALREADY EXISTED AND HAD NEVER RUN. Generate, advance
 * and finalize each have a real engine and a real commissioner button, and
 * production holds **zero playoff brackets, zero championships and zero season
 * archives** — because no league ever reached the regular-season boundary that
 * starts the sequence.
 *
 * What matters here is not that it advances. It is that it REFUSES correctly:
 * a tie must reach a human, an incomplete round must wait, and the three
 * runtime functions it calls have three DIFFERENT contracts (one throws, two
 * return result unions) which is exactly how a caller ends up handling one and
 * silently swallowing another.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const findManySeasons = vi.fn()
const generateBracket = vi.fn()
const advanceRound = vi.fn()
const finalizeSeason = vi.fn()

vi.mock('@/lib/prisma', () => ({
  prisma: { redraftSeason: { findMany: (...a: unknown[]) => findManySeasons(...a) } },
}))
vi.mock('@/lib/playoff-runtime', () => ({
  generateNflRedraftPlayoffRuntimeBracket: (...a: unknown[]) => generateBracket(...a),
  advanceNflRedraftPlayoffRuntimeRound: (...a: unknown[]) => advanceRound(...a),
}))
vi.mock('@/lib/redraft/offseason/finalizeSeasonAndEnterOffseason', () => ({
  finalizeSeasonAndEnterOffseason: (...a: unknown[]) => finalizeSeason(...a),
}))
const advanceWeek = vi.fn()
const resolveWeek = vi.fn()
vi.mock('@/lib/schedule-runtime', () => ({
  advanceNflRedraftScheduleWeek: (...a: unknown[]) => advanceWeek(...a),
}))
vi.mock('@/lib/season-week/seasonWeekService', () => ({
  resolveSeasonWeekForRedraftSeason: (...a: unknown[]) => resolveWeek(...a),
}))

import { rollPostseason, rollSeasonWeeks } from '@/lib/season-week/rollSeasonWeek'

const SEASON = { id: 's1', leagueId: 'l1', status: 'playoffs' }

beforeEach(() => {
  vi.clearAllMocks()
  findManySeasons.mockResolvedValue([SEASON])
})

describe('rollPostseason', () => {
  it('leaves combined Survivor Guillotine progression to its own period calendar', async () => {
    findManySeasons.mockResolvedValue([{ ...SEASON, league: { leagueVariant: 'survivor_guillotine' } }])
    expect(await rollSeasonWeeks({ dryRun: true })).toMatchObject({
      held: 1, failed: 0, outcomes: [{ plan: { detail: 'survivor_guillotine_period_calendar' } }],
    })
    expect(await rollPostseason()).toMatchObject({ held: 1, outcomes: [{ detail: 'survivor_guillotine_period_calendar' }] })
    expect(resolveWeek).not.toHaveBeenCalled()
    expect(advanceWeek).not.toHaveBeenCalled()
    expect(advanceRound).not.toHaveBeenCalled()
  })

  it('scopes to postseason statuses only', async () => {
    await rollPostseason()
    const where = findManySeasons.mock.calls[0][0].where
    expect(where.AND[0].status).toEqual({ in: ['regular_season_complete', 'playoffs', 'complete'] })
    expect(where.AND[1]).toEqual({ OR: [{ status: { not: 'complete' } }, { league: { lifecycleState: 'completed' } }] })
    // Native leagues only, same as every other engine.
    expect(where.AND[0].league).toBeDefined()
  })

  it('generates a bracket for a season that reached the boundary without one', async () => {
    findManySeasons.mockResolvedValue([{ ...SEASON, status: 'regular_season_complete' }])
    generateBracket.mockResolvedValue({ state: {}, bracket: {}, rounds: [], events: [] })

    const out = await rollPostseason()
    expect(out.generated).toBe(1)
    expect(out.outcomes[0].step).toBe('generated_bracket')
    expect(advanceRound).not.toHaveBeenCalled()
  })

  it('treats a THROWN generator failure as a hold, not a crash', async () => {
    // 🛑 THE CONTRACT MISMATCH THIS PINS. `generateNflRedraftPlayoffRuntimeBracket`
    // throws; the two functions beside it return `{ ok, code }`. The first version
    // of this roller read `bracket.ok` on a value with no `ok` — always falsy —
    // so every successful generation would have been recorded as a hold.
    findManySeasons.mockResolvedValue([{ ...SEASON, status: 'regular_season_complete' }])
    generateBracket.mockRejectedValue(new Error('not_enough_teams'))

    const out = await rollPostseason()
    expect(out.generated).toBe(0)
    expect(out.held).toBe(1)
    expect(out.outcomes[0]).toMatchObject({ step: 'held', detail: 'not_enough_teams' })
  })

  it('advances a round when the runtime allows it', async () => {
    advanceRound.mockResolvedValue({ ok: true, events: [] })
    const out = await rollPostseason()
    expect(out.advanced).toBe(1)
    expect(out.outcomes[0].step).toBe('advanced_round')
    expect(finalizeSeason).not.toHaveBeenCalled()
  })

  it('never resolves a tie itself', async () => {
    // 🛑 A SCHEDULED JOB MUST NOT PICK A WINNER. The runtime refuses with
    // TIE_UNRESOLVED and that refusal has to survive automation intact.
    advanceRound.mockResolvedValue({ ok: false, code: 'TIE_UNRESOLVED', message: 'tied' })
    const out = await rollPostseason()
    expect(out.advanced).toBe(0)
    expect(out.finalized).toBe(0)
    expect(out.outcomes[0]).toMatchObject({ step: 'held', detail: 'TIE_UNRESOLVED' })
  })

  it('waits on an incomplete round instead of overriding it', async () => {
    advanceRound.mockResolvedValue({ ok: false, code: 'MATCHUPS_INCOMPLETE', message: 'x' })
    const out = await rollPostseason()
    expect(out.held).toBe(1)
    expect(finalizeSeason).not.toHaveBeenCalled()
  })

  it('finalizes when there is no round left to advance', async () => {
    // NO_ACTIVE_ROUND is the season ENDING, not a failure — the one refusal
    // code that must be read as "done" rather than "wait".
    advanceRound.mockResolvedValue({ ok: false, code: 'NO_ACTIVE_ROUND', message: 'x' })
    finalizeSeason.mockResolvedValue({
      ok: true,
      alreadyFinalized: false,
      championRosterId: 'r9',
      offseasonEntered: true,
    })

    const out = await rollPostseason()
    expect(out.finalized).toBe(1)
    expect(out.outcomes[0]).toMatchObject({
      step: 'finalized',
      championRosterId: 'r9',
      offseasonEntered: true,
    })
    // The whole chain, via the extracted service — champion, archive, offseason.
    expect(finalizeSeason).toHaveBeenCalledWith(
      expect.objectContaining({ seasonId: 's1', leagueId: 'l1' }),
    )
  })

  it('holds when finalize itself refuses', async () => {
    advanceRound.mockResolvedValue({ ok: false, code: 'NO_ACTIVE_ROUND', message: 'x' })
    finalizeSeason.mockResolvedValue({ ok: false, code: 'NO_BRACKET', message: 'x', result: {} })
    const out = await rollPostseason()
    expect(out.finalized).toBe(0)
    expect(out.outcomes[0]).toMatchObject({ step: 'held', detail: 'NO_BRACKET' })
  })

  it('writes nothing on a dry run', async () => {
    const out = await rollPostseason({ dryRun: true })
    expect(out.held).toBe(1)
    expect(generateBracket).not.toHaveBeenCalled()
    expect(advanceRound).not.toHaveBeenCalled()
    expect(finalizeSeason).not.toHaveBeenCalled()
  })

  it('takes ONE step per season per run', async () => {
    // A loop that drained every available round in one pass would collapse a
    // three-week postseason into a single tick.
    advanceRound.mockResolvedValue({ ok: true, events: [] })
    await rollPostseason()
    expect(advanceRound).toHaveBeenCalledTimes(1)
  })
})


describe('rollSeasonWeeks — unsupported formats', () => {
  const PLAYED_WEEK_1 = {
    ok: true,
    fantasyWeek: 1,
    sportWeek: 1,
    phase: 'regular',
    state: 'played',
    sportWeekComplete: true,
    slate: null,
    source: 'schedule',
  }

  beforeEach(() => {
    findManySeasons.mockResolvedValue([
      { id: 's1', leagueId: 'l1', sport: 'NFL', currentWeek: 1, totalWeeks: 14, playoffStartWeek: 15 },
    ])
    resolveWeek.mockResolvedValue(PLAYED_WEEK_1)
  })

  it('records a concept league as a coverage gap, not a failure', async () => {
    // 🛑 EVERY CONCEPT LEAGUE LANDS HERE. `resolveNflRedraftScheduleRuntime`
    // accepts only `sport === 'NFL' && format === 'redraft'` — so guillotine,
    // survivor, zombie, dynasty and keeper leagues, all of which DO carry a
    // RedraftSeason, are refused on every single run. Counting that as `failed`
    // marks this hourly job `partial` forever, which is how a real signal gets
    // trained out of a dashboard.
    advanceWeek.mockResolvedValue({ ok: false, code: 'not_nfl_redraft', message: 'x' })

    const out = await rollSeasonWeeks()
    expect(out.failed).toBe(0)
    expect(out.held).toBe(1)
    expect(out.outcomes[0].plan).toEqual({
      action: 'hold',
      reason: 'FORMAT_NOT_SUPPORTED',
      detail: 'not_nfl_redraft',
    })
  })

  it('still reports a REAL refusal as a failure', async () => {
    // The distinction has to cut both ways: an unfinalized matchup is a league
    // that needs a human, and must not be filed alongside the permanent gap.
    advanceWeek.mockResolvedValue({ ok: false, code: 'INCOMPLETE_WEEK', message: 'x' })

    const out = await rollSeasonWeeks()
    expect(out.failed).toBe(1)
    expect(out.outcomes[0].plan).toMatchObject({ reason: 'RUNTIME_REFUSED', detail: 'INCOMPLETE_WEEK' })
  })

  describe('a college basketball week waiting for corrected box scores', () => {
    // Week 8 of 2026 ends 2026-12-27; the provider then has seven days.
    const SETTLES = new Date('2027-01-03T00:00:00.000Z')
    const at = (ms: number) => new Date(SETTLES.getTime() + ms)
    const league = (sport: string) => ({ id: 's1', leagueId: 'l1', sport, season: 2026, currentWeek: 8, totalWeeks: 19, playoffStartWeek: 17 })
    beforeEach(() => {
      findManySeasons.mockResolvedValue([league('NCAAB')])
      resolveWeek.mockResolvedValue({ ...PLAYED_WEEK_1, fantasyWeek: 9, sportWeek: 9 })
      advanceWeek.mockResolvedValue({ ok: false, code: 'INCOMPLETE_WEEK', message: 'x' })
    })

    it('is held, naming when the wait ends, and is not a failure', async () => {
      const out = await rollSeasonWeeks({ now: at(-1) })
      expect(out).toMatchObject({ failed: 0, held: 1, advanced: 0 })
      expect(out.outcomes[0].plan).toEqual({ action: 'hold', reason: 'WEEK_SETTLING', detail: SETTLES.toISOString() })
    })

    it('is a failure again the moment the wait is over', async () => {
      const out = await rollSeasonWeeks({ now: at(0) })
      expect(out.failed).toBe(1)
      expect(out.outcomes[0].plan).toMatchObject({ reason: 'RUNTIME_REFUSED', detail: 'INCOMPLETE_WEEK' })
    })

    it('excuses nothing but the unfinished week: another refusal still fails', async () => {
      advanceWeek.mockResolvedValue({ ok: false, code: 'ROSTER_NOT_READY', message: 'x' })
      expect((await rollSeasonWeeks({ now: at(-1) })).failed).toBe(1)
    })

    it('excuses no other sport', async () => {
      findManySeasons.mockResolvedValue([league('NBA')])
      expect((await rollSeasonWeeks({ now: at(-1) })).failed).toBe(1)
    })

    it('still advances during the wait when the week did finish', async () => {
      advanceWeek.mockResolvedValue({ ok: true, status: 'active', currentWeek: 9 })
      expect(await rollSeasonWeeks({ now: at(-1) })).toMatchObject({ failed: 0, held: 0, advanced: 1 })
    })
  })

  it('advances a supported league normally', async () => {
    advanceWeek.mockResolvedValue({ ok: true, status: 'active', currentWeek: 2 })
    const out = await rollSeasonWeeks()
    expect(out.advanced).toBe(1)
    expect(out.failed).toBe(0)
  })
})
describe('linked tournament ownership', () => {
  it('does not send a tournament through the head-to-head week roller', async () => {
    findManySeasons.mockResolvedValue([{id:'s',leagueId:'l',sport:'NFL',currentWeek:1,totalWeeks:3,playoffStartWeek:4,league:{bbContestId:'c',bestBallMode:true,settings:{best_ball_settings:{contestStructure:'tournament'}}}}])
    const out=await rollSeasonWeeks()
    expect(out.held).toBe(1)
    expect(advanceWeek).not.toHaveBeenCalled()
    expect(resolveWeek).not.toHaveBeenCalled()
  })
  it('does not create a head-to-head playoff bracket for a linked tournament', async () => {
    findManySeasons.mockResolvedValue([{...SEASON,status:'regular_season_complete',league:{bbContestId:'c',bestBallMode:true,settings:{best_ball_settings:{contestStructure:'tournament'}}}}])
    const out=await rollPostseason()
    expect(out.held).toBe(1)
    expect(generateBracket).not.toHaveBeenCalled()
    expect(finalizeSeason).not.toHaveBeenCalled()
  })
})


describe('rotisserie postseason routing', () => {
  beforeEach(() => findManySeasons.mockResolvedValue([{...SEASON,league:{settings:{scoring_mode:'roto'}},status:'regular_season_complete'}]))
  it('finalizes cumulative standings without generating or advancing a bracket', async () => {
    finalizeSeason.mockResolvedValue({ok:true,championRosterId:'roto-winner',offseasonEntered:true})
    expect(await rollPostseason()).toMatchObject({finalized:1,generated:0,advanced:0})
    expect(generateBracket).not.toHaveBeenCalled()
    expect(advanceRound).not.toHaveBeenCalled()
    expect(finalizeSeason).toHaveBeenCalledTimes(1)
  })
  it('writes nothing during a roto dry run', async () => {
    expect(await rollPostseason({dryRun:true})).toMatchObject({held:1,finalized:0})
    expect(finalizeSeason).not.toHaveBeenCalled()
  })
  it('holds a tied or incompletely scored roto season', async () => {
    finalizeSeason.mockResolvedValue({ok:false,code:'NO_WINNER'})
    expect(await rollPostseason()).toMatchObject({held:1,finalized:0,outcomes:[expect.objectContaining({detail:'NO_WINNER'})]})
  })
})


describe('completed season archive repair', () => {
  it('retries the archive after champion persistence without advancing a round', async () => {
    findManySeasons.mockResolvedValue([{ ...SEASON, status: 'complete', league: { lifecycleState: 'completed' } }])
    finalizeSeason.mockResolvedValue({ ok: true, championRosterId: 'winner', offseasonEntered: true })
    expect(await rollPostseason()).toMatchObject({ finalized: 1, advanced: 0 })
    expect(advanceRound).not.toHaveBeenCalled()
  })
  it('reports an incomplete archive as pending', async () => {
    findManySeasons.mockResolvedValue([{ ...SEASON, status: 'complete', league: { lifecycleState: 'completed' } }])
    finalizeSeason.mockResolvedValue({ ok: true, offseasonEntered: false })
    expect(await rollPostseason()).toMatchObject({ finalized: 0, held: 1, outcomes: [expect.objectContaining({ detail: 'OFFSEASON_ARCHIVE_PENDING' })] })
  })
})
