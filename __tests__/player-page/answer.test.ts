import { describe, expect, it } from 'vitest'

import { buildPlayerAnswer, buildPlayerMeta, playerQuestion, type PlayerPageFacts } from '@/lib/player-page/answer'
import { injuryReason } from '@/lib/player-page/reason'
import type { PageGame, PageSchedule } from '@/lib/player-page/schedule'
import type { Standing } from '@/lib/player-page/standing'

const NOW = new Date('2026-12-30T01:08:00Z') // Tuesday December 29, 8:08 PM in New York
const eastern = { lang: 'en', timeZone: 'America/New_York', now: NOW, zoneIsTheirs: true } as const
const spanish = { ...eastern, lang: 'es' } as const

const sunday: PageGame = { at: '2027-01-03T21:25:00Z', home: false, opponent: 'San Francisco 49ers', week: 17, timeSet: true, exhibition: false }
const upcoming: PageSchedule = { state: 'upcoming', game: sunday, next: null, week: 17 }
const standing = (kind: Standing['kind'], type?: string, over: Partial<Standing> = {}): Standing => ({
  kind,
  wording: kind === 'questionable' ? 'questionable' : null,
  reason: injuryReason(type),
  reportedAt: null,
  ...over,
})

const barkley: PlayerPageFacts = {
  name: 'Saquon Barkley',
  sport: 'NFL',
  position: 'RB',
  team: 'Philadelphia Eagles',
  isTeam: false,
  standing: standing('ir', 'Neck', { reportedAt: '2026-12-23T18:00:00Z' }),
  schedule: upcoming,
  hasPlayed: true,
  inThisGame: false,
  projection: { points: 14.2, perCatch: true },
  lastPlayedOn: null,
  checkedAt: '2026-12-30T01:00:00Z',
}
const lebron: PlayerPageFacts = {
  ...barkley,
  name: 'LeBron James',
  sport: 'NBA',
  position: 'F',
  team: 'Philadelphia 76ers',
  standing: standing('questionable', 'Left Ankle Sprain'),
  schedule: {
    state: 'upcoming',
    game: { at: '2026-12-30T03:00:00Z', home: false, opponent: 'Sacramento Kings', week: null, timeSet: true, exhibition: false },
    next: null,
    week: null,
  },
  projection: null,
  lastPlayedOn: '2026-12-21',
}

describe('a player who will not play', () => {
  it('says No, why, and which game, in one sentence', () => {
    const a = buildPlayerAnswer(barkley, eastern)
    expect(a.verdict).toBe('No')
    expect(a.tone).toBe('bad')
    expect(a.label).toBe('Injured reserve')
    expect(a.lines[0]).toBe(
      'Saquon Barkley is on injured reserve with a neck injury, so he will miss Week 17. The Philadelphia Eagles visit the San Francisco 49ers on Sunday, January 3 at 4:25 PM.',
    )
    expect(a.lines[1]).toBe('Reported on Wednesday, December 23.')
    expect(a.checked).toBe('Checked today at 8:00 PM. Times are in your time zone.')
  })

  it.each(['ir', 'out', 'suspended', 'doubtful', 'inactive', 'unsure', 'noFeed'] as const)('never shows a projection when he is %s', (kind) => {
    expect(buildPlayerAnswer({ ...barkley, standing: standing(kind) }, eastern).projection).toBeNull()
  })

  it('says the same in Spanish', () => {
    const a = buildPlayerAnswer(barkley, spanish)
    expect(playerQuestion(barkley, 'es')).toBe('¿Juega Saquon Barkley esta semana?')
    expect(a.lines[0]).toBe(
      'Saquon Barkley está en la lista de lesionados por una lesión de cuello, así que se pierde la semana 17. Los Philadelphia Eagles visitan a los San Francisco 49ers el domingo 3 de enero a las 4:25 p. m.',
    )
  })

  it('calls the baseball version the injured list', () => {
    const a = buildPlayerAnswer({ ...barkley, sport: 'MLB', position: 'OF', team: 'New York Yankees' }, eastern)
    expect(a.label).toBe('Injured list')
    expect(a.lines[0]).toContain('is on the injured list')
  })
})

