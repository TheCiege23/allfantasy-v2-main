/** @vitest-environment jsdom */
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sampleMatchup, samplePlayoffBoard } from '@/app/e2e/dynasty-review/samples'
import { OpponentLine, ReserveList, SeriesCard, StatusPill, WinBar } from '@/components/matchup-shared/MatchupPieces'
import { PlayoffBrackets } from '@/components/matchup-shared/PlayoffBracket'
import { WarPlanCard } from '@/components/core-app/screens/WarPlanCard'
import { buildWarPlan } from '@/lib/core-app/warPlanModel'
import { matchupPiecesMessages } from '@/lib/core-app/messages/matchupPieces'
import { playoffBracketMessages } from '@/lib/core-app/messages/playoffBracket'
import { warPlanMessages } from '@/lib/core-app/messages/warPlan'

const lang = vi.hoisted(() => ({ value: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/useMessages', () => ({ useMessages: (m: Record<string, unknown>) => m[lang.value] }))

afterEach(() => {
  cleanup()
  lang.value = 'en'
})

describe('the shared matchup pieces', () => {
  it('puts both chances under the win bar and says what they come from', () => {
    const { container } = render(<WinBar pYou={0.38} themName="Sample Rival" state="upcoming" />)
    expect(container.textContent).toContain('38%')
    expect(container.textContent).toContain('62%')
    expect(container.textContent).toContain('From both lineups’ projected points.')
  })

  it('says why a player is out', () => {
    const { container } = render(<StatusPill status={{ code: 'IR', detail: 'Knee' }} />)
    expect(container.querySelector('.mp-status')?.textContent).toContain('IR · Knee')
    expect(container.querySelector('.mp-status')?.getAttribute('data-tone')).toBe('out')
  })

  it('draws the opponent’s rank in a tone and in words, and the forecast', () => {
    const qb = sampleMatchup().lineups
    if (!qb.available) throw new Error('sample has lineups')
    const cell = qb.data[0]!.you!
    const { container } = render(<OpponentLine sport="NFL" club="CLE" home position="QB" rank={cell.opponentRank} weather={cell.weather} />)
    const rank = container.querySelector('.mp-rank')!
    expect(rank.getAttribute('data-tone')).toBe('easy')
    expect(rank.textContent).toContain('Easy')
    expect(container.textContent).toContain('18 mph wind')
  })

  it('lists who is on injured reserve and how many spots are used', () => {
    render(<ReserveList reserve={sampleMatchup().reserve} youName="Sample You" themName="Sample Rival" sport="NFL" />)
    expect(screen.getByText('Hollis Draper')).toBeTruthy()
    expect(screen.getByText('2 of 3 used')).toBeTruthy()
  })

  it('labels the history all-time, with the years, and marks this season', () => {
    const { container } = render(<SeriesCard series={sampleMatchup().series} youName="Sample You" themName="Sample Rival" />)
    expect(container.textContent).toContain('All-time against them')
    expect(container.textContent).toContain('2022–2026, every game in this league')
    expect(container.textContent).toContain('This season')
  })
})

describe('the playoff brackets', () => {
  it('shows both, the viewer’s own first', () => {
    render(<PlayoffBrackets board={samplePlayoffBoard('missed')} />)
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent).filter((t) => /bracket/.test(t ?? ''))).toEqual(['Consolation bracket', 'Championship bracket'])
    cleanup()
    render(<PlayoffBrackets board={samplePlayoffBoard('playoffs')} />)
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent).filter((t) => /bracket/.test(t ?? ''))).toEqual(['Championship bracket', 'Consolation bracket'])
  })

  it('draws nothing with no board', () => {
    expect(render(<PlayoffBrackets board={null} />).container.innerHTML).toBe('')
  })
})

describe('the War Room plan card', () => {
  const plan = (stage: 'missed' | 'playoffs') =>
    buildWarPlan({ board: samplePlayoffBoard(stage), card: null, nextSeason: null, horizon: 'carries_over', week: 15, opponent: null, tradeDeadlineWeek: 12, hrefs: { matchup: '/m', myTeam: '/t', trades: '/tr', standings: '/s' } })!

  it('gives one main button and a working link on each step', () => {
    render(<WarPlanCard plan={plan('playoffs')} />)
    const card = within(screen.getByTestId('war-plan'))
    expect(card.getByText('Playing for the title')).toBeTruthy()
    const links = card.getAllByRole('link')
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/m', '/t'])
    expect(links.filter((l) => l.hasAttribute('data-primary'))).toHaveLength(1)
  })

  it('speaks Spanish when the app does', () => {
    lang.value = 'es'
    const { container } = render(<WarPlanCard plan={plan('playoffs')} />)
    expect(container.textContent).toContain('Arma tu mejor alineación')
    expect(container.textContent).not.toContain('Set your best lineup')
  })
})

describe('copy', () => {
  const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : typeof v === 'function' ? [String(v)] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [])
  it.each([
    ['matchup', matchupPiecesMessages],
    ['bracket', playoffBracketMessages],
    ['war plan', warPlanMessages],
  ])('%s: never says AI, and Spanish never says waiver', (_name, m) => {
    expect(strings(m.en).length).toBeGreaterThan(5)
    expect([...strings(m.en), ...strings(m.es)].filter((s) => /\bAI\b/.test(s))).toEqual([])
    expect(strings(m.es).filter((s) => /waiver/i.test(s))).toEqual([])
  })
})
