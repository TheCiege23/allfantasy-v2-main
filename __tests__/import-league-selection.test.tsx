/**
 * Handoff 4d — the league picker's count must describe what is TICKED.
 *
 * Build rule 3 says the button label reflects the live checked count. That
 * sounds cosmetic and is not: this is the last screen of the signup funnel, and
 * a button reading "Import 4 leagues" beside three ticked boxes is a promise the
 * next screen breaks. The static design preview (`?state=result`) renders no
 * leagues on purpose, so this behaviour cannot be exercised by loading the page —
 * it needs discovery mocked, which is what this file does.
 *
 * Mocks the client service rather than the network so the assertions are about
 * ImportV4's own selection logic, not about fetch plumbing.
 */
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

const posthogCapture = vi.fn()
vi.mock('posthog-js', () => ({
  default: { capture: (...a: unknown[]) => posthogCapture(...a) },
}))

// next/link renders an <a> in jsdom without a router.
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}))

import ImportV4 from '@/components/core-app/screens/ImportV4'

const FOUR_LEAGUES = [
  { sourceId: 'l1', name: 'Dynasty Dragons', season: '2026', totalTeams: 12 },
  { sourceId: 'l2', name: 'Sunday Scaries', season: '2026', totalTeams: 10 },
  { sourceId: 'l3', name: 'The Bench Mob', season: '2026', totalTeams: 12 },
  { sourceId: 'l4', name: 'Retired 2023 keeper', season: '2023', totalTeams: 12 },
]

/**
 * ⚠ NO CLICK NEEDED — ImportV4 DISCOVERS ON MOUNT. For a provider that supports
 * discovery (Sleeper does, and is the default), an effect calls
 * discoverProviderLeagues with an empty identifier so a linked account lists its
 * leagues without the user pressing a button they need nothing from. Driving
 * this test through "Find my leagues" would have been testing a path real users
 * with a linked account never take.
 *
 * ⚠ THE PAYLOAD IS `res.data.leagues`, NOT `res.leagues`. Getting that wrong
 * yields an empty list and assertions that fail for a reason unrelated to what
 * they are testing.
 */
async function renderWithLeagues() {
  discoverProviderLeagues.mockResolvedValue({
    ok: true,
    data: { leagues: FOUR_LEAGUES, accountLabel: '@guap' },
  })
  render(<ImportV4 />)
  fireEvent.click(screen.getByTestId('import-tab-sleeper'))
  await waitFor(() => expect(screen.getByText('Dynasty Dragons')).toBeInTheDocument())
}

