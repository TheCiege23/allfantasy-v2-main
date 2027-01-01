// @vitest-environment jsdom
/**
 * The replay control on the demo home, driven the way a visitor drives it: one button, then a
 * scoreboard that moves.
 *
 * What is pinned: nothing moves until the visitor asks; before the first press the page is the
 * frozen week exactly as it renders without a replay; pressing play runs the week from 0.0 to its
 * final scores; pause, speed, the slider and the window buttons do what they say; and the end is the
 * frozen week again.
 */
import React from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SourceSnapshot } from '@/lib/demo-league/source'
import type { DemoReplay } from '@/lib/demo-league/types'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({
    language: 'en',
    t: (k: string) => k,
    tInterpolate: (k: string, v?: Record<string, unknown>) => (v ? `${k} ${JSON.stringify(v)}` : k),
  }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ prefetch() {}, push() {}, replace() {}, refresh() {} }),
  usePathname: () => '/demo',
  useSearchParams: () => new URLSearchParams(''),
}))

import { LeagueHome } from '@/components/core-app/screens/LeagueHome'
import { DemoReplayHome } from '@/components/demo-league/DemoReplayHome'
import { DemoBanner, DemoFrozenMark, DemoReplayMark } from '@/components/demo-league/DemoBanner'
import { DEMO_HIDDEN_HOME_SECTIONS, demoLeagueHome } from '@/lib/demo-league/coreHome'
import { buildDemoLeagueView } from '@/lib/demo-league/view'
import { freezeSnapshotAtWeek } from '@/lib/demo-league/freezeWeek'
import { replayStepMs } from '@/lib/demo-league/replayPlayback'

/** Four teams, three played weeks: team 1 beat team 2 130–110 and team 3 beat team 4 125–100, every week. */
function source(): SourceSnapshot {
  const teams = [1, 2, 3, 4].map((n) => ({
    key: `team-key-${n}`, externalId: String(n), ownerName: `Owner Person ${n}`, teamName: `Real Team Name ${n}`, avatarUrl: null,
    platformUserId: null, claimedByUserId: null, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0, currentRank: null, isOrphan: false,
  }))
  const weekRows: SourceSnapshot['weekRows'] = []
  const game = (week: number, a: number, b: number, pa: number, pb: number, matchupId: number) => {
    weekRows.push({ seasonYear: 2026, week, rosterId: String(a), matchupId, pointsFor: pa, pointsAgainst: pb, win: pa > pb ? 1 : 0 })
    weekRows.push({ seasonYear: 2026, week, rosterId: String(b), matchupId, pointsFor: pb, pointsAgainst: pa, win: pb > pa ? 1 : 0 })
  }
  for (const w of [1, 2, 3]) { game(w, 1, 2, 130, 110, 1); game(w, 3, 4, 125, 100, 2) }
  game(4, 1, 2, 0, 0, 1); game(4, 3, 4, 0, 0, 2)
  const p = (name: string) => ({ name, position: 'WR', team: 'DAL', headshotUrl: null })
  return {
    league: {
      id: 'lg-1', name: 'Real League', platform: 'sleeper', platformLeagueId: 'pid-real-123456', sport: 'NFL', season: 2026,
      scoring: 'ppr', leagueType: 'redraft', isDynasty: false, leagueSize: 4, starters: ['RB', 'RB'], playoffTeams: 2,
      playoffStartWeek: 15, tradeDeadlineWeek: 11, waiverType: 'FAAB', lastSyncedAt: new Date('2026-09-30T12:00:00.000Z'),
      avatarUrl: null, logoUrl: null, userId: 'usr-real-1',
    },
    teams,
    users: [],
    weekRows,
    inProgressWeek: null,
    rosters: teams.map((t, i) => ({ teamKey: t.key, starters: [p(`Starter ${i + 1}A`), p(`Starter ${i + 1}B`)], bench: [], emptyStarterSlots: 0 })),
    trades: [],
    openAlertHeadlines: [],
    tradeCountThisSeason: 0,
  } as unknown as SourceSnapshot
}

