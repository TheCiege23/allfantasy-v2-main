// @vitest-environment jsdom
/**
 * The Commissioner Hub's Salary Cap section: two flags in the existing flag shape (so they rank,
 * render and become "Needs you" cards like the others) and the panel — cap space per team and the
 * offseason status (tag window, extensions, rollover).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { translations } from '@/lib/i18n/translations'
import { interpolateTemplate } from '@/lib/i18n/interpolate'

const h = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => {
    const t = (k: string) => translations[h.language]?.[k] ?? translations.en[k] ?? k
    return { language: h.language, setLanguage: () => {}, t, tInterpolate: (k: string, v: Record<string, string | number>) => interpolateTemplate(t(k), v) }
  },
}))

import { capExpiringFlag, capOverFlag } from '@/lib/core-app/commissioner/salaryCapHealthFlags'
import { buildTaskCards } from '@/lib/core-app/commissioner/tasks'
import { summarizeSalaryCapHub, type SalaryCapHubHealth } from '@/lib/commissioner-hub/salaryCapHubHealth'
import { SalaryCapHealthPanel } from '@/components/core-app/commissioner/SalaryCapHealthPanel'

afterEach(() => {
  cleanup()
  h.language = 'en'
})

const LINK = { label: '', href: '/league/L?tab=cap_dashboard', external: false }
const carry = (unused: number) => Math.min(25, Math.max(0, unused))

function cap(over: Partial<{ seasonOver: boolean; tagOpen: boolean; extensionsEnabled: boolean; rollover: boolean; endsAt: string | null; aces: number }> = {}): SalaryCapHubHealth {
  return summarizeSalaryCapHub({
    leagueId: 'L',
    capYear: 2026,
    baseCap: 100,
    rollover: { enabled: over.rollover ?? true, max: 25 },
    window: {
      tagOpen: over.tagOpen ?? false,
      tagEnabled: true,
      extensionsEnabled: over.extensionsEnabled ?? true,
      seasonOver: over.seasonOver ?? false,
      endsAt: over.endsAt ?? null,
    },
    carry,
    teams: [
      { rosterId: 'b', teamName: 'Bandits', cap: 100, committed: 60, deadMoney: 5, expiring: 2, expiringSalary: 70 },
      { rosterId: 'a', teamName: 'Aces', cap: 100, committed: over.aces ?? 110, deadMoney: 0, expiring: 1, expiringSalary: 40 },
      { rosterId: 'c', teamName: null, cap: 110, committed: 0, deadMoney: 0, expiring: 0, expiringSalary: 0 },
    ],
  })
}

describe('summarizeSalaryCapHub', () => {
  it('works out space and rollover, most over the cap first', () => {
    const c = cap()
    expect(c.teams.map((t) => [t.rosterId, t.space, t.projectedRollover])).toEqual([['a', -10, 0], ['b', 35, 25], ['c', 110, 25]])
  })
})

describe('capOverFlag', () => {
  it('is bad and names each team over the cap with the amount', () => {
    const f = capOverFlag(cap(), LINK)
    expect(f).toMatchObject({ key: 'cap_over', measured: true, severity: 'bad', count: 1, names: ['Aces'] })
    if (!f.measured) throw new Error('measured')
    expect(f.headline).toBe('1 team is over the 2026 cap')
    expect(f.detail).toBe('Over by: Aces ($10). They can’t add salary until they cut or trade a contract.')
    expect(f.action).toEqual({ ...LINK, label: 'Open cap space' })
  })

  it('is good, with no action, when every team is under', () => {
    const f = capOverFlag(cap({ aces: 90 }), LINK)
    expect(f).toMatchObject({ severity: 'good', count: 0, headline: 'Every team is under the 2026 cap', action: null })
  })

  it('speaks Spanish', () => {
    const f = capOverFlag(cap(), LINK, 'es')
    if (!f.measured) throw new Error('measured')
    expect(f.headline).toBe('1 equipo supera el tope de 2026')
    expect(f.action?.label).toBe('Abrir espacio salarial')
  })
})

describe('capExpiringFlag', () => {
  it('is only a heads-up while the season is still being played', () => {
    const f = capExpiringFlag(cap(), LINK)
    expect(f).toMatchObject({ key: 'cap_expiring', severity: 'good', count: 0, action: null })
    if (!f.measured) throw new Error('measured')
    expect(f.headline).toBe('3 contracts end after 2026')
    expect(f.detail).toBe('Ending: Aces (1), Bandits (2). Nothing to do until the season ends.')
  })

  it('becomes a task once the season is over, offering what the league allows', () => {
    const open = capExpiringFlag(cap({ seasonOver: true, tagOpen: true }), LINK)
    expect(open).toMatchObject({ severity: 'warn', count: 3, action: { label: 'Open contracts' } })
    if (!open.measured) throw new Error('measured')
    expect(open.detail).toBe('Ending: Aces (1), Bandits (2). Managers can franchise-tag one or extend them before the league renews.')

    const none = capExpiringFlag(cap({ seasonOver: true, tagOpen: false, extensionsEnabled: false }), LINK)
    if (!none.measured) throw new Error('measured')
    expect(none.detail).toBe('Ending: Aces (1), Bandits (2). They leave their teams when the league renews.')
  })
})

describe('Needs you cards', () => {
  it('turns over-the-cap and due expiring contracts into task cards, and nothing when all is well', () => {
    const due = cap({ seasonOver: true, tagOpen: true })
    const { cards } = buildTaskCards({ issues: [], flags: [capOverFlag(due, LINK), capExpiringFlag(due, LINK)], calendar: [], workspace: [] })
    expect(cards.map((c) => [c.id, c.severity])).toEqual(expect.arrayContaining([['flag:cap_over', 'bad'], ['flag:cap_expiring', 'warn']]))

    const fine = cap({ aces: 90 })
    const quiet = buildTaskCards({ issues: [], flags: [capOverFlag(fine, LINK), capExpiringFlag(fine, LINK)], calendar: [], workspace: [] })
    expect(quiet.cards.filter((c) => c.id.startsWith('flag:cap_'))).toEqual([])
  })
})

describe('SalaryCapHealthPanel', () => {
  it('lists every team’s cap space, marks the one over the cap, and links to the cap screens', () => {
    render(<SalaryCapHealthPanel cap={cap()} />)
    const rows = screen.getAllByTestId('salary-cap-team')
    expect(rows.map((r) => r.querySelector('.af-ch-cap-name')?.textContent)).toEqual(['Aces', 'Bandits', 'Unnamed team'])
    expect(rows[0].getAttribute('data-over')).toBe('true')
    expect(rows[1].getAttribute('data-over')).toBeNull()
    expect(within(rows[0]).getByText('−$10')).toBeTruthy()
    expect(within(rows[0]).getByText('$10 over · 1 contract ends after 2026')).toBeTruthy()
    expect(within(rows[1]).getByText('$5 dead money · 2 contracts end after 2026')).toBeTruthy()
    expect(within(rows[2]).getByText('$0 of $110 used')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open cap space' }).getAttribute('href')).toBe('/league/L?tab=cap_dashboard')
    expect(screen.getByRole('link', { name: 'Open contracts' }).getAttribute('href')).toBe('/league/L?tab=cap_contracts')
  })

  it('shows the tag window, extensions and what rollover would carry', () => {
    render(<SalaryCapHealthPanel cap={cap()} />)
    expect(within(screen.getByTestId('salary-cap-tag-window')).getByText('Opens when the 2026 season ends')).toBeTruthy()
    expect(within(screen.getByTestId('salary-cap-extensions')).getByText('On')).toBeTruthy()
    expect(within(screen.getByTestId('salary-cap-rollover')).getByText('Up to $25 carries into 2027')).toBeTruthy()
    const carryRows = within(screen.getByTestId('salary-cap-carry')).getAllByRole('listitem')
    expect(carryRows.map((r) => r.textContent)).toEqual(['Bandits+$25', 'Unnamed team+$25'])
  })

  it('gives the window’s closing time in Eastern time, whatever zone renders it', () => {
    render(<SalaryCapHealthPanel cap={cap({ seasonOver: true, tagOpen: true, endsAt: '2027-02-12T04:59:00Z' })} />)
    expect(within(screen.getByTestId('salary-cap-tag-window')).getByText('Open until Feb 11, 11:59 PM EST')).toBeTruthy()
  })

  it('says when the window is open, and drops the carry list when rollover is off', () => {
    render(<SalaryCapHealthPanel cap={cap({ seasonOver: true, tagOpen: true, rollover: false })} />)
    expect(screen.getByTestId('salary-cap-tag-window').getAttribute('data-open')).toBe('true')
    expect(within(screen.getByTestId('salary-cap-tag-window')).getByText('Open now')).toBeTruthy()
    expect(within(screen.getByTestId('salary-cap-rollover')).getByText('Off')).toBeTruthy()
    expect(screen.queryByTestId('salary-cap-carry')).toBeNull()
  })

  it('speaks Spanish', () => {
    h.language = 'es'
    render(<SalaryCapHealthPanel cap={cap()} />)
    expect(screen.getByText('Espacio salarial · 2026')).toBeTruthy()
    expect(within(screen.getByTestId('salary-cap-tag-window')).getByText('Se abre al terminar la temporada 2026')).toBeTruthy()
  })
})
