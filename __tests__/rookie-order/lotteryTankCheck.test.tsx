import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { lotteryTankCheck } from '@/lib/rookie-order/lotteryTankCheck'

let language: 'en' | 'es' = 'en'
vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const t = (k: string) => (dict as Record<string, Record<string, string>>)[language][k] ?? k
  return { useLanguage: () => ({ language, t, setLanguage: () => {} }), useOptionalLanguage: () => ({ language, t }) }
})
// The saved draw has its own board and its own tests.
vi.mock('@/components/draft/RookieLotteryBoard', () => ({ default: () => null, RookieLotteryBoard: () => null }))

import { DraftSettingsCommissionerPanel } from '@/components/league-settings/DraftSettingsCommissionerPanel'

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

describe('does this lottery reward losing on purpose?', () => {
  it('gives out every pick exactly once, so the averages add up', () => {
    for (const format of ['nba_2027', 'weighted'] as const) for (const teams of [4, 6, 8, 14]) {
      const { averagePick } = lotteryTankCheck(format, teams)!
      expect(averagePick).toHaveLength(teams)
      // Each average is rounded to a tenth.
      expect(Math.abs(sum(averagePick) - (teams * (teams + 1)) / 2)).toBeLessThan(teams * 0.06)
    }
  })

  it('weighted odds pay the race to last more than no lottery would', () => {
    const check = lotteryTankCheck('weighted', 6)!
    expect(check.biggestGainFinish).toBe(1)
    expect(check.biggestGain).toBeGreaterThan(1.4)
    expect(check.biggestGain).toBeLessThan(1.8)
    expect(check.worseThanNoLottery).toBe(true)
  })

  it('the new NBA format takes the prize away from finishing last', () => {
    for (const teams of [5, 6, 7, 8]) expect(lotteryTankCheck('nba_2027', teams)!.gainFromOneWorse[0]).toBeLessThan(0)
    expect(lotteryTankCheck('nba_2027', 6)!.worseThanNoLottery).toBe(false)
  })

  it('three teams with equal balls have nothing to lose for', () => {
    expect(lotteryTankCheck('weighted', 3)!.biggestGain).toBe(0)
  })

  it('has no answer without a race, and the same answer every time', () => {
    expect(lotteryTankCheck('weighted', 0)).toBeNull()
    expect(lotteryTankCheck('weighted', 1)).toBeNull()
    expect(lotteryTankCheck('nba_2027', 12)).toEqual(lotteryTankCheck('nba_2027', 12))
  })
})

describe('what the commissioner sees before saving', () => {
  afterEach(() => { vi.unstubAllGlobals(); cleanup(); language = 'en' })

  const open = async (lotteryRanking = 'record', teams = 6) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
      if (String(url).includes('rookie-draft-order')) return ok({
        enabled: true, mode: 'nba_lottery', nextSeason: 2027, slots: [], canAutomate: true, supportsSpecialOrders: true,
        savedMode: 'nba_lottery', lotterySettings: { format: 'nba_2027', ranking: lotteryRanking },
        odds: Array.from({ length: teams }, (_, i) => ({ rosterId: String(i), weight: 1, oddsPercent: 1 })),
      })
      if (String(url).includes('/draft/settings')) return ok({
        isCommissioner: true, hasAfCommissionerSub: true, leagueType: 'dynasty', teams: [],
        config: { draft_type: 'linear', rounds: 4, timer_seconds: 90 },
      })
      return ok({})
    }))
    const view = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    return { view, line: await view.findByTestId('rookie-lottery-tank') }
  }

  it('says what one more loss is worth, and changes with the format', async () => {
    const { view, line } = await open()
    expect(line.textContent).toMatch(/^Losing on purpose: at most, finishing #5 from the bottom instead of #6 moves a team up 0\.\d picks on average\. With no lottery it is 1\.$/)
    fireEvent.click(view.getByRole('radio', { name: /Weighted lottery/ }))
    const weighted = view.getByTestId('rookie-lottery-tank').textContent!
    expect(weighted).toMatch(/finishing last instead of second to last moves a team up 1\.\d picks/)
    expect(weighted).toMatch(/The new NBA format lowers that to 0\.\d\./)
    expect(weighted).toMatch(/Max PF also helps/)
  })

  it('does not suggest Max PF to a league already using it', async () => {
    const { view } = await open('max_pf')
    fireEvent.click(view.getByRole('radio', { name: /Weighted lottery/ }))
    expect(view.getByTestId('rookie-lottery-tank').textContent).not.toMatch(/Max PF/)
  })

  it('reads in Spanish', async () => {
    language = 'es'
    const { line } = await open()
    expect(line.textContent).toMatch(/^Perder a propósito: .*Sin sorteo es 1\.$/)
    expect(line.textContent).not.toMatch(/\{\{/)
  })
})
