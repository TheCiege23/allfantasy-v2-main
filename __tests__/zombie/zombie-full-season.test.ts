/**
 * Zombie League, a whole NFL season through the real engines (Zombie audit item 6: "end-to-end run of a
 * full season — resolution, items, winnings, weekly post").
 *
 * The redraft full-season harness (`__tests__/helpers/redraftFullSeasonHarness.ts`) plays the fantasy
 * season: draft, every week's stats and scoring (the native scorer, which applies the Zombie item bonus
 * for a `zombie` league), standings, the week-2 waiver claim and trade. With `noPlayoffs` it plays the
 * whole Zombie calendar as regular weeks and stops, as a Zombie league has no fantasy playoffs. This
 * file turns the league into a Zombie League and runs the Zombie engines between weeks the way the
 * product does:
 *   - before week 1: `createZombieLeague` (the wizard's row and config), `ensureZombieSeasonActivated`
 *     (the post-draft activation: team rows, the NFL Whisperer offer, status `active`), and the offer is
 *     answered through `respondBetaRoleWorkflow` — every manager declines until `user-1` accepts, so the
 *     Whisperer is the same seat on every run (the offer order is a crypto shuffle);
 *   - after each week is final: what `/api/redraft/score-sync` does for an active Zombie league —
 *     `getZombieWeekReadiness`, then `runWeeklyResolution` — and the role-workflow expiry its
 *     housekeeping runs (`expireBetaRoleWorkflows`);
 *   - before week 3 locks, the Whisperer runs an ambush (`previewBetaAmbush` → `executeBetaAmbush`);
 *   - for week 5 the commissioner turns weekly-update auto-post off, then back on.
 *
 * The league: 6 managers (a legal Zombie size, 4–N even), harness seed 7, Whisperer `user-1`, and the
 * league's scoring set to 70% of the default points. At the default points every team scores 115–185 a
 * week, so every score-band award is a bomb (≥120) and the knife/axe/bow/gun bands never appear; at 70%
 * weekly scores sit around 80–145 and every band is reached. With this setup the horde takes over in
 * week 12 and the league plays on to week 18.
 *
 * The clock: week N's kickoff is (season start + 2 days) + (N-1) weeks, stored as the NFL `SportsGame`
 * rows the lock and combat clocks read (`source: 'api_sports'`, `seasonType: 'regular'`, team `SIM`, the
 * harness's player team). Each week resolves on a clock pinned four days after its kickoff; the ambush
 * runs five days after week 2's kickoff, two days before week 3's.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', async () => {
  const { inMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  return { prisma: inMemoryPrisma.client, default: inMemoryPrisma.client }
})
vi.mock('@/lib/events', () => ({
  getPlatformEvents: () => ({
    emit: async () => undefined,
    emitInTx: async (_tx: unknown, _type: string, args: { idempotencyKey?: string }) => ({ eventId: args.idempotencyKey ?? 'sim-event' }),
  }),
  EVENT: new Proxy({}, { get: (_t, key) => String(key) }),
}))

import { inMemoryPrisma } from '../helpers/inMemoryPrisma'
import { runRedraftFullSeasonSimulation, type FullSeasonSimResult, type SimHookContext } from '../helpers/redraftFullSeasonHarness'
import { createZombieLeague } from '@/lib/zombie/setupEngine'
import { ensureZombieSeasonActivated } from '@/lib/zombie/activateNativeZombieLeague'
import { expireBetaRoleWorkflows, respondBetaRoleWorkflow } from '@/lib/zombie/beta2025RoleWorkflows'
import { executeBetaAmbush, previewBetaAmbush } from '@/lib/zombie/beta2025Ambush'
import { getZombieWeekReadiness } from '@/lib/zombie/matchupCompletion'
import { getZombieLeagueConfig } from '@/lib/zombie/ZombieLeagueConfig'
import { runWeeklyResolution } from '@/lib/zombie/weeklyResolutionEngine'
import { getZombieSeasonSchedule } from '@/lib/zombie/zombieSeasonSchedule'
import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'

type Row = Record<string, any>

const DAY_MS = 86_400_000
const TEAM_COUNT = 6
const SEED = 7
const WHISPERER = 'user-1'
const SCORING_SCALE = 0.7
const AMBUSH_WEEK = 3
const QUIET_WEEK = 5
const SEASON_WEEKS = getZombieSeasonSchedule('NFL').totalWeeks

/** The 2025 rules, written out here rather than imported, so the test is not checking the code against itself. */
const WEAPON_POINTS: Record<string, number> = { weapon_knife: 4, weapon_axe: 6, weapon_bow: 8, weapon_gun: 10 }
function weaponForScore(score: number): string | null {
  if (score >= 120) return 'weapon_bomb'
  if (score >= 115) return 'weapon_gun'
  if (score >= 110) return 'weapon_bow'
  if (score >= 105) return 'weapon_axe'
  if (score >= 100) return 'weapon_knife'
  return null
}
const isSurvivorRole = (status: string) => ['survivor', 'revived', 'revived survivor'].includes(status.trim().toLowerCase())

