import { expect, test, type Page } from '@playwright/test'
import { clickHydrated, waitForHydrated } from './helpers/hydration'

test.describe.configure({ mode: 'serial', timeout: 180_000 })

function getSlotForOverall(overall: number, teamCount: number): { round: number; slot: number; pickLabel: string } {
  const round = Math.ceil(overall / teamCount)
  let slot = ((overall - 1) % teamCount) + 1
  if (round % 2 === 0) slot = teamCount - slot + 1
  const pickInRound = ((overall - 1) % teamCount) + 1
  return {
    round,
    slot,
    pickLabel: `${round}.${String(pickInRound).padStart(2, '0')}`,
  }
}

const sportFixtures = {
  NFL: { position: 'RB', secondPosition: 'WR', team: 'NYJ', secondTeam: 'DAL', keeperPosition: 'QB' },
  NBA: { position: 'PG', secondPosition: 'SF', team: 'BOS', secondTeam: 'LAL', keeperPosition: 'C' },
  NHL: { position: 'C', secondPosition: 'LW', team: 'NYR', secondTeam: 'BOS', keeperPosition: 'G' },
  MLB: { position: 'OF', secondPosition: '1B', team: 'NYY', secondTeam: 'LAD', keeperPosition: 'SP' },
  NCAAF: { position: 'RB', secondPosition: 'WR', team: 'ALA', secondTeam: 'UGA', keeperPosition: 'QB' },
  NCAAB: { position: 'G', secondPosition: 'F', team: 'DUKE', secondTeam: 'UNC', keeperPosition: 'C' },
  SOCCER: { position: 'FWD', secondPosition: 'MID', team: 'ARS', secondTeam: 'CHE', keeperPosition: 'GK' },
} as const

