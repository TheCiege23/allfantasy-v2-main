import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { validateCapPatch } from '@/lib/salary-cap/configPatch'
import type { SalaryCapConfig } from '@/lib/salary-cap/types'
import { SalaryCapSettingsEditor } from '@/components/salary-cap/SalaryCapSettingsEditor'
import { SalaryCapGuides } from '@/components/salary-cap/SalaryCapGuides'

const config = { startupCap: 250, auctionHoldback: 50, contractMinYears: 1, contractMaxYears: 4, rookieContractYears: 3,
  minimumSalary: 1, rolloverMax: 25, capGrowthPercent: 5, deadMoneyPercentPerYear: 25, futureDraftType: 'snake' } as SalaryCapConfig
describe('Commissioner rules', () => {
  it.each([{ contractMaxYears: 2 }, { auctionHoldback: 250 }, { startupCap: NaN }, { capFloorEnabled: true },
    { capFloorAmount: 300 }, { extensionsEnabled: 'yes' }, { leagueId: 'wrong' }, { futureDraftType: 'invalid' }])('rejects %o', patch => {
      expect(() => validateCapPatch(config, patch)).toThrow()
  })
  it('sends only changed rules and refreshes the dashboard', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', request)
    try {
      const saved = vi.fn()
      render(<SalaryCapSettingsEditor leagueId="league" config={config} onSaved={saved} />)
      fireEvent.click(screen.getByText('Edit rules (commissioner)'))
      fireEvent.change(screen.getByLabelText('Startup cap'), { target: { value: '275' } })
      fireEvent.click(screen.getByText('Save rules'))
      await waitFor(() => expect(saved).toHaveBeenCalledOnce())
      expect(request).toHaveBeenCalledWith('/api/leagues/league/salary-cap/config', expect.objectContaining({ method: 'PATCH', body: '{"startupCap":275}' }))
    } finally { vi.unstubAllGlobals() }
  })
  it('offers nine expandable guides', () => {
    const view = render(<SalaryCapGuides />)
    expect(view.container.querySelectorAll('details')).toHaveLength(9)
  })
})
