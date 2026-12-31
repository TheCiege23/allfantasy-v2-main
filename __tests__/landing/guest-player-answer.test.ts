/**
 * The front page asks "Is your guy playing tonight?". The injury report alone cannot answer that: a healthy man whose
 * club is off tonight used to come back as "no injury report". The answer is the player page's own.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const db = vi.hoisted(() => ({ findMany: vi.fn() }))
const finder = vi.hoisted(() => ({ resolvePublicPlayer: vi.fn() }))
const pages = vi.hoisted(() => ({ loadPlayerPage: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsPlayer: { findMany: db.findMany } } }))
vi.mock('@/lib/core-app/playerFinder', () => finder)
vi.mock('@/lib/player-page/loadPlayerPage', () => pages)

import { guestPlayerAnswer, type GuestRow } from '@/lib/landing/guestPlayerAnswer'
import { buildPlayerAnswer, type PlayerPageFacts } from '@/lib/player-page/answer'

const NOW = new Date('2027-01-02T20:30:00.000Z')
const row = (over: Partial<GuestRow> = {}): GuestRow => ({ name: 'Marcus Vale', sport: 'NBA', team: 'Boston Celtics', source: 'rolling_insights', externalId: '80', sleeperId: null, ...over })
const game = (at: string) => ({ at, home: true, opponent: 'New York Knicks', week: null, timeSet: true, exhibition: false })
const facts = (over: Partial<PlayerPageFacts> = {}): PlayerPageFacts => ({
  name: 'Marcus Vale',
  sport: 'NBA',
  position: 'PG',
  team: 'Boston Celtics',
  isTeam: false,
  standing: { kind: 'clear', wording: null, reason: { kind: 'none' }, reportedAt: null },
  schedule: { state: 'upcoming', game: game('2027-01-03T00:30:00.000Z'), next: null, week: null },
  hasPlayed: true,
  inThisGame: false,
  projection: null,
  lastPlayedOn: null,
  checkedAt: NOW.toISOString(),
  ...over,
})

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  db.findMany.mockReset().mockResolvedValue([])
  finder.resolvePublicPlayer.mockReset().mockImplementation(async (sport: string, id: string, source: string) => ({ playerReference: `${sport}:${id}`, name: 'Marcus Vale', sport, sleeperId: null, source, externalId: id }))
  pages.loadPlayerPage.mockReset().mockResolvedValue({ facts: facts() })
})

describe('guestPlayerAnswer', () => {
  it("is word for word what the player's own page says", async () => {
    const said = buildPlayerAnswer(facts(), { lang: 'en', timeZone: 'America/New_York', now: NOW, zoneIsTheirs: true })
    expect(await guestPlayerAnswer(row(), { lang: 'en', timeZone: 'America/New_York' })).toEqual({ tone: said.tone, verdict: said.verdict, lines: said.lines })
    expect(said.lines.join(' ')).toContain('7:30 PM')
  })

  it('a healthy man with the night off is "No game tonight", not a clean bill of health', async () => {
    pages.loadPlayerPage.mockResolvedValue({ facts: facts({ schedule: { state: 'none', game: null, next: game('2027-01-04T00:30:00.000Z'), week: null } }) })
    const answer = await guestPlayerAnswer(row(), { lang: 'en', timeZone: 'America/New_York' })
    expect(answer?.verdict).toBe('No game tonight')
    expect(answer?.tone).not.toBe('good')
  })

  it("tells the time in the visitor's zone, and says when it had to use Eastern", async () => {
    const denver = await guestPlayerAnswer(row(), { lang: 'en', timeZone: 'America/Denver' })
    expect(denver?.lines.join(' ')).toContain('5:30 PM')
    expect(denver?.lines.join(' ')).not.toContain('Eastern')
    for (const timeZone of [undefined, '', 'Not/AZone']) {
      const answer = await guestPlayerAnswer(row(), { lang: 'en', timeZone })
      expect(answer?.lines.join(' '), String(timeZone)).toContain('7:30 PM')
      expect(answer?.lines.at(-1), String(timeZone)).toContain('Times are US Eastern')
    }
  })

  it('speaks Spanish to a Spanish reader', async () => {
    expect((await guestPlayerAnswer(row(), { lang: 'es', timeZone: 'America/New_York' }))?.verdict).toMatch(/^Sí/)
  })

  describe('one man, listed by two providers', () => {
    const other = row({ source: 'thesportsdb', externalId: 'tsdb_9' })

    it('is answered from the row that leads to his games', async () => {
      db.findMany.mockResolvedValue([{ source: 'rolling_insights', externalId: '80' }])
      await guestPlayerAnswer(other, { lang: 'en' })
      expect(db.findMany.mock.calls[0]![0].where).toEqual({ sport: 'NBA', source: 'rolling_insights', name: 'Marcus Vale', team: 'Boston Celtics' })
      expect(finder.resolvePublicPlayer).toHaveBeenCalledWith('NBA', '80', 'rolling_insights')
    })

    it.each([
      ['two such men', [{ source: 'rolling_insights', externalId: '80' }, { source: 'rolling_insights', externalId: '81' }]],
      ['no such man', []],
    ])('stays with the row he was found by when there are %s', async (_, found) => {
      db.findMany.mockResolvedValue(found)
      await guestPlayerAnswer(other, { lang: 'en' })
      expect(finder.resolvePublicPlayer).toHaveBeenCalledWith('NBA', 'tsdb_9', 'thesportsdb')
    })

    it('is not looked for without a club to match him by', async () => {
      await guestPlayerAnswer({ ...other, team: null }, { lang: 'en' })
      expect(db.findMany).not.toHaveBeenCalled()
    })
  })

  it('finds a football player by his Sleeper id', async () => {
    await guestPlayerAnswer(row({ sport: 'NFL', source: 'sleeper', externalId: 'sleeper:4866', sleeperId: '4866' }), { lang: 'en' })
    expect(finder.resolvePublicPlayer).toHaveBeenCalledWith('NFL', '4866', 'sleeper')
    expect(await guestPlayerAnswer(row({ sport: 'NFL', sleeperId: null }), { lang: 'en' })).toBeNull()
  })

  it.each(['NCAAB', 'NCAAF', 'SOCCER'])('leaves %s to the injury report: no player page can answer it', async (sport) => {
    expect(await guestPlayerAnswer(row({ sport }), { lang: 'en' })).toBeNull()
    expect(pages.loadPlayerPage).not.toHaveBeenCalled()
  })

  it('has no answer for a man it cannot find', async () => {
    finder.resolvePublicPlayer.mockResolvedValue(null)
    expect(await guestPlayerAnswer(row(), { lang: 'en' })).toBeNull()
  })
})
