/**
 * @vitest-environment node
 *
 * KEEPER SEASON-END REHEARSAL (owner, 2026-12-01, keeper list: "prove the real end-of-season path").
 *
 * Production has never ended a regular season: every one of its 1,065 `redraft_seasons` rows is `in_season` or `active`
 * (read 2026-12-01), 11 of them keeper leagues. So the chain the keeper window depends on has never run for real:
 *
 *   last regular week closes → bracket built → playoff rounds advance → champion crowned → offseason → keeper window.
 *
 * The first rehearsal (keeper-season-rehearsal.integration.test.ts) started at "finalize" and hit NO_BRACKET, because a
 * real season builds its bracket on the way there. This one walks the way there with the REAL engine:
 *   - each regular week is closed by `advanceNflRedraftScheduleWeek`, the call the hourly week roller makes once the
 *     sport's slate is over (the roller's only other input is the real-world schedule, which a test cannot have);
 *   - the postseason is driven by `rollPostseason` itself, the same cron path production uses;
 *   - the only thing the test does by hand is score games, the scoring job's work.
 *
 * WHAT IT FOUND (2026-12-01, Postgres 16 on localhost:5433, empty database + `prisma db push`):
 *   - week 1 → 2 → `regular_season_complete`; closing it BUILT THE BRACKET (2 rounds, 4 games) and moved the season to
 *     `playoffs` — the bracket is not something a commissioner has to remember;
 *   - `rollPostseason`: semifinals advanced, final advanced, then `finalized` with a champion and `offseasonEntered`;
 *   - season `complete`, the 2027 season created with 4 roster shells, the keeper window OPEN on it (7-day deadline),
 *     16 of 16 drafted players eligible. The whole chain works on the real engine.
 *   - Not a finding: the season's week reads 14 once the bracket exists. The playoff runtime takes its start week from
 *     the LEAGUE's settings (here none, so the NFL default), while this seed set the season row's own start week to 3.
 *     A real league writes both from one setting (lib/schedule-runtime/seasonPlayoffStartSync.ts keeps them together).
 *
 * 🛑 IT RUNS ONLY AGAINST A DATABASE YOU NAME, AND REFUSES ONE THAT IS NOT LOCAL. Set KEEPER_REHEARSAL_DATABASE_URL to a
 * throwaway Postgres (localhost only) that `prisma db push` has given the schema, and DATABASE_URL to the same URL.
 * Unset, the suite is skipped. It writes synthetic rows only, under random `kse-` ids.
 */
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const URL_ = process.env.KEEPER_REHEARSAL_DATABASE_URL ?? ''
const LOCAL = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\//.test(URL_) && process.env.DATABASE_URL === URL_
const REPORT = process.env.KEEPER_REHEARSAL_REPORT ?? ''

const prefix = 'kse-' + randomUUID().slice(0, 8)
const L = prefix + '-league'
const COMMISH = prefix + '-user-0'
const TEAMS = 4
const ROUNDS = 4
const REGULAR_WEEKS = 2
type Step = { step: string; ok: boolean; detail: unknown }
const report: Step[] = []
const record = (step: string, ok: boolean, detail: unknown) => { report.push({ step, ok, detail }) }