describe('a player who might play', () => {
  it('says so, says when we will know, and labels the projection "If he plays"', () => {
    const gibbs = { ...barkley, name: 'Jahmyr Gibbs', team: 'Detroit Lions', standing: standing('questionable', 'Hip'), projection: { points: 25.6, perCatch: true } }
    const a = buildPlayerAnswer(gibbs, eastern)
    expect(a.verdict).toBe('Not certain yet')
    expect(a.lines[0]).toMatch(/^Jahmyr Gibbs is questionable for Week 17 with a hip injury\. /)
    expect(a.lines[1]).toBe('Teams must name the players sitting out 90 minutes before kickoff. Check back here at 2:55 PM on Sunday.')
    expect(a.projection).toEqual({ lead: 'If he plays: ', points: '25.6 projected points', end: ' (one point per catch).' })
  })

  it('answers "tonight" for basketball, with his last game', () => {
    const a = buildPlayerAnswer(lebron, eastern)
    expect(playerQuestion(lebron, 'en')).toBe('Is LeBron James playing tonight?')
    expect(a.lines[0]).toBe('LeBron James is questionable tonight with a left ankle sprain. The Philadelphia 76ers visit the Sacramento Kings at 10:00 PM.')
    expect(a.lines[1]).toBe('His last game was Monday, December 21. The NBA updates its injury report through the day, so check back before tip-off.')
  })

  it('writes the same game in the visitor’s own time zone', () => {
    expect(buildPlayerAnswer(lebron, { ...eastern, timeZone: 'America/Los_Angeles' }).lines[0]).toContain('at 7:00 PM')
    // In London it is already the next day, so the sentence names the day it falls on there.
    const london = buildPlayerAnswer({ ...lebron, schedule: { ...lebron.schedule, game: { ...lebron.schedule.game!, at: '2026-12-31T02:00:00Z' } } }, { ...eastern, timeZone: 'Europe/London' })
    expect(london.lines[0]).toContain('on Thursday, December 31 at 2:00 AM')
  })
})

describe('a player with no injury listed', () => {
  const healthy = { ...barkley, name: 'Christian McCaffrey', standing: standing('clear') }

  it('says Yes, as of now', () => {
    const a = buildPlayerAnswer(healthy, eastern)
    expect(a.verdict).toBe('Yes, as of now')
    expect(a.lines[0]).toMatch(/^No injury is listed for Christian McCaffrey\. The Philadelphia Eagles visit the San Francisco 49ers in Week 17 on Sunday/)
    expect(a.projection?.lead).toBe('')
  })

  it('does not say Yes for a player who has not played all season', () => {
    const a = buildPlayerAnswer({ ...healthy, hasPlayed: false }, eastern)
    expect(a.verdict).toBe('We don’t know yet')
    expect(a.projection).toBeNull()
  })

  it('does not say Yes for a preseason game', () => {
    const a = buildPlayerAnswer({ ...healthy, schedule: { ...upcoming, week: null, game: { ...sunday, week: null, exhibition: true } } }, eastern)
    expect(a.verdict).toBe('Not certain yet')
    expect(a.projection).toBeNull()
  })

  it('does not print a stand-in kickoff as a real one', () => {
    const a = buildPlayerAnswer({ ...healthy, schedule: { ...upcoming, week: 18, game: { ...sunday, week: 18, timeSet: false } } }, eastern)
    expect(a.lines[0]).toContain('in Week 18. The day and time are not set yet.')
    expect(a.lines.join(' ')).not.toMatch(/PM|AM/)
  })
})

