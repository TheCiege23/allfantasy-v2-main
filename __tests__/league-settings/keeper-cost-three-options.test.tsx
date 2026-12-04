import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasCommissioner: false }) }))
vi.mock('@/hooks/useSubscriptionGate', () => ({ useSubscriptionGateOptional: () => null }))
vi.mock('@/components/subscription/PremiumGate', () => ({ PremiumGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/components/subscription/SubscriptionGateBadge', () => ({ SubscriptionGateBadge: () => <span data-testid="gate-badge" /> }))

import { LeagueSettingsPanel } from '@/app/league/[leagueId]/components/settings/LeagueSettingsPanel'

/**
 * Owner, 2026-12-02: a commissioner picks ONE keeper cost: same round, one round earlier, or one round
 * later. The settings page showed a cost SYSTEM (round-based / inflation / auction / free), a nine-step
 * round shift and a four-way same-round rule, one of them behind a plan.
 */
function mount(initial: Record<string, unknown>, snapshot: Record<string, unknown> = {}) {
  const save = vi.fn(async () => undefined)
  render(
    <LeagueSettingsPanel
      leagueId="L1"
      initialData={{ leagueType: 'keeper', leagueSize: 10, ...initial } as never}
      settingsSnapshot={snapshot}
      hasAfCommissionerSub={false}
      canEdit
      save={save}
      debouncedSave={vi.fn()}
      only="af-options"
    />,
  )
  return save
}
const options = (testId: string) => within(screen.getByTestId(testId)).getAllByRole('option').map((o) => o.textContent)

describe('keeper cost: the three options', () => {
  it('offers exactly the three, and nothing behind a plan', () => {
    mount({ keeperCostSystem: 'round_based', keeperRoundPenalty: 1, keeperConflictRule: 'lose_round_after' })
    expect(options('kp-cost')).toEqual(['Same round', 'One round earlier', 'One round later'])
    expect((screen.getByTestId('kp-cost') as HTMLSelectElement).value).toBe('earlier')
    expect(screen.getByTestId('kp-cost-help').textContent).toBe('A player drafted in Round 5 costs your Round 4 pick.')
    // The direction follows the option: no second choice to make, and the old paid switch is gone.
    expect(screen.getByTestId('kp-same-round-fixed').textContent).toBe('One keeps the round. The other moves a round earlier.')
    expect(screen.queryByTestId('kp-same-round')).toBeNull()
    expect(screen.queryByTestId('kp-auto-board-toggle')).toBeNull()
  })

  it('saves an option onto the existing columns, with the tie direction it implies', () => {
    const save = mount({ keeperCostSystem: 'round_based', keeperRoundPenalty: 1, keeperConflictRule: 'lose_round_before' })
    fireEvent.change(screen.getByTestId('kp-cost'), { target: { value: 'later' } })
    expect(save).toHaveBeenLastCalledWith({ keeperCostSystem: 'round_based', keeperRoundPenalty: -1, keeperConflictRule: 'lose_round_after' })
    expect(screen.getByTestId('kp-same-round-fixed').textContent).toBe('One keeps the round. The other moves a round later.')
  })

  it('"Same round" adds one simple choice: which way a tie moves', () => {
    const save = mount({ keeperCostSystem: 'round_based', keeperRoundPenalty: 0, keeperConflictRule: 'lose_round_before' })
    expect(options('kp-same-round')).toEqual(['One moves a round earlier', 'One moves a round later'])
    fireEvent.change(screen.getByTestId('kp-same-round'), { target: { value: 'lose_round_after' } })
    expect(save).toHaveBeenLastCalledWith({ keeperConflictRule: 'lose_round_after' })
  })

  it('a pickup costs the last round: said in a line, with no round to choose', () => {
    mount({ keeperCostSystem: 'round_based', keeperRoundPenalty: 0, keeperWaiverAllowed: true })
    expect(screen.getByTestId('kp-waiver-note').textContent).toMatch(/costs the last round\. Keep two and the second costs the round before it/)
    expect(document.getElementById('kp-waiver-round')).toBeNull()
  })

  it('a league that stored an older cost keeps it, shown as the current value until an option is picked', () => {
    const save = mount({ keeperCostSystem: 'inflation', keeperRoundPenalty: 2, keeperConflictRule: 'player_chooses' }, { keeper_waiver_cost_round: 10 })
    expect(options('kp-cost')).toEqual(['2 rounds earlier, growing each year (current)', 'Same round', 'One round earlier', 'One round later'])
    expect((screen.getByTestId('kp-cost') as HTMLSelectElement).value).toBe('legacy')
    expect(options('kp-same-round')[0]).toBe('Not allowed (current)')
    // Its stored pickup round is still editable.
    expect((document.getElementById('kp-waiver-round') as HTMLSelectElement).value).toBe('10')
    expect(save).not.toHaveBeenCalled()
  })

  it('an auction league is priced in dollars, not rounds', () => {
    mount({ keeperCostSystem: 'auction_value', keeperAuctionPctIncrease: 0.2 })
    expect(screen.getByTestId('kp-cost-auction').textContent).toMatch(/won for at auction, plus the yearly raise/)
    expect(screen.queryByTestId('kp-cost')).toBeNull()
  })
})
