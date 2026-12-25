import React from 'react'
import { PlayoffBrackets, PlayoffPositions } from '@/components/core-app/PlayoffPositionLabel'
import { RailRowBody } from '@/components/core-app/RailRowBody'
import { act, waitFor, fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

/**
 * /leagues as rows (owner, 2026-12-03 — "the same rows and dots" as the home). Pinned here: the one dot
 * per league and what each colour means, every league listed with no "+N more", and no grid/list switch.
 */

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={String(href)} {...props}>
      {children}
    </a>
  ),
}))

import { LeagueProgressProvider } from '@/components/core-app/LeagueProgress'
import { MyLeaguesRow } from '@/components/core-app/screens/MyLeaguesRow'
import { MyLeaguesV4 } from '@/components/core-app/screens/MyLeaguesV4'
import type { MyLeaguesLeague } from '@/lib/core-app/myLeagues'
import { leagueDot } from '@/lib/core-app/leagueDot'
import { leagueTier } from '@/lib/core-app/myLeaguesGuide'

const chip = (label: string, tone: string | null = 'warn') => ({ label, tone })

function league(id: string, over: Partial<MyLeaguesLeague> = {}): MyLeaguesLeague {
  const base = {
    id,
    name: `League ${id}`,
    platform: 'sleeper',
    sport: 'NFL',
    isDynasty: false,
    isCommissioner: false,
    reason: null,
    chips: [],
    href: `/core?league=${id}`,
    actionLabel: 'Open league',
    ...over,
  } as unknown as MyLeaguesLeague
  return { ...base, tier: leagueTier(base) }
}

describe('leagueDot — one colour, one meaning', () => {
  it('red when a starter is out or a slot is empty (the ranker marks it urgent)', () => {
    expect(leagueDot(league('a', { priority: 'urgent', reason: '1 STARTER OUT', chips: [chip('1 STARTER OUT', 'bad')] as MyLeaguesLeague['chips'] }))).toBe('red')
    expect(leagueDot(league('b', { priority: 'urgent', reason: 'EMPTY SLOT' }))).toBe('red')
  })

  it('cyan while a draft is under way', () => {
    expect(leagueDot(league('d', { priority: 'draft', reason: 'DRAFTING', chips: [chip('DRAFTING', null)] as MyLeaguesLeague['chips'] }))).toBe('cyan')
  })

  it('amber for a check: a questionable starter, a lineup we could not verify', () => {
    expect(leagueDot(league('q', { reason: '1 STARTER FLAGGED', chips: [chip('1 STARTER FLAGGED')] as MyLeaguesLeague['chips'] }))).toBe('amber')
    expect(leagueDot(league('u', { reason: 'LINEUP NOT VERIFIED', chips: [chip('LINEUP NOT VERIFIED')] as MyLeaguesLeague['chips'] }))).toBe('amber')
  })

  it('no dot outside "Needs you": a hurt bench player, a draft not started, a quiet league', () => {
    expect(leagueDot(league('bench', { reason: '3 FLAGGED', chips: [chip('3 FLAGGED')] as MyLeaguesLeague['chips'] }))).toBeNull()
    expect(leagueDot(league('pre', { reason: 'PRE DRAFT', chips: [chip('PRE DRAFT')] as MyLeaguesLeague['chips'] }))).toBeNull()
    expect(leagueDot(league('over', { chips: [chip('SEASON OVER', null)] as MyLeaguesLeague['chips'] }))).toBeNull()
  })

  it('a bad chip is red even without the urgent flag', () => {
    expect(leagueDot(league('x', { reason: 'BENCHED STARTER', chips: [chip('BENCHED STARTER', 'bad')] as MyLeaguesLeague['chips'] }))).toBe('red')
  })
})

