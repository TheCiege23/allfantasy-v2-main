import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueHealthCard, healthSourceLine, syncAge } from '@/components/league-settings/hub/LeagueHealthCard'
import { NativeLeagueHealth } from '@/components/league-settings/hub/CommissionerHubExtras'
import { WeeklyJobs } from '@/components/league-settings/hub/WeeklyJobs'
import { buildWeeklyChecklist } from '@/lib/commissioner/weeklyChecklist'
import { managersToCheck, type CommishHealthSummary } from '@/lib/league-media/redraftDeck'

/**
 * One league-health meter for every league (2026-12-02). It drew only for a native REDRAFT league, so Guillotine,
 * dynasty, best ball and keeper commissioners had none, and imported leagues got a Sleeper-only flag list or nothing.
 * Now: the same card, the same score, for every native format and every imported platform; each problem has
 * somewhere to go; and an imported league says how old its numbers are.
 */

const NOW = new Date()

function summary(over: Partial<CommishHealthSummary> = {}): CommishHealthSummary {
  return {
    source: { kind: 'native' },
    score: {
      available: true, score: 82, status: 'healthy', summary: 'Lineups are set.', confidencePct: 84, activeManagers: 11, totalManagers: 12,
      sub: { activity: 88, participation: null, fairness: 78, sustainability: 74 }, history: [],
    },
    managers: [
      { rosterId: 'r1', name: 'Taco Tuesday', initials: 'TT', status: 'inactive', issues: ['2 empty starters', 'No roster move in 19 days'], emptyStarters: 2 },
      { rosterId: 'r2', name: 'Slow Joe', initials: 'SJ', status: 'at_risk', issues: ['No roster move in 9 days'], emptyStarters: 0 },
    ],
    managersRead: true,
    ...over,
  }
}

let routes: Record<string, unknown>
const calls: string[] = []
const posts: Array<{ url: string; rosterIds: string[] }> = []
const warns: Array<{ rosterIds: string[]; warn: string }> = []

