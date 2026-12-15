import React from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, within } from '@testing-library/react'

import { MyTeam } from '@/components/core-app/screens/MyTeam'
import type { LineupPlayer, MyTeamData } from '@/lib/core-app/myTeam'

const NOW = new Date('2026-08-24T20:00:00Z')

/*
 * ⚠ THIS SUITE ROTTED WITH THE CALENDAR AND HAD NOTHING TO DO WITH THE CODE.
 * Fixtures are built relative to NOW, but the screen reads the REAL clock — so
 * "a lock three days out" stopped being three days out on 2026-08-27, when the
 * wall clock caught up with NOW + 3 days. The lock countdown then rendered
 * `0:34:57`, which is CORRECT for a lock 34 minutes away, and the day-format
 * assertion failed. It would have gone red on that date no matter what shipped.
 *
 * Freezing the clock to NOW makes the fixtures mean what they say, permanently.
 * `shouldAdvanceTime` keeps timer-driven work in React and testing-library from
 * hanging on a clock that never moves.
 */
beforeAll(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(NOW)
})
afterAll(() => {
  vi.useRealTimers()
})

function player(over: Partial<LineupPlayer> = {}): LineupPlayer {
  return {
    sleeperId: over.sleeperId ?? 'p1',
    name: 'Bo Nix',
    position: 'QB',
    team: 'DEN',
    sport: 'NFL',
    imageUrl: null,
    gameContext: 'DEN vs MIA · Sun 9:05p',
    kickoff: new Date('2026-09-13T21:05:00Z'),
    preseason: false,
    venue: null,
    injuryStatus: null,
    ruledOut: false,
    projectedPoints: 19.8,
    afProjectedPoints: 22.4,
    afEngineProjectedPoints: 21.1,
    indoors: false,
    weather: null,
    market: { ownPct: 1, startPct: 0.92 },
    onBye: false,
    ...over,
  }
}

function data(over: Partial<MyTeamData> = {}): MyTeamData {
  return {
    league: { id: 'l1', name: 'SF TEP.5', platform: 'sleeper', format: 'dynasty' },
    team: {
      available: true,
      data: {
        teamName: '(F) SF TEP.5',
        ownerName: 'chxnk',
        managerAvatarUrl: 'https://sleepercdn.com/avatars/thumbs/abc',
        record: 'No game in this league has been scored yet, so there is no record to read.',
        recordKnown: false,
        rank: 4,
        pointsFor: 0,
        pointsAgainst: 0,
        teamCount: 12,
      },
    },
    starters: {
      available: true,
      data: [{ slotLabel: 'QB', player: player(), empty: false, unresolvedId: null }],
    },
    bench: { available: true, data: [player({ sleeperId: 'b1' })] },
    ir: { available: false, reason: 'nobody on injured reserve' },
    taxi: { available: false, reason: 'nobody on the taxi squad' },
    lock: {
      available: true,
      data: {
        at: new Date('2026-09-13T21:05:00Z'),
        anyEmptySlot: false,
        week: 1,
        season: 2026,
        daysAway: 3,
      },
    },
    projections: {
      available: true,
      data: {
        total: 118.4,
        projected: 8,
        unprojected: 0,
        season: '2026',
        week: 1,
        afTotal: 131.7,
        afEngineTotal: 127.3,
        afProjected: 8,
        standardComparable: true,
      },
    },
    projectionBasis: { notes: ['Tight ends get an extra 0.5 per catch on top.'], scoringKnown: true },
    nextMatchup: {
      available: true,
      data: {
        seasonYear: 2026,
        week: 1,
        you: {
          rosterId: 4, teamName: '(F) SF TEP.5', managerName: 'chxnk',
          avatarUrl: null, projected: 131.7, projectedFrom: 9, starterCount: 9,
        },
        opponent: {
          rosterId: 7, teamName: 'DynastyDan', managerName: 'dan',
          avatarUrl: null, projected: 118.2, projectedFrom: 9, starterCount: 9,
        },
        bye: false,
        unpricedReason: null,
      },
    },
    upcomingByes: [],
    rosterGrade: {
      available: true,
      data: {
        rank: 3, outOf: 12, value: 41200, median: 38000,
        strongest: { position: 'WR', value: 18400, rank: 2, outOf: 12, playerCount: 7 },
        weakest: { position: 'TE', value: 2100, rank: 11, outOf: 12, playerCount: 2 },
        pricedPlayers: 24, totalPlayers: 26,
        basis: {
          format: 'DYNASTY',
          qbFormat: 'ONE_QB',
          capturedAt: '2026-08-22T00:00:00.000Z',
          leagueScored: true,
        },
      },
    },
    liveScore: { available: false, reason: 'no live scoring' },
    ...over,
  } as MyTeamData
}

function text(ui: React.ReactElement): string {
  return (render(ui).container.textContent ?? '').replace(/\s+/g, ' ')
}

