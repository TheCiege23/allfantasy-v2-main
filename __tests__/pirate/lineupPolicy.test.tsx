// @vitest-environment jsdom
import { afterEach, it, expect, vi } from 'vitest'
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { CommissionerLineupPolicy, MyLineupHelpPanel } from '@/components/league-settings/hub/MyLeaguePreferences'

const plan = vi.hoisted(() => ({ paid: true }))
vi.mock('@/hooks/useEntitlement', () => ({ useEntitlement: () => ({ hasAccess: () => plan.paid }) }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))
vi.mock('@/components/subscription/SubscriptionGateBadge', () => ({ SubscriptionGateBadge: () => null }))
vi.mock('@/components/league/AutoSwitchOwnerCard', () => ({ AutoSwitchOwnerCard: () => null }))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); plan.paid = true })
const response = (value: unknown) => ({ ok: true, json: async () => value })

it('shows the confirmed commissioner override and recovers from a failed save', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(response({ autoCoachEnabled: true }))
    .mockResolvedValueOnce(response({ autoCoachEnabled: false }))
    .mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(response({ autoCoachEnabled: false }))
  vi.stubGlobal('fetch', fetcher)
  render(<CommissionerLineupPolicy leagueId="L" />)
  await screen.findByText('Allowed')
  const button = screen.getByRole('switch')
  fireEvent.click(button)
  expect(button).toBeDisabled()
  await screen.findByText('Off for this league')
  expect(fetcher).toHaveBeenCalledWith('/api/leagues/L/autocoach-settings', expect.objectContaining({ method: 'PUT', body: '{"autoCoachEnabled":false}' }))
  expect(button).toHaveAttribute('aria-checked', 'false')
  fireEvent.click(button)
  await screen.findByRole('alert')
  expect(button).toBeDisabled()
  fireEvent.click(screen.getByText('Reload'))
  await screen.findByText('Off for this league')
  expect(button).toBeEnabled()
})

it.each([[false, true, true], [true, false, true], [true, true, false], [true, true, true]])(
  'requires league permission %s, account permission %s and paid access %s', async (leagueOn, aiSwapOn, paid) => {
    plan.paid = paid
    const fetcher = vi.fn().mockResolvedValueOnce(response({ policy: { leagueOn, aiSwapOn }, settings: [] }))
      .mockResolvedValueOnce(response({ enabled: true }))
    vi.stubGlobal('fetch', fetcher)
    await act(async () => { render(<MyLineupHelpPanel leagueId="L" />) })
    const button = screen.getByRole('switch')
    expect(fetcher).toHaveBeenCalledWith('/api/user/autocoach?leagueId=L', expect.anything())
    if (!leagueOn) await screen.findByText(/by your commissioner/)
    if (!aiSwapOn) await screen.findByRole('link')
    if (leagueOn && aiSwapOn && paid) {
      await waitFor(() => expect(button).toBeEnabled())
      fireEvent.click(button)
      await waitFor(() => expect(button).toHaveAttribute('aria-checked', 'true'))
    } else {
      expect(button).toBeDisabled()
      fireEvent.click(button)
      expect(fetcher).toHaveBeenCalledTimes(1)
    }
  })
it('hides the override for Pirate Best Ball', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ autoCoachEnabled: true, autoLineups: true })))
  render(<CommissionerLineupPolicy leagueId="L" />)
  await waitFor(() => expect(screen.queryByRole('switch')).toBeNull())
})
