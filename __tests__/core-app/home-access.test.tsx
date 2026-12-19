import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { HomeAccess } from '@/components/core-app/home/HomeAccess'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function reply(plans: string[], status = 'active', admin = false) {
  return { ok: true, json: async () => ({ entitlement: { plans, status }, isAdminBypassAccount: admin }) }
}

for (const [role, ids] of [['manager', []], ['commissioner', ['a/b', 'c']], ['mixed', ['a/b']]] as const) {
  for (const plan of ['free', 'pro', 'commissioner', 'supreme']) {
    it(plan + ' / ' + role + ' uses only the entitled tools and eligible leagues', async () => {
      const request = vi.fn().mockResolvedValue(plan === 'free' ? reply([], 'none') : reply([plan]))
      vi.stubGlobal('fetch', request)
      const { container } = render(<HomeAccess runIds={[...ids]}>{ids.length > 0 && <a href="/core/commissioner">Hub</a>}</HomeAccess>)
      await screen.findByText(plan === 'free' ? 'Free tools' : 'Included tools')
      expect(request).toHaveBeenCalledWith('/api/subscription/entitlements', { cache: 'no-store' })
      const paid = plan !== 'free'
      const history = plan === 'pro' || plan === 'supreme'
      const oversight = plan === 'commissioner' || plan === 'supreme'
      expect(!!screen.queryByText('Player deep dives')).toBe(paid)
      expect(!!screen.queryByText('Trade breakdowns')).toBe(paid)
      expect(!!screen.queryByText('Decision history')).toBe(history)
      expect(!!screen.queryByText('Commissioner insights')).toBe(oversight && !!ids.length)
      const expected = paid ? ['/core/players', '/core/trades'] : []
      if (history) expected.push('/core/decisions')
      if (oversight && ids.length) expected.push(ids.length === 1 ? '/core/commissioner?league=a%2Fb' : '/core/commissioner')
      expect(Array.from(container.querySelectorAll('nav a'), a => a.getAttribute('href'))).toEqual(expected)
      if (oversight && !ids.length) expect(screen.getByText(/require a league you run/)).toBeTruthy()
    })
  }
}
it('does not show an admin grant as a subscription', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(['supreme'], 'active', true)))
  render(<HomeAccess runIds={[]} />)
  expect(await screen.findByText('Admin access')).toBeTruthy()
  expect(screen.queryByText('AF Supreme')).toBeNull()
})
it('preserves grace and combined grants without claiming a Supreme subscription', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(['pro', 'commissioner'], 'grace')))
  render(<HomeAccess runIds={['r']} />)
  expect(await screen.findByText('AF Pro + AF Commissioner')).toBeTruthy()
  expect(screen.getByText(/Grace period/)).toBeTruthy()
  expect(screen.getByText('Decision history')).toBeTruthy()
  expect(screen.getByText('Commissioner insights')).toBeTruthy()
})
it.each(['expired', 'past_due'])('does not offer paid links for %s', async status => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(['supreme'], status)))
  render(<HomeAccess runIds={['r']} />)
  expect(await screen.findByText(/Paid tools are inactive/)).toBeTruthy()
  expect(screen.queryByRole('navigation')).toBeNull()
})
it('shows neither a tier nor paid links on failure and retries the read', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue(reply(['pro'])))
  render(<HomeAccess runIds={[]} />)
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.queryByText('Free tools')).toBeNull()
  expect(screen.queryByRole('navigation')).toBeNull()
  fireEvent.click(retry)
  expect(await screen.findByText('AF Pro')).toBeTruthy()
})
it('does not guess an unsupported tier', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(['unknown'])))
  render(<HomeAccess runIds={[]} />)
  expect(await screen.findByText('Retry')).toBeTruthy()
  expect(screen.queryByRole('navigation')).toBeNull()
})