it('stacks the same roster tables with collapsible Pro and per-player Taxi eligibility', () => {
  const pro = data({
    league: { id: 'pro', name: 'Peach Bowl', sport: 'NFL', platform: 'sleeper', format: 'c2c' },
    taxi: { available: true, data: [
      { ...player({ sleeperId: 'taxi-1', name: 'First Prospect' }), tenure: null, eligibilityYearsLeft: 1 },
      { ...player({ sleeperId: 'taxi-2', name: 'Second Prospect' }), tenure: null, eligibilityYearsLeft: 0 },
      { ...player({ sleeperId: 'taxi-3', name: 'Third Prospect' }), tenure: null, eligibilityYearsLeft: null },
    ] },
  })
  const college = data({
    league: { id: 'college', name: 'Cream Bowl', sport: 'NCAAF', platform: 'fantrax', format: 'c2c' },
    starters: { available: true, data: [
      { slotLabel: 'QB', player: player({ sleeperId: 'c-qb', name: 'College Quarterback', sport: 'NCAAF' }), empty: false, unresolvedId: null },
    ] },
  })
  const { getByTestId } = render(<MyTeam data={pro} collegeRoster={college} />)
  const proSection = getByTestId('my-team-pro-roster')
  const collegeSection = getByTestId('my-team-college-roster')

  expect(proSection.nextElementSibling).toBe(collegeSection)
  const toggle = within(proSection).getByRole('button', { name: 'NFL · Peach Bowl' })
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(within(collegeSection).getByRole('heading', { name: 'NCAAF · Cream Bowl' })).toBeTruthy()
  expect(proSection.querySelector('[data-look="h2h"] .af-mt-row')).not.toBeNull()
  expect(collegeSection.querySelector('[data-look="h2h"] .af-mt-row')?.textContent).toContain('College Quarterback')
  expect(proSection.querySelector('.af-mt-taxi')?.textContent).toContain('1 season left on taxi')
  expect(proSection.querySelector('.af-mt-taxi')?.textContent).toContain('no taxi years left')
  expect(proSection.querySelectorAll('.af-mt-taxi-years')).toHaveLength(2)
  expect(collegeSection.querySelector('.af-mt-taxi')).toBeNull()
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(proSection.querySelector('.af-mt-paired-rows')?.hasAttribute('hidden')).toBe(true)
})

