import { describe, expect, it } from 'vitest'

import { injuryReason, reasonInEnglish, reasonInSpanish } from '@/lib/player-page/reason'
import { resolvePageSchedule, type GameRow } from '@/lib/player-page/schedule'
import { seasonLines, seasonName } from '@/lib/player-page/seasonLine'
import { standingFor, type StandingFact } from '@/lib/player-page/standing'
import { clubName, clubNickname } from '@/lib/player-page/teams'

const NOW = new Date('2026-12-30T01:08:00Z')
const HOUR = 3_600_000

const row = (over: Partial<GameRow>): GameRow => ({
  homeTeam: 'San Francisco 49ers',
  awayTeam: 'Philadelphia Eagles',
  startTime: new Date('2027-01-03T21:25:00Z'),
  status: 'scheduled',
  week: 17,
  seasonType: 'regular',
  fetchedAt: new Date('2026-12-30T00:00:00Z'),
  ...over,
})

describe('which game the page is about', () => {
  const nfl = (rows: GameRow[], week: number | null = 17, now = NOW) => resolvePageSchedule({ sport: 'NFL', team: 'PHI', rows, week, now })

  it('finds this week’s game whatever the feed calls the clubs, and trusts the freshest row for the kickoff', () => {
    const s = nfl([
      row({ startTime: new Date('2027-01-03T18:00:00Z'), fetchedAt: new Date('2026-12-08T00:00:00Z') }),
      row({ homeTeam: 'SF', awayTeam: 'PHI' }),
    ])
    expect(s.state).toBe('upcoming')
    expect(s.game).toMatchObject({ at: '2027-01-03T21:25:00.000Z', home: false, opponent: 'San Francisco 49ers', week: 17, timeSet: true })
  })

  it('ignores a cancelled game and a leftover row with no week', () => {
    expect(nfl([row({ status: 'cancelled' }), row({ week: 18, startTime: new Date('2027-01-10T18:00:00Z') })]).state).toBe('none')
    expect(nfl([row({ week: null, homeTeam: 'NYG' }), row({ week: 18, startTime: new Date('2027-01-10T18:00:00Z') })]).state).toBe('none')
  })

  it('reads a playoff game, which has no week, once the numbered weeks are over', () => {
    const now = new Date('2027-01-14T17:00:00Z')
    const s = nfl([row({ week: 18, startTime: new Date('2027-01-10T18:00:00Z'), status: 'final' }), row({ week: null, seasonType: null, startTime: new Date('2027-01-16T21:30:00Z') })], null, now)
    expect(s.state).toBe('upcoming')
    expect(s.week).toBeNull()
  })

  it('knows a whole slate at one instant is a stand-in time', () => {
    const clubs = ['BUF', 'MIA', 'NE', 'NYJ', 'BAL', 'CIN', 'CLE', 'PIT', 'HOU', 'IND', 'JAX', 'TEN', 'DEN', 'KC', 'LV', 'LAC', 'DAL', 'NYG', 'WAS', 'CHI', 'DET', 'GB', 'MIN', 'ATL', 'CAR', 'NO', 'TB', 'ARI', 'LAR', 'SEA']
    const at = new Date('2027-01-10T00:00:00Z')
    const slate = Array.from({ length: 15 }, (_, i) => row({ week: 18, startTime: at, homeTeam: clubs[i * 2]!, awayTeam: clubs[i * 2 + 1]! }))
    expect(nfl([...slate, row({ week: 18, startTime: at })], 18).game?.timeSet).toBe(false)
    // The control: one game at that time is a real kickoff.
    expect(nfl([row({ week: 18, startTime: at })], 18).game?.timeSet).toBe(true)
  })

  it('says the game was played, and names the next one', () => {
    const s = nfl([row({ week: 17, startTime: new Date('2026-12-29T18:00:00Z') }), row({ week: 18, startTime: new Date('2027-01-10T18:00:00Z') })])
    expect(s.state).toBe('done')
    expect(s.next?.week).toBe(18)
  })

  it('finds tonight’s basketball game by date, once, from three feeds', () => {
    const tip = { startTime: new Date('2026-12-30T03:00:00Z'), week: 0, seasonType: null }
    const s = resolvePageSchedule({
      sport: 'NBA',
      team: 'Philadelphia 76ers',
      week: null,
      now: NOW,
      rows: [
        row({ ...tip, homeTeam: 'SAC', awayTeam: 'PHI' }),
        row({ ...tip, homeTeam: 'Sacramento Kings', awayTeam: 'Philadelphia 76ers', status: 'NS', fetchedAt: new Date('2026-12-28T00:00:00Z') }),
        row({ ...tip, homeTeam: 'Phoenix Suns', awayTeam: 'Philadelphia 76ers', startTime: new Date('2026-12-31T02:00:00Z') }),
      ],
    })
    expect(s).toMatchObject({ state: 'upcoming', game: { opponent: 'Sacramento Kings', home: false } })
  })

  it('says no game tonight, and when the next one is', () => {
    const s = resolvePageSchedule({
      sport: 'NHL',
      team: 'Edmonton Oilers',
      week: null,
      now: NOW,
      rows: [row({ homeTeam: 'Boston Bruins', awayTeam: 'Edmonton Oilers', startTime: new Date('2026-12-31T00:30:00Z'), week: 0 })],
    })
    expect(s.state).toBe('none')
    expect(s.next?.opponent).toBe('Boston Bruins')
  })

  it('answers nothing when we hold no schedule, or no club', () => {
    expect(nfl([]).state).toBe('unknown')
    expect(resolvePageSchedule({ sport: 'NFL', team: null, rows: [row({})], week: 17, now: NOW }).state).toBe('unknown')
  })

  it('marks a February baseball game as a spring game', () => {
    const s = resolvePageSchedule({
      sport: 'MLB',
      team: 'New York Yankees',
      week: null,
      now: NOW,
      rows: [row({ homeTeam: 'TOR', awayTeam: 'NYY', startTime: new Date('2027-02-19T18:07:00Z'), week: 0, seasonType: null })],
    })
    expect(s.next?.exhibition).toBe(true)
  })
})