describe('a game that has started', () => {
  const live = { ...lebron, schedule: { ...lebron.schedule, state: 'live' as const } }

  it('says Yes once he is in the box score, whatever the report said before', () => {
    const a = buildPlayerAnswer({ ...live, inThisGame: true }, eastern)
    expect(a.verdict).toBe('Yes')
    expect(a.lines[0]).toBe('LeBron James is playing right now. The Philadelphia 76ers are at the Sacramento Kings now. The game started at 10:00 PM.')
    expect(buildPlayerAnswer(live, eastern).verdict).toBe('Not certain yet')
  })

  it('says he played once it is over', () => {
    const a = buildPlayerAnswer({ ...live, inThisGame: true, standing: standing('clear'), schedule: { ...live.schedule, state: 'done' } }, eastern)
    expect(a.verdict).toBe('Game already played')
    expect(a.lines[0]).toMatch(/^The Philadelphia 76ers have already played today, against the Sacramento Kings\. He played in it\. /)
  })

  it('calls a late game "last night" once it is past midnight', () => {
    const a = buildPlayerAnswer({ ...lebron, standing: standing('clear'), schedule: { ...lebron.schedule, state: 'done' } }, { ...eastern, now: new Date('2026-12-30T05:26:00Z') })
    expect(a.lines[0]).toMatch(/^The Philadelphia 76ers played last night, against the Sacramento Kings\./)
  })
})

describe('no game in the window', () => {
  it('after midnight, a game later the same day is the one asked about', () => {
    // 4:22 AM Eastern on Thursday the 31st; the game is that afternoon at 4:00 PM.
    const now = new Date('2026-12-31T09:22:00Z')
    const next = { at: '2026-12-31T21:00:00.000Z', home: false, opponent: 'Minnesota Timberwolves', week: null, timeSet: true, exhibition: false }
    const facts = { ...lebron, standing: standing('clear'), schedule: { state: 'none' as const, game: null, next, week: null } }
    const here = buildPlayerAnswer(facts, { ...eastern, now })
    expect(here.tone).toBe('good')
    expect(here.lines.join(' ')).toContain('at 4:00 PM')
    expect(here.lines.join(' ')).not.toContain('play next')
    // 9:30 PM on Wednesday in Los Angeles: tonight is still tonight, and there is no game in it.
    const west = buildPlayerAnswer(facts, { ...eastern, timeZone: 'America/Los_Angeles', now: new Date('2026-12-31T05:30:00Z') })
    expect(west.verdict).toBe('No game tonight')
    expect(west.lines.join(' ')).toContain('Thursday, December 31')
  })

  it('says there is no game before anything else, and keeps the injury', () => {
    const next: PageGame = { ...sunday, week: null, opponent: 'Phoenix Suns', at: '2026-12-31T02:00:00Z' }
    const a = buildPlayerAnswer({ ...lebron, schedule: { state: 'none', game: null, next, week: null } }, eastern)
    expect(a.verdict).toBe('No game tonight')
    expect(a.label).toBe('Questionable')
    expect(a.lines[0]).toBe('The Philadelphia 76ers play next on Wednesday, December 30 at 9:00 PM, at the Phoenix Suns.')
    expect(a.lines[1]).toBe('LeBron James is questionable with a left ankle sprain.')
  })

  it('says baseball is between seasons in December', () => {
    const next: PageGame = { at: '2027-02-19T18:07:00Z', home: false, opponent: 'Toronto Blue Jays', week: null, timeSet: true, exhibition: true }
    const a = buildPlayerAnswer(
      { ...barkley, name: 'Aaron Judge', sport: 'MLB', position: 'OF', team: 'New York Yankees', standing: standing('clear'), schedule: { state: 'none', game: null, next, week: null }, projection: null },
      eastern,
    )
    expect(a.verdict).toBe('No game today')
    expect(a.label).toBe('Between seasons')
    expect(a.lines).toEqual(['Baseball is between seasons. The New York Yankees play next on Friday, February 19 at 1:07 PM, a spring game at the Toronto Blue Jays.'])
  })

  it('does not call January "between seasons" for a football club waiting on its opponent', () => {
    const a = buildPlayerAnswer({ ...barkley, standing: standing('clear'), schedule: { state: 'none', game: null, next: null, week: null } }, { ...eastern, now: new Date('2027-01-19T17:00:00Z') })
    expect(a.label).not.toBe('Between seasons')
    expect(a.lines[0]).toBe('We do not have the next game for the Philadelphia Eagles yet.')
  })

  it('names the bye week', () => {
    const a = buildPlayerAnswer({ ...barkley, standing: standing('clear'), schedule: { state: 'bye', game: null, next: sunday, week: 9 } }, eastern)
    expect(a.label).toBe('Bye week')
    expect(a.lines[0]).toMatch(/^The Philadelphia Eagles are off in Week 9\. /)
  })
})