beforeEach(() => {
  calls.length = 0
  posts.length = 0
  warns.length = 0
  routes = {}
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    if (init?.method === 'POST') {
      const parsed = JSON.parse(String(init.body)) as { rosterIds: string[]; warn?: string }
      const ids = parsed.rosterIds
      if (typeof parsed.warn === 'string') {
        warns.push({ rosterIds: ids, warn: parsed.warn })
        return { ok: true, status: 200, json: async () => ({ sent: true, alreadyWarned: false }) }
      }
      posts.push({ url, rosterIds: ids })
      return { ok: true, status: 200, json: async () => ({ sent: ids.length, alreadyNudged: 0, unreachable: 0 }) }
    }
    const hit = Object.keys(routes).find((k) => url.split('?')[0].endsWith(k))
    if (!hit) return { ok: false, status: 404, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => routes[hit] }
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const checklist = () => ({
  applies: true,
  week: 4,
  items: buildWeeklyChecklist(
    { leagueId: 'lg1', week: 4, totalWeeks: 21, playoffStartWeek: 19, lastWeekMatchups: [], pendingClaims: [], processedClaimsLast7Days: 3,
      lineups: [], tradesAwaitingReview: 0, tradeDeadlineWeek: 16, dues: null },
    NOW,
  ),
})

describe('an AllFantasy league, any format', () => {
  it.each(['redraft', 'guillotine', 'dynasty', 'best ball', 'keeper'])('%s: the ring, the bars and the managers', async () => {
    routes['/health-summary'] = summary()
    routes['/weekly-checklist'] = checklist()
    // NativeLeagueHealth no longer asks what format the league is: every native league gets the meter.
    const { container } = render(<NativeLeagueHealth league={{ currentWeek: 4, tradeDeadlineWeek: 16 }} leagueId="lg1" onOpenTab={() => {}} />)
    await waitFor(() => expect(screen.getByTestId('hub-health-status').textContent).toBe('Healthy'))
    expect(screen.getByRole('img', { name: 'Health score 82 out of 100' })).toBeTruthy()
    expect(container.querySelector('[data-testid=hub-league-health]')?.getAttribute('data-tone')).toBe('good')
    // Participation is null: dropped, never drawn at zero.
    expect(screen.getAllByRole('meter').map((m) => m.getAttribute('aria-label'))).toEqual(['Activity', 'Fairness', 'Sustainability'])
    expect(screen.getByTestId('hub-health-source').textContent).toBe('Read from this league’s rosters, lineups and moves.')
    // This week's jobs are in "Needs you" now (hub/WeeklyJobs): the meter only measures the league.
    expect(screen.queryByTestId('hub-health-checklist')).toBeNull()
    expect(calls.some((u) => u.includes('/weekly-checklist'))).toBe(false)
    expect(screen.getAllByTestId('hub-health-manager').map((m) => m.textContent)).toEqual([
      expect.stringContaining('Taco Tuesday'),
      expect.stringContaining('Slow Joe'),
    ])
    expect(calls.some((u) => u.includes('/api/league/commissioner-pulse'))).toBe(false)
  })

  it('each manager has somewhere to go: "Set their lineup" only with empty starters, "Message" for everyone', async () => {
    routes['/health-summary'] = summary()
    routes['/weekly-checklist'] = checklist()
    const onOpenTab = vi.fn()
    const onOpenSettings = vi.fn()
    render(<LeagueHealthCard leagueId="lg1" onOpenTab={onOpenTab} onOpenSettings={onOpenSettings} />)
    await waitFor(() => expect(screen.getAllByTestId('hub-health-manager').length).toBe(2))
    const [taco, joe] = screen.getAllByTestId('hub-health-manager')
    expect(taco.querySelector('[data-testid=hub-health-fix-lineup]')).toBeTruthy()
    expect(joe.querySelector('[data-testid=hub-health-fix-lineup]')).toBeNull()
    fireEvent.click(taco.querySelector('[data-testid=hub-health-fix-lineup]')!)
    expect(onOpenSettings).toHaveBeenCalledWith('commissioner-tools:edit-lineups')
    fireEvent.click(joe.querySelector('[data-testid=hub-health-message]')!)
    expect(onOpenTab).toHaveBeenCalledWith('league_chat')
  })

  it('a withheld score says why and draws no number or bars', async () => {
    routes['/health-summary'] = { source: { kind: 'native' }, score: { available: false, reason: 'Not enough data to score this league yet.' }, managers: [], managersRead: false }
    routes['/weekly-checklist'] = { applies: false, reason: 'not_in_season' }
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getByTestId('hub-health-status').textContent).toBe('Not scored yet'))
    expect(screen.getByText('Not enough data to score this league yet.')).toBeTruthy()
    expect(screen.queryByTestId('hub-health-bars')).toBeNull()
    expect(screen.getByText('Manager activity could not be read for this league yet.')).toBeTruthy()
  })
})

describe('format and season', () => {
  it('Guillotine: the meter says chopped teams are not counted', async () => {
    routes['/health-summary'] = summary({ format: 'guillotine' })
    routes['/weekly-checklist'] = checklist()
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getByTestId('hub-health-source').textContent).toBe('Read from this league’s rosters, lineups and moves. Chopped teams are not counted.'))
  })

  it('between seasons: no number, nobody flagged as quiet, open teams with a way to fill them', async () => {
    routes['/health-summary'] = {
      source: { kind: 'native' }, format: 'dynasty', phase: 'not_in_season', openTeams: 2, managers: [], managersRead: false,
      score: { available: false, reason: 'The league is between seasons, so there is no activity to score. The score comes back in week 1.' },
    }
    routes['/weekly-checklist'] = { applies: false, reason: 'not_in_season' }
    const onOpenSettings = vi.fn()
    render(<LeagueHealthCard leagueId="lg1" onOpenSettings={onOpenSettings} />)
    await waitFor(() => expect(screen.getByTestId('hub-health-status').textContent).toBe('Not scored yet'))
    expect(screen.getByText(/between seasons, so there is no activity to score/)).toBeTruthy()
    expect(screen.getByTestId('hub-health-offseason')).toBeTruthy()
    // No week to run, so no checklist (and no trade-deadline countdown read off last season's week).
    expect(screen.queryByTestId('hub-health-checklist')).toBeNull()
    expect(screen.queryByTestId('hub-health-manager')).toBeNull()
    expect(screen.getByTestId('hub-health-open-teams').textContent).toMatch(/2 teams still need a manager/)
    const invite = screen.getByRole('button', { name: 'Invite managers' })
    fireEvent.click(invite)
    expect(onOpenSettings).toHaveBeenCalledWith('invite')
  })
})

