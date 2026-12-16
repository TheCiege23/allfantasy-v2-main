/**
 * "How this league works" (lib/guillotine/walkthroughModel.ts, components/guillotine/GuillotineWalkthrough.tsx):
 * every card is THIS league's rules, optional cards appear only when on, it opens by itself once per manager per
 * league per season, and the Chop page's link reopens it. Plus the Chop page's "What you need tonight" card.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRoot } from 'react-dom/client'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))
vi.mock('@/components/guillotine/GuillotineAIPanel', () => ({ GuillotineAIPanel: () => null }))
vi.mock('@/components/guillotine/GuillotineChopAnimation', () => ({ GuillotineChopAnimation: () => null }))
vi.mock('@/components/scenario-explainer/WhatDoINeed', () => ({ ChopExplainerBlock: () => null }))

import { buildGuillotineWalkthrough, MAX_WALKTHROUGH_CARDS, walkthroughSeenKey, type WalkthroughRules } from '@/lib/guillotine/walkthroughModel'
import { describeRedemption } from '@/lib/guillotine/redemption'
import { describeSchedule } from '@/lib/guillotine/chopSchedule'
import { GuillotineWalkthrough, useGuillotineWalkthrough } from '@/components/guillotine/GuillotineWalkthrough'
import { GuillotineHome } from '@/components/guillotine/GuillotineHome'

const base: WalkthroughRules = {
  eliminationStartWeek: 2,
  eliminationEndWeek: 17,
  teamsPerChop: 1,
  scheduleLines: describeSchedule({ steps: [], overrides: {}, immunity: 'off', faab: { mode: 'unchanged', amount: 0 } }, 1, 2),
  endgame: 'last_team_standing',
  rosterReleaseTiming: 'next_waiver_run',
  faabOnChop: 'keep',
  tiebreakerOrder: ['season_points', 'previous_period'],
}

const text = (cards: ReturnType<typeof buildGuillotineWalkthrough>) => cards.flatMap((c) => [c.title, ...c.lines]).join('\n')

describe('buildGuillotineWalkthrough', () => {
  it('the plain league: five cards, each from its rules', () => {
    const cards = buildGuillotineWalkthrough(base)
    expect(cards.map((c) => c.id)).toEqual(['chop', 'endgame', 'players', 'ties', 'where'])
    const all = text(cards)
    expect(all).toContain('Each week, the team with the lowest score is chopped')
    expect(all).toContain('The first chop is week 2. The last is week 17.')
    expect(all).toContain('How it ends: Last team standing')
    expect(all).toContain('can be picked up at the next waiver run')
    expect(all).toContain('1. Fewer season points is chopped 2. Lower score last week is chopped')
    expect(all).not.toMatch(/bye day|roto|Redemption|immune|cannot be chopped/i)
  })

  it('🛑 a double-chop schedule, a Final Four and a FAAB split read as THIS league, not the format', () => {
    const advanced = { steps: [{ fromWeek: 10, chops: 2 }], overrides: { 5: 0 }, immunity: 'top_scorer' as const, faab: { mode: 'add' as const, amount: 25 } }
    const cards = buildGuillotineWalkthrough({
      ...base,
      teamsPerChop: 2,
      scheduleLines: describeSchedule(advanced, 2, 2),
      endgame: 'final_four',
      faabOnChop: 'split',
      faabOnChopPercent: 50,
      freeAgencyFromWeek: 12,
      rosterReleaseTiming: 'immediate',
      advanced,
    })
    const all = text(cards)
    expect(all).toContain('the 2 teams with the lowest scores are chopped')
    expect(all).toContain('From week 10: 2 teams a week.')
    expect(all).toContain('Week 5: no chop.')
    expect(all).toContain('How it ends: Final four')
    expect(all).toContain('can be picked up right after the chop')
    expect(all).toContain('From week 12, chopped players skip waivers')
    expect(all).toContain('shared evenly by every team still alive. (50% of it is passed on.)')
    expect(all).toContain('After each chop, every surviving team gets $25 more FAAB.')
    expect(cards.find((c) => c.id === 'ties')?.title).toBe('Immunity and ties')
    expect(all).toContain('top scorer cannot be chopped the next week')
  })

  it('optional cards appear only when on, from their own describers; never more than seven', () => {
    const redemption = describeRedemption({ enabled: true, week: 9, lookbackWeeks: 3, returningTeams: 1, pickSeconds: 120 })
    const cards = buildGuillotineWalkthrough({ ...base, byeDay: true, chopScoring: 'roto', rotoCategories: ['PTS', 'REB', 'AST'], redemptionRule: redemption })
    expect(cards.length).toBeLessThanOrEqual(MAX_WALKTHROUGH_CARDS)
    const all = text(cards)
    expect(all).toContain('lowest roto total')
    expect(all).toContain('(PTS · REB · AST)')
    expect(all).toContain(redemption)
    // Folded into the chopped-players card to stay within seven.
    expect(cards.find((c) => c.id === 'players')?.lines.join(' ')).toContain('counts for no one')
    // With room, the bye day is its own card.
    expect(buildGuillotineWalkthrough({ ...base, byeDay: true }).map((c) => c.id)).toContain('bye_day')
  })

  it('🛑 Wipeout: the count that grows, the season total that wins, and none of the rules about a team leaving', () => {
    const cards = buildGuillotineWalkthrough({
      ...base, mode: 'wipeout', teamsPerChop: 2, endgame: 'final_four', faabOnChop: 'split',
      scheduleLines: ['From week 2: 2 teams a week.', 'Week 6: no chop.', 'Week 9: 2 teams chopped.'],
      advanced: { immunity: 'top_scorer' }, redemptionRule: 'Two teams come back in week 9.',
    })
    const all = text(cards)
    expect(all).toContain('lose every player but stay in the league and rebuild from waivers: one team the first time, two the next, and so on.')
    expect(all).toContain('The first wipe is week 2.')
    expect(all).toContain('Nobody is wiped in week 6.')
    expect(all).toContain('The most points over the season wins.')
    expect(all).toContain('The team keeps its FAAB.')
    // What a Wipeout league does not have.
    expect(all).not.toMatch(/last team standing|final four|teams a week|2 teams chopped|come back|top scorer|shared evenly/i)
  })

  it('the seen key is per league, per season, per manager', () => {
    expect(new Set([walkthroughSeenKey('L', 2026, 'R1'), walkthroughSeenKey('L', 2027, 'R1'), walkthroughSeenKey('L', 2026, 'R2'), walkthroughSeenKey('M', 2026, 'R1')]).size).toBe(4)
  })
})

function Harness({ rosterId, season = 2026 }: { rosterId: string | null; season?: number }) {
  const cards = buildGuillotineWalkthrough(base)
  const w = useGuillotineWalkthrough({ leagueId: 'L', season, rosterId, ready: true })
  return (
    <>
      <button type="button" onClick={w.show}>
        How this league works
      </button>
      <GuillotineWalkthrough cards={cards} open={w.open} onClose={w.close} />
    </>
  )
}

describe('GuillotineWalkthrough', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(cleanup)

  it('steps with Next / Back and swipe, and finishes with "Got it"', () => {
    render(<Harness rosterId="R1" />)
    expect(screen.getByTestId('guilly-walkthrough-title').textContent).toBe('The lowest score is chopped')
    expect(screen.getByText(/1 of 5/)).toBeTruthy()
    fireEvent.click(screen.getByTestId('guilly-walkthrough-next'))
    expect(screen.getByTestId('guilly-walkthrough-title').textContent).toBe('How it ends: Last team standing')
    fireEvent.click(screen.getByTestId('guilly-walkthrough-back'))
    expect(screen.getByText(/1 of 5/)).toBeTruthy()
    // Swipe left = next.
    const sheet = screen.getByTestId('guilly-walkthrough-title').parentElement!
    fireEvent.touchStart(sheet, { touches: [{ clientX: 300 }] })
    fireEvent.touchEnd(sheet, { changedTouches: [{ clientX: 100 }] })
    expect(screen.getByText(/2 of 5/)).toBeTruthy()
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByTestId('guilly-walkthrough-next'))
    fireEvent.click(screen.getByTestId('guilly-walkthrough-done'))
    expect(screen.queryByTestId('guilly-walkthrough')).toBeNull()
  })

  it('🛑 shows once per manager per season: closed, it stays closed on the next visit, and the link reopens it', () => {
    const first = render(<Harness rosterId="R1" />)
    expect(screen.getByTestId('guilly-walkthrough')).toBeTruthy()
    fireEvent.click(screen.getByTestId('guilly-walkthrough-close'))
    expect(window.localStorage.getItem(walkthroughSeenKey('L', 2026, 'R1'))).toBe('1')
    first.unmount()

    render(<Harness rosterId="R1" />)
    expect(screen.queryByTestId('guilly-walkthrough')).toBeNull()
    fireEvent.click(screen.getByText('How this league works'))
    expect(screen.getByTestId('guilly-walkthrough')).toBeTruthy()
    cleanup()

    // A new season is a new walkthrough.
    render(<Harness rosterId="R1" season={2027} />)
    expect(screen.getByTestId('guilly-walkthrough')).toBeTruthy()
  })

  it('a member with no team is not walked through by itself', () => {
    render(<Harness rosterId={null} />)
    expect(screen.queryByTestId('guilly-walkthrough')).toBeNull()
  })

  /*
   * The dialog used to go back to card 1 in an effect that ran AFTER it was on screen. A "Next" press landing in that
   * gap was undone (step + 1, then the late reset to 0). On a busy CI runner the Chop page test below hit exactly that
   * and read card 1's title after clicking Next. This drives the same order on purpose: click as soon as the dialog
   * is in the DOM, before React runs effects.
   */
  it('a Next press the moment the dialog appears is not undone by the opening reset', async () => {
    const cards = buildGuillotineWalkthrough(base)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const prior = env.IS_REACT_ACT_ENVIRONMENT
    env.IS_REACT_ACT_ENVIRONMENT = false
    const root = createRoot(host)
    try {
      const clicked = new Promise<void>((resolve) => {
        const watch = new MutationObserver(() => {
          const nextButton = host.querySelector('[data-testid="guilly-walkthrough-next"]')
          if (!nextButton) return
          watch.disconnect()
          nextButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
          resolve()
        })
        watch.observe(host, { childList: true, subtree: true })
      })
      root.render(<GuillotineWalkthrough cards={cards} open onClose={() => {}} />)
      await clicked
      await new Promise((r) => setTimeout(r, 50))
      expect(host.querySelector('[data-testid="guilly-walkthrough-title"]')?.textContent).toBe(cards[1]!.title)
    } finally {
      root.unmount()
      host.remove()
      env.IS_REACT_ACT_ENVIRONMENT = prior
    }
  })

  it('storage that throws still shows it once per page load', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    try {
      const first = render(<Harness rosterId="R9" />)
      fireEvent.click(screen.getByTestId('guilly-walkthrough-close'))
      first.unmount()
      render(<Harness rosterId="R9" />)
      expect(screen.queryByTestId('guilly-walkthrough')).toBeNull()
    } finally {
      get.mockRestore()
      set.mockRestore()
    }
  })
})

