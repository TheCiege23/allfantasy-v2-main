/**
 * 2026-12-02 (owner): "we need to build out the story creator for playoffs and championships like 'he made it to
 * the championship last season and lost, this is his redemption story' or 'went from last to the playoffs this
 * season'". The weekly story stopped at the regular season; a playoff round and the title game had none.
 *
 * The builder is pure, so every angle is pinned from plain inputs; the publish step is run on injected fakes.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  buildPlayoffStory,
  CHAMPIONSHIP_ANGLE_PRIORITY,
  CHAMPIONSHIP_STORY_TYPE,
  LEAGUE_PAGE_STORY_TYPES,
  PLAYOFF_STORY_TYPE,
  ROUND_ANGLE_PRIORITY,
  type PlayoffStoryGame,
  type PlayoffStoryInput,
  type PlayoffStoryTeam,
  type PriorSeasonFinish,
} from '@/lib/redraft/playoffStoryBuilder'
import { loadLeagueHistory, loadPlayoffStoryContext, publishPlayoffRoundStory, publishPlayoffRoundStorySafely, storyGameOf, worstStandings } from '@/lib/redraft/playoffStoryline'

const fin = (year: number, over: Partial<PriorSeasonFinish> = {}): PriorSeasonFinish => ({
  year, champion: false, runnerUp: false, madePlayoffs: false, lastPlace: false, wins: 7, losses: 7, ties: 0, ...over,
})
const team = (id: string, name: string, seed: number | null, over: Partial<PlayoffStoryTeam> = {}): PlayoffStoryTeam => ({
  id, name, seed, wins: 14 - (seed ?? 7) - 3, losses: (seed ?? 7) + 3, ties: 0, pointsFor: 1700 - (seed ?? 7) * 40, ...over,
})
const game = (homeId: string, awayId: string, homeScore: number, awayScore: number, over: Partial<PlayoffStoryGame> = {}): PlayoffStoryGame => ({
  homeId, awayId, homeScore, awayScore, winnerId: homeScore >= awayScore ? homeId : awayId, ...over,
})

/** A four-team field: 1 Bench Mob, 2 Steady Eddies, 3 Rally Caps, 4 Cold Feet. */
const field = (over: Record<string, Partial<PlayoffStoryTeam>> = {}): PlayoffStoryTeam[] => [
  team('a', 'Bench Mob', 1, over.a),
  team('b', 'Steady Eddies', 2, over.b),
  team('c', 'Rally Caps', 3, over.c),
  team('d', 'Cold Feet', 4, over.d),
  team('e', 'Also Rans', null, over.e),
]

const semis = (over: Partial<PlayoffStoryInput> = {}): PlayoffStoryInput => ({
  leagueName: 'Sunday Night',
  season: 2026,
  round: { roundNumber: 1, roundName: 'Semifinal', games: [game('a', 'd', 140, 120), game('b', 'c', 130, 110)] },
  isFinal: false,
  next: { roundName: 'Championship', isFinal: true, pairings: [['a', 'b']] },
  teams: field(),
  fieldSize: 4,
  lastCompletedSeason: 2025,
  ...over,
})

const final = (over: Partial<PlayoffStoryInput> = {}): PlayoffStoryInput => ({
  leagueName: 'Sunday Night',
  season: 2026,
  round: { roundNumber: 2, roundName: 'Championship', games: [game('a', 'b', 150.4, 131.2)] },
  isFinal: true,
  earlierRounds: [{ roundNumber: 1, roundName: 'Semifinal', games: [game('a', 'd', 140, 120), game('b', 'c', 130, 110)] }],
  teams: field(),
  fieldSize: 4,
  lastCompletedSeason: 2025,
  ...over,
})

const noEmDash = (s: { title: string; summary: string; body: string }) => expect(`${s.title}\n${s.summary}\n${s.body}`).not.toContain('—')