describe('this week\u2019s jobs, in Needs you (2026-12-02: one to-do list)', () => {
  it('lists the week\u2019s jobs, without the trade-deadline countdown that Needs you already carries', async () => {
    routes['/health-summary'] = summary()
    routes['/weekly-checklist'] = checklist()
    const { container } = render(<WeeklyJobs leagueId="lg1" currentWeek={4} />)
    await waitFor(() => expect(screen.getByTestId('hub-weekly-jobs').textContent).toMatch(/Week 4/))
    expect(container.querySelectorAll('.af-lsh-health-check').length).toBeGreaterThan(0)
    expect(screen.getByTestId('hub-weekly-jobs').textContent).not.toMatch(/Trade deadline in/)
  })

  it('leaves out the checklist\u2019s own deadline-week item too: Needs you already lists the deadline', async () => {
    routes['/health-summary'] = summary()
    routes['/weekly-checklist'] = {
      applies: true,
      week: 4,
      items: buildWeeklyChecklist(
        { leagueId: 'lg1', week: 4, totalWeeks: 21, playoffStartWeek: 19, lastWeekMatchups: [], pendingClaims: [], processedClaimsLast7Days: 3,
          lineups: [], tradesAwaitingReview: 0, tradeDeadlineWeek: 4, dues: null },
        NOW,
      ),
    }
    // Control: the checklist does carry it this week.
    expect((routes['/weekly-checklist'] as { items: Array<{ id: string }> }).items.some((i) => i.id === 'trade_deadline')).toBe(true)
    render(<WeeklyJobs leagueId="lg1" currentWeek={4} />)
    await waitFor(() => expect(screen.getByTestId('hub-weekly-jobs').textContent).toMatch(/Week 4/))
    expect(screen.getByTestId('hub-weekly-jobs').textContent).not.toMatch(/trade deadline/i)
  })

  it('draws nothing between seasons, or when the league has no checklist', async () => {
    routes['/health-summary'] = { ...summary(), phase: 'not_in_season' }
    routes['/weekly-checklist'] = checklist()
    const off = render(<WeeklyJobs leagueId="lg1" currentWeek={4} />)
    await waitFor(() => expect(calls.filter((u) => u.includes('/health-summary')).length).toBe(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(off.container.innerHTML).toBe('')
    off.unmount()
    routes['/health-summary'] = summary()
    routes['/weekly-checklist'] = { applies: false, reason: 'not_redraft' }
    const none = render(<WeeklyJobs leagueId="lg1" currentWeek={4} />)
    await waitFor(() => expect(calls.filter((u) => u.includes('/weekly-checklist')).length).toBe(2))
    await new Promise((r) => setTimeout(r, 20))
    expect(none.container.innerHTML).toBe('')
  })

  it('the health card and the jobs share one health read while it is in flight', async () => {
    routes['/health-summary'] = summary()
    routes['/weekly-checklist'] = checklist()
    render(
      <>
        <LeagueHealthCard leagueId="lg1" />
        <WeeklyJobs leagueId="lg1" currentWeek={4} />
      </>,
    )
    await waitFor(() => expect(screen.getByTestId('hub-weekly-jobs')).toBeTruthy())
    expect(calls.filter((u) => u.includes('/health-summary')).length).toBe(1)
  })
})

describe('an imported league', () => {
  it('the same meter from its last sync: says how old, no weekly checklist, no lineup editor', async () => {
    const syncedAt = new Date(Date.now() - 3 * 3_600_000).toISOString()
    routes['/health-summary'] = summary({ source: { kind: 'imported', platform: 'espn', syncedAt } })
    const onOpenSettings = vi.fn()
    render(<LeagueHealthCard leagueId="lg1" imported onOpenTab={() => {}} onOpenSettings={onOpenSettings} />)
    await waitFor(() => expect(screen.getByTestId('hub-health-source').textContent).toBe('Based on your last ESPN sync, 3 hours ago.'))
    expect(screen.queryByTestId('hub-health-checklist')).toBeNull()
    expect(calls.some((u) => u.includes('/weekly-checklist'))).toBe(false)
    // Lineups on an imported league are set on the host, so there is no "Set their lineup" here.
    await waitFor(() => expect(screen.getAllByTestId('hub-health-manager').length).toBe(2))
    expect(screen.queryByTestId('hub-health-fix-lineup')).toBeNull()
  })

  it('syncAge and the source line read plainly', () => {
    const now = new Date('2026-12-02T12:00:00Z')
    expect(syncAge('2026-12-02T11:59:30Z', now)).toBe('just now')
    expect(syncAge('2026-12-02T11:20:00Z', now)).toBe('40 minutes ago')
    expect(syncAge('2026-12-02T11:00:00Z', now)).toBe('1 hour ago')
    expect(syncAge('2026-11-29T12:00:00Z', now)).toBe('3 days ago')
    expect(syncAge(null, now)).toBeNull()
    expect(healthSourceLine({ kind: 'imported', platform: 'sleeper', syncedAt: null }, now)).toBe('Based on what we have synced from Sleeper.')
    expect(healthSourceLine(undefined, now)).toBeNull()
  })
})

describe('the data behind it', () => {
  // The read moved to lib/league-health/leagueHealthSummary.ts (behaviour: __tests__/league-health/leagueHealthSummary.test.ts).
  const read = readFileSync(resolve(process.cwd(), 'lib/league-health/leagueHealthSummary.ts'), 'utf8')
  it('🛑 the health read no longer refuses imported leagues; it says where the numbers came from', () => {
    expect(read).not.toMatch(/Shown for leagues AllFantasy runs/)
    expect(read).toMatch(/kind: 'imported', platform:/)
  })
  it('managersToCheck counts empty starters for the "Set their lineup" button', () => {
    const rows = [
      { rosterId: 'a', managerName: null, teamName: 'A', lineupsSet: 7, expectedStarters: 9, lastActionAt: null, status: 'at_risk' as const },
      { rosterId: 'b', managerName: null, teamName: 'B', lineupsSet: null, expectedStarters: 9, lastActionAt: null, status: 'inactive' as const },
    ]
    expect(Object.fromEntries(managersToCheck(rows, [], NOW).map((c) => [c.rosterId, c.emptyStarters]))).toEqual({ a: 2, b: 0 })
  })
  it('imported leagues get the meter in place of the Sleeper-only pulse', () => {
    const extras = readFileSync(resolve(process.cwd(), 'components/league-settings/hub/CommissionerHubExtras.tsx'), 'utf8')
    // With "Refresh from <host>" (2026-12-02): the host details ride along as `resync`.
    expect(extras).toMatch(/<LeagueHealthCard leagueId=\{leagueId\} imported onOpenTab=\{onOpenTab\} resync=\{resync\} \/>/)
    expect(extras).not.toMatch(/<CommissionerPulse/)
  })
})

describe('trend, why and nudges (2026-12-02)', () => {
  const withExtras = (over: Record<string, unknown> = {}) => {
    const base = summary()
    return {
      ...base,
      score: {
        ...(base.score as object),
        history: [58, 61, 66],
        change: { change: 6, days: 7 },
        why: {
          activity: [{ text: '10 of 12 managers active.', tone: 'info' }, { text: '0 chat messages in the last 7 days.', tone: 'info' }],
          fairness: [{ text: 'Trades go through without a review.', tone: 'info' }],
        },
      },
      managers: [
        { rosterId: 'r1', name: 'Taco Tuesday', initials: 'TT', status: 'inactive', issues: ['No roster move in 19 days'], emptyStarters: 0, nudge: 'available' },
        { rosterId: 'r2', name: 'Slow Joe', initials: 'SJ', status: 'at_risk', issues: ['No roster move in 9 days'], emptyStarters: 0, nudge: 'available' },
        { rosterId: 'r3', name: 'Done Today', initials: 'DT', status: 'at_risk', issues: ['No roster move in 5 days'], emptyStarters: 0, nudge: 'sent' },
      ],
      ...over,
    }
  }

  it('the trend line and "↑6 since last week"', async () => {
    routes['/health-summary'] = withExtras()
    routes['/weekly-checklist'] = checklist()
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getByTestId('hub-health-change').textContent).toBe('↑6 since last week'))
    expect(screen.getByTestId('hub-health-change').getAttribute('data-dir')).toBe('up')
    expect(screen.getByRole('img', { name: 'Health trend from 58 to 82' })).toBeTruthy()
  })

  it('the first week says the trend starts next week, instead of drawing nothing', async () => {
    routes['/health-summary'] = summary()
    routes['/weekly-checklist'] = checklist()
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getByTestId('hub-health-trend-soon')).toBeTruthy())
  })

  it('tapping a bar shows why; a bar with no facts is not a button you can open', async () => {
    routes['/health-summary'] = withExtras()
    routes['/weekly-checklist'] = checklist()
    render(<LeagueHealthCard leagueId="lg1" />)
    const activity = await screen.findByTestId('hub-health-why-activity')
    expect(activity.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(activity)
    expect(activity.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByTestId('hub-health-facts-activity').textContent).toContain('0 chat messages in the last 7 days.')
    fireEvent.click(screen.getByTestId('hub-health-why-fairness'))
    expect(screen.queryByTestId('hub-health-facts-activity')).toBeNull()
    expect(screen.getByTestId('hub-health-facts-fairness')).toBeTruthy()
    expect((screen.getByTestId('hub-health-why-sustainability') as HTMLButtonElement).disabled).toBe(true)
  })

  it('Nudge one manager; it then reads "Nudged today" and the next step is Warn', async () => {
    routes['/health-summary'] = withExtras()
    routes['/weekly-checklist'] = checklist()
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getAllByTestId('hub-health-manager').length).toBe(3))
    // Only Slow Joe (slowing down, not nudged yet) is a nudge; Taco has gone inactive and Done Today was nudged.
    expect(screen.getAllByTestId('hub-health-nudge').length).toBe(1)
    fireEvent.click(screen.getByTestId('hub-health-nudge'))
    await waitFor(() => expect(posts).toEqual([{ url: '/api/commissioner/leagues/lg1/health-summary', rosterIds: ['r2'] }]))
    await waitFor(() => expect(screen.getByTestId('hub-health-nudge-note').textContent).toBe('Nudged 1 manager. They got a notification.'))
    const [, joe, done] = screen.getAllByTestId('hub-health-manager')
    expect(joe.querySelector('[data-testid=hub-health-nudged]')).toBeTruthy()
    expect(joe.getAttribute('data-step')).toBe('warn')
    expect(done.querySelector('[data-testid=hub-health-nudged]')).toBeTruthy()
  })

  it('no "Nudge all": two managers to nudge each keep their own Nudge, and that is the only way to nudge (owner, 2026-12-05)', async () => {
    const extras = withExtras()
    routes['/health-summary'] = {
      ...extras,
      managers: [...extras.managers, { rosterId: 'r4', name: 'Late Larry', initials: 'LL', status: 'at_risk', issues: ['No roster move in 6 days'], emptyStarters: 0, nudge: 'available' }],
    }
    routes['/weekly-checklist'] = checklist()
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getAllByTestId('hub-health-nudge').length).toBe(2))
    expect(screen.queryByTestId('hub-health-nudge-all')).toBeNull()
    expect(screen.queryByText(/Nudge all/)).toBeNull()
    fireEvent.click(screen.getAllByTestId('hub-health-nudge')[0])
    await waitFor(() => expect(posts).toEqual([{ url: '/api/commissioner/leagues/lg1/health-summary', rosterIds: ['r2'] }]))
  })

  it('an imported league has no nudges: Message instead', async () => {
    routes['/health-summary'] = summary({ source: { kind: 'imported', platform: 'sleeper', syncedAt: null } })
    render(<LeagueHealthCard leagueId="lg1" imported onOpenTab={() => {}} />)
    await waitFor(() => expect(screen.getAllByTestId('hub-health-manager').length).toBe(2))
    expect(screen.queryByTestId('hub-health-nudge')).toBeNull()
    expect(screen.queryByTestId('hub-health-nudge-all')).toBeNull()
    expect(screen.getAllByTestId('hub-health-message').length).toBe(2)
  })
})

