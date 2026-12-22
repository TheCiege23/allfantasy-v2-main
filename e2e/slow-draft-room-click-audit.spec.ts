import { expect, test, type Page } from '@playwright/test'
import { clickHydrated } from './helpers/hydration'
import { openCommissionerControls } from './helpers/commissioner-controls'

test.describe.configure({ mode: 'serial', timeout: 180_000 })

type DraftPickRow = {
  id: string
  overall: number
  round: number
  slot: number
  rosterId: string
  displayName: string
  playerName: string
  position: string
  team: string | null
  byeWeek: number | null
  playerId: string | null
  source: string
  pickLabel: string
  createdAt: string
}

function formatPickLabel(overall: number, teamCount: number): string {
  const round = Math.ceil(overall / teamCount)
  const pickInRound = ((overall - 1) % teamCount) + 1
  return `${round}.${String(pickInRound).padStart(2, '0')}`
}

async function mockSlowDraftRoomApis(page: Page, leagueId: string) {
  const slotOrder = [
    { slot: 1, rosterId: 'roster-1', displayName: 'Alpha' },
    { slot: 2, rosterId: 'roster-2', displayName: 'Beta' },
    { slot: 3, rosterId: 'roster-3', displayName: 'Gamma' },
    { slot: 4, rosterId: 'roster-4', displayName: 'Delta' },
  ]

  const draftUiSettings: Record<string, unknown> = {
    tradedPickColorModeEnabled: true,
    tradedPickOwnerNameRedEnabled: true,
    aiAdpEnabled: false,
    aiQueueReorderEnabled: true,
    orphanTeamAiManagerEnabled: false,
    orphanDrafterMode: 'cpu',
    liveDraftChatSyncEnabled: true,
    autoPickEnabled: true,
    timerMode: 'per_pick',
    commissionerForceAutoPickEnabled: true,
    draftOrderRandomizationEnabled: true,
    pickTradeEnabled: true,
    slowDraftPauseWindow: {
      start: '22:00',
      end: '08:00',
      timezone: 'America/New_York',
    },
  }

  const poolEntries = [
    { playerId: 'p-1', name: 'Atlas Runner', position: 'RB', team: 'NYJ', adp: 12.1 },
    { playerId: 'p-2', name: 'Blaze Catcher', position: 'WR', team: 'DAL', adp: 15.4 },
    { playerId: 'p-3', name: 'Core Signal', position: 'QB', team: 'KC', adp: 21.2 },
    { playerId: 'p-4', name: 'Delta Edge', position: 'TE', team: 'SEA', adp: 25.3 },
  ]

  const pickRequests: Array<Record<string, unknown>> = []
  const autopickRequests: Array<Record<string, unknown>> = []
  const controlsRequests: Array<Record<string, unknown>> = []
  const settingsPatchRequests: Array<Record<string, unknown>> = []
  const resyncHits: string[] = []

  const state: {
    version: number
    updatedAt: string
    sessionStatus: 'in_progress' | 'paused' | 'completed'
    timerRemainingSeconds: number
    picks: DraftPickRow[]
    queue: Array<{ playerName: string; position: string; team?: string | null }>
  } = {
    version: 1,
    updatedAt: new Date().toISOString(),
    sessionStatus: 'in_progress',
    timerRemainingSeconds: 7200,
    picks: [],
    queue: [
      { playerName: 'Blaze Catcher', position: 'WR', team: 'DAL' },
      { playerName: 'Core Signal', position: 'QB', team: 'KC' },
    ],
  }

  const touch = () => {
    state.version += 1
    state.updatedAt = new Date().toISOString()
  }

  const currentSlotIndex = () => state.picks.length % slotOrder.length
  const currentSlot = () => slotOrder[currentSlotIndex()]

  const submitPickForCurrent = (playerName: string, position: string, team: string | null, source: string) => {
    const owner = currentSlot()
    const overall = state.picks.length + 1
    state.picks.push({
      id: `pick-${overall}`,
      overall,
      round: Math.ceil(overall / slotOrder.length),
      slot: owner.slot,
      rosterId: owner.rosterId,
      displayName: owner.displayName,
      playerName,
      position,
      team,
      byeWeek: null,
      playerId: null,
      source,
      pickLabel: formatPickLabel(overall, slotOrder.length),
      createdAt: new Date().toISOString(),
    })
    state.timerRemainingSeconds = 7200
    state.sessionStatus = 'in_progress'
    touch()
  }

  const buildSession = () => {
    const timerStatus =
      state.sessionStatus === 'paused'
        ? 'paused'
        : state.sessionStatus === 'in_progress'
          ? state.timerRemainingSeconds <= 0
            ? 'expired'
            : 'running'
          : 'none'
    const owner = currentSlot()
    const overall = state.picks.length + 1
    return {
      id: 'session-slow-e2e-1',
      leagueId,
      status: state.sessionStatus,
      draftType: 'snake',
      rounds: 4,
      teamCount: slotOrder.length,
      thirdRoundReversal: false,
      timerSeconds: 7200,
      timerEndAt:
        state.sessionStatus === 'in_progress'
          ? new Date(Date.now() + Math.max(0, state.timerRemainingSeconds) * 1000).toISOString()
          : null,
      pausedRemainingSeconds: state.sessionStatus === 'paused' ? state.timerRemainingSeconds : null,
      slotOrder,
      tradedPicks: [],
      version: state.version,
      picks: state.picks,
      currentPick:
        state.sessionStatus === 'completed'
          ? null
          : {
              overall,
              round: Math.ceil(overall / slotOrder.length),
              slot: owner.slot,
              rosterId: owner.rosterId,
              displayName: owner.displayName,
              pickLabel: formatPickLabel(overall, slotOrder.length),
            },
      timer: {
        status: timerStatus,
        remainingSeconds: timerStatus === 'none' ? null : state.timerRemainingSeconds,
        timerEndAt:
          timerStatus === 'running'
            ? new Date(Date.now() + Math.max(0, state.timerRemainingSeconds) * 1000).toISOString()
            : null,
      },
      updatedAt: state.updatedAt,
      currentUserRosterId: 'roster-1',
      orphanRosterIds: [],
      aiManagerEnabled: false,
      orphanDrafterMode: 'cpu',
      isSlowDraft: true,
    }
  }

  const advanceTimer = () => {
    if (state.sessionStatus !== 'in_progress') return
    state.timerRemainingSeconds = Math.max(0, state.timerRemainingSeconds - 60)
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

  await page.route(`**/api/leagues/${leagueId}/draft/session`, async (route) => {
    if (route.request().method() === 'GET') {
      resyncHits.push('session')
      advanceTimer()
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ leagueId, session: buildSession() }),
    })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/events**`, async (route) => {
    resyncHits.push('events')
    advanceTimer()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leagueId,
        updated: true,
        updatedAt: state.updatedAt,
        session: buildSession(),
      }),
    })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/settings`, async (route) => {
    if (route.request().method() === 'PATCH') {
      const patch = route.request().postDataJSON() as Record<string, unknown>
      settingsPatchRequests.push(patch)
      Object.assign(draftUiSettings, patch)
      touch()
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        config: { queue_size_limit: 50, autopick_behavior: 'queue-first' },
        draftUISettings: draftUiSettings,
        orphanStatus: { orphanRosterIds: [], recentActions: [] },
      }),
    })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/pool`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        entries: poolEntries.map((entry) => ({
          name: entry.name,
          position: entry.position,
          team: entry.team,
          adp: entry.adp,
          playerId: entry.playerId,
        })),
        sport: 'NFL',
        count: poolEntries.length,
      }),
    })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/queue`, async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as {
        queue?: Array<{ playerName: string; position: string; team?: string | null }>
      }
      state.queue = body.queue ?? []
      touch()
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ leagueId, queue: state.queue }),
    })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/chat`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        messages: [{ id: 'm1', from: 'Commissioner', text: 'Slow draft room live.', at: new Date().toISOString() }],
        syncActive: true,
      }),
    })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/pick`, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    pickRequests.push(body)
    submitPickForCurrent(
      String(body.playerName ?? body.player_name ?? 'Manual Player'),
      String(body.position ?? 'FLEX'),
      (body.team as string | null) ?? null,
      'user'
    )
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, session: buildSession() }),
    })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/autopick-expired`, async (route) => {
    autopickRequests.push({})
    const drafted = new Set(state.picks.map((pick) => pick.playerName.toLowerCase()))
    const next = state.queue.find((entry) => !drafted.has(entry.playerName.toLowerCase())) ?? state.queue[0]
    if (!next) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Queue is empty.' }),
      })
      return
    }
    submitPickForCurrent(next.playerName, next.position, next.team ?? null, 'auto')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        submittedPlayerName: next.playerName,
        strategy: 'queue-first',
        session: buildSession(),
      }),
    })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/controls`, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    controlsRequests.push(body)
    const action = String(body.action ?? '')
    if (action === 'pause') {
      state.sessionStatus = 'paused'
      touch()
    } else if (action === 'resume') {
      state.sessionStatus = 'in_progress'
      if (state.timerRemainingSeconds <= 0) state.timerRemainingSeconds = 3600
      touch()
    } else if (action === 'undo_pick') {
      state.picks.pop()
      state.timerRemainingSeconds = 7200
      state.sessionStatus = 'in_progress'
      touch()
    } else if (action === 'slow_tick') {
      if (String(draftUiSettings.timerMode ?? 'per_pick') === 'overnight_pause') {
        state.sessionStatus = 'paused'
      } else {
        state.sessionStatus = 'in_progress'
        state.timerRemainingSeconds = 0
      }
      touch()
    } else if (action === 'reset_timer') {
      state.timerRemainingSeconds = 7200
      state.sessionStatus = 'in_progress'
      touch()
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, action, session: buildSession() }),
    })
  })

  await page.route(`**/api/leagues/${leagueId}/draft/trade-proposals`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ proposals: [] }) })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/trade-proposals/*/review`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/trade-proposals/*/respond`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/queue/ai-reorder`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ reordered: state.queue }) })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/ai-pick`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, session: buildSession() }) })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/post-draft-summary`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: null }) })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/replay`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ events: [] }) })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/recap`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, recap: 'Slow draft recap.' }) })
  })
  await page.route(`**/api/leagues/${leagueId}/ai-adp`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, entries: [] }) })
  })
  /*
   * ⚠ EVERY ROUTE THE ROOM CALLS MUST BE MOCKED, OR THE COMMISSIONER MODAL NEVER ARRIVES
   * ON A COLD SHARD.
   *
   * Under `next dev` an unmocked API route compiles on first request, and the compiles
   * are serialised. The room polls five routes this spec left unmocked (roster-config,
   * draft/live-sync, draft/<session>/intro-status, draft/assistant-context,
   * claim-roster), so on a cold server they queued five route compiles in front of the
   * CommissionerControlCenterModal chunk, which is a `dynamic()` import fetched on the
   * gear click. Measured locally 2026-10-01 on a cold server: roster-config answered 401
   * after 63.7 s, the other four were still pending when the test died, and the modal
   * chunk request stayed pending for the whole 60 s allowance below. Warm, the same chunk
   * arrives in 3.9 s and the spec passes. The mocks mirror draft-room-click-audit.spec.ts;
   * none of them is asserted on here. Sentinel ledger #1772.
   */
  await page.route(`**/api/leagues/${leagueId}/roster-config**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        starterSlots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DST: 1 },
        benchSlots: 6,
        taxiSlots: 0,
        devySlots: 0,
        orderedSlotLabels: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DST', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN'],
      }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/live-sync**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leagueId,
        updated: false,
        updatedAt: state.updatedAt,
        session: buildSession(),
      }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/*/intro-status`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ seen: true, videoUrl: null, draftTypeKey: null }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/draft/assistant-context**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sport: 'NFL',
        headlines: [],
        injuries: [],
        sportsFeed: { available: false, updatedAt: null, sourceKeys: [], digest: null },
      }),
    })
  })
  await page.route(`**/api/leagues/${leagueId}/claim-roster**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ alreadyClaimed: true, rosters: [] }),
    })
  })
  await page.route('**/api/draft/recommend', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        recommendation: { player: { name: 'Atlas Runner', position: 'RB', team: 'NYJ' }, reason: 'Best pick now', confidence: 82 },
        alternatives: [],
        explanation: 'Deterministic recommendation.',
        evidence: [],
        caveats: [],
      }),
    })
  })
  await page.route('**/api/commissioner/leagues', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ leagues: [{ id: leagueId, name: 'Slow Draft E2E' }] }) })
  })
  await page.route('**/api/commissioner/broadcast', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })

  /*
   * ⚠ NOT OPTIONAL, EVEN THOUGH NOTHING BELOW ASSERTS THEM — AND THE CATCH-ALL
   * MAKES THE MISS WORSE, NOT BETTER.
   *
   * fetchDraftChromeData() calls /api/league/settings (singular "league") and
   * /api/leagues/<id>/privacy inside a Promise.all, and DraftRoomPageClient awaits
   * that BEFORE it ever calls fetchDraftPool. The wildcard api catch-all below treats
   * any URL containing `/api/leagues/<id>/` as "known" and calls route.fallback() —
   * so `privacy` fell through to the REAL dev server with a league id that does not
   * exist. The bootstrap never settled, the pool was never fetched, and the panel
   * rendered with a working search box and zero rows.
   *
   * That is why this reads as a missing testid or missing player name two awaits
   * downstream of the actual cause. Same trap, same fix, as
   * draft-asset-pipeline-click-audit.spec.ts and commit 123543c4d.
   */
  await page.route('**/api/league/settings**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ settings: {} }) })
  })
  await page.route(`**/api/leagues/${leagueId}/privacy`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ privacy: {} }) })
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
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })

  return {
    /*
     * Drive the draft forward until the viewer (roster-1) is on the clock again.
     *
     * ⚠ NOTHING ELSE IN THIS MOCK EVER ADVANCES A PICK. `advanceTimer` only decrements
     * the clock, and picks move only when the viewer picks or autopicks. So once the
     * queue autopick consumes roster-1's turn, slot 2 is on the clock forever and the
     * pool's Draft button is correctly `disabled title="Not your turn"` for the rest of
     * the run. That is the product behaving properly; the spec simply had no way back.
     *
     * Filler names are deliberately NOT pool players, so row 0 of the player pool -- and
     * therefore draft-player-button-0 -- is the same player before and after.
     */
    advanceToUserTurn: () => {
      for (let guard = 0; guard <= slotOrder.length * 2; guard += 1) {
        if (currentSlot().rosterId === 'roster-1') return
        submitPickForCurrent(`Filler ${state.picks.length + 1}`, 'FLEX', null, 'cpu')
      }
      throw new Error('advanceToUserTurn: roster-1 never came back on the clock')
    },
    getPickRequests: () => pickRequests,
    getAutopickRequests: () => autopickRequests,
    getControlsRequests: () => controlsRequests,
    getSettingsPatchRequests: () => settingsPatchRequests,
    getResyncHits: () => resyncHits,
  }
}

async function openDraftRoomHarness(page: Page) {
  const button = page.getByTestId('draft-enter-room-button')
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const visible = await button.isVisible().catch(() => false)
    if (!visible) {
      await page.waitForTimeout(150)
      continue
    }
    await button.click({ force: true })
    const shellVisible = await page.getByTestId('draft-room-shell').isVisible().catch(() => false)
    if (shellVisible) return
    await page.waitForTimeout(200)
  }
  await expect(page.getByTestId('draft-room-shell')).toBeVisible()
}

/** Open the top-bar overflow menu that holds draft-resync-button, if it is not already open. */
async function openResyncMenu(page: Page) {
  const resync = page.getByTestId('draft-resync-button')
  if (await resync.isVisible().catch(() => false)) return
  await clickHydrated(page.getByTestId('draft-topbar-menu-toggle'))
  await expect(resync).toBeVisible({ timeout: 15_000 })
}

test.describe('@slow-draft-room click audit', () => {
  test('slow draft timer, pause window, picks, queue autopick, and resync are wired', async ({ page }) => {
    const leagueId = `e2e-slow-draft-${Date.now()}`
    const mocks = await mockSlowDraftRoomApis(page, leagueId)
    page.on('dialog', async (dialog) => {
      await dialog.dismiss()
    })

    await page.goto(`/e2e/draft-room?leagueId=${leagueId}&sport=NFL`)
    await openDraftRoomHarness(page)

    const desktop = page.getByTestId('draft-desktop-layout')
    await expect(desktop.getByTestId('draft-board')).toBeVisible()

    /*
     * ⚠ NFL RENDERS THE SLEEPER TABLE, AND `draft-player-button-0` BELOW ONLY EXISTS ON
     * A CARD.
     *
     * PlayerPanel picks its layout from `poolLayout === 'auto' && sport === 'NFL'`
     * (PlayerPanel.tsx:939/954), and this spec navigates `sport=NFL`. The indexed ids
     * are emitted only by the virtualized card list, so the pick further down matched
     * nothing while the pool itself had loaded correctly — reported as a missing
     * testid rather than as the wrong view. Same cause and same fix already carried by
     * auction, c2c, devy and draft-asset-pipeline.
     */
    await clickHydrated(desktop.getByTestId('draft-pool-view-cards'))

    // Long timer behavior is present and changes on resync.
    const resyncCountBefore = mocks.getResyncHits().length
    const timerBefore = await page.getByTestId('draft-topbar-timer-value').first().innerText()
    expect(timerBefore.toLowerCase()).toContain('h')
    /*
     * ⚠ RESYNC MOVED INTO THE TOP-BAR OVERFLOW MENU, SO IT IS NOT ON SCREEN UNTIL OPENED.
     *
     * DraftTopBar renders draft-resync-button only when `menuOpen && menuPos`, inside a
     * createPortal. Not a rename — the id is unchanged — which is why this failed as
     * "element(s) not found" and read like a deleted control. Two consequences:
     * the menu has to be opened first, and the locator must stay PAGE-scoped, because
     * the portal mounts outside draft-desktop-layout.
     */
    await openResyncMenu(page)
    await clickHydrated(page.getByTestId('draft-resync-button'))
    await expect.poll(() => mocks.getResyncHits().length).toBeGreaterThan(resyncCountBefore)
    await expect
      .poll(async () => page.getByTestId('draft-topbar-timer-value').first().innerText())
      .not.toBe(timerBefore)

    // Pause window behavior via overnight mode + slow automation tick.
    await openCommissionerControls(page)
    const commissionerModal = page.getByTestId('draft-commissioner-modal')
    /*
     * CommissionerControlCenterModal IS A `dynamic()` IMPORT (DraftRoomPageClient.tsx:54),
     * so opening it starts a webpack compile under `next dev` before any of its content
     * exists. The helper above returns as soon as the dialog SHELL is visible — its
     * `isControlsVisible` accepts the role=dialog fallback — and the failure DOM shows
     * precisely that split: `dialog "Commissioner control center"` present, and EMPTY.
     *
     * The 5s expect default then times out on the inner testid and reports
     * "element(s) not found", which reads as a missing modal rather than one still
     * compiling. Both assertions below get the same allowance for the same reason.
     */
    await expect(commissionerModal).toBeVisible({ timeout: 60_000 })
    await commissionerModal.getByTestId('draft-commissioner-select-timer-mode').selectOption('overnight_pause')
    await clickHydrated(commissionerModal.getByTestId('draft-commissioner-slow-tick'))
    await clickHydrated(commissionerModal.getByTestId('draft-commissioner-close'))
    await expect(page.getByTestId('draft-topbar-timer-value').first()).toContainText(/h|m:/i)
    /*
     * `.first()` because two <header> elements are on the page and bare `locator('header')`
     * is a strict-mode violation: DraftTopBar's root (DraftTopBar.tsx:557) and a second one
     * inside `results-roster-panel`. The draft top bar is the one that carries the timer
     * state, and this spec already scopes `draft-topbar-timer-value` with `.first()` for
     * the same reason.
     */
    // The top bar reads "Paused" (capital P, DraftTopBar). A string here is case-sensitive, so the
    // lowercase 'paused' this used to pass stopped matching a header that does say it is paused.
    await expect(page.locator('header').first()).toContainText(/paused/i)

    // Return to active mode, force expiry, then submit from queue.
    await openCommissionerControls(page)
    await expect(commissionerModal).toBeVisible({ timeout: 60_000 })
    await commissionerModal.getByTestId('draft-commissioner-select-timer-mode').selectOption('per_pick')
    await clickHydrated(commissionerModal.getByTestId('draft-commissioner-slow-tick'))
    await clickHydrated(commissionerModal.getByTestId('draft-commissioner-close'))
    await expect(page.getByTestId('draft-use-queue-button')).toBeVisible()
    await clickHydrated(page.getByTestId('draft-use-queue-button'))
    expect(mocks.getAutopickRequests().length).toBeGreaterThan(0)
    await expect(desktop.getByTestId('draft-board')).toContainText('Blaze Catcher')

    // Manual pick submission still works.
    /*
     * The queue autopick above consumed roster-1's own turn, so the viewer is no longer
     * on the clock and the Draft button is disabled for a correct product reason. Walk
     * the other slots through their picks, then resync so the client sees it.
     */
    mocks.advanceToUserTurn()
    await openResyncMenu(page)
    await clickHydrated(page.getByTestId('draft-resync-button'))
    await expect(desktop.getByTestId('draft-player-button-0')).toBeEnabled({ timeout: 30_000 })
    /*
     * ⚠ NO CONFIRMATION STEP EXISTS ON A SNAKE DRAFT PICK -- `draft-pick-confirmation`
     * IS THE AUCTION NOMINATION CONFIRM, MIS-NAMED.
     * PlayerPanel renders it under `pendingNomination`, its copy reads "Confirm
     * nomination:" and its button calls `onNominate`. A snake pick goes straight through
     * `onDraftRequest`, so waiting for that panel here waits for something that is never
     * built. The auction spec uses the same testid correctly, for an actual nomination.
     */
    await clickHydrated(desktop.getByTestId('draft-player-button-0'))
    await expect.poll(() => mocks.getPickRequests().length, { timeout: 15_000 }).toBeGreaterThan(0)
    await expect(desktop.getByTestId('draft-board')).toContainText(/Atlas Runner|Blaze Catcher|Core Signal/i)

    // Resync should not leave stale on-the-clock state.
    const onClockBefore = await page.getByTestId('draft-topbar-on-clock-manager').first().innerText()
    // The menu closes itself after a resync (DraftTopBar sets menuOpen false), so re-open it.
    await openResyncMenu(page)
    await clickHydrated(page.getByTestId('draft-resync-button'))
    await expect.poll(() => mocks.getResyncHits().length).toBeGreaterThan(0)
    const onClockAfter = await page.getByTestId('draft-topbar-on-clock-manager').first().innerText()
    expect(onClockAfter).toEqual(onClockBefore)

    // No dead notification CTA expectation in draft room shell.
    await expect(page.getByText(/enable notifications|turn on notifications/i)).toHaveCount(0)

    expect(mocks.getControlsRequests().map((entry) => String(entry.action ?? ''))).toContain('slow_tick')
    expect(mocks.getSettingsPatchRequests().some((entry) => Object.prototype.hasOwnProperty.call(entry, 'timerMode'))).toBeTruthy()
  })
})
