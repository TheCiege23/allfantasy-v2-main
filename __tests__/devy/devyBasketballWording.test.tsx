/**
 * An NBA devy league reads as basketball everywhere a manager or commissioner looks (owner, 2026-12-25). The Draft
 * Center already had basketball text, but the devy home never told it the sport, so every NBA league was told it
 * drafts "NCAA Football prospects only (QB/RB/WR/TE)"; and the hero, the declared callout and the rules said "after
 * the NFL draft". Football and college-football leagues keep their words exactly, so each case runs for all three.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

vi.mock('next/link', () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const lang = vi.hoisted(() => ({ current: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations } = await import('@/lib/i18n/translations')
  const value = () => ({
    language: lang.current,
    t: (k: string) => (translations[lang.current] as Record<string, string>)[k] ?? k,
    setLanguage: () => {},
  })
  return { useLanguage: value, useOptionalLanguage: value }
})

import { DevyHome } from '@/components/devy/DevyHome'
import { DevySettingsPanel } from '@/components/devy/DevySettingsPanel'
import { DevyLeagueSettingsHub } from '@/components/devy/settings/DevyLeagueSettingsHub'
import { defaultDevyLeagueSetup } from '@/lib/devy/devy-league-config'
import { devyProLeague } from '@/lib/devy/types'

const declaredPlayer = {
  rightsId: 'r1', devyPlayerId: 'd1', name: 'Sam Example', position: 'G', school: 'Example State', classLabel: null,
  draftEligibleYear: 2027, state: 'NCAA_DEVY_ACTIVE', declared: true, production: null, promotionEligible: false, promotedProPlayerId: null,
}

const summary = (sport: string) => ({
  leagueId: 'l', sport, sportAdapterId: sport === 'NBA' ? 'nba_devy' : 'nfl_devy',
  config: { devySlotCount: 6, taxiSize: 4, rookieDraftRounds: 2, devyDraftRounds: 3, startupVetRounds: 18, bestBallEnabled: false,
    startupDraftType: 'snake', rookieDraftType: 'linear', devyDraftType: 'snake' },
  draftPhase: 'devy', draftPhaseInfo: { phase: 'devy', status: 'not_started', description: '' },
  sessionId: 's', promotionEligibleCount: 0,
  league: { name: 'L', season: 2026, teamCount: 12, rosterSize: 18 },
  my: { rosterId: 'r', proRosterCount: 12, stash: [declaredPlayer], pipeline: [{ year: 2027, count: 1 }] },
  feed: [],
})

const answer = (body: unknown) => ({ ok: true, json: async () => body })

async function openHome(sport: string) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    answer(String(url).includes('/devy/summary') ? summary(sport) : { eligible: [], seasonYear: 2026, config: null, overrides: [] })))
  const { container } = render(<DevyHome leagueId="l" />)
  const center = (await screen.findByRole('heading', { name: 'Draft Center' })).closest('div[data-devy-draft-center]') as HTMLElement
  return { page: container, center }
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); lang.current = 'en' })

const FOOTBALL = /NFL|football|QB\/RB/i

describe('the devy home in an NBA league', () => {
  it('the Draft Center describes college basketball prospects and NBA rookies', async () => {
    const { center } = await openHome('NBA')
    expect(center.textContent).toContain('Devy draft: NCAA Basketball prospects only (G/F/C).')
    fireEvent.click(within(center).getByRole('button', { name: 'Rookie Draft' }))
    expect(center.textContent).toContain('Rookie draft: first-year NBA pros.')
  })

  it('no football word is left on the page, on any draft tab', async () => {
    const { page, center } = await openHome('NBA')
    for (const tab of ['Startup Vet Draft', 'Rookie Draft', 'Devy Draft']) {
      fireEvent.click(within(center).getByRole('button', { name: tab }))
      expect(page.textContent, tab).not.toMatch(FOOTBALL)
    }
    expect(page.textContent).toContain('Promotions open after the NBA draft')
    expect(page.textContent).toContain('He becomes promotion-eligible after the NBA draft. You’ll need an open roster spot.')
    expect(page.textContent).toContain('When one turns pro, promote him after the NBA draft.')
  })

  it('in Spanish, the hero names the NBA draft too', async () => {
    lang.current = 'es'
    const { page } = await openHome('NBA')
    expect(page.textContent).toContain('Los ascensos abren después del draft de la NBA')
  })
})

describe.each(['NFL', 'NCAAF'])('the devy home in an %s league keeps its words', (sport) => {
  it('says NFL and college football', async () => {
    const { page, center } = await openHome(sport)
    expect(center.textContent).toContain('Devy draft: NCAA Football prospects only (QB/RB/WR/TE).')
    fireEvent.click(within(center).getByRole('button', { name: 'Rookie Draft' }))
    expect(center.textContent).toContain('Rookie draft: first-year NFL pros.')
    expect(page.textContent).toContain('Promotions open after the NFL draft')
    expect(page.textContent).toContain('He becomes promotion-eligible after the NFL draft. You’ll need an open roster spot.')
    expect(page.textContent).toContain('When one turns pro, promote him after the NFL draft.')
    expect(page.textContent).not.toMatch(/NBA/)
  })
})

describe('the devy settings', () => {
  const panel = async (sport: string) => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ config: { ...summary(sport).config, leagueId: 'l', sport } })))
    render(<DevySettingsPanel leagueId="l" isCommissioner />)
    await screen.findByText('Devy Dynasty settings')
  }
  it('offer Superflex to football only: a basketball lineup has no such spot', async () => {
    await panel('NBA')
    expect(screen.queryByText(/Superflex/)).toBeNull()
    expect(screen.getByText('Taxi pro rookies count in best ball')).toBeTruthy()
    cleanup()
    await panel('NFL')
    expect(screen.getByText('Best ball Superflex (NFL)')).toBeTruthy()
  })

  const trading = (sport: string) => {
    const ctx = { league: { id: 'L1', sport, settings: { devy_league_config: defaultDevyLeagueSetup(sport) } }, isCommissioner: true } as never
    const { container } = render(<DevyLeagueSettingsHub ctx={ctx} />)
    fireEvent.click(screen.getByRole('button', { name: /trading/i }))
    return container
  }
  it('offer the devy-to-NFL exchange rate to football only: it never prices a basketball trade', () => {
    const nba = trading('NBA')
    expect(nba.textContent).toContain('Trading rules')
    expect(nba.textContent).not.toMatch(/exchange rate/i)
    cleanup()
    for (const sport of ['NFL', 'NCAAF']) {
      expect(trading(sport).textContent, sport).toContain('Devy ↔ NFL exchange rate')
      cleanup()
    }
  })
})

it('devyProLeague: basketball is the NBA, everything else the NFL', () => {
  expect(['NBA', 'NCAAB', 'nba'].map(devyProLeague)).toEqual(['NBA', 'NBA', 'NBA'])
  expect(['NFL', 'NCAAF', '', null, undefined].map(devyProLeague)).toEqual(['NFL', 'NFL', 'NFL', 'NFL', 'NFL'])
})
