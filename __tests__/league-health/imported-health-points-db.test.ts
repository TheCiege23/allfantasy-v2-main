// @vitest-environment node
/**
 * The weekly health score of an imported league, from its synced rows to the My Leagues badge, in PostgreSQL
 * (lib/league-health/importedHealthPoints.ts). The query that picks the leagues is raw SQL over JSON, enum and time
 * columns, which only a real database can accept or refuse, so this is where each rule in it is held.
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_CREATE_LEAGUE_DB === '1'
if (enabled) {
  for (const name of ['DATABASE_URL', 'DIRECT_URL'] as const) {
    const target = new URL(process.env[name] ?? 'http://invalid')
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
      throw new Error(`${name} must point to the disposable local createleague database`)
    }
  }
}
vi.mock('server-only', () => ({}))

const DAY = 86_400_000
const tag = `health-${randomUUID().slice(0, 8)}`
const ago = (days: number) => new Date(Date.now() - days * DAY)

describe.skipIf(!enabled)('imported leagues get a weekly health score', () => {
  let prisma: typeof import('@/lib/prisma')['prisma']
  let points: typeof import('@/lib/league-health/importedHealthPoints')
  let attach: typeof import('@/lib/core-app/attachLeagueHealth')['attachLeagueHealth']
  let userId = ''

  /** A 12-team league as the Sleeper sync leaves it: `active` of its managers made a waiver move 3 days ago. */
  async function seed(name: string, over: Record<string, unknown> = {}, opts: { active?: number; rosters?: number } = {}) {
    const id = `${tag}-${name}`
    await prisma.league.create({
      data: {
        id, userId, platform: 'sleeper', platformLeagueId: `p-${id}`, name, sport: 'NFL', season: 2026, leagueSize: 12,
        status: 'in_season', lastSyncedAt: ago(0.1), isCommissioner: true, waiverType: 'FAAB', settings: { rule: 'from the host' }, ...over,
      } as never,
    })
    await prisma.leagueTeam.createMany({
      data: Array.from({ length: 12 }, (_, i) => ({
        leagueId: id, externalId: String(i + 1), ownerName: `owner${i + 1}`, teamName: `${name} team ${i + 1}`, platformUserId: `u${i + 1}`,
        claimedByUserId: i === 0 ? userId : null,
      })),
    })
    await prisma.roster.createMany({
      data: Array.from({ length: opts.rosters ?? 12 }, (_, i) => ({
        leagueId: id, platformUserId: `u${i + 1}`,
        playerData: { players: Array.from({ length: 14 }, (_, k) => `${i}-${k}`), starters: Array.from({ length: 9 }, (_, k) => `${i}-${k}`) },
      })),
    })
    await prisma.rosterSnapshot.createMany({
      data: Array.from({ length: 12 }, (_, i) => ({
        leagueId: id, teamId: String(i + 1), sport: 'NFL', season: 2026, weekOrPeriod: 10, rosterPlayers: [{ ownerId: `u${i + 1}` }], lineupPlayers: [], benchPlayers: [],
      })),
    })
    await prisma.decisionOsImportedActivity.createMany({
      data: Array.from({ length: opts.active ?? 12 }, (_, i) => ({
        externalSourceKey: `${id}-move-${i}`, provider: 'sleeper', providerLeagueId: `p-${id}`, afLeagueId: id, activityType: 'waiver',
        providerEventId: `${id}-${i}`, occurredAt: ago(3), normalized: { managerKeys: [`sleeper:u${i + 1}`] },
      })),
    })
    return id
  }
  const settingsOf = async (id: string) => (await prisma.league.findUniqueOrThrow({ where: { id }, select: { settings: true } })).settings as Record<string, any>
  const badge = async (id: string) => {
    const row: { id: string; isCommissioner: boolean; health?: any } = { id, isCommissioner: true }
    await attach([row])
    return row.health
  }
  const run = (id: string) => points.recordImportedHealthPoints({ leagueId: id })

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    points = await import('@/lib/league-health/importedHealthPoints')
    ;({ attachLeagueHealth: attach } = await import('@/lib/core-app/attachLeagueHealth'))
    userId = (await prisma.appUser.create({ data: { email: `${tag}@createleague.invalid`, username: tag } })).id
  }, 60_000)
  afterAll(async () => {
    if (!enabled) return
    await prisma.decisionOsImportedActivity.deleteMany({ where: { externalSourceKey: { startsWith: tag } } })
    await prisma.rosterSnapshot.deleteMany({ where: { leagueId: { startsWith: tag } } })
    await prisma.league.deleteMany({ where: { id: { startsWith: tag } } })
    await prisma.appUser.deleteMany({ where: { username: tag } })
    await prisma.$disconnect()
  })

  it('counts the managers who moved: a busy league scores well, one gone quiet does not', async () => {
    const busy = await seed('busy')
    const quiet = await seed('quiet', {}, { active: 4 })
    expect(await badge(busy)).toBeNull()

    expect(await run(busy)).toMatchObject({ due: 1, scored: 1, withheld: 0, failed: 0 })
    expect(await run(quiet)).toMatchObject({ due: 1, scored: 1 })

    const good = await badge(busy)
    const bad = await badge(quiet)
    expect(good).toMatchObject({ tone: 'good', change: null })
    expect(bad).toMatchObject({ tone: 'bad', change: null })
    expect(good.score - bad.score).toBeGreaterThan(25)
    // The rest of the league's settings are untouched, and nobody was sent anything.
    expect(await settingsOf(busy)).toMatchObject({ rule: 'from the host', health_history: [{ score: good.score, rules: 2 }] })
    expect(await prisma.platformNotification.count({ where: { userId } })).toBe(0)

    // The meter on the league's own page says the same number, and names who it counted.
    const { buildLeagueHealthSummary } = await import('@/lib/league-health/leagueHealthSummary')
    const summary = (await buildLeagueHealthSummary(quiet, userId))!.score as any
    expect(summary.score).toBe(bad.score)
    expect(summary.why.activity[0]).toEqual({ text: '4 of 12 managers active.', tone: 'bad' })
  }, 120_000)

  it('once a week: not again the next day, again after six days', async () => {
    const id = await seed('weekly')
    await run(id)
    expect(await run(id)).toMatchObject({ due: 0, scored: 0 })
    const old = { at: ago(6.5).toISOString(), score: 60, rules: 2 }
    await prisma.league.update({ where: { id }, data: { settings: { health_history: [old] } } })
    expect(await run(id)).toMatchObject({ due: 1, scored: 1 })
    const history = (await settingsOf(id)).health_history
    expect(history).toHaveLength(2)
    expect(await badge(id)).toMatchObject({ change: history[1].score - 60 })
  }, 120_000)

  it('a score saved before managers were counted is dropped, never compared with', async () => {
    const id = await seed('before', { settings: { health_history: [{ at: ago(1).toISOString(), score: 74 }] } }, { active: 4 })
    expect(await badge(id)).toBeNull()
    expect(await run(id)).toMatchObject({ due: 1, scored: 1 })
    expect((await settingsOf(id)).health_history).toHaveLength(1)
    expect(await badge(id)).toMatchObject({ tone: 'bad', change: null })
  }, 120_000)

  it('leaves out what cannot be scored or that nobody would see', async () => {
    const skipped = [
      await seed('finished', { status: 'complete' }),
      await seed('undrafted', { status: 'pre_draft' }),
      await seed('stopped-syncing', { lastSyncedAt: ago(3) }),
      await seed('never-synced', { lastSyncedAt: null }),
      await seed('someone-elses', { isCommissioner: false }),
      await seed('hosted-here', { platform: 'allfantasy', status: 'active' }),
      await seed('no-rosters', {}, { rosters: 0 }),
    ]
    for (const id of skipped) expect([id, (await run(id)).due]).toEqual([id, 0])
    // A co-commissioner by their team, not the league row, does see it.
    const co = await seed('co-run', { isCommissioner: false })
    await prisma.leagueTeam.updateMany({ where: { leagueId: co, externalId: '1' }, data: { isCoCommissioner: true } })
    expect((await run(co)).due).toBe(1)
    // The host's words with a space or a dash, and a league whose host gave no status.
    for (const [name, status] of [['spaced', 'In Season'], ['dashed', 'post-season'], ['unsaid', null]] as const) {
      expect([name, (await run(await seed(name, { status }))).due]).toEqual([name, 1])
    }
  }, 180_000)

  it('a badge goes when the season ends or the sync stops, and odd stored data breaks nothing', async () => {
    const id = await seed('ending')
    await run(id)
    expect(await badge(id)).not.toBeNull()
    await prisma.league.update({ where: { id }, data: { status: 'complete' } })
    expect(await badge(id)).toBeNull()
    await prisma.league.update({ where: { id }, data: { status: 'in_season', lastSyncedAt: ago(4) } })
    expect(await badge(id)).toBeNull()
    for (const settings of [{ health_history: 'text' }, { health_history: { a: 1 } }, { health_history: [] }, [1], 7]) {
      await prisma.league.update({ where: { id }, data: { settings: settings as never, lastSyncedAt: ago(0.1) } })
      expect((await points.dueImportedLeagues({ now: new Date(), limit: 5, leagueId: id })).length).toBe(1)
    }
  }, 120_000)

  it('stops when its time is up, and takes the never-scored first', async () => {
    expect(await points.recordImportedHealthPoints({ budgetMs: 0 })).toMatchObject({ due: 0, ranOut: true })
    const never = await seed('never')
    const last = await seed('last-week', { settings: { health_history: [{ at: ago(8).toISOString(), score: 60, rules: 2 }] } })
    const order = (await points.dueImportedLeagues({ now: new Date(), limit: 500 })).map((l) => l.id)
    expect(order.indexOf(never)).toBeLessThan(order.indexOf(last))
  }, 60_000)
})