describe('what the injury report means today', () => {
  const fact = (status: string, ageDays: number, fetchedHoursAgo = 1, type = 'Neck', staleAfterDays = 7): StandingFact => ({
    status,
    type,
    reportedAt: new Date(NOW.getTime() - ageDays * 24 * HOUR),
    fetchedAt: new Date(NOW.getTime() - fetchedHoursAgo * HOUR),
    ageHours: ageDays * 24,
    stale: ageDays > staleAfterDays,
  })
  const kind = (sport: string, f: StandingFact | null, over: Partial<Parameters<typeof standingFor>[0]> = {}) =>
    standingFor({ sport, sourceAvailable: true, feedStale: false, fact: f, ambiguous: false, now: NOW, ...over }).kind

  it('keeps an old injured-reserve listing while the feed still lists him', () => {
    expect(kind('NFL', fact('IR', 60))).toBe('ir')
    expect(kind('NBA', fact('Out', 30, 1, 'Knee', 1.5))).toBe('out')
  })

  it('will not guess when an old listing has dropped off the feed, or was never meant to last', () => {
    expect(kind('NFL', fact('IR', 60, 72))).toBe('unsure')
    expect(kind('NFL', fact('Questionable', 9))).toBe('unsure')
    expect(kind('NFL', fact('Out', 9))).toBe('unsure')
  })

  it('does not carry last season’s injury into this one', () => {
    expect(kind('NFL', fact('IR', 200))).toBe('clear')
  })

  it('never reads a stopped feed as "healthy"', () => {
    expect(kind('NFL', null, { feedStale: true })).toBe('unsure')
    expect(kind('NFL', null, { ambiguous: true })).toBe('unsure')
    expect(kind('NCAAF', null, { sourceAvailable: false })).toBe('noFeed')
  })

  it('reads a roster word, a healthy note and an off-roster player correctly', () => {
    expect(kind('NFL', null)).toBe('clear')
    expect(kind('NBA', fact('Available', 0))).toBe('clear')
    expect(kind('NFL', null, { rosterStatus: 'Inactive' })).toBe('inactive')
    expect(kind('NFL', null, { rosterStatus: 'Injured Reserve' })).toBe('inactive')
    expect(kind('NFL', null, { rosterStatus: 'Active' })).toBe('clear')
    expect(kind('NFL', fact('IR', 5), { rosterStatus: 'Inactive' })).toBe('ir')
  })

  it('keeps day-to-day apart from questionable', () => {
    expect(standingFor({ sport: 'NHL', sourceAvailable: true, feedStale: false, fact: fact('Day-To-Day', 0), ambiguous: false, now: NOW }).wording).toBe('dayToDay')
  })
})