describe('My Team — the reported problems', () => {
  it('falls back to initials when a player headshot fails and removes a broken team crest', () => {
    const starter = player({ imageUrl: 'https://example.com/broken-player.png', logoUrl: 'https://example.com/broken-team.png' })
    const { container } = render(<MyTeam data={data({
      starters: { available: true, data: [{ slotLabel: 'QB', player: starter, empty: false, unresolvedId: null }] },
      bench: { available: false, reason: 'none' },
    })} />)
    const portrait = container.querySelector('.af-mt-portrait')!
    fireEvent.error(portrait.querySelector('img.af-mt-avatar')!)
    fireEvent.error(portrait.querySelector('img.af-mt-teamlogo')!)
    expect(portrait.querySelector('img.af-mt-teamlogo')?.getAttribute('src')).toContain('/den.png')
    fireEvent.error(portrait.querySelector('img.af-mt-teamlogo')!)
    // Two-letter initials (2026-11-26), the same mark every other player surface draws.
    expect(portrait.querySelector('.af-mt-avatar--none')?.textContent).toBe('BN')
    expect(portrait.querySelector('img.af-mt-teamlogo')).toBeNull()
    // With every crest image refused, the club still reads: its abbreviation in the same corner.
    expect(portrait.querySelector('.af-crest-abbr')?.textContent).toBe('DEN')
  })
  it.each([{ eliminated: true }, { completed: true }])('does not offer lineup fixes for an inactive team: %j', (status) => {
    const t = text(<MyTeam data={data(status)} />)
    expect(t).not.toContain('Nobody is starting in this slot')
    // Case-insensitive: the platform is "Sleeper" now, and a lowercase-only check would pass vacuously.
    expect(t).not.toMatch(/Fix in sleeper/i)
    expect(t).not.toContain('Lineup lock')
  })
  it('shows draft preparation rather than empty-slot lineup fixes before the draft', () => {
    const t = text(<MyTeam data={data({ preDraft: true })} />)
    expect(t).toContain('Draft pending')
    expect(t).not.toContain('Nobody is starting in this slot')
    expect(t).not.toMatch(/Fix in sleeper/i)
  })
  it('⚠ prices BENCH players, not only starters', () => {
    // The bench rendered a name and a status chip and nothing else, so half the
    // roster carried no number at all and could not be compared to the half
    // that did — which is the entire point of looking at a bench.
    const t = text(<MyTeam data={data()} />)
    // Both projections, twice each: once in the starting slot, once on the bench.
    expect(t.match(/22\.4/g)?.length).toBe(2)
    expect(t.match(/21\.1/g)?.length).toBe(2)
  })

  it('⚠ shows a ruled-out player as 0.0 beside the reason, not as an em dash', () => {
    const out = player({ injuryStatus: 'Out', ruledOut: true, projectedPoints: 0, afProjectedPoints: 0 })
    const t = text(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [{ slotLabel: 'RB', player: out, empty: false, unresolvedId: null }],
          },
        })}
      />,
    )
    // Abbreviated on screen now — "O" — with the full designation preserved as
    // the title, so nothing is lost for a screen reader or an unfamiliar code.
    expect(t).toContain('0.0')
    const chip = render(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [{ slotLabel: 'RB', player: out, empty: false, unresolvedId: null }],
          },
        })}
      />,
    ).container.querySelector('.af-mt-status')
    expect(chip?.textContent).toBe('O')
    expect(chip?.getAttribute('title')).toBe('Out')
  })

  it('keeps the em dash for a player we simply cannot price', () => {
    /*
     * The distinction the whole screen rests on: zero is a claim that he will
     * score nothing, and we may only make it when the league has ruled him out.
     * "No projection on file" is a different sentence and stays a dash.
     */
    const unpriced = player({ projectedPoints: null, afProjectedPoints: null, ruledOut: false })
    const t = text(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [{ slotLabel: 'WR', player: unpriced, empty: false, unresolvedId: null }],
          },
          bench: { available: false, reason: 'no bench players recorded on this roster' },
        })}
      />,
    )
    expect(t).toContain('—')
    expect(t).not.toMatch(/\b0\.0\b/)
  })

  it('⚠ counts the lock in DAYS, never as a four-digit hour', () => {
    // It printed "2321:15:08" — 97 days expressed in hours, because hours were
    // the largest unit the formatter had.
    const t = text(
      <MyTeam
        data={data({
          lock: {
            available: true,
            data: {
              at: new Date(NOW.getTime() + 3 * 86_400_000),
              anyEmptySlot: false,
              week: 1,
              season: 2026,
              daysAway: 3,
            },
          },
        })}
      />,
    )
    expect(t).toMatch(/\dd \d+h/)
    expect(t).not.toMatch(/\b\d{4,}:\d\d:\d\d\b/)
  })

  it('⚠ calls a lock months out a coverage gap instead of counting down to it', () => {
    const t = text(
      <MyTeam
        data={data({
          lock: {
            available: true,
            data: {
              at: new Date('2026-11-29T18:00:00Z'),
              anyEmptySlot: false,
              week: 13,
              season: 2026,
              daysAway: 97,
            },
          },
        })}
      />,
    )
    expect(t).toContain('97 days away')
    expect(t).toMatch(/has not been ingested/)
  })

  it('says the next kickoff once, as the top number, without claiming every player locks together', () => {
    const c = render(<MyTeam data={data()} />).container
    expect(c.querySelector('[data-chip=kickoff]')).not.toBeNull()
    expect(c.querySelector('.af-mt-lock')).toBeNull()
    expect(c.textContent).not.toContain('Week 1 locks')
  })

  it('⚠ shows the manager, whose name was imported and never rendered', () => {
    const t = text(<MyTeam data={data()} />)
    expect(t).toContain('chxnk')
    const img = render(<MyTeam data={data()} />).container.querySelector('.af-mt-crest--photo')
    expect(img?.getAttribute('src')).toContain('sleepercdn.com')
  })

  it('falls back to a monogram when the manager has no avatar', () => {
    const d = data()
    const c = render(
      <MyTeam data={data({ team: { available: true, data: { ...d.team.data!, managerAvatarUrl: null } } as never })} />,
    ).container
    expect(c.querySelector('.af-mt-crest--photo')).toBeNull()
    expect(c.querySelector('.af-mt-crest')).toBeTruthy()
  })

  it('puts BOTH weekly totals at the top', () => {
    const t = text(<MyTeam data={data()} />)
    expect(t).toContain('118.4')
    expect(t).toContain('131.7')
    expect(t).toContain('127.3')
    expect(t).toContain('Projected · Sleeper · your league')
    expect(t).toContain('Projected · AF · your league')
  })

  it('explains why the two totals differ, in the league&apos;s own rules', () => {
    expect(text(<MyTeam data={data()} />)).toContain('Tight ends get an extra 0.5')
  })

  it('says so plainly when we do not hold the league&apos;s scoring', () => {
    const t = text(
      <MyTeam
        data={data({
          projectionBasis: { notes: [], scoringKnown: false },
          projections: {
            available: true,
            data: {
              total: 118.4, projected: 8, unprojected: 0, season: '2026', week: 1,
              afTotal: null, afProjected: 0, standardComparable: true,
            },
          },
        })}
      />,
    )
    expect(t).toContain('do not hold this league')
  })

  /*
   * 🛑 LEAGUE SCORING OR NOTHING (scoring audit, 2026-09-16). The matchup totals used to fall back
   * to the generic figure; now a league we cannot score shows two dashes, and the dashes must not
   * be left to explain themselves.
   */
  it('🛑 a projected matchup with no totals says why, where the one-line read goes', () => {
    const base = data()
    if (!base.nextMatchup.available) throw new Error('fixture')
    const m = base.nextMatchup.data
    const t = text(
      <MyTeam
        data={data({
          nextMatchup: {
            available: true,
            data: {
              ...m,
              you: { ...m.you, projected: null, projectedFrom: 0 },
              opponent: { ...m.opponent!, projected: null, projectedFrom: 0 },
              unpricedReason: 'we hold no scoring settings for this league, and a generic projection would not be yours',
            },
          },
        })}
      />,
    )
    expect(t).toContain('No projected totals — we hold no scoring settings for this league')
    expect(t).not.toContain('projected ahead')
  })

  it('says both league-scored totals once, as the top number, and no pricing reason', () => {
    const c = render(<MyTeam data={data()} />).container
    const m = data().nextMatchup as { available: true; data: { you: { projected: number }; opponent: { projected: number } } }
    expect(c.querySelector('[data-chip=projected] b')?.textContent).toBe(`${m.data.you.projected.toFixed(1)}\u00a0vs\u00a0${m.data.opponent.projected.toFixed(1)}`)
    expect(c.textContent).not.toContain('No projected totals')
    expect(c.querySelector('.af-mt-matchup')).toBeNull()
  })

  it('offers to hand the question to Chimmy, seeded and unsent', () => {
    const spy = vi.fn()
    window.addEventListener('af-comms-open', spy)
    const btn = render(<MyTeam data={data()} />).container.querySelector(
      '.af-mt-ask',
    ) as HTMLButtonElement
    btn.click()
    window.removeEventListener('af-comms-open', spy)

    expect(spy).toHaveBeenCalledTimes(1)
    const detail = (spy.mock.calls[0][0] as CustomEvent).detail
    expect(detail.tab).toBe('chimmy')
    // Seeded only — the screen must not spend a request the user never sent.
    expect(detail.prefill).toContain('SF TEP.5')
  })

  it('⚠ labels taxi players TAXI, not IR', () => {
    /*
     * IR and taxi were one list and every row said "IR". A healthy rookie on
     * the taxi squad is not injured, and the label sent managers looking for a
     * problem that did not exist.
     */
    const t = text(
      <MyTeam
        data={data({
          taxi: {
            available: true,
            data: [
              {
                ...player({ sleeperId: 't1' }),
                tenure: { yearsUsed: 1, yearsAllowed: 2, yearsRemaining: 1 },
              },
            ],
          } as never,
        })}
      />,
    )
    expect(t).toContain('TAXI')
    expect(t).toContain('TaxiTaxi eligibility')
    /* The noun agrees with the count beside it — this read "1 of 2 year left" until 2026-10-03. */
    expect(t).toContain('1 year left of 2')
    expect(t).not.toContain('of 2 year left')
  })

  it('pluralises taxi years on the count it sits beside', () => {
    const t = text(
      <MyTeam
        data={data({
          taxi: {
            available: true,
            data: [{ ...player({ sleeperId: 't1' }), tenure: { yearsUsed: 1, yearsAllowed: 3, yearsRemaining: 2 } }],
          } as never,
        })}
      />,
    )
    expect(t).toContain('2 years left of 3')
  })

  it('refuses to guess taxi years when the history is missing', () => {
    const t = text(
      <MyTeam
        data={data({
          taxi: {
            available: true,
            data: [{ ...player({ sleeperId: 't1' }), tenure: null }],
          } as never,
        })}
      />,
    )
    // Unknown is not said per row (2026-11-24), and the note does not promise a years count it cannot give.
    expect(t).not.toContain('years left unknown')
    expect(t).not.toMatch(/Years left counts/)
    expect(t).toContain('Not eligible to start.')
  })

  it('marks a preseason game so a meaningless projection cannot pose as a week', () => {
    const t = text(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [
              {
                slotLabel: 'QB',
                player: player({ preseason: true, gameContext: 'DEN vs MIA · Thu 8:00p' }),
                empty: false,
                unresolvedId: null,
              },
            ],
          },
        })}
      />,
    )
    expect(t).toContain('PRESEASON')
  })

  it('shows an indoor mark for a dome and an outdoor mark otherwise', () => {
    const dome = render(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [{ slotLabel: 'QB', player: player({ indoors: true }), empty: false, unresolvedId: null }],
          },
        })}
      />,
    ).container.querySelector('.af-mt-venue')
    expect(dome?.getAttribute('data-indoors')).toBe('true')
  })

  it('renders no venue mark at all when the stadium is unknown', () => {
    // Better a missing symbol than a confident "outdoors" for a game we cannot
    // place — weather advice would follow from it.
    const c = render(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [{ slotLabel: 'QB', player: player({ indoors: null }), empty: false, unresolvedId: null }],
          },
          bench: { available: false, reason: 'none' },
        })}
      />,
    ).container
    expect(c.querySelector('.af-mt-venue')).toBeNull()
  })

  it('⚠ shows OWN and START from the whole app, not a share of one lineup', () => {
    /*
     * Share used to be this player's fraction of his own team's projected
     * total — a real number answering a question nobody asked. What a manager
     * wants is what the field is doing: universally started, or a bench stash
     * everywhere? Both are computed from AllFantasy's own rosters.
     */
    const t = text(<MyTeam data={data()} />)
    expect(t).toContain('100%')
    expect(t).toContain('92%')
    expect(t).toContain('OWN')
    expect(t).toContain('START')
  })

  it('shows the market on bench rows too, because it is about the player', () => {
    /*
     * The old share column was deliberately blank on the bench, since a benched
     * player contributes nothing to a lineup total. Own and start rates are a
     * fact about the PLAYER across the whole app, so they belong on every row —
     * a bench player started in 80% of leagues elsewhere is exactly the thing
     * worth knowing.
     */
    const rows = render(<MyTeam data={data()} />).container.querySelectorAll('.af-mt-row')
    const bench = rows[rows.length - 1]
    expect(bench.textContent).toMatch(/\d+%/)
  })

  it('⚠ labels the columns Sleeper and AF, with an explainer naming both sources', () => {
    /* "Sleeper", not "API" (2026-10-03): the column is named for who made the projection. */
    const c0 = render(<MyTeam data={data()} />).container
    expect(c0.querySelector('.af-mt-projhead--af')?.textContent).toContain('Sleeper')
    expect(c0.querySelector('.af-mt-projhead--engine')?.textContent).toBe('AF')
    /* The "?" is a button now (2026-10-03); the explainer is the popover it opens, not its label. */
    const c = render(<MyTeam data={data()} />).container
    const info = c.querySelector('.af-mt-projhead button.af-info-tip')
    expect(info).toBeTruthy()
    const explainer = c.querySelector(`[id="${info?.getAttribute('popovertarget')}"]`)?.textContent ?? ''
    expect(explainer).toContain('Sleeper’s own projection')
    expect(explainer).toContain('AllFantasy')
    // Two numbers side by side with no explanation read as a bug, not a feature.
    expect(explainer.toLowerCase()).toContain('your league')
  })

  it('prints an em dash when the sample is too small to publish a rate', () => {
    // Early on, one manager's decision swings a percentage by double digits.
    // The loader withholds the market entirely below its threshold, and the
    // row must render that absence rather than a zero.
    const c = render(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [
              {
                slotLabel: 'QB',
                player: player({ market: null }),
                empty: false,
                unresolvedId: null,
              },
            ],
          },
          bench: { available: false, reason: 'none' },
        })}
      />,
    ).container
    const cells = [...c.querySelectorAll('.af-mt-share')].map((e) => e.textContent)
    expect(cells.every((x) => x === '\u2014')).toBe(true)
  })

  it('⚠ shows 0% owned but NO start rate for an unrostered player', () => {
    // A start rate over zero leagues is undefined, not zero. Rendering 0%
    // would call a free agent a universal bench player.
    const c = render(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [
              {
                slotLabel: 'QB',
                player: player({ market: { ownPct: 0, startPct: null } }),
                empty: false,
                unresolvedId: null,
              },
            ],
          },
          bench: { available: false, reason: 'none' },
        })}
      />,
    ).container
    const cells = [...c.querySelectorAll('.af-mt-share')].map((e) => e.textContent)
    expect(cells[0]).toBe('0%')
    expect(cells[1]).toBe('\u2014')
  })

  it('colour-codes the position chip by family', () => {
    const c = render(<MyTeam data={data()} />).container
    expect(c.querySelector('.af-mt-slot[data-pos="qb"]')).toBeTruthy()
  })

  it('puts the BYE chip beside the name, where it is read first', () => {
    const c = render(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [
              { slotLabel: 'RB', player: player({ onBye: true }), empty: false, unresolvedId: null },
            ],
          },
        })}
      />,
    ).container
    expect(c.querySelector('.af-mt-player-name .af-mt-bye')).toBeTruthy()
  })

  it('shows a real forecast when one is cached, and a bare venue mark when not', () => {
    const withForecast = render(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [
              {
                slotLabel: 'WR',
                player: player({
                  weather: {
                    indoors: false, temperatureF: 31, windSpeedMph: 18,
                    precipChancePct: 60, conditionLabel: 'Snow', symbol: '❄',
                  },
                }),
                empty: false,
                unresolvedId: null,
              },
            ],
          },
          bench: { available: false, reason: 'none' },
        })}
      />,
    ).container
    expect(withForecast.querySelector('.af-mt-venue[data-forecast="true"]')).toBeTruthy()
    expect(withForecast.textContent).toContain('31°')

    // No forecast yet is a different statement from no weather.
    const bare = render(<MyTeam data={data()} />).container
    expect(bare.querySelector('.af-mt-venue[data-forecast="true"]')).toBeNull()
    expect(bare.querySelector('.af-mt-venue')).toBeTruthy()
  })

  it('⚠ leads with the LEAGUE-scored number, not the generic one', () => {
    /*
     * Order and weight both carry meaning here. Generic PPR used to be first
     * and full weight, so the most prominent number on every row was the one
     * scored for a league nobody is in — while the figure that matches what the
     * platform itself displays sat behind it. Measured on a real roster:
     * ours 30.0 against Sleeper's 29.98, generic 20.5.
     */
    const c = render(<MyTeam data={data()} />).container
    const pair = c.querySelector('.af-mt-projpair')!
    const nums = [...pair.querySelectorAll('.af-mt-proj')].map((e) => e.textContent)
    // The provider line under league rules first, AllFantasy's own engine second.
    expect(nums[0]).toBe('22.4')
    expect(nums[1]).toBe('21.1')
    expect(pair.querySelector('.af-mt-proj--af')?.textContent).toBe('22.4')
  })

  it('keeps the generic PPR figure reachable, labelled, on the league-scored cell', () => {
    const c = render(<MyTeam data={data()} />).container
    expect(c.querySelector('.af-mt-proj--af')?.getAttribute('title')).toContain('standard PPR 19.8')
  })

  it('puts the league total first in the scoring card, not again in the team card (2026-11-14)', () => {
    const c = render(<MyTeam data={data()} />).container
    const first = c.querySelector('.af-mt-basis .af-mt-tile')
    expect(first?.className).toContain('af-mt-tile--af')
    expect(first?.textContent).toContain('131.7')
    expect(c.querySelector('.af-mt-head .af-mt-tile--af')).toBeNull()
  })

  it('abbreviates every designation to a fixed-width code', () => {
    /*
     * The full words were the widest thing on the row — "NO DESIGNATION" is
     * fourteen characters carrying one bit — and they pushed the numbers
     * around on every line.
     */
    const cases: Array<[string, string]> = [
      ['Questionable', 'Q'],
      ['Doubtful', 'D'],
      ['Out', 'O'],
      ['Injured Reserve', 'IR'],
      ['Did Not Practice', 'DNP'],
      ['Active', 'H'],
      // "Inactive" contains "active" and used to render as a green H.
      ['Inactive', 'INA'],
    ]
    for (const [full, short] of cases) {
      const c = render(
        <MyTeam
          data={data({
            starters: {
              available: true,
              data: [
                {
                  slotLabel: 'RB',
                  player: player({ injuryStatus: full }),
                  empty: false,
                  unresolvedId: null,
                },
              ],
            },
            bench: { available: false, reason: 'none' },
          })}
        />,
      ).container
      expect(c.querySelector('.af-mt-status')?.textContent).toBe(short)
    }
  })

  /*
   * On a phone the game line never fits on one line, and it wrapped mid-phrase —
   * "WAS vs IND · Sun / 9:30a ET". The matchup and the kickoff are now separate
   * whole pieces, so af-my-team.css can put the break between them.
   */
  it('splits the game line into matchup and kickoff, keeping the full text', () => {
    const c = render(<MyTeam data={data()} />).container
    const meta = c.querySelector('.af-mt-player-meta')!
    expect(meta.querySelector('.af-mt-opp')?.textContent).toBe('DEN vs MIA')
    expect(meta.querySelector('.af-mt-sep')?.textContent).toBe(' · ')
    expect(meta.querySelector('.af-mt-when')?.textContent).toBe('Sun 9:05p')
    expect(meta.textContent).toContain('DEN vs MIA · Sun 9:05p')
  })

  it('keeps a game line with no kickoff, and the no-game note, as plain text', () => {
    const one = (gameContext: string | null) =>
      render(
        <MyTeam
          data={data({
            starters: { available: true, data: [{ slotLabel: 'QB', player: player({ gameContext }), empty: false, unresolvedId: null }] },
            bench: { available: false, reason: 'none' },
          })}
        />,
      ).container.querySelector('.af-mt-player-meta')!
    const bare = one('DEN vs MIA')
    expect(bare.querySelector('.af-mt-opp')).toBeNull()
    expect(bare.textContent).toContain('DEN vs MIA')
    expect(one(null).textContent).toContain('no game found for this week')
  })

  /*
   * In an IDP league the standard tile reads "—" and explains why, but the footnote still
   * said "Standard total built from 7 of 16 starters … so it reads low" (live, 2026-10-02).
   */
  it('drops the standard-coverage footnote in an IDP league, where no standard total is shown', () => {
    const idp = (standardComparable: boolean) =>
      render(
        <MyTeam
          data={data({
            projections: {
              available: true,
              data: {
                total: 80, projected: 7, unprojected: 9, season: '2026', week: 4,
                afTotal: 165.7, afEngineTotal: 138.6, afProjected: 15, standardComparable,
              },
            },
          })}
        />,
      ).container.textContent ?? ''
    const withheld = idp(false)
    expect(withheld).toContain('Standard scoring does not price defenders')
    expect(withheld).not.toContain('Standard total built from')
    // Control: the same coverage in a league with a standard total keeps its footnote.
    expect(idp(true)).toContain('Standard total built from 7 of 16 starters')
  })

  it('shows an unfamiliar designation as-is rather than inventing a letter', () => {
    // A wrong abbreviation is worse than a long one.
    const c = render(
      <MyTeam
        data={data({
          starters: {
            available: true,
            data: [
              {
                slotLabel: 'RB',
                player: player({ injuryStatus: 'Reserve/COVID' }),
                empty: false,
                unresolvedId: null,
              },
            ],
          },
          bench: { available: false, reason: 'none' },
        })}
      />,
    ).container
    expect(c.querySelector('.af-mt-status')?.getAttribute('title')).toBe('Reserve/COVID')
  })

  it('rides the team crest on the headshot rather than beside it', () => {
    const c = render(<MyTeam data={data()} />).container
    const portrait = c.querySelector('.af-mt-portrait')
    expect(portrait).toBeTruthy()
    expect(portrait?.querySelector('.af-mt-teamlogo')).toBeTruthy()
  })

  it('⚠ groups the totals in one frame, because they are one comparison', () => {
    /*
     * Four equal bordered rectangles in a row is what "blocky" meant, and it
     * hid the point: the whole reason both numbers are on screen is that they
     * differ. The frame belongs around the pair, not around each of them.
     */
    const c = render(<MyTeam data={data()} />).container
    const group = c.querySelector('.af-mt-projgroup')
    expect(group).not.toBeNull()
    // Provider (API) and AllFantasy (AF) under your league's rules, then standard.
    expect(group!.querySelectorAll('.af-mt-tile').length).toBe(3)
    // Your league's total leads.
    expect(group!.querySelector('.af-mt-tile')?.className).toContain('af-mt-tile--af')
    expect(group!.querySelector('.af-mt-tile--engine')?.textContent).toContain('127.3')
    // Record is context, not a projection, and stays outside the frame.
    expect(group!.textContent).not.toContain('Record')
  })

  it('⚠ says whether the roster rank was priced under YOUR scoring', () => {
    /*
     * "3rd of 12" repriced under a TE-premium rulebook is a different and much
     * stronger claim than "3rd of 12" on raw 12-team full-PPR market prices.
     * Both are honest; rendering them identically is not, because the manager
     * cannot tell which one they are being shown.
     */
    expect(text(<MyTeam data={data()} />)).toContain('valued under your scoring')

    const raw = data({
      rosterGrade: {
        available: true,
        data: {
          ...(data().rosterGrade as { available: true; data: Record<string, unknown> }).data,
          basis: {
            format: 'DYNASTY',
            qbFormat: 'ONE_QB',
            capturedAt: '2026-08-22T00:00:00.000Z',
            leagueScored: false,
          },
        },
      },
    })
    expect(text(<MyTeam data={raw} />)).toContain('not adjusted for your scoring')
  })
})

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

