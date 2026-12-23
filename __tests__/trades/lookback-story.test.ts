import { describe, expect, it } from 'vitest'
import { anniversaryYears, lookbackFacts, lookbackStory, pickLookbacks, tradingTrend, tradingTrendLine, TREND_MIN_TRADES } from '@/lib/trades/lookbackStory'
import type { GradedTrade, TradeAsset, TradePickAsset, TradeSideGrade } from '@/lib/trade-intel/sleeperTradeGradeService'

/*
 * The look-back story is words built from a results ledger. Each test below pins one fact the words must carry,
 * or one thing they must not say.
 */

const player = (name: string, credited: Record<string, number>): TradeAsset => ({
  playerId: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  position: 'WR',
  pointsBySeason: credited,
  creditedBySeason: credited,
  departed: null,
  gamesMissedBySeason: {},
})

const pick = (label: string, o: Partial<TradePickAsset> & { became?: string; credited?: Record<string, number> } = {}): TradePickAsset => ({
  season: label.slice(0, 4),
  round: 1,
  originalRosterId: 1,
  label,
  resolved: o.became
    ? { playerId: o.became.toLowerCase(), name: o.became, position: 'WR', creditedBySeason: o.credited ?? {}, departed: null }
    : null,
  pending: o.pending ?? !o.became,
  rerouted: o.rerouted ?? false,
})

const side = (o: Partial<TradeSideGrade> & { ownerId: string }): TradeSideGrade => ({
  rosterId: 1,
  managerName: 'manager',
  teamName: null,
  avatar: null,
  playersIn: [],
  playersOut: [],
  picksIn: [],
  picksOut: [],
  madePlayoffs: null,
  seasonNets: [{ season: '2024', net: 0, partial: false }],
  cumulativeNet: 0,
  initialGrade: 'C',
  currentGrade: 'C',
  trend: 'steady',
  ...o,
})

/** A two-team trade: what `me` received is what `them` sent, as the ledger writes it. */
type SideOptions = Omit<Partial<TradeSideGrade>, 'ownerId'>
function trade(me: SideOptions, o: Partial<GradedTrade> = {}, them: SideOptions = {}): GradedTrade {
  const mine = side({ ownerId: 'me', ...me })
  const theirs = side({
    ownerId: 'them',
    teamName: 'Trade Deadline Thieves',
    playersIn: mine.playersOut,
    playersOut: mine.playersIn,
    picksIn: mine.picksOut,
    picksOut: mine.picksIn,
    ...them,
  })
  return { id: '111:900', season: '2024', week: 6, createdIso: '2024-10-24T15:00:00.000Z', multiTeam: false, tie: false, sides: [mine, theirs], hasPendingPicks: false, ...o }
}