describe('the reason, in words', () => {
  it.each([
    ['Neck', ' with a neck injury', ' por una lesión de cuello'],
    ['Knee - ACL', ' with a knee injury', ' por una lesión de rodilla'],
    ['Left Ankle Sprain', ' with a left ankle sprain', ' por una lesión de tobillo'],
    ['Achilles', ' with an Achilles injury', ' por una lesión de tendón de Aquiles'],
    ['Lower Body', ' with a lower body injury', ' por una lesión en la parte inferior del cuerpo'],
    ['Injury/Illness - Right Knee; Injury Management', ' with a right knee injury', ' por una lesión de rodilla'],
    ['Illness', ' with an illness', ' por enfermedad'],
    ['Concussion', ' with a concussion', ' por una conmoción cerebral'],
    ['Undisclosed', ' with an injury the team has not described', ' por una lesión que el equipo no ha descrito'],
    ['G League - Two-Way', ' because he is with the club’s G League team', ' porque está con el equipo de la G League'],
    ['Back Soreness', ' with back soreness', ' por una lesión de espalda'],
    ['-', '', ''],
    ["Coach's Decision", '', ''],
    [null, '', ''],
  ])('%s', (raw, en, es) => {
    expect(reasonInEnglish(injuryReason(raw))).toBe(en)
    expect(reasonInSpanish(injuryReason(raw))).toBe(es)
  })
})

describe('club names', () => {
  it('writes the full name and the nickname, from any spelling', () => {
    expect(clubName('NFL', 'PHI')).toBe('Philadelphia Eagles')
    expect(clubName('NBA', 'sacramento kings')).toBe('Sacramento Kings')
    expect(clubName('NFL', 'Not A Club')).toBeNull()
    expect(clubNickname('Portland Trail Blazers')).toBe('Trail Blazers')
    expect(clubNickname('Philadelphia Eagles')).toBe('Eagles')
  })
})

describe('his season in four numbers', () => {
  it('picks numbers by position, and works out the per-game ones', () => {
    expect(seasonLines('NBA', 'F', { games_played: 24, points: 434, total_rebounds: 159, assists: 156 }).map((l) => l.value)).toEqual(['24', '18.1', '6.6', '6.5'])
    expect(seasonLines('NHL', 'G', { games_played: 30, win: 18, saves: 800, shots_against: 880 }).at(-1)?.value).toBe('.909')
  })

  it('leaves out a number the feed did not send, and shows nothing when only the games are known', () => {
    expect(seasonLines('NFL', 'RB', { games_played: 14, rushing_yards: 1021 })).toHaveLength(2)
    expect(seasonLines('NFL', 'RB', { games_played: 14 })).toEqual([])
  })

  it('names a season the way each sport does', () => {
    expect(seasonName('NBA', '2026')).toBe('2026-27')
    expect(seasonName('NFL', '2026')).toBe('2026')
  })
})