async function mockDraftAssetApis(page: Page, leagueId: string, sport: keyof typeof sportFixtures) {
  const fixture = sportFixtures[sport]
  await page.route('https://draft-assets.example.invalid/logo.svg', route => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="blue"/></svg>' }))
  let failedHeadshotRequests = 0
  await page.route('https://draft-assets.example.invalid/broken.png', async route => {
    failedHeadshotRequests++
    await route.fulfill({ status: 403, body: 'Image unavailable' })
  })
  const slotOrder = [
    { slot: 1, rosterId: 'roster-1', displayName: 'Alpha' },
    { slot: 2, rosterId: 'roster-2', displayName: 'Beta' },
    { slot: 3, rosterId: 'roster-3', displayName: 'Gamma' },
    { slot: 4, rosterId: 'roster-4', displayName: 'Delta' },
  ]
  const settings = {
    draftOrderRandomizationEnabled: true,
    pickTradeEnabled: true,
    tradedPickColorModeEnabled: true,
    tradedPickOwnerNameRedEnabled: true,
    aiAdpEnabled: false,
    aiQueueReorderEnabled: true,
    orphanTeamAiManagerEnabled: false,
    orphanDrafterMode: 'cpu' as const,
    liveDraftChatSyncEnabled: true,
    autoPickEnabled: false,
    timerMode: 'per_pick',
    slowDraftPauseWindow: null,
    commissionerForceAutoPickEnabled: false,
  }

  const poolEntries = [
    {
      playerId: 'p-broken',
      name: 'Broken Image Back',
      position: fixture.position,
      team: fixture.team,
      adp: 8.2,
      byeWeek: 7,
      display: {
        playerId: 'p-broken',
        displayName: 'Broken Image Back',
        sport,
        assets: {
          headshotUrl: 'https://draft-assets.example.invalid/broken.png',
          teamLogoUrl: 'https://draft-assets.example.invalid/logo.svg',
        },
        team: {
          teamId: fixture.team,
          abbreviation: fixture.team,
          displayName: fixture.team,
          sport,
          logoUrl: 'https://draft-assets.example.invalid/logo.svg',
        },
        stats: {
          primaryStatLabel: 'ADP',
          primaryStatValue: 8.2,
          secondaryStatLabel: 'Bye',
          secondaryStatValue: 7,
          adp: 8.2,
          byeWeek: 7,
        },
        metadata: {
          position: fixture.position,
          teamAbbreviation: fixture.team,
          byeWeek: 7,
          injuryStatus: null,
          sport,
        },
      },
    },
    {
      playerId: 'p-2',
      name: 'Stable Receiver',
      position: fixture.secondPosition,
      team: fixture.secondTeam,
      adp: 12.4,
      byeWeek: 9,
    },
  ]

  const state: {
    version: number
    picks: Array<Record<string, unknown>>
    queue: Array<{ playerName: string; position: string; team?: string | null }>
  } = {
    version: 1,
    picks: [
      {
        id: 'pick-1',
        overall: 1,
        round: 1,
        slot: 1,
        rosterId: 'roster-1',
        displayName: 'Alpha',
        playerName: 'Existing Keeper',
        position: fixture.keeperPosition,
        team: fixture.team,
        byeWeek: 8,
        playerId: 'p-keep',
        source: 'user',
        pickLabel: '1.01',
        createdAt: new Date().toISOString(),
      },
    ],
    queue: [],
  }

  const buildSession = () => {
    const overall = state.picks.length + 1
    const current = getSlotForOverall(overall, slotOrder.length)
    const roster = slotOrder[current.slot - 1]
    return {
      id: 'session-assets-e2e',
      leagueId,
      status: 'in_progress',
      draftType: 'snake',
      rounds: 4,
      teamCount: slotOrder.length,
      thirdRoundReversal: false,
      timerSeconds: 90,
      timerEndAt: new Date(Date.now() + 45_000).toISOString(),
      pausedRemainingSeconds: null,
      slotOrder,
      tradedPicks: [],
      version: state.version,
      picks: state.picks,
      currentPick: {
        overall,
        round: current.round,
        slot: current.slot,
        rosterId: roster.rosterId,
        displayName: roster.displayName,
        pickLabel: current.pickLabel,
      },
      timer: {
        status: 'running',
        remainingSeconds: 45,
        timerEndAt: new Date(Date.now() + 45_000).toISOString(),
      },
      updatedAt: new Date().toISOString(),
      currentUserRosterId: 'roster-2',
      orphanRosterIds: [],
      aiManagerEnabled: false,
      orphanDrafterMode: 'cpu',
    }
  }

  await page.route('**/api/auth/session', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(null) })
  })
  await page.route('**/api/auth/config-check', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await page.route('**/api/user/profile', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) })
  })

  /*
   * ⚠ THESE THREE ARE NOT OPTIONAL, EVEN THOUGH NOTHING ASSERTS THEM.
   *
   * fetchDraftChromeData() calls /api/league/settings (singular "league") and
   * /api/leagues/<id>/privacy inside a Promise.all, and DraftRoomPageClient
   * awaits it in a Promise.allSettled BEFORE it ever calls fetchDraftPool
   * (DraftRoomPageClient.tsx:2018 and :2031). Leave them unmocked and they hit
   * the real dev server with a league id that does not exist, the bootstrap
   * never settles, the pool is never fetched, and the player panel renders with
   * a working search box and zero cards.
   *
   * Measured before adding them: the app never logged "[draft-room] draft pool
   * loaded", player cards in the DOM were 0, and the search input still held
   * its value -- so the failure looked like a missing testid when it was
   * actually a blocked bootstrap two awaits upstream.
   */
  await page.route('**/api/league/settings**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ settings: {} }) })
  })
  await page.route(`**/api/leagues/${leagueId}/privacy`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ privacy: {} }) })
  })
  await page.route(`**/api/leagues/${leagueId}/claim-roster`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/session`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ leagueId, session: buildSession() }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/events**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ leagueId, updated: true, updatedAt: new Date().toISOString(), session: buildSession() }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/settings`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        config: { queue_size_limit: 50, autopick_behavior: 'queue-first' },
        draftUISettings: settings,
        orphanStatus: { orphanRosterIds: [], recentActions: [] },
      }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/pool`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ entries: poolEntries, sport, count: poolEntries.length }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/queue`, async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as {
        queue?: Array<{ playerName: string; position: string; team?: string | null }>
      }
      state.queue = body.queue ?? []
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ leagueId, queue: state.queue }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/queue/ai-reorder`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ reordered: [...state.queue].reverse() }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/chat`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ messages: [], syncActive: true }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/trade-proposals`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ proposals: [] }) })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/pick`, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    const playerName = String(body.playerName ?? '')
    const position = String(body.position ?? 'FLEX')
    const team = (body.team as string | null) ?? null
    const overall = state.picks.length + 1
    const slot = getSlotForOverall(overall, slotOrder.length)
    const roster = slotOrder[slot.slot - 1]
    state.picks.push({
      id: `pick-${overall}`,
      overall,
      round: slot.round,
      slot: slot.slot,
      rosterId: roster.rosterId,
      displayName: roster.displayName,
      playerName,
      position,
      team,
      byeWeek: null,
      playerId: null,
      source: 'user',
      pickLabel: slot.pickLabel,
      createdAt: new Date().toISOString(),
    })
    state.version += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, session: buildSession() }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/controls`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, session: buildSession() }),
    })
  })
  await page.route('**/api/draft/recommend', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        recommendation: { player: { name: 'Broken Image Back', position: fixture.position, team: fixture.team }, reason: 'Best value', confidence: 88 },
        alternatives: [],
      }),
    })
  })
  await page.route('**/api/commissioner/leagues', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ leagues: [{ id: leagueId, name: 'Asset E2E' }] }) })
  })
  await page.route('**/api/commissioner/broadcast', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })

  await page.route('**/api/**', async (route) => {
    const url = route.request().url()
    const known = [
      '/api/auth/session',
      '/api/auth/config-check',
      '/api/user/profile',
      '/api/draft/recommend',
      '/api/commissioner/leagues',
      '/api/commissioner/broadcast',
      `/api/leagues/${leagueId}/`,
    ].some((path) => url.includes(path))
    if (known) {
      await route.fallback()
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    })
  })
  return () => failedHeadshotRequests
}

async function openDraftRoomHarness(page: Page) {
  await clickHydrated(page.getByTestId('draft-enter-room-button'))
  await expect(page.getByTestId('draft-room-shell')).toBeVisible()
}

test.describe('@draft-asset-pipeline click audit', () => {
  for (const sport of Object.keys(sportFixtures) as (keyof typeof sportFixtures)[]) {
  test(`${sport}: player cards handle open, queue, drafted update, and image fallback`, async ({ page }) => {
    const leagueId = `e2e-draft-assets-${Date.now()}`

    /*
     * SURFACE THIS PAGE'S OWN ERRORS — it renders an error boundary on a throw, and
     * without this the only evidence is a missing testid.
     *
     * Observed on 2026-09-03: this spec hit "Something went wrong / We couldn't load
     * this page" with a dev overlay reporting 4 errors, and the reported failure was a
     * bare `draft-queue-add-0` not found. A crash and a renamed testid are
     * indistinguishable from that, and they need opposite fixes.
     *
     * Logged rather than asserted, matching draft-room-click-audit.spec.ts: an
     * assertion here would turn any unrelated console noise into a failure, while the
     * log makes the next crash self-describing.
     */
    const pageErrors: string[] = []
    page.on('pageerror', (err) => {
      pageErrors.push(err.message)
      // The stack is the whole point: the message alone ("Cannot read properties of
      // undefined") names no file, and this page renders an error boundary on a throw.
      // eslint-disable-next-line no-console
      console.log('[draft-asset-pipeline][pageerror]', err.message, '\n', err.stack ?? '(no stack)')
    })
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return
      // eslint-disable-next-line no-console
      console.log('[draft-asset-pipeline][console.error]', msg.text())
    })

    const failedHeadshots = await mockDraftAssetApis(page, leagueId, sport)

    await page.goto(`/e2e/draft-room?leagueId=${leagueId}&sport=${sport}`)
    await openDraftRoomHarness(page)
    const desktop = page.getByTestId('draft-desktop-layout')

    /*
     * ⚠ NFL DEFAULTS TO THE TABLE, NOT CARDS, SO THIS CLICK IS LOAD-BEARING.
     *
     * PlayerPanel renders SleeperPoolTable when
     *   poolLayout === 'sleeper_table' || (poolLayout === 'auto' && sport === 'NFL')
     * (PlayerPanel.tsx:1393). poolLayout defaults to 'auto' (:398) and this spec
     * navigates with sport=NFL, so the pool rendered as a table and every
     * draft-player-card-* assertion below had nothing to match -- while the pool
     * itself had loaded fine. Switching to the card view is what the toggle at
     * :946 exists for, and it is a real user action rather than a test-only hook.
     */
    await clickHydrated(desktop.getByTestId('draft-pool-view-cards'))

    await desktop.getByTestId('draft-player-search-input').fill('Broken Image Back')
    /*
     * ⚠ ENTER, NOT A CLICK — THE CARD'S CENTRE IS COVERED BY ITS OWN ACTION BUTTONS.
     *
     * The card root carries `onClick={onSelect}`, `role="button"` and `tabIndex={0}`
     * (DraftPlayerCard.tsx:301-306), but it also contains the compare, queue and
     * draft/nominate buttons. Playwright clicks the CENTRE of the resolved element, and
     * on this card that centre lands on the action row — so the click was consumed by a
     * child and `setSelectedPlayer` never ran. The card resolved and the click
     * succeeded, which is why this failed further down on a modal that had no reason to
     * be open rather than here.
     *
     * The same element handles Enter (`onKeyDown` -> onSelect at :304), so pressing it
     * exercises the identical handler through a real keyboard interaction and cannot be
     * swallowed by a child.
     */
    const firstCard = desktop.getByTestId('draft-player-card-0')
    await expect(firstCard).toBeVisible()
    await waitForHydrated(firstCard)
    await firstCard.press('Enter')
    /*
     * ⚠ RE-POINTED, NOT DELETED: the selected-player panel became a modal.
     *
     * draft-selected-player-panel and draft-clear-selected-player exist nowhere in
     * app/ or components/. Selecting a card now runs onPlayerSelect ->
     * setSelectedPlayer (PlayerPanel.tsx:1412) and renders
     * player-detail-modal (PlayerDetailModal.tsx), which closes on Escape (:296)
     * rather than via a clear button. Same behaviour, different surface, so the
     * assertions move instead of going away.
     *
     * Dismissing it matters and is not cosmetic: the modal overlays the pool list,
     * so draft-queue-add-0 below is not clickable while it is open. Deleting these
     * two lines outright -- which I tried first -- just moved the failure down here.
     *
     * None of this was reachable until two upstream bugs were fixed: the bootstrap
     * starved the pool fetch, and NFL renders the Sleeper table instead of cards.
     */
    /*
     * Looked up on the PAGE, not inside the desktop layout: PlayerDetailModal portals itself to
     * document.body (createPortal at the end of PlayerDetailModal.tsx), so it is never a
     * descendant of `draft-desktop-layout`. Scoped to `desktop` this waited 15 s for a window
     * that was open the whole time -- the page saved by core run 50975617006 shows it, with the
     * player's name, Draft and + Queue, outside the layout.
     */
    const playerDetail = page.getByTestId('player-detail-modal')
    await expect(
      playerDetail,
      pageErrors.length ? `page threw before this assertion: ${pageErrors.join(' | ')}` : undefined,
    ).toBeVisible({ timeout: 15_000 })
    await page.keyboard.press('Escape')
    await expect(playerDetail).toHaveCount(0)

    await clickHydrated(desktop.getByTestId('draft-queue-add-0'))
    /*
     * ⚠ SCOPE TO THE RIGHT DOCK: `draft-queue-item-0` EXISTS TWICE.
     * The queue renders in both draft-right-dock-panel-queue and draft-bottom-dock-tabs,
     * so an unscoped locator is a strict-mode violation ("resolved to 2 elements") rather
     * than a missing item -- the add itself worked and both copies held the player. Same
     * duplicate-dock shape that hides draft-chat-open-ai-helper in the auction spec.
     */
    await expect(
      desktop.getByTestId('draft-right-dock-panel-queue').getByTestId('draft-queue-item-0'),
    ).toContainText('Broken Image Back')

    await expect(desktop.getByTestId('draft-player-card-0-headshot-fallback')).toBeVisible({ timeout: 15_000 })
    await expect.poll(failedHeadshots).toBeGreaterThan(0)
    // Synthetic media verifies browser decoding. Live identity and URL coverage
    // are separate acceptance checks from this isolated API fixture journey.
    const logo = desktop.getByTestId('draft-player-card-0-team-logo-image')
    await expect(logo).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => logo.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true)

    /*
     * ⚠ NO CONFIRM STEP ON A SNAKE PICK. `draft-confirm-pick-button` lives inside
     * PlayerPanel's `pendingNomination` block -- the AUCTION nomination confirm, which the
     * testid name hides. A snake pick goes straight through `onDraftRequest`, so the board
     * assertion below is what proves the pick landed. Same phantom step removed from the
     * slow spec; the auction spec keeps it, correctly, for an actual nomination.
     */
    await clickHydrated(desktop.getByTestId('draft-player-button-0'))
    await expect(desktop.getByTestId('draft-board-cell-2')).toContainText('Broken Image Back')

    await expect(page.getByText(/sleeperId|ffcPlayerId|external_source_id/i)).toHaveCount(0)
    await expect(page.getByTestId('draft-player-asset-retry')).toHaveCount(0)
  })
  }
})
