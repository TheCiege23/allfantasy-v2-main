/**
 * 2026-12-03 (owner): the playoff and championship stories skipped the LOWER bracket. The consolation bracket, the
 * toilet bowl and the third-place game now get a short story of their own: a `consolation_storyline` row per season
 * and round, posted once to the league chat through the same `postChimmyMoment` path, and never before the title
 * bracket's story of the same round, which stays the headline.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  buildLowerBracketStory,
  buildPlayoffStory,
  CONSOLATION_STORY_TYPE,
  LEAGUE_PAGE_STORY_TYPES,
  type LowerBracketStoryInput,
  type PlayoffStoryGame,
  type PlayoffStoryTeam,
} from '@/lib/redraft/playoffStoryBuilder'
import { loadLowerBracketStoryContext, publishLowerBracketStory, publishPlayoffRoundStory } from '@/lib/redraft/playoffStoryline'
import { scoreActivePlayoffRound } from '@/lib/playoff-runtime/playoffRoundScoring'

const team = (id: string, name: string, seed: number | null): PlayoffStoryTeam => ({ id, name, seed, wins: 7, losses: 7, ties: 0, pointsFor: 1400 })
const game = (homeId: string, awayId: string, homeScore: number, awayScore: number, over: Partial<PlayoffStoryGame> = {}): PlayoffStoryGame => ({
  homeId, awayId, homeScore, awayScore, winnerId: homeScore >= awayScore ? homeId : awayId, ...over,
})
const teams = [team('a', 'Bench Mob', 1), team('b', 'Steady Eddies', 2), team('c', 'Rally Caps', 3), team('d', 'Cold Feet', 4), team('e', 'Also Rans', null), team('f', 'Basement Boys', null)]
const lowerInput = (over: Partial<LowerBracketStoryInput> = {}): LowerBracketStoryInput => ({
  leagueName: 'Sunday Night', season: 2026, roundNumber: 2, roundName: null, mode: 'consolation',
  games: [game('e', 'f', 112.3, 98.7)], isLowerFinal: true, thirdPlace: null, teams, ...over,
})
const text = (s: { title: string; summary: string; body: string }) => `${s.title}\n${s.summary}\n${s.body}`

describe('the lower-bracket story builder', () => {
  it('the consolation winner, and the No. 1 pick only when the stored setting moves the draft order', () => {
    const s = buildLowerBracketStory(lowerInput())!
    expect(s.storyType).toBe(CONSOLATION_STORY_TYPE)
    expect(s.title).toBe('Consolation round 2: Also Rans wins the consolation bracket')
    expect(s.summary).toBe('Also Rans beat Basement Boys 112.3-98.7 to win the consolation bracket.')
    expect(s.summary).not.toContain('pick')
    expect(s.metadata).toMatchObject({ kind: 'lower_bracket_round', round: 2, angle: 'consolation_champion' })
    const withPick = buildLowerBracketStory(lowerInput({ firstPickTo: 'winner' }))!
    expect(withPick.summary).toContain('and next season’s No. 1 pick')
    expect(text(withPick)).not.toContain('—')
  })

  it('the toilet bowl final decides last place', () => {
    const s = buildLowerBracketStory(lowerInput({ mode: 'toilet_bowl', roundName: 'Toilet Bowl Final', firstPickTo: 'loser' }))!
    expect(s.title).toBe('Toilet Bowl Final: Basement Boys finishes last')
    expect(s.summary).toBe('Basement Boys lost the Toilet Bowl final to Also Rans, 98.7-112.3, and finishes last and takes next season’s No. 1 pick.')
    expect(s.metadata.angle).toBe('last_place')
  })

  it('the third-place game, told alone or beside the lower final', () => {
    const alone = buildLowerBracketStory(lowerInput({ games: [], isLowerFinal: false, thirdPlace: game('c', 'd', 120, 101) }))!
    expect(alone.title).toBe('Third-place game: Rally Caps takes third place')
    expect(alone.body).toBe('Third place: 3-seed Rally Caps beat Cold Feet 120.0-101.0')
    const both = buildLowerBracketStory(lowerInput({ thirdPlace: game('c', 'd', 120, 101) }))!
    expect(both.metadata.angles).toEqual(['consolation_champion', 'third_place'])
    expect(both.summary).toContain('to finish third')
    expect(both.body.split('\n')).toHaveLength(2)
  })

  it('a top seed that fell to the lower bracket, from the stored seed only', () => {
    const s = buildLowerBracketStory(lowerInput({ games: [game('a', 'f', 130, 90)], isLowerFinal: false, roundName: 'Consolation Semifinal' }))!
    expect(s.title).toBe('Consolation Semifinal: 1-seed Bench Mob drops to the consolation bracket')
    expect(s.metadata.angles).toEqual(['top_seed_fell', 'lower_round'])
  })

  it('nothing decided, no story; and it stays shorter than the title story', () => {
    expect(buildLowerBracketStory(lowerInput({ games: [game('e', 'f', 100, 100, { winnerId: null })] }))).toBeNull()
    expect(buildLowerBracketStory(lowerInput({ games: [] }))).toBeNull()
    const lower = buildLowerBracketStory(lowerInput({ thirdPlace: game('c', 'd', 120, 101) }))!
    const title = buildPlayoffStory({
      leagueName: 'Sunday Night', season: 2026, isFinal: true, teams, fieldSize: 4,
      round: { roundNumber: 2, roundName: 'Championship', games: [game('a', 'b', 150.4, 131.2)] },
      earlierRounds: [{ roundNumber: 1, roundName: 'Semifinal', games: [game('a', 'd', 140, 120), game('b', 'c', 130, 110)] }],
    })!
    expect(text(lower).length).toBeLessThan(text(title).length)
  })

  it('is not one of the League page story types, so the championship stays the headline', () => {
    expect(LEAGUE_PAGE_STORY_TYPES).not.toContain(CONSOLATION_STORY_TYPE)
  })
})

describe('publishing the lower-bracket story', () => {
  const mk = (opts: { stories?: Array<Record<string, unknown>>; settings?: unknown; leagueType?: string } = {}) => {
    const stories = opts.stories ?? []
    const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `st${stories.length + 1}`, ...data }; stories.push(row); return row })
    const update = vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { Object.assign(stories.find((s) => s.id === where.id) ?? {}, data); return {} })
    const m = (id: string, home: string, away: string, hs: number, as: number, hSeed: number | null, aSeed: number | null, metadata: Record<string, unknown> = {}) => ({
      id, homeRosterId: home, awayRosterId: away, homeSeed: hSeed, awaySeed: aSeed, homeScore: hs, awayScore: as, winnerRosterId: null, nextMatchupId: null, status: 'final', metadata,
    })
    const prisma = {
      redraftSeason: {
        findUnique: vi.fn(async () => ({
          leagueId: 'L1', season: 2026, playoffStartWeek: 15,
          league: { name: 'Sunday Night', platform: 'manual', playoffWeeksPerRound: 1, settings: opts.settings ?? {}, sport: 'NFL', leagueType: opts.leagueType ?? 'redraft', isDynasty: false },
          playoffBracket: { structure: { lowerBracket: 'consolation' } },
        })),
        findMany: vi.fn(async () => []),
      },
      redraftPlayoffRound: { findMany: vi.fn(async ({ where }: { where: { roundNumber?: { lt: number } } }) => [
        { roundNumber: 1, roundName: 'Semifinal', matchups: [m('s1', 'a', 'd', 140, 120, 1, 4), m('s2', 'b', 'c', 130, 110, 2, 3)] },
        { roundNumber: 2, roundName: 'Championship', matchups: [m('f1', 'a', 'b', 150.4, 131.2, 1, 2), m('t1', 'c', 'd', 120, 101, 3, 4, { bracketType: 'third_place' })] },
        { roundNumber: 102, roundName: 'Consolation Final', matchups: [m('c1', 'e', 'f', 112.3, 98.7, 1, 2, { bracketType: 'consolation' })] },
      ].filter((r) => where.roundNumber?.lt == null || r.roundNumber < where.roundNumber.lt)) },
      redraftRoster: { findMany: vi.fn(async () => teams.map((t) => ({ id: t.id, ownerId: `u${t.id}`, teamName: t.name, ownerName: t.id, wins: 7, losses: 7, ties: 0, pointsFor: 1400, playoffSeed: t.seed }))) },
      redraftPlayoffSeed: { findMany: vi.fn(async () => teams.filter((t) => t.seed != null).map((t) => ({ rosterId: t.id, seed: t.seed }))) },
      redraftMatchup: { findMany: vi.fn(async () => []) },
      leagueSeason: { findMany: vi.fn(async () => []) },
      leagueStoryline: {
        findMany: vi.fn(async ({ where }: { where: { storyType: string | { in: string[] } } }) => stories
          .filter((s) => (typeof where.storyType === 'string' ? s.storyType === where.storyType : where.storyType.in.includes(String(s.storyType))))
          .map((s) => ({ ...s }))),
        create, update,
      },
    }
    return { prisma, stories, create }
  }

  it('reads the lower final, the third-place game and the title seeds (not the lower bracket’s own)', async () => {
    const ctx = (await loadLowerBracketStoryContext(mk().prisma as never, 's1', 2))!
    expect(ctx).toMatchObject({ leagueId: 'L1', season: 2026, week: 16 })
    expect(ctx.input).toMatchObject({ roundNumber: 2, roundName: 'Consolation Final', mode: 'consolation', isLowerFinal: true, firstPickTo: null })
    expect(ctx.input.games).toHaveLength(1)
    expect(ctx.input.thirdPlace).toMatchObject({ homeId: 'c', winnerId: 'c', thirdPlace: true })
    expect(ctx.input.teams.find((t) => t.id === 'e')!.seed).toBeNull()
  })

  it('the No. 1 pick is named only where the league’s stored setting moves the draft order', async () => {
    const settings = { playoff_structure: { consolation_plays_for: 'pick', consolation_plays_for_sets_draft_order: true } }
    expect((await loadLowerBracketStoryContext(mk({ settings, leagueType: 'dynasty' }).prisma as never, 's1', 2))!.input.firstPickTo).toBe('winner')
    // A redraft league never lets the lower bracket move the draft order.
    expect((await loadLowerBracketStoryContext(mk({ settings, leagueType: 'redraft' }).prisma as never, 's1', 2))!.input.firstPickTo).toBeNull()
  })

  it('waits for the championship story: nothing is written or posted before it', async () => {
    const x = mk()
    const post = vi.fn(async () => ({ posted: true }))
    expect(await publishLowerBracketStory(x.prisma as never, 's1', 2, { post })).toEqual({ written: false, posted: false, reason: 'waiting_for_title_story' })
    expect(x.create).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })

  it('the championship posts first, then one consolation_storyline row and one chat post; a re-run posts nothing', async () => {
    const x = mk()
    const post = vi.fn(async () => ({ posted: true }))
    await publishPlayoffRoundStory(x.prisma as never, 's1', 2, { post })
    const out = await publishLowerBracketStory(x.prisma as never, 's1', 2, { post })
    expect(out).toEqual({ written: true, posted: true })
    expect(x.stories.map((s) => s.storyType)).toEqual(['championship_storyline', 'consolation_storyline'])
    expect(x.stories[1]).toMatchObject({ week: 16, source: 'deterministic', title: 'Consolation Final: Also Rans wins the consolation bracket' })
    expect(post.mock.calls.map((c) => (c[0] as { dedupeKey: string }).dedupeKey)).toEqual(['playoff-story:2026:2', 'consolation-story:2026:2'])
    expect((post.mock.calls[1][0] as { kind: string }).kind).toBe('playoff_story')

    expect(await publishLowerBracketStory(x.prisma as never, 's1', 2, { post })).toMatchObject({ written: true, posted: false })
    expect(await publishLowerBracketStory(x.prisma as never, 's1', 2, { post, onlyIfMissing: true })).toMatchObject({ written: false, reason: 'already_told' })
    expect(x.stories.filter((s) => s.storyType === CONSOLATION_STORY_TYPE)).toHaveLength(1)
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('a championship post that has not gone out yet holds the lower post back', async () => {
    const x = mk()
    await publishPlayoffRoundStory(x.prisma as never, 's1', 2, { post: async () => ({ posted: false, reason: 'error' }) })
    const post = vi.fn(async () => ({ posted: true }))
    expect(await publishLowerBracketStory(x.prisma as never, 's1', 2, { post })).toEqual({ written: true, posted: false, reason: 'waiting_for_title_post' })
    expect(post).not.toHaveBeenCalled()
  })
})

describe('the scorer tells the lower bracket after the title bracket', () => {
  it('calls the title story first, then the lower story for the same round', async () => {
    const calls: string[] = []
    const matchup = (id: string, round: number) => ({
      id, homeRosterId: `${id}-home`, awayRosterId: `${id}-away`, homeScore: null, awayScore: null, winnerRosterId: null, status: 'scheduled',
      metadata: { bracketType: round >= 100 ? 'consolation' : 'championship' },
    })
    const rounds = [{ roundNumber: 2, status: 'active', matchups: [matchup('f1', 2)] }, { roundNumber: 102, status: 'active', matchups: [matchup('c1', 102)] }]
    const db = {
      redraftSeason: {
        findFirst: vi.fn(async () => ({ id: 's1', leagueId: 'L1', season: 2026, status: 'playoffs', currentWeek: 16, playoffStartWeek: 15 })),
        update: vi.fn(async (args: unknown) => args),
      },
      redraftPlayoffRound: { findMany: vi.fn(async ({ where }: { where: { roundNumber: { lt?: number; gte?: number } } }) =>
        rounds.filter((r) => (where.roundNumber.lt != null ? r.roundNumber < where.roundNumber.lt : r.roundNumber >= where.roundNumber.gte!))) },
      league: { findFirst: vi.fn(async () => ({ playoffWeeksPerRound: 1 })) },
      redraftPlayoffMatchup: { update: vi.fn(async (args: unknown) => args) },
    }
    await scoreActivePlayoffRound({ seasonId: 's1', calendarWeek: 16 }, {
      prisma: db as never,
      finalizeWeek: (async () => ({ finalized: true, alreadyFinal: false, refusal: null })) as never,
      scoreRoster: (async (args: { rosterId: string }) => ({ rosterId: args.rosterId, points: args.rosterId.endsWith('home') ? 120 : 100, allFinal: true })) as never,
      publishRoundStory: async (_p, _s, n) => { calls.push(`title:${n}`) },
      publishLowerBracketStory: async (_p, _s, n, options) => { calls.push(`lower:${n}:${options.onlyIfMissing}`) },
    })
    expect(calls).toEqual(['title:2', 'lower:2:false'])
  })
})