describe('the championship story', () => {
  it("redemption: lost last season's final, won it this year (the owner's first example)", () => {
    const s = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025, { runnerUp: true, madePlayoffs: true })] } }) }))!
    expect(s.storyType).toBe(CHAMPIONSHIP_STORY_TYPE)
    expect(s.metadata.angle).toBe('redemption_title')
    expect(s.title).toBe('Redemption: Bench Mob wins the title')
    expect(s.summary).toContain('Bench Mob beat Steady Eddies 150.4-131.2 to win the 2026 Sunday Night title.')
    expect(s.summary).toContain('Bench Mob reached the final last season and lost it.')
    expect(s.summary).toContain('redemption story')
    noEmDash(s)
  })

  it('the body carries the champion, the final, the runner-up and the path through the bracket', () => {
    const s = buildPlayoffStory(final())!
    expect(s.body.split('\n')).toEqual([
      'Champion: 1-seed Bench Mob (10-4)',
      'Final: Bench Mob beat Steady Eddies 150.4-131.2',
      'Runner-up: 2-seed Steady Eddies (9-5)',
      'Path to the title: Semifinal: beat Cold Feet 140.0-120.0; Championship: beat Steady Eddies 150.4-131.2',
      'Regular season: Bench Mob went 10-4 with 1660.0 points',
    ])
  })

  it('repeat champion, and a third straight is a dynasty', () => {
    const twice = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025, { champion: true })] } }) }))!
    expect(twice.metadata.angle).toBe('repeat_champion')
    expect(twice.title).toBe('Back to back: Bench Mob repeats as champion')
    const thrice = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025, { champion: true }), fin(2024, { champion: true })] } }) }))!
    expect(thrice.title).toBe('Dynasty: Bench Mob wins a 3rd straight title')
    expect(thrice.summary).toContain('3 titles in a row')
    // A title two seasons ago with a miss in between is not a streak.
    const gap = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025), fin(2024, { champion: true })] } }) }))!
    expect(gap.metadata.angle).not.toBe('repeat_champion')
  })

  it('worst to first: last place last season, champion now', () => {
    const s = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025, { lastPlace: true, wins: 2, losses: 12 })] } }) }))!
    expect(s.metadata.angle).toBe('worst_to_first')
    expect(s.title).toBe('Worst to first: Bench Mob wins the title')
    expect(s.summary).toContain('Bench Mob finished last last season at 2-12.')
  })

  it('ending a long drought, with and without an earlier title', () => {
    const since = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025), fin(2024), fin(2023), fin(2022, { champion: true })] } }) }))!
    expect(since.metadata.angle).toBe('drought_ended')
    expect(since.summary).toContain('had not won it since 2022')
    const never = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025), fin(2024), fin(2023)] } }) }))!
    expect(never.metadata.angle).toBe('drought_ended')
    expect(never.summary).toContain('played 3 seasons in Sunday Night without a title')
    // The first title is still told, further down.
    expect(never.metadata.angles).toContain('first_title')
  })

  it('first title ever for a manager with a season or two behind them', () => {
    const s = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025, { madePlayoffs: true })] } }) }))!
    expect(s.metadata.angle).toBe('first_title')
    expect(s.title).toBe('First title: Bench Mob is the champion')
  })

  it('a Cinderella champion: a bottom-half seed wins it all', () => {
    const s = buildPlayoffStory(final({
      round: { roundNumber: 2, roundName: 'Championship', games: [game('d', 'b', 125, 119)] },
      earlierRounds: [{ roundNumber: 1, roundName: 'Semifinal', games: [game('a', 'd', 100, 121), game('b', 'c', 130, 110)] }],
    }))!
    expect(s.metadata.angle).toBe('cinderella_champion')
    expect(s.title).toBe('Cinderella champion: 4-seed Cold Feet wins it all')
    expect(s.body).toContain('Path to the title: Semifinal: beat Bench Mob 121.0-100.0; Championship: beat Steady Eddies 125.0-119.0')
  })

  it('from last place this season to champion, from the stored standings', () => {
    const s = buildPlayoffStory(final({ teams: field({ a: { lowPoint: { rank: 10, teams: 10, week: 6, wins: 1, losses: 5 } } }) }))!
    expect(s.metadata.angle).toBe('last_place_to_champion')
    expect(s.summary).toContain('sat in last place after Week 6 at 1-5')
    // Ninth of ten is not last place: nothing is claimed.
    const ninth = buildPlayoffStory(final({ teams: field({ a: { lowPoint: { rank: 9, teams: 10, week: 6, wins: 1, losses: 5 } } }) }))!
    expect(ninth.metadata.angles).not.toContain('last_place_to_champion')
  })

  it("a rematch of last season's final, both ways round", () => {
    const again = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025, { champion: true })] }, b: { history: [fin(2025, { runnerUp: true })] } }) }))!
    expect(again.metadata.angle).toBe('repeat_champion')
    expect(again.metadata.angles).toContain('final_rematch')
    expect(again.summary + again.body).toContain('beat Steady Eddies again')
    expect(again.body).toContain('Steady Eddies has now lost the final two seasons running.')
    const flipped = buildPlayoffStory(final({ teams: field({ a: { history: [fin(2025, { runnerUp: true })] }, b: { history: [fin(2025, { champion: true })] } }) }))!
    expect(flipped.metadata.angle).toBe('redemption_title')
    expect(flipped.summary + flipped.body).toContain('this time Bench Mob beat Steady Eddies')
    expect(flipped.body).toContain('Steady Eddies won it last season and fell one game short of a repeat.')
  })

  it('with no history the top seed finishing the job is the story, and a first-season league names its first champion', () => {
    const top = buildPlayoffStory(final({ lastCompletedSeason: null }))!
    expect(top.metadata.angle).toBe('top_seed_champion')
    expect(top.title).toBe('Bench Mob finishes the job as the top seed')
    const second = buildPlayoffStory(final({
      lastCompletedSeason: null, inauguralSeason: true,
      round: { roundNumber: 2, roundName: 'Championship', games: [game('a', 'b', 120, 131.5)] },
    }))!
    expect(second.metadata.angle).toBe('champion')
    expect(second.title).toBe('Steady Eddies wins the 2026 title')
    expect(second.summary).toBe('Steady Eddies beat Bench Mob 131.5-120.0 to win the 2026 Sunday Night title. Steady Eddies is the first champion of Sunday Night.')
    // Nothing about earlier seasons is said when none is on record.
    expect(`${second.summary}\n${second.body}`).not.toMatch(/last season|drought|first title|repeat|redemption/i)
    noEmDash(second)
  })

  it('a deterministic priority order: redemption beats repeat beats worst-to-first, whatever order the facts arrive in', () => {
    expect(CHAMPIONSHIP_ANGLE_PRIORITY).toEqual([
      'redemption_title', 'repeat_champion', 'worst_to_first', 'drought_ended', 'first_title',
      'cinderella_champion', 'last_place_to_champion', 'final_rematch', 'top_seed_champion', 'champion',
    ])
    // A last-place team last season that is a bottom-half seed with a low point this season: worst to first leads.
    const input = final({
      round: { roundNumber: 2, roundName: 'Championship', games: [game('d', 'b', 125, 119)] },
      teams: field({ d: { history: [fin(2025, { lastPlace: true })], lowPoint: { rank: 5, teams: 5, week: 4, wins: 0, losses: 4 } } }),
    })
    const s = buildPlayoffStory(input)!
    expect(s.metadata.angles).toEqual(['worst_to_first', 'first_title', 'cinderella_champion', 'last_place_to_champion', 'champion'])
    const shuffled = buildPlayoffStory({ ...input, teams: [...input.teams].reverse() })!
    expect(shuffled).toEqual(s)
  })

  it('a series final, a seed tiebreak and the third-place game are told as they were decided', () => {
    const series = buildPlayoffStory(final({ round: { roundNumber: 2, roundName: 'Championship', games: [game('a', 'b', 300, 310, { winnerId: 'a', series: { homeWins: 2, awayWins: 1 } })] } }))!
    expect(series.summary).toContain('Bench Mob beat Steady Eddies 2-1 in the series to win')
    const tied = buildPlayoffStory(final({ round: { roundNumber: 2, roundName: 'Championship', games: [
      game('a', 'b', 120, 120, { winnerId: 'a', decidedBySeed: true }),
      game('c', 'd', 99, 90, { thirdPlace: true }),
    ] } }))!
    expect(tied.summary).toContain('Bench Mob tied Steady Eddies 120.0-120.0 and went through as the higher seed')
    expect(tied.body).toContain('Third place: 3-seed Rally Caps beat Cold Feet 99.0-90.0')
  })

  it('no winner yet (a level final between equal seeds), no story', () => {
    expect(buildPlayoffStory(final({ round: { roundNumber: 2, roundName: 'Championship', games: [game('a', 'b', 120, 120, { winnerId: null })] } }))).toBeNull()
    expect(buildPlayoffStory(final({ round: { roundNumber: 2, roundName: 'Championship', games: [] } }))).toBeNull()
  })
})