function frozenHome() {
  const frozen = freezeSnapshotAtWeek(source(), 3, null)
  if (!frozen.ok) throw new Error(frozen.reason)
  const { view } = buildDemoLeagueView(frozen.snapshot, new Map(frozen.snapshot.teams.map((t, i) => [t.key, i])))
  return { view, data: demoLeagueHome(view) }
}

/** Week 3 in six steps and two windows. Seats 1–4; seat 1 plays seat 2, seat 3 plays seat 4. */
const REPLAY: DemoReplay = {
  v: 1, season: 2026, week: 3, slots: [1, 2, 3, 4],
  windows: [{ label: 'Thu night', from: 0 }, { label: 'Sun early', from: 2 }],
  steps: [
    { t: Date.parse('2026-09-25T00:30:00.000Z'), points: [7, 0, 0, 0] },
    { t: Date.parse('2026-09-25T01:05:00.000Z'), points: [7, 9.5, 0, 0], note: { kind: 'lead', slot: 2, up: 2.5, player: 'Bijan Robinson', added: 6.5 } },
    { t: Date.parse('2026-09-27T18:14:00.000Z'), points: [7, 9.5, 12.4, 0] },
    { t: Date.parse('2026-09-27T19:40:00.000Z'), points: [61.3, 9.5, 12.4, 6], note: { kind: 'play', slot: 4, player: 'Josh Allen', added: 6 } },
    { t: Date.parse('2026-09-27T20:10:00.000Z'), points: [61.3, 80.2, 99.9, 6] },
    { t: Date.parse('2026-09-27T20:55:00.000Z'), points: [130, 110, 125, 100] },
  ],
}
const STEP_MS = replayStepMs(REPLAY)
const hidden = [...DEMO_HIDDEN_HOME_SECTIONS]

const scoresIn = (el: Element) => [...el.querySelectorAll('.af-sb-pts')].map((n) => n.textContent?.trim())
/**
 * The page without the replay control: what a visitor saw before there was one. Ids React makes up
 * per render are evened out, so two renders of the same page compare equal.
 */
const withoutControl = (el: Element) => {
  const copy = el.cloneNode(true) as Element
  copy.querySelector('[data-testid="demo-replay"]')?.remove()
  return copy.innerHTML.replace(/:r[0-9a-z]+:|«r[0-9a-z]+»|_r_[0-9a-z]+_/g, 'ID')
}
/** Where two pages first differ, with some of each around it; null when they are the same. Makes a failure readable. */
const firstDifference = (a: string, b: string): string | null => {
  if (a === b) return null
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1
  return `at ${i}: …${a.slice(Math.max(0, i - 60), i + 80)}… ≠ …${b.slice(Math.max(0, i - 60), i + 80)}…`
}
const tick = (steps: number, ms = STEP_MS) => act(() => { vi.advanceTimersByTime(steps * ms) })

/** The replay's own clock: every interval started on the page, and every one stopped. */
let started: ReturnType<typeof vi.spyOn>
let stopped: ReturnType<typeof vi.spyOn>
const clocksRunning = () => started.mock.results.filter((r) => !stopped.mock.calls.some(([id]) => id === r.value)).length