function renderList(leagues: MyLeaguesLeague[], positions: React.ContextType<typeof PlayoffPositions> = {}, brackets: React.ContextType<typeof PlayoffBrackets> = {}, playoffRun?: React.ComponentProps<typeof MyLeaguesV4>['playoffRun'], viewerId?: string) {
  return render(
    <PlayoffBrackets.Provider value={brackets}><PlayoffPositions.Provider value={positions}>
      <MyLeaguesV4
        viewerId={viewerId}
        playoffRun={playoffRun}
        leagues={leagues}
        history={[]}
        counts={{ live: leagues.length, history: 0, all: leagues.length, needs: 0, playing: 0, quiet: 0, commissioner: leagues.filter(l => l.isCommissioner).length, drafting: 0, dynasty: 0 }}
        platforms={['sleeper']}
        coverage={[]}
        notice={null}
        importHref="/import"
      />
    </PlayoffPositions.Provider></PlayoffBrackets.Provider>,
  )
}

describe('<MyLeaguesV4 /> as rows', () => {
  it('lists every league in a group — the old grid stopped "Needs you" at six behind a "+N more" tile', () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      league(`n${i}`, { priority: 'urgent', reason: '1 STARTER OUT', chips: [chip('1 STARTER OUT', 'bad')] as MyLeaguesLeague['chips'] }),
    )
    const { container } = renderList(many)
    expect(container.querySelectorAll('#af-ml-needs .af-mlr')).toHaveLength(9)
    expect(container.textContent).not.toMatch(/more need you/)
    expect(container.querySelector('.af-ml-more')).toBeNull()
  })

  it('draws one dot on each league that needs you, in its colour, and none elsewhere', () => {
    const { container } = renderList([
      league('out', { priority: 'urgent', reason: '1 STARTER OUT', chips: [chip('1 STARTER OUT', 'bad')] as MyLeaguesLeague['chips'] }),
      league('q', { reason: '1 STARTER FLAGGED', chips: [chip('1 STARTER FLAGGED')] as MyLeaguesLeague['chips'] }),
      league('draft', { priority: 'draft', reason: 'DRAFTING', chips: [chip('DRAFTING', null)] as MyLeaguesLeague['chips'] }),
      league('bench', { reason: '3 FLAGGED', chips: [chip('3 FLAGGED')] as MyLeaguesLeague['chips'] }),
    ])
    const dotOf = (id: string) => container.querySelector(`a[data-league-id="${id}"] [data-testid="ml-league-dot"]`)?.getAttribute('data-dot') ?? null
    expect(dotOf('out')).toBe('red')
    expect(dotOf('q')).toBe('amber')
    expect(dotOf('draft')).toBe('cyan')
    expect(dotOf('bench')).toBeNull()
    expect(container.querySelectorAll('[data-testid="ml-league-dot"]')).toHaveLength(3)
  })

  it('has no grid/list switch any more', () => {
    const { container } = renderList([league('a')])
    expect(container.querySelector('.af-ml-view')).toBeNull()
    expect(container.textContent).not.toMatch(/\bGrid\b/)
  })

  it('a shared hub row links to the hub and lists its member leagues under it', () => {
    const { container } = renderList([
      league('h', {
        hub: { id: 'hub1', name: 'Peach Bowl', href: '/core/hub/hub1', members: [
          { id: 'm1', name: 'Peach Bowl NFL', platform: 'sleeper', href: '/core?league=m1' },
          { id: 'm2', name: 'Peach Bowl CFB', platform: 'fantrax', href: '/core?league=m2' },
        ] } as unknown as MyLeaguesLeague['hub'],
      }),
    ])
    const row = container.querySelector('a[data-league-id="h"]')!
    expect(row.getAttribute('href')).toBe('/core/hub/hub1')
    expect(row.querySelector('.af-ml-card-name')?.textContent).toBe('Peach Bowl')
    expect(row.textContent).toContain('2 connected leagues · shared hub')
    expect([...container.querySelectorAll('.af-mlr-hub a')].map((a) => a.getAttribute('href'))).toEqual(['/core?league=m1', '/core?league=m2'])
  })
})