describe('lookbackFacts: what one trade has done since', () => {
  it('adds up each side from the points credited while a player stayed, across every season', () => {
    const facts = lookbackFacts(
      trade({
        playersIn: [player('Parker Vance', { '2024': 120.5, '2025': 200.3 }), player('Kai Brightwater', { '2024': 40 })],
        playersOut: [player('Rico Valdez', { '2024': 90.2, '2025': 60 })],
      }),
      'me',
      2,
    )!
    expect(facts.gotPoints).toBe(360.8)
    expect(facts.gavePoints).toBe(150.2)
    expect(facts.net).toBe(210.6)
    expect(facts.standing).toBe('ahead')
    expect(facts.got.map((l) => l.name)).toEqual(['Parker Vance', 'Kai Brightwater'])
    expect(facts.partner).toBe('Trade Deadline Thieves')
  })

  it('reads the same trade from the other team as the mirror image', () => {
    const t = trade({ playersIn: [player('Parker Vance', { '2024': 300 })], playersOut: [player('Rico Valdez', { '2024': 100 })] })
    const theirs = lookbackFacts(t, 'them', 1)!
    expect(theirs.gotPoints).toBe(100)
    expect(theirs.gavePoints).toBe(300)
    expect(theirs.net).toBe(-200)
    expect(theirs.standing).toBe('behind')
  })

  it('calls it even inside the ledger’s own tie band, and not one point past it', () => {
    const at = (net: number) =>
      lookbackFacts(trade({ playersIn: [player('A', { '2024': 100 + net })], playersOut: [player('B', { '2024': 100 })] }), 'me', 1)!.standing
    expect(at(60)).toBe('even')
    expect(at(-60)).toBe('even')
    expect(at(60.1)).toBe('ahead')
    expect(at(-60.1)).toBe('behind')
  })

  it('counts a pick as the player it became, and says which pick', () => {
    const facts = lookbackFacts(
      trade({ picksOut: [pick('2025 round 1', { became: 'Rome Odunze', credited: { '2025': 188.4 } })], playersIn: [player('Parker Vance', { '2024': 50 })] }),
      'me',
      1,
    )!
    expect(facts.gave).toEqual([{ name: 'Rome Odunze', points: 188.4, fromPick: '2025 round 1' }])
    expect(facts.unusedPicks).toEqual({ got: [], gave: [] })
    expect(facts.uncountedPicks).toEqual([])
  })

  it('lists a pick for a draft still ahead as unused, on the side it sits', () => {
    const facts = lookbackFacts(trade({ playersIn: [player('Parker Vance', { '2024': 50 })], picksOut: [pick('2027 round 1')], picksIn: [pick('2027 round 3')] }), 'me', 1)!
    expect(facts.unusedPicks).toEqual({ got: ['2027 round 3'], gave: ['2027 round 1'] })
    expect(facts.uncountedPicks).toEqual([])
    expect(facts.gave).toEqual([])
  })

  it('never calls a pick unused once its draft year has come: with no player on file it is only "not in the count"', () => {
    // Seen on production 2026-12-23: a 2024 pick in a 2023 trade, still without a player three years on.
    const t = trade({ playersOut: [player('Dalton Schultz', { '2024': 46.5 })], picksIn: [pick('2025 round 3')] }) // made 2024-10-24
    const oneYear = lookbackFacts(t, 'me', 1)! // told in 2025: the pick's own year
    expect(oneYear.unusedPicks).toEqual({ got: [], gave: [] })
    expect(oneYear.uncountedPicks).toEqual(['2025 round 3'])
    const future = lookbackFacts(trade({ playersOut: [player('Dalton Schultz', { '2024': 46.5 })], picksIn: [pick('2026 round 3')] }), 'me', 1)!
    expect(future.unusedPicks.got).toEqual(['2026 round 3'])
    expect(lookbackFacts(trade({ playersOut: [player('Dalton Schultz', { '2024': 46.5 })], picksIn: [pick('2026 round 3')] }), 'me', 2)!.uncountedPicks).toEqual(['2026 round 3'])
  })

  it('leaves a pick that was traded again out of the count, and says how many', () => {
    const facts = lookbackFacts(
      trade({ playersIn: [player('Parker Vance', { '2024': 50 })], picksOut: [pick('2025 round 2', { became: 'Someone Else', credited: { '2025': 400 }, rerouted: true })] }),
      'me',
      1,
    )!
    expect(facts.gave).toEqual([])
    expect(facts.gavePoints).toBe(0)
    expect(facts.picksTradedAgain).toBe(1)
    expect(facts.unusedPicks.gave).toEqual([])
  })

  it('has no story when nothing has scored and no pick has been used', () => {
    expect(lookbackFacts(trade({ playersIn: [player('A', {})], playersOut: [player('B', {})], picksOut: [pick('2027 round 1')] }), 'me', 1)).toBeNull()
  })

  it('has a story when a used pick is the only thing that has happened, even at zero points', () => {
    expect(lookbackFacts(trade({ picksIn: [pick('2025 round 1', { became: 'Rome Odunze', credited: {} })], playersOut: [player('B', {})] }), 'me', 1)).not.toBeNull()
  })

  it('has no story for a reader who is not in the trade, or for a trade with more than two teams', () => {
    const t = trade({ playersIn: [player('A', { '2024': 100 })] })
    expect(lookbackFacts(t, 'someone-else', 1)).toBeNull()
    expect(lookbackFacts(t, '', 1)).toBeNull()
    expect(lookbackFacts({ ...t, multiTeam: true }, 'me', 1)).toBeNull()
    expect(lookbackFacts({ ...t, sides: [...t.sides, side({ ownerId: 'third' })] }, 'me', 1)).toBeNull()
  })

  it('carries FAAB and whether the newest season is still being played', () => {
    const facts = lookbackFacts(
      trade({ playersOut: [player('B', { '2024': 80 })], faabIn: 25, faabOut: 0, seasonNets: [{ season: '2024', net: -80, partial: false }, { season: '2025', net: 0, partial: true }] }),
      'me',
      1,
    )!
    expect(facts.faabGot).toBe(25)
    expect(facts.faabGave).toBe(0)
    expect(facts.seasonInProgress).toBe(true)
  })

  it('does not say the season is in play when nobody in the trade is still on the roster he went to', () => {
    const gone = { ...player('B', { '2024': 80 }), departed: { season: '2025', week: 8, via: 'dropped' as const } }
    const nets = [{ season: '2024', net: -80, partial: false }, { season: '2025', net: 0, partial: true }]
    expect(lookbackFacts(trade({ playersOut: [gone], seasonNets: nets }), 'me', 1)!.seasonInProgress).toBe(false)
    const draftedAndHeld = pick('2025 round 1', { became: 'Rome Odunze', credited: { '2025': 10 } })
    expect(lookbackFacts(trade({ playersOut: [gone], picksIn: [draftedAndHeld], seasonNets: nets }), 'me', 1)!.seasonInProgress).toBe(true)
  })
})