describe('the Chop page', () => {
  const outlook = (rem: number, tn: number, tp: number) => ({ playersLeft: 3, starters: 9, gamesLeft: 6, remainingProjection: rem, partial: false, playersTonight: tn, gamesTonight: tn, tonightProjection: tp })
  const summary = (config: Record<string, unknown>) => ({
    leagueId: 'L',
    weekOrPeriod: 7,
    choppedThisWeek: [],
    survivalStandings: [],
    dangerTiers: [
      { rosterId: 'a', displayName: 'Alpha', tier: 'safe', pointsFromChopZone: 40 },
      { rosterId: 'me', displayName: 'Mine', tier: 'safe', pointsFromChopZone: 20 },
      { rosterId: 'b', displayName: 'Bravo', tier: 'safe', pointsFromChopZone: 10 },
      { rosterId: 'z', displayName: 'Zulu', tier: 'chop_zone', pointsFromChopZone: 0 },
    ],
    recentChopEvents: [],
    assets: { leagueImage: '', introVideo: '' },
    myRosterId: 'me',
    chopWatch: { live: true, week: 7, chopCount: 1, chopLine: 60 },
    outlook: { a: outlook(20, 1, 8), me: outlook(30, 2, 21), b: outlook(25, 0, 0), z: outlook(40, 0, 0) },
    home: { season: 2026, scores: { a: 100, me: 80, b: 70, z: 60 }, chopped: [], history: { weeks: [], teams: [] } },
    config: {
      eliminationStartWeek: 1,
      eliminationEndWeek: 20,
      teamsPerChop: 1,
      tiebreakerOrder: ['season_points'],
      dangerMarginPoints: 10,
      rosterReleaseTiming: 'next_waiver_run',
      endgame: 'final_two',
      ...config,
    },
  })

  beforeEach(() => {
    window.localStorage.clear()
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  function mount(config: Record<string, unknown>) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(summary(config)), { status: 200 })))
    return render(<GuillotineHome leagueId="L" sport="NBA" />)
  }

  it('🛑 a daily-lineup league on a game day leads with "What you need tonight"; the walkthrough reads the league and reopens', async () => {
    mount({ dailyLineups: true })
    await waitFor(() => expect(screen.getByTestId('guilly-tonight-card')).toBeTruthy())
    expect(screen.getByTestId('guilly-tonight-headline').textContent).toBe('You need 15.0 more — 2 players left tonight (proj 21.0)')
    // First visit: the walkthrough opens by itself, with this league's endgame.
    await waitFor(() => expect(screen.getByTestId('guilly-walkthrough')).toBeTruthy())
    fireEvent.click(screen.getByTestId('guilly-walkthrough-next'))
    expect(screen.getByTestId('guilly-walkthrough-title').textContent).toBe('How it ends: Final two showdown')
    fireEvent.click(screen.getByTestId('guilly-walkthrough-close'))
    expect(screen.queryByTestId('guilly-walkthrough')).toBeNull()
    act(() => {
      fireEvent.click(screen.getByTestId('guilly-walkthrough-open'))
    })
    expect(screen.getByTestId('guilly-walkthrough')).toBeTruthy()
    // Reopened after reading card 2, it starts again at card 1.
    expect(screen.getByTestId('guilly-walkthrough-title').textContent).toBe('The lowest score is chopped')
  })

  it('a weekly-lineup league shows no tonight card', async () => {
    window.localStorage.setItem(walkthroughSeenKey('L', 2026, 'me'), '1')
    mount({ dailyLineups: false })
    await waitFor(() => expect(screen.getByTestId('guilly-walkthrough-open')).toBeTruthy())
    expect(screen.queryByTestId('guilly-tonight-card')).toBeNull()
    expect(screen.queryByTestId('guilly-walkthrough')).toBeNull()
  })
})
