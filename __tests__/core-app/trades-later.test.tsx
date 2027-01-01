/**
 * The league page's trades arrive after the page (2026-12-31), as a reader sees it.
 *
 * `league-home-trade-buzz.test.ts` proves the server hands the page over without waiting. This is the other
 * half: what is on screen while the trades are being checked, and that changing the week does not wait for
 * them either.
 */
import { startTransition, useState } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TradesLater } from '@/components/core-app/TradesLater'
import { LanguageProviderClient } from '@/components/i18n/LanguageProviderClient'
import { LeagueHome } from '@/components/core-app/screens/LeagueHome'
import LeagueMoves from '@/components/core-app/screens/LeagueMoves'
import type { LeagueHomeData } from '@/lib/core-app/leagueHome'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ prefetch() {}, push() {}, replace() {}, refresh() {} }),
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams('league=lg-1'),
}))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ canConfirm: false }), { status: 200 }))))
})
afterEach(() => {
  cleanup()
  window.localStorage.removeItem('af_lang')
  vi.unstubAllGlobals()
})

type Buzz = LeagueHomeData['buzz']
const CHECKING = 'Checking for recent trades…'
const NOTHING = 'nothing has moved in this league recently — no completed trades, waivers or roster moves on file'
const waiver = { id: 'w1', actor: 'Cy', text: 'added Tank Dell', at: new Date('2026-12-30T12:00:00Z') }
const trade = {
  id: 't1', actor: 'Ada ⇄ Bea', text: 'Ada got Puka Nacua · Bea got Bijan Robinson', at: new Date('2026-12-30T15:00:00Z'),
  grades: [{ team: 'Ada', letter: 'B' as const }, { team: 'Bea', letter: 'D' as const }], gradeLine: 'Slightly favours Ada',
}

function gate() {
  let open!: (value: Buzz) => void
  const promise = new Promise<Buzz>((r) => { open = r })
  return { promise, open: (value: Buzz) => act(async () => { open(value); await promise }) }
}

const off = { available: false as const, reason: 'not in this fixture' }
function page(buzz: Buzz, buzzWithTrades?: Promise<Buzz>): LeagueHomeData {
  return {
    pairing: null,
    league: { id: 'lg-1', name: 'Kings', platform: 'sleeper', format: 'Redraft', sport: 'NFL', season: 2026, currentWeek: 2 },
    importCoverage: {
      capabilities: { rosters: true, scoring: true, matchups: true, standings: true, draft: true, trades: true, history: true },
      missing: [], partial: [], sentence: '', hasGaps: false,
    },
    yourTeam: off, stage: null, preSeason: false,
    weekPicker: { weeks: [1, 2], selected: 2, current: 2, isFuture: false },
    standings: off, timeline: off, matchup: off, draftHq: off, commissioner: off,
    buzz, buzzWithTrades,
    scoreboard: off, powerBoard: off, rivalry: off,
    syncAge: { label: '3m ago', stale: false },
  } as unknown as LeagueHomeData
}

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ')
const screen = (data: LeagueHomeData) => <LeagueHome data={data} otherLeagueIssueCount={0} identityInShell />
const buzzPanel = (root: ParentNode, title = 'League buzz') =>
  [...root.querySelectorAll('h2')].find((h) => h.textContent === title)?.closest('section') ?? null

async function show(ui: React.ReactElement) {
  let view!: ReturnType<typeof render>
  await act(async () => { view = render(ui) })
  return view
}

describe('League buzz on the league page', () => {
  it('🛑 shows the page and the waivers at once, says the trades are being checked, then adds the trade', async () => {
    const g = gate()
    const { container } = await show(screen(page({ available: true, data: [waiver] }, g.promise)))
    expect(text(buzzPanel(container))).toContain('added Tank Dell')
    expect(text(buzzPanel(container))).toContain(CHECKING)
    expect(text(buzzPanel(container))).not.toContain('Puka Nacua')

    await g.open({ available: true, data: [trade, waiver] })
    expect(text(buzzPanel(container))).toContain('Puka Nacua')
    expect(text(buzzPanel(container))).toContain('Slightly favours Ada')
    expect(text(buzzPanel(container))).not.toContain(CHECKING)
  })

  it('says so when the check broke, on both tabs, so a list of waivers never passes for a full one', async () => {
    for (const ui of [screen, (data: LeagueHomeData) => <LeagueMoves data={data} />]) {
      const g = gate()
      const { container } = await show(ui(page({ available: true, data: [waiver] }, g.promise)))
      await g.open({ available: true, data: [waiver], tradesUnknown: true })
      expect(text(container)).toContain('added Tank Dell')
      expect(text(container)).toMatch(/recent trades could not be checked just now/i)
      expect(text(container)).not.toContain(CHECKING)
      cleanup()
    }
  })

  it('🛑 with nothing else to list, says it is checking, never that there were no trades', async () => {
    const g = gate()
    const { container } = await show(screen(page({ available: false, reason: CHECKING }, g.promise)))
    expect(text(buzzPanel(container))).toContain(CHECKING)
    expect(text(container)).not.toContain('no completed trades')

    await g.open({ available: false, reason: NOTHING })
    expect(text(buzzPanel(container))).toContain('no completed trades')
    expect(text(buzzPanel(container))).not.toContain(CHECKING)
  })

  it('says it in Spanish too, with and without waivers to list', async () => {
    window.localStorage.setItem('af_lang', 'es')
    for (const known of [{ available: true, data: [waiver] }, { available: false, reason: CHECKING }] as Buzz[]) {
      const { container } = await show(<LanguageProviderClient initialLanguage="es">{screen(page(known, gate().promise))}</LanguageProviderClient>)
      expect(text(buzzPanel(container, 'Actividad de la liga'))).toContain('Buscando intercambios recientes…')
      cleanup()
    }
    // And the sentence it turns into, so the list does not change language when the check finishes.
    const { container } = await show(<LanguageProviderClient initialLanguage="es">{screen(page({ available: false, reason: CHECKING }, Promise.resolve({ available: false, reason: NOTHING })))}</LanguageProviderClient>)
    expect(text(buzzPanel(container, 'Actividad de la liga'))).toContain('No hay movimientos recientes en esta liga')
  })

  it('a page with nothing to wait for (the demo, a fixture) shows its list as it is', async () => {
    const { container } = await show(screen(page({ available: true, data: [trade] })))
    expect(text(buzzPanel(container))).toContain('Puka Nacua')
    expect(text(buzzPanel(container))).not.toContain(CHECKING)
  })
})