describe('"N managers need you": one step each, Nudge → Warn → Find a replacement (2026-12-05)', () => {
  const ladder = (): CommishHealthSummary =>
    summary({
      managers: [
        { rosterId: 'm1', name: 'Mike R.', initials: 'MR', status: 'inactive', issues: ['No roster move in 21 days'], emptyStarters: 0, nudge: 'sent', idleDays: 21 },
        { rosterId: 'm2', name: 'Jess T.', initials: 'JT', status: 'inactive', issues: ['3 empty starters', 'No roster move in 8 days'], emptyStarters: 3, nudge: 'available', idleDays: 8 },
        { rosterId: 'm3', name: 'Big Sal', initials: 'BS', status: 'at_risk', issues: ['No roster move in 5 days'], emptyStarters: 0, nudge: 'available', idleDays: 5 },
      ],
    })

  it('leads with the count, each manager carrying one step, and only "Find a replacement" filled', async () => {
    routes['/health-summary'] = ladder()
    const onOpenSettings = vi.fn()
    render(<LeagueHealthCard leagueId="lg1" leagueName="Sunday Funday" onOpenSettings={onOpenSettings} onOpenTab={() => {}} />)
    await waitFor(() => expect(screen.getByTestId('hub-health-headline').textContent).toBe('3 managers need you'))
    const rows = screen.getAllByTestId('hub-health-manager')
    expect(rows.map((r) => r.getAttribute('data-step'))).toEqual(['replace', 'warn', 'nudge'])
    const replace = rows[0].querySelector('[data-testid=hub-health-replace]')!
    expect(replace.getAttribute('data-variant')).toBe('primary')
    expect(rows[1].querySelector('[data-testid=hub-health-warn]')!.getAttribute('data-variant')).toBe('ghost')
    expect(rows[2].querySelector('[data-testid=hub-health-nudge]')!.getAttribute('data-variant')).toBe('ghost')
    expect(document.querySelectorAll('[data-testid=hub-league-health] [data-variant=primary]').length).toBe(1)
    fireEvent.click(replace)
    expect(onOpenSettings).toHaveBeenCalledWith('members')
  })

  it('the score, trend and bars sit behind "See the details", closed', async () => {
    routes['/health-summary'] = ladder()
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getByTestId('hub-health-headline').textContent).toBe('3 managers need you'))
    const details = screen.getByTestId('hub-health-details') as HTMLDetailsElement
    expect(details.open).toBe(false)
    expect(details.querySelector('summary')!.textContent).toContain('See the details')
    expect(details.contains(screen.getByTestId('hub-health-score'))).toBe(true)
    expect(details.contains(screen.getByTestId('hub-health-bars'))).toBe(true)
    // The list of who needs you comes first.
    const managers = screen.getByTestId('hub-health-managers')
    expect(managers.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('Warn opens the message, ready to edit; Send posts it for that one manager, who then reads "Warned this week"', async () => {
    routes['/health-summary'] = ladder()
    const onOpenSettings = vi.fn()
    render(<LeagueHealthCard leagueId="lg1" leagueName="Sunday Funday" onOpenSettings={onOpenSettings} />)
    await waitFor(() => expect(screen.getAllByTestId('hub-health-manager').length).toBe(3))
    const jess = screen.getAllByTestId('hub-health-manager')[1]
    fireEvent.click(jess.querySelector('[data-testid=hub-health-warn]')!)
    const text = screen.getByLabelText('Message to Jess T.') as HTMLTextAreaElement
    expect(text.value).toBe(
      "Hi Jess T., you haven't made a move in 8 days in Sunday Funday and you have 3 empty starters. Please set your lineup this week. If you would rather step away, tell me and I'll find someone to take over your team.",
    )
    // Empty starters: setting the lineup is offered instead.
    fireEvent.click(screen.getByTestId('hub-health-warn-lineup'))
    expect(onOpenSettings).toHaveBeenCalledWith('commissioner-tools:edit-lineups')
    fireEvent.change(text, { target: { value: 'Lineup please, Jess.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to Jess T.' }))
    await waitFor(() => expect(warns).toEqual([{ rosterIds: ['m2'], warn: 'Lineup please, Jess.' }]))
    await waitFor(() => expect(screen.getByTestId('hub-health-nudge-note').textContent).toBe('Sent to Jess T..'))
    expect(screen.queryByTestId('hub-health-warn-composer')).toBeNull()
    expect(jess.querySelector('[data-testid=hub-health-warned]')).toBeTruthy()
    // Warned: the next step is finding a replacement.
    expect(jess.getAttribute('data-step')).toBe('replace')
    expect(posts).toEqual([])
  })

  it('Copy the message puts the text on the clipboard', async () => {
    routes['/health-summary'] = ladder()
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getAllByTestId('hub-health-manager').length).toBe(3))
    fireEvent.click(screen.getAllByTestId('hub-health-warn')[0])
    fireEvent.click(screen.getByTestId('hub-health-warn-copy'))
    await waitFor(() => expect(screen.getByTestId('hub-health-warn-copy').textContent).toBe('Copied'))
    // Without a Settings hub to open, Mike R. (long gone) is the first Warn.
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Hi Mike R.'))
  })

  it('off the league page (/core): the editors are links to the league\u2019s Settings hub', async () => {
    routes['/health-summary'] = ladder()
    render(<LeagueHealthCard leagueId="lg1" settingsHref={(panel) => `/league/lg1?view=settings&settingsPanel=${panel}`} />)
    await waitFor(() => expect(screen.getAllByTestId('hub-health-manager').length).toBe(3))
    const replace = screen.getByTestId('hub-health-replace')
    expect(replace.tagName).toBe('A')
    expect(replace.getAttribute('href')).toBe('/league/lg1?view=settings&settingsPanel=members')
    expect(screen.getByTestId('hub-health-fix-lineup').getAttribute('href')).toBe('/league/lg1?view=settings&settingsPanel=commissioner-tools:edit-lineups')
  })

  it('with nowhere to replace a manager, the long-gone one is warned instead', async () => {
    routes['/health-summary'] = ladder()
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getAllByTestId('hub-health-manager').length).toBe(3))
    expect(screen.getAllByTestId('hub-health-manager').map((r) => r.getAttribute('data-step'))).toEqual(['warn', 'warn', 'nudge'])
    expect(screen.queryByTestId('hub-health-replace')).toBeNull()
  })

  it('nobody to check on reads as an answer, not an empty list', async () => {
    routes['/health-summary'] = summary({ managers: [] })
    render(<LeagueHealthCard leagueId="lg1" />)
    await waitFor(() => expect(screen.getByTestId('hub-health-headline').textContent).toBe('Nobody needs you right now'))
  })
})
