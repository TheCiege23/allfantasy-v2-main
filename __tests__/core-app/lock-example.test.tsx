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
  ['competitive_edge', 'Manager tendencies', 'Tendencias de los mánagers'],
  ['af_intelligence', 'AF projections', 'Proyecciones de AF'],
  ['trade_finder', 'Trade partners', 'Socios de intercambio'],
] as const) {
  const access = decideCoreDepth(depth, { live: true, startsAt: new Date(0), hasPlan: false })
  it(depth + ' shows a blurred, clickable preview that goes to the same upgrade', () => {
    const { container, rerender } = render(<CoreDepthLock access={access} lang="en" />)
    const preview = screen.getByTestId('core-lock-preview')
    expect(preview.tagName).toBe('A')
    expect(preview.classList.contains('af-lock-example')).toBe(true)
    expect(preview.getAttribute('aria-label')).toBe(en + ': Only available with a subscription')
    expect(preview.textContent).toContain('Only available with a subscription')
    expect(preview.textContent).toContain(en)
    // Decorative only: no nested controls or images, and the mock rows are hidden from assistive tech.
    expect(preview.querySelector('a,button,input,[tabindex],img,use')).toBeNull()
    expect(preview.querySelector('.af-lock-example-mock')?.getAttribute('aria-hidden')).toBe('true')
    expect(preview.hasAttribute('data-ios-purchase')).toBe(true)

    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(2)
    const cta = links.find((l) => l !== preview)!
    expect(preview.getAttribute('href')).toBe(cta.getAttribute('href'))
    const url = new URL(cta.getAttribute('href')!, 'https://example.test')
    const target = new URL(monthlyUpgradeHref(access.upgradePath), url)
    expect(url.pathname).toBe('/upgrade')
    expect(url.searchParams.get('plan')).toBe(target.searchParams.get('plan'))
    expect(url.searchParams.get('plan')).toBeTruthy()
    expect(url.searchParams.get('from')).toBe('lock_' + depth)
    expect(url.searchParams.get('lock')).toBe(depth)
    expect(cta.hasAttribute('data-ios-purchase')).toBe(true)
    preview.focus()
    expect(document.activeElement).toBe(preview)

    rerender(<CoreDepthLock access={access} lang="es" />)
    expect(screen.getByTestId('core-lock-preview').textContent).toContain(es)
    expect(screen.getByTestId('core-lock-preview').textContent).toContain('Solo disponible con una suscripción')
    rerender(<CoreDepthLock access={access} lang="ES-MX" />)
    expect(screen.getByTestId('core-lock-preview').textContent).toContain(es)
    rerender(<CoreDepthLock access={access} lang="fr" />)
    expect(screen.getByTestId('core-lock-preview').textContent).toContain(en)
    rerender(<CoreDepthLock access={access} showExample={false} lang="en" />)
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