beforeEach(() => {
  vi.useFakeTimers()
  // Other cards on the home screen load their own data. Left pending, so the page under test holds still.
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
  started = vi.spyOn(window, 'setInterval')
  stopped = vi.spyOn(window, 'clearInterval')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the replay control on the demo home', () => {
  const mount = () => {
    const { data } = frozenHome()
    const utils = render(<DemoReplayHome data={data} replay={REPLAY} hiddenSections={hidden} />)
    const control = utils.getByTestId('demo-replay')
    const play = utils.getByTestId('demo-replay-play') as HTMLButtonElement
    return { ...utils, data, control, play }
  }

  it('changes nothing until it is pressed: the page is the frozen week, plus one button and one line', () => {
    const { data } = frozenHome()
    const plain = render(<LeagueHome data={data} hiddenSections={hidden} otherLeagueIssueCount={0} identityInShell />)
    const plainHtml = withoutControl(plain.container)
    expect(scoresIn(plain.container)).toEqual(['130.0', '110.0', '125.0', '100.0'])
    plain.unmount()

    const { container, control, play, queryByTestId } = mount()
    expect(firstDifference(withoutControl(container), plainHtml)).toBeNull()
    expect(control.querySelectorAll('button')).toHaveLength(1)
    expect(play.textContent).toBe('Watch the week play out')
    expect(control.textContent).toContain('About 4 seconds. Real scores from week 3, as they came in.')
    for (const later of ['demo-replay-range', 'demo-replay-clock', 'demo-replay-note', 'demo-replay-speed']) expect(queryByTestId(later), later).toBeNull()
    // And it stays that way: no clock is running behind the visitor's back.
    expect(started).not.toHaveBeenCalled()
    tick(20)
    expect(scoresIn(container)).toEqual(['130.0', '110.0', '125.0', '100.0'])
  })

  it('plays the week from 0.0, one step at a time, with the day and time of each', () => {
    const { container, play, getByTestId } = mount()
    fireEvent.click(play)
    expect(scoresIn(container)).toEqual(['0.0', '0.0', '0.0', '0.0'])
    expect(play.textContent).toBe('Pause')
    expect(getByTestId('demo-replay-clock').textContent).toBe('Before kickoff')
    tick(1)
    expect(scoresIn(container)).toEqual(['7.0', '0.0', '0.0', '0.0'])
    expect(getByTestId('demo-replay-clock').textContent).toBe('Thursday 8:30 PM ET')
    tick(2)
    expect(scoresIn(container)).toEqual(['7.0', '9.5', '12.4', '0.0'])
    expect(getByTestId('demo-replay-clock').textContent).toBe('Sunday 2:14 PM ET')
  })

  it('says the key moment in plain words, with the team name the page shows for that seat', () => {
    const { data, play, getByTestId } = mount()
    if (!data.scoreboard.available) throw new Error('no scoreboard')
    const nameOf = (seat: number) => data.scoreboard.available && data.scoreboard.data.games.flatMap((g) => g.teams).find((t) => t.rosterId === `demo-${seat}`)!.teamName
    fireEvent.click(play)
    const note = getByTestId('demo-replay-note')
    expect(note.getAttribute('aria-live')).toBe('polite')
    tick(1)
    expect(note.textContent).toBe('Key moments show up here as the games are played.')
    tick(1)
    expect(note.textContent).toBe(`Lead change: ${nameOf(2)} now up 2.5 after Bijan Robinson added 6.5.`)
    tick(1) // nothing new on this step: the last one stays up
    expect(note.textContent).toBe(`Lead change: ${nameOf(2)} now up 2.5 after Bijan Robinson added 6.5.`)
    tick(1)
    expect(note.textContent).toBe(`Big play: Josh Allen adds 6.0 for ${nameOf(4)}.`)
    expect(note.textContent).not.toMatch(/chimmy|\bAI\b|Real Team Name|Owner Person/i)
  })

  it('pauses where it is, picks up again, and plays twice as fast when asked', () => {
    const { container, play, getByTestId } = mount()
    fireEvent.click(play)
    tick(1)
    fireEvent.click(play)
    expect(play.textContent).toBe('Keep watching')
    expect(clocksRunning()).toBe(0)
    tick(10)
    expect(scoresIn(container)).toEqual(['7.0', '0.0', '0.0', '0.0'])

    fireEvent.click(play)
    const speed = getByTestId('demo-replay-speed')
    expect(speed.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(speed)
    expect(speed.getAttribute('aria-pressed')).toBe('true')
    expect(speed.textContent).toBe('Speed 2x')
    tick(2, STEP_MS / 2)
    expect(scoresIn(container)).toEqual(['7.0', '9.5', '12.4', '0.0'])
  })

  it('jumps to where the slider is put, and stops there', () => {
    const { container, play, getByTestId } = mount()
    fireEvent.click(play)
    const range = getByTestId('demo-replay-range') as HTMLInputElement
    expect([range.min, range.max, range.getAttribute('aria-label')]).toEqual(['0', '6', 'Position in the week'])
    fireEvent.change(range, { target: { value: '5' } })
    expect(scoresIn(container)).toEqual(['61.3', '80.2', '99.9', '6.0'])
    expect(play.textContent).toBe('Keep watching')
    expect(range.getAttribute('aria-valuetext')).toBe('Sunday 4:10 PM ET')
    tick(10)
    expect(scoresIn(container)).toEqual(['61.3', '80.2', '99.9', '6.0'])
  })

  it('jumps to the first score of a set of games', () => {
    const { container, play, control } = mount()
    fireEvent.click(play)
    const windows = [...control.querySelectorAll<HTMLButtonElement>('.af-demo-replay-window')]
    expect(windows.map((b) => b.textContent)).toEqual(['Thu night', 'Sun early'])
    fireEvent.click(windows[1]!)
    expect(scoresIn(container)).toEqual(['7.0', '9.5', '12.4', '0.0'])
    expect(windows.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
    fireEvent.click(windows[0]!)
    expect(scoresIn(container)).toEqual(['7.0', '0.0', '0.0', '0.0'])
    expect(windows.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false'])
  })

  it('ends on the frozen week it started from, stops, and can be watched again', () => {
    const { data } = frozenHome()
    const plain = render(<LeagueHome data={data} hiddenSections={hidden} otherLeagueIssueCount={0} identityInShell />)
    const plainHtml = withoutControl(plain.container)
    plain.unmount()

    const { container, play, getByTestId } = mount()
    fireEvent.click(play)
    tick(REPLAY.steps.length)
    expect(play.textContent).toBe('Watch again')
    expect(getByTestId('demo-replay-clock').textContent).toBe('Final')
    expect(getByTestId('demo-replay-note').textContent).toBe('Final scores. This is how the week ended.')
    expect(firstDifference(withoutControl(container), plainHtml)).toBeNull()
    expect(clocksRunning()).toBe(0)

    fireEvent.click(play)
    expect(scoresIn(container)).toEqual(['0.0', '0.0', '0.0', '0.0'])
    expect(play.textContent).toBe('Pause')
  })

  describe('keeping the scores on screen', () => {
    /** Put the control's bottom edge at `bottom` on a screen 800 tall, and watch for scrolling. */
    const at = (bottom: number) => {
      vi.stubGlobal('innerHeight', 800)
      const utils = mount()
      const scrolled = vi.fn()
      utils.control.getBoundingClientRect = () => ({ bottom }) as DOMRect
      utils.control.scrollIntoView = scrolled
      return { ...utils, scrolled }
    }

    it('brings the control to the top on the first press, when the scores would be below the screen', () => {
      const { play, scrolled } = at(760)
      expect(scrolled).not.toHaveBeenCalled()
      fireEvent.click(play)
      expect(scrolled).toHaveBeenCalledTimes(1)
      expect(scrolled).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' })
      // Once only: pausing, playing on and reaching the end never move the page again.
      tick(2)
      fireEvent.click(play)
      fireEvent.click(play)
      tick(10)
      fireEvent.click(play)
      expect(scrolled).toHaveBeenCalledTimes(1)
    })

    it('leaves the page alone when the scores already have room', () => {
      const { play, scrolled } = at(380)
      fireEvent.click(play)
      expect(scrolled).not.toHaveBeenCalled()
    })

    it('jumps instead of gliding for a visitor who asked for less motion', () => {
      vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }))
      const { play, scrolled } = at(760)
      fireEvent.click(play)
      expect(scrolled).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' })
    })

    it('stops below the pinned demo banner', () => {
      const banner = document.createElement('div')
      banner.dataset.testid = 'demo-league-banner'
      Object.defineProperty(banner, 'offsetHeight', { value: 100 })
      document.body.append(banner)
      try {
        const { play, control } = at(760)
        fireEvent.click(play)
        expect(control.style.scrollMarginTop).toBe('108px')
      } finally {
        banner.remove()
      }
    })
  })

  it('leaves no clock running when the page is left mid-replay', () => {
    const { play, unmount } = mount()
    fireEvent.click(play)
    expect(clocksRunning()).toBe(1)
    unmount()
    expect(clocksRunning()).toBe(0)
  })

  it('gives every control a name and a size a thumb can hit', () => {
    const { play, control, getByTestId } = mount()
    fireEvent.click(play)
    expect(control.getAttribute('aria-label')).toBe('Replay of week 3')
    expect(getByTestId('demo-replay-speed').getAttribute('aria-label')).toBe('Play at double speed')
    expect(control.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Jump to a set of games')
    for (const b of control.querySelectorAll('button')) expect(b.getAttribute('type')).toBe('button')
  })
})

describe('the admin screen', () => {
  const frozen = { week: 4, season: 2026, capturedAt: '2026-10-06T15:00:00.000Z' }
  const screen = async (over: Record<string, unknown>) => {
    vi.useRealTimers()
    const state = {
      configured: true, source: { leagueId: 'lg-1', setAt: '2026-09-01T00:00:00.000Z' },
      league: { id: 'lg-1', name: 'Sample League', platform: 'sleeper', sport: 'NFL', season: 2026 },
      frozen: null, replay: null, finishedWeeks: [1, 2, 3, 4], recording: null, ...over,
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(state), { status: 200 })))
    const { default: Admin } = await import('@/app/admin/demo-league/DemoLeagueAdminClient')
    return render(<Admin />)
  }

  it('says whether visitors can replay the frozen week, and for how long', async () => {
    const on = await screen({ frozen, replay: { week: 4, steps: 214 } })
    expect((await on.findByTestId('demo-league-replay')).textContent).toBe('Replay on: visitors can watch Week 4 play out in about 75 seconds.')
    on.unmount()

    const off = await screen({ frozen, replay: null })
    expect((await off.findByTestId('demo-league-replay')).textContent).toBe('No replay for this week. A week gets one when it was recorded while it was played.')
    off.unmount()

    // A live demo has no frozen week, so there is nothing to say about a replay.
    const live = await screen({})
    await live.findByTestId('demo-league-freeze')
    expect(live.queryByTestId('demo-league-replay')).toBeNull()
  })
})