describe('a playoff round story', () => {
  it("back in the final after losing it last season: the redemption story (the owner's first example)", () => {
    const s = buildPlayoffStory(semis({ teams: field({ b: { history: [fin(2025, { runnerUp: true })] } }) }))!
    expect(s.storyType).toBe(PLAYOFF_STORY_TYPE)
    expect(s.metadata.angle).toBe('redemption_alive')
    expect(s.title).toBe('Semifinal: Steady Eddies is back in the final')
    expect(s.summary).toContain('Steady Eddies made it to the championship last season and lost. Now Steady Eddies is back in the final: this is the redemption story.')
    expect(s.body).toContain('Next, the final: Bench Mob vs Steady Eddies')
    noEmDash(s)
  })

  it("went from last to the playoffs this season (the owner's second example), win or lose", () => {
    const won = buildPlayoffStory(semis({ teams: field({ b: { history: [fin(2025, { lastPlace: true, wins: 3, losses: 11 })] } }) }))!
    expect(won.metadata.angle).toBe('last_to_playoffs')
    expect(won.title).toBe('Semifinal: From last place to the final: Steady Eddies')
    expect(won.summary).toContain('Steady Eddies finished last last season at 3-11. This season Steady Eddies went from last to the playoffs and is now in the final.')
    const lost = buildPlayoffStory(semis({ teams: field({ c: { history: [fin(2025, { lastPlace: true })] } }) }))!
    expect(lost.metadata.angle).toBe('last_to_playoffs')
    expect(lost.title).toBe('Semifinal: Rally Caps went from last place to the playoffs')
    expect(lost.summary).toContain('went from last to the playoffs this season. The run ends here.')
  })

  it('the defending champion: one win from a repeat, or dethroned', () => {
    const alive = buildPlayoffStory(semis({ teams: field({ a: { history: [fin(2025, { champion: true })] } }) }))!
    expect(alive.metadata.angle).toBe('repeat_alive')
    expect(alive.title).toBe('Semifinal: Bench Mob is one win from a repeat')
    const out = buildPlayoffStory(semis({
      round: { roundNumber: 1, roundName: 'Semifinal', games: [game('a', 'd', 140, 120), game('b', 'c', 100, 110)] },
      next: { roundName: 'Championship', isFinal: true, pairings: [['a', 'c']] },
      teams: field({ b: { history: [fin(2025, { champion: true })] } }),
    }))!
    expect(out.metadata.angle).toBe('champion_dethroned')
    expect(out.title).toBe('Semifinal: Rally Caps ends the title defense of Steady Eddies')
  })

  it("the final is set as a rematch of last season's", () => {
    const s = buildPlayoffStory(semis({ teams: field({ a: { history: [fin(2025, { champion: true })] }, b: { history: [fin(2025, { runnerUp: true })] } }) }))!
    expect((s.metadata.angles as string[]).slice(0, 3)).toEqual(['redemption_alive', 'repeat_alive', 'final_rematch_set'])
    expect(s.body).toContain('Storyline: The final is a rematch of the one played last season, when Bench Mob beat Steady Eddies.')
  })

  it('the top seed going down, and a Cinderella run', () => {
    const s = buildPlayoffStory(semis({
      round: { roundNumber: 1, roundName: 'Semifinal', games: [game('a', 'd', 101, 120), game('b', 'c', 130, 110)] },
      next: { roundName: 'Championship', isFinal: true, pairings: [['d', 'b']] },
    }))!
    expect(s.metadata.angle).toBe('top_seed_out')
    expect(s.title).toBe('Semifinal: 4-seed Cold Feet knocks out top seed Bench Mob')
    expect(s.summary).toContain('The top seed is out. Bench Mob went 10-4 in the regular season and lost to 4-seed Cold Feet.')
    expect(s.metadata.angles).toContain('cinderella_run')
    expect(s.summary).toContain('Cold Feet came in as the 4 seed out of 4 and is back in the final after beating the 1 seed.')
    const cinderella = buildPlayoffStory(semis({
      round: { roundNumber: 1, roundName: 'Semifinal', games: [game('a', 'd', 140, 120), game('b', 'c', 100, 110)] },
      next: { roundName: 'Championship', isFinal: true, pairings: [['a', 'c']] },
    }))!
    expect(cinderella.metadata.angle).toBe('cinderella_run')
    expect(cinderella.title).toBe('Semifinal: Cinderella: 3-seed Rally Caps takes down 2-seed Steady Eddies')
  })

  it('a shot at ending a drought, a first playoff appearance, an in-season climb and a redemption denied', () => {
    const drought = buildPlayoffStory(semis({ teams: field({ a: { history: [fin(2025), fin(2024), fin(2023, { madePlayoffs: true })] } }) }))!
    expect(drought.metadata.angle).toBe('drought_shot')
    expect(drought.summary).toContain('has played 3 seasons in Sunday Night without a title and is one win away from the first')
    const first = buildPlayoffStory(semis({ teams: field({ b: { history: [fin(2025), fin(2024)] } }) }))!
    expect(first.metadata.angle).toBe('first_playoff_win')
    expect(first.summary).toContain('Steady Eddies had never made the playoffs in Sunday Night. First appearance, first win.')
    // An earlier season whose playoff field is unknown: "never" is not claimed.
    const unknown = buildPlayoffStory(semis({ teams: field({ b: { history: [fin(2025, { madePlayoffs: null })] } }) }))!
    expect(unknown.metadata.angles).not.toContain('first_playoff_win')
    const climb = buildPlayoffStory(semis({ teams: field({ b: { lowPoint: { rank: 10, teams: 10, week: 5, wins: 1, losses: 4 } } }) }))!
    expect(climb.metadata.angle).toBe('climb_alive')
    expect(climb.summary).toContain('Steady Eddies sat in last place after Week 5 at 1-4 and is back in the final.')
    const denied = buildPlayoffStory(semis({ teams: field({ c: { history: [fin(2025, { runnerUp: true })] } }) }))!
    expect(denied.metadata.angle).toBe('redemption_denied')
    expect(denied.title).toBe('Semifinal: Steady Eddies ends the redemption run of Rally Caps')
  })

  it('no history: a good story from the round itself (upset, close game, rout, or who advanced)', () => {
    const noHistory = (games: PlayoffStoryGame[], teams = field()) =>
      buildPlayoffStory(semis({ lastCompletedSeason: null, teams, round: { roundNumber: 1, roundName: 'Semifinal', games }, next: { roundName: 'Championship', isFinal: true, pairings: [] } }))!
    // A six-team field, so a 3 seed is not a Cinderella: 3 over 2 is a plain seed upset.
    const six = (games: PlayoffStoryGame[]) => buildPlayoffStory(semis({ lastCompletedSeason: null, fieldSize: 6, round: { roundNumber: 2, roundName: 'Semifinal', games }, next: { roundName: 'Championship', isFinal: true, pairings: [] } }))!
    const upset = six([game('a', 'd', 140, 120), game('b', 'c', 100, 110)])
    expect(upset.metadata.angle).toBe('round')
    expect(upset.title).toBe('Semifinal: 3-seed Rally Caps upsets 2-seed Steady Eddies')
    expect(noHistory([game('a', 'd', 121, 120), game('b', 'c', 130, 110)]).title).toBe('Semifinal: Bench Mob survives Cold Feet')
    expect(noHistory([game('a', 'd', 160, 100), game('b', 'c', 130, 110)]).title).toBe('Semifinal: Bench Mob rolls past Cold Feet')
    const plain = noHistory([game('a', 'd', 130, 115), game('b', 'c', 130, 110)])
    expect(plain.title).toBe('Semifinal: Bench Mob and Steady Eddies advance')
    expect(plain.summary).toBe('Bench Mob and Steady Eddies move on to the final.')
    expect(plain.body.split('\n')).toEqual([
      'Semifinal: 1-seed Bench Mob beat Cold Feet 130.0-115.0',
      'Semifinal: 2-seed Steady Eddies beat Rally Caps 130.0-110.0',
      'Still alive: Bench Mob and Steady Eddies',
      'Eliminated: Cold Feet and Rally Caps',
    ])
    expect(`${plain.summary}\n${plain.body}`).not.toMatch(/last season|drought|repeat|redemption/i)
    noEmDash(plain)
  })

  it('a deterministic priority order, and ties inside one angle go to the bigger story, then the better seed', () => {
    expect(ROUND_ANGLE_PRIORITY).toEqual([
      'redemption_alive', 'repeat_alive', 'final_rematch_set', 'last_to_playoffs', 'top_seed_out', 'champion_dethroned',
      'cinderella_run', 'drought_shot', 'first_playoff_win', 'climb_alive', 'redemption_denied', 'round',
    ])
    // Two teams with the same angle (both finished last... in different leagues' terms: both lost a final is impossible,
    // so use the in-season climb, which two winners can share). The better seed leads.
    const input = semis({ teams: field({
      a: { lowPoint: { rank: 10, teams: 10, week: 4, wins: 0, losses: 4 } },
      b: { lowPoint: { rank: 10, teams: 10, week: 3, wins: 0, losses: 3 } },
    }) })
    const s = buildPlayoffStory(input)!
    expect(s.metadata.angle).toBe('climb_alive')
    expect(s.title).toBe('Semifinal: From last place to the final: Bench Mob')
    expect(buildPlayoffStory({ ...input, teams: [...input.teams].reverse(), round: { ...input.round, games: [...input.round.games].reverse() } })!.title).toBe(s.title)
    // An earlier round: the same redemption fact is "still alive", not "back in the final".
    const quarter = buildPlayoffStory(semis({
      round: { roundNumber: 1, roundName: 'Quarterfinal', games: [game('c', 'd', 130, 110)], byes: ['a', 'b'] },
      next: { roundName: 'Semifinal', isFinal: false, pairings: [] },
      teams: field({ c: { history: [fin(2025, { runnerUp: true })] } }), fieldSize: 6,
    }))!
    expect(quarter.title).toBe('Quarterfinal: Rally Caps keeps the redemption run alive')
    expect(quarter.body).toContain('Still alive: Rally Caps, Bench Mob and Steady Eddies')
  })
})