describe.skipIf(!LOCAL)('keeper season-end rehearsal (local Postgres only)', () => {
  afterAll(() => { if (REPORT) writeFileSync(REPORT, JSON.stringify(report, null, 2)) })

  it('ends a keeper season, locks selections and places each keeper once in the next draft', async () => {
    const { prisma } = await import('@/lib/prisma')
    const db = prisma as any

    // ── Seed: 4 managers, a native NFL keeper league mid-season (week 1 of 2 regular weeks, playoffs from week 3).
    await db.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'AllFantasy' }, update: {} })
    for (let i = 0; i < TEAMS; i++) {
      await db.appUser.upsert({ where: { id: `${prefix}-user-${i}` }, create: { id: `${prefix}-user-${i}`, username: `${prefix}_manager_${i}`, updatedAt: new Date() }, update: {} })
    }
    await db.league.upsert({
      where: { id: L },
      create: {
        id: L, userId: COMMISH, platform: process.env.KEEPER_REHEARSAL_PLATFORM ?? 'manual', platformLeagueId: L, name: 'Keeper Season-End Rehearsal',
        sport: 'NFL', season: 2026, leagueType: 'keeper', isDynasty: false, leagueSize: TEAMS, keeperCount: 2, status: 'in_season', updatedAt: new Date(),
      },
      update: {},
    })
    const season = await db.redraftSeason.create({
      data: { leagueId: L, sport: 'NFL', season: 2026, totalWeeks: REGULAR_WEEKS + 2, playoffStartWeek: REGULAR_WEEKS + 1, currentWeek: 1, status: 'in_season', updatedAt: new Date() },
    })
    const rosters: Array<{ id: string }> = []
    for (let i = 0; i < TEAMS; i++) {
      rosters.push(await db.redraftRoster.create({ data: { seasonId: season.id, leagueId: L, ownerId: `${prefix}-user-${i}`, ownerName: `Manager ${i}` } }))
      await db.roster.create({ data: { id: `${prefix}-roster-${i}`, leagueId: L, platformUserId: `${prefix}-user-${i}`, playerData: { players: [] }, updatedAt: new Date() } })
    }
    const draft = await db.draftSession.create({ data: { leagueId: L, status: 'completed', rounds: ROUNDS, draftType: 'snake', updatedAt: new Date() } })
    let overall = 0
    for (let round = 1; round <= ROUNDS; round++) {
      for (let s = 0; s < TEAMS; s++) {
        overall++
        const slot = round % 2 === 1 ? s : TEAMS - 1 - s
        const playerId = `${prefix}-p${overall}`
        await db.draftPick.create({ data: { sessionId: draft.id, overall, round, slot: slot + 1, rosterId: rosters[slot]!.id, playerId, playerName: `Player ${overall}`, position: 'WR' } })
        await db.redraftRosterPlayer.create({ data: { rosterId: rosters[slot]!.id, playerId, playerName: `Player ${overall}`, position: 'WR', sport: 'NFL', slotType: 'bench' } })
      }
    }
    // The regular-season schedule, already scored and final (the scoring job's work).
    const pairs = [[[0, 1], [2, 3]], [[0, 2], [1, 3]]]
    for (let w = 1; w <= REGULAR_WEEKS; w++) {
      for (const [h, a] of pairs[w - 1]!) {
        await db.redraftMatchup.create({
          data: { seasonId: season.id, leagueId: L, week: w, homeRosterId: rosters[h!]!.id, awayRosterId: rosters[a!]!.id, homeScore: 100 + 10 * (TEAMS - h!) + w, awayScore: 90 + 10 * (TEAMS - a!), status: 'final' },
        })
      }
    }
    record('seed', true, { teams: TEAMS, regularWeeks: REGULAR_WEEKS, playoffStartWeek: REGULAR_WEEKS + 1 })

    // ── 1. Close each regular week, exactly as the week roller does once the sport's slate is over.
    const { advanceNflRedraftScheduleWeek } = await import('@/lib/schedule-runtime/resolveNflRedraftScheduleRuntime')
    const { WEEK_ROLLER_ACTOR, rollPostseason } = await import('@/lib/season-week/rollSeasonWeek')
    for (let i = 0; i < REGULAR_WEEKS + 2; i++) {
      const s = await db.redraftSeason.findUnique({ where: { id: season.id } })
      if (s.status !== 'in_season' && s.status !== 'active') break
      try {
        const applied = await advanceNflRedraftScheduleWeek({ seasonId: season.id, action: 'advance_week', week: s.currentWeek, actorUserId: WEEK_ROLLER_ACTOR, commissionerOverride: false })
        record(`advance week ${s.currentWeek}`, applied.ok, applied.ok ? { status: applied.status, currentWeek: applied.currentWeek } : applied)
        if (!applied.ok) break
      } catch (e) {
        record(`advance week ${s.currentWeek}`, false, e instanceof Error ? e.message : String(e))
        break
      }
    }
    const afterRegular = await db.redraftSeason.findUnique({ where: { id: season.id } })
    const bracket = await db.redraftPlayoffBracket.findUnique({ where: { seasonId: season.id } })
    record('regular season closed', ['regular_season_complete', 'playoffs'].includes(afterRegular.status) && !!bracket, {
      status: afterRegular.status, currentWeek: afterRegular.currentWeek, bracket: bracket && { status: bracket.status },
      rounds: await db.redraftPlayoffRound.count({ where: { seasonId: season.id } }),
      matchups: await db.redraftPlayoffMatchup.count({ where: { seasonId: season.id } }),
    })
    // Building the bracket moves the season straight on to `playoffs` (measured 2026-12-01).
    expect(['regular_season_complete', 'playoffs'], 'the last regular week closed the regular season').toContain(afterRegular.status)
    expect(bracket, 'closing the regular season built the bracket').toBeTruthy()

    // ── 2. The postseason, driven by the cron path. Before each pass, score every game that has both teams (the
    //       higher seed wins, so the outcome is known), as the scoring job would.
    for (let pass = 1; pass <= 8; pass++) {
      const open = await db.redraftPlayoffMatchup.findMany({ where: { seasonId: season.id, winnerRosterId: null, homeRosterId: { not: null }, awayRosterId: { not: null } } })
      for (const m of open) {
        const homeWins = (m.homeSeed ?? 99) <= (m.awaySeed ?? 99)
        await db.redraftPlayoffMatchup.update({ where: { id: m.id }, data: { homeScore: homeWins ? 120 : 80, awayScore: homeWins ? 80 : 120, status: 'final' } })
      }
      let summary: Awaited<ReturnType<typeof rollPostseason>> | null = null
      try {
        summary = await rollPostseason({ limit: 50 })
      } catch (e) {
        record(`postseason pass ${pass}`, false, e instanceof Error ? e.message : String(e))
        break
      }
      const mine = summary.outcomes.filter((o) => o.seasonId === season.id)
      record(`postseason pass ${pass}`, mine.length > 0 && mine.every((o) => o.step !== 'held'), { scored: open.length, outcomes: mine })
      if (!mine.length || mine.some((o) => o.step === 'finalized' || o.step === 'held')) break
    }

    // ── 3. Champion, offseason, keeper window.
    const ended = await db.redraftSeason.findUnique({ where: { id: season.id } })
    const keeperSession = await db.keeperSelectionSession.findFirst({ where: { leagueId: L } })
    const incoming = await db.redraftSeason.findFirst({ where: { leagueId: L, NOT: { id: season.id } } })
    const eligibility = await db.keeperEligibility.findMany({ where: { leagueId: L } })
    record('keeper window', !!keeperSession && !!incoming, {
      endedSeason: { status: ended.status },
      league: await db.league.findUnique({ where: { id: L }, select: { status: true, keeperPhaseActive: true } }),
      session: keeperSession && { status: keeperSession.status, deadline: keeperSession.deadline, seasonIsIncoming: keeperSession.seasonId === incoming?.id },
      incomingSeason: incoming && { season: incoming.season, status: incoming.status },
      incomingRosters: incoming ? await db.redraftRoster.count({ where: { seasonId: incoming.id } }) : 0,
      eligibility: { rows: eligibility.length, eligible: eligibility.filter((e: { isEligible: boolean }) => e.isEligible).length },
    })
    expect(keeperSession, 'the keeper window opened at the end of the season').toBeTruthy()
    expect(incoming, 'next season exists').toBeTruthy()
    expect(keeperSession).toMatchObject({ status: 'open', seasonId: incoming.id })
    expect(eligibility.filter((e: { isEligible: boolean }) => e.isEligible)).toHaveLength(TEAMS * ROUNDS)
    const { submitKeeperSelections, lockKeeperSelections } = await import('@/lib/keeper/selectionEngine')
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const { loadSeasonRecapInput } = await import('@/lib/season-recap/loadSeasonRecapInput')
    const { readRolloverView } = await import('@/lib/season-rollover/rolloverService')
    expect(await readRolloverView(L, COMMISH)).toMatchObject({ ok: true, view: { applies: false, reason: 'not_redraft' } })
    const before = await loadSeasonRecapInput(L, 2026)
    expect(before?.championRosterId).toBeTruthy()
    const next = await prisma.redraftRoster.findMany({ where: { seasonId: incoming.id }, orderBy: { ownerId: 'asc' } })
    expect(next).toHaveLength(TEAMS)
    const selected = next.map((r, i) => ({
      rosterId: r.id, playerId: prefix + '-p' + (2 * TEAMS + i + 1), draftRoster: prefix + '-roster-' + i,
    }))
    for (const { rosterId, playerId } of selected) {
      await submitKeeperSelections(rosterId, L, incoming.id, [playerId])
      await submitKeeperSelections(rosterId, L, incoming.id, [playerId])
    }
    await Promise.all([lockKeeperSelections(L, keeperSession.id), lockKeeperSelections(L, keeperSession.id)])
    await expect(submitKeeperSelections(next[0]!.id, L, incoming.id, [])).rejects.toThrow(/closed/)
    const kept = await prisma.redraftRosterPlayer.findMany({ where: { roster: { seasonId: incoming.id } } })
    expect(kept).toHaveLength(TEAMS)
    for (const { rosterId, playerId } of selected) {
      expect(kept).toContainEqual(expect.objectContaining({ rosterId, playerId, isKept: true }))
    }
    const created = await createNextLeagueDraft(L, COMMISH)
    expect(created).toMatchObject({ ok: true, season: 2027, kind: 'standard', keepersPlaced: TEAMS })
    if (!created.ok) throw new Error(created.message)
    expect(await createNextLeagueDraft(L, COMMISH)).toMatchObject({ ok: false, code: 'DRAFT_STILL_OPEN' })
    const board = await prisma.draftSession.findUniqueOrThrow({ where: { id: created.sessionId } })
    expect(board.keeperSelections).toHaveLength(TEAMS)
    for (const { rosterId, playerId, draftRoster } of selected) {
      const record = await prisma.keeperRecord.findFirstOrThrow({ where: { rosterId, seasonId: incoming.id, playerId, status: 'locked' } })
      expect(record.costRound).toBeGreaterThan(0)
      expect(board.keeperSelections).toContainEqual(expect.objectContaining({ rosterId: draftRoster, playerId, roundCost: record.costRound }))
    }
    expect(await prisma.redraftRosterPlayer.count({ where: { roster: { seasonId: season.id } } })).toBe(TEAMS * ROUNDS)
    expect(await prisma.redraftSeason.count({ where: { leagueId: L } })).toBe(2)
    const after = await loadSeasonRecapInput(L, 2026)
    expect(after?.championRosterId).toBe(before?.championRosterId)
    expect(after?.teams).toEqual(before?.teams)
    record('locked and drafted once', true, { keepers: kept.length, season: created.season })
  }, 300_000)
})
