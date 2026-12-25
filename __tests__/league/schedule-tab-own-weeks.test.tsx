/**
 * The Schedule tab itself, on a league whose format sets its own weeks (2026-12-24).
 *
 * It showed "Schedule unavailable. We could not load this league's schedule. Refresh the page and try again."
 * for every refusal, including the ones no refresh can fix. Now: stored weeks are listed read-only with the
 * current one marked, a refusal says why with no retry button, and only a real load failure offers a retry.
 */
import { readFileSync } from 'node:fs'
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CanonicalRedraftScheduleTab } from '@/app/league/[leagueId]/tabs/redraft/CanonicalRedraftScheduleTab'
import { ScheduleView } from '@/app/league/[leagueId]/tabs/redraft/ScheduleView'
import { getLeagueTabsForViewer } from '@/app/league/[leagueId]/LeagueTabs'
import { buildNativeLeagueNavigation } from '@/lib/league/nativeLeagueNavigation'
import { leagueWithoutOpponentsTab, withoutScheduleTab, withZombieScheduleTab } from '@/lib/league/scheduleTabAvailability'

vi.mock('@/app/league/[leagueId]/tabs/redraft/WeekControlPanel', () => ({ WeekControlPanel: () => <div data-testid="week-controls" /> }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/ScheduleRegeneratePanel', () => ({ ScheduleRegeneratePanel: () => <div data-testid="regenerate" /> }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const TEAMS = ['Brain Trust', 'Night Shift', 'Last Lunch', 'Slow Walkers']
const matchup = (week: number, a: number, b: number, scores: [number, number] | null = null) => ({
  id: `m${week}-${a}`, week, slot: 1, type: 'regular', homeRosterId: `r${a}`, awayRosterId: `r${b}`, homeName: TEAMS[a], awayName: TEAMS[b],
  homeDivisionId: null, awayDivisionId: null, homeDivisionName: null, awayDivisionName: null, divisionGame: false, bye: false,
  repeatCycle: 0, sourceRound: week, status: scores ? 'final' : 'scheduled', locked: false, homeScore: scores?.[0] ?? null, awayScore: scores?.[1] ?? null,
})
const week = (n: number, matchups: unknown[]) => ({ week: n, status: n < 16 ? 'completed' : 'scheduled', locked: n < 16, isCurrent: n === 16, matchups, byeRosterIds: [] })
const zombieSchedule = {
  leagueId: 'lg', season: 2026, currentWeek: 16, status: 'active', generated: true, locked: false, readOnly: true, teams: [],
  regularSeasonWeeks: 17, playoffStartWeek: null, validationIssues: [], standings: [],
  playoffQualificationSnapshot: { playoffTeamCount: 0, seeds: [], bubbleRosterIds: [], tiebreakers: [] },
  weeks: [
    week(14, [matchup(14, 0, 1, [101.2, 88]), matchup(14, 2, 3, [77, 90.4])]),
    week(15, [matchup(15, 0, 2, [99, 98]), matchup(15, 1, 3, [120, 80])]),
    week(16, [matchup(16, 0, 3), matchup(16, 1, 2)]),
    week(17, [matchup(17, 1, 0), matchup(17, 3, 2)]),
  ],
}

type Reply = { status: number; body: unknown }
const seasonReply: Reply = { status: 200, body: { season: { id: 'season-1', currentWeek: 16, totalWeeks: 17, playoffStartWeek: 18, rosters: [] } } }
function serve(schedule: Reply, season: Reply = seasonReply) {
  const asked: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url)
    const reply = url.startsWith('/api/redraft/season') ? season : schedule
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body }
  }))
  return asked
}
const mount = (props: Record<string, unknown> = {}) => render(<CanonicalRedraftScheduleTab leagueId="lg" isCommissioner {...props} />)

