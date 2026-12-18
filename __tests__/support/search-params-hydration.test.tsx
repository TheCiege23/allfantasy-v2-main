import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useSearchParams } from 'next/navigation'
import { signIn } from 'next-auth/react'
import SupportSignInClient from '@/app/support/sign-in/SupportSignInClient'
import SupportWelcomeClient from '@/app/support/welcome/SupportWelcomeClient'

vi.mock('next/navigation', () => ({ useSearchParams: vi.fn() }))
vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'unauthenticated' }),
  signIn: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('waits for the link without spending it during hydration', () => {
  const params = vi.mocked(useSearchParams)
  params.mockReturnValue(null)
  const page = render(<SupportSignInClient />)
  expect(screen.getByRole('status')).toBeTruthy()
  params.mockReturnValue(new URLSearchParams('token=fixture'))
  page.rerender(<SupportSignInClient />)
  expect(screen.getByRole('heading').textContent).toBe('Sign in to AllFantasy')
  expect(signIn).not.toHaveBeenCalled()
})

it('does not latch the slow state while welcome parameters are missing', () => {
  const params = vi.mocked(useSearchParams)
  params.mockReturnValue(null)
  const page = render(<SupportWelcomeClient />)
  expect(screen.getByTestId('support-welcome').dataset.view).toBe('waiting')
  params.mockReturnValue(new URLSearchParams('completed=1'))
  page.rerender(<SupportWelcomeClient />)
  expect(screen.getByTestId('support-welcome').dataset.view).toBe('done')
  expect(signIn).not.toHaveBeenCalled()
})