type WeekLog = {
  week: number
  at: Date
  readiness: Row
  run: Row
  /** State right before the week's resolution: what the scorer saw. */
  before: { z: Row; teams: Row[]; items: Row[] }
  /** State right after it. */
  after: { z: Row; teams: Row[]; items: Row[]; resolution: Row; matchups: Row[]; season: Row }
}

type AmbushLog = {
  preview: Awaited<ReturnType<typeof previewBetaAmbush>>
  result: Awaited<ReturnType<typeof executeBetaAmbush>>
  pairsBefore: string[]
  pairsRequested: string[]
  rowIdsBefore: string[]
  recordBefore: Row
  victimRedraftId: string
  whispererRedraftId: string
}

const pairKey = (a: string, b: string) => [a, b].sort().join(' vs ')
const clone = <T,>(value: T): T => structuredClone(value)

let result: FullSeasonSimResult
let zid = ''
const weekLogs: WeekLog[] = []
let ambush: AmbushLog | null = null
let activation: Row | null = null
const offerAnswers: Array<{ userId: string; decision: string }> = []

const table = (name: string) => inMemoryPrisma.table(name)
const genericOf = (redraftRosterId: string) => table('roster').find((r) => r.redraftRosterId === redraftRosterId)!.id as string
const log = (week: number) => weekLogs.find((l) => l.week === week)!
const takeoverWeek = () => table('zombieLeague').find((z) => z.id === zid)!.hordeTakeoverWeek as number | null