describe('a league whose format sets its own weeks', () => {
  it('lists its weeks, marks the current one, and shows that week’s opponents', async () => {
    const asked = serve({ status: 200, body: { schedule: zombieSchedule } })
    mount()
    await screen.findByTestId('redraft-schedule-view')
    expect(asked.find((u) => u.startsWith('/api/redraft/schedule'))).toContain('readOnly=1')
    expect(screen.getAllByTestId(/^redraft-schedule-cal-week-/).map((c) => c.getAttribute('data-testid'))).toEqual([14, 15, 16, 17].map((n) => `redraft-schedule-cal-week-${n}`))
    const now = screen.getByTestId('redraft-schedule-cal-week-16')
    expect(now.getAttribute('data-state')).toBe('now')
    expect(now.textContent).toContain('Now')
    expect(screen.getByRole('heading', { name: 'Week 16 matchups' })).toBeTruthy()
    expect(screen.getAllByTestId('redraft-schedule-matchup')).toHaveLength(2)
    expect(screen.getByText('Brain Trust')).toBeTruthy()
    expect(screen.getByText('Slow Walkers')).toBeTruthy()
  })

  it('opens another week, with its scores', async () => {
    serve({ status: 200, body: { schedule: zombieSchedule } })
    mount()
    fireEvent.click(await screen.findByTestId('redraft-schedule-cal-week-14'))
    expect(screen.getByRole('heading', { name: 'Week 14 matchups' })).toBeTruthy()
    expect(screen.getByText('101.2–88.0')).toBeTruthy()
  })

  it('🛑 keeps a week tapped the instant the calendar appears', async () => {
    // The view used to set the current week again just after it appeared, which undid a tap made in that gap. The
    // observer runs between the two, so this is that tap every time (it was a rare failure of the test above).
    serve({ status: 200, body: { schedule: zombieSchedule } })
    const tapped = new Promise<void>((resolve) => {
      const seen = new MutationObserver(() => {
        const cell = document.querySelector<HTMLElement>('[data-testid="redraft-schedule-cal-week-14"]')
        if (!cell) return
        seen.disconnect()
        cell.click()
        resolve()
      })
      seen.observe(document.body, { childList: true, subtree: true })
    })
    mount()
    await tapped
    expect(await screen.findByRole('heading', { name: 'Week 14 matchups' })).toBeTruthy()
  })

  it('goes to the new current week when the season moves on, whatever was open', () => {
    const at = (currentWeek: number) => <ScheduleView schedule={{ ...zombieSchedule, currentWeek } as never} />
    const { rerender } = render(at(16))
    fireEvent.click(screen.getByTestId('redraft-schedule-cal-week-14'))
    rerender(at(16))
    expect(screen.getByRole('heading', { name: 'Week 14 matchups' })).toBeTruthy()
    rerender(at(17))
    expect(screen.getByRole('heading', { name: 'Week 17 matchups' })).toBeTruthy()
  })

  it('🛑 is read-only even for the commissioner: no week controls and no regenerate', async () => {
    serve({ status: 200, body: { schedule: zombieSchedule } })
    mount()
    await screen.findByTestId('redraft-schedule-view')
    expect(screen.queryByTestId('week-controls')).toBeNull()
    expect(screen.queryByTestId('regenerate')).toBeNull()
  })

  it('says nothing about playoffs or schedule health, which are not this format’s', async () => {
    serve({ status: 200, body: { schedule: zombieSchedule } })
    mount()
    const view = await screen.findByTestId('redraft-schedule-view')
    expect(view.textContent).not.toMatch(/playoff|schedule health|regular season/i)
    expect(view.textContent).toContain('Week 14 to week 17')
  })

  it('[control] a standard league keeps the commissioner’s controls and the playoff panel', async () => {
    serve({ status: 200, body: { schedule: { ...zombieSchedule, readOnly: undefined, playoffStartWeek: 18 } } })
    mount()
    const view = await screen.findByTestId('redraft-schedule-view')
    expect(screen.getByTestId('week-controls')).toBeTruthy()
    expect(screen.getByTestId('regenerate')).toBeTruthy()
    expect(view.textContent).toMatch(/Playoff qualification prep/)
  })
})