describe('when we do not know', () => {
  it('says so when the injury report cannot be read', () => {
    const a = buildPlayerAnswer({ ...barkley, standing: standing('unsure') }, eastern)
    expect(a.verdict).toBe('We don’t know yet')
    expect(a.label).toBe('No report we can trust')
    expect(a.lines[0]).toContain('we are not going to guess')
  })

  it('says so for college players, whose leagues publish no report', () => {
    const a = buildPlayerAnswer({ ...barkley, sport: 'NCAAF', team: 'Alabama', standing: standing('noFeed'), schedule: { state: 'unknown', game: null, next: null, week: null } }, eastern)
    expect(a.verdict).toBe('We don’t know yet')
    expect(a.lines[0]).toContain('college football')
  })

  it('does not claim a game when we hold no schedule', () => {
    const a = buildPlayerAnswer({ ...barkley, standing: standing('clear'), schedule: { state: 'unknown', game: null, next: null, week: null } }, eastern)
    expect(a.verdict).toBe('No injury listed')
    expect(a.lines).toEqual(['No injury is listed for Saquon Barkley.'])
  })
})

describe('a team defense', () => {
  const defense: PlayerPageFacts = { ...barkley, name: 'San Francisco 49ers', team: 'San Francisco 49ers', position: 'DEF', isTeam: true, standing: standing('clear'), projection: { points: 7, perCatch: false } }

  it('asks about the club, and never about an injury', () => {
    const a = buildPlayerAnswer(defense, eastern)
    expect(playerQuestion(defense, 'en')).toBe('Are the San Francisco 49ers playing this week?')
    expect(a.verdict).toBe('Yes')
    expect(JSON.stringify(a)).not.toMatch(/injur/i)
    expect(a.projection?.end).toBe('.')
  })
})

describe('the words Google shows', () => {
  it('puts the question in the title and the answer first in the description', () => {
    expect(buildPlayerMeta(barkley, 'en', NOW)).toEqual({
      title: 'Is Saquon Barkley playing this week? Injury update',
      description:
        'No. Saquon Barkley (running back, Philadelphia Eagles) is on injured reserve with a neck injury, so he will miss Week 17 at the San Francisco 49ers. Updated December 29.',
    })
  })

  it('names the player and the next game when there is none tonight', () => {
    const next: PageGame = { ...sunday, week: null, opponent: 'Phoenix Suns', at: '2026-12-31T02:00:00Z' }
    const { description } = buildPlayerMeta({ ...lebron, standing: standing('clear'), schedule: { state: 'none', game: null, next, week: null } }, 'en', NOW)
    expect(description).toMatch(/^No game tonight\. No injury is listed for LeBron James \(forward, Philadelphia 76ers\)\. The Philadelphia 76ers play next on/)
  })

  it('never says "AI", in either language', () => {
    for (const lang of ['en', 'es'] as const) {
      for (const facts of [barkley, lebron]) {
        const { title, description } = buildPlayerMeta(facts, lang, NOW)
        expect(`${title} ${description} ${JSON.stringify(buildPlayerAnswer(facts, { ...eastern, lang }))}`).not.toMatch(/\bAI\b|\bIA\b/)
      }
    }
  })
})
