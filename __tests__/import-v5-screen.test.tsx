/**
 * Import v5 (2026-11-06): the wrong-box paste hint, the league list's Select all / Clear, and the
 * per-platform guide. Each guards a failure the redesign was written against — see ImportGuide's
 * header for the research behind them.
 */
import { IMPORT_PROVIDER_UI_OPTIONS } from '@/lib/league-import/provider-ui-config'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const discoverProviderLeagues = vi.fn()
const submitImportCreation = vi.fn()
const fetchImportPreview = vi.fn()

vi.mock('@/lib/league-import/LeagueCreationImportSubmissionService', () => ({
  discoverProviderLeagues: (...a: unknown[]) => discoverProviderLeagues(...a),
  submitImportCreation: (...a: unknown[]) => submitImportCreation(...a),
  fetchImportPreview: (...a: unknown[]) => fetchImportPreview(...a),
}))
vi.mock('posthog-js', () => ({ default: { capture: vi.fn() } }))
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}))

import ImportV4 from '@/components/core-app/screens/ImportV4'

const LEAGUES = [
  { sourceId: 'l1', name: 'Dynasty Dragons', season: '2026', totalTeams: 12 },
  { sourceId: 'l2', name: 'Sunday Scaries', season: '2026', totalTeams: 10 },
  { sourceId: 'l3', name: 'Removed One', season: '2026', totalTeams: 12, previouslyDeleted: true },
]

beforeEach(() => {
  discoverProviderLeagues.mockReset()
  submitImportCreation.mockReset()
  fetchImportPreview.mockReset()
  discoverProviderLeagues.mockResolvedValue({ ok: false, error: 'needs an identifier' })
  // Only the ESPN status read gets an answer; anything else (the done screen's own widgets) is a
  // plain failure, which every one of them already handles.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) =>
      String(input).includes('/api/league/auth')
        ? { ok: true, json: async () => ({ auths: [] }) }
        : { ok: false, status: 404, json: async () => ({}) },
    ) as unknown as typeof fetch,
  )
})

describe('wrong-box paste hint', () => {
  it('names the platform of a pasted link and switches to it, keeping the link', async () => {
    render(<ImportV4 defaultProvider="sleeper" />)
    const input = document.querySelector<HTMLInputElement>('[data-testid="import-discovery-account"]')!
    fireEvent.change(input, { target: { value: 'https://fantasy.espn.com/football/league?leagueId=123456' } })

    await waitFor(() => expect(document.querySelector('.af-im-wrongbox')?.textContent).toMatch(/an ESPN link/))

    fireEvent.click(screen.getByRole('button', { name: /Switch to ESPN/ }))
    // Phase 4: the field screen names its platform on the back link (there is no tile row there).
    await waitFor(() => expect(screen.getByTestId('import-back-to-platforms').textContent).toMatch(/ESPN/))
    const after = document.querySelector<HTMLInputElement>('[data-testid="import-discovery-account"]')!
    expect(after.value).toBe('https://fantasy.espn.com/football/league?leagueId=123456')
    expect(document.querySelector('.af-im-wrongbox')).toBeNull()
  })

  it('says nothing for a bare id, which every league-id platform shares', () => {
    render(<ImportV4 defaultProvider="espn" />)
    const input = document.querySelector<HTMLInputElement>('[data-testid="import-discovery-account"]')!
    fireEvent.change(input, { target: { value: '123456' } })
    expect(document.querySelector('.af-im-wrongbox')).toBeNull()
  })

  it('offers no switch to a paused platform, and one once it is live', () => {
    const paste = () => {
      const view = render(<ImportV4 defaultProvider="espn" />)
      const input = document.querySelector<HTMLInputElement>('[data-testid="import-discovery-account"]')!
      fireEvent.change(input, { target: { value: 'https://football.fantasysports.yahoo.com/f1/123456' } })
      return view
    }
    const yahoo = IMPORT_PROVIDER_UI_OPTIONS.find((o) => o.provider === 'yahoo')!
    yahoo.available = false
    try {
      const paused = paste()
      expect(document.querySelector('.af-im-wrongbox')?.textContent).toMatch(/coming soon/i)
      expect(screen.queryByRole('button', { name: /Switch to Yahoo/ })).toBeNull()
      paused.unmount()
    } finally {
      yahoo.available = true
    }
    paste()
    expect(screen.getByRole('button', { name: /Switch to Yahoo/ })).toBeTruthy()
  })
})