describe('Recent league activity on the Moves tab', () => {
  it('lists the waivers, says the trades are being checked, then adds them', async () => {
    const g = gate()
    const { container } = await show(<LeagueMoves data={page({ available: true, data: [waiver] }, g.promise)} />)
    const panel = () => buzzPanel(container, 'Recent league activity')
    expect(text(panel())).toContain('added Tank Dell')
    expect(text(panel())).toContain(CHECKING)
    await g.open({ available: true, data: [trade, waiver] })
    expect(text(panel())).toContain('Puka Nacua')
    expect(text(panel())).not.toContain(CHECKING)
  })

  it('has no panel once the check finds nothing, as before', async () => {
    const g = gate()
    const { container } = await show(<LeagueMoves data={page({ available: false, reason: CHECKING }, g.promise)} />)
    expect(text(container)).toContain(CHECKING)
    await g.open({ available: false, reason: NOTHING })
    expect(buzzPanel(container, 'Recent league activity')).toBeNull()
  })
})

/*
 * The server sends a NEW promise on every refresh and every week change. React holds a whole update back when a
 * list already on screen has to wait, so this is where the wait would quietly come back.
 */
describe('changing the week or refreshing', () => {
  type View = { league: string; week: number; checked: Promise<Buzz> }
  let go!: (next: View) => void
  function Host({ first }: { first: View }) {
    const [view, setView] = useState(first)
    go = (next) => startTransition(() => setView(next))
    return (
      <>
        <p data-testid="week">{view.league} week {view.week}</p>
        <TradesLater leagueId={view.league} known={{ available: false, reason: CHECKING } as Buzz} checked={view.checked}>
          {(list, checking) => (
            <div data-testid="list" data-checking={checking}>{list.available ? list.data.map((r) => r.text).join(' | ') : list.reason}</div>
          )}
        </TradesLater>
      </>
    )
  }
  const open = async () => {
    const first = gate()
    const view = await show(<Host first={{ league: 'A', week: 16, checked: first.promise }} />)
    await first.open({ available: true, data: [trade] })
    return { week: () => text(view.getByTestId('week')), list: () => view.getByTestId('list') }
  }

  it('🛑 moves to the new week at once, keeps the last checked trades marked as checking, then swaps', async () => {
    const at = await open()
    expect(at.list().dataset.checking).toBe('false')
    const next = gate()
    await act(async () => go({ league: 'A', week: 17, checked: next.promise }))
    expect(at.week()).toBe('A week 17')
    expect(text(at.list())).toBe(trade.text)
    expect(at.list().dataset.checking).toBe('true')

    await next.open({ available: true, data: [{ ...trade, id: 't2', text: 'a newer trade' }] })
    expect(text(at.list())).toBe('a newer trade')
    expect(at.list().dataset.checking).toBe('false')
  })

  it('🛑 never leaves one league’s trades up under another league', async () => {
    const at = await open()
    await act(async () => go({ league: 'B', week: 17, checked: gate().promise }))
    expect(at.week()).toBe('B week 17')
    expect(text(at.list())).toBe(CHECKING)
    expect(at.list().dataset.checking).toBe('true')
  })

  it('shows only the newest answer when two refreshes overlap', async () => {
    const at = await open()
    const slow = gate()
    const newest = gate()
    await act(async () => go({ league: 'A', week: 17, checked: slow.promise }))
    await act(async () => go({ league: 'A', week: 17, checked: newest.promise }))
    await newest.open({ available: true, data: [{ ...trade, text: 'newest' }] })
    await slow.open({ available: true, data: [{ ...trade, text: 'older' }] })
    expect(text(at.list())).toBe('newest')
    expect(at.list().dataset.checking).toBe('false')
  })
})