describe('reading the stored rows', () => {
  const m = (over: Record<string, unknown>) => ({
    id: 'm1', homeRosterId: 'a', awayRosterId: 'b', homeSeed: 1, awaySeed: 2, homeScore: 100, awayScore: 90,
    winnerRosterId: null, nextMatchupId: null, status: 'final', metadata: {}, ...over,
  }) as never

  it('a sealed game is decided as the advance will decide it: the score, then the seed', () => {
    expect(storyGameOf(m({}))).toMatchObject({ winnerId: 'a', thirdPlace: false })
    expect(storyGameOf(m({ homeScore: 90, awayScore: 90 }))).toMatchObject({ winnerId: 'a', decidedBySeed: true })
    expect(storyGameOf(m({ homeScore: 90, awayScore: 90, homeSeed: null }))).toMatchObject({ winnerId: null })
    // The commissioner's winner on a level score is not called a seed tiebreak.
    expect(storyGameOf(m({ homeScore: 90, awayScore: 90, winnerRosterId: 'b' }))).toMatchObject({ winnerId: 'b', decidedBySeed: false })
    expect(storyGameOf(m({ status: 'scheduled' }))).toBeNull()
    expect(storyGameOf(m({ homeScore: null }))).toBeNull()
    expect(storyGameOf(m({ metadata: { bracketType: 'third_place' } }))).toMatchObject({ thirdPlace: true })
    const series = { bestOf: 3, homeWins: 1, awayWins: 2, winnerRosterId: 'b', clinchedWeek: 17, games: [
      { week: 15, homePoints: 100, awayPoints: 90 }, { week: 16, homePoints: 80, awayPoints: 90 }, { week: 17, homePoints: 80, awayPoints: 90 },
    ] }
    // More points over the series, fewer games: the series decides.
    expect(storyGameOf(m({ homeScore: 260, awayScore: 270, metadata: { series } }))).toMatchObject({ winnerId: 'b', series: { homeWins: 1, awayWins: 2 } })
  })

  it('the worst standing of the regular season, from week 3 on', () => {
    const g = (week: number, h: string, a: string, hs: number, as: number) => ({ week, homeRosterId: h, awayRosterId: a, homeScore: hs, awayScore: as })
    const low = worstStandings(['a', 'b', 'c', 'd'], [
      g(1, 'a', 'b', 90, 100), g(1, 'c', 'd', 100, 90),
      g(2, 'a', 'c', 90, 100), g(2, 'b', 'd', 100, 90),
      g(3, 'a', 'd', 80, 100), g(3, 'b', 'c', 100, 90),
      g(4, 'a', 'b', 150, 100), g(4, 'c', 'd', 100, 90),
    ])
    expect(low.get('a')).toEqual({ rank: 4, teams: 4, week: 3, wins: 0, losses: 3, ties: 0 })
    expect(low.get('d')).toEqual({ rank: 4, teams: 4, week: 4, wins: 1, losses: 3, ties: 0 })
  })

  it("history is matched by owner id from the league's own earlier seasons, a finished bracket first, the archive second", async () => {
    const prisma = {
      redraftSeason: { findMany: vi.fn(async () => [
        { season: 2025, playoffSeeds: [{ rosterId: 'p1' }, { rosterId: 'p2' }], playoffBracket: { structure: { championRosterId: 'p1', runnerUpRosterId: 'p2' } }, rosters: [
          { id: 'p1', ownerId: 'u1', wins: 10, losses: 4, ties: 0, pointsFor: 1500 },
          { id: 'p2', ownerId: 'u2', wins: 9, losses: 5, ties: 0, pointsFor: 1400 },
          { id: 'p3', ownerId: 'u3', wins: 5, losses: 9, ties: 0, pointsFor: 1200 },
          { id: 'p4', ownerId: 'u4', wins: 2, losses: 12, ties: 0, pointsFor: 1000 },
        ] },
        // A season that never finished its bracket crowned nobody here.
        { season: 2024, playoffSeeds: [], playoffBracket: null, rosters: [{ id: 'q1', ownerId: 'u1', wins: 1, losses: 1, ties: 0, pointsFor: 10 }] },
      ]) },
      leagueSeason: { findMany: vi.fn(async () => [
        { season: 2025, teamRecords: [{ ownerId: 'u4', isChampion: true, wins: 1, losses: 1, ties: 0, pointsFor: 1, pointsAgainst: 1, rosterId: 'x', managerName: 'x' }] },
        { season: 2024, teamRecords: [
          { ownerId: 'u3', isChampion: true, wins: 11, losses: 3, ties: 0, pointsFor: 1500, pointsAgainst: 1, rosterId: 'x', managerName: 'Same Name' },
          { isChampion: false, wins: 1, losses: 13, ties: 0, pointsFor: 900, pointsAgainst: 1, rosterId: 'y', managerName: 'Same Name' },
        ] },
      ]) },
    }
    const h = await loadLeagueHistory(prisma as never, 'L1', 2026)
    expect(prisma.redraftSeason.findMany.mock.calls[0][0]).toMatchObject({ where: { leagueId: 'L1', season: { lt: 2026 } } })
    expect(h.lastCompletedSeason).toBe(2025)
    expect(h.inaugural).toBe(false)
    expect(h.byOwner.get('u1')).toEqual([{ year: 2025, champion: true, runnerUp: false, madePlayoffs: true, lastPlace: false, wins: 10, losses: 4, ties: 0 }])
    expect(h.byOwner.get('u2')![0]).toMatchObject({ runnerUp: true, madePlayoffs: true })
    expect(h.byOwner.get('u4')).toEqual([{ year: 2025, champion: false, runnerUp: false, madePlayoffs: false, lastPlace: true, wins: 2, losses: 12, ties: 0 }])
    // 2024 comes from the archive; a record with no owner id is nobody's history.
    expect(h.byOwner.get('u3')!.map((f) => [f.year, f.champion, f.madePlayoffs])).toEqual([[2025, false, false], [2024, true, true]])
    const none = await loadLeagueHistory({ redraftSeason: { findMany: async () => [] }, leagueSeason: { findMany: async () => [] } } as never, 'L1', 2026)
    expect(none).toMatchObject({ lastCompletedSeason: null, inaugural: true })
  })
})