it('keeps a player alert anchor when the player moves from starter to bench', () => {
  const view = render(<MyTeam data={data()} />)
  expect(view.container.querySelector('#lineup-player-p1')).toBeTruthy()
  view.rerender(<MyTeam data={data({ starters: { available: true, data: [] }, bench: { available: true, data: [player()] } })} />)
  expect(view.container.querySelector('#lineup-player-p1')).toHaveTextContent('BN')
  view.unmount()
})

it('reveals a player after the roster mounts and does not jump on routine refresh', () => {
  const scroll = vi.fn()
  const previous = HTMLElement.prototype.scrollIntoView
  HTMLElement.prototype.scrollIntoView = scroll
  window.history.replaceState(null, '', '#lineup-player-p1')
  const view = render(<MyTeam data={data()} />)
  try {
    expect(view.container.querySelector('#lineup-player-p1')).toHaveAttribute('data-lineup-target', 'true')
    expect(scroll).toHaveBeenCalledTimes(1)
    view.rerender(<MyTeam data={data()} />)
    expect(scroll).toHaveBeenCalledTimes(1)
    window.history.replaceState(null, '', '#unrelated')
    window.dispatchEvent(new Event('hashchange'))
    expect(view.container.querySelector('[data-lineup-target]')).toBeNull()
    expect(scroll).toHaveBeenCalledTimes(1)
  } finally {
    view.unmount()
    window.history.replaceState(null, '', '/')
    HTMLElement.prototype.scrollIntoView = previous
  }
})
it('a Best Ball league AllFantasy hosts names AllFantasy, not "your provider", as the one picking the lineup',()=>{
 const d=data()
 const view=render(<MyTeam data={data({league:{...d.league,platform:'manual',bestBall:true}})} />)
 expect(view.container.textContent).toContain('AllFantasy counts your highest-scoring legal lineup each week automatically')
 expect(view.container.textContent).not.toContain('Your provider selects')
 view.unmount()
})
it('shows automatic lineup guidance for a confirmed Best Ball league',()=>{
 const d=data()
 const view=render(<MyTeam data={data({league:{...d.league,bestBall:true}})} />)
 expect(view.container.textContent).toContain('Best Ball · automatic lineup')
 expect(view.container.textContent).not.toContain('first kickoff')
 expect(view.container.textContent).toContain('manual start/sit swaps are not needed')
 view.unmount()
})