describe('Select all / Clear', () => {
  it('clears every tick, and Select all restores the defaults without sweeping in a removed league', async () => {
    discoverProviderLeagues.mockResolvedValue({ ok: true, data: { leagues: LEAGUES, accountLabel: 'me' } })
    render(<ImportV4 defaultProvider="sleeper" />)
    await screen.findByText('Dynasty Dragons')
    expect(screen.getByText('0 of 3 selected')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Select all new leagues' }))
    expect(screen.getByText('2 of 3 selected')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByText('0 of 3 selected')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Pick at least one league/ })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Select all new leagues' }))
    expect(screen.getByText('2 of 3 selected')).toBeTruthy()
    expect(
      (screen.getByLabelText('Include Removed One in the import') as HTMLInputElement).checked,
    ).toBe(false)
  })
})

it('filters by size and previews only the chosen Sleeper league before any write', async () => {
  discoverProviderLeagues.mockResolvedValue({ ok: true, data: { leagues: [...LEAGUES, {
    sourceId: 'big', season: '2025', totalTeams: 14, name: 'Fourteen',
  }] } })
  fetchImportPreview.mockReturnValue(new Promise(() => {}))
  render(<ImportV4 defaultProvider="sleeper" />)
  fireEvent.change(await screen.findByLabelText('Team count'), { target: { value: '14' } })
  expect(screen.queryByText('Dynasty Dragons')).toBeNull()
  fireEvent.click(screen.getByLabelText('Include Fourteen in the import'))
  fireEvent.click(screen.getByRole('button', { name: 'Review league' }))
  expect(fetchImportPreview.mock.calls[0][1]).toBe('big')
  expect(screen.getByText(/Fourteen · 2025 · 14 teams/)).toBeTruthy()
  expect(screen.queryByText(/Dynasty Dragons/)).toBeNull()
  expect(submitImportCreation).not.toHaveBeenCalled()
})

