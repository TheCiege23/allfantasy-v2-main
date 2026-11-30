/**
 * @vitest-environment node
 *
 * NATIVE KEEPER SEASON REHEARSAL (owner, 2026-11-30, keeper list item 4).
 *
 * Production has never run a native keeper offseason: `keeper_selection_sessions` and `keeper_records` hold 0 rows. So
 * the first native keeper league to finish a season would be the first real run. This drives the REAL code, end to end,
 * against a REAL Postgres holding the app's schema and a synthetic 4-team NBA keeper league:
 *
 *   finalize the season → keeper window opens → 3 teams keep 2, 1 team misses the deadline → deadline passes →
 *   lock (missed-deadline rule) → carryover onto next season's rosters → next season's draft with keepers placed.
 *
 * 🛑 IT RUNS ONLY AGAINST A DATABASE YOU NAME, AND REFUSES ONE THAT IS NOT LOCAL. Set KEEPER_REHEARSAL_DATABASE_URL to a
 * throwaway Postgres (localhost only) that `prisma db push` has given the schema, and DATABASE_URL to the same URL.
 * Unset, the suite is skipped. It writes synthetic rows only, under ids prefixed `kr-`.
 *
 * HOW IT WAS RUN (2026-11-30): Postgres 16 on localhost:5433, an empty database, `prisma db push --skip-generate`, then
 *   KEEPER_REHEARSAL_DATABASE_URL=… DATABASE_URL=… KEEPER_REHEARSAL_REPORT=/tmp/report.json npx vitest run <this file>
 * A Neon branch of production was tried first and is unreachable from a cloud session (no direct Postgres egress).
 *
 * WHAT IT FOUND (the report, read stage by stage):
 *   - finalize returns NO_BRACKET without a playoff bracket, so the rehearsal drives `triggerKeeperOffseason` directly;
 *   - the window opens (7-day deadline), next season and its rosters are created, every drafted player is eligible;
 *   - 🛑 under the DEFAULTS a team cannot keep its 1st- AND 2nd-round picks: both cost a 1st (one round earlier,
 *     floored at 1), one keeper per round, `player_chooses` — the save returns a conflict and keeps nobody;
 *   - otherwise: the deadline sweep locks, the team that missed it keeps nobody (`auto_no_keepers`), carryover puts each
 *     keeper on next season's roster and forfeits his round, and the next draft places every keeper in his cost round.
 */
import { writeFileSync } from 'node:fs'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const URL_ = process.env.KEEPER_REHEARSAL_DATABASE_URL ?? ''
const LOCAL = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\//.test(URL_) && process.env.DATABASE_URL === URL_
const REPORT = process.env.KEEPER_REHEARSAL_REPORT ?? ''

const L = 'kr-league'
const COMMISH = 'kr-user-0'
const TEAMS = 4
const ROUNDS = 6
type Step = { step: string; ok: boolean; detail: unknown }
const report: Step[] = []
const record = (step: string, ok: boolean, detail: unknown) => { report.push({ step, ok, detail }) }

