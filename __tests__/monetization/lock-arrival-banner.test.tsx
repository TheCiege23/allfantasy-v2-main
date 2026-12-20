import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { resolveLockArrival } from '@/lib/monetization/lockedFeature'

let params = new URLSearchParams()
vi.mock('next/navigation', () => ({ useSearchParams: () => params }))
afterEach(cleanup)

describe('resolveLockArrival', () => {
  it('names a /core depth and its plan from lock=', () => {
    expect(resolveLockArrival({ lock: 'trade_depth', from: 'lock_trade_breakdown' })).toEqual({
      kind: 'lock', label: 'The full trade breakdown', planName: 'AF Pro', href: null,
    })
    expect(resolveLockArrival({ lock: 'commissioner_depth' })?.planName).toBe('AF Commissioner')
  })
  it('keeps feature= first, and says something generic for an unnamed lock', () => {
    expect(resolveLockArrival({ feature: 'league_rankings', lock: 'trade_depth' })?.label).toBe('power rankings commentary')
    expect(resolveLockArrival({ from: 'lock_something_new' })).toEqual({ kind: 'lock', label: null, planName: null, href: null })
  })
  it('stays silent for a plain pricing visit or an unknown value', () => {
    expect(resolveLockArrival({})).toBeNull()
    expect(resolveLockArrival({ lock: 'toString', from: 'home_nav' })).toBeNull()
    expect(resolveLockArrival({ feature: 'some_new_key' })).toBeNull()
  })
})

describe('LockedFeatureBanner', () => {
  async function renderWith(query: string) {
    params = new URLSearchParams(query)
    const { LockedFeatureBanner } = await import('@/components/monetization/LockedFeatureBanner')
    return render(<LockedFeatureBanner />)
  }
  it('says the locked feature is only available with a subscription, and which plan has it', async () => {
    await renderWith('plan=pro&from=lock_trade_depth&lock=trade_depth')
    const banner = screen.getByTestId('locked-feature-banner')
    expect(banner.textContent).toContain('The full trade breakdown is only available with a subscription.')
    expect(banner.textContent).toContain('included with AF Pro')
  })
  it('says it generically for a lock it cannot name', async () => {
    await renderWith('plan=pro&from=lock_mystery')
    expect(screen.getByTestId('locked-feature-banner').textContent).toContain('That feature is only available with a subscription.')
  })
  it('keeps the established feature= wording', async () => {
    await renderWith('feature=league_rankings')
    expect(screen.getByTestId('locked-feature-banner').textContent).toContain('You were using power rankings commentary.')
  })
  it('does not print an empty name when feature= is unknown but the visit came from a lock', async () => {
    await renderWith('feature=some_new_key&from=lock_mystery')
    expect(screen.getByTestId('locked-feature-banner').textContent).toContain('That feature is only available with a subscription.')
  })
  it('renders nothing for a plain visit', async () => {
    const { container } = await renderWith('plan=pro')
    expect(container.innerHTML).toBe('')
  })
})
