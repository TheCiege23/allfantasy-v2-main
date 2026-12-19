import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { CoreDepthLock, CoreDepthGate } from '@/components/core-app/CoreDepthLock'
import { decideCoreDepth } from '@/lib/core-app/coreDepthAccess'
import { monthlyUpgradeHref } from '@/lib/monetization/upgradeDestination'

vi.mock('@/lib/monetization/useLockTrialOffer', () => ({ useLockTrialOffer: () => null }))
vi.mock('@/lib/monetization-analytics', () => ({
  trackLockedFeatureViewed: vi.fn(), trackLockedFeatureConversionClick: vi.fn(),
}))
afterEach(cleanup)

for (const [depth, en, es] of [
  ['player_depth', 'Trade history', 'Historial de intercambios'],
  ['trade_depth', 'Trade breakdown', 'Análisis del intercambio'],
  ['decision_history', 'Decision history', 'Historial de decisiones'],
  ['commissioner_depth', 'Automation recipes', 'Recetas de automatización'],
] as const) {
  const access = decideCoreDepth(depth, { live: true, startsAt: new Date(0), hasPlan: false })
  it(depth + ' keeps the upgrade route and uses only a decorative sample', () => {
    const { container, rerender } = render(<CoreDepthLock access={access} showExample lang="en" />)
    const sample = container.querySelector('.af-lock-example')!
    expect(sample.textContent).toBe('Illustrative sample' + en)
    expect(sample.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(sample.querySelector('a,button,input,[tabindex],img,use')).toBeNull()
    const link = screen.getByRole('link')
    const url = new URL(link.getAttribute('href')!, 'https://example.test')
    const target = new URL(monthlyUpgradeHref(access.upgradePath), url)
    expect(url.pathname).toBe('/upgrade')
    expect(url.searchParams.get('plan')).toBe(target.searchParams.get('plan'))
    expect(url.searchParams.get('plan')).toBeTruthy()
    expect(url.searchParams.get('from')).toBe('lock_' + depth)
    expect(link.hasAttribute('data-ios-purchase')).toBe(true)
    link.focus()
    expect(document.activeElement).toBe(link)
    rerender(<CoreDepthLock access={access} showExample lang="es" />)
    expect(sample.textContent).toBe('Ejemplo ficticio' + es)
    rerender(<CoreDepthLock access={access} showExample lang="ES-MX" />)
    expect(sample.textContent).toBe('Ejemplo ficticio' + es)
    rerender(<CoreDepthLock access={access} showExample lang="fr" />)
    expect(sample.textContent).toBe('Illustrative sample' + en)
    rerender(<CoreDepthLock access={access} lang="en" />)
    expect(container.querySelector('.af-lock-example')).toBeNull()
  })
  it(depth + ' keeps entitled and prelaunch content available', () => {
    for (const live of [true, false]) {
      const open = decideCoreDepth(depth, { live, hasPlan: live, startsAt: new Date(0) })
      const { container, unmount } = render(<CoreDepthGate access={open} lang="en"><button>Full tool</button></CoreDepthGate>)
      expect(screen.getByRole('button').textContent).toBe('Full tool')
      expect(container.querySelector('.af-core-lock')).toBeNull()
      unmount()
    }
  })
}