describe('when there is no schedule to show', () => {
  it('🛑 a refusal gives its reason, with no "refresh" and no retry button', async () => {
    serve({ status: 409, body: { code: 'not_nfl_redraft', error: 'No matchups are set for this league yet. They show up here once they are.' } })
    mount()
    const note = await screen.findByTestId('redraft-schedule-refused')
    expect(note.textContent).toContain('No matchups are set for this league yet.')
    expect(note.textContent).not.toMatch(/refresh|try again/i)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a league with no season yet waits for the draft instead of failing', async () => {
    serve({ status: 500, body: {} }, { status: 404, body: { error: 'Not found' } })
    mount()
    expect((await screen.findByTestId('redraft-schedule-preseason')).textContent).toContain('Schedule starts after the draft')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('an imported league with no season here is pointed at the platform that has it', async () => {
    serve({ status: 500, body: {} }, { status: 404, body: { error: 'Not found' } })
    mount({ platform: 'sleeper' })
    const note = await screen.findByTestId('redraft-schedule-refused')
    expect(note.textContent).toContain('Sleeper')
    expect(note.textContent).not.toMatch(/draft|refresh|try again/i)
  })

  it('a viewer who is not in the league is told so', async () => {
    serve({ status: 403, body: { error: 'Forbidden' } })
    mount()
    const note = await screen.findByTestId('redraft-schedule-refused')
    expect(note.textContent).toMatch(/only .*members/i)
    expect(note.textContent).not.toContain('Forbidden')
  })

  it('[control] a real failure still offers a retry', async () => {
    serve({ status: 500, body: { error: 'boom' } })
    mount()
    const note = await screen.findByTestId('redraft-schedule-error')
    expect(note.textContent).toContain('try again')
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy()
  })
})

describe('the message can be read in light mode', () => {
  it('the card behind it turns light along with its text', () => {
    // Light mode darkens the text of everything in `.rdt-bridge`. The card's own dark gradient was not on the list
    // of backgrounds it lightens, which left dark text on a dark card.
    const css = readFileSync('app/league/[leagueId]/tabs/redraft-tailwind-tabs.css', 'utf8')
    const rule = css.split(/\r?\n/).find((line) => line.startsWith("html[data-mode='light'] .rdt-bridge") && line.includes('background-image:none'))!
    const lightened = [...rule.matchAll(/\[class\*='([^']+)'\]/g)].map((match) => match[1])
    serve({ status: 409, body: { code: 'not_nfl_redraft', error: 'No matchups.' } })
    mount()
    return screen.findByTestId('redraft-schedule-refused').then((card) => {
      expect(card.closest('.rdt-bridge')).toBeTruthy()
      expect(card.className).toContain('bg-[')
      expect(lightened.some((part) => card.className.includes(part))).toBe(true)
    })
  })
})

describe('the tab is hidden where nobody has an opponent', () => {
  const tabs = ['guillotine', 'survivor', 'matchups', 'schedule', 'standings'].map((id) => ({ id, label: id }))
  const ids = (league: Record<string, unknown>, native = true) => withoutScheduleTab(tabs, leagueWithoutOpponentsTab(league, native)).map((t) => t.id)

  it('Guillotine: hosted by any of the three ways its row can say so, and imported', () => {
    expect(ids({ leagueType: 'guillotine' })).not.toContain('schedule')
    expect(ids({ leagueType: 'redraft', leagueVariant: 'guillotine' })).not.toContain('schedule')
    expect(ids({ leagueType: 'redraft', guillotineMode: true })).not.toContain('schedule')
    expect(ids({ leagueType: 'guillotine' }, false)).not.toContain('schedule')
    expect(leagueWithoutOpponentsTab({ leagueType: 'guillotine' }, true)).toBe('guillotine')
  })

  it('Survivor hosted here; an imported one keeps it, because its platform sets the opponents', () => {
    expect(ids({ leagueType: 'survivor', leagueVariant: 'survivor' })).not.toContain('schedule')
    expect(ids({ leagueType: 'survivor', leagueVariant: 'survivor' }, false)).toContain('schedule')
    expect(leagueWithoutOpponentsTab({ leagueVariant: 'survivor' }, true)).toBe('survivor')
  })

  it.each(['zombie', 'tournament', 'big_brother', 'pirate', 'keeper', 'dynasty', 'best_ball', 'redraft'])('%s keeps it', (format) => {
    expect(ids({ leagueType: format, leagueVariant: format })).toContain('schedule')
  })

  // LeagueShell is too large to mount here, so this reads the two lines that put the rule to work.
  it('the league page leaves the tab out, and sends a schedule link to the tab that shows the week', () => {
    const shell = readFileSync('app/league/[leagueId]/LeagueShell.tsx', 'utf8')
    expect(shell).toMatch(/^ *const noOpponentsTab = leagueWithoutOpponentsTab\(league, nativeWorkspace\)/m)
    expect(shell).toMatch(/^ *const tabs = \[\.\.\.withoutScheduleTab\(.*noOpponentsTab\)\]/m)
    expect(shell).toMatch(/^ *if \(target === 'schedule' && noOpponentsTab\) target = noOpponentsTab/m)
  })
})

/*
 * A Zombie league in another sport had its weeks stored and its opponents on the Matchup tab, and no Schedule tab:
 * only football's tab list carries one. Checked on a live NBA Zombie league: 25 stored weeks, nowhere to see them.
 */
describe('a Zombie league has the Schedule tab in every sport', () => {
  const OTHER_SPORTS = ['NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER']
  const ids = (tabs: Array<{ id: string }>) => tabs.map((tab) => tab.id)

  it.each(OTHER_SPORTS)('%s: it sits right after the matchup tab, once, and nothing else moves', (sport) => {
    const before = getLeagueTabsForViewer(sport, false)
    const after = ids(withZombieScheduleTab(before))
    expect(after.filter((id) => id === 'schedule')).toHaveLength(1)
    expect(['matchups', 'fixtures']).toContain(after[after.indexOf('schedule') - 1])
    expect(after.filter((id) => id !== 'schedule')).toEqual(ids(before))
  })

  it.each(['NFL', 'NCAAF'])('%s already has it and keeps its list as it is', (sport) => {
    const before = getLeagueTabsForViewer(sport, false)
    expect(withZombieScheduleTab(before)).toBe(before)
  })

  it.each(OTHER_SPORTS)('%s: the menu shows it under Matchup, and not until the draft has made the schedule', (sport) => {
    const tabs = [{ id: 'native_home', label: 'League home' }, ...withZombieScheduleTab(getLeagueTabsForViewer(sport, false)), { id: 'zombie', label: 'Zombie' }]
    const under = (scheduleMade: boolean) => buildNativeLeagueNavigation(tabs, false, false, undefined, { draftDone: scheduleMade, scheduleMade })
      .flatMap((group) => group.items).flatMap((entry) => entry.children.map((child) => [entry.label, child.id]))
    expect(under(true)).toContainEqual(['Matchup', 'schedule'])
    expect(under(false).map(([, id]) => id)).not.toContain('schedule')
  })

  it.each(OTHER_SPORTS)('[control] a standard %s league gains no Schedule tab', (sport) => {
    expect(ids(getLeagueTabsForViewer(sport, true))).not.toContain('schedule')
  })

  it('the league page adds it for Zombie leagues only', () => {
    const shell = readFileSync('app/league/[leagueId]/LeagueShell.tsx', 'utf8').replace(/\r\n/g, '\n')
    const uses = shell.match(/^ *base = withZombieScheduleTab\(base\)$/gm) ?? []
    expect(uses).toHaveLength(1)
    const block = shell.slice(shell.indexOf('    if (zombieLeague) {\n      const idx'))
    expect(block.slice(0, block.indexOf('\n    }\n'))).toContain('base = withZombieScheduleTab(base)')
  })
})