describe('handoff 4d — choosing which discovered leagues to import', () => {
  beforeEach(() => {
    discoverProviderLeagues.mockReset()
    submitImportCreation.mockReset()
    fetchImportPreview.mockReset()
  })

  it('starts with every discovered league ticked', async () => {
    await renderWithLeagues()
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes).toHaveLength(4)
    expect(boxes.every((b) => b.checked)).toBe(true)
  })

  /**
   * The departure from build rule 1 is deliberate and is asserted here so it
   * cannot be undone by accident: discovery carries no archived/status field, so
   * an archived league is indistinguishable from a current one. Defaulting it
   * unchecked would silently drop a league the user wanted.
   */
  it('does not guess that an older season is archived', async () => {
    await renderWithLeagues()
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    // "Retired 2023 keeper" is last, and is still ticked.
    expect(boxes[3].checked).toBe(true)
  })

  it('counts what is ticked, not what was found', async () => {
    await renderWithLeagues()
    expect(screen.getByRole('button', { name: /Import 4 leagues/i })).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('checkbox')[3])
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Import 3 leagues/i })).toBeInTheDocument()
    )

    fireEvent.click(screen.getAllByRole('checkbox')[2])
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Import 2 leagues/i })).toBeInTheDocument()
    )
  })

  it('says "league" not "leagues" when one is ticked', async () => {
    await renderWithLeagues()
    const boxes = screen.getAllByRole('checkbox')
    fireEvent.click(boxes[1])
    fireEvent.click(boxes[2])
    fireEvent.click(boxes[3])
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Import 1 league$/i })).toBeInTheDocument()
    )
  })

  it('refuses to run with nothing ticked, and says so', async () => {
    await renderWithLeagues()
    screen.getAllByRole('checkbox').forEach((b) => fireEvent.click(b))
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: /Pick at least one league/i })
      expect(btn).toBeDisabled()
    })
    expect(submitImportCreation).not.toHaveBeenCalled()
  })

  /** The whole point of the selection: unticked leagues are never submitted. */
  it('only submits the ticked leagues', async () => {
    await renderWithLeagues()
    submitImportCreation.mockResolvedValue({ ok: true })

    fireEvent.click(screen.getAllByRole('checkbox')[3]) // untick the last one
    fireEvent.click(screen.getByRole('button', { name: /Import 3 leagues/i }))

    await waitFor(() => expect(submitImportCreation).toHaveBeenCalledTimes(3))
    const submitted = submitImportCreation.mock.calls.map((c) => c[1])
    expect(submitted).toEqual(['l1', 'l2', 'l3'])
    expect(submitted).not.toContain('l4')
  })

  /**
   * Phase 4: a run where every ticked league made it in ends on its own screen, which says how
   * many and offers the league list and another platform. Nothing to confirm, nothing failed.
   */
  it('shows the completed receipt when every ticked league imported', async () => {
    await renderWithLeagues()
    submitImportCreation.mockResolvedValue({ ok: true })
    fireEvent.click(screen.getAllByRole('checkbox')[3])
    fireEvent.click(screen.getByRole('button', { name: /Import 3 leagues/i }))

    expect(await screen.findByRole('heading', { name: 'Import complete' })).toBeInTheDocument()
    expect(screen.getByText('View my leagues').closest('a')?.getAttribute('href')).toBe('/core/leagues')
    expect(screen.getByText('3 of 3 leagues in AllFantasy')).toBeInTheDocument()
    expect(screen.getByText('Dynasty Dragons')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Import more leagues' }))
    expect(screen.getByRole('heading', { name: 'Where do you play?' })).toBeInTheDocument()
  })

  /* Anything that needs the person keeps the list, because its Retry button lives on the row. */
  it('keeps the list when a league failed', async () => {
    await renderWithLeagues()
    submitImportCreation.mockResolvedValueOnce({ ok: true })
    submitImportCreation.mockResolvedValue({ ok: false, status: 404, error: 'gone' })
    fireEvent.click(screen.getAllByRole('checkbox')[3])
    fireEvent.click(screen.getAllByRole('checkbox')[2])
    fireEvent.click(screen.getByRole('button', { name: /Import 2 leagues/i }))

    await waitFor(() => expect(screen.getByText('League not found')).toBeInTheDocument())
    expect(screen.queryByRole('heading', { name: "Import complete" })).not.toBeInTheDocument()
  })

  /**
   * One commit can take a minute. A label that counts FINISHED leagues sits on
   * "1 of 3" for the whole of league 2 and reads as frozen.
   */
  it('names the league in progress while the run goes', async () => {
    await renderWithLeagues()
    const pending: Array<(v: unknown) => void> = []
    submitImportCreation.mockImplementation(
      () => new Promise((resolve) => pending.push(resolve)),
    )

    fireEvent.click(screen.getAllByRole('checkbox')[3])
    fireEvent.click(screen.getByRole('button', { name: /Import 3 leagues/i }))

    function checkProgress(completed: number, active: string) {
      const bar = screen.getByRole('progressbar', { name: 'Import progress' })
      expect(bar).toHaveAttribute('aria-valuemax', '3')
      expect(bar).toHaveAttribute('aria-valuenow', String(completed))
      expect(screen.getByTestId('import-live').querySelector('.af-batch-active strong')).toHaveTextContent(active)
    }
    await waitFor(() => checkProgress(0, 'Dynasty Dragons'))
    pending[0]({ ok: true })
    await waitFor(() => expect(submitImportCreation).toHaveBeenCalledTimes(2))
    await waitFor(() => checkProgress(1, 'Sunday Scaries'))

    pending[1]({ ok: true })
    await waitFor(() => expect(submitImportCreation).toHaveBeenCalledTimes(3))
    await waitFor(() => checkProgress(2, 'The Bench Mob'))
    pending[2]({ ok: true })
  })

  it('captures one outcome event for the whole run', async () => {
    await renderWithLeagues()
    posthogCapture.mockReset()
    submitImportCreation
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true, existed: true })
      .mockResolvedValueOnce({ ok: false, status: 500, error: 'Boom.' })

    fireEvent.click(screen.getAllByRole('checkbox')[3])
    fireEvent.click(screen.getByRole('button', { name: /Import 3 leagues/i }))

    await waitFor(() =>
      expect(posthogCapture).toHaveBeenCalledWith(
        'league_bulk_import_completed',
        expect.objectContaining({
          platform: 'sleeper',
          league_count: 3,
          done_count: 1,
          exists_count: 1,
          failed_count: 1,
          duration_ms: expect.any(Number),
        }),
      ),
    )
    expect(posthogCapture).toHaveBeenCalledTimes(1)
  })
})