describe('lineup decision card', () => {
  const card = (value: MyTeamData) => render(<MyTeam data={value} />).container.querySelector('.af-mt-decision')?.textContent ?? ''
  const swap = { verdict: 'swap' as const, starterName: 'Bo Nix', starterProjected: 19.8, benchName: 'Bench QB', benchProjected: 25 }
  it('shows provider lock review for an out starter after kickoff', () => {
    const t = card(data({ starters: { available: true, data: [{ slotLabel: 'QB', empty: false, unresolvedId: null, benchCheck: null, player: player({ ruledOut: true, kickoff: new Date(NOW.getTime() - 1) }) }] } }))
    expect(t).toContain("Review Bo Nix's lock")
    expect(t).toContain('does not establish that a lineup change is allowed')
    expect(t).not.toContain('Replace Bo Nix')
  })
  it('says when league scoring disagrees with the standard bench check', () => {
    const t = card(data({
      starters: { available: true, data: [{ slotLabel: 'QB', empty: false, unresolvedId: null, benchCheck: swap, player: player() }] },
      bench: { available: true, data: [player({ sleeperId: 'b1', name: 'Bench QB', afProjectedPoints: 18 })] },
    }))
    expect(t).toContain("This league's scoring does not favor the bench option")
    expect(t).not.toContain('difference is unavailable')
  })
  it('includes unpriced starters in league projection coverage', () => {
    const d = data()
    if (!d.projections.available) throw new Error('fixture')
    const t = card(data({ projections: { available: true, data: { ...d.projections.data, projected: 5, unprojected: 3, afProjected: 4 } } }))
    expect(t).toContain('4 of 8 starters priced for this league')
  })
  it('does not show manual decisions for Best Ball', () => {
    expect(card(data({ bestBall: true }))).toBe('')
  })
})