describe.skipIf(!LOCAL)('native keeper season rehearsal (local Postgres only)', () => {
  afterAll(() => { if (REPORT) writeFileSync(REPORT, JSON.stringify(report, null, 2)) })

  it('runs a full keeper offseason on the real engine', async () => {
    const { prisma } = await import('@/lib/prisma')
    const db = prisma as any

    // ── Seed: 4 managers, a native NBA keeper league (2 keepers, round-based), a completed 6-round snake draft, the season.
    // Every league belongs to the default tenant (`League.tenantId @default("allfantasy")`); an empty database has none.
    await db.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'AllFantasy' }, update: {} })
    for (let i = 0; i < TEAMS; i++) {
      await db.appUser.upsert({ where: { id: `kr-user-${i}` }, create: { id: `kr-user-${i}`, username: `kr_manager_${i}`, updatedAt: new Date() }, update: {} })
    }
    await db.league.upsert({
      where: { id: L },
      create: {
        id: L, userId: COMMISH, platform: 'manual', platformLeagueId: L, name: 'Keeper Rehearsal', sport: 'NBA', season: 2026,
        leagueType: 'keeper', isDynasty: false, leagueSize: TEAMS, keeperCount: 2, status: 'in_season', updatedAt: new Date(),
      },
      update: {},
    })
    const season = await db.redraftSeason.create({ data: { leagueId: L, sport: 'NBA', season: 2026, totalWeeks: 20, playoffStartWeek: 19, status: 'active', updatedAt: new Date() } })
    const rosters: Array<{ id: string; ownerId: string }> = []
    for (let i = 0; i < TEAMS; i++) {
      rosters.push(await db.redraftRoster.create({ data: { seasonId: season.id, leagueId: L, ownerId: `kr-user-${i}`, ownerName: `Manager ${i}` } }))
      // The league's own team rows: the next draft seats a keeper through `Roster.platformUserId` (createNextLeagueDraft).
      await db.roster.create({ data: { id: `kr-roster-${i}`, leagueId: L, platformUserId: `kr-user-${i}`, playerData: { players: [] }, updatedAt: new Date() } })
    }
    const session = await db.draftSession.create({ data: { leagueId: L, status: 'completed', rounds: ROUNDS, draftType: 'snake', updatedAt: new Date() } })
    let overall = 0
    for (let round = 1; round <= ROUNDS; round++) {
      for (let s = 0; s < TEAMS; s++) {
        overall++
        const slot = round % 2 === 1 ? s : TEAMS - 1 - s
        const roster = rosters[slot]!
        const playerId = `kr-p${overall}`
        await db.draftPick.create({ data: { sessionId: session.id, overall, round, slot: slot + 1, rosterId: roster.id, playerId, playerName: `Player ${overall}`, position: ['PG', 'SG', 'SF', 'PF', 'C'][overall % 5]! } })
        await db.redraftRosterPlayer.create({ data: { rosterId: roster.id, playerId, playerName: `Player ${overall}`, position: ['PG', 'SG', 'SF', 'PF', 'C'][overall % 5]!, sport: 'NBA', slotType: 'bench' } })
      }
    }
    record('seed', true, { teams: TEAMS, rounds: ROUNDS, picks: overall })

    // ── 1. Finalize the season (the real season-end path).
    const { finalizeSeasonAndEnterOffseason } = await import('@/lib/redraft/offseason/finalizeSeasonAndEnterOffseason')
    let finalized: unknown
    try {
      finalized = await finalizeSeasonAndEnterOffseason({ seasonId: season.id, leagueId: L, actorUserId: COMMISH })
      record('finalize', true, finalized)
    } catch (e) {
      record('finalize', false, e instanceof Error ? e.message : String(e))
    }
    let keeperSession = await db.keeperSelectionSession.findFirst({ where: { leagueId: L } })
    if (!keeperSession) {
      // Finalize did not open the window: drive the keeper offseason directly, and the report says so.
      const { triggerKeeperOffseason } = await import('@/lib/keeper/offseasonEngine')
      try {
        await triggerKeeperOffseason(L, season.id)
        record('triggerKeeperOffseason (fallback)', true, null)
      } catch (e) {
        record('triggerKeeperOffseason (fallback)', false, e instanceof Error ? e.message : String(e))
      }
      keeperSession = await db.keeperSelectionSession.findFirst({ where: { leagueId: L } })
    }
    const eligibility = await db.keeperEligibility.findMany({ where: { leagueId: L } })
    const incoming = await db.redraftSeason.findFirst({ where: { leagueId: L, NOT: { id: season.id } } })
    record('window', !!keeperSession && !!incoming, {
      session: keeperSession && { status: keeperSession.status, deadline: keeperSession.deadline },
      eligibilityRows: eligibility.length,
      eligible: eligibility.filter((e: { isEligible: boolean }) => e.isEligible).length,
      incomingSeason: incoming && { season: incoming.season, status: incoming.status },
      incomingRosters: incoming ? await db.redraftRoster.count({ where: { seasonId: incoming.id } }) : 0,
    })
    expect(keeperSession, 'the keeper window opened').toBeTruthy()
    expect(incoming, 'next season exists').toBeTruthy()

    // ── 2. Teams 0–2 keep two each; team 3 misses the deadline.
    //    KEEPER_REHEARSAL_PICKS=first_two tries each team's 1st- and 2nd-round picks: under the defaults (cost one round
    //    earlier, one keeper per round, manager chooses) both cost a 1st, so the save keeps NOBODY (measured 2026-11-30).
    //    The default keeps the 1st- and 3rd-round picks (cost rounds 1 and 2), which exercises lock, carryover and draft.
    const { submitKeeperSelections, processKeeperDeadlines } = await import('@/lib/keeper/selectionEngine')
    const incomingRosters = await db.redraftRoster.findMany({ where: { seasonId: incoming.id }, orderBy: { ownerId: 'asc' } })
    const submissions: unknown[] = []
    for (let i = 0; i < TEAMS - 1; i++) {
      const owner = `kr-user-${i}`
      const target = incomingRosters.find((r: { ownerId: string }) => r.ownerId === owner) ?? null
      const all = await db.draftPick.findMany({ where: { sessionId: session.id, rosterId: rosters[i]!.id }, orderBy: { overall: 'asc' } })
      const mine = process.env.KEEPER_REHEARSAL_PICKS === 'first_two' ? all.slice(0, 2) : [all[0], all[2]]
      try {
        const res = await submitKeeperSelections(target?.id ?? rosters[i]!.id, L, incoming.id, mine.map((p: { playerId: string }) => p.playerId))
        submissions.push({ owner, ok: true, res })
      } catch (e) {
        submissions.push({ owner, ok: false, error: e instanceof Error ? e.message : String(e) })
      }
    }
    record('submit keepers (3 of 4 teams)', submissions.every((s) => (s as { ok: boolean }).ok), submissions)

    // ── 3. The deadline passes; the cron sweep locks the window (missed-deadline rule, then carryover).
    await db.keeperSelectionSession.update({ where: { id: keeperSession.id }, data: { deadline: new Date(Date.now() - 60_000) } })
    try {
      const swept = await processKeeperDeadlines()
      record('deadline sweep', swept.locked.includes(L) || swept.locked.length > 0, swept)
    } catch (e) {
      record('deadline sweep', false, e instanceof Error ? e.message : String(e))
    }
    const records = await db.keeperRecord.findMany({ where: { leagueId: L } })
    const kept = await db.redraftRosterPlayer.findMany({ where: { roster: { seasonId: incoming.id } } })
    const adjustments = await db.keeperPickAdjustment.findMany({ where: { leagueId: L } }).catch(() => [])
    const lockedSession = await db.keeperSelectionSession.findUnique({ where: { id: keeperSession.id } })
    record('after lock', true, {
      session: lockedSession?.status,
      records: records.map((r: { rosterId: string; playerId: string; status: string; costRound?: number | null }) => ({ rosterId: r.rosterId, playerId: r.playerId, status: r.status, costRound: r.costRound ?? null })),
      playersOnNextSeasonRosters: kept.length,
      pickAdjustments: adjustments.length,
    })

    // ── 4. Next season's draft, with the keepers placed.
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    try {
      const next = await createNextLeagueDraft(L, COMMISH)
      const nextSession = await db.draftSession.findFirst({ where: { leagueId: L, NOT: { id: session.id } }, orderBy: { createdAt: 'desc' } })
      const sel = nextSession?.keeperSelections
      record('next draft', true, { result: next, keeperSelections: Array.isArray(sel) ? sel.map((k: { rosterId: string; roundCost: number; playerId: string }) => ({ rosterId: k.rosterId, roundCost: k.roundCost, playerId: k.playerId })) : sel ?? null })
    } catch (e) {
      record('next draft', false, e instanceof Error ? e.message : String(e))
    }

    // The rehearsal's job is the report; the suite fails only if the window never opened (asserted above).
    expect(report.length).toBeGreaterThan(0)
  }, 300_000)
})
