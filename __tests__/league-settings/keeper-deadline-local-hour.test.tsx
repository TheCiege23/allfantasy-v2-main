/**
 * The keeper deadline box shows the hour the commissioner picked (2026-12-30). It showed the stored UTC hour as if it
 * were local, so 8 PM in New York read 1 AM the next day, and saving that again moved the real deadline.
 */
import React from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'

vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasCommissioner: false }) }))
vi.mock('@/hooks/useSubscriptionGate', () => ({ useSubscriptionGateOptional: () => null }))
vi.mock('@/components/subscription/PremiumGate', () => ({ PremiumGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/components/subscription/SubscriptionGateBadge', () => ({ SubscriptionGateBadge: () => <span /> }))

import { LeagueSettingsPanel } from '@/app/league/[leagueId]/components/settings/LeagueSettingsPanel'

const zone = process.env.TZ
beforeAll(() => { process.env.TZ = 'America/New_York' })
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })

function mount(keeperSelectionDeadline: string) {
  const save = vi.fn(async (_patch: Record<string, unknown>) => undefined)
  const { container } = render(
    <LeagueSettingsPanel leagueId="L1" initialData={{ leagueType: 'keeper', leagueSize: 10, keeperSelectionDeadline } as never} settingsSnapshot={{}}
      hasAfCommissionerSub={false} canEdit save={save} debouncedSave={vi.fn()} only="af-options" />,
  )
  return { save, box: container.querySelector('input[type="datetime-local"]') as HTMLInputElement }
}

describe('the keeper deadline box', () => {
  it('🛑 shows the commissioner’s own hour, in winter and in summer', () => {
    // Control: the test really runs in New York.
    expect(new Date('2027-01-15T01:00:00Z').getHours()).toBe(20)
    expect(mount('2027-01-15T01:00:00.000Z').box.value).toBe('2027-01-14T20:00')
    expect(mount('2027-08-21T00:00:00.000Z').box.value).toBe('2027-08-20T20:00')
  })

  it('🛑 saves back the same moment it shows', () => {
    const { save, box } = mount('2027-01-15T01:00:00.000Z')
    fireEvent.change(box, { target: { value: '2027-01-14T21:00' } })
    fireEvent.change(box, { target: { value: '2027-01-14T20:00' } })
    expect(save.mock.calls.map(([patch]) => patch)).toEqual([
      { keeperSelectionDeadline: '2027-01-15T02:00:00.000Z' }, { keeperSelectionDeadline: '2027-01-15T01:00:00.000Z' },
    ])
  })
})