it('renders the latest verified college basketball box score', () => {
  const college = player({
    sport: 'NCAAB',
    latestCollegeBoxScore: {
      date: '2026-11-02',
      stats: [{ key: 'pts', value: 14 }, { key: 'reb', value: 0 }],
    },
  })
  const { container } = render(<MyTeam data={data({
    starters: { available: true, data: [
      { slotLabel: 'G', player: college, empty: false, unresolvedId: null },
    ] },
  })} />)
  expect(container.textContent).toContain('Last game')
  expect(container.textContent).toContain('2026-11-02')
  expect(container.textContent).toContain('14 PTS')
  expect(container.textContent).toContain('0 REB')
})
/*
 * 🛑 A start/sit swap picked but not saved holds the deploy reload (lib/core-app/unsavedWork). After a
 * deploy the page reloads when it goes into the background, and a reload throws the pick away.
 */
describe('unsaved lineup edits hold the deploy reload', () => {
  it('holds while a bench player is chosen for a slot, and releases when the choice is cleared', async () => {
    const { hasUnsavedWork } = await import('@/lib/core-app/unsavedWork')
    const view = render(<MyTeam data={data({ bench: { available: true, data: [player({ sleeperId: 'p2', name: 'Bench QB' })] } })} />)
    try {
      const select = view.getByLabelText(/Eligible bench player/) as HTMLSelectElement
      expect(hasUnsavedWork()).toBe(false)
      fireEvent.change(select, { target: { value: 'p2' } })
      expect(hasUnsavedWork()).toBe(true)
      fireEvent.change(select, { target: { value: '' } })
      expect(hasUnsavedWork()).toBe(false)
    } finally {
      view.unmount()
    }
    expect(hasUnsavedWork()).toBe(false)
  })
})