describe('<MyLeaguesV4 /> when the read fails', () => {
  it('says the read failed and offers a retry — never "No leagues yet" or an import prompt', () => {
    const { container, getByTestId } = render(
      <MyLeaguesV4
        leagues={[]}
        history={[]}
        counts={{ live: 0, history: 0, all: 0, needs: 0, playing: 0, quiet: 0, commissioner: 0, drafting: 0, dynasty: 0 }}
        platforms={[]}
        coverage={[]}
        notice={null}
        importHref="/import"
        readFailed
      />,
    )
    const panel = getByTestId('my-leagues-read-failed')
    expect(panel.getAttribute('role')).toBe('alert')
    expect(panel.textContent).toContain("We couldn't load your leagues")
    expect(panel.querySelector('a')?.getAttribute('href')).toBe('/core/leagues')
    expect(container.textContent).not.toContain('No leagues yet')
    expect(container.querySelector('a[href="/import"]')).toBeNull()
  })

  it('CONTROL: a real empty account still gets the empty state and the import prompt', () => {
    const { container, queryByTestId } = render(
      <MyLeaguesV4
        leagues={[]}
        history={[]}
        counts={{ live: 0, history: 0, all: 0, needs: 0, playing: 0, quiet: 0, commissioner: 0, drafting: 0, dynasty: 0 }}
        platforms={[]}
        coverage={[]}
        notice={null}
        importHref="/import"
      />,
    )
    expect(queryByTestId('my-leagues-read-failed')).toBeNull()
    expect(container.textContent).toContain('No leagues yet')
    expect(container.querySelector('a[href="/import"]')).not.toBeNull()
  })
})

/*
 * League health (#4523) was a link-pill on the old card. The row is one link now, so it is a status pill
 * in the row's reasons, for a league you run, and nothing for one you don't.
 */
describe('a league you run shows its health score on its row', () => {
  it('shows the score and its weekly change', () => {
    const { container } = renderList([
      league('run', { isCommissioner: true, health: { score: 72, tone: 'warn', change: -4 } } as Partial<MyLeaguesLeague>),
      league('play'),
    ])
    const pills = container.querySelectorAll('[data-testid="ml-league-health"]')
    expect(pills).toHaveLength(1)
    expect(pills[0].querySelector('.af-lhb-seen')?.textContent).toBe('League health 72↓4Worth watching')
    expect(pills[0].getAttribute('data-tone')).toBe('warn')
    expect(pills[0].closest('a')?.getAttribute('data-league-id')).toBe('run')
  })

  it('says it in words, so colour and an arrow are never the only signal', () => {
    const spoken = (health: { score: number; tone: string; change: number | null }) => {
      const { container, unmount } = renderList([league('run', { isCommissioner: true, health } as Partial<MyLeaguesLeague>)])
      const pill = container.querySelector('[data-testid="ml-league-health"]')!
      const out = pill.querySelector('.af-lhb-spoken')!.textContent
      // What is drawn is hidden from a screen reader, which hears the sentence once.
      expect(pill.querySelector('.af-lhb-seen')!.getAttribute('aria-hidden')).toBe('true')
      expect(pill.getAttribute('title')).toBe(out)
      unmount()
      return out
    }
    expect(spoken({ score: 84, tone: 'good', change: 4 })).toBe('League health 84 out of 100, Healthy, up 4 since the last score')
    expect(spoken({ score: 58, tone: 'warn', change: -7 })).toBe('League health 58 out of 100, Worth watching, down 7 since the last score')
    expect(spoken({ score: 38, tone: 'bad', change: null })).toBe('League health 38 out of 100, Needs attention')
    expect(spoken({ score: 38, tone: 'bad', change: 0 })).toBe('League health 38 out of 100, Needs attention')
  })
})