describe('lookbackStory: the words', () => {
  const facts = lookbackFacts(
    trade({
      playersIn: [player('Parker Vance', { '2024': 312.4, '2025': 200 })],
      playersOut: [player('Rico Valdez', { '2024': 301.8 })],
    }),
    'me',
    2,
  )!

  it('says how long ago, who with, what each side has scored, and who is ahead', () => {
    const story = lookbackStory(facts)
    expect(story.title).toBe('Two years later: your trade with Trade Deadline Thieves')
    expect(story.lines).toEqual([
      'You are 210.6 points ahead.',
      'You got Parker Vance: 512.4 points for you since.',
      'You sent Rico Valdez: 301.8 points for Trade Deadline Thieves.',
    ])
    expect(story.body).toBe(story.lines.join(' '))
  })

  it('says the same in Spanish, with names left as they are', () => {
    const story = lookbackStory(facts, 'es')
    expect(story.title).toBe('Dos años después: tu intercambio con Trade Deadline Thieves')
    expect(story.lines).toEqual([
      'Vas 210.6 puntos arriba.',
      'Recibiste a Parker Vance: 512.4 puntos para ti desde entonces.',
      'Enviaste a Rico Valdez: 301.8 puntos para Trade Deadline Thieves.',
    ])
  })

  it('names two players a side and counts the rest', () => {
    const many = lookbackFacts(
      trade({ playersIn: [player('A One', { '2024': 30 }), player('B Two', { '2024': 20 }), player('C Three', { '2024': 10 }), player('D Four', { '2024': 5 })], playersOut: [player('Z', { '2024': 1 })] }),
      'me',
      1,
    )!
    expect(lookbackStory(many).lines[1]).toBe('You got A One, B Two and 2 more: 65 points for you since.')
  })

  it('says behind and even in plain words', () => {
    const behind = lookbackFacts(trade({ playersIn: [player('A', { '2024': 10 })], playersOut: [player('B', { '2024': 200 })] }), 'me', 1)!
    const even = lookbackFacts(trade({ playersIn: [player('A', { '2024': 110 })], playersOut: [player('B', { '2024': 100 })] }), 'me', 1)!
    expect(lookbackStory(behind).lines).toContain('You are 190 points behind.')
    expect(lookbackStory(even).lines).toContain('It is about even: 10 points apart.')
    expect(lookbackStory(behind, 'es').lines).toContain('Vas 190 puntos abajo.')
  })

  it('names the pick a drafted player came from', () => {
    const drafted = lookbackFacts(
      trade({ playersIn: [player('Parker Vance', { '2024': 50 })], picksOut: [pick('2025 round 1', { became: 'Rome Odunze', credited: { '2025': 188.4 } })] }),
      'me',
      1,
    )!
    expect(lookbackStory(drafted).lines[2]).toBe('You sent Rome Odunze (the 2025 round 1 pick): 188.4 points for Trade Deadline Thieves.')
  })

  it('says a trade with an unused pick is not settled, and never calls it for either team early', () => {
    const open = lookbackFacts(trade({ playersIn: [player('Parker Vance', { '2024': 150 })], picksOut: [pick('2027 round 1')] }), 'me', 1)!
    const lines = lookbackStory(open).lines
    expect(lines).toContain('The 2027 round 1 pick has not been used yet, so this one is not settled.')
    const two = lookbackFacts(trade({ playersIn: [player('Parker Vance', { '2024': 150 })], picksOut: [pick('2027 round 1'), pick('2028 round 2')] }), 'me', 1)!
    expect(lookbackStory(two).lines).toContain('2 picks have not been used yet, so this one is not settled.')
    expect(lookbackStory(open, 'es').lines).toContain('La selección 2027 ronda 1 aún no se ha usado, así que esto no está decidido.')
  })

  it('says a pick with no player on file is not in the count, and does not say it is unused', () => {
    const one = lookbackFacts(trade({ playersIn: [player('Parker Vance', { '2024': 150 })], picksOut: [pick('2025 round 3')] }), 'me', 1)!
    const text = lookbackStory(one).lines.join(' ')
    expect(text).toContain('The 2025 round 3 pick is not in the count: no player is matched to it.')
    expect(text).not.toMatch(/not been used/)
    expect(lookbackStory(one, 'es').lines).toContain('La selección 2025 ronda 3 no entra en la cuenta: no tiene jugador asignado.')
    const two = lookbackFacts(trade({ playersIn: [player('Parker Vance', { '2024': 150 })], picksOut: [pick('2025 round 3'), pick('2025 round 4')] }), 'me', 1)!
    expect(lookbackStory(two).lines).toContain('2 picks are not in the count: no player is matched to them.')
  })

  it('mentions FAAB, a pick traded again, and a season still in play, each only when true', () => {
    const plain = lookbackStory(facts).lines.join(' ')
    expect(plain).not.toMatch(/FAAB|traded again|still being played/)
    const busy = lookbackFacts(
      trade({
        playersOut: [player('B', { '2024': 80 })],
        picksIn: [pick('2025 round 2', { became: 'X', rerouted: true })],
        faabIn: 25,
        seasonNets: [{ season: '2025', net: -80, partial: true }],
      }),
      'me',
      1,
    )!
    const lines = lookbackStory(busy).lines
    expect(lines).toContain('You also got $25 of FAAB.')
    expect(lines).toContain('One pick was traded again before its draft; what it became belongs to that later trade.')
    expect(lines).toContain('This season is still being played, so the points will keep moving.')
  })

  it('prints no grade letter and no guess about the future', () => {
    for (const lang of ['en', 'es'] as const) {
      const text = [lookbackStory(facts, lang).title, ...lookbackStory(facts, lang).lines].join(' ')
      expect(text).not.toMatch(/\b[ABCDF][+-]?\b grade|grade [ABCDF]\b|should|will win|projected|proyect/i)
      expect(text).not.toMatch(/\bAI\b|\bIA\b/)
    }
  })
})