/**
 * Per-league failure reasons + bulk pacing.
 *
 * Before this, every non-ok, non-409, non-attestation commit result collapsed into
 * one 'failed' bucket regardless of WHY — a league that will never exist and a
 * league Sleeper is rate-limiting us on right now both rendered as a plain
 * "Failed" badge, so "Retry" was a coin flip. `res.status` (already plumbed by
 * LeagueCreationImportSubmissionService) now drives a specific bucket per outcome.
 */
describe('bulk import — per-league failure reasons + pacing', () => {
  beforeEach(() => {
    discoverProviderLeagues.mockReset()
    submitImportCreation.mockReset()
    fetchImportPreview.mockReset()
  })

  /** Ticks only the first league, so the bulk run is a single iteration with no
   *  pacing delay to wait out — isolates the classification from the pacing. */
  async function tickOnlyFirstLeague() {
    const boxes = screen.getAllByRole('checkbox')
    fireEvent.click(boxes[1])
    fireEvent.click(boxes[2])
    fireEvent.click(boxes[3])
    fireEvent.click(screen.getByRole('button', { name: /Import 1 league$/i }))
  }

  it('shows "League not found" for a 404, not a generic "Failed"', async () => {
    await renderWithLeagues()
    submitImportCreation.mockResolvedValue({
      ok: false,
      status: 404,
      error: 'Sleeper league l1 does not exist.',
    })

    await tickOnlyFirstLeague()

    await waitFor(() => expect(screen.getByText('League not found')).toBeInTheDocument())
    expect(screen.queryByText('Failed')).not.toBeInTheDocument()
    expect(screen.getByText('Sleeper league l1 does not exist.')).toBeInTheDocument()
  })

  it('shows "Provider unavailable" for a 429, not a generic "Failed" — the exact distinction a bulk run needs to pace itself', async () => {
    await renderWithLeagues()
    submitImportCreation.mockResolvedValue({
      ok: false,
      status: 429,
      error: 'Sleeper is rate-limiting us right now — this league is fine. Wait about a minute and retry.',
    })

    await tickOnlyFirstLeague()

    await waitFor(() => expect(screen.getByText(/Provider unavailable/)).toBeInTheDocument())
    expect(screen.queryByText('Failed')).not.toBeInTheDocument()
    expect(screen.getByText(/rate-limiting/i)).toBeInTheDocument()
  })

  it('backs off longer after a provider-unavailable result than the base pacing between ordinary leagues', async () => {
    await renderWithLeagues()
    vi.useFakeTimers()
    try {
      submitImportCreation
        .mockResolvedValueOnce({ ok: false, status: 429, error: 'Rate-limited.' })
        .mockResolvedValueOnce({ ok: true, data: { league: { id: 'x', name: 'x', sport: 'NFL' } } })
        .mockResolvedValueOnce({ ok: true, data: { league: { id: 'x', name: 'x', sport: 'NFL' } } })
        .mockResolvedValueOnce({ ok: true, data: { league: { id: 'x', name: 'x', sport: 'NFL' } } })

      fireEvent.click(screen.getByRole('button', { name: /Import 4 leagues/i }))
      // The first league's request fires synchronously off the click; nothing
      // paces entry into the loop.
      expect(submitImportCreation).toHaveBeenCalledTimes(1)

      // Long enough to clear the ordinary base pacing (350ms) many times over, but
      // one tick short of the provider-unavailable backoff (4s) — the second call
      // must still be held back.
      await vi.advanceTimersByTimeAsync(3999)
      expect(submitImportCreation).toHaveBeenCalledTimes(1)

      // Crossing the exact backoff threshold releases exactly the next league —
      // not a flood of the remaining three, which is what a too-generous advance
      // would also let through and defeat the point of this assertion.
      await vi.advanceTimersByTimeAsync(1)
      expect(submitImportCreation).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