describe('Playoff filter', () => {
  it('opens the active title races in the current scope and clears to the full list', () => {
    const leagues = ['a','b','c','d','e','f'].map(id => league(id, { isCommissioner: id !== 'd' }))
    const { container, getByLabelText } = renderList(leagues, {}, {
      a: 'clinched', b: 'competing', c: 'contention', d: 'competing', e: 'champion', f: 'eliminated',
    }, { commissioner: true, scopeIds: ['a','c','d','e','f'] })
    const ids = () => [...container.querySelectorAll('a.af-mlr')].map(a => a.getAttribute('data-league-id')).sort()
    expect(ids()).toEqual(['a','c'])
    expect(getByLabelText('Filter by playoff position').textContent).toContain('Still in the title race (2)')
    fireEvent.click(container.querySelector('.af-ml-scope button')!)
    expect(ids()).toEqual(['a','b','c','d','e','f'])
  })

  it('filters confirmed bracket outcomes independently of standings and clears to include unknowns', () => {
    const brackets = { a: 'clinched', b: 'competing', c: 'contention', d: 'eliminated', e: 'champion' } as const
    const { container, getByLabelText } = renderList(
      [...Object.keys(brackets), 'unknown'].map(id => league(id)), {}, brackets,
    )
    const control = getByLabelText('Filter by playoff position')
    for (const [id, value] of Object.entries(brackets)) {
      expect(control.querySelector('option[value="' + value + '"]')?.textContent).toContain('(1)')
      fireEvent.change(control, { target: { value } })
      const rows = container.querySelectorAll('a.af-mlr')
      expect(rows).toHaveLength(1)
      expect(rows[0].getAttribute('data-league-id')).toBe(id)
    }
    fireEvent.change(control, { target: { value: 'all' } })
    expect(container.querySelectorAll('a.af-mlr')).toHaveLength(6)
  })

  it('uses the actual cutoff, excludes unknowns from both groups and clears without losing leagues', () => {
    const { container, getByLabelText } = renderList(
      [league('in'), league('out'), league('unknown')],
      { in: { rank: 6, spots: 6 }, out: { rank: 5, spots: 4 } },
    )
    const control = getByLabelText('Filter by playoff position')
    const ids = () => [...container.querySelectorAll('a.af-mlr')].map(a => a.getAttribute('data-league-id'))
    expect(control.textContent).toContain('In playoff position (1)')
    expect(control.textContent).toContain('Outside playoff spots (1)')
    fireEvent.change(control, { target: { value: 'inside' } })
    expect(ids()).toEqual(['in'])
    fireEvent.change(control, { target: { value: 'outside' } })
    expect(ids()).toEqual(['out'])
    fireEvent.change(control, { target: { value: 'all' } })
    expect(ids().sort()).toEqual(['in', 'out', 'unknown'])
  })

  it('does not offer the filter when no league has a known playoff line', () => {
    const { container } = renderList([league('no-data')])
    expect(container.querySelector('.af-playoff-filter')).toBeNull()
  })
})

describe('My Leagues Focus', () => {
  it.each([0, 6, 11])('restores only current commissioner memberships (%i) and preserves Full view', count => {
    const viewer = 'restore-' + count
    localStorage.setItem('af-league-view:' + viewer, JSON.stringify({ current: { full: true, rail: 'commissioner' } }))
    const leagues = Array.from({ length: 11 }, (_, i) => league(String(i), { isCommissioner: i < count }))
    const { container } = renderList(leagues, {}, {}, undefined, viewer)
    expect(container.querySelector('.af-directory-focus')).toBeNull()
    expect(container.querySelectorAll('a.af-mlr')).toHaveLength(count || 11)
    localStorage.removeItem('af-league-view:' + viewer)
  })
  const rows = Array.from({ length: 12 }, (_, i) => league(String(i), i === 1 || i === 5
    ? { priority: 'urgent', reason: 'EMPTY SLOT' } : {}))
  const positions = Object.fromEntries([0, 2, 3, 4, 5].map(i => [String(i), { rank: i + 1, spots: 6 }]))
  it('keeps ten leagues in the regular list', () => {
    expect(renderList(rows.slice(0, 10)).container.querySelector('.af-hgl-view')).toBeNull()
  })
  it('puts urgent contenders first, keeps every league once and searches folded rows', () => {
    const { container } = renderList(rows, { ...positions, '1': { rank: 8, spots: 6 } })
    const top = container.querySelectorAll('.af-directory-focus section > ul a[data-league-id]')
    expect(Array.from(top, el => el.getAttribute('data-league-id'))).toEqual(['5', '0', '2'])
    expect(container.querySelectorAll('.af-directory-fold').length).toBe(2)
    expect(new Set(Array.from(container.querySelectorAll('a.af-mlr'), a => a.getAttribute('data-league-id'))).size).toBe(12)
    fireEvent.change(container.querySelector('input[type=search]')!, { target: { value: 'League 11' } })
    expect(container.querySelector('.af-directory-focus')).toBeNull()
    expect(container.querySelector('a.af-mlr')?.getAttribute('data-league-id')).toBe('11')
  })
  it('uses urgency without standings and remembers Full view', () => {
    try {
      const first = renderList(rows.slice(0, 11))
      expect(first.container.querySelector('.af-directory-focus h2')?.textContent).toContain('Needs you')
      fireEvent.click(first.getByRole('button', { name: 'Full view' }))
      first.unmount()
      const second = renderList(rows.slice(0, 11))
      expect(second.container.querySelector('.af-directory-focus')).toBeNull()
      fireEvent.click(second.getByRole('button', { name: 'Focus' }))
      expect(second.container.querySelector('.af-directory-focus')).toBeTruthy()
    } finally { localStorage.removeItem('af-directory-view:local') }
  })
})