describe('which trades are due a story', () => {
  const now = new Date('2026-12-23T18:00:00.000Z')

  it('is due for a week from each of the first three anniversaries, and not a day early', () => {
    expect(anniversaryYears('2025-12-23T18:00:00.000Z', now)).toBe(1)
    expect(anniversaryYears('2025-12-17T00:00:00.000Z', now)).toBe(1)
    expect(anniversaryYears('2024-12-20T12:00:00.000Z', now)).toBe(2)
    expect(anniversaryYears('2023-12-19T12:00:00.000Z', now)).toBe(3)
    expect(anniversaryYears('2025-12-23T18:00:00.001Z', now)).toBeNull() // one millisecond short of a year
    expect(anniversaryYears('2025-12-16T17:59:59.000Z', now)).toBeNull() // a week and a second past
    expect(anniversaryYears('2022-12-20T12:00:00.000Z', now)).toBeNull() // the fourth year has no story
    expect(anniversaryYears('2026-12-01T12:00:00.000Z', now)).toBeNull()
    expect(anniversaryYears('not a date', now)).toBeNull()
  })

  it('gives each manager one story: the due trade with the biggest gap', () => {
    const small = trade({ playersIn: [player('A', { '2025': 120 })], playersOut: [player('B', { '2025': 100 })] }, { id: 'L:1', createdIso: '2025-12-20T12:00:00.000Z' })
    const big = trade({ playersIn: [player('C', { '2025': 20 })], playersOut: [player('D', { '2025': 300 })] }, { id: 'L:2', createdIso: '2024-12-21T12:00:00.000Z' })
    const notDue = trade({ playersIn: [player('E', { '2025': 900 })] }, { id: 'L:3', createdIso: '2025-06-01T12:00:00.000Z' })
    const picked = pickLookbacks([small, big, notDue], [{ userId: 'u-me', ownerId: 'me' }, { userId: 'u-them', ownerId: 'them' }, { userId: 'u-out', ownerId: 'outsider' }], now)
    expect(picked.map((p) => [p.userId, p.facts.tradeId, p.facts.years, p.facts.net])).toEqual([
      ['u-me', 'L:2', 2, -280],
      ['u-them', 'L:2', 2, 280],
    ])
  })

  it('skips a due trade that has no story yet', () => {
    const empty = trade({ playersIn: [player('A', {})], playersOut: [player('B', {})] }, { createdIso: '2025-12-20T12:00:00.000Z' })
    expect(pickLookbacks([empty], [{ userId: 'u-me', ownerId: 'me' }], now)).toEqual([])
  })
})

