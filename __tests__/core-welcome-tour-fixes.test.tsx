import { act, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { CoreWelcomeTour } from '@/components/core-app/CoreWelcomeTour'

/** Walks to the last step and returns its primary link, if any. */
function lastStepLink(): HTMLAnchorElement | null {
  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  return screen.queryByRole('link') as HTMLAnchorElement | null
}

describe('CoreWelcomeTour', () => {
  beforeEach(() => window.localStorage.clear())

  it('never opens for someone who already has a league', () => {
    const { rerender } = render(<CoreWelcomeTour leagueCount={3} />)
    expect(screen.queryByRole('region')).toBeNull()
    rerender(<CoreWelcomeTour leagueCount={1} />)
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('shows once: seeing it is enough, no box to tick', () => {
    vi.useFakeTimers()
    try {
      // Covered an instant after opening (the phone-alerts sheet does this) is not seen.
      render(<CoreWelcomeTour leagueCount={0} />).unmount()
      const first = render(<CoreWelcomeTour leagueCount={0} />)
      expect(screen.getByRole('region')).toBeTruthy()
      expect(screen.queryByRole('checkbox')).toBeNull()
      act(() => { vi.advanceTimersByTime(2100) })
      expect(screen.getByRole('region')).toBeTruthy()
      first.unmount()
      render(<CoreWelcomeTour leagueCount={0} />)
      expect(screen.queryByRole('region')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('stays closed once closed', () => {
    const first = render(<CoreWelcomeTour leagueCount={0} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close guide' }))
    expect(screen.queryByRole('region')).toBeNull()
    first.unmount()
    render(<CoreWelcomeTour leagueCount={0} />)
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('goes away the moment a first league arrives', () => {
    const { rerender } = render(<CoreWelcomeTour leagueCount={0} />)
    expect(screen.getByRole('region')).toBeTruthy()
    rerender(<CoreWelcomeTour leagueCount={1} />)
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('ends on the import for a manager with no leagues', () => {
    render(<CoreWelcomeTour leagueCount={0} />)
    expect(lastStepLink()?.getAttribute('href')).toBe('/import')
  })

  it('finishes without internal jargon, and never on the commissioner hubs', () => {
    render(<CoreWelcomeTour leagueCount={0} />)
    expect(document.body.textContent).not.toContain('Open Leagues')
    expect(document.body.innerHTML).not.toContain('/core/hubs')
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('button', { name: 'Get started' })).toBeTruthy()
    expect(document.body.textContent).not.toContain('Start using Core')
  })

  it('exposes progress as a progressbar, and is a region rather than a non-modal dialog', () => {
    render(<CoreWelcomeTour leagueCount={0} />)
    const bar = screen.getByRole('progressbar', { name: 'Step 1 of 4' })
    expect(bar.getAttribute('aria-valuenow')).toBe('1')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('region', { name: 'Bring your leagues together' })).toBeTruthy()
  })

  it('is mounted on the home screen only', () => {
    const shell = readFileSync(resolve(__dirname, '../components/core-app/AfCoreShell.tsx'), 'utf8')
    // One place, inside the home-only prompts; a home with no league asks for the league and nothing else.
    expect(shell.match(/<CoreWelcomeTour /g)).toHaveLength(1)
    const prompts = shell.slice(shell.indexOf("const prompts = active === 'home' && !(props.homeToday && leagues.length === 0) ? ("))
    expect(prompts.slice(0, prompts.indexOf(') : null'))).toContain('<CoreWelcomeTour leagueCount={leagues.length} />')
  })
})