describe('Zombie League: a whole NFL season through the real engines', () => {
  beforeAll(async () => {
    const p = inMemoryPrisma.client
    let kickoff1 = 0
    const kickoff = (week: number) => new Date(kickoff1 + (week - 1) * 7 * DAY_MS)
    const pin = (at: Date) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(at)
    }

    const beforeSeason = async (ctx: SimHookContext) => {
      kickoff1 = Date.now() + 2 * DAY_MS
      // Registered managers: the Whisperer draw only offers the role to a seat with an AllFantasy account.
      for (let i = 1; i <= TEAM_COUNT; i++) {
        await p.appUser.create({ data: { id: `user-${i}`, username: `manager${i}`, displayName: `Manager ${i}` } })
      }
      // The NFL schedule the lock clock (buildWeekKickoffMap) and the combat clock (trustedZombieWeekStart) read.
      for (let week = 1; week <= SEASON_WEEKS; week++) {
        await p.sportsGame.create({
          data: {
            sport: 'NFL', source: 'api_sports', season: ctx.seasonYear, seasonType: 'regular', week, homeTeam: 'SIM', awayTeam: 'SIM2',
            startTime: kickoff(week), status: 'scheduled', externalId: `sim-${week}`, fetchedAt: new Date(), expiresAt: new Date(Date.UTC(2100, 0, 1)),
          },
        })
      }
      // The commissioner's scoring: 70% of every default category's points (see the header).
      const league = table('league').find((l) => l.id === ctx.leagueId)!
      const rules = resolveLeagueScoringRules(league as never)!
      const categoryPoints = Object.fromEntries(
        rules.categories.map((c) => [c.key, Math.round(((rules.overrides as Row)[c.key] ?? c.defaultPoints) * SCORING_SCALE * 1000) / 1000]),
      )
      await p.league.update({ where: { id: ctx.leagueId }, data: { settings: { ...league.settings, sportConfig: { ...(league.settings.sportConfig ?? {}), categoryPoints } } } })

      const z = await createZombieLeague({ leagueId: ctx.leagueId, sport: 'NFL', season: ctx.seasonYear, teamCount: TEAM_COUNT, name: 'Sim Horde', experienceMode: 'enhanced', isPaid: false })
      zid = z.id
      activation = await ensureZombieSeasonActivated({ leagueId: ctx.leagueId, redraftSeasonId: ctx.seasonId })
      for (let guard = 0; guard < TEAM_COUNT; guard++) {
        const offer = table('zombieRoleWorkflow').find((w) => w.zombieLeagueId === zid && w.kind === 'initial_offer')!
        if (offer.status !== 'pending') break
        // Read before answering: the workflow row moves on to the next manager in place.
        const actor = offer.actorUserId as string
        const decision = actor === WHISPERER ? 'accept' : 'decline'
        await respondBetaRoleWorkflow(ctx.leagueId, offer.id, actor, decision, (offer.state as Row).index ?? 0)
        offerAnswers.push({ userId: actor, decision })
        if (decision === 'accept') break
      }
    }

    const runAmbush = async (ctx: SimHookContext) => {
      pin(new Date(kickoff(AMBUSH_WEEK - 1).getTime() + 5 * DAY_MS))
      try {
        const preview = await previewBetaAmbush(ctx.leagueId, WHISPERER)
        const whispererRedraftId = table('redraftRoster').find((r) => r.seasonId === ctx.seasonId && r.ownerId === WHISPERER)!.id as string
        const own = preview.matches.find((m) => m.homeRosterId === whispererRedraftId || m.awayRosterId === whispererRedraftId)!
        const opponent = own.homeRosterId === whispererRedraftId ? own.awayRosterId : own.homeRosterId
        // The victim: a Survivor from another game, so the Whisperer swaps its opponent for them.
        const statusOf = (redraftId: string) => table('zombieLeagueTeam').find((t) => t.rosterId === genericOf(redraftId))!.status as string
        const other = preview.matches.find((m) => m.id !== own.id && (statusOf(m.homeRosterId) === 'Survivor' || statusOf(m.awayRosterId) === 'Survivor'))!
        const victim = statusOf(other.homeRosterId) === 'Survivor' ? other.homeRosterId : other.awayRosterId
        const leftover = victim === other.homeRosterId ? other.awayRosterId : other.homeRosterId
        const pairs = preview.matches.map((m) => {
          if (m.id === own.id) return { homeRosterId: whispererRedraftId, awayRosterId: victim }
          if (m.id === other.id) return { homeRosterId: opponent, awayRosterId: leftover }
          return { homeRosterId: m.homeRosterId, awayRosterId: m.awayRosterId }
        })
        const recordBefore = clone(table('whispererRecord').find((r) => r.zombieLeagueId === zid)!)
        // Copied now: the ambush rewrites these rows in place.
        const rowsBefore = clone(table('redraftMatchup').filter((m) => m.seasonId === ctx.seasonId && m.week === AMBUSH_WEEK && m.awayRosterId))
        const request = {
          leagueId: ctx.leagueId, userId: WHISPERER, week: preview.week, requestId: 'sim-ambush-week-3-request',
          previewHash: preview.previewHash, pairs,
        }
        await expect(executeBetaAmbush({ ...request, userId: 'user-2' })).rejects.toThrow('Only the current Whisperer')
        await expect(executeBetaAmbush({ ...request, pairs: [pairs[1]!, ...pairs.slice(1)] })).rejects.toThrow('exactly once')
        // A preview is not authorization to change a starter after kickoff.
        const previewTime = Date.now()
        vi.setSystemTime(kickoff(AMBUSH_WEEK))
        await expect(executeBetaAmbush(request)).rejects.toThrow('already locked')
        expect(table('redraftMatchup').filter((m) => m.seasonId === ctx.seasonId && m.week === AMBUSH_WEEK && m.awayRosterId)).toEqual(rowsBefore)
        expect(table('whispererRecord').find((r) => r.zombieLeagueId === zid)).toEqual(recordBefore)
        vi.setSystemTime(previewTime)
        const executed = await executeBetaAmbush(request)
        await expect(executeBetaAmbush(request)).resolves.toMatchObject({ repeated: true, actionId: executed.actionId })
        ambush = {
          preview, result: executed, recordBefore, victimRedraftId: victim, whispererRedraftId,
          pairsBefore: rowsBefore.map((m) => pairKey(m.homeRosterId, m.awayRosterId)).sort(),
          pairsRequested: pairs.map((x) => pairKey(x.homeRosterId, x.awayRosterId)).sort(),
          rowIdsBefore: rowsBefore.map((m) => m.id as string).sort(),
        }
      } finally {
        vi.useRealTimers()
      }
    }

    const afterRegularWeek = async (ctx: SimHookContext & { week: number }) => {
      const at = new Date(kickoff(ctx.week).getTime() + 4 * DAY_MS)
      pin(at)
      try {
        const z = table('zombieLeague').find((r) => r.id === zid)!
        // What score-sync does for an active Zombie league.
        const week = Math.max(1, z.currentWeek || 1)
        const readiness = await getZombieWeekReadiness(ctx.leagueId, week, z.season)
        if (week === QUIET_WEEK) await p.zombieLeague.update({ where: { id: zid }, data: { weeklyUpdateAutoPost: false } })
        const before = {
          z: clone(table('zombieLeague').find((r) => r.id === zid)!),
          teams: clone(table('zombieLeagueTeam').filter((t) => t.zombieLeagueId === zid)),
          items: clone(table('zombieTeamItem').filter((i) => i.zombieLeagueId === zid)),
        }
        const cfg = await getZombieLeagueConfig(ctx.leagueId)
        const run = await runWeeklyResolution(zid, week, {
          force: Boolean(cfg?.statCorrectionReversal),
          reason: cfg?.statCorrectionReversal ? 'stat_correction' : undefined,
        })
        if (week === QUIET_WEEK) await p.zombieLeague.update({ where: { id: zid }, data: { weeklyUpdateAutoPost: true } })
        await expireBetaRoleWorkflows()
        weekLogs.push({
          week: ctx.week,
          at,
          readiness: clone(readiness) as Row,
          run: clone(run) as Row,
          before,
          after: {
            z: clone(table('zombieLeague').find((r) => r.id === zid)!),
            teams: clone(table('zombieLeagueTeam').filter((t) => t.zombieLeagueId === zid)),
            items: clone(table('zombieTeamItem').filter((i) => i.zombieLeagueId === zid)),
            resolution: clone(table('zombieWeeklyResolution').find((r) => r.zombieLeagueId === zid && r.week === week)!),
            matchups: clone(table('redraftMatchup').filter((m) => m.seasonId === ctx.seasonId && m.week === ctx.week)),
            season: clone(table('redraftSeason').find((s) => s.id === ctx.seasonId)!),
          },
        })
      } finally {
        vi.useRealTimers()
      }
      if (ctx.week === AMBUSH_WEEK - 1) await runAmbush(ctx)
    }

    result = await runRedraftFullSeasonSimulation(inMemoryPrisma, {
      sport: 'NFL', teamCount: TEAM_COUNT, seed: SEED, leagueVariant: 'zombie',
      noPlayoffs: true, seasonWeeks: SEASON_WEEKS, beforeSeason, afterRegularWeek,
    })
  }, 600_000)

  afterAll(() => {
    vi.useRealTimers()
  })

  it('activates after the draft: a team row per roster, the Whisperer by accepted offer, status active from week 1', () => {
    expect(activation).toMatchObject({ ok: true, activated: true, whispererPicked: false, zombieLeagueId: zid })
    const teams = weekLogs[0]!.before.teams
    expect(teams.map((t) => t.rosterId).sort()).toEqual(table('roster').map((r) => r.id).sort())
    // The offer ran in order until the chosen seat accepted: everyone before it declined.
    expect(offerAnswers.at(-1)).toEqual({ userId: WHISPERER, decision: 'accept' })
    expect(offerAnswers.slice(0, -1).every((a) => a.decision === 'decline' && a.userId !== WHISPERER)).toBe(true)
    const offer = table('zombieRoleWorkflow').find((w) => w.zombieLeagueId === zid && w.kind === 'initial_offer')!
    expect(offer.status).toBe('complete')
    const whispererGeneric = table('roster').find((r) => r.platformUserId === WHISPERER)!.id
    expect(teams.filter((t) => t.status === 'Whisperer').map((t) => t.rosterId)).toEqual([whispererGeneric])
    expect(teams.filter((t) => t.status === 'Survivor')).toHaveLength(TEAM_COUNT - 1)
    const z = weekLogs[0]!.before.z
    expect(z).toMatchObject({ status: 'active', currentWeek: 1, totalWeeks: SEASON_WEEKS, season: result.seasonYear, whispererAmbushCount: 2 })
    expect(table('whispererRecord').find((r) => r.zombieLeagueId === zid)).toMatchObject({ userId: WHISPERER, ambushesGranted: 2 })
  })

  it('has no fantasy playoffs: every week of the Zombie calendar is a regular week and nothing is played after it', () => {
    const schedule = getZombieSeasonSchedule('NFL')
    expect(schedule.hasPlayoffs).toBe(false)
    expect(SEASON_WEEKS).toBe(18)
    // The season the draft leaves behind for a Zombie league (finalizeDraftToRedraftSeason): playoffs one past the last week.
    const season = table('redraftSeason').find((s) => s.id === result.seasonId)!
    expect(season.totalWeeks).toBe(SEASON_WEEKS)
    expect(season.playoffStartWeek).toBe(SEASON_WEEKS + 1)
    const weeks = [...new Set(result.schedule.map((m) => m.week as number))].sort((a, b) => a - b)
    expect(weeks).toEqual(Array.from({ length: SEASON_WEEKS }, (_, i) => i + 1))
    expect(result.schedule.every((m) => m.type === 'regular')).toBe(true)
    expect(table('redraftPlayoffBracket')).toHaveLength(0)
    expect(table('redraftPlayoffRound')).toHaveLength(0)
    expect(table('redraftPlayoffMatchup')).toHaveLength(0)
  })

  it('resolves every week in order and advances currentWeek, then completes the league at the last week', async () => {
    expect(weekLogs.map((l) => l.week)).toEqual(Array.from({ length: SEASON_WEEKS }, (_, i) => i + 1))
    for (const l of weekLogs) {
      expect(l.before.z.currentWeek, `week ${l.week} resolves the league's current week`).toBe(l.week)
      expect(l.readiness, `week ${l.week} readiness`).toMatchObject({ ready: true })
      expect(l.run.skipped, `week ${l.week}: ${l.run.reason}`).toBeFalsy()
      expect(l.after.resolution.status).toBe('complete')
      expect(l.after.matchups.filter((m) => m.awayRosterId).every((m) => m.status === 'final')).toBe(true)
      const next = Math.min(l.week + 1, SEASON_WEEKS)
      expect(l.after.z.currentWeek).toBe(next)
      expect(l.after.z.status).toBe(l.week === SEASON_WEEKS ? 'complete' : 'active')
      expect(l.after.season.currentWeek).toBe(next)
    }
    // Past the last week there is nothing to wait for: score-sync's close path, not a playoff week.
    const z = table('zombieLeague').find((r) => r.id === zid)!
    const after = await getZombieWeekReadiness(result.leagueId, SEASON_WEEKS + 1, z.season)
    expect(after).toMatchObject({ ready: false, reason: 'NO_SCHEDULED_MATCHUPS', lastScheduledWeek: SEASON_WEEKS })
  })

  it('leaves sealed weeks and their effects unchanged on an ordinary retry and an unchanged correction', async () => {
    const effects = () => clone([
      'zombieWeeklyResolution', 'zombieWeeklyWinnings', 'zombieLeagueTeam', 'zombieTeamItem',
      'zombieInfectionEvent', 'zombieBashingEvent', 'zombieMaulingEvent', 'zombieRoleWorkflow',
      'zombieAmbushAction', 'whispererRecord', 'zombieInfectionLog', 'leagueChatMessage',
      'zombieAnnouncement', 'zombieCommissionerNotification', 'zombieAuditEntry', 'zombieLeague', 'redraftSeason',
    ].map(name => table(name)))
    const before = effects()
    for (const week of [3, 12, 13]) {
      const retry = await runWeeklyResolution(zid, week)
      expect(retry.resolution?.status).toBe('complete')
      const checked = await runWeeklyResolution(zid, week, { force: true, reason: 'stat_correction' })
      expect(checked.skipped).toBeFalsy()
      expect(checked.resolution?.status).toBe('complete')
    }
    // Simulate a stale first read. By the time the item lock is acquired,
    // the other resolver's completion is visible.
    const reads = vi.spyOn(inMemoryPrisma.client.zombieWeeklyResolution, 'findUnique').mockResolvedValueOnce(null)
    try {
      await expect(runWeeklyResolution(zid, AMBUSH_WEEK)).resolves.toMatchObject({
        skipped: true, reason: 'week_already_claimed',
      })
    } finally {
      reads.mockRestore()
    }
    expect(effects()).toEqual(before)
  })

  it('infects every Survivor who loses to a Zombie or the Whisperer, nobody else, and statuses carry from week to week', () => {
    let infections = 0
    const takeover = takeoverWeek() ?? Infinity // no takeover: every week is a pre-takeover week (the horde test fails on its own)
    for (const l of weekLogs) {
      const snapshot = l.after.resolution.settlementSnapshot as Row | null
      if (l.week > takeover) {
        // After the takeover a week is played and closed, but nobody is left to infect and nothing settles.
        expect(snapshot, `week ${l.week}`).toBeNull()
        expect(l.after.teams.map((t) => t.status)).toEqual(l.before.teams.map((t) => t.status))
        expect(table('zombieInfectionLog').filter((r) => r.zombieLeagueId === zid && r.week === l.week)).toHaveLength(0)
        continue
      }
      expect(snapshot, `week ${l.week} settlement snapshot`).not.toBeNull()
      const pre = new Map<string, string>((snapshot!.teams as Row[]).map((t) => [t.rosterId, t.status]))
      // The snapshot is the start-of-week roster of roles.
      expect(new Map(l.before.teams.map((t) => [t.rosterId, t.status]))).toEqual(pre)
      const post = new Map<string, string>(l.after.teams.map((t) => [t.rosterId, t.status]))
      const revived = new Set<string>((l.after.resolution.itemEvents as Row | null)?.revivedRosterIds ?? [])
      const expectedInfected = new Set<string>()
      for (const m of l.after.matchups) {
        if (!m.awayRosterId || m.homeScore === m.awayScore) continue
        const [win, lose] = m.homeScore > m.awayScore ? [m.homeRosterId, m.awayRosterId] : [m.awayRosterId, m.homeRosterId]
        const winner = genericOf(win)
        const loser = genericOf(lose)
        if (isSurvivorRole(pre.get(loser)!) && ['Zombie', 'Whisperer'].includes(pre.get(winner)!)) expectedInfected.add(loser)
      }
      const infected = [...post].filter(([id, s]) => s === 'Zombie' && pre.get(id) !== 'Zombie').map(([id]) => id).sort()
      expect(infected, `week ${l.week} infections`).toEqual([...expectedInfected].sort())
      for (const id of infected) expect(l.after.teams.find((t) => t.rosterId === id)!.weekBecameZombie).toBe(l.week)
      const logged = table('zombieInfectionLog').filter((r) => r.zombieLeagueId === zid && r.week === l.week).map((r) => r.survivorRosterId).sort()
      expect(logged, `week ${l.week} infection log`).toEqual(infected)
      infections += infected.length
      // Nobody else changes role, except a Zombie revived at week's end with two serums.
      for (const [id, s] of post) {
        if (expectedInfected.has(id)) continue
        if (revived.has(id)) expect(s).not.toBe('Zombie')
        else expect(s, `week ${l.week} ${id}`).toBe(pre.get(id))
      }
      const next = weekLogs.find((n) => n.week === l.week + 1)
      if (next) expect(new Map(next.before.teams.map((t) => [t.rosterId, t.status])), `week ${l.week} → ${l.week + 1}`).toEqual(post)
    }
    expect(infections).toBeGreaterThanOrEqual(TEAM_COUNT - 1)
  })

  it('awards each team a weapon for its score band and a serum to the weekly high score', () => {
    const takeover = takeoverWeek() ?? Infinity // no takeover: every week is a pre-takeover week (the horde test fails on its own)
    const bands = new Set<string>()
    for (const l of weekLogs.filter((x) => x.week <= takeover)) {
      const snapshot = l.after.resolution.settlementSnapshot as Row
      expect(snapshot.itemsPolicy).toBe('beta_2025')
      expect(snapshot.itemWeaponsEnabled).toBe(true)
      const sides = (snapshot.itemMatchups as Row[]).flatMap((m) => [
        { rosterId: m.homeRosterId as string, base: m.homeBaseScore as number },
        { rosterId: m.awayRosterId as string, base: m.awayBaseScore as number },
      ])
      expect(sides).toHaveLength(TEAM_COUNT)
      const awarded = (reason: string) => l.after.items.filter((i) => i.acquiredAtWeek === l.week && i.acquiredReason === reason)
      const bandAwards = awarded('score_band')
      for (const side of sides) {
        const expected = weaponForScore(side.base)
        const got = bandAwards.filter((i) => i.awardKey === `item2025:${zid}:${l.week}:score_band:${side.rosterId}`)
        expect(got.map((i) => i.itemType), `week ${l.week} ${side.rosterId} base ${side.base}`).toEqual(expected ? [expected] : [])
        if (expected) {
          bands.add(expected)
          expect(got[0]!.activatesAtWeek).toBe(l.week + 1)
        }
      }
      expect(bandAwards).toHaveLength(sides.filter((s) => weaponForScore(s.base)).length)
      if (l.week === takeover) continue // the takeover week's serum rule is the horde test's
      const high = Math.max(...sides.map((s) => s.base))
      const serums = awarded('weekly_high_score')
      expect(serums.map((i) => i.itemType).every((t) => t === 'serum')).toBe(true)
      expect(serums.map((i) => i.awardKey).sort(), `week ${l.week} high score ${high}`).toEqual(
        sides.filter((s) => s.base === high).map((s) => `item2025:${zid}:${l.week}:weekly_high_score:${s.rosterId}`).sort(),
      )
    }
    // At 70% scoring the season reaches every band.
    expect([...bands].sort()).toEqual(['weapon_axe', 'weapon_bomb', 'weapon_bow', 'weapon_gun', 'weapon_knife'])
  })

  it('counts only the two best weapons toward the bonus, and a Zombie never wields one', () => {
    let capped = 0
    let zombiesArmed = 0
    for (const l of weekLogs) {
      for (const m of l.after.matchups) {
        const receipt = (m.lineupSnapshots as Row | null)?.zombieItems
        if (!m.awayRosterId || !receipt) continue
        for (const side of ['home', 'away'] as const) {
          const generic = genericOf(side === 'home' ? m.homeRosterId : m.awayRosterId)
          const team = l.before.teams.find((t) => t.rosterId === generic)!
          // What the team held going into the week (awards made at a week's end are ready the week after).
          const held = l.before.items
            .filter((i) => i.teamStatusId === team.id && !i.isUsed && !i.isExpired && i.activationState === 'ready' && (i.activatesAtWeek == null || i.activatesAtWeek <= l.week) && WEAPON_POINTS[i.itemType])
            .sort((a, b) => WEAPON_POINTS[b.itemType]! - WEAPON_POINTS[a.itemType]! || String(a.id).localeCompare(String(b.id)))
          const bonus = receipt[side] as Row
          const base = receipt[`${side}BaseScore`] as number
          expect(bonus.role).toBe(team.status === 'Whisperer' ? 'Whisperer' : team.status === 'Zombie' ? 'Zombie' : 'Survivor')
          if (team.status === 'Zombie') {
            if (held.length) zombiesArmed++
            expect(bonus.weaponIds, `week ${l.week}: a Zombie's weapons give nothing`).toEqual([])
            expect(bonus.weaponBonus).toBe(0)
          } else {
            const top = held.slice(0, 2)
            if (held.length >= 3) capped++
            expect(bonus.weaponIds, `week ${l.week} ${generic} holds ${held.map((i) => i.itemType)}`).toEqual(top.map((i) => i.id))
            expect(bonus.weaponBonus).toBe(top.reduce((n, i) => n + WEAPON_POINTS[i.itemType]!, 0))
          }
          // The bonus is on top of the player points, and is the whole difference.
          expect(Math.round((m[`${side}Score`] - base) * 100) / 100).toBe(bonus.bonus)
        }
      }
    }
    // Both rules were actually exercised, not vacuously true.
    expect(capped).toBeGreaterThan(0)
    expect(zombiesArmed).toBeGreaterThan(0)
  })

  it('writes the weekly winnings ledger for every decided game up to the takeover, and the team totals are the ledger', () => {
    const takeover = takeoverWeek() ?? Infinity // no takeover: every week is a pre-takeover week (the horde test fails on its own)
    for (const l of weekLogs) {
      const rows = table('zombieWeeklyWinnings').filter((r) => r.zombieLeagueId === zid && r.week === l.week)
      if (l.week > takeover) {
        // isAfterHordeTakeover: the engine skips settlement once the horde has won, so no money moves.
        expect(rows, `week ${l.week} after the takeover`).toEqual([])
        continue
      }
      const played = l.after.matchups.filter((m) => m.awayRosterId && m.status === 'final').flatMap((m) => [genericOf(m.homeRosterId), genericOf(m.awayRosterId)])
      expect(rows.map((r) => r.rosterId).sort(), `week ${l.week} ledger`).toEqual(played.sort())
      expect(rows.every((r) => r.source === 'weekly_settlement_2025')).toBe(true)
      // Money is only created by a Survivor's win ($2 / $4 / $6 against a Survivor / Zombie / Whisperer);
      // every other movement is a transfer, so the week's ledger sums to the Survivor bank.
      const pre = new Map<string, string>(((l.after.resolution.settlementSnapshot as Row).teams as Row[]).map((t) => [t.rosterId, t.status]))
      let bank = 0
      for (const m of l.after.matchups) {
        if (!m.awayRosterId || m.homeScore === m.awayScore) continue
        const [win, lose] = m.homeScore > m.awayScore ? [m.homeRosterId, m.awayRosterId] : [m.awayRosterId, m.homeRosterId]
        if (!isSurvivorRole(pre.get(genericOf(win))!)) continue
        const loser = pre.get(genericOf(lose))!
        bank += isSurvivorRole(loser) ? 2 : loser === 'Zombie' ? 4 : 6
      }
      expect(Math.round(rows.reduce((n, r) => n + r.amount, 0) * 100) / 100, `week ${l.week} bank`).toBe(bank)
    }
    for (const team of table('zombieLeagueTeam').filter((t) => t.zombieLeagueId === zid)) {
      const ledger = table('zombieWeeklyWinnings').filter((r) => r.zombieLeagueId === zid && r.rosterId === team.rosterId)
      expect(team.totalWinnings).toBeCloseTo(ledger.reduce((n, r) => n + r.amount, 0), 2)
    }
  })

  it('posts the weekly update to league chat after each resolved week, and holds it as a draft when auto-post is off', () => {
    for (const l of weekLogs) {
      const ann = table('zombieAnnouncement').find((a) => a.idempotencyKey === `zombie-weekly:${zid}:${l.week}`)
      expect(ann, `week ${l.week} weekly update`).toBeDefined()
      expect(ann!.type).toBe('weekly_update')
      const chat = table('leagueChatMessage').filter((c) => c.zombieWeeklyAnnouncementId === ann!.id)
      if (l.week === QUIET_WEEK) {
        expect(ann!.isPosted).toBe(false)
        expect(chat).toHaveLength(0)
        expect(table('zombieCommissionerNotification').some((n) => n.type === 'weekly_resolution_complete' && n.week === l.week && n.requiresAction)).toBe(true)
      } else {
        expect(ann!.isPosted, `week ${l.week} posted`).toBe(true)
        expect(chat).toHaveLength(1)
        expect(chat[0]).toMatchObject({ leagueId: result.leagueId, type: 'host_announcement' })
        expect(chat[0]!.metadata).toMatchObject({ zombieWeeklyUpdate: true, week: l.week })
        expect(chat[0]!.message).toContain(`WEEK ${l.week}`)
      }
    }
  })

  it("an ambush before week 3 locks rewrites that week's games, spends one ambush, and leaves the audit rows and chat notice", () => {
    const a = ambush!
    expect(a).not.toBeNull()
    expect(a.preview.week).toBe(AMBUSH_WEEK)
    expect(a.preview.remaining).toBe(2)
    expect(a.preview.matches.every((m) => !m.locked)).toBe(true)
    expect(a.result).toMatchObject({ week: AMBUSH_WEEK, repeated: false, scoreRefreshPending: false })
    // The week as it was drawn, and as it was played.
    const original = result.schedule.filter((m) => m.week === AMBUSH_WEEK && m.awayRosterId).map((m) => pairKey(m.homeRosterId, m.awayRosterId)).sort()
    expect(a.pairsBefore).toEqual(original)
    expect(a.pairsRequested).not.toEqual(original)
    const played = log(AMBUSH_WEEK).after.matchups.filter((m) => m.awayRosterId)
    expect(played.map((m) => pairKey(m.homeRosterId, m.awayRosterId)).sort()).toEqual(a.pairsRequested)
    expect(played.map((m) => m.id).sort()).toEqual(a.rowIdsBefore)
    expect(played.map((m) => pairKey(m.homeRosterId, m.awayRosterId))).toContain(pairKey(a.whispererRedraftId, a.victimRedraftId))
    // The resolution settled the rewritten games, not the drawn ones.
    const settled = ((log(AMBUSH_WEEK).after.resolution.settlementSnapshot as Row).itemMatchups as Row[]).map((m) => pairKey(m.homeRosterId, m.awayRosterId)).sort()
    expect(settled).toEqual(a.pairsRequested.map((k) => { const [x, y] = k.split(' vs '); return pairKey(genericOf(x!), genericOf(y!)) }).sort())
    // One ambush spent.
    expect(a.recordBefore).toMatchObject({ ambushesRemaining: 2, ambushesUsed: 0 })
    expect(table('whispererRecord').find((r) => r.zombieLeagueId === zid)).toMatchObject({ ambushesGranted: 2, ambushesRemaining: 1, ambushesUsed: 1 })
    const team = table('zombieLeagueTeam').find((t) => t.rosterId === genericOf(a.whispererRedraftId))!
    expect(team).toMatchObject({ ambushesRemaining: 1, ambushesUsed: 1 })
    // The audit trail and the chat notice.
    const actionId = a.result.actionId
    expect(table('zombieAmbushAction').filter((r) => r.zombieLeagueId === zid)).toEqual([
      expect.objectContaining({ id: actionId, week: AMBUSH_WEEK, whispererUserId: WHISPERER, status: 'executed', ambushType: 'full_remap_2025' }),
    ])
    const audit = table('zombieAuditLog').filter((r) => r.zombieLeagueId === zid && r.eventType === 'ambush_use')
    expect(audit).toHaveLength(1)
    expect(audit[0]!.metadata).toMatchObject({ actionId, week: AMBUSH_WEEK, whispererUserId: WHISPERER, remaining: 1 })
    expect(table('zombieAuditEntry').filter((r) => r.zombieLeagueId === zid && r.category === 'ambush_use')).toEqual([
      expect.objectContaining({ week: AMBUSH_WEEK, action: 'AMBUSH_SCHEDULE_REWRITE', actorUserId: WHISPERER, actorRole: 'whisperer' }),
    ])
    const notices = table('leagueChatMessage').filter((c) => c.metadata?.zombieAmbush === true && c.metadata.week === AMBUSH_WEEK)
    expect(notices).toHaveLength(1)
    const notice = notices[0]
    expect(notice!.id).toBe(`${actionId}:notice`)
    expect(notice).toMatchObject({ leagueId: result.leagueId, type: 'host_announcement' })
    expect(notice!.metadata).toMatchObject({ zombieAmbush: true, week: AMBUSH_WEEK, sport: 'NFL' })
  })

  it('horde takeover: once every Survivor is turned the week is recorded, play goes on, and no serum is won from that week', () => {
    const takeover = takeoverWeek()
    expect(takeover).not.toBeNull()
    expect(takeover!).toBeLessThan(SEASON_WEEKS)
    const at = log(takeover!)
    // The first week that ends with no Survivor left.
    for (const l of weekLogs) {
      const allTurned = l.after.teams.every((t) => t.status === 'Zombie' || t.status === 'Whisperer')
      if (l.week < takeover!) {
        expect(allTurned, `week ${l.week}`).toBe(false)
        expect(l.after.z.hordeTakeoverWeek).toBeNull()
      } else {
        expect(allTurned, `week ${l.week}`).toBe(true)
        expect(l.after.z.hordeTakeoverWeek).toBe(takeover)
      }
    }
    expect(table('zombieAnnouncement').filter((a) => a.zombieLeagueId === zid && a.type === 'horde_takeover').map((a) => a.week)).toEqual([takeover])
    // Play goes on: every later week is scored, final and resolved.
    const later = weekLogs.filter((l) => l.week > takeover!)
    expect(later.length).toBeGreaterThan(0)
    for (const l of later) {
      expect(l.after.resolution.status).toBe('complete')
      for (const m of l.after.matchups.filter((x) => x.awayRosterId)) {
        expect(m.status).toBe('final')
        expect(m.homeScore + m.awayScore).toBeGreaterThan(0)
      }
    }
    // After it the Zombie layer stands down: no item receipt on the scores, no settlement.
    for (const l of later) {
      expect(l.after.resolution.settlementSnapshot).toBeNull()
      for (const m of l.after.matchups.filter((x) => x.awayRosterId)) expect((m.lineupSnapshots as Row | null)?.zombieItems, `week ${l.week}`).toBeUndefined()
    }
    // No serum from the takeover week on: not for the high score, not for combat, not as loot.
    expect((at.after.resolution.itemEvents as Row).serumAwardsOpen).toBe(false)
    for (const l of weekLogs.filter((x) => x.week >= takeover!)) {
      const won = l.after.items.filter((i) => String(i.itemType).includes('serum') && i.acquiredAtWeek === l.week)
      expect(won, `week ${l.week} serums won`).toEqual([])
      expect((l.after.resolution.serumAwards as Row[] | null) ?? []).toEqual([])
      const lootedSerums = l.after.items.filter((i) => String(i.itemType).includes('serum') && i.acquiredReason === `loot_week_${l.week}`)
      expect(lootedSerums, `week ${l.week} serums looted`).toEqual([])
    }
    // Before it, the weekly high score always won one (so the rule above is a change, not a constant).
    for (const l of weekLogs.filter((x) => x.week < takeover!)) {
      expect(((l.after.resolution.serumAwards as Row[] | null) ?? []).some((s) => s.reason === 'weekly_high_score'), `week ${l.week}`).toBe(true)
    }
  })
})