describe('the refresh button on the admin screen', () => {
  it('asks for the replay alone, never for a freeze, and is there only when there is a replay', async () => {
    vi.useRealTimers()
    const state = (replay: unknown) => ({
      configured: true, source: { leagueId: 'lg-1', setAt: '2026-09-01T00:00:00.000Z' }, league: null,
      frozen: { week: 4, season: 2026, capturedAt: '2026-10-06T15:00:00.000Z' }, replay, finishedWeeks: [4], recording: null,
    })
    const { default: Admin } = await import('@/app/admin/demo-league/DemoLeagueAdminClient')
    const answer = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(state({ week: 4, steps: 214 })), { status: 200 }))
    vi.stubGlobal('fetch', answer)
    const on = render(<Admin />)
    fireEvent.click(await on.findByRole('button', { name: 'Refresh the replay' }))
    expect((await on.findByRole('status')).textContent).toBe('Replay refreshed. The frozen week did not change.')
    const posts = answer.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(posts.map(([, init]) => JSON.parse(String(init!.body)))).toEqual([{ replay: 'refresh' }])
    on.unmount()

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(state(null)), { status: 200 })))
    const off = render(<Admin />)
    await off.findByTestId('demo-league-replay')
    expect(off.queryByRole('button', { name: 'Refresh the replay' })).toBeNull()
  })
})

describe('the demo banner line', () => {
  it('carries a line for a replayed week, and the home page marks when to show it', () => {
    const { container } = render(
      <>
        <DemoBanner />
        <DemoFrozenMark week={3} />
        <DemoReplayMark week={3} />
      </>,
    )
    const lines = Object.fromEntries([...container.querySelectorAll('[data-demo-wording]')].map((n) => [n.getAttribute('data-demo-wording'), n.textContent]))
    expect(lines.replay).toBe('Demo league — replay of a real week')
    expect(Object.keys(lines).sort()).toEqual(['frozen', 'live', 'replay'])
    const mark = container.querySelector('[data-demo-replay-week]') as HTMLElement
    expect(mark.getAttribute('data-demo-replay-week')).toBe('3')
    expect(mark.hidden).toBe(true)
  })
})