describe('publishing a sealed round', () => {
  const mkPrisma = (opts: { platform?: string; stories?: Array<Record<string, unknown>>; history?: boolean } = {}) => {
    const stories = opts.stories ?? []
    const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `st${stories.length + 1}`, ...data }; stories.push(row); return row })
    const update = vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { Object.assign(stories.find((s) => s.id === where.id) ?? {}, data); return {} })
    const matchup = (id: string, home: string, away: string, hs: number | null, as: number | null, hSeed: number, aSeed: number, next: string | null) => ({
      id, homeRosterId: home, awayRosterId: away, homeSeed: hSeed, awaySeed: aSeed, homeScore: hs, awayScore: as, winnerRosterId: null, nextMatchupId: next,
      status: hs == null ? 'scheduled' : 'final', metadata: {},
    })
    const prisma = {
      redraftSeason: {
        findUnique: vi.fn(async () => ({ leagueId: 'L1', season: 2026, playoffStartWeek: 15, league: { name: 'Sunday Night', platform: opts.platform ?? 'manual', playoffWeeksPerRound: 1, settings: {} } })),
        findMany: vi.fn(async () => opts.history === false ? [] : [
          { season: 2025, playoffSeeds: [{ rosterId: 'pb' }, { rosterId: 'pa' }], playoffBracket: { structure: { championRosterId: 'pa', runnerUpRosterId: 'pb' } }, rosters: [
            { id: 'pa', ownerId: 'ua', wins: 10, losses: 4, ties: 0, pointsFor: 1500 },
            { id: 'pb', ownerId: 'ub', wins: 9, losses: 5, ties: 0, pointsFor: 1400 },
            { id: 'pc', ownerId: 'uc', wins: 5, losses: 9, ties: 0, pointsFor: 1200 },
            { id: 'pd', ownerId: 'ud', wins: 2, losses: 12, ties: 0, pointsFor: 1000 },
          ] },
        ]),
      },
      redraftPlayoffRound: { findMany: vi.fn(async () => [
        { roundNumber: 1, roundName: 'Semifinal', matchups: [matchup('m1', 'a', 'd', 140, 120, 1, 4, 'f1'), matchup('m2', 'b', 'c', 130, 110, 2, 3, 'f1')] },
        { roundNumber: 2, roundName: 'Championship', matchups: [{ ...matchup('f1', null as never, null as never, null, null, null as never, null as never, null), homeRosterId: null, awayRosterId: null }] },
      ]) },
      redraftRoster: { findMany: vi.fn(async () => [
        { id: 'a', ownerId: 'ua', teamName: 'Bench Mob', ownerName: 'al', wins: 10, losses: 4, ties: 0, pointsFor: 1600, playoffSeed: 1 },
        { id: 'b', ownerId: 'ub', teamName: null, ownerName: 'Steady Eddie', wins: 9, losses: 5, ties: 0, pointsFor: 1500, playoffSeed: 2 },
        { id: 'c', ownerId: 'uc', teamName: 'Rally Caps', ownerName: 'cy', wins: 8, losses: 6, ties: 0, pointsFor: 1400, playoffSeed: 3 },
        { id: 'd', ownerId: 'ud', teamName: 'Cold Feet', ownerName: 'di', wins: 7, losses: 7, ties: 0, pointsFor: 1300, playoffSeed: 4 },
      ]) },
      redraftPlayoffSeed: { findMany: vi.fn(async () => [{ rosterId: 'a', seed: 1 }, { rosterId: 'b', seed: 2 }, { rosterId: 'c', seed: 3 }, { rosterId: 'd', seed: 4 }]) },
      redraftMatchup: { findMany: vi.fn(async () => []) },
      leagueSeason: { findMany: vi.fn(async () => []) },
      leagueStoryline: { findMany: vi.fn(async () => stories.map((s) => ({ ...s }))), create, update },
    }
    return { prisma, stories, create, update }
  }

  it('reads the round, the bracket and last season, and names the team as the weekly story does', async () => {
    const m = mkPrisma()
    const ctx = (await loadPlayoffStoryContext(m.prisma as never, 's1', 1))!
    expect(ctx).toMatchObject({ leagueId: 'L1', season: 2026, week: 15 })
    expect(ctx.input.isFinal).toBe(false)
    expect(ctx.input.next).toEqual({ roundName: 'Championship', isFinal: true, pairings: [['a', 'b']] })
    expect(ctx.input.teams.find((t) => t.id === 'b')).toMatchObject({ name: 'Steady Eddie', seed: 2, history: [expect.objectContaining({ year: 2025, runnerUp: true })] })
    expect(ctx.input.lastCompletedSeason).toBe(2025)
    expect(m.prisma.redraftPlayoffRound.findMany.mock.calls[0][0]).toMatchObject({ where: { seasonId: 's1', roundNumber: { lt: 100 } } })
  })

  it('writes one playoff_storyline row for the round and posts it to the chat once', async () => {
    const m = mkPrisma()
    const post = vi.fn(async () => ({ posted: true }))
    const out = await publishPlayoffRoundStory(m.prisma as never, 's1', 1, { post })
    expect(out).toEqual({ written: true, posted: true, storyType: 'playoff_storyline' })
    expect(m.create).toHaveBeenCalledTimes(1)
    expect(m.stories[0]).toMatchObject({ leagueId: 'L1', season: 2026, week: 15, storyType: 'playoff_storyline', source: 'deterministic', title: 'Semifinal: Steady Eddie is back in the final' })
    expect(post).toHaveBeenCalledTimes(1)
    const sent = post.mock.calls[0][0] as { leagueId: string; kind: string; dedupeKey: string; text: string }
    expect(sent).toMatchObject({ leagueId: 'L1', kind: 'playoff_story', dedupeKey: 'playoff-story:2026:1' })
    expect(sent.text.split('\n')[0]).toBe('Semifinal: Steady Eddie is back in the final')
    expect(sent.text).toContain('this is the redemption story')
    expect(sent.text).not.toContain('—')

    // A re-run of the scorer rewrites the same row and does not ask the chat again.
    const again = await publishPlayoffRoundStory(m.prisma as never, 's1', 1, { post })
    expect(again).toMatchObject({ written: true, posted: false })
    expect(m.create).toHaveBeenCalledTimes(1)
    expect(m.stories).toHaveLength(1)
    expect((m.stories[0].metadata as Record<string, unknown>).chatSettled).toBe(true)
    expect(post).toHaveBeenCalledTimes(1)

    // The advance's own call finds the round told and reads nothing more.
    const rounds = m.prisma.redraftPlayoffRound.findMany.mock.calls.length
    expect(await publishPlayoffRoundStory(m.prisma as never, 's1', 1, { post, onlyIfMissing: true })).toMatchObject({ written: false, posted: false, reason: 'already_told' })
    expect(m.prisma.redraftPlayoffRound.findMany.mock.calls.length).toBe(rounds)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('a chat post that failed is offered again; a duplicate or a switched-off league is settled', async () => {
    const m = mkPrisma()
    const failing = vi.fn(async () => ({ posted: false, reason: 'error' }))
    await publishPlayoffRoundStory(m.prisma as never, 's1', 1, { post: failing })
    expect((m.stories[0].metadata as Record<string, unknown>).chatSettled).toBeUndefined()
    const ok = vi.fn(async () => ({ posted: true }))
    expect(await publishPlayoffRoundStory(m.prisma as never, 's1', 1, { post: ok, onlyIfMissing: true })).toMatchObject({ written: false, posted: true })
    expect(ok).toHaveBeenCalledTimes(1)
    expect(m.create).toHaveBeenCalledTimes(1)

    const off = mkPrisma()
    const disabled = vi.fn(async () => ({ posted: false, reason: 'disabled' }))
    await publishPlayoffRoundStory(off.prisma as never, 's1', 1, { post: disabled })
    await publishPlayoffRoundStory(off.prisma as never, 's1', 1, { post: disabled })
    expect(disabled).toHaveBeenCalledTimes(1)
  })

  it('the final writes a championship_storyline row of its own, beside the semifinal one', async () => {
    const m = mkPrisma()
    const post = vi.fn(async () => ({ posted: true }))
    await publishPlayoffRoundStory(m.prisma as never, 's1', 1, { post })
    m.prisma.redraftPlayoffRound.findMany.mockImplementation(async () => [
      { roundNumber: 1, roundName: 'Semifinal', matchups: [
        { id: 'm1', homeRosterId: 'a', awayRosterId: 'd', homeSeed: 1, awaySeed: 4, homeScore: 140, awayScore: 120, winnerRosterId: 'a', nextMatchupId: 'f1', status: 'final', metadata: {} },
        { id: 'm2', homeRosterId: 'b', awayRosterId: 'c', homeSeed: 2, awaySeed: 3, homeScore: 130, awayScore: 110, winnerRosterId: 'b', nextMatchupId: 'f1', status: 'final', metadata: {} },
      ] },
      { roundNumber: 2, roundName: 'Championship', matchups: [
        { id: 'f1', homeRosterId: 'a', awayRosterId: 'b', homeSeed: 1, awaySeed: 2, homeScore: 118, awayScore: 126.5, winnerRosterId: null, nextMatchupId: null, status: 'final', metadata: {} },
      ] },
    ] as never)
    const out = await publishPlayoffRoundStory(m.prisma as never, 's1', 2, { post })
    expect(out).toEqual({ written: true, posted: true, storyType: 'championship_storyline' })
    expect(m.stories).toHaveLength(2)
    expect(m.stories[1]).toMatchObject({ storyType: 'championship_storyline', week: 16, title: 'Redemption: Steady Eddie wins the title' })
    expect(String(m.stories[1].body)).toContain('Path to the title: Semifinal: beat Rally Caps 130.0-110.0; Championship: beat Bench Mob 126.5-118.0')
    expect((post.mock.calls[1][0] as { dedupeKey: string }).dedupeKey).toBe('playoff-story:2026:2')
    // The semifinal row was not touched by the final.
    expect(m.stories[0]).toMatchObject({ storyType: 'playoff_storyline', week: 15 })
  })

  it('a first-season league still gets its story; an import, an unscored round and a caller on another database get no chat post', async () => {
    const fresh = mkPrisma({ history: false })
    const post = vi.fn(async () => ({ posted: true }))
    await publishPlayoffRoundStory(fresh.prisma as never, 's1', 1, { post })
    expect(fresh.stories[0].title).toBe('Semifinal: Bench Mob and Steady Eddie advance')

    const imported = mkPrisma({ platform: 'sleeper' })
    expect(await publishPlayoffRoundStory(imported.prisma as never, 's1', 1, { post })).toMatchObject({ written: false, reason: 'no_story' })
    expect(await publishPlayoffRoundStory(fresh.prisma as never, 's1', 2, { post })).toMatchObject({ written: false, reason: 'no_story' })
    expect(post).toHaveBeenCalledTimes(1)

    const other = mkPrisma()
    expect(await publishPlayoffRoundStory(other.prisma as never, 's1', 1, { post, postToChat: false })).toMatchObject({ written: true, posted: false })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('never throws at the scorer: a failed read is logged and reported', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken = { redraftSeason: { findUnique: vi.fn(async () => { throw new Error('db down') }) } }
    expect(await publishPlayoffRoundStorySafely(broken as never, 's1', 1)).toEqual({ written: false, posted: false, reason: 'error' })
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})

describe('the League page', () => {
  it('reads the playoff and championship stories with the weekly one', () => {
    expect(LEAGUE_PAGE_STORY_TYPES).toEqual(['weekly_storyline', 'playoff_storyline', 'championship_storyline'])
  })
})