describe('unsaved plan and backup edits hold the deploy reload', () => {
  it('a future-week plan edited but not saved holds', async () => {
    const { hasUnsavedWork } = await import('@/lib/core-app/unsavedWork')
    const view = render(<MyTeam data={data()} />)
    try {
      expect(hasUnsavedWork()).toBe(false)
      fireEvent.change(view.getByLabelText(/Acquisitions, contingency plans, and reminders/), { target: { value: 'Grab a QB' } })
      expect(hasUnsavedWork()).toBe(true)
    } finally {
      view.unmount()
    }
    expect(hasUnsavedWork()).toBe(false)
  })

  it('backup choices changed but not saved hold, and a save releases', async () => {
    const { hasUnsavedWork } = await import('@/lib/core-app/unsavedWork')
    const { act, waitFor } = await import('@testing-library/react')
    const fetchMock = vi.fn(async (_u: unknown, init?: { method?: string }) =>
      new Response(JSON.stringify(init?.method === 'PUT'
        ? { commissionerEnabled: true, assignment: { enabled: true, backups: {}, version: 1 } }
        : { commissionerEnabled: true, assignment: null }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const d = data()
    const view = render(<MyTeam data={data({ league: { ...d.league, platform: 'manual' }, nativeLineup: { rosterId: 'r1', week: 1, starterIds: ['p1'], benchIds: {} } })} />)
    try {
      const panel = [...view.container.querySelectorAll('details')].find(d => d.textContent?.includes('Native AutoSubs'))!
      await act(async () => { panel.open = true; panel.dispatchEvent(new Event('toggle')) })
      const box = view.getByLabelText(/Authorize my assigned backups/) as HTMLInputElement
      await waitFor(() => expect(box.disabled).toBe(false))
      expect(hasUnsavedWork()).toBe(false)
      fireEvent.click(box)
      expect(hasUnsavedWork()).toBe(true)
      await act(async () => { fireEvent.click(view.getByText('Save backup authorization')) })
      await waitFor(() => expect(hasUnsavedWork()).toBe(false))
    } finally {
      view.unmount()
      vi.unstubAllGlobals()
    }
  })
})

describe('an empty taxi squad in season (owner, 2026-12-01)', () => {
  it('shows the league\'s open taxi spots instead of no section at all', () => {
    const { getByTestId } = render(<MyTeam data={data({ taxiSlots: 3 })} />)
    const section = getByTestId('my-team-taxi-empty')
    expect(section.querySelectorAll('li[data-empty="true"]')).toHaveLength(3)
    expect(section.textContent).toContain('3 open spots')
  })

  it('no taxi spots: still nothing', () => {
    const { queryByTestId } = render(<MyTeam data={data({ taxiSlots: 0 })} />)
    expect(queryByTestId('my-team-taxi-empty')).toBeNull()
  })
})

it('links both comparison players to real lineup rows and keeps the way back', () => {
  const lineup = data({starters:{available:true,data:[{slotLabel:'QB',player:player({sleeperId:'p1'}),empty:false,unresolvedId:null}]}})
  const { container } = render(<MyTeam data={lineup} comparison={{league:'l1',player:'p1',name:'Starter',teammate:'b1',back:'/core/players'}} />)
  const links = Array.from(container.querySelectorAll('.af-from-pair-actions a'))
  expect(links.map(l => l.getAttribute('href'))).toEqual(['#lineup-player-p1','#lineup-player-b1'])
  for (const link of links) expect(container.querySelector(link.getAttribute('href')!)).toBeTruthy()
})