it('shows the signed-in roster week next to its league name', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({ userId: 'manager', results: { nba: { format: 'dynasty', label: 'Week 9', state: 'active' } } }),
  })))
  try {
    const row = render(
      <LeagueProgressProvider userId="manager">
        <MyLeaguesRow league={league('nba', { sport: 'NBA' })} />
      </LeagueProgressProvider>,
    )
    expect((await row.findByText('Week 9')).closest('a')?.getAttribute('data-league-id')).toBe('nba')
    row.unmount()
  } finally {
    vi.unstubAllGlobals()
  }
})

// Reuse the same IDs across two sessions. Both the page and the rail subscribe
// to each league, including a seventeenth league beyond the first request.
it('batches unique league IDs, clears the old manager and ignores late results', async () => {
  const ids = Array.from({ length: 17 }, (_, i) => 'league-' + i)
  const requests: { ids: string[]; reply: (manager: string, label: string) => void }[] = []
  vi.stubGlobal('fetch', (url: string) => new Promise(resolve => {
    const batch = new URL(url, 'https://example.test').searchParams.getAll('league')
    requests.push({
      ids: batch,
      reply(manager, label) {
        resolve({ ok: true, json: async () => ({
          userId: manager,
          results: Object.fromEntries(batch.map(id => [id, { format: 'redraft', label, state: 'playing' }])),
        }) })
      },
    })
  }))
  const rows = (userId: string | null) => (
    <LeagueProgressProvider userId={userId}>
      {ids.map(id => (
        <React.Fragment key={id}>
          <MyLeaguesRow league={league(id)} />
          <RailRowBody leagueId={id} name={id} platform="sleeper" m={null} showScoreStatus />
        </React.Fragment>
      ))}
    </LeagueProgressProvider>
  )
  const view = render(rows('first'))
  const labels = () => [...view.container.querySelectorAll('[data-league-progress]')].map(e => e.getAttribute('title'))
  try {
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(requests[0].ids).toEqual(ids.slice(0, 16))
    await act(async () => requests[0].reply('first', '1st Round'))
    expect(labels()).toEqual(Array(32).fill('1st Round'))
    expect(requests[1].ids).toEqual(ids.slice(16))

    view.rerender(rows('second'))
    expect(labels()).toEqual([])
    await waitFor(() => expect(requests).toHaveLength(3))
    await act(async () => requests[2].reply('second', 'Bowl 1st Round'))
    await act(async () => requests[1].reply('first', '1st Round'))
    expect(labels()).toEqual(Array(32).fill('Bowl 1st Round'))
    // Even a successful response to the current session must match its viewer.
    await act(async () => requests[3].reply('first', '1st Round'))
    expect(labels()).toEqual(Array(32).fill('Bowl 1st Round'))
    view.rerender(rows(null))
    expect(labels()).toEqual([])
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