describe('tradingTrend: better or worse, compared at equal age', () => {
  const made = (season: string, firstSeasonNet: number, o: { partial?: boolean; later?: number } = {}) =>
    trade(
      { seasonNets: [{ season, net: firstSeasonNet, partial: o.partial ?? false }, ...(o.later != null ? [{ season: String(Number(season) + 1), net: o.later, partial: false }] : [])], cumulativeNet: firstSeasonNet + (o.later ?? 0) },
      { season, id: `${season}:${firstSeasonNet}:${Math.random()}` },
    )

  it('judges each trade on the season it was made in, not on its running total', () => {
    // 2023: one of three ahead in year one, but all three have piled up points since. 2024: all three ahead in year one.
    const trades = [made('2023', -50, { later: 900 }), made('2023', 0, { later: 900 }), made('2023', 45, { later: 900 }), made('2024', 60), made('2024', 70), made('2024', 80)]
    const trend = tradingTrend(trades, 'me')!
    expect(trend.earlier).toEqual({ season: '2023', trades: 3, ahead: 1, behind: 1 })
    expect(trend.later).toEqual({ season: '2024', trades: 3, ahead: 3, behind: 0 })
    expect(trend.direction).toBe('better')
  })

  it('says worse and same from the counts', () => {
    const worse = tradingTrend([made('2023', 60), made('2023', 70), made('2023', 80), made('2024', -60), made('2024', 0), made('2024', 50)], 'me')!
    expect(worse.direction).toBe('worse')
    const same = tradingTrend([made('2023', 60), made('2023', 0), made('2023', 0), made('2023', 0), made('2023', 0), made('2023', 50), made('2024', 60), made('2024', 0), made('2024', 0)], 'me')!
    expect(same.earlier.ahead / same.earlier.trades).toBe(same.later.ahead / same.later.trades)
    expect(same.direction).toBe('same')
  })

  it('counts a result inside 40 points either way as neither ahead nor behind', () => {
    const trend = tradingTrend([made('2023', 39.9), made('2023', -39.9), made('2023', 40), made('2024', -40), made('2024', 0), made('2024', 0)], 'me')!
    expect(trend.earlier).toMatchObject({ ahead: 1, behind: 0 })
    expect(trend.later).toMatchObject({ ahead: 0, behind: 1 })
  })

  it('says nothing without two seasons of enough trades', () => {
    expect(TREND_MIN_TRADES).toBe(3)
    expect(tradingTrend([made('2023', 60), made('2023', 70), made('2024', 60), made('2024', 70), made('2024', 80)], 'me')).toBeNull()
    expect(tradingTrend([made('2024', 60), made('2024', 70), made('2024', 80)], 'me')).toBeNull()
    expect(tradingTrend([], 'me')).toBeNull()
  })

  it('leaves out a trade whose first season is still being played, and other people’s trades', () => {
    const trades = [made('2023', 60), made('2023', 70), made('2023', 80), made('2024', 60), made('2024', 70), made('2024', 80, { partial: true })]
    expect(tradingTrend(trades, 'me')).toBeNull()
    expect(tradingTrend([made('2023', 60), made('2023', 70), made('2023', 80), made('2024', 60), made('2024', 70), made('2024', 80)], 'nobody')).toBeNull()
  })

  it('uses the newest two seasons that qualify', () => {
    const trades = [...['2021', '2022', '2024'].flatMap((s) => [made(s, 60), made(s, 0), made(s, 0)]), made('2023', 60)]
    const trend = tradingTrend(trades, 'me')!
    expect([trend.earlier.season, trend.later.season]).toEqual(['2022', '2024'])
  })

  it('puts the counts in the sentence, so the word can be checked', () => {
    const trend = tradingTrend([made('2023', -50), made('2023', 0), made('2023', 45), made('2023', 50), made('2023', 0), made('2024', 60), made('2024', 70), made('2024', 80), made('2024', 0), made('2024', 90), made('2024', -90)], 'me')!
    expect(tradingTrendLine(trend)).toBe('In their first season, 4 of your 6 trades from 2024 came out ahead, against 2 of 5 from 2023. You are trading better.')
    expect(tradingTrendLine(trend, 'es')).toBe('En su primera temporada, 4 de tus 6 intercambios de 2024 salieron arriba, frente a 2 de 5 en 2023. Vas mejorando.')
  })
})