describe('the connect guide', () => {
  it('walks ESPN in four steps, browser-specific, with the phone caveat', async () => {
    render(<ImportV4 defaultProvider="espn" />)
    expect(screen.getByText('ESPN in 4 steps')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Chrome / Edge' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Safari' })).toBeTruthy()
    expect(screen.getByText(/Phone browsers can.t show cookies/)).toBeTruthy()
  })

  it('only requests ESPN guide images included in the build', () => {
    const src = '/import-guides/espn/02-chrome-devtools-application-cookies.png'
    vi.stubEnv('NEXT_PUBLIC_ESPN_GUIDE_IMAGES', src)
    try {
      render(<ImportV4 defaultProvider="espn" />)
      const images = () => Array.from(document.querySelectorAll('img[src^="/import-guides/espn/"]'), img => img.getAttribute('src'))
      expect(images()).toEqual([src])
      for (const name of ['Safari', 'Firefox']) {
        fireEvent.click(screen.getByRole('tab', { name }))
        expect(images()).toEqual([])
      }
      fireEvent.click(screen.getByRole('tab', { name: 'Chrome / Edge' }))
      expect(images()).toEqual([src])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('offers Fantrax both ways in', () => {
    render(<ImportV4 defaultProvider="fantrax" />)
    expect(screen.getByRole('tab', { name: /Secret ID/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /League ID/ }))
    expect(screen.getByText('Pick which team is yours')).toBeTruthy()
  })
})

describe('bring your leaguemates', () => {
  async function importOne(provider: 'sleeper' | 'fantrax', commitData: Record<string, unknown>) {
    discoverProviderLeagues.mockResolvedValue({
      ok: true,
      data: { leagues: [{ sourceId: 'lg-77', name: 'Taco Tuesday', season: '2026', totalTeams: 12 }], accountLabel: 'me' },
    })
    fetchImportPreview.mockResolvedValue({ ok: true, data: { league: { name: 'Taco Tuesday' } } })
    submitImportCreation.mockResolvedValue({ ok: true, data: commitData })
    render(<ImportV4 defaultProvider={provider} />)
    if (provider === 'sleeper') {
      fireEvent.click(await screen.findByTestId('import-league-select-lg-77'))
    } else {
      fireEvent.click(await screen.findByRole('button', { name: /This is my team/ }))
    }
    fireEvent.click(await screen.findByTestId('import-commit'))
  }

  it('offers a deep link into /import for the league just imported', async () => {
    await importOne('sleeper', { leagueId: 'af_1', name: 'Taco Tuesday' })
    const url = await screen.findByTestId('import-invite-url')
    const parsed = new URL(url.textContent!)
    expect(parsed.pathname).toBe('/import')
    expect(parsed.searchParams.get('provider')).toBe('sleeper')
    expect(parsed.searchParams.get('leagueId')).toBe('lg-77')
    expect(screen.getByRole('link', { name: 'Text it' }).getAttribute('href')).toMatch(/^sms:/)
  })

  it('is not offered to someone who just joined another account’s copy', async () => {
    await importOne('sleeper', { leagueId: 'af_1', name: 'Taco Tuesday', joinedExisting: true })
    await screen.findByText(/already on AllFantasy/)
    expect(screen.queryByTestId('import-invite-card')).toBeNull()
  })

  it('a pasted league that Yahoo has now answered for is called the same league, not a new one', async () => {
    await importOne('sleeper', { leagueId: 'af_1', name: 'Taco Tuesday', pastedCopyNowLive: true })
    await screen.findByText(/Taco Tuesday is the league you pasted/)
    expect(screen.queryByText(/is ready in AllFantasy/)).toBeNull()
  })

  it('is not offered for Fantrax, whose picked row is a team rather than the league', async () => {
    await importOne('fantrax', { leagueId: 'af_2', name: 'Taco Tuesday' })
    await waitFor(() => expect(submitImportCreation).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByTestId('import-invite-card')).toBeNull()
  })
})

describe('import navigation and selection', () => {
  it('tracks the visible step and returns keyboard focus to the last platform', () => {
    render(<ImportV4 />)
    const step = () => document.querySelector('[aria-current="step"]')?.textContent
    expect(step()).toContain('Platform')
    fireEvent.click(screen.getByTestId('import-tab-fleaflicker'))
    expect(step()).toContain('Find leagues')
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
    fireEvent.click(screen.getByTestId('import-back-to-platforms'))
    expect(document.activeElement).toBe(screen.getByTestId('import-tab-fleaflicker'))
  })

  it('lets the league name toggle selection without opening preview or committing', async () => {
    discoverProviderLeagues.mockResolvedValue({ ok: true, data: { leagues: LEAGUES, accountLabel: 'me' } })
    render(<ImportV4 defaultProvider="sleeper" />)
    const name = await screen.findByText('Dynasty Dragons')
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('Review')
    expect(screen.queryByText(/All ticked/)).toBeNull()
    fireEvent.click(name)
    expect(screen.getByText('1 of 3 selected')).toBeTruthy()
    expect(fetchImportPreview).not.toHaveBeenCalled()
    expect(submitImportCreation).not.toHaveBeenCalled()
  })
})

describe('returning managers', () => {
  const saved = { id: 'af1', platform: 'sleeper', sourceId: 'l1', season: 2026, sport: 'NFL', name: 'Saved league' }

  it('keeps the picker first even with linked accounts and excludes existing leagues from bulk selection', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ leagues: [saved] }) })))
    discoverProviderLeagues.mockResolvedValue({ ok: true, data: { leagues: LEAGUES } })
    render(<ImportV4 yahooConnected />)
    await waitFor(() => expect(screen.getByTestId('import-manage-tab').textContent).toContain('1'))
    expect(screen.queryByText('Saved league')).toBeNull()
    expect(discoverProviderLeagues).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('import-manage-tab'))
    expect(await screen.findByText('Saved league')).toBeTruthy()
    expect(document.querySelector('.af-im-library [data-platform="sleeper"] img')).toBeTruthy()
    expect(discoverProviderLeagues).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('import-add-tab'))
    fireEvent.click(screen.getByTestId('import-tab-sleeper'))
    const pending = await screen.findByTestId('import-pending')
    expect(pending.textContent).toContain('Dynasty Dragons')
    expect(screen.getByRole('button', { name: /Already imported/ })).toBeTruthy()
    expect(screen.queryByLabelText('Include Dynasty Dragons in the import')).toBeNull()
    expect(screen.queryByTestId('import-league-select-l1')).toBeNull()
    expect(screen.getAllByText('Done')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Select all new leagues' }))
    expect(screen.getByText('1 of 2 selected')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    fireEvent.click(screen.getByTestId('import-manage-tab'))
    fireEvent.click(screen.getByTestId('import-add-tab'))
    expect(screen.getByText('0 of 2 selected')).toBeTruthy()
    expect(submitImportCreation).not.toHaveBeenCalled()
  })

  it('only syncs the requested eligible league and never submits an import', async () => {
    const post = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
      if (url === '/api/core/sync') {
        post(JSON.parse(String(options?.body)))
        return { ok: true, json: async () => ({ ok: true, results: [{ key: 'sleeper:l1', status: 'synced' }] }) }
      }
      return { ok: true, json: async () => ({ syncAvailable: true, leagues: [
        { ...saved, syncKey: 'sleeper:l1' },
        { ...saved, id: 'af2', name: 'Paused league', paused: true, syncKey: 'sleeper:l2' },
      ] }) }
    }))
    render(<ImportV4 />)
    fireEvent.click(screen.getByTestId('import-manage-tab'))
    const action = await screen.findByRole('button', { name: 'Sync Saved league' })
    expect(screen.queryByRole('button', { name: 'Sync Paused league' })).toBeNull()
    fireEvent.click(action)
    await waitFor(() => expect(post).toHaveBeenCalledWith({ only: ['sleeper:l1'] }))
    expect(submitImportCreation).not.toHaveBeenCalled()
  })

  it('shows server outcomes while the next request is still pending', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ leagues: [] }) })))
    discoverProviderLeagues.mockResolvedValue({ ok: true, data: { leagues: LEAGUES } })
    let finish!: () => void
    const pending = new Promise(resolve => { finish = () => resolve({ ok: true }) })
    submitImportCreation.mockResolvedValueOnce({ ok: false, status: 500, error: 'Timed out' })
      .mockReturnValueOnce(pending)
    render(<ImportV4 defaultProvider="sleeper" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Select all new leagues' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 leagues' }))
    const progress = await screen.findByTestId('import-live')
    expect(progress.querySelector('[data-platform="sleeper"] img')).toBeTruthy()
    await waitFor(() => expect(submitImportCreation).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1')
    expect(screen.getByText('Failed')).toBeTruthy()
    expect(screen.queryByTestId('import-pending')).toBeNull()
    finish()
    const results = await screen.findByTestId('import-results')
    expect(results.querySelector('[data-platform="sleeper"] img')).toBeTruthy()
    expect(results.querySelector('.af-result-check')).toBeNull()
    expect(screen.queryByTestId('import-live')).toBeNull()
  })

  it('retries only failed imports and retains the original successful league', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ leagues: [] }) })))
    discoverProviderLeagues.mockResolvedValue({ ok: true, data: { leagues: LEAGUES } })
    submitImportCreation.mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, status: 500, error: 'Timed out' })
      .mockResolvedValueOnce({ ok: true })
    render(<ImportV4 defaultProvider="sleeper" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Select all new leagues' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 leagues' }))
    expect(await screen.findByText('Timed out')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect((await screen.findByTestId('import-bulk-all-in')).querySelector('.af-result-check')).toBeTruthy()
    expect(submitImportCreation.mock.calls.map(args => args[1])).toEqual(['l1', 'l2', 'l2'])
    expect(screen.queryByTestId('import-pending')).toBeNull()
  })

  it('finishes without a second import if all discovered leagues are already present', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ leagues: [saved] }) })))
    discoverProviderLeagues.mockResolvedValue({ ok: true, data: { leagues: [LEAGUES[0]] } })
    render(<ImportV4 defaultProvider="sleeper" />)
    await screen.findByTestId('import-all-existing')
    expect(screen.getAllByText('Done')).toHaveLength(4)
    expect(screen.queryByTestId('import-pending')).toBeNull()
    expect(submitImportCreation).not.toHaveBeenCalled()
  })
})

describe('platform artwork', () => {
  it('uses local, decorative artwork for all six sources and preserves the name on failure', () => {
    render(<ImportV4 />)
    for (const id of ['sleeper', 'espn', 'fantrax', 'mfl', 'fleaflicker', 'yahoo']) {
      const row = screen.getByTestId('import-tab-' + id)
      const logo = row.querySelector('img')
      expect(logo).toHaveAttribute('alt', '')
      expect(logo?.getAttribute('src')).toContain('/brand/import/' + id + '.')
    }
    const sleeper = screen.getByTestId('import-tab-sleeper')
    fireEvent.error(sleeper.querySelector('img')!)
    expect(sleeper.querySelector('[aria-hidden]')).toHaveTextContent('S')
    expect(sleeper).toHaveAccessibleName(/Sleeper/)
  })
})

